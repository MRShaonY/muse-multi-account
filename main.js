// Muse Multi v1.0.4 — Windows Electron app (final).
// One isolated WebContentsView per Muse account, each with its own session
// partition persist:muse-<id>. Logins live in the partition (Electron
// userData), NOT in the app folder, so updating the app never logs anyone out.
// Partition rule (NEVER break it): an existing account keeps its
// persist:muse-<id> forever. Renaming a partition logs that account out.
'use strict';
const { app, BrowserWindow, WebContentsView, ipcMain, session, Notification, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const MUSE_URL = 'https://muse.ai';
const SIDEBAR_W = 260;
const TOPBAR_H = 52;
const TILE_HEADER_H = 38;
const COMPANION_PORT = 4780;

const PALETTE = ['#7c5cff', '#0ea5e9', '#22c55e', '#f59e0b', '#ef4444', '#ec4899', '#14b8a6', '#f97316', '#a855f7', '#64748b'];
const DELAYS = [3, 4, 5]; // seconds — user-chosen auto-allow delay

// ---------------------------------------------------------------- accounts
function accountsFilePath() { return path.join(__dirname, 'accounts.json'); }
function defaultAccounts(n) {
  return Array.from({ length: n }, (_, i) => ({
    id: i + 1, name: `Muse ${i + 1}`, partition: `persist:muse-${i + 1}`,
    color: PALETTE[i % PALETTE.length], group: i < 5 ? 'Main' : 'Backup', needsAllow: false,
  }));
}
function loadAccounts() {
  try {
    const raw = JSON.parse(fs.readFileSync(accountsFilePath(), 'utf8'));
    const list = Array.isArray(raw) ? raw : raw.accounts;
    if (!Array.isArray(list) || list.length === 0) return defaultAccounts(10);
    return list
      .filter(a => a && Number.isInteger(a.id) && a.id > 0)
      .map(a => ({
        id: a.id, name: a.name || `Muse ${a.id}`,
        partition: a.partition || `persist:muse-${a.id}`,
        color: a.color || PALETTE[(a.id - 1) % PALETTE.length],
        group: a.group || 'Main', needsAllow: false,
      }))
      .sort((x, y) => x.id - y.id);
  } catch { return defaultAccounts(10); }
}
const ACCOUNTS = loadAccounts();
function saveAccounts() {
  try {
    fs.writeFileSync(accountsFilePath(), JSON.stringify({
      accounts: ACCOUNTS.map(a => ({ color: a.color, group: a.group, id: a.id, name: a.name, partition: a.partition })),
      note: 'Names, groups and colors only. No passwords, no cookies, no tokens in this repo. New accounts get the next id and partition persist:muse-<id>.',
    }, null, 2));
  } catch (e) { console.error('saveAccounts failed', e); }
}
function nextAccountId() { return ACCOUNTS.reduce((m, a) => Math.max(m, a.id), 0) + 1; }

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
let pinHash = null; // sha256 of the app PIN, null = no PIN set
let locked = false;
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
let lastApprovedAt = {}; // id -> timestamp of the last SUCCESSFUL approve
// (auto or manual). ROUND 5: the approval detail page keeps a Review link
// visible after the approval is granted, so the preload keeps re-detecting
// the SAME already-approved request and the flag comes straight back.
// Detections within 30s of a successful approve are ignored — a genuinely
// new request is re-detected by the next scan after the window expires.
let suppressedLogAt = {}; // id -> timestamp of the last "ignored re-detection" log (avoid history spam)
let autoFocusedForAllow = {}; // id -> { layout } — the layout the app itself
// replaced when it auto-brought this tile to the front for an Allow
// (handleAllow + autoFront). Only an app-triggered focus is recorded, so
// returning to the grid after an approve never yanks the user out of a
// tile they opened themselves.
let companionToken = crypto.randomBytes(12).toString('hex');
let companionServer = null;
let autoUpdater = null;
let settingsOpen = false; // v1.0.4: while the Settings modal (or the PIN
// lock overlay) is open, the views must be hidden — a WebContentsView is
// a native overlay that sits ON TOP of all renderer DOM, so a positioned
// view would cover the modal / PIN box and the user could not read or
// click it. layoutViews() hides the views while either is open.

function statePath() { return path.join(app.getPath('userData'), 'muse-multi-state.json'); }
function stateBackupPath() { return statePath() + '.bak'; }

// ------------------------------------------------------------------ view load
// ROUND 7 (v1.0.4) — blank-tile fix, second attempt. v1.0.3 did NOT solve
// it on the user's PC (photo 2026-12-10 15:25: all four tiles still blank
// white, no spinner, no error, no Retry — even though v1.0.3 hides the
// view until it loads and shows an error on failure). Diagnosis from the
// code + that photo:
//   * The photo can only be status 'loaded' with the view positioned:
//     'loading' would show the DOM spinner and 'failed' would show the
//     DOM error + Retry — neither is visible, so the view IS on screen
//     and its page is blank.
//   * v1.0.3 positioned the view on did-finish-load, i.e. as soon as the
//     HTML arrived — before the app had rendered anything. A JS-heavy
//     SPA shell can sit blank for seconds (or forever, if a chunk stalls
//     or the app never hydrates), and did-finish-load fires anyway.
//   * The 4s blank check only measured body.innerText length (< 20).
//     A shell can carry >= 20 chars of text (loading line, noscript,
//     hidden text) while showing nothing, so the check passed and the
//     view stayed positioned, blank, forever. The check also ran once
//     only, silently returned when executeJavaScript threw, and silently
//     skipped non-muse.ai URLs.
//   * A crashed renderer shows blank white too, and fires
//     'render-process-gone' — NOT did-fail-load. There was no handler
//     for it at all.
// So a view is NEVER positioned until its content is VERIFIED:
//   status: 'loading'    — spinner visible, view hidden (0x0 bounds)
//   status: 'verifying'  — page HTML arrived, still checking it has
//                          rendered content; spinner visible, view hidden
//   status: 'loaded'     — content verified, view positioned over tile
//   status: 'failed'     — view hidden, tile shows the error + Retry
// Verification runs at 2s, 5s and 10s after did-finish-load and checks
// RENDERED content, not text alone: visible elements with non-zero size
// (and real text or controls), body text length, and the app root having
// children. Still blank at 10s, or unreadable at 10s, = FAILED with a
// plain-words error + Retry. A renderer crash, a hung page, or a load
// that never finishes is also a failure now, never a silent white tile.
// Every timer is guarded by a load generation counter (loadGen): a new
// load or a new did-finish-load bumps it, so stale timers from an older
// round can never mark a newer page failed.
let viewLoad = new Map(); // id -> { status, error, everLoaded, url, lastError, probe, probeError, contentVerified, loadGen }
function viewLoadState(id) {
  return viewLoad.get(id) || { contentVerified: false, error: null, everLoaded: false, lastError: null, loadGen: 0, probe: null, probeError: null, status: 'loading', url: '' };
}
function setViewLoad(id, status, error) {
  const prev = viewLoadState(id);
  viewLoad.set(id, { ...prev, error: error || null, everLoaded: prev.everLoaded || status === 'loaded', status });
  pushState();
  layoutViews();
}
// Start (or restart) a load for one view: fresh generation, spinner
// visible, view hidden, old probes/errors forgotten. A load watchdog
// marks the tile failed if the page never finishes loading at all.
function beginViewLoad(id) {
  const prev = viewLoadState(id);
  const gen = (prev.loadGen || 0) + 1;
  viewLoad.set(id, { contentVerified: false, error: null, everLoaded: prev.everLoaded, lastError: null, loadGen: gen, probe: null, probeError: null, status: 'loading', url: '' });
  pushState();
  layoutViews();
  setTimeout(() => {
    const st = viewLoadState(id);
    if (st.loadGen === gen && st.status === 'loading') {
      setViewLoad(id, 'failed', 'Muse is taking too long to load (the page never finished loading). Check your internet connection and press Retry.');
      logEvent('view-load-timeout', id, `Muse ${id}: page never finished loading within 20s — marked failed so the tile shows Retry`);
    }
  }, 20000);
}
// Probe the page for RENDERED content. Returns null when the page cannot
// be read at all (renderer gone/hung). ok requires real visible content:
// at least 3 visible elements carrying text or being controls, some body
// text, and the app root actually having children. A loading shell (one
// "Loading…" line, an empty React root) fails all three — the old
// innerText-only check could be fooled by shell text, this cannot.
const VERIFY_PROBE_JS = `(() => {
  const body = document.body;
  if (!body) return null;
  let root = document.getElementById('__next') || document.querySelector('#root') || document.querySelector('main') || body;
  if (root !== body && root.children.length === 0) root = body; // empty app root: scan the whole body instead
  const text = (body.innerText || '').trim();
  let visible = 0;
  const els = root.querySelectorAll('button, a, input, select, textarea, img, h1, h2, h3, h4, p, li, span, div');
  for (const el of els) {
    const r = el.getBoundingClientRect();
    if (r.width <= 2 || r.height <= 2) continue;
    const t = (el.innerText || '').trim();
    if (t.length > 0 || el.tagName === 'BUTTON' || el.tagName === 'A' || el.tagName === 'INPUT' || el.tagName === 'IMG') visible++;
    if (visible >= 10) break;
  }
  return { childCount: root.children.length, ok: text.length >= 20 && visible >= 3 && root.children.length > 0, scrollH: body.scrollHeight, textLen: text.length, url: location.href, visible };
})()`;
const VERIFY_DELAYS = [2000, 5000, 10000]; // ms after did-finish-load
function scheduleContentVerification(id) {
  const st = viewLoadState(id);
  const gen = (st.loadGen || 0) + 1; // new verification round
  viewLoad.set(id, { ...st, loadGen: gen });
  for (const delay of VERIFY_DELAYS) setTimeout(() => verifyContent(id, delay, gen), delay);
  // Watchdog: if a probe itself hangs (renderer stuck mid-check), the
  // 10s check never completes — fail the tile at 15s instead of leaving
  // it on the spinner forever.
  setTimeout(() => {
    const cur = viewLoadState(id);
    if (cur.loadGen === gen && cur.status === 'verifying') {
      setViewLoad(id, 'failed', 'Muse stopped responding while loading. Press Retry to reload it.');
      logEvent('view-verify-timeout', id, `Muse ${id}: still verifying 15s after load — marked failed so the tile shows Retry`);
    }
  }, 15000);
}
async function verifyContent(id, delayMs, gen) {
  const view = views.get(id);
  if (!view) return;
  const st = viewLoadState(id);
  if (st.status !== 'verifying' || st.loadGen !== gen) return; // stale round / already decided
  let probe = null;
  let probeError = null;
  try {
    probe = await view.webContents.executeJavaScript(VERIFY_PROBE_JS);
  } catch (e) { probeError = String((e && e.message) || e); }
  if (!views.get(id)) return;
  const st2 = viewLoadState(id);
  if (st2.status !== 'verifying' || st2.loadGen !== gen) return;
  let url = st2.url;
  try { url = view.webContents.getURL() || url; } catch {}
  if (probe && probe.ok) {
    viewLoad.set(id, { ...st2, contentVerified: true, error: null, everLoaded: true, probe: { ...probe, at: new Date().toISOString() }, probeError: null, status: 'loaded', url });
    logEvent('view-content-verified', id, `Muse ${id}: content verified (${probe.visible} visible elements, ${probe.textLen} chars) — showing tile`);
    pushState();
    layoutViews();
    return;
  }
  // Not verified yet — record the probe for Diagnostics and keep waiting
  // until the 10s deadline. A probe that cannot run at all is also
  // recorded (it usually means the renderer is gone or hung).
  viewLoad.set(id, { ...st2, probe: probe ? { ...probe, at: new Date().toISOString() } : st2.probe, probeError: probeError || null, url });
  pushState();
  if (delayMs >= 10000) {
    const reason = probeError
      ? 'Muse did not answer when checked (the page may have stopped). Press Retry to reload it.'
      : `Muse loaded but the page is still empty after 10 seconds${probe ? ` (${probe.textLen} chars of text, ${probe.visible} visible elements)` : ''}. Check your internet connection and press Retry.`;
    setViewLoad(id, 'failed', reason);
    logEvent('view-blank', id, `Muse ${id}: no visible content 10s after load — marked failed so the tile shows Retry`);
  }
}
function defaultDelay(id) { return delays[id] || 5; }
function logEvent(type, id, text) {
  history.unshift({ at: new Date().toISOString(), id: id || null, text: text || '', type });
  if (history.length > 200) history = history.slice(0, 200);
}
function applyStateObject(s) {
  const known = new Set(ACCOUNTS.map(a => a.id));
  if (Array.isArray(s.priorityOrder)) {
    priorityOrder = s.priorityOrder.filter(id => known.has(id));
    for (const a of ACCOUNTS) if (!priorityOrder.includes(a.id)) priorityOrder.push(a.id);
  }
  if (s.layout) layout = s.layout;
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
  if (s.pinHash) pinHash = s.pinHash;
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
      return;
    } catch { /* try the next file, then defaults */ }
  }
  /* first run — defaults stand */
}
function saveState() {
  try {
    const data = JSON.stringify({
      activity, alwaysAllow: [...alwaysAllow], autoFront, delays, history,
      language, layout, pinHash, pinnedSets, priorityMode, priorityOrder,
      scheduled, sleepInactive, soundOn, starred, templates, theme,
    }, null, 2);
    const tmp = statePath() + '.tmp';
    fs.writeFileSync(tmp, data);
    try {
      if (fs.existsSync(statePath())) fs.copyFileSync(statePath(), stateBackupPath());
    } catch {}
    fs.renameSync(tmp, statePath());
  } catch (e) { console.error('saveState failed', e); }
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
  if (n <= 4) return { cols: 2, rows: 2 };
  if (n <= 6) return { cols: 3, rows: 2 };
  return { cols: 3, rows: 3 };
}
function statePayload() {
  return {
    accounts: ACCOUNTS.map(a => ({ color: a.color, group: a.group, id: a.id, name: a.name, partition: a.partition })),
    activity, allowDebug, alwaysAllow: [...alwaysAllow], autoAllowLog: autoAllowLog.slice(-20), autoFront,
    delays, focusedId, history: history.slice(0, 30), language, layout, locked,
    needsAllow: ACCOUNTS.filter(a => a.needsAllow).map(a => a.id),
    noButton,
    pinnedSets, priorityMode, priorityOrder, queue: queue.map(q => ({ at: q.at, id: q.id, snoozedUntil: q.snoozedUntil })),
    scheduled, sleepInactive, soundOn, starred: [...starred], templates, theme,
    version: app.getVersion(),
    viewLoad: Object.fromEntries([...viewLoad.entries()].map(([id, v]) => [id, { contentVerified: v.contentVerified, error: v.error, lastError: v.lastError, probe: v.probe, status: v.status, url: v.url }])),
  };
}
function pushState() { if (win) win.webContents.send('state', statePayload()); }

