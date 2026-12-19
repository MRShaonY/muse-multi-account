// Muse Multi v1.0.22 — restart-free UI updates (remote UI bundle).
//
// User requirement (2026-12-14): minor updates (UI/layout/buttons/text/
// small features) must appear inside the app WITHOUT restart or
// reinstall, like server-driven apps. Engine/main-process changes still
// use the existing force update (silent NSIS, restart, no login).
//
// How it works: the renderer files (index.html, renderer.js, styles.css,
// images/fonts) ship as ui-bundle-<uiVersion>.zip + ui-manifest.json
// {uiVersion, minAppVersion, sha256, size, notes} as assets on the SAME
// GitHub repo release. The app reads the latest release tag via the
// github.com redirect route (no api.github.com rate limit), downloads
// the manifest asset from that tag, and if uiVersion is newer than the
// running UI and minAppVersion <= app version, downloads the bundle,
// verifies size + SHA-256 exactly, extracts it safely (whitelist +
// traversal guard + caps) into userData/ui-bundle/<uiVersion>/, then
// hot-swaps by reloading ONLY the shell renderer. Muse tiles are
// separate WebContentsViews and never reload. Previous bundle is kept
// for rollback; a shell that fails to load/ack rolls back.
//
// UI-only update publishing: upload the new ui-bundle zip + manifest as
// assets on the CURRENT latest release (release assets are mutable; no
// new tag), so the engine updater still sees its own version as latest
// and does not force a restart. A normal engine release carries a fresh
// bundle matching its renderer, so the first UI check is a no-op.
//
// Safety: bundle/manifest URLs are constructed by the app from the
// fixed repo + tag + fixed asset names — never taken from the manifest.
// Only renderer files are remote; preload/main never are. CSP unchanged.
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const crypto = require('crypto');
const zlib = require('zlib');

const UI_OWNER = 'MRShaonY';
const UI_REPO = 'muse-multi-account';
const MANIFEST_NAME = 'ui-manifest.json';
const ALLOWED_EXT = new Set(['.html', '.js', '.css', '.png', '.svg', '.woff2']);
const MAX_BUNDLE_BYTES = 5 * 1024 * 1024;
const MAX_ENTRIES = 50;
const MAX_ENTRY_BYTES = 2 * 1024 * 1024;
const MAX_TOTAL_BYTES = 5 * 1024 * 1024;
const REQUIRED_FILES = ['index.html', 'renderer.js', 'styles.css'];
// Test hook (VM mock server); unset in normal use. When set, the
// manifest is fetched from exactly this URL and the bundle asset from
// the same directory. v1.0.77: IGNORED in packaged builds (env must
// never redirect the UI bundle source on the owner's PC).
function isPackagedBuild() {
  if (String(__dirname).includes('app.asar')) return true;
  return !!(process.versions && process.versions.electron && !process.defaultApp);
}
const PACKAGED_BUILD = isPackagedBuild();
const MANIFEST_URL_OVERRIDE = PACKAGED_BUILD
  ? null : (process.env.MUSE_MULTI_UI_MANIFEST_URL || null);
// v1.0.77 HTTPS + expected-host redirects (packaged); loopback http
// only for the unpackaged VM mock server.
const UI_HOSTS = new Set(['github.com',
  'release-assets.githubusercontent.com', 'objects.githubusercontent.com']);
function validateUiUrl(url, packaged) {
  let u;
  try { u = new URL(String(url)); } catch { return false; }
  const isPackaged = packaged == null ? PACKAGED_BUILD : !!packaged;
  if (!isPackaged) {
    if (u.protocol === 'https:') return UI_HOSTS.has(u.hostname);
    return u.protocol === 'http:'
      && ['127.0.0.1', 'localhost', '::1'].includes(u.hostname);
  }
  return u.protocol === 'https:' && UI_HOSTS.has(u.hostname);
}

function parseSemver(v) {
  const m = String(v || '').trim().replace(/^v/i, '').match(/^(\d+)\.(\d+)\.(\d+)$/);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}
function compareSemver(a, b) {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) return null;
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i] > pb[i] ? 1 : -1;
  }
  return 0;
}
function isNewer(remote, local) { return compareSemver(remote, local) === 1; }
function bundleAssetName(uiVersion) { return `ui-bundle-${uiVersion}.zip`; }

