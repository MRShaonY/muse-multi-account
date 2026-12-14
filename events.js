// Muse Multi v1.0.14 — local event counting for the Usage report.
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

const COUNT_KEYS = [
  'app_open',
  'login_success',
  'login_fail',
  'tile_load_success',
  'tile_load_fail',
  'allow_detected',
  'auto_allow',
  'auto_allow_fail',
  'manual_approve',
  'manual_approve_fail',
  'return_to_chat_success',
  'return_to_chat_fail',
  'update_check',
  'update_check_fail',
  'update_available',
  'update_downloaded_auto',
  'update_installed',
  'update_fail',
  'crash_or_hang',
];
const AUTO_ALLOW_PATHS = ['always-allow-toggle', 'always-allow-button', 'plain-allow'];
const TILE_FAIL_KINDS = ['timeout', 'cert', 'crash', 'hang', 'other'];
const LAYOUTS = ['1', '4', '6', '9'];
const ACCOUNT_COUNT_KEYS = [
  'allow_detected', 'auto_allow', 'auto_allow_fail',
  'manual_approve', 'manual_approve_fail',
  'return_to_chat_success', 'return_to_chat_fail',
  'tile_load_success', 'tile_load_fail',
];
const MAX_DAYS_KEPT = 30;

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

function recordCount(store, appVersion, key, amount = 1, dateKey = localDateKey(), account = null) {
  if (!store || !store.enabled || !COUNT_KEYS.includes(key)) return false;
  const day = ensureDay(store, appVersion, dateKey);
  const n = cleanCount(amount) || 0;
  day.counts[key] += n;
  const perAccount = ensureAccount(day, account);
  if (perAccount && ACCOUNT_COUNT_KEYS.includes(key)) perAccount.counts[key] += n;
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
  const cleanPath = normalizeAutoAllowPath(path);
  day.autoAllowPaths[cleanPath] += 1;
  const perAccount = ensureAccount(day, account);
  if (perAccount) {
    perAccount.counts.auto_allow += 1;
    perAccount.autoAllowPaths[cleanPath] += 1;
  }
  return true;
}

function recordLayout(store, appVersion, layout, dateKey = localDateKey()) {
  if (!store || !store.enabled) return false;
  const key = String(layout);
  if (!LAYOUTS.includes(key)) return false;
  ensureDay(store, appVersion, dateKey).layoutUsed[key] += 1;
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
    }
  }
  return total;
}

const LABELS = {
  app_open: 'App opened',
  login_success: 'Login succeeded',
  login_fail: 'Login failed',
  tile_load_success: 'Tiles loaded',
  tile_load_fail: 'Tile loads failed',
  allow_detected: 'Allow requests detected',
  auto_allow: 'Auto-allowed',
  auto_allow_fail: 'Auto-allow found no button',
  manual_approve: 'Manual Approve clicked',
  manual_approve_fail: 'Manual Approve found no button',
  return_to_chat_success: 'Returned to chat',
  return_to_chat_fail: 'Could not return to chat',
  update_check: 'Update checks',
  update_check_fail: 'Update checks failed',
  update_available: 'Updates became available',
  update_downloaded_auto: 'Updates downloaded automatically',
  update_installed: 'Updates installed',
  update_fail: 'Updates failed',
  crash_or_hang: 'Tile crashes / hangs',
};

function formatDayLines(day) {
  const lines = COUNT_KEYS.map((key) => `- ${LABELS[key]}: ${day.counts[key] || 0}`);
  const avg = day.tileLoad.count ? Math.round(day.tileLoad.totalMs / day.tileLoad.count) : 0;
  lines.push(`- Tile load time: average ${avg} ms, slowest ${day.tileLoad.maxMs || 0} ms (${day.tileLoad.count || 0} timed loads)`);
  lines.push(`- Auto-allow paths: Always allow toggle ${day.autoAllowPaths['always-allow-toggle'] || 0}, Always allow button ${day.autoAllowPaths['always-allow-button'] || 0}, plain Allow ${day.autoAllowPaths['plain-allow'] || 0}`);
  lines.push(`- Tile failure kinds: timeout ${day.tileLoadFailKinds.timeout || 0}, certificate ${day.tileLoadFailKinds.cert || 0}, crash ${day.tileLoadFailKinds.crash || 0}, hang ${day.tileLoadFailKinds.hang || 0}, other ${day.tileLoadFailKinds.other || 0}`);
  lines.push(`- Layouts used: 1 tile ${day.layoutUsed['1'] || 0}, 4 tiles ${day.layoutUsed['4'] || 0}, 6 tiles ${day.layoutUsed['6'] || 0}, 9 tiles ${day.layoutUsed['9'] || 0}`);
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
    '| Account | Allow detected | Auto-allowed | Always allow | Plain Allow | Manual | Return OK | Return failed | Avg load | Slowest load | Load failed |',
    '|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|',
  ];
  for (const account of rows) {
    const always = (account.autoAllowPaths['always-allow-toggle'] || 0)
      + (account.autoAllowPaths['always-allow-button'] || 0);
    const avg = account.tileLoad.count
      ? `${Math.round(account.tileLoad.totalMs / account.tileLoad.count)} ms`
      : '—';
    const label = account.label.replace(/\|/g, '/');
    lines.push(`| ${label} | ${account.counts.allow_detected || 0} | ${account.counts.auto_allow || 0} | ${always} | ${account.autoAllowPaths['plain-allow'] || 0} | ${account.counts.manual_approve || 0} | ${account.counts.return_to_chat_success || 0} | ${account.counts.return_to_chat_fail || 0} | ${avg} | ${account.tileLoad.maxMs || 0} ms | ${account.counts.tile_load_fail || 0} |`);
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
  ].join('\n');
}

module.exports = {
  ACCOUNT_COUNT_KEYS,
  COUNT_KEYS,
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
  recordCount,
  recordLayout,
  recordTileLoad,
  recordTileLoadFail,
  sanitizeStore,
  signatureForDay,
  summaryForUpload,
  totalsForDays,
};
