// Muse Multi renderer — login gate, simple main screen, Settings panel.
// English-first, EN / বাংলা / Mixed switcher. All state comes from
// main.js via the 'state' event; this file only renders.
'use strict';
const I18N = {
  en: {
    accounts: 'Accounts', priorityMode: 'Priority mode', sets: 'Sets', autoFront: 'Bring to front when Allow arrives',
    sound: 'Sound', sleep: 'Sleep inactive tiles (save RAM)', search: 'Search accounts…',
    syncNote: 'Profile sync: not configured yet. Add firebase-config.json (see README) to sync your account list, priority and Always Allow settings to another PC. Muse logins never sync — each Muse needs a one-time login per new PC.',
    bringFront: 'Bring to front', snooze: 'Snooze 10 min', next: 'Next account →',
    usageReport: 'Usage report', recordEvents: 'Record usage events (counts + account labels only)',
    usageHint: 'Counts only — no chat text, Muse account emails, passwords, cookies, or URLs. When you are logged in with Firebase, one small daily summary uploads to your own Firebase (free Spark plan: a handful of writes a day).',
    copyReport: 'Copy report', autoDownloadUpdates: 'Download updates automatically (in background)',
    autoInstallUpdates: 'Install updates automatically (restart by itself)', updCountdown: '⬆ Updating to v{version} in {sec}s — Cancel', updBanner: 'Updating to v{version} in {sec}s — the app will close and reopen by itself.', updCancel: 'Cancel',
    updCheck: 'Check for updates', updChecking: 'Checking for updates…', updUpToDate: '✓ Up to date',
    updDownloading: '⬆ Downloading update…', updReady: '⬆ Update ready — Restart to update',
    updAvailable: '⬆ Update available — click to update', updFailed: 'Update check failed — retry',
    updApplying: 'Installing update — app will reopen…',
    updInstallFailed: '⬆ Update failed to install — click to retry',
    updBlocked: '⬆ Update ready — reinstall needed (admin folder)',
    updBlockedBanner: 'Update v{version} is ready, but the install folder needs admin permission, so the app cannot update itself here. Reinstall Muse Multi choosing "Only for me", or run the new installer — logins and settings are preserved.',
    settings: 'Settings', account: 'Account', currentEmail: 'Email', userId: 'User ID',
    saveUserId: 'Save User ID', newEmail: 'New email', currentPassword: 'Current password', changeEmail: 'Change email',
    userIdHint: '3-30 characters: letters, numbers, dot, underscore or hyphen. After saving, you can log in with your email or this User ID. On a brand-new PC, log in with email once first — then the User ID works there too.',
    copyTileScan: 'Copy tile scan', tileScanHint: 'Latest tile-scan line per account — paste it to AiSolution if an Allow card was missed.',
    uploadDiagnostics: 'Upload diagnostics log',
    uploadDiagHint: 'The sanitized app log (last 300 lines, emails/tokens removed) uploads to your own Firebase so AiSolution can read it without you relaying lines. A handful of writes a day, free Spark plan.',
    uploadDiagLocal: 'Local login mode: diagnostics log upload needs Firebase login — the log stays on this PC.',
    approvalSweep: 'Periodic approval check', approvalSweepEvery: 'Check Activity/Approvals every',
    approvalSweepHint: 'Backup: every interval, each Always Allow tile checks every place — this chat, the bottom-nav approval/history page, side chats, and Activity — approves anything pending (max 5), and returns to the chat it was on. Skips while you are typing in that tile.',
    recentEvents: 'Recent events (date-time | account | event)',
    instantUiUpdates: 'Instant UI updates (no restart)',
    instantUiHint: 'Small UI changes (layout, buttons, text) arrive inside the app without restarting. Bigger engine updates still install and restart by themselves, with no login.',
    uiUpdatedToast: 'UI updated to {version} — no restart needed',
    advancedMode: 'Advanced',
    advancedHint: 'Simple mode shows only accounts, Always Allow, layout and updates. Turn on Advanced for priority, comments, companion and other extras.',
    cloudExpired: 'Cloud login expired — log in once to resume sync and log upload.', cloudReloginBtn: 'Log in',
    cloudNotSetUp: 'Cloud login not set up on this copy — profile sync and log upload are off. Paste your Firebase config once in Settings.', cloudSetupBtn: 'Set up',
  },
  bn: {
    accounts: 'অ্যাকাউন্ট', priorityMode: 'Priority মোড', sets: 'সেট', autoFront: 'Allow এলে অটো সামনে আনবে',
    sound: 'সাউন্ড', sleep: 'অচল টাইল ঘুম পাড়ান (RAM বাঁচান)', search: 'অ্যাকাউন্ট খুঁজুন…',
    syncNote: 'প্রোফাইল সিঙ্ক: এখনো চালু হয়নি। firebase-config.json যোগ করলে (README দেখুন) আপনার অ্যাকাউন্ট লিস্ট, priority আর Always Allow সেটিংস অন্য PC-তে চলে আসবে। Muse-এর লগইন কখনো সিঙ্ক হবে না — প্রতিটা Muse-এ নতুন PC-তে প্রথমবার একবার করে লগইন করতে হবে।',
    bringFront: 'সামনে আনুন', snooze: '১০ মিনিট পরে মনে করান', next: 'পরের অ্যাকাউন্ট →',
    usageReport: 'ব্যবহারের রিপোর্ট', recordEvents: 'ব্যবহারের event গুনুন (শুধু সংখ্যা + account label)',
    usageHint: 'শুধু সংখ্যা — chat-এর লেখা, Muse account-এর email, password, cookie বা URL নয়। Firebase দিয়ে login থাকলে প্রতিদিন একটা ছোট summary আপনার নিজের Firebase-এ যাবে (free Spark plan: দিনে মাত্র কয়েকটা write)।',
    copyReport: 'রিপোর্ট copy করুন', autoDownloadUpdates: 'Update নিজে নিজে download হোক (background-এ)',
    autoInstallUpdates: 'Update নিজে নিজে install হোক (restart-ও নিজে নিজে)', updCountdown: '⬆ v{version}-এ update হচ্ছে {sec}s-এ — Cancel', updBanner: 'v{version}-এ update হচ্ছে {sec}s-এ — অ্যাপ নিজে বন্ধ হয়ে আবার খুলবে।', updCancel: 'Cancel',
    updCheck: 'Update check করুন', updChecking: 'Update check হচ্ছে…', updUpToDate: '✓ Up to date',
    updDownloading: '⬆ Update download হচ্ছে…', updReady: '⬆ Update ready — Restart করে update করুন',
    updAvailable: '⬆ Update আছে — click করে update করুন', updFailed: 'Update check fail — আবার চেষ্টা করুন',
    updApplying: 'Update বসছে — অ্যাপ আবার খুলবে…',
    updInstallFailed: '⬆ Update বসেনি — click করে আবার চেষ্টা করুন',
    updBlocked: '⬆ Update ready — আবার install লাগবে (admin folder)',
    updBlockedBanner: 'v{version} update ready, কিন্তু install folder-এ admin অনুমতি লাগে, তাই অ্যাপ এখানে নিজে update হতে পারবে না। Muse Multi আবার install করুন "Only for me" বেছে নিয়ে, অথবা নতুন installer চালান — login আর settings সব থাকবে।',
    settings: 'Settings', account: 'অ্যাকাউন্ট', currentEmail: 'Email', userId: 'User ID',
    saveUserId: 'User ID save করুন', newEmail: 'নতুন email', currentPassword: 'বর্তমান password', changeEmail: 'Email বদলান',
    userIdHint: '৩-৩০ অক্ষর: letter, number, dot, underscore বা hyphen। Save করার পর email দিয়েও login হবে, এই User ID দিয়েও হবে। একদম নতুন PC-তে প্রথমবার email দিয়ে login করুন — তারপর User ID-ও চলবে।',
    copyTileScan: 'Tile scan copy করুন', tileScanHint: 'প্রতিটা account-এর সর্বশেষ tile-scan লাইন — Allow card miss হলে AiSolution-কে paste করে পাঠান।',
    uploadDiagnostics: 'Diagnostics log upload করুন',
    uploadDiagHint: 'পরিষ্কার করা app log (শেষ ৩০০ লাইন, email/token বাদ) আপনার নিজের Firebase-এ upload হবে, যাতে আপনাকে লাইন পাঠাতে না হয় — AiSolution নিজে পড়তে পারবে। দিনে মাত্র কয়েকটা write, free Spark plan।',
    uploadDiagLocal: 'Local login mode: diagnostics log upload-এর জন্য Firebase login লাগবে — log এই PC-তেই থাকবে।',
    approvalSweep: 'নির্দিষ্ট সময় পরপর approval check', approvalSweepEvery: 'Activity/Approvals check করুন প্রতি',
    approvalSweepHint: 'Backup ব্যবস্থা: নির্দিষ্ট সময় পরপর Always Allow tile সব জায়গা check করবে — এই chat, bottom-nav approval/history page, side chat আর Activity — pending approval থাকলে allow দিয়ে (সর্বোচ্চ ৫টা) আগের chat-এ ফিরে আসবে। ওই tile-এ লিখতে থাকলে তখন যাবে না।',
    recentEvents: 'সাম্প্রতিক event (তারিখ-সময় | account | event)',
    instantUiUpdates: 'Instant UI update (restart ছাড়া)',
    instantUiHint: 'ছোট UI বদল (layout, button, লেখা) restart ছাড়াই অ্যাপের ভেতরে চলে আসবে। বড় engine update আগের মতোই নিজে install হয়ে restart হবে, login ছাড়া।',
    uiUpdatedToast: 'UI update হয়ে {version} হয়েছে — restart লাগেনি',
    advancedMode: 'Advanced (বাড়তি সেটিংস)',
    advancedHint: 'সাধারণ মোডে শুধু অ্যাকাউন্ট, Always Allow, layout আর update দেখাবে। Priority, comment, companion আর বাকি বাড়তি জিনিসের জন্য Advanced চালু করুন।',
    cloudExpired: 'Cloud login-এর মেয়াদ শেষ — sync আর log upload আবার চালু করতে একবার login করুন।', cloudReloginBtn: 'Login করুন',
    cloudNotSetUp: 'এই copy-তে cloud login সেটআপ করা নাই — profile sync আর log upload বন্ধ আছে। Settings-এ একবার Firebase config paste করুন।', cloudSetupBtn: 'সেটআপ করুন',
  },
  mixed: {
    accounts: 'Accounts', priorityMode: 'Priority মোড', sets: 'Sets', autoFront: 'Allow এলে auto সামনে আনবে',
    sound: 'Sound', sleep: 'Inactive tile sleep (RAM বাঁচবে)', search: 'Search accounts…',
    syncNote: 'Profile sync: এখনো চালু হয়নি। firebase-config.json যোগ করলে আপনার account list, priority আর Always Allow settings অন্য PC-তে auto চলে আসবে। Muse-এর login কখনো sync হবে না — প্রতিটা Muse-এ নতুন PC-তে প্রথমবার একবার করে login করতে হবে।',
    bringFront: 'সামনে আনুন', snooze: 'Snooze 10 min', next: 'Next account →',
    usageReport: 'Usage report', recordEvents: 'Usage event গুনুন (শুধু counts + account label)',
    usageHint: 'শুধু counts — chat text, Muse account email, password, cookie বা URL নয়। Firebase login থাকলে প্রতিদিন একটা ছোট summary আপনার নিজের Firebase-এ যাবে (free Spark plan: দিনে মাত্র কয়েকটা write)।',
    copyReport: 'Copy report', autoDownloadUpdates: 'Update automatic download হোক (background-এ)',
    autoInstallUpdates: 'Update automatic install হোক (restart-ও নিজে নিজে)', updCountdown: '⬆ v{version}-এ update হচ্ছে {sec}s-এ — Cancel', updBanner: 'v{version}-এ update হচ্ছে {sec}s-এ — অ্যাপ নিজে বন্ধ হয়ে আবার খুলবে।', updCancel: 'Cancel',
    updCheck: 'Update check করুন', updChecking: 'Update check হচ্ছে…', updUpToDate: '✓ Up to date',
    updDownloading: '⬆ Update download হচ্ছে…', updReady: '⬆ Update ready — Restart করে update করুন',
    updAvailable: '⬆ Update available — click করে update করুন', updFailed: 'Update check failed — retry করুন',
    updApplying: 'Update install হচ্ছে — অ্যাপ আবার খুলবে…',
    updInstallFailed: '⬆ Update install fail — click করে retry করুন',
    updBlocked: '⬆ Update ready — reinstall লাগবে (admin folder)',
    updBlockedBanner: 'Update v{version} ready, কিন্তু install folder-এ admin permission লাগে, তাই app এখানে নিজে update হতে পারবে না। Muse Multi reinstall করুন "Only for me" choose করে, অথবা নতুন installer run করুন — login আর settings preserved থাকবে।',
    settings: 'Settings', account: 'Account', currentEmail: 'Email', userId: 'User ID',
    saveUserId: 'User ID save করুন', newEmail: 'New email', currentPassword: 'Current password', changeEmail: 'Email change করুন',
    userIdHint: '3-30 characters: letters, numbers, dot, underscore বা hyphen। Save করার পর email দিয়েও login হবে, User ID দিয়েও হবে। Brand-new PC-তে প্রথমবার email দিয়ে login করুন — তারপর User ID চলবে।',
    copyTileScan: 'Copy tile scan', tileScanHint: 'প্রতিটা account-এর latest tile-scan লাইন — Allow card miss হলে AiSolution-কে paste করুন।',
    uploadDiagnostics: 'Diagnostics log upload করুন',
    uploadDiagHint: 'Sanitized app log (শেষ 300 লাইন, email/token বাদ) আপনার নিজের Firebase-এ upload হবে, যাতে AiSolution নিজে পড়তে পারে — আপনাকে লাইন relay করতে হবে না। দিনে কয়েকটা write, free Spark plan।',
    uploadDiagLocal: 'Local login mode: diagnostics log upload-এর জন্য Firebase login লাগবে — log এই PC-তেই থাকবে।',
    approvalSweep: 'Periodic approval check', approvalSweepEvery: 'Activity/Approvals check প্রতি',
    approvalSweepHint: 'Backup: interval পরপর Always Allow tile সব জায়গা check করবে — এই chat, bottom-nav approval/history, side chat আর Activity — pending থাকলে approve দিয়ে (max 5) আগের chat-এ ফিরে আসবে। Tile-এ typing করলে skip করবে।',
    recentEvents: 'Recent events (date-time | account | event)',
    instantUiUpdates: 'Instant UI update (restart ছাড়া)',
    instantUiHint: 'ছোট UI change (layout, button, text) restart ছাড়াই app-এর ভেতরে আসবে। বড় engine update নিজে install + restart হবে, login ছাড়া।',
    uiUpdatedToast: 'UI updated to {version} — restart লাগেনি',
    advancedMode: 'Advanced',
    advancedHint: 'Simple mode-এ শুধু accounts, Always Allow, layout আর update দেখাবে। Priority, comments, companion আর extras-এর জন্য Advanced on করুন।',
    cloudExpired: 'Cloud login expired — sync আর log upload resume করতে একবার login করুন।', cloudReloginBtn: 'Log in',
    cloudNotSetUp: 'Cloud login not set up — sync আর log upload বন্ধ আছে। Settings-এ একবার Firebase config paste করুন।', cloudSetupBtn: 'Set up',
  },
};
const t = (key) => (I18N[state.language] || I18N.en)[key] || I18N.en[key] || key;

