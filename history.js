// Muse Multi — real chat history extraction + host-side store (v1.0.41).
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
'use strict';
const crypto = require('crypto');

const MAX_MESSAGES = 50;      // latest N only
const MAX_TEXT = 4000;        // per-message character cap
const MAX_PREVIEW = 160;
const REASONS = ['tile-asleep', 'logged-out', 'history-not-loaded', 'extraction-empty', 'not-shared', 'tile-failed'];
const STRATEGIES = ['data-role', 'semantic-article', 'class-bubble', 'aria-message', 'prose', 'repeated-siblings'];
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


  // ---- v1.0.40 broader strategies (real muse.ai DOM missed s1-s3) ----
  function tagOf(el) { return String(el.tagName || '').toLowerCase(); }
  function parentOf(el) { return el.parentElement || el.parent || null; }
  function rectOf(el) {
    try { var r = el.getBoundingClientRect && el.getBoundingClientRect();
      return r ? { left: r.left || 0, right: r.right || 0, width: r.width || 0, top: r.top || 0, height: r.height || 0 } : null;
    } catch (e) { return null; }
  }
  function styleOf(el) {
    try { return (typeof getComputedStyle === 'function') ? getComputedStyle(el) : null; } catch (e) { return null; }
  }
  function excluded(el) {
    var n = el, hops = 0;
    while (n && hops++ < 12) {
      var t = tagOf(n), role = String(attr(n, 'role') || ''), c = cls(n).toLowerCase();
      if (t === 'nav' || t === 'aside' || t === 'header' || t === 'footer') return true;
      if (/^(navigation|banner|complementary|menubar|toolbar)$/.test(role)) return true;
      if (/(sidebar|side-nav|sidenav|topbar|app-header)/.test(c)) return true;
      n = parentOf(n);
    }
    return false;
  }
  function hasComposerInside(el) { return all(el, 'textarea, [contenteditable="true"]').length > 0; }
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
  function inMain(el) {
    if (mainEl === document) return true;
    var n = el, hops = 0;
    while (n && hops++ < 20) { if (n === mainEl) return true; n = parentOf(n); }
    return false;
  }
  // Strategy 4: aria-labelled messages + role=log/listitem entries.
  var s4 = collect(allEls.filter(function (el) {
    if (excluded(el) || !inMain(el) || hasComposerInside(el)) return false;
    var label = String(attr(el, 'aria-label') || '');
    var role = String(attr(el, 'role') || '');
    if (/message|said|reply|response/i.test(label) && signalRole(el)) return true;
    if ((role === 'listitem' || role === 'log') && signalRole(el)) return true;
    return false;
  }), signalRole);
  // Strategy 5: markdown/prose containers (assistant unless signalled user).
  var s5 = collect(allEls.filter(function (el) {
    if (excluded(el) || !inMain(el) || hasComposerInside(el)) return false;
    if (!/(^|[\\s_-])(prose|markdown|md-content|rendered-markdown)([\\s_-]|$)/i.test(cls(el))) return false;
    return rawText(el).length >= 2;
  }), function (el) { return signalRole(el) || 'assistant'; });
  // Strategy 6: repeated sibling text blocks in the main scroll area.
  // Roles from signal / alignment / prose, then alternation from anchors.
  var candidateBlocks = 0, candidateTextChars = 0;
  function repeatedSiblings() {
    var parents = [], seenP = [];
    allEls.forEach(function (el) {
      var par = parentOf(el);
      if (par && seenP.indexOf(par) < 0) { seenP.push(par); parents.push(par); }
    });
    var best = null;
    parents.forEach(function (par) {
      if (excluded(par) || !inMain(par)) return;
      var kids = Array.prototype.slice.call(par.children || []).filter(function (k) {
        var t = tagOf(k);
        if (/^(script|style|nav|aside|header|footer|button|form)$/.test(t)) return false;
        if (excluded(k) || hasComposerInside(k)) return false;
        if (all(k, 'button, [role="button"]').length > 3) return false;
        return rawText(k).length >= 2;
      });
      if (kids.length < 2) return;
      var total = kids.reduce(function (a, k) { return a + rawText(k).length; }, 0);
      if (total < 40) return;
      var known = kids.filter(function (k) { return signalRole(k) || isProse(k); }).length;
      var pr = rectOf(par), aligned = 0;
      kids.forEach(function (k) {
        var r = rectOf(k);
        if (r && pr && pr.width > 0 && r.width > 0 && r.width < pr.width * 0.92) aligned++;
      });
      var score = total + known * 500 + aligned * 100;
      if (!best || score > best.score) best = { par: par, kids: kids, total: total, known: known, aligned: aligned, score: score };
    });
    if (!best) return [];
    candidateBlocks = best.kids.length; candidateTextChars = best.total;
    var pr2 = rectOf(best.par);
    var roles = best.kids.map(function (k) {
      var r = signalRole(k);
      if (r) return r;
      if (isProse(k)) return 'assistant';
      var kr = rectOf(k), st = styleOf(k);
      if (st && (st.marginLeft === 'auto' || st.alignSelf === 'flex-end' || st.justifyContent === 'flex-end')) return 'user';
      if (kr && pr2 && pr2.width > 0 && kr.width > 0) {
        var center = (kr.left + kr.right) / 2, pc = (pr2.left + pr2.right) / 2;
        if (kr.width < pr2.width * 0.92 && center > pc + pr2.width * 0.08) return 'user';
        if (kr.width < pr2.width * 0.92 && center < pc - pr2.width * 0.08) return 'assistant';
      }
      return null;
    });
    // Alternation from any known anchor; no anchor at all = do not guess.
    var anchor = -1;
    for (var i = 0; i < roles.length; i++) if (roles[i]) { anchor = i; break; }
    if (anchor < 0) return [];
    for (var j = 0; j < roles.length; j++) {
      if (!roles[j]) roles[j] = ((j - anchor) % 2 === 0) ? roles[anchor]
        : (roles[anchor] === 'user' ? 'assistant' : 'user');
    }
    var out = [];
    best.kids.forEach(function (k, idx) {
      var m = toMessage(k, roles[idx]);
      if (m) out.push(m);
    });
    return out;
  }
  var s6 = repeatedSiblings();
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
          children: (el.children || []).length,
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
      mainChars: rawText(mainEl).length, blocks: candidateBlocks, blockChars: candidateTextChars };
  }
  var strategies = [
    { name: 'data-role', messages: s1 },
    { name: 'semantic-article', messages: s2 },
    { name: 'class-bubble', messages: s3 },
    { name: 'aria-message', messages: s4 },
    { name: 'prose', messages: s5 },
    { name: 'repeated-siblings', messages: s6 },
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
    emptySurface: !best && !loginPage && conversationPath && hasComposer && hasMain && !populatedLooking,
    populatedLooking: populatedLooking,
    domShape: shape,
  };
})()`;
}

// ------------------------------------------------------------- normalising
// Defence in depth on the host: re-validate everything the tile returned.
function normalizeExtraction(raw) {
  const r = (raw && typeof raw === 'object') ? raw : {};
  const counts = {};
  if (r.counts && typeof r.counts === 'object') {
    for (const k of STRATEGIES) {
      if (k in r.counts) counts[k] = Math.max(0, Math.min(99999, Number(r.counts[k]) || 0));
    }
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
  // Coarse path class only: raw path segments never survive normalising.
  const path = rawPath === '/' ? '/'
    : /\/(?:chat|c|conversation|thread)\//.test(rawPath) ? '/chat'
    : /\/(?:login|signin|sign-in|auth)(\/|$)/.test(rawPath) ? '/login'
    : rawPath ? '/other' : '';
  const conversationPath = threadKey !== 'main'
    || /\/(?:chat|c|conversation|thread)\/[A-Za-z0-9_-]{4,80}/.test(path);
  const base = {
    strategy: STRATEGIES.includes(String(r.strategy || '')) ? String(r.strategy) : 'none',
    counts, threadKey, path, conversationPath,
    hasComposer: !!r.hasComposer, hasMain: !!r.hasMain,
    hasChatContainer: !!r.hasChatContainer, loginPage: !!r.loginPage,
    populatedLooking: !!r.populatedLooking,
    domShape: normalizeDomShape(r.domShape),
  };
  if (base.loginPage && !capped.length) return { ...base, connected: false, reason: 'logged-out', messages: [] };
  if (capped.length) return { ...base, connected: true, reason: null, messages: capped };
  // Populated-looking surface but extraction found nothing: that is a
  // selector failure, NEVER connected-empty (Hermes MD 02 populated gate).
  if (base.populatedLooking) return { ...base, connected: false, reason: 'extraction-empty', messages: [] };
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

module.exports = { extractorScript, normalizeExtraction, normalizeDomShape, formatDomShape, HistoryStore, messageKey, MAX_MESSAGES, MAX_TEXT, REASONS, STRATEGIES, DOM_TAGS, DOM_ROLES, DOM_ARIA_WORDS, DOM_CLASS_WORDS };
