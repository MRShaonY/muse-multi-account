// Muse Multi — real chat history extraction + host-side store (v1.0.35).
//
// The Surface laptop is the ONLY engine and login point. History is read
// from the account's own tile DOM on the laptop (executeJavaScript) with a
// strict whitelist: message text, sender role (user/assistant), timestamp
// when present, thread identity from the URL. No cookies, passwords,
// tokens, image/file URLs or HTML ever leave the tile. Unsupported
// content (image/file/audio/video) becomes a plain '[attachment]'
// placeholder — never silently stripped, never fetched.
//
// muse.ai DOM selectors are UNPROVEN on the VM (proxy-blocked), so the
// extractor tries several independent strategies and reports which one
// matched + per-strategy counts (diagnostics log, no message text), so a
// real-PC test shows what actually works. If extraction finds nothing on
// an unrecognised page the result is "unavailable" with a plain reason —
// history is never faked. Connected-empty requires an actual conversation
// surface (conversation URL/thread + composer + main/chat container). The
// empty muse.ai root / landing surface is history-not-loaded, never a
// connected empty chat (Hermes MD 02 gate, v1.0.39).
'use strict';
const crypto = require('crypto');

const MAX_MESSAGES = 50;      // latest N only
const MAX_TEXT = 4000;        // per-message character cap
const MAX_PREVIEW = 160;
const REASONS = ['tile-asleep', 'logged-out', 'history-not-loaded', 'extraction-empty', 'not-shared', 'tile-failed'];