const PALETTE = ['#7c5cff', '#0ea5e9', '#22c55e', '#f59e0b', '#ef4444', '#ec4899', '#14b8a6', '#f97316', '#a855f7', '#64748b'];
const colorFor = (id) => PALETTE[(id - 1) % PALETTE.length];

let state = {
  accounts: [], activity: {}, allowDebug: {}, alwaysAllow: [], autoAllowLog: [], autoFront: true, delays: {},
  auth: { firebase: false, loginExists: false, loggedIn: false, loginId: null, syncStatus: '' },
  noButton: {},
  focusedId: 1, history: [], language: 'en', layout: 4, needsAllow: [],
  pinnedSets: { A: null, B: null, C: null }, priorityMode: 'hybrid', priorityOrder: [],
  queue: [], scheduled: [], sleepInactive: false, soundOn: true, starred: [], templates: [], theme: 'dark',
  viewLoad: {}, autoDownloadUpdates: true, autoInstallUpdates: true, uploadDiagnostics: true, approvalSweep: true, approvalSweepMinutes: 2, instantUiUpdates: true, advancedMode: false, companionEnabled: true, companionLan: false, companionTestMode: false, uiVersion: null, uiSource: 'bundled', lastUiUpdate: null, usageReport: null, update: { status: 'idle', version: null, progress: null, message: '', lastCheckedAt: null },
  diagnostics: { logPath: '', recentLog: [] },
};
// Login gate UI state: 'create' (first run) or 'login'. Null = follow the
// main process (create when no login exists yet, login otherwise). The
// toggle link (Firebase mode) lets the user switch explicitly — e.g. a
// second PC where the account already exists.
let authModeOverride = null;
let authBusy = false;
let authCooldownTimer = null;
let authCooldownActive = false;
let authStateKnown = false; // until the first state push, show a neutral gate
let cloudBoxOpen = false; // v1.0.9 paste-config box on the auth screen
let countdowns = new Map(); // id -> seconds left
let searchTerm = '';
let settingsOpen = false;
let selectedBulk = new Set();
let sidebarLimit = 40; // v1.0.27 Lite: paged sidebar for up to 100 saved profiles
let currentSetToSave = 'A';

const $ = (id) => document.getElementById(id);
const listEl = $('accountList'), gridEl = $('grid'), statusEl = $('status'),
  banner = $('alertBanner'), alertText = $('alertText');

