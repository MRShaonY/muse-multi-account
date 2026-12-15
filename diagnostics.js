// Muse Multi v1.0.29 — diagnostics log sanitizing for auto-upload.
//
// The user asked (2026-12-14) for the app log to upload itself to his
// Firebase so the assistant can read it without him relaying lines by
// hand. The uploaded document is ONE sanitized doc (diagnostics/{uid},
// overwritten each time): version, platform, the last ~300 log lines and
// today's event summary. Because the Firestore rule he pastes makes that
// single doc readable without login (so the assistant can fetch it),
// every line is sanitized HERE first:
//   - email addresses -> [email]
//   - URL query strings / fragments stripped (paths kept)
//   - tokens (Bearer ..., token=..., long hex/base64 blobs, and exact
//     known secrets like the companion token) -> [redacted]
//   - Windows/macOS/Linux home paths lose the user name
//   - quoted label text longer than 60 chars is truncated
//   - each line capped at 500 chars
// Timestamps, account names (Muse N), versions and short button labels
// are kept — they are the diagnostic value. Passwords are never logged
// anywhere in the app, so there is nothing of that kind to strip.
'use strict';
const crypto = require('crypto');

const MAX_LINES = 300;
const MAX_RECENT_EVENTS = 200; // v1.0.20 timestamped event log tail
const MAX_LINE_CHARS = 500;
const MAX_LABEL_CHARS = 60;

function truncateLabel(s) {
  const t = String(s || '');
  return t.length > MAX_LABEL_CHARS ? t.slice(0, MAX_LABEL_CHARS) + '…' : t;
}