// ------------------------------------------------------------------ script
// Runs inside the tile. Kept to a small DOM surface (querySelectorAll,
// innerText/textContent, getAttribute, className, location) so VM fixture
// tests can execute the exact same code against inert fake DOMs.
function extractorScript() {
  return `(() => {
  var MAXM = ${MAX_MESSAGES}, MAXT = ${MAX_TEXT};
  function all(root, sel) { try { return Array.prototype.slice.call(root.querySelectorAll(sel)); } catch (e) { return []; } }
  function attr(el, n) { try { return el.getAttribute ? el.getAttribute(n) : null; } catch (e) { return null; } }
  function cls(el) { return String(el.className || ''); }
  function rawText(el) {
    var t = '';
    try { t = el.innerText != null ? String(el.innerText) : String(el.textContent || ''); } catch (e) { t = ''; }
    return t.replace(/\\u00a0/g, ' ').replace(/[ \\t]+\\n/g, '\\n').replace(/\\n{3,}/g, '\\n\\n').trim();
  }
  function hasAttachment(el) {
    if (all(el, 'img, video, audio, iframe, embed, object').length) return true;
    var links = all(el, 'a');
    for (var i = 0; i < links.length; i++) {
      var h = String(attr(links[i], 'href') || '');
      if (/\\.(png|jpe?g|gif|webp|svg|pdf|docx?|xlsx?|pptx?|zip|mp3|mp4|wav|mov)(\\?|#|$)/i.test(h)) return true;
      if (attr(links[i], 'download') != null) return true;
    }
    if (all(el, '[data-testid*="attachment"], [class*="attachment"], [class*="file-chip"]').length) return true;
    return false;
  }
  function timestampOf(el) {
    var t = all(el, 'time')[0];
    var v = (t && (attr(t, 'datetime') || attr(t, 'data-timestamp'))) || attr(el, 'data-timestamp') || attr(el, 'data-time');
    if (!v) return null;
    var n = Number(v);
    if (isFinite(n) && n > 0) return n < 10000000000 ? n * 1000 : n;
    var d = Date.parse(v);
    return isFinite(d) ? d : null;
  }
  function roleFrom(s) {
    s = String(s || '').toLowerCase();
    if (/(^|[^a-z])(user|you|human|me|sender)([^a-z]|$)/.test(s)) return 'user';
    if (/(assistant|muse|bot|ai|model|reply)/.test(s)) return 'assistant';
    return null;
  }
  function toMessage(el, role) {
    if (!role) return null;
    var text = rawText(el);
    // Strip a leading speaker label the page may render ("You said:" etc.)
    text = text.replace(/^(you|user|muse|assistant)( said)?:\\s*/i, '');
    var att = hasAttachment(el);
    if (!text && att) text = '[attachment]';
    else if (text && att && text.indexOf('[attachment]') < 0) text = text + '\\n[attachment]';
    if (!text) return null;
    if (text.length > MAXT) text = text.slice(0, MAXT) + '…';
    return { role: role, text: text, at: timestampOf(el) };
  }
  function collect(els, roleOf) {
    var out = [], seen = [];
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      // Skip nested duplicates: an element inside an already-taken one.
      var nested = false;
      for (var j = 0; j < seen.length; j++) {
        try { if (seen[j] !== el && seen[j].contains && seen[j].contains(el)) { nested = true; break; } } catch (e) {}
      }
      if (nested) continue;
      var m = toMessage(el, roleOf(el));
      if (m) { out.push(m); seen.push(el); }
    }
    return out;
  }
  // Strategy 1: explicit data attributes (most reliable when present).
  var s1 = collect(
    all(document, '[data-message-author-role], [data-role="user"], [data-role="assistant"], [data-testid="user-message"], [data-testid="assistant-message"]'),
    function (el) { return roleFrom(attr(el, 'data-message-author-role') || attr(el, 'data-role') || attr(el, 'data-testid')); });
  // Strategy 2: semantic articles / log entries with speaker labels.
  var s2 = collect(
    all(document, 'article, [role="article"], [role="log"] > *, li[data-speaker]'),
    function (el) { return roleFrom(attr(el, 'aria-label') || attr(el, 'data-speaker') || cls(el)); });
  // Strategy 3: class-name message bubbles (broad, last resort).
  var s3 = collect(
    all(document, '[class*="user-message"], [class*="assistant-message"], [class*="message-bubble"], [class*="MessageBubble"], [class*="chat-message"], [class*="message-row"], [class*="MessageRow"]'),
    function (el) { return roleFrom(cls(el) + ' ' + (attr(el, 'aria-label') || '')); });

  var strategies = [
    { name: 'data-role', messages: s1 },
    { name: 'semantic-article', messages: s2 },
    { name: 'class-bubble', messages: s3 },
  ];
  var counts = {};
  strategies.forEach(function (s) { counts[s.name] = s.messages.length; });
  var best = strategies.filter(function (s) { return s.messages.length; })
    .sort(function (a, b) { return b.messages.length - a.messages.length; })[0] || null;

  var path = '', search = '';
  try { path = String(location.pathname || '/'); search = String(location.search || ''); } catch (e) {}
  var threadKey = 'main';
  var mPath = path.match(/\\/(?:chat|c|conversation|thread)\\/([A-Za-z0-9_-]{4,80})/);
  if (mPath) threadKey = mPath[1];
  else {
    var mQuery = search.match(/[?&](?:chatId|threadId|conversationId)=([A-Za-z0-9_-]{4,80})/);
    if (mQuery) threadKey = mQuery[1];
  }
  var conversationPath = !!mPath || threadKey !== 'main';
  var hasComposer = all(document, 'textarea, [contenteditable="true"]').length > 0;
  var hasChatContainer = all(document, '[data-testid*="chat"], [data-testid*="conversation"], [class*="chat-container"], [class*="conversation"], [class*="thread"]').length > 0;
  var hasMain = all(document, 'main, [role="main"]').length > 0 || hasChatContainer;
  var hasPassword = all(document, 'input[type="password"]').length > 0;
  var loginPage = hasPassword || /\\/(login|signin|sign-in|auth)(\\/|$)/i.test(path);
  var messages = best ? best.messages.slice(-MAXM) : [];
  return {
    strategy: best ? best.name : 'none',
    counts: counts,
    messages: messages,
    threadKey: threadKey,
    path: path.slice(0, 120),
    hasComposer: hasComposer,
    hasMain: hasMain,
    hasChatContainer: hasChatContainer,
    conversationPath: conversationPath,
    loginPage: loginPage,
    // Truly empty ONLY on a conversation surface. Root/landing with a
    // composer is no conversation loaded, not an empty chat.
    emptySurface: !best && !loginPage && conversationPath && hasComposer && hasMain,
  };
})()`;
}

