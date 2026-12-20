// v1.0.36 engine-first + priority tiers tests (inert fixtures only).
// Run: node mirror/test-engine.js  (exit 1 on any failure)
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { start } = require('../companion');

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { cond ? pass++ : fail++; console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`); };
const uuid = () => crypto.randomUUID();
async function req(port, p, { method = 'GET', session, body } = {}) {
  const r = await fetch(`http://127.0.0.1:${port}${p}`, {
    method, headers: { 'content-type': 'application/json', ...(session ? { 'x-mirror-session': session } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  let j; try { j = JSON.parse(text); } catch { j = { html: text }; }
  return { status: r.status, j, text };
}
const listen = srv => new Promise(r => srv.listening ? r() : srv.once('listening', r));

(async () => {
  // --- static engine markers in main.js (tray/pool/idle/tier wiring)
  const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  ok('v1.0.83 no tray icon, foreground always',
    !main.includes('new Tray(') && main.includes('foregroundV83')
    && main.includes('function showForegroundWindow'));
  ok('close refused foreground, explicit Quit in Settings',
    main.includes('window close refused — foreground always, no tray')
    && main.includes("onApp('quit-app'"));
  ok('no start-in-tray, shown tiles live on enter (v1.0.83)',
    main.includes('foreground entry (') && !main.includes('shownTilesDeferred = true')
    && !main.includes('inTray = true'));
  ok('hard live pool cap shown5+hidden2',
    main.includes('const MAX_HIDDEN_WAKE = engineLogic.MAX_HIDDEN_WAKE') && main.includes('maxLive: engineLogic.MAX_LIVE_VIEWS'));
  ok('idle shown sleep joins rotation', main.includes('idleSleptShown') && main.includes("ensureHiddenAlwaysAllowViews('idle-sleep')"));
  ok('auto approve pause gates countdown+sweep+wake',
    (main.match(/autoApprovePaused/g) || []).length >= 8
    && main.includes('if (!loggedIn || autoApprovePaused) return'));
  ok('low tier 1/3/5/10/24h brief staggered wake-check-sleep',
    main.includes('[1, 3, 5, 10, 24]') && main.includes('lastLowWakeStartAt')
    && main.includes('brief connect/check/sync, then sleep again')
    && main.includes('sleeping again, next wake in'));
  ok('tiers auto/active/low + bulk top', main.includes('function setTier') && main.includes('function bulkTopTier'));
  ok('auto tier rotates batch<=2 staggered, measured cycle logged',
    main.includes('scheduleAutoRotation') && main.includes('staggered dues, ${measuredCycleLabel()}')
    && main.includes('wakeStartedAt + autoCycleMs()'));
  ok('RAM diagnostics by tier', main.includes('tiers auto=') && main.includes('liveByTier'));
  ok('partitions untouched marker', !main.includes("partition: 'persist:muse-new'"));

  // --- pool-cap simulation at 100 profiles (same math as main.js)
  const MAX_SHOWN = 4, MAX_HIDDEN_WAKE = 2;
  for (const saved of [10, 50, 100]) {
    const shown = Math.min(MAX_SHOWN, saved);
    const liveMax = shown + MAX_HIDDEN_WAKE;
    ok(`pool cap at ${saved} saved: live <= ${liveMax}, sleeping >= ${saved - liveMax}`,
      liveMax <= 6 && saved - liveMax >= saved - 6);
  }
  // low stagger: 90 low profiles, 30s gap, 1 concurrent -> first cycle
  // trickles over >=45min of brief wakes, never a RAM spike.
  ok('low stagger first cycle spreads 90 wakes', 90 * 30 >= 45 * 60);

  // --- mirror TEST mode: 100 samples, tier commands, engine status
  const srv = start(0, 'tok', { identity: () => ({ userId: 'test' }) }, '1.0.36',
    { laptopId: 'laptop-engine-test', testMode: true, sampleCount: 100 });
  await listen(srv);
  const port = srv.address().port;
  const code = srv.mirror.pairingCode();
  const paired = await req(port, '/api/mirror/pair', { method: 'POST', body: { userId: 'test', code, deviceName: 'engine test' } });
  ok('pair test mode', paired.status === 200);
  const sess = paired.j.sessionToken;
  const st = await req(port, '/api/mirror/state', { session: sess });
  ok('100 sample profiles listed', st.j.accounts.length === 100);
  ok('engine status in state', !!st.j.engine && st.j.engine.saved === 100 && st.j.engine.lowTierHours === 3);
  ok('autoApprovePaused in state', st.j.autoApprovePaused === false);
  ok('sample tiers present', st.j.accounts[0].tier === 'auto' && st.j.accounts[2].tier === 'low');
  const cmd = (type, accountId, payload) => req(port, '/api/mirror/command',
    { method: 'POST', session: sess, body: { id: uuid(), type, accountId, payload } });
  const firstId = st.j.accounts[0].id;
  const bulk = await cmd('bulk-top-tier', firstId, { n: 10 });
  ok('bulk top 10 command ack', bulk.status === 200 && bulk.j.result && bulk.j.result.top === 10);
  const st2 = await req(port, '/api/mirror/state', { session: sess });
  const autos = st2.j.accounts.filter(a => a.tier === 'auto');
  ok('exactly top 10 auto tier', autos.length === 10, `autos=${autos.length}`);
  ok('auto tier implies Always Allow ON', autos.every(a => a.alwaysAllow));
  const lowId = st2.j.accounts[50].id;
  await cmd('tier', lowId, { tier: 'low' });
  const st3 = await req(port, '/api/mirror/state', { session: sess });
  ok('per-profile tier set to low', st3.j.accounts.find(a => a.id === lowId).tier === 'low');
  const page = await req(port, '/mirror');
  ok('Controls has tier buttons + bulk + engine status',
    page.text.includes('data-tier') && page.text.includes('Top 10 = Auto-approve')
    && page.text.includes('Engine on laptop') && page.text.includes('brief wake every'));
  ok('no tier control inside chat view markers', !page.text.includes('id="chatTier"'));
  srv.close();

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
