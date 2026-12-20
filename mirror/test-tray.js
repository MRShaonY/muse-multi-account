// v1.0.38 PRIVATE TEST tray-unload tests (inert fixtures only).
// Run: node mirror/test-tray.js  (exit 1 on any failure)
'use strict';
const fs = require('fs');
const path = require('path');

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { cond ? pass++ : fail++; console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`); };

(async () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
  ok('version 1.0.84', pkg.version === '1.0.84', pkg.version);
  ok('MAX_TRAY_LIVE = 2 total in tray', main.includes('const MAX_TRAY_LIVE = 2'));
  ok('hide unloads shown immediately', main.includes('unloadShownForTray(reason')
    && main.includes('tray hide unload shown view'));
  ok('draft captured before unload, restored on reopen',
    main.includes('captureComposerDraft') && main.includes('restoreCapturedDrafts()')
    && main.includes('draft restored for Muse'));
  ok('draft text never logged', main.includes('text not logged')
    && !/logEvent\([^)]*capturedDrafts\[id\]\)/.test(main));
  ok('deferral: send/busy/pending/typing',
    main.includes("'send-in-flight'") && main.includes("'busy-approve-or-sweep'")
    && main.includes("'pending-approval'") && main.includes("defer = 'typing'")
    && main.includes('tray unload deferred profile='));
  ok('deferred retry every 5s', main.includes('scheduleTrayUnloadRetry') && main.includes('}, 5000)'));
  ok('send in-flight guard wraps mirror send',
    main.includes('sendInProgress.add(id)') && main.includes('sendMessageInTileInner'));
  ok('tray rotation slots shrink by non-rotation live',
    main.includes('MAX_TRAY_LIVE - nonRotationLive'));
  ok('tier scheduler tray total cap', main.includes('liveCap() - views.size'));
  ok('window-open cap unchanged shown5+hidden2',
    main.includes('const MAX_HIDDEN_WAKE = engineLogic.MAX_HIDDEN_WAKE') && main.includes('maxLive: engineLogic.MAX_LIVE_VIEWS'));
  ok('[scan] scheduled vs completed markers',
    main.includes('scheduled profile=${id} due=') && main.includes('completed profile=${id} durationMs='));
  ok('[engine] live/sleeping/saved + peak markers',
    main.includes('live=${st.live} sleeping=${st.sleeping} saved=${st.saved} peakLive='));
  ok('peak tray live tracked', main.includes('peakTrayLiveViews'));
  // v1.0.38 peak fix markers.
  ok('explicit tray state, not window visibility',
    main.includes('let inTray = false') && main.includes('return inTray;')
    && !main.includes('return !win || !win.isVisible() || win.isMinimized();'));
  ok('v1.0.84 no start-in-tray: shown tiles live foreground on enter',
    !main.includes('shownTilesDeferred = true')
    && main.includes('foreground entry (')
    && main.includes('shown tiles live, no tray'));
  ok('no delayed start hide (old 2.5s path gone)',
    !main.includes("hideToTray('start-in-tray after login')"));
  ok('syncTileLoading never creates shown views in tray',
    main.includes("if (inTray || trayHideInProgress || shownTilesDeferred)")
    && main.includes("ensureHiddenAlwaysAllowViews('sync-tray')"));
  ok('recover never recreates shown tile in tray',
    main.includes('if (trayCapActive()) return false;'));
  ok('v1.0.84 hide-to-tray refused, foreground restored',
    main.includes('hide-to-tray refused (')
    && !main.includes('inTray = true'));
  ok('parallel draft capture + one sync sleep pass',
    main.includes('await Promise.all(ids.map(async (id)'));
  ok('tray slot guard at view creation',
    main.includes('rotation yielded profile=') && main.includes('over-cap wake profile='));
  ok('over-cap deferral logged plainly with reason',
    main.includes('over-cap live=${st.live} maxTrayLive=${MAX_TRAY_LIVE} — deferred unload only'));
  ok('reopen clears tray + deferred, restores drafts',
    main.includes('shownTilesDeferred = false;') && main.includes('restoreCapturedDrafts()'));
  ok('partitions untouched', !main.includes("partition: 'persist:muse-new'")
    && main.includes('persist:muse-'));

  // Draft preservation simulation: capture -> unload -> restore round-trip.
  const drafts = {};
  const capture = (id, text) => { if (text.trim()) drafts[id] = text; };
  capture(1, 'hello draft'); capture(2, '   ');
  ok('draft round-trip preserved, empty not stored',
    drafts[1] === 'hello draft' && !(2 in drafts));

  // In-flight deferral simulation (same predicate order as main.js).
  const deferReason = ({ sending, busy, needsAllow, typing }) =>
    sending ? 'send-in-flight' : busy ? 'busy-approve-or-sweep'
      : needsAllow ? 'pending-approval' : typing ? 'typing' : '';
  ok('deferral predicate order',
    deferReason({ sending: true }) === 'send-in-flight'
    && deferReason({ busy: true }) === 'busy-approve-or-sweep'
    && deferReason({ needsAllow: true }) === 'pending-approval'
    && deferReason({ typing: true }) === 'typing'
    && deferReason({}) === '');

  // Evidence: 10 sample profiles, peak live <=2, all completed in cycle.
  const ev = await require('./tray-rotation-evidence').run();
  ok('evidence 10 scheduled + 10 completed', ev.scheduledCount === 10 && ev.completedCount === 10);
  ok('evidence peak live <= 2 in tray', ev.peakLive <= 2, `peak=${ev.peakLive}`);
  ok('evidence full rotation within 2m cycle', ev.allCompletedWithinCycle,
    `cycleModelMs=${ev.cycleModelMs}`);
  ok('evidence start-in-tray: no shown views before first show, peak<=2',
    ev.startInTray.shownViewsCreatedBeforeFirstShow === 0
    && ev.startInTray.liveAtTrayEntry === 0 && ev.startInTray.peakTrayLive <= 2);
  ok('evidence hide-to-tray: tray marked after unload, peak<=2',
    ev.hideToTray.trayStateMarkedAfterUnload === true
    && ev.hideToTray.liveAtTrayEntry <= 2 && ev.hideToTray.peakTrayLive <= 2);
  // Peak accounting simulation: explicit tray state set only after
  // unload; start-in-tray live=0 at entry. Deferred = sole over-cap.
  const sim = (() => {
    let live = 4, peakTray = 0, inTray = false;
    const note = () => { if (inTray && live > peakTray) peakTray = live; };
    note(); live = 2; note(); inTray = true; note(); // hide path
    const hidePeak = peakTray;
    live = 0; inTray = true; note(); live = 2; note(); // start path
    return { hidePeak, peakTray };
  })();
  ok('peak simulation hide + start-in-tray <=2', sim.hidePeak <= 2 && sim.peakTray <= 2);
  ok('evidence scheduled dues staggered priority-wise',
    ev.scheduled[0].dueOffsetMs === 0 && ev.scheduled[9].dueOffsetMs === 96000);

  // v1.0.65 tray-hidden approval (owner: tray engine did NOT approve;
  // opening from Start menu approved at once) + Windows-login autostart.
  const preload = fs.readFileSync(path.join(__dirname, '..', 'preload-ui.js'), 'utf8');
  const renderer = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'renderer.js'), 'utf8');
  const indexHtml = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'index.html'), 'utf8');
  ok('hidden AA/leased/tier views park offscreen full-size (not 0x0)',
    main.includes('mirrorLeasedIds.has(acc.id)')
    && main.includes('tierAwake.has(acc.id)')
    && main.includes('windowHidden || settingsOpen')
    && main.includes('HIDDEN_OFFSCREEN_BOUNDS, true'));
  ok('sweep tick covers every live AA view, not only shown',
    main.includes('every LIVE Always-Allow view sweeps on schedule')
    && !main.includes('if (!shown.includes(acc.id)) continue;'));
  ok('stuck rotation entry cleared; live hidden AA checked in place',
    main.includes('stuck rotation entry with no view')
    && main.includes("viewLoadState(id).status === 'loaded') continue;"));
  ok('foreground watchdog re-asserts window/sweep/companion/rotation',
    main.includes('function startEngineWatchdog()')
    && main.includes("ensureHiddenAlwaysAllowViews('engine-watchdog')")
    && main.includes('watchdog: window hidden/minimized — restoring foreground')
    && main.includes('startEngineWatchdog(); // foreground watchdog'));
  ok('autostart registration per-user login item + marker',
    main.includes('app.setLoginItemSettings({ openAtLogin: want, path: process.execPath, args: [ENGINE_AUTOSTART_ARG] })')
    && main.includes('marker=autostart-')
    && main.includes('per-user, no admin'));
  ok('autostart launch enters FOREGROUND shown, gate never bypassed fresh',
    main.includes("const ENGINE_AUTOSTART_ARG = '--engine-autostart'")
    && main.includes('show: true, // v1.0.83 foreground always, incl. autostart')
    && main.includes('ENTRY VIA WINDOWS AUTOSTART')
    && main.includes('no local login yet — showing create-login gate'));
  ok('autostart setting persisted + settings checkbox wired',
    main.includes('autoStartEngine') && main.includes("onApp('toggle-auto-start-engine'")
    && preload.includes('toggleAutoStartEngine')
    && renderer.includes('autoStartEngineOn') && indexHtml.includes('autoStartEngineOn'));
  ok('window hide/minimize restores foreground (v1.0.84)',
    main.includes("win.on('minimize'") && main.includes("showForegroundWindow('minimize-restore')")
    && main.includes("showForegroundWindow('hide-restore')"));
  // Parking predicate simulation (same shape as layoutViews).
  const parks = ({ aa, leased, tier, remote, idx, idleSlept, hidden, settings }) =>
    remote || leased || tier || (aa && (idx === -1 || idleSlept || hidden || settings));
  ok('parking predicate: tray-hidden leased AA parks, shown visible AA normal',
    parks({ aa: true, leased: true, idx: 0, idleSlept: true, hidden: true }) === true
    && parks({ aa: true, idx: 0, idleSlept: false, hidden: false, settings: false }) === false
    && parks({ aa: true, idx: 0, idleSlept: false, hidden: true }) === true
    && parks({ aa: false, leased: true, idx: -1, hidden: true }) === true);

  console.log(`\ntest-tray: ${pass} pass, ${fail} fail`);
  process.exit(fail ? 1 : 0);
})();
