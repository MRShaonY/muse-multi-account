// Muse Multi v1.0.23 — local event counting + timestamped event log.
//
// Counts only, plus the user's own account labels (for example "Muse 1")
// so the report can break approvals down per account. This module has no
// place to store chat text, Muse account emails, passwords, cookies, URLs,
// or button labels. Main.js feeds it fixed event names and small breakdown
// keys; the daily aggregate is
// persisted in userData and, when Firebase login is active, uploaded as
// ONE Firestore document per day (users/{uid}/eventSummaries/{yyyy-mm-dd}).
// Whole-day summaries are idempotent, so an offline retry can safely send
// the same day again without double-counting in Firestore.
'use strict';

// v1.0.19: count ALL meaningful app events (user request 2026-12-14).
// Existing v1.0.10 names are kept stable for history/report compatibility;
// clearer canonical aliases (for example auto_approve beside auto_allow)
// are counted alongside them. Groups drive the Settings Usage report and
// the markdown Copy report. Counts/timings/fixed labels only — never chat
// text, emails, passwords, tokens, or URLs.
const EVENT_GROUPS = [
  { name: 'App', keys: [
    'app_open', 'app_close', 'login_success', 'login_fail', 'logout',
    'update_resume_login', 'crash_or_hang',
  ] },
  { name: 'Tiles and accounts', keys: [
    'tile_load_success', 'tile_load_fail', 'tile_reload',
    'account_added', 'account_removed', 'layout_changed',
    'fullscreen_enter', 'fullscreen_exit', 'tile_focus', 'tile_view_recovered',
  ] },
  { name: 'Allow', keys: [
    'toggle_on', 'toggle_off', 'always_allow_all_on', 'always_allow_all_off',
    'delay_changed', 'allow_detected', 'countdown_started',
    'countdown_cancelled', 'auto_approve', 'auto_allow', 'auto_allow_fail',
    'manual_approve', 'manual_approve_fail', 'approve_fail',
    'click_ineffective', 'click_retry', 'approval_hunt_start',
    'approval_hunt_success', 'approval_hunt_fail',
    'approval_sweep_start', 'approval_sweep_approved',
    'approval_sweep_none', 'approval_sweep_abort', 'bottom_nav_sweep',
    'hidden_account_check', 'hidden_account_approved',
    'return_to_chat_success', 'return_to_chat_fail',
  ] },
  { name: 'Update', keys: [
    'update_check', 'update_check_fail', 'update_available',
    'update_download_start', 'update_download_success', 'update_download_fail',
    'update_downloaded_auto', 'update_countdown', 'update_install_start',
    'update_install_success', 'update_install_fail', 'update_installed',
    'update_fail', 'update_blocked_not_writable', 'heartbeat_abort',
    'ui_update_check', 'ui_update_downloaded', 'ui_update_applied',
    'ui_update_failed', 'ui_update_rollback',
  ] },
  { name: 'Sync and diagnostics', keys: [
    'profile_sync_success', 'profile_sync_fail',
    'diagnostics_upload_success', 'diagnostics_upload_fail',
    'event_summary_upload',
  ] },
  { name: 'Companion', keys: ['companion_connect', 'companion_command'] },
  { name: 'Settings', keys: [
    'settings_opened', 'username_set', 'email_changed',
    'diagnostics_toggle_on', 'diagnostics_toggle_off',
  ] },
];
const COUNT_KEYS = EVENT_GROUPS.flatMap((group) => group.keys);
const AUTO_ALLOW_PATHS = ['always-allow-toggle', 'always-allow-button', 'plain-allow'];
const TILE_FAIL_KINDS = ['timeout', 'cert', 'crash', 'hang', 'other'];
const LAYOUTS = ['1', '4', '6', '9'];
const DELAY_VALUES = ['3', '4', '5'];
const COMPANION_COMMANDS = ['allow', 'always_allow', 'always_allow_all', 'comment', 'other'];
const ACCOUNT_COUNT_KEYS = [
  'tile_load_success', 'tile_load_fail', 'tile_reload', 'layout_changed',
  'fullscreen_enter', 'fullscreen_exit', 'tile_focus', 'tile_view_recovered',
  'toggle_on', 'toggle_off', 'delay_changed', 'allow_detected',
  'countdown_started', 'countdown_cancelled', 'auto_approve', 'auto_allow',
  'auto_allow_fail', 'manual_approve', 'manual_approve_fail', 'approve_fail',
  'click_ineffective', 'click_retry', 'approval_hunt_start',
  'approval_hunt_success', 'approval_hunt_fail',
  'approval_sweep_start', 'approval_sweep_approved',
  'approval_sweep_none', 'approval_sweep_abort', 'bottom_nav_sweep',
  'hidden_account_check', 'hidden_account_approved',
  'return_to_chat_success', 'return_to_chat_fail', 'companion_command',
];
const MAX_DAYS_KEPT = 30;
// v1.0.20 timestamped event log (user request 2026-12-14: date/time log
// of everything, for analysis/feedback). Every counted event also
// appends {at, account, type, detail} — detail is a FIXED label only
// (allow path, failure kind, layout, delay, command type), never chat
// text, emails, passwords, tokens, or URLs. Rolling cap + 30 days.
const MAX_EVENT_LOG = 2000;
const EVENT_LOG_DETAIL_RE = /^[a-z0-9][a-z0-9 _/-]{0,39}$/i;

