'use strict';
// v1.0.82 AiSolution history fix suite.
// Audit: (1) lastGoodChatUrl poisoned by the home composer — only
// conversation-shaped or assistant-found URLs may be recorded, SPA
// in-page nav updates it, conversation URL preferred, persisted root
// migrated away. (2) openRecentChat re-extracts after every opener
// click/keyboard and stops when assistant/blocks appear — never
// route-probes or returns home once found. (3) Wider recent-chat
// candidates: cursor-pointer class/computed, listbox/dialog ancestry,
// first-line label with higher cap, href first pass before the 24 cap.
// Diag counts only. Inert fixtures only; no real accounts/text.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const history = require('../history');
const updater = require('../updater');
const authEntry = require('../auth-entry');
let pass = 0, fail = 0;
async function t(n, f) { try { await f(); pass++; console.log('ok', n); } catch (e) { fail++; console.log('FAIL', n, e.message); } }
const src = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

// ---- minimal fake DOM for recentScanScript ----
class El {
  constructor(tag, attrs = {}, children = [], text = '') {
    this.tagName = tag.toUpperCase(); this.attrs = attrs;
    this.children = children; this.ownText = text;
    children.forEach(c => { c.parent = this; });
    if (attrs.href) this.href = attrs.href;
  }
  get parentElement() { return this.parent || null; }
  get parentNode() { return this.parent || null; }
  get childNodes() { return this.children; }
  get offsetParent() { return this.parent || null; }
  getAttribute(n) { return n in this.attrs ? this.attrs[n] : null; }
  get textContent() { return this.ownText + this.children.map(c => c.textContent).join(' '); }
  get innerText() {
    const parts = [this.ownText, ...this.children.map(c => c.innerText)].filter(x => x);
    return parts.join('\n');
  }
  getBoundingClientRect() {
    const r = (this.attrs['data-rect'] || '0,200,0,40').split(',').map(Number);
    return { left: r[0], right: r[1], width: r[1] - r[0], top: r[2], bottom: r[3], height: r[3] - r[2] };
  }
  querySelectorAll(sel) {
    const out = [];
    const walk = e => e.children.forEach(c => { out.push(c); walk(c); });
    walk(this);
    return sel === '*' ? out : out.filter(e => e.tagName === sel.toUpperCase());
  }
  click() { this.clicked = true; }
  focus() {}
  scrollIntoView() {}
}
const el = (tag, attrs, children, text) => new El(tag, attrs, children, text);
function runScan(bodyChildren) {
  const body = el('body', {}, bodyChildren);
  const document = el('html', {}, [body]);
  document.body = body; document.documentElement = document;
  document.readyState = 'complete';
  const sandbox = {
    document,
    location: { hostname: 'muse.ai', origin: 'https://muse.ai', pathname: '/' },
    window: { innerWidth: 1000, innerHeight: 750 },
    getComputedStyle: e => ({ cursor: (e.attrs && e.attrs['data-cursor']) || 'auto' }),
    console, URL, Set,
  };
  sandbox.window.document = document;
  vm.createContext(sandbox);
  return vm.runInContext(history.recentScanScript(), sandbox);
}

