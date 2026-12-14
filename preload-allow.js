// Runs INSIDE each Muse WebContentsView (one per account).
// Watches the Muse page for a real, clickable approval control and tells
// main.js, which flashes that tile and brings it to front.
//
// This is heuristic DOM watching, not a Muse API - Muse has no public
// API for approvals. The matcher must stay in sync with tryAutoAllow()
// in main.js.
//
// STRICT RULE (fix 2026-12-10, round 3): a flag must mean "a clickable
// approval control exists". The earlier matcher also fired on the words
// "confirm" / "waiting for approval" / "needs your approval" and on bare
// links — and it flagged a plain chat message ("Was this you? ... I
// won't do anything until your answer comes"), which is a conversational
// confirmation waiting for a TYPED reply, not a button. There was nothing
// to click, so the countdown ended "button not found" and the banner
// cried wolf. So now:
//   - only real controls: <button>, [role="button"], <input type=button|submit>;
//   - only the control's OWN label: innerText, aria-label, title, or an
//     <input> value — never textContent of a wrapping element, never
//     message text;
//   - NO "confirm" fallback, NO "waiting for approval" phrase match.
// The scan still pierces open shadow DOMs and same-origin iframes,
// because the permission card may be rendered inside either.
//
// ROUND 4 (2026-12-10) — the real Muse approval UI is NOT an
// Allow/Approve button at all. User photos prove it: the chat shows
// "A task needs review" with a "Review" link, and only AFTER clicking
// Review does an Approve/Decline detail appear. The old matcher only
// looked for "allow"/"approve", so it never flagged the Review link and
// the app said "No Allow waiting" while the user approved manually.
// So the matcher now has TWO kinds, Approve first, Review second:
//   - kind 'approve': label is a SHORT approval label (v1.0.13, below),
//     candidates <button>, [role="button"], <input type=button|submit>.
//   - kind 'review': label is EXACTLY "review" (case-insensitive,
//     trimmed). The Review control is a text link, so <a> IS a candidate
//     for review only. Exact match keeps this narrow — a "Review" link
//     elsewhere in the UI is unlikely, and Approve is always preferred
//     when both are visible.
// main.js then runs the two-stage flow: click Review, wait, click the
// Approve button that appears.
//
// LIMIT: auto-allow can only CLICK a button. If Muse asks a question in
// plain text and waits for a typed answer, there is no button and nothing
// can be auto-approved — the app now says so plainly instead of leaving
// "needs Allow" hanging. If Muse ever asks with a native (browser-level)
// permission prompt instead of an in-page button, no DOM scan can see it.
const { ipcRenderer } = require('electron');

let lastSent = 0;
let lastResolvedSent = 0; // throttle for 'allow-resolved' (round 5): once per 30s per view

const APPROVE_SELECTOR = 'button, [role="button"], input[type="button"], input[type="submit"]';
// Review is a text link, so <a> is a candidate for review only.
const REVIEW_SELECTOR = 'button, [role="button"], a, input[type="button"], input[type="submit"]';

// The control's own label: visible text, aria-label, title, or the value
// of an <input> button (inputs have no innerText). Never textContent —
// a wrapping element's textContent would include message text.
function textsOf(el) {
  return [el.innerText, el.getAttribute('aria-label'), el.getAttribute('title'), el.value];
}

// v1.0.13 false positive (user log 2026-12-14): Muse 3 kept detecting
// "সব ১০টা approve, ১৭ ডিসেম্বর সাজিয়ে দিন" — a long chat label that
// merely CONTAINS the word approve — and auto-allowed it twice. A real
// approval button label is short and STARTS with allow/approve (or
// always allow/approve): "Allow", "Approve", "Always allow",
// "Allow once", "Approve for this task". Long labels, labels with
// sentence punctuation, and labels where allow/approve appears
// mid-sentence never match. Keep in sync with main.js.
function isApprovalLabel(s) {
  if (!s || s.length > 32) return false;
  const core = s.replace(/^[\s\S]*?(?=(?:always )?(?:allow|approve)(?: |$))/, (m) => (/^[a-z]/.test(m) ? m : ''));
  if (core !== s && /^[a-z]/.test(s)) return false; // allow/approve mid-label
  const bare = core.replace(/[.!]+$/, '');
  if (/[,;:!?]/.test(bare)) return false; // sentence punctuation inside
  if (bare.split(' ').length > 5) return false;
  return /^(always )?(allow|approve)( |$)/.test(bare);
}

