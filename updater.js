// Muse Multi — in-app updater (v1.0.6; check route fixed in v1.0.11;
// Windows apply fixed in v1.0.13 — see spawnApply below).
//
// User requirement (2026-12-13): no more manual zip downloads. When an
// update exists, an "Update available" button appears at the top-right of
// the app; one click downloads and installs it inside the app.
//
// Why not electron-updater: the shipped build is a PORTABLE zip (the NSIS
// installer cannot be built on the Linux VM — see HANDOVER). electron-
// updater cannot self-update a portable folder. So this module implements
// the portable equivalent against GitHub Releases:
//   1. check  GET github.com/<owner>/<repo>/releases/latest WITHOUT
//      following the redirect; the Location header names the latest tag
//      (…/releases/tag/vX.Y.Z). No api.github.com involved (see below).
//      The asset URL is constructed from the fixed naming convention
//      Muse-Multi-Setup-<version>.zip.
//   2. download the asset (progress shown; byte count verified against
//      Content-Length, then the extracted staging is validated: exe +
//      resources/app.asar carrying the expected version marker)
//   3. extract to a temp staging folder
//   4. hand over to a detached apply step that waits for the app to
//      exit, backs up the current files, copies the new ones over,
//      restores from backup on any failure, and relaunches the app.
//      That step is updater-apply.js run by the app's own Electron
//      exe with ELECTRON_RUN_AS_NODE=1 (v1.0.60; the v1.0.13
//      PowerShell helper never responded on the owner's laptop).
// userData (Muse logins, settings, login gate) is never touched, and an
// existing firebase-config.json / accounts.json beside the exe is
// preserved (the release zip ships placeholders/defaults for those).
//
// Why not the GitHub API (v1.0.11 fix): unauthenticated api.github.com
// allows only 60 requests/hour PER IP. On the user's laptop (shared NAT
// IP) that quota was already exhausted by other people, so every check
// failed with "GitHub answered HTTP 403" and no Update button ever
// appeared (user screenshot 2026-12-14). The github.com redirect route
// has no such quota. The API remains only as a fallback if the redirect
// route itself fails (network), and both failures are reported plainly
// in Settings (never faked as "up to date") with details in the log.
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const { spawn, execFile } = require('child_process');

const UPDATE_OWNER = 'MRShaonY';
const UPDATE_REPO = 'muse-multi-account';
// v1.0.77 packaged-build gate: env test hooks (MUSE_MULTI_UPDATE_*,
// MUSE_MULTI_INSTALLER_CMD, MUSE_MULTI_RELAUNCH_CMD, UI manifest
// override) are IGNORED in a packaged build — a stray/malicious env
// var must never redirect the updater or swap the installer command
// on the owner's PC. Packaged = Electron app without defaultApp, or
// code running from inside app.asar. Unpackaged VM tests keep hooks.
function isPackagedBuild(env, versions, dirname) {
  const v = versions || process.versions || {};
  const d = String(dirname || __dirname);
  if (d.includes('app.asar')) return true;
  return !!(v.electron && !process.defaultApp);
}
const PACKAGED_BUILD = isPackagedBuild();
function envHook(name) {
  return PACKAGED_BUILD ? undefined : process.env[name];
}
// Test hooks (VM mock release server); unpackaged only (see above).
const UPDATE_LATEST_URL = envHook('MUSE_MULTI_UPDATE_LATEST')
  || `https://github.com/${UPDATE_OWNER}/${UPDATE_REPO}/releases/latest`;
const UPDATE_API_URL = envHook('MUSE_MULTI_UPDATE_API')
  || `https://api.github.com/repos/${UPDATE_OWNER}/${UPDATE_REPO}/releases/latest`;
// Asset download base: …/releases/download (derived from the latest URL
// so a mock server only needs the one override; explicit override wins).
const UPDATE_DOWNLOAD_BASE = envHook('MUSE_MULTI_UPDATE_DOWNLOAD_BASE')
  || UPDATE_LATEST_URL.replace(/\/latest\/?$/, '/download');
// v1.0.77 download integrity: hard size cap (installer/zip ~80MB) and
// HTTPS + expected-host redirects in packaged builds. GitHub asset
// downloads redirect github.com -> release-assets.githubusercontent.com
// (older: objects.githubusercontent.com); nothing else is followed.
const MAX_DOWNLOAD_BYTES = 300 * 1024 * 1024;
const UPDATE_HOSTS = new Set(['github.com', 'api.github.com',
  'release-assets.githubusercontent.com', 'objects.githubusercontent.com']);
function validateUpdateUrl(url, packaged) {
  let u;
  try { u = new URL(String(url)); } catch { return false; }
  const isPackaged = packaged == null ? PACKAGED_BUILD : !!packaged;
  if (!isPackaged) {
    // VM mock server: loopback http only, or real https hosts.
    if (u.protocol === 'https:') return UPDATE_HOSTS.has(u.hostname);
    return u.protocol === 'http:'
      && ['127.0.0.1', 'localhost', '::1'].includes(u.hostname);
  }
  return u.protocol === 'https:' && UPDATE_HOSTS.has(u.hostname);
}
function fsyncFileSync(file) {
  const fd = fs.openSync(file, 'r+');
  try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
}
// v1.0.77 staged ready.json paths must live under
// update-staging/v<version>/ — a tampered ready.json pointing at an
// arbitrary exe/folder is refused, never spawned/applied.
function validateStagedPaths(stagingBase, ready) {
  if (!ready || !/^\d+\.\d+\.\d+$/.test(String(ready.version || ''))) return false;
  const versionDir = path.resolve(stagingBase, `v${ready.version}`);
  const under = (x) => {
    if (!x || typeof x !== 'string') return false;
    const resolved = path.resolve(x);
    return resolved === versionDir
      || resolved.startsWith(versionDir + path.sep);
  };
  if (ready.kind === 'nsis') return under(ready.installerPath);
  return under(ready.stagingRoot);
}

function parseSemver(v) {
  const m = String(v || '').trim().replace(/^v/i, '').match(/^(\d+)\.(\d+)\.(\d+)/);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}
function isNewer(remote, local) {
  const r = parseSemver(remote);
  const l = parseSemver(local);
  if (!r || !l) return false;
  for (let i = 0; i < 3; i++) {
    if (r[i] !== l[i]) return r[i] > l[i];
  }
  return false;
}

