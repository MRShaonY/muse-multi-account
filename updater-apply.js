// Muse Multi — update apply step (v1.0.6; Windows helper since
// v1.0.60). Plain Node, no Electron APIs. main.js extracts this script
// from the STAGED update's app.asar (fallback: installed copy) to temp
// and spawns it detached via the app's own Electron exe with
// ELECTRON_RUN_AS_NODE=1 — no PowerShell (the v1.0.13 PowerShell
// helper never responded on the owner's v1.0.58 laptop: heartbeat
// timeout, retry and click the same). Because the helper runs AS the
// install exe, its own image/DLLs are locked: every destination file
// is renamed aside (.update-old — Windows allows renaming a running
// exe) BEFORE the new file copies in, with retries, so the v1.0.11
// copy-over-locked-file loop cannot recur.
//
// Steps: wait for the app process to exit → back up every file that will
// be replaced into <install>/.update-backup-<version>/ → copy the staged
// new files over the install folder → relaunch. Any failure mid-copy
// restores the backup, so the app is never left half-updated.
// Preserved (never overwritten when they already exist beside the exe):
//   firebase-config.json — the user's real Firebase config; the release
//                          zip ships an empty placeholder
//   accounts.json        — account names/colors the user edited
// userData (Muse logins, settings, login gate) lives elsewhere and is
// never touched.
'use strict';
process.noAsar = true; // copying resources/app.asar must be a plain file copy,
// not Electron's asar-archive-aware fs (which rejects it as 'Invalid package')
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const args = {};
for (let i = 2; i < process.argv.length; i += 2) {
  args[process.argv[i].replace(/^--/, '')] = process.argv[i + 1];
}
const PID = Number(args.pid) || 0;
const STAGING = args.staging;
const INSTALL = args.install;
const VERSION = args.version || 'new';
const LOG = args.log;
const RESULT = args.result; // v1.0.15 explicit {version, ok, error, at}
const HEARTBEAT = args.heartbeat; // v1.0.17 first-action heartbeat file
const PRESERVE = new Set(['firebase-config.json', 'accounts.json']);

function log(msg) {
  const line = `${new Date().toISOString()} [updater] ${msg}\n`;
  try { if (LOG) fs.appendFileSync(LOG, line); } catch {}
  try { process.stdout.write(line); } catch {}
}
function writeResult(ok, error) {
  if (!RESULT) return;
  try {
    fs.mkdirSync(path.dirname(RESULT), { recursive: true });
    fs.writeFileSync(RESULT, JSON.stringify({
      version: VERSION, ok: !!ok, error: error || '', at: new Date().toISOString(),
    }));
  } catch (e) { log(`could not write apply result file: ${(e && e.message) || e}`); }
}
function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}
function pidAlive(pid) {
  if (!pid) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}
function walk(dir, base, out) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    const rel = path.relative(base, full);
    if (e.isDirectory()) walk(full, base, out);
    else if (e.isFile()) out.push(rel);
  }
  return out;
}
function copyFileEnsured(src, dest) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
  try { const fd = fs.openSync(dest, 'r+'); fs.fsyncSync(fd); fs.closeSync(fd); } catch {}
}
// v1.0.60: rename the destination aside BEFORE copying over it. The
// helper runs as the install exe, so Muse Multi.exe / DLLs /
// icudtl.dat / v8_context_snapshot.bin are locked by this very
// process; a direct copy over them fails (v1.0.11 loop), but Windows
// allows renaming a running exe. Retries cover slow handle release
// and antivirus scans. Returns true when the copy landed.
function copyWithRenameAside(src, dest, rel) {
  let lastErr = null;
  for (let attempt = 0; attempt < 10; attempt++) {
    try {
      if (fs.existsSync(dest)) {
        const aside = dest + '.update-old';
        try { fs.rmSync(aside, { force: true, recursive: true, maxRetries: 10, retryDelay: 300 }); } catch {}
        try {
          fs.renameSync(dest, aside);
          if (attempt === 0) log(`renamed existing file aside: ${rel}`);
        } catch (e) {
          // Rename failed (still locked solid): try the plain copy
          // anyway — it may succeed for unlocked files.
          lastErr = e;
        }
      }
      copyFileEnsured(src, dest);
      return true;
    } catch (e) {
      lastErr = e;
      sleepSync(Math.min(500 * (attempt + 1), 3000));
    }
  }
  if (lastErr) throw lastErr;
  return false;
}