function layoutViews() {
  if (!win) return;
  const [w, h] = win.getContentSize();
  const ids = visibleIds();
  const { cols, rows } = gridDims(ids.length);
  const areaW = w - SIDEBAR_W;
  const areaH = h - TOPBAR_H;
  const cw = Math.floor(areaW / cols);
  const ch = Math.floor(areaH / rows);
  for (const acc of ACCOUNTS) {
    const v = views.get(acc.id);
    if (!v) continue;
    const idx = ids.indexOf(acc.id);
    // Only a view whose content has been VERIFIED is positioned on
    // screen. Anything else (loading, verifying, failed, or not visible)
    // stays hidden (0x0 bounds) so the tile shows its spinner / error +
    // Retry instead of a blank white page. See viewLoad above (v1.0.4):
    // 'loaded' now means verified-loaded — a blank shell can never be
    // positioned, however far its load events got. Views are also hidden
    // while the Settings modal or the PIN lock overlay is open: a
    // WebContentsView sits on top of ALL renderer DOM, so a positioned
    // view would cover the modal / PIN box (found by testing, 1.0.4).
    if (idx === -1 || settingsOpen || locked || viewLoadState(acc.id).status !== 'loaded') {
      v.setBounds({ x: 0, y: 0, width: 0, height: 0 });
      try { v.webContents.setBackgroundThrottling(true); } catch {}
      continue;
    }
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    v.setBounds({
      height: ch - TILE_HEADER_H,
      width: cw,
      x: SIDEBAR_W + col * cw,
      y: TOPBAR_H + row * ch + TILE_HEADER_H,
    });
    try { v.webContents.setBackgroundThrottling(false); } catch {}
  }
  pushState();
}

