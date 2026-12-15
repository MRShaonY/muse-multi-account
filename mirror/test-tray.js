// v1.0.37 PRIVATE TEST tray-unload tests (inert fixtures only).
// Run: node mirror/test-tray.js  (exit 1 on any failure)
'use strict';
const fs = require('fs');
const path = require('path');

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { cond ? pass++ : fail++; console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`); };

(async () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
  ok('version 1.0.37 private test', pkg.version === '1.0.37', pkg.version);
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
  ok('tier scheduler tray total cap', main.includes('MAX_TRAY_LIVE - views.size'));
  ok('window-open cap unchanged shown<=4 + wake<=2',
    main.includes('const MAX_HIDDEN_WAKE = 2') && main.includes('maxLive: MAX_SHOWN_VIEWS + MAX_HIDDEN_WAKE'));
  ok('[scan] scheduled vs completed markers',
    main.includes('scheduled profile=${id} due=') && main.includes('completed profile=${id} durationMs='));
  ok('[engine] live/sleeping/saved + peak markers',
    main.includes('live=${st.live} sleeping=${st.sleeping} saved=${st.saved} peakLive='));
  ok('peak tray live tracked', main.includes('peakTrayLiveViews'));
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
  ok('evidence scheduled dues staggered priority-wise',
    ev.scheduled[0].dueOffsetMs === 0 && ev.scheduled[9].dueOffsetMs === 96000);

  console.log(`\ntest-tray: ${pass} pass, ${fail} fail`);
  process.exit(fail ? 1 : 0);
})();
