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
  await t('version 1.0.86', () => assert.strictEqual(pkg.version, '1.0.86'));
  await t('unknown message time stays unknown, real time/label kept (v1.0.61)', () => {
    const s = new HistoryStore();
    const ex = msgs => ({ connected: true, strategy: 'x', counts: {}, threadKey: 'main', messages: msgs });
    s.update('muse-1', ex([{ role: 'assistant', text: 'hello', at: null }]), 1000000);
    let th = s.thread('muse-1');
    assert.strictEqual(th.messages[0].at, null, 'no fabricated first-seen');
    assert.strictEqual(th.messages[0].atLabel, null);
    assert.strictEqual(th.syncedAt, 1000000);
    assert.strictEqual(s.snapshot('muse-1').previewAt, null, 'previewAt not fabricated');
    s.update('muse-1', ex([{ role: 'assistant', text: 'hello', at: null, atLabel: '1:00 PM' },
      { role: 'user', text: 'reply', at: 2000000 }]), 3000000);
    th = s.thread('muse-1');
    assert.strictEqual(th.messages[0].at, null);
    assert.strictEqual(th.messages[0].atLabel, '1:00 PM', 'visible label kept');
    assert.strictEqual(th.messages[1].at, 2000000, 'extracted wins');
    assert.strictEqual(s.snapshot('muse-1').previewAt, 2000000);
    const ser = s.serializeSeen();
    assert.ok(!JSON.stringify(ser).includes('hello'), 'no text persisted');
    assert.ok(!JSON.stringify(ser).includes('firstSeen'), 'no firstSeen persisted');
  });
  await t('client live-sync poll + sync status + outbox time markers', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'companion.js'), 'utf8')
      + fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
    for (const m of ['threadTimer=setInterval', '},6000)', 'liveSync', 'threadSyncedAt',
      'fmtClock(threadSyncedAt', 'o.doneAt', 'visibilitychange', 'nearBottom', 'trayDefaultV55', '#faf6ef'])
      assert.ok(src.includes(m), 'missing ' + m);
  });
  await t('thread endpoint syncedAt + unknown time null, label kept', async () => {
    const actions = { getState: () => ({ accounts: [{ id: 1, name: 'A', historyConnected: true }],
      alwaysAllow: [], needsAllow: [], priorityOrder: [1], engine: { live: 1, sleeping: 0, saved: 1 } }),
      identity: () => ({ userId: 'owner' }),
      thread: async () => ({ historyConnected: true, syncedAt: 1234567, messages: [
        { role: 'user', text: 'sent one', at: null },
        { role: 'assistant', text: 'got reply', at: null, atLabel: '1:00 PM' },
        { role: 'assistant', text: 'got reply', at: null, atLabel: '1:00 PM' },
        { role: 'user', text: '1:00 PM', at: null },
        { role: 'assistant', text: 'timed reply', at: 1111111 }] }) };
    const srv = start(0, 'tok', actions, '1.0.55', {});
    await new Promise(r => srv.once('listening', r));
    const base = 'http://127.0.0.1:' + srv.address().port;
    const pair = await (await fetch(base + '/api/mirror/pair', { method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ userId: 'owner', code: srv.mirror.pairingCode() }) })).json();
    const th = await (await fetch(base + '/api/mirror/thread?profileId=muse-1',
      { headers: { 'x-mirror-session': pair.sessionToken } })).json();
    assert.strictEqual(th.syncedAt, 1234567);
    assert.strictEqual(th.messages.length, 3, 'exact dup + time-only dropped');
    assert.strictEqual(th.messages[0].at, null, 'unknown stays unknown, not now()');
    assert.strictEqual(th.messages[1].at, null);
    assert.strictEqual(th.messages[1].atLabel, '1:00 PM');
    assert.strictEqual(th.messages[2].at, 1111111);
    srv.close();
  });
  await t('tray/hidden auto-approve rotation continues (ON checked)', () => {
    const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
    // rotation entry points exist and are NOT gated on window visibility
    for (const m of ['function ensureHiddenAlwaysAllowViews', 'function wakeHiddenAccount',
      "ensureHiddenAlwaysAllowViews('tray-unload')", "scheduleAutoRotation('startup-ramp-done')",
      'hiddenAlwaysAllowIds()', 'sweepApproval(id, \'hidden-rotation\')'])
      assert.ok(main.includes(m), 'missing ' + m);
    const fn = main.slice(main.indexOf('function ensureHiddenAlwaysAllowViews'),
      main.indexOf('function ensureHiddenAlwaysAllowViews') + 400);
    assert.ok(!fn.includes('isVisible') && !fn.includes('inTray'), 'rotation must not stop in tray');
    const wake = main.slice(main.indexOf('async function wakeHiddenAccount'),
      main.indexOf('async function wakeHiddenAccount') + 400);
    assert.ok(wake.includes('alwaysAllow.has(id)'), 'ON-only check');
  });
  await t('v1.0.56 names persist in userData across simulated update', () => {
    const os = require('os');
    const store = require('../accounts-store');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mm56-'));
    const userDataFile = path.join(dir, 'userData', 'muse-multi-accounts.json');
    const bundledFile = path.join(dir, 'app', 'accounts.json');
    fs.mkdirSync(path.dirname(bundledFile), { recursive: true });
    const named = [
      { id: 1, name: 'Muse 1', autoName: 'AiSolution', nameSource: 'auto', partition: 'persist:muse-1' },
      { id: 2, name: 'MD 02', autoName: null, nameSource: 'manual', partition: 'persist:muse-2' },
      { id: 3, name: 'Muse 3', autoName: 'LinkedIn Engagement', nameSource: 'auto', partition: 'persist:muse-3' },
      ...Array.from({ length: 8 }, (_, k) => ({ id: k + 4, name: 'Muse ' + (k + 4), partition: 'persist:muse-' + (k + 4) })),
    ];
    // first run: bundled seed migrates into userData
    fs.writeFileSync(bundledFile, JSON.stringify({ accounts: named }));
    let r = store.loadAccounts({ userDataFile, bundledFile, defaults: [] });
    assert.strictEqual(r.migrated, true);
    assert.ok(fs.existsSync(userDataFile), 'userData file written');
    assert.deepStrictEqual(r.accounts.slice(0, 3).map(a => store.displayNameOf(a)),
      ['AiSolution', 'MD 02', 'LinkedIn Engagement']);
    // simulated update: app folder replaced with generic seed
    fs.writeFileSync(bundledFile, JSON.stringify({ accounts: named.map(a =>
      ({ id: a.id, name: 'Muse ' + a.id, autoName: null, nameSource: null, partition: a.partition })) }));
    r = store.loadAccounts({ userDataFile, bundledFile, defaults: [] });
    assert.strictEqual(r.accounts.length, 11);
    assert.deepStrictEqual(r.accounts.slice(0, 3).map(a => store.displayNameOf(a)),
      ['AiSolution', 'MD 02', 'LinkedIn Engagement'], 'names survive update');
    assert.ok(r.accounts.every(a => a.partition === 'persist:muse-' + a.id), 'partitions unchanged');
    // generic userData + non-generic seed merges names in
    store.saveAccountsTo(userDataFile, named.map(a =>
      ({ ...a, name: 'Muse ' + a.id, autoName: null, nameSource: null })));
    fs.writeFileSync(bundledFile, JSON.stringify({ accounts: named }));
    r = store.loadAccounts({ userDataFile, bundledFile, defaults: [] });
    assert.strictEqual(r.merged, 3);
    assert.deepStrictEqual(r.accounts.slice(0, 3).map(a => store.displayNameOf(a)),
      ['AiSolution', 'MD 02', 'LinkedIn Engagement']);
    fs.rmSync(dir, { recursive: true, force: true });
  });
  await t('v1.0.56 profile download never erases local names / drops accounts', () => {
    const store = require('../accounts-store');
    const local = [
      { id: 1, name: 'Muse 1', autoName: 'AiSolution', nameSource: 'auto', partition: 'persist:muse-1' },
      { id: 2, name: 'MD 02', nameSource: 'manual', partition: 'persist:muse-2' },
      { id: 11, name: 'Extra', partition: 'persist:muse-11' },
    ];
    const remoteGeneric = [1, 2].map(id => ({ id, name: 'Muse ' + id, autoName: null, nameSource: null, partition: 'persist:muse-' + id }));
    const merged = store.mergeProfileAccounts(local, remoteGeneric);
    assert.strictEqual(merged.length, 3, 'local 11 kept');
    assert.deepStrictEqual(merged.slice(0, 2).map(a => store.displayNameOf(a)), ['AiSolution', 'MD 02']);
    const remoteNamed = [{ id: 1, name: 'Muse 1', autoName: 'RemoteName', nameSource: 'auto', partition: 'persist:muse-1' }];
    assert.strictEqual(store.displayNameOf(store.mergeProfileAccounts(
      [{ id: 1, name: 'Muse 1', partition: 'persist:muse-1' }], remoteNamed)[0]), 'RemoteName');
  });
  await t('v1.0.56 main markers: userData accounts, gate cleared, thread retry, name rescan', () => {
    const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
    for (const m of ['muse-multi-accounts.json', 'accountsStore.loadAccounts',
      'accountsStore.mergeProfileAccounts', 'mirror share gate cleared',
      'mirrorShareOff: []', 'accountNames:', 'retryDelays', '[900, 1800, 3200, 5000]',
      'every wake/load rescans', 'second rescan after load', 'mirrorShare: true'])
      assert.ok(main.includes(m), 'missing ' + m);
    assert.ok(!main.includes("markUnavailable(pid, 'not-shared')"), 'no not-shared path');
    assert.ok(!main.includes('mirrorShareOff.has'), 'no share gate checks');
    const comp = fs.readFileSync(path.join(__dirname, '..', 'companion.js'), 'utf8');
    assert.ok(comp.includes('const shared = true'), 'companion all shared');
    assert.ok(!comp.includes("historyReason: 'not-shared'"), 'companion no not-shared');
  });
  await t('v1.0.56 send success/failure plain reasons (no bare failed)', async () => {
    let mode = 'ok';
    const actions = { getState: () => ({ accounts: [{ id: 1, name: 'AiSolution', historyConnected: true }],
      alwaysAllow: [], needsAllow: [], priorityOrder: [1], engine: { live: 1, sleeping: 0, saved: 1 } }),
      identity: () => ({ userId: 'owner' }),
      openAccount: async () => true, closeAccount: async () => true,
      message: async () => mode === 'ok'
        ? { ok: true, sent: true, filled: true, reason: null }
        : mode === 'nocomposer'
          ? { ok: false, sent: false, filled: false, reason: 'no-composer' }
          : { ok: false, sent: false, filled: true, reason: 'bogus-code' } };
    const srv = start(0, 'tok', actions, '1.0.56', {});
    await new Promise(r => srv.once('listening', r));
    const base = 'http://127.0.0.1:' + srv.address().port;
    const pair = await (await fetch(base + '/api/mirror/pair', { method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ userId: 'owner', code: srv.mirror.pairingCode() }) })).json();
    const send = async (cid) => (await (await fetch(base + '/api/mirror/command', { method: 'POST',
      headers: { 'x-mirror-session': pair.sessionToken, 'content-type': 'application/json' },
      body: JSON.stringify({ id: cid, type: 'message', accountId: 1, payload: { text: 'hi' } }) })).json());
    let j = await send('cmd-send-ok-1');
    assert.strictEqual(j.status, 'done');
    assert.deepStrictEqual([j.result.ok, j.result.sent, j.result.reason], [true, true, null]);
    mode = 'nocomposer';
    j = await send('cmd-send-fail-1');
    assert.strictEqual(j.status, 'error');
    assert.strictEqual(j.result.reason, 'no-composer');
    mode = 'bogus';
    j = await send('cmd-send-fail-2');
    assert.strictEqual(j.result.reason, 'send-not-confirmed', 'unknown code whitelisted');
    const page = await (await fetch(base + '/mirror')).text();
    for (const m of ['retryOutbox', 'data-retry-outbox', 'sendReasonText',
      'sendReasonNoComposer', "o.reason=(j.result&&j.result.reason)"])
      assert.ok(page.includes(m), 'page missing ' + m);
    srv.close();
  });
  await t('v1.0.56 main send markers: composer wait, insertText, verify+re-press', () => {
    const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
    for (const m of ['fillComposerDetailed', "execCommand('insertText'",
      'pressSendInTile', 'composerCleared', "'send-not-confirmed'",
      "'no-composer'", "'no-send-button'", 'waitMs = 15000'])
      assert.ok(main.includes(m), 'missing ' + m);
  });
  console.log(`sync ${pass}/${pass + fail}`);
  process.exit(fail ? 1 : 0);
})();
