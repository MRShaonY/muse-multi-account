'use strict';
// v1.0.77 second cross-test round regression suite. Inert fixtures
// only: mock host actions, temp dirs, no real accounts/passwords.
// Run: node mirror/test-v77.js
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const engine = require('../engine-logic');
const updater = require('../updater');
const ui = require('../ui-update');
const authEntry = require('../auth-entry');
const history = require('../history');
const { start } = require('../companion');
let pass = 0, fail = 0;
async function t(n, f) { try { await f(); pass++; console.log('ok', n); } catch (e) { fail++; console.log('FAIL', n, e.message); } }
const src = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const main = src('main.js');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'mm77-'));

function makeActions(over = {}) {
  const accounts = over.accounts || [
    { id: 1, name: 'One', color: '#7c5cff', historyConnected: true },
    { id: 2, name: 'Two', color: '#0ea5e9', historyConnected: true },
  ];
  return {
    userId: 'owner', accounts,
    getState: () => ({ accounts, alwaysAllow: [], needsAllow: [],
      priorityOrder: accounts.map(a => a.id),
      engine: { live: 0, sleeping: accounts.length, saved: accounts.length } }),
    refreshState: async () => {},
    verifyLoginPassword: pw => pw === 'owner-pw',
    openAccount: async () => true, closeAccount: async () => true,
    thread: async () => ({ historyConnected: true, messages: [] }),
    message: async () => ({ ok: true, sent: true, filled: true }),
    comment: async () => ({ ok: true, filled: true }),
    allow: async () => true,
    alwaysAllow: () => {}, alwaysAllowAll: () => ({ changed: 2, total: 2 }),
    ...over.extra,
  };
}
async function boot(actions, opts = {}) {
  const srv = start(0, 'tok', actions, '1.0.77', opts);
  await new Promise(r => srv.on('listening', r));
  return { srv, base: 'http://127.0.0.1:' + srv.address().port };
}
async function login(base) {
  const r = await fetch(base + '/api/mirror/login', { method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ password: 'owner-pw' }) });
  return (await r.json()).sessionToken;
}
const hdr = tok => ({ authorization: 'Bearer ' + tok, 'content-type': 'application/json' });
async function post(base, p, tok, body) {
  const r = await fetch(base + p, { method: 'POST', headers: hdr(tok), body: JSON.stringify(body || {}) });
  let j = {}; try { j = await r.json(); } catch {}
  return { status: r.status, body: j };
}

