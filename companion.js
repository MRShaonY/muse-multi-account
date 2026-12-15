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

function esc(s) { return String(s ?? '').replace(/[&<>\"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '\"': '&quot;', "'": '&#39;' }[c])); }
const sha256 = s => crypto.createHash('sha256').update(String(s)).digest('hex');
const now = () => Date.now();

// ---------------------------------------------------------------- legacy page
function pageHtml(port, token, version) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Muse Multi${version ? ' — v' + esc(version) : ''} — Live Companion</title><style>
body{font-family:Segoe UI,system-ui,sans-serif;background:#0f1115;color:#e5e7eb;margin:0;padding:16px}
h1{font-size:20px}h1 span{color:#7c5cff}.card{background:#171a21;border:1px solid #262b36;border-radius:10px;padding:12px;margin:10px 0}
.acc{display:flex;align-items:center;gap:10px;padding:10px;border:1px solid #262b36;border-radius:8px;margin:6px 0;background:#1f232e}
.acc .nm{flex:1}.dot{width:10px;height:10px;border-radius:50%}
button{background:#7c5cff;color:#fff;border:0;padding:8px 12px;border-radius:8px;font-weight:600;cursor:pointer}
button.ghost{background:#262b38}.on{color:#22c55e;font-weight:700}.off{color:#9ca3af}
input,select{background:#0f1115;color:#e5e7eb;border:1px solid #333;border-radius:8px;padding:8px;width:100%}
.allow{border-color:#f59e0b;background:#3a2a0a}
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
async function api(p,m,b){const r=await fetch(p,{method:m||'GET',headers:{'x-token':T,'content-type':'application/json'},body:b?JSON.stringify(b):undefined});return r.json();}
async function load(){T=document.getElementById('tok').value.trim();const s=await api('/api/state');if(s.error){document.getElementById('conn').textContent='Wrong token';return;}document.getElementById('conn').textContent='Connected';render(s);setInterval(async()=>{const s2=await api('/api/state');if(!s2.error)render(s2);},3000);}
async function aaAll(v){await api('/api/always-allow-all','POST',{value:v});}
function render(s){const g=document.getElementById('grid');g.innerHTML='';s.accounts.forEach(a=>{const on=s.alwaysAllow.includes(a.id);const need=s.needsAllow.includes(a.id);const d=document.createElement('div');d.className='acc'+(need?' allow':'');d.innerHTML='<span class="dot" style="background:'+a.color+'"></span><span class="nm">'+a.name+(need?' — <b>Allow needed!</b>':'')+'</span><span class="'+(on?'on':'off')+'">'+(on?'Always Allow ON':'Always Allow OFF')+'</span>';const b1=document.createElement('button');b1.textContent='Allow';b1.onclick=async()=>{await api('/api/allow/'+a.id,'POST');load();};const b2=document.createElement('button');b2.className='ghost';b2.textContent=on?'Turn Always Allow OFF':'Turn Always Allow ON';b2.onclick=async()=>{await api('/api/always-allow/'+a.id,'POST',{value:!on});load();};d.appendChild(b1);d.appendChild(b2);g.appendChild(d);});}
</script></body></html>`;
}

// ---------------------------------------------------------------- mirror page
// Mobile-first, EN/বাংলা basics, no external assets (LAN/Tailscale friendly).
function mirrorHtml(version) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Muse Multi — Mirror</title><style>
*{box-sizing:border-box}body{font-family:system-ui,Segoe UI,sans-serif;background:#0f1115;color:#e5e7eb;padding:14px;max-width:640px;margin:auto}
h1{font-size:20px}h1 span{color:#7c5cff}.card{background:#171a21;border:1px solid #262b36;border-radius:12px;padding:12px;margin:10px 0}
.acc{border:1px solid #262b36;border-radius:10px;padding:10px;margin:8px 0;background:#1f232e}.acc.allow{border-color:#f59e0b;background:#3a2a0a}
.row{display:flex;align-items:center;gap:8px;flex-wrap:wrap}.nm{flex:1;font-weight:600}.dot{width:10px;height:10px;border-radius:50%;flex:none}
button{background:#7c5cff;color:#fff;border:0;padding:9px 12px;border-radius:8px;font-weight:600;cursor:pointer;min-height:40px}
button.ghost{background:#262b38}button.small{padding:6px 9px;min-height:34px}.on{color:#22c55e;font-weight:700}.off{color:#9ca3af}
input,textarea,select{background:#0f1115;color:#e5e7eb;border:1px solid #333;border-radius:8px;padding:10px;width:100%;margin:4px 0 10px}
label{font-size:13px;color:#9ca3af}.hint{font-size:13px;color:#9ca3af}.err{color:#f87171}
#results{font-size:13px;white-space:pre-wrap;word-break:break-word}
</style></head><body>
<h1>Muse <span>Multi</span> Mirror${version ? ' v' + esc(version) : ''}</h1>
<div id="offlineBox" class="card" style="display:none;border-color:#f59e0b"><b>Server unreachable / সার্ভার পাওয়া যাচ্ছে না</b><p class="hint">Check Muse Multi is open and logged in on the laptop and Listening in Settings. Real phone: same Wi-Fi + LAN on. Emulator: http://10.0.2.2:4780/mirror reaches laptop loopback, LAN can stay OFF.</p><button onclick="retryNow()">Retry</button> <span id="pendingNote" class="hint"></span></div>
<div class="row"><button class="ghost small" onclick="setLang('en')">EN</button><button class="ghost small" onclick="setLang('bn')">বাংলা</button><span id="conn" class="hint"></span></div>
<div id="pairBox" class="card">
 <p class="hint" data-t="pairHint"></p>
 <label data-t="userId"></label><input id="uid" autocomplete="username" placeholder="your Muse Multi ID / email">
 <label data-t="code"></label><input id="code" autocomplete="one-time-code" placeholder="XXXX-XXXX" style="text-transform:uppercase">
 <button onclick="pair()" data-t="pair"></button> <span id="pairErr" class="err"></span>
</div>
<div id="mainBox" style="display:none">
 <div id="grid"></div>
 <div class="card"><label data-t="sendTo"></label><select id="target" onchange="onTargetChange()"></select>
 <label data-t="message"></label><textarea id="msg" rows="3"></textarea>
 <div class="row"><button id="sendBtn" onclick="sendCmd('message')"></button>
 <button id="commentBtn" class="ghost" onclick="sendCmd('comment')" data-t="comment"></button></div>
 <p class="hint" data-t="runsOnLaptop"></p></div>
 <div class="card"><b data-t="results"></b><div id="results"></div>
 <button class="ghost small" onclick="unpair()" data-t="unpair"></button></div>
</div>
<script>
var L={en:{pairHint:'Pair this device once with the code shown in Muse Multi on your laptop. Work runs on the laptop — no Muse login is copied here.',userId:'Muse Multi ID',code:'Pairing code (from laptop)',pair:'Pair',sendTo:'Send to account',message:'Message / task',send:'Send message',comment:'Fill comment',runsOnLaptop:'The laptop executes this in its own logged-in tile.',results:'Results',unpair:'Unpair this device',allow:'Allow',allowNeeded:'Allow needed!',aaOn:'Always Allow ON',aaOff:'Always Allow OFF',turnOn:'Turn ON',turnOff:'Turn OFF',connected:'Connected to laptop',offline:'Offline — will retry',priority:'Priority',selectAccount:'Select an account',sendToName:'Send to '},
bn:{pairHint:'ল্যাপটপের Muse Multi-তে দেখানো কোড দিয়ে এই ডিভাইসটি একবার পেয়ার করুন। কাজ ল্যাপটপেই হবে — Muse লগইন এখানে কপি হয় না।',userId:'Muse Multi ID',code:'পেয়ারিং কোড (ল্যাপটপ থেকে)',pair:'পেয়ার করুন',sendTo:'যে অ্যাকাউন্টে পাঠাবেন',message:'মেসেজ / কাজ',send:'মেসেজ পাঠান',comment:'কমেন্ট বসান',runsOnLaptop:'ল্যাপটপ তার নিজের লগইন করা টাইলে এটি চালাবে।',results:'ফলাফল',unpair:'এই ডিভাইস আনপেয়ার করুন',allow:'Allow',allowNeeded:'Allow দরকার!',aaOn:'Always Allow চালু',aaOff:'Always Allow বন্ধ',turnOn:'চালু করুন',turnOff:'বন্ধ করুন',connected:'ল্যাপটপে সংযুক্ত',offline:'অফলাইন — আবার চেষ্টা হবে',priority:'Priority',selectAccount:'একটি অ্যাকাউন্ট বাছুন',sendToName:'পাঠান: '}};
var lang=localStorage.getItem('mm-lang')||'en';
function t(k){return (L[lang]&&L[lang][k])||L.en[k]||k;}
function setLang(x){lang=x;localStorage.setItem('mm-lang',x);document.querySelectorAll('[data-t]').forEach(function(e){e.textContent=t(e.getAttribute('data-t'));});if(lastState)render(lastState);}
var S=localStorage.getItem('mm-session')||'',lastState=null,pollTimer=null;
// v1.0.31: recipient is a STABLE profileId, persisted across reorder,
// cold restart and reconnect — never silently switches to another account.
var selectedProfile=localStorage.getItem('mm-target-profile')||'';
function dismissKeyboard(){try{if(document.activeElement&&document.activeElement.blur)document.activeElement.blur();}catch(e){}}
function onTargetChange(){selectedProfile=document.getElementById('target').value||'';
 if(selectedProfile)localStorage.setItem('mm-target-profile',selectedProfile);else localStorage.removeItem('mm-target-profile');
 updateComposer();}
function selectedAccount(){if(!lastState||!selectedProfile)return null;
 return (lastState.accounts||[]).find(function(a){return (a.profileId||('muse-'+a.id))===selectedProfile;})||null;}
function updateComposer(){var a=selectedAccount();var ok=!!a;
 document.getElementById('msg').disabled=!ok;
 document.getElementById('commentBtn').disabled=!ok;
 var b=document.getElementById('sendBtn');b.disabled=!ok;
 b.textContent=ok?(t('sendToName')+a.name):t('selectAccount');}
function api(p,m,b){return fetch(p,{method:m||'GET',headers:{'x-mirror-session':S,'content-type':'application/json'},body:b?JSON.stringify(b):undefined}).then(function(r){return r.json().then(function(j){j._status=r.status;return j;});});}
function pair(){dismissKeyboard();document.getElementById('pairBox').scrollIntoView({block:'start'});var uid=document.getElementById('uid').value.trim(),code=document.getElementById('code').value.trim();
 fetch('/api/mirror/pair',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({userId:uid,code:code,deviceName:navigator.userAgent.slice(0,60)})})
 .then(function(r){return r.json();}).then(function(j){if(j.error){document.getElementById('pairErr').textContent=j.error;return;}
  S=j.sessionToken;localStorage.setItem('mm-session',S);document.getElementById('pairErr').textContent='';start();})
 .catch(function(){document.getElementById('pairErr').textContent=t('offline');showOffline();});}
function unpair(){api('/api/mirror/revoke','POST',{}).finally(function(){S='';localStorage.removeItem('mm-session');location.reload();});}
function start(){document.getElementById('pairBox').style.display='none';document.getElementById('mainBox').style.display='';
 resendPending();refresh();if(pollTimer)clearInterval(pollTimer);pollTimer=setInterval(refresh,3000);}
function showOffline(){document.getElementById('conn').textContent=t('offline');document.getElementById('offlineBox').style.display='';var p=localStorage.getItem('mm-pending');document.getElementById('pendingNote').textContent=p?'1 command pending — it will resend with the same ID (no duplicate).':'';}
function hideOffline(){document.getElementById('offlineBox').style.display='none';}
function retryNow(){hideOffline();resendPending();refresh();}
window.addEventListener('online',retryNow);
function refresh(){api('/api/mirror/state').then(function(s){if(s.error){document.getElementById('conn').textContent=s.error;return;}
 hideOffline();document.getElementById('conn').textContent=t('connected')+(s.testMode?' — TEST MODE (sample profiles)':'');render(s);}).catch(showOffline);}
function render(s){lastState=s;var g=document.getElementById('grid');g.innerHTML='';var sel=document.getElementById('target');sel.innerHTML='';
 var ph=document.createElement('option');ph.value='';ph.textContent=t('selectAccount');sel.appendChild(ph);
 s.accounts.forEach(function(a){var o=document.createElement('option');o.value=a.profileId||('muse-'+a.id);o.textContent=a.name;sel.appendChild(o);
  var d=document.createElement('div');d.className='acc'+(a.needsAllow?' allow':'');
  var r1=document.createElement('div');r1.className='row';
  r1.innerHTML='<span class="dot" style="background:'+a.color+'"></span><span class="nm"></span>';
  r1.querySelector('.nm').textContent=a.name+(a.needsAllow?' — '+t('allowNeeded'):'');
  var pr=document.createElement('span');pr.className='hint';pr.textContent=t('priority')+' '+(a.priority+1);r1.appendChild(pr);d.appendChild(r1);
  var r2=document.createElement('div');r2.className='row';
  var aa=document.createElement('span');aa.className=a.alwaysAllow?'on':'off';aa.textContent=a.alwaysAllow?t('aaOn'):t('aaOff');r2.appendChild(aa);
  var bT=document.createElement('button');bT.className='ghost small';bT.textContent=a.alwaysAllow?t('turnOff'):t('turnOn');
  bT.onclick=function(){cmd('always-allow',a.id,{value:!a.alwaysAllow});};r2.appendChild(bT);
  var bUp=document.createElement('button');bUp.className='ghost small';bUp.textContent='↑';bUp.onclick=function(){cmd('priority',a.id,{direction:'up'});};r2.appendChild(bUp);
  var bDn=document.createElement('button');bDn.className='ghost small';bDn.textContent='↓';bDn.onclick=function(){cmd('priority',a.id,{direction:'down'});};r2.appendChild(bDn);
  if(a.needsAllow){var bA=document.createElement('button');bA.className='small';bA.textContent=t('allow');bA.onclick=function(){cmd('approve',a.id,{});};r2.appendChild(bA);}
  d.appendChild(r2);g.appendChild(d);});
 // Restore by stable profileId; if it vanished, stay unselected
 // (composer disabled) instead of silently picking another account.
 sel.value=(selectedProfile&&s.accounts.some(function(a){return (a.profileId||('muse-'+a.id))===selectedProfile;}))?selectedProfile:'';
 updateComposer();
 document.getElementById('results').textContent=(s.recentResults||[]).map(function(r){return r.type+' #'+r.accountId+': '+r.status+(r.result&&r.result.error?' ('+r.result.error+')':'');}).join('\\n');}
function uuid(){return (crypto.randomUUID?crypto.randomUUID():'id-'+Date.now()+'-'+Math.random().toString(16).slice(2));}
// Idempotency: same id across retries/reconnects — laptop dedupes, no double-send.
function cmd(type,accountId,payload){var c={id:uuid(),type:type,accountId:accountId,payload:payload||{},createdAt:new Date().toISOString()};
 localStorage.setItem('mm-pending',JSON.stringify(c));return deliver(c);}
function deliver(c){return api('/api/mirror/command','POST',c).then(function(j){if(!j.error)localStorage.removeItem('mm-pending');hideOffline();refresh();return j;})
 .catch(function(){showOffline();});}
function resendPending(){try{var c=JSON.parse(localStorage.getItem('mm-pending')||'null');if(c&&c.id)deliver(c);}catch(e){}}
function sendCmd(type){dismissKeyboard();var a=selectedAccount();var text=document.getElementById('msg').value.trim();
 if(!a){updateComposer();return;} if(!text)return;
 cmd(type,a.id,{text:text}).then(function(){document.getElementById('msg').value='';});}
setLang(lang);if(S)start();
</script></body></html>`;
}

// ---------------------------------------------------------------- mirror core
const COMMAND_TYPES = new Set(['message', 'comment', 'priority', 'always-allow', 'approve']);
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O/1/I/L

function createMirror(actions, version, opts = {}) {
  const laptopId = String(opts.laptopId || actions.laptopId || ('laptop-' + crypto.randomBytes(4).toString('hex')));
  const pairingTtlMs = opts.pairingTtlMs ?? 10 * 60 * 1000;
  const sessionTtlMs = opts.sessionTtlMs ?? 30 * 24 * 3600 * 1000;
  const maxPairAttempts = opts.maxPairAttempts ?? 8;        // per IP …
  const pairWindowMs = opts.pairWindowMs ?? 10 * 60 * 1000; // … per window
  const sessions = new Map();     // sha256(token) -> {userId,laptopId,deviceName,createdAt,expiresAt}
  const commands = new Map();     // id -> {id,type,accountId,status,result,at,promise}
  const pairAttempts = new Map(); // ip -> [timestamps]
  let pairing = null;             // {hash, expiresAt} — code itself never stored
  const testMode = !!(opts.testMode || actions.testMode);
  // v1.0.30 TEST mode: isolated inert sample profiles. Real accounts,
  // cookies and tiles are never read or touched in this mode.
  const sample = {
    accounts: [1,2,3].map(i => ({ id: 9000+i, profileId: 'sample-'+i, name: 'Sample '+i+' (TEST)', color: ['#7c5cff','#22c55e','#f59e0b'][i-1] })),
    alwaysAllow: [9001], needsAllow: [9002], priorityOrder: [9001,9002,9003],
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

  function pair(body, ip) {
    const t = now();
    const list = (pairAttempts.get(ip) || []).filter(x => t - x < pairWindowMs);
    if (list.length >= maxPairAttempts) return { status: 429, body: { error: 'too many pairing attempts — wait and try again' } };
    list.push(t); pairAttempts.set(ip, list);
    const userId = String(body.userId || '').trim();
    const code = String(body.code || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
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
    const sess = { userId, laptopId, deviceName: String(body.deviceName || '').slice(0, 80), createdAt: t, expiresAt: t + sessionTtlMs };
    sessions.set(sha256(token), sess); // only the hash is kept
    const ack = { ackId: 'ack-' + crypto.randomBytes(6).toString('hex'), hostAckAt: t, testMode };
    try { if (typeof actions.onPaired === 'function') actions.onPaired({ deviceName: sess.deviceName, userId, ...ack }); } catch {}
    return { status: 200, body: { sessionToken: token, laptopId, userId, expiresAt: sess.expiresAt, ...ack } };
  }

  function auth(req) {
    const raw = String(req.headers['x-mirror-session'] || (req.headers.authorization || '').replace(/^Bearer\s+/i, '') || '');
    if (!raw) return null;
    const sess = sessions.get(sha256(raw));
    if (!sess || sess.laptopId !== laptopId) return null; // scoped to THIS laptop
    if (now() > sess.expiresAt) { sessions.delete(sha256(raw)); return null; }
    return sess;
  }

  function sanitizedState(sess) {
    const s = testMode ? sample : (actions.getState() || {});
    const aa = new Set(s.alwaysAllow || []);
    const need = new Set(s.needsAllow || []);
    const order = Array.isArray(s.priorityOrder) ? s.priorityOrder : [];
    const accounts = (s.accounts || []).map(a => ({
      id: a.id, profileId: String(a.profileId || ('muse-' + a.id)), name: String(a.name || ('Muse ' + a.id)), color: String(a.color || '#7c5cff'),
      alwaysAllow: aa.has(a.id), needsAllow: need.has(a.id),
      priority: order.indexOf(a.id) >= 0 ? order.indexOf(a.id) : 999,
    })).sort((x, y) => x.priority - y.priority);
    return {
      laptopId, userId: sess.userId, version: version || s.version || null, serverTime: now(), testMode,
      accounts, pendingApprovals: accounts.filter(a => a.needsAllow).map(a => a.id),
      recentResults: [...commands.values()].slice(-20).map(c => ({ id: c.id, receiptId: c.receiptId, hostAckAt: c.hostAckAt, type: c.type, accountId: c.accountId, profileId: c.profileId, status: c.status, result: c.result, at: c.at })),
    };
  }

  async function execute(cmd) {
    const id = cmd.accountId, p = cmd.payload || {};
    if (testMode) { // inert fixtures only
      if (cmd.type === 'approve') { sample.needsAllow = sample.needsAllow.filter(x => x !== id); return { ok: true, test: true }; }
      if (cmd.type === 'always-allow') { sample.alwaysAllow = p.value ? [...new Set([...sample.alwaysAllow, id])] : sample.alwaysAllow.filter(x => x !== id); return { ok: true, value: !!p.value, test: true }; }
      if (cmd.type === 'priority') { const i = sample.priorityOrder.indexOf(id); const to = p.direction === 'up' ? i-1 : i+1; if (to >= 0 && to < sample.priorityOrder.length) sample.priorityOrder.splice(to,0,sample.priorityOrder.splice(i,1)[0]); return { ok: true, test: true }; }
      return { ok: true, test: true, sent: cmd.type === 'message', filled: true };
    }
    switch (cmd.type) {
      case 'approve': return { ok: !!(await actions.allow(id)) };
      case 'always-allow': actions.alwaysAllow(id, !!p.value); return { ok: true, value: !!p.value };
      case 'priority':
        if (typeof actions.priority !== 'function') return { ok: false, error: 'priority hook not wired in desktop yet' };
        return { ok: !!(await actions.priority(id, p)) };
      case 'message':
        if (typeof actions.message === 'function') return { ok: !!(await actions.message(id, String(p.text || ''))), sent: true };
        // Desktop today exposes only comment = fillComposer (fills, does not
        // press Send). Report that honestly instead of claiming "sent".
        return { ok: !!(await actions.comment(id, String(p.text || ''))), sent: false, filled: true, note: 'filled in composer on laptop; Send hook not wired yet' };
      case 'comment': return { ok: !!(await actions.comment(id, String(p.text || ''))), filled: true };
      default: return { ok: false, error: 'unknown command type' };
    }
  }

  async function command(body, sess) {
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

    const prev = commands.get(id);
    if (prev) { // dedupe: replay (incl. after reconnect) never re-executes
      if (prev.promise) await prev.promise;
      return { status: 200, body: { id, receiptId: prev.receiptId, hostAckAt: prev.hostAckAt, status: prev.status, result: prev.result, deduped: true } };
    }
    const rec = { id, receiptId: 'rcpt-' + crypto.randomBytes(6).toString('hex'), hostAckAt: now(), type: body.type, accountId, profileId: testMode ? 'sample-' + (accountId - 9000) : 'muse-' + accountId, status: 'running', result: null, at: now(), userId: sess.userId };
    commands.set(id, rec);
    if (commands.size > 500) commands.delete(commands.keys().next().value);
    rec.promise = (async () => {
      try { rec.result = await execute({ type: body.type, accountId, payload }); rec.status = rec.result && rec.result.ok ? 'done' : 'error'; }
      catch (e) { rec.result = { ok: false, error: String(e && e.message || e) }; rec.status = 'error'; }
      rec.at = now();
    })();
    await rec.promise;
    return { status: 200, body: { id, receiptId: rec.receiptId, hostAckAt: rec.hostAckAt, status: rec.status, result: rec.result, deduped: false } };
  }

  return {
    laptopId, pair, auth, sanitizedState, command,
    pairingCode: () => currentCode,
    newPairingCode: () => { currentCode = newPairingCode(); return currentCode; },
    revoke: token => sessions.delete(sha256(token)),
    revokeAll: () => sessions.clear(),
    testMode,
    pairedDevices: () => [...sessions.values()].map(x => ({ deviceName: x.deviceName || 'device', userId: x.userId, pairedAt: x.createdAt, expiresAt: x.expiresAt })),
    _debug: () => ({ sessionHashes: [...sessions.keys()], commandIds: [...commands.keys()] }),
  };
}

// ---------------------------------------------------------------- server
function start(port, token, actions, version, opts = {}) {
  const mirror = createMirror(actions, version, opts);
  const seenClients = new Set(); // one companion_connect per client per run
  const emitEvent = (type, id) => {
    try { if (actions && typeof actions.onEvent === 'function') actions.onEvent(type, id); } catch {}
  };
  const json = (res, status, obj) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'x-token, x-mirror-session, authorization, content-type');
    if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
    if (url.pathname === '/' || url.pathname === '/companion') {
      res.writeHead(200, { 'content-type': 'text/html' });
      return res.end(pageHtml(port, token, version));
    }
    if (url.pathname === '/api/mirror/health' && req.method === 'GET') {
      return json(res, 200, { ok: true, version: version || null, testMode: mirror.testMode, serverTime: now() });
    }
    if (url.pathname === '/mirror') {
      res.writeHead(200, { 'content-type': 'text/html' });
      return res.end(mirrorHtml(version));
    }
    const readBody = () => new Promise(resolve => {
      let data = '';
      req.on('data', c => { if (data.length < 65536) data += c; });
      req.on('end', () => { try { resolve(JSON.parse(data || '{}')); } catch { resolve({}); } });
    });

    // ---- mirror API (pairing + scoped session; legacy token not involved)
    if (url.pathname.startsWith('/api/mirror/')) {
      try {
        if (url.pathname === '/api/mirror/pair' && req.method === 'POST') {
          const r = mirror.pair(await readBody(), req.socket.remoteAddress || '');
          if (r.status === 200) emitEvent('connect', null);
          return json(res, r.status, r.body);
        }
        const sess = mirror.auth(req);
        if (!sess) return json(res, 401, { error: 'not paired with this laptop — pair again with a fresh code' });
        if (url.pathname === '/api/mirror/state' && req.method === 'GET') return json(res, 200, mirror.sanitizedState(sess));
        if (url.pathname === '/api/mirror/command' && req.method === 'POST') {
          const body = await readBody();
          const r = await mirror.command(body, sess);
          if (!r.body.deduped) emitEvent(body.type === 'approve' ? 'allow' : body.type === 'always-allow' ? 'always_allow' : body.type, Number(body.accountId) || null);
          return json(res, r.status, r.body);
        }
        const mCmd = url.pathname.match(/^\/api\/mirror\/command\/([A-Za-z0-9-]{8,80})$/);
        if (mCmd && req.method === 'GET') { // reconnect: fetch result by id
          const found = mirror.sanitizedState(sess).recentResults.find(c => c.id === mCmd[1]);
          return found ? json(res, 200, found) : json(res, 404, { error: 'unknown command id' });
        }
        if (url.pathname === '/api/mirror/revoke' && req.method === 'POST') {
          mirror.revoke(String(req.headers['x-mirror-session'] || ''));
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
  server.listen(port, host, () => {
    try { if (typeof opts.onListening === 'function') opts.onListening(server.address()); } catch {}
  });
  server.mirror = mirror; // desktop: pairingCode() / newPairingCode() / revokeAll()
  return server;
}

module.exports = { start, createMirror, mirrorHtml };
