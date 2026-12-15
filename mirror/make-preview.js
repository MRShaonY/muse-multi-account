// Standalone working preview of the v1.0.34 messaging client.
//   node mirror/make-preview.js [samples=10] [out.html]
// Embeds inert TEST sample profiles + a fetch stub, so the file works
// offline in any browser (phone width = Chats list, wide = list+chat).
// No real accounts, no pairing, no Muse cookies. The live version is
// served by the laptop at /mirror after one-time pairing.
'use strict';
const fs = require('fs');
const path = require('path');
const { createMirror, mirrorHtml } = require('../companion');

const samples = Math.max(1, Math.min(100, Number(process.argv[2]) || 10));
const out = process.argv[3] || path.join(__dirname, '..', '..', 'your_files', 'muse-multi-mirror', 'mirror-preview.html');

const mirror = createMirror({ getState: () => ({ accounts: [] }) }, '1.0.34-preview', { testMode: true, sampleCount: samples, laptopId: 'preview' });
const paired = mirror.pair({ userId: 'test', code: mirror.pairingCode(), deviceName: 'preview' }, '127.0.0.1');
const sess = mirror.auth({ headers: { 'x-mirror-session': paired.body.sessionToken } });
const state = mirror.sanitizedState(sess);
const threads = {};
for (const a of state.accounts) threads[a.profileId] = mirror.thread(sess, a.profileId).body;

const stub = `<script>
/* PREVIEW ONLY: inert sample data, no laptop, no real accounts. */
localStorage.setItem('mm-session','preview');
var __state=${JSON.stringify(state)},__threads=${JSON.stringify(threads)};
window.fetch=function(p,o){o=o||{};var j;
 if(String(p).indexOf('/api/mirror/state')>=0)j=__state;
 else if(String(p).indexOf('/api/mirror/thread')>=0){var pid=decodeURIComponent(String(p).split('profileId=')[1]||'');j=__threads[pid]||{messages:[]};}
 else if(String(p).indexOf('/api/mirror/command')>=0){var c=JSON.parse(o.body||'{}');
  j={id:c.id,receiptId:'rcpt-preview',hostAckAt:Date.now(),status:'done',result:{ok:true,test:true,sent:c.type==='message',filled:true,value:c.payload&&c.payload.value}};
  if(c.type==='always-allow'){var a=__state.accounts.find(function(x){return x.id===c.accountId;});if(a)a.alwaysAllow=!!c.payload.value;}
  if(c.type==='message'||c.type==='comment'){var pid2='sample-'+(c.accountId-9000);
   if(__threads[pid2])__threads[pid2].messages.push({from:'me',text:c.payload.text,at:Date.now()});}}
 else j={ok:true};
 return Promise.resolve({status:200,json:function(){return Promise.resolve(JSON.parse(JSON.stringify(j)));}});};
</script>`;

let html = mirrorHtml('1.0.34-preview');
html = html.replace('<script>\nvar L=', stub + '<script>\nvar L=');
html = html.replace('</body>', '<div style="padding:8px 14px" class="hint">PREVIEW — inert TEST sample profiles only. Live client: pair once at the laptop /mirror link; reopening the link reconnects.</div></body>');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, html);
console.log(JSON.stringify({ out, samples, bytes: html.length }));
