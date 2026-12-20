'use strict';
// v1.0.81 zip-apply lock + fixed-link port regression suite.
// Owner still v1.0.77: v1.0.80 zip apply died UNKNOWN copying
// staging icudtl.dat over the install copy (helper runs AS the
// install exe, locking its own .dat/DLLs), rolled back, old version
// reopened. Fixed link 502 while app open/logged in: companion
// walked 4781-4785 on EADDRINUSE, tunnel only reaches 4780.
// Fixes: updater-apply self-re-exec from staged exe (heartbeat
// first, env guard, fallback in-process), identical files
// (size+sha256) never copied, stream-copy fallback on UNKNOWN,
// companion retries SAME port 4780 with backoff (test mode walks).
// Inert temp fixtures only; the "staged exe" is a copy of node.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const updater = require('../updater');
const companion = require('../companion');
let pass = 0, fail = 0;
async function t(n, f) { try { await f(); pass++; console.log('ok', n); } catch (e) { fail++; console.log('FAIL', n, e.message); } }
const src = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const APPLY = path.join(__dirname, '..', 'updater-apply.js');

function fixture(stagedExe) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mm81-'));
  const staging = path.join(dir, 'staging');
  const install = path.join(dir, 'install');
  fs.mkdirSync(path.join(staging, 'resources'), { recursive: true });
  fs.mkdirSync(path.join(install, 'resources'), { recursive: true });
  if (stagedExe === 'node') fs.copyFileSync(process.execPath, path.join(staging, 'Muse Multi.exe'));
  else fs.writeFileSync(path.join(staging, 'Muse Multi.exe'), stagedExe);
  fs.writeFileSync(path.join(install, 'Muse Multi.exe'), 'old exe');
  const dat = Buffer.alloc(4096, 7);
  fs.writeFileSync(path.join(staging, 'icudtl.dat'), dat);
  fs.writeFileSync(path.join(install, 'icudtl.dat'), dat);
  const oldTime = new Date(Date.now() - 86400000);
  fs.utimesSync(path.join(install, 'icudtl.dat'), oldTime, oldTime);
  fs.writeFileSync(path.join(staging, 'resources', 'app.asar'), 'x "version": "1.0.81" y');
  fs.writeFileSync(path.join(install, 'resources', 'app.asar'), 'x "version": "1.0.77" y');
  fs.writeFileSync(path.join(staging, 'changed.txt'), 'new');
  fs.writeFileSync(path.join(install, 'changed.txt'), 'old');
  fs.writeFileSync(path.join(staging, 'firebase-config.json'), '{"placeholder":true}');
  fs.writeFileSync(path.join(install, 'firebase-config.json'), '{"user":"real"}');
  return { dir, staging, install,
    log: path.join(dir, 'apply.log'), result: path.join(dir, 'result.json'),
    heartbeat: path.join(dir, 'heartbeat.txt') };
}
function runApply(fx, extraEnv) {
  return spawnSync(process.execPath, [APPLY,
    '--pid', '999999', '--staging', fx.staging, '--install', fx.install,
    '--version', '1.0.81', '--log', fx.log, '--result', fx.result,
    '--heartbeat', fx.heartbeat, '--relaunch-cmd', 'true'],
    { encoding: 'utf8', timeout: 60000,
      env: { ...process.env, MUSE_MULTI_APPLY_REEXEC_FORCE: '1', ...extraEnv } });
}

