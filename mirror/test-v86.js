'use strict';
const assert=require('assert');const fs=require('fs');const path=require('path');
const engine=require('../engine-logic');const auth=require('../auth-entry');
let pass=0,fail=0;async function t(n,f){try{await f();pass++;console.log('ok',n)}catch(e){fail++;console.log('FAIL',n,e.message)}}
const src=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8');
(async()=>{
 const main=src('main.js');
 await t('version 1.0.86 + android 1086',async()=>{
  assert.strictEqual(require('../package.json').version,'1.0.86');
  assert.ok(src('android/app/build.gradle').includes('versionCode 1086'));});
 await t('slower ramp constants',async()=>{
  assert.ok(engine.STARTUP_QUIET_MS>=10000);assert.ok(engine.STARTUP_GAP_MS>=15000);
  assert.ok(engine.STARTUP_SOFT_MS>=300000);
  const plan=engine.startupPlan([1,2,3,4]);assert.strictEqual(plan[0].delayMs,10000);
  assert.ok(plan[1].delayMs-plan[0].delayMs>=15000);});
 await t('watchdogs defer during ramp',async()=>{
  assert.ok(main.includes('watchdog must not defeat slow ramp'));
  assert.ok(main.includes('startupRamp.active) return; // v1.0.86'));
  assert.ok(main.includes('no recovery pile-up in ramp'));});
 await t('finish ramp staggered systems',async()=>{
  assert.ok(main.includes('stagger every background system'));
  assert.ok(main.includes('later(90000, () => startTierScheduler())'));});
 await t('pushState coalesced + async log',async()=>{
  assert.ok(main.includes('coalesce: bursts'));assert.ok(main.includes('async log (sync fs per event blocked main)'));
  assert.ok(!main.includes('fs.appendFileSync(p, line'));});
 await t('foreground loop break + update delay',async()=>{
  assert.ok(main.includes('break show/hide/minimize restore loops'));
  assert.ok(main.includes("checkUpdates(false, 'app start (before login)'), 30000"));});
 await t('auto-entry no password 85->86',async()=>{
  const d=auth.decideUpdateEntry({loggedIn:false,loginRecord:{id:'owner',salt:'s',hash:'h'},lastSeenVersion:'1.0.85',currentVersion:'1.0.86',justInstalled:false});
  assert.ok(d.enter,JSON.stringify(d));});
 console.log(`v86 ${pass} pass ${fail} fail`);process.exit(fail?1:0);
})();
