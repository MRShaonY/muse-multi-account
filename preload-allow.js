// Runs INSIDE each Muse WebContentsView (one per account).
// Watches the Muse page for an Allow / Approve / permission card and
// tells main.js, which flashes that tile and brings it to front.
//
// This is heuristic DOM watching, not a Muse API - Muse has no public
// API for approvals. If Muse changes its button text, update the list
// in looksLikeAllow() below.
const { ipcRenderer } = require('electron');

let lastSent = 0;

function looksLikeAllow(el) {
  if (!el || el.offsetParent === null) return false; // hidden
  const t = (el.innerText || el.getAttribute('aria-label') || '').trim().toLowerCase();
  if (!t) return false;
  return (
    t === 'allow' || t.startsWith('allow ') ||
    t === 'approve' || t.startsWith('approve ') ||
    t.includes('allow access') || t.includes('allow this') ||
    t.includes('needs your approval') || t.includes('waiting for approval') ||
    t.includes('confirm') && t.length < 30
  );
}

function scan() {
  const now = Date.now();
  if (now - lastSent < 5000) return; // throttle: max 1 alert per 5s per view
  const els = document.querySelectorAll('button, [role="button"], a');
  for (const el of els) {
    if (looksLikeAllow(el)) {
      lastSent = now;
      ipcRenderer.send('allow-detected');
      break;
    }
  }
}

// Account id is injected by main via URL query? Fallback: main sets it
// through webContents.executeJavaScript after load. If it is 0, main.js
// maps the sender webContents to its account - see note in README.
const obs = new MutationObserver(() => scan());
function start() {
  obs.observe(document.body, { childList: true, subtree: true, attributes: false });
  setInterval(scan, 3000);
}
if (document.body) start();
else document.addEventListener('DOMContentLoaded', start);
