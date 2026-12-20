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


// ---------------------------------------------------------------- v1.0.85
// Owner 2026-12-20: staggered SLOW startup. The app opens loading
// NOTHING (shell only, every account sleeping), then accounts connect
// slowly ONE BY ONE — no force at start, stable for 100 saved
// accounts, no hang / white screen / Not Responding pile-up. Pure
// plan + next-action decisions so the ramp is unit-testable inertly.
const STARTUP_QUIET_MS = 10000; // v1.0.86 nothing loads first 10s (v85 hung)
const STARTUP_GAP_MS = 15000; // v1.0.86 one shown tile every 15s
const STARTUP_MAX_LOADING = 1; // never two startup loads at once
const STARTUP_LOAD_STUCK_MS = 45000; // a stuck load must not block the queue forever
const STARTUP_SOFT_MS = 300000; // v1.0.86 hidden wakes 1-at-a-time for 5 min

// Ordered startup plan for the shown tiles: first after the quiet
// period, each next one gap later. Deduped, capped at shown max.
// Hidden accounts are NOT in the plan: OFF accounts never load, ON
// accounts join the approval-agent rotation only after the ramp.
function startupPlan(shownIds, opts) {
  const o = opts || {};
  const quiet = Math.max(0, Number(o.quietMs) >= 0 ? Number(o.quietMs) : STARTUP_QUIET_MS);
  const gap = Math.max(1000, Number(o.gapMs) > 0 ? Number(o.gapMs) : STARTUP_GAP_MS);
  const seen = new Set();
  const ids = (Array.isArray(shownIds) ? shownIds : [])
    .filter(id => id != null && !seen.has(id) && seen.add(id))
    .slice(0, MAX_SHOWN_VIEWS);
  return ids.map((id, i) => ({ id, delayMs: quiet + i * gap }));
}

// One ramp tick decision. Loads the next queued tile only when its
// time has come AND no other startup tile is still loading (one by
// one); a load stuck past stuckMs stops blocking so the queue always
// drains and the ramp always finishes.
function startupNextAction(input) {
  const o = input || {};
  const queue = Array.isArray(o.queue) ? o.queue : [];
  if (!queue.length) return { action: 'done', reason: 'queue-empty' };
  const now = Number(o.now) || Date.now();
  if (now < (Number(o.nextAt) || 0)) return { action: 'wait', reason: 'quiet-or-gap' };
  const loading = Math.max(0, Number(o.loadingCount) || 0);
  const stuckMs = Number(o.stuckMs) > 0 ? Number(o.stuckMs) : STARTUP_LOAD_STUCK_MS;
  const lastStart = Number(o.lastLoadStartedAt) || 0;
  if (loading >= STARTUP_MAX_LOADING && lastStart && now - lastStart < stuckMs) {
    return { action: 'wait', reason: 'previous-still-loading' };
  }
  return { action: 'load', id: queue[0],
    reason: loading >= STARTUP_MAX_LOADING ? 'previous-stuck' : 'one-by-one' };
}

// Built-in FREE approval agent (owner 2026-12-20): inside the
// software itself, no external AI and no cost. It continuously
// watches every account, finds approval cards itself (direct
// in-page detection + Activity/side-chat sweep + hidden rotation
// wake) and approves them — Always-Allow-ON accounts ONLY. An OFF
// account is never checked, woken or clicked, even if it is flagged
// needsAllow. Pure plan: rows {id, alwaysAllow, live, loaded, busy,
// countdown, needsAllow, hidden, dueAt}; opts {now, paused,
// sweepEnabled, maxConcurrent, runningCount}. Actions are capped
// so the agent itself can never pile work onto the machine.
function approvalAgentPlan(rows, opts) {
  const o = opts || {};
  if (o.paused) return [];
  const now = Number(o.now) || Date.now();
  const cap = Math.max(1, Number(o.maxConcurrent) > 0 ? Number(o.maxConcurrent) : 2);
  const running = Math.max(0, Number(o.runningCount) || 0);
  const room = Math.max(0, cap - running);
  if (!room) return [];
  const candidates = (Array.isArray(rows) ? rows : [])
    .filter(r => r && r.alwaysAllow) // OFF: never, no exceptions
    .filter(r => !r.busy && !r.countdown)
    .map(r => {
      const due = now >= (Number(r.dueAt) || 0);
      if (r.needsAllow && r.live && r.loaded) {
        return { id: r.id, action: 'approve-flagged', prio: 0, dueAt: Number(r.dueAt) || 0 };
      }
      if (!due) return null;
      if (r.live && r.loaded && !r.hidden) {
        return o.sweepEnabled === false ? null
          : { id: r.id, action: 'sweep-live', prio: 1, dueAt: Number(r.dueAt) || 0 };
      }
      if (r.hidden && !r.live) {
        return { id: r.id, action: 'wake-hidden', prio: 2, dueAt: Number(r.dueAt) || 0 };
      }
      return null;
    })
    .filter(Boolean)
    .sort((a, b) => a.prio - b.prio || a.dueAt - b.dueAt || a.id - b.id);
  return candidates.slice(0, room)
    .map(({ id, action }) => ({ id, action }));
}

function approvalAgentStatus(rows, opts) {
  const o = opts || {};
  const list = Array.isArray(rows) ? rows : [];
  const on = list.filter(r => r && r.alwaysAllow);
  return {
    builtIn: true, externalAi: false, cost: 'free',
    watching: on.length,
    liveOn: on.filter(r => r.live).length,
    sleepingOn: on.filter(r => !r.live).length,
    offNeverChecked: list.length - on.length,
    paused: !!o.paused,
    sweepEnabled: o.sweepEnabled !== false,
  };
}

module.exports = {
  MAX_SHOWN_VIEWS, MAX_HIDDEN_WAKE, MAX_TRAY_LIVE, MAX_LIVE_VIEWS,
  MAX_SESSIONS, overdueTierAccounts, measuredCycleMs,
  admissionDecision, isExplicitWakeReason, planAllAutoApprove,
  commandDedupeKey, pruneSessions,
  STARTUP_QUIET_MS, STARTUP_GAP_MS, STARTUP_MAX_LOADING,
  STARTUP_LOAD_STUCK_MS, STARTUP_SOFT_MS, startupPlan, startupNextAction,
  approvalAgentPlan, approvalAgentStatus,
};
