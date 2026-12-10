# Muse Multi — Handover for any Muse agent (v1.0.2, Windows final)

Owner: Mahabubur Rahman Shaon Yuvi. Windows Electron app, v1.0.2. 10+ Muse accounts in one window, split-screen grid, Allow priority. **Mac DMG is NOT built yet** — only when the user asks for it.

## Single source of truth
- GitHub private repo (user chose GitHub, 2026-12-09). Proposed name: **`muse-multi-account`**. Repo does NOT exist yet — see README "GitHub setup" for the exact steps. This folder is the repo root.
- Never keep two live copies. Only one agent edits at a time. Pull latest before editing, push after testing.
- Do NOT rebuild the app from scratch, do NOT change the project name, do NOT change existing login partitions.

## What v1.0 does (real, not mock)
- Each Muse account = one Electron `WebContentsView` with its own session partition `persist:muse-<id>`. Cookies/logins are separate per account and persist in Electron userData.
- `muse.ai` is loaded directly in the view, NOT in an iframe (Muse blocks iframe embedding).
- Dynamic accounts from `accounts.json` (add/remove/rename/color/group, up to 40). New accounts always get the next free id and a fresh partition.
- Grid layouts: 1 / 4 / 6 / 9. Click a tile for fullscreen, Esc for grid. Ctrl+1..9 to switch accounts.
- Priority: sidebar drag to reorder; Pin/Star; Sets A/B/C save/load; Priority/Layout/Full Reset. Modes Manual / Auto / Hybrid (rule-based scoring: Allow +100, Star +50, idle +10). Manual Pin/Star always wins.
- **Always Allow (main feature):** per-account toggle + 3/4/5s delay selector (default 5s); big "Always Allow All" toolbar button (ON 10/10 / OFF 0/10 / PARTIAL); countdown shown in tile with Cancel; every auto-allow logged (last 50). ON = auto-click after delay every time, no bring-to-front. OFF = manual. If the button is not found, falls back to manual Allow flow.
- Allow queue + Windows notifications + Snooze (10 min). Activity dashboard, daily summary, history (last 200, in state).
- Comment templates, bulk comment (fills the composer in each selected account's view — never sends unseen), comment scheduler (checks every 30s), copy comment, offline queue (scheduled items flush when a view finishes loading).
- Keyboard shortcuts, Dark/Light mode, app PIN lock (sha256 in state), second-monitor pop-out window, sleep-inactive toggle (background throttling).
- Language: English default, EN / বাংলা / Mixed switcher (renderer `I18N` dict).
- **Auto-update:** electron-updater, GitHub Releases source, `publish.owner` is still `YOUR_GITHUB_USERNAME` — replace with the real username after the repo exists, then rebuild. "Update available" button in the top bar + Settings "Check for updates". Until the repo + release exist, update checks fail silently and the app works fully offline.
- **Companion server (`companion.js`):** local HTTP server on port 4780, token-gated (token shown in the app, random per launch). Any browser on the same Wi-Fi / Tailscale network gets the live grid, Allow buttons and Always Allow toggles. Work always runs on this PC. From outside home, use Tailscale or a Cloudflare Tunnel to port 4780. No Firebase needed for this.
- **Cloud sync (`sync.js`):** profile shape only — `buildProfile` / `sanitizeProfile` / `applyProfile` are real; `uploadProfile` / `downloadProfile` are stubs that reject with "not-configured" until a Firebase project exists and `firebase-config.json` is filled in. NEVER syncs passwords/cookies/sessions.

## Files
- `main.js` — window, views, grid layout, Allow engine + delay countdown, queue, scheduler, companion server, auto-updater, all IPC
- `preload-allow.js` — inside each Muse view, MutationObserver for Allow/Approve buttons, sends `allow-detected` (no id; main maps sender webContents to account)
- `preload-ui.js` — safe IPC bridge for the UI window (no Node in renderer)
- `companion.js` — local companion HTTP server (port 4780, token auth)
- `sync.js` — cloud profile sync shape (Firebase stub)
- `renderer/` — sidebar, topbar, tiles, panels, i18n, dark/light
- `accounts.json` — account names/colors/groups/partitions only (NO passwords, NO cookies)
- `firebase-config.example.json` — example Firebase config (copy to `firebase-config.json`, never commit)
- `package.json` — Electron 32, electron-builder, electron-updater, `npm start` / `npm run build:win`
- `run.bat` — Windows double-click runner

## Run / build (Windows)
1. Node.js 20 LTS installed.
2. `npm install`
3. `npm start` — first run, log in once per tile. Logins persist in the partition.
4. Build installer: `npm run build:win` → `dist/Muse-Multi-Setup-1.0.2.exe` (NSIS, x64, unsigned — SmartScreen on first run is normal: More info → Run anyway).

## v1.0 build note (2026-12-09, Linux build VM)
- The v1.0.0 release was built on a Linux VM: `dist/Muse-Multi-Setup-1.0.0.zip` (105 MB, portable — unzip and run `Muse Multi.exe`). It was verified: zip contains `Muse Multi.exe` + `resources/app.asar` with all app files; the app launches under Xvfb and the companion server answers on port 4780 with token auth.
- The NSIS `.exe` installer could NOT be produced on this VM: electron-builder needs Wine for NSIS/rcedit, and Wine is killed by this VM's seccomp filter ("Bad system call") even after installing wine64 + wine32. On any real Windows PC (or CI), `npm run build:win` produces the NSIS installer natively — the committed `package.json` already targets NSIS.
- A GitHub Actions workflow (`.github/workflows/build-windows.yml`) exists in the source tree to build the real NSIS installer on `windows-latest` — but the Muse GitHub App could NOT push that file (403 "Resource not accessible by integration": the App lacks the Workflows permission). It must be added via the GitHub web UI or after granting the App the Workflows permission in the repo Settings.

## Always Allow / Approve fix (2026-12-10, v1.0.0 fixed build)
The user ran the v1.0 portable app, logged in, turned Always Allow ON, but an Allow request was NOT auto-approved and manual Approve did not work either. Three causes were confirmed in code:
1. **No manual Approve button existed.** The tile only said "Allow needed — approve it". Added a green **Approve** button on the tile header, in the Allow queue, and in the yellow banner, backed by a new `manual-approve` IPC channel (`manualApprove()` in main.js) that runs `tryAutoAllow()` and reports clicked true/false in the UI and the auto-allow log. (Also fixed: clicking a tile used to clear the Allow flag via `focus-account` → `clearAllow()` without clicking anything.)
2. **Stale pending request.** `handleAllow()` early-returned when `needsAllow` was already true with no countdown pending, so turning Always Allow ON *after* a request arrived never started a countdown. New `maybeStartPendingCountdown()` is now called from the per-account toggle, the All toggle, and the companion callbacks.
3. **Narrow detection.** `looksLikeAllow()` (preload-allow.js) and `tryAutoAllow()` (main.js) only matched exact 'allow'/'approve' or startsWith. Both now match any visible button / role="button" / link / input-button whose text, aria-label or title *contains* "allow" or "approve" (label < 60 chars), keeping the hidden-element check.
4. **Silent failures.** When auto-allow ran but found no button, the request was re-flagged but the UI cleared it from `needsAllow` in the `onAutoAllowed` handler — fixed to only clear on clicked=true. A new `auto-allow-failed` event now shows the banner, plus a desktop notification.
- NOT proven on a real Muse Allow prompt: this VM cannot load muse.ai (proxy blocks it), so the fix is verified by syntax checks + smoke-test launch only. The user must confirm on their Windows PC.

## Detection deepening + diagnostics (2026-12-10, round 2)
New evidence from the user: Always Allow was ON (green) *before* the Allow request arrived, delay 5s, and still nothing was auto-clicked. That rules out the toggle/delay UI and the early-return bug as the cause — the failure is in detection or in the click itself. Changes:
- `preload-allow.js` and `tryAutoAllow()` (main.js) now pierce open shadow DOMs, scan same-origin iframes (cross-origin ones throw and are skipped), read `<input>` button `value`s, and also check `textContent` as a fallback. Click is now a full pointer sequence (pointerdown → mousedown → pointerup → mouseup → click) after `focus()`, not just `el.click()`.
- New diagnostic: `listVisibleButtons()` in main.js collects the first ~20 visible control labels on the page. `finishAutoAllow()` and `manualApprove()` store them in `allowDebug` (in `statePayload`, rendered in a new "Detection debug" box under the Allow queue in `renderer.js` + `index.html`) and in History whenever no button is found. `allow-detected` now carries the matched button text, also logged and stored.
- **Open possibility, stated explicitly:** if the real Muse Allow prompt is a native browser-level permission prompt (or a JS `confirm()` dialog) rather than a DOM button, no DOM scan — however broad — can see it. That would need `session.setPermissionRequestHandler` / dialog handling instead. The debug panel is the decider: if it shows buttons but no Allow label, the label is something unexpected (fix the matcher); if it shows no buttons at all while a prompt is visibly on screen, the prompt is native (different fix). Ask the user for a screenshot of the prompt if it fails again.

## Honest no-button + strict detection (2026-12-10, round 3)
Decisive evidence: the user sent a photo of the app running on their Windows laptop. The app WAS detecting (banner "Muse 1 is asking for Allow!", sidebar "Allow!", status "1 need Allow", Always Allow All ON 10/10 green, Muse 1 delay 3s) — but the Muse 1 chat showed NO Allow button at all. Muse asked a question in plain Bangla text ("Was this you? ... I won't do anything in the session until your answer comes") and waits for a typed reply. There was nothing for tryAutoAllow to click; the countdown ended "button not found" and left needsAllow=true (queue: "Muse 1 — waiting since 12:08:28 AM"). Also visible: only Muse 1 was logged in; the other tiles showed Muse login screens.
- False-positive source confirmed in code: the v1.0 matcher (and the round-2 widening) also fired on the words "confirm" / "waiting for approval" / "needs your approval" and on bare `<a>` links, and round 2 added `textContent` of wrapping elements — any of those can match message text, so the banner cried wolf. The matcher is now STRICT in both `preload-allow.js` and `tryAutoAllow()` (main.js): only `<button>`, `[role="button"]`, `<input type="button|submit">`, only the control's OWN label (innerText / aria-label / title / input value — never textContent, never message text), only containing "allow"/"approve" (< 60 chars). No "confirm", no phrase matches, no bare links. A flag now means "button found". (Shadow-DOM piercing, iframe scan, and the pointer-sequence click from round 2 are kept. The diagnostics-only `listVisibleButtons()` still lists links too, so nothing is hidden from the debug panel.)
- Honest no-button state: new `noButton` map in main.js (in `statePayload`). When a countdown or a manual Approve finds no button, the tile says "No Allow button found — reply in the chat", the queue row says "No Allow button found on this page; this looks like a question waiting for your typed answer", and the banner + notification say the same. Manual Approve reports the same result instead of failing silently. The flag clears on the next fresh detection, on a successful approve, or when the user focuses/clears the account.
- Scope, stated plainly: auto-allow ONLY clicks a real Allow/Approve button when Muse shows one. It CANNOT answer conversational confirmations — those need a typed reply from the user. README says this explicitly now; do not claim otherwise in any future message.
- Note for future agents: `asar extract-file <asar> package.json` EXTRACTS into the current directory and overwrites the source package.json (the asar's copy is electron-builder's stripped runtime metadata). Never run it with cwd inside the project; extract to /tmp instead.

## "Review" two-stage flow (2026-12-10, round 4) — the proven root cause
Decisive evidence: user photos (2026-12-10 06:41) of the app running on his Windows laptop. The Muse 1 tile showed "A task needs review" with a **"Review"** link (user circled it in red), and the app status bar said "No Allow waiting" — the app never flagged it, and the user had to click Review manually and approve himself. A Windows toast also appeared: "AiSolution needs approval. Review the request so AiSolution can continue." (a web notification from muse.ai itself, not the app's detection).
- Root cause, confirmed in code: `matchesAllow()` in `preload-allow.js` and `tryAutoAllow()` in `main.js` only matched labels containing "allow" or "approve". The word "review" appeared NOWHERE in preload-allow.js, main.js, or renderer.js. The real Muse approval control is "Review", so the matcher could never see it. All three earlier fix rounds assumed the button says Allow/Approve — wrong assumption.
- Matcher (both files, kept in sync): two kinds, Approve preferred. `clickControl(id, 'approve')` matches a control whose OWN label contains "allow"/"approve" (< 60 chars), candidates `<button>`, `[role="button"]`, `<input type=button|submit>`. `clickControl(id, 'review')` matches a control whose OWN label is exactly "review" (case-insensitive, trimmed); `<a>` IS a candidate for review only, because the Review control is a text link. Round-3 strictness is kept: no "confirm" fallback, no phrase matches, hidden-element check stays, shadow-DOM piercing + iframe scan stay. The preload (`matchesKind()` / `scanKind()`) scans Approve first, then Review, and sends the kind in `allow-detected`; main stores it as `detectedKind` in `allowDebug`.
- Two-stage flow (`tryAutoAllow()` in main.js, returns `{ clicked, stage, label, reviewLabel? }`): stage 1 clicks an Allow/Approve button directly if visible; stage 2 clicks "Review", then polls up to ~5s (first check after ~1.5s) for an Approve button and clicks it. Stages: `'approve'` | `'review-then-approve'` | `'review-opened'` | `'none'`. `'review-opened'` means Review was clicked but no Approve button appeared within 5s — the request stays flagged, it is NOT cleared. Both stages are logged in the auto-allow log and History (e.g. "Review clicked, then Approve clicked"). The manual Approve button runs the SAME two-stage flow and reports the stage result visibly. The Detection debug panel records the matched label, the detected kind (Review vs Approve stage), and the flow stage reached.
- Honest no-button state, extended: when stage is `'review-opened'`, `noButton` carries the message "Review opened — no Approve button appeared yet; approve it in the chat", shown on the tile, in the queue row, and in the banner/notification. The plain no-button message ("No Allow button found — reply in the chat") is kept for stage `'none'`.
- NOT proven on a real Muse Allow prompt: this VM cannot load muse.ai, so the fix is verified by syntax checks + asar content checks + smoke-test launch only. The user must confirm on his Windows PC — the test is: the next "A task needs review" should be flagged, auto-clicked after the delay (Review, then Approve), and the log should read "Review → Approve".
5. Mac (only when user asks): `npm run build:mac` — needs a Mac or CI; same Firebase backend, same profile.

## Post-approve return + stale-flag fix (2026-12-10, round 5)
User photo 2026-12-10 07:16 (v1.0.1 confirmed running): the approval WORKED ("Allowed · just now" on the detail page), but the tile stayed stuck on the approval detail screen instead of returning to the chat, and the status bar still said "1 need Allow" with the sidebar Muse 1 row still showing "Allow!" — a stale flag.
- Root cause, two parts. (1) Nothing navigated back: after a successful approve, no code ever left the approval detail page. (2) The flag came back by itself: the approval detail page keeps a Review link visible after the approval, so the preload kept re-detecting the SAME already-approved request every ~5s — each detection re-flagged the account (and, when Always Allow was ON, re-ran a countdown that failed with 'review-opened' and re-flagged it again). And when the user approves inside the Muse page himself (not via the app's Approve button), no app code runs at all — nothing ever cleared the flag.
- Fix in main.js: `returnToChatAfterApprove(id, via)` — called after every successful approve (auto `finishAutoAllow`, manual `manualApprove`, and the resolved cleanup below). Waits ~1s, then `goBack()` if `canGoBack()` (the Review click pushed a history entry, so Back returns to the chat); if there is no history, the page is left exactly as-is — never reload. If the app itself brought the tile to the front for this Allow (`autoFocusedForAllow`, recorded in `handleAllow` only when the app changes the layout), the saved grid layout is restored; a tile the user opened themselves is never yanked away. Logged in History as 'approve-returned'.
- Stale-flag fix: `lastApprovedAt[id]` is stamped on every successful approve, and `handleAllow` ignores detections within 30s of it (simulated requests still go through, so Simulate Allow keeps working; a genuinely new request is re-detected by the next scan after the window, and the ignore is logged once per window as 'allow-ignored'). Defensive cleanup: the preload `scan()` now also watches for the "Allowed ·" marker (Muse's approval-history format) when NO Review/Approve control remains, and sends 'allow-resolved'; main.js clears the flag, queue entry and noButton verdict only while a flag is actually set and no countdown is pending, stamps `lastApprovedAt`, and returns to the chat the same way. Also fixed while here: the `finishAutoAllow` failure path pushed duplicate queue entries (now deduped), and `touchActivity(id, 'allow')` no longer runs when nothing was clicked.
- NOT proven on a real Muse Allow prompt: this VM cannot load muse.ai. The user must confirm on his Windows PC — the test is: after the next approval, the tile should go back to the chat within ~1s, the status bar should say "No Allow waiting", and the log should read "Review → Approve".

## Update flow (v1.0)
1. User tells the change in Bangla in chat.
2. Agent pulls latest from GitHub, edits only what was asked, runs `node --check` on changed JS.
3. Test the changed flow (grid switch, Simulate Allow, Always Allow toggle + delay if touched).
4. Bump `version` in `package.json`, `npm run build:win`, upload the new installer + `dist/latest.yml` to a new GitHub Release. The app's auto-updater picks it up; the "Update available" button appears in the user's app.
5. Updating does NOT log the user out: logins live in Electron userData partitions, not in the app folder. Manual install-over-old has the same effect.

## Status 2026-12-10 06:41 (Asia/Dhaka) — root cause PROVEN by photos, round 4 fix in progress
- Fix rounds 1–3 are on GitHub `main` as commit `de979a37` (verified head), plus a HANDOVER status note as `5f4b42c2` (verified head).
- The user added `.github/workflows/build-windows.yml` himself via the web UI (commit `91ad7234`). The `de979a37` push should have triggered the Actions build of the real NSIS installer — run status NOT yet verified (no workflow-runs tool in the GitHub connector; check the repo Actions tab).
- The fixed portable zip (109 MB) was delivered to the user 00:58. Real-allow test 06:36: a genuine approval card (the HANDOVER push) was raised in this chat; it was approved after ~160s, but the user reports the app did NOT auto-click it — he approved it himself. Photos 06:41 prove why: the approval shows as "A task needs review" + a "Review" link, the app said "No Allow waiting", and the user clicked Review manually. The matcher never knew the word "review". Round 4 (this fix) adds Review detection + the two-stage Review → Approve flow — see the section above. NOT proven on a real Muse Allow prompt yet: this VM cannot load muse.ai, so the user must confirm on his Windows PC.
- Correction to older notes above: the repo DOES exist now (`MRShaonY/muse-multi-account`, private, created 2026-12-09 23:52), `package.json` publish owner is `MRShaonY` (not `YOUR_GITHUB_USERNAME`), and the workflow file IS on GitHub.

## Version 1.0.1 (2026-12-10) — version bump only, no feature changes
- User rule (2026-12-10): every new build gets a bumped version number (semver 1.0.1, 1.0.2...; never 1.0.01 — leading zeros are not valid semver). Same-name zips caused a duplicate "(1)" folder on his PC and he could not tell old from new.
- 1.0.1 = the round-4 fix (Review two-stage auto-allow, commit 883cbfa8) with the version bumped in package.json / package-lock.json and the displayed version (window title + sidebar brand) changed to v1.0.1. Zip is `Muse-Multi-Setup-1.0.1.zip`.
- No code changes besides the version strings.

## Status 2026-12-10 07:33 (Asia/Dhaka) — v1.0.2 live test
- v1.0.2 installed on the user's PC. Live test now: this push raises a real approval card. If the app works, it auto-clicks Review, then Approve, and the tile returns to the chat within ~1s with "No Allow waiting" — all without the user touching anything.
- Next version after this one is 1.0.3 (user rule: bump the version on every new build).

## Status 2026-12-10 07:10 (Asia/Dhaka) — v1.0.1 live test
- v1.0.1 delivered 06:56 (Review two-stage fix + version bump, commit 69a77a6d). The user is testing it now with a real approval card raised by this push: if the app works, it auto-clicks Review, then Approve, and this push lands without the user touching anything. The user must be running v1.0.1 (not 1.0.0) — the old build does not know the word "review".
- v1.0.1 CONFIRMED RUNNING (user photo 2026-12-10 07:16, title bar "Muse Multi — v1.0.1"): the approval WORKED ("Allowed · just now"), but the tile stayed stuck on the approval detail screen instead of returning to the chat, and the status bar still said "1 need Allow" with the sidebar still showing "Allow!" — a stale flag. Whether the approval was auto-clicked or manual is STILL unconfirmed (the push took ~303s, which points to manual, but not proven). Round 5 fixes both: post-approve goBack + grid return, and the stale flag (30s re-detection suppression + "Allowed" resolved cleanup) — see the section above. Next version after this one is 1.0.3.

## Version 1.0.2 (2026-12-10) — post-approve return + stale-flag fix, no other feature changes
- 1.0.2 = the round-5 fix (return to chat after approve via goBack, return to grid when the app auto-focused the tile, 30s suppression of re-detection of the same approved request, "Allowed" resolved cleanup for manual in-page approvals, queue dedupe) with the version bumped in package.json / package-lock.json and the displayed version (window title + sidebar brand) changed to v1.0.2. Zip is `Muse-Multi-Setup-1.0.2.zip`.
- No code changes besides the round-5 fix and the version strings.

## Never do
- Never store passwords, cookies, or tokens in the repo. `.gitignore` blocks `node_modules/`, `dist/`, and state files.
- Never auto-enable Always Allow for all accounts (default OFF everywhere; the user turns it on per account or with the Always Allow All button).
- Never change `persist:muse-<id>` for an existing account — that would log that account out.
- Never invent Firebase credentials or a GitHub repo — if they don't exist, leave the placeholders and say so in the report.