function nameFor(id) { const a = state.accounts.find(x => x.id === id); return a ? a.name : `Muse ${id}`; }
function baseNameFor(id) { const a = state.accounts.find(x => x.id === id); return (a && a.baseName) || `Muse ${id}`; }
function colorForId(id) { const a = state.accounts.find(x => x.id === id); return safeColor(a ? a.color : null, id); }
// v1.0.76: account names/colors reach innerHTML — escape names and
// whitelist #rrggbb colors so neither can inject markup/CSS.
function escHtml(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function safeColor(color, id) { return /^#[0-9a-fA-F]{6}$/.test(String(color || '')) ? String(color).toLowerCase() : colorFor(id || 1); }
function visibleIds() { const n = Math.min(5, Math.max(1, state.layout || 4)); return n === 1 ? [state.focusedId] : state.priorityOrder.slice(0, n); } // v1.0.50 owner chooses 1-5 shown
function colsFor(n) { return n === 1 ? 'cols-1' : n === 2 ? 'cols-2x1' : n === 3 ? 'cols-3x1' : n === 4 ? 'cols-2' : 'cols-3'; }
function aaCount() { return state.alwaysAllow.length; }
function aaState() { return aaCount() === 0 ? 'off' : aaCount() === state.accounts.length ? 'on' : 'partial'; }
function loadStateFor(id) { return (state.viewLoad && state.viewLoad[id]) || { error: null, status: 'loading' }; }

function applyI18n() {
  document.querySelectorAll('[data-i18n]').forEach(el => {
    // v1.0.16: don't wipe the Copy tile scan "Copied ✓" feedback on the
    // next state push (tile scans push state every minute).
    if (el.id === 'copyTileScanBtn' && Number(el.dataset.copiedUntil || 0) > Date.now()) return;
    el.textContent = t(el.dataset.i18n);
  });
  $('searchBox').placeholder = t('search');
  // The main process owns the sync wording (configured / synced / offline /
  // failed); fall back to the static note before the first state push.
  $('syncNote').textContent = (state.auth && state.auth.syncStatus) || t('syncNote');
  $('goToAllow').textContent = t('bringFront');
  $('snoozeBtn').textContent = t('snooze');
  $('nextBtn').textContent = t('next');
  document.querySelectorAll('.lang-switch button').forEach(b => b.classList.toggle('active', b.dataset.lang === state.language));
  document.body.dataset.theme = state.theme;
  // v1.0.23 Lite/simple mode (default): extras hidden until Advanced.
  document.body.dataset.uiMode = state.advancedMode ? 'advanced' : 'simple';
  const advBox = $('advancedModeOn');
  if (advBox) advBox.checked = !!state.advancedMode;
  if ($('companionOn')) $('companionOn').checked = state.companionEnabled !== false;
  if ($('companionLanOn')) $('companionLanOn').checked = !!state.companionLan;
  if ($('companionTestOn')) $('companionTestOn').checked = !!state.companionTestMode;
  if ($('engineModeOn')) $('engineModeOn').checked = state.engineMode !== false;
  if ($('startInTrayOn')) $('startInTrayOn').checked = state.startInTray !== false;
  if ($('autoStartEngineOn')) $('autoStartEngineOn').checked = state.autoStartEngine !== false;
  if ($('autoApprovePausedOn')) $('autoApprovePausedOn').checked = !!state.autoApprovePaused;
  if ($('idleSleepSel')) $('idleSleepSel').value = String(state.idleSleepMinutes != null ? state.idleSleepMinutes : 10);
  if ($('lowTierSel')) $('lowTierSel').value = String(state.lowTierHours || 3);
  if ($('autoCycleSel')) $('autoCycleSel').value = String(state.approvalSweepMinutes === 1 ? 1 : 2);
  if ($('engineStatus') && state.engine) {
    const e = state.engine;
    $('engineStatus').textContent = (state.autoApprovePaused ? '⏸ Auto approve PAUSED · ' : '● Engine running — control from phone/browser · ')
      + `${e.live} live · ${e.sleeping} sleeping · ${e.saved} saved`;
  }
  if ($('engineInfo') && state.engine) {
    const e = state.engine; const tc = e.tiers || {};
    $('engineInfo').textContent = `Tiers: Auto ${tc.auto || 0} · Active ${tc.active || 0} · Low ${tc.low || 0} (wake every ${e.lowTierHours || 3}h) · max ${e.maxLive || 7} live views`;
  }
  $('themeBtn').textContent = state.theme === 'dark' ? '☀ Light' : '☾ Dark';
}

function renderSidebar() {
  const term = searchTerm.trim().toLowerCase();
  listEl.innerHTML = '';
  // v1.0.23: Always-Allow-ON accounts automatically top the sidebar
  // (stable order among themselves). Display order only — priorityOrder
  // and the shown tiles stay exactly as the user chose them.
  const order = state.priorityOrder
    .filter(id => !term || nameFor(id).toLowerCase().includes(term))
    .map((id, i) => ({ id, i, on: state.alwaysAllow.includes(id) ? 0 : 1 }))
    .sort((a, b) => a.on - b.on || a.i - b.i)
    .map(x => x.id);
  const shownIds = visibleIds();
  $('accCount').textContent = state.accounts.length;
  // v1.0.27 Lite paging: render at most sidebarLimit rows (search
  // narrows first); shown / Always-Allow-ON / needs-Allow rows are
  // always included so paging can never hide an active account.
  const pinned = order.filter(id => shownIds.includes(id)
    || state.alwaysAllow.includes(id) || state.needsAllow.includes(id));
  const pageIds = [...pinned, ...order.filter(id => !pinned.includes(id))]
    .slice(0, Math.max(sidebarLimit, pinned.length));
  const pageSet = new Set(pageIds);
  order.filter(id => pageSet.has(id)).forEach((id, idx) => {
    const a = state.accounts.find(x => x.id === id);
    if (!a) return;
    const d = document.createElement('div');
    const need = state.needsAllow.includes(id);
    const aa = state.alwaysAllow.includes(id);
    const compact = state.accounts.length > 10;
    const hiddenAa = aa && !shownIds.includes(id);
    d.className = 'acc' + (id === state.focusedId ? ' active' : '') + (need ? ' needs-allow' : '') + (hiddenAa ? ' hidden-aa' : '') + (compact ? ' compact' : '');
    d.dataset.accountId = String(id);
    d.draggable = true;
    d.innerHTML = `<div class="acc-line1"><span class="dot" style="background:${safeColor(a.color, id)}"></span>
      <span class="nm">${escHtml(a.name)}${a.name !== baseNameFor(id) ? ` <small class="base-name">${escHtml(baseNameFor(id))}</small>` : ''}${state.starred.includes(id) ? ' ★' : ''}</span>
      <span class="st">${need ? 'Allow!' : hiddenAa ? 'Hidden · auto-checks' : shownIds.includes(id) ? 'Shown' : aa ? 'Always Allow ON' : 'Sleeping'}</span></div>
      <div class="acc-line2">
      <label class="aa-wrap" title="Always Allow — auto-click Allow after delay"><input type="checkbox" class="aa-check" ${aa ? 'checked' : ''} /><span class="aa-label">${compact ? '' : 'Always Allow'}</span></label>
      <select class="delay-sel advanced-only" title="Auto-allow delay (seconds)">${[3, 4, 5].map(s => `<option value="${s}" ${ (state.delays[id] || 5) === s ? 'selected' : ''}>${s}s</option>`).join('')}</select>
      <button class="mini advanced-only" title="Star">★</button></div>`;
    d.onclick = (e) => { if (e.target.closest('.aa-wrap,.delay-sel,.mini')) return; state.focusedId = id; window.museMulti.focusAccount(id); };
    d.querySelector('.aa-check').onchange = (e) => { window.museMulti.toggleAlwaysAllow(id, e.target.checked); };
    d.querySelector('.delay-sel').onchange = (e) => { window.museMulti.setAlwaysAllowDelay(id, Number(e.target.value)); };
    d.querySelector('.mini').onclick = (e) => { e.stopPropagation(); window.museMulti.starAccount(id, !state.starred.includes(id)); };
    d.ondragstart = (e) => e.dataTransfer.setData('text/plain', String(id));
    d.ondragover = (e) => e.preventDefault();
    d.ondrop = (e) => {
      e.preventDefault();
      const dragged = Number(e.dataTransfer.getData('text/plain'));
      const from = state.priorityOrder.indexOf(dragged), to = state.priorityOrder.indexOf(id);
      if (from < 0 || to < 0) return;
      state.priorityOrder.splice(to, 0, state.priorityOrder.splice(from, 1)[0]);
      window.museMulti.setPriority(state.priorityOrder);
    };
    d.ondblclick = () => {
      const name = window.prompt('Rename account:', a.name);
      if (name !== null) window.museMulti.renameAccount({ color: a.color, group: a.group, id, name: name.trim() || a.name });
    };
    listEl.appendChild(d);
  });
  if (order.length > pageIds.length) {
    const more = document.createElement('button');
    more.className = 'show-more';
    more.textContent = `Show more accounts (${pageIds.length} of ${order.length})`;
    more.onclick = () => { sidebarLimit += 40; renderSidebar(); };
    listEl.appendChild(more);
  }
}

function tileStatusText(vl) {
  // Per-tile status, shown in the tile header (which the WebContentsView
  // never covers) so the user can always see what the app thinks is
  // happening with this tile — v1.0.4.
  if (vl.status === 'loaded') return '✓ Loaded';
  if (vl.status === 'failed') return '✗ Failed';
  if (vl.status === 'sleeping') return 'Sleeping';
  return 'Loading…';
}

function tileBodyHtml(id) {
  // The Muse page (WebContentsView) covers this area once its content
  // has been VERIFIED. While it is loading or being checked the tile
  // shows a spinner; if the load failed it shows a plain-words error
  // with a Retry button — never a silent blank white tile (v1.0.4:
  // 'loaded' now means verified-loaded, and a blank shell is failed
  // at the 10s check instead of being shown).
  const vl = loadStateFor(id);
  if (vl.status === 'failed') {
    return `<div class="tile-error"><div class="err-title">Couldn't load Muse</div>
      <div class="err-msg">${vl.error || 'muse.ai did not load. Check your internet connection and try again.'}</div>
      <button data-act="retry">↻ Retry</button></div>`;
  }
  // v1.0.29: a loaded tile body is EMPTY. The old placeholder text
  // lived under the native view forever, so the renderer's own
  // placeholder detection was always true once loaded (placeholderMs
  // grew past 100s) and fed a recovery loop that kept reattaching
  // views until they stopped painting. Text only while not loaded.
  if (vl.status === 'loaded') return '';
  if (vl.status === 'sleeping') return `<div>Sleeping — loads when shown.</div>`;
  return `<div class="spinner"></div><div>Loading Muse…</div>`;
}

function renderGrid() {
  const vis = visibleIds();
  gridEl.className = colsFor(vis.length);
  gridEl.innerHTML = '';
  vis.forEach(id => {
    const need = state.needsAllow.includes(id);
    const aa = state.alwaysAllow.includes(id);
    const cd = countdowns.get(id);
    const vl = loadStateFor(id);
    const tEl = document.createElement('div');
    tEl.className = 'tile' + (need ? ' needs-allow' : '');
    tEl.dataset.tileId = String(id);
    tEl.innerHTML = `<div class="tile-head"><span class="dot" style="background:${colorForId(id)}"></span><b>${escHtml(nameFor(id))}${nameFor(id) !== baseNameFor(id) ? ` <small class="base-name">${escHtml(baseNameFor(id))}</small>` : ''}</b>
      <span class="tile-status ${vl.status}" title="${vl.status === 'failed' ? (vl.error || '').replace(/"/g, '&quot;') : ''}">${tileStatusText(vl)}</span>
      <span>${cd !== undefined ? `Auto-allow in ${cd}s… ` : state.noButton && state.noButton[id] ? (state.noButton[id].message || 'No Allow button found — reply in the chat') : need ? 'Allow needed — approve it' : 'muse.ai — separate login'}</span>
      ${cd !== undefined ? '<button data-act="cancel">Cancel auto-allow</button>' : need ? '<button data-act="approve" class="approve">Approve</button>' : ''}
      <label class="aa-wrap tile-aa" title="Always Allow"><input type="checkbox" class="aa-check" ${aa ? 'checked' : ''} /><span class="aa-label">Always Allow</span></label>
      <button data-act="reload">↻</button><button data-act="max">${state.layout === 1 ? 'Back to grid' : 'Fullscreen'}</button></div>
      <div class="tile-body">${tileBodyHtml(id)}</div>`;
    tEl.querySelector('[data-act="reload"]').onclick = () => window.museMulti.reloadAccount(id);
    const retryBtn = tEl.querySelector('[data-act="retry"]');
    if (retryBtn) retryBtn.onclick = () => window.museMulti.reloadAccount(id);
    tEl.querySelector('[data-act="max"]').onclick = () => {
      // Fullscreen must work even when the tile is already visible:
      // focusAccount alone only switches to layout 1 for a hidden
      // account, so set the layout explicitly first.
      if (state.layout === 1) { window.museMulti.setLayout(gridLayout); }
      else { state.focusedId = id; window.museMulti.setLayout(1); window.museMulti.focusAccount(id); }
    };
    const cancelBtn = tEl.querySelector('[data-act="cancel"]');
    if (cancelBtn) cancelBtn.onclick = () => window.museMulti.cancelAutoAllow(id);
    const approveBtn = tEl.querySelector('[data-act="approve"]');
    if (approveBtn) approveBtn.onclick = () => window.museMulti.manualApprove(id);
    tEl.querySelector('.aa-check').onchange = (e) => window.museMulti.toggleAlwaysAllow(id, e.target.checked);
    gridEl.appendChild(tEl);
  });
  reportTileRects();
}

// v1.0.23 tile-view recovery: the native WebContentsView must sit exactly
// over the tile body. Main's old fixed geometry (sidebar/topbar/header
// constants) drifted from the real CSS, and a view left at zero bounds
// showed shell placeholder text on a loaded tile (v1.0.29: loaded body is empty)
// (user screenshot 2026-12-14). Report every shown tile body's real rect
// plus placeholder state on render/resize; main positions the views from
// these rects and its watchdog repairs any drift. Deduped by signature so
// state pushes cannot loop.
let lastTileRectSig = '';
const placeholderSince = {}; // id -> first time loaded placeholder rendered
function reportTileRects() {
  if (!window.museMulti.tileRects) return;
  const rects = [];
  document.querySelectorAll('.tile[data-tile-id]').forEach((tEl) => {
    const id = Number(tEl.dataset.tileId);
    const body = tEl.querySelector('.tile-body');
    if (!body) return;
    const r = body.getBoundingClientRect();
    const vl = loadStateFor(id);
    // Real placeholder: shell text is showing because the tile is
    // NOT loaded yet. A loaded body is empty, so placeholderMs is 0.
    const placeholder = vl.status !== 'loaded'
      && !!(body.textContent || '').trim();
    if (placeholder) { if (!placeholderSince[id]) placeholderSince[id] = Date.now(); }
    else delete placeholderSince[id];
    rects.push({
      id,
      x: Math.round(r.left), y: Math.round(r.top),
      width: Math.round(r.width), height: Math.round(r.height),
      status: vl.status, placeholder,
      placeholderMs: placeholder ? Date.now() - placeholderSince[id] : 0,
    });
  });
  // placeholder age bucketed in the signature (v1.0.29: only ever
  // non-zero while loading/sleeping/failed — loaded body is empty).
  const sig = rects.map(r => [r.id, r.x, r.y, r.width, r.height, r.status,
    r.placeholder, r.placeholderMs > 5000 ? 'ph5' : 'ph0'].join(':')).join('|');
  if (sig === lastTileRectSig) return;
  lastTileRectSig = sig;
  try { window.museMulti.tileRects(rects); } catch {}
}
window.addEventListener('resize', () => { lastTileRectSig = ''; reportTileRects(); });
// Keep placeholderMs fresh even when nothing re-renders.
setInterval(reportTileRects, 2000);

// Update control (v1.0.12): ALWAYS visible in the main-screen top bar,
// left of the Settings gear — the user asked for the update option on
// the first screen AND the main screen, somewhere he can always see it.
// Before this it appeared only when an update existed, so it looked
// missing. The label shows the state; the click does the right thing:
// ready/available installs, up-to-date/failed checks again.
function updateLabel(u) {
  switch (u.status) {
    case 'checking': return t('updChecking');
    case 'up-to-date': return t('updUpToDate');
    case 'downloading': return `${t('updDownloading')}${u.progress != null ? ' ' + u.progress + '%' : ''}`;
    case 'ready': return `${t('updReady')}${u.version ? ' (v' + u.version + ')' : ''}`;
    case 'countdown': return t('updCountdown').replace('{version}', u.version || '').replace('{sec}', u.countdownSec != null ? u.countdownSec : '');
    case 'available': return `${t('updAvailable')}${u.version ? ' (v' + u.version + ')' : ''}`;
    case 'applying': return t('updApplying');
    case 'install-failed': return `${t('updInstallFailed')}${u.version ? ' (v' + u.version + ')' : ''}`;
    case 'install-blocked': return `${t('updBlocked')}${u.version ? ' (v' + u.version + ')' : ''}`;
    case 'error': return t('updFailed');
    default: return t('updCheck'); // idle / no-release: click checks again
  }
}
function renderUpdate() {
  const u = state.update || {};
  const btn = $('updateBtn');
  btn.classList.remove('hidden');
  btn.className = (u.status === 'ready' || u.status === 'countdown') ? 'upd-ready'
    : u.status === 'available' ? 'upd-available'
    : (u.status === 'error' || u.status === 'install-failed' || u.status === 'install-blocked') ? 'upd-error' : '';
  btn.disabled = ['checking', 'downloading', 'applying'].includes(u.status);
  btn.textContent = updateLabel(u);
  const checked = u.lastCheckedAt ? ` (checked ${new Date(u.lastCheckedAt).toLocaleTimeString()})` : '';
  btn.title = `${u.message || t('updCheck')}${checked}`;
  const st = $('updateStatus');
  if (st) st.textContent = u.status === 'checking' ? 'Checking…' : `${u.message || ''}${checked}`;
  // v1.0.14 grace-countdown banner: automatic install in Ns, Cancel
  // postpones to the next check cycle / next launch.
  const ub2 = $('updateBanner');
  if (ub2) {
    // v1.0.17: banner also for install-blocked (admin install folder).
    // v1.0.54: install-failed banner shows the plain reason + automatic
    // retry time (message from main), not just an orange button.
    const show = u.status === 'countdown' || u.status === 'install-blocked' || u.status === 'install-failed';
    ub2.classList.toggle('hidden', !show);
    if (show) {
      $('updateBannerText').textContent = u.status === 'install-failed'
        ? (u.message || t('updInstallFailed'))
        : (u.status === 'install-blocked' ? t('updBlockedBanner') : t('updBanner'))
          .replace('{version}', u.version || '')
          .replace('{sec}', u.countdownSec != null ? u.countdownSec : '');
      $('updateBannerCancel').textContent = t('updCancel');
      $('updateBannerCancel').classList.toggle('hidden', u.status !== 'countdown');
    }
  }
}
function renderTop() {
  const btn = $('aaAllBtn');
  const st = aaState();
  btn.className = 'aa-all ' + st;
  btn.textContent = `Always Allow All · ${st === 'on' ? 'ON' : st === 'partial' ? 'PARTIAL' : 'OFF'} · ${aaCount()}/${state.accounts.length}`;
  if (state.layout > 1) gridLayout = state.layout;
  document.querySelectorAll('#layouts button').forEach(b => b.classList.toggle('active', Number(b.dataset.layout) === state.layout));
  const vis = visibleIds();
  const lite = state.lite || {};
  statusEl.textContent = state.layout === 1
    ? `${nameFor(state.focusedId)} fullscreen — Esc for grid`
    : `${vis.length} shown · ${lite.sleeping != null ? lite.sleeping : state.accounts.length - vis.length} sleeping · Always Allow ON: ${aaCount()}` +
      (state.needsAllow.length ? ` · ⚠ ${state.needsAllow.length} need Allow` : ' · No Allow waiting');
  $('priorityMode').value = state.priorityMode;
  $('autoFront').checked = state.autoFront;
  $('soundOn').checked = state.soundOn;
  $('sleepOn').checked = state.sleepInactive;
  $('autoDownloadUpdatesOn').checked = state.autoDownloadUpdates !== false;
  $('autoInstallUpdatesOn').checked = state.autoInstallUpdates !== false;
  $('uploadDiagnosticsOn').checked = state.uploadDiagnostics !== false;
  $('approvalSweepOn').checked = state.approvalSweep !== false;
  $('approvalSweepMinutes').value = String(state.approvalSweepMinutes || 2);
  $('approvalSweepMinutes').disabled = state.approvalSweep === false;
  $('instantUiUpdatesOn').checked = state.instantUiUpdates !== false;
  $('uiVersionInfo').textContent = `App v${state.version || ''} · UI ${state.uiVersion || state.version || ''} (${state.uiSource || 'bundled'})`;
  $('uploadDiagnosticsOn').disabled = !(state.auth && state.auth.firebase);
  // v1.0.25: paste-config reachable in simple UI when not configured
  const cloudSec = $('cloudSetupSection');
  if (cloudSec) cloudSec.classList.toggle('hidden', !!(state.auth && state.auth.firebase));
  $('uploadDiagHint').textContent = (state.auth && state.auth.firebase) ? t('uploadDiagHint') : t('uploadDiagLocal');
  // v1.0.24: last diagnostics upload result, plainly — ok/failed,
  // when, and why (HTTP status / no config / toggle off).
  const du = (state.diagnostics && state.diagnostics.uploadInfo) || null;
  let duText = (state.diagnostics && state.diagnostics.uploadStatus) || '';
  if (du) {
    const when = (ts) => ts ? new Date(ts).toLocaleString() : 'never';
    if (!du.configPresent) duText = 'Cloud login not configured on this copy — diagnostics log stays on this PC.';
    else if (!du.toggleOn) duText = 'Diagnostics upload is OFF — log stays on this PC.';
    else if (du.lastError) duText = `Last diagnostics upload FAILED (${when(du.lastAttemptAt)}): ${du.lastError}. Retrying automatically. Last OK: ${when(du.lastOkAt)}.`;
    else if (du.lastOkAt) duText = `Diagnostics log last uploaded OK: ${when(du.lastOkAt)} (attempts: ${du.attempts}).`;
    else duText = duText || 'Diagnostics log has not uploaded yet on this copy.';
  }
  if (du) duText += ` Cloud config: ${du.configPresent ? 'yes' : 'no'} · Firebase session: ${du.sessionPresent ? 'yes' : 'no'}.`;
  $('diagUploadStatus').textContent = duText;
  // v1.0.25 cloud-login-expired banner (never blocks app use).
  // v1.0.26: also show on the dashboard when the cloud CONFIG is
  // missing (Hermes live: diagnostics failed on update resume and no
  // banner appeared, because the old condition required a config).
  const cloudBanner = $('cloudBanner');
  if (cloudBanner) {
    const configMissing = !!(state.auth && state.auth.cloudConfigMissing);
    const sessionMissing = !!(state.auth && state.auth.cloudSessionMissing);
    cloudBanner.classList.toggle('hidden', !(configMissing || sessionMissing));
    cloudBanner.dataset.mode = configMissing ? 'config' : 'session';
    if (configMissing) {
      $('cloudBannerText').textContent = t('cloudNotSetUp');
      $('cloudReloginBtn').textContent = t('cloudSetupBtn');
    } else if (sessionMissing) {
      $('cloudBannerText').textContent = t('cloudExpired');
      $('cloudReloginBtn').textContent = t('cloudReloginBtn');
    }
  }
  // v1.0.24: if a Muse display name was not auto-detected, say how to
  // set it once — manual rename persists and syncs.
  const unnamed = (state.accounts || []).filter(a => !a.autoName && a.nameSource !== 'manual');
  const nameHint = $('accountNameHint');
  if (nameHint) nameHint.textContent = unnamed.length
    ? `Account name not detected yet for ${unnamed.map(a => a.baseName || a.name).join(', ')} — double-click the account in the sidebar and rename it once (e.g. MD02); it will stay and sync.`
    : '';
  renderUpdate();
  // v1.0.15 Account section (Settings). Inputs are not clobbered while
  // typing; email change needs Firebase, local mode explains itself.
  const auth = state.auth || {};
  $('settingsBtn').textContent = `⚙ ${t('settings')}`;
  $('accountEmail').textContent = auth.email || (auth.firebase ? '—' : 'Local login (no email — your Login ID is your User ID)');
  const unameInput = $('usernameInput');
  if (document.activeElement !== unameInput) unameInput.value = auth.username || '';
  unameInput.disabled = !auth.firebase;
  $('saveUsernameBtn').disabled = !auth.firebase;
  $('newEmailInput').disabled = !auth.firebase;
  $('emailChangePassword').disabled = !auth.firebase;
  $('changeEmailBtn').disabled = !auth.firebase;
  $('loggedInAs').textContent = state.auth && state.auth.loginId
    ? `Logged in as ${state.auth.loginId}${state.auth.firebase ? ' (Firebase)' : ''}`
    : '';
}

// Mandatory login gate (v1.0.5). The overlay is the whole screen until
// login succeeds; the main process creates no Muse views and ignores
// every app action before that, so there is no way around it. First run
// creates the one login (ID + password, confirmed); later launches ask
// for it. With Firebase configured the ID is an email and the same
// credentials work on another PC, where the profile downloads.
function authMode() {
  if (state.auth && state.auth.cloudRelogin) return 'login';
  if (authModeOverride) return authModeOverride;
  return state.auth && state.auth.loginExists ? 'login' : 'create';
}
function renderAuth() {
  const auth = state.auth || {};
  const relogin = !!(auth.loggedIn && auth.cloudRelogin);
  $('authOverlay').classList.toggle('hidden', !!auth.loggedIn && !relogin);
  if (auth.loggedIn && !relogin) return;
  if (relogin) {
    $('authTitle').textContent = 'Cloud login';
    $('authSub').textContent = t('cloudExpired');
    $('authIdLabel').textContent = 'Email or User ID';
    const idInput = $('authId');
    if (!idInput.value && auth.email) idInput.value = auth.email;
    $('authConfirmRow').classList.add('hidden');
    $('authToggle').classList.add('hidden');
    $('authCloudSetup').classList.add('hidden');
    $('authCloudBox').classList.add('hidden');
    $('authCancel').classList.remove('hidden');
    $('authBtn').disabled = authBusy || authCooldownActive;
    if (!authCooldownActive) $('authBtn').textContent = t('cloudReloginBtn');
    return;
  }
  if (!authStateKnown) {
    $('authCancel').classList.add('hidden');
    $('authTitle').textContent = 'Muse Multi';
    $('authSub').textContent = 'Loading…';
    $('authBtn').disabled = true;
    return;
  }
  const mode = authMode();
  const create = mode === 'create';
  $('authTitle').textContent = create ? 'Create your login' : 'Log in';
  $('authSub').textContent = create
    ? (auth.firebase
      ? 'One login for Muse Multi. The same email + password on another PC opens your profile there.'
      // v1.0.9: say plainly this copy has no cloud sync, so a login
      // created here will not bring a profile from another PC.
      : 'One login for Muse Multi. This copy has no cloud sync, so the profile stays on this PC.')
    : (auth.installOverEntry
      // v1.0.45 manual install-over: Cancel really enters now.
      ? 'New version installed over the old one. Log in, or Cancel to keep using the app with your existing login.'
      : 'Enter your login to open Muse Multi.');
  // v1.0.45: Cancel is visible on the login gate whenever a login
  // already exists on this PC (install-over enters; a normal launch
  // explains login is required — never a silent no-op). Hidden on the
  // fresh create-login screen, where there is nothing to keep using.
  $('authCancel').classList.toggle('hidden', !(auth.loginExists && !create));
  // v1.0.15: login accepts Email OR User ID (create is email-only).
  $('authIdLabel').textContent = auth.firebase ? (create ? 'Email' : 'Email or User ID') : 'Login ID';
  $('authId').placeholder = auth.firebase ? (create ? 'Email' : 'Email or User ID') : 'Login ID';
  const idHint = $('authIdHint');
  const showHint = !!auth.firebase && !create;
  idHint.classList.toggle('hidden', !showHint);
  if (showHint) idHint.textContent = 'Log in with your email or your User ID. On a brand-new PC, log in with email once first — then your User ID works here too.';
  $('authConfirmRow').classList.toggle('hidden', !create);
  // Enabled unless an attempt is in flight or a cooldown is counting
  // down (during cooldown the button shows the wait instead).
  $('authBtn').disabled = authBusy || authCooldownActive;
  if (!authCooldownActive) $('authBtn').textContent = create ? 'Create login' : 'Log in';
  const toggle = $('authToggle');
  // v1.0.9: the toggle is ALWAYS visible — with or without Firebase
  // config, in create mode and login mode. Before this fix it only
  // appeared when Firebase was configured, so on a fresh copy without
  // config an existing user saw only "Create your login" and had no
  // way to switch to Log in.
  toggle.classList.remove('hidden');
  toggle.textContent = create ? 'I already have a login' : 'Create a new login';
  // v1.0.9: one-time cloud-login setup, shown only when this copy has
  // NO Firebase config loaded (e.g. plain public release). After a
  // successful paste the state push flips auth.firebase on and both
  // the button and the box disappear.
  $('authCloudSetup').classList.toggle('hidden', !!auth.firebase);
  $('authCloudBox').classList.toggle('hidden', !(cloudBoxOpen && !auth.firebase));
  // v1.0.9: update option on the first screen. The check runs at
  // startup before login; when a newer release exists the Update
  // button shows here (install only on click, same flow as the
  // main-screen top-right button). The status line reports the last
  // check plainly; the Check link re-checks manually.
  const u = state.update || {};
  const ub = $('authUpdateBtn');
  const showBtn = ['available', 'downloading', 'ready', 'countdown', 'applying', 'install-failed', 'install-blocked'].includes(u.status);
  ub.classList.toggle('hidden', !showBtn);
  if (showBtn) {
    ub.disabled = !['available', 'ready', 'countdown', 'install-failed', 'install-blocked'].includes(u.status);
    ub.textContent = u.status === 'install-blocked'
      ? `⬆ Update v${u.version} ready — install folder needs admin; reinstall "Only for me"`
      : u.status === 'install-failed'
      ? `⬆ Update failed to install: v${u.version} — click to retry`
      : u.status === 'countdown'
      ? `⬆ Updating to v${u.version} in ${u.countdownSec != null ? u.countdownSec : ''}s — Cancel`
      : u.status === 'ready'
      ? `⬆ Update ready: v${u.version} — Restart to update`
      : u.status === 'available'
        ? `⬆ Update available: v${u.version} — Update`
      : u.status === 'downloading'
        ? `Downloading v${u.version}…${u.progress != null ? ' ' + u.progress + '%' : ''}`
        : `Installing v${u.version} — the app will close and reopen…`;
  }
  const us = $('authUpdateStatus');
  const showStatus = ['idle', 'checking', 'up-to-date', 'no-release', 'error', 'install-failed', 'install-blocked'].includes(u.status);
  us.classList.toggle('hidden', !showStatus);
  if (showStatus) us.textContent = u.status === 'checking' ? 'Checking for updates…' : (u.message || '');
}
function setAuthError(msg) { $('authErr').textContent = msg || ''; }
function submitAuth() {
  if (authBusy) return;
  const id = $('authId').value.trim();
  const password = $('authPassword').value;
  const mode = authMode();
  // Instant feedback for the obvious mistakes; the main process
  // validates again and is the authority.
  if (!id) { setAuthError(state.auth.firebase ? 'Enter your email.' : 'Enter a login ID.'); return; }
  if (mode === 'create') {
    if (password.length < 8) { setAuthError('Password must be at least 8 characters.'); return; }
    if (password !== $('authConfirm').value) { setAuthError('Passwords do not match. Type the same password twice.'); return; }
  } else if (!password) { setAuthError('Enter your password.'); return; }
  setAuthError('');
  authBusy = true;
  $('authBtn').disabled = true;
  $('authBtn').textContent = mode === 'create' ? 'Creating…' : 'Logging in…';
  if (mode === 'create') window.museMulti.createLogin({ id, password, confirm: $('authConfirm').value });
  else window.museMulti.login({ id, password });
}

// Slim Allow queue strip on the main screen (hidden when nobody waits).
// Each waiting account gets its own Approve button.
function renderQueueStrip() {
  const strip = $('queueStrip');
  strip.classList.toggle('hidden', state.queue.length === 0);
  if (state.queue.length === 0) return;
  $('allowQueue').innerHTML = state.queue.map(q => `<div>${nameFor(q.id)} — waiting since ${new Date(q.at).toLocaleTimeString()}${q.snoozedUntil ? ' · snoozed until ' + new Date(q.snoozedUntil).toLocaleTimeString() : ''}${state.noButton && state.noButton[q.id] ? ' — ' + (state.noButton[q.id].message || 'No Allow button found on this page; this looks like a question waiting for your typed answer.') : ''} <button class="q-approve" data-q="${q.id}">Approve</button></div>`).join('');
  $('allowQueue').querySelectorAll('.q-approve').forEach(b => b.onclick = () => window.museMulti.manualApprove(Number(b.dataset.q)));
}

// Diagnostics (v1.0.4): per-account load state, so the next blank tile
// can actually be diagnosed from a screenshot or a copied report instead
// of guessed at. URL, load state, whether content was verified (with the
// probe numbers), and the last load error, per account.
function certText(vl) {
  // v1.0.5: name the interceptor — who the bad certificate was issued to
  // and by. Empty when no certificate error was captured for this tile.
  const ci = vl.certInfo;
  if (!ci || (!ci.subject && !ci.issuer)) return '';
  return `Certificate: issued to ${ci.subject || '(unknown)'} by ${ci.issuer || '(unknown)'}`;
}
function renderDiagnostics() {
  const box = $('diagBox');
  if (!box) return;
  const rows = state.accounts.map(a => {
    const vl = loadStateFor(a.id);
    const err = vl.lastError ? `${vl.lastError.code ?? ''} ${vl.lastError.description || ''}`.trim() : '—';
    const cert = certText(vl);
    return `<div class="diag-row"><b>${a.name}</b><span>${vl.url || '—'}</span><span>${vl.status}</span><span>${err}${cert ? '<br>' + cert : ''}</span></div>`;
  }).join('');
  const sync = state.auth && state.auth.syncStatus ? `<div class="diag-sync">${state.auth.syncStatus}</div>` : '';
  // v1.0.18: which copy is running, from where (multiple installs
  // confused every update diagnosis) + plain warning for bad locations.
  const inst = (state.diagnostics && state.diagnostics.install) || null;
  const instHtml = inst
    ? `<div class="diag-sync">Running Muse Multi v${inst.version} · UI ${(state.diagnostics && state.diagnostics.ui && state.diagnostics.ui.uiVersion) || state.uiVersion || inst.version} (${(state.diagnostics && state.diagnostics.ui && state.diagnostics.ui.source) || 'bundled'}) from ${String(inst.installDir || '').replace(/</g, '&lt;')}${inst.writable ? '' : ' (folder not writable)'}${inst.warning ? '<br><b>' + String(inst.warning).replace(/</g, '&lt;') + '</b>' : ''}</div>`
    : '';
  const ram = state.diagnostics && state.diagnostics.ram;
  const ramHtml = ram ? `<div class="diag-sync">RAM: shell ${ram.shellMB == null ? '?' : ram.shellMB}MB · total ${ram.totalMB == null ? '?' : ram.totalMB}MB · ${ram.tiles.map(t => `${t.label} ${t.state} ${t.ramMB == null ? '?' : t.ramMB}MB`).join(' · ')}${ram.lite ? ` · Lite saved ${ram.lite.saved}, shown ${ram.lite.shown}, live ${ram.lite.live}, sleeping ${ram.lite.sleeping}` : ''}</div>` : '';
  box.innerHTML = instHtml + ramHtml + sync + `<div class="diag-head"><span>Account</span><span>URL</span><span>Load state</span><span>Last error</span></div>` + rows;
  const logBox = $('logBox');
  if (logBox) {
    const d = state.diagnostics || {};
    const lines = (d.recentLog || []).slice(-30);
    logBox.innerHTML = `<div class="hint">Log file: ${d.logPath || '—'}</div>` +
      (lines.length ? lines.map(l => `<div class="log-line">${l.replace(/</g, '&lt;')}</div>`).join('') : '<div>No log entries yet.</div>');
  }
}

// Everything that used to fill the main screen now lives in the Settings
// panel (gear icon). Same controls, same code — only hidden from the main
// screen. Rendered on every state push so the panel is never stale.
function usagePercent(part, whole) {
  return whole > 0 ? `${Math.round((part / whole) * 100)}%` : '—';
}
function usageAccountRows(day) {
  const accounts = (day && day.accounts) || {};
  return Object.entries(accounts)
    .sort((a, b) => Number(a[0]) - Number(b[0]))
    .map(([, account]) => account);
}
function renderUsageDay(title, day) {
  if (!day) return '';
  const c = day.counts || {};
  const autoAttempts = (c.auto_approve || c.auto_allow || 0) + (c.auto_allow_fail || 0);
  const returnAttempts = (c.return_to_chat_success || 0) + (c.return_to_chat_fail || 0);
  const avg = day.tileLoad && day.tileLoad.count
    ? `${Math.round(day.tileLoad.totalMs / day.tileLoad.count)} ms` : '—';
  const rows = usageAccountRows(day).map((account) => {
    const ac = account.counts || {};
    const always = ((account.autoAllowPaths || {})['always-allow-toggle'] || 0)
      + ((account.autoAllowPaths || {})['always-allow-button'] || 0);
    const aAvg = account.tileLoad && account.tileLoad.count
      ? `${Math.round(account.tileLoad.totalMs / account.tileLoad.count)} ms` : '—';
    const label = String(account.label || '').replace(/</g, '&lt;');
    return `<div class="usage-row"><b>${label}</b><span>Allow ${ac.allow_detected || 0}</span><span>Countdown ${ac.countdown_started || 0}</span><span>Auto ${ac.auto_approve || ac.auto_allow || 0}</span><span>Always ${always}</span><span>Plain ${(account.autoAllowPaths || {})['plain-allow'] || 0}</span><span>Manual ${ac.manual_approve || 0}</span><span>Failed ${ac.approve_fail || 0}</span><span>Hunt ${ac.approval_hunt_success || 0}/${ac.approval_hunt_fail || 0}</span><span>Return ${ac.return_to_chat_success || 0}/${(ac.return_to_chat_success || 0) + (ac.return_to_chat_fail || 0)}</span><span>Avg load ${aAvg}</span><span>Load failed ${ac.tile_load_fail || 0}</span><span>Sweep ${ac.approval_sweep_approved || 0}/${ac.approval_sweep_start || 0}</span><span>Bottom-nav ${ac.bottom_nav_sweep || 0}</span><span>Hidden ${ac.hidden_account_approved || 0}/${ac.hidden_account_check || 0}</span><span>Tile recovered ${ac.tile_view_recovered || 0}</span></div>`;
  }).join('');
  // v1.0.19: full event catalog, grouped. Labels are fixed strings from
  // the app (never user/chat content); counts only.
  const groups = [
    ['App', [['Opened', 'app_open'], ['Closed', 'app_close'], ['Login ok', 'login_success'], ['Login failed', 'login_fail'], ['Logout', 'logout'], ['Update-resume login', 'update_resume_login'], ['Crashes/hangs', 'crash_or_hang']]],
    ['Tiles and accounts', [['Loaded', 'tile_load_success'], ['Load failed', 'tile_load_fail'], ['Reloads', 'tile_reload'], ['Accounts added', 'account_added'], ['Accounts removed', 'account_removed'], ['Layout changes', 'layout_changed'], ['Fullscreen in', 'fullscreen_enter'], ['Fullscreen out', 'fullscreen_exit'], ['Tile focus', 'tile_focus']]],
    ['Allow', [['Toggle ON', 'toggle_on'], ['Toggle OFF', 'toggle_off'], ['Allow All ON', 'always_allow_all_on'], ['Allow All OFF', 'always_allow_all_off'], ['Delay changes', 'delay_changed'], ['Detected', 'allow_detected'], ['Countdowns', 'countdown_started'], ['Cancelled', 'countdown_cancelled'], ['Auto-approved', 'auto_approve'], ['Manual', 'manual_approve'], ['Approve failed', 'approve_fail'], ['Click ineffective', 'click_ineffective'], ['Click retries', 'click_retry'], ['Hunts started', 'approval_hunt_start'], ['Hunts found', 'approval_hunt_success'], ['Hunts failed', 'approval_hunt_fail'], ['Sweeps started', 'approval_sweep_start'], ['Sweep approved', 'approval_sweep_approved'], ['Sweeps none', 'approval_sweep_none'], ['Sweeps aborted', 'approval_sweep_abort'], ['Bottom-nav checks', 'bottom_nav_sweep'], ['Hidden checks', 'hidden_account_check'], ['Hidden approved', 'hidden_account_approved'], ['Tile views recovered', 'tile_view_recovered'], ['Return OK', 'return_to_chat_success'], ['Return failed', 'return_to_chat_fail']]],
    ['Update', [['Checks', 'update_check'], ['Check failed', 'update_check_fail'], ['Available', 'update_available'], ['Download started', 'update_download_start'], ['Download OK', 'update_download_success'], ['Download failed', 'update_download_fail'], ['Countdowns', 'update_countdown'], ['Install started', 'update_install_start'], ['Install OK', 'update_install_success'], ['Install failed', 'update_install_fail'], ['Blocked (not writable)', 'update_blocked_not_writable'], ['Heartbeat aborts', 'heartbeat_abort'], ['UI checks', 'ui_update_check'], ['UI downloaded', 'ui_update_downloaded'], ['UI applied', 'ui_update_applied'], ['UI failed', 'ui_update_failed'], ['UI rollbacks', 'ui_update_rollback']]],
    ['Sync and diagnostics', [['Profile sync OK', 'profile_sync_success'], ['Profile sync failed', 'profile_sync_fail'], ['Diagnostics upload OK', 'diagnostics_upload_success'], ['Diagnostics upload failed', 'diagnostics_upload_fail'], ['Event summary uploads', 'event_summary_upload']]],
    ['Companion', [['Connections', 'companion_connect'], ['Commands', 'companion_command']]],
    ['Settings', [['Settings opened', 'settings_opened'], ['User ID set', 'username_set'], ['Email changed', 'email_changed'], ['Diagnostics ON', 'diagnostics_toggle_on'], ['Diagnostics OFF', 'diagnostics_toggle_off']]],
  ];
  const groupHtml = groups.map(([name, items]) =>
    `<div><b>${name}:</b> ${items.map(([label, key]) => `${label} ${c[key] || 0}`).join(' · ')}</div>`).join('');
  const cc = day.companionCommands || {};
  return `<h4>${title} (${day.date})</h4>`
    + groupHtml
    + `<div>Companion by type: Allow ${cc.allow || 0} · Always Allow ${cc.always_allow || 0} · Always Allow All ${cc.always_allow_all || 0} · Comment ${cc.comment || 0} · Other ${cc.other || 0} · Avg load ${avg} · Auto success ${usagePercent(c.auto_approve || c.auto_allow || 0, autoAttempts)} · Return success ${usagePercent(c.return_to_chat_success || 0, returnAttempts)}</div>`
    + (rows || '<div>No per-account activity recorded yet.</div>');
}
function renderUsageReport() {
  const box = $('usageReportBox');
  if (!box) return;
  const report = state.usageReport;
  $('eventRecordingOn').checked = !report || report.enabled !== false;
  $('usageUploadStatus').textContent = report ? (report.lastUploadStatus || '') : '';
  if (!report) { box.textContent = 'No usage recorded yet.'; return; }
  const esc = (x) => String(x == null ? '' : x).replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const recent = (report.recentEvents || []).slice().reverse()
    .map((e) => `<div>${esc(e.at)} | ${esc(e.account || 'App')} | ${esc(e.type)}${e.detail ? ' | ' + esc(e.detail) : ''}</div>`).join('');
  box.innerHTML = renderUsageDay('Today', report.today)
    + renderUsageDay('Last 7 days', report.last7Total)
    + `<h4>${t('recentEvents')}</h4>` + (recent || '<div>No timestamped events recorded yet.</div>');
}
function renderSettings() {
  renderUsageReport();
  renderDiagnostics();
  // Auto-allow log (auto + manual Approve attempts, with clear results
  // and the flow stage: direct Approve, Review → Approve, or Review
  // opened with no Approve button appearing)
  $('autoLog').innerHTML = state.autoAllowLog.length
    ? state.autoAllowLog.slice().reverse().map(x => {
      const stageTxt = x.stage === 'review-then-approve' ? ' · Review → Approve' : x.stage === 'review-opened' ? ' · Review opened, no Approve button appeared' : '';
      const base = x.manual
        ? (x.clicked ? 'manual Approve clicked ✓' : 'manual Approve — button not found')
        : `auto-allowed after ${x.delay}s`;
      return `<div>${nameFor(x.id)} — ${base}${stageTxt} · ${new Date(x.at).toLocaleTimeString()}${!x.manual && !x.clicked && x.stage !== 'review-opened' ? ' (button not found)' : ''}</div>`;
    }).join('')
    : 'No auto-allows yet.';
  // Detection debug — what the page scan last saw, per account. When
  // auto-allow (or manual Approve) finds no button, this lists the visible
  // buttons that WERE on the page, so the real Allow label can be named.
  // It also records whether the detected control was a Review link or an
  // Allow/Approve button, and which flow stage was reached.
  const dbg = state.allowDebug || {};
  const dbgIds = Object.keys(dbg);
  $('debugBox').innerHTML = dbgIds.length
    ? dbgIds.map(k => {
      const d = dbg[k];
      return `<div><b>${nameFor(Number(k))}</b> · ${new Date(d.at).toLocaleTimeString()} · ${d.source === 'detected' ? 'detected' : d.source === 'manual' ? 'manual Approve found nothing' : 'auto-allow found nothing'}${d.detected ? `<br>Detected button: "${d.detected}"${d.detectedKind ? ' (' + (d.detectedKind === 'review' ? 'Review stage' : 'Approve stage') + ')' : ''}` : ''}${d.stage ? `<br>Flow stage: ${d.stage}` : ''}<br>Visible buttons: ${d.buttons && d.buttons.length ? d.buttons.join(' | ') : '(none found)'}</div>`;
    }).join('')
    : 'No detection events yet. When an Allow request is detected, or an auto-allow finds no button, the button texts found on the page appear here.';
  // Templates
  $('templateList').innerHTML = state.templates.map((tp, i) =>
    `<div class="tpl"><span>${tp}</span><button data-i="${i}">Use</button><button data-r="${i}">✕</button></div>`).join('');
  $('templateList').querySelectorAll('[data-i]').forEach(b => b.onclick = () => {
    const text = state.templates[Number(b.dataset.i)];
    const ids = [...selectedBulk.size ? selectedBulk : visibleIds()];
    window.museMulti.bulkComment(ids, text);
  });
  $('templateList').querySelectorAll('[data-r]').forEach(b => b.onclick = () => window.museMulti.removeTemplate(Number(b.dataset.r)));
  // Scheduler
  $('schedList').innerHTML = state.scheduled.map(s =>
    `<div>${nameFor(s.accountId)} · ${new Date(s.at).toLocaleString()} · ${s.text} ${s.done ? '✓ done' : '⏳ waiting'}</div>`).join('') || 'Nothing scheduled.';
  // Activity + daily summary
  const today = new Date().toDateString();
  let cToday = 0, aToday = 0;
  $('activityBox').innerHTML = state.accounts.map(a => {
    const act = state.activity[a.id] || { allows: 0, comments: 0, lastActive: null };
    return `<div>${a.name} — ${act.comments} comments · ${act.allows} allows · last active ${act.lastActive ? new Date(act.lastActive).toLocaleTimeString() : '—'}</div>`;
  }).join('');
  state.history.forEach(h => { if (new Date(h.at).toDateString() === today) { if (h.type === 'auto-allowed' || h.type === 'allow-needed') aToday++; } });
  cToday = Object.values(state.activity).reduce((s, a) => s + (a.comments || 0), 0);
  $('dailyBox').textContent = `Today: ${cToday} comments queued · ${aToday} Allow events · ${state.alwaysAllow.length} accounts on Always Allow.`;
  $('historyBox').innerHTML = state.history.slice(0, 15).map(h =>
    `<div>${new Date(h.at).toLocaleTimeString()} — ${h.type}${h.id ? ' · ' + nameFor(h.id) : ''} ${h.text || ''}</div>`).join('') || 'No activity yet.';
}

function render() { applyI18n(); renderAuth(); renderSidebar(); renderGrid(); renderTop(); renderQueueStrip(); renderSettings(); }

function openSettings() {
  settingsOpen = true; $('settingsModal').classList.remove('hidden'); renderSettings();
  // Tell main to hide the views while the modal is open: a positioned
  // WebContentsView sits on top of all renderer DOM and would cover the
  // modal (v1.0.4, found by testing).
  window.museMulti.settingsOpened();
}
function closeSettings() {
  settingsOpen = false; $('settingsModal').classList.add('hidden');
  window.museMulti.settingsClosed();
}

// ------------------------------------------------------------------ events
let gridLayout = 4; // owner's chosen simultaneous count; Back/Esc returns to it
document.querySelectorAll('#layouts button').forEach(b => b.onclick = () => { const n = Number(b.dataset.layout); if (n > 1) gridLayout = n; window.museMulti.setLayout(n); });
$('aaAllBtn').onclick = () => window.museMulti.toggleAlwaysAllowAll(aaState() !== 'on');
$('searchBox').oninput = (e) => { searchTerm = e.target.value; sidebarLimit = 40; renderSidebar(); };
$('settingsBtn').onclick = () => openSettings();
// v1.0.15 Account: save User ID / change email (main validates + re-auths)
$('saveUsernameBtn').onclick = () => {
  $('accountMsg').textContent = 'Saving…';
  window.museMulti.setUsername({ username: $('usernameInput').value.trim() });
};
$('changeEmailBtn').onclick = () => {
  $('accountMsg').textContent = 'Changing email…';
  window.museMulti.changeEmail({
    email: $('newEmailInput').value.trim(),
    password: $('emailChangePassword').value,
  });
};
$('settingsClose').onclick = () => closeSettings();
$('settingsModal').addEventListener('click', (e) => { if (e.target === $('settingsModal')) closeSettings(); });
$('priorityMode').onchange = (e) => window.museMulti.setPriorityMode(e.target.value);
document.querySelectorAll('[data-set]').forEach(b => b.onclick = () => { currentSetToSave = b.dataset.set; window.museMulti.loadSet(b.dataset.set); });
$('saveSetBtn').onclick = () => window.museMulti.saveSet(currentSetToSave, [...state.priorityOrder]);
$('resetPriorityBtn').onclick = () => window.museMulti.resetPriority();
$('resetLayoutBtn').onclick = () => window.museMulti.resetLayout();
$('resetAllBtn').onclick = () => { if (window.confirm('Reset priority, layout and Always Allow to defaults?')) window.museMulti.resetAll(); };
$('autoFront').onchange = (e) => window.museMulti.toggleAutoFront(e.target.checked);
$('soundOn').onchange = (e) => window.museMulti.toggleSound(e.target.checked);
$('sleepOn').onchange = (e) => window.museMulti.toggleSleep(e.target.checked);
$('eventRecordingOn').onchange = (e) => window.museMulti.toggleEventRecording(e.target.checked);
$('autoDownloadUpdatesOn').onchange = (e) => window.museMulti.toggleAutoDownloadUpdates(e.target.checked);
$('autoInstallUpdatesOn').onchange = (e) => window.museMulti.toggleAutoInstallUpdates(e.target.checked);
$('uploadDiagnosticsOn').onchange = (e) => window.museMulti.toggleUploadDiagnostics(e.target.checked);
$('approvalSweepOn').onchange = (e) => window.museMulti.toggleApprovalSweep(e.target.checked);
if ($('advancedModeOn')) $('advancedModeOn').onchange = (e) => window.museMulti.toggleAdvancedMode(e.target.checked);
if ($('companionOn')) $('companionOn').onchange = (e) => window.museMulti.toggleCompanion(e.target.checked);
if ($('companionLanOn')) $('companionLanOn').onchange = (e) => window.museMulti.toggleCompanionLan(e.target.checked);
if ($('companionTestOn')) $('companionTestOn').onchange = (e) => window.museMulti.toggleCompanionTest(e.target.checked);
if ($('engineModeOn')) $('engineModeOn').onchange = (e) => window.museMulti.toggleEngineMode(e.target.checked);
if ($('startInTrayOn')) $('startInTrayOn').onchange = (e) => window.museMulti.toggleStartInTray(e.target.checked);
if ($('autoStartEngineOn')) $('autoStartEngineOn').onchange = (e) => window.museMulti.toggleAutoStartEngine(e.target.checked);
if ($('autoApprovePausedOn')) $('autoApprovePausedOn').onchange = (e) => window.museMulti.toggleAutoApprovePaused(e.target.checked);
if ($('idleSleepSel')) $('idleSleepSel').onchange = (e) => window.museMulti.setIdleSleepMinutes(Number(e.target.value));
if ($('lowTierSel')) $('lowTierSel').onchange = (e) => window.museMulti.setLowTierHours(Number(e.target.value));
if ($('autoCycleSel')) $('autoCycleSel').onchange = (e) => window.museMulti.setApprovalSweepMinutes(Number(e.target.value));
if ($('bulkTop5Btn')) $('bulkTop5Btn').onclick = () => window.museMulti.bulkTopTier(5);
if ($('bulkTop10Btn')) $('bulkTop10Btn').onclick = () => window.museMulti.bulkTopTier(10);
if ($('engineHideBtn')) $('engineHideBtn').onclick = () => window.museMulti.engineHide();
$('approvalSweepMinutes').onchange = (e) => window.museMulti.setApprovalSweepMinutes(Number(e.target.value));
$('instantUiUpdatesOn').onchange = (e) => window.museMulti.toggleInstantUiUpdates(e.target.checked);
$('copyTileScanBtn').onclick = async () => {
  const scan = (state.diagnostics && state.diagnostics.tileScan) || {};
  const lines = state.accounts.map(a => {
    const e = scan[a.id] || scan[String(a.id)];
    if (!e) return `${a.name}: no tile scan yet`;
    let out = `${a.name} [${e.at || ''}] ${e.line || 'no periodic scan yet'}`;
    if (e.indicator) out += `\n${a.name} [${e.indicatorAt || ''}] ${e.indicator}`;
    return out;
  });
  const text = `Muse Multi v${state.version || ''} tile scan — ${new Date().toISOString()}\n` + lines.join('\n');
  let done = false;
  try { window.museMulti.copyText(text); done = true; } catch {}
  if (!done) {
    try { await navigator.clipboard.writeText(text); done = true; } catch {}
  }
  $('copyTileScanBtn').dataset.copiedUntil = String(Date.now() + 2000);
  $('copyTileScanBtn').textContent = done ? 'Copied ✓' : 'Copy failed';
  setTimeout(() => { $('copyTileScanBtn').textContent = t('copyTileScan'); }, 2000);
};
$('updateBannerCancel').onclick = () => window.museMulti.cancelAutoInstall();
$('copyReportBtn').onclick = async () => {
  const text = (state.usageReport && state.usageReport.reportText) || 'No usage recorded yet.';
  let done = false;
  try { await navigator.clipboard.writeText(text); done = true; } catch {}
  if (!done) {
    const ta = document.createElement('textarea');
    ta.value = text; document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); done = true; } catch {}
    ta.remove();
  }
  $('copyReportBtn').textContent = done ? 'Copied ✓' : 'Copy failed';
  setTimeout(() => { $('copyReportBtn').textContent = t('copyReport'); }, 2000);
};
$('copyDiagBtn').onclick = async () => {
  const lines = state.accounts.map(a => {
    const vl = loadStateFor(a.id);
    return `${a.name}: url=${vl.url || '—'} state=${vl.status} lastError=${vl.lastError ? JSON.stringify(vl.lastError) : '—'} cert=${vl.certInfo ? JSON.stringify(vl.certInfo) : '—'} error=${vl.error || '—'}`;
  });
  const sync = state.auth && state.auth.syncStatus ? `\n${state.auth.syncStatus}` : '';
  const d = state.diagnostics || {};
  const logTxt = `\nLog file: ${d.logPath || '—'}\nRecent log:\n${(d.recentLog || []).join('\n')}`;
  const inst = d.install ? `\nInstall: v${d.install.version} at ${d.install.installDir} (writable: ${d.install.writable})${d.install.warning ? '\nWarning: ' + d.install.warning : ''}` : '';
  const text = `Muse Multi v${state.version || ''} diagnostics — ${new Date().toISOString()}${sync}${inst}\n` + lines.join('\n') + logTxt;
  let done = false;
  try { await navigator.clipboard.writeText(text); done = true; } catch {}
  if (!done) {
    const ta = document.createElement('textarea');
    ta.value = text; document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); done = true; } catch {}
    ta.remove();
  }
  $('copyDiagBtn').textContent = done ? 'Copied ✓' : 'Copy failed — select the text above';
  setTimeout(() => { $('copyDiagBtn').textContent = 'Copy diagnostics'; }, 2000);
};
$('simulateBtn').onclick = () => window.museMulti.simulateAllow(visibleIds()[0] || 1);
$('addAccBtn').onclick = () => {
  if (state.accounts.length >= 100) { window.alert('Account list is full (100 saved accounts). Remove one before adding.'); return; }
  const name = window.prompt('New account name:', `Muse ${state.accounts.length + 1}`);
  if (name !== null) window.museMulti.addAccount(name.trim() || undefined);
};
$('removeAccBtn').onclick = () => {
  if (window.confirm(`Remove ${nameFor(state.focusedId)} from the list? Its saved login stays on this PC but the account will not show.`)) window.museMulti.removeAccount(state.focusedId);
};
$('goToAllow').onclick = () => {
  const id = state.needsAllow[0]; if (!id) return;
  state.focusedId = id; window.museMulti.focusAccount(id);
  banner.classList.add('hidden');
};
$('approveBtn').onclick = () => {
  const id = state.needsAllow[0]; if (!id) return;
  window.museMulti.manualApprove(id);
};
$('snoozeBtn').onclick = () => {
  const id = state.needsAllow[0]; if (!id) return;
  window.museMulti.snoozeAllow(id, 10); banner.classList.add('hidden');
};
$('addTemplateBtn').onclick = () => { const v = $('newTemplate').value.trim(); if (v) { window.museMulti.addTemplate(v); $('newTemplate').value = ''; } };
$('bulkSendBtn').onclick = () => {
  const text = $('bulkText').value.trim(); if (!text) return;
  const ids = [...selectedBulk.size ? selectedBulk : visibleIds()];
  window.museMulti.bulkComment(ids, text); $('bulkText').value = '';
};
$('schedAddBtn').onclick = () => {
  const text = $('schedText').value.trim(), at = $('schedTime').value;
  if (!text || !at) return;
  window.museMulti.scheduleComment(state.focusedId, new Date(at).toISOString(), text);
  $('schedText').value = '';
};
$('nextBtn').onclick = () => {
  const i = state.priorityOrder.indexOf(state.focusedId);
  const next = state.priorityOrder[(i + 1) % state.priorityOrder.length];
  state.focusedId = next; window.museMulti.focusAccount(next);
};
document.querySelectorAll('.lang-switch button').forEach(b => b.onclick = () => window.museMulti.setLanguage(b.dataset.lang));
$('themeBtn').onclick = () => window.museMulti.setTheme(state.theme === 'dark' ? 'light' : 'dark');
// Login gate (v1.0.5): submit on button or Enter in any field; the
// toggle switches between create and log-in (Firebase mode).
$('authBtn').onclick = () => submitAuth();
$('cloudReloginBtn').onclick = () => {
  // Config missing: the fix is pasting the config in Settings.
  // Session missing: the fix is one cloud re-login.
  if ($('cloudBanner').dataset.mode === 'config') {
    openSettings();
    const sec = $('cloudSetupSection');
    if (sec) sec.scrollIntoView({ block: 'start' });
    const ta = $('settingsCloudText');
    if (ta) setTimeout(() => ta.focus(), 50);
  } else window.museMulti.cloudRelogin();
};
$('settingsCloudSave').onclick = () => {
  $('settingsCloudMsg').textContent = 'Saving…';
  window.museMulti.saveCloudConfig($('settingsCloudText').value);
};
$('authCancel').onclick = () => window.museMulti.cloudReloginCancel();
for (const fid of ['authId', 'authPassword', 'authConfirm']) {
  $(fid).addEventListener('keydown', (e) => { if (e.key === 'Enter') submitAuth(); });
}
$('authToggle').onclick = () => {
  authModeOverride = authMode() === 'create' ? 'login' : 'create';
  setAuthError('');
  renderAuth();
};
$('authCloudSetup').onclick = () => {
  cloudBoxOpen = !cloudBoxOpen;
  setAuthError('');
  renderAuth();
  if (cloudBoxOpen) $('authCloudText').focus();
};
$('authCloudSave').onclick = () => {
  setAuthError('');
  window.museMulti.saveCloudConfig($('authCloudText').value);
};
$('authUpdateBtn').onclick = () => {
  if ((state.update || {}).status === 'countdown') window.museMulti.cancelAutoInstall();
  else window.museMulti.installUpdate();
};
$('authUpdateCheck').onclick = () => window.museMulti.checkForUpdates();
window.museMulti.onCloudConfigResult((d) => {
  if (d && d.ok) {
    // Config saved in userData and active now (no restart): the state
    // push that follows re-renders as Email/cloud mode.
    cloudBoxOpen = false;
    $('authCloudText').value = '';
    const sc = $('settingsCloudText'); if (sc) sc.value = '';
    const sm = $('settingsCloudMsg'); if (sm) sm.textContent = d.needsLogin ? 'Cloud config saved on this PC for good. Log in once from the banner to resume sync and log upload.' : 'Cloud config saved on this PC for good. Sync and log upload resume now.';
    setAuthError('');
    renderAuth();
  } else {
    setAuthError((d && d.error) || 'That config could not be saved.');
    const sm2 = $('settingsCloudMsg'); if (sm2) sm2.textContent = (d && d.error) || 'That config could not be saved.';
  }
});
$('popoutBtn').onclick = () => window.museMulti.popoutAccount(state.focusedId);
$('checkUpdateBtn').onclick = () => { $('updateStatus').textContent = 'Checking…'; window.museMulti.checkForUpdates(); };
$('updateBtn').onclick = () => {
  const st = (state.update || {}).status;
  if (st === 'countdown') window.museMulti.cancelAutoInstall();
  else if (st === 'ready' || st === 'available' || st === 'install-failed' || st === 'install-blocked') window.museMulti.installUpdate();
  else if (!['checking', 'downloading', 'applying'].includes(st)) window.museMulti.checkForUpdates();
};
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && settingsOpen) { closeSettings(); return; }
  if (e.key === 'Escape' && state.layout === 1) window.museMulti.setLayout(gridLayout);
  if (e.ctrlKey && e.key >= '1' && e.key <= '9') {
    const id = Number(e.key);
    if (state.accounts.some(a => a.id === id)) { state.focusedId = id; window.museMulti.focusAccount(id); }
  }
});