// Pick the portable zip asset for a release. Exact name pattern first
// (Muse-Multi-Setup-<version>.zip); any other .zip asset as a fallback.
function pickAsset(release) {
  const assets = (release && release.assets) || [];
  const version = String((release && release.tag_name) || '').replace(/^v/i, '');
  return assets.find(a => a && a.name === `Muse-Multi-Setup-${version}.zip`)
    || assets.find(a => a && /\.zip$/i.test(a.name || ''))
    || null;
}

// v1.0.18 NSIS-first update: the detached PowerShell apply NEVER ran on
// the user's PC (1.0.15->1.0.16 Program Files and 1.0.16 portable->
// 1.0.17: download+staging+countdown OK, app quit, zero apply log
// lines, no relaunch). A powershell.exe -ExecutionPolicy Bypass -File
// child from temp is exactly what AV/policy/job-objects kill. The
// release's NSIS installer exe is a normal installer binary — spawn IT
// detached, verify it is alive, then quit; it overwrites the per-user
// install and relaunches (runAfterFinish). The zip + Electron-as-Node
// helper (v1.0.60) remains the fallback when the EXE route fails.
function pickExeAsset(release) {
  const assets = (release && release.assets) || [];
  const version = String((release && release.tag_name) || '').replace(/^v/i, '');
  // v1.0.80: installer asset renamed Muse-Multi-Installer-<v>.exe.
  // v1.0.77 constructs Muse-Multi-Setup-<v>.exe and tries NSIS first;
  // that name must 404 on v1.0.80 so the old updater falls back to the
  // zip route, bypassing the NSIS old-version uninstall that kept
  // failing ("Failed to uninstall old application files") and looping.
  return assets.find(a => a && a.name === `Muse-Multi-Installer-${version}.exe`)
    || assets.find(a => a && a.name === `Muse-Multi-Setup-${version}.exe`) || null;
}
function assetUrls(version) {
  const zipName = `Muse-Multi-Setup-${version}.zip`;
  const exeName = `Muse-Multi-Installer-${version}.exe`; // v1.0.80 renamed, see pickExeAsset
  return {
    exeAsset: { name: exeName, size: 0, url: `${UPDATE_DOWNLOAD_BASE}/v${version}/${exeName}` },
    zipAsset: { name: zipName, size: 0, url: `${UPDATE_DOWNLOAD_BASE}/v${version}/${zipName}` },
  };
}

// v1.0.57 ENOTEMPTY fix (owner laptop, v1.0.56 fallback): the fallback
// route deleted the staging folder with a plain recursive rmSync while
// the just-spawned installer / antivirus still held files inside it;
// Windows answered ENOTEMPTY (rmdir on a non-empty dir) and the whole
// fallback died before downloading anything. Removal now: (1) rmSync
// recursive+force WITH maxRetries/retryDelay (Node retries ENOTEMPTY/
// EBUSY/EPERM on Windows), (2) clear read-only flags + retry, (3) rename
// the folder aside (.stale-<ts>) so the original path is free even if a
// file stays locked, best-effort delete of the renamed copy. Never
// throws. prepareFreshDirSync additionally falls back to a NEW folder
// name if the old one cannot be cleared or moved at all, so staging
// always starts clean and a half-removed folder can never block the
// next attempt (stale folders are cleaned on startup restore).
const RM_ROBUST = { force: true, recursive: true, maxRetries: 10, retryDelay: 300 };
function sleepSyncMs(ms) {
  try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); } catch {}
}
function clearReadOnlyTree(target) {
  try {
    const st = fs.lstatSync(target);
    try { fs.chmodSync(target, st.isDirectory() ? 0o777 : 0o666); } catch {}
    if (st.isDirectory()) {
      for (const e of fs.readdirSync(target)) clearReadOnlyTree(path.join(target, e));
    }
  } catch {}
}
function removeTreeRobustSync(target) {
  if (!target) return { ok: true, renamedTo: null, error: null };
  let lastErr = null;
  for (let attempt = 0; attempt < 2; attempt++) { // rmSync itself retries 10x
    try {
      fs.rmSync(target, RM_ROBUST);
      if (!fs.existsSync(target)) return { ok: true, renamedTo: null, error: null };
      lastErr = new Error(`ENOTEMPTY: directory not empty, rmdir '${target}'`);
      lastErr.code = 'ENOTEMPTY';
    } catch (e) { lastErr = e; }
    clearReadOnlyTree(target);
    sleepSyncMs(300 * (attempt + 1));
  }
  // Still there (locked file inside): move it aside so the path is free.
  const aside = `${target}.stale-${Date.now()}`;
  try {
    fs.renameSync(target, aside);
    try { fs.rmSync(aside, RM_ROBUST); } catch {}
    return { ok: true, renamedTo: fs.existsSync(aside) ? aside : null, error: null };
  } catch (e) {
    return { ok: false, renamedTo: null, error: (lastErr && lastErr.message) || (e && e.message) || String(e) };
  }
}
// Return a clean, empty folder at `dir` (or a fresh sibling if the old
// folder is locked solid). Throws only a plain message if even a new
// folder cannot be created.
function prepareFreshDirSync(dir) {
  const r = removeTreeRobustSync(dir);
  if (r.ok && !fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }
  // v1.0.77: fallback stays UNDER dir (update-staging/v<version>/…),
  // never a sibling — staged-path validation requires containment.
  const alt = path.join(dir, `retry-${Date.now()}`);
  try {
    fs.mkdirSync(alt, { recursive: true });
    return alt;
  } catch (e) {
    throw new Error(`old update staging files are still in use and a fresh staging folder could not be created (${(e && e.code) || e}) — nothing was changed, automatic retry will try again`);
  }
}

function httpGet(url, headers, redirectsLeft) {
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(url); } catch (e) { reject(e); return; }
    // v1.0.77 every hop (initial + each redirect) must be HTTPS to an
    // expected GitHub host in packaged builds.
    if (!validateUpdateUrl(u.href)) {
      reject(new Error(`update URL refused (not HTTPS/expected host): ${u.protocol}//${u.hostname}`));
      return;
    }
    const lib = u.protocol === 'http:' ? http : https;
    const req = lib.get(u, { headers: { 'User-Agent': 'Muse-Multi-Updater', ...(headers || {}) } }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && redirectsLeft > 0) {
        res.resume();
        resolve(httpGet(new URL(res.headers.location, u).href, headers, redirectsLeft - 1));
        return;
      }
      resolve(res);
    });
    req.on('error', reject);
    req.setTimeout(30000, () => req.destroy(new Error('request timed out')));
  });
}

