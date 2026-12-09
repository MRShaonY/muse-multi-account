// Runs INSIDE each Muse WebContentsView (one per account).
// Watches the Muse page for an Allow / Approve / permission card and
// tells main.js, which flashes that tile and brings it to front.
//
// This is heuristic DOM watching, not a Muse API - Muse has no public
// API for approvals. If Muse changes its button text, update the matcher
// in looksLikeAllow() below (and the matching one in tryAutoAllow() in
// main.js — keep the two in sync).
const { ipcRenderer } = require('electron');

let lastSent = 0;

// A candidate is any visible element whose own text, aria-label or title
// contains "allow" or "approve" (short label, < 60 chars), plus the
// "waiting for approval" style phrases. Exact 'Allow'/'Approve' matches
// are included in the contains() check. Hidden elements never match.
function looksLikeAllow(el) {
  if (!el || el.offsetParent === null) return false; // hidden
  const vals = [el.innerText, el.getAttribute('aria-label'), el.getAttribute('title')];
  for (const v of vals) {
    const t = (v || '').trim().toLowerCase();
    if (t.length > 0 && t.length < 60 && (t.includes('allow') || t.includes('approve'))) return true;
  }
  const t = (el.innerText || '').trim().toLowerCase();
  if (!t) return false;
  return (
    t.includes('needs your approval') || t.includes('waiting for approval') ||
    (t.includes('confirm') && t.length < 30)
  );
}

function scan() {
  const now = Date.now();
  if (now - lastSent < 5000) return; // throttle: max 1 alert per 5s per view
  const els = document.querySelectorAll('button, [role="button"], a, input[type="button"], input[type="submit"]');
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
