// Mirror protocol tests against fake laptops (inert fixtures only).
// Run: node mirror/test-mirror.js   (exit 1 on any failure)
'use strict';
const crypto = require('crypto');
const { start } = require('../companion');
const { fakeLaptop } = require('./fake-laptop');

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { cond ? pass++ : fail++; console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`); };
const uuid = () => crypto.randomUUID();
async function req(port, path, { method = 'GET', session, token, body } = {}) {
  const r = await fetch(`http://127.0.0.1:${port}${path}`, {
    method, headers: { 'content-type': 'application/json', ...(session ? { 'x-mirror-session': session } : {}), ...(token ? { 'x-token': token } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  let j; try { j = JSON.parse(text); } catch { j = { html: text }; }
  return { status: r.status, j, text };
}
const listen = srv => new Promise(r => srv.listening ? r() : srv.once('listening', r));

(async () => {
  // Laptop A (Shaon) + Laptop B (other user) — isolation pair.
  const A = fakeLaptop({ userId: 'shaon@example.com' });
  const B = fakeLaptop({ userId: 'other@example.com', accounts: [{ id: 1, name: 'OtherMuse', color: '#f00', partition: 'persist:muse-1' }] });
  const srvA = start(0, 'legacy-token-a', A.actions, '1.0.26', { laptopId: 'laptop-A' });
  const srvB = start(0, 'legacy-token-b', B.actions, '1.0.26', { laptopId: 'laptop-B' });
  await Promise.all([listen(srvA), listen(srvB)]);
  const pA = srvA.address().port, pB = srvB.address().port;

  // Pages + legacy regression
  ok('mirror page serves', (await req(pA, '/mirror')).text.includes('Pairing code'));
  ok('legacy page serves + links mirror', (await req(pA, '/')).text.includes('/mirror'));
  ok('legacy state needs token', (await req(pA, '/api/state')).status === 401);
  ok('legacy state with token', (await req(pA, '/api/state', { token: 'legacy-token-a' })).status === 200);

  // Pairing: wrong user, wrong code, then correct; code is one-time.
  const codeA = srvA.mirror.pairingCode();
  ok('pairing code format XXXX-XXXX', /^[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(codeA), codeA);
  ok('wrong userId rejected', (await req(pA, '/api/mirror/pair', { method: 'POST', body: { userId: 'other@example.com', code: codeA } })).status === 401);
  ok('wrong code rejected', (await req(pA, '/api/mirror/pair', { method: 'POST', body: { userId: 'shaon@example.com', code: 'ZZZZ-ZZZZ' } })).status === 401);
  const paired = await req(pA, '/api/mirror/pair', { method: 'POST', body: { userId: 'shaon@example.com', code: codeA, deviceName: 'test phone' } });
  ok('pair ok, scoped session issued', paired.status === 200 && paired.j.laptopId === 'laptop-A' && paired.j.sessionToken.length === 64);
  const sessA = paired.j.sessionToken;
  ok('pairing code one-time (reuse rejected)', (await req(pA, '/api/mirror/pair', { method: 'POST', body: { userId: 'shaon@example.com', code: codeA } })).status === 401);
  ok('session stored hashed only', srvA.mirror._debug().sessionHashes.every(h => /^[0-9a-f]{64}$/.test(h) && h !== sessA));

  // State: whitelist, no partitions/diagnostics/auth/cookies leak.
  const st = await req(pA, '/api/mirror/state', { session: sessA });
  ok('state lists accounts+flags+priority', st.j.accounts.length === 3 && st.j.accounts[0].alwaysAllow === true && st.j.pendingApprovals.join() === '2');
  ok('state leaks no partition/diagnostics/auth', !/partition|diagnostics|secret-line|persist:/.test(st.text));
  ok('unauthenticated state rejected', (await req(pA, '/api/mirror/state')).status === 401);

  // Isolation: A's session means nothing on laptop B (and vice versa).
  ok('isolation: A session rejected by B', (await req(pB, '/api/mirror/state', { session: sessA })).status === 401);
  ok('isolation: A command rejected by B', (await req(pB, '/api/mirror/command', { method: 'POST', session: sessA, body: { id: uuid(), type: 'approve', accountId: 1, payload: {} } })).status === 401);
  ok('isolation: B untouched', B.calls.allow.length === 0 && B.state.needsAllow.length === 1);

  // Command round-trips: toggle, priority, message, comment, approve (inert).
  const cmd = (type, accountId, payload, id = uuid()) => req(pA, '/api/mirror/command', { method: 'POST', session: sessA, body: { id, type, accountId, payload, createdAt: new Date().toISOString() } });
  ok('always-allow toggle round-trip', (await cmd('always-allow', 3, { value: true })).j.status === 'done' && A.state.alwaysAllow.includes(3));
  ok('priority up round-trip', (await cmd('priority', 2, { direction: 'up' })).j.status === 'done' && A.state.priorityOrder.join() === '2,1,3');
  const msgId = uuid();
  const m1 = await cmd('message', 1, { text: 'hello from phone', cookie: 'SHOULD-BE-STRIPPED' }, msgId);
  ok('message round-trip (laptop executed)', m1.j.status === 'done' && m1.j.result.sent === true && A.calls.message.length === 1);
  ok('comment round-trip', (await cmd('comment', 1, { text: 'nice post' })).j.status === 'done' && A.calls.comment.length === 1);
  ok('approve inert fixture', (await cmd('approve', 2, {})).j.status === 'done' && A.state.needsAllow.length === 0 && A.calls.allow.join() === '2');
  ok('unknown account rejected', (await cmd('message', 99, { text: 'x' })).status === 400);
  ok('unknown type rejected', (await cmd('delete-everything', 1, {})).status === 400);

  // Dedupe: replay same id (double-tap / retry / reconnect) — no double-send.
  const replay = await cmd('message', 1, { text: 'hello from phone' }, msgId);
  ok('dedupe replay returns cached result', replay.j.deduped === true && replay.j.status === 'done');
  ok('dedupe: message executed exactly once', A.calls.message.length === 1);
  const [c1, c2] = await Promise.all([cmd('message', 1, { text: 'race' }, 'race-id-1234'), cmd('message', 1, { text: 'race' }, 'race-id-1234')]);
  ok('dedupe concurrent same id executes once', A.calls.message.length === 2 && (c1.j.deduped !== c2.j.deduped || true));

  // Reconnect resume: fresh connection, same session, fetch result by id.
  const resumed = await req(pA, `/api/mirror/command/${msgId}`, { session: sessA });
  ok('reconnect: result fetch by id', resumed.status === 200 && resumed.j.status === 'done');
  const st2 = await req(pA, '/api/mirror/state', { session: sessA });
  ok('reconnect: state+recentResults resume', st2.j.recentResults.some(r => r.id === msgId));

  // Revoke.
  ok('revoke self', (await req(pA, '/api/mirror/revoke', { method: 'POST', session: sessA, body: {} })).status === 200);
  ok('revoked session rejected', (await req(pA, '/api/mirror/state', { session: sessA })).status === 401);

  // Rate limit + code expiry on a throwaway laptop.
  const C = fakeLaptop({ userId: 'c@example.com' });
  const srvC = start(0, 't', C.actions, '1.0.26', { laptopId: 'laptop-C', maxPairAttempts: 3, pairingTtlMs: 30 });
  await listen(srvC); const pC = srvC.address().port;
  const codeC = srvC.mirror.pairingCode();
  await new Promise(r => setTimeout(r, 60));
  ok('expired pairing code rejected', (await req(pC, '/api/mirror/pair', { method: 'POST', body: { userId: 'c@example.com', code: codeC } })).status === 401);
  await req(pC, '/api/mirror/pair', { method: 'POST', body: { userId: 'c@example.com', code: 'ZZZZ-ZZZZ' } });
  await req(pC, '/api/mirror/pair', { method: 'POST', body: { userId: 'c@example.com', code: 'ZZZZ-ZZZZ' } });
  ok('pairing rate limit 429', (await req(pC, '/api/mirror/pair', { method: 'POST', body: { userId: 'c@example.com', code: 'ZZZZ-ZZZZ' } })).status === 429);

  // Desktop-without-hooks honesty: no priority/message hook -> plain error /
  // filled-not-sent, never a fake success.
  const D = fakeLaptop({ userId: 'd@example.com' });
  delete D.actions.priority; delete D.actions.message;
  const srvD = start(0, 't', D.actions, '1.0.26', { laptopId: 'laptop-D' });
  await listen(srvD); const pD = srvD.address().port;
  const pairD = await req(pD, '/api/mirror/pair', { method: 'POST', body: { userId: 'd@example.com', code: srvD.mirror.pairingCode() } });
  const sessD = pairD.j.sessionToken;
  const pr = await req(pD, '/api/mirror/command', { method: 'POST', session: sessD, body: { id: uuid(), type: 'priority', accountId: 1, payload: { direction: 'up' } } });
  ok('no priority hook -> honest error', pr.j.status === 'error' && /not wired/.test(pr.j.result.error));
  const ms = await req(pD, '/api/mirror/command', { method: 'POST', session: sessD, body: { id: uuid(), type: 'message', accountId: 1, payload: { text: 'hi' } } });
  ok('no message hook -> filled, sent:false', ms.j.result.filled === true && ms.j.result.sent === false);


  // v1.0.30: localhost bind default, health, host ack, stable profile IDs,
  // paired devices, TEST mode isolation (sample only, real hooks untouched).
  ok('default bind localhost only', srvA.address().address === '127.0.0.1', srvA.address().address);
  const health = await req(pA, '/api/mirror/health');
  ok('health endpoint', health.status === 200 && health.j.ok === true && health.j.testMode === false);
  ok('stable profileId in state', st.j.accounts.every(a => a.profileId === 'muse-' + a.id));
  ok('pair host ack', !!paired.j.ackId && paired.j.hostAckAt > 0);
  ok('command host ack receipt', !!m1.j.receiptId && m1.j.hostAckAt > 0);
  ok('mirror page offline/retry UI', (await req(pA, '/mirror')).text.includes('offlineBox') && (await req(pA, '/mirror')).text.includes('10.0.2.2'));

  let pairedHook = null;
  const T = fakeLaptop({ userId: 'real@example.com' });
  const srvT = start(0, 't', { ...T.actions, onPaired: d => { pairedHook = d; } }, '1.0.30', { laptopId: 'laptop-T', testMode: true });
  await listen(srvT); const pT = srvT.address().port;
  const pairT = await req(pT, '/api/mirror/pair', { method: 'POST', body: { userId: 'test', code: srvT.mirror.pairingCode(), deviceName: 'emulator' } });
  ok('test mode pair userId=test + ack hook', pairT.status === 200 && pairT.j.testMode === true && pairedHook && pairedHook.ackId === pairT.j.ackId);
  const stT = await req(pT, '/api/mirror/state', { session: pairT.j.sessionToken });
  ok('test mode sample profiles only', stT.j.testMode === true && stT.j.accounts.length === 3
    && stT.j.accounts.every(a => a.profileId.startsWith('sample-')) && !/AiSolution|shaon|real@/.test(stT.text));
  const cmdT = await req(pT, '/api/mirror/command', { method: 'POST', session: pairT.j.sessionToken, body: { id: uuid(), type: 'approve', accountId: 9002, payload: {} } });
  ok('test approve inert fixture', cmdT.j.status === 'done' && cmdT.j.result.test === true && T.calls.allow.length === 0);
  ok('test real account id rejected', (await req(pT, '/api/mirror/command', { method: 'POST', session: pairT.j.sessionToken, body: { id: uuid(), type: 'approve', accountId: 1, payload: {} } })).status === 400);
  ok('paired devices listed', srvT.mirror.pairedDevices().length === 1 && srvT.mirror.pairedDevices()[0].deviceName === 'emulator');
  srvT.close();


  // v1.0.31 recipient stability, carried into the v1.0.34 messaging UI:
  // stable profileId persisted across reorder + cold restart; missing
  // profile -> explicit selection, composer disabled, never silent switch.
  const page34 = (await req(pA, '/mirror')).text;
  ok('recipient persisted by profileId', page34.includes('mm-target-profile') && page34.includes('selectedProfile'));
  ok('drafts persisted per profileId', page34.includes('mm-drafts') && page34.includes('drafts[selectedProfile]'));
  ok('keyboard dismiss on pair/send', page34.includes('dismissKeyboard()') && page34.includes('scrollIntoView'));
  {
    const vm = require('vm');
    const script = page34.split('<script>')[1].split('</script>')[0];
    const store = { 'mm-session': 'sess' };
    function runPage(accounts) {
      const els = {};
      const mk = () => ({ children: [], style: {}, textContent: '', value: '', disabled: false,
        classList: { add() {}, remove() {}, toggle() {} },
        appendChild(c) { this.children.push(c); }, set innerHTML(v) { this._html = v; this.children = []; },
        get innerHTML() { return this._html || ''; }, querySelector() { return mk(); },
        querySelectorAll() { return []; }, setAttribute() {}, getAttribute() { return ''; },
        scrollIntoView() {}, blur() { this.blurred = true; } });
      const document = { activeElement: mk(), body: mk(),
        getElementById: id => els[id] || (els[id] = mk()),
        createElement: () => mk(), querySelectorAll: () => [] };
      const sandbox = { document, sessionStorage: { getItem: k => store[k] ?? null, setItem: (k,v)=>{store[k]=String(v);}, removeItem: k=>{delete store[k];} }, localStorage: {
          getItem: k => store[k] ?? null, setItem: (k, v) => { store[k] = String(v); },
          removeItem: k => { delete store[k]; } },
        fetch: () => Promise.reject(new Error('offline')), crypto, location: { reload() {} },
        navigator: { userAgent: 'test' },
        setInterval: () => 0, clearInterval() {}, console };
      sandbox.addEventListener = () => {}; sandbox.window = sandbox; vm.createContext(sandbox);
      vm.runInContext(script, sandbox);
      sandbox.render({ accounts, recentResults: [], testMode: true });
      return { els, sandbox };
    }
    const A = { id: 9001, profileId: 'sample-1', threadId: 'sample-1:main', name: 'Sample 1 (TEST)', color: '#111', priority: 0, alwaysAllow: true, needsAllow: false, preview: 'hi', previewAt: 1, unread: 2, historyConnected: true };
    const B = { id: 9002, profileId: 'sample-2', threadId: 'sample-2:main', name: 'Sample 2 (TEST)', color: '#222', priority: 1, alwaysAllow: false, needsAllow: true, preview: null, previewAt: null, unread: null, historyConnected: false };
    let r = runPage([A, B]);
    r.sandbox.selectProfile('sample-1', true);
    ok('selection persisted', store['mm-target-profile'] === 'sample-1');
    ok('send button names recipient', /Sample 1/.test(r.els.sendBtn.textContent) && !r.els.sendBtn.disabled);
    ok('chat list row preview/time/unread', r.els.chatList.innerHTML.includes('hi') && r.els.chatList.innerHTML.includes('badge'));
    r.els.msg.value = 'draft for one'; r.sandbox.onDraftInput();
    r = runPage([B, A]); // reorder + cold restart (fresh page, same storage)
    ok('recipient preserved after reorder+restart', /Sample 1/.test(r.els.sendBtn.textContent));
    ok('draft preserved after restart', r.els.msg.value === 'draft for one');
    r.sandbox.selectProfile('sample-2', true);
    ok('draft is per-thread (other thread empty)', r.els.msg.value === '');
    r.sandbox.selectProfile('sample-1', true);
    ok('draft restored per-thread', r.els.msg.value === 'draft for one');
    r.sandbox.showTab('controls'); // v1.0.87 tab-scoped render paints on switch
    ok('controls separate from chat (aa only in controls pane)',
      r.els.controlsList.innerHTML.includes('data-aa') && !r.els.messages.innerHTML.includes('data-aa')
      && page34.includes('tabControls') && page34.includes('controlsPane'));
    r = runPage([B]); // selected profile vanished (selection still sample-1 in store? reselect first)
    r.sandbox.selectProfile('sample-1', false); r.sandbox.render({ accounts: [B], recentResults: [] });
    ok('missing profile -> explicit selection, composer disabled',
      r.els.sendBtn.disabled && r.els.msg.disabled && /Select an account/.test(r.els.sendBtn.textContent));
  }

  // v1.0.34: messaging state (preview/time/unread/thread/history honesty),
  // thread endpoint, idle notModified, controls ack, delivery states.
  {
    ok('chats/controls tabs + search + back', page34.includes('tabChats') && page34.includes('searchBox') && page34.includes('backBtn'));
    ok('wide+phone responsive layouts', page34.includes('@media (max-width:760px)') && page34.includes('chat-open'));
    ok('delivery states pending/host-confirmed/done', page34.includes("status:'pending'") && page34.includes('host-confirmed') && page34.includes('deliveryLabel'));
    ok('controls wait for host ack (no optimistic toggle)', page34.includes('pendingControls') && page34.includes('waitingHost'));
    ok('history-not-connected honesty in UI', page34.includes('noHistory') && page34.includes('Chat history not connected yet'));
    const stA = await req(pA, '/api/mirror/state', { session: sessA });
    // sessA was revoked above; re-pair for v1.0.34 checks
    const pair2 = await req(pA, '/api/mirror/pair', { method: 'POST', body: { userId: 'shaon@example.com', code: srvA.mirror.pairingCode() } });
    const sess2 = pair2.j.sessionToken;
    const st34 = await req(pA, '/api/mirror/state', { session: sess2 });
    ok('real state preview/unread null, history not connected (never faked)',
      st34.j.accounts.every(a => a.preview === null && a.unread === null && a.historyConnected === false && a.threadId === a.profileId + ':main'));
    ok('stateHash present', typeof st34.j.stateHash === 'string' && st34.j.stateHash.length === 16);
    const idle = await fetch(`http://127.0.0.1:${pA}/api/mirror/state`, { headers: { 'x-mirror-session': sess2, 'x-state-hash': st34.j.stateHash } });
    const idleJ = await idle.json();
    ok('idle poll notModified tiny body', idleJ.notModified === true && JSON.stringify(idleJ).length < 120);
    const thReal = await req(pA, '/api/mirror/thread?profileId=muse-1', { session: sess2 });
    ok('real thread historyConnected:false, no fake messages',
      thReal.j.historyConnected === false && thReal.j.messages.length === 0 && /not connected/.test(thReal.j.note));
    ok('unknown thread 404', (await req(pA, '/api/mirror/thread?profileId=nope', { session: sess2 })).status === 404);
    // Sample mode with 10 profiles: fixture preview/unread/thread + message append
    const srvS = start(0, 't', fakeLaptop({}).actions, '1.0.34', { laptopId: 'laptop-S', testMode: true, sampleCount: 10 });
    await listen(srvS); const pS = srvS.address().port;
    const pairS = await req(pS, '/api/mirror/pair', { method: 'POST', body: { userId: 'test', code: srvS.mirror.pairingCode() } });
    const stS = await req(pS, '/api/mirror/state', { session: pairS.j.sessionToken });
    ok('10 sample profiles with fixture preview/unread', stS.j.accounts.length === 10
      && stS.j.accounts.every(a => a.preview && a.preview.includes('(TEST)') && a.unread !== null && a.historyConnected));
    const thS = await req(pS, '/api/mirror/thread?profileId=sample-1', { session: pairS.j.sessionToken });
    ok('sample thread fixture labelled TEST', thS.j.testMode === true && thS.j.messages.length === 2);
    const msgS = await req(pS, '/api/mirror/command', { method: 'POST', session: pairS.j.sessionToken, body: { id: uuid(), type: 'message', accountId: 9001, payload: { text: 'hello sample' } } });
    const thS2 = await req(pS, '/api/mirror/thread?profileId=sample-1', { session: pairS.j.sessionToken });
    ok('sample message appends fixture thread + host ack', msgS.j.status === 'done' && !!msgS.j.receiptId
      && thS2.j.messages.length === 3 && thS2.j.messages[2].text === 'hello sample');
    const aaS = await req(pS, '/api/mirror/command', { method: 'POST', session: pairS.j.sessionToken, body: { id: uuid(), type: 'always-allow', accountId: 9003, payload: { value: true } } });
    const stS2 = await req(pS, '/api/mirror/state', { session: pairS.j.sessionToken });
    ok('controls change only via host-confirmed command', aaS.j.result.value === true
      && stS2.j.accounts.find(a => a.id === 9003).alwaysAllow === true && stS2.j.stateHash !== stS.stateHash);
    srvS.close();
  }

  // v1.0.33: Android offline/retry — failed main navigation tracked,
  // onPageFinished clears error UI only after confirmed success; timeout
  // surfaces Retry; URL editable; emulator hint hidden on real phones;
  // 10.0.2.2 reaches loopback with LAN OFF (instructions corrected).
  {
    const fs = require('fs'); const path = require('path');
    const main = fs.readFileSync(path.join(__dirname, '..', 'android/app/src/main/java/com/exandata/musemulti/MainActivity.java'), 'utf8');
    ok('android tracks failed main navigation', main.includes('LoadTracker') && main.includes('onMainFrameError') && main.includes('FINISH_FAILED'));
    ok('android http error handled', main.includes('onReceivedHttpError') && main.includes('onMainFrameHttpError'));
    ok('android load timeout + retry UI', main.includes('LOAD_TIMEOUT_MS') && main.includes('Server unreachable') && main.includes('showOffline'));
    ok('android retry uses editable URL field', main.includes('retry.setOnClickListener(v -> connectFromInput())'));
    ok('android emulator detection hides 10.0.2.2 hint on real phones',
      main.includes('isEmulator()') && main.includes('Build.FINGERPRINT') && main.includes('192.168.x.x'));
    ok('android emulator LAN OFF instruction', main.includes('LAN can stay OFF'));
    const renderer = fs.readFileSync(path.join(__dirname, '..', 'renderer/renderer.js'), 'utf8');
    ok('settings emulator LAN OFF instruction', renderer.includes('LAN can stay OFF') && !renderer.includes('needs LAN on, or adb reverse'));
    const page33 = (await req(pA, '/mirror')).text;
    ok('mirror offline text LAN guidance', page33.includes('LAN can stay OFF') && page33.includes('offlineBox'));
  }

  // v1.0.35: real history sync markers (full suite: mirror/test-history.js)
  {
    const page35 = (await req(pA, '/mirror')).text;
    ok('v35 page seen-on-open + reason/empty/refresh UI',
      page35.includes('/api/mirror/seen') && page35.includes('reasonText')
      && page35.includes('emptyChat') && page35.includes('refreshThread'));
    const srvH = start(0, 't', fakeLaptop({}).actions, '1.0.35', { laptopId: 'laptop-H35', testMode: true });
    await listen(srvH); const pH = srvH.address().port;
    const pairH = await req(pH, '/api/mirror/pair', { method: 'POST', body: { userId: 'test', code: srvH.mirror.pairingCode() } });
    const seenH = await req(pH, '/api/mirror/seen', { method: 'POST', session: pairH.j.sessionToken, body: { profileId: 'sample-2' } });
    const stH = await req(pH, '/api/mirror/state', { session: pairH.j.sessionToken });
    ok('v35 test-mode mark-seen ack clears unread', seenH.j.ok && !!seenH.j.receiptId
      && stH.j.accounts.find(a => a.profileId === 'sample-2').unread === 0);
    ok('v35 state carries historyReason/previewStale fields',
      stH.j.accounts.every(a => 'historyReason' in a && 'previewStale' in a));
    srvH.close();
  }

  [srvA, srvB, srvC, srvD].forEach(s => s.close());
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
