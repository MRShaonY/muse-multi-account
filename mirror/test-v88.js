'use strict';
// v1.0.88 MD 02 approval still pending live (Always Allow All ON).
// Root causes fixed: sweep that never ran earned a full interval,
// nav locks never expired, direct detection depended solely on the
// preload, sweep rows needed a marker word / <=160 chars, suppression
// + flagged-no-countdown could strand, history extraction starved
// the agent, and startup waited ramp+30s+stagger. Pure decisions +
// wiring markers.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const engine = require('../engine-logic');
const auth = require('../auth-entry');
const updater = require('../updater');
let pass = 0, fail = 0;
async function t(n, f) { try { await f(); pass++; console.log('ok', n); }
  catch (e) { fail++; console.log('FAIL', n, e.message); } }
const src = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

(async () => {
  const main = src('main.js');
  const preload = src('preload-allow.js');
  await t('version 1.0.88 + android 1088', async () => {
    assert.strictEqual(require('../package.json').version, '1.0.88');
    assert.ok(src('package.json').includes('Muse Multi v1.0.88'));
    assert.ok(src('android/app/build.gradle').includes('versionCode 1088'));
    assert.ok(src('android/app/build.gradle').includes("versionName '1.0.88'"));
  });
  await t('auto-entry no password 87->88, zip-first assets', async () => {
    const d = auth.decideUpdateEntry({ loggedIn: false,
      loginRecord: { id: 'owner', salt: 's', hash: 'h' },
      lastSeenVersion: '1.0.87', currentVersion: '1.0.88', justInstalled: false });
    assert.ok(d.enter, JSON.stringify(d));
    const u = updater.assetUrls('1.0.88');
    assert.strictEqual(u.zipAsset.name, 'Muse-Multi-Setup-1.0.88.zip');
    assert.strictEqual(u.exeAsset.name, 'Muse-Multi-Installer-1.0.88.exe');
    assert.ok(!u.exeAsset.url.includes('Muse-Multi-Setup-1.0.88.exe'));
  });
  await t('1. only completed sweep earns full interval', async () => {
    assert.strictEqual(engine.sweepRetryDelayMs('completed', 120000), 120000);
    assert.strictEqual(engine.sweepRetryDelayMs('skipped-lock', 120000), 15000);
    assert.strictEqual(engine.sweepRetryDelayMs('abort', 300000), 15000);
    assert.strictEqual(engine.sweepRetryDelayMs('pending', 120000), 60000);
    assert.strictEqual(engine.sweepRetryDelayMs('skipped', 10000), 10000);
    // tick no longer pre-sets a full interval before the sweep
    assert.ok(!main.includes("sweepNextAt[step.id] = now + sweepIntervalMs();"));
    assert.ok(main.includes("engineLogic.sweepRetryDelayMs('skipped', sweepIntervalMs())"));
    assert.ok(main.includes("return sweepCompleted && !pendingLeft ? 'completed'"));
    // hunt/weak cooldowns not consumed on no-op
    assert.ok(main.includes("outcome.startsWith('noop')"));
    assert.ok(main.includes('SWEEP_WEAK_COOLDOWN_MS - engineLogic.SWEEP_RETRY_MS'));
    assert.ok(main.includes('HUNT_STRONG_COOLDOWN_MS - engineLogic.SWEEP_RETRY_MS'));
  });
  await t('2. stale nav lock expires, token-safe', async () => {
    const now = 1000000;
    assert.strictEqual(engine.navLockStale({ owner: 'sweep', since: now - 179000 }, now), false);
    assert.strictEqual(engine.navLockStale({ owner: 'sweep', since: now - 181000 }, now), true);
    assert.strictEqual(engine.navLockStale(null, now), false);
    assert.ok(engine.NAV_LOCK_STALE_MS >= 180000);
    assert.ok(main.includes('function expireStaleNavLock(id, now)'));
    assert.ok(main.includes('stale ${cur.owner} navigation lock'));
    assert.ok(main.includes('navLocks.get(id) === token'));
    assert.ok(main.includes('navLocks.get(id) === navToken')); // sweep stops if expired
  });
  await t('3. direct probe + deep pageState + label variants', async () => {
    assert.ok(main.includes('async function probeLiveApproval(id, source)'));
    assert.ok(main.includes('probeInFlight'));
    assert.ok(main.includes('reviewPresent'));
    assert.ok(main.includes('deep card detection, consistent with preload/click'));
    assert.ok(main.includes('scanRoot(document)'));
    // labels: variants ok, long/mid-sentence never
    for (const ok of ['Allow', 'Allow once', 'Approve request', 'Always allow', 'Approve for this task']) {
      assert.strictEqual(engine.isApprovalLabel(ok), true, ok);
    }
    for (const bad of ['সব ১০টা approve, ১৭ ডিসেম্বর', 'Please approve this long document now please', 'Allow notifications from this site in settings']) {
      assert.strictEqual(engine.isApprovalLabel(bad), false, bad);
    }
    for (const ok of ['Review', 'Review request', 'Review approval', 'Review this request']) {
      assert.strictEqual(engine.isReviewLabel(ok), true, ok);
    }
    for (const bad of ['Review the quarterly report and send feedback', 'Reviews', 'Reviewing']) {
      assert.strictEqual(engine.isReviewLabel(bad), false, bad);
    }
    assert.ok(preload.includes('review request|review approval'));
    assert.ok(main.includes('hasApprovalContext(el)')); // lone Allow needs context
  });
  await t('3b. agent plan probe-live, OFF never, cap kept', async () => {
    const now = 500000;
    const rows = [
      { id: 1, alwaysAllow: true, live: true, loaded: true, hidden: false, busy: false, countdown: false, needsAllow: false, dueAt: now + 99999, probeDueAt: now - 1 },
      { id: 2, alwaysAllow: false, live: true, loaded: true, hidden: false, busy: false, countdown: false, needsAllow: true, dueAt: 0, probeDueAt: 0 },
      { id: 3, alwaysAllow: true, live: true, loaded: true, hidden: false, busy: false, countdown: false, needsAllow: false, dueAt: now - 1, probeDueAt: now + 99999 },
    ];
    const plan = engine.approvalAgentPlan(rows, { now, maxConcurrent: 2, runningCount: 0 });
    assert.deepStrictEqual(plan, [{ id: 1, action: 'probe-live' }, { id: 3, action: 'sweep-live' }]);
    assert.strictEqual(engine.approvalAgentPlan(rows, { now, maxConcurrent: 2, runningCount: 2 }).length, 0);
  });
  await t('4. plausible/badge rows, cap 320, card still required', async () => {
    assert.strictEqual(engine.plausiblePendingRow('Fix the monthly report', { verifiedPage: true }), true);
    assert.strictEqual(engine.plausiblePendingRow('Fix the monthly report', {}), false);
    assert.strictEqual(engine.plausiblePendingRow('Chat with MD', { unread: true, badge: true }), true);
    assert.strictEqual(engine.plausiblePendingRow('Settings', { verifiedPage: true }), false);
    assert.strictEqual(engine.plausiblePendingRow('Invite, new activity', { verifiedPage: true }), false);
    assert.strictEqual(engine.plausiblePendingRow('x'.repeat(321), { verifiedPage: true }), false);
    assert.strictEqual(engine.plausiblePendingRow('Needs approval: run task', {}), true);
    assert.ok(main.includes('t.length > 320'));
    assert.ok(main.includes('rowBadge'));
    assert.ok(main.includes('data-unread'));
    assert.ok(main.includes('counted.pagePending'));
    assert.ok(main.includes('requiring a card before approving'));
    assert.ok(main.includes("{ plausible: true, exclude: [...attempted] }"));
  });
  await t('5. suppression expiry + flagged re-dispatch + history yield', async () => {
    assert.ok(main.includes('click-ineffective suppression expired — re-probing'));
    assert.ok(main.includes('function dispatchFlaggedApproval(id, source)'));
    assert.ok(main.includes("dispatchFlaggedApproval(id, 're-detected')"));
    assert.ok(main.includes('approvalYield'));
    assert.ok(main.includes("if (source !== 'thread' && approvalYield())"));
    // plan: flagged + history-only busy still dispatched; sweep waits
    const now = 900000;
    const rows = [{ id: 7, alwaysAllow: true, live: true, loaded: true, hidden: false,
      busy: true, historyOnlyBusy: true, countdown: false, needsAllow: true,
      dueAt: now - 1, probeDueAt: now - 1 }];
    assert.deepStrictEqual(
      engine.approvalAgentPlan(rows, { now, maxConcurrent: 2, runningCount: 0 }),
      [{ id: 7, action: 'approve-flagged' }]);
    const rows2 = [{ ...rows[0], needsAllow: false }];
    assert.deepStrictEqual(
      engine.approvalAgentPlan(rows2, { now, maxConcurrent: 2, runningCount: 0 }),
      [{ id: 7, action: 'probe-live' }]); // probe preempts, sweep does not run
  });
  await t('6. startup: agent 5s after ramp, probe on load, sweep stagger sooner', async () => {
    assert.ok(main.includes('later(5000, () => startApprovalAgent());'));
    assert.ok(main.includes("probeLiveApproval(acc.id, 'tile-loaded')"));
    assert.ok(main.includes('8000 + i * 8000'));
    assert.ok(main.includes('probeNextAt[acc.id] = from + 2000 + i * 3000'));
    // slow ramp itself unchanged
    assert.ok(main.includes('STARTUP_GAP_MS') || src('engine-logic.js').includes('STARTUP_GAP_MS = 15000'));
  });
  console.log(`v88: ${pass} pass, ${fail} fail`);
  process.exit(fail ? 1 : 0);
})();
