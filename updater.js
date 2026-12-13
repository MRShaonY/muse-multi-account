// Muse Multi — in-app updater (v1.0.7).
//
// User requirement (2026-12-13): no more manual zip downloads. When an
// update exists, an "Update available" button appears at the top-right of
// the app; one click downloads and installs it inside the app.
//
// Why not electron-updater: the shipped build is a PORTABLE zip (the NSIS
// installer cannot be built on the Linux VM — see HANDOVER). electron-
// updater cannot self-update a portable folder. So this module implements
// the portable equivalent against GitHub Releases:
//   1. check  GET /repos/<owner>/<repo>/releases/latest, compare semver
//   2. download the Muse-Multi-Setup-<version>.zip asset (progress shown,
//      byte size verified against the release metadata)
//   3. extract to a temp staging folder
//   4. hand over to updater-apply.js (detached; the exe runs it as plain
//      Node via ELECTRON_RUN_AS_NODE and locked files are renamed aside):
//      app to exit, backs up the current files, copies the new ones over,
//      restores from backup on any failure, and relaunches the app.
// userData (Muse logins, settings, login gate) is never touched, and an
// existing firebase-config.json / accounts.json beside the exe is
// preserved (the release zip ships placeholders/defaults for those).
//
// HONEST LIMIT: the repo is private, and GitHub's API answers 404 to
// unauthenticated requests for private repos. Until the repo is made
// public (it contains no secrets — firebase-config.json is excluded) or
// the release asset is hosted at a public URL, the checker will report
// "no release found / repo not reachable without sign-in" in Settings and
// stay quiet in the main UI. That is reported, never faked as "up to date".
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const { spawn, execFile } = require('child_process');

const UPDATE_OWNER = 'MRShaonY';
const UPDATE_REPO = 'muse-multi-account';
// Test hook (VM mock release server); unset in normal use.
const UPDATE_API_URL = process.env.MUSE_MULTI_UPDATE_API
  || `https://api.github.com/repos/${UPDATE_OWNER}/${UPDATE_REPO}/releases/latest`;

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
        resolve(httpGet(res.headers.location, headers, redirectsLeft - 1));
        return;
      }
      resolve(res);
    });
    req.on('error', reject);
    req.setTimeout(30000, () => req.destroy(new Error('request timed out')));
  });
}

// Returns one of:
//   { status: 'available', version, asset: { name, url, size } }
//   { status: 'up-to-date', version }         — latest release <= ours
//   { status: 'no-release' }                  — 404: no release published
//                                               yet, or the repo is
//                                               private (API hides it)
//   { status: 'error', message }              — offline / other failure
async function checkForUpdate(currentVersion) {
  let res;
  try {
    res = await httpGet(UPDATE_API_URL, { Accept: 'application/vnd.github+json' }, 5);
  } catch (e) {
    return { message: `Could not reach GitHub (${(e && e.message) || e}).`, status: 'error' };
  }
  const chunks = [];
  for await (const c of res) chunks.push(c);
  const body = Buffer.concat(chunks).toString('utf8');
  if (res.statusCode === 404) return { status: 'no-release' };
  if (res.statusCode !== 200) {
    return { message: `GitHub answered HTTP ${res.statusCode}.`, status: 'error' };
  }
  let release;
  try { release = JSON.parse(body); } catch { return { message: 'GitHub sent an unreadable reply.', status: 'error' }; }
  const version = String(release.tag_name || '').replace(/^v/i, '');
  if (!parseSemver(version)) return { message: 'Latest release has no version tag.', status: 'error' };
  if (!isNewer(version, currentVersion)) return { status: 'up-to-date', version };
  const asset = pickAsset(release);
  if (!asset || !asset.browser_download_url) {
    return { message: `Release v${version} has no Muse-Multi-Setup-${version}.zip file attached.`, status: 'error', version };
  }
  return {
    asset: { name: asset.name, size: asset.size || 0, url: asset.browser_download_url },
    status: 'available',
    version,
  };
}

// Download with progress. Verifies the byte count against the release
// metadata when a size is known; a short download is an error, never
// applied.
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

module.exports = {
  UPDATE_API_URL, UPDATE_OWNER, UPDATE_REPO,
  checkForUpdate, downloadAsset, extractZip, findStagingRoot,
  isNewer, parseSemver, pickAsset, spawnApply,
};
