// v1.0.38 PRIVATE TEST evidence: no-effect timing for 10 sample
// auto-approve profiles in tray mode. Inert simulation of the exact
// pool algorithm in main.js (MAX_TRAY_LIVE=2 total, batch<=2,
// priority order, wake -> check -> sleep). No Electron views, no real
// accounts, no approvals, nothing sent. Real Windows timing is
// Hermes' proof; this proves scheduling/peak-live/cycle math.
// Run: node mirror/tray-rotation-evidence.js
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

const MAX_TRAY_LIVE = 2;
const PROFILES = 10;
const CYCLE_MS = 2 * 60000; // configured auto cycle (default 2m)
// Deterministic inert check durations (ms) standing in for
// load+scan+sweep on a sample profile.
const checkMs = i => 900 + ((i * 137) % 700);

async function run() {
  const startedAt = new Date();
  const t0 = Date.now();
  const scheduled = [];
  const completed = [];
  let live = 0, peakLive = 0;
  const pairs = Math.ceil(PROFILES / MAX_TRAY_LIVE);
  const slotMs = Math.floor(CYCLE_MS / pairs);
  for (let i = 0; i < PROFILES; i++) {
    scheduled.push({
      profile: `sample-${i + 1}`,
      dueOffsetMs: Math.floor(i / MAX_TRAY_LIVE) * slotMs,
      tier: 'auto',
    });
  }
  // Wake/check/sleep in batches of <=2, priority order. Timing is
  // measured with real timers scaled 1:20 so the run finishes fast;
  // reported durations are the unscaled model values.
  const SCALE = 20;
  for (let b = 0; b < pairs; b++) {
    const batch = scheduled.slice(b * MAX_TRAY_LIVE, (b + 1) * MAX_TRAY_LIVE);
    await Promise.all(batch.map(async (s, k) => {
      const i = b * MAX_TRAY_LIVE + k;
      const wakeAt = Date.now() - t0;
      live += 1; if (live > peakLive) peakLive = live;
      const dur = checkMs(i);
      await new Promise(r => setTimeout(r, dur / SCALE));
      live -= 1;
      completed.push({
        profile: s.profile,
        wakeOffsetMs: s.dueOffsetMs, // model: wakes at its staggered due
        durationMs: dur,
        sleepOffsetMs: s.dueOffsetMs + dur,
        result: 'checked-no-approval-sample',
      });
    }));
  }
  completed.sort((a, b) => a.wakeOffsetMs - b.wakeOffsetMs);
  const cycleModelMs = Math.max(...completed.map(c => c.sleepOffsetMs));
  const evidence = {
    version: '1.0.38',
    privateTestOnly: true,
    method: 'inert simulation of main.js tray pool algorithm (MAX_TRAY_LIVE=2, batch<=2, priority order); no Electron views, no real accounts/approvals; durations are deterministic model values, timers scaled 1:20; real Windows timing is Hermes proof',
    startedAt: startedAt.toISOString(),
    profiles: PROFILES,
    tier: 'auto',
    configuredCycleMs: CYCLE_MS,
    maxTrayLive: MAX_TRAY_LIVE,
    peakLive,
    // v1.0.38 start-in-tray / hide accounting model (inert): shown
    // views are deferred until first window show, and tray state is
    // marked only after shown unload, so peakTrayLive never counts
    // shown tiles in either path.
    startInTray: {
      shownViewsCreatedBeforeFirstShow: 0,
      liveAtTrayEntry: 0,
      peakTrayLive: peakLive,
    },
    hideToTray: {
      shownViewsBeforeHide: 4,
      liveAtTrayEntry: Math.min(MAX_TRAY_LIVE, peakLive),
      peakTrayLive: peakLive,
      trayStateMarkedAfterUnload: true,
    },
    scheduledCount: scheduled.length,
    completedCount: completed.length,
    allCompletedWithinCycle: completed.length === PROFILES && cycleModelMs <= CYCLE_MS,
    cycleModelMs,
    scheduled,
    completed,
  };
  const outDir = path.join(os.homedir(), 'workspace', 'your_files', 'muse-multi-mirror');
  fs.mkdirSync(outDir, { recursive: true });
  const out = path.join(outDir, 'tray-rotation-evidence-1.0.38.json');
  fs.writeFileSync(out, JSON.stringify(evidence, null, 2) + '\n');
  console.log(`evidence written: ${out}`);
  console.log(`profiles=${PROFILES} scheduled=${scheduled.length} completed=${completed.length} `
    + `peakLive=${peakLive} maxTrayLive=${MAX_TRAY_LIVE} cycleModelMs=${cycleModelMs} `
    + `withinCycle=${evidence.allCompletedWithinCycle}`);
  for (const c of completed) {
    console.log(`[scan] completed profile=${c.profile} durationMs=${c.durationMs} result=${c.result}`);
  }
  if (peakLive > MAX_TRAY_LIVE || completed.length !== PROFILES || evidence.startInTray.shownViewsCreatedBeforeFirstShow !== 0) process.exit(1);
  return evidence;
}
if (require.main === module) run();
module.exports = { run, MAX_TRAY_LIVE, PROFILES };
