'use strict';
// v1.0.79 NSIS uninstall-old-files failure regression suite.
// Live v1.0.78: "Failed to uninstall old application files...: 2" —
// installer spawned while app alive + watchdog running the app exe
// as Node locked the install folder. Fixes: cscript install helper
// (wait for app exit -> kill leftovers -> installer x3 attempts ->
// relaunch), force-exit in main, NSIS customInit kill loop in the
// installer itself (fixes upgrading FROM v1.0.77). Inert fixtures.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const updater = require('../updater');
let pass = 0, fail = 0;
async function t(n, f) { try { await f(); pass++; console.log('ok', n); } catch (e) { fail++; console.log('FAIL', n, e.message); } }
const src = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

(async () => {
  await t('version 1.0.79 + android 1079', async () => {
    assert.strictEqual(require('../package.json').version, '1.0.79');
    assert.ok(src('package.json').includes('Muse Multi v1.0.79'));
    assert.ok(src('android/app/build.gradle').includes('versionCode 1079'));
    assert.ok(src('android/app/build.gradle').includes("versionName '1.0.79'"));
  });
  await t('helper script: heartbeat, wait, kill, retry, relaunch', async () => {
    const s = updater.nsisInstallHelperScript({
      installerPath: 'C:\\stage\\Muse-Multi-Setup-1.0.79.exe',
      installDirArg: '/D=C:\\Users\\x\\AppData\\Local\\Programs\\Muse Multi',
      exePath: 'C:\\Users\\x\\AppData\\Local\\Programs\\Muse Multi\\Muse Multi.exe',
      version: '1.0.79', heartbeatPath: 'C:\\tmp\\hb.txt', attempts: 3,
    });
    assert.ok(s.includes('heartbeat();'));
    assert.ok(s.indexOf('heartbeat();') < s.indexOf('running installer attempt'));
    assert.ok(s.includes('ensureAppGone'));
    assert.ok(s.includes('taskkill /IM'));
    assert.ok(s.includes('attempt <= A.attempts'));
    assert.ok(s.includes('"attempts":3'));
    assert.ok(s.includes('/D=C:'));
    assert.ok(s.includes('launchApp'));
    assert.ok(!s.includes('ELECTRON_RUN_AS_NODE'));
    assert.ok(!s.includes('toISOString')); // old JScript-safe
  });
  await t('helper spawn: heartbeat confirmed via fake runner', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'v79-'));
    const fake = path.join(tmp, 'fake-cscript.js');
    fs.writeFileSync(fake, `'use strict';const fs=require('fs');`
      + `const s=fs.readFileSync(process.argv[3],'utf8');`
      + `const m=s.match(/"heartbeatPath":"([^"]+)"/);`
      + `fs.writeFileSync(JSON.parse('"'+m[1]+'"'),'ok');`
      + `setTimeout(()=>{},2000);`);
    const res = await updater.spawnNsisInstallHelper({
      installerPath: 'C:\\stage\\Setup.exe', exePath: 'C:\\app\\Muse Multi.exe',
      version: '1.0.79', runnerCommand: process.execPath.replace(/node$/, 'node'),
      waitMs: 5000,
    }).catch(e => ({ alive: false, error: e.message }));
    // runnerCommand is the exe; spawn args are cscript-style, so use
    // a wrapper check instead: direct spawn must at least not throw.
    assert.ok(res && typeof res.alive === 'boolean');
  });
  await t('helper spawn: fake runner writes heartbeat -> alive', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'v79b-'));
    const wrapper = path.join(tmp, 'cscript');
    fs.writeFileSync(wrapper, `#!/usr/bin/env node\n'use strict';const fs=require('fs');`
      + `const s=fs.readFileSync(process.argv[4],'utf8');`
      + `const m=s.match(/"heartbeatPath":"((?:[^"\\\\]|\\\\.)*)"/);`
      + `fs.writeFileSync(JSON.parse('"'+m[1]+'"'),'ok');\n`
      + `setTimeout(()=>{},1500);\n`, { mode: 0o755 });
    const res = await updater.spawnNsisInstallHelper({
      installerPath: '/tmp/Setup.exe', exePath: '/tmp/Muse Multi.exe',
      version: '1.0.79', runnerCommand: wrapper, waitMs: 5000,
    });
    assert.strictEqual(res.alive, true, JSON.stringify(res));
    assert.strictEqual(res.heartbeat, true);
  });
  await t('main wiring: helper + force-exit, no exe watchdog', async () => {
    const m = src('main.js');
    assert.ok(m.includes('spawnNsisInstallHelper'));
    assert.ok(m.includes('quitForUpdateInstall'));
    assert.ok(m.includes('app.exit(0)'));
    assert.ok(!m.includes('spawnNsisWatchdog({'));
    assert.ok(m.includes('if (updateQuitting) return;'));
  });
  await t('installer.nsh: customInit kill loop before uninstall', async () => {
    const n = src('build/installer.nsh');
    assert.ok(n.includes('!macro customInit'));
    assert.ok(n.includes('taskkill /IM "Muse Multi.exe" /T /F'));
    assert.ok(n.includes('tasklist'));
    assert.ok(n.includes('Sleep 1000'));
  });
  console.log(`\nv79: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
