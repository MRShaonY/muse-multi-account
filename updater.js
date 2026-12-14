// Muse Multi — in-app updater (v1.0.6; check route fixed in v1.0.11).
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
//   4. hand over to updater-apply.js (detached; the exe runs it as plain
//      Node via ELECTRON_RUN_AS_NODE and locked files are renamed aside):
//      app to exit, backs up the current files, copies the new ones over,
//      restores from backup on any failure, and relaunches the app.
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
// Test hooks (VM mock release server); unset in normal use.
const UPDATE_LATEST_URL = process.env.MUSE_MULTI_UPDATE_LATEST
  || `https://github.com/${UPDATE_OWNER}/${UPDATE_REPO}/releases/latest`;
const UPDATE_API_URL = process.env.MUSE_MULTI_UPDATE_API
  || `https://api.github.com/repos/${UPDATE_OWNER}/${UPDATE_REPO}/releases/latest`;
// Asset download base: …/releases/download (derived from the latest URL
// so a mock server only needs the one override; explicit override wins).
const UPDATE_DOWNLOAD_BASE = process.env.MUSE_MULTI_UPDATE_DOWNLOAD_BASE
  || UPDATE_LATEST_URL.replace(/\/latest\/?$/, '/download');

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

function httpGet(url, headers, redirectsLeft) {
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(url); } catch (e) { reject(e); return; }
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
  const name = `Muse-Multi-Setup-${version}.zip`;
  return {
    asset: { name, size: 0, url: `${UPDATE_DOWNLOAD_BASE}/v${version}/${name}` },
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
  const asset = pickAsset(release);
  if (!asset || !asset.browser_download_url) {
    return { detail: `api route: release v${version} has no Muse-Multi-Setup-${version}.zip attached`, route: 'api', status: 'error', version };
  }
  return {
    asset: { name: asset.name, size: asset.size || 0, url: asset.browser_download_url },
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
  const res = await httpGet(asset.url, { Accept: 'application/octet-stream' }, 5);
  if (res.statusCode !== 200) {
    res.resume();
    throw new Error(`Download failed (HTTP ${res.statusCode}).`);
  }
  const total = asset.size || Number(res.headers['content-length']) || 0;
  let received = 0;
  await new Promise((resolve, reject) => {
    const out = fs.createWriteStream(destPath);
    res.on('data', (c) => {
      received += c.length;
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

// Spawn the detached apply step and return; the caller then quits the app.
// The apply script runs from temp copies (exe + script) so nothing in the
// install folder is locked while files are replaced.
function spawnApply({ exePath, installDir, logPath, pid, relaunchCmd, stagingDir, version }) {
  const tmp = fs.mkdtempSync(path.join(require('os').tmpdir(), 'muse-multi-update-'));
  const applySrc = path.join(__dirname, 'updater-apply.js');
  const applyCopy = path.join(tmp, 'updater-apply.js');
  fs.copyFileSync(applySrc, applyCopy);
  // Run the exe IN PLACE as plain Node. A temp copy of the exe cannot
  // run (its DLLs/paks live beside the original). The apply script
  // renames locked files aside before replacing them, which Windows
  // allows even for a running exe.
  let runner = process.execPath;
  const env = { ...process.env };
  if (exePath && fs.existsSync(exePath) && process.versions.electron) {
    runner = exePath;
    env.ELECTRON_RUN_AS_NODE = '1';
  }
  const args = [applyCopy,
    '--pid', String(pid),
    '--staging', stagingDir,
    '--install', installDir,
    '--version', String(version || ''),
    '--log', logPath || path.join(tmp, 'update.log')];
  if (relaunchCmd) args.push('--relaunch-cmd', relaunchCmd);
  else if (exePath) args.push('--relaunch', exePath);
  const child = spawn(runner, args, { detached: true, env, stdio: 'ignore', windowsHide: true });
  child.on('error', (e) => {
    try { fs.appendFileSync(logPath || path.join(tmp, 'update.log'), `${new Date().toISOString()} [updater] spawn failed: ${(e && e.message) || e}\n`); } catch {}
  });
  child.unref();
  return tmp;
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

module.exports = {
  UPDATE_API_URL, UPDATE_DOWNLOAD_BASE, UPDATE_LATEST_URL, UPDATE_OWNER, UPDATE_REPO,
  checkForUpdate, checkViaApi, checkViaRedirect, downloadAsset, extractZip,
  findStagingRoot, isNewer, parseSemver, pickAsset, spawnApply, validateStaging,
};
