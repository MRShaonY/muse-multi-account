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
//      On Windows that step is a generated PowerShell script in temp
//      (v1.0.13); elsewhere it is updater-apply.js run as plain Node.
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

// v1.0.18 NSIS-first update: the detached PowerShell apply NEVER ran on
// the user's PC (1.0.15->1.0.16 Program Files and 1.0.16 portable->
// 1.0.17: download+staging+countdown OK, app quit, zero apply log
// lines, no relaunch). A powershell.exe -ExecutionPolicy Bypass -File
// child from temp is exactly what AV/policy/job-objects kill. The
// release's NSIS installer exe is a normal installer binary — spawn IT
// detached, verify it is alive, then quit; it overwrites the per-user
// install and relaunches (runAfterFinish). Zip+PowerShell remains only
// as fallback when no EXE asset exists.
function pickExeAsset(release) {
  const assets = (release && release.assets) || [];
  const version = String((release && release.tag_name) || '').replace(/^v/i, '');
  return assets.find(a => a && a.name === `Muse-Multi-Setup-${version}.exe`) || null;
}
function assetUrls(version) {
  const zipName = `Muse-Multi-Setup-${version}.zip`;
  const exeName = `Muse-Multi-Setup-${version}.exe`;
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
  const alt = `${dir}-retry-${Date.now()}`;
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

// ------------------------------------------------------------------
// Apply step (v1.0.13 fix — the update-apply loop).
//
// ROOT CAUSE (user's real log, 2026-12-14, three failed applies
// v1.0.11 -> v1.0.12): the apply step ran AS the install exe
// (ELECTRON_RUN_AS_NODE, runner = exePath in place), so the apply
// process itself held Muse Multi.exe / icudtl.dat /
// v8_context_snapshot.bin open and mapped. Copying over those files
// failed ("UNKNOWN: unknown error, copyfile ...icudtl.dat"), rollback
// could not restore them either (EBUSY), the old version relaunched,
// the staged update was still "ready", and the user looped forever.
//
// FIX: on Windows the apply step is a generated PowerShell script in
// temp, run detached via powershell.exe. No process from the install
// folder exists while files are copied. The script waits for the app
// pid to exit, backs up, renames each destination aside before
// copying (retries with backoff), preserves firebase-config.json +
// accounts.json beside the exe, verifies the installed app.asar
// version marker, rolls back on any failure, relaunches, and logs
// every step to muse-multi.log with the [updater] prefix.
// Non-Windows (and the VM tests) keep the JS updater-apply.js path.
//
// STAGED LOGIC FIRST: the apply logic is read from the STAGED
// update's resources/app.asar when available (updater.js generator on
// Windows, updater-apply.js elsewhere), so a future apply fix takes
// effect on the very update that carries it instead of one version
// later. Any failure falls back to the installed copy.
function psQuote(value) {
  return "'" + String(value == null ? '' : value).replace(/'/g, "''") + "'";
}

// Minimal asar reader: extract one file's bytes from an .asar archive
// (header JSON at offset 16; file data after 8 + headerSize). Returns
// a Buffer or null. Used to read the staged update's apply logic.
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

// Generate the Windows PowerShell apply script. Pure string building
// (unit-testable on the VM; real Windows copy/rename behaviour is
// only proven on the user's PC). ASCII only, so PowerShell 5.1 reads
// it correctly without a BOM. All paths are embedded single-quoted
// (apostrophes doubled) and used with -LiteralPath.
function buildPowerShellApplyScript(opts) {
  const o = opts || {};
  const lines = [
    '# Muse Multi update apply (generated by updater.js) - runs under',
    '# powershell.exe from temp, never from the install folder, so no',
    '# install file is held open while the new version copies over.',
    "$ErrorActionPreference = 'Stop'",
    'Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue',
    `$PidToWait = ${Number(o.pid) || 0}`,
    `$Staging = ${psQuote(o.stagingDir)}`,
    `$Install = ${psQuote(o.installDir)}`,
    `$Version = ${psQuote(o.version || 'new')}`,
    `$LogPath = ${psQuote(o.logPath)}`,
    `$ResultPath = ${psQuote(o.resultPath)}`,
    `$HeartbeatPath = ${psQuote(o.heartbeatPath)}`,
    `$RelaunchExe = ${psQuote(o.exePath)}`,
    `$RelaunchCmd = ${psQuote(o.relaunchCmd)}`,
    "$Preserve = @('firebase-config.json', 'accounts.json')",
    'if ($Staging.Length -gt 3) { $Staging = $Staging.TrimEnd([char[]]@(92, 47)) }',
    'if ($Install.Length -gt 3) { $Install = $Install.TrimEnd([char[]]@(92, 47)) }',
    '$script:LastCopyError = \'\'',
    'function Log([string]$Msg) {',
    '  $line = (Get-Date).ToUniversalTime().ToString(\'yyyy-MM-ddTHH:mm:ss.fff"Z"\') + \' [updater] \' + $Msg',
    '  try { [IO.File]::AppendAllText($LogPath, $line + "`r`n", (New-Object Text.UTF8Encoding($false))) } catch {}',
    '  Write-Host $line',
    '}',
    'function Ensure-Dir([string]$Dir) {',
    '  if ($Dir -and -not (Test-Path -LiteralPath $Dir)) { [void][IO.Directory]::CreateDirectory($Dir) }',
    '}',
    '# v1.0.15 explicit result file: next launch reads {version, ok,',
    '# error, at} for the install-failed state instead of guessing.',
    'function Write-Result([bool]$Ok, [string]$Err) {',
    '  if (-not $ResultPath) { return }',
    '  try {',
    '    Ensure-Dir ([IO.Path]::GetDirectoryName($ResultPath))',
    '    $obj = [ordered]@{ version = $Version; ok = $Ok; error = $Err; at = (Get-Date).ToUniversalTime().ToString(\'yyyy-MM-ddTHH:mm:ss.fff"Z"\') }',
    '    $json = $obj | ConvertTo-Json -Compress',
    '    [IO.File]::WriteAllText($ResultPath, $json, (New-Object Text.UTF8Encoding($false)))',
    '  } catch { Log "could not write apply result file: $($_.Exception.Message)" }',
    '}',
    '# v1.0.57: non-empty/locked dirs (ENOTEMPTY on the JS side) - clear',
    '# read-only flags, retry, then rename aside so the path is free.',
    'function Remove-WithRetry([string]$Path) {',
    '  for ($i = 0; $i -lt 10; $i++) {',
    '    try {',
    '      if (Test-Path -LiteralPath $Path) {',
    '        try { Get-ChildItem -LiteralPath $Path -Recurse -Force -ErrorAction SilentlyContinue | ForEach-Object { try { $_.IsReadOnly = $false } catch {} } } catch {}',
    '        Remove-Item -LiteralPath $Path -Force -Recurse -ErrorAction Stop',
    '      }',
    '      if (-not (Test-Path -LiteralPath $Path)) { return $true }',
    '    } catch { Start-Sleep -Milliseconds (300 * ($i + 1)) }',
    '  }',
    '  try {',
    '    $aside = $Path + \'.stale-\' + [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()',
    '    Rename-Item -LiteralPath $Path -NewName ([IO.Path]::GetFileName($aside)) -Force -ErrorAction Stop',
    '    Log "moved locked folder aside: $Path -> $aside"',
    '    return $true',
    '  } catch { return $false }',
    '}',
    '# Rename a destination file aside before replacing it (Windows allows',
    '# renaming even a locked exe/DLL); retries cover slow handle release.',
    'function Rename-Aside([string]$Dest) {',
    '  if (-not (Test-Path -LiteralPath $Dest)) { return $true }',
    "  $aside = $Dest + '.update-old'",
    '  [void](Remove-WithRetry $aside)',
    '  for ($i = 0; $i -lt 10; $i++) {',
    '    try {',
    '      Rename-Item -LiteralPath $Dest -NewName ([IO.Path]::GetFileName($aside)) -Force -ErrorAction Stop',
    '      Log "renamed locked file aside: $Dest"',
    '      return $true',
    '    } catch { Start-Sleep -Milliseconds (300 * ($i + 1)) }',
    '  }',
    '  return $false',
    '}',
    'function Copy-WithRetry([string]$Src, [string]$Dest) {',
    '  Ensure-Dir ([IO.Path]::GetDirectoryName($Dest))',
    '  for ($i = 0; $i -lt 10; $i++) {',
    '    try {',
    '      if (Test-Path -LiteralPath $Dest) {',
    '        if (-not (Rename-Aside $Dest)) { throw "could not rename aside: $Dest" }',
    '      }',
    '      Copy-Item -LiteralPath $Src -Destination $Dest -Force -ErrorAction Stop',
    '      return $true',
    '    } catch {',
    '      $script:LastCopyError = $_.Exception.Message',
    '      Start-Sleep -Milliseconds ([Math]::Min(500 * ($i + 1), 3000))',
    '    }',
    '  }',
    '  return $false',
    '}',
    'function Relaunch {',
    '  try {',
    '    if ($RelaunchCmd) {',
    "      Start-Process -FilePath 'cmd.exe' -ArgumentList '/c', $RelaunchCmd -WindowStyle Hidden",
    '      Log "relaunched via command: $RelaunchCmd"',
    '    } elseif ($RelaunchExe) {',
    '      Start-Process -FilePath $RelaunchExe -WorkingDirectory $Install',
    '      Log "relaunched $RelaunchExe"',
    '    }',
    '  } catch { Log "relaunch failed: $($_.Exception.Message) - start Muse Multi manually" }',
    '}',
    '# Any unhandled error: log it, write the result file, relaunch the',
    '# previous version, never leave the user with no app running.',
    'trap {',
    '  $trapMsg = $_.Exception.Message',
    '  Log "ERROR (trap): $trapMsg"',
    '  Write-Result $false $trapMsg',
    '  Relaunch',
    '  exit 1',
    '}',
    '# v1.0.17 heartbeat: FIRST action — main.js quits only after seeing',
    '# this file; no heartbeat in 5s means this script never started and',
    '# the app stays open instead of closing silently.',
    'try { if ($HeartbeatPath) { [IO.File]::WriteAllText($HeartbeatPath, (Get-Date).ToUniversalTime().ToString(\'o\')) } } catch {}',
    'Log "apply start (powershell): version=$Version staging=$Staging install=$Install pid=$PidToWait heartbeat=written"',
    'if (-not (Test-Path -LiteralPath $Staging) -or -not (Test-Path -LiteralPath $Install)) {',
    "  Log 'ERROR: staging or install folder missing - nothing changed.'",
    "  Write-Result $false 'staging or install folder missing'",
    '  Relaunch',
    '  exit 1',
    '}',
    '# Wait for the app to exit (max ~60s) so its files unlock.',
    '# Pid 0 / missing pid: Get-Process -Id 0 is the System process and',
    '# would wait forever - skip the wait instead.',
    'if ($PidToWait -gt 0) {',
    '  $deadline = (Get-Date).AddSeconds(60)',
    '  while ((Get-Date) -lt $deadline) {',
    '    if (-not (Get-Process -Id $PidToWait -ErrorAction SilentlyContinue)) { break }',
    '    Start-Sleep -Milliseconds 400',
    '  }',
    '  if (Get-Process -Id $PidToWait -ErrorAction SilentlyContinue) {',
    "    Log 'ERROR: app did not exit within 60s - update not applied, nothing changed.'",
    "    Write-Result $false 'app did not exit within 60s'",
    '    exit 1',
    '  }',
    '} else { Log \'no app pid given - skipping exit wait\' }',
    'Start-Sleep -Milliseconds 600',
    '$files = @(Get-ChildItem -LiteralPath $Staging -Recurse -File -Force | ForEach-Object { $_.FullName.Substring($Staging.Length).TrimStart([char[]]@(92, 47)) })',
    'if ($files.Count -eq 0) {',
    "  Log 'ERROR: staging folder is empty - nothing changed.'",
    "  Write-Result $false 'staging folder is empty'",
    '  Relaunch',
    '  exit 1',
    '}',
    "$backupDir = Join-Path $Install ('.update-backup-' + $Version)",
    '$replaced = @()',
    '$failed = $null',
    'try {',
    '  [void](Remove-WithRetry $backupDir)',
    '  foreach ($rel in $files) {',
    '    $dest = Join-Path $Install $rel',
    '    $existed = Test-Path -LiteralPath $dest',
    '    if ($existed) {',
    '      if (-not (Copy-WithRetry $dest (Join-Path $backupDir $rel))) { throw "backup failed: $rel ($script:LastCopyError)" }',
    '    }',
    '    $replaced += [pscustomobject]@{ Rel = $rel; Existed = $existed }',
    '  }',
    '  Log "backed up $(@($replaced | Where-Object { $_.Existed }).Count) existing files to $backupDir"',
    '  $copied = 0',
    '  $preserved = 0',
    '  foreach ($rel in $files) {',
    '    $dest = Join-Path $Install $rel',
    '    $dirPart = [IO.Path]::GetDirectoryName($rel)',
    '    $isRoot = (-not $dirPart)',
    '    if ($isRoot -and ($Preserve -contains [IO.Path]::GetFileName($rel)) -and (Test-Path -LiteralPath $dest)) {',
    '      $preserved += 1',
    '      continue',
    '    }',
    '    if (-not (Copy-WithRetry (Join-Path $Staging $rel) $dest)) { throw "copy failed: $rel ($script:LastCopyError)" }',
    '    $copied += 1',
    '  }',
    '  Log "copied $copied files, preserved $preserved user config file(s)"',
    '  # Verify the installed package really is the new version.',
    "  $asar = Join-Path $Install 'resources\\app.asar'",
    '  $markerOk = $false',
    '  if (Test-Path -LiteralPath $asar) {',
    '    $text = [Text.Encoding]::ASCII.GetString([IO.File]::ReadAllBytes($asar))',
    '    if ($text.Contains(\'"version": "\' + $Version + \'"\') -or $text.Contains(\'"version":"\' + $Version + \'"\')) { $markerOk = $true }',
    '  }',
    '  if (-not $markerOk) { throw "installed app.asar does not carry the v$Version version marker" }',
    '  Log "verified installed version marker v$Version"',
    '} catch { $failed = $_.Exception.Message }',
    'if ($failed) {',
    '  Log "ERROR during copy: $failed - rolling back from backup"',
    '  foreach ($r in $replaced) {',
    '    $dest = Join-Path $Install $r.Rel',
    '    try {',
    '      if ($r.Existed) {',
    '        if (-not (Copy-WithRetry (Join-Path $backupDir $r.Rel) $dest)) { Log "rollback could not restore $($r.Rel): $script:LastCopyError" }',
    '      } else { [void](Remove-WithRetry $dest) }',
    '    } catch { Log "rollback could not restore $($r.Rel): $($_.Exception.Message)" }',
    '  }',
    "  Log 'rollback done - previous version restored'",
    '  Write-Result $false $failed',
    '  Relaunch',
    '  exit 1',
    '}',
    '# Best-effort cleanup of renamed-aside leftovers (startup cleanup in',
    '# the app catches anything still locked here).',
    'foreach ($rel in $files) {',
    "  $aside = (Join-Path $Install $rel) + '.update-old'",
    '  if (Test-Path -LiteralPath $aside) { [void](Remove-WithRetry $aside) }',
    '}',
    'Log "update to v$Version applied OK (backup kept at $backupDir)"',
    "  Write-Result $true ''",
    'Relaunch',
    'exit 0',
    '',
  ];
  return lines.join('\r\n');
}

// Prepare the detached apply step without spawning it (testable).
// Returns { kind, command, args, env, scriptPath, source, tmp, logPath }
// where source is 'staged' when the apply logic came from the staged
// update's app.asar, else 'installed'.
function prepareApply(opts) {
  const { exePath, installDir, logPath, pid, relaunchCmd, resultPath, stagingDir, version } = opts || {};
  const platform = (opts && opts.platform) || process.platform;
  const tmp = fs.mkdtempSync(path.join(require('os').tmpdir(), 'muse-multi-update-'));
  const log = logPath || path.join(tmp, 'update.log');
  const heartbeatPath = path.join(tmp, 'apply-heartbeat.txt'); // v1.0.17
  const asarPath = stagingDir ? path.join(stagingDir, 'resources', 'app.asar') : null;

  if (platform === 'win32') {
    // Prefer the staged version's script generator so apply fixes take
    // effect on the update that carries them. The staged updater.js is
    // our own release code (staging already validated: exe + asar
    // version marker); it only requires Node builtins. Any failure
    // (old staging without the generator, unreadable asar) falls back
    // to the installed generator.
    let generator = buildPowerShellApplyScript;
    let source = 'installed';
    try {
      const buf = asarPath ? extractAsarFile(asarPath, 'updater.js') : null;
      if (buf) {
        const stagedPath = path.join(tmp, 'updater-staged.js');
        fs.writeFileSync(stagedPath, buf);
        const staged = require(stagedPath);
        if (staged && typeof staged.buildPowerShellApplyScript === 'function') {
          const probe = staged.buildPowerShellApplyScript({
            exePath, heartbeatPath, installDir, logPath: log, pid, relaunchCmd, resultPath, stagingDir, version,
          });
          // v1.0.17: staged generator must also write the heartbeat, else
          // fall back to the installed generator (which does).
          if (typeof probe === 'string' && probe.includes('apply start (powershell)')
              && probe.includes('HeartbeatPath')) {
            generator = () => probe;
            source = 'staged';
          }
        }
      }
    } catch { /* fall back to installed generator */ }
    const scriptPath = path.join(tmp, 'apply-update.ps1');
    fs.writeFileSync(scriptPath, generator({
      exePath, heartbeatPath, installDir, logPath: log, pid, relaunchCmd, resultPath, stagingDir, version,
    }));
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    return {
      args: ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', scriptPath],
      command: 'powershell.exe', env, heartbeatPath, kind: 'powershell', logPath: log,
      scriptPath, source, tmp,
    };
  }

  // Non-Windows: JS apply step, staged copy preferred.
  let applyCopy = path.join(tmp, 'updater-apply.js');
  let source = 'installed';
  let wrote = false;
  try {
    const buf = asarPath ? extractAsarFile(asarPath, 'updater-apply.js') : null;
    if (buf && buf.length) { fs.writeFileSync(applyCopy, buf); wrote = true; source = 'staged'; }
  } catch { /* fall back below */ }
  if (!wrote) fs.copyFileSync(path.join(__dirname, 'updater-apply.js'), applyCopy);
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
    '--log', log];
  if (resultPath) args.push('--result', resultPath);
  args.push('--heartbeat', heartbeatPath); // v1.0.17
  if (relaunchCmd) args.push('--relaunch-cmd', relaunchCmd);
  else if (exePath) args.push('--relaunch', exePath);
  return { args, command: runner, env, heartbeatPath, kind: 'node', logPath: log, scriptPath: applyCopy, source, tmp };
}

// Spawn the detached apply step and return; the caller then quits the app.
function spawnApply(opts) {
  const prepared = prepareApply(opts);
  try {
    fs.appendFileSync(prepared.logPath,
      `${new Date().toISOString()} [updater] apply via ${prepared.kind} (script source: ${prepared.source})\n`);
  } catch {}
  const child = spawn(prepared.command, prepared.args, {
    detached: true, env: prepared.env, stdio: 'ignore', windowsHide: true,
  });
  child.on('error', (e) => {
    try { fs.appendFileSync(prepared.logPath, `${new Date().toISOString()} [updater] spawn failed: ${(e && e.message) || e}\n`); } catch {}
  });
  child.unref();
  prepared.childPid = child.pid || null;
  return prepared; // v1.0.17: caller watches prepared.heartbeatPath
}

// v1.0.17 install-folder writable probe: per-machine installs (e.g.
// C:\\Program Files, Users = ReadAndExecute) cannot be updated by the
// non-elevated apply. Probe-write a temp file and remove it.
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
// quits. Direct spawn of the installer binary (not via PowerShell, not
// via a shell): the PowerShell-from-temp child is what never survived
// on the user's PC. Silent args: /S (electron-builder NSIS), plus
// --force-run so the app relaunches after install even in silent mode.
// Resolves { pid, alive } — alive=false means DO NOT QUIT.
async function spawnInstaller(installerPath, opts) {
  const o = opts || {};
  const args = o.args || ['/S', '--force-run'];
  const waitMs = Number(o.waitMs) || 2000;
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  let child;
  try {
    // Test hook (VM): a fake installer script stands in for the NSIS exe.
    const testCmd = process.env.MUSE_MULTI_INSTALLER_CMD;
    child = spawn(testCmd || installerPath, testCmd ? [installerPath, ...args] : args, {
      detached: true, env, stdio: 'ignore', windowsHide: true,
      cwd: path.dirname(installerPath),
    });
  } catch (e) {
    return { pid: null, alive: false, error: (e && e.message) || String(e) };
  }
  let spawnError = null;
  let exited = null;
  child.on('error', (e) => { spawnError = (e && e.message) || String(e); });
  child.on('exit', (code) => { exited = code; });
  child.unref();
  const pid = child.pid || null;
  // v1.0.54: only a spawn error or a NONZERO early exit means the
  // installer did not start. Exit code 0 inside the wait window means
  // it handed off / finished its first stage — the old code treated
  // that as failure, kept the app open, and every retry looped the
  // same way while the installer waited for the app to close.
  const deadline = Date.now() + waitMs;
  while (Date.now() < deadline) {
    if (spawnError) return { pid, alive: false, error: spawnError };
    if (exited !== null) {
      return exited === 0
        ? { pid, alive: true, exitedZero: true, error: null }
        : { pid, alive: false, error: `installer exited immediately (code ${exited})` };
    }
    await new Promise(r => setTimeout(r, 100));
  }
  if (spawnError) return { pid, alive: false, error: spawnError };
  if (exited !== null) {
    return exited === 0
      ? { pid, alive: true, exitedZero: true, error: null }
      : { pid, alive: false, error: `installer exited immediately (code ${exited})` };
  }
  let alive = false;
  if (pid) {
    try { process.kill(pid, 0); alive = true; } catch { alive = false; }
  }
  return { pid, alive, error: alive ? null : 'installer process not running after spawn' };
}

module.exports = {
  UPDATE_API_URL, UPDATE_DOWNLOAD_BASE, UPDATE_LATEST_URL, UPDATE_OWNER, UPDATE_REPO,
  assetUrls, buildPowerShellApplyScript, checkForUpdate, checkViaApi, checkViaRedirect,
  cleanupInstallLeftovers, downloadAsset, extractAsarFile, extractZip, isInstallDirWritable,
  findStagingRoot, isNewer, parseSemver, pickAsset, pickExeAsset, prepareApply, prepareFreshDirSync,
  removeTreeRobustSync, spawnApply,
  spawnInstaller, validateInstaller, validateStaging,
};
