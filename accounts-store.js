// Muse Multi v1.0.56 — account list persistence.
// Accounts (id, name/autoName, color, group, partition) live in Electron
// userData, NOT in the app folder/asar: every update/install overwrites
// the app folder, which wiped detected/manual names back to Muse 1..N
// (owner screenshot v1.0.55). The bundled accounts.json is only a seed:
// first run migrates it into userData; later runs merge any non-generic
// bundled names into generic userData entries. Partitions are carried
// exactly (persist:muse-<id> forever — renaming logs the account out).
'use strict';
const fs = require('fs');
const path = require('path');

const PALETTE = ['#7c5cff', '#0ea5e9', '#22c55e', '#f59e0b', '#ef4444', '#ec4899', '#14b8a6', '#f97316', '#a855f7', '#64748b'];
const MAX_ACCOUNTS = 100;
// v1.0.76: only #rrggbb colors ever persist/render (CSS-injection guard);
// anything else falls back to the palette color for that id.
function safeColor(color, id) {
  return /^#[0-9a-fA-F]{6}$/.test(String(color || ''))
    ? String(color).toLowerCase() : PALETTE[((Number(id) || 1) - 1) % PALETTE.length];
}

function isGenericName(name, id) {
  return !name || String(name).trim() === `Muse ${id}`;
}
function displayNameOf(a) {
  if (!a) return '';
  if (a.nameSource === 'manual' && !isGenericName(a.name, a.id)) return a.name;
  return a.autoName || a.name || `Muse ${a.id}`;
}
function hasRealName(a) {
  return !!a && (!isGenericName(a.name, a.id) || !!a.autoName);
}
function normalizeAccounts(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  return list
    .filter(a => a && Number.isInteger(a.id) && a.id > 0 && !seen.has(a.id) && seen.add(a.id))
    .slice(0, MAX_ACCOUNTS)
    .map(a => ({
      id: a.id,
      name: a.name || `Muse ${a.id}`,
      // v1.0.76: partition is FORCED — a stored/foreign partition value
      // must never point an account at another account's login.
      partition: `persist:muse-${a.id}`,
      color: safeColor(a.color, a.id),
      group: a.group || 'Main',
      needsAllow: false,
      needsLogin: !!a.needsLogin,
      autoName: typeof a.autoName === 'string' && a.autoName ? a.autoName : null,
      nameSource: a.nameSource === 'manual' || a.nameSource === 'auto'
        ? a.nameSource
        : (a.name && a.name !== `Muse ${a.id}` ? 'manual' : (a.autoName ? 'auto' : null)),
    }))
    .sort((x, y) => x.id - y.id);
}
function readAccountsFile(file) {
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    const list = Array.isArray(raw) ? raw : raw.accounts;
    const accounts = normalizeAccounts(list);
    return accounts.length ? accounts : null;
  } catch { return null; }
}
// Merge non-generic names from `secondary` into `primary` entries that
// are still generic. Never overwrites a real primary name, never adds
// or removes accounts (a deleted account must not resurrect).
function mergeNonGenericNames(primary, secondary) {
  const byId = new Map((secondary || []).map(a => [a.id, a]));
  let merged = 0;
  const out = (primary || []).map(a => {
    const s = byId.get(a.id);
    if (!s || hasRealName(a) || !hasRealName(s)) return a;
    merged += 1;
    return {
      ...a,
      name: isGenericName(s.name, s.id) ? a.name : s.name,
      autoName: s.autoName || a.autoName || null,
      nameSource: s.nameSource || (s.autoName ? 'auto' : 'manual'),
    };
  });
  return { accounts: out, merged };
}
// Profile-sync merge: remote list wins for shape/order, but a remote
// generic/null name never erases a local auto/manual name, and local
// accounts missing from an older remote profile are kept (not dropped).
function mergeProfileAccounts(local, remote) {
  const localById = new Map((local || []).map(a => [a.id, a]));
  const out = [];
  const seen = new Set();
  for (const r of normalizeAccounts(remote || [])) {
    seen.add(r.id);
    const l = localById.get(r.id);
    if (l && hasRealName(l) && !hasRealName(r)) {
      out.push({
        ...r,
        name: isGenericName(l.name, l.id) ? r.name : l.name,
        autoName: l.autoName || null,
        nameSource: l.nameSource || (l.autoName ? 'auto' : 'manual'),
        needsLogin: !!l.needsLogin,
      });
    } else {
      out.push({ ...r, needsLogin: !!(l && l.needsLogin) });
    }
  }
  for (const l of normalizeAccounts(local || [])) {
    if (!seen.has(l.id)) out.push(l);
  }
  return out.slice(0, MAX_ACCOUNTS).sort((x, y) => x.id - y.id);
}
function saveAccountsTo(file, accounts) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const data = JSON.stringify({
    accounts: (accounts || []).map(a => ({
      autoName: a.autoName || null, color: safeColor(a.color, a.id), group: a.group, id: a.id,
      name: a.name, nameSource: a.nameSource || null, partition: `persist:muse-${a.id}`,
      // v1.0.76: needsLogin persists — a restart must not forget which
      // accounts still need their Muse login (Login here surface).
      needsLogin: !!a.needsLogin,
    })),
    note: 'Names, groups and colors only. Stored in Electron userData so updates never wipe names. No passwords, no cookies, no tokens. Partitions stay persist:muse-<id>.',
  }, null, 2);
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, file);
}
// Load from userData; migrate the bundled seed on first run and merge
// non-generic seed names into generic userData entries. Persists the
// migrated/merged result back to userData at once.
function loadAccounts({ userDataFile, bundledFile, defaults }) {
  const bundled = bundledFile ? readAccountsFile(bundledFile) : null;
  const stored = userDataFile ? readAccountsFile(userDataFile) : null;
  if (stored) {
    const { accounts, merged } = mergeNonGenericNames(stored, bundled || []);
    if (merged && userDataFile) {
      try { saveAccountsTo(userDataFile, accounts); } catch {}
    }
    return { accounts, migrated: false, merged };
  }
  const seed = bundled && bundled.length ? bundled : normalizeAccounts(defaults || []);
  if (userDataFile && seed.length) {
    try { saveAccountsTo(userDataFile, seed); } catch {}
  }
  return { accounts: seed, migrated: true, merged: 0 };
}

module.exports = {
  PALETTE, MAX_ACCOUNTS, safeColor, isGenericName, displayNameOf, hasRealName,
  normalizeAccounts, readAccountsFile, mergeNonGenericNames,
  mergeProfileAccounts, saveAccountsTo, loadAccounts,
};
