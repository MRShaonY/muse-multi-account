// v1.0.46 login-gate entry tests (inert fixtures only, no real accounts).
// Run: node mirror/test-auth-entry.js  (exit 1 on any failure)
// Defect: manual install-over -> login gate -> "Cancel — keep using the
// app" was a silent no-op (renderer hid it pre-login, main handler was
// loggedIn-gated, no update-resume token on manual install).
'use strict';
const fs = require('fs');
const path = require('path');
const authEntry = require('../auth-entry');

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { cond ? pass++ : fail++; console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`); };

const rec = { id: 'qa@example.invalid', salt: 'aa'.repeat(16), hash: 'bb'.repeat(64), algo: 'scrypt' };
const CUR = '1.0.47';

// --- Cancel decisions
let d = authEntry.decideCancelEntry({ loggedIn: false, cloudRelogin: false, loginRecord: rec, lastSeenVersion: '1.0.45', currentVersion: CUR });
ok('cancel + existing login + version change enters', d.action === 'enter', d.reason);

d = authEntry.decideCancelEntry({ loggedIn: false, cloudRelogin: false, loginRecord: null, lastSeenVersion: '1.0.45', currentVersion: CUR });
ok('cancel fresh (no login record) explains, no entry', d.action === 'explain' && /Login is required/.test(d.message), d.message);

d = authEntry.decideCancelEntry({ loggedIn: false, cloudRelogin: false, loginRecord: rec, lastSeenVersion: CUR, currentVersion: CUR });
ok('cancel same-version normal launch: no entry, explains', d.action === 'explain' && /Login is required/.test(d.message), d.message);

d = authEntry.decideCancelEntry({ loggedIn: false, cloudRelogin: false, loginRecord: rec, lastSeenVersion: null, currentVersion: CUR });
ok('cancel with no last-seen version and no marker: no entry, explains', d.action === 'explain');

// --- v1.0.46 just-installed marker (Hermes: no cloud config, lastSeen null)
ok('marker: null lastSeen + existing login = just-installed',
  authEntry.decideJustInstalled({ lastSeenVersion: null, currentVersion: CUR, loginRecord: rec }) === true);
ok('marker: null lastSeen + fresh (no login) = no marker',
  authEntry.decideJustInstalled({ lastSeenVersion: null, currentVersion: CUR, loginRecord: null }) === false);
ok('marker: older lastSeen + existing login = just-installed',
  authEntry.decideJustInstalled({ lastSeenVersion: '1.0.45', currentVersion: CUR, loginRecord: rec }) === true);
ok('marker: same lastSeen = no marker (normal launch)',
  authEntry.decideJustInstalled({ lastSeenVersion: CUR, currentVersion: CUR, loginRecord: rec }) === false);
ok('marker: installer marker same-version does NOT count (v1.0.77 strictly newer)',
  authEntry.decideJustInstalled({ lastSeenVersion: CUR, currentVersion: CUR, loginRecord: rec, markerVersion: CUR }) === false);
ok('marker: installer marker strictly newer counts',
  authEntry.decideJustInstalled({ lastSeenVersion: '1.0.45', currentVersion: CUR, loginRecord: rec, markerVersion: CUR }) === true);
ok('marker: installer marker for other version ignored',
  authEntry.decideJustInstalled({ lastSeenVersion: CUR, currentVersion: CUR, loginRecord: rec, markerVersion: '1.0.45' }) === false);
d = authEntry.decideCancelEntry({ loggedIn: false, cloudRelogin: false, loginRecord: rec, lastSeenVersion: null, currentVersion: CUR, justInstalled: true });
ok('cancel null lastSeen + just-installed marker enters (no-config copy)', d.action === 'enter', d.reason);
d = authEntry.decideCancelEntry({ loggedIn: false, cloudRelogin: false, loginRecord: null, lastSeenVersion: null, currentVersion: CUR, justInstalled: true });
ok('cancel marker but fresh install: still no entry', d.action === 'explain');
const vs = authEntry.enteredVersionState(CUR);
ok('entered state writes lastSeen + clears marker',
  vs.lastSeenVersion === CUR && vs.justInstalledVersion === null);

d = authEntry.decideCancelEntry({ loggedIn: true, cloudRelogin: true, loginRecord: rec, lastSeenVersion: CUR, currentVersion: CUR });
ok('cancel cloud re-login overlay closes overlay (unchanged)', d.action === 'cloud-cancel');

d = authEntry.decideCancelEntry({ loggedIn: false, cloudRelogin: false, loginRecord: { id: 'x' }, lastSeenVersion: '1.0.45', currentVersion: CUR });
ok('cancel with malformed login record: no entry', d.action === 'explain');

// --- QA flag decisions
ok('qa flag env detected', authEntry.qaEnterRequested({ MUSE_MULTI_QA_ENTER: '1' }, []));
ok('qa flag arg detected', authEntry.qaEnterRequested({}, ['electron', '.', '--qa-enter']));
ok('qa flag off by default', !authEntry.qaEnterRequested({}, ['electron', '.'])
  && !authEntry.qaEnterRequested({ MUSE_MULTI_QA_ENTER: '0' }, []));

let q = authEntry.decideQaEntry({ qaRequested: true, loggedIn: false, loginRecord: rec });
ok('qa flag + existing login enters (any version)', q.enter === true, q.reason);

q = authEntry.decideQaEntry({ qaRequested: true, loggedIn: false, loginRecord: null });
ok('qa flag fresh install blocked, gate enforced + plain message', q.enter === false && /gate stays on/.test(q.message), q.message);

q = authEntry.decideQaEntry({ qaRequested: false, loggedIn: false, loginRecord: rec });
ok('no qa flag: normal launch still asks password', q.enter === false);

q = authEntry.decideQaEntry({ qaRequested: true, loggedIn: true, loginRecord: rec });
ok('qa flag after update-resume entry: no double enter', q.enter === false);

// --- gate enforced fresh / wiring markers in main + renderer
const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
const renderer = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'renderer.js'), 'utf8');
ok('main: cancel IPC not loggedIn-gated (root-cause fix)',
  main.includes("ipcMain.on('cloud-relogin-cancel', () => handleAuthCancel())")
  && !main.includes("onApp('cloud-relogin-cancel'"));
ok('main: entry uses existing local identity + enterApp (engine/AA restore)',
  main.includes('loginId = loginRecord.id')
  && main.includes('Always Allow restored for')
  && main.includes("enterWithExistingLocalLogin('manual install-over Cancel')"));
ok('main: QA flag wired at startup, fresh gate stays',
  main.includes('decideQaEntry') && fs.readFileSync(path.join(__dirname, '..', 'auth-entry.js'), 'utf8').includes('QA enter flag ignored')
  && main.includes("enterWithExistingLocalLogin('QA enter flag')"));
ok('main: installOverEntry exposed to renderer (boolean)',
  main.includes('installOverEntry: !loggedIn'));
ok('main: update-resume path unchanged',
  main.includes('consumeResumeToken()') && main.includes('tryResumeAfterUpdate(resumeMeta)'));
ok('renderer: Cancel visible on gate when login exists, hidden on create',
  renderer.includes("$('authCancel').classList.toggle('hidden', !(auth.loginExists && !create))"));
ok('renderer: install-over sub text explains Cancel',
  renderer.includes('Cancel to keep using the app with your existing login'));
ok('main: startup marker captured + persisted locally',
  main.includes('noteStartupVersion()') && main.includes('just-installed marker set')
  && main.includes('decideJustInstalled'));
ok('main: entry writes lastSeenVersion locally, clears marker',
  main.includes('enteredVersionState(app.getVersion())')
  && main.includes('written locally on entry'));
ok('main: cancel decision receives justInstalled marker',
  main.includes('justInstalled: justInstalledActive()'));
ok('partitions untouched marker', !main.includes("partition: 'persist:muse-new'"));

ok('v1.0.58: second-instance argv --qa-enter enters (packaged relaunch)',
  main.includes("app.on('second-instance', (_event, argv)")
  && main.includes("enterWithExistingLocalLogin('QA enter flag (second launch)')")
  && authEntry.qaEnterRequested({}, ['C:\\Muse Multi.exe', '--qa-enter']));
ok('v1.0.58: QA decision logged + companion watchdog',
  main.includes('QA enter requested:') && main.includes('companionWatchdog'));
console.log(`\nauth-entry: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
