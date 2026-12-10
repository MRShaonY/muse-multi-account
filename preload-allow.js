// Runs INSIDE each Muse WebContentsView (one per account).
// Watches the Muse page for a real, clickable Allow / Approve button and
// tells main.js, which flashes that tile and brings it to front.
//
// This is heuristic DOM watching, not a Muse API - Muse has no public
// API for approvals. The matcher must stay in sync with tryAutoAllow()
// in main.js.
//
// STRICT RULE (fix 2026-12-10, round 3): a flag must mean "a clickable
// Allow/Approve button exists". The earlier matcher also fired on the
// words "confirm" / "waiting for approval" / "needs your approval" and
// on bare links — and it flagged a plain chat message ("Was this you?
// ... I won't do anything until your answer comes"), which is a
// conversational confirmation waiting for a TYPED reply, not a button.
// There was nothing to click, so the countdown ended "button not found"
// and the banner cried wolf. So now:
//   - only real controls: <button>, [role="button"], <input type=button|submit>
//     (bare <a> links are NOT candidates — a link is not an Allow button);
//   - only the control's OWN label: innerText, aria-label, title, or an
//     <input> value — never textContent of a wrapping element, never
//     message text;
//   - the label must contain "allow" or "approve" (under 60 chars).
//   - NO "confirm" fallback, NO "waiting for approval" phrase match.
// The scan still pierces open shadow DOMs and same-origin iframes,
// because the permission card may be rendered inside either.
//
// LIMIT: auto-allow can only CLICK a button. If Muse asks a question in
// plain text and waits for a typed answer, there is no button and nothing
// can be auto-approved — the app now says so plainly instead of leaving
// "needs Allow" hanging. If Muse ever asks with a native (browser-level)
// permission prompt instead of an in-page button, no DOM scan can see it.
const { ipcRenderer } = require('electron');

let lastSent = 0;

const CANDIDATE_SELECTOR = 'button, [role="button"], input[type="button"], input[type="submit"]';

// The control's own label: visible text, aria-label, title, or the value
// of an <input> button (inputs have no innerText). Never textContent —
// a wrapping element's textContent would include message text.
function textsOf(el) {
  return [el.innerText, el.getAttribute('aria-label'), el.getAttribute('title'), el.value];
}

// Strict: returns the matched label, or '' when this is not a clickable
// Allow/Approve button.
function matchesAllow(el) {
  if (!el || el.offsetParent === null) return ''; // hidden
  for (const v of textsOf(el)) {
    const t = (v || '').trim().toLowerCase();
    if (t.length > 0 && t.length < 60 && (t.includes('allow') || t.includes('approve'))) return t;
  }
  return '';
}

function labelOf(el) {
  for (const v of textsOf(el)) {
    const t = (v || '').trim();
    if (t) return t.length > 60 ? t.slice(0, 60) : t;
  }
  return el.tagName || 'element';
}

// Scan one root (document, shadow root or iframe document) for a matching
// button, piercing open shadow DOMs. Returns the matched label or ''.
function scanRoot(root) {
  if (!root || !root.querySelectorAll) return '';
  const els = root.querySelectorAll(CANDIDATE_SELECTOR);
  for (const el of els) {
    const m = matchesAllow(el);
    if (m) return m;
  }
  // Open shadow DOMs: the permission card may live inside a web component.
  const all = root.querySelectorAll('*');
  for (const el of all) {
    if (el.shadowRoot) {
      const m = scanRoot(el.shadowRoot);
      if (m) return m;
    }
  }
  return '';
}

function scan() {
  const now = Date.now();
  if (now - lastSent < 5000) return; // throttle: max 1 alert per 5s per view
  let label = scanRoot(document);
  if (!label) {
    // Same-origin iframes: cross-origin ones throw and are skipped.
    for (const f of document.querySelectorAll('iframe')) {
      try {
        if (f.contentDocument) { label = scanRoot(f.contentDocument); if (label) break; }
      } catch {}
    }
  }
  if (label) {
    lastSent = now;
    ipcRenderer.send('allow-detected', { text: label });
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