// ------------------------------------------------------------- normalising
// Defence in depth on the host: re-validate everything the tile returned.
function normalizeExtraction(raw) {
  const r = (raw && typeof raw === 'object') ? raw : {};
  const counts = {};
  if (r.counts && typeof r.counts === 'object') {
    for (const k of Object.keys(r.counts).slice(0, 8)) counts[String(k).slice(0, 40)] = Math.max(0, Number(r.counts[k]) || 0);
  }
  const messages = [];
  for (const m of (Array.isArray(r.messages) ? r.messages : [])) {
    if (!m || typeof m !== 'object') continue;
    const role = m.role === 'user' ? 'user' : m.role === 'assistant' ? 'assistant' : null;
    if (!role) continue;
    let text = String(m.text == null ? '' : m.text)
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
      .trim();
    if (!text) continue;
    if (text.length > MAX_TEXT) text = text.slice(0, MAX_TEXT) + '…';
    let at = Number(m.at);
    if (!Number.isFinite(at) || at <= 0 || at > Date.now() + 86400000) at = null;
    messages.push({ role, text, at });
  }
  const capped = messages.slice(-MAX_MESSAGES);
  const threadKey = /^[A-Za-z0-9_-]{1,80}$/.test(String(r.threadKey || '')) ? String(r.threadKey) : 'main';
  const rawPath = String(r.path || '');
  const path = /^\/[A-Za-z0-9/_-]{0,119}$/.test(rawPath) ? rawPath : '';
  const conversationPath = threadKey !== 'main'
    || /\/(?:chat|c|conversation|thread)\/[A-Za-z0-9_-]{4,80}/.test(path);
  const base = {
    strategy: String(r.strategy || 'none').slice(0, 40),
    counts, threadKey, path, conversationPath,
    hasComposer: !!r.hasComposer, hasMain: !!r.hasMain,
    hasChatContainer: !!r.hasChatContainer, loginPage: !!r.loginPage,
  };
  if (base.loginPage && !capped.length) return { ...base, connected: false, reason: 'logged-out', messages: [] };
  if (capped.length) return { ...base, connected: true, reason: null, messages: capped };
  if (base.conversationPath && base.hasComposer && base.hasMain && !base.loginPage) {
    return { ...base, connected: true, reason: null, messages: [] }; // conversation open, truly empty
  }
  // No conversation loaded (root/landing/non-chat surface, or conversation
  // UI not rendered yet) vs a page we cannot recognise at all. Root with
  // composer+main is history-not-loaded, NEVER connected-empty.
  const reason = (base.hasComposer || base.hasMain || base.conversationPath || path === '/')
    ? 'history-not-loaded' : 'extraction-empty';
  return { ...base, connected: false, reason, messages: [] };
}

function messageKey(m) {
  return crypto.createHash('sha256')
    .update(m.role + '|' + (m.at || '') + '|' + m.text).digest('hex').slice(0, 16);
}

// ------------------------------------------------------------------- store
// Host-tracked per-profile history + lastSeen. Unread = assistant messages
// whose key is not in the seen multiset. First successful sync establishes
// the baseline (unread 0) so a long existing chat does not badge as all-new;
// only assistant messages arriving after that (or after mark-seen) count.
class HistoryStore {
  constructor() { this.byProfile = new Map(); }

  _entry(profileId) {
    let e = this.byProfile.get(profileId);
    if (!e) {
      e = { messages: [], connected: false, reason: 'history-not-loaded', strategy: 'none',
        counts: {}, threadKey: 'main', updatedAt: 0, preview: null, previewAt: null,
        previewKey: null, everConnected: false, baselineDone: false, seenKeys: [] };
      this.byProfile.set(profileId, e);
    }
    return e;
  }