function cleanEventDetail(detail) {
  const t = String(detail == null ? '' : detail).trim();
  return EVENT_LOG_DETAIL_RE.test(t) ? t : '';
}
function sanitizeEventLogEntry(raw) {
  if (!raw || typeof raw !== 'object') return null;
  if (!COUNT_KEYS.includes(raw.type)) return null;
  const at = typeof raw.at === 'string' && !Number.isNaN(Date.parse(raw.at))
    ? new Date(raw.at).toISOString() : null;
  if (!at) return null;
  const account = raw.account == null ? null
    : cleanAccountLabel(raw.account, 0).slice(0, 60);
  return { at, account, type: raw.type, detail: cleanEventDetail(raw.detail) };
}
function sanitizeEventLog(raw, todayKey = localDateKey()) {
  if (!Array.isArray(raw)) return [];
  const cutoff = new Date(`${todayKey}T00:00:00`);
  cutoff.setDate(cutoff.getDate() - (MAX_DAYS_KEPT - 1));
  return raw.map(sanitizeEventLogEntry).filter(Boolean)
    .filter((e) => Date.parse(e.at) >= cutoff.getTime())
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
    .slice(-MAX_EVENT_LOG);
}
function appendEventLog(store, type, account = null, detail = '', at = new Date()) {
  if (!store || !store.enabled || !COUNT_KEYS.includes(type)) return false;
  if (!Array.isArray(store.eventLog)) store.eventLog = [];
  store.eventLog.push({
    at: (at instanceof Date ? at : new Date(at)).toISOString(),
    account: account ? cleanAccountLabel(account.label || account.name, account.id || 0) : null,
    type,
    detail: cleanEventDetail(detail),
  });
  if (store.eventLog.length > MAX_EVENT_LOG) {
    store.eventLog = store.eventLog.slice(-MAX_EVENT_LOG);
  }
  return true;
}
function recentEventLog(store, limit = 200) {
  const log = store && Array.isArray(store.eventLog) ? store.eventLog : [];
  return log.slice(-Math.max(0, limit)).map((e) => ({ ...e }));
}
function formatRecentEvents(entries) {
  if (!entries || !entries.length) return ['No timestamped events recorded yet.'];
  return entries.map((e) => `- ${e.at} | ${e.account || 'App'} | ${e.type}${e.detail ? ` | ${e.detail}` : ''}`);
}

function localDateKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function cleanCount(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

function cleanBreakdown(raw, allowedKeys) {
  const out = {};
  for (const key of allowedKeys) out[key] = cleanCount(raw && raw[key]);
  return out;
}

function emptyDay(date, appVersion) {
  return {
    date,
    appVersion: String(appVersion || ''),
    counts: Object.fromEntries(COUNT_KEYS.map((key) => [key, 0])),
    tileLoad: { count: 0, totalMs: 0, maxMs: 0 },
    autoAllowPaths: cleanBreakdown(null, AUTO_ALLOW_PATHS),
    tileLoadFailKinds: cleanBreakdown(null, TILE_FAIL_KINDS),
    layoutUsed: cleanBreakdown(null, LAYOUTS),
    delayUsed: cleanBreakdown(null, DELAY_VALUES),
    companionCommands: cleanBreakdown(null, COMPANION_COMMANDS),
    accounts: {},
  };
}

function cleanAccountLabel(label, id) {
  const text = String(label || '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 60);
  // Labels are the user's own tile names. Never let an email-shaped label
  // into the report/upload, even if an account was renamed to one.
  if (!text || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text)) return `Muse ${id}`;
  return text;
}

function emptyAccount(id, label) {
  return {
    label: cleanAccountLabel(label, id),
    counts: Object.fromEntries(ACCOUNT_COUNT_KEYS.map((key) => [key, 0])),
    tileLoad: { count: 0, totalMs: 0, maxMs: 0 },
    autoAllowPaths: cleanBreakdown(null, AUTO_ALLOW_PATHS),
    tileLoadFailKinds: cleanBreakdown(null, TILE_FAIL_KINDS),
    delayUsed: cleanBreakdown(null, DELAY_VALUES),
    companionCommands: cleanBreakdown(null, COMPANION_COMMANDS),
  };
}

function sanitizeAccount(raw, id) {
  const account = emptyAccount(id, raw && raw.label);
  if (!raw || typeof raw !== 'object') return account;
  for (const key of ACCOUNT_COUNT_KEYS) account.counts[key] = cleanCount(raw.counts && raw.counts[key]);
  const tile = raw.tileLoad && typeof raw.tileLoad === 'object' ? raw.tileLoad : {};
  account.tileLoad = {
    count: cleanCount(tile.count),
    totalMs: cleanCount(tile.totalMs),
    maxMs: cleanCount(tile.maxMs),
  };
  account.autoAllowPaths = cleanBreakdown(raw.autoAllowPaths, AUTO_ALLOW_PATHS);
  account.tileLoadFailKinds = cleanBreakdown(raw.tileLoadFailKinds, TILE_FAIL_KINDS);
  account.delayUsed = cleanBreakdown(raw.delayUsed, DELAY_VALUES);
  account.companionCommands = cleanBreakdown(raw.companionCommands, COMPANION_COMMANDS);
  // Backfill canonical aliases for days recorded before v1.0.19.
  if (!account.counts.auto_approve) account.counts.auto_approve = account.counts.auto_allow || 0;
  if (!account.counts.approve_fail) {
    account.counts.approve_fail = (account.counts.auto_allow_fail || 0)
      + (account.counts.manual_approve_fail || 0);
  }
  return account;
}

function sanitizeDay(raw, date, appVersion) {
  const day = emptyDay(date, (raw && raw.appVersion) || appVersion);
  if (!raw || typeof raw !== 'object') return day;
  for (const key of COUNT_KEYS) day.counts[key] = cleanCount(raw.counts && raw.counts[key]);
  const tile = raw.tileLoad && typeof raw.tileLoad === 'object' ? raw.tileLoad : {};
  day.tileLoad = {
    count: cleanCount(tile.count),
    totalMs: cleanCount(tile.totalMs),
    maxMs: cleanCount(tile.maxMs),
  };
  day.autoAllowPaths = cleanBreakdown(raw.autoAllowPaths, AUTO_ALLOW_PATHS);
  day.tileLoadFailKinds = cleanBreakdown(raw.tileLoadFailKinds, TILE_FAIL_KINDS);
  day.layoutUsed = cleanBreakdown(raw.layoutUsed, LAYOUTS);
  day.delayUsed = cleanBreakdown(raw.delayUsed, DELAY_VALUES);
  day.companionCommands = cleanBreakdown(raw.companionCommands, COMPANION_COMMANDS);
  // Backfill canonical aliases for days recorded before v1.0.19, without
  // rewriting the legacy counters those days already carry.
  if (!day.counts.auto_approve) day.counts.auto_approve = day.counts.auto_allow || 0;
  if (!day.counts.approve_fail) {
    day.counts.approve_fail = (day.counts.auto_allow_fail || 0)
      + (day.counts.manual_approve_fail || 0);
  }
  if (!day.counts.update_download_success) {
    day.counts.update_download_success = day.counts.update_downloaded_auto || 0;
  }
  if (!day.counts.update_install_success) {
    day.counts.update_install_success = day.counts.update_installed || 0;
  }
  if (!day.counts.update_install_fail) day.counts.update_install_fail = day.counts.update_fail || 0;
  if (raw.accounts && typeof raw.accounts === 'object') {
    for (const [id, account] of Object.entries(raw.accounts)) {
      if (/^\d+$/.test(id)) day.accounts[id] = sanitizeAccount(account, id);
    }
  }
  return day;
}

function pruneDays(days, todayKey) {
  const keys = Object.keys(days).sort();
  // Keep the newest 30 local days. ISO date keys sort chronologically;
  // today's key is always retained even if a clock change makes it odd.
  const keep = new Set(keys.slice(-MAX_DAYS_KEPT));
  if (todayKey) keep.add(todayKey);
  for (const key of keys) if (!keep.has(key)) delete days[key];
  return days;
}

function sanitizeStore(raw, appVersion, todayKey = localDateKey()) {
  const input = raw && typeof raw === 'object' ? raw : {};
  const days = {};
  if (input.days && typeof input.days === 'object') {
    for (const [date, day] of Object.entries(input.days)) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(date)) days[date] = sanitizeDay(day, date, appVersion);
    }
  }
  pruneDays(days, todayKey);
  const uploaded = {};
  if (input.uploaded && typeof input.uploaded === 'object') {
    for (const [date, signature] of Object.entries(input.uploaded)) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(date) && typeof signature === 'string') {
        uploaded[date] = signature.slice(0, 200);
      }
    }
  }
  for (const date of Object.keys(uploaded)) if (!days[date]) delete uploaded[date];
  return {
    version: 1,
    enabled: input.enabled !== false, // default ON; the user asked for counting
    eventLog: sanitizeEventLog(input.eventLog, todayKey),
    days,
    uploaded,
    lastUploadAt: typeof input.lastUploadAt === 'string' ? input.lastUploadAt : null,
    lastUploadStatus: typeof input.lastUploadStatus === 'string'
      ? input.lastUploadStatus.slice(0, 160)
      : 'Not uploaded yet.',
    pendingUpdateVersion: typeof input.pendingUpdateVersion === 'string'
      ? input.pendingUpdateVersion.slice(0, 32)
      : null,
    // v1.0.13 failure honesty: consecutive failed update installs and
    // the last failure, so the UI can say "Update failed to install —
    // click to retry" instead of silently looping on "Update ready".
    updateFailStreak: Number.isInteger(input.updateFailStreak) && input.updateFailStreak > 0
      ? Math.min(input.updateFailStreak, 999)
      : 0,
    lastUpdateFailure: input.lastUpdateFailure && typeof input.lastUpdateFailure === 'object'
      && typeof input.lastUpdateFailure.version === 'string'
      ? {
        version: input.lastUpdateFailure.version.slice(0, 32),
        at: typeof input.lastUpdateFailure.at === 'string' ? input.lastUpdateFailure.at.slice(0, 40) : null,
        count: Number.isInteger(input.lastUpdateFailure.count) && input.lastUpdateFailure.count > 0
          ? Math.min(input.lastUpdateFailure.count, 999) : 1,
        // v1.0.15: plain failure reason from update-apply-result.json.
        error: typeof input.lastUpdateFailure.error === 'string'
          ? input.lastUpdateFailure.error.slice(0, 300) : null,
      }
      : null,
  };
}

