// Muse Multi — profile shape for cloud sync (v1.0.5).
//
// This module defines WHAT syncs; firebase.js is the transport (Firebase
// Auth + Firestore REST). The profile is keyed by the login: Firestore
// document users/{uid}, so the same login on another PC downloads the same
// profile. Without a valid firebase-config.json nothing here touches the
// network and the app runs purely locally.
//
// What syncs (the profile): accounts list (id, name, color, group,
// partition), priority order, pinned sets, layout, Always Allow flags and
// delays, templates, and settings (auto-front, sound, sleep, language,
// theme, priority mode).
// What NEVER syncs: Muse passwords, Muse cookies, Muse login sessions,
// the app login password. Each Muse account still needs a one-time login
// per new PC — Muse controls its own auth, and this app cannot transfer a
// Muse session between PCs. The same backend serves Windows and Mac: the
// profile is just JSON keyed by the login, so both platforms download the
// same profile.
'use strict';

const SYNC_VERSION = 1;

// Fields that are allowed in a synced profile. Anything not on this list
// (passwords, cookies, tokens, session data) is stripped by sanitizeProfile().
const ALLOWED_PROFILE_KEYS = [
  'version', 'updatedAt', 'userId', 'username',
  'accounts', 'priorityOrder', 'pinnedSets', 'layout',
  'alwaysAllow', 'delays', 'templates', 'autoFront', 'soundOn',
  'approvalSweep', 'approvalSweepMinutes', 'instantUiUpdates', 'advancedMode',
  'sleepInactive', 'language', 'theme', 'priorityMode', 'starred',
];

// v1.0.15 User ID (username alias for the email login): 3-30 chars,
// letters / numbers / dot / underscore / hyphen, never an email.
const USERNAME_RE = /^[A-Za-z0-9._-]{3,30}$/;
function validUsername(value) {
  return typeof value === 'string' && USERNAME_RE.test(value.trim())
    ? value.trim() : null;
}

function buildProfile(state) {
  return {
    version: SYNC_VERSION,
    updatedAt: new Date().toISOString(),
    userId: state.userId || null,
    username: validUsername(state.username),
    accounts: (state.accounts || []).map(a => ({
      color: a.color, group: a.group || 'Main', id: a.id, name: a.name, partition: a.partition,
      autoName: a.autoName || null,
      nameSource: a.nameSource === 'manual' || a.nameSource === 'auto' ? a.nameSource : null,
    })),
    priorityOrder: [...(state.priorityOrder || [])],
    pinnedSets: state.pinnedSets || {},
    layout: state.layout || 4,
    alwaysAllow: [...(state.alwaysAllow || [])],
    delays: state.delays || {},
    templates: state.templates || [],
    autoFront: state.autoFront !== false,
    approvalSweep: state.approvalSweep !== false,
    approvalSweepMinutes: [1, 2, 5].includes(state.approvalSweepMinutes) ? state.approvalSweepMinutes : 2,
    instantUiUpdates: state.instantUiUpdates !== false,
    advancedMode: !!state.advancedMode,
    soundOn: state.soundOn !== false,
    sleepInactive: !!state.sleepInactive,
    language: state.language || 'en',
    theme: state.theme || 'dark',
    priorityMode: state.priorityMode || 'hybrid',
    starred: [...(state.starred || [])],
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
      group: a.group || 'Main',
      id: a.id,
      name: a.name || `Muse ${a.id}`,
      partition: a.partition || `persist:muse-${a.id}`,
      // v1.0.23 Muse display name (auto-detected) + manual override flag.
      autoName: typeof a.autoName === 'string' && a.autoName.length <= 40
        && !a.autoName.includes('@') ? a.autoName : null,
      nameSource: a.nameSource === 'manual' || a.nameSource === 'auto' ? a.nameSource : null,
    }));
  if (!Array.isArray(clean.priorityOrder)) clean.priorityOrder = clean.accounts.map(a => a.id);
  if (!Array.isArray(clean.alwaysAllow)) clean.alwaysAllow = [];
  if (!Array.isArray(clean.starred)) clean.starred = [];
  if (!clean.delays || typeof clean.delays !== 'object' || Array.isArray(clean.delays)) clean.delays = {};
  clean.username = validUsername(clean.username);
  if (typeof clean.approvalSweep !== 'boolean') delete clean.approvalSweep;
  if (![1, 2, 5].includes(clean.approvalSweepMinutes)) delete clean.approvalSweepMinutes;
  if (typeof clean.instantUiUpdates !== 'boolean') delete clean.instantUiUpdates;
  if (typeof clean.advancedMode !== 'boolean') delete clean.advancedMode;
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
  if (setters.setDelays) setters.setDelays(clean.delays);
  if (setters.setPinnedSets) setters.setPinnedSets(clean.pinnedSets || {});
  if (setters.setTemplates) setters.setTemplates(clean.templates || []);
  if (setters.setAutoFront) setters.setAutoFront(clean.autoFront !== false);
  if (setters.setApprovalSweep && typeof clean.approvalSweep === 'boolean') setters.setApprovalSweep(clean.approvalSweep);
  if (setters.setApprovalSweepMinutes && clean.approvalSweepMinutes) setters.setApprovalSweepMinutes(clean.approvalSweepMinutes);
  if (setters.setInstantUiUpdates && typeof clean.instantUiUpdates === 'boolean') setters.setInstantUiUpdates(clean.instantUiUpdates);
  if (setters.setSoundOn) setters.setSoundOn(clean.soundOn !== false);
  if (setters.setSleepInactive) setters.setSleepInactive(!!clean.sleepInactive);
  if (setters.setLanguage && clean.language) setters.setLanguage(clean.language);
  if (setters.setTheme && clean.theme) setters.setTheme(clean.theme);
  if (setters.setPriorityMode && clean.priorityMode) setters.setPriorityMode(clean.priorityMode);
  return clean;
}

module.exports = {
  SYNC_VERSION,
  ALLOWED_PROFILE_KEYS,
  USERNAME_RE,
  validUsername,
  buildProfile,
  sanitizeProfile,
  applyProfile,
};