  // Apply one normalised extraction. Returns the public snapshot.
  update(profileId, extraction, at = Date.now()) {
    const e = this._entry(profileId);
    e.strategy = extraction.strategy; e.counts = extraction.counts || {};
    e.threadKey = extraction.threadKey || e.threadKey;
    e.updatedAt = at;
    if (!extraction.connected) {
      // Unavailable: keep last-known preview/unread (marked stale by the
      // caller via connected=false), never invent messages.
      e.connected = false;
      e.reason = REASONS.includes(extraction.reason) ? extraction.reason : 'extraction-empty';
      return this.snapshot(profileId);
    }
    e.connected = true; e.reason = null; e.everConnected = true;
    e.messages = extraction.messages;
    const latest = e.messages[e.messages.length - 1] || null;
    if (latest) {
      const key = messageKey(latest);
      e.preview = latest.text.replace(/\s+/g, ' ').slice(0, MAX_PREVIEW);
      e.previewAt = latest.at || (key !== e.previewKey ? at : (e.previewAt || at));
      e.previewKey = key;
    } else { e.preview = null; e.previewAt = null; e.previewKey = null; }
    if (!e.baselineDone) { // first sync = baseline, not a flood of unread
      e.seenKeys = e.messages.filter(m => m.role === 'assistant').map(messageKey);
      e.baselineDone = true;
    }
    return this.snapshot(profileId);
  }

  // Mark unavailable without an extraction (asleep / failed / not shared).
  markUnavailable(profileId, reason) {
    const e = this._entry(profileId);
    e.connected = false;
    e.reason = REASONS.includes(reason) ? reason : 'extraction-empty';
    e.updatedAt = Date.now();
    return this.snapshot(profileId);
  }

  unreadOf(e) {
    if (!e.everConnected) return null;
    const seen = [...e.seenKeys];
    let unread = 0;
    for (const m of e.messages) {
      if (m.role !== 'assistant') continue;
      const i = seen.indexOf(messageKey(m));
      if (i >= 0) seen.splice(i, 1); else unread++;
    }
    return unread;
  }

  // Explicit host action: opening the conversation marks it seen.
  markSeen(profileId, at = Date.now()) {
    const e = this._entry(profileId);
    e.seenKeys = e.messages.filter(m => m.role === 'assistant').map(messageKey).slice(-200);
    e.baselineDone = true;
    return { ok: true, profileId, unread: e.connected ? this.unreadOf(e) : null, seenAt: at };
  }

  snapshot(profileId) {
    const e = this._entry(profileId);
    return {
      historyConnected: e.connected,
      historyReason: e.connected ? null : e.reason,
      preview: e.everConnected ? e.preview : null,
      previewAt: e.everConnected ? e.previewAt : null,
      previewStale: e.everConnected && !e.connected && e.preview != null,
      unread: e.connected ? this.unreadOf(e) : null, // unavailable != 0 unread
      threadKey: e.threadKey,
      strategy: e.strategy, counts: e.counts, messageCount: e.messages.length,
      updatedAt: e.updatedAt,
    };
  }

  thread(profileId) {
    const e = this._entry(profileId);
    const snap = this.snapshot(profileId);
    return {
      historyConnected: snap.historyConnected,
      historyReason: snap.historyReason,
      threadKey: e.threadKey,
      messages: e.connected ? e.messages.map(m => ({
        from: m.role === 'user' ? 'me' : 'them', role: m.role, text: m.text, at: m.at,
      })) : [],
    };
  }

  clear(profileId) { this.byProfile.delete(profileId); }

  // Persist ONLY lastSeen hashes (no message text) across restarts.
  serializeSeen() {
    const out = {};
    for (const [pid, e] of this.byProfile) {
      if (e.baselineDone) out[pid] = e.seenKeys.slice(-200);
    }
    return out;
  }
  restoreSeen(obj) {
    if (!obj || typeof obj !== 'object') return;
    for (const pid of Object.keys(obj).slice(0, 200)) {
      if (!Array.isArray(obj[pid])) continue;
      const e = this._entry(String(pid).slice(0, 80));
      e.seenKeys = obj[pid].filter(k => /^[0-9a-f]{16}$/.test(String(k))).slice(-200);
      e.baselineDone = true;
    }
  }
}

module.exports = { extractorScript, normalizeExtraction, HistoryStore, messageKey, MAX_MESSAGES, MAX_TEXT, REASONS };
