// v1.0.55 live sync + timestamps (owner: reply in main app 10 min,
// not in web mirror; no sent/received times). Inert fixtures only.
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path');
const { HistoryStore } = require('../history');
const { start } = require('../companion');
let pass = 0, fail = 0;
async function t(name, fn) { try { await fn(); pass++; console.log('ok', name); }
  catch (e) { fail++; console.log('FAIL', name, e.message); } }
(async () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
  await t('version 1.0.55', () => assert.strictEqual(pkg.version, '1.0.55'));
  await t('first-seen time fills missing timestamp, stable later', () => {
    const s = new HistoryStore();
    const ex = msgs => ({ connected: true, strategy: 'x', counts: {}, threadKey: 'main', messages: msgs });
    s.update('muse-1', ex([{ role: 'assistant', text: 'hello', at: null }]), 1000000);
    let th = s.thread('muse-1');
    assert.strictEqual(th.messages[0].at, 1000000);
    assert.strictEqual(th.syncedAt, 1000000);
    s.update('muse-1', ex([{ role: 'assistant', text: 'hello', at: null },
      { role: 'user', text: 'reply', at: 2000000 }]), 3000000);
    th = s.thread('muse-1');
    assert.strictEqual(th.messages[0].at, 1000000, 'first-seen stable');
    assert.strictEqual(th.messages[1].at, 2000000, 'extracted wins');
    assert.strictEqual(th.syncedAt, 3000000);
    const ser = s.serializeSeen();
    const s2 = new HistoryStore(); s2.restoreSeen(ser);
    s2.update('muse-1', ex([{ role: 'assistant', text: 'hello', at: null }]), 9000000);
    assert.strictEqual(s2.thread('muse-1').messages[0].at, 1000000, 'persisted first-seen');
    assert.ok(!JSON.stringify(ser).includes('hello'), 'no text persisted');
  });
  await t('client live-sync poll + sync status + outbox time markers', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'companion.js'), 'utf8')
      + fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
    for (const m of ['threadTimer=setInterval', '},6000)', 'liveSync', 'threadSyncedAt',
      'fmtClock(threadSyncedAt', 'o.doneAt', 'visibilitychange', 'nearBottom', 'trayDefaultV55', '#faf6ef'])
      assert.ok(src.includes(m), 'missing ' + m);
  });
  await t('thread endpoint syncedAt + every message timed', async () => {
    const actions = { getState: () => ({ accounts: [{ id: 1, name: 'A', historyConnected: true }],
      alwaysAllow: [], needsAllow: [], priorityOrder: [1], engine: { live: 1, sleeping: 0, saved: 1 } }),
      identity: () => ({ userId: 'owner' }),
      thread: async () => ({ historyConnected: true, syncedAt: 1234567, messages: [
        { role: 'user', text: 'sent one', at: null },
        { role: 'assistant', text: 'got reply', at: 1111111 }] }) };
    const srv = start(0, 'tok', actions, '1.0.55', {});
    await new Promise(r => srv.once('listening', r));
    const base = 'http://127.0.0.1:' + srv.address().port;
    const pair = await (await fetch(base + '/api/mirror/pair', { method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ userId: 'owner', code: srv.mirror.pairingCode() }) })).json();
    const th = await (await fetch(base + '/api/mirror/thread?profileId=muse-1',
      { headers: { 'x-mirror-session': pair.sessionToken } })).json();
    assert.strictEqual(th.syncedAt, 1234567);
    assert.ok(th.messages.every(m => m.at > 0), 'all timed');
    assert.strictEqual(th.messages[1].at, 1111111);
    srv.close();
  });
  await t('tray/hidden auto-approve rotation continues (ON checked)', () => {
    const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
    // rotation entry points exist and are NOT gated on window visibility
    for (const m of ['function ensureHiddenAlwaysAllowViews', 'function wakeHiddenAccount',
      "ensureHiddenAlwaysAllowViews('tray-unload')", "scheduleAutoRotation('enter-app')",
      'hiddenAlwaysAllowIds()', 'sweepApproval(id, \'hidden-rotation\')'])
      assert.ok(main.includes(m), 'missing ' + m);
    const fn = main.slice(main.indexOf('function ensureHiddenAlwaysAllowViews'),
      main.indexOf('function ensureHiddenAlwaysAllowViews') + 400);
    assert.ok(!fn.includes('isVisible') && !fn.includes('inTray'), 'rotation must not stop in tray');
    const wake = main.slice(main.indexOf('async function wakeHiddenAccount'),
      main.indexOf('async function wakeHiddenAccount') + 400);
    assert.ok(wake.includes('alwaysAllow.has(id)'), 'ON-only check');
  });
  console.log(`sync ${pass}/${pass + fail}`);
  process.exit(fail ? 1 : 0);
})();