function main() {
  // v1.0.17 heartbeat FIRST: main.js quits only after seeing this file.
  try { if (HEARTBEAT) fs.writeFileSync(HEARTBEAT, new Date().toISOString()); } catch {}
  log(`apply start: version=${VERSION} staging=${STAGING} install=${INSTALL} pid=${PID} helperPid=${process.pid} heartbeat=written`);
  if (!STAGING || !INSTALL || !fs.existsSync(STAGING) || !fs.existsSync(INSTALL)) {
    log('ERROR: staging or install folder missing — nothing changed.');
    writeResult(false, 'staging or install folder missing');
    relaunch();
    process.exit(1);
  }
  // Wait for the app to exit (max ~60s) so its files unlock.
  const deadline = Date.now() + 60000;
  while (pidAlive(PID) && Date.now() < deadline) sleepSync(400);
  if (pidAlive(PID)) {
    log('ERROR: app did not exit within 60s — update not applied, nothing changed.');
    writeResult(false, 'app did not exit within 60s');
    process.exit(1); // app still running: do not relaunch a second copy
  }
  sleepSync(600); // let Windows release file handles

  const files = walk(STAGING, STAGING, []);
  if (!files.length) {
    log('ERROR: staging folder is empty — nothing changed.');
    writeResult(false, 'staging folder is empty');
    relaunch();
    process.exit(1);
  }
  const backupDir = path.join(INSTALL, `.update-backup-${VERSION}`);
  const replaced = []; // { rel, existed } backed up (not yet replaced)
  const copiedFiles = []; // v1.0.77 actually replaced — rollback touches ONLY these
  let phase = 'backup'; // backup -> copy -> verify
  try {
    // 1) Back up everything we are about to replace.
    // v1.0.57: non-empty/locked backup dir must not kill the apply
    // (ENOTEMPTY) — retrying remove, then rename aside.
    try { fs.rmSync(backupDir, { force: true, recursive: true, maxRetries: 10, retryDelay: 300 }); } catch {}
    if (fs.existsSync(backupDir)) {
      try { fs.renameSync(backupDir, `${backupDir}.stale-${Date.now()}`); } catch {}
    }
    for (const rel of files) {
      const dest = path.join(INSTALL, rel);
      const existed = fs.existsSync(dest);
      if (existed) copyFileEnsured(dest, path.join(backupDir, rel));
      replaced.push({ existed, rel });
    }
    log(`backed up ${replaced.filter(r => r.existed).length} existing files to ${backupDir}`);
    // 2) Copy the new files over (preserving user config files).
    phase = 'copy';
    let copied = 0;
    let preserved = 0;
    for (const rel of files) {
      const dest = path.join(INSTALL, rel);
      if (PRESERVE.has(path.basename(rel)) && path.dirname(rel) === '.' && fs.existsSync(dest)) {
        preserved += 1;
        continue;
      }
      copyWithRenameAside(path.join(STAGING, rel), dest, rel);
      copiedFiles.push(replaced.find(r => r.rel === rel) || { rel, existed: false });
      copied += 1;
    }
    phase = 'verify';
    log(`copied ${copied} files, preserved ${preserved} user config file(s)`);
    // Verify the installed package really is the new version before
    // declaring success (version marker in the installed asar).
    const asar = path.join(INSTALL, 'resources', 'app.asar');
    let markerOk = false;
    try {
      const buf = fs.readFileSync(asar);
      markerOk = buf.includes(`"version": "${VERSION}"`) || buf.includes(`"version":"${VERSION}"`);
    } catch {}
    if (!markerOk) throw new Error(`installed app.asar does not carry the v${VERSION} version marker`);
    log(`verified installed version marker v${VERSION}`);
  } catch (e) {
    // v1.0.77 rollback ONLY files actually replaced (phase tracking):
    // a backup-phase failure touched nothing; a copy-phase failure
    // must not overwrite/delete files never reached or preserved
    // user config.
    log(`ERROR during ${phase}: ${(e && e.message) || e} — rolling back ${copiedFiles.length} replaced file(s) from backup`);
    for (const { existed, rel } of [...copiedFiles].reverse()) {
      const dest = path.join(INSTALL, rel);
      try {
        if (existed) copyWithRenameAside(path.join(backupDir, rel), dest, rel);
        else fs.rmSync(dest, { force: true, recursive: true, maxRetries: 10, retryDelay: 300 });
      } catch (e2) { log(`rollback could not restore ${rel}: ${(e2 && e2.message) || e2}`); }
    }
    log('rollback done — previous version restored');
    writeResult(false, (e && e.message) || String(e));
    relaunch();
    process.exit(1);
  }
  // Best-effort cleanup of renamed-aside leftovers; the app's startup
  // cleanup catches anything still locked here.
  for (const { rel } of copiedFiles) {
    try { fs.rmSync(path.join(INSTALL, rel) + '.update-old', { force: true, recursive: true, maxRetries: 10, retryDelay: 300 }); } catch {}
  }
  log(`update to v${VERSION} applied OK (backup kept at ${backupDir})`);
  writeResult(true, '');
  relaunch();
}

function relaunch() {
  // This apply step itself runs via the exe with ELECTRON_RUN_AS_NODE=1;
  // the relaunched app must NOT inherit that, or Electron starts as
  // plain Node instead of the app (found by the v1.0.9 VM test).
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  try {
    if (args['relaunch-cmd']) {
      spawn(args['relaunch-cmd'], { detached: true, env, shell: true, stdio: 'ignore' }).unref();
      log(`relaunched via command: ${args['relaunch-cmd']}`);
    } else if (args.relaunch) {
      spawn(args.relaunch, [], { cwd: INSTALL, detached: true, env, stdio: 'ignore' }).unref();
      log(`relaunched ${args.relaunch}`);
    }
  } catch (e) {
    log(`relaunch failed: ${(e && e.message) || e} — start Muse Multi manually`);
  }
}

try { main(); } catch (e) {
  log(`ERROR (uncaught): ${(e && e.message) || e}`);
  writeResult(false, (e && e.message) || String(e));
  relaunch();
  process.exit(1);
}
