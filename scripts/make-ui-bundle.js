// Build the restart-free UI bundle + manifest from renderer/.
// Usage: node scripts/make-ui-bundle.js [uiVersion] [minAppVersion] [outDir] [notes]
// Defaults: uiVersion = package.json version, minAppVersion = same,
// outDir = ~/workspace/your_files (or ./dist-ui if that does not exist).
// Produces ui-bundle-<uiVersion>.zip + ui-manifest.json — upload BOTH as
// assets on the GitHub release (see README "Instant UI updates").
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const ui = require('../ui-update');

const root = path.join(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const uiVersion = process.argv[2] || pkg.version;
const minAppVersion = process.argv[3] || pkg.version;
const notes = process.argv[5] || `UI bundle ${uiVersion}`;
let outDir = process.argv[4];
if (!outDir) {
  const yourFiles = path.join(os.homedir(), 'workspace', 'your_files');
  outDir = fs.existsSync(yourFiles) ? yourFiles : path.join(root, 'dist-ui');
}
if (!ui.parseSemver(uiVersion) || !ui.parseSemver(minAppVersion)) {
  console.error('uiVersion and minAppVersion must be semver X.Y.Z');
  process.exit(1);
}
const rendererDir = path.join(root, 'renderer');
const files = [];
for (const name of fs.readdirSync(rendererDir).sort()) {
  const full = path.join(rendererDir, name);
  if (!fs.statSync(full).isFile()) continue;
  if (!ui.ALLOWED_EXT.has(path.extname(name).toLowerCase())) {
    console.error(`renderer file type not allowed in UI bundle: ${name}`);
    process.exit(1);
  }
  files.push({ name, data: fs.readFileSync(full) });
}
for (const req of ui.REQUIRED_FILES) {
  if (!files.some(f => f.name === req)) { console.error(`renderer is missing ${req}`); process.exit(1); }
}
const zip = ui.makeZip(files);
// v1.0.77 per-file hashes, verified at stage/startup/rollback.
const fileHashes = {};
for (const f of files) fileHashes[f.name] = ui.sha256Hex(f.data);
const manifest = {
  uiVersion, minAppVersion, sha256: ui.sha256Hex(zip), size: zip.length, notes,
  files: fileHashes,
};
fs.mkdirSync(outDir, { recursive: true });
const zipPath = path.join(outDir, ui.bundleAssetName(uiVersion));
const manifestPath = path.join(outDir, ui.MANIFEST_NAME);
fs.writeFileSync(zipPath, zip);
fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
console.log(JSON.stringify({ zipPath, manifestPath, ...manifest, files: files.map(f => f.name) }, null, 2));