// Fixed-pattern asset URLs for a release tag. The manifest can never
// redirect the app elsewhere: only uiVersion (strict semver) varies.
function assetUrlsForTag(tagVersion) {
  const base = `https://github.com/${UI_OWNER}/${UI_REPO}/releases/download/v${tagVersion}`;
  return { manifestUrl: `${base}/${MANIFEST_NAME}`, downloadBase: base };
}
function isOwnRepoAssetUrl(url) {
  return typeof url === 'string'
    && new RegExp(`^https://github\\.com/${UI_OWNER}/${UI_REPO}/releases/download/v\\d+\\.\\d+\\.\\d+/(ui-manifest\\.json|ui-bundle-\\d+\\.\\d+\\.\\d+\\.zip)$`).test(url);
}

function parseManifest(text) {
  let m;
  try { m = JSON.parse(String(text || '')); } catch { throw new Error('ui-manifest.json is not valid JSON'); }
  if (!m || typeof m !== 'object') throw new Error('ui-manifest.json is not an object');
  if (!parseSemver(m.uiVersion)) throw new Error('ui-manifest.json has no valid uiVersion');
  if (!parseSemver(m.minAppVersion)) throw new Error('ui-manifest.json has no valid minAppVersion');
  if (typeof m.sha256 !== 'string' || !/^[0-9a-f]{64}$/i.test(m.sha256)) throw new Error('ui-manifest.json has no valid sha256');
  if (!Number.isInteger(m.size) || m.size <= 0 || m.size > MAX_BUNDLE_BYTES) throw new Error('ui-manifest.json size missing or over cap');
  // v1.0.77 per-file hashes: manifest.files = {name: sha256}. Old
  // manifests without files stay valid (back-compat); when present
  // every entry must be a whitelisted renderer file + real hash.
  let files = null;
  if (m.files != null) {
    if (typeof m.files !== 'object' || Array.isArray(m.files)) {
      throw new Error('ui-manifest.json files is not an object');
    }
    files = {};
    for (const [name, hash] of Object.entries(m.files)) {
      if (!validateEntryName(name) || name.includes('/')) {
        throw new Error(`ui-manifest.json file entry rejected: ${name}`);
      }
      if (typeof hash !== 'string' || !/^[0-9a-f]{64}$/i.test(hash)) {
        throw new Error(`ui-manifest.json file hash invalid: ${name}`);
      }
      files[name] = hash.toLowerCase();
    }
    for (const req of REQUIRED_FILES) {
      if (!files[req]) throw new Error(`ui-manifest.json files missing ${req}`);
    }
  }
  return {
    uiVersion: String(m.uiVersion).replace(/^v/i, ''),
    minAppVersion: String(m.minAppVersion).replace(/^v/i, ''),
    sha256: m.sha256.toLowerCase(),
    size: m.size,
    notes: typeof m.notes === 'string' ? m.notes.slice(0, 200) : '',
    ...(files ? { files } : {}),
  };
}

function httpGet(url, redirectsLeft) {
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(url); } catch (e) { reject(e); return; }
    if (!validateUiUrl(u.href)) {
      reject(new Error(`UI update URL refused (not HTTPS/expected host): ${u.protocol}//${u.hostname}`));
      return;
    }
    const lib = u.protocol === 'http:' ? http : https;
    const req = lib.get(u, { headers: { 'User-Agent': 'Muse-Multi-UI-Updater' } }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && redirectsLeft > 0) {
        res.resume();
        resolve(httpGet(new URL(res.headers.location, u).href, redirectsLeft - 1));
        return;
      }
      resolve(res);
    });
    req.on('error', reject);
    req.setTimeout(30000, () => req.destroy(new Error('request timed out')));
  });
}
async function fetchBuffer(url, maxBytes) {
  const res = await httpGet(url, 5);
  if (res.statusCode !== 200) {
    res.resume();
    throw new Error(`HTTP ${res.statusCode} for ${path.posix.basename(new URL(url).pathname)}`);
  }
  const chunks = [];
  let total = 0;
  for await (const c of res) {
    total += c.length;
    if (total > maxBytes) { res.destroy(); throw new Error(`download over ${maxBytes} byte cap`); }
    chunks.push(c);
  }
  return Buffer.concat(chunks);
}

