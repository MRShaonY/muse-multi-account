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


// v1.0.76 STRUCTURED-ONLY upload: raw log lines are free-form (names,
// labels, paths, error text) and this doc is readable without login,
// so free-form text must never ride along. A line survives only as:
// timestamp + [tag] + Muse N + allowlisted key=value tokens whose
// values are short enum/number/coarse-path shaped. Everything else
// (quoted labels, names, URLs, prose) is dropped, not redacted.
const STRUCTURED_KEYS = new Set([
  'strategy','messages','connected','reason','thread','fetch','attempts',
  'composer','container','blocks','stored','guard','links','method','result',
  'finalPath','navButtons','navVisible','routesTried','routeHit','domTotal',
  'domButtons','domAnchors','domFrames','domShadow','bodyTextLen','readyState',
  'hostClass','profile','durationMs','nextDue','tier','live','sleeping','saved',
  'shown','hidden','version','status','count','total','ok','value','top',
  'demoted','changed','extracted','assistant','signIn','ax','pathClass',
  'overlay','clicks','place','delay','left','code','kind','source','why',
]);
function structuredLogLine(line) {
  const s = String(line == null ? '' : line);
  const m = s.match(/^(\d{4}-\d{2}-\d{2}T[0-9:.]+Z)\s+\[([a-z0-9-]{2,32})\](?:\s+Muse (\d+):)?\s*(.*)$/);
  if (!m) return null;
  const [, at, tag, claudeId, rest] = m;
  const tokens = [];
  for (const tok of String(rest || '').split(/\s+/)) {
    const kv = tok.match(/^([A-Za-z][A-Za-z0-9]*)=(.+)$/);
    if (!kv || !STRUCTURED_KEYS.has(kv[1])) continue;
    let v = kv[2].replace(/[,;]+$/, '');
    if (v.length > 120) continue;
    // enum/number/coarse-path/JSON-counts shapes only; no @, no quotes
    // with words, no free text.
    if (!/^[A-Za-z0-9._:\/+{}[\],-]+$/.test(v)) continue;
    if (/@/.test(v)) continue;
    tokens.push(kv[1] + '=' + v);
    if (tokens.length >= 24) break;
  }
  return at + ' [' + tag + ']' + (claudeId ? ' Muse ' + claudeId + ':' : '')
    + (tokens.length ? ' ' + tokens.join(' ') : '');
}
function structuredLogLines(lines) {
  return (Array.isArray(lines) ? lines : []).slice(-MAX_LINES)
    .map(structuredLogLine).filter(Boolean);
}
function structuredLabel(label, id) {
  const s = String(label || '');
  if (/^Muse \d+$/.test(s)) return s;
  return id ? 'Muse ' + id : '';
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
      // v1.0.76: account label only as Muse N; detail only when it is
      // a short enum/number token (no free-form text).
      account: e.account == null ? null : structuredLabel(e.account, null) || null,
      type,
      detail: /^[A-Za-z0-9._:\/ -]{0,40}$/.test(String(e.detail || ''))
        && !/@/.test(String(e.detail || '')) ? String(e.detail || '') : '',
    };
  }).filter(Boolean);
}


// Event summary: counts are fixed-shape already, but per-account keys
// are the owner's tile labels (free-form names). Re-key to Muse N.
function structuredEventSummary(summary) {
  if (!summary || typeof summary !== 'object') return null;
  const out = { ...summary };
  if (summary.accounts && typeof summary.accounts === 'object') {
    const accounts = {};
    let i = 0;
    for (const [key, account] of Object.entries(summary.accounts)) {
      i += 1;
      const idMatch = String(key).match(/#(\d+)\)?$/);
      const label = structuredLabel(account && account.label, idMatch && idMatch[1])
        || ('Muse ' + i);
      accounts[label] = account && typeof account === 'object'
        ? { ...account, label } : account;
    }
    out.accounts = accounts;
  }
  return out;
}

function buildDiagnosticsDoc({ version, uiVersion, platform, lines, eventSummaryToday, recentEvents, ram, tileViews, secrets, now }) {
  const cleanLines = structuredLogLines(lines); // v1.0.76 no raw lines
  return {
    version: String(version || ''),
    uiVersion: String(uiVersion || ''),
    updatedAt: (now instanceof Date ? now : new Date()).toISOString(),
    platform: String(platform || ''),
    lines: cleanLines,
    eventSummaryToday: structuredEventSummary(eventSummaryToday),
    recentEvents: sanitizeRecentEvents(recentEvents, secrets),
    // v1.0.28 shown-tile native-view state: bounds/visible/attached/
    // crashed + URL host/path only (query/fragment stripped here too).
    tileViews: Array.isArray(tileViews) ? tileViews.slice(0, 8).map(t => ({
      id: Number(t && t.id) || null,
      label: structuredLabel(t && t.label, t && t.id),
      status: ['loaded', 'loading', 'failed', 'sleeping'].includes(t && t.status) ? t.status : 'sleeping',
      bounds: t && t.bounds ? {
        x: Number(t.bounds.x) || 0, y: Number(t.bounds.y) || 0,
        width: Number(t.bounds.width) || 0, height: Number(t.bounds.height) || 0,
      } : null,
      visible: !!(t && t.visible),
      attached: !!(t && t.attached),
      crashed: !!(t && t.crashed),
      // coarse only: scheme+host, never a chat path/id
      url: (() => { try { const u = new URL(String((t && t.url) || '')); return u.protocol + '//' + u.host + '/'; } catch { return ''; } })(),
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
        label: structuredLabel(t.label, t.id),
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
  structuredLogLine, structuredLogLines, structuredLabel, structuredEventSummary,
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