// ------------------------------------------------------------ events (main)

// Dynamic version label: the ONLY source is app.getVersion() from main
// (package.json), via getAppVersion IPC and every state payload. A
// hardcoded label went stale (showed v1.0.19 while running 1.0.20).
let shownAppVersion = '';
function applyAppVersion(v) {
  if (!v || typeof v !== 'string' || v === shownAppVersion) return;
  shownAppVersion = v;
  document.title = `Muse Multi — v${v}`;
  document.querySelectorAll('.app-version').forEach(el => { el.textContent = `v${v} · Windows`; });
}
if (window.museMulti.getAppVersion) {
  window.museMulti.getAppVersion().then(applyAppVersion).catch(() => {});
}
// Auto-update: the moment the network comes back, tell main to check
// for updates at once (zero clicks; force flow does the rest).
window.addEventListener('online', () => {
  if (window.museMulti.networkOnline) window.museMulti.networkOnline();
});

window.museMulti.onState((d) => {
  const langChanged = d.language !== state.language;
  authStateKnown = true;
  applyAppVersion(d.version);
  state = { ...state, ...d };
  state.alwaysAllow = d.alwaysAllow || state.alwaysAllow;
  if (langChanged) applyI18n();
  render();
});
window.museMulti.onAllow((d) => {
  if (!state.needsAllow.includes(d.id)) state.needsAllow.push(d.id);
  if (state.noButton) delete state.noButton[d.id]; // fresh request
  alertText.textContent = `${nameFor(d.id)} is asking for Allow!`;
  banner.classList.remove('hidden');
  if (state.soundOn) $('beep').play().catch(() => {});
  render();
});
window.museMulti.onAllowCleared((id) => {
  state.needsAllow = state.needsAllow.filter(x => x !== id);
  if (!state.needsAllow.length) banner.classList.add('hidden');
  render();
});
window.museMulti.onAutoAllowed((d) => {
  state.autoAllowLog.push(d);
  countdowns.delete(d.id);
  // Only clear the request when the button was actually clicked. When the
  // button was NOT found, main.js re-flags the account — keep it visible.
  if (d.clicked) {
    state.needsAllow = state.needsAllow.filter(x => x !== d.id);
    state.queue = state.queue.filter(q => q.id !== d.id);
    if (state.noButton) delete state.noButton[d.id];
    if (!state.needsAllow.length) banner.classList.add('hidden');
  }
  render();
});
window.museMulti.onManualApproveResult((d) => {
  if (d.clicked) {
    state.needsAllow = state.needsAllow.filter(x => x !== d.id);
    state.queue = state.queue.filter(q => q.id !== d.id);
    if (state.noButton) delete state.noButton[d.id];
    if (!state.needsAllow.length) banner.classList.add('hidden');
  } else {
    // Honest result, not a silent failure: either no button exists on
    // this page (most likely a question waiting for a typed answer), or
    // Review was clicked but no Approve button appeared yet.
    state.noButton = state.noButton || {};
    state.noButton[d.id] = { at: new Date().toISOString(), buttons: d.buttons || [], message: d.message || null };
    alertText.textContent = `${nameFor(d.id)}: ${d.message || 'no Allow button found on this page — this looks like a question waiting for your typed answer.'}`;
    banner.classList.remove('hidden');
  }
  render();
});
window.museMulti.onAutoAllowFailed((d) => {
  // Keep the diagnostic payload: which buttons WERE visible on the page,
  // and which flow stage was reached (Review opened vs nothing found).
  state.allowDebug = state.allowDebug || {};
  state.allowDebug[d.id] = { at: new Date().toISOString(), buttons: d.buttons || [], detected: (state.allowDebug[d.id] || {}).detected || null, detectedKind: (state.allowDebug[d.id] || {}).detectedKind || null, source: 'auto', stage: d.stage || null };
  state.noButton = state.noButton || {};
  state.noButton[d.id] = { at: new Date().toISOString(), buttons: d.buttons || [], message: d.message || null };
  alertText.textContent = `${nameFor(d.id)}: ${d.message || 'no Allow button found on this page — this looks like a question waiting for your typed answer.'} See Detection debug in Settings for the buttons that were on the page.`;
  banner.classList.remove('hidden');
  render();
});
window.museMulti.onAutoAllowTick((d) => { countdowns.set(d.id, d.left); renderGrid(); renderTop(); });
window.museMulti.onAutoAllowCancelled((d) => { countdowns.delete(d.id); render(); });
window.museMulti.onAlwaysAllowChanged((d) => {
  if (d.value && !state.alwaysAllow.includes(d.id)) state.alwaysAllow.push(d.id);
  if (!d.value) state.alwaysAllow = state.alwaysAllow.filter(x => x !== d.id);
  render();
});
// Update state arrives with every state push (state.update); the old
// one-off update events are no longer sent by main.
function renderMirrorShareList(d) {
  const box = $('mirrorShareList');
  if (!box) return;
  const esc = (x) => String(x == null ? '' : x).replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const reason = { 'tile-asleep': 'tile asleep', 'logged-out': 'logged out on laptop',
    'history-not-loaded': 'history not loaded yet', 'extraction-empty': 'history not readable yet',
    'tile-failed': 'tile failed to load' };
  // v1.0.56: history loads for ALL accounts in the password-gated owner
  // web/mobile UI — no per-account share toggle any more.
  box.innerHTML = '<div class="hint">Chat history loads for all accounts in your password-gated web/mobile.</div>'
    + (d.mirrorProfiles || []).map(p =>
    `<div class="check">${esc(p.name)} <span class="hint">(${p.historyConnected ? `history connected, ${p.messageCount} messages` : (reason[p.historyReason] || 'history not connected')})</span></div>`
  ).join('');
}
let browserLinkUrl = '';
if ($('copyBrowserLinkBtn')) $('copyBrowserLinkBtn').onclick = async () => {
  if (!browserLinkUrl) return;
  try { await navigator.clipboard.writeText(browserLinkUrl); $('copyBrowserLinkBtn').textContent = 'Copied ✓'; }
  catch { $('copyBrowserLinkBtn').textContent = browserLinkUrl; }
  setTimeout(() => { $('copyBrowserLinkBtn').textContent = 'Copy link'; }, 2000);
};
document.addEventListener('click', async (e) => { const b = e.target.closest && e.target.closest('[data-copy-link]'); if (!b) return; try { await navigator.clipboard.writeText(b.getAttribute('data-copy-link')); b.textContent = 'Copied ✓'; } catch {} });
window.museMulti.onCompanionInfo((d) => {
  const esc = (x) => String(x == null ? '' : x).replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const exp = d.pairingExpiresAt ? new Date(d.pairingExpiresAt).toLocaleTimeString() : '';
  const devices = (d.pairedDevices || []).map(x => esc(x.deviceName || 'device')).join(', ');
  renderMirrorShareList(d);
  browserLinkUrl = 'https://musemulti.securefine.com';
  if ($('browserLink')) $('browserLink').textContent = d.listening ? browserLinkUrl : 'Engine link not listening yet — see Settings';
  if ($('fixedLinkStatus')) $('fixedLinkStatus').textContent = d.listening
    ? '● Fixed link ready on this PC (tunnel → 127.0.0.1:' + d.port + '). If the link does not open outside, the tunnel connector on this PC is stopped.'
    : '○ Fixed link offline — engine not listening. Log in and enable mirror in Settings.';
  if ($('browserPair')) $('browserPair').textContent = d.listening
    ? ('Password asked every visit. This PC: ' + (d.mirrorUrl || '') + ((d.lanUrls || []).length ? ' · LAN: ' + d.lanUrls[0] : ' · LAN off') + ' · Pair code ' + (d.pairingCode || '—'))
    : '';
  if (!d.enabled) {
    $('companionBox').innerHTML = '<b>Mirror: OFF</b> — turn on "Enable mirror/companion" above. Nothing is listening.';
    return;
  }
  if (!d.listening) {
    $('companionBox').innerHTML = `<b>Mirror: NOT listening</b> on port ${d.port} (${esc(d.error || 'starting')}). `
      + 'No pairing code is valid until this says Listening. If port 4780 is busy the app tries 4781–4785 and shows the real port here.';
    return;
  }
  $('companionBox').innerHTML =
    `<b>Mirror: Listening</b> on <b>${esc(d.host)}:${d.port}</b>${d.testMode ? ' · <b>TEST MODE</b> (Sample 1–3 only, real accounts hidden)' : ''}${d.lan ? ' · LAN on' : ' · localhost only'}<br>`
    + `This PC / Chrome: <b>${esc(d.mirrorUrl)}</b> <button data-copy-link="${esc(d.mirrorUrl)}">Copy localhost link</button><br>`
    + `Android emulator: <b>${esc(d.emulatorUrl)}</b> (10.0.2.2 reaches this PC's loopback — LAN can stay OFF; adb reverse tcp:${d.port} tcp:${d.port} also works)<br>`
    + ((d.lanUrls || []).length ? `Real phone (same Wi-Fi): <b>${d.lanUrls.map(esc).join('</b> · <b>')}</b> <button data-copy-link="${esc(d.lanUrls[0])}">Copy LAN link</button><br>` : 'Real phone: turn on LAN above, same Wi-Fi, allow Private networks if Firewall asks, then use the Wi-Fi URL shown here.<br>')
    + `Pair with Muse Multi ID <code>${esc(d.userId || '—')}</code> and pairing code <code style="font-size:16px">${esc(d.pairingCode || '—')}</code>`
    + `${exp ? ` (expires ${exp}, one-time)` : ''}.<br>`
    + `<span class="hint">Work runs on this PC — no Muse login is copied to the phone. `
    + `If Windows Firewall asks, allow Muse Multi on Private networks only. Laptop ID: <code>${esc(d.laptopId || '')}</code></span><br>`
    + `<b>Fixed link:</b> <b>https://musemulti.securefine.com</b> <button data-copy-link="https://musemulti.securefine.com">Copy fixed link</button><br>`
    + `<span class="hint">This single-laptop link reaches this PC through its Cloudflare tunnel connector (→ 127.0.0.1:${d.port}); password asked every visit. `
    + `If it stops opening after a Windows restart, the connector is not autostarting yet — install it as a Windows service (cloudflared service install) or a logon Task Scheduler task on this PC. `
    + `This setup is only for this laptop, not automatic onboarding for other users.</span><br>`
    + `Paired devices: ${devices || 'none yet'}<br>`
    + `Legacy companion: <b>${esc(d.url)}</b> · Token: <code>${esc(d.token)}</code>`;
});
window.museMulti.onAuthResult((d) => {
  authBusy = false;
  if (d.ok) {
    $('authPassword').value = '';
    $('authConfirm').value = '';
    setAuthError('');
    return; // the state push that follows hides the gate
  }
  setAuthError(d.error || 'Login failed.');
  const btn = $('authBtn');
  const cooldown = Number(d.cooldownSec) || 0;
  if (cooldown > 0) {
    // Growing wait after wrong attempts (enforced in main too): count
    // down on the button so guessing is slow, never a permanent lockout.
    let left = cooldown;
    authCooldownActive = true;
    btn.disabled = true;
    const tick = () => {
      if (left <= 0) {
        authCooldownActive = false;
        btn.disabled = false;
        renderAuth();
        return;
      }
      btn.textContent = `Wait ${left}s…`;
      left -= 1;
      authCooldownTimer = setTimeout(tick, 1000);
    };
    if (authCooldownTimer) clearTimeout(authCooldownTimer);
    tick();
  } else {
    btn.disabled = false;
    renderAuth();
  }
});

