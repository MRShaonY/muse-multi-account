// Muse Multi — real chat history extraction + host-side store (v1.0.46 PRIVATE).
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
// connected empty chat (Hermes MD 02 gate, v1.0.40).
//
// v1.0.41 PRIVACY: the DOM-shape diagnostic emits ONLY allowlisted
// structural tokens (known tags/roles/aria keywords/class segments).
// Free-form aria-label / class / role / tag / id / data-* / alt / title
// values NEVER leave the tile or the host normaliser: anything not on
// the allowlist is counted as other=N with the value dropped. Hermes
// canary (aria-label="Canary Person private", class="CanaryAccount")
// proved the old prefix/token echo was unsafe to share.
//
// v1.0.42 PARITY: count-only [mirror-parity] diagnostic (visibleBlocks /
// extracted / excluded-by-fixed-category / roles incl. unknown /
// candidateDepths / scrollContainers / heightBuckets). Numbers and
// allowlisted keys ONLY — no text, names, URLs or credentials, enforced
// in the tile AND host normaliser/format (canary-tested). Extractor:
// UI controls/action cards excluded, nested wrappers counted once,
// virtualized items + long messages included, prose alone is NOT a role
// signal (unknown instead of guessing; alternation only from an anchor).
'use strict';
const crypto = require('crypto');

