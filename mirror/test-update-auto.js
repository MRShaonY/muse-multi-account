'use strict';
// v1.0.53 truly-automatic force update (owner: "why manual update?"):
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
  await t('version 1.0.53', async () => assert.strictEqual(pkg.version, '1.0.53'));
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

  // Live companion throttle: hammering (incl. unauthenticated) pokes the
  // hook once per throttle window and never delays/fails responses.
  let pokes = 0;
  const actions = {
    userId: 'owner', onRequest: () => { pokes++; },
    getState: () => ({
      accounts: [{ id: 1, name: 'Inert 1', mirrorShare: true }],
      alwaysAllow: [], needsAllow: [], priorityOrder: [1],
      engine: { live: 0, sleeping: 1, saved: 1 }, version: '1.0.53',
      update: { status: 'up-to-date', version: null, message: 'You are up to date (v1.0.53).', lastCheckedAt: 'x', autoDownload: true, autoInstall: true, asset: { url: 'SECRET-ASSET' } },
    }),
    verifyLoginPassword: (pw) => pw === 'owner-pw',
  };
  const srv = start(0, 'tok', actions, '1.0.53', { updateHookThrottleMs: 400 });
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

  console.log(`\ntest-update-auto: ${pass} pass, ${fail} fail`);
  process.exit(fail ? 1 : 0);
})();