// Latest release tag via the redirect route (same as updater.js):
// github.com/…/releases/latest answers 302 to …/releases/tag/vX.Y.Z.
// No api.github.com, so no 60/hour-per-IP rate limit.
async function latestReleaseTag(latestUrl) {
  const url = latestUrl || `https://github.com/${UI_OWNER}/${UI_REPO}/releases/latest`;
  const res = await httpGet(url, 0);
  res.resume();
  const location = res.headers.location || '';
  const m = String(location).match(/\/releases\/tag\/v?(\d+\.\d+\.\d+)/);
  if (![301, 302, 303, 307, 308].includes(res.statusCode) || !m) {
    throw new Error(`latest release redirect gave HTTP ${res.statusCode}`);
  }
  return m[1];
}

// ------------------------------------------------------------ zip safety
// Minimal ZIP reader (stored + deflate) so extraction needs no external
// tool and every entry passes the whitelist/traversal/size guards
// BEFORE anything is written.
function readZipEntries(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 22) throw new Error('bundle is not a zip');
  // End of central directory: scan back for signature 0x06054b50.
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65536); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('bundle zip has no central directory');
  const count = buf.readUInt16LE(eocd + 10);
  let off = buf.readUInt32LE(eocd + 16);
  if (count > MAX_ENTRIES) throw new Error(`bundle has too many files (${count})`);
  const entries = [];
  for (let n = 0; n < count; n++) {
    if (off + 46 > buf.length || buf.readUInt32LE(off) !== 0x02014b50) throw new Error('bundle zip central directory is corrupt');
    const method = buf.readUInt16LE(off + 10);
    const compSize = buf.readUInt32LE(off + 20);
    const size = buf.readUInt32LE(off + 24);
    const nameLen = buf.readUInt16LE(off + 28);
    const extraLen = buf.readUInt16LE(off + 30);
    const commentLen = buf.readUInt16LE(off + 32);
    const localOff = buf.readUInt32LE(off + 42);
    const name = buf.toString('utf8', off + 46, off + 46 + nameLen);
    entries.push({ name, method, compSize, size, localOff });
    off += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}
function validateEntryName(name) {
  const n = String(name || '');
  if (!n || n.endsWith('/')) return null; // directory entry: skip
  if (n.includes('\\') || n.startsWith('/') || /^[a-zA-Z]:/.test(n)) throw new Error(`bundle entry path rejected: ${n}`);
  const parts = n.split('/');
  if (parts.some(p => p === '..' || p === '.' || p === '')) throw new Error(`bundle entry path rejected: ${n}`);
  if (!ALLOWED_EXT.has(path.posix.extname(n).toLowerCase())) throw new Error(`bundle entry type not allowed: ${n}`);
  return n;
}
function extractBundleZip(buf, destDir) {
  const entries = readZipEntries(buf);
  let total = 0;
  const files = [];
  // Validate everything before writing anything.
  for (const e of entries) {
    const name = validateEntryName(e.name);
    if (!name) continue;
    if (e.size > MAX_ENTRY_BYTES) throw new Error(`bundle entry too large: ${name}`);
    total += e.size;
    if (total > MAX_TOTAL_BYTES) throw new Error('bundle extracted size over cap');
    files.push({ ...e, name });
  }
  for (const req of REQUIRED_FILES) {
    if (!files.some(f => f.name === req)) throw new Error(`bundle is missing ${req}`);
  }
  fs.mkdirSync(destDir, { recursive: true });
  for (const f of files) {
    const lo = f.localOff;
    if (lo + 30 > buf.length || buf.readUInt32LE(lo) !== 0x04034b50) throw new Error(`bundle zip local header corrupt: ${f.name}`);
    const nameLen = buf.readUInt16LE(lo + 26);
    const extraLen = buf.readUInt16LE(lo + 28);
    const dataStart = lo + 30 + nameLen + extraLen;
    const comp = buf.subarray(dataStart, dataStart + f.compSize);
    let data;
    if (f.method === 0) data = Buffer.from(comp);
    else if (f.method === 8) data = zlib.inflateRawSync(comp, { maxOutputLength: MAX_ENTRY_BYTES + 1 });
    else throw new Error(`bundle entry compression not supported: ${f.name}`);
    if (data.length !== f.size) throw new Error(`bundle entry size mismatch: ${f.name}`);
    const dest = path.join(destDir, ...f.name.split('/'));
    if (!dest.startsWith(path.resolve(destDir) + path.sep)) throw new Error(`bundle entry escapes destination: ${f.name}`);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, data);
  }
  return files.map(f => f.name);
}