function sanitizeLogLine(line, secrets) {
  let s = String(line == null ? '' : line);
  // Exact known secrets first (companion token, session tokens if known).
  for (const secret of secrets || []) {
    if (secret && String(secret).length >= 8) {
      s = s.split(String(secret)).join('[redacted]');
    }
  }
  // Email addresses (login lines carry the login email).
  s = s.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[email]');
  // URL query strings and fragments (paths are kept: /chat/... is fine,
  // ?token=... is not).
  s = s.replace(/(https?:\/\/[^\s"')\]]+?)[?#][^\s"')\]]*/g, '$1');
  // Bearer tokens and token= / token: values.
  s = s.replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [redacted]');
  s = s.replace(/\b(token|api[_-]?key|secret|password|passwd|authorization)\b(\s*[:=]\s*|\s+)[^\s"',\]]+/gi, '$1$2[redacted]');
  // Long hex / base64-looking blobs (session ids, hashes, tokens).
  // Timestamps, versions and short fingerprints do not match.
  s = s.replace(/\b[0-9a-fA-F]{32,}\b/g, '[redacted]');
  s = s.replace(/\b[A-Za-z0-9+/=_-]{40,}\b/g, (m) => (/[0-9]/.test(m) && /[A-Za-z]/.test(m) ? '[redacted]' : m));
  // Home-directory user names in paths.
  s = s.replace(/([A-Za-z]:\\Users\\)[^\\]+/g, '$1[user]');
  s = s.replace(/(\/home\/)[^/\s]+/g, '$1[user]');
  s = s.replace(/(\/Users\/)[^/\s]+/g, '$1[user]');
  // Quoted label text: keep short button labels, truncate long ones
  // (a long quoted string could be chat text, not a button).
  s = s.replace(/"([^"]*)"/g, (_m, inner) => `"${truncateLabel(inner)}"`);
  if (s.length > MAX_LINE_CHARS) s = s.slice(0, MAX_LINE_CHARS) + '…';
  return s;
}

function sanitizeLogLines(lines, secrets) {
  return (Array.isArray(lines) ? lines : [])
    .slice(-MAX_LINES)
    .map((l) => sanitizeLogLine(l, secrets))
    .filter((l) => l.trim().length > 0);
}

// Change-only uploads: hash of exactly what would be sent (lines +
// version + event summary when supplied), so an unchanged document is
// never re-written, while new event counters still flush on the
// existing upload triggers (v1.0.19).
function tailHash(version, lines, eventSummaryToday) {
  return crypto.createHash('sha256')
    .update(String(version || '') + '\n' + (lines || []).join('\n')
      + '\n' + JSON.stringify(eventSummaryToday || null))
    .digest('hex');
}

// v1.0.20: timestamped event entries {at, account, type, detail} ride
// in the diagnostics doc so the assistant can analyze delays/failures
// from Firebase. Entries are already fixed-label only (events.js), but
// sanitize again here: this doc is readable without login by design.
function sanitizeRecentEvents(entries, secrets) {
  if (!Array.isArray(entries)) return [];
  return entries.slice(-MAX_RECENT_EVENTS).map((e) => {
    if (!e || typeof e !== 'object') return null;
    const at = typeof e.at === 'string' && !Number.isNaN(Date.parse(e.at))
      ? new Date(e.at).toISOString() : null;
    const type = typeof e.type === 'string' && /^[a-z_]{3,40}$/.test(e.type) ? e.type : null;
    if (!at || !type) return null;
    return {
      at,
      account: e.account == null ? null
        : sanitizeLogLine(String(e.account).slice(0, 60), secrets),
      type,
      detail: sanitizeLogLine(String(e.detail || '').slice(0, 40), secrets),
    };
  }).filter(Boolean);
}

function buildDiagnosticsDoc({ version, uiVersion, platform, lines, eventSummaryToday, recentEvents, ram, tileViews, secrets, now }) {
  const cleanLines = sanitizeLogLines(lines, secrets);
  return {
    version: String(version || ''),
    uiVersion: String(uiVersion || ''),
    updatedAt: (now instanceof Date ? now : new Date()).toISOString(),
    platform: String(platform || ''),
    lines: cleanLines,
    eventSummaryToday: eventSummaryToday || null,
    recentEvents: sanitizeRecentEvents(recentEvents, secrets),
    // v1.0.28 shown-tile native-view state: bounds/visible/attached/
    // crashed + URL host/path only (query/fragment stripped here too).
    tileViews: Array.isArray(tileViews) ? tileViews.slice(0, 8).map(t => ({
      id: Number(t && t.id) || null,
      label: sanitizeLogLine(String((t && t.label) || '').slice(0, 24), secrets),
      status: ['loaded', 'loading', 'failed', 'sleeping'].includes(t && t.status) ? t.status : 'sleeping',
      bounds: t && t.bounds ? {
        x: Number(t.bounds.x) || 0, y: Number(t.bounds.y) || 0,
        width: Number(t.bounds.width) || 0, height: Number(t.bounds.height) || 0,
      } : null,
      visible: !!(t && t.visible),
      attached: !!(t && t.attached),
      crashed: !!(t && t.crashed),
      url: sanitizeLogLine(String((t && t.url) || '').split(/[?#]/)[0].slice(0, 120), secrets),
      placeholderMs: Math.max(0, Number(t && t.placeholderMs) || 0),
      childIndex: Number.isFinite(t && t.childIndex) ? t.childIndex : -1,
      childrenCount: Math.max(0, Number(t && t.childrenCount) || 0),
      shellChildIndex: Number.isFinite(t && t.shellChildIndex) ? t.shellChildIndex : -1,
      scaleFactor: Number.isFinite(t && t.scaleFactor) ? t.scaleFactor : 1,
      paint: ['ok', 'blank', 'unknown'].includes(t && t.paint) ? t.paint : 'unknown',
      removeCount: Math.max(0, Number(t && t.removeCount) || 0),
    })) : [],
    // v1.0.23 per-tile RAM: numbers + Muse N labels + shown/hidden only.
    ram: ram && Array.isArray(ram.tiles) ? {
      at: String(ram.at || ''),
      shellMB: Number.isFinite(ram.shellMB) ? ram.shellMB : null,
      totalMB: Number.isFinite(ram.totalMB) ? ram.totalMB : null,
      // v1.0.27 Lite model counts (numbers only): saved profiles vs
      // shown/live/sleeping views — RAM scales with live, not saved.
      lite: ram.lite && typeof ram.lite === 'object' ? {
        saved: Number(ram.lite.saved) || 0,
        shown: Number(ram.lite.shown) || 0,
        live: Number(ram.lite.live) || 0,
        hiddenAwake: Number(ram.lite.hiddenAwake) || 0,
        sleeping: Number(ram.lite.sleeping) || 0,
        maxShown: Number(ram.lite.maxShown) || 4,
        maxAccounts: Number(ram.lite.maxAccounts) || 100,
      } : null,
      tiles: ram.tiles.slice(0, 12).map(t => ({
        id: Number(t.id) || null,
        label: sanitizeLogLine(String(t.label || '').slice(0, 24), secrets),
        state: ['shown', 'hidden', 'parked'].includes(t.state) ? t.state : 'parked',
        ramMB: Number.isFinite(t.ramMB) ? t.ramMB : null,
        cpu: Number.isFinite(t.cpu) ? t.cpu : null,
      })),
    } : null,
  };
}

// Lines worth uploading promptly (within ~30s, debounced): an approval
// was detected/auto-allowed, or an update failed. The diagnostics
// upload's own log lines must never match (no self-trigger loop).
function isImportantLogLine(line) {
  const s = String(line || '');
  if (/\[diagnostics-upload\]/.test(s)) return false;
  return /\[(allow-detected|auto-allowed|bottom-nav|tile-view)\]/.test(s)
    || /install-failed|failed to install/i.test(s)
    || /\[update[^\]]*\][^\n]*(fail|error)/i.test(s);
}

module.exports = {
  MAX_LINES,
  MAX_RECENT_EVENTS,
  sanitizeRecentEvents,
  MAX_LINE_CHARS,
  MAX_LABEL_CHARS,
  truncateLabel,
  sanitizeLogLine,
  sanitizeLogLines,
  tailHash,
  buildDiagnosticsDoc,
  isImportantLogLine,
};