function ensureDay(store, appVersion, dateKey = localDateKey()) {
  if (!store.days[dateKey]) store.days[dateKey] = emptyDay(dateKey, appVersion);
  store.days[dateKey].appVersion = String(appVersion || store.days[dateKey].appVersion || '');
  pruneDays(store.days, dateKey);
  return store.days[dateKey];
}

function ensureAccount(day, account) {
  if (!account || !Number.isInteger(Number(account.id)) || Number(account.id) <= 0) return null;
  const id = String(Number(account.id));
  if (!day.accounts[id]) day.accounts[id] = emptyAccount(id, account.label || account.name);
  else if (account.label || account.name) {
    day.accounts[id].label = cleanAccountLabel(account.label || account.name, id);
  }
  return day.accounts[id];
}

function recordCount(store, appVersion, key, amount = 1, dateKey = localDateKey(), account = null, detail = '') {
  if (!store || !store.enabled || !COUNT_KEYS.includes(key)) return false;
  const day = ensureDay(store, appVersion, dateKey);
  const n = cleanCount(amount) || 0;
  day.counts[key] += n;
  const perAccount = ensureAccount(day, account);
  if (perAccount && ACCOUNT_COUNT_KEYS.includes(key)) perAccount.counts[key] += n;
  // detail === false suppresses the timestamped entry (legacy alias
  // counted beside its canonical name for the same action).
  if (detail !== false) appendEventLog(store, key, account, detail);
  return true;
}

function recordTileLoad(store, appVersion, durationMs, dateKey = localDateKey(), account = null) {
  if (!store || !store.enabled) return false;
  const day = ensureDay(store, appVersion, dateKey);
  const ms = Math.max(0, Math.round(Number(durationMs) || 0));
  day.counts.tile_load_success += 1;
  day.tileLoad.count += 1;
  day.tileLoad.totalMs += ms;
  day.tileLoad.maxMs = Math.max(day.tileLoad.maxMs, ms);
  const perAccount = ensureAccount(day, account);
  if (perAccount) {
    perAccount.counts.tile_load_success += 1;
    perAccount.tileLoad.count += 1;
    perAccount.tileLoad.totalMs += ms;
    perAccount.tileLoad.maxMs = Math.max(perAccount.tileLoad.maxMs, ms);
  }
  appendEventLog(store, 'tile_load_success', account, `${ms}ms`);
  return true;
}