function createView(acc) {
  const ses = session.fromPartition(acc.partition);
  ses.setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36');
  const view = new WebContentsView({
    webPreferences: { contextIsolation: true, partition: acc.partition, preload: path.join(__dirname, 'preload-allow.js') },
  });
  beginViewLoad(acc.id);
  view.webContents.loadURL(MUSE_URL);
  // Loading state tracking (v1.0.4 blank-tile fix). did-start-loading
  // only re-shows the spinner when the view has never loaded or is
  // recovering from a failure — a normal in-page navigation must not
  // flash the spinner over a working page.
  view.webContents.on('did-start-loading', () => {
    const st = viewLoadState(acc.id);
    if (!st.everLoaded || st.status === 'failed') setViewLoad(acc.id, 'loading');
  });
  view.webContents.on('did-finish-load', () => {
    // Do NOT show the view yet — the HTML has arrived but the app may
    // not have rendered anything (v1.0.3 positioned it here and a blank
    // shell stayed on screen forever). Verify real content first; the
    // view stays hidden and the tile shows its spinner until then.
    // Two guards (found by testing, v1.0.4): (1) when a navigation
    // FAILS, Chromium shows an internal error page
    // (chrome-error://chromewebdata/) and fires did-finish-load for it
    // AFTER did-fail-load — without this guard the error page would
    // overwrite the failure with 'verifying' and the tile would sit on
    // the spinner for 10s before failing with the wrong message. (2) If
    // this navigation already failed (did-fail-load ran), stay failed.
    const st = viewLoadState(acc.id);
    if (st.status === 'failed') return;
    let url = '';
    try { url = view.webContents.getURL() || ''; } catch {}
    if (url.startsWith('chrome-error://')) {
      setViewLoad(acc.id, 'failed', `Couldn't load muse.ai (${(st.lastError && st.lastError.description) || 'the page failed to load'}). Check your internet connection and press Retry.`);
      logEvent('view-load-failed', acc.id, `Muse ${acc.id}: error page shown (${url}) — kept failed so the tile shows Retry`);
      return;
    }
    setViewLoad(acc.id, 'verifying');
    try { viewLoad.set(acc.id, { ...viewLoadState(acc.id), url }); } catch {}
    pushState();
    flushOfflineQueue(acc.id);
    scheduleContentVerification(acc.id);
  });
  // A failed load used to stay blank white forever with no error at all.
  // Now the tile shows a plain-words error + Retry. Only the main frame
  // counts (sub-frame errors are ignored), and ERR_ABORTED (-3) is a
  // navigation that was interrupted, not a failure.
  view.webContents.on('did-fail-load', (_e, errorCode, errorDescription, _url, isMainFrame) => {
    if (!isMainFrame || errorCode === -3) return;
    const prev = viewLoadState(acc.id);
    viewLoad.set(acc.id, { ...prev, lastError: { code: errorCode, description: errorDescription || '' } });
    setViewLoad(acc.id, 'failed', `Couldn't load muse.ai (${errorDescription || 'network error'}). Check your internet connection and press Retry.`);
    logEvent('view-load-failed', acc.id, `Muse ${acc.id}: muse.ai failed to load (${errorDescription || 'error ' + errorCode})`);
  });
  // A crashed renderer shows blank white and does NOT fire
  // did-fail-load — without this handler it stayed white forever.
  view.webContents.on('render-process-gone', (_e, details) => {
    const prev = viewLoadState(acc.id);
    viewLoad.set(acc.id, { ...prev, lastError: { code: 'crashed', description: (details && details.reason) || '' } });
    setViewLoad(acc.id, 'failed', `Muse stopped unexpectedly in this tile (${(details && details.reason) || 'the page crashed'}). Press Retry to reload it.`);
    logEvent('view-crashed', acc.id, `Muse ${acc.id}: renderer gone (${(details && details.reason) || 'unknown reason'})`);
  });
  // A hung renderer: fail the tile (with Retry) while it is still
  // loading/verifying. A verified page that hangs later keeps showing
  // (frozen, but visible) — the user can press the tile reload button.
  view.webContents.on('unresponsive', () => {
    const st = viewLoadState(acc.id);
    if (st.status === 'loading' || st.status === 'verifying') {
      setViewLoad(acc.id, 'failed', 'Muse stopped responding while loading. Press Retry to reload it.');
      logEvent('view-unresponsive', acc.id, `Muse ${acc.id}: renderer unresponsive during load — marked failed so the tile shows Retry`);
    } else {
      logEvent('view-unresponsive', acc.id, `Muse ${acc.id}: renderer unresponsive (page already loaded — left as-is)`);
    }
  });
  win.contentView.addChildView(view);
  views.set(acc.id, view);
  return view;
}
function removeView(id) {
  const view = views.get(id);
  if (!view) return;
  try { win.contentView.removeChildView(view); view.webContents.destroy(); } catch {}
  views.delete(id);
}

