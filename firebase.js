// Muse Multi — Firebase Auth + Firestore profile sync (v1.0.5) + daily
// event summaries (v1.0.10).
//
// REST APIs only, no SDK dependency: Identity Toolkit for email/password
// auth, Firestore REST for the profile document. The web firebaseConfig
// (apiKey, projectId, ...) is a public project identifier, not a secret —
// access is controlled by Firebase Auth + Firestore security rules
// (owner-only: users/{uid} readable/writable only by that uid). No
// password or private key ever lives in this repo or the app folder.
//
// Config: firebase-config.json, read at startup (see loadFirebaseConfig).
// Dropping a real config file in activates Firebase login + profile sync
// with no rebuild. The shipped placeholder has empty values and is
// treated as "not configured" — the app then uses the local login gate.
//
// What syncs: the profile (account list, priority, Always Allow
// flags/delays, templates, settings — see sync.js) and, since v1.0.10,
// one aggregated event-count document per day. Muse passwords, cookies,
// login sessions and chat content NEVER sync; each Muse account still
// needs a one-time login per PC.
'use strict';
const fs = require('fs');
const path = require('path');

const AUTH_BASE = 'https://identitytoolkit.googleapis.com';
const TOKEN_BASE = 'https://securetoken.googleapis.com';
const FIRESTORE_BASE = 'https://firestore.googleapis.com';
const REQUEST_TIMEOUT_MS = 10000;

// Error with a machine-readable code. 'NETWORK' means Firebase could not
// be reached at all (offline, DNS, timeout) — the login gate uses that
// distinction for its offline fallback. Auth rejections carry the
// Firebase error code (EMAIL_EXISTS, INVALID_LOGIN_CREDENTIALS, ...).
class FirebaseError extends Error {
  constructor(message, code, status) {
    super(message);
    this.code = code || 'UNKNOWN';
    this.status = status || null; // v1.0.24: HTTP status for plain failure logs
  }
}

function isValidConfig(cfg) {
  return !!cfg
    && typeof cfg.apiKey === 'string' && cfg.apiKey.length > 0 && cfg.apiKey !== 'YOUR_API_KEY'
    && typeof cfg.projectId === 'string' && cfg.projectId.length > 0 && cfg.projectId !== 'YOUR_PROJECT_ID';
}

// Look for firebase-config.json in each directory (first valid one wins).
// main.js passes: userData, the folder next to the .exe, the app folder —
// so the user can drop the file beside the portable exe or into userData
// and sync turns on without a rebuild.
function loadFirebaseConfigWithSource(dirs) {
  for (const dir of dirs || []) {
    if (!dir) continue;
    try {
      const cfg = JSON.parse(fs.readFileSync(path.join(dir, 'firebase-config.json'), 'utf8'));
      if (isValidConfig(cfg)) return { cfg, dir };
    } catch { /* not here / not valid — keep looking */ }
  }
  return null;
}
function loadFirebaseConfig(dirs) {
  const found = loadFirebaseConfigWithSource(dirs);
  return found ? found.cfg : null;
}

async function fetchJson(url, options) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS);
  let res;
  try {
    res = await fetch(url, { ...options, signal: ctrl.signal });
  } catch (e) {
    throw new FirebaseError(`Could not reach Firebase (${(e && e.message) || e}).`, 'NETWORK');
  } finally {
    clearTimeout(timer);
  }
  let body = null;
  try { body = await res.json(); } catch { /* non-JSON body */ }
  return { status: res.status, body };
}

function authError(body, status) {
  const msg = (body && body.error && body.error.message) || '';
  // Firebase messages look like "INVALID_LOGIN_CREDENTIALS" or
  // "WEAK_PASSWORD : Password should be at least 6 characters".
  const code = msg.split(' ')[0] || `HTTP_${status}`;
  return new FirebaseError(msg || `Firebase auth failed (HTTP ${status}).`, code);
}