function recordTileLoadFail(store, appVersion, kind, dateKey = localDateKey(), account = null) {
  if (!store || !store.enabled) return false;
  const day = ensureDay(store, appVersion, dateKey);
  day.counts.tile_load_fail += 1;
  const cleanKind = TILE_FAIL_KINDS.includes(kind) ? kind : 'other';
  day.tileLoadFailKinds[cleanKind] += 1;
  const perAccount = ensureAccount(day, account);
  if (perAccount) {
    perAccount.counts.tile_load_fail += 1;
    perAccount.tileLoadFailKinds[cleanKind] += 1;
  }
  appendEventLog(store, 'tile_load_fail', account, cleanKind);
  return true;
}

function normalizeAutoAllowPath(path) {
  if (path === 'always-allow-toggle-on') return 'always-allow-toggle';
  return AUTO_ALLOW_PATHS.includes(path) ? path : 'plain-allow';
}

function recordAutoAllow(store, appVersion, path, dateKey = localDateKey(), account = null) {
  if (!store || !store.enabled) return false;
  const day = ensureDay(store, appVersion, dateKey);
  day.counts.auto_allow += 1;
  day.counts.auto_approve += 1;
  const cleanPath = normalizeAutoAllowPath(path);
  day.autoAllowPaths[cleanPath] += 1;
  const perAccount = ensureAccount(day, account);
  if (perAccount) {
    perAccount.counts.auto_allow += 1;
    perAccount.counts.auto_approve += 1;
    perAccount.autoAllowPaths[cleanPath] += 1;
  }
  appendEventLog(store, 'auto_approve', account, cleanPath);
  return true;
}

function recordLayout(store, appVersion, layout, dateKey = localDateKey(), account = null, countChange = true) {
  if (!store || !store.enabled) return false;
  const key = String(layout);
  if (!LAYOUTS.includes(key)) return false;
  const day = ensureDay(store, appVersion, dateKey);
  day.layoutUsed[key] += 1;
  if (countChange) day.counts.layout_changed += 1;
  const perAccount = ensureAccount(day, account);
  if (perAccount && countChange) perAccount.counts.layout_changed += 1;
  if (countChange) appendEventLog(store, 'layout_changed', account, `layout ${key}`);
  return true;
}

function recordDelayChanged(store, appVersion, delay, dateKey = localDateKey(), account = null) {
  if (!store || !store.enabled) return false;
  const key = String(delay);
  if (!DELAY_VALUES.includes(key)) return false;
  const day = ensureDay(store, appVersion, dateKey);
  day.counts.delay_changed += 1;
  day.delayUsed[key] += 1;
  const perAccount = ensureAccount(day, account);
  if (perAccount) {
    perAccount.counts.delay_changed += 1;
    perAccount.delayUsed[key] += 1;
  }
  appendEventLog(store, 'delay_changed', account, `${key}s`);
  return true;
}

function recordCompanionCommand(store, appVersion, type, dateKey = localDateKey(), account = null) {
  if (!store || !store.enabled) return false;
  const cleanType = COMPANION_COMMANDS.includes(type) ? type : 'other';
  const day = ensureDay(store, appVersion, dateKey);
  day.counts.companion_command += 1;
  day.companionCommands[cleanType] += 1;
  const perAccount = ensureAccount(day, account);
  if (perAccount) {
    perAccount.counts.companion_command += 1;
    perAccount.companionCommands[cleanType] += 1;
  }
  appendEventLog(store, 'companion_command', account, cleanType);
  return true;
}

function summaryForUpload(day) {
  // A fresh, fixed-shape object. Per-account rows are keyed by the user's
  // own tile label (his explicit v1.0.10 requirement); duplicate labels get
  // an id suffix so no row overwrites another. No emails/content can ride
  // along: labels are sanitised and every other field is a fixed count.
  const clean = sanitizeDay(day, day.date, day.appVersion);
  const accounts = {};
  for (const [id, account] of Object.entries(clean.accounts)) {
    let key = account.label;
    if (Object.prototype.hasOwnProperty.call(accounts, key)) key = `${key} (#${id})`;
    accounts[key] = account;
  }
  return { ...clean, accounts };
}

function signatureForDay(day) {
  return JSON.stringify(summaryForUpload(day));
}

function pendingDays(store, limit = 7) {
  return Object.keys(store.days)
    .sort()
    .filter((date) => store.uploaded[date] !== signatureForDay(store.days[date]))
    .slice(0, Math.max(0, limit))
    .map((date) => summaryForUpload(store.days[date]));
}

function recentDays(store, appVersion, count = 7, today = new Date()) {
  const out = [];
  for (let i = 0; i < count; i += 1) {
    const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - i);
    const key = localDateKey(d);
    out.push(store.days[key] ? summaryForUpload(store.days[key]) : emptyDay(key, appVersion));
  }
  return out;
}

