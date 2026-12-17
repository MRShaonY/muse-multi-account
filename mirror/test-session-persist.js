// v1.0.59 inert: hashed session persistence across companion restart +
// composer Enter/voice markers. No real accounts/passwords/network out.
'use strict';
const assert = require('assert'); const fs = require('fs'); const os = require('os');
const path = require('path'); const crypto = require('crypto');
const companion = require('../companion');
let pass = 0; const t = async (n, f) => { await f(); pass++; console.log('ok -', n); };
const actions = { getState: () => ({ accounts: [{ id: 1, name: 'AiSolution' }, { id: 2, name: 'MD 02' }], alwaysAllow: [], needsAllow: [], priorityOrder: [1, 2] }),
  identity: () => ({ userId: 'owner' }) };
async function boot(file, laptopId = 'laptop-test') {
  const srv = companion.start(0, 'tok', actions, '1.0.59', { testMode: true, sampleCount: 2, laptopId, sessionFile: file });
  await new Promise(r => srv.once('listening', r));
  return { srv, base: `http://127.0.0.1:${srv.address().port}` };
}
const close = srv => new Promise(r => srv.close(r));
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-sess-'));
  const file = path.join(dir, 'sessions.json');
  let token;
  await t('login + state + grid accounts', async () => {
    const { srv, base } = await boot(file);
    const r = await fetch(base + '/api/mirror/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: 'test-password' }) });
    assert.strictEqual(r.status, 200); token = (await r.json()).sessionToken; assert.ok(token);
    const st = await fetch(base + '/api/mirror/state', { headers: { 'x-mirror-session': token } });
    assert.strictEqual(st.status, 200); assert.strictEqual((await st.json()).accounts.length, 2);
    const un = await fetch(base + '/api/mirror/state'); assert.strictEqual(un.status, 401);
    await close(srv);
  });
  await t('hash-only storage, no raw token/password', async () => {
    const raw = fs.readFileSync(file, 'utf8');
    assert.ok(!raw.includes(token) && !raw.includes('test-password') && !/cookie/i.test(raw));
    const rec = JSON.parse(raw);
    assert.strictEqual(rec.sessions[0].hash, crypto.createHash('sha256').update(token).digest('hex'));
  });
  await t('session survives companion/app restart (no re-pair)', async () => {
    const { srv, base } = await boot(file);
    const st = await fetch(base + '/api/mirror/state', { headers: { 'x-mirror-session': token } });
    assert.strictEqual(st.status, 200); assert.strictEqual((await st.json()).accounts.length, 2);
    const inv = await fetch(base + '/api/mirror/inventory', { headers: { 'x-mirror-session': token } });
    assert.strictEqual(inv.status, 200);
    // revoke, then restart: must stay revoked
    const rv = await fetch(base + '/api/mirror/revoke', { method: 'POST', headers: { 'x-mirror-session': token, 'content-type': 'application/json' }, body: '{}' });
    assert.strictEqual(rv.status, 200); await close(srv);
    const b2 = await boot(file);
    assert.strictEqual((await fetch(b2.base + '/api/mirror/state', { headers: { 'x-mirror-session': token } })).status, 401);
    await close(b2.srv);
  });
  await t('expired session never revives after restart', async () => {
    const { srv, base } = await boot(file);
    const r = await fetch(base + '/api/mirror/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: 'test-password' }) });
    const tk2 = (await r.json()).sessionToken; await close(srv);
    const rec = JSON.parse(fs.readFileSync(file, 'utf8'));
    rec.sessions.forEach(x => { x.expiresAt = Date.now() - 1000; });
    fs.writeFileSync(file, JSON.stringify(rec));
    const b2 = await boot(file);
    assert.strictEqual((await fetch(b2.base + '/api/mirror/state', { headers: { 'x-mirror-session': tk2 } })).status, 401);
    assert.strictEqual(JSON.parse(fs.readFileSync(file, 'utf8')).sessions.length, 0);
    await close(b2.srv);
  });
  await t('401 client shows password box, not empty grid', async () => {
    const html = companion.mirrorHtml('1.0.59');
    assert.ok(html.includes('showLoginAgain') && html.includes("s._status===401"));
    assert.ok(html.includes("sessionStorage.removeItem('mm-session')"));
  });
  await t('composer: Enter send, Shift+Enter newline, mic right, voice bn/en + unsupported', async () => {
    const html = companion.mirrorHtml('1.0.59');
    assert.ok(html.includes('onkeydown="msgKey(event)"'));
    assert.ok(html.includes("e.key==='Enter'&&!e.shiftKey") && html.includes('e.isComposing'));
    assert.ok(html.indexOf('id="msg"') < html.indexOf('id="micBtn"') && html.indexOf('id="micBtn"') < html.indexOf('id="sendBtn"'));
    assert.ok(html.includes('SpeechRecognition') && html.includes('webkitSpeechRecognition'));
    assert.ok(html.includes("'bn-BD'") && html.includes("'en-US'") && html.includes('cycleVoiceLang'));
    assert.ok(html.includes('voiceUnsupported') && html.includes('interimResults'));
    assert.ok(!JSON.stringify(html).match(/localStorage\.setItem\('mm-session'/));
  });
  await t('All Auto Approve OFF beside ON, host-confirmed, then individual enable', async () => {
    const html = companion.mirrorHtml('1.0.59');
    assert.ok(html.includes('data-aa-all="1"') && html.includes('data-aa-all="0"'));
    assert.ok(html.indexOf('allAaOn') < html.indexOf('allAaOff'));
    assert.ok(html.includes("controlCmd('always-allow-all'"));
    const { srv, base } = await boot(file);
    const r = await fetch(base + '/api/mirror/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: 'test-password' }) });
    const tk = (await r.json()).sessionToken;
    const cmd = async (type, accountId, payload) => {
      const rr = await fetch(base + '/api/mirror/command', { method: 'POST',
        headers: { 'x-mirror-session': tk, 'content-type': 'application/json' },
        body: JSON.stringify({ id: 'cmd-' + Math.random().toString(16).slice(2) + Date.now(), type, accountId, payload }) });
      assert.strictEqual(rr.status, 200); const j = await rr.json(); assert.strictEqual(j.status, 'done', JSON.stringify(j)); return j; };
    const state = async () => (await (await fetch(base + '/api/mirror/state', { headers: { 'x-mirror-session': tk } })).json()).accounts;
    let accs = await state(); const first = accs[0].id;
    await cmd('always-allow-all', first, { value: true });
    accs = await state(); assert.ok(accs.every(a => a.alwaysAllow && a.tier === 'auto'));
    await cmd('always-allow-all', first, { value: false });
    accs = await state(); assert.ok(accs.every(a => !a.alwaysAllow && a.tier !== 'auto'));
    await cmd('always-allow', accs[1].id, { value: true });
    accs = await state();
    assert.strictEqual(accs.filter(a => a.alwaysAllow).length, 1);
    assert.strictEqual(accs.find(a => a.alwaysAllow).id, accs[1].id);
    await close(srv);
  });
  await t('chat bubbles: user right distinct, assistant left light', async () => {
    const html = companion.mirrorHtml('1.0.59');
    assert.ok(html.includes('.msg.me{align-self:flex-end;background:#d9f2c4')); // v1.0.62 WhatsApp greenish
    assert.ok(html.includes('.msg.them{align-self:flex-start;background:#ffffff'));
    assert.ok(html.includes("(m.from==='me'||m.role==='user')?'me':'them'"));
  });
  console.log(`session-persist ${pass}/${pass} PASS`);
})().catch(e => { console.error(e); process.exit(1); });
