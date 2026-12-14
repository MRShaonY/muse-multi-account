// Muse Multi — Live Companion server (local network edition).
//
// Serves a mobile-friendly companion page on the home PC. Any browser on the
// same Wi-Fi / Tailscale network can open it with the token shown in the app
// and see the live account grid, press Allow, and toggle Always Allow — the
// work itself always runs on this PC. No Firebase is needed for this.
// For access from outside the home network, use Tailscale or a Cloudflare
// Tunnel pointing at this port. Firebase (cloud profile sync) is a separate
// layer in sync.js and is NOT required for the companion to work.
'use strict';
const http = require('http');

function esc(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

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
<p>Connected to your home PC. Work runs on the PC — this page only shows and controls it.</p>
<div class="card"><label>Token</label><input id="tok" type="password" placeholder="Paste the token from the app" value="">
<button onclick="load()">Connect</button> <span id="conn"></span></div>
<div id="grid"></div>
<div class="card"><button onclick="aaAll(true)">Always Allow All ON</button> <button class="ghost" onclick="aaAll(false)">Always Allow All OFF</button></div>
<script>
let T='';
async function api(p,m,b){const r=await fetch(p,{method:m||'GET',headers:{'x-token':T,'content-type':'application/json'},body:b?JSON.stringify(b):undefined});return r.json();}
async function load(){T=document.getElementById('tok').value.trim();const s=await api('/api/state');if(s.error){document.getElementById('conn').textContent='Wrong token';return;}document.getElementById('conn').textContent='Connected';render(s);setInterval(async()=>{const s2=await api('/api/state');if(!s2.error)render(s2);},3000);}
function render(s){const g=document.getElementById('grid');g.innerHTML='';s.accounts.forEach(a=>{const on=s.alwaysAllow.includes(a.id);const need=s.needsAllow.includes(a.id);const d=document.createElement('div');d.className='acc'+(need?' allow':'');d.innerHTML='<span class="dot" style="background:'+a.color+'"></span><span class="nm">'+a.name+(need?' — <b>Allow needed!</b>':'')+'</span><span class="'+(on?'on':'off')+'">'+(on?'Always Allow ON':'Always Allow OFF')+'</span>';const b1=document.createElement('button');b1.textContent=need?'Allow':'Allow';b1.onclick=async()=>{await api('/api/allow/'+a.id,'POST');load();};const b2=document.createElement('button');b2.className='ghost';b2.textContent=on?'Turn Always Allow OFF':'Turn Always Allow ON';b2.onclick=async()=>{await api('/api/always-allow/'+a.id,'POST',{value:!on});load();};d.appendChild(b1);d.appendChild(b2);g.appendChild(d);});}
</script></body></html>`;
}

function start(port, token, actions, version) {
  // v1.0.19 event counting: one companion_connect per client (IP +
  // user-agent) per app run — the state poll every 3s is not a new
  // connection or a user command. POST actions count by fixed type.
  const seenClients = new Set();
  const emitEvent = (type, id) => {
    try { if (actions && typeof actions.onEvent === 'function') actions.onEvent(type, id); } catch {}
  };
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'x-token, content-type');
    if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
    if (url.pathname === '/' || url.pathname === '/companion') {
      res.writeHead(200, { 'content-type': 'text/html' });
      return res.end(pageHtml(port, token, version));
    }
    if (req.headers['x-token'] !== token) {
      res.writeHead(401, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ error: 'unauthorized — paste the token from the Muse Multi app' }));
    }
    const body = await new Promise(resolve => {
      let data = '';
      req.on('data', c => { data += c; });
      req.on('end', () => { try { resolve(JSON.parse(data || '{}')); } catch { resolve({}); } });
    });
    try {
      if (url.pathname === '/api/state' && req.method === 'GET') {
        const clientKey = `${req.socket && req.socket.remoteAddress || ''}|${req.headers['user-agent'] || ''}`;
        if (!seenClients.has(clientKey)) {
          seenClients.add(clientKey);
          emitEvent('connect', null);
        }
        res.writeHead(200, { 'content-type': 'application/json' });
        return res.end(JSON.stringify(actions.getState()));
      }
      const mAllow = url.pathname.match(/^\/api\/allow\/(\d+)$/);
      if (mAllow && req.method === 'POST') {
        emitEvent('allow', Number(mAllow[1]));
        const ok = actions.allow(Number(mAllow[1]));
        res.writeHead(200, { 'content-type': 'application/json' });
        return res.end(JSON.stringify({ ok }));
      }
      const mAA = url.pathname.match(/^\/api\/always-allow\/(\d+)$/);
      if (mAA && req.method === 'POST') {
        emitEvent('always_allow', Number(mAA[1]));
        actions.alwaysAllow(Number(mAA[1]), !!body.value);
        res.writeHead(200, { 'content-type': 'application/json' });
        return res.end(JSON.stringify({ ok: true }));
      }
      if (url.pathname === '/api/always-allow-all' && req.method === 'POST') {
        emitEvent('always_allow_all', null);
        actions.alwaysAllowAll(!!body.value);
        res.writeHead(200, { 'content-type': 'application/json' });
        return res.end(JSON.stringify({ ok: true }));
      }
      const mC = url.pathname.match(/^\/api\/comment\/(\d+)$/);
      if (mC && req.method === 'POST') {
        emitEvent('comment', Number(mC[1]));
        const ok = await actions.comment(Number(mC[1]), String(body.text || ''));
        res.writeHead(200, { 'content-type': 'application/json' });
        return res.end(JSON.stringify({ ok }));
      }
      res.writeHead(404, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'not found' }));
    } catch (e) {
      res.writeHead(500, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: String(e && e.message || e) }));
    }
  });
  server.listen(port, '0.0.0.0');
  return server;
}

module.exports = { start };