function totalsForDays(days) {
  const total = emptyDay('last-7-days', days[0] ? days[0].appVersion : '');
  for (const day of days) {
    for (const key of COUNT_KEYS) total.counts[key] += cleanCount(day.counts && day.counts[key]);
    total.tileLoad.count += cleanCount(day.tileLoad && day.tileLoad.count);
    total.tileLoad.totalMs += cleanCount(day.tileLoad && day.tileLoad.totalMs);
    total.tileLoad.maxMs = Math.max(total.tileLoad.maxMs, cleanCount(day.tileLoad && day.tileLoad.maxMs));
    for (const key of AUTO_ALLOW_PATHS) total.autoAllowPaths[key] += cleanCount(day.autoAllowPaths && day.autoAllowPaths[key]);
    for (const key of TILE_FAIL_KINDS) total.tileLoadFailKinds[key] += cleanCount(day.tileLoadFailKinds && day.tileLoadFailKinds[key]);
    for (const key of LAYOUTS) total.layoutUsed[key] += cleanCount(day.layoutUsed && day.layoutUsed[key]);
    for (const key of DELAY_VALUES) total.delayUsed[key] += cleanCount(day.delayUsed && day.delayUsed[key]);
    for (const key of COMPANION_COMMANDS) total.companionCommands[key] += cleanCount(day.companionCommands && day.companionCommands[key]);
    for (const [id, account] of Object.entries(day.accounts || {})) {
      if (!total.accounts[id]) total.accounts[id] = emptyAccount(id, account.label);
      const target = total.accounts[id];
      target.label = cleanAccountLabel(account.label, id);
      for (const key of ACCOUNT_COUNT_KEYS) target.counts[key] += cleanCount(account.counts && account.counts[key]);
      target.tileLoad.count += cleanCount(account.tileLoad && account.tileLoad.count);
      target.tileLoad.totalMs += cleanCount(account.tileLoad && account.tileLoad.totalMs);
      target.tileLoad.maxMs = Math.max(target.tileLoad.maxMs, cleanCount(account.tileLoad && account.tileLoad.maxMs));
      for (const key of AUTO_ALLOW_PATHS) target.autoAllowPaths[key] += cleanCount(account.autoAllowPaths && account.autoAllowPaths[key]);
      for (const key of TILE_FAIL_KINDS) target.tileLoadFailKinds[key] += cleanCount(account.tileLoadFailKinds && account.tileLoadFailKinds[key]);
      for (const key of DELAY_VALUES) target.delayUsed[key] += cleanCount(account.delayUsed && account.delayUsed[key]);
      for (const key of COMPANION_COMMANDS) target.companionCommands[key] += cleanCount(account.companionCommands && account.companionCommands[key]);
    }
  }
  return total;
}

