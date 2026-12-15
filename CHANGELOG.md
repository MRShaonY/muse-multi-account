# Muse Multi — Changelog

## v1.0.28 (2026-12-15, NOT published — parent publishes with user permission)

Desktop priority fix from Hermes live v1.0.27 evidence (11 accounts, 4 shown, Always Allow ON-only sweeps verified correct):

- **Error pages are never restored (Muse 1 Failed loop).** Sweep/hunt/return captured `chrome-error://chromewebdata/` as the "original chat" and kept restoring it, timing out after 60s each cycle. Now only a verified https muse.ai URL (successful load) is cached as last-good (chat URL preferred); internal/error/non-muse URLs (`chrome-error://`, `chrome://`, `about:blank`, `data:`, `devtools:`, any non-muse.ai) are refused at capture, at return-target sanitizing, and inside the navigation primitive itself. Sweep/hunt starting on a bad page recovers to last-good/home and aborts that cycle. Per-account navigation lock: no overlapping sweep/hunt/return (skip is logged). Return timeout max 20s with a plain log line and home recovery; stale return timers are cancelled on success/new navigation. A successful muse.ai load always clears Failed.
- **Shown tiles actually paint (placeholder tiles).** The watchdog only repaired bounds drift vs last-asserted bounds, so zero/invisible/detached/crashed/error-page views with expected == actual were left showing "Muse is running in this tile." while reporting Loaded; the renderer also deduped tile-rect reports without placeholder age. Watchdog now verifies every shown tile (view exists, attached, bounds correct/non-zero, visible, webContents alive, URL is muse.ai); placeholder exposed >5s or any broken invariant recreates/reattaches the view (same partition) and reloads last-good. `[tile-view] state …` per shown tile (account, bounds, visible, URL host/path only, crashed) logs on change/60s and rides in diagnostics (`tileViews`).
- **"Term" is not a name (Muse 4).** Blocklist adds term/terms + short generic nouns; composer-adjacent acceptance requires a distinctive label (digit, mixed-case proper name, or length ≥5 with capital — MD 02 / AiSolution pass, Term/for/you fail) stable across 2 consecutive scans, with a real composer anchor (last-label fallback removed). Every accepted name logs its source: `[account-name] Muse N -> X (source: …)`. Cached false autoNames (Term/for/Scheduled task/you) clear on startup/profile download; manual names untouched.
- Sessions/settings/partitions preserved (`persist:muse-<id>` unchanged). VM fake-Muse harness 31/31 + mirror 34/34; real muse.ai/Windows behaviour still needs user-PC proof.
- Rollback: extract/reinstall v1.0.27 zip over the app folder (closed) or publish v1.0.27 as latest again; userData/logins/config/partitions untouched.

## v1.0.27 (2026-12-15, NOT published)

- Names: AiSolution/MD 02 pattern sticks (distinctive composer-adjacent label stable across 2 consecutive tile-scans, rescan scheduled); assistant/chat text excluded as identity entirely (Muse 4 "for" fix); single common words blocklisted; verified names preserved; manual rename wins; else Muse N.
- Config: startup auto-import to userData (overwrites placeholder), one paste lasts forever, banner Set up focuses paste box, session refresh on entry/resume/system-resume/focus, diagnostics upload after paste+login.
- Lite: 100 saved profiles (search/paged sidebar, add/remove simple UI, no id/partition reuse), 1–4 shown views only, hidden Always-Allow-ON rotation wake→check→sleep, hidden OFF no view, shown tiles stay live, per-view RAM + Lite counts in diagnostics.
- Simple UI polish; sidebar Always Allow toggle clipping fixed.
- Mirror desktop hooks: pairing identity enforced, pairing code in Settings, real priority, message fill+Send verified, stable laptopId, revoke-all/new-code buttons.
- Rollback: extract/reinstall v1.0.26 over the app folder (closed); userData/logins/config/partitions untouched.

## v1.0.26

- False account-name fix + diagnostics resume upload/banner (see README/HANDOVER).
