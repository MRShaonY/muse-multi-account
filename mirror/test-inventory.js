'use strict';
// v1.0.49 inventory/open lease tests (incl. truly-simultaneous race): 50/100 inert profiles, two
// Android clients + Chrome (simulated), zero-wake listing, shared view,
// budget, draft-safe sleep hook, offline/sleep status. No real accounts.
const assert = require('assert');
const { start } = require('../companion');
let pass = 0, fail = 0;
async function t(name, fn) { try { await fn(); pass++; console.log('ok', name); }
  catch (e) { fail++; console.log('FAIL', name, e.message); } }
async function run(sampleCount) {
  let wakes = 0, sleeps = 0, refreshes = 0;
  const accounts = Array.from({length: sampleCount}, (_, k) => ({ id: k+1, name: 'Inert '+(k+1), mirrorShare: true }));
  const actions = { userId: 'owner', getState: () => ({ accounts, alwaysAllow: [], needsAllow: [], priorityOrder: accounts.map(a=>a.id), engine:{live:0,sleeping:sampleCount,saved:sampleCount} }),
    refreshState: async () => { refreshes++; }, openAccount: async () => { wakes++; await new Promise(r=>setTimeout(r,60)); return true; },
    closeAccount: async () => { sleeps++; return true; } };
  const srv = start(0, 'tok', actions, '1.0.52', { activeViewBudget: 2 });
  await new Promise(r => srv.on('listening', r));
  const base = 'http://127.0.0.1:' + srv.address().port;
  const pair = async (dev) => {
    const code = srv.mirror.pairingCode();
    const r = await fetch(base + '/api/mirror/pair', { method:'POST', headers:{'content-type':'application/json'},
      body: JSON.stringify({ userId:'owner', code, deviceName: dev }) });
    const j = await r.json(); assert.strictEqual(r.status, 200, JSON.stringify(j)); return j.sessionToken;
  };
  const api = async (tok, p, m='GET', b) => {
    const r = await fetch(base+p, { method:m, headers:{'x-mirror-session':tok,'content-type':'application/json'},
      body: b ? JSON.stringify(b) : undefined });
    return { status: r.status, body: await r.json() };
  };
  try {
    const [A,B,C] = [await pair('Android A'), await pair('Android B'), await pair('Chrome')];
    await t(sampleCount+' listing zero wake, same inventory 3 clients', async () => {
      const invs = [];
      for (const tok of [A,B,C]) { const r = await api(tok,'/api/mirror/inventory'); assert.strictEqual(r.status,200); invs.push(r.body); }
      assert.strictEqual(invs[0].saved, sampleCount); assert.strictEqual(invs[0].live, 0);
      assert.strictEqual(invs[0].sleeping, sampleCount);
      assert.deepStrictEqual(invs[0].accounts.map(a=>a.profileId), invs[1].accounts.map(a=>a.profileId));
      assert.deepStrictEqual(invs[0].accounts.map(a=>a.profileId), invs[2].accounts.map(a=>a.profileId));
      assert.strictEqual(wakes, 0); assert.strictEqual(refreshes, 0);
      assert.ok(!JSON.stringify(invs[0]).match(/cookie|password|token/i));
    });
    await t(sampleCount+' truly simultaneous opens: one wake, openClients 2', async () => {
      const [r1,r2] = await Promise.all([
        api(A,'/api/mirror/open','POST',{profileId:'muse-1'}),
        api(B,'/api/mirror/open','POST',{profileId:'muse-1'})]);
      assert.strictEqual(r1.status,200); assert.strictEqual(r2.status,200);
      assert.strictEqual(r1.body.viewStatus,'live'); assert.strictEqual(r2.body.viewStatus,'live');
      assert.strictEqual(wakes,1); // v1.0.48 race: two wakes, openClients 1/1
      assert.strictEqual(Math.max(r1.body.openClients,r2.body.openClients),2);
      assert.ok(r1.body.shared||r2.body.shared);
      const inv = await api(C,'/api/mirror/inventory');
      const a1 = inv.body.accounts.find(a=>a.profileId==='muse-1');
      assert.strictEqual(a1.openClients,2); assert.strictEqual(a1.viewStatus,'live');
      assert.strictEqual(inv.body.live,1); assert.strictEqual(inv.body.saved,sampleCount);
    });
    await t(sampleCount+' mirror client wired to inventory/open/close', async () => {
      const html = await (await fetch(base+'/mirror')).text();
      for (const p of ['/api/mirror/inventory','/api/mirror/open','/api/mirror/close','invInfo','openLease','closeLease'])
        assert.ok(html.includes(p), 'client missing '+p);
    });
    await t(sampleCount+' budget enforced, close sleeps last client', async () => {
      assert.strictEqual((await api(C,'/api/mirror/open','POST',{profileId:'muse-2'})).status,200);
      const over = await api(C,'/api/mirror/open','POST',{profileId:'muse-3'});
      assert.strictEqual(over.status,429); assert.strictEqual(over.body.viewStatus,'sleeping');
      await api(A,'/api/mirror/close','POST',{profileId:'muse-1'});
      assert.strictEqual(sleeps,0); // B still open
      const last = await api(B,'/api/mirror/close','POST',{profileId:'muse-1'});
      assert.strictEqual(last.body.viewStatus,'sleeping'); assert.strictEqual(sleeps,1);
      assert.strictEqual((await api(C,'/api/mirror/open','POST',{profileId:'muse-3'})).status,200);
    });
    await t(sampleCount+' unauthenticated inventory refused', async () => {
      assert.strictEqual((await api('bad','/api/mirror/inventory')).status,401);
    });
  } finally { srv.close(); }
}
(async () => { await run(50); await run(100);
  console.log(`inventory ${pass}/${pass+fail}`); process.exit(fail?1:0); })();