// Strict: returns the matched label, or '' when this is not a clickable
// approval control of the given kind.
function matchesKind(el, kind) {
  if (!el || el.offsetParent === null) return ''; // hidden
  for (const v of textsOf(el)) {
    const t = (v || '').trim().replace(/\s+/g, ' ').toLowerCase();
    if (kind === 'review') {
      if (t === 'review') return t; // exact — "Review" is a common word
    } else if (isApprovalLabel(t)) {
      return t;
    }
  }
  return '';
}

// Fingerprint of one approval request (v1.0.7): hash of the card text
// around the control, with status/time words stripped, so main.js can
// tell the SAME already-approved request (still visible on the
// permission page — suppress re-detection for 30s) from a genuinely
// NEW request (different action text — auto-approve immediately, even
// inside the 30s window). The loop must be: request -> approve ->
// return to chat -> next request -> approve -> return.
function fingerprintOf(el, label) {
  let best = '';
  let node = el;
  for (let depth = 0; depth < 7 && node; depth++, node = node.parentElement) {
    const t = ((node.innerText || node.textContent || '') + '').replace(/\s+/g, ' ').trim();
    if (t.length >= 30 && t.length <= 500) best = t;
    if (t.length > 500) break;
  }
  const core = (best || label || '')
    .toLowerCase()
    .replace(/allowed|declined|review|approve|decline|allow|just now|\d+\s*(m|min|h|hr|s|sec)\s*ago|a task needs/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  let h = 5381;
  for (let i = 0; i < core.length; i++) h = (((h << 5) + h) + core.charCodeAt(i)) >>> 0;
  return h.toString(36) + ':' + core.length;
}

// Scan one root (document, shadow root or iframe document) for a matching
// control of the given kind, piercing open shadow DOMs. Returns
// { label, fingerprint } or null.
function scanRoot(root, kind) {
  if (!root || !root.querySelectorAll) return null;
  const sel = kind === 'review' ? REVIEW_SELECTOR : APPROVE_SELECTOR;
  const els = root.querySelectorAll(sel);
  for (const el of els) {
    const m = matchesKind(el, kind);
    if (m) return { label: m, fingerprint: fingerprintOf(el, m) };
  }
  // Open shadow DOMs: the permission card may live inside a web component.
  const all = root.querySelectorAll('*');
  for (const el of all) {
    if (el.shadowRoot) {
      const hit = scanRoot(el.shadowRoot, kind);
      if (hit) return hit;
    }
  }
  return null;
}

function scanKind(kind) {
  let hit = scanRoot(document, kind);
  if (!hit) {
    // Same-origin iframes: cross-origin ones throw and are skipped.
    for (const f of document.querySelectorAll('iframe')) {
      try {
        if (f.contentDocument) { hit = scanRoot(f.contentDocument, kind); if (hit) break; }
      } catch {}
    }
  }
  return hit;
}

function scan() {
  const now = Date.now();
  if (now - lastSent < 5000) return; // throttle: max 1 alert per 5s per view
  // Approve first: if an Approve button is already visible, go straight
  // to it instead of opening the Review detail.
  let hit = scanKind('approve');
  let kind = 'approve';
  if (!hit) {
    hit = scanKind('review');
    kind = 'review';
  }
  if (hit) {
    lastSent = now;
    ipcRenderer.send('allow-detected', { kind, text: hit.label, fingerprint: hit.fingerprint });
    return;
  }
  // ROUND 5 — defensive cleanup: after an approval is granted, the
  // detail page shows "Allowed · just now" but no clickable control
  // remains. If the user approved inside the Muse page (not via the app's
  // Approve button), the app never learns about it and the Allow flag
  // would stick forever. Tell main.js the request looks resolved; main
  // clears the flag only when one is actually set and no countdown is
  // pending, and only while no Review/Approve control is visible
  // (checked above — controls are always preferred over this). The
  // "Allowed ·" pattern matches Muse's approval-history format, not
  // stray chat text. Throttled to once per 30s per view.
  if (now - lastResolvedSent >= 30000) {
    let resolved = false;
    try {
      const txt = document.body ? (document.body.innerText || '') : '';
      resolved = /allowed\s*·/i.test(txt);
    } catch {}
    if (resolved) {
      lastResolvedSent = now;
      ipcRenderer.send('allow-resolved', {});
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