(async () => {
  await t('version 1.0.86 + android 1087 + engine-logic packaged', async () => {
    assert.strictEqual(require('../package.json').version, '1.0.88');
    assert.ok(src('package.json').includes('Muse Multi v1.0.88'));
    assert.ok(src('package.json').includes('"engine-logic.js"'));
    assert.ok(src('android/app/build.gradle').includes('versionCode 1088'));
    assert.ok(src('android/app/build.gradle').includes("versionName '1.0.88'"));
  });

  // 1 tier starvation + measured cycle
  await t('1 overdue >2x active/low sorted, auto/live excluded', async () => {
    const now = 100000000;
    const rows = [
      { id: 1, tier: 'low', lastSyncAt: now - 3 * 3600000, intervalMs: 3600000, hidden: true, live: false },
      { id: 2, tier: 'active', lastSyncAt: now - 11 * 60000, intervalMs: 300000, hidden: true, live: false },
      { id: 3, tier: 'auto', lastSyncAt: 1, intervalMs: 60000, hidden: true, live: false },
      { id: 4, tier: 'active', lastSyncAt: now - 9 * 60000, intervalMs: 300000, hidden: true, live: false },
      { id: 5, tier: 'low', lastSyncAt: 1, intervalMs: 3600000, hidden: true, live: true },
    ];
    const out = engine.overdueTierAccounts(rows, now, 2);
    assert.deepStrictEqual(out.map(r => r.id), [1, 2]); // 3x before 2.2x; 1.8x not overdue
    assert.ok(main.includes('rotation yields one'));
    assert.ok(main.includes('overdueTierRows(Date.now())'));
  });
  await t('1 measured cycle from wake starts, log uses measured', async () => {
    assert.strictEqual(engine.measuredCycleMs({ 1: [0, 120000, 240000] }), 120000);
    assert.strictEqual(engine.measuredCycleMs({ 1: [0] }), null);
    assert.ok(main.includes('measuredCycleLabel()'));
    assert.ok(!main.includes('full cycle about ${Math.round(autoCycleMs()'));
    assert.ok(main.includes('cycle not yet measured (configured'));
  });

  // 2 live cap coherence
  await t('2 cap numbers shown5+hidden2=7 tray2 everywhere', async () => {
    assert.strictEqual(engine.MAX_SHOWN_VIEWS, 5);
    assert.strictEqual(engine.MAX_HIDDEN_WAKE, 2);
    assert.strictEqual(engine.MAX_LIVE_VIEWS, 7);
    assert.strictEqual(engine.MAX_TRAY_LIVE, 2);
    assert.ok(!/shown<=4|1-4 tiles|shown tiles \(<=4/.test(main));
    assert.ok(main.includes('shown5+hidden2'));
    assert.ok(src('renderer/renderer.js').includes('e.maxLive || 7'));
  });
  await t('2 single admission: background defers, explicit yields+over-cap log', async () => {
    assert.deepStrictEqual(engine.admissionDecision({ live: 7, cap: 7, explicit: false }),
      { allowed: false, overCap: true, yieldRotation: false });
    assert.deepStrictEqual(engine.admissionDecision({ live: 7, cap: 7, explicit: true }),
      { allowed: true, overCap: true, yieldRotation: true });
    assert.strictEqual(engine.admissionDecision({ live: 1, cap: 2, explicit: false }).allowed, true);
    assert.ok(engine.isExplicitWakeReason('mirror open'));
    assert.ok(!engine.isExplicitWakeReason('rotation'));
    assert.ok(main.includes('function admissionFor(id, reason)'));
    assert.ok((main.match(/admissionFor\(/g) || []).length >= 3); // ensureView+ensureViewLoaded+def
    assert.ok(main.includes('over-cap wake profile='));
    assert.ok(main.includes('reason=${reason'));
    assert.ok(main.includes('yieldRotationSlot'));
  });

  // 3 perf
  await t('3 saveState debounce/coalesce + flush on quit/update', async () => {
    assert.ok(main.includes('saveStateDirty'));
    assert.ok(main.includes('function flushSaveState()'));
    assert.ok((main.match(/flushSaveState\(\)/g) || []).length >= 4);
    assert.ok(main.includes('}, 300);'));
  });
  await t('3 persisted history cap sane', async () => {
    const store = new history.HistoryStore();
    const msgs = Array.from({ length: 50 }, (_, i) => ({
      role: i % 2 ? 'assistant' : 'user', text: 'x'.repeat(4000) + i, at: i + 1 }));
    store.restoreHistory({ 'muse-1': { threadKey: 'main', messages: msgs } });
    // restore caps to persisted count; serialize caps text+total
    const saved = store.serializeHistory();
    assert.ok(saved['muse-1'].messages.length <= history.PERSIST_MAX_MESSAGES);
    assert.ok(saved['muse-1'].messages.every(m => m.text.length <= history.PERSIST_MAX_TEXT));
    assert.strictEqual(history.PERSIST_MAX_MESSAGES, 20);
    assert.strictEqual(history.PERSIST_MAX_TOTAL_CHARS, 600000);
  });
  await t('3 history timer gated 20s + extraction parallel cap 2', async () => {
    assert.ok(main.includes('new mirrorHistory.FetchThrottle(20000)'));
    assert.ok(main.includes('the 15s timer obeys the SAME 20s'));
    assert.ok(main.includes('extractRunning < 2'));
    assert.ok(main.includes('acquireExtractSlot'));
  });

  // 4 updater integrity
  await t('4 packaged env hooks ignored', async () => {
    assert.strictEqual(updater.isPackagedBuild({}, { electron: '32' }, '/app/resources/app.asar'), true);
    assert.strictEqual(updater.isPackagedBuild({}, {}, '/home/dev'), false);
    assert.ok(main.includes('function updateEnvHook(name) { return app.isPackaged ? undefined'));
    assert.ok(!/process\.env\.MUSE_MULTI_(UPDATE|RELAUNCH|INSTALLER)/.test(main));
    assert.ok(!/process\.env\.MUSE_MULTI_(UPDATE|INSTALLER)/.test(src('updater.js')));
    assert.ok(src('ui-update.js').includes('PACKAGED_BUILD\n  ? null'));
  });
  await t('4 HTTPS+expected host redirects, download cap', async () => {
    assert.strictEqual(updater.validateUpdateUrl('https://github.com/x', true), true);
    assert.strictEqual(updater.validateUpdateUrl('https://release-assets.githubusercontent.com/x', true), true);
    assert.strictEqual(updater.validateUpdateUrl('http://github.com/x', true), false);
    assert.strictEqual(updater.validateUpdateUrl('https://evil.example.com/x', true), false);
    assert.strictEqual(updater.validateUpdateUrl('http://127.0.0.1:9999/x', false), true);
    assert.strictEqual(updater.validateUpdateUrl('http://evil.example.com/x', false), false);
    assert.strictEqual(updater.MAX_DOWNLOAD_BYTES, 300 * 1024 * 1024);
    await assert.rejects(
      updater.downloadAsset({ url: 'https://github.com/x', size: updater.MAX_DOWNLOAD_BYTES + 1 },
        path.join(tmp(), 'x.bin')), /over .* byte cap/);
  });
  await t('4 staged paths under update-staging/v<version> + revalidate + fsync', async () => {
    const base = path.join(tmp(), 'update-staging');
    assert.strictEqual(updater.validateStagedPaths(base,
      { version: '1.0.77', kind: 'nsis', installerPath: path.join(base, 'v1.0.77', 'setup.exe') }), true);
    assert.strictEqual(updater.validateStagedPaths(base,
      { version: '1.0.77', kind: 'nsis', installerPath: '/tmp/evil.exe' }), false);
    assert.strictEqual(updater.validateStagedPaths(base,
      { version: '1.0.77', kind: 'zip', stagingRoot: path.join(base, 'v1.0.76', 'staging') }), false);
    assert.ok(main.includes('function revalidateStaged(staged)'));
    assert.ok((main.match(/revalidateStaged\(/g) || []).length >= 3); // restore+install+def
    assert.ok(main.includes('fsync before rename'));
    assert.ok(main.includes('function writeReadyJson(staged)'));
    // prepareFreshDirSync fallback stays under dir
    const dir = path.join(tmp(), 'v1.0.77');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'locked.txt'), 'x');
    const realRm = fs.rmSync;
    let fresh;
    try { fs.rmSync = () => {}; fresh = updater.prepareFreshDirSync(dir); }
    finally { fs.rmSync = realRm; }
    assert.ok(fresh === dir || fresh.startsWith(dir + path.sep), fresh); // contained in v<version>
  });

  // 5 UI bundle
  await t('5 per-file hashes verify stage/startup/rollback, old manifest ok', async () => {
    const dir = tmp();
    const files = ui.REQUIRED_FILES.map(name => ({ name, data: Buffer.from(name + ' content') }));
    for (const f of files) fs.writeFileSync(path.join(dir, f.name), f.data);
    const hashes = {};
    for (const f of files) hashes[f.name] = ui.sha256Hex(f.data);
    const manifest = { uiVersion: '1.0.77', minAppVersion: '1.0.77',
      sha256: 'a'.repeat(64), size: 100, files: hashes };
    fs.writeFileSync(path.join(dir, 'ui-manifest.json'), JSON.stringify(manifest));
    assert.ok(ui.validateBundleDir(dir, '1.0.77', '1.0.77'));
    fs.writeFileSync(path.join(dir, 'renderer.js'), 'tampered');
    assert.strictEqual(ui.validateBundleDir(dir, '1.0.77', '1.0.77'), null);
    // back-compat: no files field
    fs.writeFileSync(path.join(dir, 'renderer.js'), 'renderer.js content');
    const old = { ...manifest }; delete old.files;
    fs.writeFileSync(path.join(dir, 'ui-manifest.json'), JSON.stringify(old));
    assert.ok(ui.validateBundleDir(dir, '1.0.77', '1.0.77'));
    assert.throws(() => ui.parseManifest(JSON.stringify(
      { ...manifest, files: { 'evil.js': 'b'.repeat(64) } })), /missing|rejected/);
    assert.ok(src('scripts/make-ui-bundle.js').includes('files: fileHashes'));
  });
  await t('5 rename-aside staging fallback', async () => {
    const dir = path.join(tmp(), 'stage');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'a.txt'), 'x');
    assert.strictEqual(ui.removeTreeAside(dir), true);
    assert.ok(!fs.existsSync(dir));
    assert.ok(src('ui-update.js').includes('removeTreeAside(stageDir)'));
    assert.ok(src('ui-update.js').includes('removeTreeAside(destDir)'));
  });

  // 6 apply rollback + NSIS watchdog
  await t('6 apply rollback only replaced files (phase tracking)', async () => {
    const apply = src('updater-apply.js');
    assert.ok(apply.includes('copiedFiles'));
    assert.ok(apply.includes("let phase = 'backup'"));
    assert.ok(apply.includes('[...copiedFiles].reverse()'));
    assert.ok(!apply.includes('for (const { existed, rel } of replaced) {\n      const dest'));
  });
  await t('6 NSIS watchdog decision, one relaunch, no loop', async () => {
    assert.strictEqual(updater.watchdogDecision(
      { markerVersion: '1.0.77', targetVersion: '1.0.77', appProcessCount: 1 }), 'none');
    assert.strictEqual(updater.watchdogDecision(
      { markerVersion: '1.0.77', targetVersion: '1.0.77', appProcessCount: 0 }), 'relaunch-new');
    assert.strictEqual(updater.watchdogDecision(
      { markerVersion: '1.0.76', targetVersion: '1.0.77', appProcessCount: 0 }), 'relaunch-old');
    assert.ok(main.includes('spawnNsisInstallHelper')); // v1.0.79 cscript helper replaces exe watchdog (locked install folder)
    assert.ok(src('updater.js').includes('One-shot NSIS update watchdog'));
  });

  // 7 auth flags
  await t('7 just-installed consume/expiry72h/strictly-newer', async () => {
    const rec = { id: 'a@b.invalid', salt: 'aa'.repeat(16), hash: 'bb'.repeat(64) };
    assert.strictEqual(authEntry.JUST_INSTALLED_TTL_MS, 72 * 3600 * 1000);
    assert.strictEqual(authEntry.isStrictlyNewer('1.0.77', '1.0.76'), true);
    assert.strictEqual(authEntry.isStrictlyNewer('1.0.76', '1.0.77'), false);
    assert.strictEqual(authEntry.isStrictlyNewer('1.0.77', '1.0.77'), false);
    const now = Date.now();
    assert.strictEqual(authEntry.decideJustInstalled({ lastSeenVersion: '1.0.76',
      currentVersion: '1.0.77', loginRecord: rec, markerVersion: '1.0.77',
      markerAt: now - 73 * 3600 * 1000, now }), true); // version-change path still counts
    assert.strictEqual(authEntry.decideJustInstalled({ lastSeenVersion: '1.0.77',
      currentVersion: '1.0.77', loginRecord: rec, markerVersion: '1.0.77',
      markerAt: now, now }), false); // same version never
    assert.strictEqual(authEntry.markerFresh(now - 73 * 3600 * 1000, now), false);
    assert.ok(main.includes('CONSUMED on first read'));
    assert.ok(main.includes('fs.rmSync(markerPath, { force: true })'));
    assert.ok(main.includes('justInstalledActive()'));
  });
  await t('7 QA/autostart entry logged clearly, functionality kept', async () => {
    assert.ok(main.includes('ENTRY VIA QA FLAG'));
    assert.ok(main.includes('ENTRY VIA WINDOWS AUTOSTART'));
    assert.ok(main.includes("enterWithExistingLocalLogin('QA enter flag')"));
    assert.ok(main.includes("enterWithExistingLocalLogin('Windows login auto-start')"));
  });

  // 8 companion sessions
  await t('8 session cap 50 in-memory == persisted', async () => {
    const sessions = new Map();
    for (let i = 0; i < 60; i++) sessions.set('h' + i, { createdAt: i, expiresAt: Date.now() + 1e9 });
    engine.pruneSessions(sessions, Date.now(), engine.MAX_SESSIONS);
    assert.strictEqual(sessions.size, 50);
    assert.ok(!sessions.has('h0') && sessions.has('h59'));
    assert.strictEqual(engine.MAX_SESSIONS, 50);
    assert.ok(src('companion.js').includes('capSessions()'));
  });
  await t('8 dedupe scoped + recentResults per session + generation', async () => {
    let generation = 'gen-1';
    let execCount = 0;
    const actions = makeActions({ extra: {
      loginGeneration: () => generation,
      message: async () => { execCount++; return { ok: true, sent: true, filled: true }; },
    } });
    const { srv, base } = await boot(actions);
    try {
      const a = await login(base);
      const b = await login(base);
      const cmd = { id: 'cmd-12345678', type: 'message', accountId: 1, payload: { text: 'hi' } };
      assert.strictEqual((await post(base, '/api/mirror/command', a, cmd)).body.deduped, false);
      assert.strictEqual((await post(base, '/api/mirror/command', a, cmd)).body.deduped, true);
      // same id, other session -> executes again
      assert.strictEqual((await post(base, '/api/mirror/command', b, cmd)).body.deduped, false);
      // same id+session, other account -> executes
      assert.strictEqual((await post(base, '/api/mirror/command', a,
        { ...cmd, accountId: 2 })).body.deduped, false);
      assert.strictEqual(execCount, 3);
      // recentResults: a sees only its 2, b only its 1
      const stA = await (await fetch(base + '/api/mirror/state', { headers: hdr(a) })).json();
      const stB = await (await fetch(base + '/api/mirror/state', { headers: hdr(b) })).json();
      assert.strictEqual(stA.recentResults.length, 2);
      assert.strictEqual(stB.recentResults.length, 1);
      // password/identity change -> old sessions invalid
      generation = 'gen-2';
      const r = await fetch(base + '/api/mirror/state', { headers: hdr(a) });
      assert.strictEqual(r.status, 401);
      const c = await login(base); // new generation session works
      const r2 = await fetch(base + '/api/mirror/state', { headers: hdr(c) });
      assert.strictEqual(r2.status, 200);
    } finally { srv.close(); if (srv.closeAllConnections) srv.closeAllConnections(); }
  });

  // 9 Android (source + Java tests cover logic)
  await t('9 android exact pair + https hosts + caps wired', async () => {
    const java = src('android/app/src/main/java/com/exandata/musemulti/MainActivity.java');
    assert.ok(java.includes('isExactAssetPair'));
    assert.ok(java.includes('isAllowedUpdateUrl'));
    assert.ok(java.includes('MAX_TEXT_BYTES'));
    assert.ok(java.includes('MAX_APK_BYTES'));
    assert.ok(java.includes('openAllowed'));
    assert.ok(!java.includes('new URL(apkUrl).openConnection()'));
  });

  // 10 aaAll tier preservation
  await t('10 prevTier preserved ON->OFF, re-ON keeps original', async () => {
    const rows = [
      { id: 1, tier: 'low', alwaysAllow: false, prevTier: null },
      { id: 2, tier: 'active', alwaysAllow: true, prevTier: null },
      { id: 3, tier: 'auto', alwaysAllow: true, prevTier: null },
    ];
    const on = engine.planAllAutoApprove(rows, true);
    assert.deepStrictEqual(on.map(r => [r.tier, r.prevTier]),
      [['auto', 'low'], ['auto', 'active'], ['auto', null]]);
    const onAgain = engine.planAllAutoApprove(on, true);
    assert.strictEqual(onAgain[0].prevTier, 'low'); // not overwritten with auto
    const off = engine.planAllAutoApprove(on, false);
    assert.deepStrictEqual(off.map(r => [r.tier, r.alwaysAllow, r.prevTier]),
      [['low', false, null], ['active', false, null], ['active', false, null]]);
    assert.ok(main.includes('accountPrevTiers'));
    assert.ok(main.includes('previous tiers restored'));
  });
  await t('10 aaAll pending/disable + error surface in web UI', async () => {
    const comp = src('companion.js');
    assert.ok(comp.includes('aaAllPending'));
    assert.ok(comp.includes("el.disabled=true"));
    assert.ok(comp.includes('All Auto Approve failed'));
    assert.ok(comp.includes('confirmed by laptop'));
  });

  console.log(`\nv77: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
