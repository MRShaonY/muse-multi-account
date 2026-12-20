'use strict';
// v1.0.76 cross-test + audit regression suite. Inert fixtures only:
// mock host actions, canary strings that must never leak, no real
// accounts/passwords/muse.ai. Run: node mirror/test-v76.js
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { start, mirrorHtml, landingHtml, pageHtml, safeColor, isAllowedHost, clientIpFor } = require('../companion');
const store = require('../accounts-store');
const diag = require('../diagnostics');
let pass = 0, fail = 0;
async function t(n, f) { try { await f(); pass++; console.log('ok', n); } catch (e) { fail++; console.log('FAIL', n, e.message); } }
const sleep = ms => new Promise(r => setTimeout(r, ms));
const src = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

function makeActions(over = {}) {
  const accounts = over.accounts || [
    { id: 1, name: 'AiSolution', color: '#7c5cff', needsLogin: true, historyConnected: false, historyReason: 'needs-login' },
    { id: 2, name: '<img src=x onerror=alert(1)>', color: 'red;position:fixed', historyConnected: true, preview: 'hi', previewAt: 1 },
  ];
  return {
    userId: 'owner', accounts,
    getState: () => ({ accounts, alwaysAllow: [], needsAllow: [], priorityOrder: accounts.map(a => a.id), engine: { live: 0, sleeping: accounts.length, saved: accounts.length } }),
    refreshState: async () => {},
    verifyLoginPassword: pw => pw === 'owner-pw',
    openAccount: async () => true, closeAccount: async () => true,
    thread: async () => ({ historyConnected: true, messages: [{ role: 'assistant', text: 'hello' }] }),
    remoteLoginStart: async () => ({ ok: true }),
    remoteLoginFrame: async () => ({ image: 'data:image/jpeg;base64,/9j/2Q==', width: 1000, height: 750, needsLogin: true, loggedIn: false }),
    remoteLoginInput: async () => ({ ok: true }),
    remoteLoginStop: async () => ({ ok: true }),
    ...over.extra,
  };
}
async function boot(actions, opts = {}) {
  const srv = start(0, 'tok', actions, '1.0.76', opts);
  await new Promise(r => srv.on('listening', r));
  return { srv, base: 'http://127.0.0.1:' + srv.address().port };
}
async function login(base, headers = {}) {
  const r = await fetch(base + '/api/mirror/login', { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify({ password: 'owner-pw' }) });
  return { status: r.status, body: await r.json(), headers: r.headers };
}
const bearer = tok => ({ authorization: 'Bearer ' + tok, 'content-type': 'application/json' });
async function post(base, p, tok, body, useBearer) {
  const r = await fetch(base + p, { method: 'POST', headers: useBearer ? bearer(tok) : { 'x-mirror-session': tok, 'content-type': 'application/json' }, body: JSON.stringify(body || {}) });
  let j = {}; try { j = await r.json(); } catch {}
  return { status: r.status, body: j, headers: r.headers };
}