// ------------------------------------------------------------- zip write
// Used by scripts/make-ui-bundle.js. Deflate + CRC32, fixed timestamps
// so the same renderer always produces the same bundle bytes/hash.
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function makeZip(files) { // files: [{name, data:Buffer}]
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const f of files) {
    const nameBuf = Buffer.from(f.name, 'utf8');
    const comp = zlib.deflateRawSync(f.data, { level: 9 });
    const crc = crc32(f.data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // UTF-8 names
    local.writeUInt16LE(8, 8); // deflate
    local.writeUInt16LE(0, 10); // time
    local.writeUInt16LE(0x21, 12); // date 1980-01-01
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(comp.length, 18);
    local.writeUInt32LE(f.data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    locals.push(local, nameBuf, comp);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0x21, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(comp.length, 20);
    central.writeUInt32LE(f.data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBuf);
    offset += local.length + nameBuf.length + comp.length;
  }
  const centralSize = centrals.reduce((s, b) => s + b.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, ...centrals, eocd]);
}

// ------------------------------------------------------- bundle storage
function bundleRoot(userData) { return path.join(userData, 'ui-bundle'); }
function stagingRoot(userData) { return path.join(userData, 'ui-bundle-staging'); }
function activePointerPath(userData) { return path.join(bundleRoot(userData), 'active.json'); }
function readActive(userData) {
  try {
    const p = JSON.parse(fs.readFileSync(activePointerPath(userData), 'utf8'));
    if (p && parseSemver(p.uiVersion)) return p;
  } catch { /* none */ }
  return null;
}
function writeActive(userData, pointer) {
  fs.mkdirSync(bundleRoot(userData), { recursive: true });
  const tmp = activePointerPath(userData) + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(pointer, null, 2));
  try { const fd = fs.openSync(tmp, 'r+'); fs.fsyncSync(fd); fs.closeSync(fd); } catch {}
  fs.renameSync(tmp, activePointerPath(userData));
}
function bundleDir(userData, uiVersion) { return path.join(bundleRoot(userData), uiVersion); }
// A cached bundle is usable only if complete and compatible.
function validateBundleDir(dir, uiVersion, appVersion) {
  try {
    const manifest = parseManifest(fs.readFileSync(path.join(dir, MANIFEST_NAME), 'utf8'));
    if (manifest.uiVersion !== uiVersion) return null;
    if (compareSemver(manifest.minAppVersion, appVersion) === 1) return null;
    for (const req of REQUIRED_FILES) {
      const st = fs.statSync(path.join(dir, req));
      if (!st.isFile() || st.size === 0 || st.size > MAX_ENTRY_BYTES) return null;
    }
    // v1.0.77 per-file hash verification at stage/startup/rollback
    // (validateBundleDir is the single gate for all three). Old
    // manifests without files pass on the checks above (back-compat).
    if (manifest.files) {
      for (const [name, hash] of Object.entries(manifest.files)) {
        const data = fs.readFileSync(path.join(dir, name));
        if (data.length > MAX_ENTRY_BYTES || sha256Hex(data) !== hash) return null;
      }
    }
    return manifest;
  } catch { return null; }
}
function sha256Hex(buf) { return crypto.createHash('sha256').update(buf).digest('hex'); }
// v1.0.77 rename-aside fallback: a locked staging/dest folder (AV,
// shell still reading the active bundle) must not kill staging with
// ENOTEMPTY/EPERM. Remove robustly; if it survives, rename it aside
// so the target path is free, best-effort delete the aside copy.
function removeTreeAside(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); } catch {}
  if (!fs.existsSync(dir)) return true;
  const aside = `${dir}.stale-${Date.now()}`;
  try {
    fs.renameSync(dir, aside);
    try { fs.rmSync(aside, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); } catch {}
    return !fs.existsSync(dir);
  } catch { return false; }
}