const LABELS = {
  app_open: 'App opened',
  app_close: 'App closed',
  login_success: 'Login succeeded',
  login_fail: 'Login failed',
  logout: 'Logout',
  update_resume_login: 'Login skipped after update restart',
  crash_or_hang: 'Tile/app crashes / hangs',
  tile_load_success: 'Tiles loaded',
  tile_load_fail: 'Tile loads failed',
  tile_reload: 'Tile reloads',
  account_added: 'Accounts added',
  account_removed: 'Accounts removed',
  layout_changed: 'Layout changes',
  fullscreen_enter: 'Fullscreen tile entered',
  fullscreen_exit: 'Fullscreen tile exited',
  tile_focus: 'Tiles focused',
  tile_view_recovered: 'Tile views recovered (bounds/visibility drift fixed)',
  toggle_on: 'Always Allow turned ON (per account)',
  toggle_off: 'Always Allow turned OFF (per account)',
  always_allow_all_on: 'Always Allow All turned ON',
  always_allow_all_off: 'Always Allow All turned OFF',
  delay_changed: 'Auto-allow delay changes',
  allow_detected: 'Allow requests detected',
  countdown_started: 'Auto-allow countdowns started',
  countdown_cancelled: 'Auto-allow countdowns cancelled',
  auto_approve: 'Auto-approved',
  auto_allow: 'Auto-allowed (legacy name)',
  auto_allow_fail: 'Auto-allow found no button',
  manual_approve: 'Manual Approve clicked',
  manual_approve_fail: 'Manual Approve found no button',
  approve_fail: 'Approve attempts failed',
  click_ineffective: 'Auto clicks ineffective',
  click_retry: 'Auto click retries',
  approval_hunt_start: 'Approval hunts started',
  approval_hunt_success: 'Approval hunts found a card',
  approval_hunt_fail: 'Approval hunts found no card / aborted',
  approval_sweep_start: 'Periodic approval sweeps started',
  approval_sweep_approved: 'Approvals approved by periodic sweep',
  approval_sweep_none: 'Periodic sweeps found nothing pending',
  approval_sweep_abort: 'Periodic sweeps aborted',
  bottom_nav_sweep: 'Bottom-nav approval/history checks',
  hidden_account_check: 'Hidden Always-Allow account checks (rotation)',
  hidden_account_approved: 'Hidden account approvals (background)',
  return_to_chat_success: 'Returned to chat',
  return_to_chat_fail: 'Could not return to chat',
  update_check: 'Update checks',
  update_check_fail: 'Update checks failed',
  update_available: 'Updates became available',
  update_download_start: 'Update downloads started',
  update_download_success: 'Update downloads succeeded',
  update_download_fail: 'Update downloads failed',
  update_downloaded_auto: 'Updates downloaded automatically (legacy name)',
  update_countdown: 'Update install countdowns',
  update_install_start: 'Update installs started',
  update_install_success: 'Update installs succeeded',
  update_install_fail: 'Update installs failed',
  update_installed: 'Updates installed (legacy name)',
  update_fail: 'Updates failed (legacy name)',
  update_blocked_not_writable: 'Updates blocked (install folder not writable)',
  heartbeat_abort: 'Update helper heartbeat aborts',
  ui_update_check: 'Instant UI update checks',
  ui_update_downloaded: 'Instant UI bundles downloaded + verified',
  ui_update_applied: 'Instant UI updates applied (no restart)',
  ui_update_failed: 'Instant UI update failures',
  ui_update_rollback: 'Instant UI rollbacks',
  profile_sync_success: 'Profile syncs succeeded',
  profile_sync_fail: 'Profile syncs failed',
  diagnostics_upload_success: 'Diagnostics uploads succeeded',
  diagnostics_upload_fail: 'Diagnostics uploads failed',
  event_summary_upload: 'Event summary uploads',
  companion_connect: 'Companion connections',
  companion_command: 'Companion commands',
  settings_opened: 'Settings opened',
  username_set: 'User ID set/changed',
  email_changed: 'Login email changed',
  diagnostics_toggle_on: 'Diagnostics upload turned ON',
  diagnostics_toggle_off: 'Diagnostics upload turned OFF',
};

function formatDayLines(day) {
  const lines = [];
  for (const group of EVENT_GROUPS) {
    lines.push(`**${group.name}**`);
    for (const key of group.keys) lines.push(`- ${LABELS[key] || key}: ${day.counts[key] || 0}`);
  }
  const avg = day.tileLoad.count ? Math.round(day.tileLoad.totalMs / day.tileLoad.count) : 0;
  lines.push(`- Tile load time: average ${avg} ms, slowest ${day.tileLoad.maxMs || 0} ms (${day.tileLoad.count || 0} timed loads)`);
  lines.push(`- Auto-allow paths: Always allow toggle ${day.autoAllowPaths['always-allow-toggle'] || 0}, Always allow button ${day.autoAllowPaths['always-allow-button'] || 0}, plain Allow ${day.autoAllowPaths['plain-allow'] || 0}`);
  lines.push(`- Tile failure kinds: timeout ${day.tileLoadFailKinds.timeout || 0}, certificate ${day.tileLoadFailKinds.cert || 0}, crash ${day.tileLoadFailKinds.crash || 0}, hang ${day.tileLoadFailKinds.hang || 0}, other ${day.tileLoadFailKinds.other || 0}`);
  lines.push(`- Layouts used: 1 tile ${day.layoutUsed['1'] || 0}, 4 tiles ${day.layoutUsed['4'] || 0}, 6 tiles ${day.layoutUsed['6'] || 0}, 9 tiles ${day.layoutUsed['9'] || 0}`);
  lines.push(`- Delay chosen: 3s ${day.delayUsed['3'] || 0}, 4s ${day.delayUsed['4'] || 0}, 5s ${day.delayUsed['5'] || 0}`);
  lines.push(`- Companion commands by type: Allow ${day.companionCommands.allow || 0}, Always Allow ${day.companionCommands.always_allow || 0}, Always Allow All ${day.companionCommands.always_allow_all || 0}, comment ${day.companionCommands.comment || 0}, other ${day.companionCommands.other || 0}`);
  return lines;
}
function percent(part, whole) {
  return whole > 0 ? `${Math.round((part / whole) * 100)}%` : '—';
}

function accountRows(day) {
  return Object.entries(day.accounts || {})
    .sort((a, b) => Number(a[0]) - Number(b[0]))
    .map(([, account]) => account);
}