(async () => {
  await t('version 1.0.86 + android 1087 (v76 suite)', async () => {
    assert.strictEqual(require('../package.json').version, '1.0.88');
    assert.ok(src('package.json').includes('Muse Multi v1.0.88'));
    assert.ok(src('android/app/build.gradle').includes('versionCode 1088'));
    assert.ok(src('android/app/build.gradle').includes("versionName '1.0.88'"));
  });
  await t('safeColor whitelist', async () => {
    assert.strictEqual(safeColor('#AABBCC'), '#aabbcc');
    assert.strictEqual(safeColor('red;position:fixed'), '#c96f4a');
    assert.strictEqual(safeColor('#fff'), '#c96f4a');
    assert.strictEqual(store.safeColor('x', 2), store.PALETTE[1]);
  });
  await t('accounts-store: partition forced, color whitelisted, needsLogin persists', async () => {
    const norm = store.normalizeAccounts([{ id: 3, name: 'X', partition: 'persist:muse-99', color: 'evil', needsLogin: true }]);
    assert.strictEqual(norm[0].partition, 'persist:muse-3');
    assert.ok(/^#[0-9a-f]{6}$/.test(norm[0].color));
    assert.strictEqual(norm[0].needsLogin, true);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mm76-'));
    const file = path.join(dir, 'accounts.json');
    store.saveAccountsTo(file, [{ id: 3, name: 'X', partition: 'persist:evil', color: 'evil', group: 'Main', needsLogin: true }]);
    const saved = JSON.parse(fs.readFileSync(file, 'utf8')).accounts[0];
    assert.strictEqual(saved.partition, 'persist:muse-3');
    assert.strictEqual(saved.needsLogin, true);
    assert.ok(/^#[0-9a-f]{6}$/.test(saved.color));
    assert.strictEqual(store.readAccountsFile(file)[0].needsLogin, true);
  });
  await t('legacy page escapes name + whitelists color', async () => {
    const html = pageHtml(4780, 'tok', '1.0.76');
    assert.ok(html.includes('escHtml(a.name)'));
    assert.ok(html.includes('safeColor(a.color)'));
    assert.ok(!html.includes("'+a.name+"));
    assert.ok(!html.includes("background:'+a.color"));
  });
  await t('host allowlist + cf ip only from loopback peer', async () => {
    assert.ok(isAllowedHost('127.0.0.1:4780'));
    assert.ok(isAllowedHost('musemulti.securefine.com'));
    assert.ok(isAllowedHost('192.168.1.5:4780'));
    assert.ok(isAllowedHost('100.68.1.2:4780'));
    assert.ok(!isAllowedHost('evil.example.com'));
    assert.ok(!isAllowedHost('8.8.8.8'));
    const req = (peer, cf) => ({ socket: { remoteAddress: peer }, headers: cf ? { 'cf-connecting-ip': cf } : {} });
    assert.strictEqual(clientIpFor(req('127.0.0.1', '1.2.3.4')), 'cf:1.2.3.4');
    assert.strictEqual(clientIpFor(req('192.168.1.9', '1.2.3.4')), '192.168.1.9');
  });
  await t('diagnostics structured-only: canary never leaks', async () => {
    const doc = diag.buildDiagnosticsDoc({
      version: '1.0.76',
      lines: ['2026-12-19T00:00:00.000Z [mirror-history] Muse 2: strategy=none messages=0 CANARY-NAME labels=["canary chat"]',
        'free-form CANARY line', '2026-12-19T00:00:01.000Z [auth-ok] Logged in as canary@example.com'],
      eventSummaryToday: { accounts: { 'CANARY (#2)': { label: 'CANARY', counts: { x: 1 } } } },
      recentEvents: [{ at: '2026-12-19T00:00:00Z', account: 'CANARY', type: 'login_success', detail: 'canary@example.com' }],
      tileViews: [{ id: 2, label: 'CANARY', url: 'https://muse.ai/chat/CANARYID?x=1', status: 'loaded' }],
      ram: { tiles: [{ id: 2, label: 'CANARY', state: 'shown', ramMB: 1 }] },
    });
    assert.ok(!JSON.stringify(doc).includes('CANARY'), JSON.stringify(doc));
    assert.ok(!JSON.stringify(doc).includes('canary@example.com'));
    assert.ok(doc.lines[0].includes('strategy=none'));
  });

  // ---- Bearer identity isolation + revoke
  {
    const { srv, base } = await boot(makeActions());
    try {
      const a = (await login(base)).body.sessionToken;
      const b = (await login(base)).body.sessionToken;
      await t('Bearer: remote-login owned by presented credential only', async () => {
        assert.strictEqual((await post(base, '/api/mirror/remote-login/start', a, { profileId: 'muse-1' }, true)).status, 200);
        assert.strictEqual((await post(base, '/api/mirror/remote-login/frame', b, { profileId: 'muse-1' }, true)).status, 409);
        assert.strictEqual((await post(base, '/api/mirror/remote-login/input', b, { profileId: 'muse-1', type: 'key', key: 'Enter' }, true)).status, 409);
        assert.strictEqual((await post(base, '/api/mirror/remote-login/frame', a, { profileId: 'muse-1' }, true)).status, 200);
        // header client with a different session is also 'other'
        assert.strictEqual((await post(base, '/api/mirror/remote-login/frame', b, { profileId: 'muse-1' })).status, 409);
      });
      await t('Bearer revoke actually revokes that session only', async () => {
        assert.strictEqual((await post(base, '/api/mirror/revoke', a, {}, true)).status, 200);
        const r = await fetch(base + '/api/mirror/state', { headers: bearer(a) });
        assert.strictEqual(r.status, 401);
        const r2 = await fetch(base + '/api/mirror/state', { headers: bearer(b) });
        assert.strictEqual(r2.status, 200);
        const st = await r2.json();
        assert.strictEqual(st.accounts[1].color, '#c96f4a'); // CSS injection color sanitized in state
      });
      await t('headers: no-store/nosniff/frame-deny, no CORS wildcard', async () => {
        const page = await fetch(base + '/');
        assert.strictEqual(page.headers.get('x-frame-options'), 'DENY');
        assert.ok((page.headers.get('content-security-policy') || '').includes("frame-ancestors 'none'"));
        assert.strictEqual(page.headers.get('x-content-type-options'), 'nosniff');
        assert.strictEqual(page.headers.get('access-control-allow-origin'), null);
        const mir = await fetch(base + '/mirror');
        assert.strictEqual(mir.headers.get('x-frame-options'), 'DENY');
        const st = await fetch(base + '/api/mirror/state', { headers: bearer(b) });
        assert.strictEqual(st.headers.get('cache-control'), 'no-store');
        assert.strictEqual(st.headers.get('x-content-type-options'), 'nosniff');
        const th = await fetch(base + '/api/mirror/thread?profileId=muse-2', { headers: bearer(b) });
        assert.strictEqual(th.headers.get('cache-control'), 'no-store');
        const lg = await login(base);
        assert.strictEqual(lg.headers.get('cache-control'), 'no-store');
      });
      await t('host/origin guard', async () => {
        const http = require('http');
        const badHostStatus = await new Promise(resolve => {
          const u = new URL(base);
          const req = http.request({ host: u.hostname, port: u.port, path: '/mirror', headers: { host: 'evil.example.com' } },
            res => { res.resume(); resolve(res.statusCode); });
          req.on('error', () => resolve(0)); req.end();
        });
        assert.strictEqual(badHostStatus, 403);
        const badOrigin = await fetch(base + '/api/mirror/login', { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://evil.example.com' }, body: JSON.stringify({ password: 'owner-pw' }) });
        assert.strictEqual(badOrigin.status, 403);
      });
      await t('readBody null/array/oversize/malformed -> 400 not 500', async () => {
        for (const raw of ['null', '[1,2]', '"x"', '{bad', 'x'.repeat(70000)]) {
          const r = await fetch(base + '/api/mirror/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: raw });
          assert.strictEqual(r.status, 400, raw.slice(0, 20));
        }
        const r = await fetch(base + '/api/mirror/command', { method: 'POST', headers: bearer(b), body: 'null' });
        assert.strictEqual(r.status, 400);
      });
    } finally { srv.close(); if (srv.closeAllConnections) srv.closeAllConnections(); }
  }

  // ---- remote start race + rollback + timer re-arm
  {
    let hostStarts = 0, failHost = false;
    const actions = makeActions({ extra: {
      remoteLoginStart: async () => { hostStarts++; await sleep(120); return { ok: !failHost }; },
    } });
    const { srv, base } = await boot(actions, { remoteLoginTtlMs: 600 });
    try {
      const a = (await login(base)).body.sessionToken;
      const b = (await login(base)).body.sessionToken;
      await t('remote start race: one wins, other 409, host opened once', async () => {
        const [r1, r2] = await Promise.all([
          post(base, '/api/mirror/remote-login/start', a, { profileId: 'muse-1' }, true),
          post(base, '/api/mirror/remote-login/start', b, { profileId: 'muse-1' }, true),
        ]);
        assert.deepStrictEqual([r1.status, r2.status].sort(), [200, 409]);
        assert.strictEqual(hostStarts, 1);
        await post(base, '/api/mirror/remote-login/close', r1.status === 200 ? a : b, { profileId: 'muse-1' }, true);
      });
      await t('remote start rollback on host failure, retry succeeds', async () => {
        failHost = true;
        assert.strictEqual((await post(base, '/api/mirror/remote-login/start', a, { profileId: 'muse-1' })).status, 503);
        failHost = false;
        assert.strictEqual((await post(base, '/api/mirror/remote-login/start', a, { profileId: 'muse-1' })).status, 200);
        await post(base, '/api/mirror/remote-login/close', a, { profileId: 'muse-1' });
      });
      await t('remote timer re-arms on input (active use extends)', async () => {
        assert.strictEqual((await post(base, '/api/mirror/remote-login/start', a, { profileId: 'muse-1' })).status, 200);
        await sleep(400);
        assert.strictEqual((await post(base, '/api/mirror/remote-login/input', a, { profileId: 'muse-1', type: 'key', key: 'Tab' })).status, 200);
        await sleep(400); // past original 600ms deadline, inside re-armed window
        assert.strictEqual((await post(base, '/api/mirror/remote-login/frame', a, { profileId: 'muse-1' })).status, 200);
        await sleep(800); // idle past TTL
        assert.strictEqual((await post(base, '/api/mirror/remote-login/frame', a, { profileId: 'muse-1' })).status, 409);
      });
    } finally { srv.close(); if (srv.closeAllConnections) srv.closeAllConnections(); }
  }

  // ---- add partial/full, test cap, login rate limit
  {
    let adds = 0;
    const actions = makeActions({ extra: {
      addAccount: async name => { adds++; return adds <= 2 ? { id: 10 + adds, name: name || ('Muse ' + (10 + adds)) } : null; },
    } });
    const { srv, base } = await boot(actions);
    try {
      const tok = (await login(base)).body.sessionToken;
      await t('partial add-10 returns added+full with 200', async () => {
        const r = await post(base, '/api/mirror/add-account', tok, { count: 10 });
        assert.strictEqual(r.status, 200);
        assert.strictEqual(r.body.added.length, 2);
        assert.strictEqual(r.body.full, true);
        const r2 = await post(base, '/api/mirror/add-account', tok, { count: 10 });
        assert.strictEqual(r2.status, 409);
        assert.deepStrictEqual(r2.body.added, []);
        assert.strictEqual(r2.body.full, true);
      });
      await t('empty password never burns rate limit; cf ip buckets separate', async () => {
        for (let i = 0; i < 12; i++) {
          const r = await fetch(base + '/api/mirror/login', { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': '9.9.9.9' }, body: JSON.stringify({ password: '' }) });
          assert.strictEqual(r.status, 400);
        }
        assert.strictEqual((await login(base, { 'cf-connecting-ip': '9.9.9.9' })).status, 200);
        for (let i = 0; i < 8; i++) {
          await fetch(base + '/api/mirror/login', { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': '8.8.8.8' }, body: JSON.stringify({ password: 'wrong' }) });
        }
        const blocked = await fetch(base + '/api/mirror/login', { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': '8.8.8.8' }, body: JSON.stringify({ password: 'owner-pw' }) });
        assert.strictEqual(blocked.status, 429);
        assert.strictEqual((await login(base, { 'cf-connecting-ip': '9.9.9.9' })).status, 200); // owner not locked out
      });
    } finally { srv.close(); if (srv.closeAllConnections) srv.closeAllConnections(); }
  }
  {
    const { srv, base } = await boot(makeActions(), { testMode: true, sampleCount: 99 });
    try {
      const r = await fetch(base + '/api/mirror/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: 'test-password' }) });
      const tok = (await r.json()).sessionToken;
      await t('test-mode add obeys 100 cap with partial result', async () => {
        const add = await post(base, '/api/mirror/add-account', tok, { count: 10 });
        assert.strictEqual(add.status, 200);
        assert.strictEqual(add.body.added.length, 1);
        assert.strictEqual(add.body.full, true);
        const add2 = await post(base, '/api/mirror/add-account', tok, { count: 1, name: '  Chosen Name With A Very Long Suffix Beyond Forty Chars  ' });
        assert.strictEqual(add2.status, 409);
      });
    } finally { srv.close(); if (srv.closeAllConnections) srv.closeAllConnections(); }
  }

  // ---- lease TTL refreshed by polls, expires when silent
  {
    let closes = 0;
    const actions = makeActions({ extra: { closeAccount: async () => { closes++; return true; } } });
    const { srv, base } = await boot(actions, { leaseTtlMs: 350 });
    try {
      const tok = (await login(base)).body.sessionToken;
      await t('lease TTL: polls refresh, silence expires + sleeps', async () => {
        assert.strictEqual((await post(base, '/api/mirror/open', tok, { profileId: 'muse-2' })).status, 200);
        for (let i = 0; i < 4; i++) {
          await sleep(150);
          await fetch(base + '/api/mirror/state', { headers: bearer(tok) });
        }
        assert.strictEqual(closes, 0, 'polls kept lease alive past TTL');
        await sleep(700); // independent sweep expires it, no poll needed
        assert.ok(closes >= 1, 'stale lease slept host view');
      });
    } finally { srv.close(); if (srv.closeAllConnections) srv.closeAllConnections(); }
  }

  // ---- source-level regressions (main/renderer/client/android)
  const main = src('main.js'), comp = src('companion.js'), rend = src('renderer/renderer.js');
  const preload = src('preload-allow.js');
  const android = src('android/app/src/main/java/com/exandata/musemulti/MainActivity.java');
  await t('web add does not wake/focus; chosen name manual+slice40', async () => {
    const handler = main.slice(main.indexOf('addAccount: async (name)'));
    const block = handler.slice(0, handler.indexOf('message: async'));
    assert.ok(!block.includes('ensureViewLoaded'), 'no wake on web add');
    assert.ok(!block.includes('focusedId ='), 'no focus steal on web add');
    assert.ok(main.includes("nameSource: chosen && chosen !== `Muse ${id}` ? 'manual' : null"));
    assert.ok(main.includes('String(name).trim().slice(0, 40)'));
    assert.ok(main.includes("if (color && /^#[0-9a-fA-F]{6}$/.test(String(color)))"));
  });
  await t('client: add guard/partial, teardown, remote text, mic, states', async () => {
    for (const needle of ['addBusy', "j.full?' '+t('listFull')", 'teardownSessionState',
      "localStorage.removeItem('mm-drafts')", "localStorage.removeItem('mm-outbox')",
      "fetch('/api/mirror/remote-login/close',{method:'POST',keepalive:true",
      'type="password" autocomplete="off"', 'toggleRemoteText', 'remoteSendFailed',
      'voiceProfile', 'stopVoice()', "t('noResults')", "t('loadingChat')", "t('chatLoadError')",
      'AbortController', '(threadTexts[m.text]||0)+1',
      'b.disabled=false;']) {
      assert.ok(comp.includes(needle), needle);
    }
    assert.ok(!comp.includes('b.disabled=needsLogin'));
    assert.ok(comp.includes("if(j.error||j.ok===false){remoteStatus"));
  });
  await t('history: rotation extract, busy, timeout, budget, abort-blank', async () => {
    assert.ok(main.includes("extractHistory(id, { wake: false, source: 'rotation', recentFallback: historyNeedsBackfill(id) })"));
    assert.ok(main.includes('|| historyExtractIds.has(id)'));
    assert.ok(main.includes('function execJsTimeout(view, script, ms)'));
    assert.ok(main.includes('recentFallbackFailAt'));
    assert.ok(main.includes("'background-no-fallback'"));
    assert.ok(main.includes('busySkip()'));
    assert.ok(main.includes('st.typing'));
    assert.ok(main.includes('if (!activated && !(diag.domTotal > 0)'));
    assert.ok(src('history.js').includes('new Set()'));
  });
  await t('auto-approve: pause cancels, finish rechecks, OFF hidden dropped, long card', async () => {
    assert.ok(main.includes('for (const id of [...pendingCountdowns.keys()]) cancelCountdown(id, true);'));
    assert.ok(main.includes('if (!alwaysAllow.has(id) || autoApprovePaused) {'));
    assert.ok(main.includes('if (!alwaysAllow.has(id) && isHiddenAccount(id)) break;'));
    assert.ok(preload.includes('t.slice(-2000)'));
    assert.ok(main.includes('t.slice(-2000)'));
    assert.ok(preload.includes('bestRawLen'));
  });
  await t('security/update: identity, mutex, paste gate, postpone, closeAll', async () => {
    assert.ok(main.includes('function loginIdentityAllowed(email)'));
    assert.ok(main.includes('if (!loginIdentityAllowed(email))'));
    assert.ok(main.includes('authInFlight'));
    assert.ok(main.includes('if (!loggedIn && loginRecord)'));
    assert.ok(main.includes('autoInstallPostponedUntil = Date.now() + 6 * 3600 * 1000'));
    assert.ok(main.includes('closeAllConnections'));
    assert.ok(!comp.includes("Access-Control-Allow-Origin', '*'"));
  });
  await t('android pending re-verify + basename + persisted sha', async () => {
    for (const needle of ['isSafePendingName', 'pendingInstallSha', 'verifyApkFile(apk, sha)',
      'getCanonicalPath', 'putString("pendingInstallSha"']) {
      assert.ok(android.includes(needle), needle);
    }
  });
  await t('renderer escapes names + whitelists colors', async () => {
    assert.ok(rend.includes('escHtml(a.name)'));
    assert.ok(rend.includes('safeColor(a.color, id)'));
    assert.ok(rend.includes('escHtml(nameFor(id))'));
  });

  console.log(`\nv76: ${pass} pass, ${fail} fail`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