async function authCall(cfg, endpoint, email, password) {
  const base = cfg.authBaseUrl || AUTH_BASE;
  const { status, body } = await fetchJson(`${base}/v1/accounts:${endpoint}?key=${encodeURIComponent(cfg.apiKey)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, returnSecureToken: true }),
  });
  if (status !== 200 || !body || !body.localId) throw authError(body, status);
  return {
    uid: body.localId,
    email: body.email || email,
    idToken: body.idToken,
    refreshToken: body.refreshToken,
    expiresAt: Date.now() + (Number(body.expiresIn) || 3600) * 1000,
  };
}

function signUp(cfg, email, password) { return authCall(cfg, 'signUp', email, password); }
function signIn(cfg, email, password) { return authCall(cfg, 'signInWithPassword', email, password); }

// v1.0.15 change login email (Settings -> Account). Caller re-authenticates
// with the current password first (fresh signIn), then accounts:update
// with the fresh idToken. Returns the (possibly rotated) session.
async function updateEmail(cfg, idToken, newEmail) {
  const base = cfg.authBaseUrl || AUTH_BASE;
  const { status, body } = await fetchJson(`${base}/v1/accounts:update?key=${encodeURIComponent(cfg.apiKey)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ idToken, email: newEmail, returnSecureToken: true }),
  });
  if (status !== 200 || !body || !body.localId) throw authError(body, status);
  return {
    uid: body.localId,
    email: body.email || newEmail,
    idToken: body.idToken || idToken,
    refreshToken: body.refreshToken || null,
    expiresAt: Date.now() + (Number(body.expiresIn) || 3600) * 1000,
  };
}

