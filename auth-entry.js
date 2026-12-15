// Muse Multi v1.0.45 — login-gate entry decisions (pure, inert-testable).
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
// - QA flag (MUSE_MULTI_QA_ENTER=1 or --qa-enter): hands-off QA enters
//   with the existing local login only, any version. It never bypasses
//   first-time login/password creation: no login record = gate stays.
'use strict';

function hasLoginRecord(rec) {
  return !!(rec && typeof rec.id === 'string' && rec.id
    && typeof rec.salt === 'string' && rec.salt
    && typeof rec.hash === 'string' && rec.hash);
}

function versionChangedSinceLastRun(lastSeenVersion, currentVersion) {
  return !!(lastSeenVersion && currentVersion
    && String(lastSeenVersion) !== String(currentVersion));
}

function qaEnterRequested(env, argv) {
  const e = env || {};
  const args = Array.isArray(argv) ? argv : [];
  return e.MUSE_MULTI_QA_ENTER === '1' || args.includes('--qa-enter');
}

// Decision for a Cancel click on the auth overlay.
// Returns { action: 'cloud-cancel' | 'enter' | 'explain', reason, message }.
function decideCancelEntry({ loggedIn, cloudRelogin, loginRecord, lastSeenVersion, currentVersion } = {}) {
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
  if (versionChangedSinceLastRun(lastSeenVersion, currentVersion)) {
    return {
      action: 'enter',
      reason: `manual install-over ${lastSeenVersion} -> ${currentVersion} with existing local login`,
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

module.exports = {
  hasLoginRecord,
  versionChangedSinceLastRun,
  qaEnterRequested,
  decideCancelEntry,
  decideQaEntry,
};