(async () => {
  await t('version 1.0.83 + android 1083', async () => {
    assert.strictEqual(require('../package.json').version, '1.0.83');
    assert.ok(src('package.json').includes('Muse Multi v1.0.83'));
    assert.ok(src('android/app/build.gradle').includes('versionCode 1083'));
    assert.ok(src('android/app/build.gradle').includes("versionName '1.0.83'"));
  });
  await t('zip-first update path preserved: Installer exe renamed, Setup zip portable', async () => {
    const u = updater.assetUrls('1.0.82');
    assert.strictEqual(u.zipAsset.name, 'Muse-Multi-Setup-1.0.82.zip');
    assert.strictEqual(u.exeAsset.name, 'Muse-Multi-Installer-1.0.82.exe');
    assert.ok(!u.exeAsset.url.includes('Muse-Multi-Setup-1.0.82.exe'),
      'Setup exe URL must 404 into the zip route');
  });
  await t('auto-login gate: update landed 1.0.81->1.0.82 enters without password', async () => {
    const d = authEntry.decideUpdateEntry({
      loggedIn: false, loginRecord: { id: 'owner', salt: 's', hash: 'h' },
      lastSeenVersion: '1.0.81', currentVersion: '1.0.82', justInstalled: false,
    });
    assert.strictEqual(d.enter, true, JSON.stringify(d));
    const same = authEntry.decideUpdateEntry({
      loggedIn: false, loginRecord: { id: 'owner', salt: 's', hash: 'h' },
      lastSeenVersion: '1.0.82', currentVersion: '1.0.82', justInstalled: false,
    });
    assert.strictEqual(same.enter, false, 'same-version launch still asks');
  });
  await t('chat-url gate: home composer root rejected, conversation/assistant accepted', async () => {
    assert.strictEqual(history.shouldRecordChatUrl('https://muse.ai/', false), false);
    assert.strictEqual(history.shouldRecordChatUrl('https://muse.ai/', true), true,
      'assistant extracted at SPA root is a proven chat');
    assert.strictEqual(history.shouldRecordChatUrl('https://muse.ai/chat/abc12345', false), true);
    assert.strictEqual(history.shouldRecordChatUrl('https://muse.ai/?chatId=abc12345', false), true);
    assert.strictEqual(history.shouldRecordChatUrl('https://muse.ai/login', true), false);
    assert.strictEqual(history.shouldRecordChatUrl('https://muse.ai/settings', true), false);
    assert.strictEqual(history.shouldRecordChatUrl('not a url', true), false);
  });
  await t('pickChatReturnUrl prefers conversation over remembered root', async () => {
    assert.strictEqual(history.pickChatReturnUrl(
      'https://muse.ai/', 'https://muse.ai/chat/abc12345', 'https://muse.ai/'),
      'https://muse.ai/chat/abc12345');
    assert.strictEqual(history.pickChatReturnUrl(
      'https://muse.ai/chat/xyz98765', 'https://muse.ai/chat/abc12345', 'https://muse.ai/'),
      'https://muse.ai/chat/xyz98765');
    assert.strictEqual(history.pickChatReturnUrl(null, null, 'https://muse.ai/'), 'https://muse.ai/');
  });
  await t('migration drops persisted poisoned root, keeps conversation + muse', async () => {
    const m = history.migrateLastGoodUrls(
      { 1: 'https://muse.ai/', 2: 'https://muse.ai/chat/abc12345', 3: 'https://muse.ai/other' },
      { 1: 'https://muse.ai/' });
    assert.deepStrictEqual(m.chat, { 2: 'https://muse.ai/chat/abc12345' });
    assert.deepStrictEqual(m.muse, { 1: 'https://muse.ai/' });
    assert.strictEqual(m.dropped, 2);
  });
  await t('candidates: cursor-pointer div in listbox, long preview first-line label', async () => {
    const longPreview = 'preview words '.repeat(30); // joined label > 160
    const scan = runScan([
      el('div', { role: 'listbox' }, [
        el('div', { class: 'row cursor-pointer' }, [
          el('span', {}, [], 'Fixture chat title'),
          el('span', {}, [], longPreview),
        ]),
        el('div', { class: 'row' }, [el('span', {}, [], 'No cursor row title')]),
        el('div', { class: 'row cursor-pointer' }, [el('span', {}, [], 'Settings')]),
      ]),
    ]);
    assert.strictEqual(scan.links.length, 1, JSON.stringify(scan.links));
    assert.strictEqual(scan.links[0].href, null);
  });
  await t('candidates: computed cursor:pointer div in dialog ancestry', async () => {
    const scan = runScan([
      el('div', { role: 'dialog', 'aria-modal': 'true' }, [
        el('div', { class: 'row', 'data-cursor': 'pointer' }, [
          el('span', {}, [], 'Computed cursor chat'),
        ]),
        el('div', { class: 'row', 'data-cursor': 'default' }, [
          el('span', {}, [], 'Default cursor chat'),
        ]),
      ]),
    ]);
    assert.strictEqual(scan.links.length, 1, JSON.stringify(scan.links));
  });
  await t('candidates: href first pass beats 24 click-only rows before it', async () => {
    const rows = [];
    for (let i = 0; i < 30; i++) {
      rows.push(el('div', { class: 'row cursor-pointer' }, [
        el('span', {}, [], 'Click only chat number ' + i),
      ]));
    }
    rows.push(el('a', { href: 'https://muse.ai/chat/real12345' }, [], 'Real link chat'));
    const scan = runScan([el('div', { role: 'listbox' }, rows)]);
    assert.ok(scan.links.some(l => l.href && l.href.includes('/chat/real12345')),
      'href candidate must survive the cap: ' + JSON.stringify(scan.links));
    assert.strictEqual(scan.links[0].href.includes('/chat/real12345'), true,
      'href sorts before click-only');
  });
  await t('diag counts only: extract tokens allowlisted, canary text dropped', async () => {
    const d = history.normalizeRecentDiag({
      links: 1, method: 'chat+click', result: 'navigated', finalPath: '/chat',
      clickLog: ['chat:clicked', 'extract:assistant', 'extract:blocks',
        'extract:SECRET-CANARY-TEXT', 'chat:SECRET'],
    });
    assert.deepStrictEqual(d.clickLog, ['chat:clicked', 'extract:assistant', 'extract:blocks']);
    assert.ok(!JSON.stringify(d).includes('SECRET'));
  });
  await t('main wiring: gate, in-page nav, migration, re-extract/stop guards', async () => {
    const m = src('main.js');
    assert.ok(m.includes('shouldRecordChatUrl(raw,'), 'chat-url gate wired');
    assert.ok(m.includes("noteLastGoodChatUrl(acc.id, url, 'in-page navigation')"),
      'SPA nav updates chat url');
    assert.ok(m.includes('migrateLastGoodUrls(s.lastGoodUrls.chat'), 'persisted root migration');
    assert.ok(m.includes('pickChatReturnUrl(chat, muse, museHomeUrl())'), 'conversation preferred');
    assert.ok(m.includes('assistantFound: true'), 'assistant-found recording');
    assert.ok(m.includes('const foundConversation ='), 'found stop predicate');
    assert.ok((m.match(/readOnce\(\)/g) || []).length >= 8, 're-extract after openers/keyboard');
    assert.ok(m.includes("!links.length && !foundConversation() && !tileInFront()"),
      'route probes never run once found');
    assert.ok(m.includes('!links.length && !foundConversation()\n          && views.has(id)'),
      'home return never runs once found');
    assert.ok(m.includes("diag.method = via + '+click'"), 'found-via-opener method');
  });
  await t('history wiring: cursor/listbox/first-line/href-first in scan core', async () => {
    const h = src('history.js');
    assert.ok(h.includes('cursor-pointer') && h.includes('getComputedStyle'));
    assert.ok(h.includes("nr==='listbox'") && h.includes("nr==='dialog'"));
    assert.ok(h.includes('hrefOut') && h.includes('hrefOut.concat(clickOut)'));
    assert.ok(h.includes('lab.length > 300'));
  });
  console.log(`\nv82: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