window.museMulti.onAccountResult((d) => {
  $('accountMsg').textContent = d.ok ? (d.message || 'Saved.') : (d.error || 'Failed.');
  if (d.ok && d.kind === 'email') { $('newEmailInput').value = ''; $('emailChangePassword').value = ''; }
});
window.museMulti.getCompanionInfo();
if ($('revokeMirrorBtn')) $('revokeMirrorBtn').onclick = () => {
  window.museMulti.revokeMirrorAll();
  $('mirrorMsg').textContent = 'All paired mirror devices revoked. Pair again with a fresh code.';
};
if ($('newPairingCodeBtn')) $('newPairingCodeBtn').onclick = () => {
  window.museMulti.newMirrorPairingCode();
  $('mirrorMsg').textContent = 'New pairing code generated (old code no longer works).';
};
// v1.0.22 instant UI updates: toast after hot-swap, shell-ready ack for
// rollback safety, and typing reports so a swap never interrupts input.
let uiToastTimer = null;
function showUiToast(version) {
  const el = $('uiToast');
  if (!el || !version) return;
  el.textContent = t('uiUpdatedToast').replace('{version}', version);
  el.classList.remove('hidden');
  clearTimeout(uiToastTimer);
  uiToastTimer = setTimeout(() => el.classList.add('hidden'), 6000);
}
if (window.museMulti.onUiUpdated) {
  window.museMulti.onUiUpdated((d) => { if (d && d.version) showUiToast(d.version); });
}
let lastShellTyping = false;
function reportShellTyping() {
  const el = document.activeElement;
  const typing = !!(el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') && String(el.value || '').length > 0);
  if (typing !== lastShellTyping) {
    lastShellTyping = typing;
    if (window.museMulti.shellTyping) window.museMulti.shellTyping(typing);
  }
}
document.addEventListener('input', reportShellTyping, true);
document.addEventListener('focusin', reportShellTyping, true);
document.addEventListener('focusout', () => setTimeout(reportShellTyping, 0), true);
render();
if (window.museMulti.shellReady) window.museMulti.shellReady();
