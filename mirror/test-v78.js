'use strict';
// v1.0.78 AiSolution history diag + tile-reload regression suite.
// Live: MD 02 history works (extracted=35), AiSolution diag said
// 'not read yet' after opening/waiting. Fixes: diag+lastRecent
// persist (counts-only allowlist) even with zero messages,
// markUnavailable always leaves a diag, and a wedged tile gets one
// guarded reload + re-extract on explicit open. Inert fixtures
// only: no real accounts/passwords. Run: node mirror/test-v78.js
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const history = require('../history');
const { start } = require('../companion');
let pass = 0, fail = 0;
async function t(n, f) { try { await f(); pass++; console.log('ok', n); } catch (e) { fail++; console.log('FAIL', n, e.message); } }
const src = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const CAN = 'CanarySecret78';

function craftedDiag() {
  return {
    strategy: CAN, counts: { [CAN]: 9, prose: 3 }, blocks: 4,
    composer: true, container: false, path: '/chat/' + CAN,
    needsLogin: false, signInButtons: 1, extracted: 2, assistant: 0,
    axUsed: true, recentGuard: CAN, reason: CAN, reload: CAN,
    at: 123456789, text: CAN, name: CAN, url: 'https://x/' + CAN,
    recentAttempt: { links: 2, method: CAN, navLabels: [CAN, 'search'],
      clickLog: [CAN + ':ok', 'reload:ok', 'search:clicked'],
      searchOverlay: { containers: 1, note: CAN } },
    recentResult: { result: CAN, finalPath: '/chat/' + CAN },
  };
}

