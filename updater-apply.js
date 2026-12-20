// Muse Multi — update apply step (v1.0.6; Windows helper since
// v1.0.60; self-re-exec + identical-skip since v1.0.81). Plain Node,
// no Electron APIs. main.js extracts this script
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
const crypto = require('crypto');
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
// v1.0.81: chunked stream copy. On the owner's laptop the v1.0.80
// zip apply died with UNKNOWN from copyFileSync (staging icudtl.dat
// -> install icudtl.dat) and rolled back; a plain read/write loop
// does not take the same Windows copy path and lands where
// CopyFile refuses. Used as fallback on UNKNOWN only.
function streamCopySync(src, dest) {
  const inFd = fs.openSync(src, 'r');
  try {
    const outFd = fs.openSync(dest, 'w');
    try {
      const buf = Buffer.alloc(1024 * 1024);
      let n;
      while ((n = fs.readSync(inFd, buf, 0, buf.length, null)) > 0) {
        let off = 0;
        while (off < n) off += fs.writeSync(outFd, buf, off, n - off, null);
      }
      fs.fsyncSync(outFd);
    } finally { fs.closeSync(outFd); }
  } finally { fs.closeSync(inFd); }
  if (fs.statSync(dest).size !== fs.statSync(src).size) {
    throw new Error(`stream copy size mismatch: ${src} -> ${dest}`);
  }
}
function copyFileEnsured(src, dest) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  try {
    fs.copyFileSync(src, dest);
  } catch (e) {
    if (!e || e.code !== 'UNKNOWN') throw e;
    log(`copyFileSync UNKNOWN for ${path.basename(dest)} — stream-copy fallback`);
    streamCopySync(src, dest);
    return;
  }
  try { const fd = fs.openSync(dest, 'r+'); fs.fsyncSync(fd); fs.closeSync(fd); } catch {}
}
// v1.0.81: identical = same size + same sha256 (chunked, the exe is
// ~186MB). Identical files are never backed up or copied, so locked
// unchanged .dat/DLLs/exe cannot fail the apply (the v1.0.80 UNKNOWN
// was exactly such a file). Any read error => not identical, the
// rename-aside copy path handles it as before.
function sha256FileSync(file) {
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(1024 * 1024);
    let n;
    while ((n = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
      hash.update(buf.subarray(0, n));
    }
  } finally { fs.closeSync(fd); }
  return hash.digest('hex');
}
function filesIdentical(src, dest) {
  try {
    const a = fs.statSync(src);
    const b = fs.statSync(dest);
    if (!a.isFile() || !b.isFile() || a.size !== b.size) return false;
    return sha256FileSync(src) === sha256FileSync(dest);
  } catch { return false; }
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
    // v1.0.81 plan first: preserved user config and identical files
    // (size+sha256) are neither backed up nor copied.
    const plan = files.map((rel) => {
      const dest = path.join(INSTALL, rel);
      const existed = fs.existsSync(dest);
      const preservedFile = existed && PRESERVE.has(path.basename(rel)) && path.dirname(rel) === '.';
      const identical = existed && !preservedFile
        && filesIdentical(path.join(STAGING, rel), dest);
      if (identical) log(`skipped identical file (not copied): ${rel}`);
      return { rel, existed, preservedFile, identical };
    });
    for (const item of plan) {
      if (item.preservedFile || item.identical) continue;
      if (item.existed) copyFileEnsured(path.join(INSTALL, item.rel), path.join(backupDir, item.rel));
      replaced.push({ existed: item.existed, rel: item.rel });
    }
    log(`backed up ${replaced.filter(r => r.existed).length} existing files to ${backupDir}`);
    // 2) Copy the new files over (preserving user config files).
    phase = 'copy';
    let copied = 0;
    let preserved = 0;
    let skippedIdentical = 0;
    for (const item of plan) {
      if (item.preservedFile) { preserved += 1; continue; }
      if (item.identical) { skippedIdentical += 1; continue; }
      copyWithRenameAside(path.join(STAGING, item.rel), path.join(INSTALL, item.rel), item.rel);
      copiedFiles.push({ rel: item.rel, existed: item.existed });
      copied += 1;
    }
    phase = 'verify';
    log(`copied ${copied} files, skipped ${skippedIdentical} identical, preserved ${preserved} user config file(s)`);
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

// v1.0.81 self-re-exec: this helper was spawned via the INSTALL exe
// (v1.0.77's updater does that), so this process locks the install
// exe/DLLs/.dat it must replace — the v1.0.80 apply died UNKNOWN
// copying icudtl.dat over the locked install copy. The staged
// updater-apply.js IS extracted from the staged asar by v1.0.77, so
// this fix helps the transition itself: heartbeat first (main.js
// quits only after seeing it), then re-exec THIS script via the
// STAGED 'Muse Multi.exe' with ELECTRON_RUN_AS_NODE=1 and the same
// args; the original exits, unlocking every install file. Env guard
// MUSE_MULTI_APPLY_REEXEC=1 stops loops. If the staged exe cannot
// start (spawn error / early exit with no result written), fall back
// to applying in this process exactly as before.
function resultWritten() {
  if (!RESULT) return false;
  try {
    const rec = JSON.parse(fs.readFileSync(RESULT, 'utf8'));
    return !!rec && String(rec.version) === String(VERSION);
  } catch { return false; }
}
function runMain() {
  try { main(); } catch (e) {
    log(`ERROR (uncaught): ${(e && e.message) || e}`);
    writeResult(false, (e && e.message) || String(e));
    relaunch();
    process.exit(1);
  }
}
function maybeReexecFromStagedExe() {
  // Heartbeat FIRST, before any re-exec: main.js quits on seeing it.
  try { if (HEARTBEAT) fs.writeFileSync(HEARTBEAT, new Date().toISOString()); } catch {}
  const forced = process.env.MUSE_MULTI_APPLY_REEXEC_FORCE === '1'; // VM test hook
  if (process.env.MUSE_MULTI_APPLY_REEXEC === '1') return runMain();
  if (!STAGING || (process.platform !== 'win32' && !forced)) return runMain();
  const exeName = args.relaunch ? path.basename(args.relaunch) : 'Muse Multi.exe';
  const stagedExe = path.join(STAGING, exeName);
  const norm = (p) => path.resolve(String(p || '')).toLowerCase();
  if (!fs.existsSync(stagedExe) || norm(stagedExe) === norm(process.execPath)) return runMain();
  let child = null;
  try {
    child = spawn(stagedExe, process.argv.slice(1), {
      detached: true,
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', MUSE_MULTI_APPLY_REEXEC: '1' },
      stdio: 'ignore',
      windowsHide: true,
    });
  } catch (e) {
    log(`re-exec from staged exe failed to spawn (${(e && e.message) || e}) — applying in this process`);
    return runMain();
  }
  let settled = false;
  // Error handler attached BEFORE any return path: a spawn failure
  // emits 'error' asynchronously, and unhandled it would crash this
  // process even after the in-process fallback applied the update.
  child.on('error', (e) => {
    if (settled) return;
    log(`re-exec spawn error (${(e && e.message) || e}) — applying in this process`);
    settled = true;
    runMain();
  });
  if (!child.pid) {
    log('re-exec from staged exe produced no pid — applying in this process');
    settled = true;
    return runMain();
  }
  log(`re-exec: staged exe helper pid=${child.pid} (${stagedExe}); original helper pid=${process.pid} exits to unlock install files`);
  const grace = setTimeout(() => {
    if (settled) return;
    settled = true;
    try { child.unref(); } catch {}
    process.exit(0); // staged helper owns the apply now
  }, 1500);
  const childGone = (why) => {
    if (settled) return;
    settled = true;
    clearTimeout(grace);
    if (resultWritten()) {
      // Child already handled the apply (success or rolled-back
      // failure + relaunch): never apply twice.
      log(`re-exec helper finished early (${why}) with result written — original exits`);
      process.exit(0);
    }
    log(`re-exec helper died early (${why}) with no result — applying in this process`);
    runMain();
  };
  child.on('exit', (code, signal) => childGone(`exit code ${code}${signal ? ` signal ${signal}` : ''}`));
}

maybeReexecFromStagedExe();
