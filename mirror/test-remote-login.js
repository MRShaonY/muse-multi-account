'use strict';
// v1.0.62 remote interactive login + needs-login surface + light
// startup stagger. Inert: mock host actions record input TYPES only
// in assertions; a canary credential must never appear in any API
// response. No real accounts, no muse.ai. Run: node mirror/test-remote-login.js
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { start, clampRatio, validateRemoteInput, staggerPlan } = require('../companion');
let pass = 0, fail = 0;
async function t(n, f) { try { await f(); pass++; console.log('ok', n); } catch (e) { fail++; console.log('FAIL', n, e.message); } }

(async () => {
  await t('clampRatio clamps + rejects non-finite', async () => {
    assert.strictEqual(clampRatio(0.5), 0.5);
    assert.strictEqual(clampRatio(-3), 0);
    assert.strictEqual(clampRatio(7), 1);
    assert.strictEqual(clampRatio('nope'), null);
    assert.strictEqual(clampRatio(undefined), null);
  });
  await t('validateRemoteInput: click clamp, key allowlist, text cap, junk refused', async () => {
    assert.deepStrictEqual(validateRemoteInput({ type: 'click', xRatio: 2, yRatio: -1 }),
      { type: 'click', xRatio: 1, yRatio: 0 });
    assert.strictEqual(validateRemoteInput({ type: 'click', xRatio: 'x', yRatio: 0.5 }), null);
    assert.deepStrictEqual(validateRemoteInput({ type: 'key', key: 'Enter' }), { type: 'key', key: 'Enter' });
    assert.strictEqual(validateRemoteInput({ type: 'key', key: 'F12' }), null);
    assert.strictEqual(validateRemoteInput({ type: 'text', text: 'x'.repeat(900) }).text.length, 500);
    assert.strictEqual(validateRemoteInput({ type: 'text', text: '' }), null);
    assert.strictEqual(validateRemoteInput({ type: 'eval', code: '1' }), null);
    assert.strictEqual(validateRemoteInput(null), null);
  });
  await t('staggerPlan: first at once, rest 1.8s apart, single instant', async () => {
    assert.deepStrictEqual(staggerPlan([1, 2, 3, 4], 1800).map(x => x.delayMs), [0, 1800, 3600, 5400]);
    assert.deepStrictEqual(staggerPlan([9], 1800), [{ id: 9, delayMs: 0 }]);
    assert.deepStrictEqual(staggerPlan([], 1800), []);
  });

  const CANARY = 'Canary-Password-62!';
  const inputs = [];
  let frameLoggedIn = false, stops = 0, wakes = 0;
  const accounts = [
    { id: 1, name: 'AiSolution', mirrorShare: true, historyConnected: true, preview: 'hi', previewAt: 1 },
    { id: 6, name: 'Muse 6', mirrorShare: true, needsLogin: true, historyConnected: false, historyReason: 'needs-login' },
  ];
  const actions = {
    userId: 'owner',
    getState: () => ({ accounts, alwaysAllow: [], needsAllow: [], priorityOrder: [1, 6], engine: { live: 0, sleeping: 2, saved: 2 } }),
    refreshState: async () => {},
    verifyLoginPassword: pw => pw === 'owner-pw',
    openAccount: async () => { wakes++; return true; },
    closeAccount: async () => true,
    thread: async id => id === 6
      ? { historyConnected: false, historyReason: 'needs-login', needsLogin: true, messages: [{ role: 'assistant', text: 'A guided tour of Muse' }] }
      : { historyConnected: true, historyReason: null, messages: [{ role: 'assistant', text: 'hello', at: null }] },
    remoteLoginStart: async () => ({ ok: true }),
    remoteLoginFrame: async () => ({ image: 'data:image/jpeg;base64,/9j/2Q==', width: 1000, height: 750, needsLogin: !frameLoggedIn, loggedIn: frameLoggedIn }),
    remoteLoginInput: async (id, input) => { inputs.push(input); return { ok: true }; },
    remoteLoginStop: async () => { stops++; return { ok: true }; },
  };
  const srv = start(0, 'tok', actions, '1.0.62', { remoteLoginTtlMs: 60000 });
  await new Promise(r => srv.on('listening', r));
  const base = 'http://127.0.0.1:' + srv.address().port;
  const login = async () => {
    const r = await fetch(base + '/api/mirror/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: 'owner-pw' }) });
    return (await r.json()).sessionToken;
  };
  const tok = await login();
  const tok2 = await login();
  const api = async (p, b, token) => {
    const r = await fetch(base + p, { method: 'POST', headers: { 'x-mirror-session': token || tok, 'content-type': 'application/json' }, body: JSON.stringify(b || {}) });
    const text = await r.text();
    let body = {}; try { body = JSON.parse(text); } catch {}
    return { status: r.status, body, text };
  };
  const get = async p => {
    const r = await fetch(base + p, { headers: { 'x-mirror-session': tok } });
    return { status: r.status, body: await r.json() };
  };
  try {
    await t('unauthenticated remote-login APIs are 401', async () => {
      for (const a of ['start', 'frame', 'input', 'close']) {
        const r = await fetch(base + '/api/mirror/remote-login/' + a, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ profileId: 'muse-6' }) });
        assert.strictEqual(r.status, 401, a);
      }
    });
    await t('state + thread surface needsLogin, intro never served', async () => {
      const st = await get('/api/mirror/state');
      const a6 = st.body.accounts.find(a => a.id === 6);
      assert.strictEqual(a6.needsLogin, true);
      assert.strictEqual(a6.historyReason, 'needs-login');
      const th = await get('/api/mirror/thread?profileId=muse-6');
      assert.strictEqual(th.body.needsLogin, true);
      assert.deepStrictEqual(th.body.messages, []);
      assert.ok(!JSON.stringify(th.body).includes('guided tour'));
    });
    await t('start wakes host once, frame serves screenshot to owner session', async () => {
      const wakesBefore = wakes;
      const s = await api('/api/mirror/remote-login/start', { profileId: 'muse-6' });
      assert.strictEqual(s.status, 200);
      assert.strictEqual(wakes, wakesBefore + 1);
      const f = await api('/api/mirror/remote-login/frame', { profileId: 'muse-6' });
      assert.strictEqual(f.status, 200);
      assert.ok(f.body.image.startsWith('data:image/jpeg;base64,'));
      assert.strictEqual(f.body.needsLogin, true);
      assert.strictEqual(f.body.loggedIn, false);
    });
    await t('second device cannot take over the same account login', async () => {
      const s2 = await api('/api/mirror/remote-login/start', { profileId: 'muse-6' }, tok2);
      assert.strictEqual(s2.status, 409);
      const f2 = await api('/api/mirror/remote-login/frame', { profileId: 'muse-6' }, tok2);
      assert.strictEqual(f2.status, 409);
      const i2 = await api('/api/mirror/remote-login/input', { profileId: 'muse-6', type: 'key', key: 'Enter' }, tok2);
      assert.strictEqual(i2.status, 409);
    });
    await t('click coordinates clamped before host relay', async () => {
      const r = await api('/api/mirror/remote-login/input', { profileId: 'muse-6', type: 'click', xRatio: 5, yRatio: -2 });
      assert.strictEqual(r.status, 200);
      assert.deepStrictEqual(inputs[inputs.length - 1], { type: 'click', xRatio: 1, yRatio: 0 });
    });
    await t('typed credential relayed to host only, never echoed in response', async () => {
      const r = await api('/api/mirror/remote-login/input', { profileId: 'muse-6', type: 'text', text: CANARY });
      assert.strictEqual(r.status, 200);
      assert.ok(!r.text.includes(CANARY), 'canary leaked in response');
      assert.strictEqual(inputs[inputs.length - 1].text, CANARY); // host tile only
      const k = await api('/api/mirror/remote-login/input', { profileId: 'muse-6', type: 'key', key: 'Enter' });
      assert.strictEqual(k.status, 200);
      const bad = await api('/api/mirror/remote-login/input', { profileId: 'muse-6', type: 'key', key: 'F12' });
      assert.strictEqual(bad.status, 400);
    });
    await t('frame rate limit 429 on rapid poll', async () => {
      await new Promise(r => setTimeout(r, 400));
      const f1 = await api('/api/mirror/remote-login/frame', { profileId: 'muse-6' });
      assert.strictEqual(f1.status, 200);
      const f2 = await api('/api/mirror/remote-login/frame', { profileId: 'muse-6' });
      assert.strictEqual(f2.status, 429);
    });
    await t('login success frame auto-closes remote session', async () => {
      frameLoggedIn = true;
      await new Promise(r => setTimeout(r, 400));
      const f = await api('/api/mirror/remote-login/frame', { profileId: 'muse-6' });
      assert.strictEqual(f.body.loggedIn, true);
      assert.ok(stops >= 1, 'host stop called');
      const again = await api('/api/mirror/remote-login/frame', { profileId: 'muse-6' });
      assert.strictEqual(again.status, 409);
    });
    await t('page has Login here + remote overlay, EN/BN, no credential storage', async () => {
      const html = await (await fetch(base + '/mirror')).text();
      for (const p of ['remotePane', 'remoteImg', 'remoteText', 'openRemoteLogin', 'remoteTap',
        'remoteSendText', 'Login here', 'এখানে লগইন করুন', 'not logged in',
        'লগইন আপনার কম্পিউটারেই থাকবে', 'data-remote-login', 'needs-login'])
        assert.ok(html.includes(p), 'missing ' + p);
      assert.ok(!html.includes('localStorage.setItem(\'mm-remote'), 'remote text stored');
      // v1.0.62 WhatsApp-like chat UI markers
      for (const p of ['#d9f2c4', '.msg.them{align-self:flex-start;background:#ffffff',
        'chatAvatar', "showTab('chats')", 'backToList', 'badge', 'chatRow', 'fmtTime(a.previewAt)'])
        assert.ok(html.includes(p), 'WA UI missing ' + p);
    });
    await t('main.js wiring: capturePage JPEG, sendInputEvent, insertText, no text logging, stagger, companion-first', async () => {
      const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
      for (const p of ['remoteLoginStart', 'remoteLoginFrame', 'remoteLoginInput', 'remoteLoginStop',
        'capturePage()', 'toJPEG(60)', 'sendInputEvent', 'insertText', 'remoteLoginIds',
        'staggerPlan(toLoad, 1800)', 'light startup'])
        assert.ok(main.includes(p), 'missing ' + p);
      assert.ok(!/logEvent\([^)]*input\.text/.test(main), 'typed text in a log call');
      const enter = main.slice(main.indexOf('function enterApp'));
      assert.ok(enter.indexOf('startCompanion();') < enter.indexOf('syncTileLoading();'),
        'companion must start before tile loads');
      const comp = fs.readFileSync(path.join(__dirname, '..', 'companion.js'), 'utf8');
      assert.ok(!/console\.log\([^)]*body/.test(comp), 'body logged in companion');
    });
  } finally { srv.close(); }

  // Timeout: short TTL server, session auto-closes.
  const srv2 = start(0, 'tok', actions, '1.0.62', { remoteLoginTtlMs: 60 });
  await new Promise(r => srv2.on('listening', r));
  const base2 = 'http://127.0.0.1:' + srv2.address().port;
  try {
    await t('remote session auto-closes on timeout', async () => {
      const lr = await fetch(base2 + '/api/mirror/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: 'owner-pw' }) });
      const tk = (await lr.json()).sessionToken;
      const call = async a => {
        const r = await fetch(base2 + '/api/mirror/remote-login/' + a, { method: 'POST', headers: { 'x-mirror-session': tk, 'content-type': 'application/json' }, body: JSON.stringify({ profileId: 'muse-6' }) });
        return r.status;
      };
      frameLoggedIn = false;
      assert.strictEqual(await call('start'), 200);
      await new Promise(r => setTimeout(r, 160));
      assert.strictEqual(await call('frame'), 409);
    });
  } finally { srv2.close(); }

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
