'use strict';
// v1.0.55 truly-automatic force update (owner: "why manual update?"):
// 5-min periodic check, companion-request trigger (globally throttled,
// fire-and-forget), tray show/open/restore trigger, saved OFF flags
// migrated ON at startup. Inert fixtures only — no real update runs.
const assert = require('assert'), fs = require('fs'), path = require('path');
const { start } = require('../companion');
let pass = 0, fail = 0;
async function t(n, f) { try { await f(); pass++; console.log('ok', n); } catch (e) { fail++; console.log('FAIL', n, e.message); } }
const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
const comp = fs.readFileSync(path.join(__dirname, '..', 'companion.js'), 'utf8');
const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));

(async () => {
  await t('version 1.0.59', async () => assert.strictEqual(pkg.version, '1.0.59'));
  await t('periodic check every 5 min, env override kept', async () => {
    assert.ok(main.includes('MUSE_MULTI_UPDATE_CHECK_MS) || 5 * 60 * 1000'), '5min interval');
    assert.ok(main.includes("'periodic 5 min'"), 'periodic reason');
    assert.ok(!main.includes('30 * 60 * 1000'), 'no 30min interval left');
  });
  await t('focus debounce <= 5 min, env override kept', async () => {
    assert.ok(main.includes('MUSE_MULTI_UPDATE_FOCUS_DEBOUNCE_MS) || 5 * 60 * 1000'));
  });
  await t('companion trigger: 60s global throttle in main, fire-and-forget', async () => {
    assert.ok(main.includes('MUSE_MULTI_UPDATE_COMPANION_THROTTLE_MS) || 60 * 1000'));
    assert.ok(main.includes('function maybeCheckUpdatesOnCompanionRequest()'));
    assert.ok(main.includes("checkUpdates(false, 'companion request')"));
    assert.ok(main.includes('onRequest: () => maybeCheckUpdatesOnCompanionRequest()'));
    assert.ok(comp.includes('pokeUpdateCheck(); // v1.0.53'));
    assert.ok(comp.includes('updateHookThrottleMs'));
  });
  await t('tray show/open/restore triggers check', async () => {
    assert.ok(main.includes('function maybeCheckUpdatesOnTrayShow(reason)'));
    assert.ok(main.includes('maybeCheckUpdatesOnTrayShow(reason); // v1.0.53'));
    assert.ok(main.includes("maybeCheckUpdatesOnTrayShow('window show')"));
    assert.ok(main.includes("maybeCheckUpdatesOnTrayShow('window restore')"));
    assert.ok(main.includes("showEngineWindow('tray-click')"));
  });
  await t('force flags: saved OFF migrated ON at startup + persisted + logged', async () => {
    assert.ok(main.includes("logEvent('update-force-on'"));
    assert.ok(main.includes('autoDownloadUpdates = true;\n  autoInstallUpdates = true;'));
    assert.ok(!main.includes('autoDownloadUpdates = s.autoDownloadUpdates'));
    assert.ok(main.includes('saveState(); // v1.0.53 persist force-update ON'));
  });
  await t('zero-click install path unchanged (10s grace)', async () => {
    assert.ok(main.includes('MUSE_MULTI_AUTO_INSTALL_DELAY_MS) || 10000'));
    assert.ok(main.includes('maybeScheduleAutoInstall()'));
  });
  await t('mirror page shows plain host update status', async () => {
    assert.ok(main.includes('update: {\n      status: updateState.status'));
    assert.ok(comp.includes('s.update.message'));
    assert.ok(comp.includes("t('connected')"));
  });


  await t('v1.0.55 failure never permanently blocks auto install (backoff retry)', async () => {
    assert.ok(main.includes('function scheduleUpdateAutoRetry(reason)'));
    assert.ok(main.includes('function updateRetryBackoffMs(count)'));
    assert.ok(main.includes('MUSE_MULTI_UPDATE_RETRY_BASE_MS) || 5 * 60 * 1000'));
    assert.ok(!main.includes('if (updateInstallFailure && updateInstallFailure.version === version) return;'));
    assert.ok(main.includes("scheduleUpdateAutoRetry('startup restore')"));
    assert.ok(main.includes("scheduleUpdateAutoRetry('check cycle')"));
  });
  await t('v1.0.55 click retry clears blocks, verifies staging, falls back route', async () => {
    assert.ok(main.includes('autoInstallAttempted.delete(version);'));
    assert.ok(main.includes('files missing — re-downloading'));
    assert.ok(main.includes('falling back to'));
    assert.ok(main.includes('downloadZipAsset(version, urls.zipAsset, versionDir)'));
    assert.ok(main.includes('downloadInstallerAsset(version, urls.exeAsset, versionDir)'));
  });
  await t('v1.0.55 NSIS: exit-0 = started, /D current folder, plain reason', async () => {
    const upd = fs.readFileSync(path.join(__dirname, '..', 'updater.js'), 'utf8');
    assert.ok(upd.includes('exitedZero: true'));
    assert.ok(main.includes('args.push(`/D=${installDir}`)'));
    assert.ok(main.includes('the installer ran but the app reopened on the old version'));
    assert.ok(main.includes('It will retry automatically in about'));
    const ren = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'renderer.js'), 'utf8');
    assert.ok(ren.includes("u.status === 'install-failed'"));
    assert.ok(ren.includes('u.message || t(\'updInstallFailed\')'));
  });
  await t('v1.0.55 spawnInstaller live: exit 0 alive, nonzero not alive', async () => {
    const updater = require('../updater');
    const os = require('os');
    const okScript = path.join(os.tmpdir(), 'mm-fake-installer-ok.sh');
    const badScript = path.join(os.tmpdir(), 'mm-fake-installer-bad.sh');
    fs.writeFileSync(okScript, '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    fs.writeFileSync(badScript, '#!/bin/sh\nexit 3\n', { mode: 0o755 });
    process.env.MUSE_MULTI_INSTALLER_CMD = okScript;
    const r1 = await updater.spawnInstaller('/tmp/fake.exe', { waitMs: 1500 });
    assert.strictEqual(r1.alive, true, JSON.stringify(r1));
    process.env.MUSE_MULTI_INSTALLER_CMD = badScript;
    const r2 = await updater.spawnInstaller('/tmp/fake.exe', { waitMs: 1500 });
    assert.strictEqual(r2.alive, false, JSON.stringify(r2));
    assert.ok(/code 3/.test(r2.error));
    delete process.env.MUSE_MULTI_INSTALLER_CMD;
  });

  // Live companion throttle: hammering (incl. unauthenticated) pokes the
  // hook once per throttle window and never delays/fails responses.
  let pokes = 0;
  const actions = {
    userId: 'owner', onRequest: () => { pokes++; },
    getState: () => ({
      accounts: [{ id: 1, name: 'Inert 1', mirrorShare: true }],
      alwaysAllow: [], needsAllow: [], priorityOrder: [1],
      engine: { live: 0, sleeping: 1, saved: 1 }, version: '1.0.55',
      update: { status: 'up-to-date', version: null, message: 'You are up to date (v1.0.55).', lastCheckedAt: 'x', autoDownload: true, autoInstall: true, asset: { url: 'SECRET-ASSET' } },
    }),
    verifyLoginPassword: (pw) => pw === 'owner-pw',
  };
  const srv = start(0, 'tok', actions, '1.0.55', { updateHookThrottleMs: 400 });
  await new Promise(r => srv.on('listening', r));
  const base = 'http://127.0.0.1:' + srv.address().port;
  try {
    await t('unauthenticated spam pokes hook once, responses unaffected', async () => {
      const rs = await Promise.all(Array.from({ length: 20 }, () => fetch(base + '/api/mirror/state')));
      for (const r of rs) assert.strictEqual(r.status, 401);
      assert.strictEqual(pokes, 1, 'pokes=' + pokes);
    });
    await t('hook pokes again after throttle window', async () => {
      await new Promise(r => setTimeout(r, 450));
      const r = await fetch(base + '/mirror');
      assert.strictEqual(r.status, 200);
      assert.strictEqual(pokes, 2, 'pokes=' + pokes);
    });
    await t('sanitized state carries update status, no asset/secret fields', async () => {
      const pair = await fetch(base + '/api/mirror/pair', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ userId: 'owner', code: srv.mirror.pairingCode(), deviceName: 'test' }),
      });
      const tok = (await pair.json()).sessionToken;
      const r = await fetch(base + '/api/mirror/state', { headers: { 'x-mirror-session': tok } });
      const body = await r.json();
      assert.strictEqual(body.update.status, 'up-to-date');
      assert.strictEqual(body.update.autoInstall, true);
      assert.ok(!JSON.stringify(body).includes('SECRET-ASSET'), 'asset leaked');
    });
  } finally { srv.close(); }


  // v1.0.58 ENOTEMPTY regression (owner v1.0.56 fallback died deleting
  // non-empty staging). Inert temp dirs only.
  const updater57 = require('../updater');
  const os57 = require('os');
  await t('v1.0.58 non-empty nested staging -> prepareFreshDirSync clean', async () => {
    const dir = fs.mkdtempSync(path.join(os57.tmpdir(), 'mm57-'));
    const staging = path.join(dir, 'v1.0.58', 'staging', 'resources');
    fs.mkdirSync(staging, { recursive: true });
    fs.writeFileSync(path.join(staging, 'app.asar'), 'x');
    fs.writeFileSync(path.join(dir, 'v1.0.58', 'Muse-Multi-Setup-1.0.58.exe'), 'MZ');
    const fresh = updater57.prepareFreshDirSync(path.join(dir, 'v1.0.58'));
    assert.strictEqual(fresh, path.join(dir, 'v1.0.58'));
    assert.deepStrictEqual(fs.readdirSync(fresh), []);
    updater57.removeTreeRobustSync(dir);
  });
  await t('v1.0.58 simulated ENOTEMPTY (locked staging) -> moved aside, fresh dir, retryable', async () => {
    const dir = fs.mkdtempSync(path.join(os57.tmpdir(), 'mm57lock-'));
    const target = path.join(dir, 'v1.0.58');
    fs.mkdirSync(path.join(target, 'staging'), { recursive: true });
    fs.writeFileSync(path.join(target, 'staging', 'locked.bin'), 'x');
    const realRm = fs.rmSync;
    fs.rmSync = (p, o) => { const e = new Error(`ENOTEMPTY: directory not empty, rmdir '${p}'`); e.code = 'ENOTEMPTY'; throw e; };
    let fresh;
    try { fresh = updater57.prepareFreshDirSync(target); } finally { fs.rmSync = realRm; }
    assert.strictEqual(fresh, target);
    assert.deepStrictEqual(fs.readdirSync(fresh), [], 'fresh staging empty');
    assert.ok(fs.readdirSync(dir).some(n => n.includes('.stale-')), 'locked copy moved aside, not blocking');
    updater57.removeTreeRobustSync(dir);
  });
  await t('v1.0.58 ENOTEMPTY + rename fails -> alternate fresh dir, never throws ENOTEMPTY', async () => {
    const dir = fs.mkdtempSync(path.join(os57.tmpdir(), 'mm57alt-'));
    const target = path.join(dir, 'v1.0.58');
    fs.mkdirSync(target, { recursive: true });
    fs.writeFileSync(path.join(target, 'locked.exe'), 'MZ');
    const realRm = fs.rmSync, realRename = fs.renameSync;
    fs.rmSync = (p) => { const e = new Error(`ENOTEMPTY: directory not empty, rmdir '${p}'`); e.code = 'ENOTEMPTY'; throw e; };
    fs.renameSync = () => { const e = new Error('EPERM: operation not permitted'); e.code = 'EPERM'; throw e; };
    let fresh;
    try { fresh = updater57.prepareFreshDirSync(target); } finally { fs.rmSync = realRm; fs.renameSync = realRename; }
    assert.ok(fresh.includes('-retry-'), fresh);
    assert.deepStrictEqual(fs.readdirSync(fresh), []);
    updater57.removeTreeRobustSync(dir);
  });
  await t('v1.0.58 wiring: fallback/bg/not-staged use prepareFreshDirSync, plain reason, backoff kept', async () => {
    assert.strictEqual((main.match(/prepareFreshDirSync\(versionDir\)/g) || []).length, 3);
    assert.ok(!main.includes('fs.rmSync(versionDir'), 'no plain staging rmSync left');
    assert.ok(main.includes('old update files were still in use'));
    assert.ok(main.includes('scheduleUpdateAutoRetry'));
    const upd = fs.readFileSync(path.join(__dirname, '..', 'updater.js'), 'utf8');
    assert.ok(upd.includes('maxRetries: 10, retryDelay: 300'));
    assert.ok(upd.includes('.stale-'));
    assert.ok(upd.includes('IsReadOnly = $false'), 'PS apply clears readonly + rename aside');
  });

  console.log(`\ntest-update-auto: ${pass} pass, ${fail} fail`);
  process.exit(fail ? 1 : 0);
})();
