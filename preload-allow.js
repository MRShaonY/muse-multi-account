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
// of an <input> button (inputs have no innerText). textContent is only a
// fallback for the control's OWN text (v1.0.14): innerText needs rendered
// layout, which Chromium may defer while the window is occluded or
// minimized — exactly when detection used to lag minutes behind. The
// short-label matcher below still rejects anything that is not a short
// approval label, so a wrapping element's message text cannot match.
function textsOf(el) {
  return [el.innerText, el.textContent, el.getAttribute('aria-label'), el.getAttribute('title'), el.value];
}

// Is the control actually rendered? offsetParent is null for
// position:fixed elements (approval cards are often fixed overlays) and
// can be stale while occluded, so use client rects + computed style.
function isRendered(el) {
  try {
    if (!el.getClientRects || el.getClientRects().length === 0) return false;
    const cs = el.ownerDocument && el.ownerDocument.defaultView
      ? el.ownerDocument.defaultView.getComputedStyle(el) : null;
    if (cs && (cs.display === 'none' || cs.visibility === 'hidden')) return false;
    return true;
  } catch { return true; }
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

// v1.0.36 NO-WRONG-CLICK safeguards: a real approval control sits in
// an approval context (Decline/Deny beside it, or permission/review/
// request text around it). A lone "Allow" elsewhere (notifications,
// cookies, settings) is never clicked. Disabled controls never match.
function isDisabledControl(el) {
  return !!(el.disabled || (el.getAttribute && el.getAttribute('aria-disabled') === 'true'));
}
function hasApprovalContext(el) {
  let node = el;
  for (let depth = 0; depth < 10 && node; depth++, node = node.parentElement) {
    const t = ((node.innerText || node.textContent || '') + '').replace(/\s+/g, ' ').trim().toLowerCase();
    // v1.0.76 long card: context words may sit at the tail.
    if (/decline|deny|permission|needs review|needs approval|approval|requesting|wants to/.test(t.length > 4000 ? t.slice(0, 2000) + ' ' + t.slice(-2000) : t)) return true;
    if (t.length > 4000) break;
  }
  return false;
}

function matchesKind(el, kind) {
  if (!el || !isRendered(el) || isDisabledControl(el)) return ''; // not rendered/disabled
  if (!hasApprovalContext(el)) return ''; // v1.0.36 lone Allow elsewhere = never
  for (const v of textsOf(el)) {
    const t = (v || '').trim().replace(/\s+/g, ' ').toLowerCase();
    if (kind === 'review') {
      if (/^(review|review request|review approval|review this request|review the request)$/.test(t.replace(/[.!]+$/, ''))) return t; // v1.0.88 exact-ish variants, approval context required above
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
  let best = '', bestRawLen = 0, longBest = '', longRawLen = 0;
  let node = el;
  for (let depth = 0; depth < 7 && node; depth++, node = node.parentElement) {
    const t = ((node.innerText || node.textContent || '') + '').replace(/\s+/g, ' ').trim();
    // v1.0.76 long card: hash head+tail+length instead of discarding
    // cards over 500 chars (every long card hashed the bare label,
    // so distinct requests looked like the same approved one).
    // Prefer the largest card-sized ancestor (<=2000); only when
    // every ancestor is longer use the smallest long one's head+tail.
    if (t.length >= 30 && t.length <= 2000 && t.length > bestRawLen) {
      best = t; bestRawLen = t.length;
    } else if (t.length > 2000 && (!longBest || t.length < longRawLen)) {
      longBest = t.slice(0, 1000) + ' ' + t.slice(-1000); longRawLen = t.length;
    }
    if (t.length > 4000) break;
  }
  if (!best && longBest) { best = longBest; bestRawLen = longRawLen; }
  const core = (best || label || '')
    .toLowerCase()
    .replace(/allowed|declined|review|approve|decline|allow|just now|\d+\s*(m|min|h|hr|s|sec)\s*ago|a task needs/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  let h = 5381;
  for (let i = 0; i < core.length; i++) h = (((h << 5) + h) + core.charCodeAt(i)) >>> 0;
  return h.toString(36) + ':' + core.length + ':' + bestRawLen;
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


// v1.0.16: possible pending-approval indicator labels (see scan()).
let lastIndicatorCheckAt = 0;
let lastIndicatorSig = '';
let lastIndicatorSentAt = 0;
function collectIndicatorLabels(root, out) {
  if (!root || !root.querySelectorAll || out.length >= 10) return;
  for (const el of root.querySelectorAll(REVIEW_SELECTOR)) {
    if (out.length >= 10) return;
    if (!isRendered(el)) continue;
    for (const v of textsOf(el)) {
      const t = (v || '').trim().replace(/\s+/g, ' ');
      if (!t || t.length > 80) continue;
      const low = t.toLowerCase();
      if (!/review|approve|allow|pending|activity/.test(low)) continue;
      // The known approval card itself is allow-detected's job, and an
      // Always-allow toggle is part of that card — neither is an
      // "outside the card" indicator.
      if (/^(review|review request|review approval|review this request|review the request)$/.test(low) || isApprovalLabel(low)) continue; // v1.0.88
      if (/^always (allow|approve)/.test(low)) continue;
      const label = t.slice(0, 60);
      if (!out.includes(label)) out.push(label);
      break;
    }
  }
  for (const el of root.querySelectorAll('*')) {
    if (out.length >= 10) return;
    if (el.shadowRoot) collectIndicatorLabels(el.shadowRoot, out);
  }
}
function maybeReportIndicators(now) {
  if (now - lastIndicatorCheckAt < 3000) return;
  lastIndicatorCheckAt = now;
  const labels = [];
  try {
    collectIndicatorLabels(document, labels);
    if (labels.length < 10) {
      for (const f of document.querySelectorAll('iframe')) {
        try { if (f.contentDocument) collectIndicatorLabels(f.contentDocument, labels); } catch {}
        if (labels.length >= 10) break;
      }
    }
  } catch {}
  const sig = labels.join('|');
  // Resend an unchanged set every 30s: main only logs it for
  // Always-Allow-ON accounts, so an indicator that appeared BEFORE the
  // user turned Always Allow on must still get reported after. Main
  // dedupes identical sets for 5 minutes, so this cannot spam the log.
  if (sig === lastIndicatorSig && now - lastIndicatorSentAt < 30000) return;
  lastIndicatorSig = sig;
  if (labels.length) {
    lastIndicatorSentAt = now;
    ipcRenderer.send('tile-indicator', { labels, path: location.pathname || '/' });
  }
}

let scanTimer = null;
let lastScanAt = 0;
// Coalesce mutation bursts into at most one scan per 400ms (trailing).
// A streaming chat mutates constantly; scanning the whole DOM on every
// mutation batch wastes renderer CPU and can starve the very detection
// it feeds. 400ms keeps card detection effectively instant.
function scheduleScan() {
  if (scanTimer) return;
  const wait = Math.max(0, 400 - (Date.now() - lastScanAt));
  scanTimer = setTimeout(() => { scanTimer = null; scan(); }, wait);
}

function scan() {
  const now = Date.now();
  lastScanAt = now;
  if (now - lastSent < 5000) {
    // Alert throttle: max 1 alert per 5s per view — but retry right when
    // the window opens instead of waiting for the next mutation/interval,
    // so a card that appears inside the window is not delayed further.
    if (!scanTimer) {
      scanTimer = setTimeout(() => { scanTimer = null; scan(); }, 5000 - (now - lastSent) + 50);
    }
    return;
  }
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
    ipcRenderer.send('allow-detected', {
      kind, text: hit.label, fingerprint: hit.fingerprint,
      vis: document.visibilityState || 'unknown',
    });
    return;
  }
  // v1.0.16 tile-scan diagnostics (evidence only, never clicks): when no
  // approval card is detected, report labels that LOOK like a pending-
  // approval indicator (review/approve/allow/pending/activity) outside
  // the known card — e.g. a sidebar/activity badge while the tile shows
  // a different conversation (the 2026-12-14 missed-card case). Main
  // logs it only for Always-Allow-ON accounts. Throttled to one check
  // per 3s and sent only when the label set changes.
  maybeReportIndicators(now);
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
// v1.0.14 delayed-detection fix (user log 2026-12-14: 3rd approval card
// detected ~4m45s late while the app was background/occluded, then
// auto-allowed in 3s). Detection must not depend on the window being
// visible or focused:
//   - main.js creates tile views with backgroundThrottling:false, so
//     Chromium does not throttle this page's timers or freeze it while
//     occluded/minimized;
//   - the MutationObserver is the primary trigger (event-driven, not a
//     timer) and observes documentElement, so it survives a body swap
//     and covers portal containers appended anywhere in the tree;
//   - a 3s interval remains as backstop;
//   - visibility/focus/pageshow trigger an immediate scan, so anything
//     that appeared while hidden is caught the moment the page wakes.
const obs = new MutationObserver(() => scheduleScan());
let started = false;
function start() {
  if (started) return;
  started = true;
  const root = document.documentElement || document.body;
  if (root) obs.observe(root, { childList: true, subtree: true, attributes: false });
  setInterval(scan, 3000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) scan(); });
  window.addEventListener('focus', scan);
  window.addEventListener('pageshow', scan);
  scan();
}
if (document.documentElement) start();
else document.addEventListener('DOMContentLoaded', start);
