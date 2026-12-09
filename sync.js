// Muse Multi — Cloud profile sync STUB (v0.3).
//
// What this is: the shape of the sync layer. No Firebase project exists yet,
// no real keys are in this repo, and no network call is made here. When the
// user creates a Firebase project (see README "Profile sync"), wire
// `uploadProfile()` / `downloadProfile()` to the Firebase JS SDK
// (Auth + Firestore) using firebase-config.json — copied from
// firebase-config.example.json and NEVER committed.
//
// What syncs (the profile): accounts list (id, name, color, partition),
// priority order, pinned sets, layout, Always Allow flags, templates.
// What NEVER syncs: Muse passwords, Muse cookies, Muse login sessions.
// Each Muse account still needs a one-time login per new PC — Muse controls
// its own auth, and this app cannot transfer a Muse session between PCs.
// The same backend (Firebase Auth + Firestore) serves Windows and Mac:
// the profile is just JSON keyed by the app user ID, so both platforms
// download the same profile.
//
// Usage from main.js (once Firebase is wired):
//   const { buildProfile, applyProfile, uploadProfile, downloadProfile } =
//     require('./sync');
//   const profile = buildProfile({ accounts, priorityOrder, layout, alwaysAllow });
//   await uploadProfile(firebaseApp, userId, profile);
//   const remote = await downloadProfile(firebaseApp, userId);
//   applyProfile(remote, { setAccounts, setPriorityOrder, setLayout, setAlwaysAllow });
'use strict';

const SYNC_VERSION = 1;

// Fields that are allowed in a synced profile. Anything not on this list
// (passwords, cookies, tokens, session data) is stripped by sanitizeProfile().
const ALLOWED_PROFILE_KEYS = [
  'version', 'updatedAt', 'userId',
  'accounts', 'priorityOrder', 'pinnedSets', 'layout',
  'alwaysAllow', 'templates', 'autoFront', 'soundOn',
];

function buildProfile(state) {
  return {
    version: SYNC_VERSION,
    updatedAt: new Date().toISOString(),
    userId: state.userId || null,
    accounts: (state.accounts || []).map(a => ({
      color: a.color, id: a.id, name: a.name, partition: a.partition,
    })),
    priorityOrder: [...(state.priorityOrder || [])],
    pinnedSets: state.pinnedSets || {},
    layout: state.layout || 4,
    alwaysAllow: [...(state.alwaysAllow || [])],
    templates: state.templates || [],
    autoFront: state.autoFront !== false,
    soundOn: state.soundOn !== false,
  };
}

function sanitizeProfile(profile) {
  if (!profile || typeof profile !== 'object') throw new Error('Invalid profile');
  const clean = {};
  for (const key of ALLOWED_PROFILE_KEYS) {
    if (profile[key] !== undefined) clean[key] = profile[key];
  }
  // Defence in depth: never let a password / cookie / token ride along,
  // even if a future caller passes one by mistake.
  for (const bad of ['password', 'cookies', 'cookie', 'token', 'session', 'sessions']) {
    delete clean[bad];
  }
  if (!Array.isArray(clean.accounts)) clean.accounts = [];
  clean.accounts = clean.accounts
    .filter(a => a && Number.isInteger(a.id) && a.id > 0)
    .map(a => ({
      color: a.color || '#7c5cff',
      id: a.id,
      name: a.name || `Muse ${a.id}`,
      partition: a.partition || `persist:muse-${a.id}`,
    }));
  if (!Array.isArray(clean.priorityOrder)) clean.priorityOrder = clean.accounts.map(a => a.id);
  if (!Array.isArray(clean.alwaysAllow)) clean.alwaysAllow = [];
  return clean;
}

// Apply a downloaded profile. `setters` are supplied by main.js so this
// module stays UI-free and testable without Electron.
function applyProfile(profile, setters) {
  const clean = sanitizeProfile(profile);
  if (setters.setAccounts) setters.setAccounts(clean.accounts);
  if (setters.setPriorityOrder) setters.setPriorityOrder(clean.priorityOrder);
  if (setters.setLayout) setters.setLayout(clean.layout);
  if (setters.setAlwaysAllow) setters.setAlwaysAllow(new Set(clean.alwaysAllow));
  if (setters.setPinnedSets) setters.setPinnedSets(clean.pinnedSets || {});
  if (setters.setTemplates) setters.setTemplates(clean.templates || []);
  return clean;
}

// --- Firebase wiring points (stubbed: no SDK imported yet) -----------------
// Replace the bodies below with real Firebase calls once the user has a
// project and firebase-config.json. Keep the signatures the same so main.js
// does not change. Both functions must reject with a clear error when the
// config is missing, so the app never silently pretends it synced.

function requireConfig(firebaseApp) {
  if (!firebaseApp || !firebaseApp.options || !firebaseApp.options.apiKey ||
      firebaseApp.options.apiKey === 'YOUR_API_KEY') {
    throw new Error('Firebase is not configured: copy firebase-config.example.json to firebase-config.json and fill in your project keys (see README).');
  }
}

async function uploadProfile(firebaseApp, userId, profile) {
  requireConfig(firebaseApp);
  if (!userId) throw new Error('uploadProfile needs a signed-in userId.');
  const clean = sanitizeProfile({ ...profile, userId });
  // TODO (Firebase): await setDoc(doc(getFirestore(firebaseApp), 'profiles', userId), clean);
  // Stub behaviour: report what WOULD be uploaded, without touching a network.
  return { ok: false, reason: 'not-configured', wouldUpload: clean };
}

async function downloadProfile(firebaseApp, userId) {
  requireConfig(firebaseApp);
  if (!userId) throw new Error('downloadProfile needs a signed-in userId.');
  // TODO (Firebase): const snap = await getDoc(doc(getFirestore(firebaseApp), 'profiles', userId));
  //   if (!snap.exists()) return null; return sanitizeProfile(snap.data());
  return { ok: false, reason: 'not-configured', profile: null };
}

module.exports = {
  SYNC_VERSION,
  ALLOWED_PROFILE_KEYS,
  buildProfile,
  sanitizeProfile,
  applyProfile,
  uploadProfile,
  downloadProfile,
};