// Primary check (v1.0.11): github.com/…/releases/latest answers with a
// redirect to …/releases/tag/vX.Y.Z. Read the Location header WITHOUT
// following it — no api.github.com, so no 60/hour-per-IP rate limit.
// The asset URL follows the fixed naming convention; size is unknown
// until download (Content-Length + staging validation cover integrity).
async function checkViaRedirect(currentVersion) {
  let res;
  try {
    res = await httpGet(UPDATE_LATEST_URL, {}, 0);
  } catch (e) {
    return { detail: `redirect route: could not reach github.com (${(e && e.message) || e})`, route: 'redirect', status: 'error' };
  }
  res.resume();
  const location = res.headers.location || '';
  const m = String(location).match(/\/releases\/tag\/v?(\d+\.\d+\.\d+)/);
  if (![301, 302, 303, 307, 308].includes(res.statusCode) || !m) {
    return {
      detail: `redirect route: github.com answered HTTP ${res.statusCode}${location ? ` (Location: ${location})` : ' with no redirect'}`,
      route: 'redirect', status: 'error',
    };
  }
  const version = m[1];
  if (!isNewer(version, currentVersion)) {
    return { detail: `redirect route: latest release is v${version}`, route: 'redirect', status: 'up-to-date', version };
  }
  const { exeAsset, zipAsset } = assetUrls(version);
  return {
    asset: exeAsset, exeAsset, zipAsset,
    detail: `redirect route: latest release is v${version}`,
    route: 'redirect', status: 'available', version,
  };
}

// Fallback check: the old api.github.com route (rate-limited per IP, so
// only used when the redirect route itself fails).
async function checkViaApi(currentVersion) {
  let res;
  try {
    res = await httpGet(UPDATE_API_URL, { Accept: 'application/vnd.github+json' }, 5);
  } catch (e) {
    return { detail: `api route: could not reach api.github.com (${(e && e.message) || e})`, route: 'api', status: 'error' };
  }
  const chunks = [];
  for await (const c of res) chunks.push(c);
  const body = Buffer.concat(chunks).toString('utf8');
  if (res.statusCode === 404) return { detail: 'api route: HTTP 404 (no release, or repo private)', route: 'api', status: 'no-release' };
  if (res.statusCode !== 200) {
    return { detail: `api route: GitHub answered HTTP ${res.statusCode}${res.statusCode === 403 ? ' (rate limit)' : ''}`, route: 'api', status: 'error' };
  }
  let release;
  try { release = JSON.parse(body); } catch { return { detail: 'api route: unreadable reply', route: 'api', status: 'error' }; }
  const version = String(release.tag_name || '').replace(/^v/i, '');
  if (!parseSemver(version)) return { detail: 'api route: latest release has no version tag', route: 'api', status: 'error' };
  if (!isNewer(version, currentVersion)) return { detail: `api route: latest release is v${version}`, route: 'api', status: 'up-to-date', version };
  const zip = pickAsset(release);
  const exe = pickExeAsset(release);
  if ((!zip || !zip.browser_download_url) && (!exe || !exe.browser_download_url)) {
    return { detail: `api route: release v${version} has no Muse-Multi-Setup-${version}.exe/.zip attached`, route: 'api', status: 'error', version };
  }
  const zipAsset = zip && zip.browser_download_url
    ? { name: zip.name, size: zip.size || 0, url: zip.browser_download_url } : null;
  const exeAsset = exe && exe.browser_download_url
    ? { name: exe.name, size: exe.size || 0, url: exe.browser_download_url } : null;
  return {
    asset: exeAsset || zipAsset, exeAsset, zipAsset,
    detail: `api route: latest release is v${version}`,
    route: 'api', status: 'available', version,
  };
}

// Returns one of:
//   { status: 'available', version, asset: { name, url, size }, route, detail }
//   { status: 'up-to-date', version, route, detail }
//   { status: 'no-release', route, detail }   — nothing published yet
//   { status: 'error', route, detail }        — both routes failed;
//                                               detail is for the log,
//                                               UI shows a plain message
async function checkForUpdate(currentVersion) {
  const first = await checkViaRedirect(currentVersion);
  if (first.status === 'available' || first.status === 'up-to-date') return first;
  const second = await checkViaApi(currentVersion);
  if (second.status !== 'error') {
    return { ...second, detail: `${first.detail}; ${second.detail}` };
  }
  return {
    detail: `${first.detail}; ${second.detail}`,
    route: 'redirect+api', status: 'error',
  };
}

// Download with progress. Verifies the byte count against the known
// size (release metadata via the API route, or Content-Length on the
// redirect route); a short download is an error, never applied.
async function downloadAsset(asset, destPath, onProgress) {
  if (asset.size && asset.size > MAX_DOWNLOAD_BYTES) {
    throw new Error(`Download refused: asset size ${asset.size} over ${MAX_DOWNLOAD_BYTES} byte cap — nothing was changed.`);
  }
  const res = await httpGet(asset.url, { Accept: 'application/octet-stream' }, 5);
  if (res.statusCode !== 200) {
    res.resume();
    throw new Error(`Download failed (HTTP ${res.statusCode}).`);
  }
  const total = asset.size || Number(res.headers['content-length']) || 0;
  if (total > MAX_DOWNLOAD_BYTES) {
    res.resume();
    throw new Error(`Download refused: ${total} bytes over ${MAX_DOWNLOAD_BYTES} byte cap — nothing was changed.`);
  }
  let received = 0;
  await new Promise((resolve, reject) => {
    const out = fs.createWriteStream(destPath);
    res.on('data', (c) => {
      received += c.length;
      if (received > MAX_DOWNLOAD_BYTES) {
        res.destroy(); out.destroy();
        reject(new Error(`Download refused: over ${MAX_DOWNLOAD_BYTES} byte cap — nothing was changed.`));
        return;
      }
      if (onProgress) onProgress(received, total);
    });
    res.on('error', reject);
    out.on('error', reject);
    out.on('finish', resolve);
    res.pipe(out);
  });
  if (total && received !== total) {
    throw new Error(`Download incomplete (${received} of ${total} bytes) — nothing was changed.`);
  }
  return received;
}

function run(cmd, args) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { windowsHide: true }, (err, stdout, stderr) => {
      if (err) reject(new Error(`${cmd} failed: ${String(stderr || err.message).slice(0, 300)}`));
      else resolve(stdout);
    });
  });
}