function createWindow() {
  loadState();
  if (!ACCOUNTS.some(a => a.id === focusedId)) focusedId = priorityOrder[0];
  win = new BrowserWindow({
    height: 900, width: 1600,
    webPreferences: { contextIsolation: true, nodeIntegration: false, preload: path.join(__dirname, 'preload-ui.js') },
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  for (const acc of ACCOUNTS) createView(acc);
  win.on('resize', layoutViews);
  win.webContents.on('did-finish-load', layoutViews);
  setTimeout(layoutViews, 600);
  setTimeout(layoutViews, 1500);
  win.on('close', () => { saveState(); });
  startScheduler();
  startCompanion();
  setupAutoUpdater();
}

// ------------------------------------------------------------------ accounts
function addAccount(name) {
  if (ACCOUNTS.length >= 40) return null;
  const id = nextAccountId();
  const acc = {
    color: PALETTE[(id - 1) % PALETTE.length], group: 'Main', id,
    name: (name && String(name).trim()) || `Muse ${id}`,
    needsAllow: false, partition: `persist:muse-${id}`,
  };
  ACCOUNTS.push(acc);
  priorityOrder.push(id);
  saveAccounts(); saveState();
  if (win) createView(acc);
  layoutViews();
  logEvent('account-added', id, `${acc.name} added`);
  return acc;
}
function removeAccount(id) {
  if (ACCOUNTS.length <= 1) return false;
  const idx = ACCOUNTS.findIndex(a => a.id === id);
  if (idx === -1) return false;
  const acc = ACCOUNTS[idx];
  removeView(id);
  ACCOUNTS.splice(idx, 1);
  priorityOrder = priorityOrder.filter(x => x !== id);
  alwaysAllow.delete(id);
  starred.delete(id);
  delete delays[id];
  if (focusedId === id) focusedId = priorityOrder[0];
  saveAccounts(); saveState();
  layoutViews();
  logEvent('account-removed', id, `${acc.name} removed (its login partition stays on disk until cleared manually)`);
  return true;
}
function renameAccount(id, name, color, group) {
  const acc = ACCOUNTS.find(a => a.id === id);
  if (!acc) return false;
  if (name) acc.name = String(name).trim().slice(0, 40);
  if (color) acc.color = color;
  if (group) acc.group = String(group).trim().slice(0, 24);
  saveAccounts();
  layoutViews();
  return true;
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
// kind 'approve' matches a control whose OWN label (innerText, aria-label,
// title, or input value) *contains* "allow" or "approve" (label < 60
// chars). kind 'review' matches a control whose OWN label is exactly
// "review" — the Review control is a text link, so <a> is a candidate for
// review only. STRICT matcher (keep in sync with preload-allow.js): no
// bare <a> links for approve, no textContent of wrapping elements, no
// "confirm" / "waiting for approval" phrase match. The scan pierces open
// shadow DOMs and same-origin iframes, because the permission card may be
// rendered inside either. The click dispatches a full pointer sequence
// (not just el.click()) so frameworks that gate on pointerdown also
// react. Returns the clicked control's label, or null when no matching
// control was found.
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
        return [el.innerText, el.getAttribute('aria-label'), el.getAttribute('title'), el.value];
      }
      function matchLabel(el) {
        if (!el || el.offsetParent === null) return '';
        for (const v of textsOf(el)) {
          const s = (v || '').trim().toLowerCase();
          if (KIND === 'review') { if (s === 'review') return s; }
          else if (s.length > 0 && s.length < 60 && (s.includes('allow') || s.includes('approve'))) return s;
        }
        return '';
      }
      function scanRoot(root) {
        if (!root || !root.querySelectorAll) return null;
        for (const el of root.querySelectorAll(SEL)) { const m = matchLabel(el); if (m) return { el, label: m }; }
        for (const el of root.querySelectorAll('*')) {
          if (el.shadowRoot) { const hit = scanRoot(el.shadowRoot); if (hit) return hit; }
        }
        return null;
      }
      let hit = scanRoot(document);
      if (!hit) {
        for (const f of document.querySelectorAll('iframe')) {
          try { if (f.contentDocument) { hit = scanRoot(f.contentDocument); if (hit) break; } } catch {}
        }
      }
      if (!hit) return null;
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

// Two-stage auto-allow. Muse's approval UI is "A task needs review" +
// a "Review" link: clicking Review opens the approval detail, which then
// shows Approve/Decline buttons (proven by user photos, 2026-12-10 —
// the old matcher only knew "allow"/"approve", so it never saw Review
// and the app said "No Allow waiting" while the user approved manually).
//   Stage 1: click an Allow/Approve button directly if one is visible.
//   Stage 2: otherwise click "Review", then poll up to ~5s (first check
//   after ~1.5s so the detail has time to render) for an Approve button
//   and click it.
// Returns { clicked, stage, label, reviewLabel? } where stage is
// 'approve' | 'review-then-approve' | 'review-opened' | 'none'.
// 'review-opened' means Review was clicked but no Approve button
// appeared within 5s — the request stays flagged, it is NOT cleared.
async function tryAutoAllow(id) {
  const approveLabel = await clickControl(id, 'approve');
  if (approveLabel) return { clicked: true, label: approveLabel, stage: 'approve' };
  const reviewLabel = await clickControl(id, 'review');
  if (!reviewLabel) return { clicked: false, label: null, stage: 'none' };
  const deadline = Date.now() + 5000;
  await sleep(1500);
  while (Date.now() < deadline) {
    const label = await clickControl(id, 'approve');
    if (label) return { clicked: true, label, reviewLabel, stage: 'review-then-approve' };
    await sleep(500);
  }
  return { clicked: false, label: reviewLabel, reviewClicked: true, stage: 'review-opened' };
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
          if (el.offsetParent === null) continue;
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

// ROUND 5 (2026-12-10) — post-approve return. After an approval succeeds,
// Muse leaves the view on the approval detail page ("Allowed · just now"),
// so the tile looks stuck there instead of returning to the chat (user
// photo 2026-12-10 07:16). Wait ~1s, then go back in that view's history:
// the Review click pushed a history entry, so Back returns to the chat.
// If there is no history to go back to, the page is left exactly as-is —
// NEVER reload (a reload could lose state). If the app itself brought this
// tile to the front for this Allow (autoFront), restore the grid layout it
// replaced; a tile the user opened themselves is never yanked away.
// Fire-and-forget: callers do not await this.
async function returnToChatAfterApprove(id, via) {
  const acc = ACCOUNTS.find(a => a.id === id);
  await sleep(1000);
  const view = views.get(id);
  if (!view) return;
  // ROUND 5 fix, corrected 2026-12-10 (v1.0.3 testing): Electron's
  // webContents.goBack() / canGoBack() do NOT work for these views —
  // probed live: after the Review click navigated to the detail page,
  // history.length is 2 and the active index is 1, yet both
  // canGoBack() and navigationHistory.canGoBack() return false and an
  // unconditional goBack() leaves the URL unchanged. The page's OWN
  // history.back() DOES work (same probe), so go back through the page.
  // If there is no history to go back to, the page is left exactly
  // as-is — NEVER reload (a reload could lose state).
  let wentBack = false;
  try {
    const canGo = await view.webContents.executeJavaScript('history.length > 1');
    if (canGo) { await view.webContents.executeJavaScript('history.back()'); wentBack = true; }
  } catch {}
  let returnedToGrid = false;
  const autoFocus = autoFocusedForAllow[id];
  if (autoFocus) {
    delete autoFocusedForAllow[id];
    layout = autoFocus.layout || 4;
    returnedToGrid = true;
  }
  logEvent('approve-returned', id, `${acc ? acc.name : 'Muse ' + id} approved (${via}) — ${wentBack ? 'went back to the chat' : 'no history to go back to, page left as-is'}${returnedToGrid ? '; returned to grid view' : ''}`);
  layoutViews();
}

// Manual Approve: the user pressed the app's own Approve button (tile
// header, Allow queue, banner, or a companion). Runs the SAME two-stage
// flow as auto-allow (Approve directly, else Review then Approve) and
// reports the stage result visibly — clicked=true clears the request,
// clicked=false keeps it waiting with an honest verdict so the user can
// approve inside the Muse page itself.
async function manualApprove(id) {
  const res = await tryAutoAllow(id);
  const clicked = res.clicked;
  const acc = ACCOUNTS.find(a => a.id === id);
  autoAllowLog.push({ at: new Date().toISOString(), clicked, delay: 0, id, label: res.label || null, manual: true, stage: res.stage });
  if (autoAllowLog.length > 50) autoAllowLog = autoAllowLog.slice(-50);
  if (clicked) {
    if (acc) acc.needsAllow = false;
    delete noButton[id];
    queue = queue.filter(q => q.id !== id);
    lastApprovedAt[id] = Date.now(); // suppress re-detection of this same request (round 5)
    cancelCountdown(id, true);
    touchActivity(id, 'allow');
    logEvent('manual-approved', id, `${acc ? acc.name : 'Muse ' + id} approved manually${res.stage === 'review-then-approve' ? ' (Review clicked, then Approve clicked)' : ' (button clicked)'}`);
    saveState();
    if (win) win.webContents.send('manual-approve-result', { clicked: true, id, label: res.label, stage: res.stage });
    layoutViews();
    returnToChatAfterApprove(id, 'manual');
  } else {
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
    logEvent('manual-approve-failed', id, `${acc ? acc.name : 'Muse ' + id} — Approve pressed but ${res.stage === 'review-opened' ? 'Review was clicked and no Approve button appeared within 5s' : 'no Allow/Review button was found in the Muse page'}. Visible buttons: ${buttons.length ? buttons.join(' | ') : '(none found)'}`);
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
  if (pendingCountdowns.has(id)) return false;
  startCountdown(id, defaultDelay(id));
  return true;
}

function startCountdown(id, delaySec) {
  cancelCountdown(id, true);
  const endsAt = Date.now() + delaySec * 1000;
  const timer = setInterval(() => {
    const left = Math.ceil((endsAt - Date.now()) / 1000);
    if (win) win.webContents.send('auto-allow-tick', { delay: delaySec, id, left: Math.max(left, 0) });
    if (left <= 0) {
      clearInterval(timer);
      pendingCountdowns.delete(id);
      finishAutoAllow(id, delaySec);
    }
  }, 250);
  pendingCountdowns.set(id, { delay: delaySec, endsAt, timer });
  if (win) win.webContents.send('auto-allow-tick', { delay: delaySec, id, left: delaySec });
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
  const res = await tryAutoAllow(id);
  const clicked = res.clicked;
  autoAllowLog.push({ at: new Date().toISOString(), clicked, delay: delaySec, id, label: res.label || null, stage: res.stage });
  if (autoAllowLog.length > 50) autoAllowLog = autoAllowLog.slice(-50);
  const acc = ACCOUNTS.find(a => a.id === id);
  if (clicked) {
    if (acc) acc.needsAllow = false;
    delete noButton[id];
    queue = queue.filter(q => q.id !== id);
    lastApprovedAt[id] = Date.now(); // suppress re-detection of this same request (round 5)
    touchActivity(id, 'allow');
    logEvent('auto-allowed', id, `${acc ? acc.name : 'Muse ' + id} auto-allowed after ${delaySec}s${res.stage === 'review-then-approve' ? ' (Review clicked, then Approve clicked)' : ''}`);
    saveState();
    if (win) win.webContents.send('auto-allowed', { at: autoAllowLog[autoAllowLog.length - 1].at, clicked, delay: delaySec, id, label: res.label, stage: res.stage });
    layoutViews();
    returnToChatAfterApprove(id, 'auto');
    return;
  }
  // Muse changed its UI — fall back to manual Allow flow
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
    : null;
  noButton[id] = { at: new Date().toISOString(), buttons, message };
  logEvent('auto-allow-no-button', id, `${acc ? acc.name : 'Muse ' + id} — auto-allow found no button${res.stage === 'review-opened' ? ' (Review was clicked, no Approve appeared within 5s)' : ''}. Visible buttons: ${buttons.length ? buttons.join(' | ') : '(none found)'}`);
  // Make the failure visible in the app, not just in the log: show the
  // banner with the Approve button so the user can approve manually.
  if (win) win.webContents.send('auto-allow-failed', { buttons, id, message, stage: res.stage });
  notify(res.stage === 'review-opened' ? 'Review opened, no Approve yet' : 'No Allow button found', message || `${acc ? acc.name : 'Muse ' + id}: no Allow button on this page — this looks like a question waiting for your typed answer.`);
  saveState();
  layoutViews();
}

async function handleAllow(id, simulated) {
  const acc = ACCOUNTS.find(a => a.id === id);
  if (!acc) return;
  // ROUND 5: the approval detail page keeps a Review link visible after
  // the approval is granted, so the preload keeps re-detecting the SAME
  // already-approved request. Ignore detections for 30s after a
  // successful approve (simulated requests still go through, so the
  // Simulate Allow test keeps working). A genuinely new request is
  // re-detected by the next scan after the window expires.
  if (!simulated && lastApprovedAt[id] && Date.now() - lastApprovedAt[id] < 30000) {
    if (!suppressedLogAt[id] || Date.now() - suppressedLogAt[id] > 30000) {
      suppressedLogAt[id] = Date.now();
      logEvent('allow-ignored', id, `${acc.name}: detection ignored — approved ${Math.round((Date.now() - lastApprovedAt[id]) / 1000)}s ago, same request re-detected on the approval detail page`);
    }
    return;
  }
  if (acc.needsAllow && !simulated && !pendingCountdowns.has(id)) return; // already flagged
  delete noButton[id]; // fresh request — forget the previous no-button verdict
  touchActivity(id, 'allow');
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
  layoutViews();
  if (win) win.webContents.send('allow-needed', { id, simulated });
  notify(`${acc.name} needs Allow`, `${acc.name} is asking for Allow.`);
  if (win && !win.isFocused()) win.flashFrame(true);
  if (win) win.show();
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
async function fillComposer(id, text) {
  const view = views.get(id);
  if (!view) return false;
  try {
    return await view.webContents.executeJavaScript(`(() => {
      const els = [...document.querySelectorAll('textarea, [contenteditable="true"]')];
      const el = els.find(e => e.offsetParent !== null);
      if (!el) return false;
      const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set;
      if (setter && el.tagName === 'TEXTAREA') { setter.call(el, ${JSON.stringify(text)}); el.dispatchEvent(new Event('input', { bubbles: true })); }
      else { el.textContent = ${JSON.stringify(text)}; el.dispatchEvent(new Event('input', { bubbles: true })); }
      el.focus();
      return true;
    })()`);
  } catch { return false; }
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
function startScheduler() {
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
// electron-updater, GitHub Releases as the source. It only works once the
// GitHub repo exists and a release is published (see README "GitHub setup").
// Until then every check fails quietly and the app keeps working offline.
function setupAutoUpdater() {
  try {
    const { autoUpdater } = require('electron-updater');
    autoUpdater.autoDownload = false;
    autoUpdater.autoInstallOnAppQuit = true;
    autoUpdater.on('update-available', (info) => {
      if (win) win.webContents.send('update-available', { version: info.version });
      notify('Update available', `Muse Multi ${info.version} is available. Click Update in the top bar.`);
    });
    autoUpdater.on('update-downloaded', () => {
      if (win) win.webContents.send('update-downloaded', {});
    });
    autoUpdater.on('error', () => { /* no repo yet / offline — silent */ });
    autoUpdater.checkForUpdates().catch(() => {});
    autoUpdater.on('update-not-available', () => {});
    global.__autoUpdater = autoUpdater;
  } catch (e) {
    console.error('auto-updater unavailable:', e.message);
  }
}
function checkForUpdates() {
  const au = global.__autoUpdater;
  if (!au) { if (win) win.webContents.send('update-status', { status: 'unavailable' }); return; }
  au.checkForUpdates().then(r => {
    if (!r || !r.updateInfo) { if (win) win.webContents.send('update-status', { status: 'up-to-date' }); return; }
    if (win) win.webContents.send('update-status', { status: 'available', version: r.updateInfo.version });
  }).catch(() => { if (win) win.webContents.send('update-status', { status: 'unavailable' }); });
}
function downloadUpdate() {
  const au = global.__autoUpdater;
  if (!au) return;
  au.downloadUpdate().catch(() => {});
}
function quitAndInstall() {
  const au = global.__autoUpdater;
  if (au) au.quitAndInstall(false, true);
}

// ------------------------------------------------- companion (local server)
// Chrome + Mobile Live Companion, local network edition.
// The app serves a small web page on http://<this-PC>:4780 with a token
// (shown in the app). Any browser on the same Wi-Fi / Tailscale network can
// open it, sign in with that token, see the live account grid and press
// Allow / toggle Always Allow — the work itself always runs on this PC.
// For access from outside the home network, put the PC on Tailscale or a
// Cloudflare Tunnel and use that URL instead. No Firebase is needed for this.
function startCompanion() {
  try {
    const mod = require('./companion');
    companionServer = mod.start(COMPANION_PORT, companionToken, {
      getState: () => statePayload(),
      allow: async (id) => { const v = views.get(id); if (!v) return false; return manualApprove(id); },
      alwaysAllow: (id, value) => {
        if (value) { alwaysAllow.add(id); maybeStartPendingCountdown(id); }
        else alwaysAllow.delete(id);
        saveState(); layoutViews();
        return true;
      },
      alwaysAllowAll: (value) => {
        if (value) {
          ACCOUNTS.forEach(a => alwaysAllow.add(a.id));
          ACCOUNTS.forEach(a => maybeStartPendingCountdown(a.id));
        }
        else alwaysAllow.clear();
        saveState(); layoutViews();
        return true;
      },
      comment: async (id, text) => fillComposer(id, text),
    });
    console.log(`Companion server on http://localhost:${COMPANION_PORT} (token ${companionToken})`);
  } catch (e) { console.error('companion server failed to start:', e.message); }
}

// ----------------------------------------------------------------------- IPC
ipcMain.on('set-layout', (_e, n) => { layout = n; saveState(); layoutViews(); });
ipcMain.on('focus-account', (_e, id) => {
  focusedId = id;
  if (layout !== 1 && !visibleIds().includes(id)) layout = 1;
  layoutViews();
  clearAllow(id);
  if (win) win.webContents.send('allow-cleared', id);
});
ipcMain.on('set-priority', (_e, order) => { priorityOrder = order; saveState(); layoutViews(); });
ipcMain.on('set-priority-mode', (_e, mode) => { priorityMode = mode; applyAutoPriority(); saveState(); layoutViews(); });
ipcMain.on('toggle-auto-front', (_e, v) => { autoFront = v; saveState(); layoutViews(); });
ipcMain.on('toggle-sound', (_e, v) => { soundOn = v; saveState(); layoutViews(); });
ipcMain.on('toggle-sleep', (_e, v) => { sleepInactive = v; saveState(); layoutViews(); });
ipcMain.on('toggle-always-allow', (_e, { id, value }) => {
  if (value) { alwaysAllow.add(id); maybeStartPendingCountdown(id); }
  else { alwaysAllow.delete(id); cancelCountdown(id, true); }
  saveState(); layoutViews();
  if (win) win.webContents.send('always-allow-changed', { id, value });
});
ipcMain.on('set-always-allow-delay', (_e, { delay, id }) => {
  if (DELAYS.includes(delay)) { delays[id] = delay; saveState(); layoutViews(); }
});
ipcMain.on('toggle-always-allow-all', (_e, value) => {
  if (value) {
    ACCOUNTS.forEach(a => alwaysAllow.add(a.id));
    ACCOUNTS.forEach(a => maybeStartPendingCountdown(a.id));
  }
  else { alwaysAllow.clear(); for (const id of [...pendingCountdowns.keys()]) cancelCountdown(id, true); }
  saveState(); layoutViews();
  logEvent('always-allow-all', null, value ? 'Always Allow turned ON for all accounts' : 'Always Allow turned OFF for all accounts');
});
ipcMain.on('manual-approve', (_e, id) => { manualApprove(id); });
ipcMain.on('cancel-auto-allow', (_e, id) => {
  if (cancelCountdown(id)) {
    const acc = ACCOUNTS.find(a => a.id === id);
    if (acc) { acc.needsAllow = true; queue.push({ at: new Date().toISOString(), id, snoozedUntil: null }); }
    layoutViews();
  }
});
ipcMain.on('snooze-allow', (_e, { id, minutes }) => {
  const q = queue.find(x => x.id === id);
  if (q) q.snoozedUntil = new Date(Date.now() + (minutes || 10) * 60000).toISOString();
  const acc = ACCOUNTS.find(a => a.id === id);
  if (acc) acc.needsAllow = false;
  layoutViews();
  setTimeout(() => { if (acc) { acc.needsAllow = true; layoutViews(); } }, (minutes || 10) * 60000);
});
ipcMain.on('simulate-allow', (_e, id) => { handleAllow(id, true); });
ipcMain.on('reload-account', (_e, id) => {
  const view = views.get(id);
  if (!view) return;
  // Fresh load (not a plain reload): after a failed load, reload() can
  // just re-show the error page. Show the spinner while it loads, and
  // verify the content before showing the tile (v1.0.4).
  beginViewLoad(id);
  try { view.webContents.loadURL(MUSE_URL); } catch { view.webContents.reload(); }
});
ipcMain.on('add-account', (_e, name) => { const acc = addAccount(name); if (win && acc) win.webContents.send('account-added', { id: acc.id, name: acc.name }); });
ipcMain.on('remove-account', (_e, id) => { const ok = removeAccount(id); if (win) win.webContents.send('account-removed', { id, ok }); });
ipcMain.on('rename-account', (_e, d) => { renameAccount(d.id, d.name, d.color, d.group); });
ipcMain.on('star-account', (_e, { id, value }) => { if (value) starred.add(id); else starred.delete(id); saveState(); layoutViews(); });
ipcMain.on('save-set', (_e, { name, ids }) => { pinnedSets[name] = ids; saveState(); layoutViews(); });
ipcMain.on('load-set', (_e, name) => {
  const ids = pinnedSets[name];
  if (Array.isArray(ids) && ids.length) { priorityOrder = [...ids, ...priorityOrder.filter(x => !ids.includes(x))]; saveState(); layoutViews(); }
});
ipcMain.on('reset-priority', () => { priorityOrder = ACCOUNTS.map(a => a.id); saveState(); layoutViews(); });
ipcMain.on('reset-layout', () => { layout = 4; focusedId = priorityOrder[0]; saveState(); layoutViews(); });
ipcMain.on('reset-all', () => {
  priorityOrder = ACCOUNTS.map(a => a.id); layout = 4; alwaysAllow.clear();
  saveState(); layoutViews();
});
ipcMain.on('add-template', (_e, text) => { if (text && text.trim()) { templates.push(text.trim().slice(0, 500)); saveState(); layoutViews(); } });
ipcMain.on('remove-template', (_e, idx) => { templates.splice(idx, 1); saveState(); layoutViews(); });
ipcMain.on('bulk-comment', async (_e, { ids, text }) => {
  let ok = 0;
  for (const id of ids) { if (await fillComposer(id, text)) { ok++; touchActivity(id, 'comment'); } }
  logEvent('bulk-comment', null, `Bulk comment queued into ${ok}/${ids.length} accounts`);
  saveState(); pushState();
});
ipcMain.on('copy-comment', async (_e, { fromId, toId, text }) => {
  await fillComposer(toId, text);
  logEvent('copy-comment', toId, `Comment copied from Muse ${fromId} to Muse ${toId}`);
});
ipcMain.on('schedule-comment', (_e, { accountId, at, text }) => {
  scheduled.push({ accountId, at, done: false, id: Date.now(), text });
  saveState(); layoutViews();
  logEvent('scheduled', accountId, `Comment scheduled for ${new Date(at).toLocaleString()}`);
});
ipcMain.on('set-language', (_e, lang) => { language = lang; saveState(); layoutViews(); });
ipcMain.on('settings-opened', () => { settingsOpen = true; layoutViews(); });
ipcMain.on('settings-closed', () => { settingsOpen = false; layoutViews(); });
ipcMain.on('set-theme', (_e, t) => { theme = t; saveState(); layoutViews(); });
ipcMain.on('set-pin', (_e, pin) => {
  pinHash = pin ? crypto.createHash('sha256').update(String(pin)).digest('hex') : null;
  saveState(); layoutViews();
});
ipcMain.on('unlock', (_e, pin) => {
  const ok = pinHash && crypto.createHash('sha256').update(String(pin)).digest('hex') === pinHash;
  locked = !ok;
  if (win) win.webContents.send('unlock-result', { ok });
  layoutViews();
});
ipcMain.on('lock-now', () => { if (pinHash) { locked = true; layoutViews(); } });
ipcMain.on('popout-account', (_e, id) => {
  const acc = ACCOUNTS.find(a => a.id === id);
  if (!acc) return;
  if (popout && !popout.isDestroyed()) popout.close();
  popout = new BrowserWindow({
    height: 800, width: 1000, title: `${acc.name} — second monitor`,
    webPreferences: { contextIsolation: true, partition: acc.partition, preload: path.join(__dirname, 'preload-allow.js') },
  });
  popout.loadURL(MUSE_URL);
  popout.on('closed', () => { popout = null; });
});
ipcMain.on('check-for-updates', () => checkForUpdates());
ipcMain.on('download-update', () => downloadUpdate());
ipcMain.on('quit-and-install', () => quitAndInstall());
ipcMain.on('get-companion-info', () => {
  if (win) win.webContents.send('companion-info', { port: COMPANION_PORT, token: companionToken, url: `http://localhost:${COMPANION_PORT}` });
});
ipcMain.on('allow-detected', (e, d) => {
  for (const [id, view] of views) {
    if (view.webContents === e.sender) {
      // Diagnostic: record which button text the page scan matched (and
      // whether it was a Review link or an Allow/Approve button), so a
      // later failure can be compared against what was detected.
      const text = d && d.text ? String(d.text).slice(0, 60) : null;
      const kind = d && d.kind === 'review' ? 'review' : 'approve';
      if (text) {
        allowDebug[id] = { ...(allowDebug[id] || { buttons: [], source: 'detected' }), at: new Date().toISOString(), detected: text, detectedKind: kind, source: 'detected' };
        logEvent('allow-detected', id, `Detected ${kind === 'review' ? 'Review' : 'Allow'} button: "${text}"`);
      }
      handleAllow(id, false);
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
ipcMain.on('allow-resolved', (e) => {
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

app.whenReady().then(createWindow);
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.on('before-quit', () => { saveState(); try { companionServer && companionServer.close(); } catch {} });
