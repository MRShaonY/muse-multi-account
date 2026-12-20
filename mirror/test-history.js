// v1.0.43 history tests (SPA-root fetch re-extract + DOM readiness; incl. v1.0.42 (parity + controls/nested/virtualized + canary;
// incl. v1.0.41 allowlist + v1.0.35 fixtures): inert fixture Muse pages,
// extractor + store + companion integration. No live messages, no real
// accounts. Run: node mirror/test-history.js
'use strict';
const crypto = require('crypto');
const vm = require('vm');
const { extractorScript, normalizeExtraction, formatDomShape, formatParity, normalizeParity, HistoryStore, FetchThrottle } = require('../history');
const { start } = require('../companion');

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { cond ? pass++ : fail++; console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`); };

// ------------------------------------------------------------ fake DOM
// Minimal DOM implementing only what extractorScript uses, with a small
// selector matcher (tag, .class, [attr], [attr="v"], [attr*="v"], child >).
class El {
  constructor(tag, attrs = {}, children = [], text = '') {
    this.tagName = tag.toUpperCase(); this.attrs = attrs;
    this.children = children; this.ownText = text;
    children.forEach(c => { c.parent = this; });
  }
  get className() { return this.attrs.class || ''; }
  get parentElement() { return this.parent || null; }
  get scrollHeight() { return Number(this.attrs['data-scroll-h'] || 0); }
  get offsetHeight() { return Number(this.attrs['data-offset-h'] || 0); }
  get clientHeight() { return Number(this.attrs['data-client-h'] || 0); }
  getBoundingClientRect() {
    const r = (this.attrs['data-rect'] || '').split(',').map(Number);
    if (r.length !== 4 || r.some(isNaN)) return { left: 0, right: 0, width: 0, top: 0, height: 0 };
    return { left: r[0], right: r[1], width: r[1] - r[0], top: r[2], height: r[3] - r[2] };
  }
  getAttribute(n) { return n in this.attrs ? this.attrs[n] : null; }
  get textContent() { return this.ownText + this.children.map(c => c.textContent).join(' '); }
  get innerText() { return this.textContent; }
  contains(el) { return this.children.some(c => c === el || c.contains(el)); }
  querySelectorAll(sel) {
    const out = [];
    for (const part of sel.split(',').map(x => x.trim())) {
      const childParts = part.split('>').map(x => x.trim());
      let roots = [this];
      childParts.forEach((p, i) => {
        const next = [];
        for (const r of roots) {
          const pool = i === 0 ? descendants(r) : r.children;
          for (const el of pool) if (matches(el, p) && !next.includes(el)) next.push(el);
        }
        roots = next;
      });
      for (const el of roots) if (!out.includes(el)) out.push(el);
    }
    return out;
  }
}
function descendants(el) { return el.children.flatMap(c => [c, ...descendants(c)]); }
function matches(el, sel) {
  if (sel === '*') return true;
  const m = sel.match(/^([a-zA-Z][\w-]*)?((?:\[[^\]]+\]|\.[\w-]+)*)$/);
  if (!m) return false;
  if (m[1] && el.tagName !== m[1].toUpperCase()) return false;
  const rest = m[2] || '';
  for (const tok of rest.match(/\[[^\]]+\]|\.[\w-]+/g) || []) {
    if (tok.startsWith('.')) {
      if (!el.className.split(/\s+/).includes(tok.slice(1))) return false;
    } else {
      const am = tok.match(/^\[([\w-]+)(?:(\*?=)"([^"]*)")?\]$/);
      if (!am) return false;
      const v = el.getAttribute(am[1]);
      if (v == null) return false;
      if (am[2] === '=' && v !== am[3]) return false;
      if (am[2] === '*=' && !v.includes(am[3])) return false;
    }
  }
  return true;
}
const el = (tag, attrs, children, text) => new El(tag, attrs, children, text);
function runExtractor(rootChildren, pathname = '/chat/abc123XYZ') {
  const document = el('html', {}, [el('body', {}, rootChildren)]);
  const sandbox = { document, location: { pathname }, console };
  vm.createContext(sandbox);
  return vm.runInContext(extractorScript(), sandbox);
}
const composer = () => el('textarea', {}, [], '');
const mainWrap = kids => el('main', {}, kids);

// Shape A: data-message-author-role + <time datetime>
{
  const raw = runExtractor([mainWrap([
    el('div', { 'data-message-author-role': 'user' }, [el('p', {}, [], 'hello fixture A')]),
    el('div', { 'data-message-author-role': 'assistant' }, [
      el('p', {}, [], 'reply fixture A'),
      el('time', { datetime: '2026-12-15T10:00:00Z' }, [], ''),
    ]),
  ]), composer()]);
  const n = normalizeExtraction(raw);
  ok('shape A data-role strategy', n.connected && n.strategy === 'data-role' && n.counts['data-role'] === 2);
  ok('shape A roles/text/timestamp/thread', n.messages[0].role === 'user'
    && n.messages[1].role === 'assistant' && n.messages[1].at === Date.parse('2026-12-15T10:00:00Z')
    && n.threadKey === 'abc123XYZ');
}
// Shape B: semantic articles with aria-labels + attachment-only message
{
  const raw = runExtractor([mainWrap([
    el('article', { 'aria-label': 'You said' }, [], 'question fixture B'),
    el('article', { 'aria-label': 'Muse said' }, [el('img', { src: 'https://example.invalid/secret.png' }, [], '')], ''),
    el('article', { 'aria-label': 'Muse said' }, [el('p', {}, [], 'with file'), el('a', { href: '/files/report.pdf' }, [], 'report')], ''),
  ]), composer()], '/');
  const n = normalizeExtraction(raw);
  ok('shape B semantic strategy', n.connected && n.strategy === 'semantic-article' && n.messages.length === 3);
  ok('shape B attachment placeholder, no URL leak', n.messages[1].text === '[attachment]'
    && n.messages[2].text.includes('[attachment]')
    && !JSON.stringify(n).includes('example.invalid') && !JSON.stringify(n).includes('report.pdf'));
  ok('shape B thread falls back to main', n.threadKey === 'main');
}
// Shape C: class bubbles
{
  const raw = runExtractor([mainWrap([
    el('div', { class: 'chat-message user-message' }, [], 'hi fixture C'),
    el('div', { class: 'message-bubble assistant-message' }, [], 'answer fixture C'),
  ]), composer()]);
  const n = normalizeExtraction(raw);
  ok('shape C class-bubble strategy', n.connected && n.messages.length === 2
    && n.messages[0].role === 'user' && n.messages[1].text === 'answer fixture C', n.strategy);
}
// Unavailable vs empty vs logged-out
{
  const empty = normalizeExtraction(runExtractor([mainWrap([]), composer()]));
  ok('connected empty conversation (/chat/<id>+composer+main, zero messages)', empty.connected && empty.messages.length === 0);
  // Hermes MD 02 gate: empty muse.ai root must NOT be connected-empty.
  const root = normalizeExtraction(runExtractor([mainWrap([]), composer()], '/'));
  ok('empty root landing -> history-not-loaded, not connected',
    !root.connected && root.reason === 'history-not-loaded' && root.messages.length === 0
    && root.strategy === 'none' && root.conversationPath === false, JSON.stringify(root.counts));
  const nonChat = normalizeExtraction(runExtractor([mainWrap([]), composer()], '/feed'));
  ok('non-chat surface -> history-not-loaded', !nonChat.connected && nonChat.reason === 'history-not-loaded');
  const rootPopulated = normalizeExtraction(runExtractor([mainWrap([
    el('div', { 'data-message-author-role': 'assistant' }, [], 'root populated fixture')]), composer()], '/'));
  ok('populated root still connected via messages', rootPopulated.connected && rootPopulated.messages.length === 1);
  const chatNoComposer = normalizeExtraction(runExtractor([mainWrap([])], '/chat/abc123XYZ'));
  ok('conversation URL without composer -> history-not-loaded',
    !chatNoComposer.connected && chatNoComposer.reason === 'history-not-loaded');
  const unknown = normalizeExtraction(runExtractor([el('div', {}, [], 'random page')], '/unknown-surface'));
  ok('unknown page unavailable extraction-empty', !unknown.connected && unknown.reason === 'extraction-empty');
  const notLoaded = normalizeExtraction(runExtractor([composer()]));
  ok('composer only -> history-not-loaded', !notLoaded.connected && notLoaded.reason === 'history-not-loaded');
  const login = normalizeExtraction(runExtractor([
    el('form', {}, [el('input', { type: 'password' }, [], '')], 'Sign in')], '/login'));
  ok('login page -> needs-login', !login.connected && login.reason === 'needs-login' && login.needsLogin);
  // v1.0.62 owner screenshot shape: logged-out intro/landing with
  // marketing headings + sign-in buttons, no composer. Intro text must
  // NEVER extract as messages.
  const intro = normalizeExtraction(runExtractor([mainWrap([
    el('h1', {}, [], 'A guided tour of Muse'),
    el('div', { 'data-message-author-role': 'assistant' }, [], 'Learn more about Muse and what it can do for you every day'),
    el('div', { class: 'message-bubble assistant-message' }, [], 'Meet Muse, your personal assistant for work and life'),
    el('button', {}, [], 'Sign in'),
    el('a', { href: '/login' }, [], 'Log in'),
  ])], '/'));
  ok('intro/landing -> needs-login, zero messages', !intro.connected
    && intro.reason === 'needs-login' && intro.needsLogin && intro.messages.length === 0
    && intro.signInButtons >= 2 && intro.introHeading);
  const introComposer = normalizeExtraction(runExtractor([mainWrap([
    el('h2', {}, [], 'Learn more about Muse'),
    el('button', {}, [], 'Sign in'),
  ]), composer()], '/'));
  ok('intro + sign-in even with composer -> needs-login', introComposer.reason === 'needs-login'
    && introComposer.messages.length === 0);
  const signInNoComposer = normalizeExtraction(runExtractor([mainWrap([
    el('button', {}, [], 'Log in'),
  ])], '/'));
  ok('sign-in + no composer -> needs-login', signInNoComposer.reason === 'needs-login');
  // Logged-in chat mentioning sign-in in prose: composer present, no
  // sign-in button, no intro heading -> unaffected.
  const loggedIn = normalizeExtraction(runExtractor([mainWrap([
    el('div', { 'data-message-author-role': 'user' }, [], 'how do I sign in to the other app?'),
    el('div', { 'data-message-author-role': 'assistant' }, [], 'Use the sign in button on that site, then log in with your email.'),
  ]), composer()]));
  ok('logged-in chat mentioning sign-in unaffected', loggedIn.connected
    && !loggedIn.needsLogin && loggedIn.messages.length === 2);
  // Store: needs-login clears previously stored intro/preview.
  const store62 = new HistoryStore();
  store62.update('muse-62', loggedIn);
  const snap62 = store62.update('muse-62', intro);
  ok('store needs-login clears messages/preview', snap62.needsLogin
    && snap62.historyReason === 'needs-login' && snap62.messageCount === 0
    && snap62.preview === null && store62.thread('muse-62').messages.length === 0
    && store62.thread('muse-62').needsLogin);
}
// Caps: latest 50, per-message 4000
{
  const kids = Array.from({ length: 60 }, (_, i) =>
    el('div', { 'data-message-author-role': i % 2 ? 'assistant' : 'user' }, [], 'msg ' + i + ' ' + 'x'.repeat(5000)));
  const n = normalizeExtraction(runExtractor([mainWrap(kids), composer()]));
  ok('cap latest 50 messages', n.messages.length === 50 && n.messages[49].text.startsWith('msg 59'));
  ok('cap per-message text 4000', n.messages.every(m => m.text.length <= 4001));
}


// Shape D: role=log/listitem + aria-labelled messages (v1.0.40)
{
  const raw = runExtractor([mainWrap([
    el('div', { role: 'log' }, [
      el('div', { role: 'listitem', 'aria-label': 'User message' }, [], 'question fixture D long enough'),
      el('div', { role: 'listitem', 'aria-label': 'Assistant message' }, [], 'answer fixture D long enough'),
    ]),
  ]), composer()], '/');
  const n = normalizeExtraction(raw);
  ok('shape D aria-message strategy', n.connected && n.messages.length === 2
    && n.messages[0].role === 'user' && n.messages[1].role === 'assistant', n.strategy + JSON.stringify(n.counts));
}
// Shape E: prose/markdown assistant blocks + user bubble (v1.0.40)
{
  const raw = runExtractor([mainWrap([
    el('div', { class: 'flex justify-end' }, [el('div', { class: 'rounded-2xl px-4' }, [], 'user question fixture E here')]),
    el('div', { class: 'prose prose-neutral' }, [el('p', {}, [], 'assistant answer fixture E here')]),
  ]), composer()], '/');
  const n = normalizeExtraction(raw);
  ok('shape E prose/repeated extraction', n.connected && n.messages.length >= 1
    && n.messages.some(m => m.role === 'assistant' && m.text.includes('fixture E')), n.strategy + JSON.stringify(n.counts));
}
// Shape F: repeated siblings, alignment only, root populated (v1.0.40)
{
  const raw = runExtractor([el('main', { 'data-rect': '0,1000,0,800' }, [
    el('div', { class: 'scroll-area', 'data-rect': '0,1000,0,700', 'data-scroll-h': '2400', 'data-client-h': '700' }, [
      el('div', { class: 'row-a', 'data-rect': '600,950,0,60' }, [], 'aligned user question fixture F with enough text'),
      el('div', { class: 'row-b', 'data-rect': '50,700,70,200' }, [], 'aligned assistant answer fixture F with enough text to pass'),
      el('div', { class: 'row-a', 'data-rect': '600,950,210,270' }, [], 'aligned user followup fixture F with enough text'),
    ]),
  ]), composer()], '/');
  const n = normalizeExtraction(raw);
  ok('shape F repeated-siblings alignment roles', n.connected && n.strategy === 'repeated-siblings'
    && n.messages.map(m => m.role).join(',') === 'user,assistant,user', n.strategy + JSON.stringify(n.counts));
}
// Shape G: populated-looking, no role anchor -> extraction-empty + safe shape
{
  const raw = runExtractor([mainWrap([
    el('div', { class: 'scroll-area', 'data-scroll-h': '2000', 'data-client-h': '600' }, [
      el('div', { class: 'blk-x', 'aria-label': 'Message: secret fixture text one' }, [], 'unknown block one with plenty of fixture text inside it'),
      el('div', { class: 'blk-x', 'aria-label': 'Message: secret fixture text two' }, [], 'unknown block two with plenty of fixture text inside it'),
    ]),
  ]), composer()], '/');
  const n = normalizeExtraction(raw);
  ok('populated zero -> extraction-empty, not connected',
    !n.connected && n.reason === 'extraction-empty' && n.messages.length === 0 && n.populatedLooking === true,
    n.strategy + JSON.stringify(n.counts));
  const line = formatDomShape(n.domShape, n.hasComposer);
  ok('dom shape diagnostic has structure, no message text',
    line.includes('tags=') && line.includes('classes=') && line.includes('composer=yes')
    && !line.includes('secret') && !line.includes('unknown block'), line);
  const store = new HistoryStore();
  const snap = store.update('muse-2', n);
  ok('populated zero state preview/unread null', snap.preview === null && snap.unread === null && !snap.historyConnected);
}
// Shape H: landing suggestions are not populated chat
{
  const raw = runExtractor([mainWrap([
    el('div', {}, [el('button', {}, [], 'Write a poem'), el('button', {}, [], 'Plan a trip')]),
  ]), composer()], '/');
  const n = normalizeExtraction(raw);
  ok('landing suggestions -> history-not-loaded', !n.connected && n.reason === 'history-not-loaded');
}

// Shape I: PRIVACY CANARY (v1.0.41) — free-form values must never survive.
// Hermes: aria-label="Canary Person private" + class="CanaryAccount" leaked
// into [mirror-dom]. Now only allowlisted structural tokens may appear;
// everything else is other=N with the value dropped, in tile AND host.
{
  const CAN = 'Canary';
  const raw = runExtractor([mainWrap([
    el('canarytag', { role: 'canaryrole', id: 'CanaryId', 'data-canary': 'CanaryData',
      title: 'Canary Title', 'aria-label': 'Canary Person private', class: 'CanaryAccount' },
      [el('img', { alt: 'Canary Alt Person', 'aria-label': 'Canary Image' }, [], '')],
      'unknown block one with plenty of fixture text inside it'),
    el('div', { role: 'log', class: 'message-CanaryAccount scroll-area',
      'aria-label': 'Canary message', 'data-testid': 'CanaryTestId' }, [],
      'unknown block two with plenty of fixture text inside it'),
  ]), composer()], '/');
  const n = normalizeExtraction(raw);
  const line = formatDomShape(n.domShape, n.hasComposer);
  const store = new HistoryStore();
  const snap = store.update('muse-2', n);
  const surfaces = JSON.stringify(raw.domShape) + JSON.stringify(n) + line
    + JSON.stringify(snap) + JSON.stringify(store.thread('muse-2'));
  ok('canary absent from raw domShape/normalize/format/state/thread',
    !surfaces.includes(CAN) && !/canary/i.test(surfaces), line);
  ok('canary collapses to other=N, allowlisted tokens kept',
    line.includes('other:') && line.includes('log:') && line.includes('message:'));
  // Crafted/untrusted raw straight into the host normaliser (defence depth).
  const crafted = normalizeExtraction({ strategy: 'CanaryStrategy',
    counts: { CanaryCount: 3, 'data-role': 0 }, path: '/CanaryPath/x',
    threadKey: 'main', messages: [],
    domShape: { tags: [['canarytag', 2], ['div', 5]], roles: [['canaryrole', 1]],
      aria: [['Canary Person', 1]], classes: [['CanaryAccount', 1]],
      scroll: [{ tag: 'canaryscroll', children: 3, scrollH: 100, clientH: 50 }] } });
  const craftedLine = formatDomShape(crafted.domShape, true);
  const directLine = formatDomShape({ tags: [['canarytag', 1]],
    aria: [['Canary Person', 1]], classes: [['CanaryAccount', 1]], roles: [], scroll: [] }, false);
  ok('crafted raw canary absent (strategy/counts/path/shape/format)',
    !/canary/i.test(JSON.stringify(crafted) + craftedLine + directLine)
    && crafted.strategy === 'none' && crafted.path === '/other', craftedLine);
}



// Shape J: controls mixed with bubbles (v1.0.42 parity). Toolbar, action
// card and action-line blocks are excluded as controls/actionLine, the
// assistant bubble's own Copy/Retry lines are stripped, and parity
// accounting holds: visibleBlocks = extracted + sum(excluded).
{
  const raw = runExtractor([el('main', { 'data-rect': '0,1000,0,800' }, [
    el('div', { class: 'scroll-area', 'data-rect': '0,1000,0,700', 'data-scroll-h': '2400', 'data-client-h': '700' }, [
      el('div', { class: 'row', 'data-rect': '600,950,0,60' }, [], 'user question fixture J with enough text'),
      el('div', { class: 'row', 'data-rect': '50,700,70,220' }, [
        el('div', { class: 'prose' }, [el('p', {}, [], 'assistant answer fixture J with enough text')]),
        el('div', { class: 'message-actions' }, [
          el('button', {}, [], 'Copy'), el('button', {}, [], 'Retry')]),
      ]),
      el('div', { class: 'toolbar', role: 'toolbar' }, [
        el('button', {}, [], 'Copy'), el('button', {}, [], 'Share')]),
      el('div', { class: 'action-card' }, [
        el('p', {}, [], 'Permission requested for a tool'),
        el('button', {}, [], 'Allow'), el('button', {}, [], 'Decline')]),
      el('div', { class: 'row' }, [], 'Copy\nRetry'),
      el('div', { class: 'row', 'data-rect': '600,950,300,360' }, [], 'user followup fixture J with enough text'),
    ]),
  ]), composer()], '/');
  const n = normalizeExtraction(raw);
  const p = n.parity;
  const line = formatParity(p, 'Muse 2');
  ok('shape J controls excluded, bubbles extracted',
    n.connected && n.messages.length === 3
    && n.messages.map(m => m.role).join(',') === 'user,assistant,user'
    && !n.messages.some(m => /Permission requested|Copy|Retry/.test(m.text)),
    n.strategy + ' ' + line);
  ok('shape J parity accounting + categories',
    p.visibleBlocks === p.extracted + Object.values(p.excluded).reduce((a, b) => a + b, 0)
    && p.extracted === 3 && p.excluded.controls === 2 && p.excluded.actionLine === 1
    && p.roles.user === 2 && p.roles.assistant === 1 && p.roles.unknown === 0
    && p.scrollContainers >= 1 && Object.keys(p.candidateDepths).length >= 1
    && Object.values(p.heightBuckets).reduce((a, b) => a + b, 0) === p.visibleBlocks,
    line);
  ok('parity line format allowlisted', /^\[mirror-parity\] Muse 2 visibleBlocks=\d+ extracted=\d+ excluded=\{nav:\d+,composer:\d+,controls:\d+,tooShort:\d+,duplicate:\d+,noAnchor:\d+,actionLine:\d+,timeOnly:\d+,capped:\d+\} roles=\{user:\d+,assistant:\d+,unknown:\d+\} candidateDepths=\{[\d:,]*\} scrollContainers=\d+ heightBuckets=\{h0:\d+,h1:\d+,h2:\d+,h3:\d+,h4:\d+,h5:\d+\}$/.test(line), line);
}
// Shape K: nested wrappers + virtualized items + long message (v1.0.42).
// Parent+child must not double-count; duplicate virtual render counted
// duplicate; spacer tooShort; long message capped, not dropped.
{
  const long = 'long assistant fixture K ' + 'word '.repeat(1200);
  const item = (idx, rect, kids, text) => el('div',
    { class: 'virtual-item', 'data-index': String(idx), 'data-rect': rect }, kids, text);
  const raw = runExtractor([el('main', { 'data-rect': '0,1000,0,800' }, [
    el('div', { class: 'scroll-area', 'data-rect': '0,1000,0,700', 'data-scroll-h': '4000', 'data-client-h': '700' }, [
      el('div', { class: 'spacer' }, [], ''),
      item(0, '600,950,0,60', [el('div', { class: 'bubble' }, [
        el('div', { class: 'inner' }, [], 'nested user question fixture K here')])]),
      item(1, '50,800,70,500', [el('div', { class: 'bubble' }, [
        el('div', { class: 'prose' }, [el('p', {}, [], long), el('p', {}, [], 'second paragraph fixture K')]),
        el('div', { class: 'message-actions' }, [el('button', {}, [], 'Copy')]),
      ])]),
      item(1, '50,800,70,500', [el('div', { class: 'bubble' }, [], long)]),
      item(2, '600,950,520,580', [el('div', { class: 'bubble' }, [], 'nested user followup fixture K here')]),
    ]),
  ]), composer()], '/');
  const n = normalizeExtraction(raw);
  const p = n.parity;
  ok('shape K nested/virtualized extracted once each',
    n.connected && n.messages.length === 3
    && n.messages.map(m => m.role).join(',') === 'user,assistant,user'
    && n.messages[1].text.length <= 4001 && n.messages[1].text.includes('long assistant fixture K'),
    n.strategy + ' ' + formatParity(p, 'Muse 2'));
  ok('shape K parity duplicate/tooShort counted',
    p.excluded.duplicate === 1 && p.excluded.tooShort === 1 && p.extracted === 3
    && p.visibleBlocks === 5, formatParity(p, 'Muse 2'));
}
// Shape L: prose in a logged-in root chat (composer+main, no sign-in
// button) is assistant (v1.0.65 — v1.0.42 unknown rule zeroed the
// owner's live chat); the same prose on a landing with a sign-in
// button is NOT guessed/served (no fake intro).
{
  const raw = runExtractor([mainWrap([
    el('div', { class: 'scroll-area', 'data-scroll-h': '2000', 'data-client-h': '600' }, [
      el('div', { class: 'prose' }, [el('p', {}, [], 'unsignalled prose block one with plenty of fixture text')]),
      el('div', { class: 'prose' }, [el('p', {}, [], 'unsignalled prose block two with plenty of fixture text')]),
    ]),
  ]), composer()], '/');
  const n = normalizeExtraction(raw);
  ok('prose logged-in root -> assistant (v65), landing sign-in -> not served',
    n.connected && n.messages.length === 2
    && n.messages.every(m => m.role === 'assistant'),
    formatParity(n.parity, 'Muse 2'));
  const landing = normalizeExtraction(runExtractor([mainWrap([
    el('div', { class: 'prose' }, [el('p', {}, [], 'landing prose block with plenty of fixture text here')]),
    el('button', {}, [], 'Sign in'),
  ]), composer()], '/'));
  ok('landing prose with sign-in button -> zero fake messages',
    landing.messages.length === 0, JSON.stringify(landing.counts));
  const craftedUnknown = normalizeExtraction({ strategy: 'data-role', counts: {},
    threadKey: 'main', hasComposer: true, hasMain: true,
    messages: [{ role: 'unknown', text: 'Canary unknown text', at: null },
      { role: 'user', text: 'known fixture', at: null }] });
  ok('host unknown role counted, never served',
    craftedUnknown.messages.length === 1 && craftedUnknown.parity.roles.unknown === 1
    && craftedUnknown.parity.excluded.noAnchor === 1
    && !JSON.stringify(craftedUnknown).includes('Canary'),
    formatParity(craftedUnknown.parity, 'Muse 2'));
}
// Shape M: PARITY CANARY (v1.0.42) — canary in aria/class/role/tag/id/
// data-*/alt/title and in excluded-block text must not appear in the
// parity line, raw parity, normalised extraction, state or thread.
{
  const raw = runExtractor([el('main', { 'data-rect': '0,1000,0,800' }, [
    el('div', { class: 'scroll-area', 'data-rect': '0,1000,0,700', 'data-scroll-h': '2400', 'data-client-h': '700' }, [
      el('div', { class: 'row', 'data-rect': '600,950,0,60' }, [], 'user question fixture M with enough text'),
      el('div', { class: 'row', 'data-rect': '50,700,70,200' }, [], 'assistant answer fixture M with enough text'),
      el('canarytag', { role: 'canaryrole', id: 'CanaryId', 'data-canary': 'CanaryData',
        title: 'Canary Title', 'aria-label': 'Canary Person private', class: 'CanaryAccount toolbar' },
        [el('img', { alt: 'Canary Alt Person', 'aria-label': 'Canary Image' }, [], ''),
         el('button', {}, [], 'Canary Button Text')], 'Canary excluded block text'),
    ]),
  ]), composer()], '/');
  const n = normalizeExtraction(raw);
  const line = formatParity(n.parity, 'Muse 2');
  const store = new HistoryStore();
  const snap = store.update('muse-2', n);
  const surfaces = JSON.stringify(raw.parity) + line + JSON.stringify(snap)
    + JSON.stringify(store.thread('muse-2'));
  ok('parity canary absent from raw parity/line/state/thread',
    !/canary/i.test(surfaces) && n.messages.length === 2, line);
  ok('parity not in state/thread surfaces',
    !('parity' in snap) && !JSON.stringify(store.thread('muse-2')).includes('visibleBlocks'));
  const crafted = normalizeParity({ visibleBlocks: 'Canary', extracted: 2,
    excluded: { controls: 1, CanaryKey: 9, nav: 'Canary' },
    roles: { user: 1, assistant: 1, unknown: 0, CanaryRole: 5 },
    candidateDepths: { 2: 3, CanaryDepth: 7, '3x': 1 },
    scrollContainers: 1, heightBuckets: { h1: 2, CanaryHeight: 4 } });
  const craftedLine = formatParity({ extracted: 1, excluded: { CanaryKey: 3 },
    roles: { user: 1 }, candidateDepths: { Canary: 2 }, heightBuckets: {} },
    'Canary Label');
  ok('crafted parity canary dropped, identity recomputed',
    !/canary/i.test(JSON.stringify(crafted) + craftedLine)
    && crafted.visibleBlocks === 3 && crafted.candidateDepths['2'] === 3
    && craftedLine.startsWith('[mirror-parity] Muse ? '), craftedLine);
}


// Shape N: SPA-root populated OUTSIDE <main> (v1.0.43 Hermes MD 02:
// tile paint ok at muse.ai/ root, 24 visible blocks 18 assistant /
// 6 user, extraction visibleBlocks=0, history-not-loaded). Empty main
// + chat container sibling with 24 repeated-sibling rows at root.
{
  const rows = [];
  for (let i = 0; i < 24; i++) {
    const user = i % 4 === 3; // 6 user, 18 assistant
    rows.push(el('div', { class: user ? 'row justify-end' : 'row',
      'data-rect': user ? '600,950,0,60' : '50,700,0,120' },
      user ? [] : [el('div', { class: 'prose' }, [el('p', {}, [], 'assistant fixture N reply ' + i + ' with enough text')])],
      user ? 'user fixture N question ' + i + ' with enough text' : ''));
  }
  const raw = runExtractor([
    mainWrap([]),
    el('div', { class: 'chat-container' }, [
      el('div', { class: 'scroll-area', 'data-rect': '0,1000,0,700', 'data-scroll-h': '4000', 'data-client-h': '700' }, rows),
      composer(),
    ]),
  ], '/');
  const n = normalizeExtraction(raw);
  const line = formatParity(n.parity, 'Muse 2');
  ok('SPA-root 24 blocks outside main extracted 18A/6U connected',
    n.connected && n.messages.length === 24
    && n.messages.filter(m => m.role === 'assistant').length === 18
    && n.messages.filter(m => m.role === 'user').length === 6
    && n.parity.extracted === 24 && n.parity.visibleBlocks >= 24,
    n.strategy + ' ' + line);
  ok('SPA-root parity counts only, no fixture text',
    !line.includes('fixture') && n.conversationSurface === true, line);
}
// Shape O: SPA-root empty chat container = connected-empty (DOM
// readiness, no /thread/ path); bare root landing stays not-loaded.
{
  const emptyChat = normalizeExtraction(runExtractor([
    mainWrap([el('div', { class: 'chat-container' }, [])]), composer()], '/'));
  ok('SPA-root empty chat-container+composer -> connected empty',
    emptyChat.connected && emptyChat.messages.length === 0
    && emptyChat.conversationSurface === true);
  const landing = normalizeExtraction(runExtractor([mainWrap([]), composer()], '/'));
  ok('SPA-root bare landing -> history-not-loaded (unchanged)',
    !landing.connected && landing.reason === 'history-not-loaded');
  const populatedNoExtract = normalizeExtraction({ strategy: 'none', counts: {},
    path: '/', threadKey: 'main', hasComposer: true, hasMain: true,
    hasChatContainer: true, messageBlocks: 24, messages: [] });
  ok('populated root blocks but zero extraction -> extraction-empty',
    !populatedNoExtract.connected && populatedNoExtract.reason === 'extraction-empty');
}
// Shape P: blocks each in own wrapper, shared class signature (v1.0.43).
{
  const wraps = [];
  for (let i = 0; i < 8; i++) {
    const user = i % 2 === 0;
    wraps.push(el('div', { class: 'wrap-' + i, 'data-rect': '0,1000,0,120' }, [
      el('div', { class: user ? 'blk justify-end' : 'blk',
        'data-rect': user ? '600,950,0,60' : '50,700,0,120' }, [],
        (user ? 'user' : 'assistant') + ' fixture P message ' + i + ' with enough text'),
    ]));
  }
  const n = normalizeExtraction(runExtractor([
    mainWrap([el('div', { class: 'chat-container' }, wraps)]), composer()], '/'));
  ok('signature-wrapper blocks extracted with roles',
    n.connected && n.messages.length === 8
    && n.messages.filter(m => m.role === 'user').length === 4,
    n.strategy + ' ' + formatParity(n.parity, 'Muse 2'));
}
// FetchThrottle: state-fetch gate ~2s per profile, thread stamp blocks
// immediate state re-run, other profiles unaffected.
{
  const gate = new FetchThrottle(2000);
  ok('fetch throttle first acquire + block within 2s + allow after',
    gate.tryAcquire(2, 10000) === true && gate.tryAcquire(2, 11000) === false
    && gate.tryAcquire(2, 12001) === true && gate.tryAcquire(3, 11000) === true);
  gate.stamp(2, 20000);
  ok('thread stamp throttles following state fetch', gate.tryAcquire(2, 21000) === false);
}

// ------------------------------------------------------------ store
{
  const store = new HistoryStore();
  const ext = msgs => normalizeExtraction({ strategy: 'data-role', counts: { 'data-role': msgs.length },
    threadKey: 't1', hasComposer: true, hasMain: true, emptySurface: msgs.length === 0, messages: msgs });
  let snap = store.update('muse-1', ext([
    { role: 'user', text: 'q1', at: 1000 }, { role: 'assistant', text: 'a1', at: 2000 }]));
  ok('first sync baseline unread 0 + preview', snap.unread === 0 && snap.preview === 'a1' && snap.previewAt === 2000 && snap.historyConnected);
  snap = store.update('muse-1', ext([
    { role: 'user', text: 'q1', at: 1000 }, { role: 'assistant', text: 'a1', at: 2000 },
    { role: 'assistant', text: 'a2 new', at: 3000 }]));
  ok('new assistant message unread 1 + preview updates', snap.unread === 1 && snap.preview === 'a2 new');
  const ack = store.markSeen('muse-1');
  ok('mark-seen ack clears unread', ack.ok && ack.unread === 0 && store.snapshot('muse-1').unread === 0);
  snap = store.markUnavailable('muse-1', 'tile-asleep');
  ok('unavailable keeps stale preview, connected false, unread null', !snap.historyConnected
    && snap.historyReason === 'tile-asleep' && snap.preview === 'a2 new' && snap.previewStale === true
    && snap.unread === null);
  // Root landing after a known chat: stale preview marked, never empty-connected.
  const rootStore = new HistoryStore();
  rootStore.update('muse-2', ext([{ role: 'assistant', text: 'known preview', at: 5000 }]));
  const rootSnap = rootStore.update('muse-2', normalizeExtraction(
    runExtractor([mainWrap([]), composer()], '/')));
  ok('root after known chat: not-loaded + stale preview + unread null',
    !rootSnap.historyConnected && rootSnap.historyReason === 'history-not-loaded'
    && rootSnap.preview === 'known preview' && rootSnap.previewStale === true && rootSnap.unread === null);
  const rootFresh = new HistoryStore().update('muse-3', normalizeExtraction(
    runExtractor([mainWrap([]), composer()], '/')));
  ok('root never-connected: preview/unread null',
    !rootFresh.historyConnected && rootFresh.preview === null && rootFresh.unread === null);
  // v1.0.64: stored thread served STALE while unavailable (sleeping /
  // syncing must not blank a known chat to 'No messages yet').
  const staleTh = store.thread('muse-1');
  ok('thread served stale while unavailable (sleeping)', staleTh.messages.length === 3
    && staleTh.stale === true && staleTh.historyConnected === false
    && staleTh.historyReason === 'tile-asleep'
    && staleTh.messages[0].from === 'me' && staleTh.messages[1].from === 'them');
  const fresh = new HistoryStore();
  const s2 = fresh.markUnavailable('muse-9', 'logged-out');
  ok('never-connected preview/unread null', s2.preview === null && s2.unread === null);
  const s3 = fresh.update('muse-9', ext([]));
  ok('connected empty: preview null, unread 0', s3.historyConnected && s3.preview === null && s3.unread === 0);
  // lastSeen persistence (hashes only)
  const ser = store.serializeSeen();
  ok('serializeSeen hashes only, no text', !JSON.stringify(ser).includes('a2')
    && Object.values(ser).every(v => v.baseline === true
      && v.keys.every(k => /^[0-9a-f]{16}$/.test(k))));
  const restored = new HistoryStore(); restored.restoreSeen(ser);
  const s4 = restored.update('muse-1', ext([
    { role: 'assistant', text: 'a1', at: 2000 }, { role: 'assistant', text: 'a2 new', at: 3000 },
    { role: 'assistant', text: 'a3 after restart', at: 4000 }]));
  ok('unread survives restart via lastSeen', s4.unread === 1);
}


// Shape Q (v1.0.44 Hermes MD 02): full-width rows, class contains
// 'container'/'main' (old substring 'ai' labelled all assistant),
// user = inner rounded bg bubble right-aligned, assistant = prose.
// One assistant message 1126 chars, wrapper rect collapsed to 30px
// but inner offsetHeight real. Expect roles 18A/6U, height sane.
{
  const rows = [];
  for (let i = 0; i < 24; i++) {
    const user = i % 4 === 3;
    const long = i === 0;
    rows.push(el('div', { class: 'message-container main-row w-full',
      'data-rect': '0,1000,0,30' }, [
      user
        ? el('div', { class: 'flex justify-end' }, [
            el('div', { class: 'rounded-2xl bg-neutral-200 px-4 py-2',
              'data-rect': '620,950,0,54', 'data-offset-h': '54' }, [],
              'user fixture Q question ' + i + ' with enough text')])
        : el('div', { class: 'prose markdown container',
            'data-rect': '50,900,0,30',
            'data-offset-h': long ? '640' : '120' },
            [el('p', {}, [], long ? 'x'.repeat(1126)
              : 'assistant fixture Q reply ' + i + ' with enough text')]),
    ]));
  }
  const n = normalizeExtraction(runExtractor([
    mainWrap([el('div', { class: 'chat-container' }, [
      el('div', { class: 'scroll-area', 'data-rect': '0,1000,0,700',
        'data-scroll-h': '6000', 'data-client-h': '700' }, rows),
      composer()])])], '/'));
  const line = formatParity(n.parity, 'Muse 2');
  ok('v1.0.44 realistic 24 parity roles 18A/6U (no ai-substring)',
    n.connected && n.messages.length === 24
    && n.parity.roles.assistant === 18 && n.parity.roles.user === 6
    && n.parity.roles.unknown === 0, line);
  ok('v1.0.44 height buckets sane (long msg not h1, none collapsed)',
    n.parity.heightBuckets.h1 === 0
    && (n.parity.heightBuckets.h4 + n.parity.heightBuckets.h5) >= 1
    && Object.values(n.parity.heightBuckets).reduce((a, b) => a + b, 0) === n.parity.visibleBlocks,
    line);
  // Unread baseline: legacy empty seen array + first fetch = unread 0.
  const legacy = new HistoryStore();
  legacy.restoreSeen({ 'muse-2': [] });
  const extQ = msgs => normalizeExtraction({ strategy: 'repeated-siblings',
    counts: {}, threadKey: 'main', hasComposer: true, hasMain: true, messages: msgs });
  const first = legacy.update('muse-2', extQ(n.messages));
  ok('v1.0.44 first fetch baseline unread 0 (not 24)',
    first.unread === 0 && first.historyConnected, 'unread=' + first.unread);
  const second = legacy.update('muse-2', extQ([...n.messages,
    { role: 'assistant', text: 'brand new reply Q', at: 9999 }]));
  ok('v1.0.44 new assistant after baseline unread 1', second.unread === 1);
  // Mark-seen on empty chat persists baseline (new format), arrivals count.
  const emptySeen = new HistoryStore();
  emptySeen.update('muse-5', extQ([]));
  emptySeen.markSeen('muse-5');
  const restoredEmpty = new HistoryStore();
  restoredEmpty.restoreSeen(JSON.parse(JSON.stringify(emptySeen.serializeSeen())));
  const arrived = restoredEmpty.update('muse-5',
    extQ([{ role: 'assistant', text: 'after empty seen', at: 1234 }]));
  ok('v1.0.44 mark-seen empty baseline persists, arrival unread 1',
    arrived.unread === 1);
}


// Shape R (v1.0.61 owner screenshot): assistant prose + nested rounded
// link card + right-aligned option buttons + duplicate link lines +
// standalone '1:00 PM' sibling. Was: assistant rendered as user (tan,
// right), option texts merged at end, time fragment bubble, dup lines,
// all times fabricated first-seen. Expect roles/order exact, no
// fragment, no options, no dupes, visible time attached as label,
// unknown time stays unknown.
{
  const userRow = (text, top) => el('div', { class: 'row w-full', 'data-rect': '0,1000,' + top + ',' + (top + 60) }, [
    el('div', { class: 'flex justify-end' }, [
      el('div', { class: 'rounded-2xl bg-neutral-200 px-4 py-2', 'data-rect': '620,950,' + top + ',' + (top + 54) }, [], text)])]);
  const n = normalizeExtraction(runExtractor([el('main', { 'data-rect': '0,1000,0,900' }, [
    el('div', { class: 'chat-container' }, [
      el('div', { class: 'scroll-area', 'data-rect': '0,1000,0,800', 'data-scroll-h': '3000', 'data-client-h': '800' }, [
        userRow('Please check this link and tell me the options fixture R', 0),
        el('div', { class: 'row w-full', 'data-rect': '0,1000,70,420' }, [
          el('div', { class: 'prose markdown container', 'data-rect': '50,900,70,360' }, [
            el('p', {}, [], 'Here is the summary fixture R with enough detail to be a real assistant answer.\nExample Link Title'),
            el('div', { class: 'rounded-xl bg-neutral-100 justify-end', 'data-rect': '700,950,300,360' }, [], '\nExample Link Title\n'),
          ]),
          el('div', { class: 'flex justify-end', 'data-rect': '600,950,370,420' }, [
            el('button', { class: 'rounded-full bg-neutral-100' }, [], 'Option Alpha fixture'),
            el('button', { class: 'rounded-full bg-neutral-100' }, [], 'Option Beta fixture'),
          ]),
        ]),
        el('div', { class: 'row w-full text-right', 'data-rect': '850,950,430,455' }, [], '1:00 PM'),
        userRow('Thanks fixture R, and what about the second part?', 470),
        el('div', { class: 'row w-full', 'data-rect': '0,1000,540,640' }, [
          el('div', { class: 'prose markdown container' }, [
            el('p', {}, [], 'Final answer fixture R with enough text to be a message.')]),
        ]),
      ]),
      composer()])])], '/'));
  ok('shape R roles/order: assistant prose+nested card stays assistant',
    n.connected && n.messages.length === 4
    && n.messages.map(m => m.role).join(',') === 'user,assistant,user,assistant',
    n.strategy + ' ' + JSON.stringify(n.messages.map(m => [m.role, m.text.slice(0, 40)])));
  const a1 = n.messages[1] || {};
  ok('shape R no option-button texts merged into assistant text',
    !/Option (Alpha|Beta)/.test(a1.text || ''), a1.text);
  ok('shape R duplicate link lines deduped to one',
    (a1.text || '').split('Example Link Title').length - 1 === 1, a1.text);
  ok('shape R time-only sibling not a message, label attached to assistant',
    !n.messages.some(m => m.text.trim() === '1:00 PM')
    && a1.at === null && a1.atLabel === '1:00 PM'
    && n.parity.excluded.timeOnly === 1,
    JSON.stringify(n.messages.map(m => [m.at, m.atLabel])) + ' ' + formatParity(n.parity, 'Muse 2'));
  ok('shape R unknown time stays unknown (no fabricated first-seen)',
    n.messages[3].at === null && n.messages[3].atLabel === null
    && n.messages[0].at === null);
  const storeR = new HistoryStore();
  const snapR = storeR.update('muse-1', n, 1799999999000);
  const thR = storeR.thread('muse-1');
  ok('shape R store: at null + atLabel kept, previewAt not fabricated',
    thR.messages[1].at === null && thR.messages[1].atLabel === '1:00 PM'
    && thR.messages[3].at === null && snapR.previewAt === null,
    JSON.stringify(thR.messages.map(m => [m.at, m.atLabel])));
}
// Normalize/store dedupe + time-only defence in depth (v1.0.61).
{
  const n = normalizeExtraction({ strategy: 'repeated-siblings', counts: {},
    threadKey: 'main', hasComposer: true, hasMain: true, messages: [
      { role: 'user', text: 'question fixture dedupe here', at: null },
      { role: 'assistant', text: 'Long assistant answer fixture with Example Link Title inside it.\nExample Link Title\nExample Link Title', at: null },
      { role: 'assistant', text: 'Example Link Title', at: null },
      { role: 'assistant', text: 'Long assistant answer fixture with Example Link Title inside it.\nExample Link Title', at: null },
      { role: 'assistant', text: '1:00 PM', at: null },
      { role: 'user', text: 'followup fixture dedupe here\n2:30 PM', at: null },
    ] });
  ok('normalize dedupe: contained fragment + exact dup + time-only dropped, order kept',
    n.messages.length === 3
    && n.messages.map(m => m.role).join(',') === 'user,assistant,user'
    && n.messages[1].text.split('Example Link Title').length - 1 === 2
    && n.messages[2].text === 'followup fixture dedupe here'
    && n.messages[2].atLabel === '2:30 PM' && n.messages[2].at === null,
    JSON.stringify(n.messages));
  const legacy = new HistoryStore();
  legacy.restoreSeen({ 'muse-1': { baseline: true, keys: [], firstSeen: { abcdef0123456789: 1799999999000 } } });
  legacy.update('muse-1', n, 1799999999000);
  ok('legacy fabricated firstSeen ignored on restore',
    legacy.thread('muse-1').messages.every(m => m.at === null)
    && !JSON.stringify(legacy.serializeSeen()).includes('firstSeen'));
}

// Shape S (v1.0.64 owner screenshot MD 02): user bubbles + assistant
// prose, each turn in its OWN wrapper (no shared sibling group).
// User-only strategy (data-testid) used to win best-by-count and
// assistant prose was dropped unknown/noAnchor — web chat showed
// only the owner's green messages. Expect both roles, DOM order,
// user right (me) / assistant left (them), unknown time stays null.
{
  const turns = [];
  for (let i = 0; i < 3; i++) {
    turns.push(el('div', { class: 'wrap-u' + i }, [
      el('div', { 'data-testid': 'user-message', class: 'flex justify-end' }, [
        el('div', { class: 'rounded-2xl bg-neutral-200' }, [],
          'owner question fixture S ' + i + ' with enough text')])]));
    turns.push(el('div', { class: 'wrap-a' + i }, [
      el('div', { class: 'prose markdown container' }, [
        el('p', {}, [], 'assistant answer fixture S ' + i + ' with enough text to be real')])]));
  }
  const n = normalizeExtraction(runExtractor([
    mainWrap([el('div', { class: 'chat-container' }, turns)]), composer()], '/'));
  ok('shape S MD02 own-wrapper user+assistant both extracted in order',
    n.connected && n.messages.length === 6
    && n.messages.map(m => m.role).join(',') === 'user,assistant,user,assistant,user,assistant',
    n.strategy + ' ' + JSON.stringify(n.counts) + ' ' + formatParity(n.parity, 'Muse 2'));
  const storeS = new HistoryStore();
  storeS.update('muse-2', n);
  const thS = storeS.thread('muse-2');
  ok('shape S thread roles user=me/right assistant=them/left, time unknown',
    thS.messages[0].from === 'me' && thS.messages[1].from === 'them'
    && thS.messages.every(m => m.at === null && m.atLabel === null));
}
// Assistant prose with NO user anchor at all, logged-in chat surface:
// prose is assistant (chat container + composer), not unknown.
{
  const n = normalizeExtraction(runExtractor([
    mainWrap([el('div', { class: 'chat-container' }, [
      el('div', { class: 'wrap-a0' }, [el('div', { class: 'prose' }, [
        el('p', {}, [], 'assistant only fixture answer one with enough text')])]),
      el('div', { class: 'wrap-a1' }, [el('div', { class: 'prose' }, [
        el('p', {}, [], 'assistant only fixture answer two with enough text')])]),
    ])]), composer()], '/'));
  ok('assistant prose no user anchor -> assistant in logged-in chat',
    n.connected && !n.needsLogin && n.messages.length === 2
    && n.messages.every(m => m.role === 'assistant'),
    n.strategy + ' ' + JSON.stringify(n.counts));
}
// Logged-in chat whose assistant prose contains an intro heading +
// get-started button: chat content, NOT needs-login (v1.0.62 flipped
// this to needs-login and emptied history). Intro landing fixture
// above still needs-login with zero messages (no fake intro).
{
  const n = normalizeExtraction(runExtractor([
    mainWrap([el('div', { class: 'chat-container' }, [
      el('div', { 'data-message-author-role': 'user' }, [], 'what is Muse fixture?'),
      el('div', { class: 'prose markdown' }, [
        el('h2', {}, [], 'Welcome to Muse'),
        el('p', {}, [], 'Here is the tour you asked about, with enough detail.'),
        el('button', {}, [], 'Get started'),
      ]),
    ])]), composer()], '/'));
  ok('in-prose intro heading/button does not flip logged-in chat to needs-login',
    n.connected && !n.needsLogin && n.messages.length === 2
    && n.messages[1].role === 'assistant', JSON.stringify(n.counts));
  // Sign-in visible but chat container present, composer not yet
  // rendered (just-woken sleeping tile): transient, not needs-login.
  const waking = normalizeExtraction(runExtractor([
    mainWrap([el('div', { class: 'chat-container' }, [
      el('button', {}, [], 'Sign in'),
    ])] )], '/'));
  ok('sign-in + chat container + no composer yet -> not needs-login transient',
    !waking.needsLogin && waking.reason !== 'needs-login', waking.reason);
}
// Store preservation (v1.0.64): empty / user-only / subset /
// needs-login transient reads never erase stored history.
{
  const extS = msgs => normalizeExtraction({ strategy: 'data-role', counts: {},
    threadKey: 't1', hasComposer: true, hasMain: true, messages: msgs });
  const full = [
    { role: 'user', text: 'q fixture store', at: null },
    { role: 'assistant', text: 'a fixture store answer', at: null },
    { role: 'user', text: 'q2 fixture store', at: null },
    { role: 'assistant', text: 'a2 fixture store answer', at: null }];
  const store = new HistoryStore();
  store.update('muse-1', extS(full));
  // Connected-empty transient (AiSolution went empty this way).
  let snap = store.update('muse-1', extS([]));
  ok('connected-empty transient preserves stored history stale',
    !snap.historyConnected && snap.historyReason === 'history-not-loaded'
    && snap.messageCount === 4 && snap.preview === 'a2 fixture store answer'
    && snap.previewStale === true && store.thread('muse-1').messages.length === 4
    && store.thread('muse-1').stale === true);
  // User-only transient merges, assistant kept.
  snap = store.update('muse-1', extS([
    { role: 'user', text: 'q fixture store', at: null },
    { role: 'user', text: 'q2 fixture store', at: null },
    { role: 'user', text: 'q3 new fixture store', at: null }]));
  ok('user-only transient merges, assistant preserved',
    snap.historyConnected && snap.messageCount === 5
    && store.thread('muse-1').messages.filter(m => m.role === 'assistant').length === 2
    && snap.preview === 'q3 new fixture store');
  // Subset partial read keeps fuller stored copy.
  snap = store.update('muse-1', extS(full.slice(0, 2)));
  ok('subset partial read keeps fuller stored history',
    snap.messageCount === 5 && store.thread('muse-1').messages.length === 5);
  // Needs-login transient: hidden (zero served, login prompt), not erased.
  const introExt = normalizeExtraction(runExtractor([mainWrap([
    el('h1', {}, [], 'A guided tour of Muse'),
    el('button', {}, [], 'Sign in'),
  ])], '/'));
  snap = store.update('muse-1', introExt);
  ok('needs-login transient hides stored history, does not erase it',
    snap.needsLogin && snap.messageCount === 0 && snap.preview === null
    && snap.storedMessageCount === 5 && store.thread('muse-1').messages.length === 0
    && store.thread('muse-1').needsLogin === true);
  // Next connected user-only read restores assistant from stored copy.
  snap = store.update('muse-1', extS([{ role: 'user', text: 'q3 new fixture store', at: null }]));
  ok('after needs-login transient, connected read restores assistant',
    snap.historyConnected && !snap.needsLogin
    && store.thread('muse-1').messages.some(m => m.role === 'assistant'));
  // Sustained needs-login (6 consecutive) drops stored copy for good
  // (real logout / intro account: no fake intro ever served).
  for (let i = 0; i < 5; i++) store.update('muse-1', introExt);
  snap = store.update('muse-1', introExt);
  ok('sustained needs-login x6 clears stored history',
    snap.needsLogin && snap.storedMessageCount === 0 && snap.messageCount === 0);
}


// ---- v1.0.65 owner still-empty (AiSolution/MD02/Linkedin 'No messages
// yet' on live v1.0.64): shapes the v1.0.64 extractor returned ZERO on.
// (a) Tray-hidden / 0x0 / occluded view: Chromium defers layout, so
// innerText is '' while textContent carries the chat (preload-allow
// v1.0.14 already knew innerText needs rendered layout). rawText used
// innerText whenever non-null, so every block read empty -> zero.
{
  const hideInner = e => { Object.defineProperty(e, 'innerText', { get: () => '' });
    e.children.forEach(hideInner); return e; };
  const turns = hideInner(el('div', { class: 'chat-container' }, [
    el('div', { 'data-testid': 'user-message' }, [], 'hidden view question fixture T'),
    el('div', { class: 'prose markdown' }, [el('p', {}, [], 'hidden view assistant answer fixture T with enough text')]),
  ]));
  const n = normalizeExtraction(runExtractor([mainWrap([turns]), composer()], '/'));
  ok('v65 hidden-view innerText empty -> textContent fallback extracts both roles',
    n.connected && n.messages.length === 2
    && n.messages.map(m => m.role).join(',') === 'user,assistant',
    n.strategy + ' ' + JSON.stringify(n.counts));
}
// (b) Composer is role=textbox / contenteditable="" (not textarea /
// contenteditable=true), page is SPA root, no chat-container class,
// no data-role/class bubbles: v1.0.64 loggedInChatContext required
// composer AND (conversationPath|chatContainer|s1-s3>0) — circular,
// so prose stayed unknown and extraction was zero on a logged-in chat.
{
  const n = normalizeExtraction(runExtractor([
    mainWrap([el('div', { class: 'x9f2 scrollarea' }, [
      el('div', { class: 'w1' }, [el('div', { class: 'prose' }, [
        el('p', {}, [], 'root textbox assistant answer fixture U one with enough text')])]),
      el('div', { class: 'w2' }, [el('div', { class: 'prose' }, [
        el('p', {}, [], 'root textbox assistant answer fixture U two with enough text')])]),
    ])]),
    el('div', { role: 'textbox', contenteditable: '', 'aria-label': 'Message Muse' }, [], ''),
  ], '/'));
  ok('v65 role=textbox composer at root, no container -> logged-in prose assistant',
    n.connected && !n.needsLogin && n.hasComposer && n.messages.length === 2
    && n.messages.every(m => m.role === 'assistant'),
    n.strategy + ' ' + JSON.stringify(n.counts) + ' composer=' + n.hasComposer);
}
// (c) Hashed/utility classes only, plain div/p blocks, each turn in its
// own wrapper chain, zero rects (tray size), root path: no prose class,
// no bubble class, no aria/data role. Broad text-block fallback must
// still return the conversation (long=assistant, short right-ish=user
// via alternation from the assistant anchor), never zero.
{
  const turn = (cls, text) => el('div', { class: cls }, [
    el('div', { class: 'a1b2' }, [el('p', { class: 'c3d4' }, [], text)])]);
  const n = normalizeExtraction(runExtractor([
    mainWrap([el('div', { class: 'e5f6' }, [
      turn('g7h8', 'plain blocks question fixture V please explain this thing'),
      turn('i9j0', 'plain blocks assistant answer fixture V with a long detailed explanation that goes on and on about the topic at hand and covers several points in depth for the owner to read'),
      turn('k1l2', 'plain blocks followup fixture V thanks'),
      turn('m3n4', 'plain blocks second assistant answer fixture V also long and detailed with plenty of explanation text so it is clearly a reply and not a short prompt from the owner side'),
    ])]), composer()], '/'));
  ok('v65 plain hashed-class blocks -> text-block fallback, both roles, order',
    n.connected && n.messages.length === 4
    && n.messages.map(m => m.role).join(',') === 'user,assistant,user,assistant',
    n.strategy + ' ' + JSON.stringify(n.counts) + ' ' + JSON.stringify(n.messages.map(m => m.role)));
}
// (d) Store: empty read on a DIFFERENT threadKey must not erase stored
// history (v1.0.64 preserved only sameThread; root<->chat threadKey
// flips after update restart erased it), and history persists across
// restart (serialize/restore) so an update never blanks a known chat.
{
  const extT = (msgs, key) => normalizeExtraction({ strategy: 'data-role', counts: {},
    threadKey: key, hasComposer: true, hasMain: true, messages: msgs });
  const store = new HistoryStore();
  store.update('muse-1', extT([
    { role: 'user', text: 'persist q fixture', at: null },
    { role: 'assistant', text: 'persist a fixture answer', at: null }], 'threadAAA'));
  let snap = store.update('muse-1', extT([], 'threadBBB'));
  ok('v65 empty read different threadKey preserves stored history',
    snap.messageCount === 2 && store.thread('muse-1').messages.length === 2);
  const saved = store.serializeHistory();
  const store2 = new HistoryStore();
  store2.restoreHistory(JSON.parse(JSON.stringify(saved)));
  const th = store2.thread('muse-1');
  ok('v65 history serialize/restore survives restart, served stale',
    th.messages.length === 2 && th.messages[1].role === 'assistant'
    && th.messages[1].text === 'persist a fixture answer' && th.stale === true
    && store2.snapshot('muse-1').preview === 'persist a fixture answer');
  // Restored history is not erased by a connected-empty first read.
  snap = store2.update('muse-1', extT([], 'main'));
  ok('v65 restored history survives connected-empty first read',
    snap.messageCount === 2 && store2.thread('muse-1').messages.length === 2);
}

// ------------------------------------------------- companion integration
(async () => {
  const store = new HistoryStore();
  const ext = msgs => normalizeExtraction({ strategy: 'data-role', counts: {}, threadKey: 't1',
    hasComposer: true, hasMain: true, messages: msgs });
  store.update('muse-1', ext([{ role: 'user', text: 'q', at: 1000 }, { role: 'assistant', text: 'a', at: 2000 }]));
  store.update('muse-2', ext([{ role: 'assistant', text: 'hidden no more', at: 2500 }]));
  store.update('muse-1', ext([{ role: 'user', text: 'q', at: 1000 }, { role: 'assistant', text: 'a', at: 2000 },
    { role: 'assistant', text: 'new reply', at: 3000 }]));
  let messageCalls = 0, refreshCalls = 0, threadCalls = 0, cachedEmpty = true;
  const openCalls = [];
  const state = {
    accounts: [
      { id: 1, name: 'Shared', color: '#111', mirrorShare: true },
      { id: 2, name: 'HiddenProfile', color: '#222', mirrorShare: false },
      { id: 3, name: 'Asleep', color: '#333', mirrorShare: true },
      { id: 4, name: 'RootLanding', color: '#444', mirrorShare: true },
    ],
    alwaysAllow: [], needsAllow: [], priorityOrder: [1, 2, 3, 4],
  };
  const actions = {
    identity: () => ({ userId: 'owner@example.com' }),
    getState: () => ({
      ...state,
      accounts: state.accounts.map(a => ({ ...a, ...store.snapshot('muse-' + a.id),
        ...(a.id === 3 ? { historyConnected: false, historyReason: 'tile-asleep', preview: null, previewAt: null, unread: null } : {}),
        // Host bug simulation: root landing wrongly carrying preview/unread 0
        // must be sanitised to nulls by companion (defence in depth).
        ...(a.id === 4 ? { historyConnected: false, historyReason: 'history-not-loaded', preview: 'should not show', previewAt: 123, unread: 0, previewStale: false } : {}) })),
    }),
    allow: async () => true, alwaysAllow: () => {}, alwaysAllowAll: () => {},
    comment: async () => true,
    message: async () => { messageCalls++; return true; },
    priority: async () => true,
    refreshState: async () => { refreshCalls++; },
    thread: async id => { threadCalls++;
      // Cached-empty first, populated on re-extract: fetch must not
      // serve the cached empty without a fresh extraction attempt.
      if (id === 3 && cachedEmpty) { cachedEmpty = false;
        store.update('muse-3', ext([{ role: 'assistant', text: 'late reply', at: 4000 }])); }
      return store.thread('muse-' + id); },
    markSeen: async id => store.markSeen('muse-' + id),
    // v1.0.64 sleeping open: wake + extract on open (host action).
    openAccount: async id => { openCalls.push(id);
      if (id === 4) store.update('muse-4', ext([{ role: 'assistant', text: 'woken on open reply', at: 5000 }]));
      return true; },
    threadCached: async id => store.thread('muse-' + id),
    onEvent: () => {},
  };
  const srv = start(0, 'legacy', actions, '1.0.35', { laptopId: 'laptop-H' });
  await new Promise(r => srv.once('listening', r));
  const port = srv.address().port;
  const req = async (path, { method = 'GET', session, body, headers = {} } = {}) => {
    const r = await fetch(`http://127.0.0.1:${port}${path}`, { method,
      headers: { 'content-type': 'application/json', ...(session ? { 'x-mirror-session': session } : {}), ...headers },
      body: body ? JSON.stringify(body) : undefined });
    const text = await r.text(); let j; try { j = JSON.parse(text); } catch { j = { html: text }; }
    return { status: r.status, j, text };
  };

  ok('paired-only: state/thread/seen unauthenticated 401',
    (await req('/api/mirror/state')).status === 401
    && (await req('/api/mirror/thread?profileId=muse-1')).status === 401
    && (await req('/api/mirror/seen', { method: 'POST', body: { profileId: 'muse-1' } })).status === 401);

  const paired = await req('/api/mirror/pair', { method: 'POST',
    body: { userId: 'owner@example.com', code: srv.mirror.pairingCode(), deviceName: 'fixture phone' } });
  const sess = paired.j.sessionToken;
  const st = await req('/api/mirror/state', { session: sess });
  // v1.0.56: ALL saved accounts show AND history loads for all — the
  // old share-OFF flag in host state no longer gates the owner UI.
  const a2 = st.j.accounts.find(a => a.id === 2);
  ok('all saved show; share-OFF history now loads for all',
    st.j.accounts.length === 4 && !!a2 && a2.mirrorShare === true
    && a2.preview === 'hidden no more' && a2.historyConnected === true
    && a2.historyReason === null);
  const a1 = st.j.accounts.find(a => a.id === 1);
  ok('state preview/unread/history sync', a1.preview === 'new reply' && a1.unread === 1 && a1.historyConnected === true);
  const a3 = st.j.accounts.find(a => a.id === 3);
  ok('state unavailable reason plain, nulls', a3.historyConnected === false
    && a3.historyReason === 'tile-asleep' && a3.preview === null && a3.unread === null);

  const a4 = st.j.accounts.find(a => a.id === 4);
  ok('state root landing: not-loaded, preview/unread null (not empty-connected)',
    a4.historyConnected === false && a4.historyReason === 'history-not-loaded'
    && a4.preview === null && a4.previewAt === null && a4.unread === null);
  const th = await req('/api/mirror/thread?profileId=muse-1', { session: sess });
  ok('thread history roles + order', th.j.historyConnected && th.j.messages.length === 3
    && th.j.messages[2].role === 'assistant' && th.j.messages[2].from === 'them');
  ok('thread fetch alone does not mark seen',
    (await req('/api/mirror/state', { session: sess })).j.accounts.find(a => a.id === 1).unread === 1);
  const th2 = await req('/api/mirror/thread?profileId=muse-2', { session: sess });
  ok('previously unshared profile: thread messages returned',
    th2.status === 200 && th2.j.historyConnected === true
    && th2.j.historyReason === null && th2.j.messages.length === 1
    && th2.j.messages[0].text === 'hidden no more');

  const seen = await req('/api/mirror/seen', { method: 'POST', session: sess, body: { profileId: 'muse-1' } });
  ok('mark-seen host ack', seen.j.ok && seen.j.unread === 0 && !!seen.j.receiptId && seen.j.hostAckAt > 0);
  ok('unread cleared in state after ack',
    (await req('/api/mirror/state', { session: sess })).j.accounts.find(a => a.id === 1).unread === 0);

  // Duplicate send on reconnect: same idempotency id resent after a
  // "reconnect" (fresh request) executes exactly once.
  const mid = crypto.randomUUID();
  const send = () => req('/api/mirror/command', { method: 'POST', session: sess,
    body: { id: mid, type: 'message', accountId: 1, payload: { text: 'fixture send' } } });
  const first = await send(); const resent = await send();
  ok('duplicate send on reconnect deduped', first.j.status === 'done' && resent.j.deduped === true && messageCalls === 1);

  // Idle poll stays tiny; history not in state poll.
  const st2 = await req('/api/mirror/state', { session: sess });
  const idle = await req('/api/mirror/state', { session: sess, headers: { 'x-state-hash': st2.j.stateHash } });
  ok('idle notModified, no history in poll', idle.j.notModified === true && !idle.text.includes('new reply'));

  // Page markers: seen-on-open, reasons, empty, refresh, drafts preserved.
  const page = (await req('/mirror')).text;
  ok('page mark-seen on open + refresh + reasons + empty',
    page.includes('/api/mirror/seen') && page.includes('loadThread(selectedProfile,true)')
    && page.includes('refreshThread') && page.includes('reasonTileAsleep') && page.includes('emptyChat')
    && page.includes('reasonText(th)') && !page.includes('not-shared'));
  ok('page Update app button + Android bridge + browser note',
    page.includes('updateAppBtn') && page.includes('checkAppUpdate')
    && page.includes('MuseMultiAndroid') && page.includes('updateInAppOnly'));
  ok('page draft/recipient/thread preservation intact',
    page.includes('mm-drafts') && page.includes('mm-target-profile') && page.includes('threadId'));

  // v1.0.43 fetch re-extraction: every thread fetch re-extracts (count
  // rises per fetch, parity logged host-side per fetch in main.js);
  // cached-empty profile becomes populated after its fetch attempt.
  const th3a = await req('/api/mirror/thread?profileId=muse-3', { session: sess });
  const callsAfterFirst = threadCalls;
  const th3b = await req('/api/mirror/thread?profileId=muse-3', { session: sess });
  ok('cached-empty thread fetch re-extracts -> populated, per-fetch count',
    th3a.j.historyConnected === true && th3a.j.messages.length === 1
    && th3b.j.messages.length === 1 && threadCalls === callsAfterFirst + 1,
    'threadCalls=' + threadCalls);
  const refreshBefore = refreshCalls;
  await req('/api/mirror/state', { session: sess });
  await req('/api/mirror/state', { session: sess });
  ok('state fetch triggers host refresh each time (host throttles 2s/profile)',
    refreshCalls === refreshBefore + 2, 'refreshCalls=' + refreshCalls);
  // v1.0.64 sleeping open wakes + extracts, then thread serves it.
  const opened = await req('/api/mirror/open', { method: 'POST', session: sess, body: { profileId: 'muse-4' } });
  const th4 = await req('/api/mirror/thread?profileId=muse-4', { session: sess });
  ok('sleeping open wakes+extracts, thread returns history',
    opened.status === 200 && openCalls.includes(4)
    && th4.j.historyConnected === true && th4.j.messages.length === 1
    && th4.j.messages[0].text === 'woken on open reply'
    && th4.j.messages[0].from === 'them' && th4.j.messages[0].role === 'assistant');
  // Budget full (4 leases held) + known stored chat: stale served,
  // never blanked to empty / tile-asleep with zero messages.
  state.accounts.push({ id: 5, name: 'BudgetStale', color: '#555', mirrorShare: true });
  state.priorityOrder.push(5);
  store.update('muse-5', ext([{ role: 'user', text: 'budget q', at: 6000 },
    { role: 'assistant', text: 'budget stale reply', at: 7000 }]));
  store.markUnavailable('muse-5', 'tile-asleep');
  for (const pid of ['muse-1', 'muse-2', 'muse-3']) {
    await req('/api/mirror/open', { method: 'POST', session: sess, body: { profileId: pid } });
  }
  const th5 = await req('/api/mirror/thread?profileId=muse-5', { session: sess });
  ok('budget-full thread serves stored history stale, not empty',
    th5.status === 200 && th5.j.stale === true && th5.j.historyConnected === false
    && th5.j.messages.length === 2 && th5.j.messages[1].text === 'budget stale reply'
    && th5.j.messages[0].from === 'me' && th5.j.messages[1].from === 'them',
    JSON.stringify(th5.j).slice(0, 200));
  const pageStale = (await req('/mirror')).text;
  ok('page stale-note branch for stored chat while sleeping/syncing',
    pageStale.includes('th&&!th.historyConnected&&(th.messages||[]).length'));
  // Parity line per fetch is a main.js log contract: static markers.
  const mainSrc = require('fs').readFileSync(require('path').join(__dirname, '..', 'main.js'), 'utf8');
  ok('main logs history+parity per fetch, thread/state sources wired',
    mainSrc.includes("source: 'thread'") && mainSrc.includes("source: 'state'")
    && mainSrc.includes('refreshMirrorHistoryForStateFetch')
    && mainSrc.includes('FetchThrottle(20000)')
    && mainSrc.includes("logEvent('mirror-parity'"));
  ok('main sleeping open extracts + threadCached + coalesce upgrade wired',
    mainSrc.includes("extractHistory(id, { wake: false, source: 'thread' })")
    && mainSrc.includes('threadCached: async')
    && mainSrc.includes('existing.promise.catch')
    && mainSrc.includes('wasSleeping'));
  // v1.0.66: shadow-DOM conversation + AX fallback + diag counts.
  {
    const host = el('div', { class: 'hostx' }, []);
    const shadowKids = [
      el('div', { 'data-message-author-role': 'user' }, [el('p', {}, [], 'shadow question fixture')]),
      el('div', { 'data-message-author-role': 'assistant' }, [el('p', {}, [], 'shadow answer fixture with detail')]),
    ];
    host.shadowRoot = { querySelectorAll: sel => {
      const pool = shadowKids.flatMap(c => [c, ...descendants(c)]);
      return sel === '*' ? pool : pool.filter(e => matches(e, sel.split(',')[0].trim()));
    } };
    const n = normalizeExtraction(runExtractor([mainWrap([host]), composer()], '/'));
    ok('v66 shadow-DOM conversation extracted', n.connected && n.messages.length === 2
      && n.messages[1].role === 'assistant', n.strategy + ' ' + JSON.stringify(n.counts));
    const { axMessages } = require('../history');
    const ax = axMessages([
      { role: 'StaticText', name: 'Chat' },
      { role: 'StaticText', name: 'ax question fixture please' },
      { role: 'StaticText', name: 'ax assistant answer fixture with a long detailed explanation covering the topic in depth for the owner and more than enough characters here' },
    ]);
    ok('v66 AX fallback messages both roles', ax.length === 2
      && ax[0].role === 'user' && ax[1].role === 'assistant', JSON.stringify(ax.map(m => m.role)));
    const st = new HistoryStore();
    const snap = st.update('muse-9', n);
    ok('v66 diag counts in snapshot', !!snap.diag && snap.diag.extracted === 2
      && snap.diag.assistant === 1 && snap.diag.composer === true);
  }
  // v1.0.67: iframe inner chat broad/text + shadow broad + guards + AX
  // composer-independent + Controls diag rendering.
  {
    const { recentChatGuard, axFallbackAllowed, axMessages } = require('../history');
    const longA = 'iframe assistant answer fixture with a long detailed explanation covering the topic in depth for the owner and more than enough characters to count as prose here today';
    const mkIframeChat = () => {
      const innerMain = el('main', {}, [
        el('div', { class: 'x1a2b' }, [el('p', {}, [], 'iframe question fixture please help')], ''),
        el('div', { class: 'x3c4d' }, [el('p', {}, [], longA)], ''),
        el('div', { class: 'x1a2b' }, [el('p', {}, [], 'iframe follow up fixture thanks')], ''),
        el('div', { class: 'x3c4d' }, [el('p', {}, [], longA + ' second part')], ''),
      ]);
      const innerBody = el('body', {}, [innerMain, composer()]);
      const innerHtml = el('html', {}, [innerBody]);
      const frame = el('iframe', {}, []);
      const doc = { documentElement: innerHtml, body: innerBody,
        defaultView: { frameElement: frame },
        querySelectorAll: sel => innerHtml.querySelectorAll(sel) };
      innerHtml.ownerDocument = doc; innerBody.ownerDocument = doc;
      descendants(innerHtml).forEach(e => { e.ownerDocument = doc; });
      frame.contentDocument = doc;
      return frame;
    };
    // (1a) iframe chat inside top <main>: broad strategies must see it
    // (v1.0.66 parentOf stopped at inner <html> -> inMain false -> zero).
    const nIn = normalizeExtraction(runExtractor([mainWrap([mkIframeChat()])], '/'));
    ok('v67 iframe inner chat (in main) extracted with assistant',
      nIn.connected && nIn.messages.some(m => m.role === 'assistant')
      && nIn.messages.some(m => m.text.includes('iframe question')),
      nIn.strategy + ' ' + JSON.stringify(nIn.counts) + ' msgs=' + nIn.messages.length);
    // (1b) iframe chat OUTSIDE top <main> (SPA root sibling): body-scope
    // re-run on no-assistant must find it.
    const nOut = normalizeExtraction(runExtractor(
      [mainWrap([el('div', {}, [], 'top shell fixture')]), mkIframeChat()], '/'));
    ok('v67 iframe inner chat (outside main) extracted via body re-run',
      nOut.messages.some(m => m.role === 'assistant')
      && nOut.messages.some(m => m.text.includes('iframe question')),
      nOut.strategy + ' ' + JSON.stringify(nOut.counts) + ' msgs=' + nOut.messages.length);
    // (1c) shadow-root plain turns (no data-role): broad pipeline kidsOf
    const host2 = el('div', { class: 'hosty' }, []);
    const sKids = [
      el('div', { class: 'y1a2b' }, [el('p', {}, [], 'shadow broad question fixture')], ''),
      el('div', { class: 'y3c4d' }, [el('p', {}, [], longA.replace('iframe', 'shadow'))], ''),
      el('div', { class: 'y1a2b' }, [el('p', {}, [], 'shadow broad follow up fixture')], ''),
      el('div', { class: 'y3c4d' }, [el('p', {}, [], longA.replace('iframe', 'shadow') + ' again')], ''),
    ];
    const sr = { host: host2, children: sKids,
      textContent: sKids.map(k => k.textContent).join(' '),
      querySelectorAll: sel => {
        const pool = sKids.flatMap(c => [c, ...descendants(c)]);
        return sel === '*' ? pool : pool.filter(e => matches(e, sel.split(',')[0].trim()));
      } };
    sKids.forEach(k => { k.parent = null; k.parentNode = sr; });
    host2.shadowRoot = sr;
    const nSh = normalizeExtraction(runExtractor([mainWrap([host2]), composer()], '/'));
    ok('v67 shadow plain turns extracted with assistant',
      nSh.messages.some(m => m.role === 'assistant')
      && nSh.messages.some(m => m.text.includes('shadow broad question')),
      nSh.strategy + ' ' + JSON.stringify(nSh.counts) + ' msgs=' + nSh.messages.length);
    // (2) recent-chat guard matrix
    const home = { path: '/', threadKey: 'main', messages: [], counts: {}, messageBlocks: 0 };
    ok('v67 guard allows home/new-chat only',
      recentChatGuard(home, {}).allow === true
      && recentChatGuard({ ...home, path: '/chat' }, {}).allow === true);
    ok('v67 guard never hijacks open conversation/thread',
      recentChatGuard({ ...home, conversationPath: true, path: '/chat' }, {}).reason === 'conversation-open'
      && recentChatGuard({ ...home, threadKey: 'abc123XYZ' }, {}).allow === false
      && recentChatGuard({ ...home, messageBlocks: 4, populatedLooking: true }, {}).reason === 'conversation-visible'
      && recentChatGuard({ ...home, messages: [{ role: 'user', text: 'hi' }] }, {}).allow === false
      && recentChatGuard({ ...home, path: '/other', messageBlocks: 2, counts: { prose: 2 } }, {}).allow === false);
    // v1.0.68 live diag shape: path=/ composer/container yes blocks=0
    // but home chrome (populated/counts/mainChars) misclassified as
    // conversation-visible, so recent chat never opened.
    ok('v68 guard allows home chrome with zero blocks (live diag shape)',
      recentChatGuard({ path: '/', threadKey: 'main', messages: [], messageBlocks: 0,
        hasComposer: true, hasChatContainer: true, populatedLooking: true,
        counts: { prose: 3, broad: 2 }, domShape: { mainChars: 6000 } }, {}).allow === true
      && recentChatGuard({ path: '/chat', threadKey: 'main', messages: [], messageBlocks: 0,
        populatedLooking: true, domShape: { mainChars: 6000 } }, {}).allow === true
      && recentChatGuard({ ...home, messageBlocks: 1, populatedLooking: true }, {}).allow === false
      && recentChatGuard({ ...home, populatedLooking: true }, { tileVisible: true }).allow === false
      && recentChatGuard({ ...home, populatedLooking: true, needsLogin: true }, {}).allow === false);
    // v1.0.73 live shape: route probes stranded tile on /other,
    // blocks=0, populated/counts/mainChars chrome -> guard said
    // conversation-visible forever. Zero blocks/messages = nothing
    // to hijack on any path except login/settings; return home first.
    ok('v73 guard allows /other zero-blocks (live diag shape)',
      recentChatGuard({ path: '/other', threadKey: 'main', messages: [], messageBlocks: 0,
        populatedLooking: true, counts: { prose: 5 }, domShape: { mainChars: 9000 } }, {}).reason === 'other-zero-blocks'
      && recentChatGuard({ ...home, path: '/other', messageBlocks: 1 }, {}).allow === false
      && recentChatGuard({ ...home, path: '/other', messages: [{ role: 'user', text: 'x' }] }, {}).allow === false
      && recentChatGuard({ ...home, path: '/other' }, { tileVisible: true }).allow === false
      && recentChatGuard({ ...home, path: '/other' }, { userThreadKey: 'abc123XYZ' }).allow === false
      && recentChatGuard({ ...home, path: '/settings', populatedLooking: true }, {}).allow === false
      && recentChatGuard({ ...home, path: '/login' }, {}).reason === 'needs-login');
    ok('v73 main returns home first + settings coarse path',
      mainSrc.includes("diag.clickLog.push('home:clicked')")
      && normalizeExtraction({ path: '/settings/account', messages: [] }).path === '/settings'
      && normalizeExtraction({ path: '/feed', messages: [] }).path === '/other');
    ok('v67 guard respects user thread / visible tile / other surface / login',
      recentChatGuard(home, { userThreadKey: 'abc123XYZ' }).reason === 'user-thread'
      && recentChatGuard(home, { tileVisible: true }).reason === 'tile-visible'
      && recentChatGuard({ ...home, path: '/settings' }, {}).reason === 'other-surface'
      && recentChatGuard({ ...home, path: '/login' }, {}).allow === false
      && recentChatGuard({ ...home, needsLogin: true }, {}).allow === false
      && recentChatGuard({ ...home, signInButtons: 1 }, {}).allow === false);
    // (3) AX composer-independent, intro/needs-login still guarded
    ok('v67 AX allowed without composer recognition',
      axFallbackAllowed({ hasComposer: false, hasChatContainer: true, messages: [] }) === true
      && axFallbackAllowed({ hasComposer: false, conversationPath: true, messages: [] }) === true);
    ok('v67 AX blocked on needs-login/intro, no fake messages',
      axFallbackAllowed({ needsLogin: true, messages: [] }) === false
      && axFallbackAllowed({ introHeading: true, signInButtons: 2, messages: [] }) === false
      && axMessages([
        { role: 'StaticText', name: 'A guided tour of Muse' },
        { role: 'StaticText', name: 'Learn more about Muse and everything it can do for you with a very long marketing paragraph that keeps going and going for well over one hundred twenty characters in total length here' },
      ]).length === 0);
    // main wiring markers: guard + composer-independent AX
    ok('v67 main guard + AX wiring',
      mainSrc.includes('recentChatGuard(norm') && mainSrc.includes('axFallbackAllowed(norm)')
      && !mainSrc.includes('&& norm.hasComposer) {\n      try {\n        const dbg'));
    // Controls diag rendering (counts only) in companion page
    const page67 = (await req('/mirror')).text;
    const diagSeg = page67.slice(page67.indexOf('function diagHtml'), page67.indexOf('function renderControls'));
    ok('v67 Controls renders historyDiag counts-only',
      page67.includes('History diag:') && diagSeg.includes('escHtml(d.strategy')
      && diagSeg.includes('recentGuard') && !diagSeg.includes('a.name')
      && !diagSeg.includes('preview'));
    // diag path coarse-only in store snapshot
    const st67 = new HistoryStore();
    const snap67 = st67.update('muse-7', { ...nIn, path: '/chat/secretThreadId123' });
    ok('v67 diag path never carries thread id',
      snap67.diag.path === '/other' && !JSON.stringify(snap67.diag).includes('secretThreadId'));
  }
  // v1.0.69 robust recent-chat open: deep scan, sidebar opener,
  // href patterns, hidden-link nav, click fallback, diag canary.
  {
    const H = require('../history');
    const runRecent = (rootChildren, script) => {
      const document = el('html', {}, [el('body', {}, rootChildren)]);
      const sandbox = { document, location: { pathname: '/', origin: 'https://muse.ai', href: 'https://muse.ai/' }, console, URL, setTimeout };
      vm.createContext(sandbox);
      return vm.runInContext(script, sandbox);
    };
    const vis = { 'data-rect': '10,210,10,50' };
    // (1) href patterns + data attrs; new/settings/external rejected host-side
    const scan1 = runRecent([
      el('nav', {}, [
        el('a', { href: '/chat/abc123XYZ', ...vis }, [], 'First chat'),
        el('a', { href: '/conversation/def456UVW', ...vis }, [], 'Second chat'),
        el('a', { href: '/?chatId=ghi789RST', ...vis }, [], 'Third chat'),
        el('button', { 'data-thread-id': 'jkl012OPQ', ...vis }, [], 'Fourth chat'),
        el('a', { href: '/chat/new', ...vis }, [], 'New chat'),
        el('a', { href: '/settings', ...vis }, [], 'Settings'),
        el('a', { href: 'https://evil.example/chat/mno345LMN', ...vis }, [], 'External'),
      ]),
    ], H.recentScanScript());
    const hrefs1 = scan1.links.map(l => l.href);
    ok('v69 scan finds chat/conversation/query/data-id hrefs',
      hrefs1.includes('https://muse.ai/chat/abc123XYZ')
      && hrefs1.includes('https://muse.ai/conversation/def456UVW')
      && hrefs1.some(h => h && h.includes('chatId=ghi789RST'))
      && hrefs1.includes('/chat/jkl012OPQ')
      && !hrefs1.some(h => h && h.includes('/chat/new'))
      && !hrefs1.some(h => h && h.includes('/settings')), JSON.stringify(hrefs1));
    ok('v69 validateRecentHref same-origin conversation only',
      H.validateRecentHref('/chat/abc123XYZ', 'https://muse.ai/') === 'https://muse.ai/chat/abc123XYZ'
      && H.validateRecentHref('https://evil.example/chat/mno345LMN', 'https://muse.ai/') === null
      && H.validateRecentHref('javascript:alert(1)', 'https://muse.ai/') === null
      && H.validateRecentHref('/chat/new', 'https://muse.ai/') === null
      && H.validateRecentHref('/login', 'https://muse.ai/') === null
      && H.validateRecentHref('/', 'https://muse.ai/') === null
      && H.validateRecentHref('/conversation/def456UVW', 'https://muse.ai/') !== null);
    // (2) hidden link still a nav candidate (direct loadURL, no click)
    const scan2 = runRecent([
      el('aside', { style: 'display:none' }, [
        el('a', { href: '/chat/hidden123ABC' }, [], 'Hidden recent'),
      ]),
    ], H.recentScanScript());
    ok('v69 hidden link found for direct navigation',
      scan2.links.length === 1 && scan2.links[0].visible === false
      && H.validateRecentHref(scan2.links[0].href, 'https://muse.ai/') !== null,
      JSON.stringify(scan2.links));
    // (3) sidebar closed -> opener found -> click opens -> re-scan finds link
    const bodyKids = [];
    const menuBtn = el('button', { 'aria-label': 'Open menu', ...vis }, [], '');
    bodyKids.push(menuBtn);
    const root3 = el('div', {}, bodyKids);
    menuBtn.click = () => {
      const nav = el('nav', {}, [el('a', { href: '/chat/sidebar123AB', ...vis }, [], 'Sidebar chat')]);
      nav.parent = root3; root3.children.push(nav);
    };
    const scan3a = runRecent([root3], H.recentScanScript());
    ok('v69 closed sidebar: no links, opener located',
      scan3a.links.length === 0 && !!scan3a.sidebar && scan3a.sidebar.x != null,
      JSON.stringify(scan3a));
    const opened3 = runRecent([root3], H.recentSidebarScript(true));
    const scan3b = runRecent([root3], H.recentScanScript());
    ok('v69 sidebar open then re-scan finds recent link',
      opened3.found && opened3.clicked && scan3b.links.length === 1
      && scan3b.links[0].href.includes('/chat/sidebar123AB'), JSON.stringify(scan3b.links));
    // (4) deep scan: shadow-root link + iframe link
    const shadowLink = el('a', { href: '/chat/shadow123ABC', ...vis }, [], 'Shadow chat');
    const host4 = el('div', {}, []);
    host4.shadowRoot = { host: host4, children: [shadowLink],
      querySelectorAll: sel => sel === '*' ? [shadowLink] : [] };
    shadowLink.parent = null; shadowLink.parentNode = host4.shadowRoot;
    const iframeLink = el('a', { href: '/thread/iframe123ABC', ...vis }, [], 'Iframe chat');
    const innerBody = el('body', {}, [iframeLink]);
    const innerHtml = el('html', {}, [innerBody]);
    const frame4 = el('iframe', {}, []);
    frame4.contentDocument = { documentElement: innerHtml, body: innerBody,
      querySelectorAll: sel => innerHtml.querySelectorAll(sel) };
    const scan4 = runRecent([host4, frame4], H.recentScanScript());
    ok('v69 deep scan pierces shadow + iframe',
      scan4.links.some(l => l.href && l.href.includes('shadow123ABC'))
      && scan4.links.some(l => l.href && l.href.includes('iframe123ABC')),
      JSON.stringify(scan4.links.map(l => l.href)));
    // (5) click fallback: sidebar entry without href -> centre coords;
    // hidden entry -> DOM click
    const entry5 = el('button', { ...vis }, [], 'A recent conversation title');
    entry5.scrollIntoView = () => {};
    const scan5 = runRecent([el('nav', {}, [entry5])], H.recentScanScript());
    const loc5 = await runRecent([el('nav', {}, [entry5])], H.recentClickScript(0));
    ok('v69 click fallback locates centre for real input',
      scan5.links.length === 1 && scan5.links[0].href === null
      && loc5.found && loc5.x === 110 && loc5.y === 30 && !loc5.domClicked,
      JSON.stringify(loc5));
    let domClicked5 = false;
    const hiddenEntry = el('button', {}, [], 'Hidden recent title');
    hiddenEntry.click = () => { domClicked5 = true; };
    const loc5b = await runRecent([el('nav', {}, [hiddenEntry])], H.recentClickScript(0));
    ok('v69 hidden entry DOM-click fallback', loc5b.domClicked && domClicked5);
    // (6) diag allowlist + canary: no text/names/URLs/thread ids
    const st69 = new HistoryStore();
    const snap69 = st69.update('muse-69', {
      strategy: 'none', counts: {}, messages: [], path: '/', threadKey: 'main',
      connected: false, reason: 'history-not-loaded', hasComposer: true, hasChatContainer: true,
      recentGuard: 'home-new-chat',
      recentAttempt: { links: 3, method: 'sidebar+nav', href: 'https://muse.ai/chat/secretThread123', label: 'Canary Person' },
      recentResult: { result: 'navigated', finalPath: '/chat/secretThread123', text: 'Canary message' },
    });
    ok('v69 diag recentAttempt/recentResult counts-only, canary dropped',
      snap69.diag.recentAttempt.links === 3 && snap69.diag.recentAttempt.method === 'sidebar+nav'
      && snap69.diag.recentResult.result === 'navigated' && snap69.diag.recentResult.finalPath === '/chat'
      && !JSON.stringify(snap69.diag).includes('secretThread')
      && !JSON.stringify(snap69.diag).includes('Canary'), JSON.stringify(snap69.diag));
    const bad69 = H.normalizeRecentDiag({ links: 'Canary', method: 'Canary', result: 'Canary', finalPath: '/chat/secretThread123' });
    ok('v69 normalizeRecentDiag allowlists method/result/path',
      bad69.links === 0 && bad69.method === 'none' && bad69.result === 'error' && bad69.finalPath === '/chat');
    // preserved across a later extraction with no attempt
    const snap69b = st69.update('muse-69', {
      strategy: 'prose', counts: {}, path: '/chat', threadKey: 'abc123XYZ',
      connected: true, hasComposer: true, hasChatContainer: true,
      messages: [{ role: 'assistant', text: 'hello fixture 69' }],
    });
    ok('v69 diag attempt preserved after history loads',
      snap69b.diag.recentAttempt.method === 'sidebar+nav'
      && snap69b.diag.recentResult.result === 'navigated');
    // (7) main + companion wiring markers
    const main69 = require('fs').readFileSync(require('path').join(__dirname, '..', 'main.js'), 'utf8');
    const comp69 = require('fs').readFileSync(require('path').join(__dirname, '..', 'companion.js'), 'utf8');
    ok('v69 main deep-scan/sidebar/nav/click wiring, shallow click gone',
      main69.includes('openRecentChat(id, view, norm, scoreOf, { foregroundHistory:')
      && main69.includes('recentScanScript()') && main69.includes('recentSidebarScript(true)')
      && main69.includes('validateRecentHref(l.href, museHomeUrl())')
      && main69.includes('view.webContents.loadURL(cand.href)')
      && main69.includes('recentClickScript(target.ord)')
      && main69.includes("sendInputEvent({ type: 'mouseDown'")
      && !main69.includes('a[href*="/chat/"], a[href*="/c/"]'));
    const page69 = (await req('/mirror')).text;
    const diagSeg69 = page69.slice(page69.indexOf('function diagHtml'), page69.indexOf('function renderControls'));
    ok('v69 Controls renders recentAttempt/recentResult counts-only',
      diagSeg69.includes('recentAttempt links=') && diagSeg69.includes('recentResult=')
      && diagSeg69.includes('finalPath=') && !diagSeg69.includes('href'));
    ok('v69 companion server allowlists recent diag',
      comp69.includes("'sidebar+click'")
      && comp69.includes("['navigated','still-home','no-links','error']"));
  }

  // v1.0.70 links=0 home: nav diag allowlist, hamburger/More/Activity
  // openers, validated route probes.
  {
    const H = require('../history');
    const runRecent = (rootChildren, script) => {
      const document = el('html', {}, [el('body', {}, rootChildren)]);
      const sandbox = { document, location: { pathname: '/', origin: 'https://muse.ai', href: 'https://muse.ai/' }, console, URL, setTimeout };
      vm.createContext(sandbox);
      return vm.runInContext(script, sandbox);
    };
    const vis = { 'data-rect': '10,210,10,50' };
    // bottom nav Chat/Feed/Ideas/Goals/Library/More + icon hamburger
    const navKids = ['Chat','Feed','Ideas','Goals','Library','More'].map((t,i)=>
      el('button', { 'data-rect': `${10+i*60},${60+i*60},700,740` }, [], t));
    const scan70 = runRecent([el('button',{'data-rect':'10,50,10,50'},[],''), ...navKids,
      el('button',{'data-rect':'10,210,100,140'},[],'Canary Person secret')], H.recentScanScript());
    ok('v70 nav diag counts + allowlisted labels only, canary dropped',
      scan70.links.length===0 && scan70.nav.buttons>=7
      && ['chat','feed','ideas','goals','library','more'].every(l=>scan70.nav.labels.includes(l))
      && !JSON.stringify(scan70.nav).includes('Canary'), JSON.stringify(scan70.nav));
    const ham = runRecent([el('button',{'data-rect':'10,50,10,50'},[],''), ...navKids], H.recentNavScript('hamburger', false));
    ok('v70 icon-only top-left hamburger located', ham.found && ham.x===30 && ham.y===30, JSON.stringify(ham));
    const more = runRecent(navKids, H.recentNavScript('more', false));
    ok('v70 bottom More located', more.found && more.label==='more', JSON.stringify(more));
    // More opens menu with Activity; activity opener finds it
    const root70 = el('div', {}, [...navKids]);
    const actScan = runRecent([root70, el('button',{'data-rect':'10,210,600,640'},[],'Activity'),
      el('button',{'data-rect':'10,210,650,690'},[],'Settings')], H.recentNavScript('activity', false));
    ok('v70 Activity entry located, Settings not chosen', actScan.found && actScan.label==='activity', JSON.stringify(actScan));
    ok('v70 route probes allowlisted same-origin only',
      H.validateRecentRoute('/chats','https://muse.ai/')==='https://muse.ai/chats'
      && H.validateRecentRoute('/history','https://muse.ai/')==='https://muse.ai/history'
      && H.validateRecentRoute('/settings','https://muse.ai/')===null
      && H.validateRecentRoute('https://evil.example/chats','https://muse.ai/')===null
      && H.RECENT_ROUTES.includes('/activity'));
    const st70 = new HistoryStore();
    const snap70 = st70.update('muse-70', { strategy:'none', counts:{}, messages:[], path:'/', threadKey:'main',
      connected:false, reason:'history-not-loaded', hasComposer:true, hasChatContainer:true, recentGuard:'home-new-chat',
      recentAttempt:{links:0,method:'route+nav',navButtons:9,navLabels:['chat','more','Canary Person'],routesTried:2,routeHit:'/chats'},
      recentResult:{result:'navigated',finalPath:'/chat'} });
    ok('v70 diag nav/routes counts-only canary dropped',
      snap70.diag.recentAttempt.navButtons===9 && snap70.diag.recentAttempt.routesTried===2
      && snap70.diag.recentAttempt.routeHit==='/chats'
      && JSON.stringify(snap70.diag.recentAttempt.navLabels)==='["chat","more"]'
      && !JSON.stringify(snap70.diag).includes('Canary'), JSON.stringify(snap70.diag.recentAttempt));
    const main70 = require('fs').readFileSync(require('path').join(__dirname,'..','main.js'),'utf8');
    const comp70 = require('fs').readFileSync(require('path').join(__dirname,'..','companion.js'),'utf8');
    ok('v70 main hamburger/more/activity/route wiring',
      (main70.includes("clickOpener('hamburger')") || main70.includes("clickAndExtract('hamburger')"))
      && (main70.includes("clickOpener('more')") || main70.includes("clickAndExtract('more')"))
      && (main70.includes("clickOpener('activity')") || main70.includes("tryOpener('activity')")) && main70.includes('RECENT_ROUTES')
      && main70.includes('validateRecentRoute(route, museHomeUrl())'));
    const page70 = (await req('/mirror')).text;
    const diagSeg70 = page70.slice(page70.indexOf('function diagHtml'), page70.indexOf('function renderControls'));
    ok('v70 Controls renders nav diag', diagSeg70.includes('navButtons=') && diagSeg70.includes('navLabels=') && diagSeg70.includes('routesTried='));
    ok('v70 companion allowlists nav labels/routes/methods',
      comp70.includes("'route+nav'") && comp70.includes("'/side-chats'") && comp70.includes("'hamburger'"));
  }

  // v1.0.71 navButtons0 links0 composer yes path=/: visibility filter
  // dropped every button in parked tile; scan-root + dom diag.
  {
    const H = require('../history');
    const run71 = (rootChildren, script) => {
      const body = el('body', {}, rootChildren);
      const document = el('html', {}, [body]);
      document.body = body; document.documentElement = document; document.readyState = 'complete';
      body.childNodes = body.children; document.childNodes = document.children;
      const sandbox = { document, location: { pathname: '/', hostname: 'muse.ai', origin: 'https://muse.ai', href: 'https://muse.ai/' }, console, URL, setTimeout };
      vm.createContext(sandbox);
      return vm.runInContext(script, sandbox);
    };
    // zero-rect buttons (parked/offscreen) + composer, no visible rects
    const kids71 = [el('button', {}, [], 'More'), el('button', {}, [], 'Chat'),
      el('a', { href: '/feed' }, [], 'Feed'), el('textarea', {}, [], ''),
      el('button', {}, [], 'Canary Person secret')];
    const scan71 = run71(kids71, H.recentScanScript());
    ok('v71 zero-rect nav buttons counted, visible=0, labels allowlisted',
      scan71.nav.buttons >= 4 && scan71.nav.visible === 0
      && scan71.nav.labels.includes('more') && scan71.nav.labels.includes('chat')
      && !JSON.stringify(scan71.nav).includes('Canary'), JSON.stringify(scan71.nav));
    ok('v71 dom diag counts + readyState + hostClass, no text',
      scan71.dom.domTotal >= 6 && scan71.dom.domButtons >= 3 && scan71.dom.domAnchors === 1
      && scan71.dom.domFrames === 0 && scan71.dom.bodyTextLen > 0
      && scan71.dom.readyState === 'complete' && scan71.dom.hostClass === 'muse'
      && !JSON.stringify(scan71.dom).includes('Canary'), JSON.stringify(scan71.dom));
    const more71 = run71(kids71, H.recentNavScript('more', false));
    ok('v71 More opener found despite zero rects', more71.found && more71.label === 'more' && !!more71.dom, JSON.stringify(more71));
    const st71 = new HistoryStore();
    const snap71 = st71.update('muse-71', { strategy:'none', counts:{}, messages:[], path:'/', threadKey:'main',
      connected:false, reason:'history-not-loaded', hasComposer:true, hasChatContainer:true, recentGuard:'home-new-chat',
      recentAttempt:{links:0,method:'none',navButtons:4,navLabels:['more','Canary Person'],routesTried:7,routeHit:null,
        navVisible:0,domTotal:123,domButtons:9,domAnchors:3,domFrames:1,domShadow:2,bodyTextLen:4567,readyState:'complete',hostClass:'muse'},
      recentResult:{result:'no-links',finalPath:'/'} });
    ok('v71 store diag dom counts-only canary dropped',
      snap71.diag.recentAttempt.domTotal===123 && snap71.diag.recentAttempt.bodyTextLen===4567
      && snap71.diag.recentAttempt.hostClass==='muse' && !JSON.stringify(snap71.diag).includes('Canary'),
      JSON.stringify(snap71.diag.recentAttempt));
    const main71 = require('fs').readFileSync(require('path').join(__dirname,'..','main.js'),'utf8');
    const comp71 = require('fs').readFileSync(require('path').join(__dirname,'..','companion.js'),'utf8');
    ok('v71 main+companion dom diag wiring/allowlists',
      main71.includes('domTotal=${opened.diag.domTotal}') && comp71.includes('domTotal=')
      && comp71.includes("'muse-sub'") && comp71.includes('bodyTextLen'));
    const page71 = (await req('/mirror')).text;
    const diagSeg71 = page71.slice(page71.indexOf('function diagHtml'), page71.indexOf('function renderControls'));
    ok('v71 Controls renders dom diag', diagSeg71.includes('domTotal=') && diagSeg71.includes('hostClass=') && diagSeg71.includes('readyState='));
  }

  // v1.0.72 bodyText 90677 dom405 nav labels present links0:
  // Search/Chat/More click order, new-chat != chat, div candidates,
  // body-text long segments, clickLog diag.
  {
    const H = require('../history');
    const run72 = (rootChildren, script) => {
      const body = el('body', {}, rootChildren);
      const document = el('html', {}, [body]);
      document.body = body; document.documentElement = document; document.readyState = 'complete';
      body.childNodes = body.children; document.childNodes = document.children;
      const sandbox = { document, location: { pathname: '/', hostname: 'muse.ai', origin: 'https://muse.ai', href: 'https://muse.ai/' }, console, URL, setTimeout };
      vm.createContext(sandbox);
      return vm.runInContext(script, sandbox);
    };
    const kids72 = [el('button', {}, [], 'New chat'), el('button', {}, [], 'Search'),
      el('button', {}, [], 'Chat'), el('button', {}, [], 'More')];
    const chat72 = run72(kids72, H.recentNavScript('chat', false));
    ok('v72 chat opener is Chat not New chat', chat72.found && chat72.label === 'chat', JSON.stringify(chat72));
    const search72 = run72(kids72, H.recentNavScript('search', false));
    ok('v72 search opener found', search72.found && search72.label === 'search', JSON.stringify(search72));
    // search overlay with div entries (tabindex) + uuid href anchor
    const overlay72 = el('div', { role: 'dialog', class: 'search-overlay' }, [
      el('div', { tabindex: '0' }, [], 'Recent conversation title one'),
      el('a', { href: '/abc123def456ghi789' }, [], 'Older chat'),
    ]);
    const scan72 = run72([...kids72, overlay72], H.recentScanScript());
    ok('v72 div/uuid candidates found in search overlay', scan72.links.length >= 2, JSON.stringify(scan72.links));
    ok('v72 uuid href validated host-side', !!H.validateRecentHref('https://muse.ai/abc123def456ghi789', 'https://muse.ai/')
      && !H.validateRecentHref('https://evil.example/abc123def456ghi789', 'https://muse.ai/'));
    // v1.0.74 URGENT: body-text fallback REMOVED (script leak),
    // stored script junk purged, script/style excluded, search
    // overlay counts-only diag.
    ok('v74 body-text fallback gone', !H.bodyTextMessages && !H.bodyTextScript && !H.bodyTextSegments);
    ok('v74 overlay counts-only', scan72.overlay && scan72.overlay.containers >= 1
      && scan72.overlay.items >= 1 && scan72.overlay.links >= 1
      && !JSON.stringify(scan72.overlay).includes('Recent'), JSON.stringify(scan72.overlay));
    const scriptJunk = 'self.__next_f.push([1,"' + 'x'.repeat(400) + '"]);' + 'function a(){var b=1;return b;}'.repeat(20);
    const cssJunk = '.foo-bar{display:flex;color:red}.baz-qux{margin:0;padding:1px}.a-b{font-size:14px}';
    ok('v74 script/css junk detected', H.isScriptLikeText(scriptJunk) && H.isScriptLikeText(cssJunk)
      && !H.isScriptLikeText('Here is a normal assistant answer with a few words and a semicolon; it explains things clearly for the owner in plain language.'));
    const st74 = new HistoryStore();
    st74.restoreHistory({ 'muse-74': { threadKey: 'main', messages: [
      { role: 'assistant', text: scriptJunk }, { role: 'assistant', text: cssJunk },
      { role: 'user', text: 'real question' }, { role: 'assistant', text: 'real answer text here' } ] } });
    ok('v74 restore purges stored script messages',
      st74.thread('muse-74').messages.length === 2
      && !JSON.stringify(st74.thread('muse-74')).includes('__next_f')
      && !JSON.stringify(st74.serializeHistory()).includes('__next_f'),
      JSON.stringify(st74.thread('muse-74').messages.map(m => m.text.slice(0, 20))));
    const norm74 = H.normalizeExtraction({ strategy: 'text-blocks', counts: {}, path: '/', threadKey: 'main',
      hasComposer: true, hasChatContainer: true, hasMain: true,
      messages: [{ role: 'assistant', text: scriptJunk }, { role: 'assistant', text: 'clean assistant reply' }] });
    ok('v74 normalize drops script junk', norm74.messages.length === 1 && norm74.messages[0].text === 'clean assistant reply');
    // extractor excludes script/style descendants
    const chat74 = el('main', {}, [el('div', { 'data-role': 'assistant', class: 'message' }, [
      el('p', {}, [], 'Visible assistant words for the owner today'),
      el('script', {}, [], scriptJunk), el('style', {}, [], cssJunk)])]);
    const ext74 = run72([chat74], H.extractorScript());
    ok('v74 extractor excludes script/style text',
      !JSON.stringify(ext74).includes('__next_f') && !JSON.stringify(ext74).includes('display:flex'),
      JSON.stringify(ext74).slice(0, 300));
    const st72 = new HistoryStore();
    const snap72 = st72.update('muse-72', { strategy:'text-blocks', counts:{}, messages:[{role:'assistant',text:'clean reply'}], path:'/', threadKey:'main',
      connected:true, reason:null, hasComposer:true, hasChatContainer:true, recentGuard:'home-new-chat',
      recentAttempt:{links:0,method:'body-text',navButtons:9,navLabels:['search','chat','more'],routesTried:7,routeHit:null,
        navVisible:9,domTotal:405,domButtons:20,domAnchors:2,domFrames:0,domShadow:0,bodyTextLen:90677,readyState:'complete',hostClass:'muse',
        clickLog:['search:found','search:clicked','search:links0','search:ov3','body:segs3','Canary Person'],
        searchOverlay:{containers:1,inputs:1,options:2,links:3,buttons:4,items:5,visible:6,canary:'Canary Person'}},
      recentResult:{result:'no-links',finalPath:'/'} });
    ok('v74 store overlay counts-only, body-text method dropped, canary dropped',
      snap72.diag.recentAttempt.method==='none' && snap72.diag.recentAttempt.searchOverlay.items===5
      && snap72.diag.recentAttempt.clickLog.includes('search:ov3')
      && !snap72.diag.recentAttempt.clickLog.some(v=>v.startsWith('body:'))
      && !JSON.stringify(snap72.diag).includes('Canary'), JSON.stringify(snap72.diag.recentAttempt));
    const main72 = require('fs').readFileSync(require('path').join(__dirname,'..','main.js'),'utf8');
    const comp72 = require('fs').readFileSync(require('path').join(__dirname,'..','companion.js'),'utf8');
    const hist72 = require('fs').readFileSync(require('path').join(__dirname,'..','history.js'),'utf8');
    ok('v74 main/companion/history: no body fallback, overlay wiring',
      main72.includes("tryOpener('search')") && !main72.includes('bodyTextMessages')
      && !comp72.includes("'body-text'") && !comp72.includes('bodySegs=')
      && comp72.includes('searchOverlay') && hist72.includes('overlayDiag')
      && !hist72.includes('bodyTextScript'));
    const page72 = (await req('/mirror')).text;
    const diagSeg72 = page72.slice(page72.indexOf('function diagHtml'), page72.indexOf('function renderControls'));
    ok('v74 Controls renders clicks/overlay, no bodySegs', diagSeg72.includes('clicks=') && diagSeg72.includes('overlay=') && !diagSeg72.includes('bodySegs='));
    // v1.0.75: clear stale preview, parked-view activation, keyboard
    // shortcuts, longer waits, clamped click coordinates.
    const st75 = new HistoryStore();
    st75.update('muse-75', { strategy:'text-blocks', counts:{}, path:'/', threadKey:'main', connected:true, reason:null,
      messages:[{role:'assistant',text:'real latest answer'}] });
    const e75 = st75._entry('muse-75');
    e75.preview = 'self.__next_f.push([1,"junk"]);function a(){var b=1;}'; e75.previewAt = 123; // stale truncated script preview
    const snap75 = st75.snapshot('muse-75');
    ok('v75 stale script preview cleared/re-derived', snap75.preview === 'real latest answer' && !JSON.stringify(snap75).includes('__next_f'), JSON.stringify(snap75.preview));
    const st75b = new HistoryStore();
    st75b.update('muse-75b', { strategy:'none', counts:{}, path:'/', threadKey:'main', connected:true, reason:null, messages:[] });
    const e75b = st75b._entry('muse-75b'); e75b.everConnected = true;
    e75b.preview = 'stale preview with no messages'; e75b.previewAt = 99;
    ok('v75 preview with no messages cleared', st75b.snapshot('muse-75b').preview === null
      && st75b.snapshot('muse-75b').previewAt === null);
    ok('v75 activateScript exported, booleans only', typeof H.activateScript === 'function'
      && H.activateScript().includes('visibilityState') && H.activateScript().includes('requestAnimationFrame'));
    const diag75 = H.normalizeRecentDiag({ links:0, method:'key+click', result:'no-links', finalPath:'/',
      clickLog:['activate:ok','body:93','search:clicked','search:dom','search:ov0','key:ctrlk','key:links0','key:ov0','Canary Person','key:evil'] });
    ok('v75 diag key/activate tokens allowlisted, canary dropped', diag75.method === 'key+click'
      && diag75.clickLog.includes('activate:ok') && diag75.clickLog.includes('key:ctrlk')
      && diag75.clickLog.includes('body:93') && !JSON.stringify(diag75).includes('Canary')
      && !diag75.clickLog.includes('key:evil'), JSON.stringify(diag75.clickLog));
    const main75 = require('fs').readFileSync(require('path').join(__dirname,'..','main.js'),'utf8');
    const comp75 = require('fs').readFileSync(require('path').join(__dirname,'..','companion.js'),'utf8');
    ok('v75 main activation/focus/keyboard/wait/coords wiring',
      main75.includes('activateParkedView') && main75.includes('setFocusEmulationEnabled')
      && main75.includes('setWebLifecycleState') && main75.includes('HIDDEN_OFFSCREEN_BOUNDS')
      && main75.includes("'ctrlk'") && main75.includes('ctrlshiftk')
      && main75.includes('await sleep(2200)') && main75.includes('bw - 2')
      && comp75.includes('key+nav') && comp75.includes('activate|key'));
  }
  srv.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