async function refreshIdToken(cfg, refreshToken) {
  const base = cfg.tokenBaseUrl || cfg.authBaseUrl || TOKEN_BASE;
  const { status, body } = await fetchJson(`${base}/v1/token?key=${encodeURIComponent(cfg.apiKey)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ grant_type: 'refresh_token', refresh_token: refreshToken }),
  });
  if (status !== 200 || !body || !body.id_token) throw authError(body, status);
  return {
    uid: body.user_id,
    idToken: body.id_token,
    refreshToken: body.refresh_token || refreshToken,
    expiresAt: Date.now() + (Number(body.expires_in) || 3600) * 1000,
  };
}

// ---------------------------------------------------------- Firestore REST
// The profile is one document: users/{uid}, fields = profile keys.
// Converters between plain JSON values and Firestore's typed value format.
function toFirestoreValue(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') {
    return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  }
  if (typeof v === 'string') return { stringValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(toFirestoreValue) } };
  if (typeof v === 'object') {
    const fields = {};
    for (const [k, val] of Object.entries(v)) fields[k] = toFirestoreValue(val);
    return { mapValue: { fields } };
  }
  return { stringValue: String(v) };
}
function fromFirestoreValue(v) {
  if (!v || typeof v !== 'object') return null;
  if ('nullValue' in v) return null;
  if ('booleanValue' in v) return !!v.booleanValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('stringValue' in v) return v.stringValue;
  if ('arrayValue' in v) return ((v.arrayValue && v.arrayValue.values) || []).map(fromFirestoreValue);
  if ('mapValue' in v) {
    const out = {};
    for (const [k, val] of Object.entries((v.mapValue && v.mapValue.fields) || {})) out[k] = fromFirestoreValue(val);
    return out;
  }
  return null;
}
function profileDocUrl(cfg, uid) {
  const base = cfg.firestoreBaseUrl || FIRESTORE_BASE;
  return `${base}/v1/projects/${encodeURIComponent(cfg.projectId)}/databases/(default)/documents/users/${encodeURIComponent(uid)}`;
}

// Returns the stored profile object, or null when no document exists yet
// (first PC — the caller seeds it by uploading the local profile).
async function downloadProfileDoc(cfg, uid, idToken) {
  const { status, body } = await fetchJson(profileDocUrl(cfg, uid), {
    method: 'GET',
    headers: { Authorization: `Bearer ${idToken}` },
  });
  if (status === 404) return null;
  if (status !== 200 || !body) {
    const msg = (body && body.error && body.error.message) || `Firestore download failed (HTTP ${status}).`;
    throw new FirebaseError(msg, (body && body.error && body.error.status) || `HTTP_${status}`, status);
  }
  const profile = {};
  for (const [k, val] of Object.entries(body.fields || {})) profile[k] = fromFirestoreValue(val);
  return profile;
}

async function uploadProfileDoc(cfg, uid, idToken, profile) {
  const fields = {};
  for (const [k, val] of Object.entries(profile || {})) fields[k] = toFirestoreValue(val);
  const { status, body } = await fetchJson(profileDocUrl(cfg, uid), {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${idToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields }),
  });
  if (status !== 200) {
    const msg = (body && body.error && body.error.message) || `Firestore upload failed (HTTP ${status}).`;
    throw new FirebaseError(msg, (body && body.error && body.error.status) || `HTTP_${status}`, status);
  }
  return true;
}

// v1.0.10 event counting: one aggregated document per local day at
// users/{uid}/eventSummaries/{yyyy-mm-dd}. The caller sends the whole
// fixed-shape day summary (counts + tile-load timing totals only), so
// PATCH is idempotent: retrying after an offline failure rewrites the
// same totals instead of adding them twice. One write per upload keeps
// this far inside Firebase's free Spark quota.
function eventSummaryDocUrl(cfg, uid, date) {
  const base = cfg.firestoreBaseUrl || FIRESTORE_BASE;
  return `${base}/v1/projects/${encodeURIComponent(cfg.projectId)}/databases/(default)/documents/users/${encodeURIComponent(uid)}/eventSummaries/${encodeURIComponent(date)}`;
}

async function uploadEventSummaryDoc(cfg, uid, idToken, summary) {
  const fields = {};
  for (const [k, val] of Object.entries(summary || {})) fields[k] = toFirestoreValue(val);
  const { status, body } = await fetchJson(eventSummaryDocUrl(cfg, uid, summary.date), {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${idToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields }),
  });
  if (status !== 200) {
    const msg = (body && body.error && body.error.message) || `Firestore event-summary upload failed (HTTP ${status}).`;
    throw new FirebaseError(msg, (body && body.error && body.error.status) || `HTTP_${status}`, status);
  }
  return true;
}

// v1.0.16 diagnostics log auto-upload: ONE document at
// diagnostics/{uid}, overwritten on every upload (sanitized log tail +
// today's event summary — see diagnostics.js for what is stripped).
// The Firestore rule the user pastes makes ONLY this doc readable
// without login, so the assistant can fetch it; write stays owner-only.
function diagnosticsDocUrl(cfg, uid) {
  const base = cfg.firestoreBaseUrl || FIRESTORE_BASE;
  return `${base}/v1/projects/${encodeURIComponent(cfg.projectId)}/databases/(default)/documents/diagnostics/${encodeURIComponent(uid)}`;
}

async function uploadDiagnosticsDoc(cfg, uid, idToken, doc) {
  const fields = {};
  for (const [k, val] of Object.entries(doc || {})) fields[k] = toFirestoreValue(val);
  const { status, body } = await fetchJson(diagnosticsDocUrl(cfg, uid), {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${idToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields }),
  });
  if (status !== 200) {
    const msg = (body && body.error && body.error.message) || `Firestore diagnostics upload failed (HTTP ${status}).`;
    throw new FirebaseError(msg, (body && body.error && body.error.status) || `HTTP_${status}`, status);
  }
  return true;
}

module.exports = {
  FirebaseError,
  isValidConfig,
  loadFirebaseConfig,
  loadFirebaseConfigWithSource,
  signUp,
  signIn,
  updateEmail,
  refreshIdToken,
  downloadProfileDoc,
  uploadProfileDoc,
  uploadEventSummaryDoc,
  uploadDiagnosticsDoc,
  toFirestoreValue,
  fromFirestoreValue,
};
