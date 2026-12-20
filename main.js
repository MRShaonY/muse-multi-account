// Muse Multi v1.0.29 — Windows Electron app.
// One isolated WebContentsView per Muse account, each with its own session
// partition persist:muse-<id>. Logins live in the partition (Electron
// userData), NOT in the app folder, so updating the app never logs anyone out.
// Partition rule (NEVER break it): an existing account keeps its
// persist:muse-<id> forever. Renaming a partition logs that account out.
'use strict';
const { app, BrowserWindow, WebContentsView, ipcMain, net, session, screen, Notification, dialog, safeStorage, clipboard, powerMonitor, Tray, Menu, nativeImage } = require('electron');
// v1.0.29 tile-paint fix (Hermes v1.0.28: ALL 4 tiles showed the shell
// placeholder while logs said loaded/visible/attached): Windows native
// window occlusion can stop a WebContentsView painting when another
// window covers it. Disable that calculation before ready so shown
// tiles keep painting (background throttling is already off per view).
try { app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion'); } catch {}
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const firebase = require('./firebase'); // Auth + Firestore REST (v1.0.5)
const { buildProfile, sanitizeProfile, validUsername } = require('./sync'); // profile shape
const updater = require('./updater'); // in-app update via GitHub Releases (v1.0.6+)
const eventCounts = require('./events'); // v1.0.10 daily usage counters + analysis report
const diagLog = require('./diagnostics'); // v1.0.16 sanitized log auto-upload
const uiUpdate = require('./ui-update'); // v1.0.22 restart-free UI bundle
const mirrorHistory = require('./history'); // v1.0.35 tile chat-history extraction + store
const authEntry = require('./auth-entry'); // v1.0.45 install-over Cancel + QA enter decisions
const accountsStore = require('./accounts-store'); // v1.0.56 accounts in userData (names survive updates)
const companionMod = require('./companion'); // v1.0.62 staggerPlan + mirror server (no Electron deps)
const engineLogic = require('./engine-logic'); // v1.0.77 pure tier/cap/aaAll decisions
// v1.0.77: update env test hooks are ignored in packaged builds.
function updateEnvHook(name) { return app.isPackaged ? undefined : process.env[name]; }

// Test hook (VM fake-Muse server); unset in normal use.
const MUSE_URL = process.env.MUSE_MULTI_URL || 'https://muse.ai';
// v1.0.6: one honest watchdog (env override only so VM tests can use a
// short cap): a page that NEVER finishes loading within 60s shows Retry
// instead of spinning forever. It never hides a loading page.
const LOAD_CAP_MS = Number(process.env.MUSE_MULTI_LOAD_CAP_MS) || 60000;
const SIDEBAR_W = 260;
const TOPBAR_H = 52;
const TILE_HEADER_H = 38;
const COMPANION_PORT = 4780;

const PALETTE = ['#7c5cff', '#0ea5e9', '#22c55e', '#f59e0b', '#ef4444', '#ec4899', '#14b8a6', '#f97316', '#a855f7', '#64748b'];
const DELAYS = [3, 4, 5]; // seconds — user-chosen auto-allow delay
// v1.0.27 Lite: up to 100 SAVED profiles, but only 1-5 shown/active
// tiles at a time (layout). Hidden Always-Allow-ON accounts are NOT
// all live any more: they wake one rotation slot at a time for their
// approval check, then sleep (view destroyed; login stays in the
// persist:muse-<id> partition on disk). Hidden OFF accounts have no
// view at all. Shown tiles stay live (no idle sleep for shown tiles).
const MAX_ACCOUNTS = 100;
const MAX_SHOWN_VIEWS = engineLogic.MAX_SHOWN_VIEWS; // 5 shown (owner chooses 2-3, optionally 4-5); live cap = shown5+hidden2=7, tray total 2
function clampLayout(n) {
  const v = Number(n);
  if (!Number.isFinite(v) || v < 1) return 4;
  return Math.min(MAX_SHOWN_VIEWS, Math.floor(v));
}

// ---------------------------------------------------------------- accounts
// v1.0.56: accounts live in Electron userData, NOT the app folder.
// accounts.json inside the packaged asar/app folder is overwritten by
// every update/install (and writes into an asar fail), which wiped
// detected/manual names (AiSolution / MD 02 / LinkedIn Engagement) back
// to Muse 1..N. The bundled accounts.json is now only a first-run seed:
// it migrates into userData, and non-generic seed names merge into
// generic userData entries. Partitions stay persist:muse-<id> exactly.
function bundledAccountsFilePath() { return path.join(__dirname, 'accounts.json'); }
function accountsFilePath() {
  try {
    const dir = process.env.MUSE_MULTI_USER_DATA_DIR || app.getPath('userData');
    return path.join(dir, 'muse-multi-accounts.json');
  } catch { return bundledAccountsFilePath(); }
}
function defaultAccounts(n) {
  return Array.from({ length: n }, (_, i) => ({
    id: i + 1, name: `Muse ${i + 1}`, partition: `persist:muse-${i + 1}`,
    color: PALETTE[i % PALETTE.length], group: i < 5 ? 'Main' : 'Backup', needsAllow: false,
  }));
}
function loadAccounts() {
  const { accounts } = accountsStore.loadAccounts({
    userDataFile: accountsFilePath(),
    bundledFile: bundledAccountsFilePath(),
    defaults: defaultAccounts(10),
  });
  return accounts.length ? accounts : defaultAccounts(10);
}
const ACCOUNTS = loadAccounts();
function saveAccounts() {
  try { accountsStore.saveAccountsTo(accountsFilePath(), ACCOUNTS); }
  catch (e) { console.error('saveAccounts failed', e); }
}
// v1.0.27: never reuse an id (its partition may still hold the removed
// account's login on disk). The floor persists in the state file.
let nextAccountIdFloor = ACCOUNTS.reduce((m, a) => Math.max(m, a.id), 0) + 1;
function nextAccountId() {
  return Math.max(ACCOUNTS.reduce((m, a) => Math.max(m, a.id), 0) + 1,
    nextAccountIdFloor || 0);
}

// ------------------------------------------------------------------- state
// Everything user-facing lives in Electron userData (muse-multi-state.json),
// separate from the app folder — installing a newer version over the old one
// keeps accounts, settings, Always Allow flags and templates intact.
let win = null;
let views = new Map(); // id -> WebContentsView
let popout = null; // second-monitor pop-out window
let layout = 4;
let focusedId = 1;
let priorityOrder = ACCOUNTS.map(a => a.id);
let priorityMode = 'hybrid'; // manual | auto | hybrid
let autoFront = true;
let soundOn = true;
let sleepInactive = false;
let alwaysAllow = new Set();
let delays = {}; // id -> 3|4|5 (default 5)
let starred = new Set();
let pinnedSets = { A: null, B: null, C: null }; // set name -> [ids]
let templates = [
  'Thanks for sharing, very helpful!',
  'Great point — following this thread.',
  'Could you share a bit more detail on this?',
];
let language = 'en'; // en | bn | mixed
let theme = 'dark'; // dark | light
let autoDownloadUpdates = true; // v1.0.10: download updates in background
let autoInstallUpdates = true; // v1.0.14: install + restart by itself too (user decision 2026-12-14, supersedes restart-on-click)
let uploadDiagnostics = true; // v1.0.16: sanitized log tail auto-uploads to Firebase diagnostics/{uid}
let approvalSweep = true; // v1.0.20: periodic Approval/Activity sweep backup (user request)
let approvalSweepMinutes = 2; // 1 | 2 | 5
let instantUiUpdates = true; // v1.0.22: restart-free UI bundle updates (kill switch in Settings)
let advancedMode = false; // v1.0.23 Lite/simple mode: default simple UI (accounts + Always Allow + layout + update); Advanced toggle reveals extras
// v1.0.30 mirror/companion: ON after login, localhost-only by default.
// LAN bind only when the user explicitly enables it in Settings.
let companionEnabled = true;
let companionWatchdog = null;
let companionLan = false;
let companionTestMode = process.env.MUSE_MULTI_MIRROR_TEST === '1';
let companionStatus = { listening: false, host: '127.0.0.1', port: 4780, error: '' };
let companionRetryAttempt = 0; // v1.0.81 same-port backoff counter
let companionRetryTimer = null;
// v1.0.35 real chat history via the Surface host only.
// v1.0.56 owner rule: history loads for ALL accounts by default in the
// password-gated owner web/mobile UI. The old per-profile mirror-share
// gate (an MD 02-only test left 10 of 11 accounts OFF) made every other
// chat show "Chat history not loaded yet" / empty forever, so the gate
// no longer blocks the owner: mirrorShareOff is cleared/ignored on load
// and always saved empty. Logins stay in the tile partitions; only
// whitelisted message text/role/time is extracted. lastSeen hashes
// persist locally (never synced, no text).
let mirrorShareOff = new Set();
const mirrorLeasedIds = new Set(); // v1.0.50 accounts with a client lease: never sleep under a client
const remoteLoginIds = new Set(); // v1.0.62 accounts in a web remote-login session: never sleep, park offscreen full-size for capturePage
const staggerTimers = new Map(); // v1.0.62 id -> timer (light startup tile stagger)
// v1.0.85 owner: staggered SLOW startup — app opens loading NOTHING,
// then shown accounts connect slowly one by one; most stay sleeping,
// no force at start (stable for 100 saved, no hang/white screen).
// Background work (approval agent, rotation, tiers, tile scan,
// diagnostics, scheduler) starts only after the ramp finishes.
const STARTUP_QUIET_MS = Number(process.env.MUSE_MULTI_STARTUP_QUIET_MS) >= 0
  && process.env.MUSE_MULTI_STARTUP_QUIET_MS !== undefined
  ? Number(process.env.MUSE_MULTI_STARTUP_QUIET_MS) : engineLogic.STARTUP_QUIET_MS;
const STARTUP_GAP_MS = Number(process.env.MUSE_MULTI_STARTUP_GAP_MS) > 0
  ? Number(process.env.MUSE_MULTI_STARTUP_GAP_MS) : engineLogic.STARTUP_GAP_MS;
let startupRamp = { active: false, queue: [], nextAt: 0, startedAt: 0,
  lastLoadStartedAt: 0, loadedCount: 0, timer: null, enterReason: null };
let startupSoftUntil = 0; // hidden wakes 1-at-a-time right after ramp
// v1.0.85 built-in FREE approval agent status (inside this software,
// no external AI, no cost): watches Always-Allow-ON accounts only.
let approvalAgent = { startedAt: 0, lastTickAt: 0, checks: 0, dispatched: 0 };
// v1.0.36 engine-first (user direction 2026-12-15): phone/browser is the
// MAIN interface; this desktop app is the light engine/manage scope —
// profiles + logins live here, auto approve always runs here, RAM stays
// capped. Engine mode: tray icon, close = hide to tray (engine keeps
// running), optional start-in-tray after login. Idle shown tiles sleep
// while the window is hidden and join the hidden rotation, so auto
// approve never stops. autoApprovePaused is runtime-only (tray/Settings)
// so a restart never silently stays paused.
// v1.0.83 owner 2026-12-20: FOREGROUND ALWAYS, NO tray hidden.
// MD 02 approval only approved when the app was brought foreground;
// background/tray failed. So the window is shown+focused on enter,
// update and autostart, minimize/hide/close restore it foreground,
// there is no tray icon and no start-in-tray/autostart-hidden path.
// engineMode/startInTray are kept only as persisted false flags so
// older state/profile restores can never re-enable tray behaviour.
let engineMode = false;
let startInTray = false;
let foregroundV83 = false; // v1.0.83 migration marker (persisted)
let autoStartEngine = true; // auto-start FOREGROUND on Windows login (per-user)
let engineAutostartLaunch = false; // launched by the Windows login item (--engine-autostart)
let engineWatchdogTimer = null;
let idleSleepMinutes = 10; // 0 = never, else 5|10|30
let engineNoticeShown = false;
let trayDefaultV55 = false; // v1.0.55 owner: desktop tray-only by default
let autoApprovePaused = false;
let tray = null;
let quitting = false;
let updateQuitting = false; // v1.0.79 force-exit for NSIS install (no quit delays)
let windowHiddenSince = 0;
let idleSleptShown = new Set(); // shown tiles slept for RAM while hidden
// v1.0.37 PRIVATE TEST: tray hide unloads shown views immediately so
// at most MAX_TRAY_LIVE (2) total views stay live in tray (rotation
// batch only). Drafts are captured before unload and restored on
// reopen; busy/pending/typing/sending tiles defer unload until safe.
const MAX_TRAY_LIVE = 2;
// v1.0.38 PRIVATE TEST (Hermes v1.0.37 defect: start-in-tray created
// the 4 shown views, hid the window 2.5s later, and peakTrayLive hit
// 3 while the async unload loop was still running). Tray state is now
// EXPLICIT: inTray is set only AFTER shown views are unloaded (hide
// path) or before any shown view exists (start-in-tray path), so
// peakTrayLive accounting can never count shown tiles. shownTilesDeferred
// = start-in-tray login: shown tile creation waits for first window
// show. trayHideInProgress = unload running; the tray CAP already
// applies (no new wakes) but peak accounting does not start yet.
let inTray = false;
let shownTilesDeferred = false;
let trayHideInProgress = false;
let trayShowQueued = false;
let trayUnloadedShown = new Set();
let trayUnloadDeferred = new Map(); // id -> deferral reason
let trayUnloadTimer = null;
let capturedDrafts = {}; // id -> composer text (never logged)
let sendInProgress = new Set();
let peakLiveViews = 0;
let peakTrayLiveViews = 0;
let lastEngineLiveSig = '';
let idleSleepTimer = null;
let engineStartHideDone = false;
const historyStore = new mirrorHistory.HistoryStore();
let mirrorHistoryTimer = null;
const mirrorHistoryLogSig = {}; // id -> last logged strategy/count signature
const mirrorHistoryFetchGate = new mirrorHistory.FetchThrottle(20000); // v1.0.77 state re-extract throttle 20s (was 2s: every poll re-extracted every live tile)
const mirrorHistoryInFlight = new Map(); // id -> extraction promise (coalesce concurrent fetches)
const historyExtractIds = new Set(); // v1.0.65 ids extracting now: park full-size offscreen (never 0x0)
const mirrorHistorySavedSig = {}; // id -> last persisted history signature
// v1.0.22 UI bundle state: bundled renderer counts as UI = app version;
// a cached bundle in userData/ui-bundle/<uiVersion> wins when valid.
let activeUiVersion = null; // null until resolved at window creation
let activeUiSource = 'bundled'; // 'bundled' | 'bundle'
let lastUiUpdate = null; // { version, at } for the toast after hot-swap
let uiCheckInFlight = false;
let shellTyping = false; // renderer reports focused input with text
let shellSwapPending = null; // { version, since, timer }
let shellAckTimer = null;
const UI_SWAP_DEFER_MAX_MS = Number(process.env.MUSE_MULTI_UI_DEFER_MAX_MS) || 30000; // test hook
const UI_ACK_TIMEOUT_MS = Number(process.env.MUSE_MULTI_UI_ACK_MS) || 10000; // test hook
let tileScanLatest = {}; // v1.0.16 id -> { at, line, indicator, ... } latest tile-scan evidence
let diagUploadStatus = '';
// v1.0.23 diagnostics gap fix: persisted last-upload / last-seen-version
// so app-entered, resume, version-change and stale (>1h) uploads fire
// across restarts and are not suppressed by debounce/change-hash.
let diagState = { lastUploadAt: 0, lastSeenVersion: null, lastHash: null, pending: false, justInstalledVersion: null, justInstalledAt: null };
let diagVersionChanged = false;
let diagLastUploadAt = 0;
let diagLastHash = null;
let diagUploadTimer = null; // pending debounced/rate-capped upload
let diagHourlyTimer = null;
let diagUploadInFlight = null;
// v1.0.24: upload kept failing silently after 1.0.18 (bare catch, no
// reason anywhere). Every attempt now records its result plainly —
// local log + Settings — with backoff retry, so the real failure
// (HTTP status / no session / no config / toggle off) is visible.
let diagUploadInfo = { lastAttemptAt: 0, lastOkAt: 0, lastError: '', attempts: 0, configPresent: false, sessionPresent: false };
let diagRetryTimer = null;
let diagRetryDelayMs = 0;
let eventStore = eventCounts.sanitizeStore(null, app.getVersion());
let appCloseCounted = false; // v1.0.19: count app_close once per launch
let eventSaveTimer = null;
let eventUploadTimer = null;
let eventUploadInFlight = null;
let quitUploadStarted = false;
// v1.0.5 — mandatory login gate (user requirement 2026-12-13): one single
// app login; without it there is NO way into the app. This supersedes the
// old optional PIN lock (removed — exactly ONE gate). The credential lives
// in its own userData file (muse-multi-login.json): login ID + scrypt hash
// with a per-install salt, never plain text, never in the repo, never in
// accounts.json. Views, the scheduler and the companion server do not start
// until login succeeds, so no Muse session loads behind the gate. The
// login ID is the profile identity: the local profile (accounts, priority,
// Always Allow, templates, settings) belongs to it, and it is the userId
// the cloud-sync profile is keyed by when Firebase is configured later.
let loginRecord = null; // { id, salt, hash, algo, createdAt } or null = no login created yet
let loggedIn = false;
let loginId = null; // the profile identity, set on successful login
let authFailures = 0; // consecutive failed login attempts (growing wait)
let authInFlight = false; // v1.0.76 shared create-login/login mutex
let authCooldownUntil = 0; // timestamp; login attempts before this are refused
// Firebase (v1.0.5): when a valid firebase-config.json is present, the ONE
// login is verified against Firebase Authentication (email + password) and
// the profile syncs through Firestore users/{uid}. The locally hashed
// credential above then serves only as an OFFLINE fallback (cached after a
// successful Firebase login) — never a second password to remember.
// Without a config, the local gate is the login and sync stays off.
let firebaseConfig = null; // parsed firebase-config.json, or null
let firebaseSession = null; // { uid, idToken, refreshToken, expiresAt } — memory; refresh token also kept encrypted in userData (v1.0.25)
let cloudSessionMissing = false; // v1.0.25 config present but no live Firebase session
let cloudRelogin = false; // v1.0.25 login overlay shown over the running app to restore cloud session
// v1.0.15 User ID: a username alias for the email login. The username
// syncs in the profile; a local alias cache (userData) maps it to the
// email on THIS PC so the login screen accepts either. On a brand-new
// PC the first login is by email (a public username->email registry
// would expose the email — deliberately not built); after that first
// email login + profile download, the User ID works there too.
let username = null; // synced User ID, or null
let accountEmail = null; // current Firebase email when known
let aliasCache = null; // { username, email } local cache, or null
let syncStatus = 'Profile sync: not configured. Add firebase-config.json (see README) to sync your profile to another PC. Muse logins never sync — each Muse needs a one-time login per new PC.';
let lastUploadedProfileJson = null; // change-only uploads: skip if unchanged
let uploadTimer = null;
let activity = {}; // id -> { comments, allows, lastActive }
let history = []; // { at, type, id, text } — last 200
let scheduled = []; // { id, accountId, text, at, done }
let queue = []; // Allow queue: { id, at, snoozedUntil }
let autoAllowLog = []; // { id, at, delay, clicked } — last 50
let allowDebug = {}; // id -> { at, buttons: [], detected: string|null, detectedKind: 'approve'|'review'|null, source: 'detected'|'auto'|'manual', stage: string|null }
let noButton = {}; // id -> { at, buttons, message: string|null } — a countdown / manual Approve ran but NO
// Allow button exists on this page (e.g. Muse asked a question in plain
// text and waits for a typed answer), or Review was clicked but no
// Approve button appeared within 5s ('review-opened'). Shown honestly in
// the UI instead of leaving "needs Allow" hanging with nothing to click.
let pendingCountdowns = new Map(); // id -> { timer, endsAt, delay }
let allowClickInProgress = new Set(); // ids whose Allow click is executing right now (v1.0.14: update restart defers for these too)
let lastApprovedAt = {}; // id -> timestamp of the last SUCCESSFUL approve
// (auto or manual). ROUND 5: the approval detail page keeps a Review link
// visible after the approval is granted, so the preload keeps re-detecting
// the SAME already-approved request and the flag comes straight back.
// Detections within 30s of a successful approve are ignored — a genuinely
// new request is re-detected by the next scan after the window expires.
let suppressedLogAt = {}; // id -> timestamp of the last "ignored re-detection" log (avoid history spam)
let countdownIgnoredLogAt = {}; // id -> last "countdown already running" log (v1.0.17, throttled)
let ineffectiveSuppress = {}; // id -> { fingerprint, until } v1.0.17 click-ineffective suppression (10 min)
let ineffectiveLogAt = {}; // id -> last suppression log (throttled)
let pendingAllowFingerprint = {}; // id -> fingerprint of the request currently being handled
let lastApprovedFingerprint = {}; // id -> fingerprint of the last approved request (same-request suppression)
let chatReturnState = {}; // id -> { href, historyLength, capturedAt } remembered BEFORE clicking Review
let huntInProgress = new Set(); // v1.0.18 ids currently hunting a pending approval in another chat
let sweepInProgress = new Set(); // v1.0.20 ids currently in a periodic approval sweep
let sweepNextAt = {}; // id -> next periodic sweep timestamp (staggered)
let sweepWeakLastAt = {}; // id -> last weak-indicator-triggered sweep (60s cooldown)
let sweepTimer = null;
let huntLastAt = {}; // id -> { strong, weak } last approval-hunt timestamps (cooldowns)
let huntReturnLock = {}; // id -> { href } original chat a hunt must return to (capture must not overwrite)
let huntWeakSig = {}; // id -> last weak-indicator label set a hunt ran for
let returnInProgress = new Set(); // ids currently returning to chat after an approve
// v1.0.28 (Hermes live v1.0.27): Muse 1 sat Failed while the sweep kept
// trying to restore chrome-error://chromewebdata/ as the "original chat",
// timing out after 60s every cycle. Internal/error pages must NEVER be
// cached or restored as a return target. Only a verified https muse.ai
// URL (set after a successful load) is a last-good URL; every capture /
// restore path sanitizes through here, and navigateTileTo refuses
// anything else as a final guard.
let lastGoodMuseUrl = {}; // id -> verified https muse.ai URL (successful load only)
let lastGoodChatUrl = {}; // id -> verified muse.ai CHAT url (composer seen); preferred return target
let navLocks = new Map(); // id -> { owner, since } one sweep/hunt/return navigation at a time
let probeNextAt = {}; // v1.0.88 id -> next direct main-process card probe
let probeInFlight = new Set(); // v1.0.88 probes running now (cap, no pile-up)
let flaggedDispatchAt = {}; // v1.0.88 id -> last flagged-card countdown dispatch (throttle)
let flaggedAttemptAt = {}; // v1.0.88 id -> last agent flagged probe/sweep attempt
let navLoadTimers = {}; // id -> { timer, gen, kind } cancellable load/return timeout
const RETURN_TIMEOUT_MS = Math.min(20000,
  Number(process.env.MUSE_MULTI_RETURN_TIMEOUT_MS) || 20000); // return cap: 20s max, never 60s
function museHomeUrl() {
  // Real app: https://muse.ai/ . VM fake-Muse hook: the fake origin.
  try {
    const u = new URL(MUSE_URL);
    return u.origin + '/';
  } catch { return 'https://muse.ai/'; }
}
function isGoodMuseUrl(raw) {
  let u;
  try { u = new URL(String(raw || '')); } catch { return false; }
  // Explicitly never: chrome-error://, chrome://, about:blank, data:,
  // devtools:, file:, blob:, javascript: — anything non-https muse.ai.
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
  let home;
  try { home = new URL(MUSE_URL); } catch { home = null; }
  const fakeHook = home && home.hostname !== 'muse.ai'
    && !home.hostname.endsWith('.muse.ai');
  if (fakeHook) return u.origin === home.origin; // VM fake Muse only
  return u.protocol === 'https:'
    && (u.hostname === 'muse.ai' || u.hostname.endsWith('.muse.ai'));
}
function urlHostPath(raw) {
  try { const u = new URL(String(raw || '')); return u.host + u.pathname; }
  catch { return String(raw || '').slice(0, 80); }
}
function noteLastGoodUrl(id, raw, source) {
  if (!isGoodMuseUrl(raw)) return false;
  const clean = normalizeUrl(raw);
  if (lastGoodMuseUrl[id] !== clean) {
    lastGoodMuseUrl[id] = clean;
    try { saveState(); } catch {} // v1.0.65 persist return-to-conversation across update restart
    logEvent('last-good-url', id,
      `Muse ${id} last-good URL verified (${source || 'load'}): ${urlHostPath(clean)}`);
  }
  return true;
}
function noteLastGoodChatUrl(id, raw, source, opts) {
  if (!isGoodMuseUrl(raw)) return false;
  // v1.0.82: home/new-chat has a composer too — recording it poisoned
  // the return target to muse.ai/ and history read zero forever.
  // Only conversation-shaped URLs, or a URL where assistant messages
  // were actually extracted, may become the chat return target.
  if (!mirrorHistory.shouldRecordChatUrl(raw, !!(opts && opts.assistantFound))) {
    return noteLastGoodUrl(id, raw, source || 'chat verified');
  }
  const clean = normalizeUrl(raw);
  if (lastGoodChatUrl[id] !== clean) {
    lastGoodChatUrl[id] = clean;
    try { saveState(); } catch {}
  }
  return noteLastGoodUrl(id, raw, source || 'chat verified');
}
function lastGoodOrHome(id) {
  // v1.0.82 prefer a conversation-shaped URL over a remembered root.
  const chat = lastGoodChatUrl[id] && isGoodMuseUrl(lastGoodChatUrl[id]) ? lastGoodChatUrl[id] : null;
  const muse = lastGoodMuseUrl[id] && isGoodMuseUrl(lastGoodMuseUrl[id]) ? lastGoodMuseUrl[id] : null;
  return mirrorHistory.pickChatReturnUrl(chat, muse, museHomeUrl());
}
// Sanitize a remembered/original target: a good muse.ai URL stays, any
// internal/error/non-muse URL is replaced by last-good/home and logged.
function sanitizeReturnTarget(id, original, where) {
  const href = original && original.href;
  if (href && isGoodMuseUrl(href)) {
    return { ...original, href: normalizeUrl(href) };
  }
  const fallback = lastGoodOrHome(id);
  if (href) {
    logEvent('return-target', id,
      `Muse ${id} refused to restore non-Muse URL ${String(href).slice(0, 80)}`
      + `${where ? ` (${where})` : ''} — using ${urlHostPath(fallback)} instead`);
  }
  return { href: fallback, historyLength: 1, capturedAt: Date.now(), sanitized: true };
}
// v1.0.88 stale-lock expiry: a leaked/stuck sweep/hunt/return lock
// used to block ALL future approval navigation for that account
// forever. Legit holders are bounded (sweep 90s + return 20s, hunt
// 45s + card wait 20s + return 20s, return 20s), so 180s is safely
// past any real holder. Expiry also clears that owner's in-progress
// set (else the sweep/hunt guard still blocks) and is token-safe:
// the stale holder's later releaseNavLock is a no-op (identity
// check), and sweep/hunt stop when they notice the lock is gone.
function expireStaleNavLock(id, now) {
  const cur = navLocks.get(id);
  if (!engineLogic.navLockStale(cur, now || Date.now())) return false;
  navLocks.delete(id);
  if (cur.owner === 'sweep') sweepInProgress.delete(id);
  if (cur.owner === 'hunt') huntInProgress.delete(id);
  if (cur.owner === 'return' || cur.owner === 'return-tile') returnInProgress.delete(id);
  logEvent('nav-lock', id,
    `stale ${cur.owner} navigation lock for Muse ${id} expired after `
    + `${Math.round((Date.now() - cur.since) / 1000)}s — approval navigation unblocked`);
  return true;
}
function acquireNavLock(id, owner) {
  expireStaleNavLock(id);
  const cur = navLocks.get(id);
  if (cur) {
    logEvent('nav-lock', id,
      `skip ${owner} for Muse ${id} — ${cur.owner} navigation already in progress`
      + ` (${Math.round((Date.now() - cur.since) / 1000)}s); no overlapping sweep/hunt/return`);
    return null;
  }
  const token = { owner, since: Date.now() };
  navLocks.set(id, token);
  return token;
}
function releaseNavLock(id, token) {
  if (token && navLocks.get(id) === token) navLocks.delete(id);
}
function cancelNavLoadTimer(id, reason) {
  const entry = navLoadTimers[id];
  if (!entry) return false;
  clearTimeout(entry.timer);
  delete navLoadTimers[id];
  if (entry.kind === 'return') {
    logEvent('nav-timer', id,
      `Muse ${id} stale return timer cancelled (${reason || 'superseded'}) — no late navigation`);
  }
  return true;
}
// v1.0.23 tile-view recovery: renderer-reported tile-body rects, the
// bounds/visibility main last asserted per view, and watchdog state. A
// shown loaded tile whose view drifted to zero/wrong bounds showed the
// "Muse is running in this tile." placeholder (user screenshot
// 2026-12-14, Muse 2) — the watchdog repairs that within ~10s.
let rendererTileRects = new Map(); // id -> {x,y,width,height,status,placeholder,placeholderMs,at}
let expectedTileViews = new Map(); // id -> {bounds, visible}
let tileViewWatchdogTimer = null;
let tileRecoverLogAt = {}; // id -> last [tile-view] recover log (throttle)
let tilePaintState = {}; // id -> { paint:'ok'|'blank'|'unknown', at } capturePage check (v1.0.29)
let tilePaintCheckAt = {}; // id -> last capturePage paint check
let tilePaintInFlight = new Set();
let tileRemoveCounts = {}; // id -> removeChildView count (reattach/recreate/sleep); healthy shown tile must not grow
let bottomNavLabelsLogged = new Set(); // id+labels signature, once per distinct set
let autoFocusedForAllow = {}; // id -> { layout } — the layout the app itself
// replaced when it auto-brought this tile to the front for an Allow
// (handleAllow + autoFront). Only an app-triggered focus is recorded, so
// returning to the grid after an approve never yanks the user out of a
// tile they opened themselves.
let companionToken = crypto.randomBytes(12).toString('hex');
let companionServer = null;
// v1.0.6 in-app update state, shown as the top-right Update button when
// an update exists and honestly in Settings otherwise.
let updateState = { autoDownload: true, autoInstall: true, countdownSec: null, lastCheckedAt: null, message: 'Not checked yet.', progress: null, status: 'idle', version: null };
let stagedUpdate = null; // v1.0.18 { kind:'nsis'|'zip', version, installerPath?, stagingRoot?, asset } downloaded, ready to install
// v1.0.14 force-update: staged update installs + restarts by itself after
// a 10s grace countdown (Cancel postpones to the next check cycle / next
// launch). One automatic attempt per staged version per launch — a failed
// apply shows install-failed/retry and never auto-retries in a loop.
let autoInstallTimer = null;
let autoInstallCountdownEndsAt = 0;
let autoInstallDeferredSince = 0;
let autoInstallPostponedVersion = null; // Cancel pressed for this version
let autoInstallPostponedUntil = 0; // v1.0.76 postpone deadline (in-memory: next launch retries)
const autoInstallAttempted = new Set(); // versions auto-attempted this launch
const AUTO_INSTALL_DELAY_MS = Number(updateEnvHook('MUSE_MULTI_AUTO_INSTALL_DELAY_MS')) || 10000; // test hook
// v1.0.13 failure honesty: set on launch when a pending update did NOT
// install (apply rolled back). The update control then says "Update
// failed to install — click to retry" instead of silently showing
// "Update ready" again in a loop (user log 2026-12-14, 3 failed
// applies). { version, count } — count is consecutive failures.
let updateInstallFailure = null;
function updateFailureMessage(version, count, error) {
  // v1.0.57: plain words for the locked-staging failure (was raw
  // "ENOTEMPTY directory not empty rmdir..." in the banner).
  let reason = error || '';
  if (/ENOTEMPTY|EBUSY|EPERM|directory not empty/i.test(reason)) {
    reason = 'old update files were still in use on this computer, so the staging folder could not be cleared — it will be moved aside and retried automatically (পুরনো আপডেট ফাইল ব্যবহারে ছিল; আবার নিজে নিজে চেষ্টা হবে)';
  }
  const base = `Update v${version} failed to install. Nothing was changed; you are still on v${app.getVersion()}.${reason ? ` Reason: ${reason}` : ''}`;
  const retry = ` It will retry automatically in about ${Math.round(updateRetryBackoffMs(count) / 60000)} min — or click the Update button to retry now.`;
  return count >= 3
    ? `${base}${retry} If it keeps failing, download Muse-Multi-Setup-${version}.exe from the release page and run it — logins and settings are preserved.`
    : `${base}${retry}`;
}
// v1.0.54 (owner stuck on v1.0.51, orange "click to retry (v1.0.53)"):
// a failed install used to block automatic install for that version
// FOREVER (maybeScheduleAutoInstall returned early, persisted across
// launches) and click-retry re-ran the identical failing route. Now:
// automatic retry with backoff (5/10/20/40/60 min by failure count),
// click retry clears the block and falls back to the other route
// (NSIS <-> zip) when the first route cannot start.
const UPDATE_RETRY_BASE_MS = Number(updateEnvHook('MUSE_MULTI_UPDATE_RETRY_BASE_MS')) || 5 * 60 * 1000;
function updateRetryBackoffMs(count) {
  const n = Math.max(1, Number(count) || 1);
  return Math.min(60 * 60 * 1000, UPDATE_RETRY_BASE_MS * (2 ** (n - 1)));
}
let updateRetryTimer = null;
function noteUpdateInstallFailure(version, error) {
  eventStore.updateFailStreak = (eventStore.updateFailStreak || 0) + 1;
  eventStore.lastUpdateFailure = {
    version, at: new Date().toISOString(),
    count: eventStore.updateFailStreak, error: error || null,
  };
  updateInstallFailure = { ...eventStore.lastUpdateFailure };
  saveEventStore();
  logEvent('update-install-failed', null,
    `v${version} install failed (${updateInstallFailure.count} time(s)): ${error || 'unknown reason'} — automatic retry in about ${Math.round(updateRetryBackoffMs(updateInstallFailure.count) / 60000)} min, click retries now`);
}
// Schedule the automatic retry for a staged-but-failed update. When the
// backoff has already elapsed, go straight back to ready + countdown.
function scheduleUpdateAutoRetry(reason) {
  if (!stagedUpdate || !updateInstallFailure
      || updateInstallFailure.version !== stagedUpdate.version) return false;
  const version = stagedUpdate.version;
  const failedAt = Date.parse(updateInstallFailure.at || '') || 0;
  const nextAt = failedAt + updateRetryBackoffMs(updateInstallFailure.count);
  const waitMs = nextAt - Date.now();
  if (waitMs <= 0) {
    autoInstallAttempted.delete(version);
    setUpdateState({
      message: `Update ready: v${version}. Retrying automatic install now (previous attempt failed${updateInstallFailure.error ? `: ${updateInstallFailure.error}` : ''}).`,
      progress: null, status: 'ready', version, asset: stagedUpdate.asset || updateState.asset || null,
    });
    logEvent('update-auto-retry', null, `v${version}: backoff elapsed (${reason || 'schedule'}) — automatic install retrying`);
    maybeScheduleAutoInstall();
    return true;
  }
  setUpdateState({
    message: updateFailureMessage(version, updateInstallFailure.count, updateInstallFailure.error),
    progress: null, status: 'install-failed', version,
    asset: stagedUpdate.asset || updateState.asset || null,
  });
  if (updateRetryTimer) clearTimeout(updateRetryTimer);
  updateRetryTimer = setTimeout(() => scheduleUpdateAutoRetry('backoff timer'), waitMs + 1000);
  if (updateRetryTimer.unref) updateRetryTimer.unref();
  logEvent('update-auto-retry', null,
    `v${version}: automatic install retry in about ${Math.max(1, Math.round(waitMs / 60000))} min (${reason || 'schedule'})`);
  return true;
}
let autoDownloadInFlight = null; // version currently downloading in background
let updateNotifiedVersion = null;
let updateCheckTimer = null;
// v1.0.17: update check on window focus, debounced so focus flapping
// cannot hammer the check. v1.0.53 (owner: "why manual update? force
// update must be truly automatic"): periodic check every 5 min (was
// 30 min), focus debounce 5 min, plus companion-request and tray-show
// triggers below — no manual click is ever needed.
const UPDATE_CHECK_INTERVAL_MS = Number(updateEnvHook('MUSE_MULTI_UPDATE_CHECK_MS')) || 5 * 60 * 1000;
const UPDATE_FOCUS_DEBOUNCE_MS = Number(updateEnvHook('MUSE_MULTI_UPDATE_FOCUS_DEBOUNCE_MS')) || 5 * 60 * 1000;
// v1.0.53: any companion/mirror request (phone/browser opening the fixed
// link, polling state) also triggers a check, globally throttled so
// unauthenticated spam cannot hammer it: at most one request-triggered
// check per minute, fire-and-forget, never delays the response.
const UPDATE_COMPANION_THROTTLE_MS = Number(updateEnvHook('MUSE_MULTI_UPDATE_COMPANION_THROTTLE_MS')) || 60 * 1000;
let lastCompanionUpdateCheckAt = 0;
// Auto-update triggers (user 2026-12-14: the app must update by itself
// whenever it comes online, zero clicks): startup pre-login, after
// login, network-online (renderer 'online' event + main net.isOnline()
// poll transition), window focus, tray show/open/restore, any
// companion/mirror request (throttled), and every 5 min. Sidebar click
// only speeds a check up; it is never required.
const UPDATE_ONLINE_DEBOUNCE_MS = Number(updateEnvHook('MUSE_MULTI_UPDATE_ONLINE_DEBOUNCE_MS')) || 5 * 1000;
const UPDATE_NET_POLL_MS = Number(updateEnvHook('MUSE_MULTI_UPDATE_NET_POLL_MS')) || 60 * 1000;
let lastUpdateCheckStartedAt = 0;
let lastUpdateCheckFailed = false;
let updateCheckInFlight = false;
let wasOnline = null; // net.isOnline() transition tracking
let updateNetPollTimer = null;
let settingsOpen = false; // v1.0.4: while the Settings modal is open,
// the views must be hidden — a WebContentsView is a native overlay that
// sits ON TOP of all renderer DOM, so a positioned view would cover the
// modal and the user could not read or click it. layoutViews() hides the
// views while it is open. (The login gate needs no such rule: views are
// not even created until login succeeds.)

function statePath() { return path.join(app.getPath('userData'), 'muse-multi-state.json'); }
function stateBackupPath() { return statePath() + '.bak'; }
function loginPath() { return path.join(app.getPath('userData'), 'muse-multi-login.json'); }

// ------------------------------------------------------------------- login
// One login per install. The password is stored ONLY as a scrypt hash with
// a random per-install salt — never plain text. Verification recomputes
// the hash and compares in constant time. A missing/unreadable login file
// means "no login yet" and the app shows the create-login screen; the file
// is written atomically like the state file.
function loadLoginRecord() {
  try {
    const rec = JSON.parse(fs.readFileSync(loginPath(), 'utf8'));
    if (rec && typeof rec.id === 'string' && rec.id && typeof rec.salt === 'string' && typeof rec.hash === 'string') {
      loginRecord = rec;
      return;
    }
  } catch { /* no login yet */ }
  loginRecord = null;
}
function saveLoginRecord(rec) {
  const tmp = loginPath() + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(rec, null, 2));
  fs.renameSync(tmp, loginPath());
  loginRecord = rec;
}
function hashPassword(password, saltHex) {
  return crypto.scryptSync(String(password), Buffer.from(saltHex, 'hex'), 64).toString('hex');
}
function verifyPassword(password, rec) {
  try {
    const expected = Buffer.from(rec.hash, 'hex');
    const actual = Buffer.from(hashPassword(password, rec.salt), 'hex');
    return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
  } catch { return false; }
}
function cacheLocalCredential(id, password) {
  // Store (or refresh) the local hashed credential. In local mode this IS
  // the login; in Firebase mode it is only the offline fallback, cached
  // after a successful Firebase login so the same ID + password still
  // opens the app with no network. One ID, one password, either way.
  const salt = crypto.randomBytes(16).toString('hex');
  // v1.0.77 login generation: preserved when id+password are the
  // same credential re-cached; a NEW generation when the password
  // or identity changes — companion sessions from the old
  // generation are invalidated (see companion auth()).
  const sameCredential = !!loginRecord && loginRecord.id === id
    && verifyPassword(password, loginRecord);
  const generation = sameCredential && loginRecord.generation
    ? loginRecord.generation : crypto.randomBytes(16).toString('hex');
  saveLoginRecord({
    algo: 'scrypt', createdAt: new Date().toISOString(), hash: hashPassword(password, salt),
    id, salt, version: 1, generation,
  });
}
function localCredentialMatches(id, password) {
  return !!loginRecord && loginRecord.id === id && verifyPassword(password, loginRecord);
}
// v1.0.76: once a local login record exists, ONLY that identity may
// log in. A different Firebase identity must never overwrite the
// local credential (account takeover / lockout of the owner).
function loginIdentityAllowed(email) {
  if (!loginRecord) return true;
  return String(email || '').trim().toLowerCase()
    === String(loginRecord.id || '').trim().toLowerCase();
}

// v1.0.15 local username->email alias cache (userData). Written after a
// successful email login / username set / profile download on this PC.
function aliasPath() { return path.join(app.getPath('userData'), 'muse-multi-alias.json'); }
function loadAliasCache() {
  try {
    const rec = JSON.parse(fs.readFileSync(aliasPath(), 'utf8'));
    const u = validUsername(rec && rec.username);
    const email = rec && typeof rec.email === 'string' && rec.email.includes('@') ? rec.email : null;
    aliasCache = u && email ? { username: u, email } : null;
  } catch { aliasCache = null; }
  return aliasCache;
}
function saveAliasCache() {
  if (!username || !accountEmail) return;
  aliasCache = { username, email: accountEmail };
  try {
    const dest = aliasPath();
    fs.writeFileSync(dest + '.tmp', JSON.stringify(aliasCache, null, 2));
    fs.renameSync(dest + '.tmp', dest);
  } catch {}
}

// v1.0.15 update-restart login skip (user request): a normal launch
// always asks the password, but the restart that installs an update
// must not. Before apply begins (force countdown expiry or manual
// Restart click), if logged in, write a one-time resume token:
// random token in one file, its sha256 hash + login id + target
// version + ~15min expiry in another. Never the password. The
// Firebase refresh token rides along ONLY encrypted with Electron
// safeStorage (DPAPI on Windows) when available, so the session can
// refresh after the restart; without it the app still enters with
// the local profile and a plain sync warning. Next launch consumes
// (deletes) the token immediately, valid or not.
function resumePaths() {
  const dir = app.getPath('userData');
  return {
    meta: path.join(dir, 'update-resume.json'),
    token: path.join(dir, 'update-resume.token'),
  };
}
function deleteResumeToken() {
  const p = resumePaths();
  for (const f of [p.meta, p.token]) { try { fs.rmSync(f, { force: true }); } catch {} }
}
function writeResumeToken(targetVersion) {
  if (!loggedIn || !loginId) return false;
  try {
    const token = crypto.randomBytes(32).toString('hex');
    const meta = {
      tokenHash: crypto.createHash('sha256').update(token).digest('hex'),
      loginId,
      email: accountEmail || (String(loginId).includes('@') ? loginId : null),
      username: username || null,
      targetVersion,
      createdAt: new Date().toISOString(),
      expiresAt: Date.now() + 60 * 60 * 1000, // v1.0.80: 60 min (was 15 — slow installs expired it, password asked)
      firebaseRefreshEncrypted: null,
    };
    if (firebaseSession && firebaseSession.refreshToken) {
      meta.firebaseRefreshEncrypted = encryptRefreshToken(firebaseSession.refreshToken);
    }
    const p = resumePaths();
    fs.writeFileSync(p.token, token, { mode: 0o600 });
    fs.writeFileSync(p.meta + '.tmp', JSON.stringify(meta, null, 2), { mode: 0o600 });
    fs.renameSync(p.meta + '.tmp', p.meta);
    logEvent('update-resume', null, `one-time resume token written for update to v${targetVersion} (expires in 60 min)`);
    return true;
  } catch (e) {
    deleteResumeToken();
    logEvent('update-resume', null, `could not write resume token: ${(e && e.message) || e} — login will be asked after restart`);
    return false;
  }
}
// Reads + ALWAYS deletes the token. Returns meta only when valid,
// unexpired, and the running version IS the target (update landed).
function consumeResumeToken() {
  const p = resumePaths();
  let meta = null;
  let token = null;
  try { meta = JSON.parse(fs.readFileSync(p.meta, 'utf8')); } catch {}
  try { token = fs.readFileSync(p.token, 'utf8').trim(); } catch {}
  if (!meta || !token) { deleteResumeToken(); return null; }
  const hash = crypto.createHash('sha256').update(token).digest('hex');
  const hashOk = typeof meta.tokenHash === 'string'
    && meta.tokenHash.length === hash.length
    && crypto.timingSafeEqual(Buffer.from(meta.tokenHash), Buffer.from(hash));
  if (!hashOk) { deleteResumeToken(); logEvent('update-resume', null, 'resume token invalid — normal login'); return null; }
  if (!meta.expiresAt || Date.now() > meta.expiresAt) {
    deleteResumeToken();
    logEvent('update-resume', null, 'resume token expired — normal login');
    return null;
  }
  if (meta.targetVersion !== app.getVersion()) {
    // v1.0.80: install did not land yet (old version reopened). Keep
    // the token when the target is still newer, so the retry that
    // does land reopens without the password; deleting it here was
    // why every failed attempt asked the password again.
    if (authEntry.isStrictlyNewer(meta.targetVersion, app.getVersion())) {
      logEvent('update-resume', null, `resume token for v${meta.targetVersion} kept — running v${app.getVersion()} (apply did not land yet, retry will skip login)`);
    } else {
      deleteResumeToken();
      logEvent('update-resume', null, `resume token for v${meta.targetVersion} but running v${app.getVersion()} — normal login`);
    }
    return null;
  }
  deleteResumeToken(); // one-time: consumed only on the landed version
  if (!meta.loginId) return null;
  return meta;
}

// v1.0.25: Firebase session must survive update-resume. Before, the
// refresh token only rode the one-time resume meta (encrypted) — if
// safeStorage was unavailable at that moment, or the session was
// already absent when the update was written, the session was lost
// forever and diagnostics/profile uploads pended silently. Now the
// refresh token is kept encrypted (safeStorage/DPAPI) in userData,
// refreshed silently on every app entry/resume, and if it is truly
// gone the app says so with a plain banner + one-click re-login
// (app use is never blocked). Never stored plain, never logged.
// Encryption for the stored refresh token: Electron safeStorage
// (DPAPI on Windows) when available. Fallback (safeStorage missing,
// e.g. no OS keyring): AES-256-GCM with a key derived from this PC's
// login-record salt + userData path — never plain text, and the token
// alone in the file is useless without this PC's login record. This
// fallback exists because safeStorage unavailability is exactly how
// the session was being lost across update restarts.
function refreshFallbackKey() {
  const salt = (loginRecord && loginRecord.salt) || 'muse-multi';
  return crypto.scryptSync(`muse-multi-refresh:${app.getPath('userData')}`, salt, 32);
}
function encryptRefreshToken(token) {
  if (safeStorage && typeof safeStorage.isEncryptionAvailable === 'function'
    && safeStorage.isEncryptionAvailable()) {
    return 'ss:' + safeStorage.encryptString(token).toString('base64');
  }
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', refreshFallbackKey(), iv);
  const data = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  return 'aes:' + Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64');
}
function decryptRefreshToken(enc) {
  const str = String(enc || '');
  if (str.startsWith('ss:')) {
    return safeStorage.decryptString(Buffer.from(str.slice(3), 'base64'));
  }
  if (str.startsWith('aes:')) {
    const raw = Buffer.from(str.slice(4), 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', refreshFallbackKey(), raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
  }
  // Legacy v1.0.15-1.0.24 resume meta: bare base64 safeStorage blob.
  return safeStorage.decryptString(Buffer.from(str, 'base64'));
}
function firebaseSessionPath() {
  return path.join(app.getPath('userData'), 'muse-multi-firebase-session.json');
}
function saveFirebaseSession() {
  try {
    if (!firebaseSession || !firebaseSession.refreshToken) return;
    const rec = {
      uid: firebaseSession.uid || null,
      email: firebaseSession.email || accountEmail || null,
      refreshEncrypted: encryptRefreshToken(firebaseSession.refreshToken),
      savedAt: new Date().toISOString(),
    };
    fs.writeFileSync(firebaseSessionPath() + '.tmp', JSON.stringify(rec, null, 2), { mode: 0o600 });
    fs.renameSync(firebaseSessionPath() + '.tmp', firebaseSessionPath());
  } catch {}
}
function loadStoredRefreshToken() {
  try {
    const rec = JSON.parse(fs.readFileSync(firebaseSessionPath(), 'utf8'));
    if (!rec || !rec.refreshEncrypted) return null;
    return {
      refreshToken: decryptRefreshToken(rec.refreshEncrypted),
      email: rec.email || null,
    };
  } catch { return null; }
}
let firebaseSessionCheck = null;
async function ensureFirebaseSession(reason) {
  if (!firebaseConfig) {
    // v1.0.26: config missing must still surface the dashboard banner
    // (Hermes live: diagnostics failed on update resume, no banner).
    cloudSessionMissing = true;
    syncStatus = 'Cloud login not set up on this copy — profile sync and diagnostics log upload are off until the Firebase config is pasted in Settings.';
    logEvent('firebase-session', null, `missing (${reason || 'check'}) — no cloud config on this copy; banner shown, app use not blocked`);
    pushState();
    return null;
  }
  if (firebaseSession && firebaseSession.expiresAt > Date.now() + 5 * 60 * 1000) {
    cloudSessionMissing = false;
    logEvent('firebase-session', null, `present (${reason || 'check'})`);
    return firebaseSession;
  }
  // v1.0.27: a session that exists but is expired / near expiry is
  // refreshed from its refresh token (resume/focus path), not trusted
  // until an upload fails with it.
  const expiringRefresh = firebaseSession && firebaseSession.refreshToken
    ? firebaseSession.refreshToken : null;
  if (firebaseSessionCheck) return firebaseSessionCheck;
  firebaseSessionCheck = (async () => {
    const stored = loadStoredRefreshToken();
    const refreshToken = expiringRefresh || (stored && stored.refreshToken);
    if (refreshToken) {
      try {
        const fresh = await firebase.refreshIdToken(firebaseConfig, refreshToken);
        firebaseSession = { ...fresh, email: (stored && stored.email) || accountEmail };
        accountEmail = accountEmail || firebaseSession.email || null;
        cloudSessionMissing = false;
        saveFirebaseSession(); // persist rotated refresh token
        logEvent('firebase-session', null, `refreshed from stored token (${reason || 'check'})`);
        syncStatus = 'Profile sync: on (Firebase) — session restored.';
        pushState();
        // Flush anything that pended while the session was absent.
        uploadDiagnosticsLog('firebase session restored', { force: true });
        uploadEventSummaries('firebase session restored');
        scheduleProfileUpload();
        return firebaseSession;
      } catch (e) {
        logEvent('firebase-session', null,
          `stored refresh failed (${(e && e.code) || (e && e.message) || e}) — cloud login needed once`);
      }
    }
    cloudSessionMissing = true;
    syncStatus = 'Cloud login expired — log in once to resume sync and log upload. The app keeps working meanwhile.';
    logEvent('firebase-session', null, `missing (${reason || 'check'}) — banner shown, app use not blocked`);
    pushState();
    return null;
  })();
  try { return await firebaseSessionCheck; } finally { firebaseSessionCheck = null; }
}

// ------------------------------------------------------------- profile sync
function currentProfile() {
  return buildProfile({
    accounts: ACCOUNTS, alwaysAllow: [...alwaysAllow], autoFront, delays,
    approvalSweep, approvalSweepMinutes, instantUiUpdates, advancedMode,
    language, layout, pinnedSets, priorityMode, priorityOrder,
    sleepInactive, soundOn, starred: [...starred], templates, theme,
    userId: firebaseSession ? firebaseSession.uid : loginId,
    username,
  });
}
function applyDownloadedProfile(profile) {
  const clean = sanitizeProfile(profile);
  if (clean.accounts.length) {
    // Replace the account list in place (ACCOUNTS is const). Partitions
    // come from the profile and stay persist:muse-<id> — renaming one
    // would log that account out, so they are carried over exactly.
    // v1.0.56: a downloaded profile with generic/null names must never
    // erase local auto/manual names, and local accounts missing from an
    // older remote profile are kept instead of dropped.
    const mergedAccounts = accountsStore.mergeProfileAccounts(ACCOUNTS, clean.accounts);
    ACCOUNTS.length = 0;
    for (const a of mergedAccounts.slice(0, MAX_ACCOUNTS)) { // v1.0.27 Lite cap
      ACCOUNTS.push({ ...a, needsAllow: false });
    }
    clearFalseAutoNames('profile download');
    saveAccounts();
  }
  const known = new Set(ACCOUNTS.map(a => a.id));
  priorityOrder = (clean.priorityOrder || []).filter(id => known.has(id));
  for (const a of ACCOUNTS) if (!priorityOrder.includes(a.id)) priorityOrder.push(a.id);
  if (!known.has(focusedId)) focusedId = priorityOrder[0];
  if (clean.layout) layout = clampLayout(clean.layout); // v1.0.27 Lite
  alwaysAllow = new Set((clean.alwaysAllow || []).filter(id => known.has(id)));
  delays = clean.delays || {};
  pinnedSets = { A: null, B: null, C: null, ...(clean.pinnedSets || {}) };
  if (Array.isArray(clean.templates) && clean.templates.length) templates = clean.templates;
  autoFront = clean.autoFront !== false;
  if (typeof clean.approvalSweep === 'boolean') approvalSweep = clean.approvalSweep;
  if ([1, 2, 5].includes(clean.approvalSweepMinutes)) approvalSweepMinutes = clean.approvalSweepMinutes;
  if (typeof clean.instantUiUpdates === 'boolean') instantUiUpdates = clean.instantUiUpdates;
  if (typeof clean.advancedMode === 'boolean') advancedMode = clean.advancedMode;
  soundOn = clean.soundOn !== false;
  sleepInactive = !!clean.sleepInactive;
  if (clean.language) language = clean.language;
  if (clean.theme) theme = clean.theme;
  if (clean.priorityMode) priorityMode = clean.priorityMode;
  if (Array.isArray(clean.starred)) starred = new Set(clean.starred.filter(id => known.has(id)));
  // v1.0.15: downloaded username updates the local alias cache so the
  // User ID works on this PC from the next login. An old profile with
  // no username never erases a locally set one.
  if (clean.username) { username = clean.username; saveAliasCache(); }
  // Local now equals remote: mark it uploaded so saveState() below does
  // not immediately send the same profile back (change-only uploads).
  lastUploadedProfileJson = profileJson(currentProfile());
  saveState();
}
function profileJson(profile) {
  const { updatedAt, ...rest } = profile; // timestamp alone is not a change
  return JSON.stringify(rest);
}
async function ensureFreshIdToken() {
  if (!firebaseSession) return null;
  if (Date.now() < firebaseSession.expiresAt - 60000) return firebaseSession.idToken;
  const fresh = await firebase.refreshIdToken(firebaseConfig, firebaseSession.refreshToken);
  firebaseSession = { ...firebaseSession, ...fresh };
  saveFirebaseSession(); // v1.0.25 rotated refresh token persists
  return firebaseSession.idToken;
}
// Change-only, debounced upload (free-tier friendly): called from
// saveState(), sends at most one write per burst of changes and only when
// the profile actually changed. A failed upload never blocks the app —
// it is reported in Diagnostics and retried on the next change.
async function uploadProfileNow() {
  if (!loggedIn || !firebaseConfig || !firebaseSession) return false;
  try {
    const profile = currentProfile();
    const json = profileJson(profile);
    if (json === lastUploadedProfileJson) return true;
    const idToken = await ensureFreshIdToken();
    await firebase.uploadProfileDoc(firebaseConfig, firebaseSession.uid, idToken, profile);
    lastUploadedProfileJson = json;
    recordEvent('profile_sync_success');
    syncStatus = `Profile sync: on (Firebase) — profile saved ${new Date().toLocaleTimeString()}.`;
    logEvent('profile-synced', null, 'Profile uploaded to Firestore');
    pushState();
    return true;
  } catch (e) {
    recordEvent('profile_sync_fail');
    syncStatus = `Profile sync: could not upload (${(e && e.message) || e}) — working with the local profile; will retry on the next change.`;
    logEvent('profile-sync-failed', null, `Profile upload failed: ${(e && e.message) || e}`);
    pushState();
    return false;
  }
}
function scheduleProfileUpload() {
  if (!loggedIn || !firebaseConfig || !firebaseSession) return;
  // Do NOT reset a pending timer: saveState() fires on unrelated state
  // changes too (Allow detections, view loads), and resetting would
  // starve the upload forever. The timer reads the latest profile when
  // it fires, so one pending upload always sends current state.
  if (uploadTimer) return;
  uploadTimer = setTimeout(() => { uploadTimer = null; uploadProfileNow(); }, 3000);
}
// On Firebase login: download the profile and apply it (same login on
// another PC → same profile). No document yet → seed it from this PC.
// Any failure leaves the local profile in place and says so — entry is
// never blocked on sync.
async function syncProfileOnLogin() {
  if (!firebaseConfig || !firebaseSession) return;
  try {
    const remote = await firebase.downloadProfileDoc(firebaseConfig, firebaseSession.uid, firebaseSession.idToken);
    if (remote) {
      applyDownloadedProfile(remote);
      recordEvent('profile_sync_success');
      syncStatus = `Profile sync: on (Firebase) — profile downloaded ${new Date().toLocaleTimeString()}.`;
      logEvent('profile-synced', null, 'Profile downloaded from Firestore and applied');
    } else {
      const profile = currentProfile();
      await firebase.uploadProfileDoc(firebaseConfig, firebaseSession.uid, firebaseSession.idToken, profile);
      lastUploadedProfileJson = profileJson(profile);
      recordEvent('profile_sync_success');
      syncStatus = `Profile sync: on (Firebase) — profile saved ${new Date().toLocaleTimeString()}.`;
      logEvent('profile-synced', null, 'No cloud profile yet — local profile uploaded');
    }
  } catch (e) {
    recordEvent('profile_sync_fail');
    syncStatus = `Profile sync: could not reach Firebase (${(e && e.message) || e}) — working with the local profile.`;
    logEvent('profile-sync-failed', null, `Profile download failed: ${(e && e.message) || e}`);
  }
}

// ------------------------------------------------------------------ view load
// v1.0.6 — back to the SIMPLE instant loading of v1.0.0–v1.0.2, at the
// user's explicit direction (2026-12-13): those versions opened
// instantly, all tiles together, Muse login pages instant. The
// v1.0.3/v1.0.4 "verified content" layer (view hidden until probes
// confirmed rendered content) is REMOVED — it is the prime suspect for
// tiles spinning 3–4 minutes on his Lenovo without ever showing, even
// though muse.ai loaded fine in Chrome. A successfully loading page is
// NEVER hidden by verification logic again.
//
// Model (v1.0.2): the WebContentsView is positioned IMMEDIATELY and the
// page is visible as it loads; all shown tiles load together. The tile
// header pill says "Loading…" until did-finish-load, then "✓ Loaded".
// Only a REAL failure (did-fail-load, renderer crash/hang, or a page
// that never finishes loading within 60s) hides the view and shows the
// plain-words error + Retry overlay — including the certificate
// issuer/subject message (v1.0.5). Background accounts load when first
// shown; once loaded they stay loaded (background-throttled).
// Statuses: 'sleeping' (not shown yet) → 'loading' → 'loaded' | 'failed'.
let viewLoad = new Map(); // id -> { status, error, everLoaded, url, lastError, certInfo, loadGen, loadStartedAt, loadedAt }
function viewLoadState(id) {
  return viewLoad.get(id) || { certInfo: null, error: null, everLoaded: false, lastError: null, loadGen: 0, loadStartedAt: null, status: 'sleeping', url: '' };
}
function setViewLoad(id, status, error, failKind) {
  const prev = viewLoadState(id);
  const terminal = status === 'loaded' || status === 'failed';
  viewLoad.set(id, {
    ...prev,
    error: error || null,
    everLoaded: prev.everLoaded || status === 'loaded',
    loadStartedAt: terminal ? null : prev.loadStartedAt,
    loadedAt: status === 'loaded' ? (prev.status === 'loaded' && prev.loadedAt ? prev.loadedAt : Date.now()) : null,
    status,
  });
  if (terminal && prev.status === 'loading' && prev.loadStartedAt) {
    const durationMs = Date.now() - prev.loadStartedAt;
    const secs = (durationMs / 1000).toFixed(1);
    logEvent('view-load-settled', id, `load ${status} after ${secs}s${error ? ` — ${error}` : ''}`);
    try {
      const counted = status === 'loaded'
        ? eventCounts.recordTileLoad(eventStore, app.getVersion(), durationMs, eventCounts.localDateKey(), accountForEvent(id))
        : eventCounts.recordTileLoadFail(eventStore, app.getVersion(), failKind || (isCertError(prev.lastError && prev.lastError.description) ? 'cert' : 'other'), eventCounts.localDateKey(), accountForEvent(id));
      if (counted) scheduleEventSave();
    } catch {}
  }
  pushState();
  layoutViews();
}
// v1.0.5 — certificate failures get their own plain-words message. On the
// user's PC every tile failed with ERR_CERT_COMMON_NAME_INVALID: the
// certificate presented for muse.ai did not match muse.ai, which means
// something on that PC or network is intercepting the connection (or the
// PC clock is wrong). The bad certificate's subject/issuer (captured by
// the certificate-error handler) are shown so the interceptor can be
// named from a screenshot. There is deliberately NO certificate bypass.
function isCertError(description) {
  return typeof description === 'string' && description.startsWith('ERR_CERT_');
}
function certErrorMessage(id) {
  const ci = viewLoadState(id).certInfo;
  const certLine = ci && (ci.subject || ci.issuer)
    ? ` Certificate: issued to ${ci.subject || '(unknown)'} by ${ci.issuer || '(unknown)'}.`
    : '';
  return 'The security certificate for muse.ai doesn\'t match. Something on this PC or network may be intercepting the connection.'
    + certLine
    + ' Check the PC\'s date and time. If a VPN or antivirus is running, try turning it off. Try a phone hotspot. Open muse.ai in Chrome — if Chrome also warns, it\'s the network, not this app.';
}
function loadFailureMessage(id, description) {
  if (isCertError(description)) return certErrorMessage(id);
  return `Couldn't load muse.ai (${description || 'network error'}). Check your internet connection and press Retry.`;
}
// Start (or restart) loading one tile NOW — all shown tiles together,
// no queue, no gating. The view is positioned immediately (layoutViews)
// and the page shows as it loads, exactly like v1.0.2. One honest
// watchdog remains: a page that NEVER finishes loading within 60s is a
// real failure and shows Retry instead of spinning forever. It never
// hides or blocks a page that is loading successfully.
// One navigation primitive for initial load, manual Retry/reload and
// return-to-chat. v1.0.28: the target is ALWAYS a verified muse.ai URL
// (a non-Muse target is replaced by last-good/home here, whatever the
// caller remembered), the timeout timer is stored per account and
// cancelled on success / failure / any newer navigation (no stale
// 60s timer firing late), and a return navigation caps at
// RETURN_TIMEOUT_MS (20s) then recovers to Muse home instead of
// sitting Failed. Initial load keeps the honest 60s cap.
function beginTileLoad(id, rawUrl, opts) {
  const acc = ACCOUNTS.find(a => a.id === id);
  if (!acc || !loggedIn) return false;
  const o = opts || {};
  const target = isGoodMuseUrl(rawUrl) ? normalizeUrl(rawUrl) : lastGoodOrHome(id);
  if (rawUrl && !isGoodMuseUrl(rawUrl)) {
    logEvent('return-target', id,
      `Muse ${id} refused to navigate to non-Muse URL ${String(rawUrl).slice(0, 80)}`
      + ` — using ${urlHostPath(target)} instead`);
  }
  cancelNavLoadTimer(id, 'new navigation');
  const view = ensureView(acc, o.reason || (visibleIds().includes(id) ? 'shown' : 'background'));
  if (!view) return false; // v1.0.77 background admission deferred at cap
  const st = viewLoadState(id);
  const gen = (st.loadGen || 0) + 1;
  viewLoad.set(id, { certInfo: null, error: null, everLoaded: st.everLoaded, lastError: null, loadGen: gen, loadStartedAt: Date.now(), status: 'loading', url: '' });
  pushState();
  layoutViews();
  const timeoutMs = o.timeoutMs || LOAD_CAP_MS;
  const timer = setTimeout(() => {
    const cur = viewLoadState(id);
    if (cur.loadGen !== gen || cur.status !== 'loading') return; // stale: superseded
    delete navLoadTimers[id];
    if (o.kind === 'return') {
      logEvent('return-to-chat', id,
        `Muse ${id} return timed out after ${Math.round(timeoutMs / 1000)}s — recovering to Muse home`);
      if (normalizeUrl(target) !== normalizeUrl(museHomeUrl())) {
        beginTileLoad(id, museHomeUrl(), { kind: 'return', timeoutMs: RETURN_TIMEOUT_MS });
        return;
      }
      setViewLoad(id, 'failed', 'Muse is taking too long to load (the page never finished loading). Check your internet connection and press Retry.', 'timeout');
      return;
    }
    logEvent('view-load-timeout', id, `page never finished loading within ${Math.round(timeoutMs / 1000)}s — marked failed so the tile shows Retry`);
    setViewLoad(id, 'failed', 'Muse is taking too long to load (the page never finished loading). Check your internet connection and press Retry.', 'timeout');
  }, timeoutMs);
  if (timer.unref) timer.unref();
  navLoadTimers[id] = { timer, gen, kind: o.kind || 'load' };
  try { view.webContents.loadURL(target); return true; } catch (e) {
    cancelNavLoadTimer(id, 'loadURL threw');
    logEvent('view-load-failed', id, `loadURL threw: ${(e && e.message) || e}`);
    setViewLoad(id, 'failed', 'Could not start loading Muse. Press Retry.', 'other');
    return false;
  }
}
function startLoad(id, force, reason) {
  const acc = ACCOUNTS.find(a => a.id === id);
  if (!acc || !loggedIn) return false;
  const st = viewLoadState(id);
  if (!force && ['loaded', 'loading', 'failed'].includes(st.status)) return true;
  logEvent('view-load-start', id, 'load started (v1.0.62 staggered on multi-tile startup)');
  // Retry/reload returns to the verified last-good chat, else home —
  // never an internal/error page.
  return beginTileLoad(id, lastGoodOrHome(id),
    { kind: 'load', reason: reason || (visibleIds().includes(id) ? 'shown' : 'background') });
}
// Wake shown tiles that have not loaded yet. v1.0.85: during the
// slow startup ramp a non-explicit sync only QUEUES shown tiles for
// the one-by-one ramp — it never force-loads them and never wakes
// hidden accounts. An explicit user action (click/layout) may load
// at once: that is the owner asking, not startup force.
function syncTileLoading(opts) {
  if (!loggedIn) return;
  if (startupRamp.active && !(opts && opts.explicit)) {
    for (const id of visibleIds()) {
      if (viewLoadState(id).status === 'sleeping'
          && !startupRamp.queue.includes(id)) startupRamp.queue.push(id);
    }
    for (const acc of ACCOUNTS) {
      if (visibleIds().includes(acc.id) || !views.has(acc.id)) continue;
      if (liteAwakeHidden.has(acc.id) || remoteLoginIds.has(acc.id)) continue;
      sleepAccountView(acc.id, 'not shown (Lite)');
    }
    pushState();
    layoutViews();
    return;
  }
  // v1.0.38: in tray (or hiding to it, or start-in-tray before the
  // first window show) shown tile views must NEVER be created here —
  // only the rotation batch (<= MAX_TRAY_LIVE total) may wake.
  if (inTray || trayHideInProgress || shownTilesDeferred) {
    ensureHiddenAlwaysAllowViews('sync-tray');
    pushState();
    layoutViews();
    return;
  }
  const shown = visibleIds();
  const windowVisible = !!(win && win.isVisible() && !win.isMinimized());
  // v1.0.62 light startup: shown tiles load STAGGERED (first at once,
  // rest 1.8s apart) — loading all shown tiles simultaneously on
  // start/update-restart caused black/white/Not Responding. A single
  // tile still loads instantly; auto-approve rotation is unchanged.
  const toLoad = [];
  for (const id of shown) {
    if (idleSleptShown.has(id) && !windowVisible) continue;
    if (idleSleptShown.has(id) && windowVisible) idleSleptShown.delete(id);
    if (viewLoadState(id).status === 'sleeping' && !staggerTimers.has(id)) toLoad.push(id);
  }
  for (const step of companionMod.staggerPlan(toLoad, 1800)) {
    if (!step.delayMs) { startLoad(step.id); continue; }
    const timer = setTimeout(() => {
      staggerTimers.delete(step.id);
      if (!loggedIn || inTray || trayHideInProgress || shownTilesDeferred) return;
      if (!visibleIds().includes(step.id)) return;
      if (viewLoadState(step.id).status === 'sleeping') startLoad(step.id);
      layoutViews({ push: false });
    }, step.delayMs);
    if (timer.unref) timer.unref();
    staggerTimers.set(step.id, timer);
  }
  if (toLoad.length > 1) {
    logEvent('lite', null,
      `light startup: ${toLoad.length} shown tiles loading staggered 1.8s apart (first at once), companion already listening`);
  }
  // v1.0.27 Lite: a view that is no longer shown sleeps (destroyed)
  // unless it is the hidden Always-Allow rotation wake currently
  // checking, or it is busy (countdown/click/hunt/sweep/return) or
  // has a pending Allow the user still has to act on. Login stays in
  // the partition; showing the account again reloads it.
  for (const acc of ACCOUNTS) {
    if (shown.includes(acc.id) || !views.has(acc.id)) continue;
    if (liteAwakeHidden.has(acc.id) || remoteLoginIds.has(acc.id)) continue;
    sleepAccountView(acc.id, 'not shown (Lite)');
  }
  ensureHiddenAlwaysAllowViews('sync');
  pushState();
  layoutViews();
}

function defaultDelay(id) { return delays[id] || 5; }
// v1.0.6 file logging: every event (load queue, failures with timings,
// update checks, auth, allows) is appended with a timestamp to
// userData/muse-multi.log so "check the logs, where is it stuck?" can
// actually be answered. Rotates at ~1 MB. Settings → Diagnostics shows
// the path + recent entries; Copy diagnostics includes them.
let recentLogLines = []; // ring buffer for Diagnostics (last 60)
let logBuffer = []; let logFlushTimer = null; // v1.0.86 async log (sync fs per event blocked main)
function flushLogBuffer() { logFlushTimer = null; if (!logBuffer.length) return;
  const lines = logBuffer.splice(0).join('\n') + '\n';
  try { const p = logFilePath();
    fs.stat(p, (e, st) => { const write = () => fs.appendFile(p, lines, () => {});
      if (!e && st.size > 1024 * 1024) fs.rename(p, p + '.old', write); else write(); });
  } catch {} }
function logFilePath() { return path.join(app.getPath('userData'), 'muse-multi.log'); }
function writeLogLine(line) {
  recentLogLines.push(line);
  // v1.0.16: an allow/update-failure line schedules a prompt (debounced)
  // diagnostics upload so the assistant can read what just happened.
  try { if (diagLog.isImportantLogLine(line)) scheduleDiagnosticsUpload('important log line'); } catch {}
  if (recentLogLines.length > 60) recentLogLines = recentLogLines.slice(-60);
  try {
    logBuffer.push(line);
    if (!logFlushTimer) { logFlushTimer = setTimeout(flushLogBuffer, 1000); if (logFlushTimer.unref) logFlushTimer.unref(); }
  } catch {}
}
function logEvent(type, id, text) {
  const at = new Date().toISOString();
  history.unshift({ at, id: id || null, text: text || '', type });
  if (history.length > 200) history = history.slice(0, 200);
  writeLogLine(`${at} [${type}]${id ? ` Muse ${id}:` : ''} ${text || ''}`);
}
// ---------------------------------------------------------- event counts
// v1.0.10: standard-app style feedback counting, designed to be invisible
// to the core. Counting only updates memory + a debounced small JSON file
// in userData; upload is one aggregated Firestore document per day and is
// fire-and-forget. Any failure here is silent in the UI and never blocks
// tiles, Allow, login, or updates. Payload: counts, tile-load timing
// totals, and the user's own account labels only — no chat text, Muse
// account emails, passwords, cookies, or URLs.
function eventStorePath() { return path.join(app.getPath('userData'), 'muse-multi-events.json'); }
function saveEventStore() {
  if (eventSaveTimer) { clearTimeout(eventSaveTimer); eventSaveTimer = null; }
  try {
    const dest = eventStorePath();
    fs.writeFileSync(dest + '.tmp', JSON.stringify(eventStore, null, 2));
    fs.renameSync(dest + '.tmp', dest);
  } catch {}
}
function scheduleEventSave() {
  if (eventSaveTimer) return;
  eventSaveTimer = setTimeout(saveEventStore, 500);
  if (eventSaveTimer.unref) eventSaveTimer.unref();
}
function loadEventStore() {
  try {
    eventStore = eventCounts.sanitizeStore(
      JSON.parse(fs.readFileSync(eventStorePath(), 'utf8')),
      app.getVersion(),
    );
  } catch {
    eventStore = eventCounts.sanitizeStore(null, app.getVersion());
  }
  // v1.0.15: explicit apply result file written by the apply step
  // (Electron-as-Node helper since v1.0.60) — {version, ok, error, at}.
  // Consumed (deleted) here so it counts exactly once; the pending
  // marker below remains the fallback when no result was written
  // (apply never ran / old version's apply step).
  let applyResult = null;
  try {
    const resultPath = path.join(app.getPath('userData'), 'update-apply-result.json');
    applyResult = JSON.parse(fs.readFileSync(resultPath, 'utf8'));
    fs.rmSync(resultPath, { force: true });
  } catch { applyResult = null; }
  if (applyResult && typeof applyResult.version === 'string') {
    if (applyResult.ok && applyResult.version === app.getVersion()) {
      eventCounts.recordCount(eventStore, app.getVersion(), 'update_installed');
      eventCounts.recordCount(eventStore, app.getVersion(), 'update_install_success');
      eventStore.updateFailStreak = 0;
      eventStore.lastUpdateFailure = null;
      updateInstallFailure = null;
      logEvent('update-applied', null, `v${applyResult.version} installed OK (apply result file)`);
    } else {
      const error = typeof applyResult.error === 'string' && applyResult.error
        ? applyResult.error.slice(0, 300)
        : `apply reported ok=${!!applyResult.ok} for v${applyResult.version} while running v${app.getVersion()}`;
      eventCounts.recordCount(eventStore, app.getVersion(), 'update_fail');
      eventCounts.recordCount(eventStore, app.getVersion(), 'update_install_fail');
      eventStore.updateFailStreak = (eventStore.updateFailStreak || 0) + 1;
      eventStore.lastUpdateFailure = {
        version: applyResult.version,
        at: typeof applyResult.at === 'string' ? applyResult.at : new Date().toISOString(),
        count: eventStore.updateFailStreak,
        error,
      };
      updateInstallFailure = { ...eventStore.lastUpdateFailure };
      logEvent('update-install-failed', null, `v${applyResult.version} apply failed: ${error}`);
    }
    if (eventStore.pendingUpdateVersion === applyResult.version) {
      eventStore.pendingUpdateVersion = null; // already counted above
    }
  }
  // An update install hands over to updater-apply and quits; success is
  // only known on the next launch. Pending marker + now running that
  // version = installed. Still on the old version = apply rolled back.
  if (eventStore.pendingUpdateVersion) {
    if (eventStore.pendingUpdateVersion === app.getVersion()) {
      eventCounts.recordCount(eventStore, app.getVersion(), 'update_installed');
      eventCounts.recordCount(eventStore, app.getVersion(), 'update_install_success');
      eventStore.updateFailStreak = 0;
      eventStore.lastUpdateFailure = null;
      updateInstallFailure = null;
    } else {
      // Apply rolled back (or never ran): count it, remember the
      // streak, and surface it honestly in the update control.
      eventCounts.recordCount(eventStore, app.getVersion(), 'update_fail');
      eventCounts.recordCount(eventStore, app.getVersion(), 'update_install_fail');
      eventStore.updateFailStreak = (eventStore.updateFailStreak || 0) + 1;
      const reason = 'the installer ran but the app reopened on the old version (install did not take, or an old shortcut/copy was reopened)';
      eventStore.lastUpdateFailure = {
        version: eventStore.pendingUpdateVersion,
        at: new Date().toISOString(),
        count: eventStore.updateFailStreak,
        error: reason,
      };
      updateInstallFailure = { ...eventStore.lastUpdateFailure };
    }
    eventStore.pendingUpdateVersion = null;
  } else if (eventStore.lastUpdateFailure
    && updater.isNewer(eventStore.lastUpdateFailure.version, app.getVersion())) {
    // A previous launch already recorded the failure; keep showing it
    // until the update installs or a newer version supersedes it.
    updateInstallFailure = {
      version: eventStore.lastUpdateFailure.version,
      count: eventStore.lastUpdateFailure.count || eventStore.updateFailStreak || 1,
      error: eventStore.lastUpdateFailure.error || null,
      at: eventStore.lastUpdateFailure.at || null,
    };
  }
  saveEventStore();
}
function accountForEvent(id) {
  const acc = ACCOUNTS.find(a => a.id === id);
  return acc ? { id: acc.id, label: acc.name } : null;
}
function recordEvent(key, accountId, detail) {
  try {
    if (eventCounts.recordCount(eventStore, app.getVersion(), key, 1, eventCounts.localDateKey(), accountForEvent(accountId), detail)) {
      scheduleEventSave();
    }
  } catch {}
}
// v1.0.19: count several fixed event names for one action (canonical +
// legacy names stay in sync). Fire-and-forget, like recordEvent.
// v1.0.20: only the first (canonical) name gets a timestamped log entry.
function recordEvents(keys, accountId) {
  keys.forEach((key, i) => recordEvent(key, accountId, i === 0 ? '' : false));
}
function usageReportPayload() {
  const days = eventCounts.recentDays(eventStore, app.getVersion(), 7);
  return {
    enabled: !!eventStore.enabled,
    lastUploadAt: eventStore.lastUploadAt,
    lastUploadStatus: eventStore.lastUploadStatus,
    reportText: eventCounts.formatReport(eventStore, app.getVersion()),
    recentEvents: eventCounts.recentEventLog(eventStore, 50),
    today: days[0],
    last7: days,
    last7Total: eventCounts.totalsForDays(days),
  };
}
async function uploadEventSummaries(reason) {
  if (!eventStore.enabled || !firebaseConfig || !firebaseSession) return false;
  if (eventUploadInFlight) return eventUploadInFlight;
  const run = (async () => {
    if (!eventCounts.pendingDays(eventStore, 1).length) return true;
    // Count the upload attempt BEFORE snapshotting, so the uploaded
    // summary already includes it and its signature stays stable (no
    // self-triggered re-upload loop).
    recordEvent('event_summary_upload');
    const pending = eventCounts.pendingDays(eventStore, 7);
    if (!pending.length) return true;
    try {
      const token = await ensureFreshIdToken();
      if (!token || !firebaseSession) throw new Error('no Firebase session');
      for (const summary of pending) {
        await firebase.uploadEventSummaryDoc(firebaseConfig, firebaseSession.uid, token, summary);
        eventStore.uploaded[summary.date] = eventCounts.signatureForDay(summary);
      }
      eventStore.lastUploadAt = new Date().toISOString();
      eventStore.lastUploadStatus = `Usage report uploaded to Firebase (${pending.length} day${pending.length === 1 ? '' : 's'}, ${reason}).`;
      saveEventStore();
      logEvent('event-summary-upload', null, 'event summary upload: yes');
      pushState();
      return true;
    } catch {
      // Offline / rules / quota: keep everything local and retry at the
      // next trigger (login, 6-hour timer, quit). Never popup, never block.
      eventStore.lastUploadStatus = 'Usage report is saved on this PC; Firebase upload will retry automatically.';
      saveEventStore();
      logEvent('event-summary-upload', null, 'event summary upload: no');
      pushState();
      return false;
    } finally {
      eventUploadInFlight = null;
    }
  })();
  eventUploadInFlight = run;
  return run;
}
function startEventUploadTimer() {
  if (eventUploadTimer) return;
  eventUploadTimer = setInterval(() => { uploadEventSummaries('6-hour check'); }, 6 * 60 * 60 * 1000);
  if (eventUploadTimer.unref) eventUploadTimer.unref();
}

function applyStateObject(s) {
  const known = new Set(ACCOUNTS.map(a => a.id));
  if (Array.isArray(s.priorityOrder)) {
    priorityOrder = s.priorityOrder.filter(id => known.has(id));
    for (const a of ACCOUNTS) if (!priorityOrder.includes(a.id)) priorityOrder.push(a.id);
  }
  if (s.layout) layout = clampLayout(s.layout); // v1.0.27 Lite max 4 shown (old 6/9 -> 4)
  if (Number.isInteger(s.nextAccountIdFloor)) nextAccountIdFloor = s.nextAccountIdFloor;
  if (typeof s.autoFront === 'boolean') autoFront = s.autoFront;
  if (typeof s.soundOn === 'boolean') soundOn = s.soundOn;
  if (typeof s.sleepInactive === 'boolean') sleepInactive = s.sleepInactive;
  if (s.priorityMode) priorityMode = s.priorityMode;
  if (Array.isArray(s.alwaysAllow)) alwaysAllow = new Set(s.alwaysAllow.filter(id => known.has(id)));
  if (s.delays && typeof s.delays === 'object') delays = s.delays;
  if (Array.isArray(s.starred)) starred = new Set(s.starred.filter(id => known.has(id)));
  if (s.pinnedSets && typeof s.pinnedSets === 'object') pinnedSets = { A: null, B: null, C: null, ...s.pinnedSets };
  if (Array.isArray(s.templates) && s.templates.length) templates = s.templates;
  if (s.language) language = s.language;
  if (s.theme) theme = s.theme;
  // v1.0.53 owner final rule: force update is zero-click, always. A saved
  // false (old toggle, restored profile) must never silently block it —
  // migrate both ON at startup and persist (saveState in loadState path
  // via forceUpdateFlagsOn below). Settings toggles remain visible and
  // can pause for the session, but the next startup turns them back ON.
  if (s.autoDownloadUpdates === false || s.autoInstallUpdates === false) {
    logEvent('update-force-on', null,
      'force update: saved auto-download/auto-install was OFF — turned back ON (zero-click update rule)');
  }
  autoDownloadUpdates = true;
  autoInstallUpdates = true;
  if (typeof s.uploadDiagnostics === 'boolean') uploadDiagnostics = s.uploadDiagnostics;
  if (typeof s.approvalSweep === 'boolean') approvalSweep = s.approvalSweep;
  if ([1, 2, 5].includes(s.approvalSweepMinutes)) approvalSweepMinutes = s.approvalSweepMinutes;
  if (typeof s.instantUiUpdates === 'boolean') instantUiUpdates = s.instantUiUpdates;
  if (typeof s.advancedMode === 'boolean') advancedMode = s.advancedMode;
  if (typeof s.companionEnabled === 'boolean') companionEnabled = s.companionEnabled;
  if (typeof s.companionLan === 'boolean') companionLan = s.companionLan;
  if (typeof s.companionTestMode === 'boolean' && process.env.MUSE_MULTI_MIRROR_TEST !== '1') companionTestMode = s.companionTestMode;
  // v1.0.56: old mirror-share OFF list is cleared/ignored — history is
  // for ALL accounts in the owner UI (see mirrorShareOff note above).
  if (Array.isArray(s.mirrorShareOff) && s.mirrorShareOff.length) {
    logEvent('mirror', null,
      `mirror share gate cleared: ${s.mirrorShareOff.length} account(s) were OFF — history now loads for all accounts`);
  }
  mirrorShareOff = new Set();
  // v1.0.56 name backup in state: restore real names over generic ones
  // (belt-and-braces beside the userData accounts file).
  if (Array.isArray(s.accountNames)) {
    const { accounts: renamed, merged } = accountsStore.mergeNonGenericNames(ACCOUNTS, s.accountNames);
    if (merged) {
      ACCOUNTS.length = 0;
      for (const a of renamed) ACCOUNTS.push(a);
      saveAccounts();
    }
  }
  if (typeof s.engineMode === 'boolean') engineMode = s.engineMode;
  if (typeof s.startInTray === 'boolean') startInTray = s.startInTray;
  if (typeof s.autoStartEngine === 'boolean') autoStartEngine = s.autoStartEngine;
  if ([0, 5, 10, 30].includes(s.idleSleepMinutes)) idleSleepMinutes = s.idleSleepMinutes;
  if (typeof s.engineNoticeShown === 'boolean') engineNoticeShown = s.engineNoticeShown;
  if (typeof s.trayDefaultV55 === 'boolean') trayDefaultV55 = s.trayDefaultV55;
  if (typeof s.foregroundV83 === 'boolean') foregroundV83 = s.foregroundV83;
  // v1.0.83 foreground migration (supersedes v1.0.55 tray-default):
  // force tray/engine-hidden OFF on every load, whatever older state
  // or a restored profile says. Shown tiles stay live (no idle
  // shown-tile sleep), so foreground auto-approve/sweep see them.
  if (!foregroundV83) {
    foregroundV83 = true;
    logEvent('engine', null,
      'foregroundV83 migration: engineMode=false startInTray=false idleSleep=never — window foreground always, no tray hidden (owner 2026-12-20)');
  }
  engineMode = false; startInTray = false; idleSleepMinutes = 0;
  inTray = false; shownTilesDeferred = false; trayHideInProgress = false;
  if (s.accountTiers && typeof s.accountTiers === 'object') {
    accountTiers = {};
    for (const [k, v] of Object.entries(s.accountTiers)) {
      if (known.has(Number(k)) && ['auto', 'active', 'low'].includes(v)) accountTiers[k] = v;
    }
  }
  if (s.accountPrevTiers && typeof s.accountPrevTiers === 'object') {
    accountPrevTiers = {};
    for (const [k, v] of Object.entries(s.accountPrevTiers)) {
      if (known.has(Number(k)) && ['active', 'low'].includes(v)) accountPrevTiers[k] = v;
    }
  }
  if (typeof s.allAutoApproveOn === 'boolean') allAutoApproveOn = s.allAutoApproveOn;
  if ([1, 3, 5, 10, 24].includes(s.lowTierHours)) lowTierHours = s.lowTierHours;
  if (s.tierLastSyncAt && typeof s.tierLastSyncAt === 'object') tierLastSyncAt = s.tierLastSyncAt;
  if (s.mirrorSeen && typeof s.mirrorSeen === 'object') historyStore.restoreSeen(s.mirrorSeen);
  // v1.0.65: restored extracted history (local userData only, never in
  // the Firebase profile) so update/restart serves the known chat
  // stale at once instead of 'No messages yet' while tiles re-render.
  if (s.mirrorHistory && typeof s.mirrorHistory === 'object') historyStore.restoreHistory(s.mirrorHistory);
  // v1.0.65: last-good chat URL persisted (sanitised) — after an update
  // restart tiles returned to muse.ai home (new-chat, no conversation
  // in DOM) instead of the conversation, so history read zero.
  if (s.lastGoodUrls && typeof s.lastGoodUrls === 'object') {
    // v1.0.82 migration: drop persisted chat entries that are not
    // conversation-shaped (home root poisoned by the composer check
    // in <=1.0.81); the next saveState persists the cleaned map.
    const migrated = mirrorHistory.migrateLastGoodUrls(s.lastGoodUrls.chat, s.lastGoodUrls.muse);
    for (const [k, v] of Object.entries(migrated.chat)) {
      if (known.has(Number(k)) && isGoodMuseUrl(v)) lastGoodChatUrl[Number(k)] = normalizeUrl(v);
    }
    for (const [k, v] of Object.entries(migrated.muse)) {
      if (known.has(Number(k)) && isGoodMuseUrl(v)) lastGoodMuseUrl[Number(k)] = normalizeUrl(v);
    }
  }
  // v1.0.5: the old optional PIN is gone (superseded by the mandatory
  // login gate). A pinHash left in an older state file is simply ignored
  // here and dropped on the next save; accounts/settings are untouched.
  if (s.activity && typeof s.activity === 'object') activity = s.activity;
  if (Array.isArray(s.history)) history = s.history.slice(0, 200);
  if (Array.isArray(s.scheduled)) scheduled = s.scheduled;
}
// State lives in Electron userData (muse-multi-state.json), NOT in the app
// folder — updating the app never resets it. Checked 2026-12-10 (v1.0.3):
// there is NO version migration and NO reset-on-update code path anywhere;
// the userData path (productName "Muse Multi") is identical across
// v1.0.0–1.0.3, so an update alone cannot lose Always Allow flags. The
// OFF 0/10 in the user's 12:37 photo therefore means either the user
// turned it off himself (one click on "Always Allow All" toggles all OFF)
// or the state file was lost/corrupted outside the app. Two guards added
// so a crash can no longer wipe settings: saveState writes atomically
// (temp file + rename, never a half-written file) and keeps a .bak copy
// of the last good state; loadState falls back to the backup when the
// main file is missing or unparseable.
function loadState() {
  for (const p of [statePath(), stateBackupPath()]) {
    try {
      applyStateObject(JSON.parse(fs.readFileSync(p, 'utf8')));
      if (p !== statePath()) console.warn('loadState: main state file unreadable, restored from backup');
      saveState(); // v1.0.53 persist force-update ON migration at once
      return;
    } catch { /* try the next file, then defaults */ }
  }
  /* first run — defaults stand */
}
// v1.0.77 perf: saveState is DEBOUNCED/coalesced (300ms). It used to
// serialize the whole state (incl. persisted history for up to 100
// profiles) + copy .bak + rename on EVERY call — tier changes, history
// reads and toggles fired it many times a second. Bursts now write
// once. flushSaveState() is the synchronous path for quit/update/
// window-close, where the write must land before the process goes.
let saveStateTimer = null;
let saveStateDirty = false;
function saveState() {
  saveStateDirty = true;
  if (saveStateTimer) return; // coalesce: pending write reads latest state
  saveStateTimer = setTimeout(() => { saveStateTimer = null; flushSaveState(); }, 300);
  if (saveStateTimer.unref) saveStateTimer.unref();
}
function flushSaveState() {
  if (saveStateTimer) { clearTimeout(saveStateTimer); saveStateTimer = null; }
  if (!saveStateDirty) return;
  saveStateDirty = false;
  try {
    const data = JSON.stringify({
      activity, alwaysAllow: [...alwaysAllow], autoFront, delays, history,
      language, layout, pinnedSets, priorityMode, priorityOrder,
      autoDownloadUpdates, autoInstallUpdates, uploadDiagnostics, approvalSweep, approvalSweepMinutes, instantUiUpdates, advancedMode, companionEnabled, companionLan, companionTestMode, scheduled, sleepInactive, soundOn, starred: [...starred], templates, theme,
      mirrorShareOff: [], mirrorSeen: historyStore.serializeSeen(),
      mirrorHistory: historyStore.serializeHistory(), // v1.0.65 local only
      lastGoodUrls: { chat: lastGoodChatUrl, muse: lastGoodMuseUrl },
      accountNames: ACCOUNTS.map(a => ({ id: a.id, name: a.name, autoName: a.autoName || null, nameSource: a.nameSource || null })),
      engineMode, startInTray, autoStartEngine, idleSleepMinutes, engineNoticeShown, trayDefaultV55, foregroundV83,
      accountTiers, accountPrevTiers, allAutoApproveOn, lowTierHours, tierLastSyncAt,
      nextAccountIdFloor,
    }, null, 2);
    const tmp = statePath() + '.tmp';
    fs.writeFileSync(tmp, data);
    try { updater.fsyncFileSync(tmp); } catch {} // v1.0.77 fsync before rename
    try {
      if (fs.existsSync(statePath())) fs.copyFileSync(statePath(), stateBackupPath());
    } catch {}
    fs.renameSync(tmp, statePath());
  } catch (e) { console.error('saveState failed', e); }
  scheduleProfileUpload(); // no-op unless logged in via Firebase
}
function touchActivity(id, kind) {
  const a = activity[id] || (activity[id] = { allows: 0, comments: 0, lastActive: null });
  if (kind === 'comment') a.comments += 1;
  if (kind === 'allow') a.allows += 1;
  a.lastActive = new Date().toISOString();
}

// ------------------------------------------------------------- view/layout
function visibleIds() {
  if (layout === 1) return [focusedId];
  return priorityOrder.slice(0, layout);
}
function gridDims(n) {
  if (n === 1) return { cols: 1, rows: 1 };
  if (n === 2) return { cols: 2, rows: 1 };
  if (n === 3) return { cols: 3, rows: 1 };
  if (n === 4) return { cols: 2, rows: 2 };
  return { cols: 3, rows: 2 }; // 5 shown
}
// v1.0.77 just-installed entry window: marker version == current,
// strictly newer than last entered (or legacy null), within 72h.
function justInstalledActive() {
  return diagState.justInstalledVersion === app.getVersion()
    && authEntry.markerFresh(diagState.justInstalledAt, Date.now())
    && (!diagState.lastSeenVersion
      || authEntry.isStrictlyNewer(app.getVersion(), diagState.lastSeenVersion));
}
function authPayload() {
  return {
    firebase: !!firebaseConfig, // a valid firebase-config.json is present
    loginExists: !!loginRecord,
    loggedIn,
    loginId: loggedIn ? loginId : null,
    // v1.0.15 Account section: current email + User ID (logged-in only;
    // nothing about the account is exposed on the login screen).
    email: loggedIn ? (accountEmail || (firebaseConfig && loginId && loginId.includes('@') ? loginId : null)) : null,
    username: loggedIn ? (username || (!firebaseConfig ? loginId : null)) : null,
    syncStatus, // human-readable profile-sync state for Diagnostics
    // v1.0.25: cloud session state for banner + Diagnostics (yes/no only)
    configPresent: !!firebaseConfig,
    sessionPresent: !!firebaseSession,
    cloudSessionMissing: !!(loggedIn && !firebaseSession),
    cloudConfigMissing: !!(loggedIn && !firebaseConfig),
    cloudRelogin,
    // v1.0.45: manual install-over (existing local login + version
    // changed since last run) — Cancel on the gate enters the app.
    installOverEntry: !loggedIn && authEntry.hasLoginRecord(loginRecord)
      && (authEntry.versionChangedSinceLastRun(diagState.lastSeenVersion, app.getVersion())
        || justInstalledActive()),
  };
}
function statePayload() {
  // Before login the renderer gets only what the login screen needs
  // (auth state, theme, language, version) — no account list, no profile,
  // and the views do not exist yet, so there is nothing to enter.
  if (!loggedIn) {
    return {
      accounts: [], activity: {}, allowDebug: {}, alwaysAllow: [], autoAllowLog: [], autoFront,
      auth: authPayload(), delays: {}, focusedId, history: [], language, layout,
      needsAllow: [], noButton: {}, pinnedSets: { A: null, B: null, C: null },
      priorityMode, priorityOrder: [], queue: [], scheduled: [], sleepInactive,
      autoDownloadUpdates, autoInstallUpdates, uploadDiagnostics, approvalSweep, approvalSweepMinutes, instantUiUpdates, advancedMode, soundOn, starred: [], templates: [], theme, engineMode, startInTray, autoStartEngine, idleSleepMinutes, autoApprovePaused, update: updateState, usageReport: null, version: app.getVersion(), uiVersion: currentUiVersion(), uiSource: activeUiSource, lastUiUpdate, viewLoad: {}, diagnostics: { logPath: '', recentLog: [], tileScan: {}, uploadStatus: '', ui: uiDiagnostics(), ram: null },
    };
  }
  return {
    accounts: ACCOUNTS.map(a => ({ autoName: a.autoName || null, baseName: `Muse ${a.id}`, color: a.color, group: a.group, id: a.id, name: accountDisplayName(a), nameSource: a.nameSource || null, partition: a.partition, mirrorShare: true, needsLogin: !!a.needsLogin, tier: tierOf(a.id) })),
    activity, allowDebug, alwaysAllow: [...alwaysAllow], autoAllowLog: autoAllowLog.slice(-20), autoFront,
    auth: authPayload(),
    delays, focusedId, history: history.slice(0, 30), language, layout,
    needsAllow: ACCOUNTS.filter(a => a.needsAllow).map(a => a.id),
    noButton,
    pinnedSets, priorityMode, priorityOrder, queue: queue.map(q => ({ at: q.at, id: q.id, snoozedUntil: q.snoozedUntil })),
    autoDownloadUpdates, autoInstallUpdates, uploadDiagnostics, approvalSweep, approvalSweepMinutes, instantUiUpdates, advancedMode, companionEnabled, companionLan, companionTestMode, scheduled, sleepInactive, soundOn, starred: [...starred], templates, theme,
    engineMode, startInTray, autoStartEngine, idleSleepMinutes, autoApprovePaused, engine: engineStatus(), lowTierHours,
    update: updateState,
    usageReport: usageReportPayload(),
    version: app.getVersion(),
    uiVersion: currentUiVersion(), uiSource: activeUiSource, lastUiUpdate,
    diagnostics: { install: installInfo(), logPath: logFilePath(), recentLog: recentLogLines.slice(-30), tileScan: tileScanLatest, tileViews: visibleIds().map(id => tileViewState(id)), uploadStatus: diagUploadStatus, uploadInfo: { ...diagUploadInfo, configPresent: !!firebaseConfig, sessionPresent: !!firebaseSession, toggleOn: !!uploadDiagnostics, pending: !!diagState.pending }, ui: uiDiagnostics(), ram: lastRamMetrics },
    lite: liteStats(), // v1.0.27 saved/shown/live/sleeping counts
    approvalAgent: approvalAgentStatusPayload(), // v1.0.85 built-in free agent
    startup: { rampActive: startupRamp.active, queued: [...startupRamp.queue],
      loadedCount: startupRamp.loadedCount }, // v1.0.85 slow startup
    viewLoad: Object.fromEntries([...viewLoad.entries()].map(([id, v]) => [id, { certInfo: v.certInfo, error: v.error, lastError: v.lastError, status: v.status, url: v.url }])),
  };
}
let pushStateTimer = null;
function pushState() { // v1.0.86 coalesce: bursts (layout/log/timers) -> 1 send/200ms, no renderer flood/hang
  if (!win || pushStateTimer) return;
  pushStateTimer = setTimeout(() => { pushStateTimer = null;
    try { if (win && !win.isDestroyed()) win.webContents.send('state', statePayload()); } catch {} }, 200);
  if (pushStateTimer.unref) pushStateTimer.unref();
}
function pushStateNow() { if (pushStateTimer) { clearTimeout(pushStateTimer); pushStateTimer = null; }
  try { if (win && !win.isDestroyed()) win.webContents.send('state', statePayload()); } catch {} }

// --------------------------------- hidden Always-Allow accounts
// v1.0.23: hidden Always-Allow-ON accounts must still auto-approve
// while not on screen. v1.0.27 Lite changes HOW, for RAM: they are no
// longer all live offscreen at once. Up to 100 profiles can be saved,
// only 1-5 tiles are shown, and hidden ON accounts WAKE in rotation
// (hidden batch <=2 — peak live views = shown5 + hidden2 = 7 max, never
// one view per saved profile), run their approval check (direct
// detection + tile-scan + full sweep), then SLEEP: the view is
// destroyed and only the on-disk partition (login) remains. Hidden
// OFF accounts never get a view. Shown tiles stay live; there is no
// idle sleep for a shown tile. Honest trade-off: with very many
// hidden ON accounts the rotation cycle is longer than the sweep
// interval (each wake takes load + check time) — the [lite] log line
// names the cycle estimate instead of pretending otherwise.
const HIDDEN_OFFSCREEN_BOUNDS = { x: -1400, y: 0, width: 1000, height: 750 };
const HIDDEN_LOAD_STAGGER_MS = Number(process.env.MUSE_MULTI_HIDDEN_STAGGER_MS) || 3000;
const HIDDEN_SWEEP_STAGGER_MS = Number(process.env.MUSE_MULTI_HIDDEN_SWEEP_STAGGER_MS) || 10000;
const LITE_WAKE_LOAD_TIMEOUT_MS = Number(process.env.MUSE_MULTI_LITE_WAKE_LOAD_MS) || 45000; // test hook
const LITE_WAKE_SETTLE_MS = Number(process.env.MUSE_MULTI_LITE_WAKE_SETTLE_MS) || 120000; // test hook
let hiddenCreatedViews = new Set(); // legacy name: ids woken only for hidden auto-approve
let hiddenLoadTimers = new Map(); // id -> timer (legacy stagger, kept for cleanup paths)
let hiddenRotationIndex = 0;
let hiddenRotationNextAt = 0;
let hiddenFailedRetryAt = {}; // id -> last failed-load retry
let liteAwakeHidden = new Set(); // ids currently woken for a hidden check
let liteWakeNextAt = {}; // id -> earliest next rotation wake
let liteWakePriority = []; // ids to wake first (just turned ON / manual)
let liteLastWakeAt = {}; // id -> last wake start
let liteWakeStarts = {}; // v1.0.77 id -> recent wake starts (measured cycle, not configured)
let tierYieldLogAt = 0; // v1.0.77 throttle for tier-yield log lines
let tierSchedulerStartedAt = 0; // v1.0.77 overdue baseline for never-synced tiers
function measuredCycleLabel() {
  const ms = engineLogic.measuredCycleMs(liteWakeStarts);
  return ms ? `measured cycle ~${Math.max(1, Math.round(ms / 60000))}m`
    : `cycle not yet measured (configured ${Math.max(1, Math.round(autoCycleMs() / 60000))}m)`;
}
// v1.0.77 tier starvation: active/low overdue >2x interval must not
// wait forever behind the auto rotation filling every tray slot.
function overdueTierRows(now) {
  return engineLogic.overdueTierAccounts(ACCOUNTS.map(a => ({
    id: a.id, tier: tierOf(a.id),
    lastSyncAt: tierLastSyncAt[a.id] || tierSchedulerStartedAt || 0,
    intervalMs: tierIntervalMs(tierOf(a.id)),
    hidden: isHiddenAccount(a.id), live: views.has(a.id),
  })), now || Date.now(), 2);
}
// v1.0.77 single admission count: views.size is THE live count for
// ensureView and ensureViewLoaded alike. Cap: tray total 2, else
// shown (chosen layout, <=5) + hidden batch 2, maxLive 7.
function liveCap() {
  if (trayCapActive()) return MAX_TRAY_LIVE;
  return Math.min(engineLogic.MAX_LIVE_VIEWS, visibleIds().length + MAX_HIDDEN_WAKE);
}
function admissionFor(id, reason) {
  const explicit = visibleIds().includes(id) && !idleSleptShown.has(id)
    || mirrorLeasedIds.has(id) || remoteLoginIds.has(id)
    || engineLogic.isExplicitWakeReason(reason);
  return { ...engineLogic.admissionDecision(
    { live: views.size, cap: liveCap(), explicit }), explicit, cap: liveCap() };
}
// Rotation yields to explicit leases / overdue tiers: sleep one
// non-busy rotation (then tier) view that no client leases.
function yieldRotationSlot(forId, why) {
  const candidates = [...liteAwakeHidden, ...tierAwake]
    .filter(id => id !== forId && views.has(id) && !accountBusy(id)
      && !mirrorLeasedIds.has(id) && !remoteLoginIds.has(id)
      && !(visibleIds().includes(id) && !idleSleptShown.has(id)));
  for (const otherId of candidates) {
    if (sleepAccountView(otherId, `yielded slot (${why})`)) {
      logEvent('engine', otherId,
        `rotation yielded profile=${otherId} — slept so ${why} `
        + `(live=${views.size} cap=${liveCap()} shown5+hidden2, tray<=${MAX_TRAY_LIVE})`);
      return true;
    }
  }
  return false;
}
function isHiddenAccount(id) {
  return loggedIn && (!visibleIds().includes(id) || idleSleptShown.has(id));
}
function hiddenAlwaysAllowIds() {
  const shown = visibleIds();
  // Priority order first, so the accounts the user ranked highest are
  // checked earliest in each rotation cycle.
  return priorityOrder.filter(id => alwaysAllow.has(id)
    && (!shown.includes(id) || idleSleptShown.has(id))
    && ACCOUNTS.some(a => a.id === id));
}
// v1.0.36 hard live-pool cap: shown tiles (<=5) + hidden Always-Allow
// rotation batch (<=2 concurrent wakes) = shown5+hidden2, maxLive 7.
// Every other saved profile is
// asleep with NO view (login only on disk) — 100 profiles cost the
// same live RAM as 10.
const MAX_HIDDEN_WAKE = engineLogic.MAX_HIDDEN_WAKE; // 2 hidden wakes; shown5+hidden2=7
// v1.0.38: explicit tray state only. Window visibility/minimized no
// longer counts as tray — peakTrayLive is measured from the moment
// tray state is entered (shown views already unloaded, or never
// created on the start-in-tray path), never during the unload.
function windowInTray() {
  return inTray;
}
// The tray live CAP applies slightly earlier than peak accounting:
// while a hide unload is running no new view may wake past the cap.
function trayCapActive() {
  return inTray || trayHideInProgress || shownTilesDeferred;
}
function liteSlots() {
  // v1.0.37: in tray the TOTAL live cap is MAX_TRAY_LIVE (2), so the
  // rotation batch shrinks by any non-rotation view still live (e.g.
  // a deferred unload). Window open: shown<=5 + wake batch<=2 (maxLive 7).
  if (!trayCapActive()) return MAX_HIDDEN_WAKE;
  const nonRotationLive = [...views.keys()].filter(id => !liteAwakeHidden.has(id)).length;
  return Math.max(0, MAX_TRAY_LIVE - nonRotationLive);
}
function noteEngineLive(reason) {
  const st = liteStats();
  if (st.live > peakLiveViews) peakLiveViews = st.live;
  if (windowInTray() && st.live > peakTrayLiveViews) peakTrayLiveViews = st.live;
  const sig = `${st.live}/${st.sleeping}/${st.saved}/${windowInTray() ? 'tray' : 'open'}`;
  if (sig === lastEngineLiveSig) return;
  lastEngineLiveSig = sig;
  logEvent('engine', null,
    `live=${st.live} sleeping=${st.sleeping} saved=${st.saved} peakLive=${peakLiveViews} `
    + `peakTrayLive=${peakTrayLiveViews} tray=${windowInTray()} (${reason || 'change'})`);
  // v1.0.38: the ONLY allowed over-cap state is a deferred unload
  // (busy/pending/typing/mid-send) finishing safely — say so plainly
  // with the reason, every time the live count changes over cap.
  if (windowInTray() && st.live > MAX_TRAY_LIVE) {
    const reasons = [...trayUnloadDeferred.entries()]
      .map(([id, r]) => `profile=${id}:${r}`).join(' ');
    logEvent('engine', null,
      `over-cap live=${st.live} maxTrayLive=${MAX_TRAY_LIVE} — deferred unload only `
      + `(${reasons || 'busy view finishing safely'}), retry until safe`);
  }
}
function liteStats() {
  const shown = visibleIds();
  const live = [...views.keys()];
  return {
    saved: ACCOUNTS.length,
    shown: shown.length,
    live: live.length,
    hiddenAwake: [...liteAwakeHidden].filter(id => views.has(id)).length,
    sleeping: ACCOUNTS.filter(a => !views.has(a.id)).length,
    maxShown: MAX_SHOWN_VIEWS,
    maxAccounts: MAX_ACCOUNTS,
    slots: liteSlots(),
    maxLive: engineLogic.MAX_LIVE_VIEWS, // shown5+hidden2 = 7
    idleSleptShown: [...idleSleptShown].filter(id => !views.has(id)).length,
    maxTrayLive: MAX_TRAY_LIVE, peakLive: peakLiveViews, peakTrayLive: peakTrayLiveViews,
    trayUnloadedShown: trayUnloadedShown.size, trayUnloadDeferred: trayUnloadDeferred.size,
    inTray, shownTilesDeferred,
  };
}
function accountBusy(id) {
  // v1.0.76: history extraction is busy too — sleep/rotation/update
  // must never destroy a view mid-extraction.
  return remoteLoginIds.has(id) || pendingCountdowns.has(id) || allowClickInProgress.has(id)
    || huntInProgress.has(id) || sweepInProgress.has(id)
    || returnInProgress.has(id) || sendInProgress.has(id)
    || historyExtractIds.has(id);
}
// Sleep one account: destroy its view, keep the partition/login on
// disk. Never sleeps a shown tile, a busy account, or one with a
// pending Allow still waiting for the user (needsAllow with no
// countdown running for an OFF account). Returns true if slept.
function sleepAccountView(id, reason) {
  if (!views.has(id)) return false;
  // Shown tiles stay live — except v1.0.36 idle-slept shown tiles
  // (window hidden; they join the hidden rotation instead).
  if (visibleIds().includes(id) && !idleSleptShown.has(id)) return false;
  if (remoteLoginIds.has(id)) return false; // v1.0.62 remote login in progress
  if (accountBusy(id)) return false;
  const acc = ACCOUNTS.find(a => a.id === id);
  if (acc && acc.needsAllow && !alwaysAllow.has(id)) return false;
  removeView(id);
  const prev = viewLoadState(id);
  viewLoad.set(id, { ...prev, status: 'sleeping', error: null, loadStartedAt: null });
  liteAwakeHidden.delete(id);
  hiddenCreatedViews.delete(id);
  logEvent('lite', id,
    `sleep Muse ${id} (${reason || 'Lite'}): view closed, login kept in ${acc ? acc.partition : 'partition'}; `
    + `${liteStats().live} live view(s), ${liteStats().sleeping} sleeping of ${ACCOUNTS.length} saved`);
  pushState();
  return true;
}
// v1.0.36 auto-approve tier rotation: hidden auto profiles are NOT
// all live — wake/check a small batch (<=2), approve if pending,
// sleep, next. Dues are staggered priority-wise so the full cycle
// covers every auto profile within the configured interval
// (approvalSweepMinutes 1|2, default 2; shown/working tiles may stay
// live and are checked in place).
function autoCycleMs() { return sweepIntervalMs(); }
function scheduleAutoRotation(reason) {
  const hidden = hiddenAlwaysAllowIds();
  if (!hidden.length) return;
  const pairs = Math.ceil(hidden.length / MAX_HIDDEN_WAKE);
  const slotMs = Math.floor(autoCycleMs() / pairs);
  const now = Date.now();
  hidden.forEach((id, i) => {
    const offset = Math.floor(i / MAX_HIDDEN_WAKE) * slotMs;
    // Keep an already-due/overdue check due; otherwise stagger.
    if (!liteWakeNextAt[id] || liteWakeNextAt[id] > now + autoCycleMs()) {
      liteWakeNextAt[id] = now + offset;
    }
  });
  for (const id of hidden) {
    logEvent('scan', id,
      `scheduled profile=${id} due=${new Date(liteWakeNextAt[id] || now).toISOString()} tier=auto (${reason || 'schedule'})`);
  }
  logEvent('tier', null,
    `auto-approve rotation: ${hidden.length} hidden profile(s), batch ${MAX_HIDDEN_WAKE}, `
    + `staggered dues, ${measuredCycleLabel()} (${reason || 'schedule'})`);
}
function ensureHiddenAlwaysAllowViews(reason) {
  if (!loggedIn || autoApprovePaused) return; // v1.0.36 tray pause
  // v1.0.85 slow startup: hidden accounts do not wake during the
  // ramp at all — the approval agent rotation starts after it.
  if (startupRamp.active) return;
  // Cleanup: an awake hidden account that became shown is just a tile
  // now; one turned OFF while hidden sleeps at once (RAM guard).
  for (const id of [...liteAwakeHidden]) {
    if (visibleIds().includes(id) && !idleSleptShown.has(id)) { liteAwakeHidden.delete(id); hiddenCreatedViews.delete(id); continue; }
    if (!alwaysAllow.has(id)) sleepAccountView(id, 'Always Allow OFF while hidden');
    // v1.0.64: a stuck rotation entry with no view (view destroyed
    // by another path) blocked that account's wake forever.
    if (!views.has(id) && !accountBusy(id)) { liteAwakeHidden.delete(id); hiddenCreatedViews.delete(id); }
  }
  const hidden = hiddenAlwaysAllowIds();
  if (!hidden.length) return;
  let slots = liteSlots();
  // v1.0.85 soft start: right after the ramp hidden wakes go one at
  // a time for a while, never a batch pile-up on a cold machine.
  if (Date.now() < startupSoftUntil) slots = Math.min(slots, 1);
  // v1.0.77: an active/low account overdue >2x its interval yields
  // ONE slot from rotation this tick (tray: 2 -> 1 rotation + 1 tier),
  // sleeping a non-busy rotation view if rotation already fills it.
  const overdue = overdueTierRows(Date.now());
  if (overdue.length && slots > 0) {
    slots = Math.max(0, slots - 1);
    const awakeNow = [...liteAwakeHidden].filter(id => views.has(id)).length;
    if (awakeNow > slots) yieldRotationSlot(overdue[0].id,
      `overdue ${overdue[0].tier} tier profile=${overdue[0].id} (${overdue[0].overdueRatio.toFixed(1)}x interval) gets a slot`);
    if (Date.now() - tierYieldLogAt > 60000) {
      tierYieldLogAt = Date.now();
      logEvent('tier', overdue[0].id,
        `tier starvation guard: profile=${overdue[0].id} ${overdue[0].tier} overdue `
        + `${overdue[0].overdueRatio.toFixed(1)}x interval — rotation yields one `
        + `${trayCapActive() ? 'tray' : 'hidden'} slot this tick (rotation slots=${slots})`);
    }
  }
  let awake = [...liteAwakeHidden].filter(id => views.has(id) || hiddenLoadTimers.has(id)).length;
  if (awake >= slots) return;
  const now = Date.now();
  // Priority wakes first (just turned ON), then round-robin by
  // priority order, skipping accounts not yet due for their next check.
  const queue = [];
  for (const id of liteWakePriority) if (hidden.includes(id) && !queue.includes(id)) queue.push(id);
  for (let k = 0; k < hidden.length; k++) {
    const id = hidden[(hiddenRotationIndex + k) % hidden.length];
    if (!queue.includes(id)) queue.push(id);
  }
  for (const id of queue) {
    if (awake >= slots) break;
    if (liteAwakeHidden.has(id) || hiddenLoadTimers.has(id)) continue;
    // Already live (web lease / tier / deferred shown): checked in
    // place by the sweep tick + preload, parked full-size by
    // layoutViews — it must not consume a rotation slot or starve
    // the queue when tray slots are 0.
    if (views.has(id) && viewLoadState(id).status === 'loaded') continue;
    const due = liteWakePriority.includes(id) || now >= (liteWakeNextAt[id] || 0);
    if (!due) continue;
    liteWakePriority = liteWakePriority.filter(x => x !== id);
    const idx = hidden.indexOf(id);
    if (idx >= 0) hiddenRotationIndex = (idx + 1) % hidden.length;
    awake += 1;
    wakeHiddenAccount(id, reason || 'rotation'); // async, sleeps itself after the check
  }
}
// Wake one hidden Always-Allow-ON account, check it, sleep it again.
// The check is the same evidence as before Lite: page load (preload
// direct detection runs), tile-scan labels, account-name scan, and —
// when the periodic check is on — the full approval sweep. It stays
// awake while a countdown/click/hunt/return settles, then sleeps.
async function wakeHiddenAccount(id, reason) {
  if (!loggedIn || liteAwakeHidden.has(id)) return false;
  const acc = ACCOUNTS.find(a => a.id === id);
  if (!acc || !alwaysAllow.has(id) || !isHiddenAccount(id)) return false;
  liteAwakeHidden.add(id);
  hiddenCreatedViews.add(id);
  liteLastWakeAt[id] = Date.now();
  liteWakeStarts[id] = [...(liteWakeStarts[id] || []), liteLastWakeAt[id]].slice(-4);
  const wakeStartedAt = liteLastWakeAt[id];
  let scanResult = 'checked';
  const hiddenCount = hiddenAlwaysAllowIds().length;
  logEvent('lite', id,
    `wake Muse ${id} for hidden Always-Allow check (${reason || 'rotation'}); `
    + `${hiddenCount} hidden ON, ${liteSlots()} rotation slot(s), ${measuredCycleLabel()}; shown layout untouched`);
  logEvent('hidden-account', id,
    `check ${acc.name}: waking hidden Always-Allow account for its check, then it sleeps again (Lite)`);
  try {
    const st = viewLoadState(id).status;
    if (!views.has(id) || st === 'sleeping' || st === 'failed') {
      startLoad(id, st === 'failed', 'rotation');
      layoutViews({ push: false }); // park offscreen
    }
    // Wait for the page (bounded). A failed load still gets its
    // tile-scan attempt, then sleeps and retries next cycle.
    const loadDeadline = Date.now() + LITE_WAKE_LOAD_TIMEOUT_MS;
    while (Date.now() < loadDeadline && loggedIn && views.has(id)) {
      const s2 = viewLoadState(id).status;
      if (s2 === 'loaded' || s2 === 'failed') break;
      if (accountBusy(id)) break; // detection already fired during load
      await sleep(400);
    }
    if (!loggedIn || !views.has(id)) { scanResult = 'view-gone'; return false; }
    if (!isHiddenAccount(id)) { scanResult = 'opened-by-user'; liteAwakeHidden.delete(id); return true; } // user opened it
    // Direct-detection evidence + name, same as the tile-scan timer.
    const wakeScanId = `wake-${++nameScanCounter}`;
    try {
      const scan = await scanTileLabels(id);
      if (scan) {
        const line = `path=${String(scan.path || '/').slice(0, 120)} labels=${JSON.stringify(scan.labels || [])}`;
        tileScanLatest[id] = { ...(tileScanLatest[id] || {}), at: new Date().toISOString(), line };
        logEvent('tile-scan', id, line);
        applyComposerAdjacentName(id, scan.labels || [], wakeScanId);
        maybeStartApprovalHunt(id, scan.labels || [], 'lite-wake');
      }
    } catch {}
    scanAccountName(id, wakeScanId);
    // Full periodic sweep (places: chat/bottom-nav/side-chats/activity).
    // sweepApproval guards ON-only + busy itself; if a countdown is
    // already running from direct detection it returns at once and
    // the settle wait below covers the approve.
    if (approvalSweep && alwaysAllow.has(id) && isHiddenAccount(id)) {
      await sweepApproval(id, 'hidden-rotation');
    } else {
      await sleep(Math.min(3000, LITE_WAKE_SETTLE_MS)); // let direct detection fire
    }
    // v1.0.76: rotation wake also READS HISTORY before sleeping.
    // Auto-tier accounts are excluded from the tier scheduler, so
    // without this a sleeping Always-Allow account (AiSolution) was
    // approval-checked forever but its chat was never read.
    // v1.0.87: a zero-history account also gets the guarded
    // open-most-recent-chat backfill on this hidden wake (home tile
    // read 0 forever otherwise); never while busy on this tile.
    if (loggedIn && views.has(id) && isHiddenAccount(id)
        && viewLoadState(id).status === 'loaded'
        && !pendingCountdowns.has(id) && !allowClickInProgress.has(id)
        && !huntInProgress.has(id) && !sweepInProgress.has(id)
        && !sendInProgress.has(id) && !remoteLoginIds.has(id)) {
      try { await extractHistory(id, { wake: false, source: 'rotation', recentFallback: historyNeedsBackfill(id) }); } catch {}
    }
    // Settle: never sleep mid-countdown/click/hunt/return. A pending
    // flag with nothing running (no-button verdict) does not block
    // sleep forever — the flag stays, the next wake retries, and a
    // manual Approve wakes the account first.
    const settleDeadline = Date.now() + LITE_WAKE_SETTLE_MS;
    while (Date.now() < settleDeadline && loggedIn && views.has(id)
        && isHiddenAccount(id) && accountBusy(id)) {
      await sleep(400);
    }
    return true;
  } catch (e) {
    scanResult = 'failed';
    logEvent('lite', id, `wake check Muse ${id} failed (${(e && e.message) || e}) — sleeping, retries next cycle`);
    return false;
  } finally {
    // Next wake one full cycle after this wake STARTED (phase kept,
    // so staggered dues stay staggered); minimum 10s gap if the
    // check itself ran long.
    liteWakeNextAt[id] = Math.max(Date.now() + 10000, wakeStartedAt + autoCycleMs());
    logEvent('scan', id,
      `completed profile=${id} durationMs=${Date.now() - wakeStartedAt} result=${scanResult} `
      + `nextDue=${new Date(liteWakeNextAt[id]).toISOString()}`);
    noteEngineLive('scan-completed');
    logEvent('tier', id,
      `Muse ${id} auto-approve check done in ${Math.round((Date.now() - wakeStartedAt) / 1000)}s — sleeping, next rotation wake in ${Math.round((liteWakeNextAt[id] - Date.now()) / 1000)}s (${measuredCycleLabel()})`);
    if (loggedIn && isHiddenAccount(id)) {
      if (!sleepAccountView(id, 'hidden check done')) {
        // Busy past the settle cap or pending for the user: stay awake
        // and let sync/timer sleep it once free (never force-close).
        logEvent('lite', id, `Muse ${id} stays awake for now (busy or pending Allow) — sleeps when free`);
        setTimeout(() => { ensureHiddenAlwaysAllowViews('lite-retry-sleep'); }, 15000).unref?.();
      }
    } else {
      liteAwakeHidden.delete(id);
    }
    // Fill the freed rotation slot with the next due hidden account.
    if (loggedIn) setTimeout(() => ensureHiddenAlwaysAllowViews('rotation-next'), 250).unref?.();
    pushState();
  }
}

// v1.0.23: expected bounds for one shown tile — the renderer's real
// tile-body rect when fresh (exact CSS geometry), else the old computed
// grid geometry as fallback (first paint before the renderer reports,
// or a stale report after a resize the renderer has not caught up with).
function expectedTileBounds(id, idx, cols, rows, w, h) {
  const r = rendererTileRects.get(id);
  if (r && Date.now() - r.at < 30000 && r.width >= 80 && r.height >= 80) {
    return clampBoundsToContent(r, w, h); // CSS px = DIP; clamp, never scale
  }
  const cw = Math.floor((w - SIDEBAR_W) / cols);
  const ch = Math.floor((h - TOPBAR_H) / rows);
  const col = idx % cols;
  const row = Math.floor(idx / cols);
  return {
    height: Math.max(0, ch - TILE_HEADER_H),
    width: cw,
    x: SIDEBAR_W + col * cw,
    y: TOPBAR_H + row * ch + TILE_HEADER_H,
  };
}
function boundsDrifted(actual, expected) {
  if (!actual || !expected) return true;
  return Math.abs(actual.x - expected.x) > 1 || Math.abs(actual.y - expected.y) > 1
    || Math.abs(actual.width - expected.width) > 1
    || Math.abs(actual.height - expected.height) > 1;
}
// v1.0.29: renderer rects are CSS px = DIP (same units as
// win.getContentSize / view.setBounds). Never multiply by DPR; just
// clamp inside the content area and log scaleFactor for evidence.
function clampBoundsToContent(b, w, h) {
  const width = Math.max(0, Math.min(Math.round(b.width) || 0, w));
  const height = Math.max(0, Math.min(Math.round(b.height) || 0, h));
  return {
    x: Math.max(0, Math.min(Math.round(b.x) || 0, Math.max(0, w - width))),
    y: Math.max(0, Math.min(Math.round(b.y) || 0, Math.max(0, h - height))),
    width, height,
  };
}
function displayScaleFactor() {
  try {
    if (win && screen && screen.getDisplayMatching) {
      return screen.getDisplayMatching(win.getBounds()).scaleFactor || 1;
    }
  } catch {}
  return 1;
}
function contentChildren() {
  try { return (win && win.contentView && win.contentView.children) || []; } catch { return []; }
}
function shellChildIndex() {
  const kids = contentChildren();
  const i = kids.findIndex(v => v && win && v.webContents === win.webContents);
  return i;
}
function viewChildIndex(view) { return view ? contentChildren().indexOf(view) : -1; }
function viewActuallyVisible(view, id) {
  try {
    if (view && typeof view.getVisible === 'function') return !!view.getVisible();
  } catch {}
  const e = expectedTileViews.get(id);
  return !!(e && e.visible);
}
// Assert bounds+visibility for one view WITHOUT remove/add and without
// a visibility toggle when nothing changed. v1.0.28 removed+re-added
// every shown view every 60s ('watchdog-repaint') plus on shell-load /
// enter-app / window events / layout / settings / ui-swap, toggling
// setVisible(false)->bounds-1->bounds->true each time; on Windows that
// can lose the child view's compositor surface, so all 4 tiles sat on
// the shell placeholder while every invariant read healthy. A healthy
// tile is now only ever asserted, never reattached.
function assertTileView(id, view, bounds, visible) {
  if (!view) return false;
  let changed = false;
  let actual = null;
  try { actual = view.getBounds(); } catch {}
  if (boundsDrifted(actual, bounds)) {
    try { view.setBounds(bounds); changed = true; } catch {}
  }
  // Electron 32 View has no getVisible(): track asserted visibility.
  // Re-assert the SAME value when bounds had to be repaired (drift may
  // have come with an external hide); never toggle false->true on a
  // healthy tile.
  const expectedEntry = expectedTileViews.get(id);
  if (changed || !expectedEntry || expectedEntry.visible !== visible) {
    try { view.setVisible(visible); changed = true; } catch {}
  }
  expectedTileViews.set(id, { bounds, visible });
  try { view.webContents.setBackgroundThrottling(false); } catch {}
  if (changed && visible) {
    try { if (view.webContents.invalidate) view.webContents.invalidate(); } catch {}
  }
  return changed;
}
// Z-order: in Electron 32 the shell webContents is NOT a child of
// win.contentView (VM-proven v1.0.29: children = tile views only,
// shellIndex=-1) — child views composite above the shell by
// construction, so a placeholder showing through means the view did
// not paint / was hidden / zero-bounds, not z-order vs the shell.
// This guard stays for the case a shell/other view ever does appear
// above a shown tile: re-add ONLY that tile, once, log childIndex
// before/after. Tiles below a hidden offscreen view are fine
// (off-window, cannot cover) and are left alone — re-adding on every
// hidden wake was the v1.0.28 bug.
function ensureShownTilesTopmost(reason) {
  if (!win || !loggedIn || settingsOpen) return;
  const shellIdx = shellChildIndex();
  if (shellIdx < 0) return;
  for (const id of visibleIds()) {
    const view = views.get(id);
    if (!view) continue;
    const before = viewChildIndex(view);
    if (before < 0 || before > shellIdx) continue; // detached handled by watchdog; above shell = fine
    tileRemoveCounts[id] = (tileRemoveCounts[id] || 0) + 1;
    try { win.contentView.removeChildView(view); } catch {}
    try { win.contentView.addChildView(view); } catch {}
    const entry = expectedTileViews.get(id);
    if (entry && entry.visible) {
      try { view.setBounds(entry.bounds); } catch {}
      try { view.setVisible(true); } catch {}
      try { if (view.webContents.invalidate) view.webContents.invalidate(); } catch {}
    }
    logEvent('tile-view', id,
      `z-order fix Muse ${id} (${reason || 'layout'}): childIndex ${before} -> ${viewChildIndex(view)}`
      + ` of ${contentChildren().length} (shell at ${shellChildIndex()}); shown tile was below the shell`);
  }
}
function layoutViews(opts) {
  if (!win) return;
  if (startupRamp.active && views.size === 0) return; // v1.0.86 nothing to lay out yet
  const [w, h] = win.getContentSize();
  const ids = visibleIds();
  const { cols, rows } = gridDims(ids.length);
  for (const acc of ACCOUNTS) {
    const v = views.get(acc.id);
    if (!v) continue;
    const idx = ids.indexOf(acc.id);
    // v1.0.2 instant model (restored in v1.0.6): a shown tile's view is
    // positioned IMMEDIATELY, loading or loaded — the page is visible as
    // it loads, never gated by verification. Only a failed tile hides
    // its view so the error + Retry overlay shows, and views hide while
    // the Settings modal is open (a WebContentsView sits on top of ALL
    // renderer DOM and would cover the modal). Before login no views
    // exist at all.
    // v1.0.23: bounds come from the renderer's tile-body rects (exact),
    // visibility is asserted with setVisible as well as zero bounds, and
    // what was asserted is remembered so the watchdog can spot drift.
    const st = viewLoadState(acc.id).status;
    // v1.0.23 hidden Always-Allow account: live offscreen view (full
    // size, parked off-window) so detection/sweep approve in background.
    // Never covers the Settings modal (x is off-window), never focused.
    // v1.0.62 remote-login tile: park offscreen full-size (like hidden
    // auto-approve) so capturePage has a real 1000x750 surface even in
    // tray / not shown; a shown tile keeps its normal bounds.
    // v1.0.64 tray-hidden approval (owner: engine in tray did NOT
    // approve; opening from Start menu approved at once). Any live
    // view that must detect/click while the window is hidden —
    // Always-Allow (rotation, web-leased, tier, manual wake),
    // mirror-leased, tier-awake, remote-login — parks offscreen
    // FULL-SIZE. The old rule parked only rotation-wake views and
    // gave every other hidden live view 0x0 bounds: the page then
    // has no layout rects, so approval detection/click (which
    // require getClientRects) rejected every card in tray.
    const windowHidden = !win.isVisible() || win.isMinimized()
      || inTray || trayHideInProgress || shownTilesDeferred;
    if (loggedIn && st !== 'failed' && st !== 'sleeping'
        && (remoteLoginIds.has(acc.id) || mirrorLeasedIds.has(acc.id)
          || tierAwake.has(acc.id)
          || (historyExtractIds.has(acc.id)
            && (idx === -1 || windowHidden || settingsOpen))
          || (alwaysAllow.has(acc.id)
            && (idx === -1 || idleSleptShown.has(acc.id) || windowHidden || settingsOpen)))) {
      assertTileView(acc.id, v, HIDDEN_OFFSCREEN_BOUNDS, true);
      try { v.webContents.setBackgroundThrottling(false); } catch {}
      expectedTileViews.set(acc.id, { bounds: HIDDEN_OFFSCREEN_BOUNDS, visible: true, hidden: true });
      continue;
    }
    if (idx === -1 || idleSleptShown.has(acc.id) || settingsOpen || !loggedIn || st === 'failed' || st === 'sleeping') {
      const zero = { x: 0, y: 0, width: 0, height: 0 };
      assertTileView(acc.id, v, zero, false);
      // v1.0.14 background requirement: a SHOWN tile keeps detecting and
      // auto-allowing while the app window is minimized, fully covered
      // by another app, or unfocused — and while Settings is open (the
      // view is only bounds-hidden so it does not cover the modal).
      // Throttling stays ON only for tiles that are not shown, failed,
      // or sleeping (documented: background accounts do not auto-allow).
      // v1.0.23: backgroundThrottling false EVERYWHERE (shell + all
      // tiles incl. hidden/settings-covered) so detection, countdowns
      // and sweeps run while minimized/covered. Main-process timers
      // (sweep/tile-scan/watchdog) are not renderer-dependent either.
      try { v.webContents.setBackgroundThrottling(false); } catch {}
      continue;
    }
    const bounds = clampBoundsToContent(expectedTileBounds(acc.id, idx, cols, rows, w, h), w, h);
    assertTileView(acc.id, v, bounds, true);
  }
  ensureShownTilesTopmost('layout');
  if (!opts || opts.push !== false) pushState();
}

// v1.0.29 tile-paint fix (Hermes live v1.0.28: ALL 4 shown tiles sat on
// the shell placeholder "Muse is running in this tile" for >100s while
// logs said loaded/visible/attached and watchdog reattach/repaint did
// nothing; tiles DID paint in the v1.0.21 screenshot). Two root causes
// in v1.0.28 code:
//  (1) Periodic/force reattach: 'watchdog-repaint' every 60s plus
//      recoverAllTileViews(forceRepaint=true) on shell-load/enter-app/
//      window events/layout/settings/ui-swap removed+re-added every
//      shown WebContentsView and toggled setVisible(false)->bounds-1->
//      bounds->true. On Windows remove/add of a child view can lose its
//      compositor surface/paint. REMOVED entirely: a healthy shown tile
//      is only asserted (bounds+visible, invalidate on change). Reattach
//      happens only when truly detached or below the shell in z-order;
//      recreate only when missing/crashed; zero-bounds/drift/invisible
//      are fixed by asserting bounds+visibility, never remove/add.
//  (2) Bogus placeholder detection: the renderer rendered the
//      placeholder text in every loaded tile body (under the native
//      view) and detected "placeholder exposed" by searching its own
//      DOM text — always true once loaded, so placeholderMs grew
//      forever (>100s in Hermes logs) and fed the recovery loop. Now a
//      loaded tile body is EMPTY; placeholder/loading text exists only
//      while loading/sleeping/failed, so placeholderMs is real (0 when
//      loaded). Paint is verified in main instead: throttled
//      webContents.capturePage() thumbnail blank-check (paint=ok/blank/
//      unknown; capture failure = unknown, never a recreate loop) plus
//      child-order/bounds invariants. Honest limit: capturePage proves
//      the webContents rendered, not that the Windows compositor put it
//      on screen — z-order/bounds/visible are the on-screen invariants.
// [tile-view] state logs per shown tile: bounds, scaleFactor,
// childIndex/childrenCount, attached, visible, placeholderMs (real),
// paint. Same fields ride in diagnostics (tileViews).
let tileViewStateLogAt = {}; // id -> last [tile-view] state log
let tileViewStateSig = {}; // id -> last logged state signature
let tileBadUrlReloads = {}; // id -> { count, at } watchdog reload cap (no loop)
function tileViewState(id) {
  const view = views.get(id);
  const st = viewLoadState(id);
  const rect = rendererTileRects.get(id);
  let bounds = null;
  let url = '';
  let destroyed = !view;
  if (view) {
    try { bounds = view.getBounds(); } catch {}
    try { destroyed = !view.webContents || view.webContents.isDestroyed(); } catch { destroyed = true; }
    try { url = destroyed ? '' : (view.webContents.getURL() || ''); } catch {}
  }
  const childIndex = viewChildIndex(view);
  const paint = tilePaintState[id] || null;
  return {
    id,
    label: `Muse ${id}`,
    status: st.status,
    bounds,
    visible: view ? viewActuallyVisible(view, id) : false,
    attached: childIndex >= 0,
    crashed: destroyed,
    url: urlHostPath(url),
    urlGood: isGoodMuseUrl(url),
    placeholderMs: rect ? Math.round(rect.placeholderMs || 0) : 0,
    placeholder: !!(rect && rect.placeholder),
    loadedMs: st.status === 'loaded' && st.loadedAt ? Date.now() - st.loadedAt : 0,
    childIndex,
    childrenCount: contentChildren().length,
    shellChildIndex: shellChildIndex(),
    scaleFactor: displayScaleFactor(),
    paint: paint ? paint.paint : 'unknown',
    paintAt: paint ? paint.at : null,
    removeCount: tileRemoveCounts[id] || 0,
  };
}
function logTileViewState(id, force) {
  const t = tileViewState(id);
  const b = t.bounds ? `${t.bounds.x},${t.bounds.y} ${t.bounds.width}x${t.bounds.height}` : 'none';
  const sig = [t.status, b, t.visible, t.attached, t.crashed, t.url,
    t.childIndex, t.childrenCount, t.scaleFactor, t.paint].join('|');
  const now = Date.now();
  if (!force && tileViewStateSig[id] === sig && now - (tileViewStateLogAt[id] || 0) < 60000) return t;
  tileViewStateSig[id] = sig;
  tileViewStateLogAt[id] = now;
  logEvent('tile-view', id,
    `state Muse ${id}: status=${t.status} bounds=${b} visible=${t.visible ? 'yes' : 'no'}`
    + ` attached=${t.attached ? 'yes' : 'no'} crashed=${t.crashed ? 'yes' : 'no'}`
    + ` childIndex=${t.childIndex}/${t.childrenCount} shellIndex=${t.shellChildIndex}`
    + ` scaleFactor=${t.scaleFactor} paint=${t.paint} removeCount=${t.removeCount}`
    + ` url=${t.url || '(none)'} placeholderMs=${t.placeholderMs}`);
  return t;
}
function tileViewProblems(id, t) {
  const problems = [];
  if (!win || !loggedIn || settingsOpen || startupRamp.active) return problems; // v1.0.86 queued/sleeping is not a problem
  if (!visibleIds().includes(id)) return problems;
  const [w, h] = win.getContentSize();
  const ids = visibleIds();
  const { cols, rows } = gridDims(ids.length);
  const expected = clampBoundsToContent(
    expectedTileBounds(id, ids.indexOf(id), cols, rows, w, h), w, h);
  if (!views.has(id)) problems.push('no-view');
  if (t.crashed) problems.push('crashed-or-destroyed');
  if (views.has(id) && !t.attached) problems.push('detached');
  if (t.attached && t.shellChildIndex >= 0 && t.childIndex < t.shellChildIndex) {
    problems.push('below-shell');
  }
  if (!t.bounds || t.bounds.width < 80 || t.bounds.height < 80) problems.push('zero-bounds');
  else if (boundsDrifted(t.bounds, expected)) problems.push('bounds-drift');
  if (!t.visible) problems.push('not-visible');
  if (t.status === 'loaded' && !t.urlGood) problems.push('error-url');
  if (t.status === 'failed' && !t.urlGood) problems.push('failed-error-url');
  // v1.0.29: placeholder text no longer exists on a loaded tile, so it
  // is never a recovery trigger (that was the v1.0.28 loop).
  return problems;
}
// forceRepaint is accepted for call-site compatibility and IGNORED:
// v1.0.29 never force-reattaches a healthy tile (see header). Only a
// truly detached/below-shell view is re-added (once, that view only),
// only a missing/crashed view is recreated (same partition), and
// bounds/visibility problems are asserted in place.
function recoverTileView(id, reason, _forceRepaintIgnored, opts) {
  if (!win || !loggedIn || settingsOpen || startupRamp.active) return false; // v1.0.86 ramp owns loads
  // v1.0.38: never recreate a shown tile while in tray / hiding /
  // start-in-tray deferred — shown tiles return on window show only.
  if (trayCapActive()) return false;
  if (idleSleptShown.has(id)) return false; // v1.0.36 asleep for RAM, rotation owns it
  if (!visibleIds().includes(id)) return false;
  const o = opts || {};
  const acc = ACCOUNTS.find(a => a.id === id);
  const st = viewLoadState(id);
  const t = tileViewState(id);
  const problems = o.problems || tileViewProblems(id, t);
  const [w, h] = win.getContentSize();
  const ids = visibleIds();
  const { cols, rows } = gridDims(ids.length);
  const expected = clampBoundsToContent(
    expectedTileBounds(id, ids.indexOf(id), cols, rows, w, h), w, h);
  if (!problems.length) {
    // Healthy: assert bounds+visible only. No remove/add, no
    // visibility toggle, no bounds-1 dance.
    const view = views.get(id);
    if (view) {
      assertTileView(id, view, expected, true);
      ensureShownTilesTopmost(reason || 'assert');
    }
    return false;
  }
  // A genuinely failed tile shows its error + Retry overlay. Only an
  // error-page URL gets a watchdog reload of last-good/home, capped so
  // a dead network cannot loop.
  if (st.status === 'failed' && !problems.includes('failed-error-url')
      && !problems.includes('crashed-or-destroyed') && !problems.includes('no-view')) {
    return false;
  }
  if (st.status === 'sleeping') return false; // v1.0.86 sleeping never recreated by recovery
  const needsRecreate = problems.includes('no-view')
    || problems.includes('crashed-or-destroyed');
  const needsReattach = !needsRecreate
    && (problems.includes('detached') || problems.includes('below-shell'));
  const needsReload = needsRecreate || problems.includes('error-url')
    || problems.includes('failed-error-url');
  if (needsReload && st.status !== 'loading') {
    const now = Date.now();
    const rec = tileBadUrlReloads[id] || { count: 0, at: 0 };
    const throttleMs = Number(process.env.MUSE_MULTI_TILE_RELOAD_THROTTLE_MS) || 30000;
    if (now - rec.at < throttleMs) return false;
    if (rec.count >= 3 && now - rec.at < 5 * 60 * 1000) {
      logEvent('tile-view', id,
        `recover Muse ${id} paused — 3 watchdog reloads did not reach muse.ai; Retry/sweep will try again`);
      tileBadUrlReloads[id] = { count: 0, at: now };
      return false;
    }
    tileBadUrlReloads[id] = { count: rec.count + 1, at: now };
  }
  let view = views.get(id);
  const wasFocused = (() => {
    try { return !!(view && view.webContents && view.webContents.isFocused()); } catch { return false; }
  })();
  const childBefore = t.childIndex;
  let action = 'bounds+visibility asserted in place (no reattach)';
  if (needsRecreate) {
    // Recreate the native view in the SAME partition (login kept);
    // partition names never change.
    const savedRect = rendererTileRects.get(id);
    removeView(id);
    view = ensureView(acc, 'shown');
    if (savedRect) rendererTileRects.set(id, savedRect);
    action = 'view recreated in same partition';
  } else if (needsReattach && view) {
    tileRemoveCounts[id] = (tileRemoveCounts[id] || 0) + 1;
    try { win.contentView.removeChildView(view); } catch {}
    try { win.contentView.addChildView(view); } catch {}
    action = `view reattached once (childIndex ${childBefore} -> ${viewChildIndex(view)})`;
  }
  if (!view) return false;
  // Force the assert after recreate/reattach (fresh view starts hidden);
  // for in-place repair this only touches what actually drifted.
  if (needsRecreate || needsReattach) expectedTileViews.delete(id);
  assertTileView(id, view, expected, true);
  try { if (view.webContents.invalidate) view.webContents.invalidate(); } catch {}
  if (wasFocused && (needsRecreate || needsReattach)) {
    try { win.webContents.focus(); } catch {}
    try { view.webContents.focus(); } catch {}
  }
  if (needsReload && st.status !== 'loading' && !navLocks.has(id)) {
    beginTileLoad(id, lastGoodOrHome(id),
      { kind: 'return', timeoutMs: RETURN_TIMEOUT_MS });
  }
  const now = Date.now();
  if (now - (tileRecoverLogAt[id] || 0) > 5000) {
    tileRecoverLogAt[id] = now;
    recordEvent('tile_view_recovered', id, String(reason || 'watchdog').slice(0, 40));
    logEvent('tile-view', id,
      `recover Muse ${id} (${reason || 'watchdog'}): problems=[${problems.join(',')}]`
      + ` bounds ${t.bounds ? `${t.bounds.x},${t.bounds.y} ${t.bounds.width}x${t.bounds.height}` : 'none'}`
      + ` -> ${expected.x},${expected.y} ${expected.width}x${expected.height}, ${action}`
      + `${needsReload ? `, reloading ${urlHostPath(lastGoodOrHome(id))}` : ''}`);
  }
  logTileViewState(id, true);
  return true;
}
function recoverAllTileViews(reason, _forceRepaintIgnored) {
  if (!loggedIn || startupRamp.active) return; // v1.0.86 no recovery pile-up in ramp
  layoutViews({ push: false });
  for (const id of visibleIds()) recoverTileView(id, reason, false);
}
// Paint verification (v1.0.29): throttled capturePage thumbnail of each
// shown loaded tile. Blank = uniform near-white/near-black/transparent
// thumbnail (a solid-colour page is painted, not blank). A blank or
// failed capture NEVER recreates/reattaches in a loop — blank gets one
// invalidate nudge, failure is paint=unknown.
const TILE_PAINT_CHECK_MS = Number(process.env.MUSE_MULTI_PAINT_CHECK_MS) || 30000;
async function checkTilePaint(id, force) {
  if (!win || !loggedIn || settingsOpen) return 'unknown';
  if (!visibleIds().includes(id)) return 'unknown';
  const view = views.get(id);
  const st = viewLoadState(id);
  if (!view || st.status !== 'loaded' || tilePaintInFlight.has(id)) return 'unknown';
  try { if (win.isMinimized() || !win.isVisible()) return 'unknown'; } catch {}
  const now = Date.now();
  if (!force && now - (tilePaintCheckAt[id] || 0) < TILE_PAINT_CHECK_MS) {
    return (tilePaintState[id] || {}).paint || 'unknown';
  }
  tilePaintCheckAt[id] = now;
  tilePaintInFlight.add(id);
  let paint = 'unknown';
  try {
    const img = await view.webContents.capturePage();
    const thumb = img && !img.isEmpty() ? img.resize({ width: 64 }) : null;
    const bmp = thumb && !thumb.isEmpty() ? thumb.toBitmap() : null; // BGRA
    if (bmp && bmp.length >= 16) {
      let min = 255; let max = 0; let sum = 0; let n = 0; let alpha = 0;
      for (let i = 0; i + 3 < bmp.length; i += 16) { // every 4th pixel
        const lum = (bmp[i] + bmp[i + 1] + bmp[i + 2]) / 3;
        if (lum < min) min = lum;
        if (lum > max) max = lum;
        sum += lum; alpha += bmp[i + 3]; n++;
      }
      const mean = n ? sum / n : 0;
      const uniform = (max - min) < 8;
      paint = (uniform && (mean > 247 || mean < 8 || (n && alpha / n < 8)))
        ? 'blank' : 'ok';
    }
  } catch { paint = 'unknown'; }
  tilePaintInFlight.delete(id);
  const prev = (tilePaintState[id] || {}).paint;
  tilePaintState[id] = { paint, at: new Date().toISOString() };
  if (paint === 'blank') {
    try { if (view.webContents.invalidate) view.webContents.invalidate(); } catch {}
  }
  if (prev !== paint || force) {
    const t = tileViewState(id);
    logEvent('tile-view', id,
      `paint Muse ${id}: paint=${paint} childIndex=${t.childIndex}/${t.childrenCount}`
      + ` scaleFactor=${t.scaleFactor} bounds=${t.bounds ? `${t.bounds.x},${t.bounds.y} ${t.bounds.width}x${t.bounds.height}` : 'none'}`
      + ` placeholderMs=${t.placeholderMs} removeCount=${t.removeCount}`
      + `${paint === 'blank' ? ' — invalidate nudge only, no recreate loop' : ''}`);
  }
  return paint;
}
// Watchdog: every 10s verify each shown tile's invariants (attached,
// above shell, bounds, visible, alive, muse.ai URL) and repair only
// what is actually broken. Healthy tiles are asserted in place —
// NO periodic reattach/repaint (that was the v1.0.28 paint killer).
const TILE_WATCHDOG_MS = Number(process.env.MUSE_MULTI_TILE_WATCHDOG_MS) || 10000;
function startTileViewWatchdog() {
  if (tileViewWatchdogTimer) return;
  tileViewWatchdogTimer = setInterval(() => {
    if (!loggedIn || settingsOpen || !win || startupRamp.active) return; // v1.0.86
    if (!win.isVisible() || win.isMinimized() || inTray) {
      layoutViews({ push: false }); // keep hidden AA views parked full-size
      return;
    }
    for (const id of visibleIds()) {
      if (idleSleptShown.has(id)) continue; // v1.0.36 idle-slept: no watchdog wake
      const t = logTileViewState(id, false);
      const problems = tileViewProblems(id, t);
      if (problems.length) {
        recoverTileView(id, 'watchdog', false, { problems });
      } else {
        recoverTileView(id, 'watchdog-assert', false, { problems: [] });
        if (t.status === 'loaded' && t.loadedMs > 5000) checkTilePaint(id, false);
      }
    }
  }, TILE_WATCHDOG_MS);
  if (tileViewWatchdogTimer.unref) tileViewWatchdogTimer.unref();
}

// Views are created when an account is first shown (background accounts
// load when shown); startLoad owns loading. Shown tiles all load
// together, instantly, like v1.0.2.
function ensureView(acc, reason) {
  const existing = views.get(acc.id);
  if (existing) return existing;
  // v1.0.77 single admission count (views.size) + coherent cap
  // (tray<=2, else shown5+hidden2=7 max). Explicit leases/shown/
  // remote/manual wakes make rotation YIELD a slot first; background
  // rotation/tier wakes defer at cap instead of exceeding it. Any
  // remaining over-cap creation is logged with its reason.
  const adm = admissionFor(acc.id, reason);
  if (!adm.allowed) {
    logEvent('engine', acc.id,
      `admission deferred profile=${acc.id} reason=${reason || 'background'} `
      + `live=${views.size} cap=${adm.cap} — background wake waits for a free slot`);
    return null;
  }
  if (adm.yieldRotation && views.size >= adm.cap) {
    yieldRotationSlot(acc.id, `explicit wake profile=${acc.id} (${reason || 'explicit'})`);
  }
  if (views.size >= adm.cap) {
    logEvent('engine', acc.id,
      `over-cap wake profile=${acc.id} live=${views.size} cap=${adm.cap} `
      + `reason=${reason || 'explicit'} explicit=${adm.explicit} — every live view `
      + `busy/leased/deferred, proceeding only for this wake, `
      + `deferred=[${[...trayUnloadDeferred.entries()].map(([i, r]) => `${i}:${r}`).join(' ')}]`);
  }
  const ses = session.fromPartition(acc.partition);
  ses.setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36');
  const view = new WebContentsView({
    // backgroundThrottling:false (v1.0.14) — detection + auto-allow must
    // keep running while the window is minimized to the taskbar, fully
    // covered by Chrome/another app, or unfocused. Without it Chromium
    // throttles/freezes the page and approval cards are detected minutes
    // late (user log 2026-12-14: ~4m45s). layoutViews() re-asserts this
    // for shown tiles and re-enables throttling only for hidden ones.
    webPreferences: { backgroundThrottling: false, contextIsolation: true, partition: acc.partition, preload: path.join(__dirname, 'preload-allow.js') },
  });
  try { view.setBackgroundColor('#ffffff'); } catch {} // v1.0.29 white tile background (muse.ai is light; no dark placeholder surface)
  // Simple load tracking (v1.0.2 model): the view is already on screen;
  // did-finish-load just flips the pill to Loaded. A failed tile stays
  // failed until Retry (did-start-loading never resurrects it).
  view.webContents.on('did-finish-load', () => {
    const st = viewLoadState(acc.id);
    let url = '';
    try { url = view.webContents.getURL() || ''; } catch {}
    if (!isGoodMuseUrl(url)) {
      // Internal/error page (chrome-error:// etc.): never a last-good
      // URL, never "Loaded". Keep/show Failed + Retry.
      cancelNavLoadTimer(acc.id, 'error page finished');
      if (st.status !== 'failed') {
        setViewLoad(acc.id, 'failed', loadFailureMessage(acc.id, (st.lastError && st.lastError.description) || 'the page failed to load'));
      }
      logEvent('view-load-failed', acc.id, `error page shown (${String(url).slice(0, 80)}) — kept failed so the tile shows Retry; not cached as a return target`);
      return;
    }
    // v1.0.28: a successful muse.ai load ALWAYS clears Failed (the old
    // early-return left the tile stuck Failed after home loaded) and
    // cancels any pending return/load timer (no stale late firing).
    cancelNavLoadTimer(acc.id, 'successful muse.ai load');
    noteLastGoodUrl(acc.id, url, 'did-finish-load');
    viewLoad.set(acc.id, { ...viewLoadState(acc.id), url });
    setViewLoad(acc.id, 'loaded');
    flushOfflineQueue(acc.id);
    setTimeout(async () => {
      const st2 = await pageState(acc.id).catch(() => null);
      if (st2 && st2.hasComposer && !st2.permissionOnly) {
        noteLastGoodChatUrl(acc.id, st2.href, 'composer verified after load');
      }
    }, 800);
    setTimeout(() => scanAccountName(acc.id), 2500); // v1.0.23 Muse display name
    // v1.0.88 direct probe shortly after load (ON only, in-flight
    // capped): a card already pending on this tile is found by the
    // main process even if the preload scan misses it.
    if (alwaysAllow.has(acc.id)) {
      setTimeout(() => { probeLiveApproval(acc.id, 'tile-loaded'); }, 4000);
    }
    // v1.0.56 second rescan after load (composer/profile may render
    // late); bypasses the unnamed throttle once, still manual-safe.
    setTimeout(() => {
      const a2 = ACCOUNTS.find(x => x.id === acc.id);
      if (a2 && !a2.autoName && a2.nameSource !== 'manual') {
        accountNameScanAt[acc.id] = 0;
        scanAccountName(acc.id);
      }
    }, 9000);
  });
  // SPA route changes after a successful load keep last-good current
  // (chat-to-chat navigation inside muse.ai). Only while Loaded, and
  // only a verified muse.ai URL — error/internal routes never count.
  view.webContents.on('did-navigate-in-page', (_e, url, isMainFrame) => {
    if (!isMainFrame) return;
    if (viewLoadState(acc.id).status !== 'loaded') return;
    // v1.0.82 SPA nav into a conversation updates the chat return
    // target too (it only updated last-good, so wake/reload could
    // still return to a stale root/other page).
    if (noteLastGoodChatUrl(acc.id, url, 'in-page navigation')) {
      viewLoad.set(acc.id, { ...viewLoadState(acc.id), url: normalizeUrl(url) });
    }
  });
  view.webContents.on('destroyed', () => {
    cancelNavLoadTimer(acc.id, 'view destroyed');
    logEvent('tile-view', acc.id, `Muse ${acc.id} view webContents destroyed`);
  });
  // A failed load used to stay blank white forever with no error at all.
  // Now the tile shows a plain-words error + Retry. Only the main frame
  // counts (sub-frame errors are ignored), and ERR_ABORTED (-3) is a
  // navigation that was interrupted, not a failure.
  view.webContents.on('did-fail-load', (_e, errorCode, errorDescription, _url, isMainFrame) => {
    if (!isMainFrame || errorCode === -3) return;
    cancelNavLoadTimer(acc.id, 'load failed');
    const prev = viewLoadState(acc.id);
    viewLoad.set(acc.id, { ...prev, lastError: { code: errorCode, description: errorDescription || '' } });
    setViewLoad(acc.id, 'failed', loadFailureMessage(acc.id, errorDescription));
    logEvent('view-load-failed', acc.id, `Muse ${acc.id}: muse.ai failed to load (${errorDescription || 'error ' + errorCode})`);
  });
  // A crashed renderer shows blank white and does NOT fire
  // did-fail-load — without this handler it stayed white forever.
  view.webContents.on('render-process-gone', (_e, details) => {
    const prev = viewLoadState(acc.id);
    viewLoad.set(acc.id, { ...prev, lastError: { code: 'crashed', description: (details && details.reason) || '' } });
    recordEvent('crash_or_hang', acc.id);
    setViewLoad(acc.id, 'failed', `Muse stopped unexpectedly in this tile (${(details && details.reason) || 'the page crashed'}). Press Retry to reload it.`, 'crash');
    logEvent('view-crashed', acc.id, `Muse ${acc.id}: renderer gone (${(details && details.reason) || 'unknown reason'})`);
  });
  // A hung renderer: fail the tile (with Retry) while it is still
  // loading. A loaded page that hangs later keeps showing (frozen, but
  // visible) — the user can press the tile reload button.
  view.webContents.on('unresponsive', () => {
    const st = viewLoadState(acc.id);
    recordEvent('crash_or_hang', acc.id);
    if (st.status === 'loading') {
      setViewLoad(acc.id, 'failed', 'Muse stopped responding while loading. Press Retry to reload it.', 'hang');
      logEvent('view-unresponsive', acc.id, `Muse ${acc.id}: renderer unresponsive during load — marked failed so the tile shows Retry`);
    } else {
      logEvent('view-unresponsive', acc.id, `Muse ${acc.id}: renderer unresponsive (page already loaded — left as-is)`);
    }
  });
  win.contentView.addChildView(view);
  try { view.setVisible(false); } catch {} // layoutViews asserts bounds+visibility
  views.set(acc.id, view);
  try { noteEngineLive('view-created'); } catch {}
  return view;
}
function removeView(id) {
  const view = views.get(id);
  if (!view) return;
  tileRemoveCounts[id] = (tileRemoveCounts[id] || 0) + 1;
  delete tilePaintState[id];
  try { win.contentView.removeChildView(view); view.webContents.destroy(); } catch {}
  views.delete(id);
  try { noteEngineLive('view-removed'); } catch {}
  rendererTileRects.delete(id);
  expectedTileViews.delete(id);
}

let appEntered = false;
// Everything that makes the app usable — Muse views, scheduler,
// companion server — starts ONLY here, after a successful login.
// Before that the window shows just the login gate: no view loads, no
// Muse session is touched, the companion serves nothing. (The update
// checker is the one exception since v1.0.9: it starts at app startup
// so an available update shows on the login screen itself.)

// ------------------------------------------------- instant UI updates
// v1.0.22 (user requirement 2026-12-14): minor UI updates appear inside
// the app with NO restart/reinstall. The renderer ships as a verified
// bundle (ui-update.js); hot-swap reloads ONLY this shell window —
// Muse tiles are separate WebContentsViews and keep login/state.
// Engine/main-process changes still use the force update below.
function currentUiVersion() { return activeUiVersion || app.getVersion(); }
function uiDiagnostics() {
  return { appVersion: app.getVersion(), uiVersion: currentUiVersion(), source: activeUiSource, instantUiUpdates };
}
function bundledShellPath() { return path.join(__dirname, 'renderer', 'index.html'); }
function shellIndexPath() {
  if (activeUiSource === 'bundle' && activeUiVersion) {
    return path.join(uiUpdate.bundleDir(app.getPath('userData'), activeUiVersion), 'index.html');
  }
  return bundledShellPath();
}
// Decide bundled vs cached bundle at startup. A bundle older than the
// app (engine updated past it) or invalid/incompatible is ignored —
// the bundled renderer is always the safe fallback.
function resolveActiveUi() {
  activeUiVersion = app.getVersion();
  activeUiSource = 'bundled';
  if (!instantUiUpdates) return;
  const pointer = uiUpdate.readActive(app.getPath('userData'));
  if (!pointer) return;
  if (!uiUpdate.isNewer(pointer.uiVersion, app.getVersion())
      && pointer.uiVersion !== app.getVersion()) {
    logEvent('ui-update', null, `cached UI ${pointer.uiVersion} is older than app ${app.getVersion()} — using bundled UI`);
    return;
  }
  const dir = uiUpdate.bundleDir(app.getPath('userData'), pointer.uiVersion);
  if (!uiUpdate.validateBundleDir(dir, pointer.uiVersion, app.getVersion())) {
    logEvent('ui-update', null, `cached UI bundle ${pointer.uiVersion} invalid/incompatible — using bundled UI (rollback)`);
    recordEvent('ui_update_rollback');
    return;
  }
  activeUiVersion = pointer.uiVersion;
  activeUiSource = 'bundle';
  logEvent('ui-update', null, `using cached UI bundle ${pointer.uiVersion} (app ${app.getVersion()})`);
}
function loadShell() {
  if (!win) return;
  settingsOpen = false; // fresh shell starts with Settings closed
  win.loadFile(shellIndexPath());
}
function shellBusyReason() {
  if (shellTyping) return 'typing in the shell';
  if (pendingCountdowns.size) return 'auto-allow countdown running';
  if (allowClickInProgress.size) return 'allow click in progress';
  return null;
}
function scheduleShellSwap(version) {
  if (shellSwapPending && shellSwapPending.version === version) return;
  if (shellSwapPending) clearTimeout(shellSwapPending.timer);
  shellSwapPending = { version, since: Date.now(), timer: null, deferLogged: false };
  const tick = () => {
    if (!shellSwapPending || shellSwapPending.version !== version) return;
    const busy = shellBusyReason();
    const waited = Date.now() - shellSwapPending.since;
    if (busy && waited < UI_SWAP_DEFER_MAX_MS) {
      if (!shellSwapPending.deferLogged) {
        shellSwapPending.deferLogged = true;
        logEvent('ui-update', null, `UI ${version} ready — swap deferred (${busy})`);
      }
      shellSwapPending.timer = setTimeout(tick, 2000);
      return;
    }
    shellSwapPending = null;
    doShellSwap(version);
  };
  tick();
}
let shellAckWait = null; // { version, previousVersion, previousSource }
function doShellSwap(version) {
  const previousVersion = currentUiVersion();
  const previousSource = activeUiSource;
  uiUpdate.writeActive(app.getPath('userData'), {
    uiVersion: version, previousUiVersion: previousVersion, appliedAt: new Date().toISOString(),
  });
  activeUiVersion = version;
  activeUiSource = 'bundle';
  shellAckWait = { version, previousVersion, previousSource };
  logEvent('ui-update', null, `hot-swapping shell to UI ${version} (tiles untouched, no restart)`);
  loadShell();
  clearTimeout(shellAckTimer);
  shellAckTimer = setTimeout(() => {
    if (shellAckWait && shellAckWait.version === version) {
      rollbackShell(`UI ${version} shell did not acknowledge within ${Math.round(UI_ACK_TIMEOUT_MS / 1000)}s`);
    }
  }, UI_ACK_TIMEOUT_MS);
}
function rollbackShell(reason) {
  const wait = shellAckWait;
  shellAckWait = null;
  clearTimeout(shellAckTimer);
  recordEvent('ui_update_rollback');
  recordEvent('ui_update_failed');
  logEvent('ui-update', null, `${reason} — rolling back to previous UI`);
  const prev = wait && wait.previousSource === 'bundle' ? wait.previousVersion : null;
  const dir = prev ? uiUpdate.bundleDir(app.getPath('userData'), prev) : null;
  if (prev && uiUpdate.validateBundleDir(dir, prev, app.getVersion())) {
    activeUiVersion = prev;
    activeUiSource = 'bundle';
    uiUpdate.writeActive(app.getPath('userData'), {
      uiVersion: prev, previousUiVersion: wait.version, appliedAt: new Date().toISOString(), rollback: true,
    });
  } else {
    activeUiVersion = app.getVersion();
    activeUiSource = 'bundled';
  }
  loadShell();
  pushState();
}
function onShellReady() {
  if (!shellAckWait) return;
  const { version } = shellAckWait;
  shellAckWait = null;
  clearTimeout(shellAckTimer);
  lastUiUpdate = { version, at: new Date().toISOString() };
  recordEvent('ui_update_applied');
  logEvent('ui-update', null, `UI updated to ${version} — no restart needed (app ${app.getVersion()})`);
  if (win) win.webContents.send('ui-updated', lastUiUpdate);
  pushState();
  layoutViews();
  setTimeout(() => recoverAllTileViews('ui-swap'), 500); // v1.0.23 shell swap must not strand tiles
}
async function checkUiUpdate(reason) {
  if (!instantUiUpdates || uiCheckInFlight) return;
  uiCheckInFlight = true;
  try {
    recordEvent('ui_update_check');
    const res = await uiUpdate.checkAndStage({
      userData: app.getPath('userData'),
      appVersion: app.getVersion(),
      currentUiVersion: currentUiVersion(),
      latestUrl: updateEnvHook('MUSE_MULTI_UPDATE_LATEST') || undefined,
    });
    if (res.status === 'up-to-date') {
      logEvent('ui-update', null, `UI up to date (${currentUiVersion()}) [${reason || 'check'}]`);
    } else if (res.status === 'incompatible') {
      logEvent('ui-update', null, `UI ${res.manifest.uiVersion} needs app ${res.manifest.minAppVersion} (running ${app.getVersion()}) — waiting for engine update`);
    } else if (res.status === 'staged') {
      recordEvent('ui_update_downloaded');
      logEvent('ui-update', null, `UI bundle ${res.manifest.uiVersion} downloaded + SHA-256 verified — applying without restart`);
      scheduleShellSwap(res.manifest.uiVersion);
    }
  } catch (e) {
    recordEvent('ui_update_failed');
    logEvent('ui-update', null, `UI update check failed (${reason || 'check'}): ${(e && e.message) || e} — keeping current UI ${currentUiVersion()}`);
  } finally {
    uiCheckInFlight = false;
  }
}

let lastFirebaseRefreshCheckAt = 0;
function maybeRefreshFirebaseSession(reason) {
  if (!loggedIn || !firebaseConfig) return;
  if (firebaseSession && firebaseSession.expiresAt > Date.now() + 5 * 60 * 1000) return;
  const now = Date.now();
  if (now - lastFirebaseRefreshCheckAt < 60000) return; // focus flapping guard
  lastFirebaseRefreshCheckAt = now;
  ensureFirebaseSession(reason || 'resume check');
}

// ------------------------------------------------- v1.0.36 engine/tray
// Desktop = engine. Phone/browser = main interface. The window is only
// for login/manage; closing it hides to the tray and auto approve,
// sweep, companion mirror and history sync keep running in main.
function engineStatus() {
  const lite = liteStats();
  return {
    engineMode, startInTray, autoStartEngine, idleSleepMinutes, autoApprovePaused,
    foreground: true, foregroundV83,
    windowVisible: !!(win && win.isVisible() && !win.isMinimized()),
    saved: lite.saved, shown: lite.shown, live: lite.live,
    sleeping: lite.sleeping, maxLive: lite.maxLive, tiers: tierCounts(),
    lowTierHours,
    maxTrayLive: MAX_TRAY_LIVE, peakLive: peakLiveViews, peakTrayLive: peakTrayLiveViews,
    trayUnloadedShown: trayUnloadedShown.size, trayUnloadDeferred: trayUnloadDeferred.size,
    inTray, shownTilesDeferred,
    companionListening: !!companionStatus.listening,
    mirrorPort: companionStatus.port || 4780,
  };
}
function trayIcon() {
  try {
    const p = require('path').join(__dirname, 'assets', 'tray.png');
    const img = nativeImage.createFromPath(p);
    if (img && !img.isEmpty()) return img;
  } catch {}
  return nativeImage.createEmpty();
}
function refreshTray() {
  if (!tray) return;
  const st = engineStatus();
  tray.setToolTip(`Muse Multi engine — ${st.live} live / ${st.sleeping} sleeping of ${st.saved}`
    + `${autoApprovePaused ? ' · auto approve PAUSED' : ''}`);
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open Muse Multi', click: () => showEngineWindow('tray') },
    { label: autoApprovePaused ? 'Resume auto approve' : 'Pause auto approve',
      click: () => setAutoApprovePaused(!autoApprovePaused, 'tray') },
    { label: `Engine: ${st.live} live, ${st.sleeping} sleeping, ${st.saved} saved`, enabled: false },
    { type: 'separator' },
    { label: 'Quit Muse Multi', click: () => { quitting = true; app.quit(); } },
  ]));
}
function createTray() {
  // v1.0.83: NO tray icon, ever. Any legacy call just destroys a
  // leftover tray object; the window stays foreground instead.
  destroyTray();
  return null;
}
function destroyTray() {
  if (tray) { try { tray.destroy(); } catch {} tray = null; }
}
// v1.0.64 auto-start on Windows login (owner: tray engine must be
// alive and approving without opening the app). Electron login item
// = per-user HKCU Run entry, NO admin. The login item launches with
// --engine-autostart: with an existing local login the engine enters
// straight into the tray (like update-resume); a fresh install with
// no login record still shows the create-login gate, never bypassed.
const ENGINE_AUTOSTART_ARG = '--engine-autostart';
function registerAutoStartEngine(reason) {
  const want = !!autoStartEngine; // v1.0.83 autostart opens FOREGROUND, never hidden
  if (process.platform !== 'win32' || !app.isPackaged) {
    logEvent('engine', null,
      `auto-start on Windows login ${want ? 'ON' : 'OFF'} (registration skipped: ${process.platform}${app.isPackaged ? '' : ', unpackaged'}; marker=autostart-${want ? 'on' : 'off'})`);
    return want;
  }
  try {
    app.setLoginItemSettings({ openAtLogin: want, path: process.execPath, args: [ENGINE_AUTOSTART_ARG] });
    let verified = null;
    try {
      verified = app.getLoginItemSettings({ path: process.execPath, args: [ENGINE_AUTOSTART_ARG] }).openAtLogin;
    } catch {}
    logEvent('engine', null,
      `auto-start on Windows login ${want ? 'registered' : 'removed'} (per-user, no admin; ${reason || 'settings'}; verified=${verified}; marker=autostart-${want ? 'on' : 'off'})`);
    return verified == null ? want : verified;
  } catch (e) {
    logEvent('engine', null, `auto-start registration failed (${(e && e.message) || e}) — engine still runs this session`);
    return false;
  }
}
// v1.0.64 engine watchdog: while logged in, the tray engine must
// never silently die — tray icon, approval sweep, tile scan, tier
// scheduler, companion server and hidden rotation are re-asserted
// every 15s (all starters are idempotent), and hidden Always-Allow
// views are re-parked full-size. Companion death is covered here
// too (the older companion-only watchdog remains as a second net).
function startEngineWatchdog() {
  if (engineWatchdogTimer) return;
  engineWatchdogTimer = setInterval(() => {
    if (quitting || !loggedIn) return;
    try {
      destroyTray(); // v1.0.83 no tray icon
      if (win && (!win.isVisible() || win.isMinimized())) {
        logEvent('engine', null, 'watchdog: window hidden/minimized — restoring foreground (no tray)');
        showForegroundWindow('watchdog');
      }
      if (!startupRamp.active) { // v1.0.86 watchdog must not defeat slow ramp
        startApprovalSweepTimer(); startTileScanTimer(); startTierScheduler();
      }
      startIdleSleepTimer();
      if (companionEnabled && !companionStatus.listening && !companionRetryTimer) {
        logEvent('engine', null, 'watchdog: companion not listening — restarting it');
        startCompanion();
      }
      if (!startupRamp.active) ensureHiddenAlwaysAllowViews('engine-watchdog');
      if (!startupRamp.active) layoutViews({ push: false });
    } catch (e) {
      logEvent('engine', null, `watchdog tick failed (${(e && e.message) || e}) — retrying next tick`);
    }
  }, 15000);
  if (engineWatchdogTimer.unref) engineWatchdogTimer.unref();
}
async function captureComposerDraft(id) {
  const view = views.get(id);
  if (!view) return 0;
  try {
    const text = await view.webContents.executeJavaScript(`(() => {
      const els = [...document.querySelectorAll('textarea, [contenteditable="true"]')];
      const el = els.find(e => e.getClientRects && e.getClientRects().length > 0);
      if (!el) return '';
      const v = el.tagName === 'TEXTAREA' ? el.value : el.textContent;
      return String(v || '').slice(0, 8000);
    })()`);
    if (text && String(text).trim()) capturedDrafts[id] = String(text);
    else delete capturedDrafts[id];
    return capturedDrafts[id] ? capturedDrafts[id].length : 0;
  } catch { return 0; }
}
async function restoreCapturedDrafts() {
  for (const id of visibleIds()) {
    if (!capturedDrafts[id]) continue;
    const deadline = Date.now() + 30000;
    while (Date.now() < deadline && !windowInTray()) {
      if (views.has(id) && viewLoadState(id).status === 'loaded') {
        const len = capturedDrafts[id].length;
        if (await fillComposer(id, capturedDrafts[id])) {
          delete capturedDrafts[id];
          logEvent('engine', id, `draft restored for Muse ${id} after tray reopen (${len} chars, text not logged)`);
        }
        break;
      }
      await sleep(500);
    }
  }
}
function scheduleTrayUnloadRetry() {
  if (trayUnloadTimer) return;
  trayUnloadTimer = setInterval(() => {
    if (!windowInTray() || !trayUnloadDeferred.size) {
      clearInterval(trayUnloadTimer); trayUnloadTimer = null; return;
    }
    unloadShownForTray('deferred-retry');
  }, 5000);
  if (trayUnloadTimer.unref) trayUnloadTimer.unref();
}
// v1.0.37: unload shown views the moment the window hides to tray.
// Never mid-approve/mid-send/mid-typing: those defer (logged) and
// retry every 5s until safe; sessions/partitions are never touched.
async function unloadShownForTray(reason) {
  if (!loggedIn) return;
  const ids = visibleIds().filter(id => views.has(id) && !trayUnloadedShown.has(id));
  for (const id of visibleIds()) {
    if (!views.has(id) || trayUnloadedShown.has(id)) trayUnloadDeferred.delete(id);
  }
  // v1.0.38: deferral checks + draft capture run in PARALLEL for all
  // shown tiles, then every safe tile sleeps in one synchronous pass.
  // The old sequential await-per-tile loop kept shown views live for
  // ~1s after the window hid (Hermes peakTrayLive=3).
  const checks = await Promise.all(ids.map(async (id) => {
    const acc = ACCOUNTS.find(a => a.id === id);
    let defer = '';
    if (sendInProgress.has(id)) defer = 'send-in-flight';
    else if (accountBusy(id)) defer = 'busy-approve-or-sweep';
    else if (acc && acc.needsAllow) defer = 'pending-approval';
    else {
      try { const st = await pageState(id); if (st && st.typing) defer = 'typing'; } catch {}
    }
    const draftLen = defer ? 0 : await captureComposerDraft(id);
    return { id, defer, draftLen };
  }));
  let unloaded = 0;
  for (const { id, defer, draftLen } of checks) {
    if (!views.has(id)) { trayUnloadDeferred.delete(id); continue; }
    if (defer) {
      if (trayUnloadDeferred.get(id) !== defer) {
        logEvent('engine', id,
          `tray unload deferred profile=${id} reason=${defer} — view kept live until safe, retry in 5s`);
      }
      trayUnloadDeferred.set(id, defer);
      continue;
    }
    trayUnloadDeferred.delete(id);
    if (accountBusy(id) || sendInProgress.has(id)) { // became busy during capture
      trayUnloadDeferred.set(id, 'became-busy');
      logEvent('engine', id, `tray unload deferred profile=${id} reason=became-busy — retry in 5s`);
      continue;
    }
    idleSleptShown.add(id);
    trayUnloadedShown.add(id);
    if (sleepAccountView(id, `tray hide unload shown view (${reason || 'hide'})`)) {
      unloaded += 1;
      logEvent('engine', id,
        `tray unload profile=${id} draftChars=${draftLen} session kept in partition`);
    } else {
      idleSleptShown.delete(id); trayUnloadedShown.delete(id);
      trayUnloadDeferred.set(id, 'sleep-refused');
    }
  }
  if (trayUnloadDeferred.size) scheduleTrayUnloadRetry();
  noteEngineLive('tray-unload');
  const live = liteStats().live;
  logEvent('engine', null,
    `tray unload done (${reason || 'hide'}): unloaded=${unloaded} deferred=${trayUnloadDeferred.size} `
    + `live=${live} maxTrayLive=${MAX_TRAY_LIVE}${live > MAX_TRAY_LIVE ? ' — over-cap only while deferred work finishes safely (' + [...trayUnloadDeferred.entries()].map(([i, r]) => `profile=${i}:${r}`).join(' ') + ')' : ''}`);
  ensureHiddenAlwaysAllowViews('tray-unload');
  pushState(); refreshTray();
}
let lastForegroundAt = 0;
function showForegroundWindow(reason) {
  if (!win || quitting || updateQuitting) return;
  // v1.0.86 break show/hide/minimize restore loops + startup pile-up:
  // already foreground during ramp = do nothing heavy.
  if (startupRamp.active && win.isVisible() && !win.isMinimized()) return;
  if (Date.now() - lastForegroundAt < 2000 && win.isVisible() && !win.isMinimized()) return;
  lastForegroundAt = Date.now();
  trayHideInProgress = false; trayShowQueued = false;
  // v1.0.38: leaving tray — shown tiles (incl. start-in-tray deferred
  // ones, created now for the first time) wake together as before.
  inTray = false;
  shownTilesDeferred = false;
  windowHiddenSince = 0;
  if (win.isMinimized()) win.restore();
  try { win.setMinimizable(false); } catch {} // v1.0.85 no minimize, ever
  win.show();
  try { win.moveTop(); } catch {}
  win.focus();
  // Wake idle-slept shown tiles together (instant model preserved).
  idleSleptShown.clear();
  trayUnloadedShown.clear();
  trayUnloadDeferred.clear();
  if (trayUnloadTimer) { clearInterval(trayUnloadTimer); trayUnloadTimer = null; }
  syncTileLoading(); layoutViews();
  restoreCapturedDrafts(); // drafts back into the same tiles
  noteEngineLive('window-shown');
  setTimeout(() => recoverAllTileViews('engine-show'), 300);
  logEvent('engine', null, `window foreground shown+focused (${reason || 'open'}) — shown tiles live, auto-approve sweep foreground`);
  maybeCheckUpdatesOnTrayShow(reason); // v1.0.53 tray open = update check
  pushState(); refreshTray();
}
function showEngineWindow(reason) { showForegroundWindow(reason); }
function notifyEngineTrayOnce() { /* v1.0.83: no tray notice — window is foreground */ }
// v1.0.38: unload shown views BEFORE tray state is marked, so
// peakTrayLive accounting starts only once live <= MAX_TRAY_LIVE
// (or a logged deferral is the sole reason it is over). The window
// hides first for the user; trayHideInProgress already enforces the
// cap on any new wake while the unload runs.
async function hideToTray(reason) {
  // v1.0.83: hiding to tray is REFUSED — foreground always. Any
  // legacy caller (close/settings/test) gets the window restored
  // shown+focused instead; shown tiles are never unloaded for tray.
  logEvent('engine', null,
    `hide-to-tray refused (${reason || 'close'}) — foreground always, no tray hidden; window restored shown+focused`);
  inTray = false; shownTilesDeferred = false; trayHideInProgress = false;
  showForegroundWindow('hide-refused');
}
function setAutoApprovePaused(value, source) {
  autoApprovePaused = !!value;
  // v1.0.76: pausing cancels in-flight countdowns at once — a card
  // counted down before the pause must not still click after it.
  if (autoApprovePaused) {
    for (const id of [...pendingCountdowns.keys()]) cancelCountdown(id, true);
  }
  logEvent('engine', null, autoApprovePaused
    ? `auto approve PAUSED (${source || 'settings'}) — approvals wait, nothing auto-clicks`
    : `auto approve RESUMED (${source || 'settings'})`);
  if (!autoApprovePaused) {
    for (const acc of ACCOUNTS) maybeStartPendingCountdown(acc.id);
    ensureHiddenAlwaysAllowViews('resume');
  }
  pushState(); refreshTray();
}
// Idle shown-tile sleep: window hidden/minimized for idleSleepMinutes
// -> shown tiles sleep (view destroyed, login kept) and join the
// hidden rotation (auto tier) / tier scheduler (active/low), so RAM
// drops to the rotation batch only. Busy/pending tiles never sleep.
function startIdleSleepTimer() {
  if (idleSleepTimer) return;
  const tickMs = Number(process.env.MUSE_MULTI_IDLE_TICK_MS) || 30000;
  idleSleepTimer = setInterval(() => {
    if (!loggedIn || !win) return;
    // v1.0.83 foreground: shown tiles stay live, never idle-sleep.
    windowHiddenSince = 0; return;
    const hidden = !win.isVisible() || win.isMinimized();
    if (!hidden) { windowHiddenSince = 0; return; }
    if (!windowHiddenSince) windowHiddenSince = Date.now();
    if (!idleSleepMinutes) return;
    if (Date.now() - windowHiddenSince < idleSleepMinutes * 60000) return;
    let slept = 0;
    for (const id of visibleIds()) {
      if (!views.has(id) || idleSleptShown.has(id)) continue;
      const acc = ACCOUNTS.find(a => a.id === id);
      if (accountBusy(id) || (acc && acc.needsAllow)) continue;
      idleSleptShown.add(id);
      if (sleepAccountView(id, `idle shown tile, window hidden ${idleSleepMinutes}m (engine)`)) slept += 1;
      else idleSleptShown.delete(id);
    }
    if (slept) {
      logEvent('engine', null,
        `idle sleep: ${slept} shown tile(s) slept — ${liteStats().live} live view(s) left (rotation batch only)`);
      ensureHiddenAlwaysAllowViews('idle-sleep');
      collectRamMetrics('idle-sleep');
      pushState(); refreshTray();
    }
  }, tickMs);
  if (idleSleepTimer.unref) idleSleepTimer.unref();
}

// ------------------------------------------------- v1.0.36 priority tiers
// User sets priority among up to 100 profiles:
//  auto   = top 5-10 auto-approve tier: Always Allow ON, frequent
//           checks (sweep interval), always covered by rotation.
//  active = working tier: history/preview sync to phone/browser every
//           few minutes (wake batch, then sleep).
//  low    = rest: checked/synced only every lowTierHours (1/2/5h),
//           then visible in mobile/browser; asleep between checks.
// All wakes share the hard pool: shown <=5 + hidden batch <=2 (maxLive 7; tray total <=2).
let accountTiers = {}; // id -> 'auto'|'active'|'low'
let accountPrevTiers = {}; // v1.0.77 id -> tier before All-Auto-Approve ON (restored on OFF)
let allAutoApproveOn = false; // v1.0.77 All ON currently applied (prevTier capture active)
let lowTierHours = 3; // 1|3|5|10|24 — brief wake-check-sleep, then asleep (Muse works server-side)
let tierLastSyncAt = {}; // id -> ms, persisted (spacing survives restart)
let tierAwake = new Set();
let tierTimer = null;
const ACTIVE_TIER_SYNC_MS = Number(process.env.MUSE_MULTI_ACTIVE_TIER_MS) || 5 * 60000;
function tierOf(id) {
  const t = accountTiers[id];
  if (t === 'auto' || t === 'active' || t === 'low') return t;
  return alwaysAllow.has(id) ? 'auto' : 'active';
}
function tierCounts() {
  const c = { auto: 0, active: 0, low: 0, liveByTier: { auto: 0, active: 0, low: 0 } };
  for (const a of ACCOUNTS) {
    const t = tierOf(a.id); c[t] += 1;
    if (views.has(a.id)) c.liveByTier[t] += 1;
  }
  return c;
}
function setTier(id, tier, source) {
  const acc = ACCOUNTS.find(a => a.id === id);
  if (!acc || !['auto', 'active', 'low'].includes(tier)) return false;
  const prev = tierOf(id);
  accountTiers[id] = tier;
  // v1.0.77 manual tier choice while All-Auto-Approve is ON becomes
  // the tier restored when All turns OFF (never silently reverted).
  if (allAutoApproveOn && source !== 'all-auto-approve') {
    if (tier === 'auto') delete accountPrevTiers[id];
    else accountPrevTiers[id] = tier;
  }
  if (tier === 'auto') {
    // Auto-approve tier means Always Allow ON + frequent coverage.
    if (!alwaysAllow.has(id)) { alwaysAllow.add(id); recordEvent('toggle_on', id); }
    if (!liteWakePriority.includes(id)) liteWakePriority.push(id);
    liteWakeNextAt[id] = 0;
    maybeStartPendingCountdown(id);
  } else if (prev === 'auto' && alwaysAllow.has(id)) {
    // Leaving the auto tier stops auto approve for this profile
    // (plain, logged) — frequent approval is the auto tier's job.
    alwaysAllow.delete(id); recordEvent('toggle_off', id);
    cancelCountdown(id, true);
  }
  tierLastSyncAt[id] = 0; // due at next scheduler tick
  logEvent('tier', id, `Muse ${id} tier ${prev} -> ${tier} (${source || 'settings'})`
    + `${tier === 'auto' ? ' — Always Allow ON, frequent checks' : tier === 'low' ? ` — sync every ${lowTierHours}h` : ' — regular sync'}`);
  saveState();
  scheduleAutoRotation('tier-change');
  ensureHiddenAlwaysAllowViews('tier-change');
  syncTileLoading(); layoutViews(); pushState(); refreshTray();
  return true;
}
function bulkTopTier(n, source) {
  const count = Math.max(1, Math.min(20, Number(n) || 10));
  const top = priorityOrder.slice(0, count);
  let demoted = 0;
  for (const acc of ACCOUNTS) {
    if (top.includes(acc.id)) continue;
    if (tierOf(acc.id) === 'auto') { setTier(acc.id, 'active', source || 'bulk-top'); demoted += 1; }
  }
  for (const id of top) setTier(id, 'auto', source || 'bulk-top');
  logEvent('tier', null,
    `bulk tier: top ${top.length} by priority = Auto-approve, ${demoted} previous auto demoted to Active (${source || 'settings'})`);
  scheduleAutoRotation('bulk-top');
  saveState(); pushState();
  return { top: top.length, demoted };
}
// v1.0.59 All Auto Approve ON/OFF (website); v1.0.77 previous tiers
// are preserved across ON/OFF (prevTier), never conflated to Active.
function setAllAutoApprove(value, source) {
  // v1.0.77 tier preservation: All ON stores each account's previous
  // tier (prevTier) and promotes to auto; All OFF restores prevTier
  // (low stays low, active stays active) instead of conflating every
  // account auto->active. Batched: one save/layout/push, not per
  // account (setTier loop fired saveState+layout 100x).
  const plan = engineLogic.planAllAutoApprove(ACCOUNTS.map(acc => ({
    id: acc.id, tier: tierOf(acc.id),
    alwaysAllow: alwaysAllow.has(acc.id),
    prevTier: accountPrevTiers[acc.id] || null,
  })), !!value);
  let changed = 0;
  for (const step of plan) {
    if (step.changed) changed += 1;
    accountTiers[step.id] = step.tier;
    if (step.prevTier) accountPrevTiers[step.id] = step.prevTier;
    else delete accountPrevTiers[step.id];
    if (step.alwaysAllow) {
      if (!alwaysAllow.has(step.id)) { alwaysAllow.add(step.id); recordEvent('toggle_on', step.id); }
      if (!visibleIds().includes(step.id) && !liteWakePriority.includes(step.id)) {
        liteWakePriority.push(step.id); liteWakeNextAt[step.id] = 0;
      }
      maybeStartPendingCountdown(step.id);
    } else if (alwaysAllow.has(step.id)) {
      alwaysAllow.delete(step.id); recordEvent('toggle_off', step.id);
      cancelCountdown(step.id, true);
    }
    tierLastSyncAt[step.id] = 0; // due at next scheduler tick
  }
  allAutoApproveOn = !!value;
  recordEvent(value ? 'always_allow_all_on' : 'always_allow_all_off');
  scheduleAutoRotation('all-auto-approve');
  ensureHiddenAlwaysAllowViews('all-auto-approve');
  syncTileLoading(); resetSweepSchedule(); saveState(); layoutViews(); pushState();
  logEvent('always-allow-all', null,
    `All Auto Approve ${value ? 'ON' : 'OFF'} (${source || 'mirror'}): ${changed} changed, ${ACCOUNTS.length} total`
    + (value ? ' — previous tiers stored for restore' : ' — previous tiers restored'));
  return { changed, total: ACCOUNTS.length };
}
function tierIntervalMs(tier) {
  if (tier === 'auto') return sweepIntervalMs();
  if (tier === 'active') return ACTIVE_TIER_SYNC_MS;
  return lowTierHours * 3600000;
}
let lastLowWakeStartAt = 0;
async function tierWakeSync(id) {
  if (tierAwake.has(id)) return;
  tierAwake.add(id);
  const wakeStartedAt = Date.now();
  if (tierOf(id) === 'low') lastLowWakeStartAt = wakeStartedAt;
  logEvent('tier', id,
    `Muse ${id} ${tierOf(id)} tier wake — brief connect/check/sync, then sleep again (Muse keeps working server-side)`);
  try {
    const ok = await ensureViewLoaded(id, `tier ${tierOf(id)} sync`);
    if (ok) {
      await extractHistory(id, { wake: false, source: 'tier', recentFallback: historyNeedsBackfill(id) });
      // Approval check on the same wake (low/active with Always Allow
      // manually ON still only gets checked at its tier interval).
      if (alwaysAllow.has(id) && !autoApprovePaused) {
        const acc = ACCOUNTS.find(a => a.id === id);
        if (acc && acc.needsAllow) maybeStartPendingCountdown(id);
        else if (approvalSweep) await sweepApproval(id, 'tier-sync');
      }
    }
    tierLastSyncAt[id] = Date.now();
    saveState();
    logEvent('tier', id,
      `Muse ${id} ${tierOf(id)} tier check done in ${Math.round((Date.now() - wakeStartedAt) / 1000)}s — sleeping again, next wake in ${tierOf(id) === 'low' ? lowTierHours + 'h' : Math.round(tierIntervalMs(tierOf(id)) / 60000) + 'm'}`);
  } catch (e) {
    tierLastSyncAt[id] = Date.now();
    logEvent('tier', id, `Muse ${id} tier sync failed (${(e && e.message) || e}) — retries next interval`);
  } finally {
    logEvent('scan', id,
      `completed profile=${id} durationMs=${Date.now() - wakeStartedAt} result=tier-${tierOf(id)}-sync`);
    tierAwake.delete(id);
    if (isHiddenAccount(id) && !accountBusy(id)) {
      sleepAccountView(id, 'tier sync done');
    }
    pushState(); refreshTray();
  }
}
function startTierScheduler() {
  if (tierTimer) return;
  if (startupRamp.active) return; // v1.0.85 deferred until ramp done
  tierSchedulerStartedAt = Date.now(); // v1.0.77 overdue baseline
  const tickMs = Number(process.env.MUSE_MULTI_TIER_TICK_MS) || 30000;
  tierTimer = setInterval(() => {
    if (!loggedIn) return;
    const now = Date.now();
    // Auto tier hidden accounts are covered by the rotation already.
    ensureHiddenAlwaysAllowViews('tier-tick'); // yields a slot when overdue >2x
    // v1.0.77 single admission count: slots from views.size vs the
    // coherent cap (tray<=2, else shown5+hidden2=7 max).
    let slots = Math.max(0, liveCap() - views.size);
    if (!slots) return;
    const rank = { auto: 0, active: 1, low: 2 };
    const overdueRatio = a => (now - (tierLastSyncAt[a.id] || tierSchedulerStartedAt || now))
      / Math.max(1, tierIntervalMs(tierOf(a.id)));
    const due = ACCOUNTS
      .filter(a => tierOf(a.id) !== 'auto') // auto = rotation
      .filter(a => isHiddenAccount(a.id) && !views.has(a.id) && !tierAwake.has(a.id))
      .filter(a => now - (tierLastSyncAt[a.id] || 0) >= tierIntervalMs(tierOf(a.id)))
      // Most-overdue first (starvation), then active before low.
      .sort((x, y) => (overdueRatio(y) - overdueRatio(x))
        || (rank[tierOf(x.id)] - rank[tierOf(y.id)])
        || (priorityOrder.indexOf(x.id) - priorityOrder.indexOf(y.id)));
    const lowGapMs = Number(process.env.MUSE_MULTI_LOW_WAKE_GAP_MS) || 30000;
    for (const acc of due) {
      if (slots <= 0) break;
      // Stagger low-tier wakes: never many at once — at most one low
      // wake running, and low wake starts are spaced out, so 90 low
      // profiles trickle through brief checks instead of spiking RAM.
      if (tierOf(acc.id) === 'low') {
        if ([...tierAwake].some(x => tierOf(x) === 'low')) continue;
        if (Date.now() - lastLowWakeStartAt < lowGapMs) continue;
      }
      slots -= 1;
      logEvent('scan', acc.id,
        `scheduled profile=${acc.id} due=${new Date(now).toISOString()} tier=${tierOf(acc.id)}`);
      tierWakeSync(acc.id);
    }
  }, tickMs);
  if (tierTimer.unref) tierTimer.unref();
}


// ------------------------------------------------- v1.0.85 slow startup
// Owner: app opens loading nothing initially, then slowly one by
// one accounts connect/wake, most sleeping, no force at start,
// stable for 100 accounts, no hang/white/Not Responding. The ramp
// loads ONLY the shown tiles (<=5), one at a time, waiting for the
// previous load to settle (or the stuck cap) plus the gap. Hidden
// OFF accounts never load; hidden ON accounts wait for the built-in
// approval agent rotation after the ramp. Explicit owner clicks
// still load at once (syncTileLoading explicit).
function startStartupRamp(enterReason) {
  const plan = engineLogic.startupPlan(visibleIds(),
    { quietMs: STARTUP_QUIET_MS, gapMs: STARTUP_GAP_MS });
  startupRamp = {
    active: true, queue: plan.map(x => x.id),
    nextAt: Date.now() + STARTUP_QUIET_MS, startedAt: Date.now(),
    lastLoadStartedAt: 0, loadedCount: 0, timer: null,
    enterReason: enterReason || 'app-entered',
  };
  const sleeping = ACCOUNTS.length - visibleIds().length;
  logEvent('startup-ramp', null,
    `slow startup: loading nothing for ${Math.round(STARTUP_QUIET_MS / 1000)}s, `
    + `then ${plan.length} shown account(s) one by one every `
    + `${Math.round(STARTUP_GAP_MS / 1000)}s; ${sleeping} of ${ACCOUNTS.length} `
    + `saved account(s) stay sleeping (hidden OFF never load; hidden ON `
    + `join the approval-agent rotation after startup)`);
  pushState(); layoutViews();
  startupRamp.timer = setInterval(processStartupRamp, 1000);
  if (startupRamp.timer.unref) startupRamp.timer.unref();
}
function processStartupRamp() {
  if (!startupRamp.active || !loggedIn) return;
  // Hard cap: the ramp always finishes, even if loads misbehave.
  if (Date.now() - startupRamp.startedAt > 300000) {
    logEvent('startup-ramp', null, 'startup ramp cap reached — finishing ramp');
    finishStartupRamp();
    return;
  }
  // Drop queued tiles the owner already opened explicitly / unshown.
  startupRamp.queue = startupRamp.queue.filter(id =>
    visibleIds().includes(id) && viewLoadState(id).status === 'sleeping');
  const loadingCount = visibleIds()
    .filter(id => viewLoadState(id).status === 'loading').length;
  const step = engineLogic.startupNextAction({
    queue: startupRamp.queue, now: Date.now(), nextAt: startupRamp.nextAt,
    loadingCount, lastLoadStartedAt: startupRamp.lastLoadStartedAt,
  });
  if (step.action === 'done') { finishStartupRamp(); return; }
  if (step.action !== 'load') return;
  startupRamp.queue = startupRamp.queue.filter(id => id !== step.id);
  startupRamp.lastLoadStartedAt = Date.now();
  startupRamp.nextAt = Date.now() + STARTUP_GAP_MS;
  startupRamp.loadedCount += 1;
  logEvent('startup-ramp', step.id,
    `connecting Muse ${step.id} (${startupRamp.loadedCount} of shown, `
    + `${startupRamp.queue.length} still queued, rest sleeping)`);
  startLoad(step.id);
  pushState(); layoutViews();
}
function finishStartupRamp() {
  if (!startupRamp.active) return;
  const enterReason = startupRamp.enterReason;
  if (startupRamp.timer) clearInterval(startupRamp.timer);
  startupRamp.active = false;
  startupRamp.queue = [];
  startupSoftUntil = Date.now() + engineLogic.STARTUP_SOFT_MS;
  logEvent('startup-ramp', null,
    `slow startup done in ${Math.round((Date.now() - startupRamp.startedAt) / 1000)}s — `
    + `${liteStats().live} live, ${liteStats().sleeping} sleeping of `
    + `${ACCOUNTS.length} saved; approval agent + background work starting now, gently`);
  // Deferred background systems, staggered so finishing the ramp is
  // not itself a pile-up.
  // v1.0.86 stagger every background system 10s apart: finishing
  // the ramp must not itself be the pile-up that hangs the app.
  const later = (ms, fn) => setTimeout(fn, ms).unref?.();
  later(10000, () => startTileScanTimer());
  later(20000, () => startAccountNameTimer());
  // v1.0.88 approval agent sooner (5s): probe/sweep stagger inside
  // keeps it gentle (1-2 at a time); a card pending at startup must
  // not wait ramp+30s+first-sweep-stagger. Rotation stays at 30s.
  later(5000, () => startApprovalAgent());
  later(30000, () => scheduleAutoRotation('startup-ramp-done'));
  later(45000, () => ensureHiddenAlwaysAllowViews('startup-ramp-done'));
  later(60000, () => recoverAllTileViews('enter-app'));
  later(70000, () => startDiagnosticsTimer());
  setTimeout(async () => {
    await ensureFirebaseSession(enterReason || 'app entry');
    const reasons = [enterReason || 'app-entered'];
    if (diagVersionChanged) reasons.push(`version change to ${app.getVersion()}`);
    if (diagState.pending) reasons.push('pending upload');
    else if (!diagState.lastUploadAt || Date.now() - diagState.lastUploadAt > DIAG_HOURLY_MS) {
      reasons.push('stale last upload');
    }
    logEvent('diagnostics-upload', null,
      `attempt after startup ramp (${reasons.join(', ')}) — config ${firebaseConfig ? 'yes' : 'no'}, session ${firebaseSession ? 'yes' : 'no'}`);
    uploadDiagnosticsLog(reasons.join(', '), { force: true });
    setTimeout(() => { collectRamMetrics('app-entered'); pushState(); }, 5000);
  }, 10000).unref?.();
  later(80000, () => startScheduler());
  later(90000, () => startTierScheduler());
  later(15000, () => syncTileLoading()); // v1.0.86 missed shown tile, gently
  pushState(); layoutViews();
}

function enterApp(enterReason) {
  if (appEntered) return;
  appEntered = true;
  // v1.0.46: record the entered version locally on EVERY successful
  // entry and clear the one-shot just-installed marker — independent
  // of diagnostics upload / cloud config (Hermes: no-config copy kept
  // lastSeenVersion null forever, so install-over Cancel never fired).
  try {
    const vs = authEntry.enteredVersionState(app.getVersion());
    if (diagState.lastSeenVersion !== vs.lastSeenVersion
      || diagState.justInstalledVersion !== vs.justInstalledVersion) {
      diagState.lastSeenVersion = vs.lastSeenVersion;
      diagState.justInstalledVersion = vs.justInstalledVersion;
      diagState.justInstalledAt = vs.justInstalledAt;
      persistDiagState();
      logEvent('auth-entry', null,
        `lastSeenVersion=${vs.lastSeenVersion} written locally on entry; just-installed marker cleared`);
    }
  } catch {}
  // v1.0.83 foreground entry: window shown+focused on EVERY enter
  // (login, update-landed auto-entry, Windows autostart). No
  // start-in-tray, no deferred shown tiles — shown tiles load live.
  inTray = false; shownTilesDeferred = false; trayHideInProgress = false;
  idleSleptShown.clear(); trayUnloadedShown.clear(); trayUnloadDeferred.clear();
  destroyTray();
  if (win) {
    if (win.isMinimized()) win.restore();
    win.show();
    try { win.moveTop(); } catch {}
    win.focus();
  }
  windowHiddenSince = 0;
  logEvent('engine', null,
    `foreground entry (${enterReason || 'enter'}) — window shown+focused, shown tiles live, no tray`);
  // v1.0.6: shown tiles load together, instantly, like v1.0.2;
  // background accounts load when first shown.
  try { if (eventCounts.recordLayout(eventStore, app.getVersion(), layout, eventCounts.localDateKey(), null, false)) scheduleEventSave(); } catch {}
  logEvent('app-entered', null,
    `entered app v${app.getVersion()} FOREGROUND — slow staggered startup: `
    + `loading NOTHING first, then ${visibleIds().length} shown account(s) one by one `
    + `every ${Math.round(STARTUP_GAP_MS / 1000)}s; `
    + `${ACCOUNTS.length - visibleIds().length} account(s) stay sleeping`);
  // v1.0.62: companion/mirror server starts BEFORE tile loads so the
  // fixed link answers at once while tiles stagger in.
  startCompanion();
  if (!companionWatchdog) {
    companionWatchdog = setInterval(() => {
      if (!loggedIn || !companionEnabled) return;
      // v1.0.81 health self-check: status claims listening but the
      // socket is not (half-closed server) — restart on 4780 instead
      // of sitting dark behind the tunnel forever.
      if (companionStatus.listening && companionServer && !companionServer.listening) {
        logEvent('companion', null, 'watchdog: companion socket not listening — restarting on port ' + COMPANION_PORT);
        stopCompanion('watchdog health check');
        startCompanion();
        return;
      }
      if (!companionStatus.listening && !companionRetryTimer) startCompanion();
    }, 15000);
  }
  // v1.0.85 slow staggered startup: NOTHING account-shaped loads
  // here. The shell + companion (light, no accounts) are up; shown
  // accounts then connect one by one via the ramp, and every heavy
  // background system (approval agent, rotation, tiers, tile scan,
  // diagnostics, scheduler) starts only in finishStartupRamp().
  registerAutoStartEngine('app entered'); // Windows-login autostart, foreground
  startEngineWatchdog(); // foreground watchdog: window never stays hidden
  startTileViewWatchdog(); // v1.0.23 bounds/visibility drift repair
  destroyTray(); // v1.0.83 no tray icon
  startIdleSleepTimer();
  startStartupRamp(enterReason);
  showForegroundWindow(enterReason || 'app entered');
  // Auto-update: also check right after login (debounced; the startup
  // pre-login check usually covers it, this catches long login screens).
  if (Date.now() - lastUpdateCheckStartedAt >= UPDATE_ONLINE_DEBOUNCE_MS) {
    // v1.0.85: after the slow ramp, never in the startup pile-up.
    setTimeout(() => checkUpdates(false, 'after login'),
      STARTUP_QUIET_MS + visibleIds().length * STARTUP_GAP_MS + 30000);
  }
  layoutViews();
  pushState();
  sendCompanionInfo();
}
function createWindow() {
  clearFalseAutoNames('startup');
  loadState();
  loadDiagState(); // v1.0.23 persisted diagnostics upload state
  resolveActiveUi(); // v1.0.22 cached UI bundle vs bundled renderer
  loadEventStore();
  recordEvent('app_open');
  loadLoginRecord();
  noteStartupVersion(); // v1.0.46 one-shot just-installed marker
  loadAliasCache(); // v1.0.15 username -> email, this PC only
  // firebase-config.json: userData first, then beside the .exe, then the
  // app folder — dropping a real config in any of those turns Firebase
  // login + profile sync on with no rebuild. The shipped placeholder has
  // empty values and counts as not configured.
  // v1.0.27 auto-import: search userData, beside the exe, the app
  // folder and resources; a valid config found anywhere outside
  // userData is copied INTO userData at startup (overwriting a
  // placeholder/invalid userData copy — the old copy-only-if-absent
  // rule left a placeholder in place, so the next installer update
  // lost the config again). One paste / one found config then lasts
  // forever in userData; updates never touch it.
  const cfgDirs = [...new Set([
    app.getPath('userData'),
    path.dirname(app.getPath('exe')),
    __dirname,
    process.resourcesPath,
  ].filter(Boolean))];
  const cfgFound = firebase.loadFirebaseConfigWithSource(cfgDirs);
  firebaseConfig = cfgFound ? cfgFound.cfg : null;
  if (cfgFound && cfgFound.dir !== app.getPath('userData')) {
    try {
      const dest = path.join(app.getPath('userData'), 'firebase-config.json');
      fs.writeFileSync(dest + '.tmp', JSON.stringify(cfgFound.cfg, null, 2));
      fs.renameSync(dest + '.tmp', dest);
      logEvent('cloud-config', null,
        'firebase config auto-imported to userData at startup (found outside userData) — updates cannot lose it now');
    } catch (e) {
      logEvent('cloud-config', null,
        `firebase config found but auto-import to userData failed (${(e && e.message) || e}) — cloud login works this run, paste it in Settings to make it permanent`);
    }
  } else if (cfgFound) {
    logEvent('cloud-config', null, 'firebase config loaded from userData (permanent, survives updates)');
  }
  diagUploadInfo.configPresent = !!firebaseConfig;
  if (firebaseConfig) {
    syncStatus = 'Profile sync: Firebase configured — log in to sync your profile.';
  }
  // v1.0.9 diagnosis line: which login world this copy is in (cloud
  // config present or not, local login already created or not). No
  // secrets — just yes/no, so a screenshot/log can settle it at once.
  logEvent('startup', null, `v${app.getVersion()} — firebase config loaded: ${firebaseConfig ? 'yes' : 'no'}; local login record exists: ${loginRecord ? 'yes' : 'no'}`);
  if (!ACCOUNTS.some(a => a.id === focusedId)) focusedId = priorityOrder[0];
  engineAutostartLaunch = process.argv.includes(ENGINE_AUTOSTART_ARG);
  win = new BrowserWindow({
    height: 900, width: 1600, show: true, // v1.0.83 foreground always, incl. autostart
    minimizable: false, // v1.0.85 owner: no minimize — foreground always
    backgroundColor: '#0b0e13', // v1.0.85 no white flash while shell paints
    webPreferences: { backgroundThrottling: false, contextIsolation: true, nodeIntegration: false, preload: path.join(__dirname, 'preload-ui.js') },
  });
  win.loadFile(shellIndexPath()); // v1.0.22 bundled or cached UI bundle
  win.on('resize', layoutViews);
  // v1.0.23: window state changes are classic view-drift moments.
  for (const ev of ['maximize', 'unmaximize', 'restore', 'show']) {
    win.on(ev, () => setTimeout(() => recoverAllTileViews(`window-${ev}`), 300));
  }
  win.on('focus', () => {
    maybeCheckUpdatesOnFocus(); // v1.0.17
    maybeRefreshFirebaseSession('window focus'); // v1.0.27
  });
  win.webContents.on('render-process-gone', () => {
    recordEvent('crash_or_hang');
    logEvent('engine', null, 'renderer process gone — reloading shell; tray engine/approval keep running in main');
    try { win.webContents.reload(); } catch {}
  });
  win.webContents.on('unresponsive', () => recordEvent('crash_or_hang'));
  // v1.0.9: update check runs at startup, before login — if a newer
  // release exists, the Update button shows on the login screen.
  // v1.0.13: clear renamed-aside / stale backup leftovers from any
  // failed apply (best-effort; never blocks startup).
  setTimeout(() => { try { // v1.0.86 never sync-delete trees in createWindow
    const installDir = updateEnvHook('MUSE_MULTI_INSTALL_DIR')
      || (app.isPackaged ? path.dirname(app.getPath('exe')) : null);
    if (installDir) {
      const removed = updater.cleanupInstallLeftovers(installDir);
      if (removed) logEvent('update-cleanup', null, `removed ${removed} update leftover item(s) from the install folder`);
    }
  } catch {}
  try { restoreStagedUpdate(); } catch (e) { logEvent('update', null, `restoreStagedUpdate failed (${(e && e.message) || e}) — entry continues`); }
  }, 120000).unref?.();
  try { startUpdateChecker(); } catch (e) { logEvent('update', null, `startUpdateChecker failed (${(e && e.message) || e}) — entry continues`); }
  startEventUploadTimer();
  // v1.0.15: one-time update-restart resume. Token is consumed
  // (deleted) whether valid or not; only a valid, unexpired token for
  // exactly this version enters without password.
  const resumeMeta = consumeResumeToken();
  if (resumeMeta) { tryResumeAfterUpdate(resumeMeta); }
  // v1.0.80: update landed but resume token missing/expired — still
  // reopen WITHOUT the password (owner rule). Strictly-newer version
  // + existing local login only; same-version launches ask normally.
  if (!loggedIn) {
    const updEntry = authEntry.decideUpdateEntry({
      loggedIn, loginRecord,
      lastSeenVersion: diagState.lastSeenVersion,
      currentVersion: app.getVersion(),
      justInstalled: justInstalledActive(),
    });
    if (updEntry.enter) {
      logEvent('auth-entry', null,
        `ENTRY VIA UPDATE LANDED (${updEntry.reason}): entering with existing local login, no password typed`);
      enterWithExistingLocalLogin('update landed');
    }
  }
  // v1.0.45 QA hands-off entry: MUSE_MULTI_QA_ENTER=1 or --qa-enter
  // enters with the existing local login only (any version), so QA
  // needs no password typing. Fresh install (no login record) still
  // shows the create-login gate — the flag never creates/bypasses a
  // first login. Update-resume above wins when both apply.
  logEvent('auth-qa', null, `QA enter requested: ${authEntry.qaEnterRequested(process.env, process.argv) ? 'yes' : 'no'}; loggedIn: ${loggedIn ? 'yes' : 'no'}`);
  // v1.0.64 Windows-login auto-start: enter the tray engine with the
  // existing local login, window stays hidden, approval/companion run
  // from boot. No login record = gate is shown, never bypassed.
  if (engineAutostartLaunch && !loggedIn) {
    if (authEntry.hasLoginRecord(loginRecord)) {
      logEvent('auth-entry', null,
        'ENTRY VIA WINDOWS AUTOSTART (--engine-autostart): entering FOREGROUND with existing local login, no password typed, window shown+focused — owner foreground rule v1.0.83');
      enterWithExistingLocalLogin('Windows login auto-start');
    } else {
      logEvent('engine', null, 'Windows login auto-start but no local login yet — showing create-login gate');
      if (win) win.show();
    }
  }
  const qaDecision = authEntry.decideQaEntry({
    qaRequested: authEntry.qaEnterRequested(process.env, process.argv),
    loggedIn, loginRecord,
  });
  if (qaDecision.enter) {
    logEvent('auth-entry', null,
      'ENTRY VIA QA FLAG (MUSE_MULTI_QA_ENTER/--qa-enter): entering with existing local login, no password typed — hands-off QA only, fresh install still gated');
    enterWithExistingLocalLogin('QA enter flag');
  } else if (authEntry.qaEnterRequested(process.env, process.argv) && !loggedIn) {
    logEvent('auth-qa', null, `${qaDecision.message} (${qaDecision.reason})`);
  }
  // First state push once the renderer is up, so the login gate renders
  // with the right mode (create vs log in, Firebase vs local) and theme.
  win.webContents.on('did-finish-load', () => { pushState(); layoutViews(); setTimeout(() => recoverAllTileViews('shell-load'), 500); });
  win.webContents.on('did-fail-load', (_e, code, desc, _url, isMainFrame) => {
    if (!isMainFrame) return;
    if (shellAckWait) { rollbackShell(`UI ${shellAckWait.version} shell failed to load (${desc || code})`); return; }
    if (activeUiSource === 'bundle') {
      // Cached bundle broke at startup: fall back to bundled UI once.
      logEvent('ui-update', null, `cached UI ${activeUiVersion} failed to load (${desc || code}) — using bundled UI (rollback)`);
      recordEvent('ui_update_rollback');
      activeUiVersion = app.getVersion();
      activeUiSource = 'bundled';
      loadShell();
    }
  });
  win.on('close', (event) => {
    flushSaveState(); // v1.0.77 write must land before close
    // v1.0.83 foreground always: close NEVER hides to tray and does
    // not quit by accident while logged in (auto-approve would
    // stop). The window is restored foreground; quitting is the
    // explicit Quit button in Settings (or app quit/update).
    if (!quitting && !updateQuitting && loggedIn) {
      event.preventDefault();
      logEvent('engine', null,
        'window close refused — foreground always, no tray; use Quit in Settings to quit');
      showForegroundWindow('close-refused');
    }
  });
  win.on('hide', () => {
    if (quitting || updateQuitting) return;
    logEvent('engine', null, 'window hide — restoring foreground (no tray hidden)');
    setImmediate(() => showForegroundWindow('hide-restore'));
  });
  win.on('minimize', () => {
    if (quitting || updateQuitting) return;
    logEvent('engine', null, 'window minimize — restoring foreground (no tray hidden)');
    setImmediate(() => showForegroundWindow('minimize-restore'));
  });
  win.on('show', () => { windowHiddenSince = 0; layoutViews({ push: false }); maybeCheckUpdatesOnTrayShow('window show'); });
  win.on('restore', () => { windowHiddenSince = 0; layoutViews({ push: false }); maybeCheckUpdatesOnTrayShow('window restore'); });
}

// ------------------------------------------------------------- auth flow
function sendAuthResult(result) {
  if (win) win.webContents.send('auth-result', result);
}
function authFailed(error) {
  recordEvent('login_fail');
  authFailures += 1;
  // Growing wait so guessing is slow; capped so the owner is never
  // permanently locked out.
  const waitSec = Math.min(2 ** authFailures, 30);
  authCooldownUntil = Date.now() + waitSec * 1000;
  sendAuthResult({ ok: false, error, cooldownSec: waitSec });
  logEvent('auth-failed', null, `Login failed (${error}) — next attempt in ${waitSec}s`);
}
async function completeLogin(id, session) {
  loggedIn = true;
  loginId = id;
  authFailures = 0;
  authCooldownUntil = 0;
  firebaseSession = session || null;
  if (session) { saveFirebaseSession(); cloudSessionMissing = false; }
  const wasRelogin = cloudRelogin;
  cloudRelogin = false;
  // v1.0.15: track email + adopt the cached username only when it
  // belongs to this same email (never leak a previous user's alias).
  accountEmail = (session && session.email) || (String(id).includes('@') ? id : accountEmail);
  if (aliasCache && accountEmail && aliasCache.email === accountEmail && !username) {
    username = aliasCache.username;
  }
  recordEvent('login_success');
  logEvent('auth-ok', null, `Logged in as ${id}${session ? ' (Firebase)' : ''}`);
  if (session) syncProfileOnLogin().catch(()=>{}); // v1.0.86 enter first, sync behind
  saveAliasCache();
  sendAuthResult({ ok: true });
  if (wasRelogin && appEntered) {
    // v1.0.25: cloud re-login over the running app — flush pendings.
    logEvent('firebase-session', null, 'present (cloud re-login) — flushing pending uploads');
    uploadDiagnosticsLog('cloud re-login', { force: true });
    uploadEventSummaries('cloud re-login');
    scheduleProfileUpload();
    pushState();
  }
  enterApp('app-entered after login');
  // Fire-and-forget: pending daily summaries upload after entry, never
  // delaying the tiles. No Firebase session = stays local for later.
  setTimeout(() => { uploadEventSummaries('after login'); }, 0);
}
// v1.0.15: enter without password ONLY on the launch right after an
// update restart (valid one-time token, version landed). Normal
// launches always ask the password — the user's standing rule.
async function tryResumeAfterUpdate(meta) {
  loggedIn = true; // synchronously, before first state push
  loginId = meta.loginId;
  accountEmail = meta.email || (String(meta.loginId).includes('@') ? meta.loginId : null);
  username = validUsername(meta.username) || username;
  if (aliasCache && accountEmail && aliasCache.email === accountEmail && !username) {
    username = aliasCache.username;
  }
  authFailures = 0;
  authCooldownUntil = 0;
  let session = null;
  if (firebaseConfig && !meta.firebaseRefreshEncrypted) {
    // v1.0.25: resume meta carried no token (safeStorage/session was
    // absent when written) — fall back to the persisted encrypted one.
    const stored = loadStoredRefreshToken();
    if (stored && stored.refreshToken) {
      try {
        const fresh = await firebase.refreshIdToken(firebaseConfig, stored.refreshToken);
        session = { ...fresh, email: accountEmail || stored.email };
        logEvent('firebase-session', null, 'refreshed from stored token (update resume)');
      } catch (e) {
        logEvent('firebase-session', null,
          `stored refresh failed on resume (${(e && e.code) || (e && e.message) || e})`);
      }
    }
  }
  if (!session && firebaseConfig && meta.firebaseRefreshEncrypted) {
    try {
      const refreshToken = decryptRefreshToken(meta.firebaseRefreshEncrypted);
      const fresh = await firebase.refreshIdToken(firebaseConfig, refreshToken);
      session = { ...fresh, email: accountEmail };
    } catch (e) {
      logEvent('update-resume', null, `Firebase session refresh failed (${(e && e.code) || (e && e.message) || e}) — entering with local profile`);
    }
  }
  firebaseSession = session;
  if (session) { saveFirebaseSession(); cloudSessionMissing = false; }
  else if (firebaseConfig) cloudSessionMissing = true;
  recordEvents(['login_success', 'update_resume_login']);
  logEvent('update-resume', null, `entered without password after update to v${app.getVersion()}`);
  if (session) {
    await syncProfileOnLogin();
  } else if (firebaseConfig) {
    syncStatus = 'Profile sync: entered after update without password; Firebase session could not refresh — using the local profile. Next normal launch will ask your password and sync again.';
  }
  saveAliasCache();
  sendAuthResult({ ok: true });
  enterApp('app-entered after update resume');
  setTimeout(() => { uploadEventSummaries('after update resume'); }, 0);
}
// v1.0.45: enter with the EXISTING local identity, no password typed.
// Only two callers, both decided in auth-entry.js: (1) Cancel on the
// login gate after a manual install-over (login record + version
// changed since last run), (2) the QA flag (MUSE_MULTI_QA_ENTER=1 /
// --qa-enter) when a login record already exists. Never on a fresh
// install, never on a normal same-version launch. Saved state was
// loaded at startup (loadState), so Always Allow / tiers / settings
// restore exactly as saved; enterApp starts the engine. A stored
// Firebase refresh token, if any, is restored by enterApp's
// ensureFirebaseSession; without one the cloud banner offers re-login
// over the running app, exactly like update resume.
function enterWithExistingLocalLogin(enterReason) {
  if (loggedIn || !authEntry.hasLoginRecord(loginRecord)) return false;
  loggedIn = true; // synchronously, before first state push
  loginId = loginRecord.id;
  accountEmail = String(loginId).includes('@') ? loginId
    : (aliasCache && aliasCache.email) || accountEmail;
  if (aliasCache && accountEmail && aliasCache.email === accountEmail && !username) {
    username = aliasCache.username;
  }
  authFailures = 0;
  authCooldownUntil = 0;
  cloudRelogin = false;
  if (firebaseConfig && !firebaseSession) cloudSessionMissing = true;
  recordEvent('login_success');
  logEvent('auth-ok', null,
    `entered with existing local login (${enterReason}) — no password typed; `
    + `Always Allow restored for ${alwaysAllow.size} account(s) from saved state; engine starting`);
  if (firebaseConfig && !firebaseSession) {
    syncStatus = 'Profile sync: entered with your existing local login; cloud session will restore from this PC if possible, otherwise use the banner to log in once for sync.';
  }
  saveAliasCache();
  sendAuthResult({ ok: true });
  enterApp(`app-entered (${enterReason})`);
  setTimeout(() => { uploadEventSummaries(enterReason); }, 0);
  return true;
}
// v1.0.45: Cancel on the auth overlay. Cloud re-login overlay over the
// running app = close overlay (unchanged). Login gate after a manual
// install-over = enter with existing local login. Anything else =
// plain explanation on the gate, never a silent no-op.
function handleAuthCancel() {
  const d = authEntry.decideCancelEntry({
    loggedIn, cloudRelogin, loginRecord,
    lastSeenVersion: diagState.lastSeenVersion,
    currentVersion: app.getVersion(),
    justInstalled: justInstalledActive(), // v1.0.77 expiry + strictly-newer checked
  });
  if (d.action === 'cloud-cancel') {
    cloudRelogin = false;
    logEvent('firebase-session', null, 'cloud re-login cancelled — keep using the app');
    pushState();
    return;
  }
  if (d.action === 'enter') {
    logEvent('auth-cancel', null,
      `Cancel on login gate — ${d.reason}; entering with existing local login`);
    if (enterWithExistingLocalLogin('manual install-over Cancel')) return;
  }
  logEvent('auth-cancel', null,
    `Cancel on login gate did not enter (${d.reason}) — login required, gate stays on`);
  if (d.message) sendAuthResult({ ok: false, error: d.message, cooldownSec: 0 });
  pushState();
}
function validateNewLogin(id, password, confirm) {
  if (!id) return 'Enter a login ID.';
  if (firebaseConfig && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(id)) return 'Enter a valid email address.';
  if (!password || password.length < 8) return 'Password must be at least 8 characters.';
  if (password !== confirm) return 'Passwords do not match. Type the same password twice.';
  return null;
}
function friendlyAuthError(e) {
  switch (e && e.code) {
    case 'EMAIL_EXISTS': return 'That email already has a login. Use "I already have a login" below.';
    case 'INVALID_EMAIL': return 'Enter a valid email address.';
    case 'WEAK_PASSWORD': return 'Password must be at least 8 characters.';
    case 'TOO_MANY_ATTEMPTS_TRY_LATER': return 'Too many attempts. Wait a few minutes and try again.';
    case 'OPERATION_NOT_ALLOWED': return 'Email/password login is not enabled in Firebase yet (Authentication → Sign-in method).';
    default: return 'Wrong ID or password.';
  }
}
async function handleCreateLogin(d) {
  // v1.0.76 shared mutex + cooldown with login (create-login was a
  // cooldown-free guessing/overwrite path).
  if (authInFlight) { sendAuthResult({ ok: false, error: 'Login already in progress. Wait a moment.', cooldownSec: 0 }); return; }
  const waitMs = authCooldownUntil - Date.now();
  if (waitMs > 0) {
    sendAuthResult({ ok: false, error: `Too many wrong attempts. Wait ${Math.ceil(waitMs / 1000)}s and try again.`, cooldownSec: Math.ceil(waitMs / 1000) });
    return;
  }
  authInFlight = true;
  try { await handleCreateLoginInner(d); } finally { authInFlight = false; }
}
async function handleCreateLoginInner(d) {
  if (loggedIn) return;
  const id = String((d && d.id) || '').trim();
  const password = String((d && d.password) || '');
  const confirm = String((d && d.confirm) || '');
  const invalid = validateNewLogin(id, password, confirm);
  if (invalid) { sendAuthResult({ ok: false, error: invalid, cooldownSec: 0 }); return; }
  // v1.0.76: create-login is refused whenever a record exists —
  // Firebase mode included (it used to sign up/in as a DIFFERENT
  // identity and overwrite the owner's local credential).
  if (loginRecord) { sendAuthResult({ ok: false, error: 'A login already exists on this PC. Log in with it.', cooldownSec: 0 }); return; }
  if (!firebaseConfig) {
    cacheLocalCredential(id, password);
    await completeLogin(id, null);
    return;
  }
  // Firebase configured: creating the login = creating the Firebase
  // account. On a second PC the account already exists (EMAIL_EXISTS) —
  // fall through to sign-in with the same credentials, so the same
  // email + password just works there and the profile downloads.
  try {
    let session;
    try {
      session = await firebase.signUp(firebaseConfig, id, password);
    } catch (e) {
      if (e.code !== 'EMAIL_EXISTS') throw e;
      session = await firebase.signIn(firebaseConfig, id, password);
    }
    cacheLocalCredential(id, password); // offline fallback
    await completeLogin(id, session);
  } catch (e) {
    if (e.code === 'NETWORK') {
      recordEvent('login_fail');
      sendAuthResult({ ok: false, error: 'Could not reach Firebase. Check your internet connection and try again.', cooldownSec: 0 });
    } else {
      authFailed(friendlyAuthError(e));
    }
  }
}
async function handleLogin(d) {
  if (authInFlight) { sendAuthResult({ ok: false, error: 'Login already in progress. Wait a moment.', cooldownSec: 0 }); return; }
  authInFlight = true;
  try { await handleLoginInner(d); } finally { authInFlight = false; }
}
async function handleLoginInner(d) {
  if (loggedIn && !cloudRelogin) return; // v1.0.25 cloud re-login allowed
  const id = String((d && d.id) || '').trim();
  const password = String((d && d.password) || '');
  const waitMs = authCooldownUntil - Date.now();
  if (waitMs > 0) {
    sendAuthResult({ ok: false, error: `Too many wrong attempts. Wait ${Math.ceil(waitMs / 1000)}s and try again.`, cooldownSec: Math.ceil(waitMs / 1000) });
    return;
  }
  if (!id || !password) { sendAuthResult({ ok: false, error: 'Enter your ID and password.', cooldownSec: 0 }); return; }
  if (!firebaseConfig) {
    // v1.0.9: login mode on a copy with no local login and no cloud
    // config — there is nothing to check the password against. Say so
    // plainly instead of a misleading "Wrong ID or password." This is
    // not a guessing attempt, so no cooldown (same as validation
    // errors); wrong-password cooldown rules are unchanged.
    if (!loginRecord) {
      const error = 'No login found on this PC, and cloud login is not set up in this copy. Use "Set up cloud login (paste config)" below to sign in with your existing login, or create a login here.';
      recordEvent('login_fail');
      sendAuthResult({ ok: false, error, cooldownSec: 0 });
      logEvent('auth-failed', null, 'Login attempted but no local login record and no Firebase config in this copy');
      return;
    }
    if (localCredentialMatches(id, password)) await completeLogin(id, null);
    else authFailed('Wrong ID or password.');
    return;
  }
  // v1.0.15: login accepts Email OR User ID. A User ID (no @) resolves
  // to the email via this PC's alias cache, written after a previous
  // email login / username set / profile download here.
  let email = id;
  if (!id.includes('@')) {
    if (aliasCache && aliasCache.username === id) {
      email = aliasCache.email;
    } else {
      recordEvent('login_fail');
      sendAuthResult({
        ok: false, cooldownSec: 0,
        error: 'That User ID is not saved on this PC yet. Log in with your email once here, then your User ID will work on this PC.',
      });
      logEvent('auth-failed', null, 'Login by User ID attempted but no alias saved on this PC');
      return;
    }
  }
  if (!loginIdentityAllowed(email)) {
    authFailed('That email does not match the login saved on this PC. Log in with the saved login.');
    logEvent('auth-failed', null, 'Login refused: different identity than the saved local login (credential not overwritten)');
    return;
  }
  try {
    const session = await firebase.signIn(firebaseConfig, email, password);
    cacheLocalCredential(email, password); // refresh the offline fallback
    await completeLogin(email, session);
  } catch (e) {
    if (e.code === 'NETWORK') {
      // Offline fallback ONLY when Firebase is unreachable — a definite
      // "wrong password" from Firebase never falls back, so changing the
      // password really does lock the old one out while online.
      if (localCredentialMatches(email, password)) {
        syncStatus = 'Profile sync: offline — entered with the saved login; using the local profile.';
        await completeLogin(email, null);
      } else {
        recordEvent('login_fail');
        sendAuthResult({ ok: false, error: 'Could not reach Firebase, and this ID + password does not match the saved login on this PC.', cooldownSec: 0 });
      }
    } else {
      authFailed(friendlyAuthError(e));
    }
  }
}

// v1.0.15 Settings -> Account: set/change User ID, change email.
// Passwords are used only for the Firebase re-auth call and are never
// logged or stored.
function sendAccountResult(result) {
  if (win) win.webContents.send('account-result', result);
}
async function handleSetUsername(d) {
  const value = String((d && d.username) || '').trim();
  if (!firebaseConfig) {
    sendAccountResult({ ok: false, kind: 'username', error: 'Local login: your Login ID is already your User ID on this PC. A separate User ID + email needs Firebase cloud login.' });
    return;
  }
  if (!firebaseSession) {
    sendAccountResult({ ok: false, kind: 'username', error: 'Log in with your email while online first, then set your User ID.' });
    return;
  }
  const clean = validUsername(value);
  if (!clean) {
    sendAccountResult({ ok: false, kind: 'username', error: 'User ID must be 3-30 characters: letters, numbers, dot, underscore or hyphen. No @.' });
    return;
  }
  username = clean;
  recordEvent('username_set');
  accountEmail = accountEmail || (loginId && loginId.includes('@') ? loginId : null);
  saveAliasCache();
  const synced = await uploadProfileNow();
  pushState();
  logEvent('account', null, `User ID set (synced: ${synced ? 'yes' : 'pending'})`);
  sendAccountResult({
    ok: true, kind: 'username',
    message: synced
      ? `User ID saved: ${clean}. You can now log in with your email or this User ID.`
      : `User ID saved on this PC: ${clean}. Cloud sync will retry automatically.`,
  });
}
function friendlyAccountError(e) {
  switch (e && e.code) {
    case 'EMAIL_EXISTS': return 'That email already has a login. Use a different email.';
    case 'INVALID_EMAIL': return 'Enter a valid new email address.';
    case 'INVALID_LOGIN_CREDENTIALS':
    case 'INVALID_PASSWORD': return 'Current password is wrong. Email was not changed.';
    case 'REQUIRES_RECENT_LOGIN':
    case 'CREDENTIAL_TOO_OLD_LOGIN_AGAIN': return 'Firebase needs a fresh login for this change. Close and reopen the app, log in, then try again.';
    case 'TOO_MANY_ATTEMPTS_TRY_LATER': return 'Too many attempts. Wait a few minutes and try again.';
    case 'OPERATION_NOT_ALLOWED': return 'Email/password login is not enabled in Firebase yet (Authentication -> Sign-in method).';
    case 'NETWORK': return 'Could not reach Firebase. Check your internet connection and try again.';
    default: return `Email change failed (${(e && e.code) || 'unknown error'}). Nothing was changed.`;
  }
}
async function handleChangeEmail(d) {
  const newEmail = String((d && d.email) || '').trim();
  const password = String((d && d.password) || '');
  if (!firebaseConfig) {
    sendAccountResult({ ok: false, kind: 'email', error: 'Local login has no email. Email change needs Firebase cloud login.' });
    return;
  }
  if (!firebaseSession || !accountEmail) {
    sendAccountResult({ ok: false, kind: 'email', error: 'Log in with your email while online first, then change the email.' });
    return;
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(newEmail)) {
    sendAccountResult({ ok: false, kind: 'email', error: 'Enter a valid new email address.' });
    return;
  }
  if (newEmail.toLowerCase() === accountEmail.toLowerCase()) {
    sendAccountResult({ ok: false, kind: 'email', error: 'That is already your login email.' });
    return;
  }
  if (!password) {
    sendAccountResult({ ok: false, kind: 'email', error: 'Enter your current password to change the email.' });
    return;
  }
  try {
    // Re-authenticate first: proves the current password and gives a
    // fresh idToken, so REQUIRES_RECENT_LOGIN should not occur.
    const fresh = await firebase.signIn(firebaseConfig, accountEmail, password);
    if (fresh.uid !== firebaseSession.uid) throw Object.assign(new Error('uid mismatch'), { code: 'INVALID_LOGIN_CREDENTIALS' });
    const updated = await firebase.updateEmail(firebaseConfig, fresh.idToken, newEmail);
    firebaseSession = {
      uid: updated.uid,
      email: updated.email || newEmail,
      idToken: updated.idToken,
      refreshToken: updated.refreshToken || fresh.refreshToken,
      expiresAt: updated.expiresAt,
    };
    accountEmail = firebaseSession.email;
    saveFirebaseSession();
    recordEvent('email_changed');
    loginId = accountEmail;
    cacheLocalCredential(accountEmail, password); // offline fallback follows the new email
    saveAliasCache(); // username now resolves to the new email
    const synced = await uploadProfileNow();
    pushState();
    logEvent('account', null, `Login email changed (synced: ${synced ? 'yes' : 'pending'})`);
    sendAccountResult({
      ok: true, kind: 'email',
      message: `Email changed to ${accountEmail}. Next login use this email${username ? ' or your User ID' : ''} with the same password.`,
    });
  } catch (e) {
    logEvent('account', null, `Email change failed (${(e && e.code) || 'unknown'})`);
    sendAccountResult({ ok: false, kind: 'email', error: friendlyAccountError(e) });
  }
}

// v1.0.9 one-time cloud-login setup: a copy installed from the plain
// public release has only the placeholder firebase-config.json, and the
// public asset can never carry the user's real config. So the auth
// screen offers "Set up cloud login (paste config)": paste the
// firebaseConfig once, it is saved to userData/firebase-config.json
// (searched FIRST at startup, untouched by in-app updates) and takes
// effect immediately — no restart. The config contents are never
// logged; only yes/no.
function parseCloudConfig(text) {
  let s = String(text || '').trim();
  if (!s) return null;
  // Accept the object with or without the JS wrapper
  // (`const firebaseConfig = {...};`): take the outermost {...} block.
  const first = s.indexOf('{');
  const last = s.lastIndexOf('}');
  if (first === -1 || last <= first) return null;
  s = s.slice(first, last + 1);
  let obj = null;
  try { obj = JSON.parse(s); } catch {
    // Firebase console snippet is a JS object literal (unquoted keys,
    // maybe single quotes / trailing commas) — normalise, never eval.
    try {
      const jsonish = s
        .replace(/([{,]\s*)([A-Za-z_$][\w$]*)\s*:/g, '$1"$2":')
        .replace(/'([^'\\]*)'/g, '"$1"')
        .replace(/,\s*([}\]])/g, '$1');
      obj = JSON.parse(jsonish);
    } catch { return null; }
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
  // Keep string fields only (apiKey, authDomain, projectId, ...).
  const cfg = {};
  for (const [k, v] of Object.entries(obj)) if (typeof v === 'string' && v) cfg[k] = v;
  return cfg;
}
function handleSaveCloudConfig(text) {
  const reply = (result) => { if (win) win.webContents.send('cloud-config-result', result); };
  // v1.0.25: also reachable from Settings (simple UI) while logged in
  // when this copy has NO config — real case: NSIS updates replaced
  // the app folder, config beside the old portable exe was lost, and
  // the auth-screen paste was unreachable after local login.
  if (firebaseConfig) { reply({ ok: false, error: 'Cloud login is already set up in this copy.' }); return; }
  // v1.0.76: pre-login paste only when NO login record exists —
  // otherwise a stranger at the gate could point this PC at their
  // Firebase project and then log in as themselves. Logged-in
  // Settings paste (owner already authenticated) stays allowed.
  if (!loggedIn && loginRecord) {
    reply({ ok: false, error: 'A login already exists on this PC. Log in first, then set up cloud login from Settings.' });
    return;
  }
  const cfg = parseCloudConfig(text);
  if (!cfg) {
    logEvent('cloud-config', null, 'cloud config saved via paste: no (could not parse)');
    reply({ ok: false, error: 'That does not look like a firebaseConfig. Paste the whole {...} part from Firebase — it starts with { and ends with }.' });
    return;
  }
  const missing = ['apiKey', 'projectId', 'authDomain'].filter(k => !cfg[k]);
  if (missing.length) {
    logEvent('cloud-config', null, 'cloud config saved via paste: no (missing fields)');
    reply({ ok: false, error: `That config is missing ${missing.join(', ')}. Paste the complete firebaseConfig.` });
    return;
  }
  try {
    const dest = path.join(app.getPath('userData'), 'firebase-config.json');
    fs.writeFileSync(dest + '.tmp', JSON.stringify(cfg, null, 2));
    fs.renameSync(dest + '.tmp', dest);
  } catch (e) {
    logEvent('cloud-config', null, 'cloud config saved via paste: no (write failed)');
    reply({ ok: false, error: 'Could not save the config on this PC. Try again.' });
    return;
  }
  firebaseConfig = cfg;
  diagUploadInfo.configPresent = true;
  syncStatus = loggedIn
    ? 'Cloud login expired — log in once to resume sync and log upload.'
    : 'Profile sync: Firebase configured — log in to sync your profile.';
  if (loggedIn && !firebaseSession) cloudSessionMissing = true;
  logEvent('cloud-config', null, 'cloud config saved via paste: yes (userData, survives updates)');
  reply({ ok: true, needsLogin: !!(loggedIn && !firebaseSession) });
  pushState(); // auth screen / Settings re-render at once
  if (loggedIn) {
    // One paste -> userData forever. If a stored session refreshes,
    // ensureFirebaseSession flushes diagnostics/events/profile; if
    // not, the banner asks for one login and completeLogin flushes.
    ensureFirebaseSession('config pasted in Settings').then((session) => {
      if (session) uploadDiagnosticsLog('config pasted + session restored', { force: true });
      pushState();
    });
  }
}

// ------------------------------------------------------------------ accounts
function addAccount(name) {
  if (ACCOUNTS.length >= MAX_ACCOUNTS) {
    logEvent('account-added', null, `account list is full (${MAX_ACCOUNTS} saved profiles, Lite) — remove one before adding`);
    pushState();
    return null;
  }
  const id = nextAccountId();
  nextAccountIdFloor = id + 1; // never reuse this id/partition later
  // v1.0.76: a web/desktop-chosen name is a MANUAL name (auto detection
  // must never overwrite it), capped like rename (40 chars).
  const chosen = name ? String(name).trim().slice(0, 40) : '';
  const acc = {
    color: PALETTE[(id - 1) % PALETTE.length], group: 'Main', id,
    name: chosen || `Muse ${id}`,
    nameSource: chosen && chosen !== `Muse ${id}` ? 'manual' : null,
    autoName: null,
    needsAllow: false, needsLogin: true, partition: `persist:muse-${id}`,
  };
  ACCOUNTS.push(acc);
  priorityOrder.push(id);
  saveAccounts(); saveState();
  syncTileLoading(); // v1.0.27 Lite: saved only, no view until shown/woken
  layoutViews();
  recordEvent('account_added', id);
  logEvent('account-added', id, `${acc.name} added`);
  return acc;
}
function removeAccount(id) {
  if (ACCOUNTS.length <= 1) return false;
  const idx = ACCOUNTS.findIndex(a => a.id === id);
  if (idx === -1) return false;
  const acc = ACCOUNTS[idx];
  removeView(id);
  viewLoad.delete(id);
  liteAwakeHidden.delete(id);
  hiddenCreatedViews.delete(id);
  liteWakePriority = liteWakePriority.filter(x => x !== id);
  delete liteWakeNextAt[id];
  nextAccountIdFloor = Math.max(nextAccountIdFloor || 0, id + 1); // never reuse id/partition
  if (accountNameSightings[id]) delete accountNameSightings[id];
  ACCOUNTS.splice(idx, 1);
  priorityOrder = priorityOrder.filter(x => x !== id);
  alwaysAllow.delete(id);
  starred.delete(id);
  delete delays[id];
  if (focusedId === id) focusedId = priorityOrder[0];
  saveAccounts(); saveState();
  layoutViews();
  recordEvent('account_removed', id);
  logEvent('account-removed', id, `${acc.name} removed (its login partition stays on disk until cleared manually)`);
  return true;
}
function renameAccount(id, name, color, group) {
  const acc = ACCOUNTS.find(a => a.id === id);
  if (!acc) return false;
  if (name) {
    acc.name = String(name).trim().slice(0, 40);
    // Manual rename wins over auto detection; renaming back to the
    // generic label re-enables the auto name.
    acc.nameSource = acc.name === `Muse ${acc.id}` ? (acc.autoName ? 'auto' : null) : 'manual';
    scheduleProfileUpload();
  }
  // v1.0.76: #rrggbb whitelist — a color value must never inject CSS
  // into the sidebar/tile/companion style attributes.
  if (color && /^#[0-9a-fA-F]{6}$/.test(String(color))) acc.color = String(color).toLowerCase();
  if (group) acc.group = String(group).trim().slice(0, 24);
  saveAccounts();
  layoutViews();
  return true;
}

// --------------------------------- Muse account display name
// v1.0.23 (user requirement 2026-12-14): each Muse account has a name
// set inside Muse (MD02, AiSolution, LinkedIn Engagement...). After a
// tile logs in/loads, detect that display name from STRICT profile
// sources only — profile/avatar aria-labels, profile header elements,
// document title pattern, profile-shaped localStorage fields. No chat
// text scraping, no emails. A manual rename always wins; the auto name
// only fills the generic "Muse N" default. Login/logout pages yield
// nothing and the last known name is kept (never blank/generic flip).
let accountNameScanAt = {}; // id -> last scan timestamp
// v1.0.26 (Hermes live v1.0.25): Muse 3 became "Scheduled task" and
// Muse 4 became "you" from chat-area assistant labels. Generic /
// chat-derived labels are NEVER account names (blocklist below).
// v1.0.27 (Hermes QA v1.0.26): the v1.0.26 corroboration rule was too
// strict — AiSolution / MD 02 were ALSO lost and Muse 1/2 fell back
// to generic. New rule: a DISTINCTIVE label (not blocklisted incl.
// you/Scheduled task/Idle/Main chat/task/chat/review/approval words,
// 2-40 chars, has a letter, not a sentence) sticks when EITHER it is
// seen in 2 consecutive tile-scans, OR a scan label and a chat-
// identity element agree in the same scan (composer-adjacent label ==
// assistant/identity element, or any identity source). No profile
// source is required for a distinctive label. A first sighting
// schedules one rescan so the second consecutive scan actually
// happens instead of waiting for the 5-minute timer. Manual rename
// always wins; false saved auto names are cleared.
const BLOCKED_ACCOUNT_NAMES = new Set([
  'you', 'me', 'user', 'users', 'assistant', 'agent', 'ai', 'bot', 'system',
  'scheduled task', 'scheduled tasks', 'task', 'tasks', 'stop task',
  'chat', 'chats', 'main chat', 'side chat', 'side chats', 'new chat',
  'new side chat', 'side chat options', 'open chat and side chats',
  'unread chats', 'review', 'approval', 'approvals', 'activity',
  'feed', 'ideas', 'goals', 'library', 'more', 'message', 'messages',
  'reply', 'call', 'invite', 'new activity', 'open browser',
  'open browser session', 'browser', 'browser working', 'working',
  'idle', 'thinking', 'typing', 'online', 'offline', 'away', 'busy',
  'active', 'active now', 'just now', 'today', 'yesterday', 'now',
  'home', 'menu', 'settings', 'profile', 'account', 'guest', 'muse',
  'history', 'apps', 'grid', 'search', 'notification', 'notifications',
  'sign in', 'log in', 'login', 'send', 'voice', 'microphone',
  'attach file', 'dictate a message', 'composer', 'scheduled',
  // v1.0.27 Hermes QA: Muse 4 was misnamed "for" from chat text.
  // Single common words are never account names.
  'for', 'the', 'and', 'with', 'from', 'this', 'that', 'then', 'than',
  'there', 'here', 'what', 'when', 'where', 'which', 'while', 'will',
  'would', 'could', 'should', 'have', 'has', 'had', 'are', 'was',
  'were', 'been', 'being', 'your', 'yours', 'our', 'ours', 'their',
  'them', 'they', 'she', 'her', 'hers', 'him', 'his', 'its', 'it',
  'not', 'but', 'all', 'any', 'can', 'did', 'does', 'done', 'get',
  'got', 'how', 'into', 'just', 'like', 'more', 'most', 'much',
  'new', 'now', 'off', 'old', 'one', 'only', 'other', 'out', 'over',
  'own', 'same', 'see', 'some', 'such', 'take', 'too', 'two', 'use',
  'used', 'using', 'very', 'want', 'way', 'well', 'who', 'why',
  'yes', 'yet', 'about', 'after', 'again', 'also', 'back', 'because',
  'before', 'below', 'between', 'both', 'each', 'few', 'first',
  'good', 'great', 'help', 'keep', 'know', 'last', 'later', 'let',
  'lets', 'look', 'make', 'many', 'may', 'might', 'must', 'need',
  'next', 'once', 'open', 'per', 'please', 'right', 'said', 'say',
  'says', 'see', 'set', 'show', 'since', 'still', 'sure', 'thank',
  'thanks', 'thing', 'think', 'through', 'time', 'try', 'under',
  'until', 'upon', 'via', 'work', 'working', 'year', 'years',
  // v1.0.28 Hermes live v1.0.27: Muse 4 was labelled "Term" (a short
  // generic noun from page UI). Generic nouns are never account names.
  'term', 'terms', 'page', 'panel', 'window', 'view', 'list', 'item',
  'items', 'file', 'files', 'note', 'notes', 'detail', 'details',
  'result', 'results', 'status', 'info', 'data', 'text', 'content',
  'section', 'header', 'footer', 'sidebar', 'toolbar', 'button',
  'link', 'image', 'video', 'audio', 'document', 'report', 'summary',
  'option', 'options', 'action', 'actions', 'event', 'events',
  'error', 'warning', 'loading', 'loaded', 'failed', 'pending',
  'complete', 'completed', 'done', 'ready', 'start', 'stop', 'end',
  'begin', 'close', 'type', 'kind', 'mode', 'level', 'hello',
  'welcome', 'please wait', 'untitled', 'unknown', 'none', 'null',
  'true', 'false', 'on', 'off', 'enabled', 'disabled',
]);
const BLOCKED_NAME_WORDS = /\b(task|tasks|chat|chats|review|approval|approvals)\b/i;
function validAccountDisplayName(raw, src) {
  const s = String(raw || '').trim().replace(/\s+/g, ' ');
  if (s.length < 2 || s.length > 40) return null;
  if (s.includes('@') || /https?:/i.test(s)) return null;
  if (/^\d{1,2}:\d{2}/.test(s) || /^\d+$/.test(s)) return null; // times/counts
  if (/\b(dictate|attach|message|send|voice|microphone|composer)\b/i.test(s)) return null; // composer controls
  if (!/^[\p{L}\p{N}][\p{L}\p{N} ._-]*$/u.test(s)) return null;
  if (s.split(' ').length > 4) return null;
  const lower = s.toLowerCase();
  if (BLOCKED_ACCOUNT_NAMES.has(lower)) return null;
  // Wrapped labels arrive split ("Scheduled ta k" from a narrow tile):
  // compare space/punctuation-insensitively against the blocklist.
  const compact = lower.replace(/[^\p{L}\p{N}]/gu, '');
  for (const blocked of BLOCKED_ACCOUNT_NAMES) {
    if (compact === blocked.replace(/[^\p{L}\p{N}]/gu, '')) return null;
  }
  // Labels containing task/chat/review/approval words are chat UI,
  // not identity — unless they came from a profile source.
  if (src !== 'profile' && BLOCKED_NAME_WORDS.test(s)) return null;
  // All-generic word labels ("Browser Working") are status text, and
  // any blocked word inside a chat-derived label ("Scheduled ta k",
  // a wrapped "Scheduled task") makes it UI text, not identity.
  if (src !== 'profile'
      && lower.split(' ').some(w => BLOCKED_ACCOUNT_NAMES.has(w))) return null;
  return s;
}
const IDENTITY_NAME_SOURCES = new Set(['profile', 'tooltip', 'element', 'header', 'storage', 'meta', 'title']); // stable sources only — never assistant/chat
// Distinctive = a label that can only plausibly be a person's/account
// name: passes the blocklist validation, has a letter, is not the
// generic "Muse N", and is not a sentence fragment.
function isDistinctiveAccountName(raw, src) {
  const s = validAccountDisplayName(raw, src || 'assistant');
  if (!s) return null;
  if (!/\p{L}/u.test(s)) return null; // must contain a letter (MD 02 ok, 1234 not)
  if (/^Muse \d+$/i.test(s)) return null; // generic fallback, not a name
  if (s.endsWith('.')) return null; // sentence punctuation
  const words = s.split(' ');
  if (words.every(w => BLOCKED_ACCOUNT_NAMES.has(w.toLowerCase()))) return null;
  if (words.length >= 3
      && /\b(the|and|your|please|thanks|thank|hello|this|that|with|from|for|are|was|will)\b/i.test(s)) {
    return null; // reads like a sentence, not a name
  }
  return s;
}
// v1.0.28: composer-adjacent acceptance needs a DISTINCTIVE label, not
// just any capitalised UI word ("Term" passed the old rule: 4 chars,
// capital, not blocklisted then). Distinctive = contains a digit
// (MD 02), OR a mixed-case proper name (AiSolution), OR length >= 5
// with a capital (Rahim, LinkedIn). "Term"/"for"/"you" all fail.
// Identity sources (profile/tooltip/...) keep the base rule above;
// the blocklist still rejects generic nouns from every source.
function isComposerDistinctiveName(raw) {
  const s = isDistinctiveAccountName(raw, 'composer');
  if (!s) return null;
  if (/\d/.test(s)) return s;
  const words = s.split(' ');
  if (words.some(w => /\p{Ll}/u.test(w) && /\p{Lu}/u.test(w.slice(1)))) return s;
  if (s.replace(/[^\p{L}]/gu, '').length >= 5 && /\p{Lu}/u.test(s)) return s;
  return null;
}
let acceptedNameLogged = {}; // id -> "name|source" already source-logged this run
function logAcceptedName(id, name, src, streak) {
  const key = `${name}|${src}`;
  if (acceptedNameLogged[id] === key) return;
  acceptedNameLogged[id] = key;
  // Identity-source logging: every accepted name names its source.
  logEvent('account-name', id,
    `Muse ${id} -> ${name} (source: ${src}${streak ? `, streak ${streak}` : ''})`);
}
let accountNameSightings = {}; // id -> Map(name -> {first,last,sources:Set,scanIds:Set,streak})
let accountNameScanState = {}; // id -> {scanId, names:Set, streaks:Map, prevNames:Set, prevStreaks:Map}
let nameScanCounter = 0;
let accountNameRescanTimers = {}; // id -> timer (second consecutive scan)
function nameStableMs() {
  return Number(process.env.MUSE_MULTI_NAME_STABLE_MS) || 60000; // test hook (extra path only)
}
function nameRescanMs() {
  return Number(process.env.MUSE_MULTI_NAME_RESCAN_MS) || 12000; // test hook
}
// One scan = one observation of the tile (a scanAccountName DOM scan,
// or a tile-scan label list). Callers that produce both from the same
// observation pass the same scanId so it counts once, not twice.
function beginNameScan(id, scanId) {
  const sid = scanId || `scan-${++nameScanCounter}`;
  const cur = accountNameScanState[id];
  if (!cur || cur.scanId !== sid) {
    accountNameScanState[id] = {
      scanId: sid,
      prevNames: cur ? cur.names : new Set(),
      prevStreaks: cur ? cur.streaks : new Map(),
      names: new Set(),
      streaks: new Map(),
    };
  }
  return sid;
}
function recordNameSighting(id, name, src, scanId) {
  const sid = beginNameScan(id, scanId);
  const st = accountNameScanState[id];
  if (!st.names.has(name)) {
    st.names.add(name);
    // Consecutive-scan streak: present in the previous scan too?
    st.streaks.set(name, st.prevNames.has(name)
      ? (st.prevStreaks.get(name) || 1) + 1 : 1);
  }
  if (!accountNameSightings[id]) accountNameSightings[id] = new Map();
  const now = Date.now();
  let e = accountNameSightings[id].get(name);
  if (!e) {
    e = { first: now, last: now, sources: new Set(), scanIds: new Set(), streak: 1 };
    accountNameSightings[id].set(name, e);
  }
  e.last = now;
  e.streak = st.streaks.get(name) || 1;
  e.scanIds.add(sid);
  if (src) e.sources.add(src);
  return e;
}
function nameCorroborated(id, name) {
  const e = accountNameSightings[id] && accountNameSightings[id].get(name);
  if (!e) return false;
  // Identity source (profile/tooltip/element/storage/meta/title): the
  // scan and an identity element agree.
  for (const src of e.sources) if (IDENTITY_NAME_SOURCES.has(src)) return true;
  // v1.0.27 Hermes correction: assistant/chat text is NEVER an
  // identity source. The composer-adjacent label counts only when
  // distinctive AND stable across scans (AiSolution / MD 02 pattern):
  // seen in 2 consecutive tile-scans.
  if ((e.streak || 0) >= 2
      && [...e.sources].some(src => src === 'composer' || src === 'header')
      && isComposerDistinctiveName(name)) return true;
  // Extra legacy path: same label stable over time.
  return Date.now() - e.first >= nameStableMs();
}
// After a first distinctive sighting, make the second consecutive
// scan happen soon (the v1.0.26 failure was waiting on timers that
// might not fire for a shown-but-OFF account).
function scheduleNameRescan(id) {
  if (accountNameRescanTimers[id]) return;
  const acc = ACCOUNTS.find(a => a.id === id);
  if (!acc || acc.autoName || acc.nameSource === 'manual') return;
  const timer = setTimeout(() => {
    delete accountNameRescanTimers[id];
    accountNameScanAt[id] = 0; // bypass the unnamed throttle once
    scanAccountName(id);
  }, nameRescanMs());
  if (timer.unref) timer.unref();
  accountNameRescanTimers[id] = timer;
}
// Clear false auto names saved by older versions (manual untouched).
const FALSE_AUTO_NAMES = new Set(['term', 'terms', 'for', 'scheduled task', 'you']);
function clearFalseAutoNames(reason) {
  let cleared = 0;
  for (const acc of ACCOUNTS) {
    if (acc.nameSource === 'manual' || !acc.autoName) continue;
    if (FALSE_AUTO_NAMES.has(String(acc.autoName).trim().toLowerCase())
        || !isDistinctiveAccountName(acc.autoName, 'composer')) {
      logEvent('account-name', acc.id,
        `Muse ${acc.id} false auto name "${acc.autoName}" cleared (${reason || 'upgrade'}) — back to Muse ${acc.id}`);
      acc.autoName = null;
      if (acc.nameSource === 'auto') acc.nameSource = null;
      if (accountNameSightings[acc.id]) accountNameSightings[acc.id].clear();
      delete accountNameScanState[acc.id];
      cleared += 1;
    }
  }
  if (cleared) { saveAccounts(); pushState(); }
  return cleared;
}
function accountDisplayName(acc) {
  if (!acc) return '';
  if (acc.nameSource === 'manual') return acc.name;
  return acc.autoName || acc.name;
}
let accountNameCandidatesSeen = {}; // id -> last logged candidate set
async function scanAccountName(id, scanId) {
  const acc = ACCOUNTS.find(a => a.id === id);
  const view = views.get(id);
  if (!acc || !view || acc.nameSource === 'manual') return null;
  if (viewLoadState(id).status !== 'loaded') return null;
  const now = Date.now();
  const throttle = acc.autoName ? 5 * 60 * 1000 : 15 * 1000; // unnamed: retry soon (composer may render late)
  if (now - (accountNameScanAt[id] || 0) < throttle) return null;
  accountNameScanAt[id] = now;
  let found = null;
  try {
    found = await view.webContents.executeJavaScript(`(() => {
      const out = [];
      const push = (v, src) => { if (v) out.push({ v: String(v).trim(), src }); };
      const clean = (v) => String(v || '').replace(/^(?:profile|account|user|avatar|signed in as|my profile)[:\-\s]+/i, '').trim();
      // 1) Profile/avatar/account aria-labels + titles + img alt (hover
      //    tooltip text lives in title/aria-label on muse.ai avatars).
      for (const el of document.querySelectorAll('[aria-label], [title], img[alt]')) {
        const raw = (el.getAttribute('aria-label') || el.getAttribute('title') || el.getAttribute('alt') || '').trim();
        if (!raw || raw.length > 60) continue;
        const m = raw.match(/^(?:profile|account|user|avatar|signed in as|my profile)[:\-\s]+(.{2,40})$/i);
        if (m) push(m[1], 'profile');
        else if (/avatar|profile|account/i.test(String(el.className || '') + ' ' + (el.getAttribute('data-testid') || ''))) push(clean(raw), 'profile');
      }
      // 2) Tooltip elements (hover cards show the display name).
      for (const el of document.querySelectorAll('[role="tooltip"], [data-tooltip], [class*="tooltip" i]')) {
        push(el.innerText, 'tooltip');
      }
      // 2b) v1.0.27 Hermes correction: assistant/chat-area labels
      // are NOT identity (Muse 4 was misnamed "for" from chat text).
      // No sender/author/assistant/avatar-adjacent leaf scraping.
      // 2c) v1.0.25 real tile-scan evidence: account name appears in
      //     control-label order right after composer controls
      //     (Message / Attach / Dictate a message -> "MD 02" /
      //     "AiSolution"). Label after the last composer control is a
      //     strong candidate (validated strictly in main).
      try {
        const labels = [];
        for (const el of document.querySelectorAll('button, [role="button"], a, input[type="button"], input[type="submit"]')) {
          if (!el.getClientRects || el.getClientRects().length === 0) continue;
          const vals = [el.innerText, el.textContent, el.getAttribute('aria-label'), el.getAttribute('title'), el.value];
          for (const v of vals) {
            const t = String(v || '').trim().replace(/\s+/g, ' ');
            if (t) { if (!labels.includes(t.slice(0, 60))) labels.push(t.slice(0, 60)); break; }
          }
        }
        let lastComposer = -1;
        labels.forEach((l, i) => {
          if (/^(message|attach.*|dictate.*)$/i.test(l)) lastComposer = i;
        });
        // v1.0.28: ONLY the label right after a composer anchor counts
        // as composer-adjacent. The old last-label fallback let stray
        // page UI ("Term") become a name.
        if (lastComposer >= 0 && labels[lastComposer + 1]) push(labels[lastComposer + 1], 'composer');
      } catch {}
      // 3) Profile-shaped elements (testid / class / id), short text.
      for (const el of document.querySelectorAll(
        '[data-testid*="profile" i], [data-testid*="account" i], [data-testid*="user-name" i], [data-testid*="username" i], [data-testid*="display-name" i], [class*="profile-name" i], [class*="account-name" i], [class*="user-name" i], [class*="display-name" i]')) {
        push(clean(el.getAttribute('aria-label') || el.innerText), 'element');
      }
      // 4) Header/banner short name-like text (first heading only).
      try {
        const h = document.querySelector('header h1, header h2, [role="banner"] h1');
        if (h) push(h.innerText, 'header');
      } catch {}
      // 5) Meta tags.
      for (const sel of ['meta[property="og:title"]', 'meta[name="author"]', 'meta[property="profile:username"]']) {
        const el = document.querySelector(sel);
        if (el) push(el.getAttribute('content'), 'meta');
      }
      // 6) localStorage + sessionStorage profile/name fields (never tokens).
      for (const store of [window.localStorage, window.sessionStorage]) {
        try {
          for (let i = 0; i < store.length; i++) {
            const key = store.key(i) || '';
            if (/token|session|auth|password|secret|cookie/i.test(key)) continue;
            if (!/profile|user|account|display|name/i.test(key)) continue;
            const raw = store.getItem(key) || '';
            if (!raw || raw.length > 20000) continue;
            if (raw.length <= 40 && /name/i.test(key)) { push(raw, 'storage'); continue; }
            try {
              const obj = JSON.parse(raw);
              const walk = (o, depth) => {
                if (!o || typeof o !== 'object' || depth > 4) return;
                for (const [k, v] of Object.entries(o)) {
                  if (/^(displayName|display_name|fullName|full_name|name|username|userName)$/.test(k)
                      && typeof v === 'string') push(v, 'storage');
                  else if (v && typeof v === 'object') walk(v, depth + 1);
                }
              };
              walk(obj, 0);
            } catch {}
          }
        } catch {}
      }
      // 7) Document title pattern: "MD02 | Muse" / "Muse — MD02".
      const title = (document.title || '').trim();
      let m = title.match(/^(.{2,40})\s*[|·—-]\s*Muse$/i)
        || title.match(/^Muse\s*[|·—-]\s*(.{2,40})$/i);
      if (m) push(m[1], 'title');
      return out.slice(0, 60);
    })()`);
  } catch { return null; }
  // Prefer identity candidates; validate strictly (distinctive only:
  // 2-40 chars, has a letter, no email/@, no chat sentences, no
  // blocklisted/generic label — isDistinctiveAccountName).
  const rank = { profile: 0, tooltip: 1, element: 2, header: 3, composer: 4, storage: 5, meta: 6, title: 7 };
  const valid = [];
  for (const cand of found || []) {
    const src0 = (cand && cand.src) || '';
    const name = (src0 === 'composer' || src0 === 'header')
      ? isComposerDistinctiveName(cand && cand.v)
      : isDistinctiveAccountName(cand && cand.v, src0);
    if (!name) continue;
    const src = (cand && cand.src) || '?';
    const existing = valid.find(v => v.name === name);
    if (existing) {
      existing.count += 1; // repeated label = likelier identity
      existing.sources.add(src);
      if ((rank[src] ?? 9) < (rank[existing.src] ?? 9)) existing.src = src;
    } else {
      valid.push({ name, src, count: 1, sources: new Set([src]) });
    }
  }
  // v1.0.27: record this scan's sightings (one scanId for the whole
  // observation); a distinctive label applies when corroborated by
  // identity agreement or 2 consecutive scans (nameCorroborated).
  const sid = beginNameScan(id, scanId);
  for (const v of valid) {
    for (const src of v.sources) recordNameSighting(id, v.name, src, sid);
    const e = accountNameSightings[id] && accountNameSightings[id].get(v.name);
    v.streak = e ? e.streak : 1;
    v.identity = [...v.sources].some(src => IDENTITY_NAME_SOURCES.has(src));
  }
  valid.sort((a, b) => (b.identity - a.identity)
    || (rank[a.src] ?? 9) - (rank[b.src] ?? 9) || b.count - a.count);
  const eligible = valid.filter(v => nameCorroborated(id, v.name));
  // Instrument: log what the real page offers (names only), once per
  // distinct set, so diagnostics settles where muse.ai keeps the name.
  const candLine = valid.map(v => `${v.name} (${v.src})`).join(', ');
  if (process.env.MUSE_MULTI_NAME_DEBUG) logEvent('account-name', id, `raw candidates=${JSON.stringify(found).slice(0,400)}`);
  if (accountNameCandidatesSeen[id] !== candLine) {
    accountNameCandidatesSeen[id] = candLine;
    logEvent('account-name', id,
      `Muse ${id} name candidates=[${candLine || 'none found on page'}]`);
  }
  const best = eligible[0];
  if (!best) {
    // First distinctive sighting only: schedule the second
    // consecutive scan so the name sticks (AiSolution / MD 02).
    if (valid.length && !acc.autoName) scheduleNameRescan(id);
    return null; // login page / first sighting: keep Muse N / last known for now
  }
  // Preserve a verified name once accepted: auto detection never
  // replaces a distinctive autoName (only a manual rename, or the
  // false-name cleanup, changes it).
  if (acc.autoName && acc.autoName !== best.name
      && isDistinctiveAccountName(acc.autoName, 'profile')) {
    logAcceptedName(id, acc.autoName, 'preserved', best.streak || 1);
    return acc.autoName;
  }
  if (acc.autoName !== best.name) {
    acc.autoName = best.name;
    if (acc.nameSource !== 'manual') acc.nameSource = 'auto';
    saveAccounts();
    scheduleProfileUpload();
    logAcceptedName(id, best.name, best.src, best.streak || 1);
    pushState();
  } else {
    logAcceptedName(id, best.name, best.src, best.streak || 1);
  }
  return best.name;
}
// v1.0.24: also re-scan every 5 min (load + tile-scan/sweep already
// call scanAccountName, throttled inside).
let accountNameTimer = null;
function startAccountNameTimer() {
  if (accountNameTimer) return;
  if (startupRamp.active) return; // v1.0.85 deferred until ramp done
  const ms = Number(process.env.MUSE_MULTI_NAME_SCAN_MS) || 5 * 60 * 1000; // test hook
  accountNameTimer = setInterval(() => {
    if (!loggedIn) return;
    for (const acc of ACCOUNTS) if (views.has(acc.id)) scanAccountName(acc.id);
  }, ms);
  if (accountNameTimer.unref) accountNameTimer.unref();
}

// ------------------------------------------------------------ Allow engine
// Priority scoring (rule-based, Hybrid mode): Allow +100, Star +50,
// new reply +30, long idle +10. Manual Pin/Star always wins in Manual mode.
function scoreAccount(id) {
  let s = 0;
  if (starred.has(id)) s += 50;
  const a = activity[id];
  if (a) {
    if (a.lastActive) {
      const idleMin = (Date.now() - new Date(a.lastActive).getTime()) / 60000;
      if (idleMin > 60) s += 10;
    }
    s += Math.min(a.comments || 0, 5);
  }
  return s;
}
function applyAutoPriority() {
  if (priorityMode === 'manual') return;
  const allowIds = ACCOUNTS.filter(a => a.needsAllow).map(a => a.id);
  const rest = priorityOrder.filter(id => !allowIds.includes(id));
  if (priorityMode === 'auto') {
    rest.sort((x, y) => scoreAccount(y) - scoreAccount(x));
  } else { // hybrid: Allow first (+100), then keep manual order for the rest
    rest.sort((x, y) => scoreAccount(y) - scoreAccount(x) * 0); // keep order, Allow first
  }
  priorityOrder = [...allowIds, ...rest];
}

function notify(title, body) {
  try {
    if (Notification.isSupported()) new Notification({ body, title }).show();
  } catch {}
}

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// Click ONE approval control inside one account's Muse page.
// kind 'review' matches a control whose OWN label is exactly "review" —
// the Review control is a text link, so <a> is a candidate for review
// only. STRICT matcher (keep in sync with preload-allow.js): no bare
// <a> links for approve, no textContent of wrapping elements, no
// "confirm" / "waiting for approval" phrase match. The scan pierces
// open shadow DOMs and same-origin iframes, because the permission
// card may be rendered inside either. The click dispatches a full
// pointer sequence (not just el.click()) so frameworks that gate on
// pointerdown also react. Returns the clicked control's label, or null
// when no matching control was found.
async function clickControl(id, kind) {
  const view = views.get(id);
  if (!view) return null;
  try {
    return await view.webContents.executeJavaScript(`(() => {
      const KIND = ${JSON.stringify(kind)};
      const SEL = KIND === 'review'
        ? 'button, [role="button"], a, input[type="button"], input[type="submit"]'
        : 'button, [role="button"], input[type="button"], input[type="submit"]';
      function textsOf(el) {
        return [el.innerText, el.textContent, el.getAttribute('aria-label'), el.getAttribute('title'), el.value];
      }
      function isRendered(el) {
        try {
          if (el.disabled || el.getAttribute('aria-disabled') === 'true') return false;
          if (!el.getClientRects || el.getClientRects().length === 0) return false;
          const cs = getComputedStyle(el);
          return cs.display !== 'none' && cs.visibility !== 'hidden';
        } catch { return true; }
      }
      function hasApprovalContext(el) {
        let node = el;
        for (let depth = 0; depth < 10 && node; depth++, node = node.parentElement) {
          const t = ((node.innerText || node.textContent || '') + '').replace(/\s+/g, ' ').trim().toLowerCase();
          if (/decline|deny|permission|needs review|needs approval|approval|requesting|wants to/.test(t.length > 4000 ? t.slice(0, 2000) + ' ' + t.slice(-2000) : t)) return true; // v1.0.76 long card: head+tail
          if (t.length > 4000) break;
        }
        return false;
      }
      // v1.0.13: short approval labels only (keep in sync with
      // preload-allow.js). A long chat label containing "approve"
      // mid-sentence is NOT an approval button.
      function isApprovalLabel(s) {
        if (!s || s.length > 32) return false;
        const core = s.replace(/^[\s\S]*?(?=(?:always )?(?:allow|approve)(?: |$))/, (m) => (/^[a-z]/.test(m) ? m : ''));
        if (core !== s && /^[a-z]/.test(s)) return false;
        const bare = core.replace(/[.!]+$/, '');
        if (/[,;:!?]/.test(bare)) return false;
        if (bare.split(' ').length > 5) return false;
        return /^(always )?(allow|approve)( |$)/.test(bare);
      }
      function matchLabel(el) {
        if (!el || !isRendered(el) || !hasApprovalContext(el)) return '';
        for (const v of textsOf(el)) {
          const s = (v || '').trim().replace(/\\s+/g, ' ').toLowerCase();
          if (KIND === 'review') { if (/^(review|review request|review approval|review this request|review the request)$/.test(s.replace(/[.!]+$/, ''))) return s; } // v1.0.88 exact-ish variants, context required above
          else if (isApprovalLabel(s)) return s;
        }
        return '';
      }
      function contextKey(el) {
        let node = el; let best = '';
        for (let depth = 0; depth < 7 && node; depth++, node = node.parentElement) {
          const t = ((node.innerText || node.textContent || '') + '').replace(/\s+/g, ' ').trim().toLowerCase();
          if (t.length >= 30 && t.length <= 500) best = t;
          if (t.length > 500) break;
        }
        return best;
      }
      function scanRoot(root, hits) {
        if (!root || !root.querySelectorAll) return;
        for (const el of root.querySelectorAll(SEL)) { const m = matchLabel(el); if (m) hits.push({ el, label: m, key: contextKey(el) }); }
        for (const el of root.querySelectorAll('*')) {
          if (el.shadowRoot) scanRoot(el.shadowRoot, hits);
        }
      }
      const hits = [];
      scanRoot(document, hits);
      if (!hits.length) {
        for (const f of document.querySelectorAll('iframe')) {
          try { if (f.contentDocument) scanRoot(f.contentDocument, hits); } catch {}
          if (hits.length) break;
        }
      }
      if (!hits.length) return null;
      // v1.0.63: duplicate/responsive copies or several cards: Always
      // Allow ON means approve them one by one; click the first, the
      // next detection approves the next. Refusing stalled MD 02.
      const hit = hits[0];
      const b = hit.el;
      try { b.focus(); } catch {}
      for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup']) {
        try { b.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window })); } catch {}
      }
      try { b.click(); } catch {}
      return hit.label;
    })()`);
  } catch { return null; }
}

// Click the approval action, preferring "Always allow" when Muse
// offers it (v1.0.8, user requirement 2026-12-14): approval cards
// often show an Always allow toggle/option beside plain Allow, and
// clicking plain Allow every time makes the same request come back.
//   - Always allow toggle/switch/checkbox OFF -> turn it ON, verify
//     the state changed when readable, then click Allow/Approve.
//   - Toggle already ON -> click Allow/Approve only. NEVER toggle it
//     off. A toggle whose state cannot be read is not clicked either,
//     for the same reason.
//   - Separate "Always allow" button -> click that instead of plain
//     Allow.
//   - No Always allow control -> plain Allow/Approve, exactly as
//     before.
// Matching stays strict: the control's OWN label (innerText,
// aria-label, title, input value, aria-labelledby target, or its
// associated/wrapping <label>) must contain BOTH "always" and
// "allow" (< 60 chars). "Always" alone or "allow" alone never matches
// the toggle. Shadow DOMs and same-origin iframes are pierced, as in
// clickControl. Returns { clicked, path, label, ... } where path is
// 'always-allow-toggle-on' | 'always-allow-button' | 'plain-allow',
// or null when no approval action exists on the page.
async function clickApproval(id) {
  const view = views.get(id);
  if (!view) return null;
  try {
    return await view.webContents.executeJavaScript(`(async () => {
      const BUTTON_SEL = 'button, [role="button"], input[type="button"], input[type="submit"]';
      const TOGGLE_SEL = '[role="switch"], [role="checkbox"], input[type="checkbox"], ' +
        'button[aria-checked], button[aria-pressed], [role="button"][aria-checked], [role="button"][aria-pressed]';
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      function visible(el) {
        if (!el || el.disabled || el.getAttribute('aria-disabled') === 'true') return false;
        if (!el.getClientRects || el.getClientRects().length === 0) return false;
        try {
          const cs = (el.ownerDocument.defaultView || window).getComputedStyle(el);
          if (cs.display === 'none' || cs.visibility === 'hidden') return false;
        } catch {}
        return true;
      }
      function labelsOf(el) {
        const out = [el.innerText, el.textContent, el.getAttribute('aria-label'), el.getAttribute('title'), el.value];
        const labelledBy = el.getAttribute('aria-labelledby');
        if (labelledBy) {
          for (const ref of labelledBy.split(/\\s+/)) {
            const target = el.ownerDocument.getElementById(ref);
            if (target) out.push(target.innerText);
          }
        }
        if (el.labels) for (const lab of el.labels) out.push(lab.innerText);
        const wrap = el.closest ? el.closest('label') : null;
        if (wrap) out.push(wrap.innerText);
        return out;
      }
      function hasApprovalContext(el) {
        let node = el;
        for (let depth = 0; depth < 10 && node; depth++, node = node.parentElement) {
          const t = ((node.innerText || node.textContent || '') + '').replace(/\s+/g, ' ').trim().toLowerCase();
          if (/decline|deny|permission|needs review|needs approval|approval|requesting|wants to/.test(t.length > 4000 ? t.slice(0, 2000) + ' ' + t.slice(-2000) : t)) return true; // v1.0.76 long card: head+tail
          if (t.length > 4000) break;
        }
        return false;
      }
      function contextKey(el) {
        let node = el; let best = '';
        for (let depth = 0; depth < 7 && node; depth++, node = node.parentElement) {
          const t = ((node.innerText || node.textContent || '') + '').replace(/\s+/g, ' ').trim().toLowerCase();
          if (t.length >= 30 && t.length <= 500) best = t;
          if (t.length > 500) break;
        }
        return best;
      }
      function ownLabel(el, test) {
        if (!visible(el) || !hasApprovalContext(el)) return '';
        for (const v of labelsOf(el)) {
          const s = (v || '').trim().replace(/\\s+/g, ' ').toLowerCase();
          if (s.length > 0 && s.length < 60 && test(s)) return s;
        }
        return '';
      }
      // Toggle detection unchanged (strict both-words, < 60 chars).
      const isAlwaysAllow = (s) => s.includes('always') && s.includes('allow');
      // v1.0.13: BUTTON labels must be short approval labels starting
      // with allow/approve (keep in sync with preload-allow.js) — a
      // long chat label containing "approve" is not a button to click.
      function isApprovalLabel(s) {
        if (!s || s.length > 32) return false;
        const core = s.replace(/^[\s\S]*?(?=(?:always )?(?:allow|approve)(?: |$))/, (m) => (/^[a-z]/.test(m) ? m : ''));
        if (core !== s && /^[a-z]/.test(s)) return false;
        const bare = core.replace(/[.!]+$/, '');
        if (/[,;:!?]/.test(bare)) return false;
        if (bare.split(' ').length > 5) return false;
        return /^(always )?(allow|approve)( |$)/.test(bare);
      }
      const isAlwaysAllowButton = (s) => isApprovalLabel(s) && s.startsWith('always ');
      const isPlainApprove = (s) => isApprovalLabel(s) && !isAlwaysAllowButton(s);
      function stateOf(el) {
        if (typeof el.checked === 'boolean' && (el.type === 'checkbox' || el.getAttribute('role') === 'checkbox' || el.getAttribute('role') === 'switch')) return el.checked;
        for (const attr of ['aria-checked', 'aria-pressed', 'aria-selected']) {
          const v = el.getAttribute(attr);
          if (v === 'true') return true;
          if (v === 'false') return false;
        }
        for (const attr of ['data-state', 'data-checked', 'data-selected']) {
          const v = (el.getAttribute(attr) || '').toLowerCase();
          if (['checked', 'true', 'on', 'selected', 'active'].includes(v)) return true;
          if (['unchecked', 'false', 'off', 'unselected', 'inactive'].includes(v)) return false;
        }
        return null; // unreadable — never click, it might already be ON
      }
      function collect(root, found) {
        found.plainAll = found.plainAll || []; found.alwaysAll = found.alwaysAll || [];
        if (!root || !root.querySelectorAll) return;
        for (const el of root.querySelectorAll(TOGGLE_SEL)) {
          const label = ownLabel(el, isAlwaysAllow);
          if (label && !found.toggle) found.toggle = { el, label };
        }
        for (const el of root.querySelectorAll(BUTTON_SEL)) {
          // A button carrying toggle state is handled as a toggle above,
          // never as a plain action button.
          const isToggle = el.hasAttribute('aria-checked') || el.hasAttribute('aria-pressed') ||
            el.getAttribute('role') === 'switch' || el.getAttribute('role') === 'checkbox';
          if (isToggle) continue;
          const aLabel = ownLabel(el, isAlwaysAllowButton);
          if (aLabel) {
            found.alwaysAll.push({ el, label: aLabel, key: contextKey(el) });
            if (!found.alwaysButton) found.alwaysButton = { el, label: aLabel };
            continue;
          }
          const pLabel = ownLabel(el, isPlainApprove);
          if (pLabel) {
            found.plainAll.push({ el, label: pLabel, key: contextKey(el) });
            if (!found.plain) found.plain = { el, label: pLabel };
          }
        }
        for (const el of root.querySelectorAll('*')) {
          if (el.shadowRoot) collect(el.shadowRoot, found);
        }
      }
      function scan() {
        const found = { toggle: null, alwaysButton: null, plain: null };
        collect(document, found);
        if (!found.toggle && !found.alwaysButton && !found.plain) {
          for (const f of document.querySelectorAll('iframe')) {
            try { if (f.contentDocument) collect(f.contentDocument, found); } catch {}
            if (found.toggle || found.alwaysButton || found.plain) break;
          }
        }
        return found;
      }
      function clickEl(el) {
        try { el.focus(); } catch {}
        for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup']) {
          try { el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window })); } catch {}
        }
        try { el.click(); } catch {}
      }
      const found = scan();
      // v1.0.36 ambiguous = distinct approval contexts on one page.
      // Never guess which card to approve — refuse, flag stays.
      // v1.0.63: several cards/copies -> approve first, next detection
      // approves the next (Always Allow ON). No ambiguous stall.
      // Separate Always allow button: that IS the approval action.
      if (found.alwaysButton) {
        clickEl(found.alwaysButton.el);
        return { clicked: true, path: 'always-allow-button', label: found.alwaysButton.label };
      }
      if (!found.plain) return null; // toggle alone is not an approval action
      if (found.toggle) {
        const before = stateOf(found.toggle.el);
        if (before === false) {
          clickEl(found.toggle.el);
          let after = stateOf(found.toggle.el);
          for (let i = 0; i < 10 && after !== true; i++) { await sleep(100); after = stateOf(found.toggle.el); }
          if (after !== true) {
            // Still readable as OFF: one retry, then give up rather than
            // silently plain-approving against the user's preference.
            clickEl(found.toggle.el);
            for (let i = 0; i < 10 && after !== true; i++) { await sleep(100); after = stateOf(found.toggle.el); }
          }
          if (after !== true) {
            return { clicked: false, path: 'always-allow-toggle-on', label: found.plain.label,
              toggleLabel: found.toggle.label, toggleStateBefore: before, toggleStateAfter: after, toggleFailed: true };
          }
          // The toggle click may have re-rendered the card; re-find Allow.
          const again = scan();
          const target = again.plain || found.plain;
          clickEl(target.el);
          return { clicked: true, path: 'always-allow-toggle-on', label: target.label,
            toggleLabel: found.toggle.label, toggleStateBefore: before, toggleStateAfter: after };
        }
        // Already ON (or unreadable): approve only, never touch the toggle.
        clickEl(found.plain.el);
        return { clicked: true, path: before === true ? 'always-allow-toggle-on' : 'plain-allow',
          label: found.plain.label, toggleLabel: found.toggle.label,
          toggleStateBefore: before, toggleStateAfter: before };
      }
      clickEl(found.plain.el);
      return { clicked: true, path: 'plain-allow', label: found.plain.label };
    })()`);
  } catch { return null; }
}

// Two-stage auto-allow. Muse's approval UI is "A task needs review" +
// a "Review" link: clicking Review opens the approval detail, which then
// shows Approve/Decline buttons (proven by user photos, 2026-12-10 —
// the old matcher only knew "allow"/"approve", so it never saw Review
// and the app said "No Allow waiting" while the user approved manually).
//   Stage 1: approve directly if a control is visible, preferring
//            Always allow (v1.0.8 clickApproval).
//   Stage 2: otherwise click "Review", then poll up to ~5s (first check
//            after ~1.5s so the detail has time to render) and approve
//            the same way.
// Returns { clicked, stage, label, allowPath, reviewLabel? } where stage
// is 'approve' | 'review-then-approve' | 'review-opened' | 'none' and
// allowPath is 'always-allow-toggle-on' | 'always-allow-button' |
// 'plain-allow'. 'review-opened' means Review was clicked but no
// Approve button appeared within 5s — the request stays flagged, it
// is NOT cleared.
async function tryAutoAllow(id) {
  await waitForReturnToFinish(id); // approve -> return -> next request, in order
  await captureChatReturnState(id); // remember the chat BEFORE clicking Review
  const direct = await clickApprovalSmart(id); // v1.0.17 focus + mouse-first
  if (direct && direct.clicked) {
    return { clicked: true, label: direct.label, stage: 'approve', allowPath: direct.path, method: direct.method || null, toggleLabel: direct.toggleLabel || null };
  }
  if (direct && direct.toggleFailed) {
    return { clicked: false, label: direct.label, stage: 'none', allowPath: direct.path, toggleFailed: true };
  }
  focusTileView(id); // v1.0.17
  const reviewLabel = await clickControl(id, 'review');
  if (!reviewLabel) return { clicked: false, label: null, stage: 'none' };
  const deadline = Date.now() + 5000;
  await sleep(1500);
  while (Date.now() < deadline) {
    const res = await clickApprovalSmart(id); // v1.0.17
    if (res && res.clicked) {
      return { clicked: true, label: res.label, reviewLabel, stage: 'review-then-approve', allowPath: res.path, method: res.method || null, toggleLabel: res.toggleLabel || null };
    }
    if (res && res.toggleFailed) {
      return { clicked: false, label: res.label, reviewLabel, stage: 'review-opened', allowPath: res.path, toggleFailed: true };
    }
    await sleep(500);
  }
  return { clicked: false, label: reviewLabel, reviewClicked: true, stage: 'review-opened' };
}


// v1.0.17 click-effectiveness verification (live evidence 2026-12-14:
// Muse 2 inline chat Allow card auto-allowed twice, plain-allow, yet the
// card with Allow/Deny stayed visible minutes later, re-detected every
// ~5s — the DOM click was ineffective on that inline card type, or
// identical requests repeated). After an auto click, re-scan after
// ~2.5s: button gone / "Allowed" text = resolved. Same card still
// present = [allow-click-ineffective], retry ONCE with real mouse input
// (scrollIntoView + webContents.sendInputEvent at the button center).
// Still present after the retry: stop clicking that fingerprint for
// 10 min, keep the Allow flag/badge so the user sees it — no click loop.
const CLICK_VERIFY_WAIT_MS = Number(process.env.MUSE_MULTI_CLICK_VERIFY_MS) || 2500;
const INEFFECTIVE_SUPPRESS_MS = Number(process.env.MUSE_MULTI_INEFFECTIVE_SUPPRESS_MS) || 10 * 60 * 1000;
async function probeApprovalCard(id, scroll) {
  const view = views.get(id);
  if (!view) return null;
  try {
    return await view.webContents.executeJavaScript(`(async () => {
      const SCROLL = ${scroll ? 'true' : 'false'};
      const SEL = 'button, [role="button"], input[type="button"], input[type="submit"]';
      function isRendered(el) {
        try {
          if (el.disabled || el.getAttribute('aria-disabled') === 'true') return false;
          if (!el.getClientRects || el.getClientRects().length === 0) return false;
          const cs = (el.ownerDocument.defaultView || window).getComputedStyle(el);
          return cs.display !== 'none' && cs.visibility !== 'hidden';
        } catch { return true; }
      }
      function hasApprovalContext(el) {
        let node = el;
        for (let depth = 0; depth < 10 && node; depth++, node = node.parentElement) {
          const t = ((node.innerText || node.textContent || '') + '').replace(/\s+/g, ' ').trim().toLowerCase();
          if (/decline|deny|permission|needs review|needs approval|approval|requesting|wants to/.test(t.length > 4000 ? t.slice(0, 2000) + ' ' + t.slice(-2000) : t)) return true; // v1.0.76 long card: head+tail
          if (t.length > 4000) break;
        }
        return false;
      }
      function isApprovalLabel(s) {
        if (!s || s.length > 32) return false;
        const core = s.replace(/^[\\s\\S]*?(?=(?:always )?(?:allow|approve)(?: |$))/, (mm) => (/^[a-z]/.test(mm) ? mm : ''));
        if (core !== s && /^[a-z]/.test(s)) return false;
        const bare = core.replace(/[.!]+$/, '');
        if (/[,;:!?]/.test(bare)) return false;
        if (bare.split(' ').length > 5) return false;
        return /^(always )?(allow|approve)( |$)/.test(bare);
      }
      function fingerprintOf(el, label) {
        let best = ''; let node = el;
        for (let depth = 0; depth < 7 && node; depth++, node = node.parentElement) {
          const t = ((node.innerText || node.textContent || '') + '').replace(/\\s+/g, ' ').trim();
          if (t.length >= 30 && t.length <= 500) best = t;
          if (t.length > 500) break;
        }
        const core = (best || label || '').toLowerCase()
          .replace(/allowed|declined|review|approve|decline|allow|just now|\\d+\\s*(m|min|h|hr|s|sec)\\s*ago|a task needs/g, ' ')
          .replace(/[^a-z0-9]+/g, ' ').replace(/\\s+/g, ' ').trim();
        let h = 5381;
        for (let i = 0; i < core.length; i++) h = (((h << 5) + h) + core.charCodeAt(i)) >>> 0;
        return h.toString(36) + ':' + core.length;
      }
      function scanRoot(root, offsetX, offsetY) {
        if (!root || !root.querySelectorAll) return null;
        for (const el of root.querySelectorAll(SEL)) {
          if (!isRendered(el)) continue;
          const vals = [el.innerText, el.textContent, el.getAttribute('aria-label'), el.getAttribute('title'), el.value];
          if (!hasApprovalContext(el)) continue;
          for (const v of vals) {
            const s = (v || '').trim().replace(/\\s+/g, ' ').toLowerCase();
            if (isApprovalLabel(s)) return { el, label: s, offsetX, offsetY };
          }
        }
        for (const el of root.querySelectorAll('*')) {
          if (el.shadowRoot) { const hit = scanRoot(el.shadowRoot, offsetX, offsetY); if (hit) return hit; }
        }
        return null;
      }
      let hit = scanRoot(document, 0, 0);
      if (!hit) {
        for (const f of document.querySelectorAll('iframe')) {
          try {
            if (f.contentDocument) {
              const fr = f.getBoundingClientRect();
              hit = scanRoot(f.contentDocument, fr.left, fr.top);
              if (hit) break;
            }
          } catch {}
        }
      }
      // v1.0.88 Review card too (deep + context, exact-ish labels):
      // the direct probe must see a Review-only card, not just Allow.
      function scanReviewRoot(root) {
        if (!root || !root.querySelectorAll) return null;
        for (const el of root.querySelectorAll('button, [role="button"], a, input[type="button"], input[type="submit"]')) {
          if (!isRendered(el) || !hasApprovalContext(el)) continue;
          for (const v of [el.innerText, el.textContent, el.getAttribute('aria-label'), el.getAttribute('title'), el.value]) {
            const lab = (v || '').trim().replace(/\\s+/g, ' ').toLowerCase().replace(/[.!]+$/, '');
            if (/^(review|review request|review approval|review this request|review the request)$/.test(lab)) return lab;
          }
        }
        for (const el of root.querySelectorAll('*')) {
          if (el.shadowRoot) { const h = scanReviewRoot(el.shadowRoot); if (h) return h; }
        }
        return null;
      }
      let reviewLabel = scanReviewRoot(document);
      if (!reviewLabel) {
        for (const f of document.querySelectorAll('iframe')) {
          try { if (f.contentDocument) reviewLabel = scanReviewRoot(f.contentDocument); } catch {}
          if (reviewLabel) break;
        }
      }
      const allowedText = /allowed\\s*·/i.test(document.body ? (document.body.innerText || '') : '');
      let hasAlwaysControls = false;
      try {
        for (const el of document.querySelectorAll('button, [role="button"], [role="switch"], [role="checkbox"], input[type="checkbox"]')) {
          const s = ((el.innerText || el.getAttribute('aria-label') || el.getAttribute('title') || '') + '').trim().toLowerCase();
          if (s.length < 60 && s.includes('always') && s.includes('allow')) { hasAlwaysControls = true; break; }
        }
      } catch {}
      if (!hit) return { present: false, allowedText, hasAlwaysControls, reviewPresent: !!reviewLabel, reviewLabel };
      const fingerprint = fingerprintOf(hit.el, hit.label);
      let x = null; let y = null;
      if (SCROLL) {
        try { hit.el.scrollIntoView({ block: 'center', inline: 'center' }); } catch {}
        await new Promise(r => setTimeout(r, 350));
        const rect = hit.el.getBoundingClientRect();
        x = Math.round(hit.offsetX + rect.left + rect.width / 2);
        y = Math.round(hit.offsetY + rect.top + rect.height / 2);
      }
      return { present: true, allowedText, hasAlwaysControls, label: hit.label, fingerprint, x, y, reviewPresent: !!reviewLabel, reviewLabel };
    })()`);
  } catch { return null; }
}
function sameCard(probe, fingerprint) {
  if (!probe || !probe.present) return false;
  if (!fingerprint || !probe.fingerprint) return true; // unknown: button still there counts
  return probe.fingerprint === fingerprint;
}
// Verify an auto click actually resolved the card; retry once with real
// mouse input; suppress the fingerprint 10 min if still ineffective.
// Mutates/returns res: clicked=false + stage 'click-ineffective' when
// suppressed, so the caller keeps the Allow flag and shows the banner.

// v1.0.17 (live finding 2026-12-14): the user's first manual click on
// the Muse 2 Allow card did not take (cursor not-clickable), the second
// worked — likely the first click only focused the WebContentsView.
// So: focus the tile view before clicking, and prefer REAL mouse input
// events for plain Allow cards; DOM click remains for Always-allow
// toggle/button cards (toggle state handling) and as the retry method.
function focusTileView(id) {
  const view = views.get(id);
  if (!view) return 'no-view';
  // Hidden offscreen account: never steal keyboard focus from the
  // shown tile/shell the user is working in.
  if (isHiddenAccount(id)) return 'hidden-skip-focus';
  let before = 'unknown';
  try { before = view.webContents.isFocused() ? 'focused' : 'unfocused'; } catch {}
  try { view.webContents.focus(); } catch {}
  let after = 'unknown';
  try { after = view.webContents.isFocused() ? 'focused' : 'unfocused'; } catch {}
  return `${before}->${after}`;
}
async function mouseClickApproval(id) {
  const located = await probeApprovalCard(id, true);
  const view = views.get(id);
  if (!located || !located.present || located.x == null || !view) return null;
  try {
    view.webContents.sendInputEvent({ type: 'mouseMove', x: located.x, y: located.y });
    view.webContents.sendInputEvent({ type: 'mouseDown', x: located.x, y: located.y, button: 'left', clickCount: 1 });
    await sleep(80);
    view.webContents.sendInputEvent({ type: 'mouseUp', x: located.x, y: located.y, button: 'left', clickCount: 1 });
  } catch { return null; }
  return located;
}
async function clickApprovalSmart(id) {
  const acc = ACCOUNTS.find(a => a.id === id);
  const name = acc ? acc.name : 'Muse ' + id;
  const focusState = focusTileView(id);
  const probe = await probeApprovalCard(id, false);
  if (probe && probe.present && !probe.hasAlwaysControls) {
    const located = await mouseClickApproval(id);
    if (located) {
      logEvent('allow-click', id, `${name}: mouse click on "${located.label}" at (${located.x},${located.y}) [view focus: ${focusState}]`);
      return { clicked: true, path: 'plain-allow+mouse', label: located.label, method: 'mouse' };
    }
  }
  const res = await clickApproval(id);
  if (res && res.ambiguous) {
    logEvent('allow-ambiguous', id,
      `${name}: multiple distinct approval cards on the page — refusing to guess, nothing clicked. Approve the right one manually.`);
    notify(`${name} approval needs you`, 'Multiple approval cards found — auto-approve refused to guess.');
    return res;
  }
  if (res && res.clicked) {
    logEvent('allow-click', id, `${name}: DOM click on "${res.label}" [view focus: ${focusState}]`);
    return { ...res, method: 'dom' };
  }
  return res;
}
async function verifyAutoClick(id, res) {
  const acc = ACCOUNTS.find(a => a.id === id);
  const name = acc ? acc.name : 'Muse ' + id;
  const fingerprint = pendingAllowFingerprint[id] || null;
  await sleep(CLICK_VERIFY_WAIT_MS);
  let probe = await probeApprovalCard(id, false);
  if (!sameCard(probe, fingerprint)) return res; // resolved (gone / Allowed / new card)
  recordEvent('click_ineffective', id);
  const retryMethod = res.method === 'mouse' ? 'DOM' : 'real mouse input';
  logEvent('allow-click-ineffective', id, `${name}: Allow button "${probe.label}" still present ${Math.round(CLICK_VERIFY_WAIT_MS / 1000)}s after auto click — retrying once with ${retryMethod}`);
  recordEvent('click_retry', id);
  focusTileView(id);
  if (res.method === 'mouse') {
    const retry = await clickApproval(id);
    logEvent('allow-click-retry', id, `${name}: DOM retry ${retry && retry.clicked ? `clicked "${retry.label}"` : 'found no button'}`);
  } else {
    const located = await mouseClickApproval(id);
    if (located) logEvent('allow-click-retry', id, `${name}: mouse retry sent at (${located.x},${located.y}) on "${located.label}"`);
    else logEvent('allow-click-ineffective', id, `${name}: mouse retry could not locate the button`);
  }
  await sleep(CLICK_VERIFY_WAIT_MS);
  probe = await probeApprovalCard(id, false);
  if (!sameCard(probe, fingerprint)) {
    logEvent('allow-click-retry', id, `${name}: ${retryMethod} retry resolved the card`);
    return { ...res, allowPath: `${res.allowPath || 'plain-allow'}+${res.method === 'mouse' ? 'dom' : 'mouse'}-retry` };
  }
  const until = Date.now() + INEFFECTIVE_SUPPRESS_MS;
  ineffectiveSuppress[id] = { fingerprint: fingerprint || (probe && probe.fingerprint) || null, until };
  logEvent('allow-click-ineffective', id, `${name}: card still present after mouse retry — auto-click paused for this request for ${Math.round(INEFFECTIVE_SUPPRESS_MS / 60000)} min; Allow flag kept, approve it in the chat`);
  notify(`${name} Allow needs you`, 'The Allow button is still there after two auto clicks. Approve it in the chat — auto-click is paused for this request for 10 minutes.');
  return { ...res, clicked: false, stage: 'click-ineffective' };
}

// Diagnostic: what buttons does the Muse page actually show right now?
// Returns up to 20 visible control labels (first 40 chars each), scanned
// through shadow DOMs and same-origin iframes. Shown in the Detection
// debug panel so the real Allow label can be identified when auto-allow
// (or manual Approve) finds nothing to click.
async function listVisibleButtons(id) {
  const view = views.get(id);
  if (!view) return [];
  try {
    return await view.webContents.executeJavaScript(`(() => {
      const SEL = 'button, [role="button"], a, input[type="button"], input[type="submit"]';
      const out = [];
      function labelOf(el) {
        const vals = [el.innerText, el.textContent, el.getAttribute('aria-label'), el.getAttribute('title'), el.value];
        for (const v of vals) { const t = (v || '').trim().replace(/\\s+/g, ' '); if (t) return t.slice(0, 40); }
        return '';
      }
      function walk(root) {
        if (!root || !root.querySelectorAll) return;
        for (const el of root.querySelectorAll(SEL)) {
          if (!el.getClientRects || el.getClientRects().length === 0) continue;
          const label = labelOf(el);
          if (label && !out.includes(label)) out.push(label);
          if (out.length >= 20) return;
        }
        for (const el of root.querySelectorAll('*')) {
          if (out.length >= 20) return;
          if (el.shadowRoot) walk(el.shadowRoot);
        }
      }
      walk(document);
      if (out.length < 20) {
        for (const f of document.querySelectorAll('iframe')) {
          try { if (f.contentDocument) walk(f.contentDocument); } catch {}
          if (out.length >= 20) break;
        }
      }
      return out;
    })()`);
  } catch { return []; }
}

// ------------------------------------------------ tile-scan diagnostics
// v1.0.16 (test update + missed-card evidence). 2026-12-14 16:26: an
// approval card in a side chat was NOT auto-allowed because the Muse 1
// tile had a DIFFERENT conversation open — the card never entered the
// tile DOM and the log had zero allow lines. The permanent fix (find a
// pending approval account-wide, go approve it, return) needs real Muse
// sidebar DOM evidence. This gathers it, diagnostic only, NO clicking:
//   - every ~60s, for each Always-Allow-ON account with no approval
//     card currently detected: one [tile-scan] log line with the tile's
//     URL path + visible button/link labels (deduped, max 40, each
//     truncated to 60 chars — labels only, no chat text);
//   - immediately (preload 'tile-indicator' IPC above) when a label
//     matching /review|approve|allow|pending|activity/i appears outside
//     the known approval card.
// Latest line per account is kept for Settings → "Copy tile scan".
const TILE_SCAN_MS = Number(process.env.MUSE_MULTI_TILE_SCAN_MS) || 60000; // test hook
let tileScanTimer = null;

// v1.0.25: real tile-scan labels end with the account name after the
// composer controls ("Dictate a message", "MD 02"). Apply that label
// as the auto name when strictly valid and not already set/manual.
function applyComposerAdjacentName(id, labels, scanId) {
  const acc = ACCOUNTS.find(a => a.id === id);
  if (!acc || acc.nameSource === 'manual' || acc.autoName) return;
  const list = (labels || []).map(l => String(l || '').trim());
  let lastComposer = -1;
  list.forEach((l, i) => {
    if (/^(message|attach.*|dictate.*)$/i.test(l)) lastComposer = i;
  });
  // v1.0.28: anchor required (no last-label fallback) + distinctive
  // label only (digit / mixed-case proper / length>=5 with capital).
  if (lastComposer < 0) return;
  const cand = list[lastComposer + 1];
  const name = isComposerDistinctiveName(cand);
  if (!name) return;
  // v1.0.27: distinctive composer-adjacent label applies on identity
  // agreement or the 2nd consecutive tile-scan — no profile source
  // required (v1.0.26 lost AiSolution/MD 02 by demanding more).
  const e = recordNameSighting(id, name, 'composer', scanId);
  if (!nameCorroborated(id, name)) { scheduleNameRescan(id); return; }
  acc.autoName = name;
  acc.nameSource = 'auto';
  saveAccounts();
  scheduleProfileUpload();
  logAcceptedName(id, name, 'composer', e.streak || 1);
  pushState();
}
async function scanTileLabels(id) {
  const view = views.get(id);
  if (!view) return null;
  try {
    return await view.webContents.executeJavaScript(`(() => {
      const SEL = 'button, [role="button"], a, input[type="button"], input[type="submit"]';
      const out = [];
      function labelOf(el) {
        const vals = [el.innerText, el.textContent, el.getAttribute('aria-label'), el.getAttribute('title'), el.value];
        for (const v of vals) { const t = (v || '').trim().replace(/\\s+/g, ' '); if (t) return t.slice(0, 60); }
        return '';
      }
      function walk(root) {
        if (!root || !root.querySelectorAll) return;
        for (const el of root.querySelectorAll(SEL)) {
          if (!el.getClientRects || el.getClientRects().length === 0) continue;
          const label = labelOf(el);
          if (label && !out.includes(label)) out.push(label);
          if (out.length >= 40) return;
        }
        for (const el of root.querySelectorAll('*')) {
          if (out.length >= 40) return;
          if (el.shadowRoot) walk(el.shadowRoot);
        }
      }
      walk(document);
      if (out.length < 40) {
        for (const f of document.querySelectorAll('iframe')) {
          try { if (f.contentDocument) walk(f.contentDocument); } catch {}
          if (out.length >= 40) break;
        }
      }
      return { path: location.pathname || '/', labels: out };
    })()`);
  } catch { return null; }
}

async function runTileScan() {
  if (!loggedIn) return;
  const scanIds = {};
  for (const acc of ACCOUNTS) {
    if (views.has(acc.id)) {
      scanIds[acc.id] = `tile-${++nameScanCounter}`;
      scanAccountName(acc.id, scanIds[acc.id]); // throttled inside
    }
  }
  for (const acc of ACCOUNTS) {
    if (!alwaysAllow.has(acc.id)) continue; // OFF accounts: no scan, no spam
    if (!views.has(acc.id)) continue;
    // A card is already detected/being handled — the allow lines in the
    // log are the evidence; the periodic line is for "nothing detected".
    if (acc.needsAllow || pendingCountdowns.has(acc.id) || allowClickInProgress.has(acc.id)) continue;
    const res = await scanTileLabels(acc.id);
    if (!res) continue;
    const line = `path=${String(res.path || '/').slice(0, 120)} labels=${JSON.stringify(res.labels || [])}`;
    tileScanLatest[acc.id] = {
      ...(tileScanLatest[acc.id] || {}),
      at: new Date().toISOString(),
      line,
    };
    logEvent('tile-scan', acc.id, line);
    applyComposerAdjacentName(acc.id, res.labels || [], scanIds[acc.id]); // same observation as the name scan above
    maybeStartApprovalHunt(acc.id, res.labels || [], 'tile-scan'); // v1.0.18
  }
  pushState();
}

function startTileScanTimer() {
  if (tileScanTimer) return;
  if (startupRamp.active) return; // v1.0.85 deferred until ramp done
  const firstDelay = Math.min(15000, TILE_SCAN_MS);
  const first = setTimeout(() => { runTileScan(); }, firstDelay);
  if (first.unref) first.unref();
  tileScanTimer = setInterval(() => { runTileScan(); }, TILE_SCAN_MS);
  if (tileScanTimer.unref) tileScanTimer.unref();
}

// ------------------------------------- bottom navigation (v1.0.23)
// User evidence 2026-12-14 21:26-21:29: muse.ai has a bottom navigation
// bar of icon buttons (left to right: chat, document/list, lightbulb,
// check-square, grid/apps, hamburger); one is chat, another is
// approval/history, the last is settings. The periodic check must use
// these real buttons. Identification is label-first (aria-label /
// title / text); the position heuristic (2nd icon = approval/history,
// 1st = chat) is used ONLY when every bottom-nav label is empty
// (icon-only), is logged as a fallback, and the page it lands on must
// verify as approval/history/activity before anything is clicked.
// Settings / grid / ideas / lightbulb / menu are NEVER clicked.
// All bottom-nav labels are logged once per distinct set per account
// ([bottom-nav] labels=[...]) so the real names reach diagnostics —
// the real aria-labels are unproven from the VM (muse.ai blocked).
const BOTTOM_NAV_JS = `
  function __mmVisible(el) {
    if (!el || !el.getClientRects || el.getClientRects().length === 0) return false;
    const cs = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    return cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 0 && r.height > 0;
  }
  function __mmLabel(el) {
    const vals = [el.getAttribute && el.getAttribute('aria-label'),
      el.getAttribute && el.getAttribute('title'),
      el.innerText, el.textContent];
    for (const v of vals) {
      const s = String(v || '').trim().replace(/\\s+/g, ' ');
      if (s) return s.slice(0, 60);
    }
    return '';
  }
  function __mmClickEl(el) {
    try { el.focus(); } catch {}
    for (const t of ['pointerdown', 'mousedown', 'pointerup', 'mouseup']) {
      try { el.dispatchEvent(new MouseEvent(t, { bubbles: true, cancelable: true, view: window })); } catch {}
    }
    try { el.click(); } catch {}
  }
  // The bottom nav = the widest row of >=3 icon-sized controls sitting
  // at the very bottom of the tile viewport, same row, spread across.
  function __mmBottomNav() {
    const vh = window.innerHeight || 0;
    const vw = window.innerWidth || 0;
    let cands = [];
    for (const el of document.querySelectorAll('button, [role="button"], a, [role="tab"]')) {
      if (!__mmVisible(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 20 || r.width > 170 || r.height < 20 || r.height > 95) continue;
      // Normal case: row at the very bottom of a real viewport.
      // Minimized window / hidden offscreen view: Electron reports a
      // 0x0 viewport but DOM layout still computes rects — accept any
      // icon row then; label scoring + page verification still guard
      // every click, and forbidden labels are never chosen.
      if (vh && vw && (r.bottom < vh - 110 || r.top < vh - 140)) continue;
      cands.push({ el, r, cy: r.top + r.height / 2 });
    }
    // Drop nested duplicates (a button inside a link counts once).
    cands = cands.filter(c => !cands.some(o => o !== c && o.el.contains(c.el)));
    if (cands.length < 3) return [];
    let best = null;
    for (const seed of cands) {
      const row = cands.filter(c => Math.abs(c.cy - seed.cy) <= 24)
        .sort((a, b) => a.r.left - b.r.left);
      if (row.length < 3) continue;
      const spread = row[row.length - 1].r.right - row[0].r.left;
      if (spread < (vw ? Math.min(180, vw * 0.35) : 150)) continue;
      const score = row.length * 1000 + seed.cy;
      if (!best || score > best.score) best = { row, score };
    }
    return best ? best.row.map(c => c.el) : [];
  }
`;
// Real labels (user PC diagnostics 2026-12-14): ["Chat","Feed","Ideas",
// "Goals","Library","More"] — NO approval/history button. Sweep opens
// "More" and looks for Activity/Approvals/History in that menu, and
// checks the Goals page. Feed/Ideas/Library are never clicked.
const BOTTOM_NAV_FORBIDDEN = /settings|preferences|grid|apps\b|ideas?\b|lightbulb|menu|more options|profile|account settings|feed|library/i;
function bottomNavApprovalScore(label) {
  const s = String(label || '').trim().toLowerCase();
  if (!s || BOTTOM_NAV_FORBIDDEN.test(s)) return 0;
  if (/invite|unread|new message|new chat/.test(s)) return 0;
  if (/^(approvals?|approval history|history|activity|review|pending approvals?|approval requests?)$/.test(s)) return 100;
  if (/\bapprovals?\b/.test(s)) return 90;
  if (/\bhistory\b/.test(s)) return 80;
  if (/\bactivity\b/.test(s)) return 70;
  if (/\breview\b/.test(s)) return 60;
  return 0;
}
function bottomNavChatScore(label) {
  const s = String(label || '').trim().toLowerCase();
  if (!s || BOTTOM_NAV_FORBIDDEN.test(s)) return 0;
  if (/^(chat|chats|messages?|home)$/.test(s)) return 100;
  if (/\bchats?\b/.test(s) && !/side chats|open chat/.test(s)) return 80;
  if (/\bmessages?\b/.test(s)) return 60;
  return 0;
}
// kind: 'approval' | 'chat'. Returns {index, mode} or null. Position
// fallback ONLY for a fully icon-only bar (every label empty).
function chooseBottomNavButton(labels, kind) {
  const list = (labels || []).map(l => String(l || ''));
  if (list.length < 3) return null;
  if (kind === 'more' || kind === 'goals') {
    const want = kind === 'more' ? /^more$/i : /^goals$/i;
    const index = list.findIndex(l => want.test(l.trim()));
    return index >= 0 ? { index, score: 100, mode: 'label' } : null;
  }
  const score = kind === 'chat' ? bottomNavChatScore : bottomNavApprovalScore;
  let best = null;
  list.forEach((label, index) => {
    const sc = score(label);
    if (sc && (!best || sc > best.score)) best = { index, score: sc, mode: 'label' };
  });
  if (best) return best;
  // Icon-only nav: labels empty or glyph-only (emoji/SVG text, no letters
  // or digits in any language) -> logged position fallback.
  if (list.every(l => !/[\p{L}\p{N}]/u.test(l))) {
    return { index: kind === 'chat' ? 0 : 1, score: 0, mode: 'position-fallback' };
  }
  return null;
}
async function bottomNavProbe(id) {
  const view = views.get(id);
  if (!view) return null;
  try {
    const res = await view.webContents.executeJavaScript(`(() => {
      ${BOTTOM_NAV_JS}
      const els = __mmBottomNav();
      const btns = [...document.querySelectorAll('button, [role="button"], a, [role="tab"]')]
        .map(el => { const r = el.getBoundingClientRect();
          return __mmLabel(el).slice(0, 24) + '@' + Math.round(r.left) + ',' + Math.round(r.top)
            + ' ' + Math.round(r.width) + 'x' + Math.round(r.height)
            + ' rects=' + el.getClientRects().length; }).slice(0, 14);
      return { count: els.length, labels: els.map(__mmLabel), href: location.href,
        vw: window.innerWidth, vh: window.innerHeight, btns };
    })()`);
    if (res && res.count >= 3) {
      const labels = (res.labels || []).map(l => String(l || '').slice(0, 60));
      const sig = `${id}|${labels.join('|')}`;
      if (!bottomNavLabelsLogged.has(sig)) {
        bottomNavLabelsLogged.add(sig);
        logEvent('bottom-nav', id,
          `labels=[${labels.map(l => JSON.stringify(l)).join(',')}]`);
      }
      return { count: res.count, labels, href: res.href };
    }
    if (res) {
      const sig = `${id}|none|${res.vw}x${res.vh}`;
      if (!bottomNavLabelsLogged.has(sig)) {
        bottomNavLabelsLogged.add(sig);
        logEvent('bottom-nav', id,
          `no bottom nav found (viewport ${res.vw}x${res.vh}); controls: ${(res.btns || []).join(' | ')}`);
      }
    }
    return res && res.count ? { count: res.count, labels: res.labels || [], href: res.href } : null;
  } catch { return null; }
}
// Click the bottom-nav approval/history (kind 'approval') or chat
// (kind 'chat') button. Never clicks a forbidden label.
async function bottomNavClick(id, kind) {
  const probe = await bottomNavProbe(id);
  if (!probe || probe.count < 3) return { ok: false, reason: 'no-bottom-nav', labels: (probe && probe.labels) || [] };
  const choice = chooseBottomNavButton(probe.labels, kind);
  if (!choice) return { ok: false, reason: 'no-matching-label', labels: probe.labels };
  const view = views.get(id);
  if (!view) return { ok: false, reason: 'no-view', labels: probe.labels };
  focusTileView(id);
  try {
    const clicked = await view.webContents.executeJavaScript(`(() => {
      ${BOTTOM_NAV_JS}
      const els = __mmBottomNav();
      const el = els[${choice.index}];
      if (!el) return null;
      const label = __mmLabel(el);
      __mmClickEl(el);
      return label;
    })()`);
    if (clicked === null || clicked === undefined) {
      return { ok: false, reason: 'click-failed', labels: probe.labels };
    }
    return {
      ok: true, index: choice.index, mode: choice.mode,
      label: String(clicked || probe.labels[choice.index] || ''), labels: probe.labels,
    };
  } catch { return { ok: false, reason: 'click-failed', labels: probe.labels }; }
}
// v1.0.25: open bottom-nav "More", log its menu labels, click an
// Activity/Approvals/History entry if present. Never clicks
// Feed/Ideas/Library/Settings. Returns opener result for sweep place.
async function openMoreMenuApproval(id) {
  const nav = await bottomNavClick(id, 'more');
  if (!nav.ok) return { ok: false, reason: `no More button (${nav.reason})` };
  await sleep(700);
  const view = views.get(id);
  if (!view) return { ok: false, reason: 'no-view' };
  try {
    const res = await view.webContents.executeJavaScript(`(() => {
      ${BOTTOM_NAV_JS}
      const navEls = __mmBottomNav();
      const inNav = (el) => navEls.some(n => n === el || n.contains(el));
      const items = [];
      for (const el of document.querySelectorAll('[role="menuitem"], [role="menu"] button, [role="menu"] a, button, [role="button"], a')) {
        if (!__mmVisible(el) || inNav(el)) continue;
        const label = __mmLabel(el);
        if (label && label.length <= 60 && !items.some(i => i.label === label)) items.push({ el, label });
      }
      const labels = items.map(i => i.label).slice(0, 20);
      const pick = items.find(i => /^(activity|approvals?|approval history|history|pending approvals?|approval requests?)$/i.test(i.label.trim()))
        || items.find(i => /\b(approvals?|activity|history)\b/i.test(i.label)
          && !/feed|ideas|library|settings|profile/i.test(i.label));
      if (!pick) return { labels, clicked: null };
      __mmClickEl(pick.el);
      return { labels, clicked: pick.label };
    })()`);
    logEvent('bottom-nav', id,
      `more-menu labels=[${(res.labels || []).map(l => JSON.stringify(l)).join(',')}]`);
    if (!res.clicked) return { ok: false, reason: 'More menu has no Activity/Approvals/History entry' };
    return { ok: true, via: `bottom-nav More menu "${res.clicked}"` };
  } catch { return { ok: false, reason: 'More menu click failed' }; }
}
async function openGoalsPage(id) {
  const nav = await bottomNavClick(id, 'goals');
  if (!nav.ok) return { ok: false, reason: `no Goals button (${nav.reason})` };
  return { ok: true, via: 'bottom-nav Goals' };
}
// After opening an approval/history/activity page, verify it really is
// one before clicking anything: headings/labels/text OUTSIDE the bottom
// nav must carry approval/history/activity/pending markers (the nav's
// own "History" label must not verify a wrong page like Ideas).
async function approvalPageVerify(id) {
  const view = views.get(id);
  if (!view) return { ok: false, markers: [] };
  try {
    return await view.webContents.executeJavaScript(`(() => {
      ${BOTTOM_NAV_JS}
      const navEls = __mmBottomNav();
      const inNav = (el) => navEls.some(n => n === el || n.contains(el));
      const HEAD_MARK = /pending approvals?|approval history|approvals?|awaiting approval|needs approval|needs review|approval requests?|activity history|\\bhistory\\b|\\bactivity\\b|\\bgoals\\b|nothing pending|no pending|allowed\\s*·/i;
      const BTN_MARK = /pending approvals?|approval history|awaiting approval|needs approval|needs review|approval requests?|nothing pending|no pending/i;
      const markers = [];
      // Headings first: a persistent header "Activity" button must not
      // verify the chat page as an approval page.
      for (const el of document.querySelectorAll('h1, h2, h3, [role="heading"]')) {
        if (!__mmVisible(el) || inNav(el)) continue;
        const s = __mmLabel(el);
        if (s && s.length <= 80 && HEAD_MARK.test(s)) markers.push(s.slice(0, 60));
        if (markers.length >= 5) break;
      }
      if (!markers.length) {
        for (const el of document.querySelectorAll('button, [role="button"], a, [role="tab"]')) {
          if (!__mmVisible(el) || inNav(el)) continue;
          const s = __mmLabel(el);
          if (s && s.length <= 80 && BTN_MARK.test(s)) markers.push(s.slice(0, 60));
          if (markers.length >= 5) break;
        }
      }
      if (!markers.length) {
        const text = ((document.body && document.body.innerText) || '').replace(/\\s+/g, ' ');
        const m = text.match(/pending approvals?|approval history|awaiting approval|needs approval|nothing pending|no pending approvals?|allowed\\s*·[^.]{0,40}/i);
        if (m) markers.push(m[0].slice(0, 60));
      }
      return { ok: markers.length > 0, markers, href: location.href };
    })()`);
  } catch { return { ok: false, markers: [] }; }
}
async function waitApprovalPageVerify(id, timeoutMs) {
  await sleep(500); // let the navigation render before verifying
  const deadline = Date.now() + timeoutMs;
  let last = { ok: false, markers: [] };
  while (Date.now() < deadline) {
    last = await approvalPageVerify(id);
    if (last.ok) return last;
    const st = await pageState(id);
    if (st && (st.hasReview || st.hasApprove)) return { ok: true, markers: ['approval card'], href: st.href };
    await sleep(400);
  }
  return last;
}
// Count distinct pending entries on the current page (outside the
// bottom nav): Review/Allow/Approve cards plus marker rows that do not
// contain such a button. opts.unread also counts unread side-chat rows.
// opts.exclude = row texts already attempted this sweep (not recounted).
async function countPendingEntries(id, opts) {
  const view = views.get(id);
  if (!view) return { count: 0, texts: [], pagePending: false, plausible: 0 };
  const unread = !!(opts && opts.unread);
  const exclude = (opts && opts.exclude) || [];
  try {
    return await view.webContents.executeJavaScript(`(() => {
      ${BOTTOM_NAV_JS}
      const UNREAD = ${unread ? 'true' : 'false'};
      const EXCLUDE = new Set(${JSON.stringify(exclude)});
      const navEls = __mmBottomNav();
      const inNav = (el) => navEls.some(n => n === el || n.contains(el));
      const MARK = UNREAD
        ? /needs approval|needs review|pending approval|awaiting approval|approval needed|review needed|\bunread\b/i
        : /needs approval|needs review|pending approval|awaiting approval|approval needed|review needed|pending/i;

      const ROW_EXCLUDE = /invite|settings|preferences|sign out|log out|\bfeed\b|\bideas\b|library|profile|new chat|new message|\bsearch\b|\bmenu\b|more options|\bgrid\b|apps\b|\bback\b|\bclose\b|\bdone\b|\bcancel\b|\bdecline\b|\bdeny\b|dismiss/i;
      function rowText(el) {
        const parts = [el.innerText, el.getAttribute('aria-label'),
          el.getAttribute('title'), el.getAttribute('data-label'),
          el.getAttribute('data-title'), el.getAttribute('data-status')];
        return parts.filter(Boolean).join(' ').replace(/\\s+/g, ' ').trim();
      }
      function rowBadge(el) {
        try {
          if (el.getAttribute('data-unread') != null
              || el.getAttribute('aria-label') && /unread|new activity/i.test(el.getAttribute('aria-label'))) return true;
          return !!el.querySelector('[data-unread], [aria-label*="unread" i], [class*="badge" i], [class*="unread" i], [class*="dot" i]');
        } catch { return false; }
      }

      const bodyText = ((document.body && document.body.innerText) || '').replace(/\\s+/g, ' ');
      // v1.0.88 page itself says an approval is pending, even when no
      // row carries a marker word (task-title rows) — drives the
      // plausible-row fallback on a verified approval/activity page.
      const pagePending = /needs approval|needs review|pending approval|awaiting approval|approval needed|review needed/i.test(bodyText);
      const texts = [];
      const cardEls = [];
      for (const el of document.querySelectorAll('button, [role="button"], a, input[type="button"], input[type="submit"]')) {
        if (!__mmVisible(el) || inNav(el)) continue;
        const s = __mmLabel(el).toLowerCase();
        if (/^(review|review request|review approval|review this request|review the request)$/.test(s) || /^(always )?(allow|approve)( |$)/.test(s)) {
          cardEls.push(el);
          texts.push(__mmLabel(el));
        }
      }
      let best = [];
      let plausible = 0;
      for (const el of document.querySelectorAll('a, button, [role="button"], [role="listitem"], [role="option"], li')) {
        if (!__mmVisible(el) || inNav(el)) continue;
        const t = rowText(el);
        if (!t || t.length > 320) continue; // v1.0.88 was 160
        if (ROW_EXCLUDE.test(t)) continue;
        if (EXCLUDE.has(t.slice(0, 80))) continue;
        if (cardEls.some(c => el.contains(c))) continue;
        const badge = rowBadge(el);
        if (MARK.test(t) || (UNREAD && badge)) best.push({ el, text: t.slice(0, 80) });
        else if (t.length >= 8) plausible += 1;
      }
      // Smallest rows only (drop ancestors of another matching row).
      best = best.filter(b => !best.some(o => o !== b && b.el.contains(o.el)));
      for (const b of best) texts.push(b.text);
      return { count: texts.length, texts: texts.slice(0, 10), pagePending, plausible };
    })()`);
  } catch { return { count: 0, texts: [], pagePending: false, plausible: 0 }; }
}

// Return a tile to its original chat: bottom-nav chat button first,
// then the original URL; verify the composer is visible. Used after
// every sweep/hunt place and on any abort.
async function returnTileToOriginal(id, original, logType, lockToken) {
  const acc = ACCOUNTS.find(a => a.id === id);
  const name = acc ? acc.name : 'Muse ' + id;
  const type = logType || 'approval-sweep';
  // v1.0.28: never restore an internal/error URL; one navigation at a
  // time per account (sweep/hunt pass their lock token for this leg).
  const target = sanitizeReturnTarget(id, original, 'return-to-original');
  const ownToken = (lockToken && navLocks.get(id) === lockToken)
    ? null : acquireNavLock(id, 'return-tile');
  if (!lockToken && !ownToken) return false; // another navigation owns the tile
  if (lockToken && navLocks.get(id) !== lockToken && !ownToken) return false;
  try {
    let state = await pageState(id);
    if (isChatState(state, target)) { recoverTileView(id, 'return'); return true; }
    const deadline = Date.now() + RETURN_TIMEOUT_MS;
    const left = () => Math.max(0, deadline - Date.now());
    // Bottom-nav chat only helps from a real Muse page; from an error
    // page go straight to last-good/home.
    if (state && isGoodMuseUrl(state.href)) {
      const viaChat = await bottomNavClick(id, 'chat');
      if (viaChat.ok) {
        logEvent(type, id, `${name}: returning via bottom-nav chat button (${viaChat.mode}${viaChat.label ? ` "${viaChat.label}"` : ''})`);
        state = await waitForChatReturn(id, target, Math.min(3000, left()), 900);
        if (isChatState(state, target)) { recoverTileView(id, 'return'); return true; }
      }
    }
    if (navigateTileTo(id, target.href)) {
      state = await waitForChatReturn(id, target, Math.min(8000, left()));
      const ok = isChatState(state, target)
        || (state && isGoodMuseUrl(state.href) && state.hasComposer && !state.permissionOnly);
      logEvent(type, id, `${name}: ${ok ? 'back on original chat (composer verified)' : 'could NOT verify return to original chat'} ${urlHostPath(target.href)}`);
      recoverTileView(id, 'return');
      return ok;
    }
    recoverTileView(id, 'return');
    return false;
  } finally {
    releaseNavLock(id, ownToken);
  }
}
// v1.0.28: sweep/hunt starting on an error/internal page (or unknown
// state) recovers to last-good/home once and aborts that cycle — it
// must never capture chrome-error:// as the "original chat" and then
// restore it every cycle with a 60s timeout (Hermes Muse 1).
async function recoverTileFromBadPage(id, state, where) {
  const href = state && state.href;
  logEvent('return-to-chat', id,
    `Muse ${id} ${where} found tile on ${href ? String(href).slice(0, 80) : 'unknown page'}`
    + ` — recovering to ${urlHostPath(lastGoodOrHome(id))}, aborting this cycle`);
  if (!views.has(id)) return false;
  navigateTileTo(id, lastGoodOrHome(id));
  const target = { href: lastGoodOrHome(id) };
  const after = await waitForChatReturn(id, target, Math.min(8000, RETURN_TIMEOUT_MS));
  const ok = !!(after && isGoodMuseUrl(after.href));
  logEvent('return-to-chat', id,
    `Muse ${id} recovery ${ok ? `reached ${urlHostPath(after.href)}` : 'did not reach muse.ai yet (home load continues, Failed clears on load)'}`);
  recoverTileView(id, 'bad-page-recovery');
  return ok;
}

// ------------------------------------- account-wide approval hunt
// v1.0.18 (user requirement 2026-12-14): the tile may show the main
// chat while an approval is pending in a SIDE chat (or vice versa) —
// the card never enters the tile DOM, so nothing detects it and the
// user approves manually. Evidence labels from tile-scan: "Chats
// Unread chats Open chat and side chats", "Invite, new activity", and
// the Windows toast "MD 02 needs approval".
// Conservative best-effort hunt, Always-Allow-ON accounts only:
//   - STRONG indicator label (needs approval/review, pending approval,
//     awaiting approval): hunt, cooldown 3 min.
//   - WEAK indicator ("new activity" / unread) only when the label
//     set CHANGED since the last weak hunt, cooldown 15 min — these
//     labels can be persistent UI, so never hunt them on a timer.
//   - Hunt: remember the current chat, click ONLY the chats-list
//     control, then ONLY a row whose own text carries a pending
//     marker, wait for the Review/Allow card, hand over to the normal
//     countdown flow, and return to the ORIGINAL chat afterwards
//     (huntReturnLock). No marker row / timeout: navigate back,
//     log [approval-hunt] abort. Never clicks unrelated chats/buttons.
// Caveat: real muse.ai sidebar DOM is unproven from the VM; matching
// is strict-label based and every step is logged for diagnosis.
const HUNT_STRONG_COOLDOWN_MS = Number(process.env.MUSE_MULTI_HUNT_COOLDOWN_MS) || 3 * 60 * 1000;
const HUNT_WEAK_COOLDOWN_MS = Number(process.env.MUSE_MULTI_HUNT_WEAK_COOLDOWN_MS) || 15 * 60 * 1000;
const HUNT_TIMEOUT_MS = Number(process.env.MUSE_MULTI_HUNT_TIMEOUT_MS) || 45000;
const STRONG_INDICATOR = /needs approval|needs review|pending approval|awaiting approval|approval needed|review needed/i;
const WEAK_INDICATOR = /new activity|unread/i;

function maybeStartApprovalHunt(id, labels, source) {
  if (!loggedIn || !alwaysAllow.has(id) || !views.has(id)) return false;
  const acc = ACCOUNTS.find(a => a.id === id);
  if (!acc || acc.needsAllow) return false;
  if (pendingCountdowns.has(id) || allowClickInProgress.has(id)
      || returnInProgress.has(id) || huntInProgress.has(id)
      || sweepInProgress.has(id)) return false; // v1.0.23 hunt/sweep never navigate together
  const list = (labels || []).map(l => String(l || ''));
  const strong = list.filter(l => STRONG_INDICATOR.test(l));
  const weak = list.filter(l => WEAK_INDICATOR.test(l));
  const now = Date.now();
  const last = huntLastAt[id] || { strong: 0, weak: 0 };
  let reason = null;
  if (strong.length && now - last.strong >= HUNT_STRONG_COOLDOWN_MS) {
    reason = `strong indicator "${strong[0].slice(0, 60)}" via ${source}`;
    last.strong = now;
  } else if (!strong.length && weak.length) {
    // v1.0.20 (live miss 2026-12-14): Muse 2 card sat in another chat
    // with only "Invite, new activity" visible; baseline-only weak
    // handling never hunted. Weak indicators now trigger the periodic
    // approval sweep sooner (60s cooldown) instead of waiting.
    if (!approvalSweep) return false;
    if (now - (sweepWeakLastAt[id] || 0) < SWEEP_WEAK_COOLDOWN_MS) return false;
    sweepWeakLastAt[id] = now;
    // v1.0.88 a sweep that never ran (guard/lock/typing) must not
    // consume the weak cooldown: retry in ~15s, not after 60s+.
    sweepApproval(id, `weak indicator "${weak[0].slice(0, 60)}" via ${source}`)
      .then(outcome => {
        if (outcome !== 'completed' && outcome !== 'pending') {
          sweepWeakLastAt[id] = Date.now()
            - Math.max(0, SWEEP_WEAK_COOLDOWN_MS - engineLogic.SWEEP_RETRY_MS);
        }
      }).catch(() => {});
    return true;
  } else {
    return false;
  }
  huntLastAt[id] = last;
  // v1.0.88 same for the strong hunt cooldown: a hunt that aborted
  // before checking anywhere retries in ~15s, not after 3 min.
  huntApproval(id, reason).then(outcome => {
    if (typeof outcome === 'string' && outcome.startsWith('noop')) {
      const cur = huntLastAt[id] || { strong: 0, weak: 0 };
      cur.strong = Date.now()
        - Math.max(0, HUNT_STRONG_COOLDOWN_MS - engineLogic.SWEEP_RETRY_MS);
      huntLastAt[id] = cur;
    }
  }).catch(() => {});
  return true;
}

// Click ONLY the chats/side-chats list control (strict labels, never a
// bottom-nav button — the bottom-nav chat button is the chat itself,
// not the list). Returns label.
async function huntClickChatsList(id) {
  const view = views.get(id);
  if (!view) return null;
  try {
    const result = await view.webContents.executeJavaScript(`(() => {
      ${BOTTOM_NAV_JS}
      const navEls = __mmBottomNav();
      const inNav = (el) => navEls.some(n => n === el || n.contains(el));
      const dbg = [];
      for (const el of document.querySelectorAll('button, [role="button"], a')) {
        const vals = [el.innerText, el.getAttribute('aria-label'), el.getAttribute('title')];
        const first = String(vals.find(v => v && String(v).trim()) || '').trim().slice(0, 40);
        if (/chat/i.test(first)) {
          dbg.push(first + ' vis=' + __mmVisible(el) + ' inNav=' + inNav(el));
        }
        if (!__mmVisible(el) || inNav(el)) continue;
        for (const v of vals) {
          const s = (v || '').trim().replace(/\\s+/g, ' ').toLowerCase();
          if (s === 'chats' || s === 'side chats' || s === 'all chats'
              || s.includes('open chat and side chats') || s.includes('unread chats')) {
            __mmClickEl(el);
            return s.slice(0, 60);
          }
        }
      }
      return '__none__ nav=' + navEls.length + ' dbg=' + dbg.join(';');
    })()`);
    if (typeof result === 'string' && result.startsWith('__none__')) {
      logEvent('approval-sweep', id, `chats-list finder: ${result.slice(0, 220)}`);
      return null;
    }
    return result;
  } catch (e) {
    logEvent('approval-sweep', id, `chats-list click script failed: ${(e && e.message) || e}`);
    return null;
  }
}

// Click ONLY a row/control whose own text carries a pending marker
// (opts.unread: unread side-chat rows too). Smallest matching element
// wins (the row, not the whole list). Never a bottom-nav button, never
// an Invite control, never a row already attempted this sweep.
async function huntClickPendingRow(id, opts) {
  const view = views.get(id);
  if (!view) return null;
  const unread = !!(opts && opts.unread);
  const plausible = !!(opts && opts.plausible); // v1.0.88 verified-page fallback
  const exclude = (opts && opts.exclude) || [];
  try {
    const result = await view.webContents.executeJavaScript(`(() => {
      ${BOTTOM_NAV_JS}
      const UNREAD = ${unread ? 'true' : 'false'};
      const PLAUSIBLE = ${plausible ? 'true' : 'false'};
      const EXCLUDE = new Set(${JSON.stringify(exclude)});
      const navEls = __mmBottomNav();
      const inNav = (el) => navEls.some(n => n === el || n.contains(el));
      const MARK = UNREAD
        ? /needs approval|needs review|pending approval|awaiting approval|approval needed|review needed|\bunread\b/i
        : /needs approval|needs review|pending approval|awaiting approval|approval needed|review needed|pending/i;

      const ROW_EXCLUDE = /invite|settings|preferences|sign out|log out|\bfeed\b|\bideas\b|library|profile|new chat|new message|\bsearch\b|\bmenu\b|more options|\bgrid\b|apps\b|\bback\b|\bclose\b|\bdone\b|\bcancel\b|\bdecline\b|\bdeny\b|dismiss/i;
      function rowText(el) {
        const parts = [el.innerText, el.getAttribute('aria-label'),
          el.getAttribute('title'), el.getAttribute('data-label'),
          el.getAttribute('data-title'), el.getAttribute('data-status')];
        return parts.filter(Boolean).join(' ').replace(/\\s+/g, ' ').trim();
      }
      function rowBadge(el) {
        try {
          if (el.getAttribute('data-unread') != null
              || el.getAttribute('aria-label') && /unread|new activity/i.test(el.getAttribute('aria-label'))) return true;
          return !!el.querySelector('[data-unread], [aria-label*="unread" i], [class*="badge" i], [class*="unread" i], [class*="dot" i]');
        } catch { return false; }
      }

      let best = null; let bestPlausible = null;
      const dbg = [];
      for (const el of document.querySelectorAll('a, button, [role="button"], [role="listitem"], [role="option"], li')) {
        const t = rowText(el);
        const badge = rowBadge(el);
        if (MARK.test(t) || badge) {
          dbg.push(t.slice(0, 40) + ' vis=' + __mmVisible(el) + ' inNav=' + inNav(el)
            + ' len=' + t.length + ' badge=' + badge + ' excl=' + EXCLUDE.has(t.slice(0, 80)));
        }
        if (!__mmVisible(el) || inNav(el)) continue;
        // v1.0.88 cap 320 (was 160: long task rows never matched),
        // smallest-element rule below keeps the row, not the list.
        if (!t || t.length > 320) continue;
        if (ROW_EXCLUDE.test(t)) continue;
        if (EXCLUDE.has(t.slice(0, 80))) continue;
        const marker = MARK.test(t) || (UNREAD && badge);
        if (marker) {
          if (!best || t.length < best.text.length) best = { el, text: t };
        } else if (PLAUSIBLE || (UNREAD && badge)) {
          // Plain task-title row (verified page) / badge row (chats
          // list): opening it is safe, approving still needs a card.
          if (t.length >= 8 && (!bestPlausible || t.length < bestPlausible.text.length)) {
            bestPlausible = { el, text: t };
          }
        }
      }
      const pick = best || bestPlausible;
      if (!pick) return '__none__ nav=' + navEls.length + ' dbg=' + dbg.join(';');
      __mmClickEl(pick.el);
      return pick.text.slice(0, 80);
    })()`);
    if (typeof result === 'string' && result.startsWith('__none__')) {
      logEvent('approval-sweep', id, `pending-row finder: ${result.slice(0, 220)}`);
      return null;
    }
    return result;
  } catch (e) {
    logEvent('approval-sweep', id, `pending-row click script failed: ${(e && e.message) || e}`);
    return null;
  }
}

async function huntApproval(id, reason) {
  if (huntInProgress.has(id) || sweepInProgress.has(id)) return 'noop-busy';
  const navToken = acquireNavLock(id, 'hunt');
  if (!navToken) return 'noop-lock';
  huntInProgress.add(id);
  recordEvent('approval_hunt_start', id);
  const acc = ACCOUNTS.find(a => a.id === id);
  const name = acc ? acc.name : 'Muse ' + id;
  const deadline = Date.now() + HUNT_TIMEOUT_MS;
  let original = null;
  let handedOver = false;
  try {
    const state = await pageState(id);
    if (!state || !isGoodMuseUrl(state.href)) {
      await recoverTileFromBadPage(id, state, 'hunt');
      logEvent('approval-hunt', id, `${name}: hunt aborted — tile was not on muse.ai (${reason})`);
      return 'noop-bad-page';
    }
    noteLastGoodUrl(id, state.href, 'hunt capture');
    if (state.hasReview || state.hasApprove) {
      logEvent('approval-hunt', id, `${name}: hunt skipped — approval card already in this chat (${reason})`);
      // Card is right here: dispatch it instead of just skipping.
      if (acc) acc.needsAllow = true;
      dispatchFlaggedApproval(id, 'hunt-card-here');
      handedOver = true;
      return 'card-here';
    }
    original = sanitizeReturnTarget(id,
      { href: state.href, historyLength: state.historyLength, capturedAt: Date.now() }, 'hunt capture');
    huntReturnLock[id] = original;
    chatReturnState[id] = original;
    logEvent('approval-hunt', id, `${name}: hunting pending approval in another chat (${reason}); original chat ${urlHostPath(original.href)}`);
    focusTileView(id);
    // v1.0.23: bottom-nav approval/history button first (the real Muse
    // UI control the user pointed at), verified before clicking rows;
    // chats/side-chats list is the fallback.
    let openedVia = null;
    const nav = await bottomNavClick(id, 'approval');
    if (nav.ok) {
      recordEvent('bottom_nav_sweep', id, nav.mode === 'label' ? 'hunt-label' : 'hunt-position');
      const verify = await waitApprovalPageVerify(id, 4000);
      if (verify.ok) {
        openedVia = `bottom-nav approval/history (${nav.mode}${nav.label ? ` "${nav.label}"` : ''}, verified: ${verify.markers.join(', ')})`;
      } else {
        logEvent('approval-hunt', id, `${name}: bottom-nav button did not land on an approval/history page — aborting that place, returning, then trying the chats list`);
        await returnTileToOriginal(id, original, 'approval-hunt', navToken);
      }
    } else {
      logEvent('approval-hunt', id, `${name}: no bottom-nav approval/history button (${nav.reason}; labels=[${(nav.labels || []).map(l => JSON.stringify(l)).join(',')}]) — trying the chats list`);
    }
    if (!openedVia) {
      const chatsLabel = await huntClickChatsList(id);
      if (!chatsLabel) {
        logEvent('approval-hunt', id, `${name}: hunt aborted — no bottom-nav approval button and no chats-list control found; staying on original chat`);
        return 'noop-no-control';
      }
      openedVia = `chats list via "${chatsLabel}"`;
    }
    logEvent('approval-hunt', id, `${name}: opened ${openedVia}`);
    let rowText = null;
    for (let attempt = 0; attempt < 3 && Date.now() < deadline; attempt++) {
      if (navLocks.get(id) !== navToken) return 'noop-lock-lost'; // v1.0.88 stale-expired
      await sleep(attempt === 0 ? 1500 : 2000);
      // Card may appear directly (activity panel) without a row click.
      const st = await pageState(id);
      if (st && (st.hasReview || st.hasApprove)) { rowText = '(card in panel)'; break; }
      rowText = await huntClickPendingRow(id);
      if (!rowText && st && st.pendingText) {
        // v1.0.88 page says pending but no marker row (task-title
        // row): open smallest plausible row; card still required.
        rowText = await huntClickPendingRow(id, { plausible: true });
        if (rowText) logEvent('approval-hunt', id, `${name}: no marker row, opened plausible pending row "${rowText}" (page says approval pending)`);
      }
      if (rowText) break;
    }
    if (!rowText) {
      logEvent('approval-hunt', id, `${name}: hunt found no pending-approval chat in the list — returning to original chat`);
      return 'checked-none';
    }
    logEvent('approval-hunt', id, `${name}: opened pending chat "${rowText}" — waiting for the approval card`);
    // v1.0.20: a hunt opened the right chat live but timed out waiting
    // for the card. Scroll to the bottom (cards sit at the end) and
    // re-scan labels incl. aria-labels for at least 20s.
    const found = await waitForApprovalCard(id, Math.max(deadline, Date.now() + 20000));
    if (!found) {
      logEvent('approval-hunt', id, `${name}: hunt timed out waiting for the approval card — returning to original chat`);
      return 'checked-no-card';
    }
    // Hand over to the normal flow: countdown -> approve -> return to
    // the ORIGINAL chat (huntReturnLock keeps capture from overwriting).
    logEvent('approval-hunt', id, `${name}: approval card found in another chat — auto-allow countdown started; will return to original chat after approve`);
    if (acc) acc.needsAllow = true;
    if (!pendingCountdowns.has(id)) startCountdown(id, defaultDelay(id));
    handedOver = true;
    recordEvent('approval_hunt_success', id);
    return 'handed-over';
  } catch (e) {
    logEvent('approval-hunt', id, `${name}: hunt failed (${(e && e.message) || e}) — returning to original chat`);
    return 'noop-error';
  } finally {
    huntInProgress.delete(id);
    if (!handedOver) recordEvent('approval_hunt_fail', id);
    if (!handedOver) {
      delete huntReturnLock[id];
      if (original && original.href) {
        await returnTileToOriginal(id, original, 'approval-hunt', navToken);
      }
    }
    releaseNavLock(id, navToken);
    recoverTileView(id, 'hunt'); // v1.0.29 assert only, never reattach healthy
  }
}

// --------------------------------- periodic approval sweep (backup)
// v1.0.20 (user request 2026-12-14): direct detection misses a card
// when the tile shows a different chat than the pending approval
// (Muse 2 live: only "Invite, new activity", no hunt, no allow).
// Backup plan: every interval (default 2 min, staggered per account)
// each Always-Allow-ON tile checks EVERY place in order — (1) current
// chat card, (2) bottom-nav approval/history page, (3) chats/side-chats
// list unread/needs-approval rows, (4) distinct Activity area —
// approves pending entries through the normal countdown/click-verify
// flow (max 5, 90s, repeat passes until a full pass finds zero
// pending), logging place=chat|bottom-nav|side-chats|activity found=N
// per check, and returns to the original chat (bottom-nav chat button
// or original URL, composer verified). Skips while a
// countdown/click/hunt/return runs or the user is typing in the tile.
// Weak indicators trigger a sweep sooner (60s cooldown). Settings
// toggle default ON; OFF stops sweeps, direct detection unchanged.
// Caveat: real muse.ai Activity/Approvals DOM is unproven from the
// VM; strict labels + [approval-sweep] logs show where it stops.
const SWEEP_TIMEOUT_MS = Number(process.env.MUSE_MULTI_SWEEP_TIMEOUT_MS) || 90000; // v1.0.23 full-coverage sweep
const SWEEP_WEAK_COOLDOWN_MS = Number(process.env.MUSE_MULTI_SWEEP_WEAK_COOLDOWN_MS) || 60000;
const SWEEP_MAX_APPROVALS = 5; // v1.0.23 (was 3)

function sweepIntervalMs() {
  return Number(process.env.MUSE_MULTI_SWEEP_MS) || approvalSweepMinutes * 60 * 1000;
}
function resetSweepSchedule(from = Date.now()) {
  const interval = sweepIntervalMs();
  const on = ACCOUNTS.filter(a => alwaysAllow.has(a.id)); // v1.0.64 all AA, incl. tray-hidden
  on.forEach((acc, i) => {
    // Stagger so tiles never sweep all at once. v1.0.88 first sweep
    // sooner (8s + 8s each, still 1-2 at a time via the agent cap):
    // a card already pending at startup must not wait minutes.
    sweepNextAt[acc.id] = from + Math.min(8000 + i * 8000, Math.round(interval * (i + 1) / (on.length + 1)));
    probeNextAt[acc.id] = from + 2000 + i * 3000; // direct probe even sooner
  });
  // v1.0.27 Lite: hidden ON accounts wake in rotation (see
  // wakeHiddenAccount); make the next wake due soon after a reset.
  for (const id of hiddenAlwaysAllowIds()) {
    if (!liteWakeNextAt[id] || liteWakeNextAt[id] > from + 15000) {
      liteWakeNextAt[id] = Math.min(liteWakeNextAt[id] || Infinity, from + 15000);
    }
  }
}
// v1.0.85 built-in FREE approval agent: this timer IS the agent.
// It lives inside the software (no external AI, no cost), watches
// every account continuously and finds approval cards itself —
// direct in-page detection (preload MutationObserver + 3s scan),
// the Activity/side-chats sweep below, and the hidden rotation
// wake — then approves through the normal countdown/click-verify
// flow. Always-Allow-ON accounts ONLY: approvalAgentPlan never
// returns an OFF account, and sweepApproval/wakeHiddenAccount
// re-guard ON-only themselves. OFF accounts get no check, no wake,
// no click. Dispatch is capped (max 2 concurrent) so the agent can
// never pile work onto the machine.
// v1.0.88 dispatch a flagged card promptly: start its countdown
// unless a suppression is still active. Suppression expiry is not a
// strand: the agent tick re-probes at expiry and this runs again.
// Throttled so a no-button card cannot loop countdowns back-to-back.
function dispatchFlaggedApproval(id, source) {
  const acc = ACCOUNTS.find(a => a.id === id);
  if (!acc || !alwaysAllow.has(id) || autoApprovePaused) return false;
  if (pendingCountdowns.has(id) || allowClickInProgress.has(id)) return false;
  const now = Date.now();
  const suppressed = ineffectiveSuppress[id];
  if (suppressed && now < suppressed.until) {
    probeNextAt[id] = Math.min(probeNextAt[id] || Infinity, suppressed.until + 500);
    return false;
  }
  if (suppressed) delete ineffectiveSuppress[id];
  if (now - (flaggedDispatchAt[id] || 0) < 45000) return false;
  flaggedDispatchAt[id] = now;
  acc.needsAllow = true;
  logEvent('approval-agent', id,
    `${acc.name}: flagged approval re-dispatched (${source}) — countdown started`);
  return startCountdown(id, defaultDelay(id));
}

// v1.0.88 direct main-process probe (item 3): detection no longer
// depends solely on the preload scan. Live loaded Always-Allow-ON
// tiles are probed on a short cadence, 1-2 at a time (agent cap +
// probeInFlight), each call time-boxed so a hung renderer cannot
// pile up. Card present -> handleAllow/countdown immediately.
async function probeLiveApproval(id, source) {
  if (!loggedIn || autoApprovePaused || !alwaysAllow.has(id) || !views.has(id)) return false;
  if (probeInFlight.has(id) || pendingCountdowns.has(id)
      || allowClickInProgress.has(id) || sweepInProgress.has(id)
      || huntInProgress.has(id) || returnInProgress.has(id)) return false;
  if (viewLoadState(id).status !== 'loaded') return false;
  probeInFlight.add(id);
  probeNextAt[id] = Date.now()
    + (Number(process.env.MUSE_MULTI_PROBE_MS) || engineLogic.PROBE_INTERVAL_MS);
  try {
    const timed = (promise) => Promise.race([
      promise, sleep(8000).then(() => null)]);
    const probe = await timed(probeApprovalCard(id, false));
    if (!probe) return false;
    const acc = ACCOUNTS.find(a => a.id === id);
    if (probe.present) {
      logEvent('approval-agent', id,
        `${acc ? acc.name : 'Muse ' + id}: direct probe found Allow card "${probe.label}" (${source})`);
      if (acc && acc.needsAllow) {
        // Already flagged, no countdown: re-dispatch (suppression-aware).
        if (probe.fingerprint) pendingAllowFingerprint[id] = probe.fingerprint;
        return dispatchFlaggedApproval(id, 'probe');
      }
      handleAllow(id, false, probe.fingerprint || null);
      return true;
    }
    if (probe.reviewPresent) {
      logEvent('approval-agent', id,
        `${acc ? acc.name : 'Muse ' + id}: direct probe found Review card "${probe.reviewLabel}" (${source})`);
      if (acc && acc.needsAllow) return dispatchFlaggedApproval(id, 'probe-review');
      handleAllow(id, false, null);
      return true;
    }
    return false;
  } catch { return false; } finally { probeInFlight.delete(id); }
}

function approvalAgentRows() {
  return ACCOUNTS.map(acc => ({
    id: acc.id,
    alwaysAllow: alwaysAllow.has(acc.id),
    live: views.has(acc.id),
    loaded: viewLoadState(acc.id).status === 'loaded',
    hidden: isHiddenAccount(acc.id) && !liteAwakeHidden.has(acc.id),
    busy: accountBusy(acc.id) || liteAwakeHidden.has(acc.id),
    // v1.0.88 busy ONLY because of history extraction: approval
    // preempts it instead of waiting behind repeated extractions.
    historyOnlyBusy: historyExtractIds.has(acc.id)
      && !remoteLoginIds.has(acc.id) && !pendingCountdowns.has(acc.id)
      && !allowClickInProgress.has(acc.id) && !huntInProgress.has(acc.id)
      && !sweepInProgress.has(acc.id) && !returnInProgress.has(acc.id)
      && !sendInProgress.has(acc.id) && !liteAwakeHidden.has(acc.id),
    probeDueAt: probeNextAt[acc.id] || 0,
    countdown: pendingCountdowns.has(acc.id),
    needsAllow: !!acc.needsAllow,
    dueAt: isHiddenAccount(acc.id)
      ? (liteWakeNextAt[acc.id] || 0) : (sweepNextAt[acc.id] || 0),
  }));
}
function approvalAgentStatusPayload() {
  return {
    ...engineLogic.approvalAgentStatus(approvalAgentRows(),
      { paused: autoApprovePaused, sweepEnabled: approvalSweep }),
    startedAt: approvalAgent.startedAt || null,
    lastTickAt: approvalAgent.lastTickAt || null,
    checks: approvalAgent.checks, dispatched: approvalAgent.dispatched,
    startupRampActive: startupRamp.active,
  };
}
function startApprovalAgent() { startApprovalSweepTimer(); }
function startApprovalSweepTimer() {
  if (sweepTimer || startupRamp.active) return; // v1.0.85 after ramp
  resetSweepSchedule();
  hiddenRotationNextAt = Date.now() + 15000;
  if (!approvalAgent.startedAt) {
    approvalAgent.startedAt = Date.now();
    const st = approvalAgentStatusPayload();
    logEvent('approval-agent', null,
      `built-in approval agent ON (free, inside this app, no external AI): `
      + `watching ${st.watching} Always-Allow-ON account(s), `
      + `${st.offNeverChecked} OFF account(s) never checked/woken/clicked`);
  }
  const tick = () => {
    if (!loggedIn || startupRamp.active) return;
    const now = Date.now();
    approvalAgent.lastTickAt = now;
    approvalAgent.checks += 1;
    // v1.0.88 expire leaked nav locks + suppression-expiry re-probe:
    // a still-pending card whose 10-min ineffective suppression (or
    // 30s same-request window) expired gets probed/dispatched again
    // automatically, never stranded.
    for (const acc of ACCOUNTS) {
      if (!alwaysAllow.has(acc.id)) continue;
      expireStaleNavLock(acc.id, now);
      const suppressed = ineffectiveSuppress[acc.id];
      if (suppressed && now >= suppressed.until) {
        delete ineffectiveSuppress[acc.id];
        probeNextAt[acc.id] = now;
        flaggedDispatchAt[acc.id] = 0; flaggedAttemptAt[acc.id] = 0;
        logEvent('approval-agent', acc.id,
          `${acc.name}: click-ineffective suppression expired — re-probing the still-pending card now`);
      }
    }
    // Seed first due times: probe soon, first sweep shortly after
    // (v1.0.88, was a full interval — pending-at-startup waited).
    for (const acc of ACCOUNTS) {
      if (alwaysAllow.has(acc.id) && views.has(acc.id)
          && !isHiddenAccount(acc.id) && !sweepNextAt[acc.id]) {
        sweepNextAt[acc.id] = now + 15000;
        if (!probeNextAt[acc.id]) probeNextAt[acc.id] = now + 2000;
      }
    }
    // every LIVE Always-Allow view sweeps on schedule via the agent plan
    const running = sweepInProgress.size + huntInProgress.size
      + probeInFlight.size
      + [...liteAwakeHidden].filter(id => views.has(id)).length;
    const plan = engineLogic.approvalAgentPlan(approvalAgentRows(), {
      now, paused: autoApprovePaused, sweepEnabled: approvalSweep,
      maxConcurrent: 2, runningCount: running,
    });
    for (const step of plan) {
      approvalAgent.dispatched += 1;
      logEvent('approval-agent', step.id,
        `agent found work: ${step.action} for Muse ${step.id} (Always Allow ON)`);
      if (step.action === 'wake-hidden') {
        // Rotation wake: load + direct detection + sweep + history
        // read, then sleep. ensureHidden re-checks slots/dues/ON.
        ensureHiddenAlwaysAllowViews('approval-agent');
      } else if (step.action === 'probe-live') {
        probeLiveApproval(step.id, 'agent-probe');
      } else if (step.action === 'approve-flagged') {
        // v1.0.88 flagged card, no countdown: probe first (card in
        // this tile -> countdown now); no card here -> sweep places.
        // Throttled by last countdown dispatch so an unapprovable
        // card retries every ~45s, never in a back-to-back loop.
        if (now - (flaggedAttemptAt[step.id] || 0) < 45000) continue;
        flaggedAttemptAt[step.id] = now;
        sweepNextAt[step.id] = now
          + engineLogic.sweepRetryDelayMs('pending', sweepIntervalMs());
        probeLiveApproval(step.id, 'agent-flagged').then(found => {
          if (!found && !pendingCountdowns.has(step.id)) {
            return sweepApproval(step.id, 'approval-agent-flagged')
              .then(outcome => {
                if (outcome === 'completed') {
                  // Full sweep + probe found no card anywhere: the
                  // flag is stale, clear it instead of looping.
                  const acc = ACCOUNTS.find(a => a.id === step.id);
                  if (acc && acc.needsAllow && !pendingCountdowns.has(step.id)) {
                    acc.needsAllow = false;
                    queue = queue.filter(q => q.id !== step.id);
                    logEvent('approval-agent', step.id,
                      `${acc.name}: flagged approval not found by probe or full sweep — stale flag cleared, periodic checks continue`);
                    pushState();
                  }
                }
              });
          }
          return null;
        }).catch(() => {});
      } else {
        // v1.0.88 provisional retry due BEFORE the sweep, never a
        // full interval: only a completed sweep earns that (the
        // sweep's finally sets the real next due from its outcome).
        sweepNextAt[step.id] = now
          + engineLogic.sweepRetryDelayMs('skipped', sweepIntervalMs());
        sweepApproval(step.id, 'periodic');
      }
    }
    // Rotation also runs when the plan is empty but a hidden ON
    // account became due between ticks (dues move as wakes finish).
    if (!plan.some(x => x.action === 'wake-hidden')) {
      ensureHiddenAlwaysAllowViews('approval-agent');
    }
  };
  sweepTimer = setInterval(tick, Math.max(250, Math.min(5000, sweepIntervalMs() / 4)));
  if (sweepTimer.unref) sweepTimer.unref();
}

// Scroll the tile to the bottom and re-scan for a Review/Allow card
// (labels incl. aria-labels via pageState + tile-scan labels).
async function waitForApprovalCard(id, deadline) {
  let lastScroll = 0;
  while (Date.now() < deadline) {
    const st = await pageState(id);
    if (st && (st.hasReview || st.hasApprove)) return true;
    if (Date.now() - lastScroll > 2000) {
      lastScroll = Date.now();
      const view = views.get(id);
      if (view) {
        try {
          await view.webContents.executeJavaScript(`(() => {
            window.scrollTo(0, document.body ? document.body.scrollHeight : 0);
            for (const el of document.querySelectorAll('*')) {
              if (el.scrollHeight > el.clientHeight + 200) el.scrollTop = el.scrollHeight;
            }
            return true;
          })()`);
        } catch {}
      }
      const scan = await scanTileLabels(id);
      const labels = (scan && scan.labels) || [];
      if (labels.some(l => /^(review|review request|review approval|allow|allow once|approve|approve request|always allow)$/i.test(String(l).trim()))) return true; // v1.0.88 variants
    }
    await sleep(500);
  }
  return false;
}

// Click ONLY a distinct Activity/Approvals control OUTSIDE the bottom
// nav (strict labels). If the only Activity/History control is the
// bottom-nav button, that place was already checked as bottom-nav and
// this returns null. "Invite, new activity" is excluded, as are
// chat/unread/settings/grid/ideas controls.
async function sweepClickActivity(id) {
  const view = views.get(id);
  if (!view) return null;
  try {
    return await view.webContents.executeJavaScript(`(() => {
      ${BOTTOM_NAV_JS}
      const navEls = __mmBottomNav();
      const inNav = (el) => navEls.some(n => n === el || n.contains(el));
      let best = null;
      for (const el of document.querySelectorAll('button, [role="button"], a, [role="tab"]')) {
        if (!__mmVisible(el) || inNav(el)) continue;
        const vals = [el.getAttribute('aria-label'), el.innerText, el.getAttribute('title')];
        for (const v of vals) {
          const s = (v || '').trim().replace(/\s+/g, ' ').toLowerCase();
          if (!s || s.length > 60) continue;
          if (/invite|unread|open chat|new message|new chat|settings|preferences|grid|ideas|menu/.test(s)) continue;
          let score = 0;
          if (/^(activity|approvals|approval|review|pending approvals|approval requests|history)$/.test(s)) score = 3;
          else if (/\bapprovals?\b/.test(s)) score = 2;
          else if (/\bactivity\b/.test(s)) score = 1;
          if (score && (!best || score > best.score)) best = { el, label: s, score };
        }
      }
      if (!best) return null;
      __mmClickEl(best.el);
      return best.label.slice(0, 60);
    })()`);
  } catch { return null; }
}

// Wait until countdown + click + return-to-chat settle, or plainly fail
// (no-button verdict / click-ineffective keeps the flag). Returns
// 'approved' | 'failed' | 'timeout'.
async function waitApproveSettled(id, timeoutMs, approvedBefore) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const acc = ACCOUNTS.find(a => a.id === id);
    const busy = pendingCountdowns.has(id) || allowClickInProgress.has(id)
      || returnInProgress.has(id);
    if (!busy && (lastApprovedAt[id] || 0) > approvedBefore && !(acc && acc.needsAllow)) {
      return 'approved';
    }
    if (!busy && noButton[id]) return 'failed';
    if (!busy && !(acc && acc.needsAllow) && (lastApprovedAt[id] || 0) > approvedBefore) {
      return 'approved';
    }
    await sleep(400);
  }
  return (lastApprovedAt[id] || 0) > approvedBefore ? 'approved' : 'timeout';
}

async function sweepApproval(id, reason) {
  // v1.0.88 outcome contract: 'completed' | 'pending' | 'skipped-*' |
  // 'abort'. Only a completed full pass earns the full interval; a
  // sweep that never ran retries in ~15s (sweepRetryDelayMs) instead
  // of silently deferring a whole 2-5 min interval every time.
  const skipped = (why) => {
    if (alwaysAllow.has(id) && approvalSweep && !autoApprovePaused) {
      const retryAt = Date.now()
        + engineLogic.sweepRetryDelayMs('skipped', sweepIntervalMs());
      if (!sweepNextAt[id] || sweepNextAt[id] > retryAt) sweepNextAt[id] = retryAt;
    }
    return `skipped-${why}`;
  };
  if (!loggedIn || autoApprovePaused || !approvalSweep || !alwaysAllow.has(id) || !views.has(id)) return skipped('off');
  expireStaleNavLock(id);
  if (sweepInProgress.has(id) || huntInProgress.has(id)) return skipped('busy');
  const acc = ACCOUNTS.find(a => a.id === id);
  if (!acc || pendingCountdowns.has(id)
      || allowClickInProgress.has(id) || returnInProgress.has(id)) return skipped('busy');
  const navToken = acquireNavLock(id, 'sweep');
  if (!navToken) return skipped('lock');
  // A card already flagged in this chat with no countdown running is
  // exactly what place=chat approves; a running countdown is left alone
  // (guard above). needsAllow alone no longer skips the sweep.
  sweepInProgress.add(id);
  const name = acc.name;
  const hiddenAccount = isHiddenAccount(id);
  if (hiddenAccount) {
    recordEvent('hidden_account_check', id, reason.startsWith('weak') ? 'weak-indicator' : 'rotation');
    logEvent('hidden-account', id, `check ${name}: hidden Always-Allow account sweep (${reason}); shown layout untouched`);
  }
  const deadline = Date.now() + SWEEP_TIMEOUT_MS;
  let original = null;
  let approved = 0;
  let outcome = 'none'; // none | approved | abort
  let sweepCompleted = false; // v1.0.88 full pass finished (zero or all attempted)
  let pendingLeft = false; // ran, but an approval stayed unapproved
  let stopSweep = false;
  const attempted = new Set(); // signatures tried this sweep (retry next sweep, never suppressed)
  const placeFoundTotal = { chat: 0, 'bottom-nav': 0, 'side-chats': 0, activity: 0 };
  let bottomNavCounted = false;
  const timeLeft = () => deadline - Date.now();
  const canContinue = () => !stopSweep && approved < SWEEP_MAX_APPROVALS && timeLeft() > 1500
    && navLocks.get(id) === navToken; // v1.0.88 stop if lock stale-expired
  async function typingOrBusy(place) {
    const st = await pageState(id);
    if (st && st.typing) {
      logEvent('approval-sweep', id, `${name}: sweep stopped at place=${place} — user is typing in this tile; leaving the tile as-is`);
      stopSweep = true;
      outcome = approved ? 'approved' : 'abort';
      return true;
    }
    return false;
  }
  // Approve the card now visible through the normal delay/countdown/
  // click-verify flow. A found pending is never left unapproved unless
  // click verification fails — then it is logged plainly, marked
  // attempted for THIS sweep only, and retried next sweep.
  async function approveVisibleCard(place, signature) {
    const approvedBefore = lastApprovedAt[id] || 0;
    logEvent('approval-sweep', id, `${name}: place=${place} approval card found — auto-allow countdown started`);
    acc.needsAllow = true;
    delete noButton[id]; // stale verdict must not fail this attempt
    if (!pendingCountdowns.has(id)) startCountdown(id, defaultDelay(id));
    const waitMs = Math.max(5000, Math.min(timeLeft(), (defaultDelay(id) + 35) * 1000));
    const result = await waitApproveSettled(id, waitMs, approvedBefore);
    if (result === 'approved') {
      approved += 1;
      recordEvent('approval_sweep_approved', id, `approved ${approved}`);
      logEvent('approval-sweep', id, `${name}: place=${place} approved (${approved} this sweep)`);
      huntReturnLock[id] = original;
      chatReturnState[id] = original;
      return true;
    }
    attempted.add(signature);
    pendingLeft = true;
    logEvent('approval-sweep', id,
      `${name}: place=${place} pending approval could NOT be approved (${result === 'failed' ? 'click verification failed / no Allow button' : 'approve did not settle in time'}) — left pending, will retry next sweep (not suppressed)`);
    return false;
  }
  async function backToOriginal(place) {
    if (stopSweep) return false;
    const ok = await returnTileToOriginal(id, original, 'approval-sweep', navToken);
    if (!ok) {
      logEvent('approval-sweep', id, `${name}: sweep aborted after place=${place} — could not verify return to original chat`);
      stopSweep = true;
      outcome = approved ? 'approved' : 'abort';
    }
    return ok;
  }
  // Places 2 and 4 share the shape: open page, verify markers, approve
  // pending entries one by one (reopening after each approve/return).
  async function checkApprovalPagePlace(place, opener) {
    let firstFound = 0;
    let logged = false;
    while (canContinue()) {
      if (await typingOrBusy(place)) break;
      const opened = await opener();
      if (!opened || !opened.ok) {
        if (!logged) {
          logEvent('approval-sweep', id, `${name}: place=${place} found=0 (${(opened && opened.reason) || 'not found'})`);
          logged = true;
        }
        break;
      }
      const verify = await waitApprovalPageVerify(id, Math.min(5000, Math.max(1000, timeLeft())));
      if (!verify.ok) {
        logEvent('approval-sweep', id,
          `${name}: place=${place} aborted — page did not verify as approval/history/activity (wrong page); clicking nothing there, returning to chat`);
        if (!logged) {
          logEvent('approval-sweep', id, `${name}: place=${place} found=0 (verification failed)`);
          logged = true;
        }
        await backToOriginal(place);
        break;
      }
      await sleep(600);
      const st = await pageState(id);
      const cardHere = !!(st && (st.hasReview || st.hasApprove));
      const counted = await countPendingEntries(id, { exclude: [...attempted] });
      const found = Math.max(counted.count, cardHere ? 1 : 0);
      logEvent('approval-sweep', id, `${name}: place=${place} found=${found} (opened ${opened.via}, verified: ${verify.markers.join(', ')}; entries: ${(counted.texts || []).join(' | ') || 'none'})`);
      if (!logged) { firstFound = found; logged = true; placeFoundTotal[place] += found; }
      if (!found && counted.pagePending) {
        // v1.0.88 VERIFIED approval/activity page says an approval is
        // pending but no row carries a marker word (task-title row,
        // or row text had no marker): open the smallest plausible
        // row, then REQUIRE a real card before approving anything.
        const rowText = await huntClickPendingRow(id,
          { plausible: true, exclude: [...attempted] });
        if (!rowText) { await backToOriginal(place); break; }
        logEvent('approval-sweep', id, `${name}: place=${place} page says approval pending, no marker row — opened plausible row "${rowText}", requiring a card before approving`);
        const cardFound = await waitForApprovalCard(id, Math.min(deadline, Date.now() + 12000));
        if (!cardFound) {
          attempted.add(rowText);
          pendingLeft = true;
          logEvent('approval-sweep', id, `${name}: place=${place} plausible row "${rowText}" had no approval card — checked, trying next row`);
          if (!await backToOriginal(place)) break;
          continue;
        }
        if (!logged) { /* firstFound already counted */ }
        firstFound = Math.max(firstFound, 1);
        await approveVisibleCard(place, rowText);
        if (!await backToOriginal(place)) break;
        continue;
      }
      if (!found) { await backToOriginal(place); break; }
      if (cardHere) {
        const sig = `${place}:card:${normalizeUrl(st.href)}`;
        if (attempted.has(sig)) { await backToOriginal(place); break; }
        await approveVisibleCard(place, sig);
        if (!await backToOriginal(place)) break;
        continue;
      }
      let rowText = null;
      for (let attempt = 0; attempt < 3 && !rowText; attempt++) {
        if (attempt) await sleep(700);
        rowText = await huntClickPendingRow(id, { exclude: [...attempted] });
      }
      if (!rowText && counted.pagePending) {
        rowText = await huntClickPendingRow(id,
          { plausible: true, exclude: [...attempted] });
        if (rowText) logEvent('approval-sweep', id, `${name}: place=${place} marker row not clickable, opened plausible row "${rowText}"`);
      }
      if (!rowText) {
        pendingLeft = true;
        const btns = await listVisibleButtons(id).catch(() => []);
        logEvent('approval-sweep', id, `${name}: place=${place} pending entry counted but no clickable row — left pending, will retry next sweep; visible controls: ${(btns || []).join(' | ')}`);
        await backToOriginal(place);
        break;
      }
      logEvent('approval-sweep', id, `${name}: place=${place} opened pending entry "${rowText}" — waiting for the approval card`);
      const cardFound = await waitForApprovalCard(id, Math.min(deadline, Date.now() + 15000));
      if (!cardFound) {
        attempted.add(rowText);
        pendingLeft = true;
        logEvent('approval-sweep', id, `${name}: place=${place} entry "${rowText}" opened but no approval card appeared — left pending, will retry next sweep`);
        if (!await backToOriginal(place)) break;
        continue;
      }
      await approveVisibleCard(place, rowText);
      if (!await backToOriginal(place)) break;
    }
    return firstFound;
  }
  try {
    const state = await pageState(id);
    if (!state || !isGoodMuseUrl(state.href)) {
      await recoverTileFromBadPage(id, state, 'sweep');
      logEvent('approval-sweep', id, `${name}: sweep aborted — tile was not on muse.ai (${reason}); recovered to last-good/home, no error-page restore`);
      outcome = 'abort';
      return 'abort';
    }
    noteLastGoodUrl(id, state.href, 'sweep capture');
    if (state.typing) {
      logEvent('approval-sweep', id, `${name}: sweep skipped — user is typing in this tile (${reason})`);
      outcome = 'abort';
      return 'abort';
    }
    recordEvent('approval_sweep_start', id, reason.startsWith('weak') ? 'weak-indicator' : 'periodic');
    original = sanitizeReturnTarget(id,
      { href: state.href, historyLength: state.historyLength, capturedAt: Date.now() }, 'sweep capture');
    huntReturnLock[id] = original;
    chatReturnState[id] = original;
    logEvent('approval-sweep', id,
      `${name}: sweep start (${reason}); checking chat, bottom-nav, side-chats, activity; max ${SWEEP_MAX_APPROVALS} approvals, ${Math.round(SWEEP_TIMEOUT_MS / 1000)}s; original chat ${urlHostPath(original.href)}`);
    focusTileView(id);
    // Repeat passes until a full pass finds zero pending, or the
    // approval cap / timeout is hit.
    for (let pass = 1; pass <= 4 && canContinue(); pass++) {
      let passFound = 0;
      // (1) Current tile chat card.
      if (canContinue() && !await typingOrBusy('chat')) {
        const st = await pageState(id);
        const cardHere = !!(st && (st.hasReview || st.hasApprove));
        const sig = `chat:card:${normalizeUrl(original.href)}`;
        const found = cardHere && !attempted.has(sig) ? 1 : 0;
        logEvent('approval-sweep', id, `${name}: place=chat found=${found} (pass ${pass})`);
        placeFoundTotal.chat += found;
        passFound += found;
        if (found) {
          await approveVisibleCard('chat', sig);
          if (!await backToOriginal('chat')) break;
        }
      }
      // (2) Bottom-nav approval/history page.
      if (canContinue()) {
        passFound += await checkApprovalPagePlace('bottom-nav', async () => {
          const nav = await bottomNavClick(id, 'approval');
          if (!bottomNavCounted) {
            bottomNavCounted = true;
            recordEvent('bottom_nav_sweep', id,
              nav.ok ? (nav.mode === 'label' ? 'label' : 'position-fallback') : 'none');
          }
          if (!nav.ok) {
            // Real nav has no approval button: try More menu.
            const more = await openMoreMenuApproval(id);
            if (more.ok) return more;
            return { ok: false, reason: `no bottom-nav approval/history button (${nav.reason}; labels=[${(nav.labels || []).map(l => JSON.stringify(l)).join(',')}]); ${more.reason}` };
          }
          return { ok: true, via: `bottom-nav (${nav.mode}${nav.label ? ` "${nav.label}"` : ''})` };
        });
      }
      // (3) Chats / side-chats list: unread or needs-approval rows.
      if (canContinue()) {
        let firstFound = 0;
        let logged = false;
        while (canContinue()) {
          if (await typingOrBusy('side-chats')) break;
          let chatsLabel = null;
          for (let attempt = 0; attempt < 3 && !chatsLabel; attempt++) {
            if (attempt) await sleep(700);
            chatsLabel = await huntClickChatsList(id);
          }
          if (!chatsLabel) {
            if (!logged) {
              logEvent('approval-sweep', id, `${name}: place=side-chats found=0 (no chats/side-chats list control)`);
              logged = true;
            }
            break;
          }
          await sleep(900);
          const counted = await countPendingEntries(id, { unread: true, exclude: [...attempted] });
          logEvent('approval-sweep', id, `${name}: place=side-chats found=${counted.count} (opened chats list via "${chatsLabel}")`);
          if (!logged) { firstFound = counted.count; logged = true; placeFoundTotal['side-chats'] += counted.count; }
          if (!counted.count) { await backToOriginal('side-chats'); break; }
          const rowText = await huntClickPendingRow(id, { unread: true, exclude: [...attempted] });
          if (!rowText) {
            pendingLeft = true;
            logEvent('approval-sweep', id, `${name}: place=side-chats unread/pending row counted but not clickable — left pending, will retry next sweep`);
            await backToOriginal('side-chats');
            break;
          }
          logEvent('approval-sweep', id, `${name}: place=side-chats opened "${rowText}" — waiting for the approval card`);
          const cardFound = await waitForApprovalCard(id, Math.min(deadline, Date.now() + 12000));
          if (!cardFound) {
            attempted.add(rowText);
            pendingLeft = true;
            logEvent('approval-sweep', id, `${name}: place=side-chats "${rowText}" had no approval card — checked, moving on (retried next sweep if still marked)`);
            if (!await backToOriginal('side-chats')) break;
            continue;
          }
          await approveVisibleCard('side-chats', rowText);
          if (!await backToOriginal('side-chats')) break;
        }
        passFound += firstFound;
      }
      // (4) Activity area, only if distinct from the bottom-nav page.
      if (canContinue()) {
        passFound += await checkApprovalPagePlace('activity', async () => {
          const label = await sweepClickActivity(id);
          if (label) return { ok: true, via: `activity control "${label}"` };
          // Real nav: check Goals page for pending approvals.
          const goals = await openGoalsPage(id);
          if (goals.ok) return goals;
          return { ok: false, reason: `no distinct Activity control; ${goals.reason}` };
        });
      }
      logEvent('approval-sweep', id,
        `${name}: sweep pass ${pass} complete — found ${passFound}, approved ${approved} so far`);
      if (stopSweep) break;
      if (passFound === 0) { sweepCompleted = true; break; } // full pass, zero pending anywhere
      if (approved >= SWEEP_MAX_APPROVALS) {
        pendingLeft = true;
        logEvent('approval-sweep', id, `${name}: sweep reached max ${SWEEP_MAX_APPROVALS} approvals — any remaining pending retries next sweep`);
        break;
      }
      if (timeLeft() <= 1500) {
        pendingLeft = true;
        logEvent('approval-sweep', id, `${name}: sweep timeout (${Math.round(SWEEP_TIMEOUT_MS / 1000)}s) — any remaining pending retries next sweep`);
        break;
      }
    }
    if (approved) outcome = 'approved';
    else if (!stopSweep) outcome = 'none';
    logEvent('approval-sweep', id,
      `${name}: sweep ${outcome} — ${approved} approved (${reason}); places found chat=${placeFoundTotal.chat} bottom-nav=${placeFoundTotal['bottom-nav']} side-chats=${placeFoundTotal['side-chats']} activity=${placeFoundTotal.activity}`);
    return sweepCompleted && !pendingLeft ? 'completed'
      : pendingLeft ? 'pending' : 'abort';
  } catch (e) {
    outcome = approved ? 'approved' : 'abort';
    logEvent('approval-sweep', id, `${name}: sweep failed (${(e && e.message) || e}) — returning to original chat`);
    return 'abort';
  } finally {
    sweepInProgress.delete(id);
    // Weak-trigger cooldown runs from sweep END, so a persistent
    // "new activity" label cannot re-sweep back-to-back. A sweep that
    // did not complete does not consume it (maybeStart resets it).
    if (reason.startsWith('weak') && (sweepCompleted || pendingLeft)) {
      sweepWeakLastAt[id] = Date.now();
    }
    // v1.0.88 only a completed pass earns the full interval.
    sweepNextAt[id] = Date.now() + engineLogic.sweepRetryDelayMs(
      sweepCompleted && !pendingLeft ? 'completed'
        : pendingLeft ? 'pending' : 'abort', sweepIntervalMs());
    if (outcome === 'none') recordEvent('approval_sweep_none', id);
    if (outcome === 'abort') recordEvent('approval_sweep_abort', id);
    delete huntReturnLock[id];
    if (original && original.href && !stopSweep) {
      await returnTileToOriginal(id, original, 'approval-sweep', navToken);
    }
    releaseNavLock(id, navToken);
    if (hiddenAccount) {
      if (approved) recordEvent('hidden_account_approved', id, `approved ${approved}`);
      logEvent('hidden-account', id, `approved ${name}: ${approved} approval(s) in background; account sleeps again after its Lite wake check`);
      layoutViews({ push: false }); // re-park offscreen, shown tiles untouched
    } else {
      recoverTileView(id, 'sweep'); // v1.0.29 assert only, never reattach healthy
    }
    pushState();
  }
}

// ------------------------------------------- diagnostics log auto-upload
// v1.0.16 (user request 2026-12-14): the sanitized log tail uploads
// itself to Firestore diagnostics/{uid} (single doc, overwritten) so
// the assistant can read it without the user relaying lines. Triggers:
// after login, hourly, on quit (best effort), and ~30s after an
// [allow-detected]/[auto-allowed]/install-failed/update-error line.
// Debounced, max ~1 write per 5 min (quit excepted), change-only
// (unchanged tail hash = no write). Spark free: a handful of writes a
// day. Local-only mode never uploads. Settings toggle, default ON.
const DIAG_MIN_INTERVAL_MS = Number(process.env.MUSE_MULTI_DIAG_MIN_INTERVAL_MS) || 5 * 60 * 1000; // test hook
const DIAG_DEBOUNCE_MS = Number(process.env.MUSE_MULTI_DIAG_DEBOUNCE_MS) || 30000; // test hook
const DIAG_HOURLY_MS = Number(process.env.MUSE_MULTI_DIAG_HOURLY_MS) || 60 * 60 * 1000; // test hook

function diagnosticsSecrets() {
  const secrets = [companionToken];
  if (firebaseSession) {
    secrets.push(firebaseSession.idToken, firebaseSession.refreshToken);
  }
  return secrets.filter(Boolean);
}

function readLogTailLines() {
  try {
    const text = fs.readFileSync(logFilePath(), 'utf8');
    return text.split('\n').filter(Boolean).slice(-diagLog.MAX_LINES);
  } catch {
    return recentLogLines.slice(-diagLog.MAX_LINES);
  }
}


// v1.0.23 RAM per tile (user asked if the app became heavy — answer with
// data, not a guess): Electron process metrics mapped to tile views by
// OS pid. Sanitized numbers + account labels only; no URLs/emails/text.
// Hidden OFF accounts have no view and no entry; hidden ON accounts show
// as hidden/offscreen. Collected on app-entered, hourly, and when the
// diagnostics doc is built (throttled), never on a fast poll.
let lastRamMetrics = null;
let lastRamAt = 0;
function collectRamMetrics(reason) {
  try {
    const metrics = app.getAppMetrics();
    const byPid = new Map(metrics.map(m => [m.pid, m]));
    const mb = (kb) => Math.round((Number(kb) || 0) / 1024);
    const shown = new Set(visibleIds());
    const tiles = [];
    for (const acc of ACCOUNTS) {
      const v = views.get(acc.id);
      if (!v) continue;
      let pid = null;
      try { pid = v.webContents.getOSProcessId(); } catch {}
      const m = pid ? byPid.get(pid) : null;
      tiles.push({
        id: acc.id,
        tier: tierOf(acc.id),
        label: `Muse ${acc.id}`,
        state: shown.has(acc.id) ? 'shown' : (liteAwakeHidden.has(acc.id) ? 'hidden' : 'parked'),
        ramMB: m && m.memory ? mb(m.memory.workingSetSize) : null,
        cpu: m && m.cpu ? Math.round(m.cpu.percentCPUUsage * 10) / 10 : null,
      });
    }
    let shellMB = null;
    try {
      const sm = byPid.get(win.webContents.getOSProcessId());
      if (sm && sm.memory) shellMB = mb(sm.memory.workingSetSize);
    } catch {}
    const totalMB = metrics.reduce((n, m) => n + (m.memory ? mb(m.memory.workingSetSize) : 0), 0);
    const lite = liteStats(); // v1.0.27 per-view + Lite model counts
    lastRamMetrics = { at: new Date().toISOString(), shellMB, totalMB, tiles, lite };
    lastRamAt = Date.now();
    const parts = tiles.map(t => `${t.label} [${t.tier}] ${t.state} ${t.ramMB == null ? '?' : t.ramMB}MB`);
    const tc = tierCounts();
    logEvent('ram', null,
      `${reason || 'check'}: shell ${shellMB == null ? '?' : shellMB}MB, total ${totalMB}MB, ${tiles.length} live view(s) [${parts.join(', ')}]; `
      + `lite saved=${lite.saved} shown=${lite.shown}/${lite.maxShown} live=${lite.live}/${lite.maxLive} hiddenAwake=${lite.hiddenAwake} sleeping=${lite.sleeping} `
      + `tiers auto=${tc.auto}(live ${tc.liveByTier.auto}) active=${tc.active}(live ${tc.liveByTier.active}) low=${tc.low}(live ${tc.liveByTier.low}, sync ${lowTierHours}h)`);
    return lastRamMetrics;
  } catch (e) {
    logEvent('ram', null, `metrics failed: ${(e && e.message) || e}`);
    return lastRamMetrics;
  }
}

function buildCurrentDiagnosticsDoc() {
  let eventSummaryToday = null;
  try {
    const today = eventCounts.recentDays(eventStore, app.getVersion(), 1)[0];
    eventSummaryToday = today || null;
  } catch {}
  return diagLog.buildDiagnosticsDoc({
    version: app.getVersion(),
    uiVersion: currentUiVersion(),
    platform: process.platform,
    lines: readLogTailLines(),
    eventSummaryToday,
    ram: (Date.now() - lastRamAt > 60000 ? collectRamMetrics('diagnostics') : lastRamMetrics),
    // v1.0.28: shown-tile native-view state (bounds/visible/attached/
    // crashed/URL host+path only) so placeholder tiles are diagnosable.
    tileViews: visibleIds().map(id => tileViewState(id)),
    recentEvents: eventCounts.recentEventLog(eventStore, 200),
    secrets: diagnosticsSecrets(),
  });
}

function diagnosticsDocHash(doc) {
  // v1.0.19: counters flush into the diagnostics doc on the existing
  // triggers, so the change hash covers the event summary too — except
  // the diagnostics/event-summary upload counters themselves, whose
  // increments must not make every later trigger re-upload forever.
  try {
    const summary = JSON.parse(JSON.stringify(doc.eventSummaryToday || null));
    if (summary && summary.counts) {
      delete summary.counts.diagnostics_upload_success;
      delete summary.counts.diagnostics_upload_fail;
      delete summary.counts.event_summary_upload;
    }
    const recent = (doc.recentEvents || []).filter((e) => ![
      'diagnostics_upload_success', 'diagnostics_upload_fail', 'event_summary_upload',
    ].includes(e.type));
    return diagLog.tailHash(doc.version, doc.lines, { summary, recentEvents: recent });
  } catch {
    return diagLog.tailHash(doc.version, doc.lines);
  }
}
function diagnosticsTailChanged() {
  try {
    return diagnosticsDocHash(buildCurrentDiagnosticsDoc()) !== diagLastHash;
  } catch { return false; }
}

function diagStatePath() { return path.join(app.getPath('userData'), 'muse-multi-diagnostics-state.json'); }
// v1.0.46: capture the one-shot just-installed marker at startup,
// before the login gate decides anything. Existing local login +
// last entered version != current (null included: legacy/no-config
// copies never recorded it) = this version was just installed over
// the old one. An installer-dropped userData/just-installed.json
// {version} naming the current version also counts. Persisted
// locally at once; cleared on first successful entry (enterApp).
function noteStartupVersion() {
  try {
    // v1.0.77: just-installed.json is CONSUMED on first read —
    // deleted immediately whether valid, stale or malformed, so it
    // can never grant entry on a later launch. Expiry 72h from its
    // stamp (or file mtime for legacy markers without one).
    let markerVersion = null;
    let markerAt = null;
    const markerPath = path.join(app.getPath('userData'), 'just-installed.json');
    try {
      const rawText = fs.readFileSync(markerPath, 'utf8');
      try { markerAt = fs.statSync(markerPath).mtimeMs; } catch {}
      const raw = JSON.parse(rawText);
      markerVersion = raw && raw.version ? String(raw.version) : null;
      const stamp = Date.parse(raw && (raw.at || raw.createdAt || '')) || Number(raw && raw.atMs) || 0;
      if (stamp) markerAt = stamp;
    } catch {}
    try { fs.rmSync(markerPath, { force: true }); } catch {}
    // Expired persisted marker (72h) is cleared, never honoured.
    if (diagState.justInstalledVersion
        && !authEntry.markerFresh(diagState.justInstalledAt, Date.now())) {
      logEvent('auth-entry', null,
        `just-installed marker for v${diagState.justInstalledVersion} expired (>72h) — cleared, password required`);
      diagState.justInstalledVersion = null;
      diagState.justInstalledAt = null;
      persistDiagState();
    }
    const justInstalled = authEntry.decideJustInstalled({
      lastSeenVersion: diagState.lastSeenVersion,
      currentVersion: app.getVersion(),
      loginRecord, markerVersion, markerAt, now: Date.now(),
    });
    if (justInstalled && diagState.justInstalledVersion !== app.getVersion()) {
      diagState.justInstalledVersion = app.getVersion();
      diagState.justInstalledAt = Date.now();
      persistDiagState();
      logEvent('auth-entry', null,
        `just-installed marker set for v${app.getVersion()} `
        + `(last entered version ${diagState.lastSeenVersion || 'never recorded'}; `
        + 'Cancel on the login gate enters with the existing local login; expires in 72h)');
    } else if (!justInstalled && diagState.justInstalledVersion
      && diagState.justInstalledVersion !== app.getVersion()) {
      diagState.justInstalledVersion = null; // stale marker, other version
      diagState.justInstalledAt = null;
      persistDiagState();
    }
  } catch {}
}
function loadDiagState() {
  try {
    const raw = JSON.parse(fs.readFileSync(diagStatePath(), 'utf8'));
    diagState = {
      lastUploadAt: Number(raw.lastUploadAt) || 0,
      lastSeenVersion: raw.lastSeenVersion || null,
      lastHash: raw.lastHash || null,
      pending: !!raw.pending,
      justInstalledVersion: raw.justInstalledVersion || null,
      justInstalledAt: Number(raw.justInstalledAt) || null,
    };
    if (raw.uploadInfo && typeof raw.uploadInfo === 'object') {
      diagUploadInfo = { ...diagUploadInfo, ...raw.uploadInfo };
    }
  } catch {}
  diagLastUploadAt = diagState.lastUploadAt || 0;
  diagLastHash = diagState.lastHash || null;
  diagVersionChanged = !!(diagState.lastSeenVersion
    && diagState.lastSeenVersion !== app.getVersion());
  if (diagVersionChanged) {
    logEvent('diagnostics-upload', null,
      `version changed ${diagState.lastSeenVersion} -> ${app.getVersion()} — diagnostics upload will fire on entry`);
  }
}
function persistDiagState() {
  diagState.lastUploadAt = diagLastUploadAt || diagState.lastUploadAt || 0;
  diagState.lastHash = diagLastHash || diagState.lastHash || null;
  diagState.uploadInfo = diagUploadInfo;
  try {
    fs.writeFileSync(diagStatePath() + '.tmp', JSON.stringify(diagState, null, 2));
    fs.renameSync(diagStatePath() + '.tmp', diagStatePath());
  } catch {}
}
function diagUploadDue() {
  return diagVersionChanged || diagState.pending
    || !diagState.lastUploadAt
    || Date.now() - diagState.lastUploadAt > DIAG_HOURLY_MS;
}
function scheduleDiagnosticsUpload(reason) {
  if (!uploadDiagnostics || !loggedIn || !firebaseConfig || !firebaseSession) return;
  if (diagUploadTimer) return; // one pending upload is enough
  const wait = Math.max(
    DIAG_DEBOUNCE_MS,
    diagLastUploadAt + DIAG_MIN_INTERVAL_MS - Date.now(),
    0,
  );
  diagUploadTimer = setTimeout(() => {
    diagUploadTimer = null;
    uploadDiagnosticsLog(reason);
  }, wait);
  if (diagUploadTimer.unref) diagUploadTimer.unref();
}

function diagFailureReason(e) {
  const status = e && e.status ? `HTTP ${e.status}` : '';
  const code = e && e.code ? String(e.code) : '';
  const msg = String((e && e.message) || e || 'unknown error')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[email]')
    .slice(0, 160);
  return [status, code, msg].filter(Boolean).join(' — ');
}
function scheduleDiagRetry(reason) {
  if (diagRetryTimer) return;
  const base = Number(process.env.MUSE_MULTI_DIAG_RETRY_MS) || 60000; // test hook
  diagRetryDelayMs = diagRetryDelayMs ? Math.min(diagRetryDelayMs * 5, 60 * 60 * 1000) : base;
  const wait = diagRetryDelayMs;
  diagRetryTimer = setTimeout(() => {
    diagRetryTimer = null;
    uploadDiagnosticsLog(`retry after failure (${reason})`, { force: true });
  }, wait);
  if (diagRetryTimer.unref) diagRetryTimer.unref();
  logEvent('diagnostics-upload', null,
    `diagnostics upload retry queued in ${Math.round(wait / 1000)}s (${reason})`);
}

async function uploadDiagnosticsLog(reason, opts) {
  const force = !!(opts && opts.force); // bypass 5-min cap + change-hash
  diagUploadInfo.configPresent = !!firebaseConfig;
  diagUploadInfo.sessionPresent = !!firebaseSession;
  if (!uploadDiagnostics) {
    diagUploadStatus = 'Diagnostics upload is OFF in Settings — log stays on this PC.';
    logEvent('diagnostics-upload', null, `diagnostics log upload: skipped (${reason}) — toggle OFF in Settings`);
    pushState();
    return false;
  }
  if (!loggedIn) return false;
  if (!firebaseConfig) {
    // v1.0.24: plain, visible — never silent. Placeholder config after
    // an installer update lands here.
    diagState.pending = true;
    persistDiagState();
    diagUploadStatus = 'Cloud login not configured on this copy — diagnostics log stays on this PC. Set up cloud login (paste config) on the login screen.';
    logEvent('diagnostics-upload', null,
      `diagnostics log upload: failed (${reason}) — cloud login not configured (no valid firebase-config.json found)`);
    pushState();
    return false;
  }
  if (!firebaseSession) {
    if (force) {
      diagState.pending = true;
      persistDiagState();
      diagUploadStatus = 'Diagnostics upload pending — will upload when Firebase session is available.';
      logEvent('diagnostics-upload', null,
        `diagnostics log upload: deferred (${reason}) — no Firebase session yet; pending upload saved, will retry`);
      scheduleDiagRetry(reason);
      pushState();
    }
    return false;
  }
  if (diagUploadInFlight) return diagUploadInFlight;
  if (!force && diagLastUploadAt && Date.now() - diagLastUploadAt < DIAG_MIN_INTERVAL_MS) {
    scheduleDiagnosticsUpload(reason);
    return false;
  }
  const run = (async () => {
    diagUploadInfo.attempts += 1;
    diagUploadInfo.lastAttemptAt = Date.now();
    try {
      const doc = buildCurrentDiagnosticsDoc();
      const hash = diagnosticsDocHash(doc);
      if (!force && hash === diagLastHash) return true; // change-only (force bypasses)
      let token = await ensureFreshIdToken();
      if (!token || !firebaseSession) throw new Error('no Firebase session');
      try {
        await firebase.uploadDiagnosticsDoc(firebaseConfig, firebaseSession.uid, token, doc);
      } catch (e) {
        // 401/403: stale idToken is the likely cause — force one
        // refresh and retry the REST write once before giving up.
        if ((e && (e.status === 401 || e.status === 403)) && firebaseSession.refreshToken) {
          logEvent('diagnostics-upload', null,
            `diagnostics upload got HTTP ${e.status} — refreshing Firebase session and retrying once`);
          const fresh = await firebase.refreshIdToken(firebaseConfig, firebaseSession.refreshToken);
          firebaseSession = { ...firebaseSession, ...fresh };
          saveFirebaseSession();
          token = firebaseSession.idToken;
          await firebase.uploadDiagnosticsDoc(firebaseConfig, firebaseSession.uid, token, doc);
        } else throw e;
      }
      diagLastHash = hash;
      recordEvent('diagnostics_upload_success');
      diagLastUploadAt = Date.now();
      diagUploadInfo.lastOkAt = diagLastUploadAt;
      diagUploadInfo.lastError = '';
      diagRetryDelayMs = 0;
      diagState.pending = false;
      diagState.lastSeenVersion = app.getVersion();
      diagVersionChanged = false;
      persistDiagState();
      diagUploadStatus = `Diagnostics log uploaded to Firebase (${reason}, ${new Date().toLocaleTimeString()}).`;
      logEvent('diagnostics-upload', null, `diagnostics log upload: ok (${reason}, ${doc.lines.length} lines)`);
      pushState();
      return true;
    } catch (e) {
      recordEvent('diagnostics_upload_fail');
      diagState.pending = true;
      const why = diagFailureReason(e);
      diagUploadInfo.lastError = why;
      persistDiagState();
      diagUploadStatus = `Diagnostics upload failed: ${why}. Saved on this PC; retrying automatically.`;
      logEvent('diagnostics-upload', null, `diagnostics log upload: failed (${reason}) — ${why}`);
      scheduleDiagRetry(reason);
      pushState();
      return false;
    } finally {
      diagUploadInFlight = null;
    }
  })();
  diagUploadInFlight = run;
  return run;
}

function startDiagnosticsTimer() {
  if (diagHourlyTimer) return;
  if (startupRamp.active) return; // v1.0.85 deferred until ramp done
  diagHourlyTimer = setInterval(() => {
    // Persisted last-upload survives restarts: stale/pending/version
    // uploads force through; otherwise the normal change-only check.
    if (diagUploadDue()) uploadDiagnosticsLog('hourly stale check', { force: true });
    else uploadDiagnosticsLog('hourly check');
  }, DIAG_HOURLY_MS);
  if (diagHourlyTimer.unref) diagHourlyTimer.unref();
}

// ------------------------------------------------- return to chat (v1.0.7)
// ROUND 5 (2026-12-10) added a post-approve return, but it fired
// history.back() ONCE and never checked the result. Live test
// 2026-12-14 00:21 proved approvals work (two cards auto-approved in
// ~11s and ~9s, no user clicks) yet the tile STAYED on Muse's
// permission/activity page ("Allowed · just now" list) instead of
// returning to the chat. The permission UI is an in-page panel/route:
// history.back() is a no-op there, or steps back only to the activity
// list. Required loop (user, verbatim intent): approval request comes
// -> auto approve -> return to chat -> next request -> auto approve ->
// return to chat again.
//
// Robust return: remember the chat URL/state BEFORE clicking Review,
// then after Approve verify the tile actually reached the chat,
// escalating only as needed:
//   1. history.back() (up to 3x, verified after each step)
//   2. an identifiable in-page Back/Close/Done control
//   3. Escape (closes in-page panels)
//   4. loadURL(remembered chat URL) — reloads that chat route; the
//      Muse session lives in the partition, so login/history persist.
// Every attempt and the final result go to muse-multi.log.

// Snapshot of what one tile is showing right now. "Chat" means a
// composer is visible and this is not the permission-only page;
// "permissionOnly" means permission/activity markers with no composer.
async function pageState(id) {
  const view = views.get(id);
  if (!view) return null;
  try {
    return await view.webContents.executeJavaScript(`(() => {
      const visible = (el) => {
        if (!el) return false;
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0; // no offsetParent: fixed panels have none
      };
      const text = ((document.body && document.body.innerText) || '').replace(/\s+/g, ' ').trim();
      const composers = [...document.querySelectorAll('textarea, [contenteditable="true"]')].filter(visible);
      const msgInputs = [...document.querySelectorAll('input[type="text"], input:not([type])')]
        .filter(el => visible(el) && /message|chat|ask/i.test(el.placeholder || el.getAttribute('aria-label') || ''));
      const hasComposer = composers.length > 0 || msgInputs.length > 0;
      // v1.0.88 deep card detection, consistent with preload/click
      // matchers: pierce open shadow DOMs + same-origin iframes, and
      // require approval context (a lone Allow / Review elsewhere is
      // not a card). Before, this was top-document only and
      // context-free, so a shadow/iframe card read as "no card".
      function hasApprovalContext(el) {
        let node = el;
        for (let depth = 0; depth < 10 && node; depth++, node = node.parentElement) {
          const t = ((node.innerText || node.textContent || '') + '').replace(/\s+/g, ' ').trim().toLowerCase();
          if (/decline|deny|permission|needs review|needs approval|approval|requesting|wants to/.test(t.length > 4000 ? t.slice(0, 2000) + ' ' + t.slice(-2000) : t)) return true;
          if (t.length > 4000) break;
        }
        return false;
      }
      function isApprovalLabel(s) {
        if (!s || s.length > 32) return false;
        const core = s.replace(/^[\s\S]*?(?=(?:always )?(?:allow|approve)(?: |$))/, (m) => (/^[a-z]/.test(m) ? m : ''));
        if (core !== s && /^[a-z]/.test(s)) return false;
        const bare = core.replace(/[.!]+$/, '');
        if (/[,;:!?]/.test(bare)) return false;
        if (bare.split(' ').length > 5) return false;
        return /^(always )?(allow|approve)( |$)/.test(bare);
      }
      function isReviewLabel(s) {
        return /^(review|review request|review approval|review this request|review the request)$/
          .test(String(s || '').replace(/[.!]+$/, ''));
      }
      let hasReview = false; let hasApprove = false;
      let reviewLabel = null; let approveLabel = null;
      function scanRoot(root) {
        if (!root || !root.querySelectorAll || (hasReview && hasApprove)) return;
        for (const el of root.querySelectorAll('button, [role="button"], a, input[type="button"], input[type="submit"]')) {
          if (!visible(el) || el.disabled || el.getAttribute('aria-disabled') === 'true') continue;
          const vals = [el.innerText, el.textContent, el.getAttribute('aria-label'), el.getAttribute('title'), el.value];
          for (const v of vals) {
            const lab = (v || '').trim().replace(/\s+/g, ' ').toLowerCase();
            if (!lab) continue;
            if (!hasApprove && el.tagName !== 'A' && isApprovalLabel(lab)
                && hasApprovalContext(el)) { hasApprove = true; approveLabel = lab; }
            if (!hasReview && isReviewLabel(lab) && hasApprovalContext(el)) {
              hasReview = true; reviewLabel = lab;
            }
          }
          if (hasReview && hasApprove) return;
        }
        for (const el of root.querySelectorAll('*')) {
          if (el.shadowRoot) scanRoot(el.shadowRoot);
          if (hasReview && hasApprove) return;
        }
      }
      scanRoot(document);
      if (!hasReview || !hasApprove) {
        for (const f of document.querySelectorAll('iframe')) {
          try { if (f.contentDocument) scanRoot(f.contentDocument); } catch {}
          if (hasReview && hasApprove) break;
        }
      }
      const permissionMarkers = /perform this action on your|web access for this task|allowed for this task|allowed\s*·/i.test(text);
      // v1.0.88 page says an approval is pending somewhere on it
      // (drives the plausible-row fallback on verified pages).
      const pendingText = /needs approval|needs review|pending approval|awaiting approval|approval needed|review needed/i.test(text);
      const ae = document.activeElement;
      const typing = !!(ae && (ae.tagName === 'TEXTAREA' || ae.isContentEditable
        || (ae.tagName === 'INPUT' && /message|chat|ask/i.test(ae.placeholder || ae.getAttribute('aria-label') || '')))
        && String(ae.value != null ? ae.value : ae.innerText || '').trim().length > 0);
      return {
        href: location.href,
        historyLength: history.length,
        title: document.title || '',
        hasComposer,
        hasReview,
        hasApprove,
        reviewLabel,
        approveLabel,
        pendingText,
        permissionMarkers,
        typing,
        permissionOnly: permissionMarkers && !hasComposer,
        textLength: text.length,
      };
    })()`);
  } catch { return null; }
}

function normalizeUrl(u) {
  try { const x = new URL(u); x.hash = ''; return x.toString(); } catch { return String(u || ''); }
}

// Is this state the chat we remembered (or any chat when nothing was
// remembered)? A composer must be visible and the permission-only
// page must be gone; when a chat URL was remembered, the URL must
// match it (hash aside) so stepping back to a different page does
// not count as returned.
function isChatState(state, remembered) {
  if (!state || !state.hasComposer || state.permissionOnly) return false;
  if (!isGoodMuseUrl(state.href)) return false; // error/internal page is never "chat"
  if (!remembered || !remembered.href || !isGoodMuseUrl(remembered.href)) return true;
  return normalizeUrl(state.href) === normalizeUrl(remembered.href);
}

// Remember the chat this tile is on, BEFORE Review is clicked. Only a
// chat-looking page is remembered — a permission page never overwrites
// the remembered chat, so a second approval handled from the
// permission page still returns to the original chat.
async function captureChatReturnState(id) {
  if (huntReturnLock[id]) {
    huntReturnLock[id] = sanitizeReturnTarget(id, huntReturnLock[id], 'hunt-return-lock');
    return huntReturnLock[id]; // v1.0.18 hunt: original chat wins
  }
  const state = await pageState(id);
  if (state && state.hasComposer && !state.permissionOnly && isGoodMuseUrl(state.href)) {
    chatReturnState[id] = { href: normalizeUrl(state.href), historyLength: state.historyLength, capturedAt: Date.now() };
    noteLastGoodChatUrl(id, state.href, 'chat capture');
    return chatReturnState[id];
  }
  // Error/internal page: keep the previous verified target (sanitized),
  // never overwrite it with chrome-error:// etc.
  if (chatReturnState[id]) {
    chatReturnState[id] = sanitizeReturnTarget(id, chatReturnState[id], 'remembered chat');
  }
  return chatReturnState[id] || null;
}

async function waitForChatReturn(id, remembered, timeoutMs, settleMs) {
  const deadline = Date.now() + timeoutMs;
  let state = await pageState(id);
  let lastSignature = stateSignature(state);
  let signatureSince = Date.now();
  while (!isChatState(state, remembered) && Date.now() < deadline) {
    await sleep(200);
    state = await pageState(id);
    const sig = stateSignature(state);
    if (sig !== lastSignature) { lastSignature = sig; signatureSince = Date.now(); }
    // Early exit: the attempt changed nothing and the page has
    // settled — escalate instead of burning the full timeout.
    if (settleMs && Date.now() - signatureSince >= settleMs) break;
  }
  return state;
}

function stateSignature(state) {
  if (!state) return 'none';
  return [state.href, state.hasComposer, state.permissionOnly, state.textLength].join('|');
}

// Click an identifiable in-page Back/Close/Done control, if one
// exists. Exact labels only — never guess at icon buttons.
async function clickReturnControl(id) {
  const view = views.get(id);
  if (!view) return null;
  try {
    return await view.webContents.executeJavaScript(`(() => {
      const WANT = ['back', 'go back', 'back to chat', 'return to chat', 'close', 'done', '×'];
      const visible = (el) => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0; // no offsetParent: fixed panels have none
      };
      for (const el of document.querySelectorAll('button, [role="button"], a, input[type="button"], input[type="submit"]')) {
        if (!visible(el)) continue;
        const vals = [el.innerText, el.getAttribute('aria-label'), el.getAttribute('title'), el.value];
        for (const v of vals) {
          const s = (v || '').trim().toLowerCase();
          if (WANT.includes(s)) {
            try { el.focus(); } catch {}
            for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup']) {
              try { el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window })); } catch {}
            }
            try { el.click(); } catch {}
            return s;
          }
        }
      }
      return null;
    })()`);
  } catch { return null; }
}

// Navigate one tile to a URL with the same honest load tracking as
// startLoad (pill Loading… -> Loaded, 60s watchdog). Used only as the
// last return-to-chat fallback.
function navigateTileTo(id, url) {
  if (!views.has(id)) return false;
  // v1.0.28: return navigation caps at 20s (was the 60s load cap —
  // Hermes Muse 1 timed out at 60s four cycles in a row), the timer
  // is cancelled on success/new navigation, a timeout recovers to
  // Muse home, and a non-Muse target is refused inside beginTileLoad.
  return beginTileLoad(id, url, { kind: 'return', timeoutMs: RETURN_TIMEOUT_MS });
}

// After a successful approve (auto, manual, or resolved in-page),
// bring the tile back to the chat and VERIFY it arrived. If the app
// itself brought this tile to the front for this Allow (autoFront),
// restore the grid layout it replaced; a tile the user opened
// themselves is never yanked away. Fire-and-forget for callers, but
// finishAutoAllow/manualApprove wait for an in-progress return before
// clicking anything, so a new approval never races the return.
async function returnToChatAfterApprove(id, via) {
  if (returnInProgress.has(id)) return;
  const navToken = acquireNavLock(id, 'return');
  if (!navToken) return; // sweep/hunt owns navigation and returns the tile itself
  returnInProgress.add(id);
  const returnDeadline = Date.now() + RETURN_TIMEOUT_MS; // 20s max, plain log + home recovery
  const returnLeft = () => Math.max(0, returnDeadline - Date.now());
  const acc = ACCOUNTS.find(a => a.id === id);
  const name = acc ? acc.name : 'Muse ' + id;
  const attempts = [];
  let returned = false;
  let returnCounted = false;
  try {
    await sleep(1000); // let the approval settle before navigating
    const view = views.get(id);
    if (!view) { recordEvent('return_to_chat_fail', id); returnCounted = true; return; }
    const remembered = sanitizeReturnTarget(id, chatReturnState[id] || null, 'return-to-chat');
    chatReturnState[id] = remembered;
    const targetUrl = remembered.href;
    let state = await pageState(id);
    logEvent('approve-return-start', id, `${name} approved (${via}) — returning to chat; now at ${state ? state.href : '(unknown)'} (composer: ${state ? state.hasComposer : '?'}, permission page: ${state ? state.permissionOnly : '?'}), target ${targetUrl}`);
    if (isChatState(state, remembered)) {
      attempts.push('already-on-chat');
      returned = true;
    }
    // 1) history.back(), verified after each step (max 3). A step that
    // changes nothing means the permission UI is an in-page panel —
    // stop backing and escalate instead of spinning.
    for (let i = 0; !returned && i < 3; i++) {
      if (!state || state.historyLength <= 1) break;
      const before = stateSignature(state);
      try { await view.webContents.executeJavaScript('history.back()'); } catch {}
      attempts.push(`history.back#${i + 1}`);
      state = await waitForChatReturn(id, remembered, Math.min(2000, returnLeft()), 800);
      if (isChatState(state, remembered)) { returned = true; break; }
      if (stateSignature(state) === before) {
        attempts.push('history.back-noop');
        break;
      }
    }
    // 2) In-page Back/Close/Done control.
    if (!returned) {
      const label = await clickReturnControl(id);
      if (label) {
        attempts.push(`click:${label}`);
        state = await waitForChatReturn(id, remembered, Math.min(2000, returnLeft()), 800);
        returned = isChatState(state, remembered);
      }
    }
    // 3) Escape closes in-page panels.
    if (!returned) {
      try {
        view.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
        view.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
        attempts.push('escape');
        state = await waitForChatReturn(id, remembered, Math.min(1500, returnLeft()), 700);
        returned = isChatState(state, remembered);
      } catch {}
    }
    // 3b) v1.0.23 bottom-nav chat button (the real Muse UI control).
    if (!returned) {
      const viaChat = await bottomNavClick(id, 'chat');
      if (viaChat.ok) {
        attempts.push(`bottom-nav-chat:${viaChat.mode}`);
        state = await waitForChatReturn(id, remembered, Math.min(3000, returnLeft()), 900);
        returned = isChatState(state, remembered);
      }
    }
    // 4) Load the remembered chat URL. Same-URL loadURL reloads the
    // chat route, which drops any in-page permission panel; the
    // session/login lives in the partition and survives.
    if (!returned) {
      attempts.push('loadURL');
      if (navigateTileTo(id, targetUrl)) {
        state = await waitForChatReturn(id, remembered, Math.min(8000, returnLeft()));
        returned = isChatState(state, remembered);
      }
    }
    // Stale-card refresh: returning via history.back() can restore a
    // cached chat DOM whose approval card still says "Review" for the
    // request just approved (VM route-mode test). If a Review control
    // is still visible a few seconds after a non-loadURL return,
    // reload the remembered chat once so the card reflects reality —
    // gone if approved, or the genuinely new request, whose different
    // fingerprint then triggers auto-allow normally.
    if (returned && !attempts.includes('loadURL') && !attempts.includes('already-on-chat')
        && returnLeft() > 3500) {
      await sleep(3000);
      const stale = await pageState(id);
      if (stale && stale.hasReview && isChatState(stale, remembered)) {
        attempts.push('stale-card-refresh');
        logEvent('approve-return-stale', id, `${name}: Review card still visible after return — reloading remembered chat once to refresh it`);
        if (navigateTileTo(id, targetUrl)) {
          state = await waitForChatReturn(id, remembered, Math.min(8000, returnLeft()));
          returned = isChatState(state, remembered);
        }
      }
    }
    if (!returned && returnLeft() <= 0) {
      attempts.push('timeout-home-recovery');
      logEvent('return-to-chat', id,
        `Muse ${id} return timed out after ${Math.round(RETURN_TIMEOUT_MS / 1000)}s — recovering to Muse home`);
      navigateTileTo(id, museHomeUrl());
    } else if (!returned && state && !isGoodMuseUrl(state.href)) {
      attempts.push('bad-page-home-recovery');
      navigateTileTo(id, lastGoodOrHome(id));
    }
    recordEvent(returned ? 'return_to_chat_success' : 'return_to_chat_fail', id);
    returnCounted = true;
    logEvent(returned ? 'approve-returned' : 'approve-return-failed', id,
      `${name} approved (${via}) — ${returned ? 'back on chat' : 'could NOT return to chat'} via [${attempts.join(', ')}]; final ${state ? state.href : '(unknown)'} (composer: ${state ? state.hasComposer : '?'}, permission page: ${state ? state.permissionOnly : '?'})`);
  } catch (e) {
    if (!returnCounted) recordEvent('return_to_chat_fail', id);
    logEvent('approve-return-failed', id, `${name} approved (${via}) — return threw: ${(e && e.message) || e} via [${attempts.join(', ')}]`);
  } finally {
    returnInProgress.delete(id);
    releaseNavLock(id, navToken);
    delete huntReturnLock[id]; // v1.0.18: hunt return done (or failed) — unlock
  }
  let returnedToGrid = false;
  const autoFocus = autoFocusedForAllow[id];
  if (autoFocus) {
    delete autoFocusedForAllow[id];
    layout = clampLayout(autoFocus.layout || 4);
    returnedToGrid = true;
  }
  if (returnedToGrid) logEvent('approve-returned', id, `${name}: returned to grid view`);
  syncTileLoading();
  layoutViews();
  recoverTileView(id, 'approve-return'); // v1.0.29 assert only
}

// Wait for an in-progress return-to-chat before clicking approval
// controls, so back-to-back approvals run in order: approve -> return
// -> next request -> approve -> return.
async function waitForReturnToFinish(id) {
  const deadline = Date.now() + 20000;
  while (returnInProgress.has(id) && Date.now() < deadline) await sleep(250);
}

// Manual Approve: the user pressed the app's own Approve button (tile
// header, Allow queue, banner, or a companion). Runs the SAME two-stage
// flow as auto-allow (Approve directly, else Review then Approve) and
// reports the stage result visibly — clicked=true clears the request,
// clicked=false keeps it waiting with an honest verdict so the user can
// approve inside the Muse page itself.
async function manualApprove(id) {
  // v1.0.27 Lite: a sleeping account has no view to click in. Wake it
  // (load from its partition, login retained), then approve as usual.
  if (!views.has(id) && ACCOUNTS.some(a => a.id === id)) {
    logEvent('lite', id, `wake Muse ${id} for manual Approve (was sleeping)`);
    startLoad(id, viewLoadState(id).status === 'failed');
    const deadline = Date.now() + LITE_WAKE_LOAD_TIMEOUT_MS;
    while (Date.now() < deadline && views.has(id)
        && !['loaded', 'failed'].includes(viewLoadState(id).status)) {
      await sleep(400);
    }
    layoutViews({ push: false });
  }
  allowClickInProgress.add(id);
  let res;
  try { res = await tryAutoAllow(id); } finally { allowClickInProgress.delete(id); }
  const clicked = res.clicked;
  const acc = ACCOUNTS.find(a => a.id === id);
  autoAllowLog.push({ allowPath: res.allowPath || null, at: new Date().toISOString(), clicked, delay: 0, id, label: res.label || null, manual: true, stage: res.stage });
  if (autoAllowLog.length > 50) autoAllowLog = autoAllowLog.slice(-50);
  if (clicked) {
    recordEvent('manual_approve', id);
    if (acc) acc.needsAllow = false;
    delete noButton[id];
    queue = queue.filter(q => q.id !== id);
    lastApprovedAt[id] = Date.now(); // suppress re-detection of this same request (round 5)
    if (pendingAllowFingerprint[id]) lastApprovedFingerprint[id] = pendingAllowFingerprint[id];
    delete pendingAllowFingerprint[id];
    cancelCountdown(id, true);
    delete ineffectiveSuppress[id]; // v1.0.17
    touchActivity(id, 'allow');
    logEvent('manual-approved', id, `${acc ? acc.name : 'Muse ' + id} approved manually${res.stage === 'review-then-approve' ? ' (Review clicked, then Approve clicked)' : ' (button clicked)'} [allow-path: ${res.allowPath || 'plain-allow'}]`);
    saveState();
    if (win) win.webContents.send('manual-approve-result', { clicked: true, id, label: res.label, stage: res.stage });
    layoutViews();
    returnToChatAfterApprove(id, 'manual');
  } else {
    recordEvents(['manual_approve_fail', 'approve_fail'], id);
    if (acc) {
      acc.needsAllow = true;
      if (!queue.some(q => q.id === id)) queue.push({ at: new Date().toISOString(), id, snoozedUntil: null });
    }
    const buttons = await listVisibleButtons(id);
    allowDebug[id] = { at: new Date().toISOString(), buttons, detected: allowDebug[id]?.detected || null, detectedKind: allowDebug[id]?.detectedKind || null, source: 'manual', stage: res.stage };
    // Honest verdict, not a silent failure. 'review-opened' means Review
    // was clicked but the approval detail showed no Approve button within
    // 5s — the detail is open, approve it in the chat. 'none' means no
    // Allow/Review control exists on this page at all, most likely a
    // question waiting for a typed answer.
    const message = res.stage === 'review-opened'
      ? 'Review opened — no Approve button appeared yet; approve it in the chat'
      : null;
    noButton[id] = { at: new Date().toISOString(), buttons, message };
    logEvent('manual-approve-failed', id, `${acc ? acc.name : 'Muse ' + id} — Approve pressed but ${res.toggleFailed ? 'the Always allow toggle would not turn on, so nothing was approved' : res.stage === 'review-opened' ? 'Review was clicked and no Approve button appeared within 5s' : 'no Allow/Review button was found in the Muse page'} [allow-path: ${res.allowPath || 'none'}]. Visible buttons: ${buttons.length ? buttons.join(' | ') : '(none found)'}`);
    saveState();
    if (win) win.webContents.send('manual-approve-result', { buttons, clicked: false, id, message, stage: res.stage });
    if (win) win.webContents.send('auto-allow-failed', { buttons, id, message, stage: res.stage });
    notify(res.stage === 'review-opened' ? 'Review opened, no Approve yet' : 'No Allow button found', message || `${acc ? acc.name : 'Muse ' + id}: no Allow button on this page — this looks like a question waiting for your typed answer.`);
    layoutViews();
  }
  return clicked;
}

// If Always Allow is turned ON for an account that already has a pending
// Allow request (it arrived while Always Allow was OFF), the request would
// otherwise sit forever — handleAllow() already returned for it. Start its
// countdown now, with that account's 3/4/5s delay.
function maybeStartPendingCountdown(id) {
  const acc = ACCOUNTS.find(a => a.id === id);
  if (!acc || !acc.needsAllow) return false;
  if (!alwaysAllow.has(id)) return false;
  if (autoApprovePaused) return false; // v1.0.36 tray pause
  if (pendingCountdowns.has(id)) return false;
  if (!views.has(id)) {
    // v1.0.27 Lite sleeping account: wake it first; direct detection
    // on load starts the countdown against a real page.
    if (!liteWakePriority.includes(id)) liteWakePriority.push(id);
    liteWakeNextAt[id] = 0;
    ensureHiddenAlwaysAllowViews('pending-countdown');
    return false;
  }
  startCountdown(id, defaultDelay(id));
  return true;
}

function startCountdown(id, delaySec) {
  // v1.0.17 COUNTDOWN-RESTART LOOP FIX (user diagnostics log 2026-12-14:
  // Muse 2 delay 5s, allow-detected every ~5.03s, 118 detections, zero
  // auto-allowed — every re-detection restarted the countdown, and with
  // delay == rescan interval it never completed). A countdown already
  // running for this account is NEVER restarted; it completes at its
  // original deadline. Cancel still works (cancelCountdown removes the
  // entry, so a later detection starts fresh).
  if (pendingCountdowns.has(id)) return false;
  flaggedDispatchAt[id] = Date.now(); // v1.0.88 re-dispatch throttle
  const endsAt = Date.now() + delaySec * 1000;
  const timer = setInterval(() => {
    const left = Math.ceil((endsAt - Date.now()) / 1000);
    if (win) win.webContents.send('auto-allow-tick', { delay: delaySec, id, left: Math.max(left, 0) });
    if (left <= 0) {
      clearInterval(timer);
      // Entry stays until finishAutoAllow completes: the click itself is
      // still in progress and an automatic update restart must defer
      // for it (v1.0.14 test caught restart firing mid-click).
      finishAutoAllow(id, delaySec).finally(() => pendingCountdowns.delete(id));
    }
  }, 250);
  pendingCountdowns.set(id, { delay: delaySec, endsAt, timer });
  recordEvent('countdown_started', id);
  if (win) win.webContents.send('auto-allow-tick', { delay: delaySec, id, left: delaySec });
  return true;
}
function cancelCountdown(id, silent) {
  const c = pendingCountdowns.get(id);
  if (!c) return false;
  clearInterval(c.timer);
  pendingCountdowns.delete(id);
  if (!silent && win) win.webContents.send('auto-allow-cancelled', { id });
  return true;
}
async function finishAutoAllow(id, delaySec) {
  // v1.0.76: recheck at click time — OFF/pause during the countdown
  // (any path, incl. mirror toggle) means NO click, card stays flagged.
  if (!alwaysAllow.has(id) || autoApprovePaused) {
    const acc0 = ACCOUNTS.find(a => a.id === id);
    if (acc0) acc0.needsAllow = true;
    if (!queue.some(q => q.id === id)) queue.push({ at: new Date().toISOString(), id, snoozedUntil: null });
    logEvent('allow-ignored', id, `${acc0 ? acc0.name : 'Muse ' + id}: countdown finished but Always Allow is ${alwaysAllow.has(id) ? 'paused' : 'OFF'} — not clicking`);
    layoutViews();
    return;
  }
  allowClickInProgress.add(id);
  try {
  let res = await tryAutoAllow(id);
  if (res.clicked) res = await verifyAutoClick(id, res); // v1.0.17
  const clicked = res.clicked;
  autoAllowLog.push({ allowPath: res.allowPath || null, at: new Date().toISOString(), clicked, delay: delaySec, id, label: res.label || null, stage: res.stage });
  if (autoAllowLog.length > 50) autoAllowLog = autoAllowLog.slice(-50);
  const acc = ACCOUNTS.find(a => a.id === id);
  if (clicked) {
    try {
      if (eventCounts.recordAutoAllow(eventStore, app.getVersion(), res.allowPath || 'plain-allow', eventCounts.localDateKey(), accountForEvent(id))) scheduleEventSave();
    } catch {}
    if (acc) acc.needsAllow = false;
    delete noButton[id];
    queue = queue.filter(q => q.id !== id);
    lastApprovedAt[id] = Date.now(); // suppress re-detection of this same request (round 5)
    if (pendingAllowFingerprint[id]) lastApprovedFingerprint[id] = pendingAllowFingerprint[id];
    delete pendingAllowFingerprint[id];
    touchActivity(id, 'allow');
    if (isHiddenAccount(id)) {
      recordEvent('hidden_account_approved', id, 'direct');
      logEvent('hidden-account', id, `approved ${acc ? acc.name : 'Muse ' + id}: direct detection auto-approved in background`);
    }
    logEvent('auto-allowed', id, `${acc ? acc.name : 'Muse ' + id} auto-allowed after ${delaySec}s${res.stage === 'review-then-approve' ? ' (Review clicked, then Approve clicked)' : ''} [allow-path: ${res.allowPath || 'plain-allow'}]`);
    saveState();
    if (win) win.webContents.send('auto-allowed', { at: autoAllowLog[autoAllowLog.length - 1].at, clicked, delay: delaySec, id, label: res.label, stage: res.stage });
    layoutViews();
    returnToChatAfterApprove(id, 'auto');
    return;
  }
  delete huntReturnLock[id]; // v1.0.18: approve failed — tile stays where the card is
  // Muse changed its UI — fall back to manual Allow flow
  recordEvents(['auto_allow_fail', 'approve_fail'], id);
  if (acc) acc.needsAllow = true;
  if (!queue.some(q => q.id === id)) queue.push({ at: new Date().toISOString(), id, snoozedUntil: null });
  // Diagnostic: record what buttons the page actually shows, so the
  // real Allow label can be identified (see Detection debug panel).
  const buttons = await listVisibleButtons(id);
  allowDebug[id] = { at: new Date().toISOString(), buttons, detected: allowDebug[id]?.detected || null, detectedKind: allowDebug[id]?.detectedKind || null, source: 'auto', stage: res.stage };
  // Honest verdict: 'review-opened' means Review was clicked but the
  // approval detail showed no Approve button within 5s — the detail is
  // open, approve it in the chat. Otherwise there is no Allow/Review
  // button on this page — most likely Muse asked a question in plain
  // text and waits for a typed answer. Say so in the UI instead of
  // leaving "needs Allow" hanging.
  const message = res.stage === 'review-opened'
    ? 'Review opened — no Approve button appeared yet; approve it in the chat'
    : res.stage === 'click-ineffective'
    ? 'Allow button is still there after two auto clicks — approve it in the chat; auto-click paused for this request for 10 minutes'
    : null;
  noButton[id] = { at: new Date().toISOString(), buttons, message };
  logEvent('auto-allow-no-button', id, `${acc ? acc.name : 'Muse ' + id} — auto-allow ${res.toggleFailed ? 'found the Always allow toggle but it would not turn on, so nothing was approved' : 'found no button'}${res.stage === 'review-opened' && !res.toggleFailed ? ' (Review was clicked, no Approve appeared within 5s)' : ''} [allow-path: ${res.allowPath || 'none'}]. Visible buttons: ${buttons.length ? buttons.join(' | ') : '(none found)'}`);
  // Make the failure visible in the app, not just in the log: show the
  // banner with the Approve button so the user can approve manually.
  if (win) win.webContents.send('auto-allow-failed', { buttons, id, message, stage: res.stage });
  notify(res.stage === 'review-opened' ? 'Review opened, no Approve yet' : 'No Allow button found', message || `${acc ? acc.name : 'Muse ' + id}: no Allow button on this page — this looks like a question waiting for your typed answer.`);
  saveState();
  layoutViews();
  } finally { allowClickInProgress.delete(id); }
}

async function handleAllow(id, simulated, fingerprint) {
  const acc = ACCOUNTS.find(a => a.id === id);
  if (!acc) return;
  // ROUND 5: the approval detail page keeps a Review link visible after
  // the approval is granted, so the preload keeps re-detecting the SAME
  // already-approved request. Ignore detections for 30s after a
  // successful approve (simulated requests still go through, so the
  // Simulate Allow test keeps working). A genuinely new request is
  // re-detected by the next scan after the window expires.
  // v1.0.7: suppression is for the SAME request only. A genuinely new
  // request (different fingerprint) triggers immediately, even inside
  // the 30s window — the loop is approve -> return to chat -> next
  // request -> approve -> return. Unknown fingerprint keeps the old
  // conservative 30s behavior.
  const sameRequest = !fingerprint || !lastApprovedFingerprint[id] || fingerprint === lastApprovedFingerprint[id];
  if (!simulated && sameRequest && lastApprovedAt[id] && Date.now() - lastApprovedAt[id] < 30000) {
    if (!suppressedLogAt[id] || Date.now() - suppressedLogAt[id] > 30000) {
      suppressedLogAt[id] = Date.now();
      logEvent('allow-ignored', id, `${acc.name}: detection ignored — approved ${Math.round((Date.now() - lastApprovedAt[id]) / 1000)}s ago, same request re-detected on the approval detail page`);
    }
    return;
  }
  // v1.0.17 click-ineffective suppression: this exact card survived a
  // DOM click + a real mouse retry. Do not loop clicks — keep the Allow
  // flag/badge visible and wait out the 10 min (or the user approves).
  const suppressed = ineffectiveSuppress[id];
  if (!simulated && suppressed && Date.now() < suppressed.until
      && (!fingerprint || !suppressed.fingerprint || fingerprint === suppressed.fingerprint)) {
    acc.needsAllow = true;
    if (!queue.some(q => q.id === id)) queue.push({ at: new Date().toISOString(), id, snoozedUntil: null });
    if (!ineffectiveLogAt[id] || Date.now() - ineffectiveLogAt[id] > 60000) {
      ineffectiveLogAt[id] = Date.now();
      logEvent('allow-ignored', id, `${acc.name}: detection ignored — auto-click paused for this request (click ineffective), ${Math.ceil((suppressed.until - Date.now()) / 60000)} min left; approve it in the chat`);
    }
    layoutViews();
    return;
  }
  if (suppressed && Date.now() >= suppressed.until) delete ineffectiveSuppress[id];
  // v1.0.17: a countdown (or the click itself) is already running for
  // this pending approval — re-detections (periodic rescan, Review ->
  // Allow transition) must NOT restart it. Ignore and let the original
  // deadline complete. A distinct approval after completion starts fresh.
  if (pendingCountdowns.has(id) || allowClickInProgress.has(id)) {
    if (!countdownIgnoredLogAt[id] || Date.now() - countdownIgnoredLogAt[id] > 30000) {
      countdownIgnoredLogAt[id] = Date.now();
      logEvent('allow-ignored', id, `${acc.name}: detection ignored — countdown already running, not restarting it`);
    }
    return;
  }
  if (acc.needsAllow && !simulated) {
    // v1.0.88 already flagged but no countdown running (failed /
    // suppressed-expired / missed dispatch): re-dispatch promptly
    // instead of sitting flagged forever. Throttle inside.
    if (alwaysAllow.has(id)) dispatchFlaggedApproval(id, 're-detected');
    return;
  }
  if (!simulated) recordEvent('allow_detected', id);
  if (fingerprint) pendingAllowFingerprint[id] = fingerprint;
  captureChatReturnState(id); // remember the chat while the Review card is on it
  delete noButton[id]; // fresh request — forget the previous no-button verdict
  touchActivity(id, 'allow');
  if (alwaysAllow.has(id) && autoApprovePaused) {
    // v1.0.36 tray pause: flag it, never auto-click while paused.
    acc.needsAllow = true;
    if (!queue.some(q => q.id === id)) queue.push({ at: new Date().toISOString(), id, snoozedUntil: null });
    logEvent('allow-paused', id, `${acc.name}: approval waiting — auto approve is PAUSED in Settings`);
    notify(`${acc.name} needs Allow`, 'Auto approve is paused. Resume it in Settings or approve manually.');
    layoutViews();
    return;
  }
  if (alwaysAllow.has(id)) {
    // Always Allow ON: auto-click after the per-account delay, every time.
    // No prompt, no bring-to-front. Cancel is possible during the countdown.
    // Mark the request as pending FIRST (v1.0.3 testing): while the
    // two-stage flow is running (Review clicked, detail page open), the
    // preload re-detects the Approve button on the detail page and sends
    // a second 'allow-detected'. Without this flag the "already flagged"
    // guard below cannot tell it is the SAME request, so a spurious
    // second countdown starts and ends "button not found" (the first
    // flow already approved and hid the button), leaving the account
    // stuck in needsAllow. finishAutoAllow clears the flag on success.
    acc.needsAllow = true;
    startCountdown(id, defaultDelay(id));
    return;
  }
  acc.needsAllow = true;
  if (!queue.some(q => q.id === id)) queue.push({ at: new Date().toISOString(), id, snoozedUntil: null });
  applyAutoPriority();
  saveState();
  if (autoFront) {
    // Record that the APP brought this tile forward for this Allow, and
    // which layout it replaced — after a successful approve the tile
    // goes back to that grid layout (round 5). A tile the user focused
    // themselves is never recorded here.
    if (!(layout === 1 && focusedId === id)) autoFocusedForAllow[id] = { layout };
    focusedId = id; layout = 1;
  }
  syncTileLoading();
  layoutViews();
  if (win) win.webContents.send('allow-needed', { id, simulated });
  notify(`${acc.name} needs Allow`, `${acc.name} is asking for Allow.`);
  // v1.0.36 engine mode: never pop the desktop window over the user's
  // phone/browser work — notification + mirror Controls carry it.
  if (win && win.isVisible() && !win.isFocused()) win.flashFrame(true);
  if (win && !engineMode) win.show();
  logEvent('allow-needed', id, `${acc.name} asked for Allow`);
}

function clearAllow(id) {
  const acc = ACCOUNTS.find(a => a.id === id);
  if (acc) acc.needsAllow = false;
  delete noButton[id];
  queue = queue.filter(q => q.id !== id);
  cancelCountdown(id, true);
  layoutViews();
}

// ------------------------------------------------- bulk / scheduler / queue
// Bulk comment: queue the text per account. The composer is filled inside the
// account's own Muse view (executeJavaScript) and focused — the user presses
// Enter/Send in that view, so nothing is ever sent without the user seeing it.
// v1.0.56 send-path fix (owner live test: 'hi' -> bare '! failed').
// Root causes: a just-woken tile reports loaded at did-finish-load
// before the muse.ai SPA composer renders, so a single immediate fill
// found no composer; setting textContent on a rich-text (contenteditable)
// composer does not register in the editor state, so Send stayed
// disabled; Send detection was exact-label only; verification was one
// 700ms check; and every failure collapsed to a bare boolean.
// Now: wait for the composer, fill via insertText/native setter and
// verify the text is in, wait for an enabled Send (broad detection,
// Enter fallback), verify the composer cleared with a re-press retry,
// and return a plain reason code the mirror UI shows with a Retry.
const COMPOSER_PICK_JS = `
  const pickComposer = () => {
    const els = [...document.querySelectorAll('textarea, [contenteditable="true"], [role="textbox"]')]
      .filter(e => e.getClientRects && e.getClientRects().length > 0);
    let best = null, bestScore = -1;
    for (const e of els) {
      const hint = String(e.getAttribute('placeholder') || e.getAttribute('aria-label')
        || e.getAttribute('data-placeholder') || '').toLowerCase();
      if (/search/.test(hint)) continue;
      const r = e.getBoundingClientRect();
      let score = 0;
      if (/message|chat|ask|reply|comment/.test(hint)) score += 5;
      if (e.tagName === 'TEXTAREA') score += 2;
      if (r.width > 200) score += 2;
      score += Math.min(3, r.bottom / 400);
      if (score > bestScore) { bestScore = score; best = e; }
    }
    return best;
  };
  const composerText = (el) => String(el.tagName === 'TEXTAREA' || el.tagName === 'INPUT'
    ? (el.value || '') : (el.innerText || el.textContent || '')).trim();
`;
async function fillComposerDetailed(id, text, { waitMs = 15000 } = {}) {
  const view = views.get(id);
  if (!view) return { ok: false, filled: false, reason: 'tile-asleep' };
  const deadline = Date.now() + waitMs;
  let lastReason = 'no-composer';
  for (;;) {
    try {
      const r = await view.webContents.executeJavaScript(`(() => {
        ${COMPOSER_PICK_JS}
        const el = pickComposer();
        if (!el) {
          const body = String((document.body && document.body.innerText) || '');
          return { ok: false, reason: /sign in|log in|continue with/i.test(body) ? 'logged-out' : 'no-composer' };
        }
        const text = ${JSON.stringify(String(text))};
        el.focus();
        if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') {
          const proto = el.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
          const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
          if (setter) setter.call(el, text); else el.value = text;
          el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
        } else {
          // Rich-text editor: insertText registers in editor state;
          // plain textContent does not (Send stays disabled).
          try {
            const sel = window.getSelection();
            const range = document.createRange();
            range.selectNodeContents(el);
            sel.removeAllRanges(); sel.addRange(range);
          } catch {}
          let inserted = false;
          try { inserted = document.execCommand('insertText', false, text); } catch {}
          if (!inserted || !composerText(el).includes(text.trim().slice(0, 40))) {
            el.textContent = text;
            el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
          }
        }
        el.focus();
        return { ok: composerText(el).includes(text.trim().slice(0, 40)), reason: 'fill-not-registered' };
      })()`);
      if (r && r.ok) return { ok: true, filled: true, reason: null };
      lastReason = (r && r.reason) || 'no-composer';
      if (lastReason === 'logged-out') break;
    } catch { lastReason = 'tile-failed'; }
    if (Date.now() >= deadline) break;
    await sleep(600);
    if (!views.has(id)) { lastReason = 'tile-asleep'; break; }
  }
  return { ok: false, filled: false, reason: lastReason };
}
async function fillComposer(id, text) {
  return (await fillComposerDetailed(id, text, { waitMs: 4000 })).ok;
}
function flushOfflineQueue(id) {
  const view = views.get(id);
  if (!view) return;
  const pending = scheduled.filter(s => !s.done && s.accountId === id && new Date(s.at).getTime() <= Date.now());
  for (const s of pending) {
    fillComposer(id, s.text);
    s.done = true;
    logEvent('scheduled-sent', id, `Scheduled comment queued into ${ACCOUNTS.find(a => a.id === id)?.name || id}`);
  }
  if (pending.length) saveState();
}
let schedulerStarted = false;
function startScheduler() {
  if (schedulerStarted || startupRamp.active) return; // v1.0.85 deferred
  schedulerStarted = true;
  setInterval(() => {
    const now = Date.now();
    let changed = false;
    for (const s of scheduled) {
      if (!s.done && new Date(s.at).getTime() <= now) {
        const ok = views.get(s.accountId)?.webContents && !views.get(s.accountId).webContents.isLoading();
        if (ok) { fillComposer(s.accountId, s.text); s.done = true; changed = true; logEvent('scheduled-sent', s.accountId, 'Scheduled comment filled'); }
      }
    }
    if (changed) { saveState(); pushState(); }
  }, 30000);
}

// ------------------------------------------------------------- auto-update
// v1.0.6 in-app update; v1.0.9 update option on the first screen too;
// v1.0.10 user decision (2026-12-14): "Download automatic, restart my
// click." When a newer release is found, the asset downloads and stages
// in the background (pre-login or inside, tiles untouched), then an
// "Update ready — Restart to update" button waits on BOTH screens.
// Restart/apply happens ONLY on his click — never auto-restart. If the
// background download fails, it falls back to the old behaviour
// ("Update available", click downloads + installs) and retries on the
// next check cycle. Settings can turn automatic download off.
// v1.0.11: the check no longer depends on api.github.com (unauthenticated
// 60/hour-per-IP rate limit — on the user's shared NAT IP every check
// failed with HTTP 403 and no Update button appeared). updater.js reads
// the github.com/releases/latest redirect for the latest tag instead;
// the API is only a fallback. Failure status text is plain words; the
// route + HTTP codes go to the log.
// The portable build cannot use electron-updater, so updater.js checks
// GitHub Releases, downloads the Muse-Multi-Setup-<version>.zip asset
// with progress, verifies its size, extracts it, validates the staging
// (exe + asar version marker), and hands over to updater-apply.js
// (detached) which waits for this app to exit, backs up, copies over
// the install folder, rolls back on failure, and relaunches. userData
// and an existing firebase-config.json/accounts.json beside the exe are
// preserved.
let lastAvailableVersion = null;
function setUpdateState(patch) {
  updateState = { ...updateState, ...patch, autoDownload: autoDownloadUpdates, autoInstall: autoInstallUpdates };
  pushState();
}
// v1.0.14 force-update (user decision 2026-12-14: "everything automatic,
// restart too, no clicks at all" — supersedes restart-on-click). When an
// update is downloaded + staged it installs and restarts BY ITSELF after
// a 10s grace countdown shown on the update control + banner, with a
// Cancel that postpones to the next check cycle / next launch. Works
// pre-login, inside, minimized/covered/unfocused. Restart defers while
// an auto-allow countdown/click is in progress (max ~60s, then proceeds).
// One automatic attempt per staged version per launch: a failed apply
// shows install-failed/retry and is never auto-retried in a tight loop.
function clearAutoInstallTimer() {
  if (autoInstallTimer) { clearInterval(autoInstallTimer); autoInstallTimer = null; }
  autoInstallCountdownEndsAt = 0;
  autoInstallDeferredSince = 0;
}
function maybeScheduleAutoInstall() {
  if (!autoInstallUpdates || !stagedUpdate) return;
  const version = stagedUpdate.version;
  if (updateState.status !== 'ready' || updateState.version !== version) return;
  if (autoInstallTimer) return; // countdown already running
  if (autoInstallPostponedVersion === version && Date.now() < autoInstallPostponedUntil) return; // Cancel pressed, still postponed
  if (autoInstallPostponedVersion === version) { autoInstallPostponedVersion = null; autoInstallPostponedUntil = 0; }
  // v1.0.54: a previous failure delays, never permanently blocks.
  if (updateInstallFailure && updateInstallFailure.version === version) {
    const failedAt = Date.parse(updateInstallFailure.at || '') || 0;
    if (Date.now() - failedAt < updateRetryBackoffMs(updateInstallFailure.count)) {
      scheduleUpdateAutoRetry('countdown gate');
      return;
    }
    autoInstallAttempted.delete(version); // backoff elapsed: retry allowed
  }
  if (autoInstallAttempted.has(version)) return; // one attempt per backoff window
  if (!app.isPackaged && !updateEnvHook('MUSE_MULTI_INSTALL_DIR')) return;
  // v1.0.17: never count down to an apply that cannot write the install
  // folder — banner instead, app stays open. v1.0.18: the NSIS route
  // needs no writable probe (the installer installs per-user itself,
  // which is also the migration out of a Program Files copy); only the
  // zip/helper fallback is guarded.
  if (stagedUpdate.kind !== 'nsis'
      && !guardInstallWritable(version, stagedUpdate.asset, currentInstallDir())) return;
  autoInstallCountdownEndsAt = Date.now() + AUTO_INSTALL_DELAY_MS;
  const tick = () => {
    if (!stagedUpdate || stagedUpdate.version !== version || !autoInstallUpdates) {
      clearAutoInstallTimer();
      return;
    }
    const remainMs = autoInstallCountdownEndsAt - Date.now();
    if (remainMs > 0) {
      setUpdateState({
        countdownSec: Math.ceil(remainMs / 1000),
        message: `Updating to v${version} in ${Math.ceil(remainMs / 1000)}s — the app will close and reopen by itself. Cancel postpones it.`,
        progress: null, status: 'countdown', version,
      });
      return;
    }
    // Grace elapsed. Defer while an auto-allow is mid-countdown/click or
    // a tile is returning to chat — never restart through an approval.
    const busy = pendingCountdowns.size > 0 || allowClickInProgress.size > 0 || returnInProgress.size > 0;
    if (busy) {
      if (!autoInstallDeferredSince) autoInstallDeferredSince = Date.now();
      if (Date.now() - autoInstallDeferredSince < 60000) {
        setUpdateState({
          countdownSec: 0,
          message: `Updating to v${version} as soon as the current Allow finishes…`,
          progress: null, status: 'countdown', version,
        });
        return;
      }
      logEvent('update-auto-install', null, `v${version}: allow still busy after 60s defer — proceeding with automatic install`);
    }
    clearAutoInstallTimer();
    autoInstallAttempted.add(version);
    logEvent('update-auto-install', null, `v${version}: grace countdown finished — installing automatically (no click)`);
    installUpdate();
  };
  autoInstallTimer = setInterval(tick, 250);
  recordEvent('update_countdown');
  logEvent('update-auto-install', null, `v${version} staged — automatic install in ${Math.round(AUTO_INSTALL_DELAY_MS / 1000)}s (Cancel postpones)`);
  notify('Updating Muse Multi', `Version ${version} will install by itself in ${Math.round(AUTO_INSTALL_DELAY_MS / 1000)} seconds.`);
  tick();
}
function cancelAutoInstall() {
  if (!stagedUpdate) return;
  const version = stagedUpdate.version;
  clearAutoInstallTimer();
  autoInstallPostponedVersion = version;
  // v1.0.76: postpone until a timestamp (6h) or next launch —
  // companion-request checks every minute must not clear it and
  // restart the countdown the owner just cancelled.
  autoInstallPostponedUntil = Date.now() + 6 * 3600 * 1000;
  setUpdateState({
    countdownSec: null,
    message: `Update ready: v${version}. Automatic install postponed — it will install later or on next launch, or click Restart to update now.`,
    progress: null, status: 'ready', version,
  });
  logEvent('update-auto-install', null, `v${version}: automatic install cancelled by user — postponed 6h / next launch`);
}
function updateStagingBase() {
  return path.join(app.getPath('userData'), 'update-staging');
}
// v1.0.77 ready.json: atomic tmp+fsync+rename (a crash mid-write must
// never leave a half-written ready.json that restore then trusts).
function writeReadyJson(staged) {
  const base = updateStagingBase();
  fs.mkdirSync(base, { recursive: true });
  const dest = path.join(base, 'ready.json');
  fs.writeFileSync(dest + '.tmp', JSON.stringify(staged, null, 2));
  try { updater.fsyncFileSync(dest + '.tmp'); } catch {}
  fs.renameSync(dest + '.tmp', dest);
}
// v1.0.77 revalidate staged files (path containment + installer MZ/
// size or staging exe+asar version marker) on restore AND before
// install — files on disk since staging are never trusted blindly.
function revalidateStaged(staged) {
  if (!staged || !updater.validateStagedPaths(updateStagingBase(), staged)) return false;
  try {
    if (staged.kind === 'nsis') updater.validateInstaller(staged.installerPath);
    else updater.validateStaging(staged.stagingRoot, staged.version);
    return true;
  } catch { return false; }
}
function cleanupStagedUpdate(version) {
  try {
    const base = updateStagingBase();
    if (version) updater.removeTreeRobustSync(path.join(base, `v${version}`)); // v1.0.57 ENOTEMPTY-proof
    const readyPath = path.join(base, 'ready.json');
    try {
      const ready = JSON.parse(fs.readFileSync(readyPath, 'utf8'));
      if (!version || ready.version === version) fs.rmSync(readyPath, { force: true, maxRetries: 10, retryDelay: 300 });
    } catch {}
  } catch {}
  if (!version || (stagedUpdate && stagedUpdate.version === version)) stagedUpdate = null;
}
// On startup: a fully staged update from a previous run is ready again
// (no re-download); partial downloads / half-extracted staging from an
// app close mid-download are cleaned and ignored.
function restoreStagedUpdate() {
  const base = updateStagingBase();
  let ready = null;
  try { ready = JSON.parse(fs.readFileSync(path.join(base, 'ready.json'), 'utf8')); } catch {}
  try {
    for (const entry of fs.readdirSync(base, { withFileTypes: true })) {
      const full = path.join(base, entry.name);
      if (entry.name.endsWith('.partial')) { updater.removeTreeRobustSync(full); continue; }
      if (entry.isDirectory() && (!ready || entry.name !== `v${ready.version}`)) {
        updater.removeTreeRobustSync(full); // incl. .stale-*/-retry-* leftovers (v1.0.57)
      }
    }
  } catch {}
  if (!ready || !ready.version || (!ready.stagingRoot && !ready.installerPath)) return;
  const stagedPath = ready.kind === 'nsis' ? ready.installerPath : ready.stagingRoot;
  if (!updater.isNewer(ready.version, app.getVersion()) || !stagedPath || !fs.existsSync(stagedPath)
      || !revalidateStaged(ready)) {
    logEvent('update', null,
      `staged v${ready.version} refused on restore (path outside update-staging/v${ready.version} or revalidation failed) — cleaning, will re-download`);
    cleanupStagedUpdate(ready.version);
    return;
  }
  stagedUpdate = {
    asset: ready.asset || null,
    installerPath: ready.installerPath || null,
    kind: ready.kind === 'nsis' ? 'nsis' : 'zip',
    stagingRoot: ready.stagingRoot || null,
    version: ready.version,
  };
  lastAvailableVersion = ready.version;
  if (updateInstallFailure && updateInstallFailure.version === ready.version) {
    logEvent('update-install-failed', null, `v${ready.version} failed to install ${updateInstallFailure.count} time(s) — automatic retry with backoff, click retries now`);
    scheduleUpdateAutoRetry('startup restore');
    return;
  }
  setUpdateState({
    message: `Update ready: v${ready.version}.`,
    progress: null, status: 'ready', version: ready.version, asset: ready.asset || null,
  });
  logEvent('update-ready', null, `v${ready.version} already downloaded and staged`);
  maybeScheduleAutoInstall();
}
async function downloadUpdateInBackground(res) {
  const { version } = res;
  const exeAsset = res.exeAsset || null;
  const zipAsset = res.zipAsset || (res.asset && /\.zip$/i.test(res.asset.name || '') ? res.asset : null);
  const asset = exeAsset || zipAsset || res.asset;
  if (!version || !asset) return false;
  if (stagedUpdate && stagedUpdate.version === version) {
    if (updateInstallFailure && updateInstallFailure.version === version) {
      scheduleUpdateAutoRetry('already staged');
    } else {
      setUpdateState({
        message: `Update ready: v${version}.`,
        progress: null, status: 'ready', version, asset,
      });
      maybeScheduleAutoInstall();
    }
    return true;
  }
  if (autoDownloadInFlight) return false;
  if (!app.isPackaged && !updateEnvHook('MUSE_MULTI_INSTALL_DIR')) return false;
  autoDownloadInFlight = version;
  const base = updateStagingBase();
  let versionDir = path.join(base, `v${version}`);
  try {
    versionDir = updater.prepareFreshDirSync(versionDir); // v1.0.57 ENOTEMPTY-proof
    // v1.0.80: ZIP FIRST, NSIS only as fallback. The NSIS route kept
    // failing on the owner's laptop at old-version uninstall
    // ("Failed to uninstall old application files"), reopening the
    // old version and asking the password every time (v1.0.77 loop).
    // The zip route (portable folder + Electron-as-Node apply helper
    // renaming files aside) never uninstalls anything, so it bypasses
    // that failure entirely. NSIS remains only if the zip download or
    // staging validation fails.
    let staged = null;
    let zipError = null;
    if (zipAsset) {
      try {
        staged = await downloadZipAsset(version, zipAsset, versionDir);
      } catch (e) {
        zipError = e;
        recordEvent('update_download_fail');
        logEvent('update-download-auto-failed', null,
          `zip download of v${version} failed: ${(e && e.message) || e} — falling back to NSIS installer`);
        versionDir = updater.prepareFreshDirSync(versionDir);
      }
    }
    if (!staged && exeAsset) {
      staged = await downloadInstallerAsset(version, exeAsset, versionDir);
    }
    if (!staged) throw zipError || new Error('no downloadable update asset');
    stagedUpdate = staged;
    writeReadyJson(stagedUpdate);
    recordEvents(['update_downloaded_auto', 'update_download_success']);
    if (updateInstallFailure && updateInstallFailure.version === version) {
      scheduleUpdateAutoRetry('fresh download');
    } else {
      setUpdateState({
        asset,
        message: `Update ready: v${version}.`,
        progress: null, status: 'ready', version,
      });
    }
    logEvent('update-ready', null, `v${version} downloaded automatically and staged (${staged.kind} route)`);
    if (autoInstallUpdates) maybeScheduleAutoInstall();
    else notify('Update ready', `Muse Multi v${version} is downloaded. Click Restart to update when you are ready.`);
    return true;
  } catch (e) {
    // Fall back to click-to-download; retry on the next check cycle.
    // No error popup — the button simply returns to "Update available".
    cleanupStagedUpdate(version);
    recordEvents(['update_fail', 'update_download_fail']);
    setUpdateState({
      asset,
      message: `Version ${version} is available. Automatic download did not finish — click Update to download and install.`,
      progress: null, status: 'available', version,
    });
    logEvent('update-download-auto-failed', null, `automatic download of v${version} failed: ${(e && e.message) || e} — falling back to click-to-download`);
    return false;
  } finally {
    autoDownloadInFlight = null;
  }
}
// v1.0.18: download + validate the NSIS installer asset into staging.
async function downloadInstallerAsset(version, asset, versionDir) {
  const partialPath = path.join(versionDir, `${asset.name}.partial`);
  const installerPath = path.join(versionDir, asset.name);
  setUpdateState({
    asset, message: `Downloading update v${version} in the background…`,
    progress: 0, status: 'downloading', version,
  });
  recordEvent('update_download_start');
  logEvent('update-download-auto', null, `downloading ${asset.name} (${asset.size ? `${asset.size} bytes` : 'size from server'}) in background (NSIS route)`);
  let lastPct = -1;
  await updater.downloadAsset(asset, partialPath, (received, total) => {
    const pct = total ? Math.floor((received / total) * 100) : null;
    if (pct !== null && pct !== lastPct) { lastPct = pct; setUpdateState({ progress: pct }); }
  });
  try { updater.fsyncFileSync(partialPath); } catch {} // v1.0.77 fsync before rename
  fs.renameSync(partialPath, installerPath); // size verified by downloadAsset
  updater.validateInstaller(installerPath); // MZ header + plausible size
  return { asset, installerPath, kind: 'nsis', stagingRoot: null, version };
}
// Zip route (fallback): download, extract, validate staging marker.
async function downloadZipAsset(version, asset, versionDir) {
  const partialPath = path.join(versionDir, `${asset.name}.partial`);
  const zipPath = path.join(versionDir, asset.name);
  const stagingDir = path.join(versionDir, 'staging');
  setUpdateState({
    asset, message: `Downloading update v${version} in the background…`,
    progress: 0, status: 'downloading', version,
  });
  recordEvent('update_download_start');
  logEvent('update-download-auto', null, `downloading ${asset.name} (${asset.size ? `${asset.size} bytes` : 'size from server'}) in background (zip fallback)`);
  let lastPct = -1;
  await updater.downloadAsset(asset, partialPath, (received, total) => {
    const pct = total ? Math.floor((received / total) * 100) : null;
    if (pct !== null && pct !== lastPct) { lastPct = pct; setUpdateState({ progress: pct }); }
  });
  try { updater.fsyncFileSync(partialPath); } catch {} // v1.0.77 fsync before rename
  fs.renameSync(partialPath, zipPath); // size verified by downloadAsset
  setUpdateState({ message: `Preparing update v${version}…`, progress: 100, status: 'downloading', version, asset });
  await updater.extractZip(zipPath, stagingDir);
  const root = updater.findStagingRoot(stagingDir);
  updater.validateStaging(root, version); // exe + asar version marker
  try { fs.rmSync(zipPath, { force: true, maxRetries: 10, retryDelay: 300 }); } catch {}
  return { asset, installerPath: null, kind: 'zip', stagingRoot: root, version };
}
async function checkUpdates(manual, reason) {
  if (updateCheckInFlight) return;
  if (['downloading', 'applying', 'countdown'].includes(updateState.status)) return;
  updateCheckInFlight = true;
  try { return await checkUpdatesInner(manual, reason); }
  finally { updateCheckInFlight = false; }
}
async function checkUpdatesInner(manual, reason) {
  lastUpdateCheckStartedAt = Date.now(); // v1.0.17 focus debounce
  checkUiUpdate(reason || (manual ? 'manual click' : 'timer')); // v1.0.22, fire-and-forget
  logEvent('update-check-trigger', null, `check triggered by ${reason || (manual ? 'manual click' : 'timer')}`);
  // v1.0.76: a check (companion-triggered or periodic) does NOT clear
  // a Cancel postponement; only its timestamp / next launch does.
  if (autoInstallPostponedVersion && Date.now() >= autoInstallPostponedUntil) {
    autoInstallPostponedVersion = null; autoInstallPostponedUntil = 0;
  }
  recordEvent('update_check');
  const hadReady = (['ready', 'install-failed', 'install-blocked'].includes(updateState.status)) && stagedUpdate;
  if (!hadReady) setUpdateState({ status: 'checking' });
  const res = await updater.checkForUpdate(app.getVersion());
  if (res.status !== 'error') lastUpdateCheckFailed = false;
  const at = new Date().toISOString();
  if (res.status === 'available') {
    if (lastAvailableVersion !== res.version) {
      lastAvailableVersion = res.version;
      recordEvent('update_available');
    }
    logEvent('update-available', null, `v${res.version} available (${res.asset.name}, ${res.asset.size ? `${res.asset.size} bytes` : 'size from server'}) [${res.detail || res.route || 'check'}]`);
    if (updateInstallFailure && updater.isNewer(res.version, updateInstallFailure.version)) {
      // A newer release supersedes the failed one: fresh start.
      updateInstallFailure = null;
      eventStore.updateFailStreak = 0;
      eventStore.lastUpdateFailure = null;
      saveEventStore();
    }
    if (stagedUpdate && stagedUpdate.version === res.version) {
      if (updateInstallFailure && updateInstallFailure.version === res.version) {
        setUpdateState({
          asset: res.asset, exeAsset: res.exeAsset || null, zipAsset: res.zipAsset || null, lastCheckedAt: at,
        });
        scheduleUpdateAutoRetry('check cycle');
      } else {
        setUpdateState({
          asset: res.asset, exeAsset: res.exeAsset || null, zipAsset: res.zipAsset || null, lastCheckedAt: at,
          message: `Update ready: v${res.version}.`,
          progress: null, status: 'ready', version: res.version,
        });
        maybeScheduleAutoInstall();
      }
      return;
    }
    if (stagedUpdate && stagedUpdate.version !== res.version) cleanupStagedUpdate(stagedUpdate.version);
    if (autoDownloadUpdates) {
      setUpdateState({ asset: res.asset, exeAsset: res.exeAsset || null, zipAsset: res.zipAsset || null, lastCheckedAt: at, version: res.version });
      downloadUpdateInBackground(res); // background download, then automatic install (v1.0.14)
    } else {
      setUpdateState({ asset: res.asset, exeAsset: res.exeAsset || null, zipAsset: res.zipAsset || null, lastCheckedAt: at, message: `Version ${res.version} is available. Click Update to update inside the app.`, progress: null, status: 'available', version: res.version });
      if (updateNotifiedVersion !== res.version) {
        updateNotifiedVersion = res.version;
        notify('Update available', `Muse Multi v${res.version} is available. Click Update in the app.`);
      }
    }
  } else if (res.status === 'up-to-date') {
    if (hadReady) { setUpdateState({ lastCheckedAt: at }); return; }
    setUpdateState({ lastCheckedAt: at, message: `You are up to date (v${app.getVersion()}).`, progress: null, status: 'up-to-date', version: null });
    logEvent('update-check', null, `up to date (latest release v${res.version}) [${res.detail || res.route || 'check'}]`);
  } else if (res.status === 'no-release') {
    if (hadReady) { setUpdateState({ lastCheckedAt: at }); return; }
    setUpdateState({ lastCheckedAt: at, message: 'No update release found yet. (If a release was published, the GitHub repo must be public for the app to see it without sign-in — see HANDOVER.)', progress: null, status: 'no-release', version: null });
    logEvent('update-check', null, `no release found [${res.detail || res.route || 'check'}]`);
  } else {
    lastUpdateCheckFailed = true;
    recordEvent('update_check_fail');
    if (hadReady) { setUpdateState({ lastCheckedAt: at }); return; }
    // Plain words in the UI; route + HTTP codes go to the log only.
    setUpdateState({ lastCheckedAt: at, message: 'Update check failed — it will retry automatically. Press Check for updates to try again now.', progress: null, status: 'error', version: null });
    logEvent('update-check-failed', null, res.detail || res.message || 'unknown error');
  }
  if (manual) logEvent('update-check', null, 'manual check');
  // Cancel postponement expired at this check cycle (above): if a staged
  // update is still ready, automatic install reschedules now — even when
  // this check itself found nothing newer than the staged version.
  if (updateState.status === 'ready' && stagedUpdate) maybeScheduleAutoInstall();
  // v1.0.17: a blocked update re-probes on each check cycle — if the
  // folder became writable, it goes ready and auto-install reschedules.
  if (updateState.status === 'install-blocked' && stagedUpdate
      && (stagedUpdate.kind === 'nsis' || updater.isInstallDirWritable(currentInstallDir()).ok)) {
    setUpdateState({ message: `Update ready: v${stagedUpdate.version}.`, progress: null, status: 'ready', version: stagedUpdate.version });
    maybeScheduleAutoInstall();
  }
}
let updateCheckerStarted = false;
function startUpdateChecker() {
  // v1.0.9: started at app startup, BEFORE login, so an available
  // update shows on the first (login) screen. v1.0.10: the download
  // also runs in the background pre-login. v1.0.14: install + restart
  // are automatic too (10s grace countdown, Cancel postpones).
  if (updateCheckerStarted) return;
  updateCheckerStarted = true;
  setTimeout(() => checkUpdates(false, 'app start (before login)'), 30000); // v1.0.86 shell paints first
  // v1.0.53: every 5 min (was 30 min in v1.0.17, 6h before that).
  updateCheckTimer = setInterval(() => checkUpdates(false, 'periodic 5 min'), UPDATE_CHECK_INTERVAL_MS);
  // Network-online: poll net.isOnline(); an offline -> online
  // transition triggers a check at once (renderer 'online' event is
  // the other path, via the 'network-online' IPC).
  try { wasOnline = net.isOnline(); } catch { wasOnline = null; }
  updateNetPollTimer = setInterval(() => {
    let online = null;
    try { online = net.isOnline(); } catch {}
    if (online === true && wasOnline === false) maybeCheckUpdatesOnOnline('network back online (main net poll)');
    if (online !== null) wasOnline = online;
  }, UPDATE_NET_POLL_MS);
}
// v1.0.17: also check when the window regains focus, at most once per
// UPDATE_FOCUS_DEBOUNCE_MS (5 min) so focus flapping cannot spam checks.
// Manual/startup checks are unchanged and reset the debounce clock.
function maybeCheckUpdatesOnFocus() {
  if (!updateCheckerStarted) return false;
  if (Date.now() - lastUpdateCheckStartedAt < UPDATE_FOCUS_DEBOUNCE_MS) return false;
  checkUpdates(false, 'window focus');
  return true;
}
// v1.0.53: tray show/open/restore triggers a check (same 5-min debounce
// as focus, so tray flapping cannot spam checks).
function maybeCheckUpdatesOnTrayShow(reason) {
  if (!updateCheckerStarted) return false;
  if (Date.now() - lastUpdateCheckStartedAt < UPDATE_FOCUS_DEBOUNCE_MS) return false;
  checkUpdates(false, `tray show (${reason || 'open'})`);
  return true;
}
// v1.0.53: companion/mirror request trigger. Global throttle (default
// 60s between request-triggered checks) regardless of client or auth —
// unauthenticated spam cannot hammer the update check. Fire-and-forget:
// the companion response is never blocked or delayed by this.
function maybeCheckUpdatesOnCompanionRequest() {
  if (!updateCheckerStarted) return false;
  const nowMs = Date.now();
  if (nowMs - lastCompanionUpdateCheckAt < UPDATE_COMPANION_THROTTLE_MS) return false;
  if (nowMs - lastUpdateCheckStartedAt < UPDATE_COMPANION_THROTTLE_MS) return false;
  lastCompanionUpdateCheckAt = nowMs;
  checkUpdates(false, 'companion request');
  return true;
}
// Network just came back: check now. Short debounce only, and a failed
// (offline) check never blocks the online re-check.
function maybeCheckUpdatesOnOnline(source) {
  if (!updateCheckerStarted) return false;
  if (!lastUpdateCheckFailed && Date.now() - lastUpdateCheckStartedAt < UPDATE_ONLINE_DEBOUNCE_MS) return false;
  checkUpdates(false, source || 'network online');
  return true;
}
// v1.0.17 install-folder writable guard (user 2026-12-14: per-machine
// install in C:\\Program Files — Users have ReadAndExecute only, so the
// non-elevated apply could never write there; the app quit, nothing
// installed, no restart). Before ANY apply (force countdown or manual
// Restart click) probe-write the install folder; if not writable, do
// NOT quit/apply — show a plain banner and log it.
function currentInstallDir() {
  return updateEnvHook('MUSE_MULTI_INSTALL_DIR') || path.dirname(app.getPath('exe'));
}
function installBlockedMessage(version) {
  return `Update v${version} is ready, but the install folder needs admin permission, so the app cannot update itself here. Reinstall Muse Multi choosing "Only for me", or run the new installer — logins and settings are preserved.`;
}
function blockUpdateNotWritable(version, asset, installDir, error) {
  if (!(updateState.status === 'install-blocked' && updateState.version === version)) {
    recordEvent('update_blocked_not_writable');
  }
  clearAutoInstallTimer();
  setUpdateState({
    asset: asset || updateState.asset || null, countdownSec: null,
    message: installBlockedMessage(version), progress: null,
    status: 'install-blocked', version,
  });
  logEvent('updater', null, `install dir not writable: ${installDir}${error ? ` (${error})` : ''} — update v${version} NOT applied, app stays open; reinstall "Only for me" or run the installer`);
  notify('Update needs reinstall', installBlockedMessage(version));
}
// Returns true when apply may proceed; false after showing the banner.
function guardInstallWritable(version, asset, installDir) {
  const probe = updater.isInstallDirWritable(installDir);
  if (probe.ok) return true;
  blockUpdateNotWritable(version, asset, installDir, probe.error);
  return false;
}
// v1.0.60: last route error, so installUpdate can preserve BOTH the
// first-route and fallback-route causes in one failure message/log
// (v1.0.58 overwrote the NSIS error with the helper error).
let lastUpdateRouteError = null;
async function applyStagedUpdate(version, stagingRoot, installDir, opts) {
  const deferFailure = !!(opts && opts.deferFailure);
  recordEvent('update_install_start');
  setUpdateState({ message: `Installing v${version} — the app will close and reopen by itself…`, progress: null, status: 'applying', version });
  logEvent('update-apply', null, `handing over to updater-apply via Electron-as-Node helper (install=${installDir}) and quitting`);
  eventStore.pendingUpdateVersion = version; // counted installed/failed next launch
  saveEventStore();
  // v1.0.15: restart actually begins here (countdown expiry or manual
  // click) — only now write the one-time resume token, so a cancelled
  // or postponed update never skips a login.
  writeResumeToken(version);
  // v1.0.60 helper heartbeat: updater-apply.js (extracted from the
  // staged app.asar, run by this exe with ELECTRON_RUN_AS_NODE=1 —
  // no PowerShell) writes a heartbeat file as its first action. The
  // app quits ONLY after seeing it. Wait is 30s (was 5s: AV/policy
  // delayed the PowerShell helper past it on the owner's v1.0.58
  // laptop, retry and click the same), spawn error / early exit are
  // captured and logged, and a silent helper is killed and retried
  // once before the route fails. No heartbeat = abort, stay open,
  // show the failed state — never close silently.
  const heartbeatWaitMs = Number(updateEnvHook('MUSE_MULTI_APPLY_HEARTBEAT_MS')) || 30000;
  let result;
  try {
    result = await updater.spawnApplyWithHeartbeat({
      exePath: app.getPath('exe'),
      installDir,
      logPath: logFilePath(),
      pid: process.pid,
      relaunchCmd: updateEnvHook('MUSE_MULTI_RELAUNCH_CMD') || null,
      resultPath: path.join(app.getPath('userData'), 'update-apply-result.json'),
      stagingDir: stagingRoot,
      version,
    }, {
      heartbeatWaitMs,
      log: (m) => logEvent('updater', null, m),
    });
  } catch (e) {
    deleteResumeToken();
    eventStore.pendingUpdateVersion = null;
    saveEventStore();
    lastUpdateRouteError = (e && e.message) || String(e);
    throw e;
  }
  if (!result.ok) {
    deleteResumeToken();
    eventStore.pendingUpdateVersion = null;
    saveEventStore();
    lastUpdateRouteError = result.error || 'the update helper did not respond';
    logEvent('updater', null, `apply heartbeat not seen (${result.attempts} attempt(s), ${Math.round(heartbeatWaitMs / 1000)}s wait each) — aborting update v${version}, app NOT quitting: ${lastUpdateRouteError}`);
    recordEvents(['update_fail', 'update_install_fail', 'heartbeat_abort']);
    if (!deferFailure) {
      noteUpdateInstallFailure(version, lastUpdateRouteError);
      const msg = updateFailureMessage(version, updateInstallFailure.count, updateInstallFailure.error);
      setUpdateState({ message: msg, progress: null, status: 'install-failed', version });
      scheduleUpdateAutoRetry('heartbeat abort');
    }
    return false;
  }
  logEvent('updater', null, `apply heartbeat seen (attempt ${result.attempts}, helper pid ${result.prepared.childPid || 'none'}, script source: ${result.prepared.source}) — quitting so v${version} can install`);
  quitForUpdateInstall(); // v1.0.79 force-exit, no quit delays
  return true;
}
// v1.0.18 install identity for Settings -> Diagnostics: which copy is
// running, from where. Multiple installs (Program Files + portable +
// per-user) confused every update diagnosis on 2026-12-14 — show it
// plainly, with a warning for the known bad locations.
let installInfoCache=null;
function installInfo() { if (installInfoCache) return installInfoCache; // v1.0.86 no probe write per push
  const exePath = app.getPath('exe');
  const dir = currentInstallDir();
  const lower = String(dir).toLowerCase();
  let warning = '';
  if (lower.includes('\\program files')) {
    warning = 'This copy is in Program Files (admin folder) — it cannot update itself by copying files. The NSIS update installs a per-user copy; afterwards uninstall this Program Files copy so only one Muse Multi remains.';
  } else if (lower.includes('portable') || lower.includes('\\downloads\\')) {
    warning = 'This looks like a portable/extracted copy. The NSIS update installs the per-user copy; afterwards delete this portable folder so only one Muse Multi remains.';
  }
  installInfoCache = {
    exePath, installDir: dir, packaged: app.isPackaged,
    version: app.getVersion(), warning,
    writable: updater.isInstallDirWritable(dir).ok,
  };
  return installInfoCache;
}

// v1.0.79: force-exit every app process for the NSIS install. The
// old app.quit() could be delayed (before-quit upload wait, tray
// engine, tile views) while the installer was already trying to
// uninstall locked old files. Flush state, close companion/tray/
// windows, then app.exit(0) — child renderer/GPU processes die with
// the main process. The cscript install helper additionally waits
// for (and if needed kills) any leftover Muse Multi.exe process
// before it runs the installer.
function quitForUpdateInstall() {
  quitting = true;
  updateQuitting = true;
  try { flushSaveState(); } catch {}
  try { saveEventStore(); } catch {}
  try { companionServer && companionServer.close(); } catch {}
  try { if (tray) { tray.destroy(); tray = null; } } catch {}
  try {
    for (const w of BrowserWindow.getAllWindows()) { try { w.destroy(); } catch {} }
  } catch {}
  setTimeout(() => { try { app.exit(0); } catch { app.quit(); } }, 300);
}

// v1.0.18 NSIS apply: spawn the downloaded installer detached, VERIFY
// it is alive, only then quit. Resume token + pending version are
// written before quit so the relaunched app skips login and the next
// launch can tell installed vs failed. Installer not started = abort,
// stay open, plain failure — never a silent close.
async function applyNsisUpdate(version, installerPath, opts) {
  const deferFailure = !!(opts && opts.deferFailure);
  recordEvent('update_install_start');
  setUpdateState({ message: `Installing v${version} — the app will close and reopen by itself…`, progress: null, status: 'applying', version });
  logEvent('update-apply', null, `handing over to NSIS installer ${installerPath} (silent) and quitting`);
  eventStore.pendingUpdateVersion = version;
  saveEventStore();
  writeResumeToken(version);
  // v1.0.54: install into THIS copy's folder when it is writable, so
  // the update cannot land in a different copy while the owner's
  // shortcut keeps opening the old version. Program Files (admin)
  // keeps the default per-user target. Quit as soon as the installer
  // is confirmed started — it waits for this app to close.
  const installDir = currentInstallDir();
  const args = ['/S', '--force-run'];
  let installDirArg = null;
  if (!/\\program files/i.test(installDir) && updater.isInstallDirWritable(installDir).ok) {
    installDirArg = `/D=${installDir}`;
  }
  // v1.0.79: do NOT spawn the installer while the app is alive, and
  // no watchdog running this exe as Node (that locked the install
  // folder and NSIS failed to uninstall old files, v1.0.78). Hand
  // over to the cscript install helper: it heartbeats first, waits
  // for every Muse Multi.exe process to exit (killing leftovers
  // after a grace period), then runs the installer with up to 3
  // attempts and relaunches the app. Helper not confirmed = abort,
  // stay open, plain failure — never a silent close.
  const waitMs = Number(updateEnvHook('MUSE_MULTI_INSTALLER_WAIT_MS')) || 8000;
  const res = await updater.spawnNsisInstallHelper({
    installerPath, args, installDirArg,
    exePath: app.getPath('exe'), version,
    logPath: logFilePath(), attempts: 3, waitMs,
    onLog: (msg) => logEvent('updater', null, msg),
  });
  if (!res.alive) {
    deleteResumeToken();
    eventStore.pendingUpdateVersion = null;
    saveEventStore();
    lastUpdateRouteError = `the install helper did not start${res.error ? `: ${res.error}` : ''}`;
    logEvent('updater', null, `NSIS install helper not started for v${version} (${lastUpdateRouteError}) — aborting update, app NOT quitting`);
    if (!deferFailure) {
      noteUpdateInstallFailure(version, lastUpdateRouteError);
      const msg = updateFailureMessage(version, updateInstallFailure.count, updateInstallFailure.error);
      setUpdateState({ message: msg, progress: null, status: 'install-failed', version });
      scheduleUpdateAutoRetry('install helper not started');
    }
    recordEvents(['update_fail', 'update_install_fail']);
    return false;
  }
  logEvent('updater', null, `NSIS install helper running (pid ${res.pid}) — force-exiting all app processes so v${version} can install and relaunch`);
  quitForUpdateInstall();
  return true;
}

async function installUpdate() {
  // 'install-failed' is the retry click after a rolled-back apply:
  // with staging present it re-applies; without, it re-downloads.
  // v1.0.54: click retry always really retries — clears the backoff/
  // attempted/postponed blocks, verifies the staged files still exist
  // (missing/corrupt staging re-downloads), and if the first route
  // cannot start it falls back to the other route (NSIS <-> zip)
  // instead of looping the identical failure.
  let ready = (['ready', 'countdown', 'install-failed', 'install-blocked'].includes(updateState.status)) && stagedUpdate;
  if (ready) {
    const stagedPath = stagedUpdate.kind === 'nsis' ? stagedUpdate.installerPath : stagedUpdate.stagingRoot;
    if (!stagedPath || !fs.existsSync(stagedPath) || !revalidateStaged(stagedUpdate)) {
      logEvent('update-retry', null, `staged v${stagedUpdate.version} files missing/invalid — re-downloading instead of retrying a broken staging`);
      cleanupStagedUpdate(stagedUpdate.version);
      ready = false;
    }
  }
  if (ready) clearAutoInstallTimer(); // manual click / auto fire: countdown over
  if (!ready && !((updateState.status === 'available' || updateState.status === 'install-failed') && (updateState.asset || updateState.version))) return;
  const version = ready ? stagedUpdate.version : updateState.version;
  const asset = ready ? stagedUpdate.asset : updateState.asset;
  autoInstallAttempted.delete(version);
  if (autoInstallPostponedVersion === version) { autoInstallPostponedVersion = null; autoInstallPostponedUntil = 0; }
  if (updateRetryTimer) { clearTimeout(updateRetryTimer); updateRetryTimer = null; }
  const installDir = currentInstallDir();
  if (!app.isPackaged && !updateEnvHook('MUSE_MULTI_INSTALL_DIR')) {
    setUpdateState({ message: 'In-app update works in the packaged app, not in this dev run.', status: 'error' });
    return;
  }
  if (ready) {
    const firstKind = stagedUpdate.kind;
    const fallbackKind = firstKind === 'nsis' ? 'zip' : 'nsis';
    let started = false;
    // v1.0.60: first route failure is DEFERRED (not noted yet) so the
    // fallback can run and, if it also fails, ONE failure message/log
    // line preserves BOTH route causes. v1.0.58 noted the NSIS error,
    // then the zip helper error overwrote it — the first cause was lost.
    lastUpdateRouteError = null;
    let firstError = null;
    try {
      if (firstKind === 'nsis' && stagedUpdate.installerPath) {
        // v1.0.18: no writable guard — the installer installs per-user
        // itself (also the migration out of Program Files/portable).
        started = await applyNsisUpdate(version, stagedUpdate.installerPath, { deferFailure: true });
      } else {
        // Zip route keeps the v1.0.17 writable guard + heartbeat.
        if (!guardInstallWritable(version, asset, installDir)) return;
        started = await applyStagedUpdate(version, stagedUpdate.stagingRoot, installDir, { deferFailure: true });
      }
      if (!started) firstError = lastUpdateRouteError || 'route did not start';
    } catch (e) {
      recordEvents(['update_fail', 'update_install_fail']);
      firstError = (e && e.message) || String(e);
      logEvent('update-failed', null, `v${version} ${firstKind} route exception: ${firstError} — trying ${fallbackKind} route`);
    }
    if (started) return;
    // v1.0.54 fallback route: the first route could not start — try
    // the other one now (fresh download) rather than looping.
    logEvent('update-retry', null, `v${version} ${firstKind} route could not start (${firstError}) — falling back to ${fallbackKind} route`);
    const urls = updater.assetUrls(version);
    const base = updateStagingBase();
    let versionDir = path.join(base, `v${version}`);
    try {
      versionDir = updater.prepareFreshDirSync(versionDir); // v1.0.57: fallback never dies on ENOTEMPTY staging
      let staged = null;
      if (firstKind === 'nsis') {
        if (!guardInstallWritable(version, urls.zipAsset, installDir)) {
          // Zip fallback cannot write here either: preserve both causes.
          noteUpdateInstallFailure(version, updater.combineRouteErrors(
            firstKind, firstError, 'zip', 'install folder is not writable'));
          return;
        }
        staged = await downloadZipAsset(version, urls.zipAsset, versionDir);
      } else {
        staged = await downloadInstallerAsset(version, urls.exeAsset, versionDir);
      }
      stagedUpdate = staged;
      writeReadyJson(stagedUpdate);
      lastUpdateRouteError = null;
      const ok = staged.kind === 'nsis'
        ? await applyNsisUpdate(version, staged.installerPath, { deferFailure: true })
        : await applyStagedUpdate(version, staged.stagingRoot, installDir, { deferFailure: true });
      if (!ok) {
        const combined = updater.combineRouteErrors(
          firstKind, firstError, staged.kind, lastUpdateRouteError || 'route did not start');
        noteUpdateInstallFailure(version, combined);
        setUpdateState({
          message: updateFailureMessage(version, updateInstallFailure.count, combined),
          progress: null, status: 'install-failed', version, asset,
        });
        logEvent('update-failed', null, `v${version} both routes failed — ${combined}`);
        scheduleUpdateAutoRetry('fallback route failed');
      }
    } catch (e) {
      recordEvents(['update_fail', 'update_download_fail']);
      const combined = updater.combineRouteErrors(
        firstKind, firstError, fallbackKind,
        `fallback download/apply failed: ${(e && e.message) || e}`);
      noteUpdateInstallFailure(version, combined);
      setUpdateState({
        message: updateFailureMessage(version, updateInstallFailure.count, updateInstallFailure.error),
        progress: null, status: 'install-failed', version, asset,
      });
      logEvent('update-failed', null, `v${version} both routes failed — ${combined}`);
      scheduleUpdateAutoRetry('fallback exception');
    }
    return;
  }
  // Not staged (auto-download off / failed): download now, ZIP first
  // (v1.0.80 — bypass NSIS old-version uninstall, see above).
  const urls = updater.assetUrls(version);
  const exeAsset = updateState.exeAsset || urls.exeAsset;
  const zipAsset = updateState.zipAsset || urls.zipAsset;
  const base = updateStagingBase();
  let versionDir = path.join(base, `v${version}`);
  try {
    versionDir = updater.prepareFreshDirSync(versionDir); // v1.0.57 ENOTEMPTY-proof
    let staged = null;
    let zipError = null;
    if (guardInstallWritable(version, zipAsset, installDir)) {
      try {
        staged = await downloadZipAsset(version, zipAsset, versionDir);
      } catch (e) {
        zipError = e;
        recordEvent('update_download_fail');
        logEvent('update-download-failed', null,
          `zip download of v${version} failed: ${(e && e.message) || e} — falling back to NSIS installer`);
        versionDir = updater.prepareFreshDirSync(versionDir);
      }
    }
    if (!staged) {
      staged = await downloadInstallerAsset(version, exeAsset, versionDir);
    }
    stagedUpdate = staged;
    recordEvent('update_download_success');
    writeReadyJson(stagedUpdate);
    lastUpdateRouteError = null;
    const startedNow = staged.kind === 'nsis'
      ? await applyNsisUpdate(version, staged.installerPath, { deferFailure: !!zipError })
      : await applyStagedUpdate(version, staged.stagingRoot, installDir, { deferFailure: !!zipError });
    if (!startedNow && zipError) {
      // Both route causes kept (v1.0.60 rule).
      const combined = updater.combineRouteErrors(
        'zip', `zip download failed: ${(zipError && zipError.message) || zipError}`,
        staged.kind, lastUpdateRouteError || 'route did not start');
      noteUpdateInstallFailure(version, combined);
      setUpdateState({
        message: updateFailureMessage(version, updateInstallFailure.count, combined),
        progress: null, status: 'install-failed', version, asset,
      });
      logEvent('update-failed', null, `v${version} both routes failed — ${combined}`);
      scheduleUpdateAutoRetry('download+apply failed');
    }
  } catch (e) {
    recordEvents(stagedUpdate && stagedUpdate.version === version
      ? ['update_fail', 'update_install_fail']
      : ['update_fail', 'update_download_fail']);
    const msg = `Update failed: ${(e && e.message) || e} Nothing was changed — click Update to try again.`;
    setUpdateState({ message: msg, progress: null, status: 'available' });
    logEvent('update-failed', null, msg);
    notify('Update failed', msg);
  }
}

// ------------------------------------------------- companion (local server)
// Chrome + Mobile Live Companion, local network edition.
// The app serves a small web page on http://<this-PC>:4780 with a token
// (shown in the app). Any browser on the same Wi-Fi / Tailscale network can
// open it, sign in with that token, see the live account grid and press
// Allow / toggle Always Allow — the work itself always runs on this PC.
// For access from outside the home network, put the PC on Tailscale or a
// Cloudflare Tunnel and use that URL instead. No Firebase is needed for this.
// v1.0.27 mirror integration (mirror/PROTOCOL.md): pairing identity,
// real priority/message hooks, pairing code for Settings, stable
// persisted laptopId, revoke-all. The remote never receives Muse
// cookies/tokens/passwords — companion.js whitelists state and the
// laptop tile executes every command.
let mirrorPairing = { code: null, expiresAt: null };
let laptopIdCache = null;
function loadOrCreateLaptopId() {
  if (laptopIdCache) return laptopIdCache;
  const file = path.join(app.getPath('userData'), 'muse-multi-laptop-id.json');
  try {
    const rec = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (rec && typeof rec.laptopId === 'string' && rec.laptopId) {
      laptopIdCache = rec.laptopId;
      return laptopIdCache;
    }
  } catch {}
  laptopIdCache = 'laptop-' + crypto.randomBytes(8).toString('hex');
  try {
    fs.writeFileSync(file + '.tmp', JSON.stringify({ laptopId: laptopIdCache }, null, 2));
    fs.renameSync(file + '.tmp', file);
  } catch {}
  return laptopIdCache;
}
// v1.0.44 QA affordance: current one-time pairing code mirrored to a
// local userData file so QA/automation need not read the Settings
// screen. Local only, atomic write, cleared when companion stops.
// The code is one-time + 10-min expiry + rate-limited as before.
function writePairingFile() {
  try {
    const file = path.join(app.getPath('userData'), 'companion-pairing.json');
    if (!mirrorPairing.code) { try { fs.unlinkSync(file); } catch {} return; }
    const rec = { code: mirrorPairing.code, expiresAt: mirrorPairing.expiresAt,
      laptopId: loadOrCreateLaptopId() };
    fs.writeFileSync(file + '.tmp', JSON.stringify(rec, null, 2), { mode: 0o600 });
    fs.renameSync(file + '.tmp', file);
  } catch {}
}
function mirrorUserId() {
  // The exact ID a remote must type to pair (shown in Settings).
  return username || accountEmail || loginId || null;
}
function companionLanUrls() {
  if (!companionLan || !companionStatus.listening) return [];
  const urls = [];
  try {
    for (const list of Object.values(require('os').networkInterfaces())) {
      for (const n of list || []) {
        if (n.family === 'IPv4' && !n.internal) urls.push(`http://${n.address}:${companionStatus.port}/mirror`);
      }
    }
  } catch {}
  return urls;
}
function companionInfoPayload() {
  const port = companionStatus.port || COMPANION_PORT;
  return {
    port,
    token: companionToken,
    url: `http://localhost:${port}`,
    mirrorUrl: `http://localhost:${port}/mirror`,
    emulatorUrl: `http://10.0.2.2:${port}/mirror`,
    lanUrls: companionLanUrls(),
    pairingCode: companionStatus.listening ? mirrorPairing.code : null,
    pairingExpiresAt: companionStatus.listening ? mirrorPairing.expiresAt : null,
    laptopId: loadOrCreateLaptopId(),
    userId: companionTestMode ? 'test' : mirrorUserId(),
    enabled: companionEnabled,
    lan: companionLan,
    testMode: companionTestMode,
    listening: companionStatus.listening,
    host: companionStatus.host,
    error: companionStatus.error || '',
    engine: engineStatus(),
    pairedDevices: (companionServer && companionServer.mirror && companionServer.mirror.pairedDevices)
      ? companionServer.mirror.pairedDevices() : [],
    mirrorProfiles: ACCOUNTS.map(a => {
      const snap = historyStore.snapshot(mirrorProfileId(a.id));
      return { id: a.id, name: accountDisplayName(a), share: true,
        historyConnected: snap.historyConnected, historyReason: snap.historyReason,
        messageCount: snap.messageCount, strategy: snap.strategy };
    }),
  };
}
function sendCompanionInfo() {
  if (win) win.webContents.send('companion-info', companionInfoPayload());
}
// Wake a sleeping account's view and wait until its page loaded
// (login retained in its partition). Used by mirror message/comment
// and manual Approve paths.
async function ensureViewLoaded(id, reason) {
  if (!ACCOUNTS.some(a => a.id === id)) return false;
  if (views.has(id) && viewLoadState(id).status === 'loaded') { try { scanAccountName(id); } catch {} return true; }
  // v1.0.77 same admission count/cap as ensureView: background tier/
  // rotation wakes defer at cap; explicit leases yield rotation.
  if (!views.has(id)) {
    const adm = admissionFor(id, reason);
    if (!adm.allowed) {
      logEvent('engine', id,
        `admission deferred profile=${id} reason=${reason || 'background'} `
        + `live=${views.size} cap=${adm.cap} — background wake waits for a free slot`);
      return false;
    }
    if (adm.yieldRotation && views.size >= adm.cap) {
      yieldRotationSlot(id, `explicit wake profile=${id} (${reason || 'explicit'})`);
    }
  }
  logEvent('lite', id, `wake Muse ${id} for ${reason || 'action'} (was ${viewLoadState(id).status})`);
  if (!startLoad(id, viewLoadState(id).status === 'failed', reason)) return false;
  layoutViews({ push: false });
  const deadline = Date.now() + LITE_WAKE_LOAD_TIMEOUT_MS;
  while (Date.now() < deadline && views.has(id)
      && !['loaded', 'failed'].includes(viewLoadState(id).status)) {
    await sleep(300);
  }
  const ok = views.has(id) && viewLoadState(id).status === 'loaded';
  // v1.0.56: every wake/load rescans the account name so a generic
  // Muse N re-detects AiSolution/MD 02 etc. and persists to userData.
  if (ok) { try { scanAccountName(id); } catch {} }
  return ok;
}
// Mirror message: fill the composer AND press Send in the tile, then
// verify the composer cleared. Returns { ok, sent, filled, reason } —
// reason is a plain code the mirror UI turns into words + Retry.
// Never claims sent without the cleared-composer verification.
async function pressSendInTile(id) {
  const view = views.get(id);
  if (!view) return { clicked: false, via: null };
  // Wait briefly for Send to enable after the fill registers.
  for (let i = 0; i < 8; i++) {
    try {
      const r = await view.webContents.executeJavaScript(`(() => {
        const els = [...document.querySelectorAll('button, [role="button"], input[type="submit"]')];
        const label = (el) => String(el.innerText || el.getAttribute('aria-label')
          || el.title || el.value || el.getAttribute('data-testid') || '').trim();
        const cands = els.filter(el => {
          const l = label(el);
          return l.length <= 32 && /\bsend\b/i.test(l) && !/feedback/i.test(l)
            && el.getClientRects && el.getClientRects().length > 0;
        });
        const send = cands.find(el => !el.disabled && el.getAttribute('aria-disabled') !== 'true');
        if (send) {
          send.focus();
          for (const t of ['pointerdown', 'mousedown', 'pointerup', 'mouseup']) {
            try { send.dispatchEvent(new MouseEvent(t, { bubbles: true, cancelable: true, view: window })); } catch {}
          }
          send.click();
          return 'clicked';
        }
        return cands.length ? 'disabled' : 'none';
      })()`);
      if (r === 'clicked') return { clicked: true, via: 'button' };
      if (r === 'none') break;
    } catch { break; }
    await sleep(400);
  }
  // No (enabled) Send button: Enter in the focused composer.
  try {
    const view2 = views.get(id);
    if (!view2) return { clicked: false, via: null };
    await view2.webContents.executeJavaScript(`(() => {
      ${COMPOSER_PICK_JS}
      const el = pickComposer(); if (el) el.focus(); return !!el;
    })()`);
    view2.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Enter' });
    view2.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Enter' });
    return { clicked: true, via: 'enter' };
  } catch { return { clicked: false, via: null }; }
}
async function composerCleared(id) {
  const view = views.get(id);
  if (!view) return false;
  try {
    return await view.webContents.executeJavaScript(`(() => {
      ${COMPOSER_PICK_JS}
      const el = pickComposer();
      return el ? composerText(el) === '' : false;
    })()`);
  } catch { return false; }
}
async function sendMessageInTile(id, text) {
  sendInProgress.add(id); // v1.0.37 tray unload defers while sending
  try { return await sendMessageInTileInner(id, text); }
  finally { sendInProgress.delete(id); }
}
async function sendMessageInTileInner(id, text) {
  const wasHidden = !visibleIds().includes(id);
  if (!await ensureViewLoaded(id, 'mirror message')) {
    return { ok: false, sent: false, filled: false, reason: 'tile-not-loaded' };
  }
  try {
    const fill = await fillComposerDetailed(id, text);
    if (!fill.ok) {
      logEvent('mirror', id, `message to Muse ${id}: not sent — ${fill.reason}`);
      return { ok: false, sent: false, filled: false, reason: fill.reason || 'no-composer' };
    }
    await sleep(300);
    let press = await pressSendInTile(id);
    let cleared = false;
    for (let round = 0; round < 2 && !cleared; round++) {
      for (let i = 0; i < 6 && !cleared; i++) {
        await sleep(700);
        cleared = await composerCleared(id);
      }
      // Re-press only (never refill): if the first press did send, the
      // composer is empty and this round never runs; if text remains,
      // pressing again cannot duplicate.
      if (!cleared && round === 0) press = await pressSendInTile(id);
    }
    logEvent('mirror', id,
      `message to Muse ${id}: filled yes, send ${press.clicked ? 'pressed via ' + press.via : 'not found'}, composer cleared ${cleared ? 'yes' : 'no'}`);
    if (press.clicked && cleared) return { ok: true, sent: true, filled: true, reason: null };
    return { ok: false, sent: false, filled: true,
      reason: press.clicked ? 'send-not-confirmed' : 'no-send-button' };
  } finally {
    // A hidden account woken only for this message sleeps again
    // (unless it is Always-Allow-ON in rotation or became shown).
    if (wasHidden && !alwaysAllow.has(id) && !mirrorLeasedIds.has(id)) sleepAccountView(id, 'mirror message done');
  }
}

// ------------------------------------------------- v1.0.35 chat history
// Whitelist extraction from the tile DOM (history.js): message text,
// role user/assistant, timestamp if present, thread identity from URL.
// Diagnostics log the matched strategy + counts ONLY (never message
// text), so a real-PC run shows which selector strategy works on
// muse.ai. Unavailable (asleep/logged-out/not-loaded/nothing found)
// is reported plainly; messages are never faked.
function mirrorProfileId(id) { return 'muse-' + id; }
// v1.0.76: bounded executeJavaScript for history extract/scan — a
// wedged renderer must not hang extraction (and its busy lease)
// forever. 8s cap; callers treat rejection as a failed read.
function execJsTimeout(view, script, ms) {
  const cap = ms || 8000;
  let timer = null;
  return Promise.race([
    view.webContents.executeJavaScript(script),
    new Promise((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error('executeJavaScript timeout ' + cap + 'ms')), cap);
      if (timer.unref) timer.unref();
    }),
  ]).finally(() => { if (timer) clearTimeout(timer); });
}
// v1.0.76 open-recent-chat budget: negative cache 5min/profile after
// a no-links/error attempt (live-sync polls must not re-run the long
// opener/route hunt every 6s), max 6 attempts/hour/profile, and one
// hunt at a time across profiles.
const recentFallbackFailAt = {}; // id -> ms
const historyReloadAt = {}; // v1.0.78 id -> ms, tile-reload cooldown
const recentFallbackAttempts = {}; // id -> [ms]
let recentFallbackRunning = 0;
function recentFallbackBudget(id) {
  const t = Date.now();
  if (recentFallbackRunning >= 1) return 'busy';
  if (t - (recentFallbackFailAt[id] || 0) < 5 * 60 * 1000) return 'recent-negative-cache';
  const recent = (recentFallbackAttempts[id] || []).filter(x => t - x < 3600000);
  recentFallbackAttempts[id] = recent;
  if (recent.length >= 6) return 'recent-negative-cache';
  return null;
}
// v1.0.77 extraction parallel cap: at most 2 extractions run at once
// (state fetch used to fire every live tile in parallel). Extra
// callers queue; per-profile coalescing above still applies first.
let extractRunning = 0;
const extractQueue = [];
function acquireExtractSlot() {
  if (extractRunning < 2) { extractRunning += 1; return Promise.resolve(); }
  return new Promise(resolve => extractQueue.push(resolve));
}
function releaseExtractSlot() {
  const next = extractQueue.shift();
  if (next) next(); // slot transfers, count unchanged
  else extractRunning = Math.max(0, extractRunning - 1);
}
// v1.0.87 history backfill need: no stored assistant message yet
// (the 10/11 extracted-0 accounts) and not a login wall. Only then
// may a BACKGROUND wake (rotation/tier/timer, hidden parked tile)
// open the most recent chat — recentChatGuard still blocks any
// visible/busy/user-thread/needs-login tile, and the hunt budget
// (1 at a time, 5min negative cache, 6/hr) still applies. Before,
// background reads never navigated, so a home tile read 0 forever
// and only an explicit web thread open per account could fix it.
function historyNeedsBackfill(id) {
  const snap = historyStore.snapshot(mirrorProfileId(id));
  return !snap.storedHasAssistant && !snap.needsLogin
    && snap.historyReason !== 'needs-login';
}
async function extractHistory(id, { wake = false, source = 'timer', recentFallback } = {}) {
  // v1.0.76: open-recent-chat fallback for explicit thread opens;
  // v1.0.87 also for background wakes of zero-history accounts
  // (callers pass recentFallback=historyNeedsBackfill(id)).
  if (recentFallback == null) recentFallback = source === 'thread';
  // Coalesce concurrent extractions for the same profile; sequential
  // fetches each re-extract (v1.0.43: never serve cached empty).
  // v1.0.64: a wake/thread open must not ride an in-flight state/timer
  // extraction (wake:false marks a sleeping tile tile-asleep and
  // returns empty) — it chains a fresh waking extraction after it.
  const existing = mirrorHistoryInFlight.get(id);
  if (existing) {
    if ((wake || source === 'thread') && !existing.wake && existing.source !== 'thread') {
      return existing.promise.catch(() => {}).then(() => extractHistory(id, { wake, source, recentFallback }));
    }
    return existing.promise;
  }
  const run = (async () => {
    await acquireExtractSlot();
    try { return await extractHistoryInner(id, { wake, source, recentFallback }); }
    finally { releaseExtractSlot(); }
  })();
  const entry = { promise: run, wake, source };
  mirrorHistoryInFlight.set(id, entry);
  try { return await run; } finally {
    if (mirrorHistoryInFlight.get(id) === entry) mirrorHistoryInFlight.delete(id);
  }
}
// v1.0.69 open-most-recent-chat, robustly. Caller has already passed
// recentChatGuard (home/new-chat only, no user/stored thread, tile
// not in front of the owner, not busy, not needs-login); this helper
// re-checks visibility/busy before every candidate so a tile the
// owner opens mid-flight is never navigated away. Deep-DOM scan
// (shadow/iframe) -> sidebar/menu/history opener + re-scan when no
// navigable link -> direct loadURL of a host-validated same-origin
// conversation href -> real-input click fallback at the element
// centre -> next candidate, until the path leaves home or assistant
// messages appear. Diag is counts/method/result/coarse-path ONLY;
// candidate hrefs never enter logs or diag.
// v1.0.75 parked-view activation: live diag bodyTextLen=93,
// overlay=0, opener clicks had no effect — the tray/offscreen tile
// was occluded (visibilityState hidden, rAF throttled, SPA barely
// rendered). Park FULL-SIZE offscreen, assert visible, disable
// throttling, focus the view, CDP focus-emulation + lifecycle
// active, and in-page visible/focus emulation, then let it render.
async function activateParkedView(id, view, diag) {
  try {
    const inFront = visibleIds().includes(id) && !!win && win.isVisible() && !win.isMinimized();
    if (!inFront) {
      try { view.setBounds(HIDDEN_OFFSCREEN_BOUNDS); } catch {}
      try { view.setVisible(true); } catch {}
    }
    try { view.webContents.setBackgroundThrottling(false); } catch {}
    // OS focus only when the window is hidden/tray — never steal the
    // owner's keyboard while they use a shown tile. CDP focus
    // emulation below gives the page focus either way.
    if (!win || !win.isVisible() || win.isMinimized() || inTray) {
      try { view.webContents.focus(); } catch {}
    }
    try {
      const dbg = view.webContents.debugger;
      if (!dbg.isAttached()) dbg.attach('1.3');
      await dbg.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => {});
      await dbg.sendCommand('Page.setWebLifecycleState', { state: 'active' }).catch(() => {});
    } catch {}
    let ok = false;
    try {
      const r = await execJsTimeout(view, mirrorHistory.activateScript());
      ok = !!(r && (r.visibility === 'visible' || r.focused || r.raf));
    } catch {}
    if (diag) diag.clickLog.push(ok ? 'activate:ok' : 'activate:fail');
    await sleep(900); // let the SPA render after becoming visible
    return ok;
  } catch { if (diag) diag.clickLog.push('activate:fail'); return false; }
}
async function openRecentChat(id, view, norm, scoreOf, opts = {}) {
  // v1.0.84 foregroundHistory: explicit web open on a shown
  // foreground tile may navigate home->recent chat (zero blocks/
  // messages guard already passed); typing re-checked per step.
  const foreground = !!opts.foregroundHistory;
  // v1.0.76: never hunt while approval/send work owns this tile, and
  // never navigate away from a composer the owner is typing in.
  const busySkip = () => pendingCountdowns.has(id) || allowClickInProgress.has(id)
    || huntInProgress.has(id) || sweepInProgress.has(id)
    || returnInProgress.has(id) || sendInProgress.has(id) || remoteLoginIds.has(id);
  const diag = { links: 0, method: 'none', result: 'no-links', finalPath: '/', navButtons: 0, navLabels: [], routesTried: 0, routeHit: null, navVisible: 0, domTotal: 0, domButtons: 0, domAnchors: 0, domFrames: 0, domShadow: 0, bodyTextLen: 0, readyState: '', hostClass: 'other', clickLog: [], searchOverlay: { containers: 0, inputs: 0, options: 0, links: 0, buttons: 0, items: 0, visible: 0 } };
  let best = norm;
  const tileInFront = () => visibleIds().includes(id) && !!win && win.isVisible() && !win.isMinimized();
  const tileBlocks = () => tileInFront() && !foreground;
  const currentPathClass = () => {
    try { return mirrorHistory.coarsePathClass(new URL(view.webContents.getURL()).pathname); }
    catch { return best.path || '/'; }
  };
  const readOnce = async () => {
    const raw = await execJsTimeout(view, mirrorHistory.extractorScript());
    const read = mirrorHistory.normalizeExtraction(raw);
    if (scoreOf(read) > scoreOf(best)) best = read;
    // v1.0.82 assistant actually extracted here: this URL (even SPA
    // root) is a proven conversation return target.
    if ((read.messages || []).some(m => m.role === 'assistant')) {
      try { noteLastGoodChatUrl(id, view.webContents.getURL(), 'assistant extracted', { assistantFound: true }); } catch {}
    }
    return read;
  };
  // v1.0.82 a conversation is FOUND when assistant messages or any
  // message blocks are visible — stop hunting at once; never
  // route-probe or return home away from a found conversation.
  const foundConversation = () => (best.messages || []).some(m => m.role === 'assistant')
    || (best.messageBlocks || 0) > 0;
  const settled = () => foundConversation()
    || !['/', ''].includes(currentPathClass());
  const scan = async () => {
    const raw = await execJsTimeout(view, mirrorHistory.recentScanScript());
    const links = (raw && Array.isArray(raw.links) ? raw.links : [])
      .map((l, i) => ({
        ord: Number.isInteger(l && l.ord) ? l.ord : i,
        visible: !!(l && l.visible),
        // Host-side same-origin validation; invalid/external hrefs
        // are dropped entirely (never navigated, never clicked).
        href: l && l.href ? mirrorHistory.validateRecentHref(l.href, museHomeUrl()) : null,
        hadHref: !!(l && l.href),
      }))
      .filter(l => !l.hadHref || l.href);
    diag.links = Math.max(diag.links, links.length);
    if (raw && raw.nav) { diag.navButtons = Math.max(diag.navButtons, Number(raw.nav.buttons) || 0);
      diag.navLabels = mirrorHistory.normalizeNavLabels([...(diag.navLabels || []), ...(raw.nav.labels || [])]); diag.navVisible = Math.max(diag.navVisible, Number(raw.nav.visible) || 0); }
    if (raw && raw.dom) { for (const k of ['domTotal','domButtons','domAnchors','domFrames','domShadow','bodyTextLen']) diag[k] = Math.max(diag[k], Number(raw.dom[k]) || 0);
      if (raw.dom.readyState) diag.readyState = raw.dom.readyState;
      if (raw.dom.hostClass) diag.hostClass = raw.dom.hostClass; }
    if (raw && raw.overlay) { for (const k of Object.keys(diag.searchOverlay))
      diag.searchOverlay[k] = Math.max(diag.searchOverlay[k], Number(raw.overlay[k]) || 0); }
    return { links, sidebar: raw && raw.sidebar ? raw.sidebar : null };
  };
  const realClick = async (x, y) => {
    // v1.0.75 click coordinates: clamp into the parked view's own
    // bounds (1000x750); out-of-view coords hit nothing.
    let bw = 1000, bh = 750;
    try { const b = view.getBounds(); if (b && b.width > 0) bw = b.width; if (b && b.height > 0) bh = b.height; } catch {}
    const cx = Math.min(Math.max(Math.round(Number(x) || 0), 2), Math.max(2, bw - 2));
    const cy = Math.min(Math.max(Math.round(Number(y) || 0), 2), Math.max(2, bh - 2));
    if (!win || !win.isVisible() || win.isMinimized() || inTray) {
      try { view.webContents.focus(); } catch {}
    }
    view.webContents.sendInputEvent({ type: 'mouseMove', x: cx, y: cy });
    await sleep(150);
    view.webContents.sendInputEvent({ type: 'mouseDown', x: cx, y: cy, button: 'left', clickCount: 1 });
    await sleep(150);
    view.webContents.sendInputEvent({ type: 'mouseUp', x: cx, y: cy, button: 'left', clickCount: 1 });
  };
  try {
    if (busySkip()) { diag.result = 'error'; diag.clickLog.push('activate:fail'); return { norm: best, diag }; }
    try { const st = await pageState(id); if (st && st.typing) { diag.result = 'error'; return { norm: best, diag }; } } catch {}
    // v1.0.75 activate the parked view first, then wait longer for
    // the SPA body to actually render (live bodyTextLen=93) before
    // scanning/clicking openers.
    const activated = await activateParkedView(id, view, diag);
    for (const waitMs of [0, 1800, 2800, 4200]) {
      if (waitMs) await sleep(waitMs);
      if (!views.has(id) || tileBlocks() || remoteLoginIds.has(id) || busySkip()) break;
      const probe = await scan();
      diag.clickLog.push('body:' + Math.min(9999999, diag.bodyTextLen || 0));
      if ((diag.bodyTextLen || 0) >= 500 || probe.links.length) break;
      await activateParkedView(id, view, null);
    }
    // v1.0.76: activation failed AND the DOM reads empty — the parked
    // view is wedged/blank. Reload home ONCE and re-probe; if still
    // empty, abort (opener/route clicks on a blank view only strand
    // the tile and burn the budget).
    if (!activated && !(diag.domTotal > 0) && views.has(id)
        && !tileBlocks() && !remoteLoginIds.has(id) && !busySkip()) {
      diag.clickLog.push('home:clicked');
      try { view.webContents.loadURL(museHomeUrl()); await sleep(3000); } catch {}
      if (views.has(id)) { await activateParkedView(id, view, null); await scan(); }
      if (!(diag.domTotal > 0)) {
        diag.result = 'error'; diag.method = 'none';
        diag.finalPath = currentPathClass();
        return { norm: best, diag };
      }
    }
    if (busySkip()) { diag.result = 'error'; diag.finalPath = currentPathClass(); return { norm: best, diag }; }
    // v1.0.73 return home first: route probes/opener clicks may have
    // stranded this hidden tile on /other (guard now allows zero-
    // block tiles there). Home is where Search/Chat/sidebar openers
    // live; never navigate a tile in front of the owner or login.
    if (!['/', '/chat', ''].includes(currentPathClass())
        && currentPathClass() !== '/login' && currentPathClass() !== '/settings'
        && !tileBlocks() && !remoteLoginIds.has(id) && !best.needsLogin) {
      diag.clickLog.push('home:clicked');
      try { view.webContents.loadURL(museHomeUrl()); await sleep(2000); } catch {}
      if (views.has(id)) await readOnce();
    }
    let { links, sidebar } = await scan();
    let via = null;
    const clickOpener = async (kind) => {
      const loc = await execJsTimeout(view, mirrorHistory.recentNavScript(kind, false));
      if (loc && loc.nav) { diag.navButtons = Math.max(diag.navButtons, Number(loc.nav.buttons) || 0);
        diag.navLabels = mirrorHistory.normalizeNavLabels([...diag.navLabels, ...(loc.nav.labels || [])]); diag.navVisible = Math.max(diag.navVisible, Number(loc.nav.visible) || 0); }
      if (loc && loc.dom) { for (const k of ['domTotal','domButtons','domAnchors','domFrames','domShadow','bodyTextLen']) diag[k] = Math.max(diag[k], Number(loc.dom[k]) || 0); if (loc.dom.readyState) diag.readyState = loc.dom.readyState; if (loc.dom.hostClass) diag.hostClass = loc.dom.hostClass; }
      if (!loc || !loc.found) { diag.clickLog.push(kind + ':missing'); return false; }
      diag.clickLog.push(kind + ':found');
      if (loc.x != null && loc.y != null) await realClick(loc.x, loc.y);
      else await execJsTimeout(view, mirrorHistory.recentNavScript(kind, true));
      diag.clickLog.push(kind + ':clicked');
      await sleep(2200); // v1.0.75 wait longer for overlay/sidebar render
      return true;
    };
    // v1.0.72: click an opener, re-scan, log links-after (counts only).
    const tryOpener = async (kind) => {
      if (!views.has(id) || tileBlocks() || remoteLoginIds.has(id)) return null;
      if (foreground && await ownerTyping()) return null;
      if (foundConversation()) return [];
      if (!await clickOpener(kind)) return null;
      let again = await scan();
      // v1.0.82 re-extract after EVERY opener click: the click itself
      // may open the recent conversation directly (links=0 because we
      // are already in it) — continuing to click/route-probe/home
      // navigated away from the found chat.
      await readOnce();
      diag.clickLog.push('extract:' + ((best.messages || []).some(m => m.role === 'assistant')
        ? 'assistant' : (best.messageBlocks || 0) > 0 ? 'blocks' : 'none'));
      if (foundConversation()) return [];
      // v1.0.75 real click had no effect on the parked view (no
      // links, overlay still 0): fall back to a DOM click on the
      // same opener and re-scan.
      if (!again.links.length && !(diag.searchOverlay.items + diag.searchOverlay.options + diag.searchOverlay.links)) {
        try {
          await execJsTimeout(view, mirrorHistory.recentNavScript(kind, true));
          diag.clickLog.push(kind + ':dom');
          await sleep(2200);
          again = await scan();
          await readOnce();
          diag.clickLog.push('extract:' + ((best.messages || []).some(m => m.role === 'assistant')
            ? 'assistant' : (best.messageBlocks || 0) > 0 ? 'blocks' : 'none'));
          if (foundConversation()) return [];
        } catch {}
      }
      diag.clickLog.push(kind + ':links' + again.links.length);
      if (kind === 'search') diag.clickLog.push('search:ov' + (diag.searchOverlay.items + diag.searchOverlay.options + diag.searchOverlay.links));
      return again.links;
    };
    // v1.0.82 standalone opener (more/hamburger/sidebar): click,
    // re-extract, report whether a conversation is now visible.
    const clickAndExtract = async (kind) => {
      if (foundConversation()) return true;
      if (!await clickOpener(kind)) return false;
      await readOnce();
      diag.clickLog.push('extract:' + ((best.messages || []).some(m => m.role === 'assistant')
        ? 'assistant' : (best.messageBlocks || 0) > 0 ? 'blocks' : 'none'));
      return foundConversation();
    };
    const ownerTyping = async () => { try { const st = await pageState(id); return !!(st && st.typing); } catch { return false; } };
    const pressEsc = async () => {
      try {
        view.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
        view.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
        await sleep(500);
      } catch {}
    };
    // v1.0.70 links=0 on home: sidebar opener guesses missed. Try in
    // order: labelled sidebar, hamburger/icon-only top-left, bottom
    // More -> Activity/Chats/History entry, bottom Chat. Re-scan
    // after each; stop as soon as conversation links appear.
    if (!links.some(l => l.href) && !tileBlocks() && !remoteLoginIds.has(id)) {
      // v1.0.72 order: Search first (recent-chats list/palette),
      // then bottom Chat, then More -> Activity, then hamburger ->
      // Activity, then labelled sidebar. Esc between overlays so a
      // toggle is never clicked twice shut. 'new chat' no longer
      // matches 'chat' (longest-label-first in navLabelOf).
      let got = await tryOpener('search');
      if (foundConversation()) { via = 'search'; }
      else if (got && got.length) { links = got; via = 'search'; }
      // v1.0.75 keyboard shortcuts: search click produced no overlay
      // on the parked view — try Ctrl+K / Ctrl+Shift+K (command
      // palette) with the view focused, Esc between attempts.
      if (!links.length && !foundConversation() && !tileBlocks() && !remoteLoginIds.has(id)) {
        for (const [token, mods] of [['ctrlk', ['control']], ['ctrlshiftk', ['control', 'shift']]]) {
          if (links.length || foundConversation() || !views.has(id)) break;
          try {
            await activateParkedView(id, view, null);
            view.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'K', modifiers: mods });
            await sleep(120);
            view.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'K', modifiers: mods });
            diag.clickLog.push('key:' + token);
            await sleep(2400);
            const again = await scan();
            diag.clickLog.push('key:links' + again.links.length);
            diag.clickLog.push('key:ov' + (diag.searchOverlay.items + diag.searchOverlay.options + diag.searchOverlay.links));
            // v1.0.82 re-extract after keyboard too; stop if found.
            await readOnce();
            diag.clickLog.push('extract:' + ((best.messages || []).some(m => m.role === 'assistant')
              ? 'assistant' : (best.messageBlocks || 0) > 0 ? 'blocks' : 'none'));
            if (foundConversation()) { via = 'key'; break; }
            if (again.links.length) { links = again.links; via = 'key'; break; }
            await pressEsc();
          } catch {}
        }
      }
      if (!links.length && !foundConversation()) {
        await pressEsc();
        got = await tryOpener('chat');
        if (foundConversation()) { via = 'chat'; }
        else if (got && got.length) { links = got; via = 'chat'; }
      }
      if (!links.length && !foundConversation() && await clickAndExtract('more')) {
        via = 'more';
      } else if (!links.length && !foundConversation()) {
        got = await tryOpener('activity');
        if (foundConversation()) { via = 'more'; }
        else if (got && got.length) { links = got; via = 'more'; }
        else { const again = await scan(); diag.clickLog.push('more:links' + again.links.length);
          if (again.links.length) { links = again.links; via = 'more'; } }
      }
      if (!links.length && !foundConversation() && await clickAndExtract('hamburger')) {
        via = 'menu';
      } else if (!links.length && !foundConversation()) {
        got = await tryOpener('activity');
        if (foundConversation()) { via = 'menu'; }
        else if (got && got.length) { links = got; via = 'menu'; }
        else { const again = await scan(); diag.clickLog.push('hamburger:links' + again.links.length);
          if (again.links.length) { links = again.links; via = 'menu'; } }
      }
      if (!links.length && !foundConversation() && sidebar) {
        diag.clickLog.push('sidebar:found');
        if (sidebar.x != null && sidebar.y != null) await realClick(sidebar.x, sidebar.y);
        else await execJsTimeout(view, mirrorHistory.recentSidebarScript(true));
        diag.clickLog.push('sidebar:clicked');
        await sleep(1200);
        const again = await scan();
        diag.clickLog.push('sidebar:links' + again.links.length);
        await readOnce(); // v1.0.82 re-extract; stop if found
        diag.clickLog.push('extract:' + ((best.messages || []).some(m => m.role === 'assistant')
          ? 'assistant' : (best.messageBlocks || 0) > 0 ? 'blocks' : 'none'));
        if (foundConversation()) { via = 'sidebar'; }
        else if (again.links.length) { links = again.links; via = 'sidebar'; }
      }
    }
    // Validated route probes: same-origin allowlisted list routes
    // only. A route counts only if it yields conversation links or
    // assistant messages; login/other/no-link routes are abandoned
    // and the tile returns home if nothing works.
    if (!links.length && !foundConversation() && !tileBlocks() && !remoteLoginIds.has(id) && !best.needsLogin) {
      for (const route of mirrorHistory.RECENT_ROUTES) {
        if (!views.has(id) || tileBlocks() || remoteLoginIds.has(id)) break;
        const url = mirrorHistory.validateRecentRoute(route, museHomeUrl());
        if (!url || !isGoodMuseUrl(url)) continue;
        diag.routesTried++;
        try { view.webContents.loadURL(url); } catch { continue; }
        await sleep(3200); // v1.0.75 wait longer
        if (!views.has(id)) break;
        const read = await readOnce();
        if (read.needsLogin) break;
        const again = await scan();
        if ((best.messages || []).some(m => m.role === 'assistant')) {
          via = 'route'; diag.routeHit = route; diag.method = 'route'; break;
        }
        if (again.links.length) { links = again.links; via = 'route'; diag.routeHit = route; break; }
      }
      if (!links.length && !foundConversation()
          && views.has(id) && !tileBlocks()) {
        try { view.webContents.loadURL(museHomeUrl()); await sleep(1200); } catch {}
      }
    }
    if (!links.length) {
      // v1.0.82 found via opener/keyboard: navigated, method names it.
      if (foundConversation() && via) diag.method = via + '+click';
      else if (diag.method !== 'route') diag.method = 'none';
      diag.result = foundConversation() ? 'navigated' : 'no-links';
      diag.finalPath = currentPathClass();
      return { norm: best, diag };
    }
    for (const cand of links.slice(0, 3)) {
      if (!views.has(id) || tileBlocks() || remoteLoginIds.has(id)) break;
      if (best.needsLogin) break;
      let method = null;
      if (cand.href && isGoodMuseUrl(cand.href)) {
        method = via ? via + '+nav' : 'nav';
        diag.method = method;
        try { view.webContents.loadURL(cand.href); } catch { method = null; }
        if (method) {
          await sleep(3200);
          if (!views.has(id)) break;
          await readOnce();
          if (!settled()) { await sleep(4000); if (views.has(id)) await readOnce(); }
        }
      }
      // Click fallback: no href, nav threw, or SPA stayed home.
      if (!settled() && views.has(id) && !tileBlocks() && !remoteLoginIds.has(id)
          && currentPathClass() !== '/login') {
        try {
          // Re-scan so ord matches the current DOM (post-sidebar/nav).
          const fresh = await scan();
          const target = (cand.href
            ? fresh.links.find(l => l.href === cand.href)
            : fresh.links.find(l => !l.href)) || fresh.links[0];
          if (target) {
            const loc = await execJsTimeout(view,
              mirrorHistory.recentClickScript(target.ord));
            if (loc && loc.found && loc.x != null && loc.y != null) {
              await realClick(loc.x, loc.y);
              method = via ? via + '+click' : 'click';
            } else if (loc && loc.domClicked) {
              method = via ? via + '+click' : 'click';
            }
            if (method && method !== diag.method) diag.method = method;
            if (method) {
              await sleep(2200);
              if (!views.has(id)) break;
              await readOnce();
              if (!settled()) { await sleep(2500); if (views.has(id)) await readOnce(); }
            }
          }
        } catch {}
      }
      if (settled()) break;
    }
    diag.finalPath = currentPathClass() || best.path || '/';
    diag.result = settled() ? 'navigated'
      : diag.links > 0 ? 'still-home' : 'no-links';
    if (diag.result === 'no-links') diag.method = 'none';
    return { norm: best, diag };
  } catch (e) {
    diag.result = 'error';
    try { diag.finalPath = currentPathClass(); } catch { diag.finalPath = '/'; }
    logEvent('mirror-history', id,
      `Muse ${id} recent-chat open failed links=${diag.links} method=${diag.method} (${(e && e.message) || e})`);
    return { norm: best, diag };
  }
}
async function extractHistoryInner(id, { wake = false, source = 'timer', recentFallback = false } = {}) {
  // v1.0.88 approval preempts history: a flagged Always-Allow card
  // must not wait behind repeated background extractions, and
  // extraction must not navigate/reload the tile away from the card.
  // Background reads defer (stored history served as-is); an explicit
  // thread open still reads, but its navigation fallbacks yield below.
  const approvalYield = () => {
    const acc = ACCOUNTS.find(a => a.id === id);
    return !!(acc && acc.needsAllow && alwaysAllow.has(id));
  };
  if (source !== 'thread' && approvalYield()) {
    return historyStore.snapshot(mirrorProfileId(id));
  }
  mirrorHistoryFetchGate.stamp(id);
  const pid = mirrorProfileId(id);
  const wasHidden = !visibleIds().includes(id);
  const wasSleeping = !views.has(id) || viewLoadState(id).status !== 'loaded';
  if (wasSleeping) {
    if (!wake) {
      return historyStore.markUnavailable(pid,
        viewLoadState(id).status === 'failed' ? 'tile-failed' : 'tile-asleep');
    }
    // Explicit open from a paired device: wake the tile (login retained
    // in its partition), extract, then let it sleep again if hidden OFF.
    if (!await ensureViewLoaded(id, 'mirror history')) {
      return historyStore.markUnavailable(pid, 'tile-failed');
    }
  }
  historyExtractIds.add(id); // v1.0.65 park full-size before reading
  try {
    const view = views.get(id);
    if (!view) return historyStore.markUnavailable(pid, 'tile-asleep');
    layoutViews({ push: false });
    // v1.0.75 visible/focus emulation for parked tiles before reading
    if (!visibleIds().includes(id) || !win || !win.isVisible() || win.isMinimized()) {
      await activateParkedView(id, view, null);
    }
    try {
      const b = view.getBounds();
      if (!b || b.width < 200 || b.height < 200) await sleep(350); // let layout/render settle
    } catch {}
    // v1.0.56 open-with-live-sync retry: a just-woken/just-loaded tile
    // often has no rendered history on the first read. On a thread open
    // retry briefly (2 more reads, spaced) before declaring empty /
    // not-loaded, so real messages return instead of a bare empty chat.
    // A connected-empty read on a long-loaded tile is truly empty: no
    // retry delay. Live-sync polls (source thread, already loaded with
    // messages) return on the first read as before.
    // v1.0.65: longer wait/retry until messages (or assistant) appear
    // or timeout — SPA conversation fetch + virtual-list render can
    // take well past the old 1.2s+2.5s, and a connected-empty read on
    // a long-loaded tile was never retried at all. Best read wins;
    // transient reads are still never applied to the store.
    const retryDelays = (source === 'thread' || wake)
      ? [900, 1800, 3200, 5000] : [1500];
    const storedBefore = historyStore.snapshot(pid).storedMessageCount || 0;
    let norm = null; let snap = null; let attempts = 0;
    const scoreOf = n => (n.messages || []).length
      + ((n.messages || []).some(m => m.role === 'assistant') ? 100 : 0);
    for (let attempt = 0; ; attempt++) {
      attempts = attempt + 1;
      const raw = await execJsTimeout(view, mirrorHistory.extractorScript());
      const read = mirrorHistory.normalizeExtraction(raw);
      if (!norm || scoreOf(read) >= scoreOf(norm)) norm = read;
      const hasAssistant = (norm.messages || []).some(m => m.role === 'assistant');
      if (hasAssistant && norm.messages.length >= 2) break;
      const loadedAt = viewLoadState(id).loadedAt || 0;
      const justLoaded = loadedAt && Date.now() - loadedAt < 60000;
      const retryable = attempt < retryDelays.length && !hasAssistant && (
        attempt < 1 || justLoaded || wasSleeping || !read.connected
        || read.populatedLooking || read.messageBlocks > 0 || storedBefore > 0);
      if (!retryable) break;
      // Virtualized list: nudge the chat scroller to the bottom so
      // the latest turns mount — only while the tile is not shown
      // (never yank a tile the owner is looking at).
      if (!visibleIds().includes(id) || !win || !win.isVisible() || win.isMinimized() || source === 'thread') {
        try {
          await execJsTimeout(view, `(() => {
            const els = [...document.querySelectorAll('*')].filter(e =>
              e.scrollHeight > e.clientHeight + 100 && e.clientHeight > 100);
            els.sort((a, b) => b.scrollHeight - a.scrollHeight);
            if (els[0]) { els[0].scrollTop = els[0].scrollHeight; return true; }
            return false; })()`);
        } catch {}
      }
      await sleep(retryDelays[attempt]);
      if (!views.has(id) || approvalYield()) break; // v1.0.88 yield to approval
      layoutViews({ push: false }); // re-assert full-size parking
    }
    // v1.0.66 fallbacks, v1.0.67 guarded: (1) open-most-recent-chat
    // ONLY from a home/new-chat tile with no conversation visible,
    // no user-opened/stored thread, tile not in front of the owner
    // (v1.0.66 clicked unconditionally and could hijack an open
    // conversation/thread to a different chat); (2) CDP AX tree,
    // composer-INDEPENDENT (v1.0.66 gated on hasComposer, excluding
    // exactly the unrecognised-composer tiles), still needs-login/
    // intro guarded. Guard verdict is counts-only in historyDiag.
    if (!(norm.messages || []).some(m => m.role === 'assistant')) {
      const storedSnap = historyStore.snapshot(pid);
      const budgetReason = recentFallback ? recentFallbackBudget(id) : 'background-no-fallback';
      const guard = mirrorHistory.recentChatGuard(norm, {
        foregroundHistory: source === 'thread',
        userThreadKey: storedSnap.threadKey,
        tileVisible: visibleIds().includes(id) && !!win && win.isVisible() && !win.isMinimized(),
        // v1.0.76: sweep/hunt/countdown/send/return all block the hunt
        busy: approvalYield() || remoteLoginIds.has(id) || pendingCountdowns.has(id)
          || allowClickInProgress.has(id) || huntInProgress.has(id)
          || sweepInProgress.has(id) || returnInProgress.has(id)
          || sendInProgress.has(id),
      });
      norm = { ...norm, recentGuard: guard.allow && budgetReason ? budgetReason : guard.reason };
      if (guard.allow && !budgetReason) {
        recentFallbackAttempts[id] = [...(recentFallbackAttempts[id] || []), Date.now()];
        recentFallbackRunning += 1;
        // v1.0.69: deep scan + sidebar opener + direct navigation /
        // real-input click, multiple candidates (openRecentChat).
        // Diag counts/method/result/coarse-path only.
        let opened;
        try { opened = await openRecentChat(id, view, norm, scoreOf, { foregroundHistory: source === 'thread' }); }
        finally { recentFallbackRunning = Math.max(0, recentFallbackRunning - 1); }
        if (opened.diag.result === 'navigated'
            || (opened.norm.messages || []).some(m => m.role === 'assistant')) {
          delete recentFallbackFailAt[id];
        } else {
          recentFallbackFailAt[id] = Date.now(); // 5min negative cache
        }
        norm = { ...opened.norm, recentGuard: guard.reason,
          recentAttempt: { links: opened.diag.links, method: opened.diag.method, navButtons: opened.diag.navButtons, navLabels: opened.diag.navLabels, routesTried: opened.diag.routesTried, routeHit: opened.diag.routeHit, navVisible: opened.diag.navVisible, domTotal: opened.diag.domTotal, domButtons: opened.diag.domButtons, domAnchors: opened.diag.domAnchors, domFrames: opened.diag.domFrames, domShadow: opened.diag.domShadow, bodyTextLen: opened.diag.bodyTextLen, readyState: opened.diag.readyState, hostClass: opened.diag.hostClass, clickLog: opened.diag.clickLog, searchOverlay: opened.diag.searchOverlay },
          recentResult: { result: opened.diag.result, finalPath: opened.diag.finalPath } };
        logEvent('mirror-history', id,
          `Muse ${id} recent-chat guard=${guard.reason} links=${opened.diag.links} method=${opened.diag.method} result=${opened.diag.result} finalPath=${opened.diag.finalPath} navButtons=${opened.diag.navButtons} navLabels=${(opened.diag.navLabels || []).join(',')} routesTried=${opened.diag.routesTried} routeHit=${opened.diag.routeHit || 'none'} navVisible=${opened.diag.navVisible} domTotal=${opened.diag.domTotal} domButtons=${opened.diag.domButtons} domAnchors=${opened.diag.domAnchors} domFrames=${opened.diag.domFrames} domShadow=${opened.diag.domShadow} bodyTextLen=${opened.diag.bodyTextLen} readyState=${opened.diag.readyState || 'none'} hostClass=${opened.diag.hostClass} clicks=${(opened.diag.clickLog || []).join(',')} overlay=${JSON.stringify(opened.diag.searchOverlay)} messages=${(norm.messages || []).length}`);
      } else {
        logEvent('mirror-history', id, `Muse ${id} recent-chat fallback skipped (guard=${norm.recentGuard})`);
      }
    }

    // v1.0.78 tile-reload retry: still zero assistant after the
    // extraction retries AND the recent-chat fallback — the SPA is
    // likely wedged/blank (AiSolution). On an explicit thread/wake
    // open only, reload the tile ONCE (current good muse URL, else
    // last-good/home; never login/settings, never a tile in front
    // of the owner, never busy approval/send/hunt/remote-login,
    // never needs-login), then re-extract with retries. Counts-only
    // diag token reload=ok/fail/cooldown/visible/busy/login;
    // per-profile cooldown (reloadGuard) stops live-sync loops.
    if (!(norm.messages || []).some(m => m.role === 'assistant')) {
      let ownerTypingNow = false;
      try { const st = await pageState(id); ownerTypingNow = !!(st && st.typing); } catch {}
      const guard = mirrorHistory.reloadGuard({
        foregroundHistory: source === 'thread',
        explicit: source === 'thread' || wake,
        hasAssistant: false,
        tileVisible: visibleIds().includes(id) && !!win && win.isVisible() && !win.isMinimized(),
        busy: approvalYield() || ownerTypingNow || remoteLoginIds.has(id) || pendingCountdowns.has(id)
          || allowClickInProgress.has(id) || huntInProgress.has(id)
          || sweepInProgress.has(id) || returnInProgress.has(id)
          || sendInProgress.has(id),
        needsLogin: !!norm.needsLogin || !!norm.loginPage,
        lastReloadAt: historyReloadAt[id] || 0,
      });
      if (!guard.allow) {
        if (guard.reason !== 'background') norm = { ...norm, reload: guard.reason };
      } else {
        historyReloadAt[id] = Date.now(); // stamp first: once, no loop
        let reloadToken = 'fail';
        try {
          let target = lastGoodOrHome(id);
          try {
            const cur = view.webContents.getURL();
            const cls = mirrorHistory.coarsePathClass(cur);
            if (isGoodMuseUrl(cur) && cls !== '/login' && cls !== '/settings') target = cur;
          } catch {}
          view.webContents.loadURL(target);
          await sleep(3000);
          if (!views.has(id)) throw new Error('view gone after reload');
          layoutViews({ push: false });
          if (!visibleIds().includes(id) || !win || !win.isVisible() || win.isMinimized()) {
            await activateParkedView(id, view, null);
          }
          let best = null;
          for (const waitMs of [0, 1800, 3200]) {
            if (waitMs) await sleep(waitMs);
            if (!views.has(id)) break;
            const read = mirrorHistory.normalizeExtraction(
              await execJsTimeout(view, mirrorHistory.extractorScript()));
            if (!best || scoreOf(read) >= scoreOf(best)) best = read;
            if ((best.messages || []).some(m => m.role === 'assistant')
                && best.messages.length >= 2) break;
            layoutViews({ push: false });
          }
          reloadToken = 'ok';
          if (best && scoreOf(best) >= scoreOf(norm)) {
            norm = { ...best, recentGuard: norm.recentGuard,
              recentAttempt: norm.recentAttempt, recentResult: norm.recentResult,
              reload: reloadToken };
          } else {
            norm = { ...norm, reload: reloadToken };
          }
          // v1.0.84 reload landed home still zero: one foreground
          // recent-chat attempt on the freshly rendered SPA.
          if (source === 'thread' && views.has(id)
              && !(norm.messages || []).some(m => m.role === 'assistant')) {
            const g2 = mirrorHistory.recentChatGuard(norm, {
              foregroundHistory: true,
              tileVisible: visibleIds().includes(id) && !!win && win.isVisible() && !win.isMinimized(),
              busy: approvalYield() || ownerTypingNow || sendInProgress.has(id) || remoteLoginIds.has(id),
            });
            if (g2.allow) {
              const opened2 = await openRecentChat(id, view, norm, scoreOf, { foregroundHistory: true });
              if (scoreOf(opened2.norm) >= scoreOf(norm)) {
                norm = { ...opened2.norm, recentGuard: g2.reason, reload: reloadToken,
                  recentAttempt: { links: opened2.diag.links, method: opened2.diag.method, navButtons: opened2.diag.navButtons, navLabels: opened2.diag.navLabels, routesTried: opened2.diag.routesTried, routeHit: opened2.diag.routeHit, navVisible: opened2.diag.navVisible, domTotal: opened2.diag.domTotal, domButtons: opened2.diag.domButtons, domAnchors: opened2.diag.domAnchors, domFrames: opened2.diag.domFrames, domShadow: opened2.diag.domShadow, bodyTextLen: opened2.diag.bodyTextLen, readyState: opened2.diag.readyState, hostClass: opened2.diag.hostClass, clickLog: opened2.diag.clickLog, searchOverlay: opened2.diag.searchOverlay },
                  recentResult: { result: opened2.diag.result, finalPath: opened2.diag.finalPath } };
              }
            }
          }
        } catch (e) {
          norm = { ...norm, reload: 'fail' };
          logEvent('mirror-history', id,
            `Muse ${id} tile-reload failed (${(e && e.message) || e})`);
        }
        logEvent('mirror-history', id,
          `Muse ${id} tile-reload=${norm.reload} messages=${(norm.messages || []).length} assistant=${(norm.messages || []).filter(m => m.role === 'assistant').length}`);
      }
    }
    if (mirrorHistory.axFallbackAllowed(norm)) {
      try {
        const dbg = view.webContents.debugger;
        if (!dbg.isAttached()) dbg.attach('1.3');
        const ax = await dbg.sendCommand('Accessibility.getFullAXTree');
        const nodes = (ax.nodes || []).map(n => ({
          role: n.role && n.role.value, name: n.name && n.name.value }));
        const msgs = mirrorHistory.axMessages(nodes);
        logEvent('mirror-history', id,
          `Muse ${id} ax-fallback nodes=${nodes.length} messages=${msgs.length}`);
        if (msgs.length) {
          norm = { ...norm, connected: true, reason: null, axUsed: true,
            strategy: norm.strategy === 'none' ? 'text-blocks' : norm.strategy,
            messages: msgs };
        }
      } catch (e) {
        logEvent('mirror-history', id, `Muse ${id} ax-fallback failed (${(e && e.message) || e})`);
      }
    }
    // v1.0.82 assistant extracted: remember this URL as the chat
    // return target (conversation-shaped or proven SPA-root chat).
    if ((norm.messages || []).some(m => m.role === 'assistant')) {
      try { noteLastGoodChatUrl(id, view.webContents.getURL(), 'assistant extracted', { assistantFound: true }); } catch {}
    }
    snap = historyStore.update(pid, norm);
    // v1.0.65 persist extracted history locally when it changes, so
    // the next update/restart serves it stale immediately.
    try {
      // v1.0.78 diag-only accounts persist too (diag sig, at excluded)
      const hsig = `${snap.storedMessageCount}|${snap.preview || ''}|${snap.threadKey}|${JSON.stringify(snap.diag ? { ...snap.diag, at: 0 } : null)}`;
      if (mirrorHistorySavedSig[id] !== hsig) {
        mirrorHistorySavedSig[id] = hsig; saveState();
      }
    } catch {}
    // v1.0.62: persist detected not-logged-in state (intro/landing) so
    // every surface shows Login here; a connected extraction clears it.
    try {
      const acc = ACCOUNTS.find(a => a.id === id);
      if (acc) {
        const want = norm.needsLogin || snap.historyReason === 'needs-login' ? true
          : (norm.connected || snap.historyConnected) ? false : !!acc.needsLogin;
        if (!!acc.needsLogin !== want) {
          acc.needsLogin = want; saveAccounts(); pushState();
          logEvent('mirror', id, `Muse ${id} ${want ? 'not logged in (needs-login detected)' : 'logged in — needs-login cleared'}`);
        }
      }
    } catch {}
    // Name rescan on history load too (generic names re-detect + persist).
    try { scanAccountName(id); } catch {}
    const sig = `${norm.strategy}|${JSON.stringify(norm.counts)}|${snap.messageCount}|${snap.historyConnected}|${snap.historyReason || ''}|${JSON.stringify(norm.parity || {})}`;
    // v1.0.43: every fetch (thread/state) logs [mirror-history] +
    // [mirror-parity] at fetch time, even when unchanged — Hermes saw
    // no new parity line on thread fetches because logging was deduped.
    const isFetch = source === 'thread' || source === 'state';
    if (isFetch || mirrorHistoryLogSig[id] !== sig) {
      mirrorHistoryLogSig[id] = sig;
      logEvent('mirror-history', id,
        `Muse ${id} history strategy=${norm.strategy} counts=${JSON.stringify(norm.counts)} `
        + `messages=${snap.messageCount} connected=${snap.historyConnected}`
        + `${snap.historyReason ? ' reason=' + snap.historyReason : ''} thread=${snap.threadKey === 'main' ? 'main' : 'custom'} fetch=${source} attempts=${attempts} composer=${norm.hasComposer ? 'yes' : 'no'} container=${norm.hasChatContainer ? 'yes' : 'no'} blocks=${norm.messageBlocks} stored=${snap.storedMessageCount}`);
      // Count-only parity (v1.0.42): visibleBlocks/extracted/excluded/
      // roles/depths/heights, allowlisted keys + numbers ONLY (no text,
      // names, URLs), safe to send for owner count comparison.
      logEvent('mirror-parity', id, mirrorHistory.formatParity(norm.parity, `Muse ${id}`));
      // Structure-only diagnostic when no strategy matched: allowlisted
      // structural tokens ONLY (v1.0.41; free-form aria/class/role/tag
      // values collapse to other=N, never message text), so the
      // [mirror-dom] line is safe to send as selector evidence.
      if (norm.strategy === 'none' && norm.domShape) {
        logEvent('mirror-dom', id, `Muse ${id} dom ${mirrorHistory.formatDomShape(norm.domShape, norm.hasComposer)}`);
      }
    }
    return snap;
  } catch (e) {
    logEvent('mirror-history', id, `Muse ${id} history extraction failed (${(e && e.message) || e})`);
    return historyStore.markUnavailable(pid, 'extraction-empty');
  } finally {
    historyExtractIds.delete(id);
    layoutViews({ push: false });
    if (wake && wasHidden && !alwaysAllow.has(id) && !mirrorLeasedIds.has(id)) sleepAccountView(id, 'mirror history done');
  }
}
// Preview/unread refresh: only tiles already live+loaded are read (never
// wake a sleeping tile for a poll), only while a device is paired, so
// idle traffic and RAM stay flat. Full history is fetched per-thread on
// open, not in every state poll.
async function refreshMirrorHistory() {
  if (!loggedIn || startupRamp.active || companionTestMode || !companionServer || !companionStatus.listening) return; // v1.0.86
  const paired = companionServer.mirror && companionServer.mirror.pairedDevices
    ? companionServer.mirror.pairedDevices().length : 0;
  if (!paired) return;
  for (const acc of ACCOUNTS) {
    if (views.has(acc.id) && viewLoadState(acc.id).status === 'loaded') {
      // v1.0.77: the 15s timer obeys the SAME 20s per-profile throttle
      // as state fetch (it used to re-extract every live tile every
      // 15s regardless, on top of state polls).
      if (!mirrorHistoryFetchGate.tryAcquire(acc.id)) continue;
      // Backfill hunt only on a hidden tile: a shown foreground
      // tile is never auto-navigated (explicit web open does that).
      await extractHistory(acc.id, { wake: false, source: 'timer',
        recentFallback: historyNeedsBackfill(acc.id) && !visibleIds().includes(acc.id) });
    } else if (!historyStore.snapshot(mirrorProfileId(acc.id)).historyConnected
        && !historyStore.snapshot(mirrorProfileId(acc.id)).preview) {
      historyStore.markUnavailable(mirrorProfileId(acc.id),
        viewLoadState(acc.id).status === 'failed' ? 'tile-failed' : 'tile-asleep');
    }
  }
}
// v1.0.43 state fetch: re-extract shared LIVE tiles (v1.0.77:
// throttled 20s per profile, extraction capped at 2 parallel) before
// serving state, so cached-empty is never returned
// without an extraction attempt. Sleeping tiles are not woken for a
// poll (tray/RAM caps); they stay honestly tile-asleep, thread fetch wakes.
async function refreshMirrorHistoryForStateFetch() {
  if (!loggedIn || startupRamp.active || companionTestMode) return; // v1.0.86
  // v1.0.87 ONE due live tile per state poll, never all of them:
  // the poll no longer awaits this (companion serves cached state
  // and coalesces), and spreading reads 1-per-3s keeps extraction
  // from competing with approval/rotation for the 2 extract slots.
  // The 15s timer still sweeps every live tile; thread opens and
  // rotation/tier wakes do the zero-history backfill hunt.
  for (const acc of ACCOUNTS) {
    if (!views.has(acc.id) || viewLoadState(acc.id).status !== 'loaded') continue;
    if (!mirrorHistoryFetchGate.tryAcquire(acc.id)) continue;
    await extractHistory(acc.id, { wake: false, source: 'state' }).catch(() => {});
    break;
  }
}
function startMirrorHistoryTimer() {
  if (mirrorHistoryTimer) return;
  mirrorHistoryTimer = setInterval(() => { refreshMirrorHistory().catch(() => {}); }, 15000);
  if (mirrorHistoryTimer.unref) mirrorHistoryTimer.unref();
}
// Narrow state for the companion: names/flags + history preview only.
// Chat text never enters renderer state or diagnostics uploads.
function mirrorStatePayload() {
  return {
    accounts: ACCOUNTS.map(a => {
      const snap = historyStore.snapshot(mirrorProfileId(a.id));
      return {
        id: a.id, profileId: mirrorProfileId(a.id),
        threadId: mirrorProfileId(a.id) + ':main',
        name: accountDisplayName(a), color: a.color,
        needsLogin: !!a.needsLogin || !!snap.needsLogin || snap.historyReason === 'needs-login',
        mirrorShare: true,
        tier: tierOf(a.id),
        preview: snap.preview, previewAt: snap.previewAt, unread: snap.unread,
        historyConnected: snap.historyConnected, historyReason: snap.historyReason,
        previewStale: snap.previewStale,
        historyDiag: snap.diag || null, // v1.0.66 counts only
        viewStatus: views.has(a.id) ? (viewLoadState(a.id).status === 'failed' ? 'failed' : 'live') : 'sleeping',
      };
    }),
    alwaysAllow: [...alwaysAllow],
    needsAllow: ACCOUNTS.filter(a => a.needsAllow).map(a => a.id),
    priorityOrder: [...priorityOrder],
    autoApprovePaused,
    engine: engineStatus(),
    version: app.getVersion(),
    // v1.0.53: plain update status for the mirror page (status/version/
    // message only — no asset URLs, no credentials).
    update: {
      status: updateState.status, version: updateState.version,
      message: updateState.message, lastCheckedAt: updateState.lastCheckedAt,
      autoDownload: autoDownloadUpdates, autoInstall: autoInstallUpdates,
    },
  };
}
function stopCompanion(reason) {
  if (companionRetryTimer) { clearTimeout(companionRetryTimer); companionRetryTimer = null; }
  companionRetryAttempt = 0;
  if (companionServer) {
    try { companionServer.close(); } catch {}
    // v1.0.76: drop live sockets too — close() alone waits for
    // keep-alive clients, leaving the port/session reachable.
    try { if (companionServer.closeAllConnections) companionServer.closeAllConnections(); } catch {}
    companionServer = null;
  }
  companionStatus = { ...companionStatus, listening: false, error: reason || '' };
  mirrorPairing = { code: null, expiresAt: null };
  writePairingFile();
  sendCompanionInfo();
}
// ------------------------------------------------- v1.0.62 remote login
// The owner signs in from the web mirror; credentials typed there go
// ONLY into this account's host tile partition (sendInputEvent /
// insertText). Nothing typed is logged, stored or echoed — logs carry
// the input TYPE only. Screenshot: capturePage resized JPEG q60,
// served only to the authenticated owner session (companion enforces
// single session, rate limits, 10-min timeout).
const remoteLoginDetectAt = {}; // id -> last login-state detection ms
async function remoteLoginStart(id) {
  mirrorLeasedIds.add(id);
  remoteLoginIds.add(id);
  const ok = await ensureViewLoaded(id, 'remote login');
  if (!ok) { remoteLoginIds.delete(id); mirrorLeasedIds.delete(id); return { ok: false }; }
  layoutViews({ push: false }); // park offscreen full-size if not shown
  try { const v = views.get(id); if (v) v.webContents.focus(); } catch {}
  logEvent('mirror', id, `remote login opened for Muse ${id} from web (login stays on this computer)`);
  return { ok: true };
}
async function remoteLoginFrame(id) {
  const view = views.get(id);
  if (!view || view.webContents.isDestroyed()) return null;
  let bounds = { width: 1000, height: 750 };
  try { const b = view.getBounds(); if (b.width >= 200 && b.height >= 200) bounds = b; } catch {}
  let loggedIn = false, needsLogin = true;
  const t = Date.now();
  if (t - (remoteLoginDetectAt[id] || 0) >= 2000) {
    remoteLoginDetectAt[id] = t;
    try {
      const raw = await view.webContents.executeJavaScript(mirrorHistory.extractorScript());
      const norm = mirrorHistory.normalizeExtraction(raw);
      needsLogin = !!norm.needsLogin;
      loggedIn = !needsLogin && !!norm.hasComposer && !norm.loginPage;
      const acc = ACCOUNTS.find(a => a.id === id);
      if (acc && loggedIn && acc.needsLogin) {
        acc.needsLogin = false; saveAccounts(); pushState();
        logEvent('mirror', id, `remote login success Muse ${id} — composer detected, needs-login cleared`);
        try { scanAccountName(id); } catch {}
        extractHistory(id, { wake: false, source: 'thread' }).catch(() => {});
      } else if (acc && needsLogin && !acc.needsLogin) {
        acc.needsLogin = true; saveAccounts(); pushState();
      }
      remoteLoginDetectAt[id + ':state'] = { loggedIn, needsLogin };
    } catch {}
  } else {
    const st = remoteLoginDetectAt[id + ':state'] || {};
    loggedIn = !!st.loggedIn; needsLogin = st.needsLogin !== false;
  }
  const img = await view.webContents.capturePage();
  const size = img.getSize();
  const targetW = Math.min(900, size.width || bounds.width);
  const resized = size.width > targetW ? img.resize({ width: targetW }) : img;
  const jpeg = resized.toJPEG(60);
  return { image: 'data:image/jpeg;base64,' + jpeg.toString('base64'),
    width: bounds.width, height: bounds.height, needsLogin, loggedIn };
}
async function remoteLoginInput(id, input) {
  const view = views.get(id);
  if (!view || view.webContents.isDestroyed() || !input) return { ok: false };
  let bounds = { width: 1000, height: 750 };
  try { const b = view.getBounds(); if (b.width >= 200 && b.height >= 200) bounds = b; } catch {}
  try {
    if (input.type === 'click') {
      const x = Math.round(Math.max(0, Math.min(1, input.xRatio)) * (bounds.width - 1));
      const y = Math.round(Math.max(0, Math.min(1, input.yRatio)) * (bounds.height - 1));
      view.webContents.focus();
      view.webContents.sendInputEvent({ type: 'mouseMove', x, y });
      view.webContents.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 });
      view.webContents.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 });
    } else if (input.type === 'text') {
      // insertText into the focused field (paste-safe); text itself is
      // never logged/stored/echoed anywhere in this process.
      await view.webContents.insertText(String(input.text).slice(0, 500));
    } else if (input.type === 'key') {
      const keyCode = input.key === 'Space' ? ' ' : input.key;
      view.webContents.sendInputEvent({ type: 'keyDown', keyCode });
      view.webContents.sendInputEvent({ type: 'keyUp', keyCode });
    } else return { ok: false };
  } catch { return { ok: false }; }
  return { ok: true };
}
function remoteLoginStop(id, opts = {}) {
  remoteLoginIds.delete(id);
  delete remoteLoginDetectAt[id]; delete remoteLoginDetectAt[id + ':state'];
  layoutViews({ push: false });
  logEvent('mirror', id, `remote login closed for Muse ${id} (${opts.why || 'closed'})`);
  if (opts.releaseLease) {
    mirrorLeasedIds.delete(id);
    if (!visibleIds().includes(id) && !alwaysAllow.has(id)) {
      sleepAccountView(id, 'remote login done');
    }
  }
  return { ok: true };
}
function startCompanion(portTry) {
  if (!loggedIn || !companionEnabled) {
    companionStatus = { listening: false, host: companionLan ? '0.0.0.0' : '127.0.0.1', port: COMPANION_PORT, error: companionEnabled ? 'not logged in' : 'disabled in Settings' };
    sendCompanionInfo();
    return;
  }
  if (companionServer && companionStatus.listening) { sendCompanionInfo(); return; }
  const port = portTry || COMPANION_PORT;
  const host = companionLan ? '0.0.0.0' : '127.0.0.1';
  try {
    const mod = require('./companion');
    const server = mod.start(port, companionToken, {
      // v1.0.53: any companion/mirror request nudges the update check
      // (globally throttled in main, fire-and-forget).
      onRequest: () => maybeCheckUpdatesOnCompanionRequest(),
      getState: () => mirrorStatePayload(),
      refreshState: () => refreshMirrorHistoryForStateFetch(),
      identity: () => ({ userId: companionTestMode ? 'test' : mirrorUserId() }),
      // v1.0.77 fingerprint only (hash), never the credential itself.
      loginGeneration: () => loginRecord
        ? crypto.createHash('sha256')
          .update(String(loginRecord.id) + '|' + String(loginRecord.generation || loginRecord.hash))
          .digest('hex')
        : null,
      verifyLoginPassword: (pw) => !!loginRecord && verifyPassword(pw, loginRecord),
      testMode: companionTestMode,
      allow: async (id) => manualApprove(id),
      alwaysAllow: (id, value) => {
        if (value) {
          alwaysAllow.add(id); recordEvent('toggle_on', id);
          if (!visibleIds().includes(id) && !liteWakePriority.includes(id)) {
            liteWakePriority.push(id); liteWakeNextAt[id] = 0;
          }
          maybeStartPendingCountdown(id);
        } else { alwaysAllow.delete(id); recordEvent('toggle_off', id); cancelCountdown(id, true); }
        ensureHiddenAlwaysAllowViews('companion-toggle'); syncTileLoading(); resetSweepSchedule();
        saveState(); layoutViews();
        return true;
      },
      alwaysAllowAll: (value) => setAllAutoApprove(!!value, 'mirror-controls'),
      tier: async (id, p) => setTier(id, p && p.tier, 'mirror-controls'),
      bulkTopTier: async (n) => bulkTopTier(n, 'mirror-controls'),
      priority: async (id, p) => {
        const idx = priorityOrder.indexOf(id);
        if (idx < 0) return false;
        const dir = p && p.direction;
        const to = dir === 'up' ? idx - 1 : dir === 'down' ? idx + 1
          : (Number.isInteger(p && p.position) ? p.position : idx);
        const clamped = Math.max(0, Math.min(priorityOrder.length - 1, to));
        if (clamped !== idx) {
          priorityOrder.splice(clamped, 0, priorityOrder.splice(idx, 1)[0]);
          logEvent('mirror', id, `priority Muse ${id} moved ${idx + 1} -> ${clamped + 1} (mirror)`);
        }
        saveState(); syncTileLoading(); layoutViews();
        return true;
      },
      addAccount: async (name) => {
        const acc = addAccount(name);
        if (!acc) return null;
        acc.needsLogin = true; saveAccounts();
        // v1.0.76: web add (incl. Add 10) must NOT wake/focus tiles —
        // waking 10 at once bypassed the live-view budget and stole
        // desktop focus. The account sleeps until the owner taps
        // Login here / Open (budget-enforced lease) or shows it.
        pushState();
        logEvent('mirror', acc.id, `${acc.name} added from phone/browser — tap Login here to sign in; login stays on this computer`);
        return { id: acc.id, name: acc.name, profileId: mirrorProfileId(acc.id), needsLogin: true };
      },
      message: async (id, text) => sendMessageInTile(id, text),
      // v1.0.48 open/use lease: wake on demand, one shared host view;
      // close draft-safe-sleeps (sleepAccountView defers when busy).
      openAccount: async (id) => {
        mirrorLeasedIds.add(id);
        const wasLive = views.has(id) && viewLoadState(id).status === 'loaded';
        const ok = await ensureViewLoaded(id, 'mirror open');
        if (!ok) { mirrorLeasedIds.delete(id); return ok; }
        // v1.0.64: opening a sleeping account wakes it AND extracts
        // its history at once (was: wake only, chat stayed empty /
        // sleeping-syncing until a later poll happened to read it).
        // v1.0.87 extraction in background: awaiting the full hunt
        // here held /api/mirror/open past the client timeout on a
        // zero-history account ('Server unreachable' on Open). The
        // lease returns as soon as the tile is live; the thread
        // fetch that follows coalesces with this extraction.
        if (!wasLive) extractHistory(id, { wake: false, source: 'thread' }).catch(() => {});
        return ok;
      },
      closeAccount: async (id) => {
        mirrorLeasedIds.delete(id);
        if (visibleIds().includes(id) || alwaysAllow.has(id)) return true;
        return sleepAccountView(id, 'mirror close (last client)');
      },
      // v1.0.35: opening a conversation on a paired device wakes the
      // tile if needed and returns whitelisted history (or a plain
      // unavailable reason). Mark-seen is the explicit host ack.
      remoteLoginStart: async (id) => remoteLoginStart(id),
      remoteLoginFrame: async (id) => remoteLoginFrame(id),
      remoteLoginInput: async (id, input) => remoteLoginInput(id, input),
      remoteLoginStop: async (id, opts) => remoteLoginStop(id, opts),
      thread: async (id) => {
        // Every thread fetch re-extracts (wakes tile if needed) and logs
        // [mirror-history]+[mirror-parity]; cached empty never served.
        // v1.0.87 bounded wait: a zero-history hunt (retries + recent
        // chat + reload) can run past client/tunnel timeouts; after
        // 35s serve the stored thread and let extraction finish in
        // the background — the 6s live-sync poll picks it up.
        await Promise.race([
          extractHistory(id, { wake: true, source: 'thread' }).catch(() => {}),
          sleep(35000),
        ]);
        return historyStore.thread(mirrorProfileId(id));
      },
      // Stored thread without waking (budget-full stale serving).
      threadCached: async (id) => historyStore.thread(mirrorProfileId(id)),
      markSeen: async (id) => {
        const ack = historyStore.markSeen(mirrorProfileId(id));
        saveState(); // persist lastSeen hashes locally
        return ack;
      },
      comment: async (id, text) => {
        const wasHidden = !visibleIds().includes(id);
        if (!await ensureViewLoaded(id, 'mirror comment')) {
          return { ok: false, filled: false, reason: 'tile-not-loaded' };
        }
        const fill = await fillComposerDetailed(id, text);
        if (wasHidden && !alwaysAllow.has(id) && !mirrorLeasedIds.has(id)) sleepAccountView(id, 'mirror comment done');
        return { ok: fill.ok, filled: fill.ok, sent: false, reason: fill.reason };
      },
      onPairingCode: (code, expiresAt) => {
        mirrorPairing = { code, expiresAt };
        writePairingFile();
        if (companionStatus.listening) {
          logEvent('mirror', null, 'new pairing code shown in Settings -> Companion (expires in 10 min)');
          sendCompanionInfo();
        }
      },
      onPaired: (d) => {
        logEvent('companion', null, `device paired (${(d && d.deviceName) || 'device'}) ack ${(d && d.ackId) || ''}${companionTestMode ? ' TEST' : ''}`);
        notify('Muse Multi Mirror', 'Device paired — it can now control this laptop mirror.');
        sendCompanionInfo(); pushState();
      },
      onEvent: (type, id) => {
        if (type === 'connect') recordEvent('companion_connect');
        else {
          try {
            if (eventCounts.recordCompanionCommand(eventStore, app.getVersion(), type, eventCounts.localDateKey(), accountForEvent(id))) scheduleEventSave();
          } catch {}
        }
      },
    }, app.getVersion(), {
      laptopId: loadOrCreateLaptopId(),
      host,
      // v1.0.59: hashed mirror sessions in userData (survive restart;
      // test mode gets its own file so samples never touch real logins)
      sessionFile: path.join(app.getPath('userData'),
        companionTestMode ? 'muse-multi-mirror-sessions-test.json' : 'muse-multi-mirror-sessions.json'),
      testMode: companionTestMode,
      activeViewBudget: MAX_SHOWN_VIEWS, // v1.0.77 explicit leases = shown5
      onListening: (addr) => {
        companionRetryAttempt = 0; // v1.0.81 backoff resets once listening
        if (companionRetryTimer) { clearTimeout(companionRetryTimer); companionRetryTimer = null; }
        companionStatus = { listening: true, host: addr.address, port: addr.port, error: '' };
        startMirrorHistoryTimer();
        logEvent('companion', null, `listening ${addr.address}:${addr.port}${companionLan ? ' (LAN enabled by user)' : ' (localhost only)'}${companionTestMode ? ' TEST sample profiles' : ''}; pairing code in Settings -> Companion`);
        // Pairing code was generated before listen; now it is real.
        if (server.mirror) server.mirror.newPairingCode();
        sendCompanionInfo(); pushState();
      },
    });
    companionServer = server;
    companionStatus = { listening: false, host, port, error: 'starting' };
    server.on('error', (e) => {
      const code = (e && e.code) || (e && e.message) || String(e);
      logEvent('companion', null, `listen failed ${host}:${port} (${code})`);
      if (companionServer === server) companionServer = null;
      companionStatus = { listening: false, host, port, error: String(code) };
      mirrorPairing = { code: null, expiresAt: null };
      writePairingFile();
      sendCompanionInfo(); pushState();
      // v1.0.81: the tunnel is fixed to 4780 — walking to 4781-4785
      // left the fixed link 502 while the app was open/logged in.
      // Retry the SAME port with backoff (test mode still walks).
      if (companionEnabled && loggedIn) {
        const plan = mod.portRetryPlan({ code, port, basePort: COMPANION_PORT,
          testMode: companionTestMode, attempt: companionRetryAttempt });
        if (plan.action !== 'none') {
          if (plan.action === 'retry-same') companionRetryAttempt += 1;
          logEvent('companion', null,
            `port ${port} in use — ${plan.action === 'retry-same'
              ? `retrying SAME port ${plan.port} in ${Math.round(plan.delayMs / 1000)}s (attempt ${companionRetryAttempt}; tunnel is fixed to ${COMPANION_PORT}, not walking ports)`
              : `test mode: trying port ${plan.port}`}`);
          if (companionRetryTimer) clearTimeout(companionRetryTimer);
          companionRetryTimer = setTimeout(() => {
            companionRetryTimer = null;
            startCompanion(plan.port);
          }, plan.delayMs);
          if (companionRetryTimer.unref) companionRetryTimer.unref();
        }
      }
    });
    sendCompanionInfo();
  } catch (e) {
    companionStatus = { listening: false, host, port, error: String((e && e.message) || e) };
    logEvent('companion', null, `server failed to start: ${companionStatus.error}`);
    sendCompanionInfo();
  }
}
function restartCompanion(reason) {
  stopCompanion(reason || 'restarting');
  if (companionEnabled && loggedIn) startCompanion();
  pushState();
}

// ----------------------------------------------------------------------- IPC
// The login gate is enforced here in the main process, not just by the
// overlay: every app action is ignored until login succeeds. Open before
// login: the auth channels, the one-time cloud-config paste (v1.0.9),
// and update check/install (v1.0.9 — the Update option must be reachable
// on the first screen, before login; views/scheduler/companion still
// start only after login). There is no skip and no backdoor.
function onApp(channel, fn) {
  ipcMain.on(channel, (e, ...args) => { if (loggedIn) fn(e, ...args); });
}
ipcMain.on('create-login', (_e, d) => { handleCreateLogin(d); });
ipcMain.on('login', (_e, d) => { handleLogin(d); });
// v1.0.25: banner button — show login overlay over the running app to
// restore the cloud session; cancel returns without blocking anything.
onApp('cloud-relogin', () => {
  if (!firebaseConfig || firebaseSession) return;
  cloudRelogin = true;
  logEvent('firebase-session', null, 'cloud re-login opened from banner');
  pushState();
});
// v1.0.45: NOT onApp-gated — Cancel must also work on the pre-login
// gate (manual install-over). handleAuthCancel decides safely.
ipcMain.on('cloud-relogin-cancel', () => handleAuthCancel());
ipcMain.on('save-cloud-config', (_e, text) => { handleSaveCloudConfig(text); });
ipcMain.on('check-for-updates', () => checkUpdates(true));
ipcMain.on('install-update', () => installUpdate());
ipcMain.on('cancel-auto-install', () => cancelAutoInstall()); // open pre-login, like install-update
ipcMain.on('download-update', () => installUpdate()); // legacy channel name
ipcMain.on('quit-and-install', () => installUpdate()); // legacy channel name
onApp('set-layout', (_e, n) => {
  n = clampLayout(n); // v1.0.50: owner chooses 1-5 shown (old 6/9 -> 5)
  if (n === layout) { layoutViews(); return; }
  const wasFullscreen = layout === 1;
  layout = n;
  try { if (eventCounts.recordLayout(eventStore, app.getVersion(), layout)) scheduleEventSave(); } catch {}
  if (layout === 1 && !wasFullscreen) recordEvent('fullscreen_enter', focusedId);
  if (layout !== 1 && wasFullscreen) recordEvent('fullscreen_exit', focusedId);
  saveState(); syncTileLoading({ explicit: true }); layoutViews();
  setTimeout(() => recoverAllTileViews('layout-change'), 300); // v1.0.23
});
onApp('toggle-event-recording', (_e, value) => {
  eventStore.enabled = !!value;
  saveEventStore();
  logEvent('event-recording', null, `event recording ${eventStore.enabled ? 'on' : 'off'}`);
  pushState();
  if (eventStore.enabled) uploadEventSummaries('recording turned on');
});
// v1.0.16: Copy tile scan via the main-process clipboard — renderer
// navigator.clipboard/execCommand need a focused document and can fail
// silently; Electron's clipboard always works.
onApp('copy-text', (_e, text) => {
  try { clipboard.writeText(String(text || '').slice(0, 100000)); } catch {}
});
onApp('toggle-upload-diagnostics', (_e, value) => {
  if (uploadDiagnostics !== !!value) {
    recordEvent(value ? 'diagnostics_toggle_on' : 'diagnostics_toggle_off');
  }
  uploadDiagnostics = !!value;
  saveState();
  logEvent('diagnostics-upload-setting', null, `diagnostics log auto-upload ${uploadDiagnostics ? 'on' : 'off'}`);
  pushState();
  if (uploadDiagnostics) uploadDiagnosticsLog('turned on', { force: true });
});
onApp('toggle-instant-ui-updates', (_e, value) => {
  instantUiUpdates = !!value;
  saveState();
  logEvent('ui-update', null, `instant UI updates ${instantUiUpdates ? 'on' : 'off'}`);
  if (!instantUiUpdates) {
    // Kill switch: bundled UI only, hot-swap back without restart.
    if (shellSwapPending) { clearTimeout(shellSwapPending.timer); shellSwapPending = null; }
    if (activeUiSource === 'bundle') {
      activeUiVersion = app.getVersion();
      activeUiSource = 'bundled';
      loadShell();
    }
  } else {
    resolveActiveUi();
    if (activeUiSource === 'bundle') loadShell();
    checkUiUpdate('toggle on');
  }
  pushState();
});
onApp('toggle-advanced-mode', (_e, value) => {
  advancedMode = !!value;
  saveState();
  logEvent('ui-mode', null, advancedMode ? 'Advanced mode on (extras visible)' : 'Lite/simple mode (accounts + Always Allow + layout + update)');
  pushState();
});
onApp('toggle-approval-sweep', (_e, value) => {
  approvalSweep = !!value;
  saveState();
  logEvent('approval-sweep-setting', null, `periodic approval check ${approvalSweep ? 'on' : 'off'} (every ${approvalSweepMinutes} min)`);
  if (approvalSweep) resetSweepSchedule();
  pushState();
});
onApp('set-approval-sweep-minutes', (_e, value) => {
  if (![1, 2, 5].includes(value)) return;
  approvalSweepMinutes = value;
  saveState();
  logEvent('approval-sweep-setting', null, `periodic approval check interval ${approvalSweepMinutes} min`);
  resetSweepSchedule();
  pushState();
});
onApp('toggle-auto-install-updates', (_e, value) => {
  autoInstallUpdates = !!value;
  updateState = { ...updateState, autoInstall: autoInstallUpdates };
  saveState();
  logEvent('update-auto-install', null, `automatic update install + restart ${autoInstallUpdates ? 'on' : 'off'}`);
  if (!autoInstallUpdates && updateState.status === 'countdown') {
    clearAutoInstallTimer();
    setUpdateState({
      countdownSec: null,
      message: `Update ready: v${updateState.version}. Click Restart to update when you are ready.`,
      progress: null, status: 'ready',
    });
  }
  pushState();
  if (autoInstallUpdates) maybeScheduleAutoInstall();
});
onApp('toggle-auto-download-updates', (_e, value) => {
  autoDownloadUpdates = !!value;
  updateState = { ...updateState, autoDownload: autoDownloadUpdates };
  saveState();
  logEvent('update-auto-download', null, `automatic update download ${autoDownloadUpdates ? 'on' : 'off'}`);
  pushState();
  if (autoDownloadUpdates && updateState.status === 'available' && updateState.asset) {
    downloadUpdateInBackground({ version: updateState.version, asset: updateState.asset });
  }
});
onApp('set-username', (_e, d) => { handleSetUsername(d); });
onApp('change-email', (_e, d) => { handleChangeEmail(d); });
onApp('focus-account', (_e, id) => {
  recordEvent('tile_focus', id);
  focusedId = id;
  if (layout !== 1 && !visibleIds().includes(id)) {
    // v1.0.50 easy switching: clicking a sleeping account swaps it into
    // the last shown slot of the owner's chosen grid (2/3/4/5) instead
    // of collapsing to 1. Displaced account takes the clicked slot in
    // the order and sleeps; its login stays in its partition.
    const from = priorityOrder.indexOf(id), slot = Math.min(layout, priorityOrder.length) - 1;
    if (from > slot && slot >= 0) {
      priorityOrder[from] = priorityOrder[slot];
      priorityOrder[slot] = id;
      saveState();
    }
  }
  syncTileLoading({ explicit: true }); // owner clicked: wake it now (v1.0.85 explicit)
  layoutViews();
  clearAllow(id);
  if (win) win.webContents.send('allow-cleared', id);
});
onApp('set-priority', (_e, order) => { priorityOrder = order; saveState(); syncTileLoading(); layoutViews(); });
onApp('set-priority-mode', (_e, mode) => { priorityMode = mode; applyAutoPriority(); saveState(); layoutViews(); });
onApp('toggle-auto-front', (_e, v) => { autoFront = v; saveState(); layoutViews(); });
onApp('toggle-sound', (_e, v) => { soundOn = v; saveState(); layoutViews(); });
onApp('toggle-sleep', (_e, v) => { sleepInactive = v; saveState(); syncTileLoading(); layoutViews(); });
onApp('toggle-always-allow', (_e, { id, value }) => {
  if (!value && tierOf(id) === 'auto') accountTiers[id] = 'active'; // v1.0.36 tier follows AA
  recordEvent(value ? 'toggle_on' : 'toggle_off', id);
  if (value) {
    alwaysAllow.add(id);
    if (!visibleIds().includes(id) && !liteWakePriority.includes(id)) {
      liteWakePriority.push(id); liteWakeNextAt[id] = 0; // check it soon (Lite rotation)
    }
    maybeStartPendingCountdown(id);
    // v1.0.16: let the next tile-indicator report log even if the same
    // indicator was seen while Always Allow was still OFF.
    if (tileScanLatest[id]) delete tileScanLatest[id].indicatorSig;
  }
  else { alwaysAllow.delete(id); cancelCountdown(id, true); }
  ensureHiddenAlwaysAllowViews('toggle');
  syncTileLoading(); // v1.0.27: turned OFF while hidden -> sleeps (no view)
  resetSweepSchedule();
  saveState(); layoutViews();
  if (win) win.webContents.send('always-allow-changed', { id, value });
});
onApp('set-always-allow-delay', (_e, { delay, id }) => {
  if (DELAYS.includes(delay) && delays[id] !== delay) {
    delays[id] = delay;
    try {
      if (eventCounts.recordDelayChanged(eventStore, app.getVersion(), delay, eventCounts.localDateKey(), accountForEvent(id))) scheduleEventSave();
    } catch {}
    saveState(); layoutViews();
  }
});
onApp('toggle-always-allow-all', (_e, value) => {
  recordEvent(value ? 'always_allow_all_on' : 'always_allow_all_off');
  if (value) {
    ACCOUNTS.forEach(a => alwaysAllow.add(a.id));
    ACCOUNTS.forEach(a => maybeStartPendingCountdown(a.id));
  }
  else { alwaysAllow.clear(); for (const id of [...pendingCountdowns.keys()]) cancelCountdown(id, true); }
  ensureHiddenAlwaysAllowViews('toggle-all');
  resetSweepSchedule();
  saveState(); layoutViews();
  logEvent('always-allow-all', null, value ? 'Always Allow turned ON for all accounts' : 'Always Allow turned OFF for all accounts');
});
onApp('manual-approve', (_e, id) => { manualApprove(id); });
onApp('cancel-auto-allow', (_e, id) => {
  if (cancelCountdown(id)) {
    recordEvent('countdown_cancelled', id);
    const acc = ACCOUNTS.find(a => a.id === id);
    if (acc) { acc.needsAllow = true; queue.push({ at: new Date().toISOString(), id, snoozedUntil: null }); }
    layoutViews();
  }
});
onApp('snooze-allow', (_e, { id, minutes }) => {
  const q = queue.find(x => x.id === id);
  if (q) q.snoozedUntil = new Date(Date.now() + (minutes || 10) * 60000).toISOString();
  const acc = ACCOUNTS.find(a => a.id === id);
  if (acc) acc.needsAllow = false;
  layoutViews();
  setTimeout(() => { if (acc) { acc.needsAllow = true; layoutViews(); } }, (minutes || 10) * 60000);
});
onApp('simulate-allow', (_e, id) => { handleAllow(id, true); });
onApp('reload-account', (_e, id) => {
  recordEvent('tile_reload', id);
  logEvent('view-reload-requested', id, 'Retry/reload pressed');
  startLoad(id, true);
});
onApp('add-account', (_e, name) => { const acc = addAccount(name); if (win && acc) win.webContents.send('account-added', { id: acc.id, name: acc.name }); });
onApp('remove-account', (_e, id) => { const ok = removeAccount(id); if (win) win.webContents.send('account-removed', { id, ok }); });
onApp('rename-account', (_e, d) => { renameAccount(d.id, d.name, d.color, d.group); });
onApp('star-account', (_e, { id, value }) => { if (value) starred.add(id); else starred.delete(id); saveState(); layoutViews(); });
onApp('save-set', (_e, { name, ids }) => { pinnedSets[name] = ids; saveState(); layoutViews(); });
onApp('load-set', (_e, name) => {
  const ids = pinnedSets[name];
  if (Array.isArray(ids) && ids.length) { priorityOrder = [...ids, ...priorityOrder.filter(x => !ids.includes(x))]; saveState(); syncTileLoading(); layoutViews(); }
});
onApp('reset-priority', () => { priorityOrder = ACCOUNTS.map(a => a.id); saveState(); syncTileLoading(); layoutViews(); });
onApp('reset-layout', () => {
  if (layout !== 4) {
    if (layout === 1) recordEvent('fullscreen_exit', focusedId);
    layout = 4;
    try { if (eventCounts.recordLayout(eventStore, app.getVersion(), layout)) scheduleEventSave(); } catch {}
  }
  focusedId = priorityOrder[0]; saveState(); syncTileLoading(); layoutViews();
});
onApp('reset-all', () => {
  priorityOrder = ACCOUNTS.map(a => a.id); layout = 4; alwaysAllow.clear();
  saveState(); syncTileLoading(); layoutViews();
});
onApp('add-template', (_e, text) => { if (text && text.trim()) { templates.push(text.trim().slice(0, 500)); saveState(); layoutViews(); } });
onApp('remove-template', (_e, idx) => { templates.splice(idx, 1); saveState(); layoutViews(); });
onApp('bulk-comment', async (_e, { ids, text }) => {
  let ok = 0;
  for (const id of ids) { if (await fillComposer(id, text)) { ok++; touchActivity(id, 'comment'); } }
  logEvent('bulk-comment', null, `Bulk comment queued into ${ok}/${ids.length} accounts`);
  saveState(); pushState();
});
onApp('copy-comment', async (_e, { fromId, toId, text }) => {
  await fillComposer(toId, text);
  logEvent('copy-comment', toId, `Comment copied from Muse ${fromId} to Muse ${toId}`);
});
onApp('schedule-comment', (_e, { accountId, at, text }) => {
  scheduled.push({ accountId, at, done: false, id: Date.now(), text });
  saveState(); layoutViews();
  logEvent('scheduled', accountId, `Comment scheduled for ${new Date(at).toLocaleString()}`);
});
onApp('set-language', (_e, lang) => { language = lang; saveState(); layoutViews(); });
onApp('settings-opened', () => { if (!settingsOpen) recordEvent('settings_opened'); settingsOpen = true; layoutViews(); });
onApp('settings-closed', () => { settingsOpen = false; layoutViews(); recoverAllTileViews('settings-closed'); });
onApp('set-theme', (_e, t) => { theme = t; saveState(); layoutViews(); });
// v1.0.5: the old optional PIN lock is removed — the mandatory login gate
// is the one and only entry requirement.
onApp('popout-account', (_e, id) => {
  const acc = ACCOUNTS.find(a => a.id === id);
  if (!acc) return;
  if (popout && !popout.isDestroyed()) popout.close();
  popout = new BrowserWindow({
    height: 800, width: 1000, title: `${acc.name} — second monitor`,
    webPreferences: { backgroundThrottling: false, contextIsolation: true, partition: acc.partition, preload: path.join(__dirname, 'preload-allow.js') },
  });
  popout.loadURL(MUSE_URL);
  popout.on('closed', () => { popout = null; });
});
// (check-for-updates / install-update are registered above, open
// before login since v1.0.9 — see the IPC gate comment.)
ipcMain.handle('get-app-version', () => app.getVersion());
ipcMain.on('ui-shell-ready', (e) => { if (win && e.sender === win.webContents) onShellReady(); });
ipcMain.on('shell-typing', (e, value) => { if (win && e.sender === win.webContents) shellTyping = !!value; });
ipcMain.on('network-online', () => { logEvent('network-online', null, 'renderer reported network back online'); maybeCheckUpdatesOnOnline('network back online (renderer online event)'); });
// v1.0.23 tile-view recovery: renderer tile-body rects (see renderer
// reportTileRects). Validated + clamped; only a material change relayouts,
// and without a state push, so rect reports cannot loop with renders.
onApp('tile-rects', (e, rects) => {
  if (!win || e.sender !== win.webContents || !Array.isArray(rects)) return;
  const [w, h] = win.getContentSize();
  let changed = false;
  for (const r of rects.slice(0, 40)) {
    const id = Number(r && r.id);
    if (!ACCOUNTS.some(a => a.id === id)) continue;
    const clean = {
      x: Math.max(0, Math.min(w, Math.round(Number(r.x) || 0))),
      y: Math.max(0, Math.min(h, Math.round(Number(r.y) || 0))),
      width: Math.max(0, Math.min(w, Math.round(Number(r.width) || 0))),
      height: Math.max(0, Math.min(h, Math.round(Number(r.height) || 0))),
      status: String(r.status || ''),
      placeholder: !!r.placeholder,
      placeholderMs: Math.max(0, Number(r.placeholderMs) || 0),
      at: Date.now(),
    };
    const prev = rendererTileRects.get(id);
    if (!prev || boundsDrifted(prev, clean) || prev.placeholder !== clean.placeholder) changed = true;
    rendererTileRects.set(id, clean);
  }
  if (changed) layoutViews({ push: false });
});
// VM test hook only (env-gated, like the other MUSE_MULTI_* hooks):
// simulate the blank-tile drift so the watchdog recovery can be proven.
if (process.env.MUSE_MULTI_TEST_HOOKS === '1') {
  onApp('test-tile-drift', (_e, id) => {
    const view = views.get(Number(id));
    if (!view) return;
    try { view.setBounds({ x: 0, y: 0, width: 0, height: 0 }); } catch {}
    try { view.setVisible(false); } catch {}
    logEvent('tile-view', Number(id), 'test hook: simulated bounds drift (0x0, invisible)');
  });
  onApp('test-minimize', () => { if (win) win.minimize(); });
  // v1.0.28 harness actions (env-gated only, never in normal use):
  // drive the real internal paths the Hermes bugs lived in.
  onApp('test-action', async (_e, d) => {
    const id = Number(d && d.id) || 1;
    const action = String((d && d.action) || '');
    logEvent('test-hook', id, `test action ${action} Muse ${id}`);
    try {
      if (action === 'error-page') {
        const view = views.get(id);
        if (view) view.webContents.loadURL('http://127.0.0.1:9/unreachable');
      } else if (action === 'set-return-error') {
        chatReturnState[id] = { href: 'chrome-error://chromewebdata/', historyLength: 2, capturedAt: Date.now() };
        huntReturnLock[id] = { href: 'chrome-error://chromewebdata/', historyLength: 2, capturedAt: Date.now() };
      } else if (action === 'return') {
        await returnToChatAfterApprove(id, 'test');
      } else if (action === 'sweep') {
        await sweepApproval(id, 'test');
      } else if (action === 'sweep-and-return') {
        const a = sweepApproval(id, 'test-overlap');
        const b = returnToChatAfterApprove(id, 'test-overlap');
        await Promise.allSettled([a, b]);
      } else if (action === 'detach-tile') {
        const view = views.get(id);
        if (view) {
          try { win.contentView.removeChildView(view); } catch {}
          try { view.setBounds({ x: 0, y: 0, width: 0, height: 0 }); } catch {}
          try { view.setVisible(false); } catch {}
          expectedTileViews.set(id, { bounds: { x: 0, y: 0, width: 0, height: 0 }, visible: false });
        }
      } else if (action === 'tile-state') {
        logTileViewState(id, true);
      } else if (action === 'paint-check') {
        await checkTilePaint(id, true);
        logTileViewState(id, true);
      } else if (action === 'recover-all') {
        recoverAllTileViews('test-recover-all');
      } else if (action === 'layout') {
        layoutViews({ push: false });
      } else if (action === 'engine-hide') {
        hideToTray('test');
      } else if (action === 'engine-show') {
        showEngineWindow('test');
      } else if (action === 'idle-sleep-now') {
        windowHiddenSince = Date.now() - (idleSleepMinutes || 10) * 60000 - 1000;
        if (!win.isVisible()) { /* timer tick will sleep shown tiles */ }
        for (const vid of visibleIds()) {
          if (views.has(vid) && !accountBusy(vid)) {
            idleSleptShown.add(vid);
            if (!sleepAccountView(vid, 'idle shown tile (test)')) idleSleptShown.delete(vid);
          }
        }
        ensureHiddenAlwaysAllowViews('test-idle-sleep');
      } else if (action === 'tier-sync') {
        await tierWakeSync(id);
      } else if (action === 'pause-auto') {
        setAutoApprovePaused(true, 'test');
      } else if (action === 'resume-auto') {
        setAutoApprovePaused(false, 'test');
      } else if (action === 'engine-state') {
        collectRamMetrics('test-engine-state');
        logEvent('engine', null, `state ${JSON.stringify(engineStatus())}`);
      }
    } catch (e) {
      logEvent('test-hook', id, `test action ${action} failed: ${(e && e.message) || e}`);
    }
    pushState();
  });
  onApp('test-restore', () => { if (win) { win.restore(); win.show(); } });
}
onApp('get-companion-info', () => { sendCompanionInfo(); });
onApp('toggle-engine-mode', () => {
  // v1.0.83: tray engine mode retired — forced OFF, foreground only.
  engineMode = false; startInTray = false; saveState(); destroyTray();
  logEvent('engine', null, 'engine/tray mode refused — foreground always, no tray hidden');
  showForegroundWindow('engine-toggle-refused');
  pushState();
});
onApp('toggle-start-in-tray', () => {
  startInTray = false; saveState();
  logEvent('engine', null, 'start-in-tray refused — foreground always');
  pushState();
});
onApp('quit-app', () => {
  logEvent('engine', null, 'explicit Quit from Settings — quitting');
  quitting = true; flushSaveState(); app.quit();
});
onApp('toggle-auto-start-engine', (_e, value) => {
  autoStartEngine = !!value; saveState();
  registerAutoStartEngine('settings toggle');
  pushState();
});
onApp('set-idle-sleep-minutes', () => {
  idleSleepMinutes = 0; saveState(); pushState(); // v1.0.83 shown tiles stay live
});
onApp('toggle-auto-approve-paused', (_e, value) => setAutoApprovePaused(!!value, 'settings'));
onApp('set-tier', (_e, d) => { if (d) setTier(Number(d.id), d.tier, 'settings'); });
onApp('bulk-top-tier', (_e, n) => { bulkTopTier(n, 'settings'); });
onApp('set-low-tier-hours', (_e, value) => {
  if ([1, 3, 5, 10, 24].includes(Number(value))) {
    lowTierHours = Number(value); saveState();
    logEvent('tier', null, `low tier sync interval set to ${lowTierHours}h`);
    pushState();
  }
});
onApp('engine-hide', () => hideToTray('settings')); // v1.0.83 refused: foreground restore
onApp('toggle-companion', (_e, value) => {
  companionEnabled = !!value; saveState();
  logEvent('companion', null, `mirror/companion ${companionEnabled ? 'enabled' : 'disabled'} in Settings`);
  restartCompanion(companionEnabled ? 'enabled' : 'disabled in Settings');
});
onApp('toggle-companion-lan', (_e, value) => {
  companionLan = !!value; saveState();
  logEvent('companion', null, companionLan
    ? 'LAN access ENABLED by user (bind 0.0.0.0; same Wi-Fi devices can reach pairing page)'
    : 'LAN access disabled (localhost only)');
  restartCompanion(companionLan ? 'LAN on' : 'localhost only');
});
onApp('toggle-companion-test', (_e, value) => {
  companionTestMode = !!value; saveState();
  logEvent('companion', null, `mirror TEST mode ${companionTestMode ? 'on (isolated Sample 1-3, real accounts hidden)' : 'off'}`);
  restartCompanion(companionTestMode ? 'test mode' : 'real profiles');
});
onApp('toggle-mirror-share', (_e, d) => {
  const id = Number(d && d.id);
  if (!ACCOUNTS.some(a => a.id === id)) return;
  // v1.0.56: share gate retired — history loads for all accounts in the
  // password-gated owner UI; an OFF request no longer blocks history.
  mirrorShareOff.delete(id);
  saveState();
  logEvent('mirror', id, `Muse ${id} mirror share ON (all accounts, owner UI)`);
  pushState(); sendCompanionInfo();
});
onApp('mirror-revoke-all', () => {
  try {
    if (companionServer && companionServer.mirror) companionServer.mirror.revokeAll();
    logEvent('mirror', null, 'all paired mirror devices revoked from Settings');
  } catch {}
  sendCompanionInfo();
});
onApp('mirror-new-pairing-code', () => {
  try {
    if (companionServer && companionServer.mirror) companionServer.mirror.newPairingCode();
  } catch {}
  sendCompanionInfo();
});
onApp('allow-detected', (e, d) => {
  for (const [id, view] of views) {
    if (view.webContents === e.sender) {
      // v1.0.76: OFF accounts get no approval checks in the
      // background. A hidden OFF tile live only for tier sync / web
      // lease / history must not flag, front, or queue from preload
      // scans. A SHOWN OFF tile still flags for manual Allow.
      if (!alwaysAllow.has(id) && isHiddenAccount(id)) break;
      // Diagnostic: record which button text the page scan matched (and
      // whether it was a Review link or an Allow/Approve button), so a
      // later failure can be compared against what was detected.
      const text = d && d.text ? String(d.text).slice(0, 60) : null;
      const kind = d && d.kind === 'review' ? 'review' : 'approve';
      if (text) {
        allowDebug[id] = { ...(allowDebug[id] || { buttons: [], source: 'detected' }), at: new Date().toISOString(), detected: text, detectedKind: kind, source: 'detected' };
        const winState = !win ? 'no-window'
          : win.isMinimized() ? 'minimized'
          : !win.isVisible() ? 'hidden'
          : win.isFocused() ? 'focused' : 'unfocused/covered';
        const pageVis = d && d.vis ? String(d.vis).slice(0, 20) : 'unknown';
        logEvent('allow-detected', id, `Detected ${kind === 'review' ? 'Review' : 'Allow'} button: "${text}" [window: ${winState}; page: ${pageVis}]`);
      }
      handleAllow(id, false, d && d.fingerprint ? String(d.fingerprint).slice(0, 80) : null);
      break;
    }
  }
});

// ROUND 5 — defensive cleanup for approvals granted inside the Muse page
// itself (the user clicked Review + Approve in the tile, not the app's
// Approve button): no app code runs then, so nothing clears the flag and
// the status bar keeps saying "1 need Allow" forever. The preload sends
// this when the page shows an "Allowed" marker ("Allowed · just now") and
// NO Review/Approve control remains. Only act while a flag is actually
// set and no countdown is pending — otherwise this is just the approval
// history of an old, already-handled request. Clearing also returns the
// view to the chat (same goBack as the app-driven approve paths).
// v1.0.16 tile-scan diagnostics: the preload reports labels that look
// like a pending-approval indicator (review/approve/allow/pending/
// activity) OUTSIDE the known approval card. Diagnostic only — nothing
// is clicked. Logged once per distinct label set per account (5 min
// dedupe) and only for Always-Allow-ON accounts, so a missed card can
// be diagnosed from the log: was there an indicator, and what did it say?
onApp('tile-indicator', (e, d) => {
  for (const [id, view] of views) {
    if (view.webContents === e.sender) {
      if (!alwaysAllow.has(id)) break;
      const labels = (d && Array.isArray(d.labels) ? d.labels : [])
        .map(l => String(l).slice(0, 60)).filter(Boolean).slice(0, 10);
      if (!labels.length) break;
      maybeStartApprovalHunt(id, labels, 'tile-indicator'); // v1.0.18 (own cooldowns)
      const sig = labels.join('|');
      const prev = tileScanLatest[id] || {};
      if (prev.indicatorSig === sig && Date.now() - (prev.indicatorAtMs || 0) < 5 * 60 * 1000) break;
      const line = `possible-indicator path=${String((d && d.path) || '').slice(0, 120)} labels=${JSON.stringify(labels)}`;
      tileScanLatest[id] = { ...prev, indicator: line, indicatorSig: sig, indicatorAt: new Date().toISOString(), indicatorAtMs: Date.now() };
      logEvent('tile-scan', id, line);
      pushState();
      break;
    }
  }
});
onApp('allow-resolved', (e) => {
  for (const [id, view] of views) {
    if (view.webContents === e.sender) {
      const acc = ACCOUNTS.find(a => a.id === id);
      if (acc && acc.needsAllow && !pendingCountdowns.has(id)) {
        acc.needsAllow = false;
        delete noButton[id];
        queue = queue.filter(q => q.id !== id);
        lastApprovedAt[id] = Date.now(); // don't re-flag this same request while the detail page lingers
        saveState();
        logEvent('allow-resolved', id, `${acc.name}: approval detail shows "Allowed" and no Review/Approve button remains — clearing the stale Allow flag`);
        layoutViews();
        returnToChatAfterApprove(id, 'resolved');
      }
      break;
    }
  }
});

// Certificate failures (v1.0.5): record WHO presented the bad certificate
// (subject + issuer) on the tile so the interceptor can be named from a
// screenshot or the Diagnostics table — then REJECT it, always. Accepting
// would need event.preventDefault() + callback(true); that bypass is
// deliberately NOT done anywhere in this app, because it would expose
// every Muse session to whoever is intercepting the connection.
app.on('certificate-error', (_event, webContents, url, error, certificate, callback) => {
  for (const [id, view] of views) {
    if (view.webContents === webContents) {
      const prev = viewLoadState(id);
      viewLoad.set(id, {
        ...prev,
        certInfo: {
          error: String(error || ''),
          issuer: (certificate && certificate.issuerName) || '',
          subject: (certificate && certificate.subjectName) || '',
          url: String(url || ''),
        },
      });
      logEvent('certificate-error', id, `Muse ${id}: certificate rejected for ${url} (${error}) — issued to "${(certificate && certificate.subjectName) || '?'}" by "${(certificate && certificate.issuerName) || '?'}"`);
      break;
    }
  }
  callback(false); // reject — never accept a certificate that does not verify
});
// v1.0.36 engine: one instance only — launching again opens the tray
// engine's window instead of a second engine fighting for partitions.
const singleInstance = process.env.MUSE_MULTI_ALLOW_MULTI === '1'
  || app.requestSingleInstanceLock();
if (!singleInstance) app.quit();
app.on('second-instance', (_event, argv) => {
  // v1.0.58: a relaunch with --qa-enter while the gate process is still
  // alive (single-instance lock) must enter, not just show the window —
  // argv was previously discarded, so the flag silently did nothing.
  if (!loggedIn && (argv || []).includes(ENGINE_AUTOSTART_ARG)
      && authEntry.hasLoginRecord(loginRecord)) {
    engineAutostartLaunch = true;
    logEvent('auth-entry', null, 'ENTRY VIA WINDOWS AUTOSTART (second launch): entering FOREGROUND with existing local login, no password typed, window shown+focused');
    if (enterWithExistingLocalLogin('Windows login auto-start')) return;
  }
  if (!loggedIn && authEntry.qaEnterRequested(process.env, argv || [])) {
    logEvent('auth-entry', null, 'ENTRY VIA QA FLAG (second launch): entering with existing local login, no password typed');
    if (enterWithExistingLocalLogin('QA enter flag (second launch)')) return;
  }
  showEngineWindow('second launch');
});
app.whenReady().then(() => {
  if (!singleInstance) return;
  createWindow();
  // v1.0.27: after the PC sleeps/wakes, refresh the Firebase session
  // (and flush pending uploads) instead of failing silently.
  try {
    if (powerMonitor && typeof powerMonitor.on === 'function') {
      powerMonitor.on('resume', () => { maybeRefreshFirebaseSession('system resume'); if (loggedIn) { if (companionEnabled && !companionStatus.listening) startCompanion(); ensureHiddenAlwaysAllowViews('system-resume'); layoutViews({ push: false }); } });
    }
  } catch {}
});
app.on('window-all-closed', () => {
  // v1.0.83: no tray to live in — all windows closed means quit.
  if (process.platform !== 'darwin') app.quit();
});
app.on('before-quit', (event) => {
  quitting = true;
  if (updateQuitting) return; // v1.0.79 install in progress — exit now, no upload wait
  if (!appCloseCounted) { appCloseCounted = true; recordEvent('app_close'); }
  flushSaveState(); // v1.0.77 debounced state must land before exit
  saveEventStore();
  try { companionServer && companionServer.close(); } catch {}
  // Best-effort final upload, capped so quitting (or an update restart)
  // is never held hostage by the network.
  const wantEventUpload = eventStore.enabled && firebaseConfig && firebaseSession
    && eventCounts.pendingDays(eventStore, 1).length;
  const wantDiagUpload = uploadDiagnostics && firebaseConfig && firebaseSession && loggedIn
    && diagnosticsTailChanged();
  if (!quitUploadStarted && (wantEventUpload || wantDiagUpload)) {
    quitUploadStarted = true;
    event.preventDefault();
    Promise.race([
      Promise.all([
        wantEventUpload ? uploadEventSummaries('on quit') : Promise.resolve(true),
        // Quit bypasses the 5-minute rate cap (change-only still applies).
        wantDiagUpload ? uploadDiagnosticsLog('on quit', { force: true }) : Promise.resolve(true),
      ]),
      new Promise((resolve) => setTimeout(resolve, 2500)),
    ]).finally(() => app.quit());
  }
});