// Extract a zip into stagingDir. Windows 10+ ships bsdtar (handles zip);
// PowerShell Expand-Archive is the fallback. Linux test VM: unzip/tar.
async function extractZip(zipPath, stagingDir) {
  fs.mkdirSync(stagingDir, { recursive: true });
  const attempts = process.platform === 'win32'
    ? [
      ['tar', ['-xf', zipPath, '-C', stagingDir]],
      ['powershell', ['-NoProfile', '-NonInteractive', '-Command',
        `Expand-Archive -LiteralPath '${zipPath.replace(/'/g, "''")}' -DestinationPath '${stagingDir.replace(/'/g, "''")}' -Force`]],
    ]
    : [
      ['unzip', ['-o', '-q', zipPath, '-d', stagingDir]],
      ['tar', ['-xf', zipPath, '-C', stagingDir]],
    ];
  let lastErr = null;
  for (const [cmd, args] of attempts) {
    try { await run(cmd, args); return; } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error('Could not extract the update zip.');
}

// The staging folder must contain the app (Muse Multi.exe or, in tests,
// a marker). If the zip wrapped everything in one top folder, descend.
function findStagingRoot(stagingDir) {
  const hasExe = (d) => fs.existsSync(path.join(d, 'Muse Multi.exe'));
  if (hasExe(stagingDir)) return stagingDir;
  const entries = fs.readdirSync(stagingDir, { withFileTypes: true }).filter(e => e.isDirectory());
  if (entries.length === 1) {
    const inner = path.join(stagingDir, entries[0].name);
    if (hasExe(inner)) return inner;
  }
  return stagingDir; // apply script validates and rolls back if wrong
}

// ------------------------------------------------------------------
// Apply step (v1.0.60 — PowerShell helper removed).
//
// Owner laptop on v1.0.58: update to v1.0.59 failed with "the update
// helper did not respond", retry and Update click the same. The zip
// fallback helper was a generated PowerShell script
// (powershell.exe -ExecutionPolicy Bypass -File apply-update.ps1 in
// temp) and main.js waited only 5s for its heartbeat. A
// powershell.exe child from temp is exactly what AV / execution
// policy / slow first-start scanning blocks or delays past 5s, and
// the spawn error/exit was never captured, so the failure carried no
// cause. The NSIS route had apparently already failed first (800ms
// spawn gate) and its error was overwritten by the helper error.
//
// FIX: the helper is now updater-apply.js run by the app's own
// Electron exe with ELECTRON_RUN_AS_NODE=1 — no PowerShell anywhere
// in the apply path. The script copy is extracted from the STAGED
// update's resources/app.asar when available (validated: heartbeat
// marker + parses as JS), so an apply fix takes effect on the very
// update that carries it; any failure falls back to the installed
// copy. main.js waits 30s for the heartbeat, spawn error / early
// exit are captured and logged, and a helper that never heartbeats
// is killed and retried ONCE before the route is declared failed.
//
// Running as the install exe: the helper process holds its own exe
// image open, so updater-apply.js renames every destination file
// aside (.update-old, which Windows allows even for a running exe)
// BEFORE copying the new file in, with retries — the v1.0.11 copy-
// over-locked-file loop cannot recur. userData is never touched and
// firebase-config.json / accounts.json beside the exe are preserved.
function extractAsarFile(asarPath, innerPath) {
  const prevNoAsar = process.noAsar;
  process.noAsar = true;
  try {
    const buf = fs.readFileSync(asarPath);
    if (buf.length < 16) return null;
    const headerSize = buf.readUInt32LE(4);
    const jsonLen = buf.readUInt32LE(12);
    if (16 + jsonLen > buf.length) return null;
    let node = JSON.parse(buf.slice(16, 16 + jsonLen).toString('utf8'));
    for (const part of String(innerPath).split('/')) {
      node = node && node.files ? node.files[part] : null;
      if (!node) return null;
    }
    if (node.unpacked || node.offset == null || typeof node.size !== 'number') return null;
    const start = 8 + headerSize + Number(node.offset);
    if (start < 0 || start + node.size > buf.length) return null;
    return buf.slice(start, start + node.size);
  } catch { return null; } finally { process.noAsar = prevNoAsar; }
}

// A staged updater-apply.js is only trusted when it carries the
// heartbeat contract and parses — a truncated/corrupt extraction
// falls back to the installed copy instead of spawning a dead helper.
function isUsableApplyScript(buf) {
  if (!buf || !buf.length) return false;
  const text = buf.toString('utf8');
  if (!text.includes('heartbeat') || !text.includes('apply start')) return false;
  try { new (require('vm').Script)(text); return true; } catch { return false; }
}

// Prepare the detached apply step without spawning it (testable).
// Returns { kind, command, args, env, scriptPath, heartbeatPath,
// source, tmp, logPath } where source is 'staged' when the apply
// script came from the staged update's app.asar, else 'installed'.
// Test hooks: opts.platform, opts.runnerCommand, opts.applyScriptPath.
function prepareApply(opts) {
  const o = opts || {};
  const { exePath, installDir, logPath, pid, relaunchCmd, resultPath, stagingDir, version } = o;
  const platform = o.platform || process.platform;
  const tmp = fs.mkdtempSync(path.join(require('os').tmpdir(), 'muse-multi-update-'));
  const log = logPath || path.join(tmp, 'update.log');
  const heartbeatPath = path.join(tmp, 'apply-heartbeat.txt');
  const asarPath = stagingDir ? path.join(stagingDir, 'resources', 'app.asar') : null;

  let applyCopy = path.join(tmp, 'updater-apply.js');
  let source = 'installed';
  let wrote = false;
  if (o.applyScriptPath) { // VM test hook: explicit helper script
    applyCopy = o.applyScriptPath;
    source = 'override';
    wrote = true;
  } else {
    try {
      const buf = asarPath ? extractAsarFile(asarPath, 'updater-apply.js') : null;
      if (isUsableApplyScript(buf)) {
        fs.writeFileSync(applyCopy, buf);
        wrote = true;
        source = 'staged';
      }
    } catch { /* fall back below */ }
    if (!wrote) fs.copyFileSync(path.join(__dirname, 'updater-apply.js'), applyCopy);
  }

  // Windows: the app's own Electron exe as plain Node. Never
  // powershell.exe (v1.0.60). Elsewhere (VM tests / dev): if we are
  // running inside Electron use the exe the same way, else node.
  let runner = o.runnerCommand || null;
  const env = { ...process.env };
  if (!runner) {
    if (platform === 'win32' && exePath) runner = exePath;
    else if (exePath && fs.existsSync(exePath) && process.versions.electron) runner = exePath;
    else runner = process.execPath;
  }
  if (exePath && runner === exePath) env.ELECTRON_RUN_AS_NODE = '1';
  else if (platform === 'win32' && !o.runnerCommand) env.ELECTRON_RUN_AS_NODE = '1';
  else delete env.ELECTRON_RUN_AS_NODE;

  const args = [applyCopy,
    '--pid', String(pid),
    '--staging', stagingDir,
    '--install', installDir,
    '--version', String(version || ''),
    '--log', log];
  if (resultPath) args.push('--result', resultPath);
  args.push('--heartbeat', heartbeatPath);
  if (relaunchCmd) args.push('--relaunch-cmd', relaunchCmd);
  else if (exePath) args.push('--relaunch', exePath);
  return {
    args, command: runner, env, heartbeatPath,
    kind: platform === 'win32' ? 'electron-node' : 'node',
    logPath: log, platform, scriptPath: applyCopy, source, tmp,
  };
}

function appendApplyLog(logPath, msg) {
  try {
    fs.appendFileSync(logPath, `${new Date().toString()} [updater] ${msg}\n`);
  } catch {}
}

// Spawn the detached apply helper. Spawn error and early exit are
// captured on the returned object (spawnError / exitCode / signal /
// exited) AND written to the update log — v1.0.58 captured neither,
// so "helper did not respond" carried no cause.
function spawnApply(opts) {
  const prepared = prepareApply(opts);
  prepared.spawnError = null;
  prepared.exitCode = null;
  prepared.signal = null;
  prepared.exited = false;
  appendApplyLog(prepared.logPath,
    `apply via ${prepared.kind} (script source: ${prepared.source}, command: ${prepared.command})`);
  let child;
  try {
    child = spawn(prepared.command, prepared.args, {
      detached: true, env: prepared.env, stdio: 'ignore', windowsHide: true,
    });
  } catch (e) {
    prepared.spawnError = (e && e.message) || String(e);
    prepared.exited = true;
    appendApplyLog(prepared.logPath, `apply helper spawn failed: ${prepared.spawnError}`);
    prepared.child = null;
    prepared.childPid = null;
    return prepared;
  }
  prepared.child = child;
  prepared.childPid = child.pid || null;
  child.on('error', (e) => {
    prepared.spawnError = (e && e.message) || String(e);
    appendApplyLog(prepared.logPath, `apply helper spawn error: ${prepared.spawnError}`);
  });
  child.on('exit', (code, signal) => {
    prepared.exited = true;
    prepared.exitCode = code;
    prepared.signal = signal || null;
    appendApplyLog(prepared.logPath,
      `apply helper exited (code ${code}${signal ? `, signal ${signal}` : ''}, pid ${prepared.childPid})`);
  });
  child.unref();
  return prepared;
}

// Wait for the helper heartbeat. Resolves { ok, reason } — ok only
// when the heartbeat file appears; a spawn error or an exit before
// the heartbeat fails fast with that cause instead of burning the
// whole wait (v1.0.60; main.js waits 30s, was 5s).
async function waitForHeartbeat(prepared, waitMs, pollMs) {
  const deadline = Date.now() + (Number(waitMs) || 30000);
  const poll = Number(pollMs) || 200;
  for (;;) {
    if (prepared && prepared.heartbeatPath && fs.existsSync(prepared.heartbeatPath)) {
      return { ok: true, reason: null };
    }
    if (prepared && prepared.spawnError) {
      return { ok: false, reason: `the update helper could not start: ${prepared.spawnError}` };
    }
    if (prepared && prepared.exited) {
      return {
        ok: false,
        reason: `the update helper exited before responding (code ${prepared.exitCode}`
          + `${prepared.signal ? `, signal ${prepared.signal}` : ''})`,
      };
    }
    if (Date.now() >= deadline) {
      return { ok: false, reason: 'the update helper did not respond' };
    }
    await new Promise(r => setTimeout(r, poll));
  }
}

// Spawn the helper and wait for its heartbeat, retrying ONCE if the
// first helper never responds (v1.0.60). A still-running first
// helper is killed before the retry so two helpers can never race
// the copy after the app quits. Returns { ok, prepared, attempts,
// error } — error names both attempts when both fail.
async function spawnApplyWithHeartbeat(opts, hooks) {
  const h = hooks || {};
  const spawnFn = h.spawnApplyFn || spawnApply;
  const waitMs = Number(h.heartbeatWaitMs) || 30000;
  const log = h.log || (() => {});
  let firstError = null;
  for (let attempt = 1; attempt <= 2; attempt++) {
    const prepared = spawnFn(opts);
    const res = await waitForHeartbeat(prepared, waitMs, h.pollMs);
    if (res.ok) return { ok: true, prepared, attempts: attempt, error: null };
    const err = `${res.reason} (attempt ${attempt})`;
    log(`apply heartbeat failed: ${err} — helper pid ${prepared.childPid || 'none'}, `
      + `spawnError=${prepared.spawnError || 'none'}, exitCode=${prepared.exitCode}`);
    if (attempt === 1) {
      firstError = err;
      // Kill a live-but-silent helper before retrying (no copy race).
      if (prepared.child && !prepared.exited) {
        try { prepared.child.kill(); log('killed silent first update helper before retry'); } catch {}
        await new Promise(r => setTimeout(r, 500));
      }
      continue;
    }
    return {
      ok: false, prepared, attempts: attempt,
      error: `the update helper did not respond after 2 attempts: ${firstError}; ${err}`,
    };
  }
  return { ok: false, prepared: null, attempts: 2, error: firstError };
}

// Both update routes failed: keep BOTH causes in the failure
// message/log (v1.0.58 overwrote the NSIS error with the helper
// error, hiding why the first route failed).
function combineRouteErrors(firstKind, firstError, secondKind, secondError) {
  const a = firstError || 'unknown error';
  const b = secondError || 'unknown error';
  return `${firstKind} route failed: ${a}; ${secondKind} route failed: ${b}`;
}

function isInstallDirWritable(installDir) {
  if (!installDir) return { ok: false, error: 'no install folder' };
  const probe = path.join(installDir, `.muse-multi-update-write-test-${process.pid}`);
  try {
    fs.writeFileSync(probe, 'ok');
    fs.rmSync(probe, { force: true, maxRetries: 10, retryDelay: 300 });
    return { ok: true, error: null };
  } catch (e) {
    try { fs.rmSync(probe, { force: true, maxRetries: 10, retryDelay: 300 }); } catch {}
    return { ok: false, error: (e && (e.code || e.message)) || String(e) };
  }
}

// Startup cleanup (v1.0.13): remove renamed-aside leftovers
// (*.update-old / *.old-*) and stale .update-backup-* folders from the
// install folder, e.g. after a failed apply whose rollback could not
// delete locked files. Best-effort; returns how many items were removed.
function cleanupInstallLeftovers(installDir) {
  let removed = 0;
  if (!installDir || !fs.existsSync(installDir)) return 0;
  const walk = (dir) => {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      try {
        if (e.isDirectory() && (e.name.startsWith('.update-backup-') || e.name.includes('.stale-'))) {
          if (removeTreeRobustSync(full).ok) removed += 1;
        } else if (e.isDirectory()) {
          walk(full);
        } else if (e.isFile() && (e.name.endsWith('.update-old') || /\.old-[^/\\]*$/.test(e.name))) {
          fs.rmSync(full, { force: true, maxRetries: 10, retryDelay: 300 });
          removed += 1;
        }
      } catch { /* still locked; next startup retries */ }
    }
  };
  walk(installDir);
  return removed;
}

