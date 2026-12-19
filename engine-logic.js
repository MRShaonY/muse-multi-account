// Muse Multi v1.0.77 — pure engine decisions (no Electron deps), so
// tier starvation / live-cap admission / All-Auto-Approve tier
// preservation / command dedupe scoping are unit-testable inertly.
// Live-cap numbers are coherent everywhere: shown 5 + hidden 2 = 7
// max live with the window open; tray total cap is 2.
'use strict';

const MAX_SHOWN_VIEWS = 5;
const MAX_HIDDEN_WAKE = 2;
const MAX_TRAY_LIVE = 2;
const MAX_LIVE_VIEWS = MAX_SHOWN_VIEWS + MAX_HIDDEN_WAKE; // 7 = shown5+hidden2
const MAX_SESSIONS = 50; // in-memory cap == persisted cap (companion)

// Active/low accounts overdue by more than `factor`x their interval.
// Input rows: {id, tier, lastSyncAt, intervalMs, hidden, live}.
// Returns rows (most overdue first) with overdueRatio attached.
// Auto tier is rotation-owned and never starves here; a never-synced
// account (lastSyncAt 0) is due but not "overdue >2x" until it has a
// real last-sync stamp older than 2x interval — except when the
// caller passes a boot stamp as lastSyncAt, which main.js does via
// tierLastSyncAt seeding on first scheduler tick.
function overdueTierAccounts(rows, now, factor) {
  const f = Number(factor) > 0 ? Number(factor) : 2;
  const t = Number(now) || Date.now();
  return (Array.isArray(rows) ? rows : [])
    .filter(r => r && (r.tier === 'active' || r.tier === 'low')
      && r.hidden && !r.live
      && Number(r.intervalMs) > 0 && Number(r.lastSyncAt) > 0
      && t - Number(r.lastSyncAt) > f * Number(r.intervalMs))
    .map(r => ({ ...r, overdueRatio: (t - Number(r.lastSyncAt)) / Number(r.intervalMs) }))
    .sort((a, b) => b.overdueRatio - a.overdueRatio || a.id - b.id);
}

// Measured rotation cycle from actual wake-start samples (ms epoch
// per account, latest last). Median of the per-account gaps between
// consecutive wakes; null until at least one full cycle was measured.
// Logs must use this, never the configured interval dressed as fact.
function measuredCycleMs(wakeStartsById) {
  const gaps = [];
  for (const starts of Object.values(wakeStartsById || {})) {
    if (!Array.isArray(starts)) continue;
    const sorted = starts.filter(x => Number(x) > 0).sort((a, b) => a - b);
    for (let i = 1; i < sorted.length; i++) {
      const gap = sorted[i] - sorted[i - 1];
      if (gap > 0) gaps.push(gap);
    }
  }
  if (!gaps.length) return null;
  gaps.sort((a, b) => a - b);
  return gaps[Math.floor(gaps.length / 2)];
}

// Single admission decision shared by ensureView/ensureViewLoaded.
// live = the ONE live-view count (views.size); cap = tray 2 or
// shown5+hidden2=7. Background work (rotation/tier/state) never
// exceeds the cap: it defers. Explicit work (shown tile, mirror
// lease/open/message, remote login, manual approve) may proceed
// over cap only after rotation yields; the caller logs over-cap
// with the reason. yieldRotation=true means: sleep a non-busy
// rotation view first to make room.
function admissionDecision({ live, cap, explicit } = {}) {
  const liveN = Math.max(0, Number(live) || 0);
  const capN = Math.max(1, Number(cap) || MAX_LIVE_VIEWS);
  if (liveN < capN) return { allowed: true, overCap: false, yieldRotation: false };
  if (explicit) return { allowed: true, overCap: true, yieldRotation: true };
  return { allowed: false, overCap: true, yieldRotation: false };
}
function isExplicitWakeReason(reason) {
  return /shown|mirror|remote|manual|approve|message|comment|thread|open|lease|retry|user/i
    .test(String(reason || ''));
}

// All Auto Approve tier preservation (v1.0.77): turning All ON must
// not destroy each account's tier, and turning it OFF must restore
// the tier from before All-ON (low stays low, active stays active)
// instead of conflating everyone to auto->active. prevTier is stored
// per account when All-ON first promotes it; a manual tier change
// while All is ON updates prevTier too (caller does that in setTier
// when allAutoApproveOn). Pure plan: rows {id,tier,alwaysAllow,
// prevTier} + value -> [{id,tier,alwaysAllow,prevTier,changed}].
function planAllAutoApprove(rows, value) {
  return (Array.isArray(rows) ? rows : []).map(r => {
    const tier = ['auto', 'active', 'low'].includes(r.tier) ? r.tier : 'active';
    const prevTier = ['auto', 'active', 'low'].includes(r.prevTier) ? r.prevTier : null;
    if (value) {
      // Remember the pre-All tier only the first time (re-ON while
      // already promoted must not overwrite low with auto).
      const keepPrev = prevTier || (tier !== 'auto' ? tier : null);
      return { id: r.id, tier: 'auto', alwaysAllow: true,
        prevTier: keepPrev, changed: tier !== 'auto' || !r.alwaysAllow };
    }
    const restored = prevTier && prevTier !== 'auto' ? prevTier
      : (tier === 'auto' ? 'active' : tier);
    return { id: r.id, tier: restored, alwaysAllow: false, prevTier: null,
      changed: tier !== restored || !!r.alwaysAllow };
  });
}

// Command dedupe scope: the same idempotency id from another
// session, or for another type/account, is a DIFFERENT command and
// must execute; only an exact session+type+account+id replay dedupes.
function commandDedupeKey(sessHash, type, accountId, id) {
  return [String(sessHash || ''), String(type || ''),
    String(accountId == null ? '' : accountId), String(id || '')].join('|');
}

// Cap a session map (hash -> {createdAt,expiresAt}) at MAX_SESSIONS,
// evicting expired first, then oldest. Returns evicted hashes.
function pruneSessions(sessions, now, cap) {
  const limit = Math.max(1, Number(cap) || MAX_SESSIONS);
  const t = Number(now) || Date.now();
  const evicted = [];
  for (const [h, s] of [...sessions]) {
    if (s && Number(s.expiresAt) > 0 && t > Number(s.expiresAt)) {
      sessions.delete(h); evicted.push(h);
    }
  }
  if (sessions.size > limit) {
    const oldestFirst = [...sessions.entries()]
      .sort((a, b) => (Number(a[1].createdAt) || 0) - (Number(b[1].createdAt) || 0));
    for (const [h] of oldestFirst) {
      if (sessions.size <= limit) break;
      sessions.delete(h); evicted.push(h);
    }
  }
  return evicted;
}

module.exports = {
  MAX_SHOWN_VIEWS, MAX_HIDDEN_WAKE, MAX_TRAY_LIVE, MAX_LIVE_VIEWS,
  MAX_SESSIONS, overdueTierAccounts, measuredCycleMs,
  admissionDecision, isExplicitWakeReason, planAllAutoApprove,
  commandDedupeKey, pruneSessions,
};
