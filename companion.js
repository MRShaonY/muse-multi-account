// Muse Multi — Live Companion + Browser Mirror server (local network edition).
//
// Serves, on the home PC (default port 4780):
//   /            legacy token companion page (unchanged behaviour)
//   /mirror      Browser Mirror: pair a phone/other browser once with a
//                short one-time code, then see/control the SAME accounts
//                logged in on this laptop. The remote only sends commands;
//                the laptop tile executes them. NO Muse cookies, session
//                tokens or passwords ever leave this PC — mirror payloads
//                carry account names/flags and command results only.
//   /api/*       legacy token endpoints (unchanged)
//   /api/mirror/* pairing + scoped session + command queue (mirror/PROTOCOL.md)
//
// Mirror security: pairing code 8 chars, one-time, expiring, rate-limited;
// session token 256-bit, stored ONLY as SHA-256 hash, scoped to one
// laptopId + one Muse Multi userId, expiring, revocable; commands carry a
// client UUID idempotency key (replay returns cached result, never runs
// twice); state to the remote is a whitelist — the full desktop
// statePayload (partitions, diagnostics, auth) is never forwarded.
// Outside home: Tailscale or Cloudflare Tunnel to this port.
'use strict';
const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { dedupeMessages, validTimeLabel } = require('./history');
const engineLogic = require('./engine-logic'); // v1.0.77 session cap + dedupe scope

