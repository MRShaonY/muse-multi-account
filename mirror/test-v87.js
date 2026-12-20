'use strict';
// v1.0.87 connection drops + history backfill.
// Root causes: /api/mirror/state awaited tile extraction (polls
// queued -> client/tunnel timeout -> 'Server unreachable'), 3s poll
// had no in-flight guard and one failure flashed the offline box,
// Node 5s keep-alive raced tunnel socket reuse, flat 30s client
// timeout aborted 45s wakes, and background rotation/tier/timer
// reads never opened the recent chat so home tiles extracted 0
// forever (10/11). Functional server tests + wiring markers.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { start } = require('../companion');
const auth = require('../auth-entry');
let pass = 0, fail = 0;
async function t(n, f) { try { await f(); pass++; console.log('ok', n); }
  catch (e) { fail++; console.log('FAIL', n, e.message); } }
const src = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

(async () => {
  const main = src('main.js');
  const comp = src('companion.js');
  await t('version 1.0.87 + android 1087', async () => {
    assert.strictEqual(require('../package.json').version, '1.0.88');
    assert.ok(src('package.json').includes('Muse Multi v1.0.88'));
    assert.ok(src('android/app/build.gradle').includes('versionCode 1088'));
    assert.ok(src('android/app/build.gradle').includes("versionName '1.0.88'"));
  });
  await t('auto-entry no password 86->87', async () => {
    const d = auth.decideUpdateEntry({ loggedIn: false,
      loginRecord: { id: 'owner', salt: 's', hash: 'h' },
      lastSeenVersion: '1.0.86', currentVersion: '1.0.88', justInstalled: false });
    assert.ok(d.enter, JSON.stringify(d));
  });
  await t('client poll guard + offline hysteresis + per-endpoint timeouts', async () => {
    assert.ok(comp.includes('var refreshBusy=false,refreshFails=0'));
    assert.ok(comp.includes('if(refreshBusy)return;'));
    assert.ok(comp.includes('refreshFails>=2||!lastState'));
    assert.ok(comp.includes("stateHash?{'x-state-hash':stateHash}:null,8000"));
    assert.ok(comp.includes("encodeURIComponent(pid),'GET',null,null,95000"));
    assert.ok(comp.includes("{profileId:pid},null,60000"));
    assert.ok(comp.includes("api('/api/mirror/command','POST',c,null,90000)"));
    assert.ok(comp.includes('render only the visible tab'));
  });
  await t('main backfill scheduling rotation/tier/timer, foreground excluded', async () => {
    assert.ok(main.includes('function historyNeedsBackfill(id)'));
    assert.ok(main.includes("source: 'rotation', recentFallback: historyNeedsBackfill(id)"));
    assert.ok(main.includes("source: 'tier', recentFallback: historyNeedsBackfill(id)"));
    assert.ok(main.includes('historyNeedsBackfill(acc.id) && !visibleIds().includes(acc.id)'));
    // state poll: one tile only, no hunt
    assert.ok(main.includes('ONE due live tile per state poll'));
    assert.ok(main.includes("extractHistory(acc.id, { wake: false, source: 'state' })"));
  });
  await t('open/thread decoupled from long hunt', async () => {
    assert.ok(main.includes("if (!wasLive) extractHistory(id, { wake: false, source: 'thread' }).catch"));
    assert.ok(main.includes('sleep(35000)'));
    assert.ok(!main.includes('await extractHistory(id, { wake: true, source: \'thread\' });\n        return historyStore.thread'));
  });

  // Functional: slow extraction must not delay /api/mirror/state.
  let refreshCalls = 0;
  const diag = { strategy: 'none', counts: {}, blocks: 0, composer: true,
    container: false, path: '/', needsLogin: false, signInButtons: 0,
    extracted: 0, assistant: 0, axUsed: false, recentGuard: 'home-new-chat',
    recentAttempt: { links: 0, method: 'none', navButtons: 3, navLabels: ['chat'],
      routesTried: 0, routeHit: null, navVisible: 3, domTotal: 500, domButtons: 20,
      domAnchors: 5, domFrames: 0, domShadow: 0, bodyTextLen: 900,
      readyState: 'complete', hostClass: 'muse', clickLog: [],
      searchOverlay: { containers: 0, inputs: 0, options: 0, links: 0, buttons: 0, items: 0, visible: 0 } },
    recentResult: null, reason: 'extraction-empty', reload: 'none' };
  const accounts = Array.from({ length: 11 }, (_, k) => ({
    id: k + 1, name: 'Muse ' + (k + 1), profileId: 'muse-' + (k + 1),
    historyConnected: k === 1, historyReason: k === 1 ? null : 'extraction-empty',
    preview: k === 1 ? 'hello' : null, previewAt: k === 1 ? 123 : null,
    unread: k === 1 ? 0 : null, historyDiag: diag, viewStatus: 'sleeping' }));
  const actions = {
    userId: 'owner',
    getState: () => ({ accounts, alwaysAllow: accounts.map(a => a.id),
      needsAllow: [], priorityOrder: accounts.map(a => a.id),
      engine: { live: 2, sleeping: 9, saved: 11 } }),
    refreshState: async () => { refreshCalls++;
      await new Promise(r => setTimeout(r, 3000)); },
    verifyLoginPassword: pw => pw === 'owner-pw',
    openAccount: async () => true, closeAccount: async () => true,
    thread: async () => ({ historyConnected: false, messages: [] }),
    threadCached: async () => ({ historyConnected: false, messages: [] }),
  };
  const srv = start(0, 'tok', actions, '1.0.88', { laptopId: 'laptop-87' });
  await new Promise(r => srv.once('listening', r));
  const base = 'http://127.0.0.1:' + srv.address().port;
  try {
    await t('server keepalive/timeouts set', async () => {
      assert.strictEqual(srv.keepAliveTimeout, 65000);
      assert.ok(srv.headersTimeout > srv.keepAliveTimeout);
      assert.ok(srv.requestTimeout >= 120000);
    });
    const login = await fetch(base + '/api/mirror/login', { method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ password: 'owner-pw' }) });
    const sess = (await login.json()).sessionToken;
    assert.ok(sess);
    await t('state responds fast while extraction runs 3s, coalesced', async () => {
      const t0 = Date.now();
      const rs = await Promise.all([1, 2, 3].map(() => fetch(base + '/api/mirror/state',
        { headers: { 'x-mirror-session': sess } })));
      const dt = Date.now() - t0;
      assert.ok(dt < 1500, 'state took ' + dt + 'ms');
      const bodies = await Promise.all(rs.map(r => r.json()));
      assert.strictEqual(bodies[0].accounts.length, 11);
      assert.strictEqual(refreshCalls, 1, 'refresh coalesced, got ' + refreshCalls);
      // content-length + keep-alive headers present
      assert.ok(Number(rs[0].headers.get('content-length')) > 0);
      assert.strictEqual(rs[0].headers.get('connection'), 'keep-alive');
      // state size sane for 11 accounts with full diag
      const size = JSON.stringify(bodies[0]).length;
      assert.ok(size < 40000, 'state size ' + size);
      console.log('  state bytes(11 accts+diag)=' + size + ' dt=' + dt + 'ms');
      // notModified on hash echo
      const r2 = await fetch(base + '/api/mirror/state', { headers:
        { 'x-mirror-session': sess, 'x-state-hash': bodies[0].stateHash } });
      const j2 = await r2.json();
      assert.strictEqual(j2.notModified, true);
    });
    await t('unauthenticated state still 401', async () => {
      const r = await fetch(base + '/api/mirror/state');
      assert.strictEqual(r.status, 401);
    });
  } finally { srv.close(); if (srv.closeAllConnections) srv.closeAllConnections(); }
  console.log(`v87 ${pass} pass ${fail} fail`);
  process.exit(fail ? 1 : 0);
})();
