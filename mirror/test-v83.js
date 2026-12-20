'use strict';
// v1.0.86 foreground-always suite (owner 2026-12-20: MD 02 approval
// only approved when app brought foreground; background/tray fails).
// No tray hidden: migration forces engineMode/startInTray false,
// window shown+focused on enter/update/autostart, minimize/hide/
// close restore foreground, explicit Quit in Settings, shown tiles
// live, auto-approve sweep foreground. Update zip-first + auto-login
// gate preserved. Inert fixtures/static checks only.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const updater = require('../updater');
const authEntry = require('../auth-entry');
let pass = 0, fail = 0;
async function t(n, f) { try { await f(); pass++; console.log('ok', n); } catch (e) { fail++; console.log('FAIL', n, e.message); } }
const src = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

(async () => {
  const main = src('main.js');
  const html = src('renderer/index.html');
  const renderer = src('renderer/renderer.js');
  const preload = src('preload-ui.js');

  await t('version 1.0.86 + android 1086', async () => {
    assert.strictEqual(require('../package.json').version, '1.0.86');
    assert.ok(src('package.json').includes('Muse Multi v1.0.86'));
    assert.ok(src('android/app/build.gradle').includes('versionCode 1086'));
    assert.ok(src('android/app/build.gradle').includes("versionName '1.0.86'"));
  });
  await t('migration foregroundV83 forces engineMode/startInTray false', async () => {
    assert.ok(main.includes('let foregroundV83 = false'));
    assert.ok(main.includes('foregroundV83 migration: engineMode=false startInTray=false'));
    assert.ok(main.includes('engineMode = false; startInTray = false; idleSleepMinutes = 0;'));
    assert.ok(main.includes('trayDefaultV55, foregroundV83,'), 'persisted');
    assert.ok(!main.includes('engineMode = true; startInTray = true'),
      'old tray-default migration gone');
  });
  await t('never hideToTray / start-in-tray / autostart-hidden', async () => {
    assert.ok(!main.includes('inTray = true'), 'tray state never entered');
    assert.ok(!main.includes('shownTilesDeferred = true'), 'shown never deferred');
    assert.ok(!main.includes('win.hide()'), 'window never hidden');
    assert.ok(!main.includes('new Tray('), 'no tray icon created');
    assert.ok(main.includes('hide-to-tray refused ('));
    assert.ok(main.includes('show: true, // v1.0.83 foreground always, incl. autostart'));
    assert.ok(!main.includes('show: !engineAutostartLaunch'));
  });
  await t('window shown+focused on enter/update/autostart', async () => {
    assert.ok(main.includes('function showForegroundWindow(reason)'));
    assert.ok(main.includes('win.show();\n  try { win.moveTop(); } catch {}\n  win.focus();'));
    assert.ok(main.includes('foreground entry (${enterReason'));
    assert.ok(main.includes("showForegroundWindow(enterReason || 'app entered')"));
    assert.ok(main.includes('ENTRY VIA WINDOWS AUTOSTART (--engine-autostart): entering FOREGROUND'));
    assert.ok(main.includes('ENTRY VIA UPDATE LANDED'), 'update auto-entry preserved');
  });
  await t('minimize/hide restore foreground; close refused, Quit explicit', async () => {
    assert.ok(main.includes("win.on('minimize'") && main.includes("showForegroundWindow('minimize-restore')"));
    assert.ok(main.includes("win.on('hide'") && main.includes("showForegroundWindow('hide-restore')"));
    assert.ok(main.includes('window close refused — foreground always, no tray; use Quit in Settings to quit'));
    assert.ok(main.includes("onApp('quit-app'"));
    assert.ok(html.includes('id="quitAppBtn"') && html.includes('Quit Muse Multi'));
    assert.ok(renderer.includes('quitAppBtn') && preload.includes("ipcRenderer.send('quit-app')"));
    // update/quit still allowed through close guard
    assert.ok(main.includes('if (!quitting && !updateQuitting && loggedIn)'));
  });
  await t('tray UI toggles/hide button removed, text foreground', async () => {
    assert.ok(!html.includes('engineModeOn') && !html.includes('startInTrayOn'));
    assert.ok(!html.includes('engineHideBtn') && !html.includes('Hide to tray'));
    assert.ok(html.includes('Foreground app (always shown)'));
    assert.ok(html.includes('opens foreground, shown + focused'));
    assert.ok(!renderer.includes('engineModeOn') && !renderer.includes('startInTrayOn'));
    assert.ok(!preload.includes('toggleEngineMode') && !preload.includes('engineHide'));
  });
  await t('shown tiles live + sweep foreground', async () => {
    assert.ok(main.includes('shown tiles stay live, never idle-sleep'));
    assert.ok(main.includes('idleSleepMinutes = 0; saveState(); pushState(); // v1.0.83 shown tiles stay live'));
    assert.ok(main.includes('every LIVE Always-Allow view sweeps on schedule'));
    assert.ok(main.includes('window foreground shown+focused (${reason'));
    assert.ok(main.includes('watchdog: window hidden/minimized — restoring foreground'));
  });
  await t('autostart registration foreground (not gated on engineMode)', async () => {
    assert.ok(main.includes('const want = !!autoStartEngine; // v1.0.83 autostart opens FOREGROUND'));
    assert.ok(main.includes('app.setLoginItemSettings({ openAtLogin: want'));
  });
  await t('zip-first update path preserved: Installer renamed, Setup zip', async () => {
    const u = updater.assetUrls('1.0.86');
    assert.strictEqual(u.zipAsset.name, 'Muse-Multi-Setup-1.0.86.zip');
    assert.strictEqual(u.exeAsset.name, 'Muse-Multi-Installer-1.0.86.exe');
    assert.ok(!u.exeAsset.url.includes('Muse-Multi-Setup-1.0.86.exe'),
      'Setup exe URL must 404 into the zip route');
  });
  await t('auto-login gate: update landed 1.0.82->1.0.86 enters without password', async () => {
    const d = authEntry.decideUpdateEntry({
      loggedIn: false, loginRecord: { id: 'owner', salt: 's', hash: 'h' },
      lastSeenVersion: '1.0.82', currentVersion: '1.0.86', justInstalled: false,
    });
    assert.strictEqual(d.enter, true, JSON.stringify(d));
    const same = authEntry.decideUpdateEntry({
      loggedIn: false, loginRecord: { id: 'owner', salt: 's', hash: 'h' },
      lastSeenVersion: '1.0.86', currentVersion: '1.0.86', justInstalled: false,
    });
    assert.strictEqual(same.enter, false, 'same-version launch still asks');
  });
  await t('partitions unchanged', async () => {
    assert.ok(main.includes('persist:muse-'));
    assert.ok(!main.includes("partition: 'persist:muse-new'"));
  });
  console.log(`\nv83: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