(async () => {
  await t('version 1.0.86 + android 1086', async () => {
    assert.strictEqual(require('../package.json').version, '1.0.86');
    assert.ok(src('package.json').includes('Muse Multi v1.0.86'));
    assert.ok(src('android/app/build.gradle').includes('versionCode 1086'));
    assert.ok(src('android/app/build.gradle').includes("versionName '1.0.86'"));
  });
  await t('assetUrls: Installer exe renamed (Setup exe 404s), Setup zip portable', async () => {
    const u = updater.assetUrls('1.0.81');
    assert.strictEqual(u.zipAsset.name, 'Muse-Multi-Setup-1.0.81.zip');
    assert.strictEqual(u.exeAsset.name, 'Muse-Multi-Installer-1.0.81.exe');
    assert.ok(!u.exeAsset.url.includes('Muse-Multi-Setup-1.0.81.exe'));
  });
  await t('apply source: re-exec guard, heartbeat first, identical skip, stream fallback', async () => {
    const a = src('updater-apply.js');
    assert.ok(a.includes('MUSE_MULTI_APPLY_REEXEC'));
    assert.ok(a.includes("ELECTRON_RUN_AS_NODE: '1'"));
    assert.ok(a.includes('process.argv.slice(1)'), 'same args re-exec');
    assert.ok(a.indexOf('HEARTBEAT') < a.indexOf('maybeReexecFromStagedExe();'));
    const reexec = a.slice(a.indexOf('function maybeReexecFromStagedExe'));
    assert.ok(reexec.indexOf('fs.writeFileSync(HEARTBEAT') < reexec.indexOf('spawn(stagedExe'),
      'heartbeat written before re-exec spawn');
    assert.ok(a.includes('filesIdentical') && a.includes("createHash('sha256')"));
    assert.ok(a.includes('skipped identical file (not copied)'));
    assert.ok(a.includes("e.code !== 'UNKNOWN'") && a.includes('streamCopySync'));
    assert.ok(a.includes('rollback') && a.includes('copiedFiles'));
    // staged script must pass v1.0.77's trust check (heartbeat + apply start)
    assert.ok(a.includes('heartbeat') && a.includes('apply start'));
  });
  await t('functional: re-exec from staged exe applies, identical .dat untouched, config preserved', async () => {
    const fx = fixture('node');
    const before = fs.statSync(path.join(fx.install, 'icudtl.dat')).mtimeMs;
    const r = runApply(fx, {});
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    const log = fs.readFileSync(fx.log, 'utf8');
    assert.ok(log.includes('re-exec: staged exe helper'), log);
    assert.ok(log.includes('skipped identical file (not copied): icudtl.dat'), log);
    assert.strictEqual(fs.statSync(path.join(fx.install, 'icudtl.dat')).mtimeMs, before,
      'identical icudtl.dat must not be recopied');
    assert.strictEqual(fs.readFileSync(path.join(fx.install, 'changed.txt'), 'utf8'), 'new');
    assert.ok(fs.readFileSync(path.join(fx.install, 'resources', 'app.asar'), 'utf8')
      .includes('"version": "1.0.81"'));
    assert.strictEqual(fs.readFileSync(path.join(fx.install, 'firebase-config.json'), 'utf8'),
      '{"user":"real"}', 'user firebase-config preserved');
    assert.ok(fs.statSync(path.join(fx.install, 'Muse Multi.exe')).size > 1000000,
      'staged exe copied over install exe');
    const res = JSON.parse(fs.readFileSync(fx.result, 'utf8'));
    assert.strictEqual(res.ok, true, JSON.stringify(res));
    assert.ok(fs.existsSync(fx.heartbeat));
    fs.rmSync(fx.dir, { recursive: true, force: true });
  });
  await t('functional: staged exe cannot start -> fallback applies in-process', async () => {
    const fx = fixture('not an executable at all');
    const r = runApply(fx, {});
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    const log = fs.readFileSync(fx.log, 'utf8');
    assert.ok(log.includes('applying in this process'), log);
    assert.strictEqual(fs.readFileSync(path.join(fx.install, 'changed.txt'), 'utf8'), 'new');
    const res = JSON.parse(fs.readFileSync(fx.result, 'utf8'));
    assert.strictEqual(res.ok, true, JSON.stringify(res));
    fs.rmSync(fx.dir, { recursive: true, force: true });
  });
  await t('functional: env guard prevents re-exec loop (applies directly)', async () => {
    const fx = fixture('node');
    const r = runApply(fx, { MUSE_MULTI_APPLY_REEXEC: '1' });
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    const log = fs.readFileSync(fx.log, 'utf8');
    assert.ok(!log.includes('re-exec: staged exe helper'), log);
    assert.strictEqual(JSON.parse(fs.readFileSync(fx.result, 'utf8')).ok, true);
    fs.rmSync(fx.dir, { recursive: true, force: true });
  });
  await t('portRetryPlan: real mode same port + backoff, test mode walks, other errors none', async () => {
    const plan = companion.portRetryPlan;
    assert.deepStrictEqual(
      plan({ code: 'EADDRINUSE', port: 4780, basePort: 4780, testMode: false, attempt: 0 }),
      { action: 'retry-same', port: 4780, delayMs: 1000 });
    assert.strictEqual(plan({ code: 'EADDRINUSE', port: 4780, basePort: 4780, attempt: 1 }).delayMs, 2000);
    assert.strictEqual(plan({ code: 'EADDRINUSE', port: 4780, basePort: 4780, attempt: 3 }).delayMs, 8000);
    assert.strictEqual(plan({ code: 'EADDRINUSE', port: 4780, basePort: 4780, attempt: 9 }).delayMs, 15000);
    assert.strictEqual(plan({ code: 'EADDRINUSE', port: 4783, basePort: 4780, attempt: 0 }).port, 4780,
      'never walks in real mode, returns to 4780');
    assert.deepStrictEqual(
      plan({ code: 'EADDRINUSE', port: 4780, basePort: 4780, testMode: true, attempt: 0 }),
      { action: 'walk', port: 4781, delayMs: 800 });
    assert.strictEqual(plan({ code: 'EADDRINUSE', port: 4785, basePort: 4780, testMode: true }).action, 'none');
    assert.strictEqual(plan({ code: 'EACCES', port: 4780, basePort: 4780 }).action, 'none');
  });
  await t('main wiring: same-port retry, no port walk, watchdog health check', async () => {
    const m = src('main.js');
    assert.ok(m.includes('portRetryPlan({'));
    assert.ok(m.includes('retrying SAME port'));
    assert.ok(!m.includes('startCompanion(port + 1)'), 'old 4781-4785 walk gone');
    assert.ok(m.includes('companion socket not listening'));
    assert.ok(m.includes('!companionRetryTimer'), 'watchdogs do not double-start during retry');
  });
  await t('functional: second companion on same port gets EADDRINUSE (retry trigger)', async () => {
    const actions = { getState: () => ({ accounts: [] }) };
    const srv = companion.start(0, 'tok', actions, '1.0.81', {});
    await new Promise(r => srv.on('listening', r));
    try {
      const port = srv.address().port;
      const err = await new Promise(resolve => {
        const srv2 = companion.start(port, 'tok', actions, '1.0.81', {});
        srv2.on('error', resolve);
        srv2.on('listening', () => resolve(null));
      });
      assert.ok(err && err.code === 'EADDRINUSE', String(err && err.code));
      const plan = companion.portRetryPlan(
        { code: err.code, port, basePort: port, testMode: false, attempt: 0 });
      assert.strictEqual(plan.action, 'retry-same');
      assert.strictEqual(plan.port, port);
    } finally { srv.close(); }
  });
  console.log(`\nv81: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
