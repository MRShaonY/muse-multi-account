// Muse Multi — update apply step (v1.0.6; Windows path replaced in
// v1.0.13). Plain Node, no Electron APIs. On WINDOWS this script is no
// longer used: running it AS the install exe held Muse Multi.exe /
// icudtl.dat / v8_context_snapshot.bin open, copies over them failed,
// rollback failed too, and the update looped (user log 2026-12-14).
// Windows now uses a generated PowerShell script (updater.js
// buildPowerShellApplyScript) run by powershell.exe from temp. This JS
// path remains for non-Windows and the VM tests; main.js copies it to
// temp (preferring the staged update's copy) and spawns it detached.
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
}

function main() {
  // v1.0.17 heartbeat FIRST: main.js quits only after seeing this file.
  try { if (HEARTBEAT) fs.writeFileSync(HEARTBEAT, new Date().toISOString()); } catch {}
  log(`apply start: version=${VERSION} staging=${STAGING} install=${INSTALL} pid=${PID} heartbeat=written`);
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
  const replaced = []; // { rel, existed }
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
    let copied = 0;
    let preserved = 0;
    for (const rel of files) {
      const dest = path.join(INSTALL, rel);
      if (PRESERVE.has(path.basename(rel)) && path.dirname(rel) === '.' && fs.existsSync(dest)) {
        preserved += 1;
        continue;
      }
      // A locked file (the running exe/DLLs, antivirus scan) is renamed
      // aside first — Windows allows renaming a running exe — then the
      // new file copies in. Retries cover slow handle release.
      let lastErr = null;
      for (let attempt = 0; attempt < 10; attempt++) {
        try { copyFileEnsured(path.join(STAGING, rel), dest); lastErr = null; break; } catch (e) {
          lastErr = e;
          try {
            const aside = dest + '.update-old';
            fs.rmSync(aside, { force: true, recursive: true, maxRetries: 10, retryDelay: 300 });
            fs.renameSync(dest, aside);
            log(`renamed locked file aside: ${rel}`);
          } catch {}
          sleepSync(500);
        }
      }
      if (lastErr) throw lastErr;
      copied += 1;
    }
    log(`copied ${copied} files, preserved ${preserved} user config file(s)`);
    // Verify the installed package really is the new version before
    // declaring success (same marker check as the PowerShell path).
    const asar = path.join(INSTALL, 'resources', 'app.asar');
    let markerOk = false;
    try {
      const buf = fs.readFileSync(asar);
      markerOk = buf.includes(`"version": "${VERSION}"`) || buf.includes(`"version":"${VERSION}"`);
    } catch {}
    if (!markerOk) throw new Error(`installed app.asar does not carry the v${VERSION} version marker`);
    log(`verified installed version marker v${VERSION}`);
  } catch (e) {
    log(`ERROR during copy: ${(e && e.message) || e} — rolling back from backup`);
    for (const { existed, rel } of replaced) {
      const dest = path.join(INSTALL, rel);
      try {
        if (existed) copyFileEnsured(path.join(backupDir, rel), dest);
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
  for (const { rel } of replaced) {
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
