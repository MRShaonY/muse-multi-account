// Muse Multi v1.0.46 — login-gate entry decisions (pure, inert-testable).
//
// Root cause fixed here (Hermes, manual install of v1.0.44 over v1.0.43):
// the login gate's "Cancel — keep using the app" link was a silent no-op
// after a MANUAL install-over. The renderer only showed it for the cloud
// re-login overlay (loggedIn && cloudRelogin) and the main-process handler
// was gated by loggedIn (onApp), so with no update-resume token the click
// changed nothing, the engine never started, and Always Allow read 0/0
// behind the gate. The owner had to type the password.
//
// Rules (standing gate rule unchanged otherwise):
// - Cancel enters ONLY for a manual install-over: a valid existing local
//   login record AND the version changed since the last run
//   (lastSeenVersion set and != current version). Entry uses the existing
//   local identity; saved state (Always Allow etc.) is already loaded.
// - Cancel with no login record (fresh install) or on a normal
//   same-version launch NEVER enters and NEVER silently no-ops: it
//   explains plainly that login is required. Normal launches still ask
//   the password; the update-resume token path is untouched.
// v1.0.46 (Hermes retest FAIL): lastSeenVersion was only written after a
// successful diagnostics upload, so a copy with no Firebase config kept
// it null forever and Cancel never entered. Fix: a one-shot
// just-installed marker is captured at startup (existing login + version
// differs from last entered version, null included for legacy copies, or
// an installer-dropped marker file) and persisted locally; Cancel accepts
// it. lastSeenVersion is written locally on every successful entry and
// the marker cleared then — independent of diagnostics/cloud. Until the
// first entry after install the marker stays, so quitting at the gate
// and relaunching still counts as just-installed; after entry, normal
// same-version launches ask the password again.
// - QA flag (MUSE_MULTI_QA_ENTER=1 or --qa-enter): hands-off QA enters
//   with the existing local login only, any version. It never bypasses
//   first-time login/password creation: no login record = gate stays.
'use strict';

function hasLoginRecord(rec) {
  return !!(rec && typeof rec.id === 'string' && rec.id
    && typeof rec.salt === 'string' && rec.salt
    && typeof rec.hash === 'string' && rec.hash);
}

function parseSemver(v) {
  const m = String(v || '').trim().replace(/^v/i, '').match(/^(\d+)\.(\d+)\.(\d+)$/);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}
// v1.0.77 strictly newer only: a downgrade or same-version reinstall
// never grants install-over Cancel entry.
function isStrictlyNewer(candidate, baseline) {
  const a = parseSemver(candidate);
  const b = parseSemver(baseline);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return false;
}
function versionChangedSinceLastRun(lastSeenVersion, currentVersion) {
  return isStrictlyNewer(currentVersion, lastSeenVersion);
}
const JUST_INSTALLED_TTL_MS = 72 * 3600 * 1000; // v1.0.77 marker expiry
function markerFresh(markerAt, now) {
  const at = Number(markerAt) || 0;
  if (!at) return true; // legacy marker without a stamp: main passes file mtime
  const t = Number(now) || Date.now();
  return t - at <= JUST_INSTALLED_TTL_MS && at - t <= JUST_INSTALLED_TTL_MS;
}

// One-shot just-installed marker decision at startup. True when an
// installer marker file names the current version, or an existing local
// login is present and the last entered version differs from current
// (null = legacy copy that never recorded it, e.g. no cloud config).
// Fresh installs (no login record) never get the marker from version
// state alone.
function decideJustInstalled({ lastSeenVersion, currentVersion, loginRecord,
  markerVersion, markerAt, now } = {}) {
  if (!currentVersion || !hasLoginRecord(loginRecord)) return false;
  // Installer marker file: consumed/deleted on first read by main;
  // counts only when fresh (72h), naming this version, and strictly
  // newer than the last entered version (legacy null baseline ok).
  if (markerVersion && String(markerVersion) === String(currentVersion)
      && markerFresh(markerAt, now)
      && (!lastSeenVersion || isStrictlyNewer(currentVersion, lastSeenVersion))) {
    return true;
  }
  if (!lastSeenVersion) return true; // legacy/no-config copy, existing login
  return isStrictlyNewer(currentVersion, lastSeenVersion);
}