// Check the manifest; download + verify + stage a newer bundle.
// Returns {status:'up-to-date'|'incompatible'|'staged', manifest?, dir?}
// Throws on network/hash/corrupt errors (caller logs + keeps current UI).
async function checkAndStage({ userData, appVersion, currentUiVersion, latestUrl }) {
  let manifestUrl;
  let downloadBase;
  if (MANIFEST_URL_OVERRIDE) {
    manifestUrl = MANIFEST_URL_OVERRIDE;
    downloadBase = manifestUrl.replace(/\/[^/]*$/, '');
  } else {
    const tag = await latestReleaseTag(latestUrl);
    ({ manifestUrl, downloadBase } = assetUrlsForTag(tag));
    if (!isOwnRepoAssetUrl(manifestUrl)) throw new Error('manifest URL pattern rejected');
  }
  const manifestBuf = await fetchBuffer(manifestUrl, 64 * 1024);
  const manifest = parseManifest(manifestBuf.toString('utf8'));
  if (!isNewer(manifest.uiVersion, currentUiVersion)) {
    return { status: 'up-to-date', manifest };
  }
  if (compareSemver(manifest.minAppVersion, appVersion) === 1) {
    return { status: 'incompatible', manifest };
  }
  const bundleUrl = `${downloadBase}/${bundleAssetName(manifest.uiVersion)}`;
  if (!MANIFEST_URL_OVERRIDE && !isOwnRepoAssetUrl(bundleUrl)) throw new Error('bundle URL pattern rejected');
  const zipBuf = await fetchBuffer(bundleUrl, MAX_BUNDLE_BYTES);
  if (zipBuf.length !== manifest.size) {
    throw new Error(`bundle size mismatch (${zipBuf.length} of ${manifest.size} bytes)`);
  }
  if (sha256Hex(zipBuf) !== manifest.sha256) {
    throw new Error('bundle SHA-256 mismatch — discarded');
  }
  const stageDir = path.join(stagingRoot(userData), manifest.uiVersion);
  if (!removeTreeAside(stageDir)) throw new Error('UI staging folder is locked — will retry');
  extractBundleZip(zipBuf, stageDir);
  fs.writeFileSync(path.join(stageDir, MANIFEST_NAME), JSON.stringify(manifest, null, 2));
  if (!validateBundleDir(stageDir, manifest.uiVersion, appVersion)) {
    removeTreeAside(stageDir);
    throw new Error('staged bundle failed validation (incl. per-file hashes)');
  }
  const destDir = bundleDir(userData, manifest.uiVersion);
  if (!removeTreeAside(destDir)) throw new Error('UI bundle folder is locked — will retry');
  fs.mkdirSync(bundleRoot(userData), { recursive: true });
  try {
    fs.renameSync(stageDir, destDir);
  } catch {
    // Cross-device/locked rename: copy then remove staging aside.
    fs.cpSync(stageDir, destDir, { recursive: true });
    removeTreeAside(stageDir);
  }
  if (!validateBundleDir(destDir, manifest.uiVersion, appVersion)) {
    removeTreeAside(destDir);
    throw new Error('staged bundle failed validation after move');
  }
  return { status: 'staged', manifest, dir: destDir };
}

module.exports = {
  ALLOWED_EXT, MANIFEST_NAME, MAX_BUNDLE_BYTES, PACKAGED_BUILD, REQUIRED_FILES,
  isPackagedBuild, removeTreeAside, validateUiUrl,
  assetUrlsForTag, bundleAssetName, bundleDir, bundleRoot, checkAndStage,
  compareSemver, extractBundleZip, isNewer, isOwnRepoAssetUrl,
  latestReleaseTag, makeZip, parseManifest, parseSemver, readActive,
  readZipEntries, sha256Hex, stagingRoot, validateBundleDir, writeActive,
};