// Validate an extracted staging folder before it is staged/applied
// (v1.0.11: on the redirect route there is no API size metadata, so
// integrity = complete download + successful extract + this check).
// The staging root must contain the app exe and resources/app.asar, and
// the asar must carry the expected version marker ("version": "X.Y.Z"
// from the packaged package.json). Throws on any mismatch — the caller
// falls back / rolls back, nothing is applied.
function validateStaging(root, version) {
  // In the Electron main process, fs is asar-aware: paths ending in
  // .asar are treated as archives, so existsSync/readFileSync on the
  // staged app.asar would not see the plain file. Disable asar handling
  // for this check (same trick updater-apply.js uses), then restore.
  const prevNoAsar = process.noAsar;
  process.noAsar = true;
  try {
    const exe = path.join(root, 'Muse Multi.exe');
    if (!fs.existsSync(exe)) {
      throw new Error('Downloaded update does not contain Muse Multi.exe — nothing was changed.');
    }
    const asar = path.join(root, 'resources', 'app.asar');
    if (!fs.existsSync(asar)) {
      throw new Error('Downloaded update is missing resources/app.asar — nothing was changed.');
    }
    if (version) {
      const buf = fs.readFileSync(asar);
      const markers = [`"version": "${version}"`, `"version":"${version}"`];
      if (!markers.some(mk => buf.includes(mk))) {
        throw new Error(`Downloaded update is not version ${version} (version marker not found) — nothing was changed.`);
      }
    }
    return true;
  } finally {
    process.noAsar = prevNoAsar;
  }
}