function esc(s) { return String(s ?? '').replace(/[&<>\"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '\"': '&quot;', "'": '&#39;' }[c])); }
const sha256 = s => crypto.createHash('sha256').update(String(s)).digest('hex');
const now = () => Date.now();function esc(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
// v1.0.76 #rrggbb whitelist for every color that reaches a style attr.
function safeColor(c) { return /^#[0-9a-fA-F]{6}$/.test(String(c || '')) ? String(c).toLowerCase() : '#c96f4a'; }
// v1.0.76 Host allowlist (DNS-rebinding guard): loopback, LAN/private
// IPs, Tailscale names, the owner's fixed tunnel host, plus any host
// the desktop explicitly allows. Public strangers' Hosts are refused.
function isAllowedHost(hostHeader, extra) {
  const host = String(hostHeader || '').trim().toLowerCase()
    .replace(/^\[(.*)\](?::\d+)?$/, '$1').replace(/:\d+$/, '');
  if (!host) return false;
  if (host === 'localhost' || host === '::1' || host === 'musemulti.securefine.com') return true;
  if (host.endsWith('.ts.net') || host.endsWith('.local')) return true;
  if ((extra || []).map(h => String(h).toLowerCase()).includes(host)) return true;
  const m = host.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (m) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    return a === 127 || a === 10 || (a === 192 && b === 168)
      || (a === 172 && b >= 16 && b <= 31) || (a === 100 && b >= 64 && b <= 127);
  }
  return false;
}
// Rate-limit identity: behind the Cloudflare Tunnel the peer is
// loopback for EVERY visitor, so one attacker would lock out the
// owner. Only when the peer itself is loopback (tunnel on this PC)
// trust cf-connecting-ip; direct LAN peers use their real address.
function clientIpFor(req) {
  const peer = String((req.socket && req.socket.remoteAddress) || '');
  const loopback = peer === '127.0.0.1' || peer === '::1' || peer === '::ffff:127.0.0.1';
  if (loopback) {
    const cf = String(req.headers['cf-connecting-ip'] || '').trim();
    if (/^[0-9a-fA-F.:]{3,45}$/.test(cf)) return 'cf:' + cf.toLowerCase();
  }
  return peer;
}

// v1.0.81 companion port retry plan. The fixed link's Cloudflare
// Tunnel points at 127.0.0.1:4780 ONLY, so walking to 4781-4785 on
// EADDRINUSE (old behaviour) left the app "listening" somewhere the
// tunnel never reaches — fixed link 502 while the app sat open and
// logged in. Real mode: retry the SAME port with backoff until the
// old holder (closing copy / helper) releases it. Test mode keeps
// the walk so parallel test servers never collide. Pure + exported
// so the plan is unit-tested; main.js executes it.
function portRetryPlan(opts) {
  const o = opts || {};
  const basePort = Number(o.basePort) || 4780;
  const port = Number(o.port) || basePort;
  const attempt = Math.max(0, Number(o.attempt) || 0);
  if (o.code !== 'EADDRINUSE') return { action: 'none', port: basePort, delayMs: 0 };
  if (o.testMode) {
    if (port < basePort + 5) return { action: 'walk', port: port + 1, delayMs: 800 };
    return { action: 'none', port: basePort, delayMs: 0 };
  }
  const delayMs = Math.min(1000 * Math.pow(2, attempt), 15000);
  return { action: 'retry-same', port: basePort, delayMs };
}

// ---------------------------------------------------------------- legacy page
function pageHtml(port, token, version) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Muse Multi${version ? ' — v' + esc(version) : ''} — Live Companion</title><style>
body{font-family:Segoe UI,system-ui,sans-serif;background:#faf6ef;color:#2d2a26;margin:0;padding:16px}
h1{font-size:20px}h1 span{color:#c96f4a}.card{background:#fffdf8;border:1px solid #e8ddcb;border-radius:10px;padding:12px;margin:10px 0}
.acc{display:flex;align-items:center;gap:10px;padding:10px;border:1px solid #e8ddcb;border-radius:8px;margin:6px 0;background:#f5eee1}
.acc .nm{flex:1}.dot{width:10px;height:10px;border-radius:50%}
button{background:#c96f4a;color:#fff;border:0;padding:8px 12px;border-radius:8px;font-weight:600;cursor:pointer}
button.ghost{background:#f0e6d6}.on{color:#22c55e;font-weight:700}.off{color:#7a7264}
input,select{background:#faf6ef;color:#2d2a26;border:1px solid #ddd0ba;border-radius:8px;padding:8px;width:100%}
.allow{border-color:#f59e0b;background:#fdf0d5}
</style></head><body>
<h1>Muse <span>Multi</span>${version ? ' v' + esc(version) : ''} — Live Companion</h1>
<p>Connected to your home PC. Work runs on the PC — this page only shows and controls it.
New: <a href="/mirror" style="color:#a78bfa">Browser Mirror (pairing code login)</a></p>
<div class="card"><label>Token</label><input id="tok" type="password" placeholder="Paste the token from the app" value="">
<button onclick="load()">Connect</button> <span id="conn"></span></div>
<div id="grid"></div>
<div class="card"><button onclick="aaAll(true)">Always Allow All ON</button> <button class="ghost" onclick="aaAll(false)">Always Allow All OFF</button></div>
<script>
let T='';
function escHtml(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
function safeColor(c){return /^#[0-9a-fA-F]{6}$/.test(String(c||''))?String(c).toLowerCase():'#c96f4a';}
async function api(p,m,b){const r=await fetch(p,{method:m||'GET',headers:{'x-token':T,'content-type':'application/json'},body:b?JSON.stringify(b):undefined});return r.json();}
async function load(){T=document.getElementById('tok').value.trim();const s=await api('/api/state');if(s.error){document.getElementById('conn').textContent='Wrong token';return;}document.getElementById('conn').textContent='Connected';render(s);setInterval(async()=>{const s2=await api('/api/state');if(!s2.error)render(s2);},3000);}
async function aaAll(v){try{var r=await api('/api/always-allow-all','POST',{value:v});if(r&&r.error)alert('All Auto Approve failed: '+r.error);}catch(e){alert('All Auto Approve failed — laptop did not confirm.');}}
function render(s){const g=document.getElementById('grid');g.innerHTML='';s.accounts.forEach(a=>{const on=s.alwaysAllow.includes(a.id);const need=s.needsAllow.includes(a.id);const d=document.createElement('div');d.className='acc'+(need?' allow':'');d.innerHTML='<span class="dot" style="background:'+safeColor(a.color)+'"></span><span class="nm">'+escHtml(a.name)+(need?' — <b>Allow needed!</b>':'')+'</span><span class="'+(on?'on':'off')+'">'+(on?'Always Allow ON':'Always Allow OFF')+'</span>';const b1=document.createElement('button');b1.textContent='Allow';b1.onclick=async()=>{await api('/api/allow/'+a.id,'POST');load();};const b2=document.createElement('button');b2.className='ghost';b2.textContent=on?'Turn Always Allow OFF':'Turn Always Allow ON';b2.onclick=async()=>{await api('/api/always-allow/'+a.id,'POST',{value:!on});load();};d.appendChild(b1);d.appendChild(b2);g.appendChild(d);});}
</script></body></html>`;
}

// v1.0.51 landing + password gate: fixed link musemulti.securefine.com
// (Cloudflare Tunnel -> 127.0.0.1:4780, see TUNNEL.md). Password asked
// EVERY new visit; verified on host against Muse Multi login; session
// short (2h) and kept in sessionStorage only — closing tab/app re-asks.
function landingHtml(version) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Muse Multi</title><style>body{font-family:system-ui,Segoe UI,sans-serif;background:#faf6ef;color:#2d2a26;margin:0;display:flex;min-height:100vh;align-items:center;justify-content:center}
.card{background:#fffdf8;border:1px solid #e8ddcb;border-radius:16px;padding:28px;max-width:380px;width:92%}
h1{margin:0 0 6px}h1 span{color:#c96f4a}.hint{color:#7a7264;font-size:14px}
input{width:100%;box-sizing:border-box;background:#faf6ef;color:#2d2a26;border:1px solid #ddd0ba;border-radius:8px;padding:12px;margin:10px 0}
button{width:100%;background:#c96f4a;color:#fff;border:0;padding:12px;border-radius:8px;font-weight:700;cursor:pointer}
.err{color:#c0392b;min-height:20px}</style></head><body><div class="card">
<h1>Muse <span>Multi</span></h1>
<p class="hint">musemulti.securefine.com<br>All your Muse accounts in one place. Logins stay on your computer; this page is only the mirror.</p>
<p class="hint">Enter your Muse Multi password to continue. / আপনার Muse Multi পাসওয়ার্ড দিন।</p>
<input id="pw" type="password" autocomplete="current-password" placeholder="Muse Multi password">
<button onclick="go()">Enter / ঢুকুন</button><p class="err" id="err"></p>
<p class="hint">Password is asked every visit. Engine and auto approve keep running on your computer after you close this page.</p>
</div><script>
function go(){var pw=document.getElementById('pw').value;
 fetch('/api/mirror/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({password:pw})})
 .then(function(r){return r.json().then(function(j){return{st:r.status,j:j};});})
 .then(function(x){if(x.st!==200){document.getElementById('err').textContent=x.j.error||'Wrong password';return;}
  sessionStorage.setItem('mm-session',x.j.sessionToken);location.href='/mirror';})
 .catch(function(){document.getElementById('err').textContent='Computer unreachable — check Muse Multi is open and logged in.';});}
document.getElementById('pw').addEventListener('keydown',function(e){if(e.key==='Enter')go();});
</`+`script></body></html>`;
}
// ---------------------------------------------------------------- mirror page
// v1.0.34 messaging client: Chats list + conversation + separate Controls
// tab, two responsive layouts (phone / wide browser), lightweight HTML only
// — no screen streaming, no per-account WebViews, no Muse cookies here.
// EN/বাংলা basics, no external assets (LAN/Tailscale friendly).
function mirrorHtml(version) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Muse Multi — Chats</title><style>
*{box-sizing:border-box}html,body{height:100%}body{font-family:system-ui,Segoe UI,sans-serif;background:#faf6ef;color:#2d2a26;margin:0;display:flex;flex-direction:column}
header{display:flex;align-items:center;gap:8px;padding:10px 14px;border-bottom:1px solid #e8ddcb}
header h1{font-size:19px;margin:0;flex:1;font-family:Georgia,'Times New Roman',serif;letter-spacing:.2px}header h1 span{color:#c96f4a}
button{background:#c96f4a;color:#fff;border:0;padding:9px 12px;border-radius:10px;font-weight:600;cursor:pointer;min-height:40px}
button.ghost{background:#f0e6d6}button.small{padding:6px 9px;min-height:34px}button:disabled{opacity:.45;cursor:default}
input,textarea{background:#fffdf8;color:#2d2a26;border:1px solid #ddd0ba;border-radius:8px;padding:10px;width:100%}
label{font-size:13px;color:#7a7264}.hint{font-size:13px;color:#7a7264}.err{color:#c0392b}
.card{background:#fffdf8;border:1px solid #e8ddcb;border-radius:12px;padding:12px;margin:12px}
#offlineBox{margin:10px 14px 0;border:1px solid #f59e0b;border-radius:12px;padding:10px 12px;background:#fdf3d7}
#tabs{display:flex;gap:6px;padding:8px 14px;border-bottom:1px solid #e8ddcb}
#tabs button{flex:1;background:#f5eee1}#tabs button.active{background:#c96f4a}
#app{flex:1;display:flex;min-height:0}
#listPane{width:340px;flex:none;border-right:1px solid #e8ddcb;display:flex;flex-direction:column;min-height:0}
#searchBox{margin:10px;width:auto}
#chatList{overflow-y:auto;flex:1;background:#fffdf8}
.chatRow{display:flex;gap:10px;align-items:center;padding:12px 14px;border-bottom:1px solid #efe5d3;cursor:pointer;width:100%;background:none;text-align:left;border-radius:0;min-height:64px}
.chatRow:hover{background:#faf3e3}.chatRow.sel{background:#f0e6d2}.chatRow .avatar{width:42px;height:42px;border-radius:50%;flex:none;display:flex;align-items:center;justify-content:center;font-weight:700;color:#fff}
.chatRow .mid{flex:1;min-width:0}.chatRow .nm{font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.chatRow .pv{font-size:13px;color:#7a7264;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.chatRow .side{text-align:right;flex:none}.chatRow .tm{font-size:12px;color:#7a7264}
.badge{display:inline-block;background:#25a35a;color:#fff;font-weight:700;border-radius:10px;min-width:20px;padding:1px 6px;font-size:12px;text-align:center}
.allowDot{color:#f59e0b;font-size:12px;font-weight:700}
#rightPane{flex:1;display:flex;flex-direction:column;min-width:0;min-height:0}
#chatPane,#controlsPane{flex:1;display:flex;flex-direction:column;min-height:0}
#chatHead{display:flex;align-items:center;gap:10px;padding:8px 14px;border-bottom:1px solid #e8ddcb;background:#f7efdd}
#chatAvatar{width:40px;height:40px;border-radius:50%;flex:none;display:flex;align-items:center;justify-content:center;font-weight:700;color:#fff;background:#c96f4a}
#chatTitle{font-weight:700;flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#backBtn{display:none}
#messages{flex:1;overflow-y:auto;padding:14px;display:flex;flex-direction:column;gap:6px;background:#f3ead9;background-image:radial-gradient(#e7dbc4 1px,transparent 1px);background-size:18px 18px}
.msg{max-width:78%;padding:8px 11px 6px;border-radius:12px;box-shadow:0 1px 2px rgba(60,45,20,.14);white-space:pre-wrap;word-break:break-word;line-height:1.45}
.msg.them{align-self:flex-start;background:#ffffff;border-top-left-radius:4px;color:#2d2a26}
.msg.me{align-self:flex-end;background:#d9f2c4;border-top-right-radius:4px;color:#24351c}.msg .st{display:block;text-align:right;font-size:11px;color:#7d8a72;margin-top:3px}
.sysNote{align-self:center;text-align:center;font-size:13px;color:#7a7264;border:1px dashed #ddd0ba;border-radius:10px;padding:10px;max-width:92%}
#composer{display:flex;gap:8px;padding:10px;border-top:1px solid #e8ddcb;align-items:flex-end}
#composer textarea{flex:1;resize:none}
#micBtn{min-width:44px}#micBtn.recording{background:#c0392b;color:#fff}
#voiceLangBtn{min-width:52px}#voiceNote{padding:0 12px 6px}
#controlsPane{overflow-y:auto;padding:12px}
.ctrlRow{border:1px solid #e8ddcb;border-radius:10px;padding:12px;margin:0 0 10px;background:#fffdf8}
.ctrlRow.allow{border-color:#f59e0b;background:#fdf0d5}
.row{display:flex;align-items:center;gap:8px;flex-wrap:wrap}.nm{flex:1;font-weight:600}
.dot{width:10px;height:10px;border-radius:50%;flex:none}.on{color:#22c55e;font-weight:700}.off{color:#7a7264}
#accountsPane{flex:1;overflow-y:auto;padding:12px}
#accGrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px}
.accCard{border:1px solid #e8ddcb;border-radius:16px;padding:16px 10px;background:#fffdf8;text-align:center;box-shadow:0 1px 4px rgba(120,90,50,.08)}
.accCard.sel{border-color:#c96f4a}.accCard .avatar{width:52px;height:52px;border-radius:50%;margin:0 auto 8px;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:20px;color:#fff}
.accCard .nm{font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.accCard .st{font-size:12px;color:#7a7264;margin:4px 0 8px}.accCard button{width:100%;margin-top:6px}
body.accounts-open #listPane,body.accounts-open #rightPane{display:none}
#openStrip{display:flex;gap:6px;flex-wrap:wrap;padding:6px 14px}
#remotePane{position:fixed;inset:0;background:#faf6ef;z-index:50;display:none;flex-direction:column;padding:12px;overflow-y:auto}
#remotePane.open{display:flex}
#remoteImg{width:100%;max-width:900px;margin:0 auto;border:1px solid #e8ddcb;border-radius:12px;background:#fff;touch-action:manipulation;cursor:pointer}
#remoteBar{max-width:900px;width:100%;margin:10px auto 0;display:flex;gap:8px;flex-wrap:wrap}
#remoteBar input{flex:1;min-width:180px;min-height:48px;font-size:16px}
#remoteBar button{min-height:48px;padding:10px 16px}
#results{font-size:13px;white-space:pre-wrap;word-break:break-word}
@media (max-width:760px){
 #listPane{width:100%;border-right:0}
 #rightPane{display:none;width:100%}
 body.chat-open #listPane{display:none}
 body.chat-open #rightPane{display:flex}
 body.controls-open #listPane{display:none}
 body.controls-open #rightPane{display:flex}
 #backBtn{display:inline-block}
}
</style></head><body>
<header><h1>Muse <span>Multi</span>${version ? ' v' + esc(version) : ''}</h1>
<button class="ghost small" onclick="setLang('en')">EN</button><button class="ghost small" onclick="setLang('bn')">বাংলা</button></header>
<div id="offlineBox" style="display:none"><b>Server unreachable / সার্ভার পাওয়া যাচ্ছে না</b><p class="hint">Check Muse Multi is open and logged in on the laptop and Listening in Settings. Real phone: same Wi-Fi + LAN on. Emulator: http://10.0.2.2:4780/mirror reaches laptop loopback, LAN can stay OFF.</p><button onclick="retryNow()">Retry</button> <span id="pendingNote" class="hint"></span></div>
<div class="hint" id="conn" style="padding:6px 14px 0"></div>
<div id="pairBox" class="card">
 <p class="hint"><b>Muse Multi password</b> — asked every visit. / প্রতিবার পাসওয়ার্ড লাগবে।</p>
 <input id="loginPw" type="password" autocomplete="current-password" placeholder="Muse Multi password" style="margin:4px 0 10px">
 <button onclick="loginPwGo()">Enter / ঢুকুন</button> <span id="loginErr" class="err"></span>
 <hr style="border-color:#e8ddcb;margin:16px 0">
 <p class="hint" data-t="pairHint"></p>
 <label data-t="userId"></label><input id="uid" autocomplete="username" placeholder="your Muse Multi ID / email" style="margin:4px 0 10px">
 <label data-t="code"></label><input id="code" autocomplete="one-time-code" placeholder="XXXX-XXXX" style="text-transform:uppercase;margin:4px 0 10px">
 <button onclick="pair()" data-t="pair"></button> <span id="pairErr" class="err"></span>
</div>
<nav id="tabs" style="display:none">
 <button id="tabAccounts" onclick="showTab('accounts')" data-t="accounts"></button>
 <button id="tabChats" class="active" onclick="showTab('chats')" data-t="chats"></button>
 <button id="tabControls" onclick="showTab('controls')" data-t="controls"></button>
</nav>
<div id="app" style="display:none">
 <section id="accountsPane">
  <div class="row"><b data-t="accounts"></b><span class="hint" id="accInfo"></span>
  <button class="small" id="openSelBtn" onclick="openSelected()" data-t="openSelected"></button><button class="small" id="addOneBtn" onclick="addAccountMirror(1)" data-t="addAccount"></button><button class="small ghost" id="addTenBtn" onclick="addAccountMirror(10)" data-t="addTen"></button>
  <button class="small" onclick="aaAllWeb(true)" data-t="allAaOn"></button>
  <button class="small ghost" onclick="aaAllWeb(false)" data-t="allAaOff"></button></div><div class="hint" id="addMsg"></div>
  <p class="hint" data-t="accountsHint"></p>
  <div id="accGrid"></div>
 </section>
 <section id="listPane" style="display:none">
  <input id="searchBox" type="search" oninput="onSearch(this.value)"><div id="invInfo" class="hint" style="padding:4px 2px"></div>
  <div id="chatList"></div>
 </section>
 <section id="rightPane" style="display:none">
  <div id="chatPane">
   <div id="chatHead"><button id="backBtn" class="ghost small" onclick="backToList()">←</button><span id="chatAvatar">?</span><span id="chatTitle"></span><span id="chatSub" class="hint"></span><button id="refreshThreadBtn" class="ghost small" onclick="refreshThread()" data-t="refresh"></button></div>
   <div id="openStrip"></div><div id="messages"></div>
   <div class="hint" id="voiceNote"></div>
   <div id="composer"><textarea id="msg" rows="2" oninput="onDraftInput()" onkeydown="msgKey(event)" placeholder="Message… (Enter = send, Shift+Enter = new line)"></textarea>
   <button id="micBtn" class="ghost" onclick="toggleVoice()" aria-label="Voice input" title="Voice input">🎙</button>
   <button id="voiceLangBtn" class="ghost small" onclick="cycleVoiceLang()" aria-label="Voice language"></button>
   <button id="commentBtn" class="ghost" onclick="sendCmd('comment')" data-t="comment"></button>
   <button id="sendBtn" onclick="sendCmd('message')"></button></div>
  </div>
  <div id="controlsPane" style="display:none">
   <p class="hint" data-t="controlsHint"></p>
   <div id="controlsList"></div>
   <div class="card" style="margin:0"><b data-t="results"></b><div id="results"></div>
   <button class="ghost small" onclick="unpair()" data-t="unpair"></button>
   <button class="ghost small" id="updateAppBtn" onclick="checkAppUpdate()" data-t="updateApp"></button>
   <span id="updateNote" class="hint"></span></div>
  </div>
 </section>
</div>
<section id="remotePane">
 <div class="row" style="max-width:900px;width:100%;margin:0 auto"><b id="remoteTitle" style="flex:1"></b>
 <button class="ghost" onclick="closeRemoteLogin()" data-t="remoteClose"></button></div>
 <p class="hint" style="max-width:900px;width:100%;margin:6px auto" data-t="remoteHint"></p>
 <div class="hint" id="remoteStatus" style="max-width:900px;width:100%;margin:0 auto 6px"></div>
 <img id="remoteImg" alt="Login screen from your computer" onclick="remoteTap(event)">
 <div id="remoteBar">
  <input id="remoteText" type="password" autocomplete="off" autocapitalize="none" spellcheck="false" onkeydown="remoteTextKey(event)">
  <button class="ghost" id="remoteShowBtn" onclick="toggleRemoteText()" data-t="showText"></button>
  <button onclick="remoteSendText()" data-t="remoteSendText"></button>
  <button class="ghost" onclick="remoteKey('Enter')">Enter</button>
  <button class="ghost" onclick="remoteKey('Tab')">Tab</button>
  <button class="ghost" onclick="remoteKey('Backspace')">⌫</button>
  <button class="ghost" onclick="remoteKey('Escape')">Esc</button>
 </div>
</section>
<script>
var L={en:{pairHint:'Pair this device once with the code shown in Muse Multi on your laptop. After that, reopening this link reconnects — no password here, no Muse login copied. The laptop can revoke this device any time in Settings.',userId:'Muse Multi ID',code:'Pairing code (from laptop)',pair:'Pair',chats:'Chats',controls:'Controls',controlsHint:'Auto approve toggle is on each account card and here. Comment, close this device — auto approve and everything keep running from the main engine on your computer. Priority accounts rotate at intervals; low priority wakes briefly every 10/24h (set in desktop EXE) then sleeps.',comment:'Fill comment',sendToName:'Send to ',selectAccount:'Select an account',results:'Results',unpair:'Unpair this device',allow:'Allow',allowNeeded:'Allow needed!',aaOn:'Always Allow ON',aaOff:'Always Allow OFF',turnOn:'Turn ON',turnOff:'Turn OFF',connected:'Connected to laptop',offline:'Offline — will retry',priority:'Priority',search:'Search accounts',noHistory:'Chat history not connected yet. Sending from here still runs on the laptop tile; past Muse messages are not shown until that integration exists.',testHistory:'TEST sample conversation (inert fixture — not real Muse history).',pickChat:'Pick a chat on the left.',waitingHost:'Waiting for laptop…',pending:'… pending (not confirmed by laptop yet)',hostOk:'✓ host confirmed',done:'✓✓ done on laptop',failed:'! failed',retry:'Retry',sendReasonNoComposer:'message box not found on the laptop tile yet',sendReasonLoggedOut:'this Muse is logged out on the laptop',sendReasonTile:'laptop tile did not load in time',sendReasonNotConfirmed:'send was pressed but not confirmed on the laptop',sendReasonNoButton:'no Send button found on the laptop tile',sendReasonFill:'text did not register in the laptop message box',filled:'✓ filled in laptop composer (not sent)',refresh:'Refresh',liveSync:'Live sync',updated:'updated',syncing:'syncing…',emptyChat:'No messages yet in this chat.',stalePreview:'last known preview',reasonTileAsleep:'Tile is asleep on the laptop — open the chat to wake it and load history.',reasonLoggedOut:'This Muse is logged out on the laptop — sign in there to load history.',reasonNotLoaded:'Chat history not loaded yet on the laptop tile.',reasonExtraction:'Chat history could not be read from the laptop tile yet.',updateApp:'Update app',updateChecking:'Checking for app update…',updateInAppOnly:'Open this page inside the Muse Multi Mirror app to update the app.',live:'live',sleeping:'sleeping',saved:'saved',budgetFull:'Live limit full — close another account first.',accounts:'Accounts',accountsHint:'All your Muse accounts in one place, like Clone Master. Tap Open to use one; tick 2–5 and Open selected to keep them live together. Auto approve is on each card. Logins stay on your computer.',open:'Open',openSelected:'Open selected',autoApprove:'Auto approve',maxFive:'Choose at most 5 accounts.',addAccount:'+ Add account',addTen:'+ Add 10',needsLogin:'Not logged in',allAaOn:'All Auto Approve ON',allAaOff:'All Auto Approve OFF',voice:'Voice',voiceListening:'Listening… speak now, tap mic again to stop.',voiceUnsupported:'Voice input is not supported in this browser — please type, or open this link in Chrome.',voiceError:'Voice input stopped — check microphone permission and try again.',addGuide:'Step 1 done: account created on your computer. Step 2: tap Login here on its card to sign in from this browser — the login stays on your computer.',notLoggedIn:'This account is not logged in — tap Login here to sign in from this browser; the login stays on your computer.',loginHere:'Login here',remoteTitle:'Login on your computer',remoteHint:'This is the live screen of this account on your computer. Tap the screen, then type below and tap Send text. Your password goes only into your computer — it is not stored here.',remoteType:'Type email / password / code here',remoteSendText:'Send text',remoteClose:'Close',remoteDone:'Login done — welcome back!',remoteOpening:'Opening the login screen from your computer…',remoteExpired:'Login screen closed (timeout or another device). Tap Login here to reopen.',reasonNeedsLogin:'This account is not logged in — tap Login here to sign in from this browser; the login stays on your computer.',noResults:'No accounts match your search.',loadingChat:'Loading chat…',chatLoadError:'Chat could not be loaded from the laptop.',listFull:'Account list is full (100 saved profiles).',remoteSendFailed:'Text was not sent — check the login screen and try again.',showText:'Show',hideText:'Hide'},
bn:{pairHint:'ল্যাপটপের Muse Multi-তে দেখানো কোড দিয়ে এই ডিভাইসটি একবার পেয়ার করুন। তারপর এই লিংক খুললেই আবার সংযুক্ত হবে — এখানে পাসওয়ার্ড লাগে না, Muse লগইন কপি হয় না। ল্যাপটপ থেকে Settings-এ যেকোনো সময় এই ডিভাইস বাতিল করা যাবে।',userId:'Muse Multi ID',code:'পেয়ারিং কোড (ল্যাপটপ থেকে)',pair:'পেয়ার করুন',chats:'চ্যাট',controls:'কন্ট্রোল',controlsHint:'Auto Allow শুধু এখানেই — চ্যাটের ভেতরে কখনো নয়। ল্যাপটপ নিশ্চিত করলেই পরিবর্তন কার্যকর হবে।',comment:'কমেন্ট বসান',sendToName:'পাঠান: ',selectAccount:'একটি অ্যাকাউন্ট বাছুন',results:'ফলাফল',unpair:'এই ডিভাইস আনপেয়ার করুন',allow:'Allow',allowNeeded:'Allow দরকার!',aaOn:'Always Allow চালু',aaOff:'Always Allow বন্ধ',turnOn:'চালু করুন',turnOff:'বন্ধ করুন',connected:'ল্যাপটপে সংযুক্ত',offline:'অফলাইন — আবার চেষ্টা হবে',priority:'Priority',search:'অ্যাকাউন্ট খুঁজুন',noHistory:'চ্যাটের পুরোনো মেসেজ এখনো সংযুক্ত হয়নি। এখান থেকে পাঠালে ল্যাপটপের টাইলেই চলবে; আগের Muse মেসেজ দেখানো হবে না যতক্ষণ না সেই সংযোগ তৈরি হয়।',testHistory:'TEST নমুনা কথোপকথন (নিষ্ক্রিয় ফিক্সচার — আসল Muse ইতিহাস নয়)।',pickChat:'বাম থেকে একটি চ্যাট বাছুন।',waitingHost:'ল্যাপটপের অপেক্ষায়…',pending:'… অপেক্ষমাণ (ল্যাপটপ এখনো নিশ্চিত করেনি)',hostOk:'✓ ল্যাপটপ নিশ্চিত করেছে',done:'✓✓ ল্যাপটপে সম্পন্ন',failed:'! ব্যর্থ',retry:'আবার চেষ্টা',sendReasonNoComposer:'ল্যাপটপের টাইলে মেসেজ বক্স এখনো পাওয়া যায়নি',sendReasonLoggedOut:'ল্যাপটপে এই Muse লগআউট',sendReasonTile:'ল্যাপটপের টাইল সময়মতো লোড হয়নি',sendReasonNotConfirmed:'Send চাপা হয়েছে কিন্তু ল্যাপটপে নিশ্চিত হয়নি',sendReasonNoButton:'ল্যাপটপের টাইলে Send বাটন পাওয়া যায়নি',sendReasonFill:'ল্যাপটপের মেসেজ বক্সে লেখা বসেনি',filled:'✓ ল্যাপটপের কম্পোজারে বসানো হয়েছে (পাঠানো হয়নি)',refresh:'রিফ্রেশ',liveSync:'লাইভ সিঙ্ক',updated:'আপডেট',syncing:'সিঙ্ক হচ্ছে…',emptyChat:'এই চ্যাটে এখনো কোনো মেসেজ নেই।',stalePreview:'সর্বশেষ জানা প্রিভিউ',reasonTileAsleep:'ল্যাপটপে টাইলটি ঘুমন্ত — চ্যাট খুললে জাগবে ও ইতিহাস আসবে।',reasonLoggedOut:'ল্যাপটপে এই Muse লগআউট — সেখানে সাইন ইন করলে ইতিহাস আসবে।',reasonNotLoaded:'ল্যাপটপের টাইলে চ্যাটের ইতিহাস এখনো লোড হয়নি।',reasonExtraction:'ল্যাপটপের টাইল থেকে চ্যাটের ইতিহাস এখনো পড়া যায়নি।',updateApp:'অ্যাপ আপডেট',updateChecking:'অ্যাপ আপডেট যাচাই হচ্ছে…',updateInAppOnly:'অ্যাপ আপডেট করতে এই পেজটি Muse Multi Mirror অ্যাপের ভেতরে খুলুন।',live:'চালু',sleeping:'ঘুমন্ত',saved:'সংরক্ষিত',budgetFull:'চালু সীমা পূর্ণ — আগে অন্য অ্যাকাউন্ট বন্ধ করুন।',accounts:'অ্যাকাউন্ট',accountsHint:'সব Muse অ্যাকাউন্ট এক জায়গায়, Clone Master-এর মতো। একটা ব্যবহার করতে Open চাপুন; ২–৫টা টিক দিয়ে Open selected চাপলে একসাথে চালু থাকবে। প্রতিটি কার্ডে Auto approve আছে। লগইন আপনার কম্পিউটারেই থাকে।',open:'খুলুন',openSelected:'নির্বাচিত খুলুন',autoApprove:'Auto approve',maxFive:'সর্বোচ্চ ৫টা অ্যাকাউন্ট বাছুন।',addAccount:'+ অ্যাকাউন্ট যোগ করুন',addTen:'+ ১০টা যোগ করুন',needsLogin:'লগইন করা নেই',allAaOn:'সব Auto Approve চালু',allAaOff:'সব Auto Approve বন্ধ',voice:'ভয়েস',voiceListening:'শুনছি… এখন বলুন, থামাতে আবার মাইক চাপুন।',voiceUnsupported:'এই ব্রাউজারে ভয়েস ইনপুট চলে না — লিখুন, অথবা Chrome-এ এই লিংক খুলুন।',voiceError:'ভয়েস ইনপুট থেমেছে — মাইক্রোফোন অনুমতি দেখে আবার চেষ্টা করুন।',addGuide:'ধাপ ১ শেষ: অ্যাকাউন্ট আপনার কম্পিউটারে তৈরি হয়েছে। ধাপ ২: কার্ডে Login here চাপ দিয়ে এই ব্রাউজার থেকেই লগইন করুন — লগইন আপনার কম্পিউটারেই থাকবে।',notLoggedIn:'এই অ্যাকাউন্টে লগইন করা নেই — Login here চাপ দিয়ে এই ব্রাউজার থেকে সাইন ইন করুন; লগইন আপনার কম্পিউটারেই থাকবে।',loginHere:'এখানে লগইন করুন',remoteTitle:'আপনার কম্পিউটারে লগইন',remoteHint:'এটা আপনার কম্পিউটারে এই অ্যাকাউন্টের লাইভ স্ক্রিন। স্ক্রিনে ট্যাপ করুন, তারপর নিচে লিখে Send text চাপুন। পাসওয়ার্ড শুধু আপনার কম্পিউটারেই যায় — এখানে সংরক্ষিত হয় না।',remoteType:'ইমেইল / পাসওয়ার্ড / কোড এখানে লিখুন',remoteSendText:'লেখা পাঠান',remoteClose:'বন্ধ করুন',remoteDone:'লগইন হয়ে গেছে!',remoteOpening:'আপনার কম্পিউটার থেকে লগইন স্ক্রিন খুলছে…',remoteExpired:'লগইন স্ক্রিন বন্ধ হয়ে গেছে (সময় শেষ বা অন্য ডিভাইস)। আবার Login here চাপুন।',reasonNeedsLogin:'এই অ্যাকাউন্টে লগইন করা নেই — Login here চাপ দিয়ে এই ব্রাউজার থেকে সাইন ইন করুন; লগইন আপনার কম্পিউটারেই থাকবে।',noResults:'খোঁজার সাথে কোনো অ্যাকাউন্ট মিলল না।',loadingChat:'চ্যাট লোড হচ্ছে…',chatLoadError:'ল্যাপটপ থেকে চ্যাট লোড করা যায়নি।',listFull:'অ্যাকাউন্ট তালিকা পূর্ণ (১০০টি সংরক্ষিত প্রোফাইল)।',remoteSendFailed:'লেখা পাঠানো যায়নি — লগইন স্ক্রিন দেখে আবার চেষ্টা করুন।',showText:'দেখুন',hideText:'লুকান'}};
var lang=localStorage.getItem('mm-lang')||'en';
function t(k){return (L[lang]&&L[lang][k])||L.en[k]||k;}
function escHtml(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
function safeColor(c){return /^#[0-9a-fA-F]{6}$/.test(String(c||''))?String(c).toLowerCase():'#c96f4a';}
function setLang(x){lang=x;localStorage.setItem('mm-lang',x);
 document.querySelectorAll('[data-t]').forEach(function(e){e.textContent=t(e.getAttribute('data-t'));});
 var sb=document.getElementById('searchBox');if(sb)sb.placeholder=t('search');
 if(lastState)render(lastState);}
var S=sessionStorage.getItem('mm-session')||'',lastState=null,pollTimer=null,stateHash='';
var threadTimer=null,threadHash={},threadSyncedAt={},threadSyncing=false,threadError={}; // v1.0.55 live sync
var activeTab='chats',searchQuery='',threadCache={},pendingControls={};
var openLeaseProfile='',inventoryInfo=null;var openSet=[];try{openSet=JSON.parse(localStorage.getItem('mm-open-set')||'[]').slice(0,5);}catch(e){openSet=[];} // v1.0.49 real client lease (Android WebView + Chrome share this page)
// Recipient/thread = STABLE profileId, persisted across reorder, layout
// change, cold restart and reconnect — never silently switches account.
var selectedProfile=localStorage.getItem('mm-target-profile')||'';
var drafts={};try{drafts=JSON.parse(localStorage.getItem('mm-drafts')||'{}');}catch(e){drafts={};}
var outbox=[];try{outbox=JSON.parse(localStorage.getItem('mm-outbox')||'[]');}catch(e){outbox=[];}
function saveDrafts(){localStorage.setItem('mm-drafts',JSON.stringify(drafts));}
function saveOutbox(){localStorage.setItem('mm-outbox',JSON.stringify(outbox.slice(-100)));}
function dismissKeyboard(){try{if(document.activeElement&&document.activeElement.blur)document.activeElement.blur();}catch(e){}}
function profileIdOf(a){return a.profileId||('muse-'+a.id);}
function selectedAccount(){if(!lastState||!selectedProfile)return null;
 return (lastState.accounts||[]).find(function(a){return profileIdOf(a)===selectedProfile;})||null;}
function selectProfile(pid,openChat){if(voiceOn&&voiceProfile&&voiceProfile!==(pid||''))stopVoice();
 selectedProfile=pid||'';
 if(selectedProfile)localStorage.setItem('mm-target-profile',selectedProfile);else localStorage.removeItem('mm-target-profile');
 if(openChat&&selectedProfile){document.body.classList.add('chat-open');showTab('chats',true);
  if(openSet.indexOf(selectedProfile)<0)openSet=[selectedProfile];
  openLease(selectedProfile).then(function(){loadThread(selectedProfile,true);});}
 if(lastState)render(lastState);}
function backToList(){document.body.classList.remove('chat-open');showTab('chats');}
// v1.0.49: listing = inventory (wakes zero views); opening a chat takes
// a host lease (wakes ONE shared view); back/switch/unpair releases it
// (last client draft-safe-sleeps on the host). No Muse login here.
function loadInventory(){return api('/api/mirror/inventory','GET',null,null,8000).then(function(j){
 if(j&&!j.error){inventoryInfo=j;if(lastState)renderList(lastState);}return j;}).catch(function(){});}
function openLease(pid){if(openLeaseProfile===pid)return Promise.resolve();
 var prev=openLeaseProfile;openLeaseProfile=pid;
 var chain=(prev&&openSet.indexOf(prev)<0)?api('/api/mirror/close','POST',{profileId:prev}).catch(function(){}):Promise.resolve();
 return chain.then(function(){return api('/api/mirror/open','POST',{profileId:pid},null,60000);})
 .then(function(j){if(j&&(j._status===429||j._status===503)){
   document.getElementById('conn').textContent=j._status===429?t('budgetFull'):(j.error||t('offline'));
   if(openLeaseProfile===pid)openLeaseProfile='';}
  stateHash='';loadInventory();refresh();return j;}).catch(function(){showOffline();});}
function closeLease(){var pids=openSet.length?openSet.slice():(openLeaseProfile?[openLeaseProfile]:[]);
 openLeaseProfile='';openSet=[];localStorage.removeItem('mm-open-set');
 Promise.all(pids.map(function(pid){return api('/api/mirror/close','POST',{profileId:pid}).catch(function(){});}))
 .then(function(){stateHash='';loadInventory();refresh();});}
function toggleOpenSet(pid,on){if(on){if(openSet.indexOf(pid)<0){if(openSet.length>=5){alert(t('maxFive'));renderAccounts(lastState);return;}openSet.push(pid);}}
 else openSet=openSet.filter(function(x){return x!==pid;});
 localStorage.setItem('mm-open-set',JSON.stringify(openSet));if(lastState)renderAccounts(lastState);}
var addBusy=false;
function addAccountMirror(count){if(addBusy)return;var name='';
 if(count===1){name=prompt(t('addAccount'),'');if(name===null)return;name=String(name).trim().slice(0,40);}
 addBusy=true;
 ['addOneBtn','addTenBtn'].forEach(function(id){var b=document.getElementById(id);if(b)b.disabled=true;});
 document.getElementById('addMsg').textContent=t('waitingHost');
 api('/api/mirror/add-account','POST',{name:name,count:count}).then(function(j){
  var addedN=j.added?j.added.length:0;
  // v1.0.76 partial add: show BOTH how many were added and that the
  // list is now full (never a bare error hiding the added accounts).
  document.getElementById('addMsg').textContent=addedN
   ?(addedN+' × '+t('needsLogin')+' — '+t('addGuide')+(j.full?' '+t('listFull'):'' ))
   :(j.error||t('listFull'));
  stateHash='';loadInventory();refresh();}).catch(showOffline)
 .finally(function(){addBusy=false;
  ['addOneBtn','addTenBtn'].forEach(function(id){var b=document.getElementById(id);if(b)b.disabled=false;});});}
function openSelected(){if(!openSet.length)return;var first=openSet[0];
 Promise.all(openSet.map(function(pid){return api('/api/mirror/open','POST',{profileId:pid},null,60000).catch(function(){});}))
 .then(function(rs){var full=rs.some(function(j){return j&&j._status===429;});
  if(full)document.getElementById('conn').textContent=t('budgetFull');
  openLeaseProfile=first;selectProfile(first,true);stateHash='';loadInventory();refresh();});}
window.addEventListener('beforeunload',function(){if(S){
 if(remotePid){try{fetch('/api/mirror/remote-login/close',{method:'POST',keepalive:true,
  headers:{'x-mirror-session':S,'content-type':'application/json'},
  body:JSON.stringify({profileId:remotePid})});}catch(e){}}
 (openSet.length?openSet:[openLeaseProfile]).filter(Boolean).forEach(function(pid){
  try{fetch('/api/mirror/close',{method:'POST',keepalive:true,
   headers:{'x-mirror-session':S,'content-type':'application/json'},
   body:JSON.stringify({profileId:pid})});}catch(e){}});}});
function showTab(tab,keepChat){activeTab=tab;
 document.getElementById('tabAccounts').className=tab==='accounts'?'active':'';
 document.getElementById('tabChats').className=tab==='chats'?'active':'';
 document.body.classList.toggle('accounts-open',tab==='accounts');
 document.getElementById('accountsPane').style.display=tab==='accounts'?'':'none';
 document.getElementById('listPane').style.display=tab==='accounts'?'none':'';
 document.getElementById('rightPane').style.display=tab==='accounts'?'none':'';
 document.getElementById('tabControls').className=tab==='controls'?'active':'';
 document.getElementById('chatPane').style.display=tab==='chats'?'':'none';
 document.getElementById('controlsPane').style.display=tab==='controls'?'':'none';
 document.body.classList.toggle('controls-open',tab==='controls');
 if(tab==='controls'&&!keepChat)document.body.classList.remove('chat-open');
 if(lastState)render(lastState); /* v1.0.87 tab-scoped render: paint on switch */}
function onSearch(v){searchQuery=String(v||'').toLowerCase();if(lastState)renderList(lastState);}
function onDraftInput(){if(!selectedProfile)return;
 drafts[selectedProfile]=document.getElementById('msg').value;saveDrafts();}
// v1.0.59 composer: Enter sends, Shift+Enter = new line (IME-safe).
function msgKey(e){if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing&&e.keyCode!==229){
 e.preventDefault();var b=document.getElementById('sendBtn');
 if(b&&!b.disabled&&document.getElementById('msg').value.trim())sendCmd('message');}}
// v1.0.59 voice: Web Speech API speech-to-text into the composer.
// Language cycles Auto -> বাংলা (bn-BD) -> EN (en-US), remembered.
var voiceRec=null,voiceOn=false,voiceProfile='';
var voiceLangMode=localStorage.getItem('mm-voice-lang')||'auto';
function voiceLang(){return voiceLangMode==='bn'?'bn-BD':voiceLangMode==='en'?'en-US'
 :(lang==='bn'||String(navigator.language||'').toLowerCase().indexOf('bn')===0)?'bn-BD':'en-US';}
function renderVoiceLang(){var b=document.getElementById('voiceLangBtn');if(!b)return;
 b.textContent=voiceLangMode==='bn'?'বাংলা':voiceLangMode==='en'?'EN':'Auto '+(voiceLang()==='bn-BD'?'বাংলা':'EN');}
function cycleVoiceLang(){voiceLangMode=voiceLangMode==='auto'?'bn':voiceLangMode==='bn'?'en':'auto';
 localStorage.setItem('mm-voice-lang',voiceLangMode);renderVoiceLang();}
function voiceNoteMsg(m){var n=document.getElementById('voiceNote');if(n)n.textContent=m||'';}
function stopVoice(){if(voiceRec){try{voiceRec.stop();}catch(e){}}
 voiceOn=false;voiceProfile='';
 var b=document.getElementById('micBtn');if(b){b.classList.remove('recording');b.textContent='🎙';}}
function toggleVoice(){
 if(voiceOn&&voiceRec){stopVoice();return;}
 var msgEl=document.getElementById('msg');
 if(!selectedProfile||(msgEl&&msgEl.disabled))return; // mic follows composer state
 var SR=window.SpeechRecognition||window.webkitSpeechRecognition;
 if(!SR){voiceNoteMsg(t('voiceUnsupported'));return;}
 var rec;try{rec=new SR();}catch(e){voiceNoteMsg(t('voiceUnsupported'));return;}
 voiceRec=rec;voiceProfile=selectedProfile; // bound: switching account stops it
 rec.lang=voiceLang();rec.interimResults=true;rec.continuous=true;
 var base=document.getElementById('msg').value;
 rec.onresult=function(ev){if(voiceProfile!==selectedProfile){stopVoice();return;}
  var finalTxt='',interim='';
  for(var i=ev.resultIndex;i<ev.results.length;i++){
   if(ev.results[i].isFinal)finalTxt+=ev.results[i][0].transcript;
   else interim+=ev.results[i][0].transcript;}
  if(finalTxt)base=(base&&!/\s$/.test(base)?base+' ':'')+finalTxt.trim()+' ';
  var el=document.getElementById('msg');el.value=base+interim;onDraftInput();};
 rec.onerror=function(ev){if(ev&&ev.error==='not-allowed'||ev&&ev.error==='service-not-allowed'||ev&&ev.error==='audio-capture')voiceNoteMsg(t('voiceError'));};
 rec.onend=function(){voiceOn=false;voiceRec=null;voiceProfile='';
  var b=document.getElementById('micBtn');if(b){b.classList.remove('recording');b.textContent='🎙';}
  var el=document.getElementById('msg');el.value=base.trim()?base:el.value;onDraftInput();el.focus();};
 try{rec.start();}catch(e){voiceNoteMsg(t('voiceError'));return;}
 voiceOn=true;voiceNoteMsg(t('voiceListening'));
 var b=document.getElementById('micBtn');if(b){b.classList.add('recording');b.textContent='■';}}
function fmtTime(ts){if(!ts)return '';var d=new Date(ts),nowD=new Date();
 var hm=d.toLocaleTimeString([],{hour:'numeric',minute:'2-digit'});
 if(d.toDateString()===nowD.toDateString())return hm;
 return d.toLocaleDateString([],{day:'numeric',month:'short'})+' '+hm;}
function fmtClock(ts){if(!ts)return '';return new Date(ts).toLocaleTimeString([],{hour:'numeric',minute:'2-digit',second:'2-digit'});}
function api(p,m,b,extraHeaders,timeoutMs){var h={'x-mirror-session':S,'content-type':'application/json'};
 if(extraHeaders)for(var k in extraHeaders)h[k]=extraHeaders[k];
 // v1.0.87 per-endpoint bounded fetch: state/inventory/frame polls
 // fail FAST (8s) so one slow response cannot pile up behind the
 // 3s poll; wake/thread/command get the long budget their host
 // work really takes (45s tile load + extraction hunt). One flat
 // 30s did both jobs badly: polls queued 10-deep and explicit
 // opens aborted mid-wake, both surfacing as 'Server unreachable'.
 var ctrl=(typeof AbortController!=='undefined')?new AbortController():null;
 var timer=ctrl?setTimeout(function(){try{ctrl.abort();}catch(e){}},timeoutMs||30000):null;
 return fetch(p,{method:m||'GET',headers:h,body:b?JSON.stringify(b):undefined,
   signal:ctrl?ctrl.signal:undefined})
 .then(function(r){return r.json().then(function(j){j._status=r.status;return j;});})
 .finally(function(){if(timer)clearTimeout(timer);});}
function loginPwGo(){var pw=document.getElementById('loginPw').value;
 fetch('/api/mirror/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({password:pw})})
 .then(function(r){return r.json().then(function(j){return{st:r.status,j:j};});})
 .then(function(x){if(x.st!==200){document.getElementById('loginErr').textContent=x.j.error||'Wrong password';return;}
  S=x.j.sessionToken;sessionStorage.setItem('mm-session',S);start();})
 .catch(showOffline);}
function pair(){dismissKeyboard();document.getElementById('pairBox').scrollIntoView({block:'start'});
 var uid=document.getElementById('uid').value.trim(),code=document.getElementById('code').value.trim();
 fetch('/api/mirror/pair',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({userId:uid,code:code,deviceName:navigator.userAgent.slice(0,60)})})
 .then(function(r){return r.json();}).then(function(j){if(j.error){document.getElementById('pairErr').textContent=j.error;return;}
  S=j.sessionToken;sessionStorage.setItem('mm-session',S);document.getElementById('pairErr').textContent='';start();})
 .catch(function(){document.getElementById('pairErr').textContent=t('offline');showOffline();});}
// v1.0.76 session teardown: close the remote-login pane and wipe this
// browser's drafts/outbox/open-set so nothing account-bound survives
// expiry or unpair on a shared device.
function teardownSessionState(skipRemoteApi){stopVoice();
 if(remotePid)closeRemoteLogin(!!skipRemoteApi);
 drafts={};outbox=[];threadCache={};threadHash={};
 try{localStorage.removeItem('mm-drafts');localStorage.removeItem('mm-outbox');
  localStorage.removeItem('mm-open-set');localStorage.removeItem('mm-target-profile');}catch(e){}
 openSet=[];openLeaseProfile='';selectedProfile='';}
function unpair(){var done=function(){teardownSessionState(true);
  S='';sessionStorage.removeItem('mm-session');location.href='/';};
 if(remotePid)closeRemoteLogin(false);
 closeLease();api('/api/mirror/revoke','POST',{}).then(done).catch(done);}
function start(){document.getElementById('pairBox').style.display='none';
 document.getElementById('tabs').style.display='';document.getElementById('app').style.display='';
 showTab('chats');resendPending();loadInventory();refresh(); // v1.0.63: refresh/poll must run (v1.0.62 comment swallowed them, grid empty)if(pollTimer)clearInterval(pollTimer);pollTimer=setInterval(refresh,3000);
 // v1.0.55 live sync: while a chat is open, re-fetch its thread every
 // 6s (host re-extracts, throttled/coalesced) so replies appear with
 // no manual Refresh. Hidden tab skips; visible again syncs at once.
 if(threadTimer)clearInterval(threadTimer);
 threadTimer=setInterval(function(){if(activeTab==='chats'&&selectedProfile&&!document.hidden)loadThread(selectedProfile,false,true);},6000);
 if(document.addEventListener)document.addEventListener('visibilitychange',function(){if(!document.hidden&&activeTab==='chats'&&selectedProfile)loadThread(selectedProfile,false,true);});}
function showLoginAgain(msg){teardownSessionState(true);
 S='';sessionStorage.removeItem('mm-session');stateHash='';lastState=null;
 if(pollTimer)clearInterval(pollTimer);if(threadTimer)clearInterval(threadTimer);
 document.getElementById('tabs').style.display='none';document.getElementById('app').style.display='none';
 document.getElementById('pairBox').style.display='';
 document.getElementById('conn').textContent=msg||'Session expired — enter Muse Multi password again.';
 var e=document.getElementById('loginErr');if(e)e.textContent=msg||'Session expired — enter Muse Multi password again.';}
function showOffline(){document.getElementById('conn').textContent=t('offline');
 document.getElementById('offlineBox').style.display='';
 var n=outbox.filter(function(o){return o.status==='pending';}).length;
 document.getElementById('pendingNote').textContent=n?(n+' message(s) pending — resend keeps the same ID, no duplicate.'):'';}
function hideOffline(){document.getElementById('offlineBox').style.display='none';}
function retryNow(){hideOffline();refreshFails=1;resendPending();refresh();}
window.addEventListener('online',retryNow);
var refreshBusy=false,refreshFails=0; // v1.0.87 poll guard + offline hysteresis
function refresh(){if(refreshBusy)return; /* never pile polls behind a slow host */
 refreshBusy=true;
 api('/api/mirror/state','GET',null,stateHash?{'x-state-hash':stateHash}:null,8000)
 .then(function(s){refreshBusy=false;
  if(s._status===401){showLoginAgain(s.error);return;}if(s.error){document.getElementById('conn').textContent=s.error;return;}
  refreshFails=0;
  hideOffline();document.getElementById('conn').textContent=t('connected')+(s.version?' \u00b7 v'+s.version:'')+(s.update&&s.update.message?' \u00b7 '+s.update.message:'')+(s.testMode?' — TEST MODE (sample profiles)':'');
  if(s.notModified)return; /* idle poll: tiny response, nothing changed */
  if(s.stateHash)stateHash=s.stateHash;render(s);})
 .catch(function(){refreshBusy=false;refreshFails++;
  /* One transient tunnel/host hiccup must not flash the big
     'Server unreachable' box over a working page: only the 2nd
     consecutive failure (or no state yet) shows it. */
  if(refreshFails>=2||!lastState)showOffline();
  else document.getElementById('conn').textContent=t('offline');});}
function reasonText(a){var r=(a&&a.historyReason)||'history-not-loaded';
 return r==='needs-login'||r==='logged-out'?t('reasonNeedsLogin'):r==='tile-asleep'?t('reasonTileAsleep')
 :r==='extraction-empty'||r==='tile-failed'?t('reasonExtraction'):t('reasonNotLoaded');}
// History is fetched per-thread on open (not in every idle poll). Opening
// a conversation is the explicit mark-seen action: badge clears only
// after the laptop host ack, never optimistically.
function loadThread(pid,markSeen,silent){if(silent&&threadSyncing)return;threadSyncing=true;
 if(lastState&&pid===selectedProfile)renderChat(lastState);
 api('/api/mirror/thread?profileId='+encodeURIComponent(pid),'GET',null,null,95000)
 .then(function(j){threadSyncing=false;
  if(j.error){threadError[pid]=j.error;
   if(lastState&&pid===selectedProfile)renderChat(lastState);return;}
  delete threadError[pid];
  var h=JSON.stringify(j.messages||[])+'|'+j.historyConnected+'|'+(j.historyReason||'');
  var changed=threadHash[pid]!==h;threadHash[pid]=h;
  threadSyncedAt[pid]=j.syncedAt||Date.now();threadCache[pid]=j;
  if(lastState&&(changed||pid===selectedProfile))renderChat(lastState);
  if(markSeen)api('/api/mirror/seen','POST',{profileId:pid})
   .then(function(ack){if(ack&&ack.ok){stateHash='';refresh();}}).catch(function(){});
 }).catch(function(){threadSyncing=false;
  /* v1.0.87 a silent live-sync failure over a cached chat is not
     an error banner; explicit opens still surface it. */
  if(!(silent&&threadCache[pid]&&(threadCache[pid].messages||[]).length))threadError[pid]='offline';
  if(lastState&&pid===selectedProfile)renderChat(lastState);});}
function refreshThread(){if(selectedProfile)loadThread(selectedProfile,true);}
// v1.0.43 Android self-update: bridge exists only inside the APK.
function checkAppUpdate(){var n=document.getElementById('updateNote');
 if(window.MuseMultiAndroid&&window.MuseMultiAndroid.checkForUpdate){
  if(n)n.textContent=t('updateChecking');window.MuseMultiAndroid.checkForUpdate();}
 else if(n)n.textContent=t('updateInAppOnly');}
function render(s){lastState=s;
 /* v1.0.87 render only the visible tab: rebuilding all four panes
    (incl. Controls diag DOM for every account) on every changed
    3s poll janked phones and delayed the next poll. showTab()
    re-renders on switch, so nothing goes stale. */
 if(activeTab==='accounts')renderAccounts(s);
 else if(activeTab==='controls')renderControls(s);
 else{renderList(s);renderChat(s);}}
function renderOpenStrip(s){var strip=document.getElementById('openStrip');if(!strip)return;
 strip.innerHTML=openSet.map(function(pid){
  var a=(s.accounts||[]).find(function(x){return profileIdOf(x)===pid;});
  return '<button class="small '+(pid===selectedProfile?'':'ghost')+'" data-strip="'+escHtml(pid)+'">'
   +escHtml(a?a.name:pid)+'</button>';}).join('');
 strip.querySelectorAll('[data-strip]').forEach(function(el){el.onclick=function(){
  selectProfile(el.getAttribute('data-strip'),true);};});}
function renderAccounts(s){if(!s)return;var g=document.getElementById('accGrid');if(!g)return;
 var inv=inventoryInfo,eng=s.engine||{};
 var saved=inv?inv.saved:(eng.saved||(s.accounts||[]).length);
 var live=inv?inv.live:(eng.live||0),sleeping=inv?inv.sleeping:(eng.sleeping||0);
 document.getElementById('accInfo').textContent=saved+' '+t('saved')+' \u00b7 '+live+' '+t('live')+' \u00b7 '+sleeping+' '+t('sleeping');
 document.getElementById('openSelBtn').textContent=t('openSelected')+' ('+openSet.length+')';
 document.getElementById('openSelBtn').disabled=!openSet.length;
 var html='';
 (s.accounts||[]).forEach(function(a){var pid=profileIdOf(a);var pend=!!pendingControls[pid];
  html+='<div class="accCard'+(openSet.indexOf(pid)>=0?' sel':'')+'">'
   +'<div class="avatar" style="background:'+safeColor(a.color)+'">'+escHtml((a.name||'?').slice(0,1).toUpperCase())+'</div>'
   +'<div class="nm">'+escHtml(a.name)+'</div>'
   +'<div class="st">'+(a.viewStatus==='live'?'\u25cf '+escHtml(t('live')):'\u25cb '+escHtml(t('sleeping')))
   +(a.needsAllow?' \u00b7 '+escHtml(t('allowNeeded')):'')+(a.needsLogin?' \u00b7 <b>'+escHtml(t('needsLogin'))+'</b>':'')+'</div>'
   +'<label class="hint"><input type="checkbox" data-open-set="'+escHtml(pid)+'" '+(openSet.indexOf(pid)>=0?'checked':'')+'> '+escHtml(t('openSelected'))+'</label>'
   +'<button data-open-acc="'+escHtml(pid)+'">'+escHtml(t('open'))+'</button>'
   +(a.needsLogin?'<button data-remote-login="'+escHtml(pid)+'">'+escHtml(t('loginHere'))+'</button>':'')
   +'<button class="ghost" data-aa-card="'+escHtml(pid)+'" '+(pend?'disabled':'')+'>'
   +escHtml(t('autoApprove'))+': '+(a.alwaysAllow?'ON':'OFF')+'</button></div>';});
 g.innerHTML=html;
 g.querySelectorAll('[data-open-acc]').forEach(function(el){el.onclick=function(){
  openSet=[el.getAttribute('data-open-acc')];localStorage.setItem('mm-open-set',JSON.stringify(openSet));
  selectProfile(openSet[0],true);};});
 g.querySelectorAll('[data-remote-login]').forEach(function(el){el.onclick=function(){
  openRemoteLogin(el.getAttribute('data-remote-login'));};});
 g.querySelectorAll('[data-open-set]').forEach(function(el){el.onchange=function(){
  toggleOpenSet(el.getAttribute('data-open-set'),el.checked);};});
 g.querySelectorAll('[data-aa-card]').forEach(function(el){el.onclick=function(){
  var a=(lastState.accounts||[]).find(function(x){return profileIdOf(x)===el.getAttribute('data-aa-card');});
  if(a)controlCmd('always-allow',a,{value:!a.alwaysAllow});};});
 renderOpenStrip(s);}
function renderList(s){var g=document.getElementById('chatList');var html='';var matched=0;
 var inv=inventoryInfo,eng=s.engine||{};
 var saved=inv?inv.saved:(eng.saved||(s.accounts||[]).length);
 var live=inv?inv.live:(eng.live||0),sleeping=inv?inv.sleeping:(eng.sleeping||0);
 var ii=document.getElementById('invInfo');
 if(ii)ii.textContent=saved+' '+t('saved')+' · '+live+' '+t('live')+' · '+sleeping+' '+t('sleeping');
 (s.accounts||[]).forEach(function(a){var pid=profileIdOf(a);
  if(searchQuery&&a.name.toLowerCase().indexOf(searchQuery)<0)return;
  matched++;
  var pv=a.preview!=null?a.preview+(a.previewStale?' ('+t('stalePreview')+')':'')
   :(a.historyConnected?t('emptyChat'):reasonText(a));
  html+='<button class="chatRow'+(pid===selectedProfile?' sel':'')+'" data-pid="'+escHtml(pid)+'">'
   +'<span class="avatar" style="background:'+safeColor(a.color)+'">'+escHtml((a.name||'?').slice(0,1).toUpperCase())+'</span>'
   +'<span class="mid"><span class="nm">'+escHtml(a.name)+'</span>'
   +(a.needsAllow?' <span class="allowDot">● '+escHtml(t('allowNeeded'))+'</span>':'')
   +'<div class="pv">'+(a.viewStatus==='live'?'● '+escHtml(t('live'))+(a.openClients>1?' ('+a.openClients+')':''):'○ '+escHtml(t('sleeping')))+' · '+escHtml(pv)+'</div></span>'
   +'<span class="side"><div class="tm">'+escHtml(fmtTime(a.previewAt))+'</div>'
   +(a.unread?'<span class="badge">'+escHtml(a.unread)+'</span>':'')+'</span></button>';});
 if(!matched)html='<div class="sysNote" style="margin:12px">'+escHtml(searchQuery?t('noResults'):t('emptyChat'))+'</div>';
 g.innerHTML=html;
 g.querySelectorAll('.chatRow').forEach(function(el){el.onclick=function(){selectProfile(el.getAttribute('data-pid'),true);};});}
function sendReasonText(o){var r=o&&o.reason;
 return r==='no-composer'?t('sendReasonNoComposer'):r==='logged-out'?t('sendReasonLoggedOut')
 :r==='tile-asleep'||r==='tile-not-loaded'||r==='tile-failed'?t('sendReasonTile')
 :r==='no-send-button'?t('sendReasonNoButton'):r==='fill-not-registered'?t('sendReasonFill')
 :t('sendReasonNotConfirmed');}
function deliveryLabel(o){return o.status==='pending'?t('pending'):o.status==='host-confirmed'?t('hostOk')
 :o.status==='done'?(o.filled&&!o.sent?t('filled'):t('done')):t('failed')+' — '+sendReasonText(o);}
function renderChat(s){var a=selectedAccount();var title=document.getElementById('chatTitle');
 var sub=document.getElementById('chatSub');var box=document.getElementById('messages');
 var msgEl=document.getElementById('msg');
 var av=document.getElementById('chatAvatar');
 if(!a){title.textContent=t('selectAccount');sub.textContent='';if(av){av.textContent='?';av.style.background='#c96f4a';}
  box.innerHTML='<div class="sysNote">'+escHtml(t('pickChat'))+'</div>';
  msgEl.disabled=true;document.getElementById('commentBtn').disabled=true;
  var mic0=document.getElementById('micBtn');if(mic0)mic0.disabled=true;
  var b0=document.getElementById('sendBtn');b0.disabled=true;b0.textContent=t('selectAccount');return;}
 renderOpenStrip(s);
 title.textContent=a.name;
 if(av){av.textContent=(a.name||'?').slice(0,1).toUpperCase();av.style.background=safeColor(a.color);}
 var syncTxt=threadSyncing?t('syncing'):(threadSyncedAt[selectedProfile]?t('liveSync')+' · '+t('updated')+' '+fmtClock(threadSyncedAt[selectedProfile]):t('liveSync'));
 sub.textContent=(s.testMode?'TEST · ':'')+(a.viewStatus==='live'?t('live'):t('sleeping'))+(a.openClients>1?' ('+a.openClients+')':'')+' · '+syncTxt;
 var html='';var th=threadCache[selectedProfile];
 var needsLogin=!!a.needsLogin||!!(th&&(th.needsLogin||th.historyReason==='needs-login'||th.historyReason==='logged-out'));
 if(needsLogin)html+='<div class="sysNote"><b>'+escHtml(t('notLoggedIn'))+'</b><br><button data-remote-login-chat="1" style="margin-top:8px;min-height:48px">'+escHtml(t('loginHere'))+'</button></div>';
 else if(s.testMode)html+='<div class="sysNote">'+escHtml(t('testHistory'))+'</div>';
 else if(th&&!(th.messages||[]).length)
  html+='<div class="sysNote">'+escHtml(th.historyConnected?t('emptyChat'):reasonText(th))+'</div>';
 else if(th&&!th.historyConnected&&(th.messages||[]).length)
  html+='<div class="sysNote">'+escHtml(reasonText(th))+'</div>'; // v1.0.64 stale stored chat while sleeping/syncing
 else if(threadError[selectedProfile]&&!(th&&(th.messages||[]).length))
  html+='<div class="sysNote">'+escHtml(t('chatLoadError'))+'<br><button class="small" data-retry-thread="1" style="margin-top:8px">'+escHtml(t('retry'))+'</button></div>';
 else if(!th&&threadSyncing)html+='<div class="sysNote">'+escHtml(t('loadingChat'))+'</div>';
 else if(!th&&a.historyConnected)html+='<div class="sysNote">'+escHtml(t('emptyChat'))+'</div>';
 else if(!th&&!a.historyConnected)html+='<div class="sysNote">'+escHtml(reasonText(a))+'</div>';
 if(th&&th.messages)th.messages.forEach(function(m){
  var mt=m.atLabel||fmtTime(m.at);
  html+='<div class="msg '+((m.from==='me'||m.role==='user')?'me':'them')+'">'+escHtml(m.text)
   +(mt?'<span class="st">'+escHtml(mt)+'</span>':'')+'</div>';});
 // Occurrence-count dedupe: sending "hi" twice shows both until the
 // thread itself contains two "hi" user messages.
 var threadTexts={};if(th&&th.messages)th.messages.forEach(function(m){if(m.from==='me')threadTexts[m.text]=(threadTexts[m.text]||0)+1;});
 outbox.filter(function(o){return o.profileId===selectedProfile;})
  .filter(function(o){if(o.status==='done'&&threadTexts[o.text]>0){threadTexts[o.text]--;return false;}return true;})
  .forEach(function(o){
  html+='<div class="msg me">'+escHtml(o.text)+'<span class="st">'
   +escHtml(fmtTime(o.doneAt||o.at))+' · '+escHtml(deliveryLabel(o))+'</span>'
   +(o.status==='error'?'<button class="small" data-retry-outbox="'+escHtml(o.id)+'">'+escHtml(t('retry'))+'</button>':'')
   +'</div>';});
 var nearBottom=box.scrollHeight-box.scrollTop-box.clientHeight<120;
 var prevTop=box.scrollTop;box.innerHTML=html;
 box.querySelectorAll('[data-retry-outbox]').forEach(function(el){el.onclick=function(){retryOutbox(el.getAttribute('data-retry-outbox'));};});
 box.querySelectorAll('[data-remote-login-chat]').forEach(function(el){el.onclick=function(){openRemoteLogin(selectedProfile);};});
 box.querySelectorAll('[data-retry-thread]').forEach(function(el){el.onclick=function(){refreshThread();};});
 box.scrollTop=nearBottom?box.scrollHeight:prevTop;
 /* Draft + recipient survive layout/reorder/restart; never overwrite a
    draft the user is typing in another thread. */
 if(document.activeElement!==msgEl)msgEl.value=drafts[selectedProfile]||'';
 msgEl.disabled=needsLogin;document.getElementById('commentBtn').disabled=needsLogin;
 var mic=document.getElementById('micBtn');if(mic)mic.disabled=needsLogin;
 if(needsLogin&&voiceOn)stopVoice();
 // Needs-login: the button IS the Login-here action — never disabled-dead.
 var b=document.getElementById('sendBtn');b.disabled=false;
 b.textContent=needsLogin?t('loginHere'):t('sendToName')+a.name;
 if(needsLogin)b.onclick=function(){openRemoteLogin(selectedProfile);};else b.onclick=function(){sendCmd('message');};}
/* v1.0.67 history diagnostics in Controls: counts/flags ONLY
   (strategy, per-strategy counts, blocks, composer/container,
   coarse path, extracted/assistant, AX + recent-chat guard).
   No message text, names or URLs ever render here. */
function diagHtml(a){var d=a&&a.historyDiag;if(!d)return '<div class="hint" style="margin-top:6px">History diag: not read yet</div>';
 var counts=Object.keys(d.counts||{}).map(function(k){return k+'='+(Number(d.counts[k])||0);}).join(' ');
 return '<div class="hint" style="margin-top:6px;word-break:break-word">History diag: strategy='+escHtml(d.strategy||'none')
  +' extracted='+(Number(d.extracted)||0)+' assistant='+(Number(d.assistant)||0)
  +' blocks='+(Number(d.blocks)||0)+' composer='+(d.composer?'yes':'no')
  +' container='+(d.container?'yes':'no')+' path='+escHtml(d.path||'')
  +' needsLogin='+(d.needsLogin?'yes':'no')+' signIn='+(Number(d.signInButtons)||0)
  +(d.axUsed?' ax=yes':'')+(d.reason?' reason='+escHtml(d.reason):'')+(d.reload&&d.reload!=='none'?' reload='+escHtml(d.reload):'')+(d.recentGuard?' recentGuard='+escHtml(d.recentGuard):'')
  +(d.recentAttempt?' recentAttempt links='+(Number(d.recentAttempt.links)||0)+' method='+escHtml(d.recentAttempt.method||'none')+' navButtons='+(Number(d.recentAttempt.navButtons)||0)+' navLabels='+escHtml((d.recentAttempt.navLabels||[]).join(','))+' routesTried='+(Number(d.recentAttempt.routesTried)||0)+(d.recentAttempt.routeHit?' routeHit='+escHtml(d.recentAttempt.routeHit):'')+' navVisible='+(Number(d.recentAttempt.navVisible)||0)+' domTotal='+(Number(d.recentAttempt.domTotal)||0)+' domButtons='+(Number(d.recentAttempt.domButtons)||0)+' domAnchors='+(Number(d.recentAttempt.domAnchors)||0)+' domFrames='+(Number(d.recentAttempt.domFrames)||0)+' domShadow='+(Number(d.recentAttempt.domShadow)||0)+' bodyTextLen='+(Number(d.recentAttempt.bodyTextLen)||0)+' readyState='+escHtml(d.recentAttempt.readyState||'')+' hostClass='+escHtml(d.recentAttempt.hostClass||'')+' clicks='+escHtml((d.recentAttempt.clickLog||[]).join(','))+' overlay='+(d.recentAttempt.searchOverlay?('c'+(Number(d.recentAttempt.searchOverlay.containers)||0)+'/in'+(Number(d.recentAttempt.searchOverlay.inputs)||0)+'/opt'+(Number(d.recentAttempt.searchOverlay.options)||0)+'/lnk'+(Number(d.recentAttempt.searchOverlay.links)||0)+'/btn'+(Number(d.recentAttempt.searchOverlay.buttons)||0)+'/itm'+(Number(d.recentAttempt.searchOverlay.items)||0)+'/vis'+(Number(d.recentAttempt.searchOverlay.visible)||0)):'none'):'')
  +(d.recentResult?' recentResult='+escHtml(d.recentResult.result||'')+' finalPath='+escHtml(d.recentResult.finalPath||''):'')
  +'<br>'+escHtml(counts)+'</div>';}
function renderControls(s){var g=document.getElementById('controlsList');var html='';
 var eng=s.engine||{};var lowH=eng.lowTierHours||3;
 html+='<div class="ctrlRow"><div class="row"><b>Engine on laptop</b><span class="'+(s.autoApprovePaused?'off':'on')+'">'
  +(s.autoApprovePaused?'Auto approve PAUSED on laptop':'Auto approve running')+'</span></div>'
  +'<div class="hint">'+(eng.live||0)+' live · '+(eng.sleeping||0)+' sleeping · '+(eng.saved||(s.accounts||[]).length)+' saved. '
  +'Tiers: Auto-approve = rotating wake/check/sleep, full cycle ~2m · Active = regular sync · Low = brief wake every '+lowH+'h, then sleep.</div>'
  +'<div class="row" style="margin-top:8px"><button class="ghost small" data-bulk="5">Top 5 = Auto-approve</button>'
  +'<button class="ghost small" data-bulk="10">Top 10 = Auto-approve</button>'
  +'<button class="small" data-aa-all="1">'+escHtml(t('allAaOn'))+'</button>'
  +'<button class="ghost small" data-aa-all="0">'+escHtml(t('allAaOff'))+'</button></div></div>';
 (s.accounts||[]).forEach(function(a){var pid=profileIdOf(a);var pend=!!pendingControls[pid];
  html+='<div class="ctrlRow'+(a.needsAllow?' allow':'')+'"><div class="row">'
   +'<span class="dot" style="background:'+safeColor(a.color)+'"></span>'
   +'<span class="nm">'+escHtml(a.name)+(a.needsAllow?' — '+escHtml(t('allowNeeded')):'')+'</span>'
   +'<span class="hint">'+escHtml(t('priority'))+' '+(a.priority+1)+'</span></div>'
   +'<div class="row" style="margin-top:8px"><span class="'+(a.alwaysAllow?'on':'off')+'">'
   +escHtml(a.alwaysAllow?t('aaOn'):t('aaOff'))+'</span>'
   +'<button class="ghost small" data-aa="'+escHtml(pid)+'" '+(pend?'disabled':'')+'>'
   +escHtml(pend?t('waitingHost'):(a.alwaysAllow?t('turnOff'):t('turnOn')))+'</button>'
   +'<button class="ghost small" data-up="'+escHtml(pid)+'">↑</button>'
   +'<button class="ghost small" data-dn="'+escHtml(pid)+'">↓</button>'
   +(a.needsAllow?'<button class="small" data-approve="'+escHtml(pid)+'">'+escHtml(t('allow'))+'</button>':'')
   +'</div><div class="row" style="margin-top:6px"><span class="hint">Tier:</span>'
   +['auto','active','low'].map(function(tr){return '<button class="'+(a.tier===tr?'small':'ghost small')+'" data-tier="'+escHtml(pid)+':'+tr+'" '+(pend?'disabled':'')+'>'
     +(tr==='auto'?'Auto-approve':tr==='active'?'Active':'Low')+'</button>';}).join('')
   +'</div>'+diagHtml(a)+'</div>';});
 g.innerHTML=html;
 function byPid(pid){return (lastState.accounts||[]).find(function(x){return profileIdOf(x)===pid;});}
 g.querySelectorAll('[data-aa]').forEach(function(el){el.onclick=function(){
  var a=byPid(el.getAttribute('data-aa'));if(a)controlCmd('always-allow',a,{value:!a.alwaysAllow});};});
 g.querySelectorAll('[data-up]').forEach(function(el){el.onclick=function(){
  var a=byPid(el.getAttribute('data-up'));if(a)controlCmd('priority',a,{direction:'up'});};});
 g.querySelectorAll('[data-dn]').forEach(function(el){el.onclick=function(){
  var a=byPid(el.getAttribute('data-dn'));if(a)controlCmd('priority',a,{direction:'down'});};});
 g.querySelectorAll('[data-approve]').forEach(function(el){el.onclick=function(){
  var a=byPid(el.getAttribute('data-approve'));if(a)controlCmd('approve',a,{});};});
 g.querySelectorAll('[data-tier]').forEach(function(el){el.onclick=function(){
  var parts=el.getAttribute('data-tier').split(':');var a=byPid(parts[0]);
  if(a&&a.tier!==parts[1])controlCmd('tier',a,{tier:parts[1]});};});
 g.querySelectorAll('[data-bulk]').forEach(function(el){el.onclick=function(){
  var first=(lastState.accounts||[])[0];if(first)controlCmd('bulk-top-tier',first,{n:Number(el.getAttribute('data-bulk'))});};});
 g.querySelectorAll('[data-aa-all]').forEach(function(el){el.onclick=function(){
  aaAllWeb(el.getAttribute('data-aa-all')==='1');};});
 document.getElementById('results').textContent=(s.recentResults||[]).map(function(r){
  return r.type+' '+(r.profileId||('#'+r.accountId))+': '+r.status
   +(r.result&&r.result.error?' ('+r.result.error+')':'');}).join('\\n');}
function uuid(){return (crypto.randomUUID?crypto.randomUUID():'id-'+Date.now()+'-'+Math.random().toString(16).slice(2));}
// v1.0.59 All Auto Approve ON/OFF: host-confirmed command; UI updates
// only after ack+refresh (controlCmd), then individual toggles enable.
var aaAllPending=false;
function aaAllWeb(v){var first=(lastState&&lastState.accounts||[])[0];
 if(!first||aaAllPending)return;aaAllPending=true;
 document.querySelectorAll('[data-aa-all]').forEach(function(el){el.disabled=true;});
 var msg=document.getElementById('addMsg');if(msg)msg.textContent='All Auto Approve '+(v?'ON':'OFF')+' … pending (waiting for laptop)';
 controlCmd('always-allow-all',first,{value:!!v}).then(function(j){
  aaAllPending=false;
  document.querySelectorAll('[data-aa-all]').forEach(function(el){el.disabled=false;});
  var m=document.getElementById('addMsg');
  if(m)m.textContent=(j&&(j.error||(j.result&&j.result.error)))
   ?('All Auto Approve failed: '+((j.result&&j.result.error)||j.error))
   :('All Auto Approve '+(v?'ON':'OFF')+' confirmed by laptop');
 }).catch(function(){aaAllPending=false;
  document.querySelectorAll('[data-aa-all]').forEach(function(el){el.disabled=false;});
  var m=document.getElementById('addMsg');
  if(m)m.textContent='All Auto Approve failed — laptop did not confirm. Try again.';});}
// Controls: explicit tap only; UI reflects the change ONLY after the host
// ack/result returns (pending state shown meanwhile, never optimistic).
function controlCmd(type,a,payload){var pid=profileIdOf(a);pendingControls[pid]=true;
 if(lastState)renderControls(lastState);
 var c={id:uuid(),type:type,accountId:a.id,payload:payload||{},createdAt:new Date().toISOString()};
 return api('/api/mirror/command','POST',c,null,90000).then(function(j){
  delete pendingControls[pid];hideOffline();stateHash='';refresh();return j;})
 .catch(function(){delete pendingControls[pid];showOffline();
  if(lastState)renderControls(lastState);});}
// Messages: pending (offline/queued) -> host-confirmed (receipt) -> done.
function deliverOutbox(o){var a=(lastState&&lastState.accounts||[]).find(function(x){return profileIdOf(x)===o.profileId;});
 var c={id:o.id,type:o.type,accountId:a?a.id:o.accountId,payload:{text:o.text},createdAt:o.at};
 return api('/api/mirror/command','POST',c,null,90000).then(function(j){
  if(j.error){o.status='error';}
  else{o.status='host-confirmed';o.receiptId=j.receiptId;
   o.status=j.status==='done'?'done':'error';
   o.sent=!!(j.result&&j.result.sent);o.filled=!!(j.result&&j.result.filled);o.reason=(j.result&&j.result.reason)||null;o.doneAt=Date.now();}
  saveOutbox();hideOffline();stateHash='';
  if(o.profileId===selectedProfile){loadThread(o.profileId);
   setTimeout(function(){loadThread(o.profileId,false,true);},2500);
   setTimeout(function(){loadThread(o.profileId,false,true);},7000);}
  refresh();return j;})
 .catch(function(){o.status='pending';saveOutbox();showOffline();
  if(lastState)renderChat(lastState);});}
function retryOutbox(id){var o=outbox.find(function(x){return x.id===id;});if(!o)return;
 o.id=uuid();o.status='pending';o.reason=null;saveOutbox();
 if(lastState)renderChat(lastState);deliverOutbox(o);}
function resendPending(){outbox.filter(function(o){return o.status==='pending';})
 .forEach(function(o){deliverOutbox(o);});
 try{var legacy=JSON.parse(localStorage.getItem('mm-pending')||'null');
  if(legacy&&legacy.id){localStorage.removeItem('mm-pending');
   api('/api/mirror/command','POST',legacy).catch(function(){});}}catch(e){}}
function sendCmd(type){stopVoice();dismissKeyboard();var a=selectedAccount();
 var text=document.getElementById('msg').value.trim();if(!a||!text)return;
 var o={id:uuid(),type:type,profileId:selectedProfile,accountId:a.id,
  threadId:a.threadId||(selectedProfile+':main'),text:text,status:'pending',
  at:new Date().toISOString()};
 outbox.push(o);saveOutbox();
 drafts[selectedProfile]='';saveDrafts();document.getElementById('msg').value='';
 renderChat(lastState);deliverOutbox(o);}
// v1.0.62 remote interactive login: live screenshot of the host tile,
// taps/typing relayed to the computer. Typed text is sent once and
// cleared here at once — never stored in this browser.
var remotePid='',remoteTimer=null,remoteBusy=false;
function remoteStatus(m){var e=document.getElementById('remoteStatus');if(e)e.textContent=m||'';}
function openRemoteLogin(pid){if(!pid)return;remotePid=pid;
 var a=(lastState&&lastState.accounts||[]).find(function(x){return profileIdOf(x)===pid;});
 document.getElementById('remoteTitle').textContent=t('remoteTitle')+(a?' — '+a.name:'');
 document.getElementById('remoteText').placeholder=t('remoteType');
 document.getElementById('remotePane').classList.add('open');
 remoteStatus(t('remoteOpening'));
 api('/api/mirror/remote-login/start','POST',{profileId:pid}).then(function(j){
  if(j.error){remoteStatus(j.error);return;}
  remoteStatus('');remoteFrame();
  if(remoteTimer)clearInterval(remoteTimer);
  remoteTimer=setInterval(remoteFrame,900);
 }).catch(function(){remoteStatus(t('offline'));});}
function remoteFrame(){if(!remotePid||remoteBusy)return;remoteBusy=true;
 api('/api/mirror/remote-login/frame','POST',{profileId:remotePid},null,8000).then(function(j){
  remoteBusy=false;
  if(j._status===429)return;
  if(j.error){remoteStatus(j._status===409?t('remoteExpired'):j.error);return;}
  if(j.image)document.getElementById('remoteImg').src=j.image;
  if(j.loggedIn){remoteStatus(t('remoteDone'));
   setTimeout(function(){closeRemoteLogin(true);stateHash='';refresh();
    if(selectedProfile)loadThread(selectedProfile,true);},900);}
 }).catch(function(){remoteBusy=false;});}
function remoteTap(ev){var img=document.getElementById('remoteImg');var r=img.getBoundingClientRect();
 if(!r.width||!r.height)return;
 var x=(ev.clientX-r.left)/r.width,y=(ev.clientY-r.top)/r.height;
 api('/api/mirror/remote-login/input','POST',{profileId:remotePid,type:'click',xRatio:x,yRatio:y})
  .then(function(j){if(j.error)remoteStatus(j._status===409?t('remoteExpired'):j.error);
   setTimeout(remoteFrame,350);}).catch(function(){remoteStatus(t('offline'));});}
function toggleRemoteText(){var el=document.getElementById('remoteText');
 var show=el.type==='password';el.type=show?'text':'password';
 var b=document.getElementById('remoteShowBtn');if(b)b.textContent=show?t('hideText'):t('showText');
 el.focus();}
function remoteSendText(){var el=document.getElementById('remoteText');var text=el.value;
 if(!text)return;
 // Clear ONLY after the host confirms — a failed send keeps the typed
 // email/password/code so the owner does not retype it.
 api('/api/mirror/remote-login/input','POST',{profileId:remotePid,type:'text',text:text})
  .then(function(j){if(j.error||j.ok===false){remoteStatus(j._status===409?t('remoteExpired'):(j.error||t('remoteSendFailed')));return;}
   el.value='';el.type='password';
   var b=document.getElementById('remoteShowBtn');if(b)b.textContent=t('showText');
   remoteStatus('');setTimeout(remoteFrame,350);})
  .catch(function(){remoteStatus(t('remoteSendFailed'));});}
function remoteTextKey(e){if(e.key==='Enter'){e.preventDefault();remoteSendText();}}
function remoteKey(k){api('/api/mirror/remote-login/input','POST',{profileId:remotePid,type:'key',key:k})
 .then(function(j){if(j.error)remoteStatus(j._status===409?t('remoteExpired'):j.error);
  setTimeout(remoteFrame,350);}).catch(function(){remoteStatus(t('offline'));});}
function closeRemoteLogin(skipApi){var pid=remotePid;remotePid='';
 if(remoteTimer)clearInterval(remoteTimer);remoteTimer=null;
 document.getElementById('remotePane').classList.remove('open');
 var rt=document.getElementById('remoteText');rt.value='';rt.type='password';
 document.getElementById('remoteImg').removeAttribute('src');
 if(pid&&!skipApi)api('/api/mirror/remote-login/close','POST',{profileId:pid}).catch(function(){});}
setLang(lang);renderVoiceLang();if(S)start();
</script></body></html>`;
}

// v1.0.62 remote-login input validation + startup stagger plan.
// Pure helpers (unit-tested inert): coordinates are ratios clamped to
// 0..1, keys are an allowlist, text is capped and NEVER echoed back or
// logged by the server — it goes only into the host tile partition.
const REMOTE_KEYS = new Set(['Enter','Tab','Backspace','Escape','Space','Delete',
  'ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Home','End']);
function clampRatio(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  return Math.max(0, Math.min(1, n));
}
function validateRemoteInput(body) {
  if (!body || typeof body !== 'object') return null;
  if (body.type === 'click') {
    const x = clampRatio(body.xRatio), y = clampRatio(body.yRatio);
    if (x == null || y == null) return null;
    return { type: 'click', xRatio: x, yRatio: y };
  }
  if (body.type === 'text') {
    const text = String(body.text == null ? '' : body.text).slice(0, 500);
    if (!text) return null;
    return { type: 'text', text };
  }
  if (body.type === 'key') {
    if (!REMOTE_KEYS.has(String(body.key || ''))) return null;
    return { type: 'key', key: String(body.key) };
  }
  return null;
}
// v1.0.62 light startup: shown tiles load staggered (first at once,
// rest gapMs apart) instead of all at once (black/white/Not
// Responding on start/update-restart). Pure plan, main.js executes it.
function staggerPlan(ids, gapMs) {
  const gap = Math.max(0, Number(gapMs) || 1800);
  return (Array.isArray(ids) ? ids : []).map((id, i) => ({ id, delayMs: i * gap }));
}

// ---------------------------------------------------------------- mirror core
const COMMAND_TYPES = new Set(['message', 'comment', 'priority', 'always-allow', 'approve', 'tier', 'bulk-top-tier', 'always-allow-all']);
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O/1/I/L

function createMirror(actions, version, opts = {}) {
  const laptopId = String(opts.laptopId || actions.laptopId || ('laptop-' + crypto.randomBytes(4).toString('hex')));
  const pairingTtlMs = opts.pairingTtlMs ?? 10 * 60 * 1000;
  const sessionTtlMs = opts.sessionTtlMs ?? 30 * 24 * 3600 * 1000;
  const maxPairAttempts = opts.maxPairAttempts ?? 8;        // per IP …
  const pairWindowMs = opts.pairWindowMs ?? 10 * 60 * 1000; // … per window
  const sessions = new Map();     // sha256(token) -> {userId,laptopId,deviceName,createdAt,expiresAt}
  // v1.0.59: persist HASHED sessions in userData so an owner web login
  // (2h) and paired devices survive companion/app restart — no re-pair
  // after reload/restart. File holds sha256(token) only, never the raw
  // token, password or any Muse cookie. Expiry/revoke still apply.
  const sessionFile = opts.sessionFile ? String(opts.sessionFile) : null;
  // v1.0.77 login-generation fingerprint: host supplies a hash that
  // changes ONLY when the Muse Multi password/identity changes.
  // Sessions carry the generation they were minted under; auth()
  // invalidates any session from an older generation.
  function currentGeneration() {
    try {
      const g = typeof actions.loginGeneration === 'function'
        ? actions.loginGeneration() : null;
      return g ? String(g).slice(0, 128) : null;
    } catch { return null; }
  }
  function capSessions() {
    // v1.0.77 in-memory cap == persisted cap (50), expired first.
    engineLogic.pruneSessions(sessions, now(), engineLogic.MAX_SESSIONS);
  }
  function persistSessions() {
    capSessions();
    if (!sessionFile) return;
    try {
      const rows = [...sessions.entries()]
        .sort((a, b) => b[1].createdAt - a[1].createdAt)
        .slice(0, engineLogic.MAX_SESSIONS)
        .map(([hash, x]) => ({ hash, userId: x.userId, laptopId: x.laptopId,
          deviceName: x.deviceName, createdAt: x.createdAt, expiresAt: x.expiresAt,
          gen: x.gen || null }));
      fs.mkdirSync(path.dirname(sessionFile), { recursive: true });
      fs.writeFileSync(sessionFile + '.tmp', JSON.stringify({ v: 1, sessions: rows }, null, 2), { mode: 0o600 });
      fs.renameSync(sessionFile + '.tmp', sessionFile);
    } catch {}
  }
  (function restoreSessions() {
    if (!sessionFile) return;
    try {
      const rec = JSON.parse(fs.readFileSync(sessionFile, 'utf8'));
      const t = now();
      for (const r of (Array.isArray(rec && rec.sessions) ? rec.sessions : [])) {
        if (!r || !/^[0-9a-f]{64}$/.test(String(r.hash || ''))) continue;
        if (r.laptopId !== laptopId) continue;              // scoped to THIS laptop
        if (!(Number(r.expiresAt) > t)) continue;           // expired never revives
        sessions.set(r.hash, { userId: String(r.userId || 'owner').slice(0, 120),
          laptopId, deviceName: String(r.deviceName || 'device').slice(0, 80),
          createdAt: Number(r.createdAt) || t, expiresAt: Number(r.expiresAt),
          gen: r.gen ? String(r.gen).slice(0, 128) : null });
      }
      persistSessions(); // prune expired/foreign rows from disk too
    } catch {}
  })();
  const commands = new Map();     // id -> {id,type,accountId,status,result,at,promise}
  const pairAttempts = new Map(); // ip -> [timestamps]
  // v1.0.48 inventory/open leases: listing wakes zero views; opening
  // wakes ONE shared host view per account (refcounted across clients);
  // bounded active-view budget; last close draft-safe-sleeps via host.
  const activeViewBudget = Math.max(1, Math.min(10, Number(opts.activeViewBudget) || 5)); // v1.0.77 shown5 leases
  const leases = new Map(); // profileId -> Set<sessionHash> (reserved synchronously, before any await)
  const leaseSeenAt = new Map(); // profileId -> Map<sessionHash, ms>
  const leaseTtlMs = opts.leaseTtlMs ?? 5 * 60 * 1000;
  function touchLease(pid, hash) {
    if (!hash) return;
    if (!leaseSeenAt.has(pid)) leaseSeenAt.set(pid, new Map());
    leaseSeenAt.get(pid).set(hash, now());
  }
  function touchAllLeases(hash) {
    for (const [pid, set] of leases) if (set.has(hash)) touchLease(pid, hash);
  }
  // Independent sweep: expiry must happen even if nobody polls again.
  const leaseSweepTimer = setInterval(() => { try { expireStaleLeases(); } catch {} },
    Math.max(50, Math.min(60000, leaseTtlMs)));
  if (leaseSweepTimer.unref) leaseSweepTimer.unref();
  function expireStaleLeases() {
    const t = now();
    for (const [pid, set] of [...leases]) {
      const seen = leaseSeenAt.get(pid);
      for (const hash of [...set]) {
        if (t - ((seen && seen.get(hash)) || 0) > leaseTtlMs) {
          set.delete(hash); if (seen) seen.delete(hash);
        }
      }
      if (!set.size) {
        leases.delete(pid); leaseSeenAt.delete(pid);
        const acc = findShared(pid);
        if (testMode) simulatedLive.delete(pid);
        else if (acc && typeof actions.closeAccount === 'function') {
          Promise.resolve(actions.closeAccount(acc.id)).catch(() => {});
        }
      }
    }
  }
  const pendingOpens = new Map(); // profileId -> Promise<boolean> in-flight wake (shared)
  // v1.0.62 remote interactive login: ONE session per account, owner
  // session only, 10-min auto-close. Screenshots go only to that
  // authenticated session; typed credentials go only into the host
  // tile — never logged, stored or echoed here.
  const remoteSessions = new Map(); // profileId -> {sessHash,expiresAt,timer,wasLeased,lastFrameAt,inputAt:[]}
  const remoteLoginTtlMs = opts.remoteLoginTtlMs ?? 10 * 60 * 1000;
  const simulatedLive = new Set(); // testMode only
  let pairing = null;             // {hash, expiresAt} — code itself never stored
  const testMode = !!(opts.testMode || actions.testMode);
  // v1.0.30 TEST mode: isolated inert sample profiles. Real accounts,
  // cookies and tiles are never read or touched in this mode.
  // v1.0.34: sampleCount (1..100) for preview/benchmark; fixture threads
  // are clearly TEST data, never presented as real Muse history.
  const sampleCount = Math.max(1, Math.min(100, Number(opts.sampleCount) || 3));
  const sampleBase = now();
  const sampleThreads = {};
  const sample = {
    accounts: Array.from({ length: sampleCount }, (_, k) => {
      const i = k + 1;
      sampleThreads['sample-' + i] = [
        { from: 'them', text: 'Sample fixture message for Sample ' + i + ' (TEST)', at: sampleBase - i * 3600000 },
        { from: 'me', text: 'Fixture reply (TEST)', at: sampleBase - i * 3600000 + 60000 },
      ];
      return { id: 9000 + i, profileId: 'sample-' + i, name: 'Sample ' + i + ' (TEST)',
        color: ['#c96f4a','#22c55e','#f59e0b','#0ea5e9','#ec4899'][k % 5],
        tier: i === 1 ? 'auto' : (i === 2 ? 'active' : 'low'),
        preview: 'Sample fixture message for Sample ' + i + ' (TEST)',
        previewAt: sampleBase - i * 3600000, unread: i % 3, historyConnected: true };
    }),
    alwaysAllow: [9001], needsAllow: sampleCount >= 2 ? [9002] : [],
    priorityOrder: Array.from({ length: sampleCount }, (_, k) => 9001 + k),
  };

  function newPairingCode() {
    let raw = '';
    for (let i = 0; i < 8; i++) raw += CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)];
    pairing = { hash: sha256(raw), expiresAt: now() + pairingTtlMs };
    const shown = raw.slice(0, 4) + '-' + raw.slice(4);
    // Desktop hook: main.js should show this in Settings → Companion.
    try { if (typeof actions.onPairingCode === 'function') actions.onPairingCode(shown, pairing.expiresAt); } catch {}
    return shown;
  }
  let currentCode = newPairingCode();

  function expectedUserId() {
    if (testMode) return 'test';
    // Desktop hook: actions.identity() -> {userId} or actions.userId.
    try {
      const idn = typeof actions.identity === 'function' ? actions.identity() : null;
      const uid = (idn && idn.userId) || actions.userId || null;
      return uid ? String(uid).trim().toLowerCase() : null;
    } catch { return null; }
  }

  const loginAttempts = new Map();
  async function login(body, ip) {
    const t = now();
    const pw = String((body && body.password) || '');
    // v1.0.76: an empty password is a form error, not a guess — it
    // must never burn the rate-limit budget (owner lockout).
    if (!pw) return { status: 400, body: { error: 'password required' } };
    const list = (loginAttempts.get(ip) || []).filter(x => t - x < pairWindowMs);
    if (list.length >= maxPairAttempts) return { status: 429, body: { error: 'too many attempts — wait and try again' } };
    list.push(t); loginAttempts.set(ip, list);
    let ok = false;
    if (testMode) ok = pw === 'test-password';
    else if (typeof actions.verifyLoginPassword === 'function') {
      try { ok = !!(await actions.verifyLoginPassword(pw)); } catch { ok = false; }
    }
    if (!ok) return { status: 401, body: { error: 'wrong Muse Multi password' } };
    loginAttempts.delete(ip);
    const token = crypto.randomBytes(32).toString('hex');
    const ttl = opts.loginSessionTtlMs ?? 2 * 60 * 60 * 1000; // short: re-ask next visit
    const sess = { userId: expectedUserId() || 'owner', laptopId, deviceName: 'web-login', createdAt: t, expiresAt: t + ttl, gen: currentGeneration() };
    sessions.set(sha256(token), sess); persistSessions();
    return { status: 200, body: { sessionToken: token, laptopId, userId: sess.userId, expiresAt: sess.expiresAt, testMode } };
  }
  function pair(body, ip) {
    const t = now();
    const list = (pairAttempts.get(ip) || []).filter(x => t - x < pairWindowMs);
    if (list.length >= maxPairAttempts) return { status: 429, body: { error: 'too many pairing attempts — wait and try again' } };
    list.push(t); pairAttempts.set(ip, list);
    const userId = String((body && body.userId) || '').trim();
    const code = String((body && body.code) || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
    if (!userId || !code) return { status: 400, body: { error: 'Muse Multi ID and pairing code are required' } };
    const expected = expectedUserId();
    if (expected && userId.toLowerCase() !== expected) return { status: 401, body: { error: 'that Muse Multi ID does not match this laptop' } };
    if (!pairing || t > pairing.expiresAt) { currentCode = newPairingCode(); return { status: 401, body: { error: 'pairing code expired — use the new code shown on the laptop' } }; }
    if (!crypto.timingSafeEqual(Buffer.from(sha256(code)), Buffer.from(pairing.hash))) {
      return { status: 401, body: { error: 'wrong pairing code' } };
    }
    pairing = null;                 // one-time: consumed
    currentCode = newPairingCode(); // fresh code for the next device
    const token = crypto.randomBytes(32).toString('hex');
    const sess = { userId, laptopId, deviceName: String((body && body.deviceName) || '').slice(0, 80), createdAt: t, expiresAt: t + sessionTtlMs, gen: currentGeneration() };
    sessions.set(sha256(token), sess); persistSessions(); // only the hash is kept
    const ack = { ackId: 'ack-' + crypto.randomBytes(6).toString('hex'), hostAckAt: t, testMode };
    try { if (typeof actions.onPaired === 'function') actions.onPaired({ deviceName: sess.deviceName, userId, ...ack }); } catch {}
    return { status: 200, body: { sessionToken: token, laptopId, userId, expiresAt: sess.expiresAt, ...ack } };
  }

  function auth(req) {
    const raw = String(req.headers['x-mirror-session'] || (req.headers.authorization || '').replace(/^Bearer\s+/i, '') || '');
    if (!raw) return null;
    // v1.0.76: identity comes from the PRESENTED credential (header or
    // Bearer alike). Callers must use sess.sessHash — recomputing from
    // x-mirror-session alone gave every Bearer client sha256(''),
    // leaking remote-login frames/input across devices and making
    // revoke a no-op for them.
    const sessHash = sha256(raw);
    const sess = sessions.get(sessHash);
    if (!sess || sess.laptopId !== laptopId) return null; // scoped to THIS laptop
    if (now() > sess.expiresAt) { sessions.delete(sessHash); persistSessions(); return null; }
    // v1.0.77 password/identity change invalidates old sessions.
    const gen = currentGeneration();
    if (gen && sess.gen && sess.gen !== gen) {
      sessions.delete(sessHash); persistSessions(); return null;
    }
    if (gen && !sess.gen) { sess.gen = gen; persistSessions(); } // legacy adopt once
    return { ...sess, sessHash };
  }

  function sanitizedState(sess) {
    // v1.0.76 lease TTL: a state poll refreshes this client's leases;
    // leases nobody polls for leaseTtlMs expire and sleep (a phone
    // that died without close must not pin views live forever).
    if (sess && sess.sessHash) touchAllLeases(sess.sessHash);
    expireStaleLeases();
    const s = testMode ? sample : (actions.getState() || {});
    const aa = new Set(s.alwaysAllow || []);
    const need = new Set(s.needsAllow || []);
    const order = Array.isArray(s.priorityOrder) ? s.priorityOrder : [];
    // v1.0.52: Accounts grid shows ALL saved accounts.
    // v1.0.56 owner rule: history/preview/unread load for ALL accounts
    // in this password-gated owner UI — the old per-profile share gate
    // (10 of 11 OFF from an MD 02-only test) no longer blocks anyone,
    // whatever mirrorShare value an older host state still carries.
    const accounts = (s.accounts || []).map(a => {
      const shared = true;
      const profileId = String(a.profileId || ('muse-' + a.id));
      return {
        id: a.id, profileId, threadId: String(a.threadId || (profileId + ':main')),
        name: String(a.name || ('Muse ' + a.id)), color: safeColor(a.color),
        alwaysAllow: aa.has(a.id), needsAllow: need.has(a.id), needsLogin: (!!a.needsLogin || a.historyReason === 'needs-login' || a.historyReason === 'logged-out') && !a.historyConnected, mirrorShare: shared,
        tier: ['auto', 'active', 'low'].includes(a.tier) ? a.tier : (aa.has(a.id) ? 'auto' : 'active'),
        priority: order.indexOf(a.id) >= 0 ? order.indexOf(a.id) : 999,
        // Chat preview/time/unread: null when the desktop has no real chat
        // integration for this account — never faked. historyConnected
        // stays false until tile history is actually wired (flagged in UI).
        // v1.0.39: unavailable is not empty — preview/unread null when
        // not loaded, except a previously-known preview kept + stale.
        preview: shared && (a.historyConnected || a.previewStale) && a.preview != null ? String(a.preview).slice(0, 160) : null,
        previewAt: shared && (a.historyConnected || a.previewStale) && a.previewAt != null ? Number(a.previewAt) : null,
        unread: shared && a.historyConnected && a.unread != null ? Number(a.unread) : null,
        historyConnected: shared && !!a.historyConnected,
        historyReason: a.historyConnected ? null
          : (typeof a.historyReason === 'string' && a.historyReason !== 'not-shared'
            ? a.historyReason.slice(0, 40) : 'history-not-loaded'),
        previewStale: shared && !!a.previewStale,
        // v1.0.66 counts-only history diagnostics (no text/names/URLs);
        // v1.0.67 strict allowlists (strategy/count keys/guard reason)
        // + shown in web Controls so the owner/agent can read WHY an
        // account has no history without API/log access.
        historyDiag: a.historyDiag && typeof a.historyDiag === 'object' ? {
          strategy: ['data-role','semantic-article','class-bubble','aria-message','prose','repeated-siblings','text-blocks','none']
            .includes(a.historyDiag.strategy) ? a.historyDiag.strategy : 'none',
          counts: Object.fromEntries(['data-role','semantic-article','class-bubble','aria-message','prose','repeated-siblings','text-blocks']
            .map(k => [k, Math.max(0, Math.min(99999, Number((a.historyDiag.counts || {})[k]) || 0))])),
          blocks: Math.max(0, Math.min(99999, Number(a.historyDiag.blocks) || 0)),
          composer: !!a.historyDiag.composer, container: !!a.historyDiag.container,
          path: ['/', '/chat', '/login', '/settings', '/other', ''].includes(a.historyDiag.path) ? a.historyDiag.path : '/other',
          needsLogin: !!a.historyDiag.needsLogin,
          signInButtons: Math.max(0, Math.min(99, Number(a.historyDiag.signInButtons) || 0)),
          extracted: Math.max(0, Math.min(99999, Number(a.historyDiag.extracted) || 0)),
          assistant: Math.max(0, Math.min(99999, Number(a.historyDiag.assistant) || 0)),
          axUsed: !!a.historyDiag.axUsed,
          recentGuard: ['home-new-chat','needs-login','assistant-present','conversation-visible','conversation-open','user-thread','tile-visible','busy','other-surface','other-zero-blocks','background-no-fallback','recent-negative-cache','foreground-home','foreground-other']
            .includes(a.historyDiag.recentGuard) ? a.historyDiag.recentGuard : null,
          // v1.0.69 counts-only recent-open diag, strict allowlists
          recentAttempt: a.historyDiag.recentAttempt && typeof a.historyDiag.recentAttempt === 'object' ? {
            links: Math.max(0, Math.min(999, Number(a.historyDiag.recentAttempt.links) || 0)),
            method: ['none','nav','click','sidebar+nav','sidebar+click','menu+nav','menu+click','more+nav','more+click','route+nav','route+click','route','search+nav','search+click','chat+nav','chat+click','key+nav','key+click']
              .includes(a.historyDiag.recentAttempt.method) ? a.historyDiag.recentAttempt.method : 'none',
            navButtons: Math.max(0, Math.min(999, Number(a.historyDiag.recentAttempt.navButtons) || 0)),
            navLabels: (Array.isArray(a.historyDiag.recentAttempt.navLabels) ? a.historyDiag.recentAttempt.navLabels : [])
              .map(v => String(v || '').toLowerCase()).filter(v => ['chat','chats','feed','ideas','goals','library','more','menu','activity','history','search','new chat','approvals','side chats','recent','conversations','home','settings','profile','hamburger'].includes(v)).slice(0, 20),
            routesTried: Math.max(0, Math.min(99, Number(a.historyDiag.recentAttempt.routesTried) || 0)),
            routeHit: ['/chats','/chat','/history','/activity','/conversations','/threads','/side-chats'].includes(a.historyDiag.recentAttempt.routeHit) ? a.historyDiag.recentAttempt.routeHit : null,
            navVisible: Math.max(0, Math.min(999, Number(a.historyDiag.recentAttempt.navVisible) || 0)),
            domTotal: Math.max(0, Math.min(999999, Number(a.historyDiag.recentAttempt.domTotal) || 0)),
            domButtons: Math.max(0, Math.min(9999, Number(a.historyDiag.recentAttempt.domButtons) || 0)),
            domAnchors: Math.max(0, Math.min(9999, Number(a.historyDiag.recentAttempt.domAnchors) || 0)),
            domFrames: Math.max(0, Math.min(999, Number(a.historyDiag.recentAttempt.domFrames) || 0)),
            domShadow: Math.max(0, Math.min(9999, Number(a.historyDiag.recentAttempt.domShadow) || 0)),
            bodyTextLen: Math.max(0, Math.min(9999999, Number(a.historyDiag.recentAttempt.bodyTextLen) || 0)),
            readyState: ['loading','interactive','complete',''].includes(a.historyDiag.recentAttempt.readyState) ? a.historyDiag.recentAttempt.readyState : '',
            hostClass: ['muse','muse-sub','other','blank'].includes(a.historyDiag.recentAttempt.hostClass) ? a.historyDiag.recentAttempt.hostClass : 'other',
            clickLog: (Array.isArray(a.historyDiag.recentAttempt.clickLog) ? a.historyDiag.recentAttempt.clickLog : [])
              .map(v => String(v || ''))
              .filter(v => /^(search|chat|more|activity|hamburger|sidebar|home|activate|key|focus|body|reload):(found|missing|clicked|dom|ok|fail|ctrlk|ctrlshiftk|esc|links\d{1,3}|dom\d{1,6}|ov\d{1,3}|\d{1,7})$/.test(v)).slice(0, 32),
            searchOverlay: (() => { const o=(a.historyDiag.recentAttempt.searchOverlay&&typeof a.historyDiag.recentAttempt.searchOverlay==='object')?a.historyDiag.recentAttempt.searchOverlay:{};
              const n=v=>Math.max(0,Math.min(9999,Number(v)||0));
              return {containers:n(o.containers),inputs:n(o.inputs),options:n(o.options),links:n(o.links),buttons:n(o.buttons),items:n(o.items),visible:n(o.visible)}; })(),
          } : null,
          recentResult: a.historyDiag.recentResult && typeof a.historyDiag.recentResult === 'object' ? {
            result: ['navigated','still-home','no-links','error']
              .includes(a.historyDiag.recentResult.result) ? a.historyDiag.recentResult.result : 'error',
            finalPath: ['/', '/chat', '/login', '/settings', '/other', '']
              .includes(a.historyDiag.recentResult.finalPath) ? a.historyDiag.recentResult.finalPath : '/other',
          } : null,
          // v1.0.78 reason class + tile-reload token (allowlisted)
          reason: ['tile-asleep','logged-out','needs-login','history-not-loaded','extraction-empty','tile-failed']
            .includes(a.historyDiag.reason) ? a.historyDiag.reason : null,
          reload: ['none','ok','fail','cooldown','visible','busy','login','background']
            .includes(a.historyDiag.reload) ? a.historyDiag.reload : 'none',
        } : null,
        viewStatus: leases.has(profileId) ? 'live'
          : (['live','sleeping','offline','failed'].includes(a.viewStatus) ? a.viewStatus : 'sleeping'),
        openClients: leases.has(profileId) ? leases.get(profileId).size : 0,
      };
    }).sort((x, y) => x.priority - y.priority);
    const body = {
      laptopId, userId: sess.userId, version: version || s.version || null, testMode,
      autoApprovePaused: !!s.autoApprovePaused,
      engine: s.engine && typeof s.engine === 'object' ? {
        live: Number(s.engine.live) || 0, sleeping: Number(s.engine.sleeping) || 0,
        saved: Number(s.engine.saved) || accounts.length,
        activeViewBudget, leasedViews: leases.size,
        lowTierHours: [1, 3, 5, 10, 24].includes(s.engine.lowTierHours) ? s.engine.lowTierHours : 3,
      } : { live: leases.size, sleeping: Math.max(0, accounts.length - leases.size), saved: accounts.length, lowTierHours: 3, activeViewBudget, leasedViews: leases.size },
      // v1.0.53 plain host update status (whitelisted fields only).
      update: s.update && typeof s.update === 'object' ? {
        status: ['idle','checking','available','downloading','ready','countdown','applying','up-to-date','no-release','error','install-failed','install-blocked'].includes(s.update.status) ? s.update.status : 'idle',
        version: s.update.version ? String(s.update.version).slice(0, 20) : null,
        message: s.update.message ? String(s.update.message).slice(0, 160) : '',
        lastCheckedAt: s.update.lastCheckedAt ? String(s.update.lastCheckedAt).slice(0, 40) : null,
        autoDownload: s.update.autoDownload !== false,
        autoInstall: s.update.autoInstall !== false,
      } : null,
      accounts, pendingApprovals: accounts.filter(a => a.needsAllow).map(a => a.id),
      // v1.0.77 only THIS session's command results (another device's
      // results/messages never leak into this state).
      recentResults: [...commands.values()]
        .filter(c => sess && c.sessHash === sess.sessHash).slice(-20)
        .map(c => ({ id: c.id, receiptId: c.receiptId, hostAckAt: c.hostAckAt, type: c.type, accountId: c.accountId, profileId: c.profileId, status: c.status, result: c.result, at: c.at })),
    };
    // Idle-poll economy: client echoes stateHash; unchanged state returns
    // a tiny notModified body instead of the full account list.
    body.stateHash = sha256(JSON.stringify(body)).slice(0, 16);
    body.serverTime = now();
    return body;
  }

  const SEND_REASONS = new Set(['tile-asleep', 'tile-not-loaded', 'tile-failed',
    'no-composer', 'logged-out', 'fill-not-registered', 'no-send-button',
    'send-not-confirmed']);
  function normalizeSendResult(r, isSend) {
    if (r && typeof r === 'object') {
      const ok = !!r.ok;
      return { ok, sent: ok && isSend ? r.sent !== false : !!r.sent,
        filled: !!r.filled || ok,
        reason: ok ? null : (SEND_REASONS.has(r.reason) ? r.reason : 'send-not-confirmed') };
    }
    const ok = !!r; // legacy boolean host
    return { ok, sent: ok && isSend, filled: ok, reason: ok ? null : 'send-not-confirmed' };
  }
  async function execute(cmd) {
    const id = cmd.accountId, p = cmd.payload || {};
    if (testMode) { // inert fixtures only
      if (cmd.type === 'approve') { sample.needsAllow = sample.needsAllow.filter(x => x !== id); return { ok: true, test: true }; }
      if (cmd.type === 'always-allow') { sample.alwaysAllow = p.value ? [...new Set([...sample.alwaysAllow, id])] : sample.alwaysAllow.filter(x => x !== id); return { ok: true, value: !!p.value, test: true }; }
      if (cmd.type === 'tier') { const acc = sample.accounts.find(a => a.id === id); if (acc && ['auto','active','low'].includes(p.tier)) { acc.tier = p.tier; sample.alwaysAllow = p.tier === 'auto' ? [...new Set([...sample.alwaysAllow, id])] : sample.alwaysAllow.filter(x => x !== id); } return { ok: true, tier: p.tier, test: true }; }
      if (cmd.type === 'always-allow-all') { const v = !!p.value;
        sample.alwaysAllow = v ? sample.accounts.map(a => a.id) : [];
        sample.accounts.forEach(a => { a.tier = v ? 'auto' : (a.tier === 'auto' ? 'active' : a.tier); });
        return { ok: true, value: v, total: sample.accounts.length, test: true }; }
      if (cmd.type === 'bulk-top-tier') { const n = Math.max(1, Math.min(20, Number(p.n) || 10)); sample.priorityOrder.forEach((aid, idx) => { const acc = sample.accounts.find(a => a.id === aid); if (acc) acc.tier = idx < n ? 'auto' : (acc.tier === 'auto' ? 'active' : acc.tier); }); sample.alwaysAllow = sample.priorityOrder.slice(0, n); return { ok: true, top: n, test: true }; }
      if (cmd.type === 'priority') { const i = sample.priorityOrder.indexOf(id); const to = p.direction === 'up' ? i-1 : i+1; if (to >= 0 && to < sample.priorityOrder.length) sample.priorityOrder.splice(to,0,sample.priorityOrder.splice(i,1)[0]); return { ok: true, test: true }; }
      const pid = 'sample-' + (id - 9000);
      const text = String(p.text || '').slice(0, 8000);
      if (text && sampleThreads[pid]) {
        sampleThreads[pid].push({ from: 'me', text, at: now() });
        const acc = sample.accounts.find(a => a.id === id);
        if (acc) { acc.preview = text.slice(0, 160); acc.previewAt = now(); acc.unread = 0; }
      }
      return { ok: true, test: true, sent: cmd.type === 'message', filled: true };
    }
    switch (cmd.type) {
      case 'approve': return { ok: !!(await actions.allow(id)) };
      case 'always-allow': actions.alwaysAllow(id, !!p.value); return { ok: true, value: !!p.value };
      case 'tier':
        if (typeof actions.tier !== 'function') return { ok: false, error: 'tier hook not wired in desktop yet' };
        return { ok: !!(await actions.tier(id, p)), tier: p.tier };
      case 'always-allow-all':
        if (typeof actions.alwaysAllowAll !== 'function') return { ok: false, error: 'all auto-approve hook not wired in desktop yet' };
        { const r = await actions.alwaysAllowAll(!!p.value);
          return { ok: true, value: !!p.value, ...(r && typeof r === 'object' ? r : {}) }; }
      case 'bulk-top-tier':
        if (typeof actions.bulkTopTier !== 'function') return { ok: false, error: 'bulk tier hook not wired in desktop yet' };
        return { ok: true, ...(await actions.bulkTopTier(Number(p.n) || 10)) };
      case 'priority':
        if (typeof actions.priority !== 'function') return { ok: false, error: 'priority hook not wired in desktop yet' };
        return { ok: !!(await actions.priority(id, p)) };
      case 'message': {
        // v1.0.56: host returns { ok, sent, filled, reason }; plain
        // reason code passes through (whitelisted) so the UI can show
        // WHY a send failed instead of a bare '! failed', with Retry.
        const r = typeof actions.message === 'function'
          ? await actions.message(id, String(p.text || ''))
          : await actions.comment(id, String(p.text || ''));
        return normalizeSendResult(r, typeof actions.message === 'function');
      }
      case 'comment': return normalizeSendResult(
        await actions.comment(id, String(p.text || '')), false);
      default: return { ok: false, error: 'unknown command type' };
    }
  }

  async function command(body, sess, sessHash) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) return { status: 400, body: { error: 'JSON object body required' } };
    if (sessHash) touchAllLeases(sessHash);
    const id = String(body.id || '');
    if (!/^[A-Za-z0-9-]{8,80}$/.test(id)) return { status: 400, body: { error: 'command id (idempotency key) required' } };
    if (!COMMAND_TYPES.has(body.type)) return { status: 400, body: { error: 'unknown command type' } };
    const accountId = Number(body.accountId);
    if (!((testMode ? sample : actions.getState()).accounts || []).some(a => a.id === accountId)) {
      return { status: 400, body: { error: 'unknown accountId for this laptop' } };
    }
    const payload = (body.payload && typeof body.payload === 'object') ? { ...body.payload } : {};
    for (const k of Object.keys(payload)) if (/cookie|token|password|session|auth/i.test(k)) delete payload[k];
    if (payload.text != null) payload.text = String(payload.text).slice(0, 8000);

    // v1.0.77 dedupe scoped session+type+account+id: the same id from
    // another session/type/account is a different command.
    const dedupeKey = engineLogic.commandDedupeKey(sessHash, body.type, accountId, id);
    const prev = commands.get(dedupeKey);
    if (prev) { // dedupe: replay (incl. after reconnect) never re-executes
      if (prev.promise) await prev.promise;
      return { status: 200, body: { id, receiptId: prev.receiptId, hostAckAt: prev.hostAckAt, status: prev.status, result: prev.result, deduped: true } };
    }
    const rec = { id, receiptId: 'rcpt-' + crypto.randomBytes(6).toString('hex'), hostAckAt: now(), type: body.type, accountId, profileId: testMode ? 'sample-' + (accountId - 9000) : 'muse-' + accountId, status: 'running', result: null, at: now(), userId: sess.userId, sessHash: sessHash || null };
    commands.set(dedupeKey, rec);
    if (commands.size > 500) commands.delete(commands.keys().next().value);
    rec.promise = (async () => {
      // v1.0.50 use-through-host: message/comment/approve run on the ONE
      // shared leased view. A client that has not opened the chat takes
      // a transient lease (budget-enforced, shared wake) for the command
      // only — no budget bypass, no second view, sleeps after if last.
      let transientPid = null;
      try {
        if (['message','comment','approve'].includes(body.type) && sessHash) {
          const pid = testMode ? 'sample-' + (accountId - 9000) : 'muse-' + accountId;
          if (!(leases.get(pid) && leases.get(pid).has(sessHash))) {
            const o = await openAccount(sess, pid, sessHash);
            if (o.status !== 200) throw new Error(o.body.error || 'host could not open this account');
            transientPid = pid;
          }
        }
        rec.result = await execute({ type: body.type, accountId, payload }); rec.status = rec.result && rec.result.ok ? 'done' : 'error'; }
      catch (e) { rec.result = { ok: false, error: String(e && e.message || e) }; rec.status = 'error'; }
      finally { if (transientPid) { try { await closeAccount(sess, transientPid, sessHash); } catch {} } }
      rec.at = now();
    })();
    await rec.promise;
    return { status: 200, body: { id, receiptId: rec.receiptId, hostAckAt: rec.hostAckAt, status: rec.status, result: rec.result, deduped: false } };
  }

  async function addAccount(sess, body) {
    const count = Math.max(1, Math.min(10, Number(body && body.count) || 1));
    const name = String((body && body.name) || '').trim().slice(0, 40);
    const added = [];
    for (let i = 0; i < count; i++) {
      let acc = null;
      if (testMode) {
        // v1.0.76: test mode obeys the same 100-profile cap.
        if (sample.accounts.length >= 100) acc = null;
        else {
          const n = sample.accounts.length + 1;
          acc = { id: 9000 + n, profileId: 'sample-' + n,
            name: (count === 1 && name) || ('Sample ' + n + ' (TEST)'),
            nameSource: count === 1 && name ? 'manual' : null, needsLogin: true };
          sample.accounts.push({ ...acc, color: '#c96f4a', tier: 'low', preview: null, previewAt: null, unread: null, historyConnected: false });
          sample.priorityOrder.push(acc.id);
        }
      } else {
        if (typeof actions.addAccount !== 'function') return { status: 501, body: { error: 'add-account not wired in desktop yet' } };
        acc = await actions.addAccount(count > 1 ? '' : name);
      }
      if (!acc) {
        // v1.0.76 partial add: accounts already created are real —
        // report added + full together, never a bare 409 that hides
        // them. 409 only when nothing was added at all.
        const full = true;
        const error = 'account list is full (100 saved profiles) or host refused';
        return added.length
          ? { status: 200, body: { ok: true, added, full, needsLogin: true, error } }
          : { status: 409, body: { error, added, full } };
      }
      added.push({ id: acc.id, profileId: String(acc.profileId || ('muse-' + acc.id)),
        name: String(acc.name || ('Muse ' + acc.id)), needsLogin: true,
        guide: 'Tap Login here on its card to sign in from this browser — the login stays on your computer.' });
    }
    return { status: 200, body: { ok: true, added, full: false, needsLogin: true } };
  }
  function sanitizeThreadMessages(raw) {
    return dedupeMessages((Array.isArray(raw) ? raw : []).slice(-50)
      .filter(m => m && (m.role === 'user' || m.role === 'assistant' || m.from === 'me' || m.from === 'them'))
      .map(m => {
        const role = m.role === 'user' || m.from === 'me' ? 'user' : 'assistant';
        const at = Number.isFinite(Number(m.at)) && Number(m.at) > 0 ? Number(m.at) : null;
        return { from: role === 'user' ? 'me' : 'them', role,
          text: String(m.text || '').slice(0, 4000),
          at, atLabel: at ? null : validTimeLabel(m.atLabel) };
      }).filter(m => m.text && !validTimeLabel(m.text)));
  }
  async function thread(sess, profileId, sessHash) {
    if (sessHash) touchAllLeases(sessHash);
    const pid = String(profileId || '');
    const s = testMode ? sample : (actions.getState() || {});
    const acc = (s.accounts || []).find(a => String(a.profileId || ('muse-' + a.id)) === pid);
    // v1.0.56: no share gate — thread history loads for every account.
    if (!acc) return { status: 404, body: { error: 'unknown profileId for this laptop' } };
    if (testMode) return { status: 200, body: { profileId: pid, threadId: pid + ':main',
      historyConnected: true, historyReason: null, testMode: true,
      syncedAt: now(), messages: (sampleThreads[pid] || []).map(m => ({ ...m, role: m.from === 'me' ? 'user' : 'assistant' })) } };
    // v1.0.35 real history: the desktop extracts whitelisted messages from
    // the tile DOM on this laptop. Re-sanitise here (cap 50, roles only)
    // and pass the plain unavailable reason through — never fake messages.
    if (typeof actions.thread === 'function') {
      // v1.0.50: thread fetch uses the shared leased view; transient
      // lease when this client has not opened the chat (budget counts).
      let transient = false;
      if (sessHash && !(leases.get(pid) && leases.get(pid).has(sessHash))) {
        const o = await openAccount(sess, pid, sessHash);
        if (o.status !== 200) {
          // v1.0.64: budget-full / wake-failed must not blank a known
          // chat — serve the host's stored thread stale, no wake.
          if (typeof actions.threadCached === 'function') {
            const cached = (await actions.threadCached(acc.id)) || {};
            const cachedNeedsLogin = !!cached.needsLogin
              || cached.historyReason === 'needs-login' || cached.historyReason === 'logged-out';
            const cachedMessages = cachedNeedsLogin ? []
              : sanitizeThreadMessages(cached.messages);
            if (cachedMessages.length || cachedNeedsLogin) {
              return { status: 200, body: { profileId: pid, needsLogin: cachedNeedsLogin,
                threadId: String(acc.threadId || (pid + ':main')),
                historyConnected: false,
                historyReason: cachedNeedsLogin ? 'needs-login' : 'tile-asleep',
                stale: cachedMessages.length > 0,
                syncedAt: Number(cached.syncedAt) || now(), serverTime: now(),
                testMode: false, messages: cachedMessages } };
            }
          }
          return { status: o.status, body: { error: o.body.error, profileId: pid,
            historyConnected: false, historyReason: 'tile-asleep', testMode: false, messages: [] } };
        }
        transient = true;
      }
      let th;
      try { th = (await actions.thread(acc.id)) || {}; }
      finally { if (transient) { try { await closeAccount(sess, pid, sessHash); } catch {} } }
      const messages = sanitizeThreadMessages(th.messages);
      const connected = !!th.historyConnected;
      const needsLogin = !!th.needsLogin || th.historyReason === 'needs-login' || th.historyReason === 'logged-out';
      return { status: 200, body: { profileId: pid, needsLogin,
        threadId: String(acc.threadId || (pid + ':main')),
        historyConnected: connected,
        historyReason: connected ? null
          : (typeof th.historyReason === 'string' && th.historyReason !== 'not-shared'
            ? th.historyReason.slice(0, 40) : 'history-not-loaded'),
        // v1.0.64: stored messages served stale while sleeping /
        // syncing / not-loaded (only needs-login hides them) — a
        // known chat never blanks to 'No messages yet'.
        stale: !connected && !needsLogin && messages.length > 0,
        syncedAt: Number(th.syncedAt) || now(), serverTime: now(),
        testMode: false, messages: needsLogin ? [] : messages } };
    }
    return { status: 200, body: { profileId: pid, threadId: String(acc.threadId || (pid + ':main')),
      historyConnected: false, historyReason: 'history-not-loaded', testMode: false, messages: [],
      note: 'chat history not connected yet' } };
  }

  // Explicit mark-seen (opening a conversation): host ack clears unread.
  async function markSeen(sess, profileId) {
    const pid = String(profileId || '');
    const s = testMode ? sample : (actions.getState() || {});
    const acc = (s.accounts || []).find(a => String(a.profileId || ('muse-' + a.id)) === pid);
    if (!acc) return { status: 404, body: { error: 'unknown profileId for this laptop' } };
    let unread = testMode ? 0 : null; // unavailable seen-ack must not claim 0
    if (testMode) { acc.unread = 0; }
    else if (typeof actions.markSeen === 'function') {
      const r = (await actions.markSeen(acc.id)) || {};
      unread = r.unread != null && Number.isFinite(Number(r.unread)) ? Number(r.unread) : null;
    }
    return { status: 200, body: { ok: true, profileId: pid, unread,
      receiptId: 'rcpt-' + crypto.randomBytes(6).toString('hex'), hostAckAt: now() } };
  }

  function findShared(profileId) {
    const s = testMode ? sample : (actions.getState() || {});
    return (s.accounts || []).find(a => String(a.profileId || ('muse-' + a.id)) === String(profileId || '')) || null;
  }
  // Inventory: same list every paired client, ZERO wake (no refresh,
  // no extraction, no open hook) — saved vs live counts separate.
  function inventory(sess) {
    const st = sanitizedState(sess);
    return { status: 200, body: { laptopId, testMode, saved: st.accounts.length,
      live: st.accounts.filter(a => a.viewStatus === 'live').length,
      sleeping: st.accounts.filter(a => a.viewStatus === 'sleeping').length,
      activeViewBudget, accounts: st.accounts, serverTime: now() } };
  }
  async function openAccount(sess, profileId, sessHash) {
    expireStaleLeases();
    const acc = findShared(profileId);
    if (!acc) return { status: 404, body: { error: 'unknown profileId for this laptop' } };
    const pid = String(acc.profileId || ('muse-' + acc.id));
    // v1.0.49 atomic lease: reserve + refcount SYNCHRONOUSLY before any
    // await, so truly simultaneous opens share one wake and both count.
    // (v1.0.48 awaited the wake before recording the lease: two wakes,
    // openClients 1/1.) Budget likewise counts reservations.
    let set = leases.get(pid);
    const shared = !!set && [...set].some(h => h !== sessHash);
    if (!set) {
      if (leases.size >= activeViewBudget) {
        return { status: 429, body: { error: 'active-view budget full (' + activeViewBudget + ' live) — close another account first',
          activeViewBudget, leasedViews: leases.size, viewStatus: 'sleeping' } };
      }
      set = new Set(); leases.set(pid, set);
      const wake = (async () => {
        try {
          if (testMode) { simulatedLive.add(pid); return true; }
          if (typeof actions.openAccount === 'function') return !!(await actions.openAccount(acc.id));
          return true;
        } catch { return false; }
      })();
      pendingOpens.set(pid, wake);
      wake.then(() => { if (pendingOpens.get(pid) === wake) pendingOpens.delete(pid); });
    }
    set.add(sessHash); touchLease(pid, sessHash);
    const pending = pendingOpens.get(pid);
    const ok = pending ? await pending : true;
    if (!ok) {
      if (leases.get(pid) === set) leases.delete(pid);
      return { status: 503, body: { error: 'host could not wake this account', viewStatus: 'offline', profileId: pid } };
    }
    if (!set.has(sessHash)) { // closed/revoked while waking
      if (!set.size && leases.get(pid) === set) {
        leases.delete(pid);
        if (testMode) simulatedLive.delete(pid);
        else if (typeof actions.closeAccount === 'function') { try { await actions.closeAccount(acc.id); } catch {} }
      }
      return { status: 409, body: { error: 'open cancelled while waking', viewStatus: 'sleeping', profileId: pid } };
    }
    return { status: 200, body: { ok: true, profileId: pid, viewStatus: 'live', shared,
      openClients: set.size, leasedViews: leases.size, activeViewBudget,
      receiptId: 'rcpt-' + crypto.randomBytes(6).toString('hex'), hostAckAt: now() } };
  }
  async function closeAccount(sess, profileId, sessHash) {
    const acc = findShared(profileId);
    if (!acc) return { status: 404, body: { error: 'unknown profileId for this laptop' } };
    const pid = String(acc.profileId || ('muse-' + acc.id));
    const set = leases.get(pid);
    if (set) { set.delete(sessHash);
      const seen = leaseSeenAt.get(pid); if (seen) seen.delete(sessHash);
      if (!set.size) {
      const pending = pendingOpens.get(pid);
      if (pending) await pending; // a simultaneous open may rejoin meanwhile
      if (!set.size && leases.get(pid) === set) {
        leases.delete(pid);
        if (testMode) simulatedLive.delete(pid);
        else if (typeof actions.closeAccount === 'function') { try { await actions.closeAccount(acc.id); } catch {} }
      }
    } }
    return { status: 200, body: { ok: true, profileId: pid,
      viewStatus: leases.has(pid) ? 'live' : 'sleeping',
      openClients: leases.has(pid) ? leases.get(pid).size : 0, leasedViews: leases.size } };
  }
  // v1.0.43: state FETCH re-extracts first (host throttles per profile,
  // ~2s; live shared tiles only, never wakes sleeping tiles for a poll)
  // so a cached-empty snapshot is never served without an attempt.
  // v1.0.87 state poll NEVER waits on extraction. Awaiting it made
  // every 20s-gate expiry hold /api/mirror/state for the slowest
  // tile's retry chain (activate 0.9s + reads + 1.5s retry, x live
  // tiles / 2 slots, 8s exec caps) — polls queued behind it, hit
  // the client/tunnel timeout and flashed 'Server unreachable'
  // while the laptop was fine. Serve the cached snapshot at once;
  // extraction runs coalesced in the background and the NEXT poll
  // (3s) carries it. History freshness is unchanged in practice:
  // the 15s timer + thread opens still extract.
  let refreshInFlight = null;
  async function sanitizedStateFresh(sess) {
    if (!testMode && typeof actions.refreshState === 'function' && !refreshInFlight) {
      refreshInFlight = Promise.resolve()
        .then(() => actions.refreshState())
        .catch(() => {})
        .finally(() => { refreshInFlight = null; });
    }
    return sanitizedState(sess);
  }

  // v1.0.76: (re-)arm the idle timer — active input and restart
  // extend the session; only true idle times it out. (Before, input
  // extended expiresAt but the original timer still fired.)
  function armRemoteTimer(pid, rs) {
    if (rs.timer) clearTimeout(rs.timer);
    rs.expiresAt = now() + remoteLoginTtlMs;
    rs.timer = setTimeout(() => { closeRemoteLogin(pid, 'timeout').catch(() => {}); }, remoteLoginTtlMs);
    if (rs.timer.unref) rs.timer.unref();
  }
  async function closeRemoteLogin(profileId, why) {
    const pid = String(profileId || '');
    const rs = remoteSessions.get(pid);
    if (!rs) return { status: 200, body: { ok: true, closed: false } };
    rs.cancelled = true; // a start still in flight must roll back
    remoteSessions.delete(pid);
    if (rs.timer) clearTimeout(rs.timer);
    const acc = findShared(pid);
    if (!testMode && acc && typeof actions.remoteLoginStop === 'function') {
      try { await actions.remoteLoginStop(acc.id, { releaseLease: !rs.wasLeased, why: why || 'closed' }); } catch {}
    }
    if (!rs.wasLeased) { try { await closeAccount(null, pid, rs.sessHash); } catch {} }
    return { status: 200, body: { ok: true, closed: true } };
  }
  function liveRemote(profileId, sessHash) {
    const pid = String(profileId || '');
    const rs = remoteSessions.get(pid);
    if (!rs) return null;
    if (now() > rs.expiresAt) { closeRemoteLogin(pid, 'timeout').catch(() => {}); return null; }
    if (rs.sessHash !== sessHash) return 'other';
    return rs;
  }
  async function remoteLoginStart(sess, profileId, sessHash) {
    const acc = findShared(profileId);
    if (!acc) return { status: 404, body: { error: 'unknown profileId for this laptop' } };
    const pid = String(acc.profileId || ('muse-' + acc.id));
    const existing = liveRemote(pid, sessHash);
    if (existing === 'other') return { status: 409, body: { error: 'remote login already open for this account on another device' } };
    if (existing) {
      // Same device re-start (or a concurrent start still opening):
      // wait for the in-flight open, then extend — never double-open.
      if (existing.pending && existing.ready) {
        const ok = await existing.ready;
        if (!ok || remoteSessions.get(pid) !== existing) {
          return { status: 503, body: { error: 'host could not open this account for login' } };
        }
      }
      armRemoteTimer(pid, existing);
      return { status: 200, body: { ok: true, profileId: pid, expiresAt: existing.expiresAt } };
    }
    // v1.0.76 RACE FIX: reserve the session SYNCHRONOUSLY, before any
    // await. Two simultaneous starts (two devices, double-tap) used
    // to both pass the check and both open; the second overwrote the
    // first, leaking its frame/input ownership. Roll back on failure.
    const wasLeased = !!(leases.get(pid) && leases.get(pid).has(sessHash));
    const rs = { sessHash, expiresAt: now() + remoteLoginTtlMs, wasLeased,
      lastFrameAt: 0, inputAt: [], timer: null, pending: true, cancelled: false, ready: null };
    remoteSessions.set(pid, rs);
    armRemoteTimer(pid, rs);
    rs.ready = (async () => {
      const rollback = async () => {
        if (remoteSessions.get(pid) === rs) remoteSessions.delete(pid);
        if (rs.timer) clearTimeout(rs.timer);
        if (!wasLeased) { try { await closeAccount(sess, pid, sessHash); } catch {} }
      };
      const o = await openAccount(sess, pid, sessHash); // budget-enforced shared wake
      if (o.status !== 200) { await rollback(); return o; }
      let host = { ok: true };
      if (!testMode && typeof actions.remoteLoginStart === 'function') {
        try { host = (await actions.remoteLoginStart(acc.id)) || { ok: false }; }
        catch { host = { ok: false }; }
      }
      if (!host.ok || rs.cancelled || remoteSessions.get(pid) !== rs) {
        if (host.ok && !testMode && typeof actions.remoteLoginStop === 'function') {
          try { await actions.remoteLoginStop(acc.id, { releaseLease: !wasLeased, why: 'cancelled' }); } catch {}
        }
        await rollback();
        return { status: 503, body: { error: 'host could not open this account for login' } };
      }
      rs.pending = false;
      armRemoteTimer(pid, rs);
      return { status: 200, body: { ok: true, profileId: pid, expiresAt: rs.expiresAt } };
    })();
    return rs.ready;
  }
  async function remoteLoginFrame(sess, profileId, sessHash) {
    const acc = findShared(profileId);
    if (!acc) return { status: 404, body: { error: 'unknown profileId for this laptop' } };
    const pid = String(acc.profileId || ('muse-' + acc.id));
    const rs = liveRemote(pid, sessHash);
    if (!rs) return { status: 409, body: { error: 'remote login not open — tap Login here again' } };
    if (rs === 'other') return { status: 409, body: { error: 'remote login already open for this account on another device' } };
    if (rs.pending) return { status: 409, body: { error: 'remote login is opening — retry in a moment' } };
    const t = now();
    if (t - rs.lastFrameAt < 350) return { status: 429, body: { error: 'frame rate limited' } };
    rs.lastFrameAt = t;
    if (testMode) return { status: 200, body: { ok: true, profileId: pid, testMode: true,
      image: 'data:image/jpeg;base64,/9j/2Q==', width: 1000, height: 750,
      needsLogin: true, loggedIn: false, expiresAt: rs.expiresAt } };
    if (typeof actions.remoteLoginFrame !== 'function') {
      return { status: 501, body: { error: 'remote login not wired in desktop yet' } };
    }
    let fr;
    try { fr = await actions.remoteLoginFrame(acc.id); } catch { fr = null; }
    if (!fr || !fr.image) return { status: 503, body: { error: 'host screenshot not ready yet' } };
    const body = { ok: true, profileId: pid, image: String(fr.image),
      width: Number(fr.width) || 1000, height: Number(fr.height) || 750,
      needsLogin: !!fr.needsLogin, loggedIn: !!fr.loggedIn, expiresAt: rs.expiresAt };
    if (body.loggedIn) await closeRemoteLogin(pid, 'logged-in');
    return { status: 200, body };
  }
  async function remoteLoginInput(sess, profileId, sessHash, rawBody) {
    const acc = findShared(profileId);
    if (!acc) return { status: 404, body: { error: 'unknown profileId for this laptop' } };
    const pid = String(acc.profileId || ('muse-' + acc.id));
    const rs = liveRemote(pid, sessHash);
    if (!rs || rs === 'other' || rs.pending) return { status: 409, body: { error: 'remote login not open for this device' } };
    const input = validateRemoteInput(rawBody);
    if (!input) return { status: 400, body: { error: 'invalid remote input' } };
    const t = now();
    rs.inputAt = rs.inputAt.filter(x => t - x < 60000);
    if (rs.inputAt.length >= 180) return { status: 429, body: { error: 'input rate limited — wait a moment' } };
    rs.inputAt.push(t);
    armRemoteTimer(pid, rs); // v1.0.76 active use re-arms the idle timer
    if (testMode) return { status: 200, body: { ok: true, testMode: true } }; // never echoes input
    if (typeof actions.remoteLoginInput !== 'function') {
      return { status: 501, body: { error: 'remote login not wired in desktop yet' } };
    }
    let r;
    try { r = await actions.remoteLoginInput(acc.id, input); } catch { r = null; }
    return { status: 200, body: { ok: !!(r && r.ok !== false) } }; // no text/coords echoed
  }

  return {
    laptopId, pair, login, auth, sanitizedState, sanitizedStateFresh, command, thread, markSeen, inventory, openAccount, closeAccount, addAccount, activeViewBudget,
    remoteLoginStart, remoteLoginFrame, remoteLoginInput, closeRemoteLogin,
    pairingCode: () => currentCode,
    newPairingCode: () => { currentCode = newPairingCode(); return currentCode; },
    // v1.0.50: revoking a device releases its leases AND sleeps any
    // view left with no client (host hook), never leaks a live view.
    revokeHash: h => {
      for (const [pid, rs] of [...remoteSessions]) if (rs.sessHash === h) closeRemoteLogin(pid, 'revoked').catch(() => {});
      for (const [pid, set] of [...leases]) { if (set.delete(h) && !set.size) { leases.delete(pid); leaseSeenAt.delete(pid);
        const acc = findShared(pid);
        if (testMode) simulatedLive.delete(pid);
        else if (acc && typeof actions.closeAccount === 'function') Promise.resolve(actions.closeAccount(acc.id)).catch(() => {}); } }
      const had = sessions.delete(h); persistSessions(); return had; },
    revoke: token => { const h = sha256(token);
      for (const [pid, rs] of [...remoteSessions]) if (rs.sessHash === h) closeRemoteLogin(pid, 'revoked').catch(() => {});
      for (const [pid, set] of [...leases]) { if (set.delete(h) && !set.size) { leases.delete(pid);
        const acc = findShared(pid);
        if (testMode) simulatedLive.delete(pid);
        else if (acc && typeof actions.closeAccount === 'function') Promise.resolve(actions.closeAccount(acc.id)).catch(() => {}); } }
      const had = sessions.delete(h); persistSessions(); return had; },
    revokeAll: () => { for (const pid of [...remoteSessions.keys()]) closeRemoteLogin(pid, 'revoked').catch(() => {});
      for (const pid of [...leases.keys()]) { leases.delete(pid);
        const acc = findShared(pid);
        if (testMode) simulatedLive.delete(pid);
        else if (acc && typeof actions.closeAccount === 'function') Promise.resolve(actions.closeAccount(acc.id)).catch(() => {}); }
      sessions.clear(); persistSessions(); },
    testMode,
    pairedDevices: () => [...sessions.values()].map(x => ({ deviceName: x.deviceName || 'device', userId: x.userId, pairedAt: x.createdAt, expiresAt: x.expiresAt })),
    _remoteOwner: pid => { const rs = remoteSessions.get(String(pid || '')); return rs ? rs.sessHash : null; },
    _debug: () => ({ sessionHashes: [...sessions.keys()], commandIds: [...commands.keys()],
      remoteProfiles: [...remoteSessions.keys()] }),
  };
}

// ---------------------------------------------------------------- server
function start(port, token, actions, version, opts = {}) {
  const mirror = createMirror(actions, version, opts);
  // v1.0.53: fire-and-forget update-check hook on ANY request (incl.
  // unauthenticated), throttled globally here AND in main, so spam
  // cannot hammer it. Never blocks or delays the response.
  const updateHookThrottleMs = Number(opts.updateHookThrottleMs) >= 0 && opts.updateHookThrottleMs != null
    ? Number(opts.updateHookThrottleMs) : 60 * 1000;
  let lastUpdateHookAt = 0;
  const pokeUpdateCheck = () => {
    try {
      if (!actions || typeof actions.onRequest !== 'function') return;
      const t = Date.now();
      if (t - lastUpdateHookAt < updateHookThrottleMs) return;
      lastUpdateHookAt = t;
      actions.onRequest();
    } catch {}
  };
  const seenClients = new Set(); // one companion_connect per client per run
  const emitEvent = (type, id) => {
    try { if (actions && typeof actions.onEvent === 'function') actions.onEvent(type, id); } catch {}
  };
  // v1.0.76: API JSON is never cacheable and never sniffed; HTML
  // pages cannot be framed (clickjacking on the password gate).
  const json = (res, status, obj) => {
    const body = JSON.stringify(obj);
    res.writeHead(status, { 'content-type': 'application/json',
      'content-length': Buffer.byteLength(body), connection: 'keep-alive',
      'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
    res.end(body);
  };
  const html = (res, body) => {
    res.writeHead(200, { 'content-type': 'text/html', 'cache-control': 'no-store',
      'content-length': Buffer.byteLength(body), connection: 'keep-alive',
      'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY',
      'content-security-policy': "frame-ancestors 'none'" });
    res.end(body);
  };

  const server = http.createServer(async (req, res) => {
    pokeUpdateCheck(); // v1.0.53 throttled, fire-and-forget
    const url = new URL(req.url, 'http://localhost');
    // v1.0.76: no CORS wildcard (this server is same-origin only) +
    // Host allowlist + same-origin Origin check.
    if (!isAllowedHost(req.headers.host, opts.allowedHosts)) {
      return json(res, 403, { error: 'host not allowed' });
    }
    if (req.headers.origin) {
      let originHost = '';
      try { originHost = new URL(req.headers.origin).host; } catch {}
      if (!originHost || originHost.toLowerCase() !== String(req.headers.host || '').toLowerCase()) {
        return json(res, 403, { error: 'cross-origin request refused' });
      }
    }
    if (req.method === 'OPTIONS') { res.writeHead(405, { 'x-content-type-options': 'nosniff' }); return res.end(); }
    if (url.pathname === '/') return html(res, landingHtml(version));
    if (url.pathname === '/companion') return html(res, pageHtml(port, token, version));
    if (url.pathname === '/api/mirror/health' && req.method === 'GET') {
      return json(res, 200, { ok: true, version: version || null, testMode: mirror.testMode, serverTime: now() });
    }
    if (url.pathname === '/mirror') return html(res, mirrorHtml(version));
    // v1.0.76: hard size cap + body must be a JSON OBJECT. Oversize,
    // malformed, null/array/primitive bodies resolve null -> 400,
    // never a 500 from handler property access.
    const readBody = () => new Promise(resolve => {
      let data = '', tooBig = false;
      req.on('data', c => {
        if (data.length + c.length > 65536) { tooBig = true; return; }
        data += c;
      });
      req.on('end', () => {
        if (tooBig) return resolve(null);
        if (!data.trim()) return resolve({});
        try {
          const parsed = JSON.parse(data);
          resolve(parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null);
        } catch { resolve(null); }
      });
      req.on('error', () => resolve(null));
    });
    const badBody = () => json(res, 400, { error: 'JSON object body required (max 64KB)' });

    // ---- mirror API (pairing + scoped session; legacy token not involved)
    if (url.pathname.startsWith('/api/mirror/')) {
      try {
        if (url.pathname === '/api/mirror/login' && req.method === 'POST') {
          const body = await readBody(); if (body === null) return badBody();
          const r = await mirror.login(body, clientIpFor(req));
          if (r.status === 200) emitEvent('connect', null);
          return json(res, r.status, r.body);
        }
        if (url.pathname === '/api/mirror/pair' && req.method === 'POST') {
          const body = await readBody(); if (body === null) return badBody();
          const r = mirror.pair(body, clientIpFor(req));
          if (r.status === 200) emitEvent('connect', null);
          return json(res, r.status, r.body);
        }
        const sess = mirror.auth(req);
        if (!sess) return json(res, 401, { error: 'Session expired — enter Muse Multi password again.' });
        if (url.pathname === '/api/mirror/state' && req.method === 'GET') {
          const st = await mirror.sanitizedStateFresh(sess);
          if (req.headers['x-state-hash'] && req.headers['x-state-hash'] === st.stateHash) {
            return json(res, 200, { notModified: true, stateHash: st.stateHash, serverTime: st.serverTime });
          }
          return json(res, 200, st);
        }
        if (url.pathname === '/api/mirror/add-account' && req.method === 'POST') {
          const body = await readBody(); if (body === null) return badBody();
          const r = await mirror.addAccount(sess, body); return json(res, r.status, r.body);
        }
        if (url.pathname === '/api/mirror/inventory' && req.method === 'GET') {
          const r = mirror.inventory(sess); return json(res, r.status, r.body);
        }
        if ((url.pathname === '/api/mirror/open' || url.pathname === '/api/mirror/close') && req.method === 'POST') {
          const body = await readBody(); if (body === null) return badBody();
          const h = sess.sessHash;
          const r = url.pathname.endsWith('/open')
            ? await mirror.openAccount(sess, body.profileId, h)
            : await mirror.closeAccount(sess, body.profileId, h);
          return json(res, r.status, r.body);
        }
        if (url.pathname === '/api/mirror/thread' && req.method === 'GET') {
          const r = await mirror.thread(sess, url.searchParams.get('profileId'), sess.sessHash);
          return json(res, r.status, r.body);
        }
        if (url.pathname === '/api/mirror/seen' && req.method === 'POST') {
          const body = await readBody(); if (body === null) return badBody();
          const r = await mirror.markSeen(sess, body.profileId);
          return json(res, r.status, r.body);
        }
        if (url.pathname === '/api/mirror/command' && req.method === 'POST') {
          const body = await readBody(); if (body === null) return badBody();
          const r = await mirror.command(body, sess, sess.sessHash);
          if (!r.body.deduped) emitEvent(body.type === 'approve' ? 'allow' : body.type === 'always-allow' ? 'always_allow' : body.type, Number(body.accountId) || null);
          return json(res, r.status, r.body);
        }
        const mCmd = url.pathname.match(/^\/api\/mirror\/command\/([A-Za-z0-9-]{8,80})$/);
        if (mCmd && req.method === 'GET') { // reconnect: fetch result by id
          const found = mirror.sanitizedState(sess).recentResults.find(c => c.id === mCmd[1]);
          return found ? json(res, 200, found) : json(res, 404, { error: 'unknown command id' });
        }
        if (url.pathname.startsWith('/api/mirror/remote-login/') && req.method === 'POST') {
          const body = await readBody(); if (body === null) return badBody();
          const h = sess.sessHash;
          const action = url.pathname.slice('/api/mirror/remote-login/'.length);
          let r;
          if (action === 'start') r = await mirror.remoteLoginStart(sess, body.profileId, h);
          else if (action === 'frame') r = await mirror.remoteLoginFrame(sess, body.profileId, h);
          else if (action === 'input') r = await mirror.remoteLoginInput(sess, body.profileId, h, body);
          else if (action === 'close') {
            const rs = mirror._remoteOwner ? mirror._remoteOwner(body.profileId) : null;
            r = (rs && rs !== h)
              ? { status: 409, body: { error: 'remote login open on another device' } }
              : await mirror.closeRemoteLogin(body.profileId, 'closed');
          } else r = { status: 404, body: { error: 'not found' } };
          return json(res, r.status, r.body);
        }
        if (url.pathname === '/api/mirror/revoke' && req.method === 'POST') {
          await readBody();
          mirror.revokeHash(sess.sessHash);
          return json(res, 200, { ok: true });
        }
        return json(res, 404, { error: 'not found' });
      } catch (e) { return json(res, 500, { error: String(e && e.message || e) }); }
    }

    // ---- legacy token API (unchanged)
    if (req.headers['x-token'] !== token) {
      return json(res, 401, { error: 'unauthorized — paste the token from the Muse Multi app' });
    }
    const body = await readBody();
    if (body === null) return badBody();
    try {
      if (url.pathname === '/api/state' && req.method === 'GET') {
        const clientKey = `${req.socket && req.socket.remoteAddress || ''}|${req.headers['user-agent'] || ''}`;
        if (!seenClients.has(clientKey)) { seenClients.add(clientKey); emitEvent('connect', null); }
        return json(res, 200, actions.getState());
      }
      const mAllow = url.pathname.match(/^\/api\/allow\/(\d+)$/);
      if (mAllow && req.method === 'POST') {
        emitEvent('allow', Number(mAllow[1]));
        return json(res, 200, { ok: await actions.allow(Number(mAllow[1])) });
      }
      const mAA = url.pathname.match(/^\/api\/always-allow\/(\d+)$/);
      if (mAA && req.method === 'POST') {
        emitEvent('always_allow', Number(mAA[1]));
        actions.alwaysAllow(Number(mAA[1]), !!body.value);
        return json(res, 200, { ok: true });
      }
      if (url.pathname === '/api/always-allow-all' && req.method === 'POST') {
        emitEvent('always_allow_all', null);
        actions.alwaysAllowAll(!!body.value);
        return json(res, 200, { ok: true });
      }
      const mC = url.pathname.match(/^\/api\/comment\/(\d+)$/);
      if (mC && req.method === 'POST') {
        emitEvent('comment', Number(mC[1]));
        return json(res, 200, { ok: await actions.comment(Number(mC[1]), String(body.text || '')) });
      }
      return json(res, 404, { error: 'not found' });
    } catch (e) { return json(res, 500, { error: String(e && e.message || e) }); }
  });
  // v1.0.30: localhost-only by default. LAN (0.0.0.0) only when the
  // desktop explicitly enables it in Settings (plain warning there).
  const host = opts.host || '127.0.0.1';
  // v1.0.87 keep-alive: Node's 5s default raced the 3s poll through
  // the tunnel — the client reused a socket the server was closing
  // and the fetch died (ECONNRESET) as a phantom 'unreachable'.
  // 65s keep-alive (headers timeout above it) + explicit
  // content-length/connection headers make reuse safe; a generous
  // request timeout still bounds a wedged handler (thread hunts
  // legitimately run tens of seconds).
  server.keepAliveTimeout = 65000;
  server.headersTimeout = 66000;
  server.requestTimeout = 180000;
  server.listen(port, host, () => {
    try { if (typeof opts.onListening === 'function') opts.onListening(server.address()); } catch {}
  });
  server.mirror = mirror; // desktop: pairingCode() / newPairingCode() / revokeAll()
  return server;
}

module.exports = { start, createMirror, mirrorHtml, landingHtml, pageHtml, clampRatio, validateRemoteInput, staggerPlan, REMOTE_KEYS, safeColor, isAllowedHost, clientIpFor, portRetryPlan };