function formatAccountTable(day) {
  const rows = accountRows(day);
  if (!rows.length) return ['No per-account activity recorded yet.'];
  const lines = [
    '| Account | Allow detected | Countdowns | Auto-approved | Always allow | Plain Allow | Manual | Approve failed | Click ineffective | Hunts OK/failed | Return OK | Return failed | Avg load | Slowest load | Load failed |',
    '|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|',
  ];
  for (const account of rows) {
    const always = (account.autoAllowPaths['always-allow-toggle'] || 0)
      + (account.autoAllowPaths['always-allow-button'] || 0);
    const avg = account.tileLoad.count
      ? `${Math.round(account.tileLoad.totalMs / account.tileLoad.count)} ms`
      : '—';
    const label = account.label.replace(/\|/g, '/');
    lines.push(`| ${label} | ${account.counts.allow_detected || 0} | ${account.counts.countdown_started || 0} | ${account.counts.auto_approve || account.counts.auto_allow || 0} | ${always} | ${account.autoAllowPaths['plain-allow'] || 0} | ${account.counts.manual_approve || 0} | ${account.counts.approve_fail || 0} | ${account.counts.click_ineffective || 0} | ${account.counts.approval_hunt_success || 0}/${account.counts.approval_hunt_fail || 0} | ${account.counts.return_to_chat_success || 0} | ${account.counts.return_to_chat_fail || 0} | ${avg} | ${account.tileLoad.maxMs || 0} ms | ${account.counts.tile_load_fail || 0} |`);
  }
  return lines;
}

function formatAnalysis(day) {
  const autoAttempts = (day.counts.auto_allow || 0) + (day.counts.auto_allow_fail || 0);
  const returnAttempts = (day.counts.return_to_chat_success || 0)
    + (day.counts.return_to_chat_fail || 0);
  const always = (day.autoAllowPaths['always-allow-toggle'] || 0)
    + (day.autoAllowPaths['always-allow-button'] || 0);
  return [
    `- Auto-allow success: ${percent(day.counts.auto_allow || 0, autoAttempts)} (${day.counts.auto_allow || 0}/${autoAttempts} attempts)`,
    `- Return-to-chat success: ${percent(day.counts.return_to_chat_success || 0, returnAttempts)} (${day.counts.return_to_chat_success || 0}/${returnAttempts} returns)`,
    `- Always allow used: ${always} of ${day.counts.auto_allow || 0} auto-allows (${percent(always, day.counts.auto_allow || 0)})`,
    `- Manual approvals: ${day.counts.manual_approve || 0}`,
  ];
}

function formatReport(store, appVersion, today = new Date()) {
  const days = recentDays(store, appVersion, 7, today);
  const total = totalsForDays(days);
  return [
    `Muse Multi usage analysis — v${appVersion}`,
    `Generated: ${today.toISOString()}`,
    'Counts and your own account labels only: no chat text, Muse account emails, passwords, cookies, or URLs.',
    '',
    `Today (${days[0].date}) — totals`,
    ...formatDayLines(days[0]),
    '',
    'Today — analysis',
    ...formatAnalysis(days[0]),
    '',
    'Today — per account',
    ...formatAccountTable(days[0]),
    '',
    'Last 7 days — totals',
    ...formatDayLines(total),
    '',
    'Last 7 days — analysis',
    ...formatAnalysis(total),
    '',
    'Last 7 days — per account',
    ...formatAccountTable(total),
    '',
    'Daily totals',
    ...days.map((day) => `- ${day.date}: app opened ${day.counts.app_open || 0}, Allow detected ${day.counts.allow_detected || 0}, auto-allowed ${day.counts.auto_allow || 0}, returned to chat ${day.counts.return_to_chat_success || 0}, return failed ${day.counts.return_to_chat_fail || 0}, tile load failed ${day.counts.tile_load_fail || 0}`),
    '',
    'Recent events (date-time | account | event | detail)',
    ...formatRecentEvents(recentEventLog(store, 50)),
  ].join('\n');
}

module.exports = {
  ACCOUNT_COUNT_KEYS,
  MAX_EVENT_LOG,
  appendEventLog,
  cleanEventDetail,
  formatRecentEvents,
  recentEventLog,
  sanitizeEventLog,
  COMPANION_COMMANDS,
  COUNT_KEYS,
  DELAY_VALUES,
  EVENT_GROUPS,
  LABELS,
  accountRows,
  cleanAccountLabel,
  formatAccountTable,
  formatAnalysis,
  emptyDay,
  ensureDay,
  formatReport,
  localDateKey,
  normalizeAutoAllowPath,
  pendingDays,
  recentDays,
  recordAutoAllow,
  recordCompanionCommand,
  recordCount,
  recordDelayChanged,
  recordLayout,
  recordTileLoad,
  recordTileLoadFail,
  sanitizeStore,
  signatureForDay,
  summaryForUpload,
  totalsForDays,
};