// Version state persisted on every successful entry (local userData,
// independent of diagnostics upload / cloud config).
function enteredVersionState(currentVersion) {
  return { lastSeenVersion: currentVersion || null,
    justInstalledVersion: null, justInstalledAt: null };
}

function qaEnterRequested(env, argv) {
  const e = env || {};
  const args = Array.isArray(argv) ? argv : [];
  return e.MUSE_MULTI_QA_ENTER === '1' || args.includes('--qa-enter');
}

// Decision for a Cancel click on the auth overlay.
// Returns { action: 'cloud-cancel' | 'enter' | 'explain', reason, message }.
function decideCancelEntry({ loggedIn, cloudRelogin, loginRecord, lastSeenVersion, currentVersion, justInstalled } = {}) {
  if (loggedIn && cloudRelogin) {
    return { action: 'cloud-cancel', reason: 'cloud-relogin overlay over running app', message: '' };
  }
  if (loggedIn) {
    return { action: 'explain', reason: 'already logged in, no overlay to cancel', message: '' };
  }
  if (!hasLoginRecord(loginRecord)) {
    return {
      action: 'explain',
      reason: 'fresh install, no local login record',
      message: 'Login is required: create your login first — there is no existing login on this PC to keep using.',
    };
  }
  if (versionChangedSinceLastRun(lastSeenVersion, currentVersion) || justInstalled) {
    return {
      action: 'enter',
      reason: versionChangedSinceLastRun(lastSeenVersion, currentVersion)
        ? `manual install-over ${lastSeenVersion} -> ${currentVersion} with existing local login`
        : `just-installed v${currentVersion} (last entered version ${lastSeenVersion || 'never recorded'}) with existing local login`,
      message: '',
    };
  }
  return {
    action: 'explain',
    reason: 'normal launch, same version as last run',
    message: 'Login is required: enter your password to open Muse Multi. Cancel only keeps using the app right after installing a new version over the old one.',
  };
}

// Decision for the QA hands-off flag at startup (before any login).
// Returns { enter: boolean, reason, message }.
function decideQaEntry({ qaRequested, loggedIn, loginRecord } = {}) {
  if (!qaRequested) return { enter: false, reason: 'QA flag not set', message: '' };
  if (loggedIn) return { enter: false, reason: 'already entered (update resume)', message: '' };
  if (!hasLoginRecord(loginRecord)) {
    return {
      enter: false,
      reason: 'QA flag set but no local login record (fresh install)',
      message: 'QA enter flag ignored: no existing login on this PC — create/login first. The login gate stays on.',
    };
  }
  return { enter: true, reason: 'QA flag with existing local login', message: '' };
}

// v1.0.80 update-landed auto-entry: owner rule — after an update the
// app must reopen WITHOUT asking the password again (v1.0.77 loop:
// install failed, old version reopened, password asked every time).
// When the running version is strictly newer than the last entered
// version (or a fresh just-installed marker is present) and a local
// login record exists, enter automatically — no Cancel click, no
// password — even if the one-time resume token expired or was lost.
// Same-version normal launches still ask the password; fresh installs
// (no login record) still show the create-login gate.
function decideUpdateEntry({ loggedIn, loginRecord, lastSeenVersion, currentVersion, justInstalled } = {}) {
  if (loggedIn) return { enter: false, reason: 'already entered (update resume)' };
  if (!hasLoginRecord(loginRecord)) return { enter: false, reason: 'no local login record (fresh install)' };
  if (versionChangedSinceLastRun(lastSeenVersion, currentVersion)) {
    return { enter: true, reason: `update landed ${lastSeenVersion} -> ${currentVersion} with existing local login` };
  }
  if (justInstalled) return { enter: true, reason: `just-installed v${currentVersion} with existing local login` };
  return { enter: false, reason: 'normal launch, same version as last run' };
}

module.exports = {
  decideUpdateEntry,
  hasLoginRecord,
  isStrictlyNewer,
  JUST_INSTALLED_TTL_MS,
  markerFresh,
  parseSemver,
  versionChangedSinceLastRun,
  qaEnterRequested,
  decideCancelEntry,
  decideQaEntry,
  decideJustInstalled,
  enteredVersionState,
};
