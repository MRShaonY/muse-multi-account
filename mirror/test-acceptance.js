'use strict';
// v1.0.51 owner acceptance, end to end in VM with inert profiles:
// same Muse Multi login on Android A + Android B + Chrome (simulated
// clients, same mirror page/protocol the APK WebView and Chrome use),
// matching 50/100 saved inventory, zero wake on listing, one shared
// host view on simultaneous opens, actually USE the selected account
// through the host (message/comment/approve/thread/controls), budget,
// draft-safe sleep on last close/revoke, no secrets to clients.
// No real accounts, no network beyond 127.0.0.1.
const assert = require('assert');
const { start } = require('../companion');
let pass = 0, fail = 0;
async function t(name, fn) { try { await fn(); pass++; console.log('ok', name); }
  catch (e) { fail++; console.log('FAIL', name, e.message); } }

async function run(n) {
  const host = { wakes: 0, sleeps: 0, refreshes: 0, sent: [], filled: [], approved: [],
    aa: new Set(), live: new Set() };
  const accounts = Array.from({ length: n }, (_, k) => ({ id: k + 1, name: 'Inert ' + (k + 1), mirrorShare: true }));
  const actions = {
    userId: 'owner',
    getState: () => ({ accounts, alwaysAllow: [...host.aa], needsAllow: [2],
      priorityOrder: accounts.map(a => a.id),
      engine: { live: host.live.size, sleeping: n - host.live.size, saved: n } }),
    refreshState: async () => { host.refreshes++; },
    openAccount: async (id) => { host.wakes++; await new Promise(r => setTimeout(r, 40)); host.live.add(id); return true; },
    closeAccount: async (id) => { host.sleeps++; host.live.delete(id); return true; },
    message: async (id, text) => { host.sent.push({ id, text, live: host.live.has(id) }); return true; },
    comment: async (id, text) => { host.filled.push({ id, text, live: host.live.has(id) }); return true; },
    allow: async (id) => { host.approved.push({ id, live: host.live.has(id) }); return true; },
    alwaysAllow: (id, v) => { v ? host.aa.add(id) : host.aa.delete(id); return true; },
    priority: async () => true, tier: async () => true, bulkTopTier: async () => ({ ok: true }),
    thread: async (id) => ({ historyConnected: true, messages: [
      { role: 'assistant', text: 'inert history ' + id, at: 1700000000000 }] }),
    markSeen: async () => ({ unread: 0 }),
  };
  const srv = start(0, 'tok', actions, '1.0.51', { activeViewBudget: 2 });
  await new Promise(r => srv.on('listening', r));
  const base = 'http://127.0.0.1:' + srv.address().port;
  const pair = async (dev, uid = 'owner') => {
    const code = srv.mirror.pairingCode();
    const r = await fetch(base + '/api/mirror/pair', { method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ userId: uid, code, deviceName: dev }) });
    return { status: r.status, body: await r.json() };
  };
  const api = async (tok, p, m = 'GET', b) => {
    const r = await fetch(base + p, { method: m,
      headers: { 'x-mirror-session': tok, 'content-type': 'application/json' },
      body: b ? JSON.stringify(b) : undefined });
    return { status: r.status, body: await r.json() };
  };
  const cmd = (tok, id, type, accountId, payload) =>
    api(tok, '/api/mirror/command', 'POST', { id, type, accountId, payload });
  try {
    let A, B, C;
    await t(n + ' same login pairs Android A/B + Chrome; wrong login refused', async () => {
      assert.strictEqual((await pair('Android X', 'someone-else')).status, 401);
      A = (await pair('Android A')).body.sessionToken;
      B = (await pair('Android B')).body.sessionToken;
      C = (await pair('Chrome')).body.sessionToken;
      assert.ok(A && B && C && A !== B && B !== C);
    });
    await t(n + ' matching inventory, zero wake/refresh on listing', async () => {
      const invs = [];
      for (const tok of [A, B, C]) invs.push((await api(tok, '/api/mirror/inventory')).body);
      for (const inv of invs) {
        assert.strictEqual(inv.saved, n); assert.strictEqual(inv.live, 0);
        assert.strictEqual(inv.sleeping, n); assert.strictEqual(inv.accounts.length, n);
        assert.ok(!JSON.stringify(inv).match(/cookie|password|sessionToken/i));
      }
      assert.deepStrictEqual(invs[0].accounts, invs[1].accounts);
      assert.deepStrictEqual(invs[0].accounts, invs[2].accounts);
      assert.strictEqual(host.wakes, 0); assert.strictEqual(host.refreshes, 0);
    });
    await t(n + ' simultaneous opens share one host view; use via host', async () => {
      const [r1, r2] = await Promise.all([
        api(A, '/api/mirror/open', 'POST', { profileId: 'muse-1' }),
        api(B, '/api/mirror/open', 'POST', { profileId: 'muse-1' })]);
      assert.strictEqual(r1.status, 200); assert.strictEqual(r2.status, 200);
      assert.strictEqual(host.wakes, 1); assert.strictEqual(host.live.size, 1);
      // A sends through the host on the shared live view; dedupe replay.
      const m1 = await cmd(A, 'accept-msg-0001', 'message', 1, { text: 'hello from A' });
      assert.strictEqual(m1.body.status, 'done'); assert.strictEqual(m1.body.result.sent, true);
      const replay = await cmd(A, 'accept-msg-0001', 'message', 1, { text: 'hello from A' });
      assert.strictEqual(replay.body.deduped, true);
      assert.strictEqual(host.sent.length, 1);
      assert.deepStrictEqual(host.sent[0], { id: 1, text: 'hello from A', live: true });
      assert.strictEqual(host.wakes, 1); // use did not wake a second view
      // B reads thread + approves on the same shared view.
      const th = await api(B, '/api/mirror/thread?profileId=muse-1');
      assert.strictEqual(th.body.historyConnected, true);
      assert.strictEqual(th.body.messages[0].text, 'inert history 1');
      const ap = await cmd(B, 'accept-appr-001', 'approve', 1, {});
      assert.strictEqual(ap.body.status, 'done');
      assert.deepStrictEqual(host.approved, [{ id: 1, live: true }]);
      assert.strictEqual(host.wakes, 1); assert.strictEqual(host.sleeps, 0);
      const inv = (await api(C, '/api/mirror/inventory')).body;
      assert.strictEqual(inv.live, 1); assert.strictEqual(inv.saved, n);
      assert.strictEqual(inv.accounts[0].openClients, 2);
    });
    await t(n + ' use without open = transient lease, budget-enforced, sleeps after', async () => {
      // Chrome never opened muse-2: comment wakes it transiently (2nd slot), then sleeps.
      const c1 = await cmd(C, 'accept-cmt-0001', 'comment', 2, { text: 'fill this' });
      assert.strictEqual(c1.body.status, 'done');
      assert.deepStrictEqual(host.filled, [{ id: 2, text: 'fill this', live: true }]);
      assert.strictEqual(host.live.has(2), false); // slept after transient use
      // Fill budget (muse-1 leased + muse-3), then use of muse-4 refused plainly.
      assert.strictEqual((await api(C, '/api/mirror/open', 'POST', { profileId: 'muse-3' })).status, 200);
      const over = await cmd(C, 'accept-msg-0002', 'message', 4, { text: 'no slot' });
      assert.strictEqual(over.body.status, 'error');
      assert.match(over.body.result.error, /budget full/);
      assert.strictEqual(host.sent.length, 1); // never executed
      await api(C, '/api/mirror/close', 'POST', { profileId: 'muse-3' });
    });
    await t(n + ' controls host-ack without waking; last close + revoke sleep', async () => {
      const wakesBefore = host.wakes;
      const aa = await cmd(C, 'accept-aa-00001', 'always-allow', 5, { value: true });
      assert.strictEqual(aa.body.status, 'done'); assert.ok(host.aa.has(5));
      assert.strictEqual(host.wakes, wakesBefore);
      await api(A, '/api/mirror/close', 'POST', { profileId: 'muse-1' });
      assert.strictEqual(host.live.has(1), true); // B still holding
      // Revoking B (last holder) sleeps the view, no leaked live view.
      await api(B, '/api/mirror/revoke', 'POST', {});
      await new Promise(r => setTimeout(r, 30));
      assert.strictEqual(host.live.has(1), false);
      assert.strictEqual((await api(B, '/api/mirror/inventory')).status, 401);
      const inv = (await api(A, '/api/mirror/inventory')).body;
      assert.strictEqual(inv.live, 0); assert.strictEqual(inv.saved, n);
    });
    await t(n + ' mirror page is the shared Android/Chrome client', async () => {
      const html = await (await fetch(base + '/mirror')).text();
      for (const p of ['/api/mirror/inventory', '/api/mirror/open', '/api/mirror/close',
        '/api/mirror/command', '/api/mirror/thread', 'invInfo', 'openLease', 'closeLease'])
        assert.ok(html.includes(p), 'client missing ' + p);
    });
  } finally { srv.close(); }
}
(async () => { await run(50); await run(100);
  console.log(`acceptance ${pass}/${pass + fail}`); process.exit(fail ? 1 : 0); })();