// v1.0.18: a downloaded NSIS installer must look like one before it is
// ever spawned: MZ header + plausible size (the real installer is
// ~80MB; a 404 HTML page or truncated file fails here, nothing runs).
function validateInstaller(installerPath) {
  let st;
  try { st = fs.statSync(installerPath); } catch {
    throw new Error('Downloaded installer is missing — nothing was changed.');
  }
  if (!st.isFile() || st.size < 1024 * 1024) {
    throw new Error(`Downloaded installer is too small (${st.size} bytes) — nothing was changed.`);
  }
  const fd = fs.openSync(installerPath, 'r');
  try {
    const head = Buffer.alloc(2);
    fs.readSync(fd, head, 0, 2, 0);
    if (head[0] !== 0x4d || head[1] !== 0x5a) { // 'MZ'
      throw new Error('Downloaded installer is not a Windows program — nothing was changed.');
    }
  } finally { fs.closeSync(fd); }
  return true;
}

// v1.0.18: spawn the NSIS installer detached so it survives the app
// quitting, and VERIFY the process is actually alive before the caller
// quits. Direct spawn of the installer binary (not via a shell).
// Silent args: /S (electron-builder NSIS), plus --force-run so the app
// relaunches after install even in silent mode.
// v1.0.60: wait window 5s (main.js passed 800ms — an installer slowed
// by AV scanning could exit nonzero / hand off after the gate had
// already declared a route, and the exit code was never logged, so
// the NSIS cause was lost when the zip helper then failed). Spawn
// error, exit code and signal are captured, logged via opts.onLog,
// and returned. Resolves { pid, alive, exitCode, signal, error } —
// alive=false means DO NOT QUIT.
async function spawnInstaller(installerPath, opts) {
  const o = opts || {};
  const args = o.args || ['/S', '--force-run'];
  const waitMs = Number(o.waitMs) || 5000;
  const onLog = typeof o.onLog === 'function' ? o.onLog : () => {};
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  let child;
  try {
    // Test hook (VM): a fake installer script stands in for the NSIS exe.
    const testCmd = envHook('MUSE_MULTI_INSTALLER_CMD'); // v1.0.77 ignored when packaged
    child = spawn(testCmd || installerPath, testCmd ? [installerPath, ...args] : args, {
      detached: true, env, stdio: 'ignore', windowsHide: true,
      cwd: path.dirname(installerPath),
    });
  } catch (e) {
    const error = (e && e.message) || String(e);
    onLog(`NSIS installer spawn failed: ${error}`);
    return { pid: null, alive: false, exitCode: null, signal: null, error };
  }
  let spawnError = null;
  let exited = null;
  let exitSignal = null;
  child.on('error', (e) => {
    spawnError = (e && e.message) || String(e);
    onLog(`NSIS installer spawn error: ${spawnError}`);
  });
  child.on('exit', (code, signal) => {
    exited = code;
    exitSignal = signal || null;
    onLog(`NSIS installer exited (code ${code}${signal ? `, signal ${signal}` : ''}, pid ${child.pid || 'none'})`);
  });
  child.unref();
  const pid = child.pid || null;
  onLog(`NSIS installer spawned (pid ${pid || 'none'}), waiting up to ${Math.round(waitMs / 1000)}s to confirm it started`);
  // v1.0.54: only a spawn error or a NONZERO early exit means the
  // installer did not start. Exit code 0 inside the wait window means
  // it handed off / finished its first stage — the old code treated
  // that as failure, kept the app open, and every retry looped the
  // same way while the installer waited for the app to close.
  const deadline = Date.now() + waitMs;
  while (Date.now() < deadline) {
    if (spawnError) return { pid, alive: false, exitCode: exited, signal: exitSignal, error: spawnError };
    if (exited !== null) {
      return exited === 0
        ? { pid, alive: true, exitedZero: true, exitCode: 0, signal: exitSignal, error: null }
        : { pid, alive: false, exitCode: exited, signal: exitSignal, error: `installer exited immediately (code ${exited}${exitSignal ? `, signal ${exitSignal}` : ''})` };
    }
    await new Promise(r => setTimeout(r, 100));
  }
  if (spawnError) return { pid, alive: false, exitCode: exited, signal: exitSignal, error: spawnError };
  if (exited !== null) {
    return exited === 0
      ? { pid, alive: true, exitedZero: true, exitCode: 0, signal: exitSignal, error: null }
      : { pid, alive: false, exitCode: exited, signal: exitSignal, error: `installer exited immediately (code ${exited}${exitSignal ? `, signal ${exitSignal}` : ''})` };
  }
  let alive = false;
  if (pid) {
    try { process.kill(pid, 0); alive = true; } catch { alive = false; }
  }
  onLog(`NSIS installer ${alive ? `still running after ${Math.round(waitMs / 1000)}s (pid ${pid})` : 'not running after spawn wait'}`);
  return {
    pid, alive, exitCode: exited, signal: exitSignal,
    error: alive ? null : 'installer process not running after spawn',
  };
}