(async () => {
  await t('version 1.0.80 + android 1080', async () => {
    assert.strictEqual(require('../package.json').version, '1.0.80');
    assert.ok(src('package.json').includes('Muse Multi v1.0.80'));
    assert.ok(src('android/app/build.gradle').includes('versionCode 1080'));
    assert.ok(src('android/app/build.gradle').includes("versionName '1.0.80'"));
  });

  await t('normalizeHistoryDiag canary: nothing free-form survives', async () => {
    const d = history.normalizeHistoryDiag(craftedDiag());
    assert.ok(!JSON.stringify(d).includes(CAN), JSON.stringify(d));
    assert.strictEqual(d.strategy, 'none');
    assert.strictEqual(d.counts.prose, 3);
    assert.strictEqual(d.path, '/chat'); // coarse only, no thread id
    assert.strictEqual(d.reason, null);
    assert.strictEqual(d.reload, 'none');
    assert.strictEqual(d.recentAttempt.method, 'none');
    assert.deepStrictEqual(d.recentAttempt.navLabels, ['search']);
    assert.deepStrictEqual(d.recentAttempt.clickLog, ['reload:ok', 'search:clicked']);
    assert.strictEqual(d.recentResult.finalPath, '/chat');
    assert.strictEqual(history.normalizeHistoryDiag(null), null);
    assert.strictEqual(history.normalizeHistoryDiag('x'), null);
  });

  await t('markUnavailable always leaves counts-only diag (never not-read-yet)', async () => {
    for (const reason of ['tile-asleep', 'tile-failed', 'extraction-empty']) {
      const s = new history.HistoryStore();
      const snap = s.markUnavailable('muse-1', reason);
      assert.ok(snap.diag, reason);
      assert.strictEqual(snap.diag.strategy, 'none');
      assert.strictEqual(snap.diag.reason, reason);
      assert.strictEqual(snap.diag.extracted, 0);
      assert.strictEqual(snap.diag.assistant, 0);
    }
    const s = new history.HistoryStore();
    assert.strictEqual(s.markUnavailable('muse-1', CAN).diag.reason, 'extraction-empty');
  });

  await t('markUnavailable preserves diag counts, refreshes reason', async () => {
    const s = new history.HistoryStore();
    s.update('muse-1', { connected: false, reason: 'history-not-loaded',
      strategy: 'prose', counts: { prose: 5 }, messageBlocks: 7,
      hasComposer: true, hasChatContainer: true, path: '/',
      messages: [], reload: 'ok' });
    const snap = s.markUnavailable('muse-1', 'tile-asleep');
    assert.strictEqual(snap.diag.counts.prose, 5);
    assert.strictEqual(snap.diag.blocks, 7);
    assert.strictEqual(snap.diag.reload, 'ok');
    assert.strictEqual(snap.diag.reason, 'tile-asleep');
  });

  await t('diag persists with zero messages and restores after restart', async () => {
    const s = new history.HistoryStore();
    s.markUnavailable('muse-9', 'tile-failed');
    const ser = s.serializeHistory();
    assert.ok(ser['muse-9'], 'diag-only entry serialized');
    assert.deepStrictEqual(ser['muse-9'].messages, []);
    assert.strictEqual(ser['muse-9'].diag.reason, 'tile-failed');
    const s2 = new history.HistoryStore();
    s2.restoreHistory(JSON.parse(JSON.stringify(ser)));
    const snap = s2.snapshot('muse-9');
    assert.ok(snap.diag, 'diag restored, not null');
    assert.strictEqual(snap.diag.reason, 'tile-failed');
    assert.strictEqual(snap.historyReason, 'tile-failed');
    assert.strictEqual(snap.messageCount, 0);
  });

  await t('restore canary: crafted persisted diag/lastRecent cannot leak', async () => {
    const s = new history.HistoryStore();
    s.restoreHistory({ 'muse-2': { threadKey: 'main', messages: [],
      diag: craftedDiag(),
      lastRecent: { links: 1, method: CAN, result: CAN,
        finalPath: '/chat/' + CAN, navLabels: [CAN],
        clickLog: [CAN, 'reload:fail'] } } });
    const snap = s.snapshot('muse-2');
    assert.ok(snap.diag);
    assert.ok(!JSON.stringify(snap.diag).includes(CAN), JSON.stringify(snap.diag));
    assert.ok(!JSON.stringify(s.serializeHistory()).includes(CAN));
    assert.strictEqual(snap.diag.recentAttempt.clickLog.includes('reload:ok'), true);
  });

  await t('diag+lastRecent persist alongside messages; live diag wins on restore', async () => {
    const s = new history.HistoryStore();
    s.update('muse-3', { connected: true, strategy: 'prose',
      counts: { prose: 2 }, messageBlocks: 2, hasComposer: true,
      hasChatContainer: true, path: '/chat', reload: 'ok',
      recentAttempt: { links: 3, method: 'search+nav' },
      recentResult: { result: 'navigated', finalPath: '/chat' },
      messages: [{ role: 'user', text: 'hi there friend' },
        { role: 'assistant', text: 'hello, this is a long enough reply text' }] });
    const ser = s.serializeHistory();
    assert.strictEqual(ser['muse-3'].messages.length, 2);
    assert.strictEqual(ser['muse-3'].diag.reload, 'ok');
    assert.strictEqual(ser['muse-3'].diag.assistant, 1);
    assert.strictEqual(ser['muse-3'].lastRecent.links, 3);
    const s2 = new history.HistoryStore();
    s2.restoreHistory(JSON.parse(JSON.stringify(ser)));
    assert.strictEqual(s2.snapshot('muse-3').diag.reload, 'ok');
    assert.strictEqual(s2.snapshot('muse-3').messageCount, 2);
    // a later extraction without reload keeps the reload evidence
    const snap = s2.update('muse-3', { connected: false,
      reason: 'extraction-empty', strategy: 'none', counts: {},
      messageBlocks: 0, path: '/', messages: [] });
    assert.strictEqual(snap.diag.reload, 'ok');
    assert.strictEqual(snap.diag.reason, 'extraction-empty');
    assert.strictEqual(snap.diag.recentAttempt.links, 3);
  });

  await t('reloadGuard matrix: explicit only, never visible/busy/login, cooldown', async () => {
    const g = history.reloadGuard;
    const base = { explicit: true, hasAssistant: false, tileVisible: false,
      busy: false, needsLogin: false, lastReloadAt: 0, now: 10000000 };
    assert.deepStrictEqual(g(base), { allow: true, reason: 'allow' });
    assert.strictEqual(g({ ...base, explicit: false }).reason, 'background');
    assert.strictEqual(g({ ...base, hasAssistant: true }).reason, 'assistant-present');
    assert.strictEqual(g({ ...base, tileVisible: true }).reason, 'visible');
    assert.strictEqual(g({ ...base, busy: true }).reason, 'busy');
    assert.strictEqual(g({ ...base, needsLogin: true }).reason, 'login');
    assert.strictEqual(g({ ...base, lastReloadAt: base.now - 60000 }).reason, 'cooldown');
    assert.strictEqual(g({ ...base, lastReloadAt: base.now - history.RELOAD_COOLDOWN_MS - 1 }).allow, true);
    assert.ok(history.RELOAD_COOLDOWN_MS >= 3 * 60000
      && history.RELOAD_COOLDOWN_MS <= 5 * 60000);
  });

  await t('companion allowlist passes reason/reload, drops canary', async () => {
    const accounts = [{ id: 1, name: 'One', color: '#7c5cff',
      historyConnected: false, historyReason: 'tile-asleep',
      historyDiag: { ...craftedDiag(), strategy: 'none',
        reason: 'tile-asleep', reload: 'cooldown' } }];
    const actions = { userId: 'owner', accounts,
      getState: () => ({ accounts, alwaysAllow: [], needsAllow: [],
        priorityOrder: [1], engine: { live: 0, sleeping: 1, saved: 1 } }),
      refreshState: async () => {},
      verifyLoginPassword: pw => pw === 'owner-pw',
      openAccount: async () => true, closeAccount: async () => true,
      thread: async () => ({ historyConnected: false, messages: [] }),
      message: async () => ({ ok: true }), comment: async () => ({ ok: true }),
      allow: async () => true, alwaysAllow: () => {},
      alwaysAllowAll: () => ({ changed: 0, total: 1 }) };
    const srv = start(0, 'tok', actions, '1.0.80', {});
    await new Promise(r => srv.on('listening', r));
    try {
      const base = 'http://127.0.0.1:' + srv.address().port;
      const lr = await fetch(base + '/api/mirror/login', { method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ password: 'owner-pw' }) });
      const tok = (await lr.json()).sessionToken;
      const st = await (await fetch(base + '/api/mirror/state',
        { headers: { authorization: 'Bearer ' + tok } })).json();
      const d = st.accounts[0].historyDiag;
      assert.ok(d, 'diag served');
      assert.strictEqual(d.reason, 'tile-asleep');
      assert.strictEqual(d.reload, 'cooldown');
      assert.ok(!JSON.stringify(st).includes(CAN), 'canary in state');
      assert.ok(d.recentAttempt.clickLog.includes('reload:ok'));
    } finally { srv.close(); }
  });

  await t('main wiring: guarded reload once + re-extract + diag save', async () => {
    const main = src('main.js');
    assert.ok(main.includes('mirrorHistory.reloadGuard({'));
    assert.ok(main.includes("explicit: source === 'thread' || wake"));
    assert.ok(main.includes('historyReloadAt[id] = Date.now(); // stamp first'));
    assert.ok(main.includes('view.webContents.loadURL(target)'));
    assert.ok(main.includes('lastGoodOrHome(id)'));
    assert.ok(main.includes("cls !== '/login' && cls !== '/settings'"));
    assert.ok(main.includes('tile-reload=${norm.reload}'));
    // reload runs after recent fallback, before AX fallback
    const iRecent = main.indexOf('recentFallbackBudget(id)');
    const iReload = main.indexOf('mirrorHistory.reloadGuard({');
    const iAx = main.indexOf('mirrorHistory.axFallbackAllowed(norm)');
    assert.ok(iRecent > 0 && iReload > iRecent && iAx > iReload);
    // diag-only persistence trigger
    assert.ok(main.includes("JSON.stringify(snap.diag ? { ...snap.diag, at: 0 } : null)"));
    // busy set covers approval/send/hunt/remote-login
    for (const k of ['remoteLoginIds.has(id)', 'pendingCountdowns.has(id)',
      'allowClickInProgress.has(id)', 'huntInProgress.has(id)',
      'sendInProgress.has(id)']) assert.ok(main.includes(k), k);
  });

  await t('companion Controls renders reason/reload', async () => {
    const comp = src('companion.js');
    assert.ok(comp.includes("d.reason?' reason='"));
    assert.ok(comp.includes("d.reload&&d.reload!=='none'?' reload='"));
    assert.ok(comp.includes("'tile-asleep','logged-out','needs-login','history-not-loaded','extraction-empty','tile-failed'"));
    assert.ok(comp.includes("'none','ok','fail','cooldown','visible','busy','login','background'"));
  });

  console.log(`\nv78: ${pass} pass, ${fail} fail`);
  process.exit(fail ? 1 : 0);
})();
