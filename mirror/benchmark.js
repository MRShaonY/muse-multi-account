// 10 vs 100 sample-profile comparison for the mirror messaging client.
//   node mirror/benchmark.js
// Method (honest): real companion server in TEST mode on localhost;
// state/thread payload bytes measured on the wire (uncompressed JSON);
// idle traffic = 3s polling with stateHash (notModified tiny body) and
// without it, per minute; client render/memory measured in headless
// Electron (Xvfb) loading the standalone preview when available,
// otherwise a labelled Node-side estimate. Sample data is inert TEST.
'use strict';
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { start, mirrorHtml } = require('../companion');
const { fakeLaptop } = require('./fake-laptop');

const listen = srv => new Promise(r => srv.listening ? r() : srv.once('listening', r));

async function measureServer(samples) {
  const srv = start(0, 't', fakeLaptop({}).actions, '1.0.34', { laptopId: 'bench', testMode: true, sampleCount: samples });
  await listen(srv);
  const port = srv.address().port;
  const pair = await (await fetch(`http://127.0.0.1:${port}/api/mirror/pair`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ userId: 'test', code: srv.mirror.pairingCode() }),
  })).json();
  const h = { 'x-mirror-session': pair.sessionToken };
  const stateText = await (await fetch(`http://127.0.0.1:${port}/api/mirror/state`, { headers: h })).text();
  const state = JSON.parse(stateText);
  const idleText = await (await fetch(`http://127.0.0.1:${port}/api/mirror/state`, {
    headers: { ...h, 'x-state-hash': state.stateHash },
  })).text();
  const threadText = await (await fetch(`http://127.0.0.1:${port}/api/mirror/thread?profileId=sample-1`, { headers: h })).text();
  // Server-side state build time (median of 50).
  const sess = srv.mirror.auth({ headers: h });
  const times = [];
  for (let i = 0; i < 50; i++) { const t0 = process.hrtime.bigint(); srv.mirror.sanitizedState(sess); times.push(Number(process.hrtime.bigint() - t0) / 1e6); }
  times.sort((a, b) => a - b);
  srv.close();
  return {
    samples,
    pageBytes: Buffer.byteLength(mirrorHtml('1.0.34')),
    stateBytes: Buffer.byteLength(stateText),
    idlePollBytes: Buffer.byteLength(idleText),
    idleBytesPerMinWithHash: Buffer.byteLength(idleText) * 20,   // 3s poll
    idleBytesPerMinNoHash: Buffer.byteLength(stateText) * 20,
    threadBytes: Buffer.byteLength(threadText),
    stateBuildMsMedian: +times[25].toFixed(3),
  };
}

function measureClient(samples) {
  // Headless Electron render of the standalone preview; returns null if
  // Electron/Xvfb unavailable (caller then reports the estimate).
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-bench-'));
  const preview = path.join(tmp, 'preview.html');
  execFileSync(process.execPath, [path.join(__dirname, 'make-preview.js'), String(samples), preview], { stdio: 'pipe' });
  const runner = path.join(tmp, 'run.js');
  fs.writeFileSync(runner, `
const { app, BrowserWindow } = require('electron');
app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 420, height: 860, show: false,
    webPreferences: { nodeIntegration: false, contextIsolation: true } });
  const t0 = Date.now();
  await win.loadFile(${JSON.stringify(preview)});
  await new Promise(r => setTimeout(r, 600));
  const out = await win.webContents.executeJavaScript(\`(() => {
    const rows = document.querySelectorAll('.chatRow').length;
    const t1 = performance.now(); render(lastState); const renderMs = performance.now() - t1;
    const mem = (performance && performance.memory) ? performance.memory.usedJSHeapSize : null;
    return { rows, renderMs, usedJSHeapBytes: mem,
      domNodes: document.getElementsByTagName('*').length };
  })()\`);
  console.log('BENCHJSON ' + JSON.stringify({ loadMs: Date.now() - t0, ...out }));
  app.quit();
});`);
  const electron = path.join(__dirname, '..', 'node_modules', '.bin', 'electron');
  const out = execFileSync('xvfb-run', ['-a', electron, '--no-sandbox', runner], { timeout: 60000 }).toString();
  const line = out.split('\n').find(l => l.startsWith('BENCHJSON '));
  return line ? JSON.parse(line.slice(10)) : null;
}

(async () => {
  const results = [];
  for (const n of [10, 100]) {
    const server = await measureServer(n);
    let client = null, clientNote = 'headless Electron (Xvfb) preview render';
    try { client = measureClient(n); } catch (e) { clientNote = 'Electron measure failed: ' + String(e.message || e).slice(0, 160); }
    if (!client) {
      // Labelled estimate: page + retained state JSON + ~1.5KB DOM/row.
      client = { estimateOnly: true,
        retainedBytesEstimate: server.pageBytes + server.stateBytes + n * 1536 };
    }
    results.push({ ...server, client, clientNote });
  }
  console.log(JSON.stringify(results, null, 2));
})().catch(e => { console.error(e); process.exit(1); });