// v1.0.79 NSIS install helper — root cause of the v1.0.78 failure
// ("Failed to uninstall old application files...: 2", owner screenshot
// 2026-12-19): the installer was spawned while the app was still
// alive, AND the v1.0.77 watchdog ran "Muse Multi.exe" itself as
// Node for 90s, locking the exe/DLLs in the install folder, so the
// old-version uninstall could not delete them. Fix: a detached
// helper under cscript.exe (Windows System32 — never locks the
// install folder) that (1) writes a heartbeat, (2) waits for every
// Muse Multi.exe process to exit, killing leftovers only after a
// grace period, (3) only then runs the NSIS installer, retrying up
// to 3 attempts with a kill+wait between them, and (4) relaunches
// the app (new version on success, existing copy if all attempts
// fail) so the owner is never stranded with no app.
function nsisInstallHelperScript(payload) {
  const a = {
    installerPath: String(payload.installerPath || ''),
    args: Array.isArray(payload.args) ? payload.args.map(String) : ['/S', '--force-run'],
    installDirArg: payload.installDirArg ? String(payload.installDirArg) : null,
    exePath: String(payload.exePath || ''),
    version: String(payload.version || ''),
    logPath: payload.logPath ? String(payload.logPath) : null,
    heartbeatPath: String(payload.heartbeatPath || ''),
    attempts: Math.max(1, Math.min(5, Number(payload.attempts) || 3)),
  };
  return [
    '// Muse Multi NSIS install helper (generated v1.0.79, JScript/cscript).',
    'var A = ' + JSON.stringify(a) + ';',
    'var shell = WScript.CreateObject("WScript.Shell");',
    'var fso = WScript.CreateObject("Scripting.FileSystemObject");',
    'function log(m) { try { if (A.logPath) { var f = fso.OpenTextFile(A.logPath, 8, true); f.WriteLine(new Date().toString() + " [updater] install-helper: " + m); f.Close(); } } catch (e) {} }',
    'function heartbeat() { try { if (A.heartbeatPath) { var f = fso.CreateTextFile(A.heartbeatPath, true); f.WriteLine("ok"); f.Close(); } } catch (e) {} }',
    'function q(s) { return "\\"" + String(s).replace(/"/g, "") + "\\""; }',
    'function appCount() {',
    '  try {',
    '    var ex = shell.Exec("tasklist /FI \\"IMAGENAME eq Muse Multi.exe\\" /NH");',
    '    var out = ex.StdOut.ReadAll();',
    '    var n = 0; var idx = 0;',
    '    while ((idx = out.toLowerCase().indexOf("muse multi.exe", idx)) >= 0) { n++; idx += 14; }',
    '    return n;',
    '  } catch (e) { return -1; }',
    '}',
    'function killApp() { try { shell.Run("taskkill /IM \\"Muse Multi.exe\\" /T /F", 0, true); } catch (e) {} }',
    'function waitAppGone(seconds) {',
    '  var waited = 0;',
    '  while (waited < seconds * 1000) { if (appCount() === 0) return true; WScript.Sleep(500); waited += 500; }',
    '  return appCount() === 0;',
    '}',
    'function ensureAppGone() {',
    '  if (waitAppGone(20)) return true;',
    '  log("app still running after grace period — closing leftover Muse Multi processes");',
    '  killApp();',
    '  if (waitAppGone(10)) return true;',
    '  killApp();',
    '  return waitAppGone(10);',
    '}',
    'function launchApp() {',
    '  try { if (A.exePath && fso.FileExists(A.exePath)) { shell.Run(q(A.exePath), 1, false); log("relaunched " + A.exePath); return true; } } catch (e) { log("relaunch failed: " + e.message); }',
    '  return false;',
    '}',
    'heartbeat();',
    'log("started for v" + A.version + " (attempts=" + A.attempts + ") — waiting for app processes to exit before installing");',
    'var installed = false;',
    'for (var attempt = 1; attempt <= A.attempts && !installed; attempt++) {',
    '  if (!ensureAppGone()) log("warning: app processes may still be present on attempt " + attempt);',
    '  var cmd = q(A.installerPath);',
    '  for (var i = 0; i < A.args.length; i++) cmd += " " + A.args[i];',
    '  if (A.installDirArg) cmd += " " + A.installDirArg;', // /D= must be last, unquoted (NSIS)
    '  log("running installer attempt " + attempt + "/" + A.attempts);',
    '  var code = -1;',
    '  try { code = shell.Run(cmd, 0, true); } catch (e) { log("installer run error: " + e.message); }',
    '  log("installer attempt " + attempt + " exited code " + code);',
    '  if (code === 0) { installed = true; break; }',
    '  if (attempt < A.attempts) { killApp(); WScript.Sleep(3000 * attempt); }',
    '}',
    'if (installed) {',
    '  var waited2 = 0;',
    '  while (waited2 < 25000 && appCount() === 0) { WScript.Sleep(1000); waited2 += 1000; }',
    '  if (appCount() === 0) launchApp(); else log("new version running — done");',
    '} else {',
    '  log("all installer attempts failed — relaunching existing app so the owner is not stranded");',
    '  if (appCount() === 0) launchApp();',
    '}',
  ].join('\r\n') + '\r\n';
}
async function spawnNsisInstallHelper(opts) {
  const o = opts || {};
  const onLog = typeof o.onLog === 'function' ? o.onLog : () => {};
  const waitMs = Number(o.waitMs) || 8000;
  const tmp = fs.mkdtempSync(path.join(require('os').tmpdir(), 'muse-multi-install-'));
  const scriptPath = path.join(tmp, 'install-helper.js');
  const heartbeatPath = path.join(tmp, 'heartbeat.txt');
  fs.writeFileSync(scriptPath, nsisInstallHelperScript({ ...o, heartbeatPath }));
  const systemRoot = process.env.SystemRoot || process.env.windir || 'C:\\Windows';
  const cscript = path.join(systemRoot, 'System32', 'cscript.exe');
  const runner = o.runnerCommand || envHook('MUSE_MULTI_CSCRIPT_CMD') || cscript;
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  let child;
  try {
    child = spawn(runner, ['//nologo', '//E:JScript', scriptPath], {
      detached: true, env, stdio: 'ignore', windowsHide: true,
    });
  } catch (e) {
    const error = (e && e.message) || String(e);
    onLog(`NSIS install helper spawn failed: ${error}`);
    return { pid: null, alive: false, heartbeat: false, error, scriptPath };
  }
  let spawnError = null; let exited = null;
  child.on('error', (e) => { spawnError = (e && e.message) || String(e); });
  child.on('exit', (code) => { exited = code; });
  child.unref();
  const pid = child.pid || null;
  const deadline = Date.now() + waitMs;
  while (Date.now() < deadline) {
    if (fs.existsSync(heartbeatPath)) {
      onLog(`NSIS install helper heartbeat seen (pid ${pid || 'none'}) — it waits for app exit, then installs with retries`);
      return { pid, alive: true, heartbeat: true, error: null, scriptPath };
    }
    if (spawnError || exited !== null) break;
    await new Promise(r => setTimeout(r, 100));
  }
  const error = spawnError || (exited !== null
    ? `install helper exited before heartbeat (code ${exited})`
    : 'install helper heartbeat not seen');
  onLog(`NSIS install helper not confirmed: ${error}`);
  return { pid, alive: false, heartbeat: false, error, scriptPath };
}

