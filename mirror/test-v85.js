'use strict';
// v1.0.87 owner 2026-12-20: staggered SLOW startup (opens loading
// nothing, then one by one, most sleeping, no force, stable for
// 100), NO minimize (foreground always, no tray), built-in FREE
// approval agent inside the software (watches all, finds cards,
// approves Always-Allow-ON only, OFF never, no external AI cost).
// History + zip-first update + no-password reopen preserved.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const engine = require('../engine-logic');
const history = require('../history');
const updater = require('../updater');
const authEntry = require('../auth-entry');
let pass = 0, fail = 0;
async function t(n, f) { try { await f(); pass++; console.log('ok', n); } catch (e) { fail++; console.log('FAIL', n, e.message); } }
const src = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

(async () => {
  const main = src('main.js');
  const html = src('renderer/index.html');
  const renderer = src('renderer/renderer.js');

  await t('version 1.0.86 + android 1087', async () => {
    assert.strictEqual(require('../package.json').version, '1.0.88');
    assert.ok(src('package.json').includes('Muse Multi v1.0.88'));
    assert.ok(src('android/app/build.gradle').includes('versionCode 1088'));
    assert.ok(src('android/app/build.gradle').includes("versionName '1.0.88'"));
  });

  await t('startup plan: nothing first, then one by one slowly', async () => {
    const plan = engine.startupPlan([1, 2, 3, 4, 5]);
    assert.strictEqual(plan.length, 5);
    assert.ok(plan[0].delayMs >= 5000, 'quiet period: loads nothing at open');
    for (let i = 1; i < plan.length; i++) {
      assert.ok(plan[i].delayMs - plan[i - 1].delayMs >= 7000, 'slow gap');
    }
    // 100 saved accounts: plan is still only the shown <=5.
    const hundred = Array.from({ length: 100 }, (_, i) => i + 1);
    assert.strictEqual(engine.startupPlan(hundred.slice(0, 5)).length, 5);
    assert.strictEqual(engine.startupPlan(hundred).length, 5, 'capped at shown max');
    assert.deepStrictEqual(engine.startupPlan([2, 2, 3]).map(x => x.id), [2, 3]);
    assert.deepStrictEqual(engine.startupPlan([]), []);
  });

  await t('ramp next-action: one loading at a time, stuck never blocks', async () => {
    const base = { queue: [2, 3], nextAt: 1000, loadingCount: 0, lastLoadStartedAt: 0 };
    assert.strictEqual(engine.startupNextAction({ ...base, now: 500 }).action, 'wait',
      'quiet/gap: nothing loads yet');
    assert.deepStrictEqual(
      engine.startupNextAction({ ...base, now: 1000 }),
      { action: 'load', id: 2, reason: 'one-by-one' });
    assert.strictEqual(engine.startupNextAction(
      { ...base, now: 2000, loadingCount: 1, lastLoadStartedAt: 1000 }).action, 'wait',
      'previous still loading: next waits');
    assert.strictEqual(engine.startupNextAction(
      { ...base, now: 1000 + engine.STARTUP_LOAD_STUCK_MS, loadingCount: 1, lastLoadStartedAt: 1000 }).action,
      'load', 'stuck load stops blocking the queue');
    assert.strictEqual(engine.startupNextAction({ queue: [], now: 9999 }).action, 'done');
  });

  await t('main ramp wiring: no force at start, background deferred', async () => {
    assert.ok(main.includes('function startStartupRamp(enterReason)'));
    assert.ok(main.includes('loading nothing for'));
    assert.ok(main.includes('stay sleeping (hidden OFF never load'));
    assert.ok(main.includes('startStartupRamp(enterReason);'));
    // enterApp must not force-load / wake hidden / start agent directly
    const enter = main.slice(main.indexOf('function enterApp(enterReason)'),
      main.indexOf('function createWindow()'));
    assert.ok(!enter.includes("ensureHiddenAlwaysAllowViews('enter-app')"));
    assert.ok(!enter.includes('startApprovalSweepTimer();'));
    assert.ok(!enter.includes('startTierScheduler();'));
    // gates: sync queues only, hidden wake refused, starters deferred
    assert.ok(main.includes('if (startupRamp.active && !(opts && opts.explicit))'));
    assert.ok(main.includes('if (startupRamp.active) return;'));
    assert.ok((main.match(/deferred until ramp done/g) || []).length >= 4);
    assert.ok(main.includes('function finishStartupRamp()'));
    assert.ok(main.includes('startApprovalAgent()'));
    assert.ok(main.includes('startupSoftUntil = Date.now() + engineLogic.STARTUP_SOFT_MS'));
    assert.ok(main.includes('slots = Math.min(slots, 1)'), 'soft start 1 hidden wake');
    // explicit owner click still loads at once
    assert.ok(main.includes('syncTileLoading({ explicit: true }); // owner clicked'));
  });

  await t('no minimize: minimizable false + restore + foreground, no tray', async () => {
    assert.ok(main.includes('minimizable: false'));
    assert.ok(main.includes('win.setMinimizable(false)'));
    assert.ok(main.includes("win.on('minimize'") && main.includes("showForegroundWindow('minimize-restore')"));
    assert.ok(main.includes("backgroundColor: '#0b0e13'"), 'no white flash');
    assert.ok(!main.includes('new Tray('), 'no tray icon');
    assert.ok(!main.includes('win.hide()'), 'window never hidden');
    assert.ok(html.includes('cannot be minimized'));
  });

  await t('approval agent plan: ON only, OFF never, capped, paused=none', async () => {
    const rows = [
      { id: 1, alwaysAllow: false, live: true, loaded: true, needsAllow: true, dueAt: 0 },
      { id: 2, alwaysAllow: false, hidden: true, dueAt: 0 },
      { id: 3, alwaysAllow: true, live: true, loaded: true, needsAllow: true, dueAt: 99999 },
      { id: 4, alwaysAllow: true, live: true, loaded: true, dueAt: 0 },
      { id: 5, alwaysAllow: true, hidden: true, dueAt: 0 },
      { id: 6, alwaysAllow: true, hidden: true, dueAt: 0, busy: true },
      { id: 7, alwaysAllow: true, live: true, loaded: true, dueAt: 0, countdown: true },
      { id: 8, alwaysAllow: true, hidden: true, dueAt: 99999 },
    ];
    const plan = engine.approvalAgentPlan(rows, { now: 1000, maxConcurrent: 2 });
    assert.deepStrictEqual(plan, [
      { id: 3, action: 'approve-flagged' },
      { id: 4, action: 'probe-live' }, // v1.0.88 direct probe before sweep
    ], 'flagged first, cap 2, OFF/busy/countdown/not-due excluded');
    const plan2 = engine.approvalAgentPlan(rows, { now: 1000, maxConcurrent: 9 });
    assert.ok(plan2.some(x => x.id === 5 && x.action === 'wake-hidden'));
    assert.ok(!plan2.some(x => [1, 2, 6, 7, 8].includes(x.id)));
    assert.deepStrictEqual(engine.approvalAgentPlan(rows, { now: 1000, paused: true }), []);
    assert.deepStrictEqual(engine.approvalAgentPlan(rows, { now: 1000, runningCount: 2 }), [],
      'already running at cap: agent adds nothing');
    const noSweep = engine.approvalAgentPlan(rows,
      { now: 1000, maxConcurrent: 9, sweepEnabled: false });
    assert.ok(!noSweep.some(x => x.action === 'sweep-live'),
      'sweep toggle off stops navigating sweep; direct/rotation remain');
    assert.ok(noSweep.some(x => x.action === 'wake-hidden'));
    // 100 accounts, half ON: plan still capped, OFF never appears
    const hundred = Array.from({ length: 100 }, (_, i) => ({
      id: i + 1, alwaysAllow: i % 2 === 0, hidden: true, dueAt: 0,
    }));
    const p100 = engine.approvalAgentPlan(hundred, { now: 1000 });
    assert.strictEqual(p100.length, 2);
    assert.ok(p100.every(x => x.id % 2 === 1), 'only ON ids (odd here)');
  });

  await t('approval agent status: built-in, free, no external AI', async () => {
    const st = engine.approvalAgentStatus([
      { id: 1, alwaysAllow: true, live: true },
      { id: 2, alwaysAllow: true, live: false },
      { id: 3, alwaysAllow: false, live: false },
    ], {});
    assert.strictEqual(st.builtIn, true);
    assert.strictEqual(st.externalAi, false);
    assert.strictEqual(st.cost, 'free');
    assert.strictEqual(st.watching, 2);
    assert.strictEqual(st.sleepingOn, 1);
    assert.strictEqual(st.offNeverChecked, 1);
    assert.ok(main.includes('built-in approval agent ON (free, inside this app, no external AI)'));
    assert.ok(main.includes('approvalAgent: approvalAgentStatusPayload()'));
    assert.ok(html.includes('Built-in approval agent (free)'));
    assert.ok(html.includes('OFF accounts are never checked, woken or clicked'));
    assert.ok(renderer.includes('approvalAgentStatus'));
    // agent re-guards: sweep + wake are ON-only in main too
    assert.ok(main.includes('!alwaysAllow.has(id) || !views.has(id)) return false'));
  });

  await t('history extraction preserved (v84 foreground + rotation read)', async () => {
    const home = { path: '/', messages: [], messageBlocks: 0, hasComposer: true };
    assert.strictEqual(
      history.recentChatGuard(home, { tileVisible: true, foregroundHistory: true }).allow, true);
    assert.ok(main.includes("extractHistory(id, { wake: false, source: 'rotation', recentFallback: historyNeedsBackfill(id) })"));
    assert.ok(main.includes("foregroundHistory: source === 'thread'"));
  });

  await t('zip-first update preserved: Installer renamed, Setup zip real', async () => {
    const u = updater.assetUrls('1.0.88');
    assert.strictEqual(u.zipAsset.name, 'Muse-Multi-Setup-1.0.88.zip');
    assert.strictEqual(u.exeAsset.name, 'Muse-Multi-Installer-1.0.88.exe');
    assert.ok(!u.exeAsset.url.includes('Muse-Multi-Setup-1.0.88.exe'),
      'constructed Setup exe URL must 404 into the zip route');
  });

  await t('auto-login: 1.0.84->1.0.86 no password, same version asks', async () => {
    const d = authEntry.decideUpdateEntry({
      loggedIn: false, loginRecord: { id: 'owner', salt: 's', hash: 'h' },
      lastSeenVersion: '1.0.84', currentVersion: '1.0.88', justInstalled: false,
    });
    assert.strictEqual(d.enter, true, JSON.stringify(d));
    const same = authEntry.decideUpdateEntry({
      loggedIn: false, loginRecord: { id: 'owner', salt: 's', hash: 'h' },
      lastSeenVersion: '1.0.88', currentVersion: '1.0.88', justInstalled: false,
    });
    assert.strictEqual(same.enter, false);
  });

  await t('partitions/userData/auth untouched markers', async () => {
    assert.ok(main.includes('persist:muse-'));
    assert.ok(!main.includes("partition: 'persist:muse-new'"));
    const pkg = JSON.parse(src('package.json'));
    assert.ok(pkg.build.files.includes('engine-logic.js'));
    assert.ok(!pkg.build.files.some(f => /keystore|workflow|\.env/.test(f)));
  });

  console.log(`\nv85: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