const MAX_MESSAGES = 50;      // latest N only (live/served)
const PERSIST_MAX_MESSAGES = 20; // v1.0.77 persisted cap per profile
const PERSIST_MAX_TEXT = 2000;   // v1.0.77 persisted chars per message
const PERSIST_MAX_TOTAL_CHARS = 600000; // v1.0.77 whole persisted history budget
const MAX_TEXT = 4000;        // per-message character cap
const MAX_PREVIEW = 160;
const REASONS = ['tile-asleep', 'logged-out', 'needs-login', 'history-not-loaded', 'extraction-empty', 'tile-failed']; // v1.0.56: no not-shared gate (owner UI, all accounts)
// v1.0.74 URGENT: v1.0.72 body-text fallback read document.body
// textContent, which includes inline <script>/<style> — minified JS/CSS
// was stored and served as assistant messages. Fallback REMOVED.
// isScriptLikeText purges already-stored junk + guards every intake.
// Strong signals only, so a real code answer in prose survives.
function isScriptLikeText(text) {
  const t = String(text || '');
  if (!t.trim()) return false;
  if (/__NEXT_DATA__|self\.__next_f|webpackChunk|sourceMappingURL|<\/?script\b|<\/?style\b/i.test(t)) return true;
  const cssRules = (t.match(/[.#][\w-]+\s*\{[^}]*:[^}]*\}/g) || []).length;
  if (cssRules >= 3) return true;
  if (t.length < 300) return false;
  const semis = (t.match(/;/g) || []).length;
  const braces = (t.match(/[{}]/g) || []).length;
  const jsWords = (t.match(/\b(function|var|let|const|return|=>|require|module\.exports)\b/g) || []).length;
  const spaces = (t.match(/ /g) || []).length;
  const spaceRatio = spaces / t.length;
  // Minified bundle chunk: dense ;{} , JS keywords, almost no spaces.
  if (semis >= 12 && braces >= 8 && jsWords >= 3 && spaceRatio < 0.08) return true;
  if (/^\s*(!function|\(function|self\.|window\.|document\.)/.test(t) && semis >= 6 && braces >= 4) return true;
  return false;
}
function purgeScriptMessages(messages) {
  return (Array.isArray(messages) ? messages : []).filter(m => m && !isScriptLikeText(m.text));
}
const STRATEGIES = ['data-role', 'semantic-article', 'class-bubble', 'aria-message', 'prose', 'repeated-siblings', 'text-blocks'];
// Parity allowlists: the ONLY keys that may appear in [mirror-parity].
const PARITY_EXCLUDED = ['nav', 'composer', 'controls', 'tooShort', 'duplicate', 'noAnchor', 'actionLine', 'timeOnly', 'capped'];
const PARITY_HEIGHTS = ['h0', 'h1', 'h2', 'h3', 'h4', 'h5'];
// Diagnostic allowlists: the ONLY tokens that may appear in [mirror-dom].
const DOM_TAGS = ['html','body','main','div','span','p','a','button','textarea','input','form','section','article','aside','nav','header','footer','ul','ol','li','img','svg','path','pre','code','blockquote','table','thead','tbody','tr','td','th','h1','h2','h3','h4','h5','h6','label','select','option','video','audio','iframe','time','br','hr','strong','em'];
const DOM_ROLES = ['main','navigation','banner','complementary','contentinfo','article','log','list','listitem','button','textbox','searchbox','combobox','listbox','option','menu','menuitem','menubar','toolbar','dialog','alert','status','img','link','heading','region','form','group','tab','tablist','tabpanel','switch','checkbox','radio','slider','progressbar','separator','presentation','none','document','application'];
const DOM_ARIA_WORDS = ['message','said','reply','response','user','assistant','send','attach','menu','search','chat','conversation','history','settings','close','back','copy','retry','edit','allow','approve','decline','composer','input','upload','download','share','delete','rename','new'];
const DOM_CLASS_WORDS = ['message','chat','composer','prose','markdown','bubble','user','assistant','scroll','container','thread','conversation','history','sidebar','nav','header','footer','main','content','text','input','button','avatar','row','item','list','panel','card','dialog','menu','toolbar','action','copy','retry','edit','send','attach','file','image','code','block','quote','table','flex','grid','hidden','visible','relative','absolute','overflow','rounded','border','shadow','wrapper','inner','outer','area','region','section','title','label','icon','badge','chip','banner','modal','overlay','dropdown','tooltip'];

// ------------------------------------------------------------------ script
// Runs inside the tile. Kept to a small DOM surface (querySelectorAll,
// innerText/textContent, getAttribute, className, location) so VM fixture
// tests can execute the exact same code against inert fake DOMs.
function extractorScript() {
  return `(() => {
  var MAXM = ${MAX_MESSAGES}, MAXT = ${MAX_TEXT};
  function all(root, sel) {
    // v1.0.66: pierce shadow roots + same-origin iframes. Approval
    // scans always did; history did not — a conversation rendered
    // inside a shadow root / iframe was invisible (zero extraction,
    // 'No messages yet' on live v1.0.65 while chat was on screen).
    var out = [], seen = typeof Set !== 'undefined' ? new Set() : null, seenArr = [];
    function add(list) {
      for (var i = 0; i < list.length; i++) {
        // v1.0.76 Set dedupe (indexOf was O(n^2) on huge DOMs)
        if (seen) { if (!seen.has(list[i])) { seen.add(list[i]); out.push(list[i]); } }
        else if (seenArr.indexOf(list[i]) < 0) { seenArr.push(list[i]); out.push(list[i]); }
      }
    }
    function scan(r, depth) {
      if (!r || depth > 6) return;
      try { add(Array.prototype.slice.call(r.querySelectorAll(sel))); } catch (e) {}
      var els = [];
      try { els = Array.prototype.slice.call(r.querySelectorAll('*')); } catch (e) {}
      for (var i = 0; i < els.length; i++) {
        var el = els[i];
        try { if (el.shadowRoot) scan(el.shadowRoot, depth + 1); } catch (e) {}
        try {
          if (String(el.tagName || '').toLowerCase() === 'iframe' && el.contentDocument) {
            scan(el.contentDocument, depth + 1);
          }
        } catch (e) {}
      }
    }
    scan(root, 0);
    return out;
  }
  // Cache the deep universe once per extraction; all() above stays
  // the fallback for roots/matchers the cache cannot serve.
  var _deepAll = null;
  var _allPlain = all;
  function deepUniverse() {
    if (_deepAll) return _deepAll;
    _deepAll = _allPlain(document, '*');
    return _deepAll;
  }
  all = function (root, sel) {
    try {
      var uni = deepUniverse();
      if (root === document) {
        if (sel === '*') return uni.slice();
        if (!uni.length || !uni[0].matches) return _allPlain(root, sel);
        return uni.filter(function (el) {
          try { return el.matches ? el.matches(sel) : false; } catch (e) { return false; }
        });
      }
      if (root && root.contains) {
        var containsDeep = function (el) {
          // v1.0.67: cross BOTH boundaries — shadow host AND same-origin
          // iframe frameElement. v1.0.66 crossed shadow only, so every
          // all(el, ...) / in-scope check for an element inside an
          // iframe stopped at the inner document and broad/text
          // strategies never saw the inner chat.
          var n = el, hops = 0;
          while (n && hops++ < 80) {
            if (n === root) return true;
            if (n.parentElement) { n = n.parentElement; continue; }
            var nxt = null;
            try {
              var pn = n.parentNode || n.parent;
              if (pn && pn.host) nxt = pn.host;
              else if (pn && pn.defaultView && pn.defaultView.frameElement) nxt = pn.defaultView.frameElement;
              else if (pn && pn.tagName) nxt = pn;
              if (!nxt) {
                var rn = n.getRootNode && n.getRootNode();
                if (rn && rn.host) nxt = rn.host;
                else if (rn && rn.defaultView && rn.defaultView.frameElement) nxt = rn.defaultView.frameElement;
              }
              if (!nxt && n.ownerDocument && n.ownerDocument.defaultView
                  && n.ownerDocument.defaultView.frameElement
                  && (n === n.ownerDocument.documentElement || n === n.ownerDocument.body)) {
                nxt = n.ownerDocument.defaultView.frameElement;
              }
            } catch (e) {}
            n = nxt || n.parent || null;
          }
          try { return root.contains(el); } catch (e) { return false; }
        };
        var sub = uni.filter(function (el) { return el !== root && containsDeep(el); });
        if (sel === '*') return sub;
        var matched = sub.filter(function (el) {
          try { return el.matches ? el.matches(sel) : false; } catch (e) { return false; }
        });
        // Fixture DOMs may lack matches(): fall back to plain scan.
        if (!matched.length && sub.length && !sub[0].matches) return _allPlain(root, sel);
        return matched;
      }
    } catch (e) {}
    return _allPlain(root, sel);
  };
  function attr(el, n) { try { return el.getAttribute ? el.getAttribute(n) : null; } catch (e) { return null; } }
  function cls(el) { return String(el.className || ''); }
  var NON_TEXT = { script: 1, style: 1, noscript: 1, template: 1, link: 1, meta: 1, title: 1, head: 1 };
  function textExcluding(el) {
    // v1.0.74: textContent includes <script>/<style> descendants —
    // never read them. Walk childNodes, skip non-text subtrees.
    var tg = String((el && el.tagName) || '').toLowerCase();
    if (!el || NON_TEXT[tg]) return '';
    var kids = [];
    try { kids = Array.prototype.slice.call(el.childNodes || el.children || []); } catch (e) {}
    if (!kids.length) {
      try { return String(el.textContent || ''); } catch (e) { return ''; }
    }
    var out = [];
    if (typeof el.ownText === 'string' && el.ownText) out.push(el.ownText);
    for (var i = 0; i < kids.length; i++) {
      var k = kids[i];
      if (k.nodeType === 3) { out.push(String(k.textContent || '')); continue; }
      if (k.tagName) {
        if (NON_TEXT[String(k.tagName).toLowerCase()]) continue;
        out.push(textExcluding(k));
        try { if (k.shadowRoot) out.push(textExcluding(k.shadowRoot)); } catch (e) {}
      } else if (k.childNodes) out.push(textExcluding(k));
    }
    return out.join('\\n');
  }
  function rawText(el) {
    if (!el || NON_TEXT[String(el.tagName || '').toLowerCase()]) return '';
    var t = '';
    // If script/style descendants exist, innerText cannot be trusted
    // to exclude them in every surface — use the excluding walk.
    var hasNonText = false;
    try { hasNonText = all(el, 'script, style, noscript, template').length > 0; } catch (e) {}
    if (hasNonText) t = textExcluding(el);
    else { try { t = el.innerText != null ? String(el.innerText) : ''; } catch (e) { t = ''; } }
    // v1.0.65: innerText needs rendered layout — Chromium defers it
    // while the tile is tray-hidden / occluded / 0x0, returning ''
    // for a populated chat (every block read empty, extraction zero,
    // 'No messages yet' on live v1.0.64). textContent is the fallback
    // whenever innerText is empty (preload-allow v1.0.14 same lesson).
    if (!t.trim()) {
      t = textExcluding(el);
      // v1.0.67: textContent excludes shadow-root text. A message
      // bubble that is (or wraps) a shadow host read empty and was
      // dropped. Append shadow text of el + descendants (only on the
      // textContent path — innerText already includes shadow text).
      // Iframe document text is NOT appended to the frame element:
      // inner blocks are extracted as themselves, never as one blob.
      try {
        var hosts = [el].concat(all(el, '*'));
        for (var hi = 0; hi < hosts.length; hi++) {
          var sr = hosts[hi] && hosts[hi].shadowRoot;
          if (sr) t += '\\n' + textExcluding(sr);
        }
      } catch (e) {}
    }
    return t.replace(/\\u00a0/g, ' ').replace(/[ \\t]+\\n/g, '\\n').replace(/\\n{3,}/g, '\\n\\n').trim();
  }
  var COMPOSER_SEL = 'textarea, [contenteditable="true"], [contenteditable=""], [contenteditable="plaintext-only"], [role="textbox"]';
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
    // Token-exact only (v1.0.44): substring matching made 'ai' inside
    // container/main/available label every block assistant (Hermes
    // MD 02: roles user:0 assistant:24 vs real 6/18).
    var toks = String(s || '').replace(/([a-z])([A-Z])/g, '$1 $2')
      .toLowerCase().split(/[^a-z]+/).filter(Boolean);
    var has = function (w) { return toks.indexOf(w) >= 0; };
    if (has('user') || has('you') || has('human') || has('sender')) return 'user';
    if (has('assistant') || has('muse') || has('bot') || has('ai') || has('model')) return 'assistant';
    return null;
  }
  var ACTION_WORDS = 'copy|retry|edit|share|delete|regenerate|like|dislike|download|upload|attach|send|stop|continue|more|options|allow|decline|approve|deny|review|always allow';
  var ACTION_LINE = new RegExp('^(' + ACTION_WORDS + ')(\\\\s*[·|•/\\\\-]\\\\s*(' + ACTION_WORDS + '))*$', 'i');
  function isActionLine(line) { return ACTION_LINE.test(String(line || '').trim()); }
  // v1.0.61: time/date-only text is a timestamp label, never a message.
  // It must not become a standalone bubble or shift role alternation.
  var MONTHS = 'jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?';
  var TIME_ONLY = new RegExp('^(?:'
    + '\\\\d{1,2}:\\\\d{2}(?:\\\\s*[ap]m)?'
    + '|(?:today|yesterday|tomorrow)(?:\\\\s+(?:at\\\\s+)?\\\\d{1,2}:\\\\d{2}(?:\\\\s*[ap]m)?)?'
    + '|(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)'
    + '|(?:' + MONTHS + ')\\\\s+\\\\d{1,2}(?:,?\\\\s+\\\\d{4})?(?:\\\\s*(?:,|at|·)\\\\s*\\\\d{1,2}:\\\\d{2}(?:\\\\s*[ap]m)?)?'
    + '|\\\\d{1,2}\\\\s+(?:' + MONTHS + ')(?:\\\\s+\\\\d{4})?(?:\\\\s*(?:,|at|·)\\\\s*\\\\d{1,2}:\\\\d{2}(?:\\\\s*[ap]m)?)?'
    + '|\\\\d{4}-\\\\d{2}-\\\\d{2}(?:[T ]\\\\d{1,2}:\\\\d{2}(?::\\\\d{2})?)?'
    + '|\\\\d{1,2}/\\\\d{1,2}/\\\\d{2,4}(?:\\\\s+\\\\d{1,2}:\\\\d{2}(?:\\\\s*[ap]m)?)?'
    + ')$', 'i');
  function isTimeOnlyText(s) { return TIME_ONLY.test(String(s || '').trim()); }
  function timeLabelOf(el) {
    var times = all(el, 'time');
    for (var i = 0; i < times.length; i++) {
      var tt = rawText(times[i]);
      if (isTimeOnlyText(tt)) return tt.trim();
    }
    var lines = rawText(el).split('\\n').map(function (l) { return l.trim(); }).filter(Boolean);
    for (var j = 0; j < lines.length; j++) {
      if (isTimeOnlyText(lines[j]) && (j === 0 || j === lines.length - 1)) return lines[j];
    }
    return null;
  }
  function dedupeLines(lines) {
    var out = [], lastNonBlank = null;
    lines.forEach(function (l) {
      var t = l.trim();
      if (t && t === lastNonBlank) return; // consecutive duplicate line
      out.push(l);
      if (t) lastNonBlank = t;
    });
    return out;
  }
  function cleanText(el) {
    var btns = buttonTexts(el).map(function (b) { return b.trim(); }).filter(Boolean);
    var btnSet = {};
    btns.forEach(function (b) { btnSet[b.toLowerCase()] = true; });
    var lines = rawText(el).split('\\n')
      .filter(function (l) { return !isActionLine(l); });
    lines = dedupeLines(lines);
    // Strip trailing option/button-label lines and a trailing
    // time-only line (the label is kept separately via timeLabelOf).
    while (lines.length) {
      var last = lines[lines.length - 1].trim();
      if (!last) { lines.pop(); continue; }
      if (btnSet[last.toLowerCase()] || isTimeOnlyText(last)) { lines.pop(); continue; }
      break;
    }
    var text = dedupeLines(lines).join('\\n').trim();
    // Button labels may arrive inline (no newline, fake/compact DOM):
    // strip a trailing run matching this block's own button labels,
    // longest first, repeatedly (option buttons merged at the end).
    var hasTimeNode = all(el, 'time').length > 0
      || all(el, '*').some(function (n) { return isTimeOnlyText(rawText(n)); });
    var sorted = btns.slice().sort(function (a, b) { return b.length - a.length; });
    var changed = true;
    while (changed && text) {
      changed = false;
      for (var i = 0; i < sorted.length; i++) {
        var b = sorted[i];
        if (text.length > b.length && text.slice(-b.length) === b
            && /[\\s\\n]/.test(text[text.length - b.length - 1])) {
          text = text.slice(0, -b.length).trim(); changed = true; break;
        }
      }
      // Inline trailing time label after prose (space-joined DOM),
      // only when a real time node exists in the block — prose that
      // merely ends in a clock time keeps it.
      var tm = hasTimeNode ? text.match(/^(.*\\S)\\s+(\\d{1,2}:\\d{2}\\s*[ap]m)$/i) : null;
      if (tm && tm[1].length >= 2) { text = tm[1].trim(); changed = true; }
    }
    return text;
  }
  function isActionOnly(el) {
    var lines = rawText(el).split('\\n').map(function (l) { return l.trim(); }).filter(Boolean);
    return lines.length > 0 && lines.every(isActionLine);
  }
  function buttonTexts(el) {
    return all(el, 'button, [role="button"]').map(function (b) { return rawText(b); }).filter(Boolean);
  }
  // UI control / toolbar / action-or-approval card, not a message bubble.
  // A bubble that merely CONTAINS a small Copy/Retry toolbar stays a
  // message (action lines are stripped); a block whose substance is its
  // buttons, or an approval card, is a control.
  function isScrollContainer(el) {
    var kids = 0;
    try { kids = (typeof kidsOf === 'function' ? kidsOf(el) : (el.children || [])).length; }
    catch (e) { kids = (el.children || []).length; }
    return (el.scrollHeight || 0) > (el.clientHeight || 0) + 50 && kids >= 2;
  }
  function isControlEl(el) {
    var t = String(el.tagName || '').toLowerCase();
    var role = String(attr(el, 'role') || '').toLowerCase();
    var c = cls(el).toLowerCase();
    if (/^(button|input|select)$/.test(t)) return true;
    if (/^(main|body|html)$/.test(t)) return false;
    // A scroll container holding bubbles + an approval card is a
    // container, not a control (its kids are classified individually).
    try { if (typeof isScrollContainer === 'function' && isScrollContainer(el)) return false; } catch (e) {}
    if (/^(toolbar|menubar|menu|tablist)$/.test(role)) return true;
    if (/(toolbar|action-bar|actions-bar|message-actions|control-bar|action-card|approval-card|permission-card|tool-card|button-row|button-group)/.test(c)) return true;
    var btns = buttonTexts(el);
    if (!btns.length) return false;
    var text = rawText(el), btnChars = btns.join(' ').length;
    var approval = btns.some(function (b) { return /^(allow|decline|approve|deny|always allow|review)$/i.test(b.trim()); });
    if (approval && text.length <= 240) return true;
    // v1.0.61: assistant prose carrying option buttons / a link card
    // is a message, not a control, however long the option labels are.
    var proseNodes = all(el, '[class*="prose"], [class*="markdown"]');
    for (var pi = 0; pi < proseNodes.length; pi++) {
      if (cleanText(proseNodes[pi]).length >= 40) return false;
    }
    if (btns.length >= 2 && btnChars >= text.length * 0.5) return true;
    if (btns.length >= 1 && btnChars >= text.length * 0.8 && text.length <= 80) return true;
    return false;
  }
  function toMessage(el, role) {
    if (!role) return null;
    var text = cleanText(el);
    // Strip a leading speaker label the page may render ("You said:" etc.)
    text = text.replace(/^(you|user|muse|assistant)( said)?:\\s*/i, '');
    var att = hasAttachment(el);
    if (!text && att) text = '[attachment]';
    else if (text && att && text.indexOf('[attachment]') < 0) text = text + '\\n[attachment]';
    if (!text || isTimeOnlyText(text)) return null; // time label, not a message
    if (text.length > MAXT) text = text.slice(0, MAXT) + '…';
    var at = timestampOf(el);
    // Visible time label only when no real timestamp: shown as-is,
    // never converted to a fabricated date/first-seen time.
    return { role: role, text: text, at: at, atLabel: at ? null : timeLabelOf(el) };
  }
  var _ordEls = null;
  function ordOf(el) {
    if (!_ordEls) _ordEls = all(document, '*');
    var i = _ordEls.indexOf(el);
    return i < 0 ? 999999 : i;
  }
  // v1.0.67: Node.contains does not cross shadow/iframe boundaries;
  // a wrapper in the top document containing an inner-chat block (or
  // vice versa) must still count as nested for dedupe/overlap.
  function containsDeepOf(a, b) {
    if (!a || !b) return false;
    if (a === b) return true;
    try { if (a.contains && a.contains(b)) return true; } catch (e) {}
    var n = b, hops = 0;
    while (n && hops++ < 80) {
      if (n === a) return true;
      var nxt = null;
      try {
        if (n.parentElement) nxt = n.parentElement;
        else {
          var pn = n.parentNode || n.parent;
          if (pn && pn.host) nxt = pn.host;
          else if (pn && pn.defaultView && pn.defaultView.frameElement) nxt = pn.defaultView.frameElement;
          else if (pn && pn.tagName) nxt = pn;
          if (!nxt) {
            var rn = n.getRootNode && n.getRootNode();
            if (rn && rn.host) nxt = rn.host;
            else if (rn && rn.defaultView && rn.defaultView.frameElement) nxt = rn.defaultView.frameElement;
          }
          if (!nxt && n.ownerDocument && n.ownerDocument.defaultView
              && n.ownerDocument.defaultView.frameElement
              && (n === n.ownerDocument.documentElement || n === n.ownerDocument.body)) {
            nxt = n.ownerDocument.defaultView.frameElement;
          }
        }
      } catch (e) {}
      n = nxt || n.parent || null;
    }
    return false;
  }
  function collect(els, roleOf) {
    var out = [], seen = [];
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      if (isControlEl(el)) continue;
      // Nested duplicates count once, whichever order they arrive in:
      // a child of a taken block is skipped; a parent of a taken block
      // replaces it (the wrapper is the fuller bubble).
      var nested = false;
      for (var j = seen.length - 1; j >= 0; j--) {
        try {
          if (seen[j] !== el && containsDeepOf(seen[j], el)) { nested = true; break; }
          if (seen[j] !== el && containsDeepOf(el, seen[j])) { seen.splice(j, 1); out.splice(j, 1); }
        } catch (e) {}
      }
      if (nested) continue;
      var m = toMessage(el, roleOf(el));
      if (m) { m._ord = ordOf(el); out.push(m); seen.push(el); }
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


  // ---- v1.0.40 broader strategies (real muse.ai DOM missed s1-s3) ----
  function tagOf(el) { return String(el.tagName || '').toLowerCase(); }
  function parentOf(el) {
    // v1.0.67: cross same-origin iframe boundary via frameElement
    // (v1.0.66 crossed shadow hosts only). Without this, inMain /
    // excluded / depth / ancestor-role walks for inner-chat elements
    // stopped at the inner <html> and broad+text strategies (which
    // require inMain) could never see an iframe-rendered chat, even
    // though all() listed its elements.
    try {
      if (el.parentElement) return el.parentElement;
      var pn = el.parentNode || el.parent;
      if (pn) {
        if (pn.host) return pn.host; // shadow root
        if (pn.defaultView && pn.defaultView.frameElement) return pn.defaultView.frameElement;
        if (pn.tagName) return pn;
      }
      var rn = el.getRootNode && el.getRootNode();
      if (rn && rn.host) return rn.host;
      if (rn && rn.defaultView && rn.defaultView.frameElement) return rn.defaultView.frameElement;
      var doc = el.ownerDocument;
      if (doc && doc.defaultView && doc.defaultView.frameElement
          && (el === doc.documentElement || el === doc.body)) {
        return doc.defaultView.frameElement;
      }
    } catch (e) {}
    return el.parent || null;
  }
  // Children across boundaries: shadow-root children and iframe-body
  // children are the host/frame element's conversation children.
  function kidsOf(el) {
    try {
      if (el.shadowRoot && el.shadowRoot.children) {
        return Array.prototype.slice.call(el.shadowRoot.children);
      }
      if (String(el.tagName || '').toLowerCase() === 'iframe'
          && el.contentDocument && el.contentDocument.body) {
        return Array.prototype.slice.call(el.contentDocument.body.children || []);
      }
    } catch (e) {}
    return Array.prototype.slice.call(el.children || []);
  }
  function rectOf(el) {
    try { var r = el.getBoundingClientRect && el.getBoundingClientRect();
      return r ? { left: r.left || 0, right: r.right || 0, width: r.width || 0, top: r.top || 0, height: r.height || 0 } : null;
    } catch (e) { return null; }
  }
  function styleOf(el) {
    try { return (typeof getComputedStyle === 'function') ? getComputedStyle(el) : null; } catch (e) { return null; }
  }
  function excludedReason(el) {
    var n = el, hops = 0;
    while (n && hops++ < 12) {
      var t = tagOf(n), role = String(attr(n, 'role') || ''), c = cls(n).toLowerCase();
      if (t === 'nav' || t === 'aside' || t === 'header' || t === 'footer') return 'nav';
      if (/^(navigation|banner|complementary)$/.test(role)) return 'nav';
      if (/^(menubar|toolbar)$/.test(role)) return 'controls';
      if (/(sidebar|side-nav|sidenav|topbar|app-header)/.test(c)) return 'nav';
      if (/(^|[\\s_-])composer([\\s_-]|$)/.test(c)) return 'composer';
      n = parentOf(n);
    }
    return null;
  }
  function excluded(el) { return !!excludedReason(el); }
  function hasComposerInside(el) { return all(el, COMPOSER_SEL).length > 0; }
  function signalRole(el) {
    var r = roleFrom(attr(el, 'data-message-author-role') || attr(el, 'data-role')
      || attr(el, 'data-speaker') || attr(el, 'aria-label') || '');
    if (r) return r;
    var imgs = all(el, 'img');
    for (var i = 0; i < imgs.length; i++) {
      r = roleFrom(attr(imgs[i], 'alt') || attr(imgs[i], 'aria-label') || '');
      if (r) return r;
    }
    var first = rawText(el).split('\\n')[0] || '';
    if (/^(you|user|me)$/i.test(first.trim())) return 'user';
    if (/^(muse|assistant|ai)$/i.test(first.trim())) return 'assistant';
    return roleFrom(cls(el));
  }
  function isProse(el) {
    return /(^|[\\s_-])(prose|markdown|md-content|rendered-markdown)([\\s_-]|$)/i.test(cls(el))
      || all(el, '[class*="prose"], [class*="markdown"]').length > 0;
  }
  var allEls = all(document, '*');
  if (!allEls.length) allEls = all(document, 'div, section, article, li, p, main');
  var mainEl = all(document, 'main, [role="main"]')[0] || all(document, 'body')[0] || document;
  var bodyEl = all(document, 'body')[0] || document;
  // v1.0.43: muse.ai renders the conversation at the SPA root and it
  // may sit OUTSIDE the first <main> (Hermes MD 02: tile paint ok, 24
  // visible blocks, extraction visibleBlocks=0). Scope starts at main;
  // if the broad strategies find nothing there, re-run scoped to body
  // (nav/aside/composer/controls still excluded by classify/excluded).
  var scopeEl = mainEl;
  function inMain(el) {
    if (scopeEl === document) return true;
    var n = el, hops = 0;
    while (n && hops++ < 30) { if (n === scopeEl) return true; n = parentOf(n); }
    return false;
  }
  // v1.0.64 page context, computed BEFORE the broad strategies.
  // Root cause of the MD 02 regression: assistant prose in its own
  // wrapper (no user anchor in the same sibling/signature group) was
  // dropped as unknown/noAnchor, while a user-only strategy
  // (data-testid/class user bubbles) won best-by-count — web chat
  // showed only the owner's green messages. Prose is assistant when
  // the PAGE is a logged-in conversation (composer + conversation
  // path / chat container / already-extracted messages), never on a
  // logged-out intro/landing (needsLogin, no fake intro messages).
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
  var hasComposer = all(document, COMPOSER_SEL).length > 0; // v1.0.65: role=textbox / contenteditable variants count (send path already did)
  var hasChatContainer = all(document, '[data-testid*="chat"], [data-testid*="conversation"], [data-testid*="message"], [class*="chat"], [class*="conversation"], [class*="thread"], [class*="message-list"], [role="log"]').length > 0;
  var hasMain = all(document, 'main, [role="main"]').length > 0 || hasChatContainer;
  var hasPassword = all(document, 'input[type="password"]').length > 0;
  var loginPage = hasPassword || /\\/(login|signin|sign-in|auth)(\\/|$)/i.test(path);
  // A sign-in/get-started button or intro heading INSIDE a message
  // (assistant prose quoting one) is chat content, not a logged-out
  // landing signal — v1.0.62 counted those and could flip a real
  // logged-in chat to needs-login, emptying its history.
  function inMessageContent(el) {
    var n = el, hops = 0;
    while (n && hops++ < 12) {
      var c = cls(n);
      if (/(^|[\\s_-])(prose|markdown|message-bubble|chat-message|user-message|assistant-message)([\\s_-]|$)/i.test(c)) return true;
      var dr = String(attr(n, 'data-message-author-role') || attr(n, 'data-role') || '');
      if (/^(user|assistant)$/i.test(dr)) return true;
      n = parentOf(n);
    }
    return false;
  }
  var signInButtons = all(document, 'button, [role="button"], a').filter(function (b) {
    if (inMessageContent(b)) return false;
    var bt = rawText(b).trim();
    return bt.length <= 40 && /^(sign in|log in|login|sign up|get started|continue with .+)$/i.test(bt);
  }).length;
  var headingText = all(document, 'h1, h2, h3').filter(function (h) {
    return !inMessageContent(h);
  }).map(function (h) { return rawText(h); }).join(' ');
  var introHeading = /(guided tour|learn more about muse|welcome to muse|meet muse|get to know muse|discover muse)/i.test(headingText);
  // Sign-in with no composer is needs-login only with no conversation
  // surface at all: a chat container whose composer has not rendered
  // yet (just-woken sleeping tile) is a transient, not a logout.
  var needsLogin = loginPage
    || (signInButtons > 0 && introHeading)
    || (signInButtons > 0 && !hasComposer && !conversationPath && !hasChatContainer);
  // v1.0.65: break the circular gate — v1.0.64 required composer AND
  // (conversationPath | chatContainer | s1-s3 already extracted), so a
  // logged-in SPA-root chat whose container/composer shape was not
  // recognised never established context and prose stayed unknown
  // (zero extraction). Composer + main + NO sign-in button is itself
  // a logged-in signal; a landing/intro carries sign-in/get-started
  // and stays needs-login / no-context, so no fake intro messages.
  var loggedInChatContext = !needsLogin && hasComposer
    && (conversationPath || hasChatContainer || s1.length + s2.length + s3.length > 0
      || (signInButtons === 0 && hasMain));
  // Strategy 4: aria-labelled messages + role=log/listitem entries.
  var candidateBlocks = 0, candidateTextChars = 0, parityPartial = null;
  function broadStrategies() {
  var s4 = collect(allEls.filter(function (el) {
    if (excluded(el) || !inMain(el) || hasComposerInside(el) || isControlEl(el)) return false;
    var label = String(attr(el, 'aria-label') || '');
    var role = String(attr(el, 'role') || '');
    if (/message|said|reply|response/i.test(label) && signalRole(el)) return true;
    if ((role === 'listitem' || role === 'log') && signalRole(el)) return true;
    return false;
  }), signalRole);
  // Strategy 5: markdown/prose containers. Prose alone is NOT a role
  // signal (v1.0.42): no signal = unknown, never guessed assistant.
  // Unsignalled prose can still be extracted by the candidate pipeline
  // below via alternation from a known anchor.
  var s5 = collect(allEls.filter(function (el) {
    if (excluded(el) || !inMain(el) || hasComposerInside(el) || isControlEl(el)) return false;
    if (!/(^|[\\s_-])(prose|markdown|md-content|rendered-markdown)([\\s_-]|$)/i.test(cls(el))) return false;
    if (cleanText(el).length < 2) return false;
    // v1.0.64: prose in a logged-in conversation is assistant even
    // with no user anchor in its group (dominant user bubble still
    // wins inside bubbleRole); prose with no chat context (landing)
    // stays unknown, never guessed.
    return !!signalRole(el)
      || (loggedInChatContext && bubbleRole(el, true) === 'assistant');
  }), function (el) {
    return signalRole(el) || (loggedInChatContext ? bubbleRole(el, true) : null);
  });
  // Strategy 6 + parity (v1.0.42): candidate-block pipeline over ALL
  // repeated-sibling groups in main (not just the single best parent),
  // merged without overlap so nested wrappers / virtualized items /
  // long messages count once and missed bubbles in a second group are
  // included. Every classified candidate block lands in exactly one
  // parity bucket: extracted, or excluded{nav,composer,controls,
  // tooShort,duplicate,noAnchor,actionLine}. Roles: signal/alignment,
  // then alternation only from a known anchor; no anchor = unknown
  // (counted noAnchor, never guessed, never served).
  function depthOf(el) {
    var d = 0, n = el;
    while (n && n !== scopeEl && d < 30) { d++; n = parentOf(n); }
    return d;
  }
  function heightBucket(el) {
    var h = blockHeight(el);
    if (!h || h < 1) return 'h0';
    if (h < 40) return 'h1';
    if (h < 100) return 'h2';
    if (h < 250) return 'h3';
    if (h < 600) return 'h4';
    return 'h5';
  }
  function alignmentRole(el, par) {
    var st = styleOf(el), c = cls(el).toLowerCase();
    if (st && (st.marginLeft === 'auto' || st.alignSelf === 'flex-end'
      || st.justifyContent === 'flex-end' || st.textAlign === 'right')) return 'user';
    if (/(justify-end|items-end|self-end|ml-auto|text-right)/.test(c)) return 'user';
    if (/(self-start|text-left)/.test(c)) return 'assistant';
    var kr = rectOf(el), pr = par ? rectOf(par) : null;
    if (kr && pr && pr.width > 0 && kr.width > 0 && kr.width < pr.width * 0.92) {
      var center = (kr.left + kr.right) / 2, pc = (pr.left + pr.right) / 2;
      if (center > pc + pr.width * 0.08) return 'user';
      if (center < pc - pr.width * 0.08) return 'assistant';
    }
    return null;
  }
  function hasProse(el) {
    if (/(^|[\\s_-])(prose|markdown|md-content|rendered-markdown)([\\s_-]|$)/i.test(cls(el))) return true;
    return all(el, '[class*="prose"], [class*="markdown"]').length > 0;
  }
  // Bubble-style role (v1.0.44, coverage fix v1.0.61): a right-aligned
  // or rounded-bg descendant counts as a user bubble ONLY when it
  // covers most of the block text. Assistant prose containing a nested
  // rounded link card / option buttons / right-aligned action row was
  // flipping to user (owner screenshot) because ANY such descendant
  // counted. Prose/markdown = assistant in chat context unless a
  // dominant user bubble wraps it (user markdown in a bubble).
  // Prose with no chat context stays unknown (never guessed).
  function bubbleRole(el, chatContext) {
    var nodes = [el].concat(all(el, '*'));
    var blockLen = Math.max(1, cleanText(el).length);
    var prose = false, dominantUser = false;
    var er = rectOf(el);
    for (var i = 0; i < nodes.length; i++) {
      var n = nodes[i], c = cls(n).toLowerCase(), st = styleOf(n);
      if (/(^|[\\s_-])(prose|markdown|md-content|rendered-markdown)([\\s_-]|$)/.test(c)) prose = true;
      var rightAligned = /(justify-end|items-end|self-end|ml-auto|text-right)/.test(c)
        || (st && (st.marginLeft === 'auto' || st.alignSelf === 'flex-end'
          || st.justifyContent === 'flex-end'));
      var rounded = /(^|[\\s_-])rounded/.test(c)
        || (st && parseFloat(st.borderRadius) >= 8);
      var bg = /(^|[\\s_-])bg-/.test(c) && !/bg-transparent/.test(c);
      if (!bg && st && st.backgroundColor
        && !/transparent|rgba\\(0,\\s*0,\\s*0,\\s*0\\)/.test(st.backgroundColor)) bg = true;
      var nr = rectOf(n);
      if (er && nr && er.width > 0 && nr.width > 0 && nr.width < er.width * 0.85
        && nr.right >= er.right - er.width * 0.04
        && nr.left > er.left + er.width * 0.25) rightAligned = true;
      if (rightAligned || (rounded && bg)) {
        var cover = cleanText(n).length / blockLen;
        if (cover >= 0.55) dominantUser = true;
      }
    }
    if (dominantUser) return 'user';
    if (prose) return chatContext ? 'assistant' : null;
    return null;
  }
  // Preliminary role for a candidate: explicit signal, dominant user
  // bubble, or alignment — but alignment never overrides prose (a
  // prose block defers to the chat-context pass, where it is
  // assistant; without context it stays unknown, not user).
  function prelimRole(el, par) {
    var r = signalRole(el) || bubbleRole(el);
    if (r) return r;
    if (hasProse(el)) return null;
    return alignmentRole(el, par) || alignmentRole(el, parentOf(el));
  }
  // v1.0.44 real rendered height: max of rect/offset/scroll/client of
  // block AND descendants (collapsed wrapper rect reported h1 for a
  // 1126-char message). Text-length floor only when measurement is
  // implausibly small for the text (diagnostic bucket, not content).
  function blockHeight(el) {
    var h = 0, nodes = [el].concat(all(el, '*'));
    for (var i = 0; i < nodes.length; i++) {
      var n = nodes[i], r = rectOf(n);
      h = Math.max(h, r ? r.height : 0, n.offsetHeight || 0,
        n.clientHeight || 0, Math.min(n.scrollHeight || 0, 10000));
    }
    var chars = cleanText(el).length;
    if (chars > 300 && h < 40) h = Math.max(h, Math.ceil(chars / 90) * 22);
    return h;
  }
  function classifyKid(k) {
    var reason = excludedReason(k);
    if (reason) return { el: k, cat: reason };
    if (hasComposerInside(k)) return { el: k, cat: 'composer' };
    if (isControlEl(k)) return { el: k, cat: 'controls' };
    if (isActionOnly(k)) return { el: k, cat: 'actionLine' };
    // Time/date-only block: never a message (it shifted alternation
    // and rendered as a standalone '1:00 PM' bubble). Label is kept
    // so the pipeline can attach it to the adjacent message.
    var rawLines = rawText(k).split('\\n').map(function (l) { return l.trim(); }).filter(Boolean);
    if (rawLines.length && rawLines.every(isTimeOnlyText)) {
      return { el: k, cat: 'timeOnly', timeLabel: rawLines.join(' ') };
    }
    var text = cleanText(k);
    if (isTimeOnlyText(text)) return { el: k, cat: 'timeOnly', timeLabel: text.trim() };
    if (text.length < 2 && !hasAttachment(k) && !(text.length === 1 && signalRole(k))) {
      return { el: k, cat: 'tooShort' };
    }
    // Containers are not blocks: a scroll area (or a wrapper holding
    // one) is descended into via its own group, never counted itself.
    if (isScrollContainer(k)) return { el: k, cat: 'container' };
    var inner = all(k, '*');
    for (var i = 0; i < inner.length; i++) {
      if (isScrollContainer(inner[i])) return { el: k, cat: 'container' };
    }
    return { el: k, cat: 'plausible', text: text };
  }
  function overlaps(a, b) {
    return a === b || containsDeepOf(a, b) || containsDeepOf(b, a);
  }
  function candidatePipeline() {
    candidateBlocks = 0; candidateTextChars = 0; parityPartial = null;
    var excludedCounts = { nav: 0, composer: 0, controls: 0, tooShort: 0,
      duplicate: 0, noAnchor: 0, actionLine: 0, timeOnly: 0, capped: 0 };
    var depths = {}, heights = { h0: 0, h1: 0, h2: 0, h3: 0, h4: 0, h5: 0 };
    var scrollContainers = 0;
    allEls.forEach(function (el) {
      if (inMain(el) && isScrollContainer(el)) scrollContainers++;
    });
    var parents = [], seenP = [];
    allEls.forEach(function (el) {
      var par = parentOf(el);
      if (par && seenP.indexOf(par) < 0) { seenP.push(par); parents.push(par); }
    });
    var groups = [];
    parents.forEach(function (par) {
      if (!inMain(par) || excluded(par) || isControlEl(par)) return;
      var kids = kidsOf(par).filter(function (k) {
        return !/^(script|style|link|meta|title)$/.test(tagOf(k));
      });
      if (kids.length < 2) return;
      var classified = kids.map(classifyKid);
      var plausible = classified.filter(function (x) { return x.cat === 'plausible'; });
      if (plausible.length < 2) return;
      var total = plausible.reduce(function (a, x) { return a + x.text.length; }, 0);
      var known = plausible.filter(function (x) { return prelimRole(x.el, par); }).length;
      if (total < 40 && !(known >= 2 && total >= 4)) return;
      var virtual = plausible.filter(function (x) {
        return attr(x.el, 'data-index') != null || attr(x.el, 'aria-posinset') != null
          || String(attr(x.el, 'role') || '') === 'listitem';
      }).length;
      var cappedChars = plausible.reduce(function (a, x) {
        return a + Math.min(x.text.length, 1000);
      }, 0);
      var score = cappedChars + known * 500 + virtual * 200
        + (isScrollContainer(par) ? 300 : 0) - depthOf(par) * 10;
      groups.push({ par: par, classified: classified, plausible: plausible,
        total: total, known: known, score: score });
    });
    groups.sort(function (a, b) { return b.score - a.score; });
    var accepted = [], acceptedEls = [];
    groups.forEach(function (g) {
      if (accepted.length >= 5 || acceptedEls.length >= 250) return;
      var clash = g.classified.some(function (x) {
        return x.cat !== 'container' && acceptedEls.some(function (e) { return overlaps(e, x.el); });
      });
      if (clash) return;
      accepted.push(g);
      g.classified.forEach(function (x) {
        if (x.cat !== 'container') acceptedEls.push(x.el);
      });
    });
    // v1.0.43 signature fallback: blocks each in their own wrapper (no
    // repeated-sibling parent) but sharing a tag+class signature, with
    // known role anchors. v1.0.64: ALWAYS considered and merged when
    // non-overlapping — MD 02 shape is user bubbles sharing one
    // signature and assistant prose sharing another, each in its own
    // wrapper; the old only-if-nothing-accepted rule kept whichever
    // group won and dropped the other role entirely. Landing/sidebar
    // repeats without anchors (and no logged-in chat context) still
    // never count.
    {
      var sigMin = loggedInChatContext ? 2 : 4;
      var sigMap = {};
      allEls.forEach(function (el) {
        if (!inMain(el)) return;
        var sig = tagOf(el) + '|' + cls(el);
        if (!cls(el)) return;
        (sigMap[sig] = sigMap[sig] || []).push(el);
      });
      var sigGroups = [];
      Object.keys(sigMap).forEach(function (sig) {
        var els = sigMap[sig];
        if (els.length < sigMin) return;
        var classified = els.map(classifyKid)
          .filter(function (x) { return x.cat === 'plausible'; });
        // outermost only: drop nested duplicates of a kept block
        var kept = [];
        classified.forEach(function (x) {
          if (kept.some(function (k) { return overlaps(k.el, x.el); })) return;
          kept.push(x);
        });
        if (kept.length < sigMin) return;
        var known = kept.filter(function (x) {
          return prelimRole(x.el, parentOf(x.el))
            || (loggedInChatContext && bubbleRole(x.el, true));
        }).length;
        var total = kept.reduce(function (a, x) { return a + x.text.length; }, 0);
        if (known < (loggedInChatContext ? 1 : 2) || total < 80) return;
        sigGroups.push({ par: parentOf(kept[0].el), classified: kept,
          plausible: kept, total: total, known: known, score: total + known * 500 });
      });
      sigGroups.sort(function (a, b) { return b.score - a.score; });
      sigGroups.forEach(function (g) {
        if (accepted.length >= 8) return;
        var clash = g.classified.some(function (x) {
          return accepted.some(function (a) {
            return a.classified.some(function (y) { return overlaps(y.el, x.el); });
          });
        });
        if (!clash) accepted.push(g);
      });
    }
    var messages = [], unknown = 0, seenIdentity = [];
    accepted.forEach(function (g) {
      // Duplicate virtualized renders: same identity, or same
      // role+text+timestamp, counted once.
      // Attach time/date-only siblings to the adjacent message in DOM
      // order: a clock label after a message belongs to it; a date
      // separator (or a label before any message) belongs to the next.
      var pendingLabel = null;
      g.classified.forEach(function (x) {
        if (x.cat === 'timeOnly' && x.timeLabel) {
          var prev = null;
          for (var pi = g.plausible.length - 1; pi >= 0; pi--) {
            if (allEls.indexOf(g.plausible[pi].el) < allEls.indexOf(x.el)) { prev = g.plausible[pi]; break; }
          }
          if (prev && !prev.timeLabel && /\\d{1,2}:\\d{2}/.test(x.timeLabel)) prev.timeLabel = x.timeLabel;
          else pendingLabel = x.timeLabel;
        } else if (x.cat === 'plausible' && pendingLabel && !x.timeLabel) {
          x.timeLabel = pendingLabel; pendingLabel = null;
        }
      });
      var seq = [];
      g.plausible.forEach(function (x) {
        var idv = attr(x.el, 'data-message-id') || attr(x.el, 'data-id')
          || attr(x.el, 'aria-posinset') || attr(x.el, 'data-index');
        var ts = timestampOf(x.el);
        var key = idv != null && String(idv) !== '' ? 'id:' + String(idv)
          : (ts ? 'ts:' + ts + ':' + x.text.slice(0, 200) : null);
        if (key && seenIdentity.indexOf(key) >= 0) { x.cat = 'duplicate'; return; }
        if (key) seenIdentity.push(key);
        seq.push(x);
      });
      var prelim = seq.map(function (x) { return prelimRole(x.el, g.par); });
      // Prose = assistant once chat context is established by any
      // known anchor in the same group OR by the page being a
      // logged-in conversation (v1.0.64: assistant prose in its own
      // wrapper/group has no user anchor beside it); prose with no
      // chat context at all stays unknown.
      var chatCtx = loggedInChatContext || prelim.some(function (r) { return !!r; });
      var roles = seq.map(function (x, i) {
        return prelim[i] || bubbleRole(x.el, chatCtx);
      });
      var anchor = -1;
      for (var i = 0; i < roles.length; i++) if (roles[i]) { anchor = i; break; }
      if (anchor < 0) {
        seq.forEach(function (x) { x.cat = 'noAnchor'; unknown++; });
        return;
      }
      seq.forEach(function (x, idx) {
        var role = roles[idx] || (((idx - anchor) % 2 === 0) ? roles[anchor]
          : (roles[anchor] === 'user' ? 'assistant' : 'user'));
        var m = toMessage(x.el, role);
        if (m && !m.at && !m.atLabel && x.timeLabel) m.atLabel = x.timeLabel;
        if (m) { x.cat = 'extracted'; messages.push({ el: x.el, m: m }); }
        else { x.cat = 'tooShort'; }
      });
    });
    var visible = 0;
    accepted.forEach(function (g) {
      candidateBlocks += g.plausible.length;
      candidateTextChars += g.total;
      g.classified.forEach(function (x) {
        if (x.cat === 'container') return;
        visible++;
        var d = String(Math.min(depthOf(x.el), 20));
        depths[d] = (depths[d] || 0) + 1;
        heights[heightBucket(x.el)]++;
        if (x.cat !== 'extracted' && excludedCounts[x.cat] != null) excludedCounts[x.cat]++;
      });
    });
    messages.sort(function (a, b) { return allEls.indexOf(a.el) - allEls.indexOf(b.el); });
    parityPartial = { visibleBlocks: visible, excluded: excludedCounts,
      unknown: unknown, candidateDepths: depths, heightBuckets: heights,
      scrollContainers: Math.min(scrollContainers, 999) };
    return messages.map(function (x) { x.m._ord = allEls.indexOf(x.el); return x.m; });
  }
  var s6 = candidatePipeline();
  // Strategy 7 (v1.0.65) broad text-block fallback: hashed/utility
  // classes, plain div/p turns in own wrapper chains, zero rects —
  // every earlier strategy returned zero on the owner's live chat.
  // Runs only in a logged-in chat context and only when earlier
  // strategies found no assistant message; leaf-most rich-text blocks
  // in main, nav/composer/controls/buttons/headings excluded, roles
  // from signal/ancestor/bubble/alignment, long blocks assistant,
  // remaining unknowns by alternation from a known anchor.
  function textBlocks() {
    if (!loggedInChatContext) return [];
    var earlier = s1.concat(s2, s3, s4, s5, s6);
    if (earlier.some(function (m) { return m.role === 'assistant'; })
        && earlier.length >= 2) return [];
    function ancestorRole(el) {
      var n = el, hops = 0;
      while (n && hops++ < 4) {
        var r = signalRole(n) || bubbleRole(n, true);
        if (r) return r;
        n = parentOf(n);
      }
      return alignmentRole(el, parentOf(el));
    }
    var cands = [];
    allEls.forEach(function (el) {
      var t = tagOf(el);
      if (!/^(div|p|section|article|li|blockquote|pre|td|span)$/.test(t)) return;
      if (!inMain(el) || excluded(el) || hasComposerInside(el) || isControlEl(el)) return;
      var n = el, hops = 0, inLinkBtn = false;
      while (n && hops++ < 6) {
        if (/^(a|button)$/.test(tagOf(n)) && n !== el) { inLinkBtn = true; break; }
        n = parentOf(n);
      }
      if (inLinkBtn) return;
      if (kidsOf(el).length > 16) return;
      var text = cleanText(el);
      if (text.length < 2 || text.length > 8000) return;
      if (t === 'span' && text.length < 40) return;
      if (isActionOnly(el) || isTimeOnlyText(text)) return;
      var btnChars = buttonTexts(el).join(' ').length;
      if (btnChars >= text.length * 0.5) return;
      var inner = all(el, '*');
      for (var i = 0; i < inner.length; i++) {
        if (/^(button|time|svg|img)$/.test(tagOf(inner[i]))) continue;
        if (cleanText(inner[i]).length >= text.length * 0.85) return;
      }
      // A container of >=2 wrapper turns is not itself a message
      // (its turns are); a rich-text block of p/li/code children is.
      var wrapperKids = kidsOf(el).filter(function (k) {
        return /^(div|section|article)$/.test(tagOf(k))
          && cleanText(k).length >= 20;
      });
      if (wrapperKids.length >= 2) return;
      cands.push({ el: el, text: text });
    });
    var kept = [];
    cands.forEach(function (c) {
      var dup = kept.some(function (k) {
        return overlaps(k.el, c.el)
          || (c.text.length >= 8 && k.text.indexOf(c.text) >= 0)
          || (k.text.length >= 8 && c.text.indexOf(k.text) >= 0);
      });
      if (!dup) kept.push(c);
    });
    var total = kept.reduce(function (a, c) { return a + c.text.length; }, 0);
    if (kept.length < 2 && total < 120) return [];
    if (total < 40) return [];
    var roles = kept.map(function (c) {
      return ancestorRole(c.el) || (c.text.length >= 200 ? 'assistant' : null);
    });
    var anchor = -1;
    for (var i = 0; i < roles.length; i++) if (roles[i]) { anchor = i; break; }
    if (anchor < 0) {
      if (!kept.some(function (c) { return c.text.length >= 120; })) return [];
      roles = kept.map(function (c, idx) {
        return c.text.length >= 120 ? 'assistant' : (idx % 2 === 0 ? 'user' : 'assistant');
      });
      anchor = 0;
    }
    var out = [];
    kept.forEach(function (c, idx) {
      var role = roles[idx] || (((idx - anchor) % 2 === 0) ? roles[anchor]
        : (roles[anchor] === 'user' ? 'assistant' : 'user'));
      var m = toMessage(c.el, role);
      if (m) { m._ord = ordOf(c.el); out.push(m); }
    });
    if (out.length) {
      candidateBlocks = Math.max(candidateBlocks, out.length);
      candidateTextChars = Math.max(candidateTextChars, total);
    }
    return out;
  }
  var s7 = textBlocks();
  return { s4: s4, s5: s5, s6: s6, s7: s7 };
  }
  var broad = broadStrategies();
  // v1.0.67: re-run body-scoped whenever the main-scoped pass found
  // no ASSISTANT (not only when it found nothing at all) — an inner
  // iframe/shadow chat outside the first <main> was missed whenever
  // any top-level block matched. Keep whichever pass is better
  // (assistant first, then count); never lose the first pass.
  var broadHasAssistant = function (b) {
    return [b.s4, b.s5, b.s6, b.s7].some(function (arr) {
      return arr.some(function (m) { return m.role === 'assistant'; });
    });
  };
  var broadCount = function (b) { return b.s4.length + b.s5.length + b.s6.length + b.s7.length; };
  if (!broadHasAssistant(broad) && bodyEl !== scopeEl && bodyEl !== document) {
    var mainScope = scopeEl;
    scopeEl = bodyEl; // conversation outside <main> / in iframe at SPA root
    var broad2 = broadStrategies();
    if (broadHasAssistant(broad2) || broadCount(broad2) > broadCount(broad)) {
      broad = broad2;
    } else {
      scopeEl = mainScope;
      // parity/candidate counters describe the last run; restore by
      // re-running the winning scope only when it was not the last.
      broad = broadStrategies();
    }
  }
  var s4 = broad.s4, s5 = broad.s5, s6 = broad.s6, s7 = broad.s7;
  // DOM shape diagnostic: allowlisted structural tokens ONLY (v1.0.41).
  // Free-form aria/class/role/tag values are never emitted; anything not
  // allowlisted counts as other=N and the value is dropped in the tile.
  var ALLOW_TAGS = ${JSON.stringify(DOM_TAGS)}, ALLOW_ROLES = ${JSON.stringify(DOM_ROLES)};
  var ALLOW_ARIA = ${JSON.stringify(DOM_ARIA_WORDS)}, ALLOW_CLASS = ${JSON.stringify(DOM_CLASS_WORDS)};
  function domShape() {
    var tags = {}, roles = {}, aria = {}, classes = {}, scroll = [], maxDepth = 0;
    function bump(o, k) { if (k) o[k] = (o[k] || 0) + 1; }
    function bumpAllow(o, v, allow) { bump(o, allow.indexOf(v) >= 0 ? v : 'other'); }
    var els = allEls.slice(0, 3000);
    els.forEach(function (el) {
      bumpAllow(tags, tagOf(el), ALLOW_TAGS);
      var role = String(attr(el, 'role') || '').toLowerCase();
      if (role) bumpAllow(roles, role, ALLOW_ROLES);
      var label = String(attr(el, 'aria-label') || '').toLowerCase();
      if (label) {
        var words = label.split(/[^a-z]+/), hit = false;
        words.forEach(function (w) { if (ALLOW_ARIA.indexOf(w) >= 0) { bump(aria, w); hit = true; } });
        if (!hit) bump(aria, 'other');
      }
      cls(el).split(/\s+/).forEach(function (tok) {
        if (!tok) return;
        var segs = tok.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z]+/);
        var hit = false;
        segs.forEach(function (seg) { if (ALLOW_CLASS.indexOf(seg) >= 0) { bump(classes, seg); hit = true; } });
        if (!hit) bump(classes, 'other');
      });
      var sh = el.scrollHeight || 0, ch = el.clientHeight || 0;
      if (sh > ch + 50 && scroll.length < 6) {
        var stag = tagOf(el);
        scroll.push({ tag: ALLOW_TAGS.indexOf(stag) >= 0 ? stag : 'other',
          children: kidsOf(el).length,
          scrollH: Math.round(sh / 100) * 100, clientH: Math.round(ch / 100) * 100 });
      }
      var d = 0, n = el;
      while (n && d < 40) { d++; n = parentOf(n); }
      if (d > maxDepth) maxDepth = d;
    });
    function top(o, n) {
      return Object.keys(o).sort(function (a, b) { return o[b] - o[a]; }).slice(0, n)
        .map(function (k) { return [k, o[k]]; });
    }
    return { tags: top(tags, 12), roles: top(roles, 10), aria: top(aria, 10),
      classes: top(classes, 20), scroll: scroll, maxDepth: maxDepth,
      mainChars: rawText(scopeEl).length, blocks: candidateBlocks, blockChars: candidateTextChars };
  }
  var strategies = [
    { name: 'data-role', messages: s1 },
    { name: 'semantic-article', messages: s2 },
    { name: 'class-bubble', messages: s3 },
    { name: 'aria-message', messages: s4 },
    { name: 'prose', messages: s5 },
    { name: 'repeated-siblings', messages: s6 },
    { name: 'text-blocks', messages: s7 },
  ];
  var counts = {};
  strategies.forEach(function (s) { counts[s.name] = s.messages.length; });
  var best = strategies.filter(function (s) { return s.messages.length; })
    .sort(function (a, b) { return b.messages.length - a.messages.length; })[0] || null;

  // Page context (path/threadKey/composer/needsLogin/...) was computed
  // before the broad strategies (v1.0.64, see loggedInChatContext).
  // v1.0.62 rule kept: intro/marketing text is NEVER a message —
  // needsLogin empties the extraction, whatever a strategy matched.
  var merged = [];
  if (best && !needsLogin) {
    merged = best.messages.slice();
    strategies.forEach(function (st) {
      if (st === best) return;
      st.messages.forEach(function (m) {
        var dup = merged.some(function (x) {
          return x.text === m.text
            || (m.text.length >= 8 && x.text.indexOf(m.text) >= 0)
            || (x.text.length >= 8 && m.text.indexOf(x.text) >= 0);
        });
        if (!dup) merged.push(m);
      });
    });
    merged.sort(function (a, b) {
      return (a._ord == null ? 999999 : a._ord) - (b._ord == null ? 999999 : b._ord);
    });
  }
  var messages = needsLogin ? [] : merged.slice(-MAXM).map(function (m) {
    return { role: m.role, text: m.text, at: m.at, atLabel: m.atLabel };
  });
  // Parity: counts only. extracted/roles describe the FINAL served
  // messages; excluded/depths/heights describe classified candidates.
  // visibleBlocks is recomputed host-side as extracted + sum(excluded).
  var parity = parityPartial || { excluded: {}, unknown: 0,
    candidateDepths: {}, heightBuckets: {}, scrollContainers: 0 };
  parity.extracted = messages.length;
  parity.roles = {
    user: messages.filter(function (m) { return m.role === 'user'; }).length,
    assistant: messages.filter(function (m) { return m.role === 'assistant'; }).length,
    unknown: parity.unknown || 0,
  };
  parity.excluded = parity.excluded || {};
  parity.excluded.capped = Math.max(0, merged.length - messages.length);
  var shape = domShape();
  var populatedLooking = !loginPage && candidateBlocks >= 2 && candidateTextChars >= 80;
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
    // v1.0.43 DOM-content readiness: a rendered chat container +
    // composer is a conversation surface even at the SPA root (no
    // /thread/ path). Bare root landing (composer+main, no chat
    // container, no blocks) stays history-not-loaded host-side.
    needsLogin: needsLogin,
    signInButtons: Math.min(signInButtons, 99),
    introHeading: introHeading,
    conversationSurface: !loginPage && !needsLogin && hasComposer
      && (conversationPath || hasChatContainer) && hasMain,
    messageBlocks: candidateBlocks,
    emptySurface: !best && !loginPage && !needsLogin && hasComposer && hasMain
      && (conversationPath || hasChatContainer) && !populatedLooking,
    populatedLooking: populatedLooking && !needsLogin,
    domShape: shape,
    parity: parity,
  };
})()`;
}

// ------------------------------------------------------------- normalising
// Defence in depth on the host: re-validate everything the tile returned.
// v1.0.61: visible time/date label allowlist (same shape as the tile
// extractor). A label is displayed as-is; it is never converted to a
// fabricated epoch, and unknown time stays unknown (at: null).
const TIME_LABEL_RE = /^(?:\d{1,2}:\d{2}(?:\s*[ap]m)?|(?:today|yesterday|tomorrow)(?:\s+(?:at\s+)?\d{1,2}:\d{2}(?:\s*[ap]m)?)?|(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)|(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+\d{1,2}(?:,?\s+\d{4})?(?:\s*(?:,|at|·)\s*\d{1,2}:\d{2}(?:\s*[ap]m)?)?|\d{1,2}\s+(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?:\s+\d{4})?(?:\s*(?:,|at|·)\s*\d{1,2}:\d{2}(?:\s*[ap]m)?)?|\d{4}-\d{2}-\d{2}(?:[T ]\d{1,2}:\d{2}(?::\d{2})?)?|\d{1,2}\/\d{1,2}\/\d{2,4}(?:\s+\d{1,2}:\d{2}(?:\s*[ap]m)?)?)$/i;
function validTimeLabel(v) {
  const s = String(v == null ? '' : v).trim().replace(/\s+/g, ' ');
  return s.length <= 40 && TIME_LABEL_RE.test(s) ? s : null;
}
function cleanMessageText(text) {
  // Dedupe consecutive duplicate lines; lift a trailing time-only
  // line out as the label instead of leaving it in the bubble.
  const lines = String(text || '').split('\n');
  const out = [];
  let lastNonBlank = null;
  for (const l of lines) {
    const t = l.trim();
    if (t && t === lastNonBlank) continue;
    out.push(l);
    if (t) lastNonBlank = t;
  }
  let atLabel = null;
  while (out.length) {
    const last = out[out.length - 1].trim();
    if (!last) { out.pop(); continue; }
    const label = validTimeLabel(last);
    if (label && out.length > 1) { atLabel = label; out.pop(); continue; }
    break;
  }
  return { text: out.join('\n').trim(), atLabel };
}
// Adjacent exact duplicates and contained fragments (a duplicated
// link line / partial re-render beside the full message) are dropped,
// DOM/chronological order preserved. Same-role only, so a short user
// reply quoted inside an assistant answer is never eaten.
function dedupeMessages(messages) {
  const out = [];
  for (const m of (Array.isArray(messages) ? messages : [])) {
    if (!m || !m.text) continue;
    const prev = out[out.length - 1];
    if (prev && prev.role === m.role && m.text !== '[attachment]'
        && prev.text !== '[attachment]') {
      if (prev.text === m.text) {
        if (!prev.at && m.at) prev.at = m.at;
        if (!prev.atLabel && m.atLabel) prev.atLabel = m.atLabel;
        continue;
      }
      const frag = m.text.length < prev.text.length ? m : prev;
      const full = frag === m ? prev : m;
      if (frag.text.length >= 8 && full.text.includes(frag.text)) {
        if (frag === prev) out[out.length - 1] = { ...m, at: m.at || prev.at || null,
          atLabel: m.atLabel || prev.atLabel || null };
        else if (!prev.atLabel && m.atLabel) prev.atLabel = m.atLabel;
        continue;
      }
    }
    out.push(m);
  }
  return out;
}
function normalizeExtraction(raw) {
  const r = (raw && typeof raw === 'object') ? raw : {};
  const counts = {};
  if (r.counts && typeof r.counts === 'object') {
    for (const k of STRATEGIES) {
      if (k in r.counts) counts[k] = Math.max(0, Math.min(99999, Number(r.counts[k]) || 0));
    }
  }
  const messages = [];
  let droppedUnknown = 0;
  for (const m of (Array.isArray(r.messages) ? r.messages : [])) {
    if (!m || typeof m !== 'object') continue;
    const role = m.role === 'user' ? 'user' : m.role === 'assistant' ? 'assistant' : null;
    if (!role) { droppedUnknown++; continue; } // unknown role: counted, never served/guessed
    const cleaned = cleanMessageText(String(m.text == null ? '' : m.text)
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ''));
    let text = cleaned.text;
    if (!text || validTimeLabel(text) || isScriptLikeText(text)) continue; // time-only/script junk: never a message
    if (text.length > MAX_TEXT) text = text.slice(0, MAX_TEXT) + '…';
    let at = Number(m.at);
    if (!Number.isFinite(at) || at <= 0 || at > Date.now() + 86400000) at = null;
    messages.push({ role, text, at,
      atLabel: at ? null : (validTimeLabel(m.atLabel) || cleaned.atLabel) });
  }
  const deduped = dedupeMessages(messages);
  const capped = deduped.slice(-MAX_MESSAGES);
  const threadKey = /^[A-Za-z0-9_-]{1,80}$/.test(String(r.threadKey || '')) ? String(r.threadKey) : 'main';
  const rawPath = String(r.path || '');
  // Coarse path class only: raw path segments never survive normalising.
  const path = rawPath === '/' ? '/'
    : /\/(?:chat|c|conversation|thread)\//.test(rawPath) ? '/chat'
    : /\/(?:login|signin|sign-in|auth)(\/|$)/.test(rawPath) ? '/login'
    : /\/(?:settings|profile|account)(\/|$)/.test(rawPath) ? '/settings'
    : rawPath ? '/other' : '';
  const conversationPath = threadKey !== 'main'
    || /\/(?:chat|c|conversation|thread)\/[A-Za-z0-9_-]{4,80}/.test(path);
  const base = {
    strategy: STRATEGIES.includes(String(r.strategy || '')) ? String(r.strategy) : 'none',
    counts, threadKey, path, conversationPath,
    hasComposer: !!r.hasComposer, hasMain: !!r.hasMain,
    hasChatContainer: !!r.hasChatContainer, loginPage: !!r.loginPage,
    needsLogin: !!r.needsLogin || !!r.loginPage,
    signInButtons: Math.max(0, Math.min(99, Number(r.signInButtons) || 0)),
    introHeading: !!r.introHeading,
    conversationSurface: !!r.conversationSurface
      || (!!r.hasComposer && !!r.hasMain && !!r.hasChatContainer),
    messageBlocks: Math.max(0, Math.min(99999, Number(r.messageBlocks) || 0)),
    populatedLooking: !!r.populatedLooking
      || (Number(r.messageBlocks) >= 2 && !capped.length && !!r.hasComposer),
    domShape: normalizeDomShape(r.domShape),
    parity: normalizeParity(r.parity, capped, droppedUnknown,
      messages.length - capped.length),
  };
  // v1.0.62: not logged in (landing/intro/login page) — plain reason,
  // zero messages, whatever the extractor thought it saw.
  if (base.needsLogin) return { ...base, connected: false, reason: 'needs-login', messages: [] };
  if (capped.length) return { ...base, connected: true, reason: null, messages: capped };
  // Populated-looking surface but extraction found nothing: that is a
  // selector failure, NEVER connected-empty (Hermes MD 02 populated gate).
  if (base.populatedLooking) return { ...base, connected: false, reason: 'extraction-empty', messages: [] };
  // DOM-content readiness (v1.0.43): conversation path is only ONE
  // signal; a rendered chat container + composer at the SPA root is
  // also a connected (possibly empty) conversation. Bare landing
  // (composer+main only) falls through to history-not-loaded.
  if ((base.conversationPath || base.conversationSurface || base.hasChatContainer)
      && base.hasComposer && base.hasMain && !base.loginPage) {
    return { ...base, connected: true, reason: null, messages: [] }; // conversation open, truly empty
  }
  // No conversation loaded (root/landing/non-chat surface, or conversation
  // UI not rendered yet) vs a page we cannot recognise at all. Root with
  // composer+main is history-not-loaded, NEVER connected-empty.
  const reason = (base.hasComposer || base.hasMain || base.conversationPath || path === '/')
    ? 'history-not-loaded' : 'extraction-empty';
  return { ...base, connected: false, reason, messages: [] };
}


// Whitelist the parity diagnostic (v1.0.42): fixed category/role/height
// keys, numeric depth keys, numbers only. Any free-form key or value
// (canary in aria/class/role/tag/id/data-*/alt/title/text included) is
// dropped. extracted/roles are recomputed from the final served
// messages when given; visibleBlocks = extracted + sum(excluded), so
// the accounting identity always holds. Parity is log-only: it is
// never put in mirror state/thread.
function normalizeParity(raw, finalMessages, droppedUnknown = 0, cappedExtra = 0) {
  const r = (raw && typeof raw === 'object') ? raw : {};
  const num = v => Math.max(0, Math.min(99999, Math.floor(Number(v) || 0)));
  const excluded = {};
  for (const k of PARITY_EXCLUDED) {
    excluded[k] = num(r.excluded && typeof r.excluded === 'object' ? r.excluded[k] : 0);
  }
  excluded.capped += num(cappedExtra);
  excluded.noAnchor += num(droppedUnknown);
  let extracted, roles;
  if (Array.isArray(finalMessages)) {
    extracted = finalMessages.length;
    roles = {
      user: finalMessages.filter(m => m.role === 'user').length,
      assistant: finalMessages.filter(m => m.role === 'assistant').length,
      unknown: num(r.roles && typeof r.roles === 'object' ? r.roles.unknown : r.unknown)
        + num(droppedUnknown),
    };
  } else {
    extracted = num(r.extracted);
    const rr = (r.roles && typeof r.roles === 'object') ? r.roles : {};
    roles = { user: num(rr.user), assistant: num(rr.assistant),
      unknown: num(rr.unknown != null ? rr.unknown : r.unknown) };
  }
  const candidateDepths = {};
  if (r.candidateDepths && typeof r.candidateDepths === 'object') {
    for (const k of Object.keys(r.candidateDepths).slice(0, 64)) {
      if (/^(?:[0-9]|[12][0-9]|30)$/.test(k)) candidateDepths[k] = num(r.candidateDepths[k]);
    }
  }
  const heightBuckets = {};
  for (const k of PARITY_HEIGHTS) {
    heightBuckets[k] = num(r.heightBuckets && typeof r.heightBuckets === 'object'
      ? r.heightBuckets[k] : 0);
  }
  const visibleBlocks = extracted
    + PARITY_EXCLUDED.reduce((a, k) => a + excluded[k], 0);
  return { visibleBlocks, extracted, excluded, roles, candidateDepths,
    scrollContainers: num(r.scrollContainers), heightBuckets };
}
function formatParity(parity, label) {
  // Re-normalise even here: a raw/untrusted parity can never leak.
  const p = normalizeParity(parity);
  const safeLabel = /^Muse [0-9]{1,3}$/.test(String(label || ''))
    ? String(label) : 'Muse ?';
  const kv = o => '{' + Object.keys(o).map(k => k + ':' + o[k]).join(',') + '}';
  const depths = {};
  for (const k of Object.keys(p.candidateDepths).sort((a, b) => Number(a) - Number(b))) {
    depths[k] = p.candidateDepths[k];
  }
  return '[mirror-parity] ' + safeLabel
    + ' visibleBlocks=' + p.visibleBlocks
    + ' extracted=' + p.extracted
    + ' excluded=' + kv(p.excluded)
    + ' roles=' + kv(p.roles)
    + ' candidateDepths=' + kv(depths)
    + ' scrollContainers=' + p.scrollContainers
    + ' heightBuckets=' + kv(p.heightBuckets);
}

// Whitelist the DOM shape diagnostic (v1.0.41): allowlisted structural
// tokens ONLY. Any free-form value (aria/class/role/tag/id/data/alt/title
// canary included) collapses to other=N; the value itself is dropped.
function normalizeDomShape(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const num = v => Math.max(0, Math.min(9999999, Number(v) || 0));
  const pairs = (v, max, allow, splitWords) => {
    const agg = new Map();
    for (const p of (Array.isArray(v) ? v : []).slice(0, 200)) {
      if (!Array.isArray(p)) continue;
      const count = Math.max(0, Math.min(99999, Number(p[1]) || 0));
      if (!count) continue;
      let hits = [];
      if (splitWords) {
        const segs = String(p[0] || '').replace(/([a-z])([A-Z])/g, '$1 $2')
          .toLowerCase().split(/[^a-z]+/);
        hits = segs.filter(w => allow.includes(w));
      } else if (allow.includes(String(p[0] || '').toLowerCase())) {
        hits = [String(p[0]).toLowerCase()];
      }
      if (!hits.length) hits = ['other'];
      for (const h of hits) agg.set(h, (agg.get(h) || 0) + count);
    }
    return [...agg.entries()].sort((a, b) => b[1] - a[1]).slice(0, max);
  };
  return {
    tags: pairs(raw.tags, 12, DOM_TAGS, false),
    roles: pairs(raw.roles, 10, DOM_ROLES, false),
    aria: pairs(raw.aria, 10, DOM_ARIA_WORDS, true),
    classes: pairs(raw.classes, 20, DOM_CLASS_WORDS, true),
    scroll: (Array.isArray(raw.scroll) ? raw.scroll : []).slice(0, 6).map(x => ({
      tag: DOM_TAGS.includes(String(x && x.tag || '').toLowerCase())
        ? String(x.tag).toLowerCase() : 'other',
      children: num(x && x.children), scrollH: num(x && x.scrollH), clientH: num(x && x.clientH),
    })),
    maxDepth: num(raw.maxDepth), mainChars: num(raw.mainChars),
    blocks: num(raw.blocks), blockChars: num(raw.blockChars),
  };
}
function formatDomShape(shape, hasComposer) {
  // Re-normalise even here: a raw/untrusted shape can never leak through.
  const s = normalizeDomShape(shape);
  if (!s) return 'domShape=none';
  const kv = pairs => '{' + pairs.map(p => p[0] + ':' + p[1]).join(',') + '}';
  const scroll = s.scroll.map(x => x.tag + '[kids=' + x.children + ' ' + x.scrollH + '/' + x.clientH + ']').join(',');
  return 'tags=' + kv(s.tags) + ' roles=' + kv(s.roles)
    + ' aria=[' + s.aria.map(p => p[0] + ':' + p[1]).join(',') + ']'
    + ' classes=' + kv(s.classes) + ' scroll=[' + scroll + ']'
    + ' composer=' + (hasComposer ? 'yes' : 'no')
    + ' mainChars=' + s.mainChars + ' blocks=' + s.blocks
    + ' blockChars=' + s.blockChars + ' depth=' + s.maxDepth;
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
        previewKey: null, everConnected: false, baselineDone: false, seenKeys: [],
        needsLogin: false, needsLoginStreak: 0 };
      this.byProfile.set(profileId, e);
    }
    return e;
  }

  // Apply one normalised extraction. Returns the public snapshot.
  _purge(e) { // v1.0.74 drop stored script/style junk (v72 body-text leak)
    e.messages = purgeScriptMessages(e.messages);
    // v1.0.75 clear stale preview: preview is ALWAYS re-derived from
    // the latest surviving message. The old code only recomputed when
    // purging changed the message count, so a truncated (160-char)
    // script preview survived after its message was already gone and
    // kept showing as the chat preview. No messages -> no preview.
    const latest = e.messages[e.messages.length - 1] || null;
    e.preview = latest ? latest.text.replace(/\s+/g, ' ').slice(0, MAX_PREVIEW) : null;
    if (e.preview && isScriptLikeText(e.preview)) e.preview = null;
    e.previewAt = latest && e.preview ? (latest.at || null) : null;
    e.previewKey = latest && e.preview ? messageKey(latest) : null;
  }
  update(profileId, extraction, at = Date.now()) {
    const e = this._entry(profileId); this._purge(e);
    const prevThreadKey = e.threadKey;
    e.strategy = extraction.strategy; e.counts = extraction.counts || {};
    // v1.0.66 counts-only diagnostics, served in mirror state so a
    // zero-history account shows WHY (no text/names/URLs).
    e.diag = normalizeHistoryDiag({ strategy: extraction.strategy, counts: e.counts,
      blocks: extraction.messageBlocks || 0,
      composer: !!extraction.hasComposer, container: !!extraction.hasChatContainer,
      // coarse path class only — a raw /chat/<id> never enters diag
      path: ['/', '/chat', '/login', '/settings', '/other', ''].includes(extraction.path)
        ? extraction.path : '/other',
      needsLogin: !!extraction.needsLogin,
      axUsed: !!extraction.axUsed, recentGuard: extraction.recentGuard || null,
      // v1.0.69 counts-only recent-open attempt/result (links/method/
      // result/final coarse path; never text/names/URLs/thread ids).
      // Preserved across later extractions so a timer poll that finds
      // assistant messages does not erase how the chat was opened.
      recentAttempt: (e.lastRecent = normalizeRecentDiag(
        extraction.recentAttempt || extraction.recentResult
          ? { ...(extraction.recentAttempt || {}), ...(extraction.recentResult || {}) }
          : null) || e.lastRecent || null)
        ? { links: e.lastRecent.links, method: e.lastRecent.method, navButtons: e.lastRecent.navButtons, navLabels: e.lastRecent.navLabels, routesTried: e.lastRecent.routesTried, routeHit: e.lastRecent.routeHit, navVisible: e.lastRecent.navVisible, domTotal: e.lastRecent.domTotal, domButtons: e.lastRecent.domButtons, domAnchors: e.lastRecent.domAnchors, domFrames: e.lastRecent.domFrames, domShadow: e.lastRecent.domShadow, bodyTextLen: e.lastRecent.bodyTextLen, readyState: e.lastRecent.readyState, hostClass: e.lastRecent.hostClass, clickLog: e.lastRecent.clickLog, searchOverlay: e.lastRecent.searchOverlay } : null,
      recentResult: e.lastRecent
        ? { result: e.lastRecent.result, finalPath: e.lastRecent.finalPath } : null,
      signInButtons: extraction.signInButtons || 0,
      extracted: (extraction.messages || []).length,
      assistant: (extraction.messages || []).filter(m => m.role === 'assistant').length,
      // v1.0.78 reason class + tile-reload token (allowlisted);
      // reload evidence preserved across later timer extractions
      // like lastRecent, so Controls still shows the reload ran.
      reason: extraction.connected ? null : extraction.reason,
      reload: extraction.reload || (e.diag && e.diag.reload) || 'none',
      at: at });
    e.threadKey = extraction.threadKey || e.threadKey;
    e.updatedAt = at;
    if (!extraction.connected) {
      // Unavailable: keep last-known preview/unread (marked stale by the
      // caller via connected=false), never invent messages.
      e.connected = false;
      e.reason = REASONS.includes(extraction.reason) ? extraction.reason : 'extraction-empty';
      e.needsLogin = e.reason === 'needs-login' || e.reason === 'logged-out';
      if (e.needsLogin) {
        // v1.0.64: a needs-login TRANSIENT (just-woken tile, sign-in
        // flash, composer not rendered) must not erase real stored
        // history — it is hidden (snapshot/thread serve zero + the
        // login prompt, so intro/marketing is never shown as chat)
        // and restored by the next connected read. Only a sustained
        // needs-login (3 consecutive reads: a real logout / intro
        // account) drops the stored copy for good.
        e.needsLoginStreak = (e.needsLoginStreak || 0) + 1;
        if (e.needsLoginStreak >= 6) { // v1.0.65: 6 consecutive, timer transients must not erase
          e.messages = []; e.preview = null; e.previewAt = null; e.previewKey = null;
        }
      } else {
        e.needsLoginStreak = 0;
      }
      return this.snapshot(profileId);
    }
    e.needsLoginStreak = 0;
    const sameThread = !extraction.threadKey || extraction.threadKey === 'main'
      || prevThreadKey === 'main' || extraction.threadKey === prevThreadKey;
    // v1.0.61: unknown message time stays unknown. The v1.0.55
    // first-seen fill stamped every old message with the sync time
    // (owner screenshot: all 5:00 PM). Only a real extracted
    // timestamp (at) or visible label (atLabel) is ever shown.
    const fresh = dedupeMessages(purgeScriptMessages(extraction.messages || []).map(m => ({
      role: m.role, text: m.text,
      at: Number.isFinite(Number(m.at)) && Number(m.at) > 0 ? Number(m.at) : null,
      atLabel: Number(m.at) > 0 ? null : validTimeLabel(m.atLabel),
    })));
    // v1.0.64: a connected-but-empty / user-only / subset read is a
    // partial transient (SPA remount, virtual list unmounted,
    // assistant prose not rendered yet), NOT proof the chat emptied.
    // It must never erase stored history (AiSolution went empty this
    // way; MD 02 lost every assistant message). A full read that
    // includes assistant messages still replaces, so thread switches
    // and deletions are reflected.
    const storedHasAssistant = e.messages.some(m => m.role === 'assistant');
    const freshHasAssistant = fresh.some(m => m.role === 'assistant');
    if (e.messages.length && !fresh.length) { // v1.0.65: any threadKey — root<->chat flips must not erase
      e.connected = false; e.reason = 'history-not-loaded'; e.needsLogin = false;
      return this.snapshot(profileId); // stored kept, served stale
    }
    e.connected = true; e.reason = null; e.everConnected = true; e.needsLogin = false;
    if (storedHasAssistant && fresh.length && !freshHasAssistant
        && (sameThread || fresh.some(m => e.messages.some(x => x.role === m.role && x.text === m.text)))) {
      const known = new Set(e.messages.map(m => m.role + '|' + m.text));
      e.messages = dedupeMessages([...e.messages,
        ...fresh.filter(m => !known.has(m.role + '|' + m.text))]).slice(-MAX_MESSAGES);
    } else if (storedHasAssistant && fresh.length
        && fresh.length < e.messages.length
        && fresh.every(m => e.messages.some(x => x.role === m.role && x.text === m.text))) {
      // Subset partial read: keep the fuller stored copy.
    } else {
      e.messages = fresh;
    }
    const latest = e.messages[e.messages.length - 1] || null;
    if (latest) {
      e.preview = latest.text.replace(/\s+/g, ' ').slice(0, MAX_PREVIEW);
      e.previewAt = latest.at || null;
      e.previewKey = messageKey(latest);
    } else { e.preview = null; e.previewAt = null; e.previewKey = null; }
    if (!e.baselineDone) { // first sync = baseline, not a flood of unread
      e.seenKeys = e.messages.filter(m => m.role === 'assistant').map(messageKey);
      e.baselineDone = true;
    }
    return this.snapshot(profileId);
  }

  // Mark unavailable without an extraction (asleep / failed).
  markUnavailable(profileId, reason) {
    const e = this._entry(profileId);
    e.connected = false;
    e.reason = REASONS.includes(reason) ? reason : 'extraction-empty';
    if (e.reason === 'needs-login' || e.reason === 'logged-out') {
      e.needsLogin = true;
      e.needsLoginStreak = (e.needsLoginStreak || 0) + 1;
      if (e.needsLoginStreak >= 6) { // v1.0.65: 6 consecutive, timer transients must not erase // sustained: drop stored copy
        e.messages = []; e.preview = null; e.previewAt = null; e.previewKey = null;
      }
    }
    e.updatedAt = Date.now();
    // v1.0.78: an attempt ALWAYS leaves a counts-only diag, so the
    // UI never says 'not read yet' for a sleeping/failed tile.
    // Existing diag keeps its counts; only reason/at refresh.
    e.diag = normalizeHistoryDiag(e.diag
      ? { ...e.diag, reason: e.reason, at: e.updatedAt }
      : { strategy: 'none', counts: {}, blocks: 0, composer: false,
          container: false, path: '',
          needsLogin: e.reason === 'needs-login' || e.reason === 'logged-out',
          signInButtons: 0, extracted: 0, assistant: 0, axUsed: false,
          recentGuard: null,
          recentAttempt: e.lastRecent || null,
          recentResult: e.lastRecent
            ? { result: e.lastRecent.result, finalPath: e.lastRecent.finalPath } : null,
          reason: e.reason, reload: 'none', at: e.updatedAt });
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
    const e = this._entry(profileId); this._purge(e);
    const hideForLogin = !!e.needsLogin && !e.connected;
    return {
      historyConnected: e.connected,
      historyReason: e.connected ? null : e.reason,
      needsLogin: hideForLogin,
      // While needs-login, stored history is hidden (never served as
      // chat — intro/marketing must not show), but a transient does
      // not erase it internally (see update()).
      preview: hideForLogin || isScriptLikeText(e.preview) ? null : (e.everConnected ? e.preview : null),
      previewAt: hideForLogin ? null : (e.everConnected ? e.previewAt : null),
      previewStale: !hideForLogin && e.everConnected && !e.connected && e.preview != null,
      unread: e.connected ? this.unreadOf(e) : null, // unavailable != 0 unread
      threadKey: e.threadKey,
      strategy: e.strategy, counts: e.counts,
      messageCount: hideForLogin ? 0 : e.messages.length,
      storedMessageCount: e.messages.length,
      storedHasAssistant: e.messages.some(m => m.role === 'assistant'),
      diag: e.diag || null,
      updatedAt: e.updatedAt,
    };
  }

  thread(profileId) {
    const e = this._entry(profileId);
    const snap = this.snapshot(profileId);
    return {
      historyConnected: snap.historyConnected,
      historyReason: snap.historyReason,
      needsLogin: snap.needsLogin,
      threadKey: e.threadKey,
      syncedAt: e.updatedAt || null,
      // v1.0.64: stored messages are served stale while the tile is
      // asleep / not loaded / extraction-empty (sleeping + syncing
      // showed 'No messages yet' over a known chat). Only needs-login
      // hides them (intro is never chat). Roles: user right (me),
      // assistant left (them); unknown time stays at:null.
      stale: !e.connected && !snap.needsLogin && e.messages.length > 0,
      messages: snap.needsLogin ? [] : e.messages.map(m => ({
        from: m.role === 'user' ? 'me' : 'them', role: m.role, text: m.text,
        at: m.at || null, atLabel: m.at ? null : (m.atLabel || null),
      })),
    };
  }

  // v1.0.65: persist extracted messages locally (userData state file
  // only) so an app update/restart never blanks a known chat while
  // the tile re-renders. Caps mirror extraction caps; restore
  // re-validates roles/text/time. Never uploaded (profile excludes it).
  serializeHistory() {
    // v1.0.77 sane persisted cap: 100 profiles x 50 x 4000 chars was
    // a ~20MB state file rewritten on every save. Persisted history
    // is only a stale-serve cache across restart: latest 20 messages,
    // 2000 chars each, 600k chars total across profiles.
    const out = {};
    let budget = PERSIST_MAX_TOTAL_CHARS;
    for (const [pid, e] of this.byProfile) {
      this._purge(e); // v1.0.75 also clears stale preview
      // v1.0.78: counts-only diag + lastRecent persist even with
      // zero messages (AiSolution: diag lost on every restart, so
      // Controls said 'not read yet' forever). Strict allowlist
      // re-applied here — nothing free-form can be written.
      const diag = normalizeHistoryDiag(e.diag);
      const lastRecent = normalizeRecentDiag(e.lastRecent);
      if (!e.messages.length && !diag && !lastRecent) continue;
      const messages = [];
      if (budget > 0) {
        for (const m of e.messages.slice(-PERSIST_MAX_MESSAGES)) {
          const text = String(m.text).slice(0, Math.min(PERSIST_MAX_TEXT, budget));
          if (!text) break;
          budget -= text.length;
          messages.push({ role: m.role, text,
            at: m.at || null, atLabel: m.at ? null : validTimeLabel(m.atLabel) });
        }
      }
      if (messages.length || diag || lastRecent) {
        out[pid] = { threadKey: e.threadKey, messages };
        if (diag) out[pid].diag = diag;
        if (lastRecent) out[pid].lastRecent = lastRecent;
      }
    }
    return out;
  }
  restoreHistory(obj) {
    if (!obj || typeof obj !== 'object') return;
    for (const pid of Object.keys(obj).slice(0, 200)) {
      const v = obj[pid];
      if (!v || typeof v !== 'object') continue;
      // v1.0.78 diag/lastRecent restore through the strict
      // allowlists even when there are no messages to restore.
      const diag = normalizeHistoryDiag(v.diag);
      const lastRecent = normalizeRecentDiag(v.lastRecent)
        || (diag && (diag.recentAttempt || diag.recentResult)
          ? normalizeRecentDiag({ ...(diag.recentAttempt || {}), ...(diag.recentResult || {}) })
          : null);
      const msgs = dedupeMessages((Array.isArray(v.messages) ? v.messages : [])
        .filter(m => m && (m.role === 'user' || m.role === 'assistant')
          && typeof m.text === 'string' && m.text.trim() && !validTimeLabel(m.text) && !isScriptLikeText(m.text))
        .map(m => ({ role: m.role, text: m.text.slice(0, MAX_TEXT),
          at: Number.isFinite(Number(m.at)) && Number(m.at) > 0 ? Number(m.at) : null,
          atLabel: Number(m.at) > 0 ? null : validTimeLabel(m.atLabel) })))
        .slice(-PERSIST_MAX_MESSAGES);
      if (!msgs.length && !diag && !lastRecent) continue;
      const e = this._entry(String(pid).slice(0, 80));
      if (diag && !e.diag) e.diag = diag; // live diag already won
      if (lastRecent && !e.lastRecent) e.lastRecent = lastRecent;
      if (e.messages.length) continue; // live extraction already won
      e.threadKey = /^[A-Za-z0-9_-]{1,80}$/.test(String(v.threadKey || ''))
        ? String(v.threadKey) : 'main';
      e.connected = false; e.needsLogin = false;
      e.reason = diag && diag.reason ? diag.reason : 'history-not-loaded';
      if (!msgs.length) continue; // diag-only entry (v1.0.78)
      e.messages = msgs;
      e.everConnected = true;
      const latest = msgs[msgs.length - 1];
      e.preview = latest.text.replace(/\s+/g, ' ').slice(0, MAX_PREVIEW);
      e.previewAt = latest.at || null;
      e.previewKey = messageKey(latest);
    }
  }

  clear(profileId) { this.byProfile.delete(profileId); }

  // Persist ONLY lastSeen hashes (no message text) across restarts.
  serializeSeen() {
    // v1.0.44: baseline flag persisted explicitly. A bare empty array
    // (pre-1.0.44 format) meant "baseline done, nothing seen" and made
    // first fetch report every assistant message unread (Hermes: 24).
    const out = {};
    for (const [pid, e] of this.byProfile) {
      if (e.baselineDone) out[pid] = { baseline: true, keys: e.seenKeys.slice(-200) };
    }
    return out;
  }
  restoreSeen(obj) {
    if (!obj || typeof obj !== 'object') return;
    for (const pid of Object.keys(obj).slice(0, 200)) {
      const v = obj[pid];
      const keys = Array.isArray(v) ? v
        : (v && Array.isArray(v.keys) ? v.keys : null);
      if (!keys) continue;
      const e = this._entry(String(pid).slice(0, 80));
      e.seenKeys = keys.filter(k => /^[0-9a-f]{16}$/.test(String(k))).slice(-200);
      // Legacy empty array = no baseline yet: first sync baselines to
      // unread 0. New format carries baseline:true even when empty
      // (mark-seen on an empty chat), so later arrivals still count.
      e.baselineDone = Array.isArray(v) ? e.seenKeys.length > 0 : !!v.baseline;
      // v1.0.61: legacy firstSeen times are ignored on restore —
      // they were fabricated sync times, not message times.
    }
  }
}

// Per-profile fetch throttle (v1.0.43): state fetches re-extract shared
// live profiles at most once per minMs; thread fetches bypass (always
// re-extract) but still stamp the gate so a following state poll does
// not immediately re-run. Cached empty is never served on a fetch
// without an extraction attempt (host wiring in main.js).
class FetchThrottle {
  constructor(minMs = 2000) { this.minMs = minMs; this.lastAt = new Map(); }
  tryAcquire(id, now = Date.now()) {
    const last = this.lastAt.get(id) || 0;
    if (now - last < this.minMs) return false;
    this.lastAt.set(id, now);
    return true;
  }
  stamp(id, now = Date.now()) { this.lastAt.set(id, now); }
}

// v1.0.66 accessibility-tree fallback: when DOM extraction is zero
// but the tile visibly shows a conversation, CDP Accessibility nodes
// (StaticText) still carry the rendered text. Pure + testable: input
// is [{role, name}] in tree order; nav/composer/control labels are
// dropped, consecutive fragments merged, long blocks = assistant,
// short blocks alternate from the first long anchor. Counts only in
// diagnostics; text itself is the owner's own chat, served as history.
const AX_DROP = /^(chat|feed|ideas|goals|library|more|message|send|attach|search|settings|new chat|sign in|log in|allow|deny|approve|decline|copy|retry|edit|share|menu|back|close|home|history|activity|profile|account|upgrade|help)$/i;
const AX_INTRO = /(guided tour|learn more about muse|welcome to muse|meet muse|get to know muse|discover muse)/i;
function axMessages(nodes) {
  const texts = [];
  for (const n of (Array.isArray(nodes) ? nodes : [])) {
    if (!n || String(n.role || '') !== 'StaticText') continue;
    const t = String(n.name || '').replace(/\s+/g, ' ').trim();
    if (t.length < 2 || AX_DROP.test(t) || AX_INTRO.test(t) || validTimeLabel(t) || isScriptLikeText(t)) continue;
    if (texts.length && texts[texts.length - 1] === t) continue;
    texts.push(t);
  }
  // Merge short fragments into the following long block (AX splits
  // paragraphs); a standalone short text stays its own message.
  const blocks = [];
  let buf = '';
  for (const t of texts) {
    if (t.length >= 120) { if (buf) blocks.push(buf); blocks.push(t); buf = ''; }
    else if (buf && (buf + ' ' + t).length < 120) buf += ' ' + t;
    else { if (buf) blocks.push(buf); buf = t; }
  }
  if (buf) blocks.push(buf);
  if (!blocks.some(b => b.length >= 120)) return [];
  let anchor = blocks.findIndex(b => b.length >= 120);
  return blocks.slice(-MAX_MESSAGES).map((text, i) => {
    const idx = blocks.length - Math.min(blocks.length, MAX_MESSAGES) + i;
    const role = text.length >= 120 ? 'assistant'
      : ((idx - anchor) % 2 === 0 ? 'assistant' : 'user');
    return { role, text: text.slice(0, MAX_TEXT), at: null, atLabel: null };
  });
}

// v1.0.67 open-most-recent-chat guard. The v1.0.66 fallback clicked
// the first conversation link whenever no assistant was extracted —
// including when the tile already showed an open conversation (SPA
// root, extraction failing) or another surface, hijacking the tile
// (and any thread the owner had opened) to a different chat. Allow
// ONLY a home / new-chat tile with no conversation visible, no
// user-opened/stored thread to respect, and the tile not in front of
// the owner. Pure + fixture-tested; main.js supplies the flags.
function recentChatGuard(norm, opts = {}) {
  const n = norm && typeof norm === 'object' ? norm : {};
  const no = reason => ({ allow: false, reason });
  if (n.needsLogin || n.loginPage) return no('needs-login');
  if ((n.messages || []).some(m => m && m.role === 'assistant')) return no('assistant-present');
  if ((n.messages || []).length > 0) return no('conversation-visible');
  if (n.conversationPath || (n.threadKey && n.threadKey !== 'main')) return no('conversation-open');
  if (opts.userThreadKey && opts.userThreadKey !== 'main') return no('user-thread');
  if ((n.messageBlocks || 0) > 0) return no('conversation-visible');
  // v1.0.84 foreground-always (v83) means shown tiles are ALWAYS
  // visible, so tile-visible blocked every recent-chat open and
  // history could never load for shown accounts (live v83 diag
  // recentGuard=tile-visible, blocks=0, path=/). On an explicit
  // web thread open (foregroundHistory) a zero-message/zero-block
  // home tile may open its most recent chat in the foreground —
  // nothing to hijack; busy/typing/user-thread guards unchanged.
  if (opts.tileVisible && !opts.foregroundHistory) return no('tile-visible');
  if (opts.busy) return no('busy');
  // v1.0.73: live diag path=/other blocks=0 guard=conversation-
  // visible. The v70 route probes (and opener clicks) can strand a
  // hidden tile on /other (feed/activity/list route that yielded
  // nothing); populated/counts/mainChars there are that surface's
  // chrome, not a visible conversation, and the old off-home guard
  // then blocked every later attempt forever. With zero blocks and
  // zero messages there is no conversation to hijack on ANY path —
  // allow, and openRecentChat returns home first. Only login and
  // settings/profile/account surfaces stay off-limits (owner may be
  // mid-login or editing settings), plus all guards above
  // (assistant/messages/blocks/user-thread/tile-visible/busy).
  if ((n.signInButtons || 0) > 0) return no('needs-login');
  if (n.path === '/login') return no('needs-login');
  if (n.path === '/settings') return no('other-surface');
  const homePath = !n.path || ['/', '/chat', ''].includes(n.path);
  return { allow: true, reason: opts.tileVisible && opts.foregroundHistory ? (homePath ? 'foreground-home' : 'foreground-other') : homePath ? 'home-new-chat' : 'other-zero-blocks' };
}

// v1.0.67 AX fallback gate: composer-INDEPENDENT (v1.0.66 required
// hasComposer, so the exact tiles whose composer shape was
// unrecognised — a leading zero-history suspect — never reached AX).
// Still needs-login/intro guarded so a logged-out landing/intro can
// never become fake messages; axMessages itself also requires a
// long (>=120 char) block before returning anything.
function axFallbackAllowed(norm) {
  const n = norm && typeof norm === 'object' ? norm : {};
  if (n.needsLogin || n.loginPage) return false;
  if ((n.messages || []).some(m => m && m.role === 'assistant')) return false;
  if (n.introHeading && !n.conversationPath && !n.hasChatContainer) return false;
  if ((n.signInButtons || 0) > 0 && !n.hasComposer
      && !n.conversationPath && !n.hasChatContainer) return false;
  return true;
}


// v1.0.69 robust open-most-recent-chat. Live v1.0.68 diag: path=/
// recentGuard=home-new-chat yet history zero — the v1.0.66-68 fallback
// scanned only top-document a[href*="/chat/"], a[href*="/c/"],
// a[href*="thread"] and synthetic el.click()ed the first match. That
// fails when the conversation list lives in a closed sidebar drawer
// (not in DOM), inside shadow/iframe, uses another href shape
// (/conversation/<id>, ?chatId=, data-thread-id buttons), or the SPA
// ignores a synthetic click on a hidden/offscreen parked view.
// Fix: deep-DOM scan (shadow/iframe, like the extractor) over
// anchors/buttons/role=link|button|listitem|menuitem with href or
// data-* chat/thread/conversation attrs, sidebar/menu/history opener
// + re-scan when no navigable link is found, host-side same-origin
// validation then DIRECT loadURL navigation (main.js), real-input
// click fallback at the element centre. Candidate hrefs stay
// host-side only — diag carries counts/method/result/coarse path.
const RECENT_METHODS = ['none', 'nav', 'click', 'sidebar+nav', 'sidebar+click', 'menu+nav', 'menu+click', 'more+nav', 'more+click', 'route+nav', 'route+click', 'route', 'search+nav', 'search+click', 'chat+nav', 'chat+click', 'key+nav', 'key+click'];
const NAV_LABELS = ['chat','chats','feed','ideas','goals','library','more','menu','activity','history','search','new chat','approvals','side chats','recent','conversations','home','settings','profile','hamburger'];
const RECENT_ROUTES = ['/chats','/chat','/history','/activity','/conversations','/threads','/side-chats'];
function normalizeNavLabels(raw){const out=[];for(const v of (Array.isArray(raw)?raw:[])){const k=String(v||'').toLowerCase().trim();if(NAV_LABELS.includes(k)&&!out.includes(k))out.push(k);}return out.slice(0,20);}
function validateRecentRoute(route,homeUrl){let home;try{home=new URL(String(homeUrl||'https://muse.ai/'));}catch{return null;}if(!RECENT_ROUTES.includes(String(route||'')))return null;const u=new URL(route,home);if(u.origin!==home.origin)return null;const mh=home.hostname==='muse.ai'||home.hostname.endsWith('.muse.ai');if(mh&&u.protocol!=='https:')return null;return u.href;}
const RECENT_RESULTS = ['navigated', 'still-home', 'no-links', 'error'];
function coarsePathClass(raw) {
  const p = String(raw || '');
  if (!p) return '';
  let path = p;
  try { path = new URL(p, 'https://muse.ai').pathname; } catch {}
  if (path === '/' || path === '') return '/';
  if (/\/(?:chat|c|conversation|thread|chats|conversations|threads)(\/|$)/i.test(path)) return '/chat';
  if (/\/(?:login|signin|sign-in|auth)(\/|$)/i.test(path)) return '/login';
  if (/\/(?:settings|profile|account)(\/|$)/i.test(path)) return '/settings';
  return '/other';
}

// v1.0.78 counts-only history diag allowlist + tile-reload guard.
// Live: MD 02 history works (extracted=35) but AiSolution diag said
// 'not read yet' even after opening/waiting. Root causes: diag and
// lastRecent were memory-only (lost on every update restart), and
// markUnavailable (tile-asleep/tile-failed/extraction-empty early
// returns) never set e.diag, so a sleeping/failed tile stayed null
// forever. normalizeHistoryDiag is the ONE strict allowlist used on
// update, markUnavailable, serialize and restore: counts, flags,
// coarse path, allowlisted tokens ONLY — no text/names/URLs/thread
// ids can survive it (canary-tested in test-v78).
const RECENT_GUARDS = ['home-new-chat','needs-login','assistant-present','conversation-visible','conversation-open','user-thread','tile-visible','busy','other-surface','other-zero-blocks','background-no-fallback','recent-negative-cache','foreground-home','foreground-other'];
const RELOAD_TOKENS = ['none','ok','fail','cooldown','visible','busy','login','background'];
function normalizeHistoryDiag(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const num = (v, cap) => Math.max(0, Math.min(cap, Number(v) || 0));
  const counts = {};
  for (const k of STRATEGIES) counts[k] = num(raw.counts && typeof raw.counts === 'object' ? raw.counts[k] : 0, 99999);
  const recent = (raw.recentAttempt || raw.recentResult)
    ? normalizeRecentDiag({ ...(raw.recentAttempt || {}), ...(raw.recentResult || {}) }) : null;
  return {
    strategy: [...STRATEGIES, 'none'].includes(raw.strategy) ? raw.strategy : 'none',
    counts,
    blocks: num(raw.blocks, 99999),
    composer: !!raw.composer, container: !!raw.container,
    path: ['/', '/chat', '/login', '/settings', '/other', ''].includes(raw.path)
      ? raw.path : coarsePathClass(raw.path),
    needsLogin: !!raw.needsLogin,
    signInButtons: num(raw.signInButtons, 99),
    extracted: num(raw.extracted, 99999),
    assistant: num(raw.assistant, 99999),
    axUsed: !!raw.axUsed,
    recentGuard: RECENT_GUARDS.includes(raw.recentGuard) ? raw.recentGuard : null,
    recentAttempt: recent ? { links: recent.links, method: recent.method, navButtons: recent.navButtons, navLabels: recent.navLabels, routesTried: recent.routesTried, routeHit: recent.routeHit, navVisible: recent.navVisible, domTotal: recent.domTotal, domButtons: recent.domButtons, domAnchors: recent.domAnchors, domFrames: recent.domFrames, domShadow: recent.domShadow, bodyTextLen: recent.bodyTextLen, readyState: recent.readyState, hostClass: recent.hostClass, clickLog: recent.clickLog, searchOverlay: recent.searchOverlay } : null,
    recentResult: recent ? { result: recent.result, finalPath: recent.finalPath } : null,
    reason: REASONS.includes(raw.reason) ? raw.reason : null,
    reload: RELOAD_TOKENS.includes(raw.reload) ? raw.reload : 'none',
    at: Number.isFinite(Number(raw.at)) && Number(raw.at) > 0 ? Number(raw.at) : 0,
  };
}
// v1.0.78 tile-reload retry decision (pure): a wedged/blank SPA tile
// that still yields zero assistant after extraction retries and the
// recent-chat fallback gets ONE reload + re-extract, explicit
// thread/wake opens only. Never a tile in front of the owner, never
// busy (approval/send/hunt/remote-login), never needs-login, and a
// per-profile cooldown stops reload loops on live-sync polls.
const RELOAD_COOLDOWN_MS = 4 * 60 * 1000;
function reloadGuard(opts = {}) {
  const no = reason => ({ allow: false, reason });
  if (!opts.explicit) return no('background');
  if (opts.hasAssistant) return no('assistant-present');
  // v1.0.84 foreground tile + explicit open: reload allowed (zero
  // assistant, busy/typing checked by caller) — visible alone no
  // longer blocks forever under foreground-always.
  if (opts.tileVisible && !opts.foregroundHistory) return no('visible');
  if (opts.busy) return no('busy');
  if (opts.needsLogin) return no('login');
  const now = Number(opts.now) || Date.now();
  const cooldown = Number(opts.cooldownMs) || RELOAD_COOLDOWN_MS;
  if (opts.lastReloadAt && now - Number(opts.lastReloadAt) < cooldown) return no('cooldown');
  return { allow: true, reason: 'allow' };
}
function normalizeRecentDiag(raw) {
  if (!raw || typeof raw !== 'object') return null;
  return {
    links: Math.max(0, Math.min(999, Number(raw.links) || 0)),
    method: RECENT_METHODS.includes(raw.method) ? raw.method : 'none',
    result: RECENT_RESULTS.includes(raw.result) ? raw.result : 'error',
    finalPath: ['/', '/chat', '/login', '/settings', '/other', ''].includes(raw.finalPath)
      ? raw.finalPath : coarsePathClass(raw.finalPath),
    navButtons: Math.max(0, Math.min(999, Number(raw.navButtons) || 0)),
    navLabels: normalizeNavLabels(raw.navLabels),
    routesTried: Math.max(0, Math.min(99, Number(raw.routesTried) || 0)),
    routeHit: RECENT_ROUTES.includes(raw.routeHit) ? raw.routeHit : null,
    navVisible: Math.max(0, Math.min(999, Number(raw.navVisible) || 0)),
    domTotal: Math.max(0, Math.min(999999, Number(raw.domTotal) || 0)),
    domButtons: Math.max(0, Math.min(9999, Number(raw.domButtons) || 0)),
    domAnchors: Math.max(0, Math.min(9999, Number(raw.domAnchors) || 0)),
    domFrames: Math.max(0, Math.min(999, Number(raw.domFrames) || 0)),
    domShadow: Math.max(0, Math.min(9999, Number(raw.domShadow) || 0)),
    bodyTextLen: Math.max(0, Math.min(9999999, Number(raw.bodyTextLen) || 0)),
    readyState: ['loading','interactive','complete',''].includes(raw.readyState) ? raw.readyState : '',
    hostClass: ['muse','muse-sub','other','blank'].includes(raw.hostClass) ? raw.hostClass : 'other',
    clickLog: (Array.isArray(raw.clickLog) ? raw.clickLog : [])
      .map(v => String(v || ''))
      .filter(v => /^(search|chat|more|activity|hamburger|sidebar|home|activate|key|focus|body|reload|extract):(found|missing|clicked|dom|ok|fail|ctrlk|ctrlshiftk|esc|assistant|blocks|none|links\d{1,3}|dom\d{1,6}|ov\d{1,3}|\d{1,7})$/.test(v))
      .slice(0, 32),
    // v1.0.74 search-overlay DOM inspection, counts ONLY.
    searchOverlay: (() => { const o = (raw.searchOverlay && typeof raw.searchOverlay === 'object') ? raw.searchOverlay : {};
      const n = v => Math.max(0, Math.min(9999, Number(v) || 0));
      return { containers: n(o.containers), inputs: n(o.inputs), options: n(o.options),
        links: n(o.links), buttons: n(o.buttons), items: n(o.items), visible: n(o.visible) }; })(),
  };
}
const RECENT_BAD_SEG = /^(new|home|settings|login|signin|sign-in|auth|feed|goals|library|ideas|profile|account|help|upgrade|search|history|chats|conversations|threads|chat|conversation|thread)$/i;
function isConversationPath(pathname, search) {
  const path = String(pathname || '');
  const m = path.match(/\/(?:chat|c|conversation|thread|chats|conversations|threads)\/([A-Za-z0-9_-]{4,80})(?:\/|$)/i)
    || path.match(/\/(?:[a-z0-9_-]*(?:chat|thread|conversation)[a-z0-9_-]*)\/([A-Za-z0-9_-]{4,80})(?:\/|$)/i);
  if (m && !RECENT_BAD_SEG.test(m[1])) return true;
  const q = String(search || '').match(/[?&](?:chatId|threadId|conversationId|chat|thread|conversation|id)=([A-Za-z0-9_-]{4,80})/i);
  if (q && !RECENT_BAD_SEG.test(q[1])) return true;
  const seg = path.split('/').filter(Boolean).pop() || '';
  return /^[A-Za-z0-9_-]{16,80}$/.test(seg) && /\d/.test(seg) && !RECENT_BAD_SEG.test(seg);
}
// Host-side validation before any navigation: same origin as the
// tile home (muse.ai in production; the VM fake origin in tests),
// https on muse.ai, conversation-shaped path/query only. Anything
// else (external, javascript:, /new, /login, other surfaces) -> null.
function validateRecentHref(href, homeUrl) {
  let home; let u;
  try { home = new URL(String(homeUrl || 'https://muse.ai/')); } catch { return null; }
  try { u = new URL(String(href || ''), home); } catch { return null; }
  if (u.origin !== home.origin) return null;
  const museHost = home.hostname === 'muse.ai' || home.hostname.endsWith('.muse.ai');
  if (museHost && u.protocol !== 'https:') return null;
  if (!museHost && u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  if (!isConversationPath(u.pathname, u.search)) return null;
  u.hash = '';
  return u.href;
}
// v1.0.82 last-good chat URL gate. The home/new-chat page also has a
// composer, so "composer seen" recorded muse.ai/ as the chat URL and
// every wake/reload returned home (no conversation in DOM, history
// zero — AiSolution). Record a chat URL ONLY when it is conversation-
// shaped, or assistant messages were actually extracted there (SPA
// root rendering a conversation). Pure + fixture-tested.
function isConversationUrl(raw) {
  try { const u = new URL(String(raw || '')); return isConversationPath(u.pathname, u.search); }
  catch { return false; }
}
function shouldRecordChatUrl(raw, assistantFound) {
  let u;
  try { u = new URL(String(raw || '')); } catch { return false; }
  if (isConversationPath(u.pathname, u.search)) return true;
  if (!assistantFound) return false;
  const cls = coarsePathClass(u.pathname);
  return cls !== '/login' && cls !== '/settings';
}
// Prefer a conversation-shaped URL over a remembered root/other page.
function pickChatReturnUrl(chat, muse, home) {
  if (chat && isConversationUrl(chat)) return chat;
  if (muse && isConversationUrl(muse)) return muse;
  return chat || muse || home;
}
// Migration: persisted chat entries that are not conversation-shaped
// (poisoned home root from <=1.0.81) are dropped; muse entries kept.
function migrateLastGoodUrls(chatMap, museMap) {
  const chat = {}; let dropped = 0;
  for (const [k, v] of Object.entries(chatMap && typeof chatMap === 'object' ? chatMap : {})) {
    if (v && isConversationUrl(v)) chat[k] = v; else dropped++;
  }
  const muse = {};
  for (const [k, v] of Object.entries(museMap && typeof museMap === 'object' ? museMap : {})) {
    if (v) muse[k] = v;
  }
  return { chat, muse, dropped };
}
// Shared in-tile deep scan, returned as a script string. Kept to a
// small DOM surface so VM fixtures run the exact same code. Returns
// candidates [{href|null, visible, x, y, ord}] + sidebar opener
// coords. No text/names leave the tile: hrefs are host-side only
// (validated, never logged/diag), labels are matched in-tile only.
function recentScanCore() {
  return `
  function deepAll() {
    var out = [], seenSet = typeof Set !== 'undefined' ? new Set() : null, seen = [];
    function seenHas(el) { return seenSet ? seenSet.has(el) : seen.indexOf(el) >= 0; }
    function seenAdd(el) { if (seenSet) seenSet.add(el); else seen.push(el); }
    function scan(r, depth) {
      if (!r || depth > 6 || !r.querySelectorAll) return;
      var els = [];
      try { els = Array.prototype.slice.call(r.querySelectorAll('*')); } catch (e) {}
      for (var i = 0; i < els.length; i++) {
        var el = els[i];
        if (!seenHas(el)) { seenAdd(el); out.push(el); }
        try { if (el.shadowRoot) scan(el.shadowRoot, depth + 1); } catch (e) {}
        try {
          if (String(el.tagName || '').toLowerCase() === 'iframe' && el.contentDocument) {
            scan(el.contentDocument, depth + 1);
          }
        } catch (e) {}
      }
    }
    // v1.0.71 scan-root fix: live diag navButtons=0 links=0 while
    // composer=yes — scan from documentElement AND walk childNodes
    // recursively as fallback (querySelectorAll('*') on the document
    // can miss in parked/occluded views; childNodes always walks).
    scan(document, 0);
    try { if (document.documentElement) scan(document.documentElement, 0); } catch (e) {}
    try { if (document.body) scan(document.body, 0); } catch (e) {}
    (function walk(n, depth) {
      if (!n || depth > 40) return;
      var kids = [];
      try { kids = Array.prototype.slice.call(n.childNodes || n.children || []); } catch (e) {}
      for (var i = 0; i < kids.length; i++) {
        var el = kids[i];
        if (el && el.tagName) {
          if (!seenHas(el)) { seenAdd(el); out.push(el); }
          try { if (el.shadowRoot) walk(el.shadowRoot, depth + 1); } catch (e) {}
          try {
            if (String(el.tagName).toLowerCase() === 'iframe' && el.contentDocument) walk(el.contentDocument, depth + 1);
          } catch (e) {}
        }
        walk(el, depth + 1);
      }
    })(document, 0);
    return out;
  }
  var NON_TEXT2 = { script: 1, style: 1, noscript: 1, template: 1, link: 1, meta: 1, title: 1, head: 1 };
  function visibleTextLen(el) {
    if (!el || NON_TEXT2[tagOf(el)]) return 0;
    var kids = [];
    try { kids = Array.prototype.slice.call(el.childNodes || el.children || []); } catch (e) {}
    if (!kids.length) { try { return String(el.textContent || '').length; } catch (e) { return 0; } }
    var n = 0;
    for (var i = 0; i < kids.length; i++) {
      var k = kids[i];
      if (k.nodeType === 3) n += String(k.textContent || '').length;
      else if (k.tagName && !NON_TEXT2[String(k.tagName).toLowerCase()]) n += visibleTextLen(k);
      else if (!k.tagName && k.childNodes) n += visibleTextLen(k);
    }
    return n;
  }
  // v1.0.74 search-overlay inspection: counts ONLY (no text/labels/hrefs).
  function textOf(el) {
    if (!el || NON_TEXT2[tagOf(el)]) return '';
    var kids=[]; try{kids=Array.prototype.slice.call(el.childNodes||el.children||[]);}catch(e){}
    if(!kids.length){try{return String(el.textContent||'');}catch(e){return '';}}
    var out=[]; if(typeof el.ownText==='string'&&el.ownText)out.push(el.ownText);
    for(var i=0;i<kids.length;i++){var k=kids[i];
      if(k.nodeType===3)out.push(String(k.textContent||''));
      else if(k.tagName&&!NON_TEXT2[String(k.tagName).toLowerCase()])out.push(textOf(k));
      else if(!k.tagName&&k.childNodes)out.push(textOf(k));}
    return out.join(' ');
  }
  function overlayDiag() {
    var els = deepAll(), containers = [];
    for (var i = 0; i < els.length; i++) {
      var el = els[i], role = attr(el, 'role').toLowerCase();
      var c = (attr(el, 'class') + ' ' + attr(el, 'data-testid')).toLowerCase();
      if (role === 'dialog' || role === 'alertdialog' || role === 'listbox'
          || attr(el, 'aria-modal') === 'true'
          || /(dialog|overlay|modal|palette|search-results|search-overlay|command)/.test(c)) containers.push(el);
    }
    var out = { containers: containers.length, inputs: 0, options: 0, links: 0, buttons: 0, items: 0, visible: 0 };
    function inside(el) {
      var n = el, hops = 0;
      while (n && hops++ < 30) { if (containers.indexOf(n) >= 0) return true;
        n = n.parentElement || (n.parentNode && n.parentNode.host) || null; }
      return false;
    }
    for (var j = 0; j < els.length; j++) {
      var e2 = els[j];
      if (containers.length && !inside(e2)) continue;
      if (!containers.length) continue;
      var tg = tagOf(e2), r2 = attr(e2, 'role').toLowerCase();
      if (tg === 'input' || tg === 'textarea' || r2 === 'searchbox' || r2 === 'textbox' || r2 === 'combobox') out.inputs++;
      if (r2 === 'option' || r2 === 'menuitem' || r2 === 'listitem') out.options++;
      if (tg === 'a') out.links++;
      if (tg === 'button' || r2 === 'button') out.buttons++;
      var tab = attr(e2, 'tabindex');
      if (tg === 'li' || (tab !== '' && Number(tab) >= 0) || attr(e2, 'style').toLowerCase().indexOf('pointer') >= 0) out.items++;
      if (isVisible(e2)) out.visible++;
    }
    return out;
  }
  function domDiag() {
    var els = deepAll(), btns = 0, anchors = 0, frames = 0, shadow = 0;
    for (var i = 0; i < els.length; i++) {
      var tg = tagOf(els[i]), role = attr(els[i], 'role').toLowerCase();
      if (tg === 'button' || role === 'button' || tg === 'input') btns++;
      if (tg === 'a') anchors++;
      if (tg === 'iframe') frames++;
      try { if (els[i].shadowRoot) shadow++; } catch (e) {}
    }
    var bt = 0;
    try { bt = visibleTextLen(document.body); } catch (e) {}
    var host = '';
    try { host = String((location && location.hostname) || ''); } catch (e) {}
    return {
      domTotal: els.length, domButtons: btns, domAnchors: anchors,
      domFrames: frames, domShadow: shadow, bodyTextLen: bt,
      readyState: ['loading','interactive','complete'].indexOf(String(document.readyState || '')) >= 0
        ? String(document.readyState) : '',
      hostClass: !host ? 'blank' : host === 'muse.ai' ? 'muse'
        : /\.muse\.ai$/.test(host) ? 'muse-sub' : 'other',
    };
  }
  function attr(el, n) {
    try { var v = el.getAttribute ? el.getAttribute(n) : null; return v == null ? '' : String(v); }
    catch (e) { return ''; }
  }
  function tagOf(el) { return String(el.tagName || '').toLowerCase(); }
  function rectOf(el) {
    try {
      var r = el.getBoundingClientRect ? el.getBoundingClientRect() : null;
      if (!r) return null;
      return { left: r.left || 0, top: r.top || 0, width: r.width || 0, height: r.height || 0 };
    } catch (e) { return null; }
  }
  function isVisible(el) {
    try {
      if (attr(el, 'hidden') !== '' || attr(el, 'aria-hidden') === 'true') return false;
      var st = attr(el, 'style').toLowerCase();
      if (st.indexOf('display:none') >= 0 || st.indexOf('display: none') >= 0
        || st.indexOf('visibility:hidden') >= 0 || st.indexOf('visibility: hidden') >= 0) return false;
      var r = rectOf(el);
      if (r && r.width > 0 && r.height > 0) return true;
      if (el.offsetParent) return true;
      return false;
    } catch (e) { return false; }
  }
  function centre(el) {
    var r = rectOf(el);
    if (!r || r.width <= 0 || r.height <= 0) return { x: null, y: null };
    // v1.0.75 click coordinates: clamp the centre into the viewport.
    // A parked/offscreen tile can report a centre outside the view
    // (partially off-edge element); sendInputEvent there hits
    // nothing. Only clamp when the rect intersects the viewport.
    var vw = 0, vh = 0;
    try { vw = window.innerWidth || 0; vh = window.innerHeight || 0; } catch (e) {}
    var x = r.left + r.width / 2, y = r.top + r.height / 2;
    if (vw > 0 && r.left < vw && r.left + r.width > 0) x = Math.min(Math.max(x, 2), vw - 2);
    if (vh > 0 && r.top < vh && r.top + r.height > 0) y = Math.min(Math.max(y, 2), vh - 2);
    return { x: Math.round(x), y: Math.round(y) };
  }
  var BAD = /^(new|home|settings|login|signin|sign-in|auth|feed|goals|library|ideas|profile|account|help|upgrade|search|history|chats|conversations|threads|chat|conversation|thread)$/i;
  function convPath(path, search) {
    var m = String(path || '').match(/\\/(?:chat|c|conversation|thread|chats|conversations|threads)\\/([A-Za-z0-9_-]{4,80})(?:\\/|$)/i)
      || String(path || '').match(/\\/(?:[a-z0-9_-]*(?:chat|thread|conversation)[a-z0-9_-]*)\\/([A-Za-z0-9_-]{4,80})(?:\\/|$)/i);
    if (m && !BAD.test(m[1])) return true;
    var q = String(search || '').match(/[?&](?:chatId|threadId|conversationId|chat|thread|conversation|id)=([A-Za-z0-9_-]{4,80})/i);
    if (q && !BAD.test(q[1])) return true;
    var segs = String(path || '').split('/').filter(Boolean);
    var seg = segs.length ? segs[segs.length - 1] : '';
    return /^[A-Za-z0-9_-]{16,80}$/.test(seg) && /\d/.test(seg) && !BAD.test(seg);
  }
  function hrefOf(el) {
    var raw = '';
    try { raw = el.href ? String(el.href) : ''; } catch (e) {}
    if (!raw) raw = attr(el, 'href') || attr(el, 'data-href') || attr(el, 'data-url')
      || attr(el, 'data-link') || attr(el, 'data-target');
    if (raw) {
      var path = raw, search = '';
      var qi = raw.indexOf('?');
      if (qi >= 0) { path = raw.slice(0, qi); search = raw.slice(qi); }
      try {
        var u = new URL(raw, (location && location.origin) || 'https://muse.ai');
        path = u.pathname; search = u.search;
        if (convPath(path, search)) return u.href;
        return '';
      } catch (e) {
        return convPath(path, search) ? raw : '';
      }
    }
    var idAttrs = ['data-thread-id', 'data-conversation-id', 'data-chat-id',
      'data-thread', 'data-conversation', 'data-chat'];
    for (var i = 0; i < idAttrs.length; i++) {
      var v = attr(el, idAttrs[i]).trim();
      if (!v) continue;
      if (v.indexOf('/') >= 0) { if (convPath(v, '')) return v; continue; }
      if (/^[A-Za-z0-9_-]{4,80}$/.test(v) && !BAD.test(v)) return '/chat/' + v;
    }
    return '';
  }
  var CONTROL_LABEL = /^(new chat|new conversation|settings|search|home|feed|ideas|goals|library|more|menu|history|chats|conversations|sign in|log in|profile|account|upgrade|help|close|back)$/i;
  function labelOf(el) {
    if (NON_TEXT2[tagOf(el)]) return '';
    var t = '';
    try { t = String(el.innerText || ''); } catch (e) {}
    if (!t.trim()) t = textOf(el);
    // v1.0.82 first line only: a recent-chat row is title + preview +
    // time; the joined label blew the old 160-char cap and the row was
    // rejected. The title (first line) is the label that matters.
    var lines = t.split(/\\r?\\n/);
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i].replace(/\\s+/g, ' ').trim();
      if (line) return line;
    }
    return t.replace(/\\s+/g, ' ').trim();
  }
  function cursorPointer(el) {
    // v1.0.82: Tailwind cursor-pointer class, inline style, or the
    // computed cursor — SPA list rows are often plain divs.
    var cls = ' ' + attr(el, 'class') + ' ';
    if (/ cursor-pointer /.test(cls)) return true;
    if (attr(el, 'style').toLowerCase().indexOf('pointer') >= 0) return true;
    try {
      if (typeof getComputedStyle === 'function') {
        var cs = getComputedStyle(el);
        if (cs && String(cs.cursor || '') === 'pointer') return true;
      }
    } catch (e) {}
    return false;
  }
  function inSidebar(el) {
    var n = el, hops = 0;
    while (n && hops++ < 12) {
      var tg = tagOf(n);
      if (tg === 'nav' || tg === 'aside') return true;
      var c = (attr(n, 'class') + ' ' + attr(n, 'data-testid') + ' ' + attr(n, 'aria-label')).toLowerCase();
      var nr = attr(n, 'role').toLowerCase();
      // v1.0.82 listbox/dialog/menu ancestry: search palettes and
      // recent lists render as role=listbox/dialog/menu containers.
      if (/(sidebar|side-bar|drawer|history|chat-list|conversation-list|recent|search|dialog|overlay|modal|palette|results|listbox)/.test(c) || nr==='dialog' || nr==='alertdialog' || nr==='listbox' || nr==='menu' || attr(n,'aria-modal')==='true') return true;
      n = n.parentElement || (n.parentNode && n.parentNode.host) || null;
    }
    return false;
  }
  function candidates() {
    var els = deepAll();
    // v1.0.82 href first pass: collect navigable candidates over the
    // WHOLE DOM before click-only rows can fill the 24 cap (DOM-order
    // break used to starve real conversation links later in the tree).
    var hrefOut = [], clickOut = [], seenHref = {}, seenLabel = {};
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      var tg = tagOf(el);
      if (NON_TEXT2[tg]) continue;
      var role = attr(el, 'role').toLowerCase();
      var href = hrefOf(el);
      var tab = attr(el, 'tabindex');
      var clickable = tg === 'a' || tg === 'button' || tg === 'li' || role === 'link' || role === 'button'
        || role === 'listitem' || role === 'menuitem' || role === 'option'
        || (tab !== '' && Number(tab) >= 0)
        || !!href;
      if (!clickable && !href) {
        // Plain-div row: only worth a computed-style probe inside a
        // sidebar/list/dialog container with a plausible title line.
        if (!inSidebar(el)) continue;
        var lab0 = labelOf(el);
        if (lab0.length < 3 || lab0.length > 300 || CONTROL_LABEL.test(lab0)) continue;
        if (!cursorPointer(el)) continue;
        clickable = true;
      }
      if (!clickable) continue;
      if (!href) {
        // Button/list entry with no href: only inside a sidebar/history
        // container, with a real (non-control) first-line label.
        if (!inSidebar(el)) continue;
        var lab = labelOf(el);
        if (lab.length < 3 || lab.length > 300 || CONTROL_LABEL.test(lab)) continue;
        var r0 = rectOf(el);
        if (r0 && r0.height > 240) continue; // whole-list container, not a row
        if (seenLabel[lab]) continue;
        seenLabel[lab] = true;
      } else if (seenHref[href]) {
        continue;
      }
      if (href) seenHref[href] = true;
      var c = centre(el);
      var cand = { el: el, href: href || null, visible: isVisible(el), x: c.x, y: c.y };
      if (href) { if (hrefOut.length < 24) hrefOut.push(cand); }
      else if (clickOut.length < 24) clickOut.push(cand);
    }
    var out = hrefOut.concat(clickOut).slice(0, 24);
    // Visible first, href (navigable) before click-only, DOM order kept.
    out = out.map(function (o, idx) { o.ord0 = idx; return o; })
      .sort(function (a, b) {
        var sa = (a.visible ? 0 : 2) + (a.href ? 0 : 1);
        var sb = (b.visible ? 0 : 2) + (b.href ? 0 : 1);
        return sa - sb || a.ord0 - b.ord0;
      }).slice(0, 8);
    out.forEach(function (o, idx) { o.ord = idx; });
    return out;
  }
  function sidebarOpener() {
    var els = deepAll();
    var best = null;
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      var tg = tagOf(el);
      var role = attr(el, 'role').toLowerCase();
      if (!(tg === 'button' || tg === 'a' || role === 'button' || role === 'link')) continue;
      var lab = (attr(el, 'aria-label') + ' ' + attr(el, 'title') + ' ' + labelOf(el))
        .replace(/\\s+/g, ' ').trim().toLowerCase();
      var cls = (attr(el, 'class') + ' ' + attr(el, 'data-testid')).toLowerCase();
      var hit = lab.length <= 60 && /(^|\\b)(menu|sidebar|history|chats|conversations|recent chats|open menu|open sidebar|show sidebar|toggle sidebar|navigation)(\\b|$)/.test(lab)
        || /(hamburger|menu-button|sidebar-toggle|drawer-toggle)/.test(cls);
      if (!hit) continue;
      if (/close|hide/.test(lab)) continue;
      var cand = { el: el, visible: isVisible(el) };
      var c = centre(el); cand.x = c.x; cand.y = c.y;
      if (cand.visible && cand.x != null) return cand;
      if (!best) best = cand;
    }
    return best;
  }
  var NAV_ALLOW = ['chat','chats','feed','ideas','goals','library','more','menu','activity','history','search','new chat','approvals','side chats','recent','conversations','home','settings','profile','hamburger'];
  function navLabelOf(el) {
    var raw = (attr(el,'aria-label')+' '+attr(el,'title')+' '+labelOf(el)).replace(/\\s+/g,' ').trim().toLowerCase();
    var allowSorted = NAV_ALLOW.slice().sort(function(a,b){return b.length-a.length;});
    for (var i=0;i<allowSorted.length;i++) {
      var k=allowSorted[i];
      if (raw===k) return k;
      if (new RegExp('(^|\\\\b)'+k.replace(/ /g,'\\s+')+'(\\\\b|$)').test(raw) && raw.length<=40) return k;
    }
    var cls=(attr(el,'class')+' '+attr(el,'data-testid')).toLowerCase();
    if (/(hamburger|menu-button|sidebar-toggle|drawer-toggle)/.test(cls)) return 'hamburger';
    if (/^[☰≡]$/.test(raw)) return 'hamburger';
    return '';
  }
  function navButtons() {
    var els=deepAll(), out=[];
    for (var i=0;i<els.length;i++) {
      var el=els[i], tg=tagOf(el), role=attr(el,'role').toLowerCase();
      if (!(tg==='button'||tg==='a'||role==='button'||role==='link'||role==='tab'||role==='menuitem')) continue;
      // v1.0.71: do NOT filter by visibility — parked/offscreen tiles
      // report 0-size rects for every button (live navButtons=0 with
      // composer=yes). Count all, prefer visible for openers, DOM
      // click fallback when geometry is unusable.
      var lab=navLabelOf(el), c=centre(el), r=rectOf(el);
      out.push({el:el,label:lab,x:c.x,y:c.y,visible:isVisible(el),left:r?r.left:9999,top:r?r.top:9999,width:r?r.width:0,height:r?r.height:0,
        expanded:attr(el,'aria-expanded'), haspopup:attr(el,'aria-haspopup')});
    }
    out.sort(function(a,b){ return (a.visible?0:1)-(b.visible?0:1); });
    return out;
  }
  function navDiag() {
    var btns=navButtons(), labels=[];
    btns.forEach(function(b){ if(b.label&&labels.indexOf(b.label)<0)labels.push(b.label); });
    return { buttons: btns.length, visible: btns.filter(function(b){return b.visible;}).length, labels: labels.slice(0,20) };
  }
  function navOpener(kind) {
    var btns=navButtons(), i, b;
    if (kind==='hamburger') {
      for(i=0;i<btns.length;i++){b=btns[i];if(b.label==='hamburger'||b.label==='menu')return b;}
      // icon-only small button top-left (real Muse header ≡)
      var tl=btns.filter(function(x){return !x.label&&x.left<90&&x.top<130&&x.width>0&&x.width<=70&&x.height>0&&x.height<=70;})
        .sort(function(a,c){return (a.top-c.top)||(a.left-c.left);});
      return tl[0]||null;
    }
    var want={more:['more'],search:['search'],chat:['chat','chats'],activity:['activity','approvals','history','chats','side chats','conversations','recent']}[kind]||[kind];
    for(var w=0;w<want.length;w++) for(i=0;i<btns.length;i++) if(btns[i].label===want[w]) return btns[i];
    return null;
  }

  `;
}
function recentScanScript() {
  return `(() => { ${recentScanCore()}
  var cands = candidates();
  var side = sidebarOpener();
  return {
    links: cands.map(function (o) {
      return { href: o.href, visible: !!o.visible, x: o.x, y: o.y, ord: o.ord };
    }),
    sidebar: side ? { visible: !!side.visible, x: side.x, y: side.y } : null,
    nav: navDiag(),
    dom: domDiag(),
    overlay: overlayDiag(),
  };
})()`;
}
// Locate (and optionally DOM-click) the sidebar/menu/history opener.
// Main prefers a real input click at the returned centre; DOM click
// is the fallback when the opener has no usable geometry.
function recentSidebarScript(doClick) {
  return `(() => { ${recentScanCore()}
  var side = sidebarOpener();
  if (!side) return { found: false, clicked: false, x: null, y: null, visible: false };
  var clicked = false;
  if (${doClick ? 'true' : 'false'}) {
    try { if (side.el.scrollIntoView) side.el.scrollIntoView({ block: 'center' }); } catch (e) {}
    try { side.el.click(); clicked = true; } catch (e) {}
  }
  return { found: true, clicked: clicked, x: side.x, y: side.y, visible: !!side.visible };
})()`;
}
function recentNavScript(kind, doClick) {
  const k = ['hamburger','more','chat','activity','search'].includes(kind) ? kind : 'hamburger';
  return `(() => { ${recentScanCore()}
  var side = navOpener('${k}');
  var diag = navDiag();
  if (side && side.el) { try { if (side.el.scrollIntoView) side.el.scrollIntoView({ block: 'center' }); } catch (e) {}
    try { if (side.el.focus) side.el.focus(); } catch (e) {}
    var cc = centre(side.el); if (cc.x != null) { side.x = cc.x; side.y = cc.y; } }
  if (!side) return { found: false, clicked: false, x: null, y: null, label: '', nav: diag, dom: domDiag() };
  var clicked = false;
  if (${doClick ? 'true' : 'false'}) {
    try { if (side.el.scrollIntoView) side.el.scrollIntoView({ block: 'center' }); } catch (e) {}
    try { side.el.click(); clicked = true; } catch (e) {}
  }
  return { found: true, clicked: clicked, x: side.x, y: side.y, label: side.label || '', nav: diag, dom: domDiag() };
})()`;
}
// Re-find candidate #ord (same scan/sort as recentScanScript),
// scroll it into view and return its centre for a real input click.
// DOM-clicks only when there is no usable geometry (hidden entry).
function recentClickScript(ord) {
  const n = Math.max(0, Math.min(7, Number(ord) || 0));
  return `(async () => { ${recentScanCore()}
  var cands = candidates();
  var o = cands[${n}];
  if (!o) return { found: false, x: null, y: null, domClicked: false };
  try { if (o.el.scrollIntoView) o.el.scrollIntoView({ block: 'center', inline: 'center' }); } catch (e) {}
  try { if (o.el.focus) o.el.focus(); } catch (e) {}
  await new Promise(function (r) { setTimeout(r, 450); });
  var c = centre(o.el);
  if (c.x != null && c.y != null) return { found: true, x: c.x, y: c.y, domClicked: false };
  var clicked = false;
  try { o.el.click(); clicked = true; } catch (e) {}
  return { found: true, x: null, y: null, domClicked: clicked };
})()`;
}


// v1.0.75 parked-view visible emulation: a tray/offscreen tile is
// occluded, so the SPA sees visibilityState=hidden, throttles rAF and
// ignores opener clicks (live: bodyTextLen=93, overlay=0, clicks no
// effect). Report visible + focused and wake render loops. Returns
// booleans only — no text leaves the tile.
function activateScript() {
  return `(async () => {
    var out = { visibility: '', focused: false, raf: false };
    try {
      if (document.visibilityState !== 'visible') {
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: function () { return 'visible'; } });
        Object.defineProperty(document, 'hidden', { configurable: true, get: function () { return false; } });
      }
    } catch (e) {}
    try { document.dispatchEvent(new Event('visibilitychange')); } catch (e) {}
    try { window.focus(); } catch (e) {}
    try { window.dispatchEvent(new Event('focus')); } catch (e) {}
    try { if (document.body && document.body.focus) document.body.focus(); } catch (e) {}
    try { out.visibility = String(document.visibilityState || ''); } catch (e) {}
    try { out.focused = !!(document.hasFocus && document.hasFocus()); } catch (e) {}
    try {
      out.raf = await Promise.race([
        new Promise(function (r) { requestAnimationFrame(function () { r(true); }); }),
        new Promise(function (r) { setTimeout(function () { r(false); }, 600); })]);
    } catch (e) {}
    return out;
  })()`;
}

module.exports = { activateScript, isScriptLikeText, purgeScriptMessages, NAV_LABELS, RECENT_ROUTES, normalizeNavLabels, validateRecentRoute, recentNavScript, recentChatGuard, axFallbackAllowed, recentScanScript, recentSidebarScript, recentClickScript, validateRecentHref, isConversationUrl, shouldRecordChatUrl, pickChatReturnUrl, migrateLastGoodUrls, normalizeRecentDiag, normalizeHistoryDiag, reloadGuard, RELOAD_COOLDOWN_MS, RELOAD_TOKENS, RECENT_GUARDS, coarsePathClass, isConversationPath, RECENT_METHODS, RECENT_RESULTS, FetchThrottle, extractorScript, normalizeExtraction, dedupeMessages, validTimeLabel, normalizeDomShape, formatDomShape, normalizeParity, formatParity, HistoryStore, messageKey, axMessages, MAX_MESSAGES, MAX_TEXT, PERSIST_MAX_MESSAGES, PERSIST_MAX_TEXT, PERSIST_MAX_TOTAL_CHARS, REASONS, STRATEGIES, DOM_TAGS, DOM_ROLES, DOM_ARIA_WORDS, DOM_CLASS_WORDS, PARITY_EXCLUDED, PARITY_HEIGHTS };