// v1.0.77 NSIS exit-0 watchdog: an installer that exits 0 inside the
// spawn gate may have handed off (good) or done nothing (fake/no-op:
// app quits, no new version, nothing relaunches — owner stranded).
// A detached one-shot watchdog waits, then: new version marker +
// app running = do nothing; new marker + no app = relaunch new exe
// once; old marker = relaunch the (old) exe once so the app returns
// and update retry logic runs. Exactly one check, never a loop.
function watchdogDecision({ markerVersion, targetVersion, appProcessCount } = {}) {
  const running = Number(appProcessCount) || 0;
  if (markerVersion && String(markerVersion) === String(targetVersion)) {
    return running > 0 ? 'none' : 'relaunch-new';
  }
  return running > 0 ? 'none' : 'relaunch-old';
}
function spawnNsisWatchdog(opts) {
  const o = opts || {};
  const waitMs = Math.max(0, Number(o.waitMs) || 90000);
  const tmp = fs.mkdtempSync(path.join(require('os').tmpdir(), 'muse-multi-watchdog-'));
  const scriptPath = path.join(tmp, 'nsis-watchdog.js');
  const script = `'use strict';
// One-shot NSIS update watchdog (generated v1.0.77). No loop.
const fs = require('fs'); const path = require('path');
const { spawn, execFileSync } = require('child_process');
const a = JSON.parse(process.argv[2] || '{}');
function log(m) { try { if (a.logPath) fs.appendFileSync(a.logPath, new Date().toString() + ' [updater] watchdog: ' + m + '\n'); } catch {} }
setTimeout(() => {
  try {
    let marker = null;
    try {
      const buf = fs.readFileSync(path.join(a.installDir, 'resources', 'app.asar'));
      const m = buf.toString('latin1').match(/"version":\s*"(\d+\.\d+\.\d+)"/);
      marker = m && m[1];
    } catch {}
    let count = 0;
    try {
      if (process.platform === 'win32') {
        const out = execFileSync('tasklist', ['/FI', 'IMAGENAME eq Muse Multi.exe', '/NH'],
          { encoding: 'utf8', windowsHide: true });
        count = Math.max(0, (out.match(/Muse Multi\.exe/gi) || []).length - 1); // minus this watchdog
      }
    } catch {}
    const isNew = marker && String(marker) === String(a.version);
    if (count > 0) { log('app running (marker v' + marker + ') — nothing to do'); return; }
    log((isNew ? 'new version v' + marker + ' installed but not running — relaunching once'
      : 'new version did not appear (marker v' + marker + ', wanted v' + a.version + ') — relaunching existing app once'));
    const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
    spawn(a.exePath, [], { cwd: a.installDir, detached: true, env, stdio: 'ignore' }).unref();
  } catch (e) { log('failed: ' + ((e && e.message) || e)); }
}, ${waitMs});
`;
  fs.writeFileSync(scriptPath, script);
  const runner = o.runnerCommand || o.exePath;
  const env = { ...process.env };
  if (runner === o.exePath && o.exePath) env.ELECTRON_RUN_AS_NODE = '1';
  else delete env.ELECTRON_RUN_AS_NODE;
  const payload = JSON.stringify({ exePath: o.exePath, installDir: o.installDir,
    version: o.version, logPath: o.logPath || null });
  const child = spawn(runner, [scriptPath, payload],
    { detached: true, env, stdio: 'ignore', windowsHide: true });
  child.unref();
  return { pid: child.pid || null, scriptPath, waitMs };
}

module.exports = {
  UPDATE_API_URL, UPDATE_DOWNLOAD_BASE, UPDATE_LATEST_URL, UPDATE_OWNER, UPDATE_REPO,
  MAX_DOWNLOAD_BYTES, PACKAGED_BUILD, envHook, fsyncFileSync, isPackagedBuild,
  validateStagedPaths, validateUpdateUrl,
  assetUrls, checkForUpdate, checkViaApi, checkViaRedirect, cleanupInstallLeftovers,
  combineRouteErrors, downloadAsset, extractAsarFile, extractZip, isInstallDirWritable,
  isUsableApplyScript, findStagingRoot, isNewer, parseSemver, pickAsset, pickExeAsset,
  prepareApply, prepareFreshDirSync, removeTreeRobustSync, spawnApply,
  spawnApplyWithHeartbeat, spawnInstaller, spawnNsisInstallHelper, nsisInstallHelperScript, spawnNsisWatchdog, validateInstaller, validateStaging,
  watchdogDecision,
  waitForHeartbeat,
};
