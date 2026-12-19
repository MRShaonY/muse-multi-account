'use strict';
// v1.0.80 update-loop regression suite.
// Live owner report 2026-12-19 23:05 Dhaka: still on v1.0.77; every
// update downloads, app closes, SAME version reopens and password is
// asked every time. Root causes: NSIS old-version uninstall fails on
// his laptop, and the resume token was deleted on the failed reopen.
// Fixes: zip-first update (bypasses NSIS uninstall), installer asset
// renamed so v1.0.77's constructed Setup-<v>.exe URL 404s into its
// zip fallback, resume token kept while target still newer + 60min
// expiry, update-landed auto-entry without password. Inert fixtures.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const updater = require('../updater');
const authEntry = require('../auth-entry');
let pass = 0, fail = 0;
async function t(n, f) { try { await f(); pass++; console.log('ok', n); } catch (e) { fail++; console.log('FAIL', n, e.message); } }
const src = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const rec = { id: 'owner', salt: 's', hash: 'h' };

(async () => {
  await t('version 1.0.80 + android 1080', async () => {
    assert.strictEqual(require('../package.json').version, '1.0.80');
    assert.ok(src('package.json').includes('Muse Multi v1.0.80'));
    assert.ok(src('android/app/build.gradle').includes('versionCode 1080'));
    assert.ok(src('android/app/build.gradle').includes("versionName '1.0.80'"));
  });
  await t('assetUrls: zip is Setup zip, exe renamed Installer (v77 NSIS name 404s)', async () => {
    const u = updater.assetUrls('1.0.80');
    assert.strictEqual(u.zipAsset.name, 'Muse-Multi-Setup-1.0.80.zip');
    assert.strictEqual(u.exeAsset.name, 'Muse-Multi-Installer-1.0.80.exe');
    assert.ok(!u.exeAsset.url.includes('Muse-Multi-Setup-1.0.80.exe'));
    assert.ok(u.zipAsset.url.endsWith('/v1.0.80/Muse-Multi-Setup-1.0.80.zip'));
  });
  await t('pickExeAsset prefers Installer name, legacy Setup still accepted', async () => {
    const rel = { tag_name: 'v1.0.80', assets: [
      { name: 'Muse-Multi-Setup-1.0.80.exe' },
      { name: 'Muse-Multi-Installer-1.0.80.exe' },
      { name: 'Muse-Multi-Setup-1.0.80.zip' },
    ] };
    assert.strictEqual(updater.pickExeAsset(rel).name, 'Muse-Multi-Installer-1.0.80.exe');
    assert.strictEqual(updater.pickAsset(rel).name, 'Muse-Multi-Setup-1.0.80.zip');
  });
  await t('main: zip-first in background download and install-now', async () => {
    const m = src('main.js');
    assert.ok(m.includes('v1.0.80: ZIP FIRST, NSIS only as fallback'));
    const bg = m.slice(m.indexOf('async function downloadUpdateInBackground'));
    assert.ok(bg.indexOf('downloadZipAsset(version, zipAsset') < bg.indexOf('downloadInstallerAsset(version, exeAsset'));
    const inst = m.slice(m.indexOf('// Not staged (auto-download off'));
    assert.ok(inst.indexOf('downloadZipAsset(version, zipAsset') < inst.indexOf('downloadInstallerAsset(version, exeAsset'));
  });
  await t('resume token: 60min expiry, kept while target newer', async () => {
    const m = src('main.js');
    assert.ok(m.includes('expiresAt: Date.now() + 60 * 60 * 1000'));
    assert.ok(m.includes('resume token for v${meta.targetVersion} kept'));
    assert.ok(m.includes('one-time: consumed only on the landed version'));
  });
  await t('decideUpdateEntry: update landed enters, same version asks, fresh gated', async () => {
    assert.strictEqual(authEntry.decideUpdateEntry({
      loginRecord: rec, lastSeenVersion: '1.0.77', currentVersion: '1.0.80' }).enter, true);
    assert.strictEqual(authEntry.decideUpdateEntry({
      loginRecord: rec, lastSeenVersion: '1.0.80', currentVersion: '1.0.80' }).enter, false);
    assert.strictEqual(authEntry.decideUpdateEntry({
      loginRecord: rec, lastSeenVersion: '1.0.80', currentVersion: '1.0.79' }).enter, false);
    assert.strictEqual(authEntry.decideUpdateEntry({
      loginRecord: null, lastSeenVersion: '1.0.77', currentVersion: '1.0.80' }).enter, false);
    assert.strictEqual(authEntry.decideUpdateEntry({
      loggedIn: true, loginRecord: rec, lastSeenVersion: '1.0.77', currentVersion: '1.0.80' }).enter, false);
    assert.strictEqual(authEntry.decideUpdateEntry({
      loginRecord: rec, lastSeenVersion: null, currentVersion: '1.0.80', justInstalled: true }).enter, true);
    assert.strictEqual(authEntry.decideUpdateEntry({
      loginRecord: rec, lastSeenVersion: null, currentVersion: '1.0.80', justInstalled: false }).enter, false);
  });
  await t('main wiring: update-landed auto-entry after resume check', async () => {
    const m = src('main.js');
    assert.ok(m.includes('authEntry.decideUpdateEntry({'));
    assert.ok(m.includes("enterWithExistingLocalLogin('update landed')"));
    assert.ok(m.indexOf('consumeResumeToken()') < m.indexOf('decideUpdateEntry'));
  });
  console.log(`\nv80: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
