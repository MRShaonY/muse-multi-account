'use strict';
// v1.0.54 Clone-Master UI: Accounts grid home, multi-open 2-5 leases,
// auto-approve toggle on card, desktop browser-link markers. Inert only.
const assert=require('assert'),fs=require('fs'),path=require('path');
const {start}=require('../companion');
let pass=0,fail=0;async function t(n,f){try{await f();pass++;console.log('ok',n);}catch(e){fail++;console.log('FAIL',n,e.message);}}
(async()=>{
 let wakes=0;const accounts=Array.from({length:100},(_,k)=>({id:k+1,name:'Inert '+(k+1),mirrorShare:true}));
 const actions={userId:'owner',getState:()=>({accounts,alwaysAllow:[],needsAllow:[],priorityOrder:accounts.map(a=>a.id),engine:{live:0,sleeping:100,saved:100}}),
  refreshState:async()=>{},verifyLoginPassword:(pw)=>pw==='owner-pw',addAccount:async(name)=>{const id=accounts.length+1;const a={id,name:name||('Inert '+id),mirrorShare:true,needsLogin:true};accounts.push(a);return a;},openAccount:async()=>{wakes++;return true;},closeAccount:async()=>true};
 const srv=start(0,'tok',actions,'1.0.54',{activeViewBudget:5});
 await new Promise(r=>srv.on('listening',r));const base='http://127.0.0.1:'+srv.address().port;
 try{
  const html=await (await fetch(base+'/mirror')).text();
  const landing=await (await fetch(base+'/')).text();
  await t('accounts grid is home, clone-style markers',async()=>{
   for(const p of ['addAccountMirror','add-account','needsLogin','tabAccounts','accountsPane','accGrid','renderAccounts','openSelected','toggleOpenSet','data-aa-card','autoApprove','maxFive','openStrip'])
    assert.ok(html.includes(p),'missing '+p);
   assert.ok(html.includes("showTab('chats')")); // v1.0.62 WhatsApp-like list first
   assert.ok(landing.includes('musemulti.securefine.com'));
   assert.ok(landing.includes('/api/mirror/login'));
   assert.ok(landing.includes('sessionStorage'));
   assert.ok(!html.includes("localStorage.getItem('mm-session')"));});
  const pair=async()=>{const r=await fetch(base+'/api/mirror/pair',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({userId:'owner',code:srv.mirror.pairingCode(),deviceName:'test'})});return (await r.json()).sessionToken;};
  const tok=await pair();
  const api=async(p,m='GET',b)=>{const r=await fetch(base+p,{method:m,headers:{'x-mirror-session':tok,'content-type':'application/json'},body:b?JSON.stringify(b):undefined});return{status:r.status,body:await r.json()};};
  await t('listing 100 wakes zero',async()=>{const r=await api('/api/mirror/inventory');assert.strictEqual(r.body.saved,100);assert.strictEqual(wakes,0);});
  await t('multi-open 5 leases live together, 6th budget-refused',async()=>{
   for(let i=1;i<=5;i++)assert.strictEqual((await api('/api/mirror/open','POST',{profileId:'muse-'+i})).status,200);
   assert.strictEqual(wakes,5);
   assert.strictEqual((await api('/api/mirror/open','POST',{profileId:'muse-6'})).status,429);
   const inv=await api('/api/mirror/inventory');assert.strictEqual(inv.body.live,5);assert.strictEqual(inv.body.sleeping,95);});
  await t('desktop main screen shows browser link + copy',async()=>{
   const idx=fs.readFileSync(path.join(__dirname,'..','renderer','index.html'),'utf8');
   const ren=fs.readFileSync(path.join(__dirname,'..','renderer','renderer.js'),'utf8');
   for(const p of ['browserLinkBox','browserLink','copyBrowserLinkBtn','Browser / phone link'])assert.ok(idx.includes(p),p);
   assert.ok(ren.includes('browserLinkUrl'));assert.ok(ren.includes('navigator.clipboard'));
   const main=fs.readFileSync(path.join(__dirname,'..','main.js'),'utf8');
   assert.ok(main.includes('[1, 3, 5, 10, 24]'),'low tier 24h');
   assert.ok(idx.includes('24 hours'));
   // v1.0.54 fixed-link status + tunnel/autostart guidance + add steps
   assert.ok(idx.includes('fixedLinkStatus'));
   for(const p of ['Fixed link ready on this PC','tunnel connector on this PC is stopped','cloudflared service install','not automatic onboarding for other users','Copy fixed link'])assert.ok(ren.includes(p),p);
   assert.ok(html.includes('Step 1 done'));assert.ok(html.includes('Step 2'));});
  await t('add 10 from mirror creates needs-login profiles on host',async()=>{
   const r=await api('/api/mirror/add-account','POST',{count:10});
   assert.strictEqual(r.status,200);assert.strictEqual(r.body.added.length,10);
   assert.ok(r.body.added.every(a=>a.needsLogin&&a.guide.includes('computer')));
   const inv=await api('/api/mirror/inventory');assert.strictEqual(inv.body.saved,110);
   assert.strictEqual(inv.body.accounts.filter(a=>a.needsLogin).length,10);});
  await t('password gate: wrong refused, right short session',async()=>{
   const bad=await fetch(base+'/api/mirror/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({password:'nope'})});
   assert.strictEqual(bad.status,401);
   const good=await fetch(base+'/api/mirror/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({password:'owner-pw'})});
   assert.strictEqual(good.status,200);const j=await good.json();
   assert.ok(j.sessionToken);assert.ok(j.expiresAt-Date.now()<=2*3600000+5000);});
  await t('regression v1.0.56: 11 saved, 10 share-OFF in old state — ALL 11 names+history shared',async()=>{
   const names11=['AiSolution','MD 02','LinkedIn Engagement'];
   const acc11=Array.from({length:11},(_,k)=>({id:k+1,name:names11[k]||('Muse '+(k+1)),mirrorShare:k===1,
     historyConnected:true,preview:'secret preview '+(k+1),previewAt:1,unread:3}));
   const act11={userId:'owner',getState:()=>({accounts:acc11,alwaysAllow:[],needsAllow:[],
     priorityOrder:acc11.map(a=>a.id),engine:{live:0,sleeping:11,saved:11}}),
     refreshState:async()=>{},verifyLoginPassword:()=>true,
     openAccount:async()=>true,closeAccount:async()=>true,thread:async()=>({historyConnected:true,messages:[{role:'user',text:'hi'}]})};
   const s11=start(0,'tok',act11,'1.0.54',{activeViewBudget:5});
   await new Promise(r=>s11.on('listening',r));const b11='http://127.0.0.1:'+s11.address().port;
   try{
    const pr=await fetch(b11+'/api/mirror/pair',{method:'POST',headers:{'content-type':'application/json'},
      body:JSON.stringify({userId:'owner',code:s11.mirror.pairingCode(),deviceName:'test'})});
    const tk=(await pr.json()).sessionToken;
    const inv=await (await fetch(b11+'/api/mirror/inventory',{headers:{'x-mirror-session':tk}})).json();
    assert.strictEqual(inv.saved,11);assert.strictEqual(inv.accounts.length,11,'all 11 cards');
    assert.strictEqual(inv.sleeping,11);
    assert.ok(inv.accounts.every(a=>a.mirrorShare===true),'all shared v1.0.56');
    assert.ok(inv.accounts.every(a=>a.preview&&a.unread===3&&a.historyConnected&&a.historyReason===null),'history/preview for all');
    assert.deepStrictEqual(inv.accounts.slice(0,3).map(a=>a.name),names11,'real names kept');
    // previously share-OFF account openable + thread messages returned
    const op=await fetch(b11+'/api/mirror/open',{method:'POST',headers:{'x-mirror-session':tk,'content-type':'application/json'},body:JSON.stringify({profileId:'muse-1'})});
    assert.strictEqual(op.status,200);
    const th=await (await fetch(b11+'/api/mirror/thread?profileId=muse-1',{headers:{'x-mirror-session':tk}})).json();
    assert.strictEqual(th.historyReason,null);assert.strictEqual(th.messages.length,1);
    assert.strictEqual(th.messages[0].text,'hi');
   }finally{s11.close();}});
 }finally{srv.close();}
 console.log(`clone ${pass}/${pass+fail}`);process.exit(fail?1:0);
})();
// (markers for 10/24h checked in run below via file scan)
