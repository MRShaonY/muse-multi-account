# Muse Multi — Handover for any Muse agent (v1.0.29, Windows)

Owner: Mahabubur Rahman Shaon Yuvi. Windows Electron app, v1.0.36. Up to 100 saved Muse accounts in one window behind one mandatory login, Lite 1/4 shown tiles, Allow priority. **Mac DMG is NOT built yet** — only when the user asks for it.


## v1.0.41 (2026-12-15, PRIVATE TEST BUILD ONLY — DO NOT PUBLISH, no release)

DOM-diagnostic privacy fix (Hermes canary: synthetic `aria-label="Canary Person private"` and `class="CanaryAccount"` survived normalizeExtraction/formatDomShape as `aria=[Canary Person:1] classes={CanaryAccount:1}` — the v1.0.40 `[mirror-dom]` line was NOT safe to share). Inert fixtures only; no real actions, no permission changes.

- **Allowlist-only diagnostics:** `[mirror-dom]` emits only known structural tokens — fixed tag list, fixed role list, fixed aria keywords (message/said/reply/user/assistant/send/chat/…), fixed class segments (message/chat/composer/prose/markdown/bubble/user/assistant/scroll/container/…). Free-form aria-label/class/role/tag values NEVER leave the tile or the host normaliser; anything not allowlisted is counted `other=N` and the value dropped. Enforced in the tile extractor AND host `normalizeDomShape`/`formatDomShape` (format re-normalises, so even a raw shape cannot leak). Strategy names and counts keys are allowlisted too, path collapses to `/`, `/chat`, `/login` or `/other`, and the history log prints `thread=main|custom` (never the raw thread id).
- **Negative canary tests:** canary strings planted in aria-label, class, role, custom tag name, id, `data-*`, alt and title, plus a crafted raw object fed straight to the host normaliser — asserted absent from raw domShape, normalizeExtraction, formatDomShape, store snapshot/state and thread. Canaries collapse to `other=N`; allowlisted tokens (log/message/…) still counted.
- **Safe local test route (installed older build, no credential/profile copying):** NEVER copy partitions, cookies, profile folders or userData from the installed build, and never point a test build at the installed userData. Route A (preferred, proves new code): extract the private build to a NEW isolated folder, run with a separate `--user-data-dir`, updater/instant-UI OFF, LAN OFF; owner logs in to MD 02 manually inside the test tile (fresh login, nothing copied), share ON only MD 02, pair localhost read-only, compare `[mirror-history]`/`[mirror-dom]`, revoke, then delete the test user-data folder. Route B (installed build only): pair read-only against the installed companion for state/thread comparison only — its extraction/diagnostic code is the old build, so it proves nothing about the fix and its `[mirror-dom]` lines must NOT be shared. No send/approve/seen in either route unless owner directs.
- **Packaging:** versionName 1.0.41, versionCode **1041**, same stable QA signer (cert `017f8d3d…fa06`), minSdk 26/target 34, INTERNET only. Private zips only; **no GitHub release/tag/updater push**.
- **Hermes steps:** 1) Verify source ZIP SHA-256, extract NEW isolated folder, inert suites. 2) Route A above for MD 02 populated retest; send ONLY `[mirror-history]` + `[mirror-dom]` lines. 3) Revoke + delete test user-data. Publish gate unchanged: no tag/release until Shaon decides.
- Rollback: reinstall v1.0.40 zip over closed app folder; userData/logins/config/partitions untouched. APK downgrade needs uninstall first.

## v1.0.40 (2026-12-15, PRIVATE TEST BUILD ONLY — DO NOT PUBLISH, no release)

Populated-chat extraction fix (Hermes MD 02 populated retest: main chat visibly loaded at muse.ai/ root, extraction strategy=none, all counts 0, messages=0, connected=true — selectors missed the real DOM entirely; empty-root connected=true also evidenced). Inert fixtures only; no real actions, no permission changes.

- **Broader strategies:** aria-labelled messages + role=log/listitem, markdown/prose containers (assistant unless signalled user), repeated sibling text blocks in the main scroll area with roles from signal/alignment/prose and alternation only from a known anchor (no anchor = no guess). Action-label lines (Copy/Retry/Edit…) stripped; nav/sidebar/composer areas excluded; caps unchanged (latest 50, 4000 chars, whitelist text only).
- **DOM-shape diagnostic:** when strategy=none, host logs `[mirror-dom] Muse N dom tags={…} roles={…} aria=[…] classes={…} scroll=[…] composer=yes/no mainChars=N blocks=N blockChars=N depth=N` — structure tokens only, aria prefixes truncated before any colon, NEVER message text. Safe for Hermes to send as selector evidence.
- **Honesty:** populated-looking surface (≥2 candidate blocks, ≥80 chars) with zero extraction is `connected=false, reason=extraction-empty`, preview/unread null or stale-marked — never connected-empty. Empty root stays history-not-loaded; recognised empty conversation stays connected-empty.
- **Packaging:** versionName 1.0.40, versionCode **1040**, same stable QA signer (cert `017f8d3d…fa06`), minSdk 26/target 34, INTERNET only. Private zips only; **no GitHub release/tag**.
- **Hermes steps:** 1) Run 1.0.40 isolated, separate user-data, updater off, LAN OFF, share ON only MD 02. 2) Owner opens populated MD 02 chat in tile; re-fetch state/thread read-only. 3) Send ONLY the `[mirror-history]` and `[mirror-dom]` log lines (no message text, no seen/command/send). 4) Revoke session after. Publish gate unchanged: no tag/release until Shaon decides.
- Rollback: reinstall v1.0.39 zip over closed app folder; userData/logins/config/partitions untouched. APK downgrade needs uninstall first.

## v1.0.39 (2026-12-15, PRIVATE TEST BUILD ONLY — DO NOT PUBLISH, no release)

Empty-root history fix (Hermes MD 02 real-profile gate: share isolation/pairing/thread PASS, but tile on empty muse.ai/ root reported strategy=none, counts all 0, messages=0, connected=true, preview empty, unread=0 — populated extraction inconclusive). Inert fixtures only in tests; no real actions, no permission changes.

- **Defect:** composer + main region on the root/landing surface was classified "connected, empty". No conversation loaded is not an empty chat.
- **Fix:** connected-empty now requires an actual conversation surface — conversation URL/thread id (`/chat/<id>` etc. or chat/thread query id) + composer + main/chat container, logged in, zero messages. Root/landing and non-chat surfaces with zero messages are `historyConnected=false`, `historyReason=history-not-loaded`. Populated surfaces still connect via extracted messages on any path; logged-out unchanged.
- **State honesty:** preview/previewAt/unread are null when not loaded; a previously-known preview is kept only marked `previewStale=true`, unread stays null while unavailable (unavailable != 0). Companion re-sanitises state the same way (defence in depth); mark-seen ack no longer claims unread 0 while unavailable.
- **Packaging:** versionName 1.0.39, versionCode **1039**, same stable QA signer (cert `017f8d3d…fa06`), minSdk 26/target 34, INTERNET only. Private zips only; **no GitHub release/tag**.
- **Hermes retest:** 1) Isolated private 1.0.39, separate user-data, updater off. 2) MD 02 tile on empty muse.ai/ root, share ON only MD 02: state must show exactly one account, `historyConnected=false`, `historyReason=history-not-loaded`, preview/previewAt/unread null (or stale-marked preview if previously known); thread `connected=false`, messages=0; log `strategy=none … connected=false reason=history-not-loaded`. 3) Owner opens a populated MD 02 chat in the tile, re-fetch thread read-only: compare strategy/counts/preview/unread to tile. 4) Empty conversation (new chat, zero messages) = connected=true empty. 5) Revoke session after. No seen/command/send/approve unless owner directs. Publish gate unchanged: no tag/release until Shaon decides.
- Rollback: reinstall v1.0.38 zip over closed app folder; userData/logins/config/partitions untouched. APK downgrade needs uninstall first.

## v1.0.38 (2026-12-15, PRIVATE TEST BUILD ONLY — DO NOT PUBLISH, no release)

Start-in-tray peak fix (Hermes QA v1.0.37 isolated Windows: tray/engine/history/mirror suites pass, rotation 10 scheduled + 10 completed in ~55s at 2 live, checks 11.3-13.9s; DEFECT: start-in-tray after login had 4 shown views live in tray for ~1s, peakTrayLive=3 before the unload loop finished). Inert samples only; no real actions, no permission changes.

- **Root cause:** `enterApp` created the 4 shown tile views immediately, then hid to tray 2.5s later; `hideToTray` hid the window first (which made `windowInTray()` true by visibility) and then ran a sequential await-per-tile unload, so tray peak accounting counted shown tiles mid-unload.
- **Start-in-tray never creates shown views:** login screen shows, then straight to tray. Shown tile creation is deferred until the first window show (`shownTilesDeferred`); shown ids are marked unloaded/idle-slept so auto-tier shown profiles join the rotation, tray state is marked at live=0, and only the rotation batch (<=2 total) ever wakes. If no tray icon can be created, shown tiles load normally (never stranded without a window). `syncTileLoading` and tile recovery never create shown views while in tray/hiding/deferred.
- **Hide-to-tray unloads before tray state:** tray state is explicit (`inTray`, no longer derived from window visibility/minimized) and is set only AFTER shown views unload, so `peakTrayLive` accounting starts at live<=2. Draft capture/deferral checks run in parallel, then all safe tiles sleep in one synchronous pass. While a hide unload runs, the tray cap already blocks new wakes past 2.
- **Deferral is the only over-cap exception:** busy/pending-approval/typing/mid-send tiles still defer unload for safety, retry every 5s, and every over-cap live-count change logs plainly `over-cap live=N maxTrayLive=2 — deferred unload only (profile=…:reason)`. A tray slot guard at view creation sleeps a non-busy rotation/tier view before any new tray wake (rotation/tier/mirror send/history/manual approve), so non-deferred paths never exceed 2.
- **Proof logs:** `[engine] live=0 … peakTrayLive=0 tray=true (start-in-tray login)`, then rotation `live<=2 … peakTrayLive<=2 tray=true` from login onward; hide ends `tray unload done … live<=2` then `live=… peakTrayLive<=2 tray=true (entered-tray)`. Reopen from tray restores shown tiles + drafts as before; rotation unchanged.
- **Evidence (no-effect):** `mirror/tray-rotation-evidence.js` updated for 1.0.38 — 10 scheduled, 10 completed, peak live 2, start-in-tray shownViewsCreatedBeforeFirstShow=0/liveAtTrayEntry=0, hide trayStateMarkedAfterUnload=true. JSON: `your_files/muse-multi-mirror/tray-rotation-evidence-1.0.38.json`.
- **Packaging:** versionName 1.0.38, versionCode **1038**, same stable QA signer (cert `017f8d3d…fa06`), minSdk 26/target 34, INTERNET only. Private zips only; **no GitHub release/tag**.
- **Tests (VM):** tray 34/34, engine 26/26, history 34/34, mirror 82/82; fake-Muse Electron/Xvfb harness 15/15 (start-in-tray live=0 at entry, peakTrayLive=2 max, shown 3/4 not loaded before first show, first show creates shown, hide draftChars captured + live<=2 + peak<=2, draft restored in composer, typing deferral + over-cap log, reopen). muse.ai proxy-blocked on VM; real Windows timing/paint is Hermes proof. node --check; asar verified in /tmp only.
- **Hermes retest (isolated, no-effect):** 1) Extract private 1.0.38 zip into an isolated folder, run with a separate user-data-dir, sample/test accounts only, updater off; start-in-tray ON. 2) Log in: window goes straight to tray; log shows `live=0 … tray=true (start-in-tray login)` then rotation only, `peakTrayLive<=2` in every `[engine]` line, no shown tile loads before first open. 3) Open from tray: shown tiles load together. Type a draft, close to tray: `tray unload … draftChars=N`, `tray unload done … live<=2`, `peakTrayLive<=2 tray=true (entered-tray)`. 4) Reopen: draft back in composer. 5) Deferral (sample only): hide while typing in a sample tile — `tray unload deferred … reason=typing` + `over-cap … deferred unload only`, then unload after safe/reopen cancels. 6) One rotation cycle: 10 scheduled + 10 completed, peakTrayLive<=2. 7) `adb install -r` QA APK 1038 over 1037. LAN/Test OFF when done; never port-forward 4780.
- Rollback: reinstall v1.0.37 zip over closed app folder; userData/logins/config/partitions untouched. APK downgrade needs uninstall first.

## v1.0.37 (2026-12-15, PRIVATE TEST BUILD ONLY — DO NOT PUBLISH, no release)

Tray fix (Hermes QA: v1.0.36 cap was 4 shown + 2 waking; Shaon target is 1-2 total in tray). Inert samples only; no real actions, no permission changes.

- **Tray hide unloads shown views immediately** (not after idle timeout): at most **2 total live views in tray** (`MAX_TRAY_LIVE=2`, rotation batch only). Window-open cap unchanged (shown <=4 + wake batch <=2). Rotation/tier slots shrink by any non-rotation view still live, so the tray total never exceeds 2 except while deferred work finishes safely (logged plainly).
- **Drafts preserved:** composer text captured before unload (length logged, text never logged), restored into the same tile on reopen. Sessions/partitions (`persist:muse-<id>`) untouched.
- **In-flight safety:** busy (countdown/click/hunt/sweep/return), pending-approval, typing, or mid-send tiles **defer** unload (logged `tray unload deferred profile=… reason=…`), retry every 5s until safe; never killed mid-approve/mid-send. Reopen cancels deferrals and restores shown tiles together.
- **Clear logs:** `[scan] scheduled profile=… due=… tier=…` vs `[scan] completed profile=… durationMs=… result=…`; `[engine] live=N sleeping=N saved=N peakLive=N peakTrayLive=N tray=…` on every live-count change; peak live + peak tray live tracked and in engine status/diagnostics.
- **Evidence (no-effect):** `mirror/tray-rotation-evidence.js` — 10 sample auto profiles, inert simulation of the tray pool algorithm: 10 scheduled, 10 completed, peak live 2, model cycle 97,433ms within the 120,000ms configured cycle. JSON: `your_files/muse-multi-mirror/tray-rotation-evidence-1.0.37.json`. Real Windows timing/paint is Hermes proof.
- **Packaging:** versionName 1.0.37, versionCode **1037**, same stable QA signer (cert `017f8d3d…fa06`), minSdk 26/target 34, INTERNET only. Private zips only; **no GitHub release/tag**.
- **Tests (VM):** tray 21/21, engine 26/26, history 34/34, mirror 82/82; node --check; asar verified in /tmp only.
- **Hermes no-effect steps:** 1) Extract private 1.0.37 zip over closed app folder (or run portable), log in, Companion Enable ON, LAN OFF, Test mode ON, bulk Top 10, auto cycle 2m. 2) Type a draft in a shown tile, close window to tray: log shows `tray unload profile=… draftChars=N` and `[engine] live<=2 … tray=true` within seconds (not 10 min). 3) Watch one full cycle: 10 `[scan] scheduled` then 10 `[scan] completed … durationMs=…`, peakTrayLive<=2. 4) Reopen from tray: shown tiles restore, draft back in composer. 5) Deferral check (sample only): hide while a sample approval/send is in flight — log `tray unload deferred … reason=…`, then unload after it finishes; nothing clicked/sent for real. 6) `adb install -r` QA APK 1037 over 1036. LAN/Test OFF when done; never port-forward 4780.
- Rollback: reinstall v1.0.36 zip over closed app folder; userData/logins/config/partitions untouched. APK downgrade needs uninstall first.

## v1.0.36 (2026-12-15, NOT published — parent publishes via updater/release channel)

Engine-first lite desktop (user direction 2026-12-15: phone/browser is MAIN, desktop is just the light engine/manage scope; proper approval, NO wrong clicks). Includes v1.0.35 history sync. Inert fixtures only in tests.

- **Engine mode (default ON):** tray icon (Open / Pause-Resume auto approve / Quit), close window = hide to tray (engine keeps running: auto approve, sweep, mirror, history), start-in-tray after login (login screen always shows), one-time plain notice, single-instance (relaunch opens the window). Settings → Engine toggles; engine mode OFF restores close=quit. Sidebar status: "Engine running — control from phone/browser · N live · N sleeping · N saved". Pairing/Companion section is now in simple UI (core), extras stay behind Advanced.
- **Hard live-pool cap:** shown tiles ≤4 + hidden wake batch ≤2 concurrent; every other saved profile asleep with NO view (login on disk only). 100 profiles cost the same live RAM as 10. Idle shown tiles sleep after configurable 0/5/10/30 min (default 10) while window hidden, join the rotation, wake together on window show / mirror open / send.
- **Priority tiers:** per-profile **Auto-approve / Active / Low** in mirror Controls (host-confirmed) + bulk "Top 5 / Top 10 = Auto-approve" (desktop Settings + Controls; exactly top N by priority, previous auto demoted to Active). Auto tier = Always Allow ON. Leaving auto tier turns Always Allow OFF (logged); turning Always Allow OFF demotes auto→active.
  - **Auto-approve tier rotates, not all live:** hidden auto profiles wake/check/sleep in batches ≤2, dues staggered priority-wise, full cycle covers all within the configured **1/2 min (default 2)**; shown/working tiles may stay live. Next wake keeps cycle phase; each check logs duration + next wake.
  - **Active tier:** history/preview sync every 5 min (wake batch, then sleep).
  - **Low tier:** brief wake-check-sleep every **1/3/5/10h (default 3h)** — connect, check/sync once, sleep again; Muse keeps working server-side. Staggered: at most one low wake at a time, low wake starts spaced 30s, plain wake/done/sleep logs with duration. Last-sync times persist across restarts.
- **NO-WRONG-CLICK matcher safeguards:** real button only (`button/[role=button]/input`, Review exact-label link only); short label rules (≤32 chars, starts allow/approve/always allow, ≤5 words, no sentence punctuation — long chat labels containing "approve" never match); **disabled/aria-disabled never matches**; **approval context required** (Decline/Deny/permission/needs-review/request text around the control — a lone "Allow" elsewhere, e.g. notifications/cookies, is never clicked); **ambiguous multi-card pages refused** (distinct approval contexts = nothing clicked, plain log + notification, flag kept); Always-allow toggle state must be readable, never toggled off, verified ON before approving; click effect verified after ~2.5s, one opposite-method retry, then 10-min suppression with flag kept (no click loop); countdown never restarts; paused auto-approve (tray) clicks nothing.
- **Mirror Controls:** engine status (live/sleeping/saved, auto approve running/PAUSED), tier buttons per profile, bulk top 5/10, low-tier interval shown. Changes apply only after host ack.
- **RAM diagnostics by tier:** per-view RAM with tier tag + tier live/sleeping counts in log/diagnostics.
- **Packaging:** versionName 1.0.36, versionCode **1036**, same stable QA signer (cert `017f8d3d…fa06`), minSdk 26/target 34, INTERNET only. Tray icon `assets/tray.png` in asar.
- **Tests (VM):** engine/tier suite 26/26 (100 samples, bulk top-10 exactly, tier commands, pool cap, stagger math, matcher markers); mirror 82/82; history 34/34; Electron/Xvfb harness 10/10 (login, bulk tier, rotation scheduled, **auto-approve while window hidden to tray**, pause/resume, RAM-by-tier log: shell ~148MB, 3 live views ~92-94MB each fake page, total ~0.9GB incl. Chromium processes — fake-page VM numbers, real muse.ai RAM is Hermes proof). No emulator/phone/real muse.ai on VM.
- **Hermes steps:** 1) Update/install 1.0.36, log in — window hides to tray after ~2.5s (notice once); tray icon Open/Pause/Quit works; close window = tray, engine keeps approving. 2) Settings → Engine: bulk Top 10, low tier 3h, idle sleep 10m; log shows rotation schedule + staggered dues. 3) Phone/browser Controls: engine status + tiers; change a tier, confirm host-ack update; bulk top 5. 4) Hide window 10+ min: shown tiles idle-sleep, live views drop to rotation batch; approval on auto profile still approved within ~2m cycle; open window, tiles wake together. 5) Pause auto approve from tray: approval waits, nothing clicks; resume: countdown starts. 6) APK `adb install -r` 1036 over 1035.
- Rollback: reinstall v1.0.35 zip over app folder (closed); userData/logins/partitions untouched (new state keys ignored by older builds). APK downgrade needs uninstall first.

## v1.0.35 (2026-12-15, NOT published — build + push main only; Hermes explicit: no release)

Real chat history / latest preview / unread sync for Android + browser mirror, via the Surface laptop host only (inert fixtures in tests, no live messages sent, no real pairing tested on VM):

- **Root design:** new `history.js` (in asar) — whitelist extractor run inside the account's own tile (`executeJavaScript`) + host-side `HistoryStore`. Only message text, sender role `user`/`assistant`, timestamp when present, and thread identity from the URL (`/chat/<id>` etc., else `main`) leave the tile. No cookies/passwords/tokens/image-or-file URLs/HTML. Latest **50 messages**, **4000 chars/message** cap, unsupported content (image/file/audio/video) becomes a plain `[attachment]` placeholder — never silently stripped, never fetched. Host re-sanitises everything (roles/caps) in `history.js` and again in `companion.js`.
- **Defensive extraction, honest blocker:** muse.ai DOM selectors are **unproven on the VM** (proxy-blocked; real muse.ai unreachable here). Extractor tries 3 independent strategies — `data-role` (`data-message-author-role`/`data-role`/`data-testid`), `semantic-article` (`article`/`role=article` + speaker aria-labels), `class-bubble` (message-bubble/chat-message classes) — picks the richest, and logs `[mirror-history] strategy=… counts={…} messages=N connected=… reason=…` (counts only, **never message text**) so the Hermes PC test reveals which strategy matches real muse.ai. If nothing is recognised: `historyConnected=false` + plain reason, never faked.
- **Unavailable vs empty:** unavailable reasons `tile-asleep` / `logged-out` / `history-not-loaded` / `extraction-empty` / `tile-failed` (plain EN/বাংলা text in the mirror, status in Settings → Companion). A recognised logged-in chat surface (composer + main region) with zero messages is honestly **connected, empty** ("No messages yet in this chat."). Last-known preview is kept while unavailable and marked stale; never-connected profiles keep `preview/previewAt/unread = null`.
- **Preview/unread:** preview = latest message snippet + time; host-tracked `lastSeen` per profile (message-key hashes only, persisted locally in the state file, never synced, no text). First successful sync is the baseline (unread 0, no flood); unread counts new assistant messages since last seen. Opening a conversation is the explicit mark-seen action: `POST /api/mirror/seen` → host ack (`receiptId`/`hostAckAt`) → badge clears only after the ack. Thread fetch alone does not mark seen.
- **Per-profile mirror-share toggle (Settings → Companion, plain list):** **default ON for paired devices** — pairing is already the explicit user approval, and the paired phone/browser paired to see these chats; turn any profile OFF and it is **absent from mirror state/thread/commands entirely** (404/rejected, cached history dropped). Paired devices + shared profiles only; unauthenticated state/thread/seen = 401.
- **Traffic/RAM:** idle poll unchanged (`stateHash` → tiny `notModified`); history fetched per-thread on open (+ explicit Refresh button, after send), never in every poll. Preview refresh every 15s reads **only already-live loaded tiles** and only while a device is paired — sleeping tiles are never woken for a poll. Opening a conversation on a paired device wakes that tile (login retained in `persist:muse-<id>`) and hidden Always-Allow-OFF tiles sleep again after extraction.
- **Preserved:** exact `profileId`/`threadId`/per-thread drafts/outbox, delivery pending→host-confirmed→done, duplicate-send protection (same idempotency ID on reconnect executes once — retested), sessions/settings/toggles/partitions (`persist:muse-<id>` unchanged), Auto Allow only in Controls. No permission/LAN/billing/cloud changes, no private data uploads (chat text never enters renderer state, diagnostics, or Firebase).
- **Packaging:** versionName 1.0.35, **versionCode 1035** (1000+patch, in-place `adb install -r` over 1034), same stable QA signer (cert SHA-256 `017f8d3db04aebf5ff167e97dacb529ad22aa948445a6a969973a05c07f6fa06`), minSdk 26 / targetSdk 34, INTERNET only. QA/sideload only. Android is the same WebView shell — history UI arrives from the laptop mirror page.
- **Tests (VM):** `mirror/test-history.js` 34/34 (3 fixture DOM shapes executed against the real extractor script, caps, attachment placeholder/no-URL-leak, unavailable vs empty vs logged-out, baseline/unread/mark-seen, stale preview, lastSeen persistence, selected-profile gating, paired-only 401, duplicate-send-on-reconnect, idle notModified, draft/recipient preservation markers) + mirror suite 82/82; node --check; asar verified in /tmp; aapt2/apksigner verified. No emulator/phone/real muse.ai on this VM — those proofs are Hermes'.
- **Hermes PC test steps (private):** 1) Desktop test build first (extract zip over app folder closed, or parent-published update when approved): log in, Settings → Advanced → Companion Enable ON, Listening, LAN OFF, Test mode ON. 2) `adb install -r` 1.0.35 QA APK over 1.0.34 (same signer); emulator `http://10.0.2.2:4780/mirror`, pair ID `test` + Settings code; Samples show fixture preview/unread; open Sample 2 → unread badge clears after host ack; Controls unchanged. 3) **One real profile, read-only:** Test mode OFF, pair the emulator/browser with the real Muse Multi ID + fresh code; in Settings → Companion turn OFF share for every profile except ONE chosen test profile and confirm the others are absent from the phone list; open that one chat — expect either real latest-50 history with preview/unread, or a plain reason (asleep/logged-out/not-loaded/not-readable). **No live send unless the user chooses.** 4) Check the desktop log for `[mirror-history] strategy=… counts=…` and report which strategy matched (that settles the selector question). 5) Reopen the chat: unread stays cleared; wait for/trigger a new assistant reply on the laptop tile only if the user chooses, then Refresh → unread/preview update. 6) Turn share back ON/OFF per user wish; LAN/Test OFF when done; never port-forward 4780.
- **Supported vs blockers:** supported now — protocol, store, gating, unread/mark-seen, UI, packaging, all fixture-proven. Blocker — real muse.ai selector match + real tile wake/extract timing are unproven until Hermes step 3–4 on the Surface; if `strategy=none`, the reason text + counts log show exactly what to fix next, and nothing is faked meanwhile.
- Rollback: extract/reinstall v1.0.34 zip over the app folder (closed); userData/logins/config/partitions untouched (new state keys `mirrorShareOff`/`mirrorSeen` are ignored by older builds). APK downgrade to 1.0.34 needs uninstall first — Hermes' call.

## v1.0.34 (2026-12-15, NOT published — parent publishes via updater/release channel)

Mirror messaging-client redesign (Shaon UI spec via Hermes; inert samples only in tests, no real pairing/accounts tested):

- **One lightweight messaging client, two responsive layouts** (`companion.js` mirror page, no external assets, no screen streaming, no per-account WebViews): **phone** opens **Chats** like Telegram/WhatsApp — one named row per Muse with latest preview, time and unread badge; tap = full-screen conversation, back = list. **Wide browser**: searchable list left, selected conversation + composer right, same features. **Separate Controls tab** for per-Muse Auto Allow on/off (+ priority, Allow when pending, results, unpair) — Auto Allow is **never inside a chat view**.
- **Preserved across layout/reorder/restart:** recipient/thread by stable `profileId` (`mm-target-profile`), distinct `threadId` per account (`<profileId>:main`), per-thread drafts (`mm-drafts`), outbox (`mm-outbox`). Vanished profile → composer disabled "Select an account", never a silent switch. Send button names the recipient.
- **Surface laptop = sole engine + login point.** No phone/browser password, no Muse cookies/tokens leave the laptop (whitelist state only). One-time revocable laptop-approved pairing (code in Settings → Companion), then reopening the link reconnects from the stored session; revoke any device in Settings (paired list / revoke all) or Unpair in Controls.
- **Delivery states per message:** `… pending` (offline/queued, same idempotency ID on resend) → `✓ host confirmed` (laptop receipt) → `✓✓ done on laptop` / `✓ filled in laptop composer (not sent)` / `! failed`. Offline banner + Retry kept from v1.0.33.
- **Controls require explicit tap + host confirmation:** toggle shows "Waiting for laptop…" and the UI reflects the change only after the laptop ack/result + refreshed state — never optimistic.
- **Missing chat integration flagged, never faked:** real accounts have `preview/previewAt/unread = null`, `historyConnected = false` until tile history is wired; UI shows plain "Chat history not connected yet…" and sending still runs on the laptop tile. `GET /api/mirror/thread?profileId=` returns `historyConnected:false, messages:[]` for real accounts. Sample/test mode is clearly labelled TEST with inert fixture conversations (preview/unread/thread), `sampleCount` 1–100 for preview/benchmark.
- **Idle traffic:** 3s polling now echoes `x-state-hash`; unchanged state returns a tiny `{notModified:true}` body (78 B) instead of the full list.
- **Working preview:** `mirror/make-preview.js [samples]` → standalone offline `mirror-preview.html` (inert samples, fetch stub); `node mirror/preview.js [port] [--samples N]` serves TEST mode locally (pair ID `test`). Screenshots: `preview-phone-chats.png`, `preview-phone-chat.png`, `preview-phone-controls.png`, `preview-wide.png` in `your_files/muse-multi-mirror/`.
- **Benchmark 10 vs 100 sample profiles** (`node mirror/benchmark.js`; real TEST-mode server on localhost, uncompressed JSON on the wire; client = headless Electron/Xvfb preview render): page 23,989 B both; state 2,919 B (10) vs 27,943 B (100); idle poll 78 B both → **1,560 B/min idle either way** with stateHash (vs 58,380 / 558,860 B/min without); thread 254 B; server state build median 0.025 ms vs 0.134 ms; client render 7.8 ms vs 14.5 ms, DOM nodes 234 vs 1,824, `performance.memory.usedJSHeapSize` reported the same Chromium-quantized 10,000,000 B bucket both (not a precise RAM delta — retained data itself is page+state ≈ 27 KB vs 52 KB).
- **Packaging:** versionName 1.0.34, **versionCode 1034** (1000+patch, in-place `adb install -r` over 1033), same stable QA signer (cert SHA-256 `017f8d3db04aebf5ff167e97dacb529ad22aa948445a6a969973a05c07f6fa06`), minSdk 26 / targetSdk 34, INTERNET only. QA/sideload only.
- **Tests (VM):** mirror suite 79/79 (list/conversation/controls separation, draft/recipient/thread preservation across reorder+restart, delivery-state markers, controls-ack, offline, real-history honesty, idle notModified, 10-sample fixtures); benchmark + preview screenshots above; aapt2/apksigner verified; node --check. No emulator/phone on this VM — device proof is Hermes'.
- **Hermes steps:** 1) `adb install -r` 1.0.34 QA APK over 1.0.33 (same signer). 2) Desktop: Companion Enable ON, Listening, LAN OFF, Test mode ON; emulator `http://10.0.2.2:4780/mirror`, pair ID `test` + Settings code. 3) Phone layout: Chats list (preview/time/unread) → tap Sample 1 → full-screen chat, back to list; Controls tab toggles Auto Allow only after host confirmation; no Auto Allow control inside chat. 4) Draft in Sample 1, switch to Sample 2 and back, cold-restart APK: recipient + draft preserved. 5) Send in TEST: pending → host confirmed → done; server off → pending + offline Retry stays. 6) Wide browser: search filters list, conversation+composer right. 7) Real accounts later (not yet): expect "Chat history not connected yet" — that is correct, not a bug. LAN/Test OFF when done; never port-forward 4780.
- Desktop sessions/settings/toggles/partitions preserved; no permission/billing/cloud changes.
- Rollback: extract/reinstall v1.0.33 zip over the app folder (closed) or publish v1.0.33 as latest again; userData/logins/config/partitions untouched. APK downgrade to 1.0.33 needs uninstall first — Hermes' call.

## v1.0.33 (2026-12-15, NOT published — parent publishes via updater/release channel)

Android offline/retry fix (Hermes v1.0.32 verified: digest, signer, SDK 26/34, versionCode 1032, INTERNET only, clean install on separate Android 14 AVD, 52/52 fixtures, loopback sample pairing, keyboard dismissal, Bengali, AiSolution retained after priority 1→2 + cold restart — all PASS. Offline FAIL twice: server off, Connect returned to setup with no error and no Retry after 5s. No real pairing tested yet):

- **Root cause:** `MainActivity.onPageFinished` unconditionally cleared the status text and hid Retry. Android fires `onPageFinished` even for a FAILED main navigation (error page), so the offline UI set by `onReceivedError` was wiped moments later — back to plain setup, no error, no Retry.
- **Fix — failed main navigation is tracked (`LoadTracker`, pure logic, VM unit-tested):** each Connect/Retry starts a tracked load; main-frame `onReceivedError` and `onReceivedHttpError` (status ≥400) mark that load failed; `onPageFinished` clears the error UI ONLY after a confirmed successful finish of a non-failed load (`FINISH_SUCCESS`), keeps it on a failed load's finish (`FINISH_FAILED`), and ignores `about:blank`. Offline shows plain "Server unreachable / সার্ভার পাওয়া যাচ্ছে না" + Retry, and it stays. The URL field stays visible and editable; Retry/Connect use the edited field, so a corrected URL works. An 8s load timeout surfaces the same unreachable + Retry instead of hanging on a blank WebView; a late real success still clears it.
- **Instructions corrected — emulator LAN OFF works:** `10.0.2.2` is the emulator's alias for the host PC loopback, so it reaches the localhost-only mirror server with LAN OFF (Hermes proved it; old text wrongly said LAN on needed). Desktop Settings, mirror-page offline text, APK hint and docs now say so. Real phone still needs LAN ON + same Wi-Fi + Windows Firewall Private-network allow + the Wi-Fi URL from Settings.
- **Emulator URL hidden on real phones:** the APK detects an emulator (`Build.FINGERPRINT`/`MODEL`/`PRODUCT`/…) and only then prefills/hints `http://10.0.2.2:4780/mirror`; on a real phone the field starts empty with a `192.168.x.x` hint and LAN/Wi-Fi instructions — no emulator URL anywhere.
- **Packaging unchanged rules:** versionName 1.0.33, **versionCode 1033** (1000+patch, in-place `adb install -r` upgrade over 1032), same stable QA signer (cert SHA-256 `017f8d3db04aebf5ff167e97dacb529ad22aa948445a6a969973a05c07f6fa06`), minSdk 26 / targetSdk 34, INTERNET only. QA/sideload only, not Play Store.
- **Tests (VM):** LoadTracker Java unit test 11/11 (error→finish keeps offline, retry success clears, HTTP 500 keeps / 200 doesn't, timeout surfaces + late success clears, stale timeout ignored, about:blank ignored); mirror suite 60/60 (52 prior + 8 v1.0.33 markers); aapt2 badging/permissions + apksigner cert verified; node --check. No emulator on this VM — offline/reconnect on the AVD is Hermes proof, not claimed here.
- **Offline/reconnect + private desktop test steps (Hermes):** 1) `adb install -r` the 1.0.33 QA APK over 1.0.32 (same signer, no uninstall, data kept). 2) Desktop private test: Muse Multi open + logged in, Settings → Advanced → Companion Enable ON, Listening 127.0.0.1:4780, **LAN OFF**, Test mode ON. 3) Emulator APK URL `http://10.0.2.2:4780/mirror`, pair ID `test` + Settings code → Sample 1–3 (loopback, LAN still OFF). 4) Offline: stop the server (Companion Enable OFF or close Muse Multi), tap Connect/Retry in the APK → within ~8s "Server unreachable" + Retry must appear and STAY (check again after 10s), URL field editable. 5) Reconnect: start Muse Multi / Enable ON again, tap Retry (same URL) → mirror loads, error clears, pairing/session resume. 6) Real phone (later, still no real pairing yet): LAN ON, same Wi-Fi, Firewall Private only, Wi-Fi URL from Settings; APK must show NO 10.0.2.2 hint. 7) Turn LAN/Test OFF when done; never port-forward 4780.
- Desktop sessions/settings/toggles/partitions preserved; no permission/billing/cloud changes; no real accounts/pairing tested.
- Rollback: extract/reinstall v1.0.32 zip over the app folder (closed) or publish v1.0.32 as latest again; userData/logins/config/partitions untouched. APK: reinstall 1.0.32 QA APK needs uninstall first (versionCode downgrade) — Hermes' call.

## v1.0.32 (2026-12-15, NOT published — parent publishes via updater/release channel)

Android APK packaging fix (Hermes retest: v1.0.31 SHA-256 matched, but `adb install -r` failed INSTALL_FAILED_VERSION_DOWNGRADE versionCode 3 vs 27 on their locally built v1.0.27; aapt reported NO sdkVersion/targetSdkVersion despite Gradle 26/34):

- **Root cause:** the delivered APK is hand-built by `android/build-apk-manual.sh` (aapt2/javac/d8/zipalign/apksigner), not Gradle. The aapt2 link step passed no `--min-sdk-version`/`--target-sdk-version`, the manifest had no `<uses-sdk>`, versionCode was a small counter (3), and a fresh throwaway debug keystore was generated in /tmp on every build — so upgrades could neither install over higher local builds nor keep signing continuity.
- **versionCode scheme:** versionName = desktop version; **versionCode = 1000 + patch** (1.0.32 → **1032**), monotonic, above 27 and all earlier builds. Gradle `defaultConfig` matches.
- **SDK levels in the final APK:** manifest `<uses-sdk android:minSdkVersion="26" android:targetSdkVersion="34" />` plus matching aapt2 link flags. Verified `aapt2 dump badging`: `versionCode='1032' versionName='1.0.32'`, `sdkVersion:'26'`, `targetSdkVersion:'34'`; permissions: **only `android.permission.INTERNET`** (no legacy phone/storage).
- **Stable QA signing key:** one QA keystore outside the repo (`~/workspace/user/muse-multi-qa.keystore`, password sibling `.pass` mode 600; never committed/published). Cert SHA-256: `017f8d3db04aebf5ff167e97dacb529ad22aa948445a6a969973a05c07f6fa06` (CN=Muse Multi QA). All QA APKs from now use it, so `adb install -r` upgrades work release to release. Plain note: the FIRST install over a differently-signed local build (e.g. Hermes' local v1.0.27) will refuse signature mismatch — uninstalling that test build only is their call; we delete no user data. No downgrade bypass used.
- **Verified on VM:** aapt2 badging/permissions as above, `apksigner verify` OK, rebuild produces identical cert fingerprint, versionCode ordering 1032 > 27 > 3, mirror suite 52/52, node --check. No adb/emulator on this VM, so clean install + `install -r` upgrade are Hermes proof, not claimed here.
- Desktop unchanged except version 1.0.32; sessions/settings/toggles/partitions preserved; no permission/billing/cloud changes, no real accounts tested.
- Rollback: extract/reinstall v1.0.31 zip over the app folder (closed) or publish v1.0.31 as latest again; userData/logins/config/partitions untouched.

## v1.0.31 (2026-12-15) — mirror recipient stability + keyboard + QA APK (NOT published)

Hermes Android 14 emulator QA (720x1280, v1.0.27 APK): pairing 10.0.2.2 localhost-only no LAN ✓, 3 fixtures ✓, Bengali ✓, reorder ✓, cold restart reconnect ✓. Issues: recipient silently A→B after reorder+cold restart; keyboard obscured pairing controls after URL connect. v1.0.30 had neither fix.

- **Recipient:** mirror page selection was in-memory `<select>` value (numeric id) → cold restart defaulted to first after reorder. Now stable `profileId` persisted `mm-target-profile`, restored across reorder/restart/reconnect; vanished profile → composer disabled "Select an account", never silent switch; Send button names recipient.
- **Keyboard:** pair/send blur + scrollIntoView in mirror page; APK Connect `hideSoftInputFromWindow`+clearFocus, manifest `adjustResize|stateHidden`.
- **APK:** versionName 1.0.31/versionCode 3 debug-signed QA sideload + SHA-256 file; not phone-tested.
- **Tests:** mirror 52/52 incl. VM page simulation reorder+restart preserved, missing-profile explicit selection; node --check; fresh asar /tmp placeholder config, partitions unchanged.
- **Rollback:** reinstall v1.0.30 zip over app folder (closed); userData untouched. No partition/permission/billing/cloud changes, no firebase-config.json/.github/workflows pushed.
- **NOT published:** parent publishes desktop via updater (EXE CI + zip + ui-bundle + manifest) and APK via release channel with checksum.

## v1.0.29 (2026-12-15) — tile-paint fix: no periodic reattach, empty loaded body, capturePage paint check (NOT published)

Hermes live v1.0.28 (user PC, Windows, Surface): return-to-chat <2s ✓, "Term" gone ✓. FAIL: ALL 4 shown tiles showed shell placeholder "Muse is running in this tile"; logs loaded/visible/attached, placeholderMs>100s, watchdog reattach/repaint ineffective. Tiles DID paint in v1.0.21 screenshot (except one).

- **Root causes (code):** (1) `watchdog-repaint` every 60s + `recoverAllTileViews(forceRepaint=true)` on shell-load/enter-app/window maximize/restore/show/layout/settings-closed/ui-swap: `recoverTileView` removed+re-added the WebContentsView, `setVisible(false)`, bounds-1, bounds, `setVisible(true)` — on Windows remove/add child view can lose compositor surface/paint; periodic reattach is the prime suspect for all-4-blank. (2) Placeholder detection bogus: renderer loaded tile body always contained the placeholder text (under native view) and `reportTileRects` detected it via `body.textContent` — always true when loaded, placeholderMs always grew, feeding recovery loops. (3) No paint verification, no child-order/scaleFactor evidence; Windows native occlusion could stop paint when covered.
- **Fix 1 (no reattach for healthy tiles):** periodic/force reattach REMOVED entirely. `recoverTileView(id, reason, _ignored, opts)` + `assertTileView` (bounds+visible assert only, same-value setVisible re-assert only when bounds repaired/visibility transition, `webContents.invalidate()` on change) + `ensureShownTilesTopmost` in `layoutViews`. Reattach only truly detached/below-shell (that view once, childIndex before/after logged); recreate only no-view/crashed (same partition); zero-bounds/drift/not-visible asserted in place. All call sites (return/sweep/hunt/approve/layout/settings/window/shell/ui-swap) now assert-only for healthy tiles. `tileRemoveCounts` per tile in state log + diagnostics — healthy shown tile must not grow.
- **Fix 2 (real placeholder + paint check):** loaded tile body renders EMPTY; placeholder/loading text only loading/sleeping/failed; renderer placeholder = not-loaded + shell text, placeholderMs real (0 loaded), never a recovery trigger. Main `checkTilePaint` throttled ~30s (`MUSE_MULTI_PAINT_CHECK_MS`) per shown loaded tile: `capturePage()` → 64px thumbnail, blank = uniform near-white/near-black/transparent (solid colour = painted), failure = `paint=unknown`, blank = one invalidate, never loop-recreate. Caveat: capturePage proves webContents rendered, not Windows compositor presentation.
- **Fix 3 (z-order/occlusion/bounds):** layout checks `contentView.children`; VM-proven shell is NOT a child in Electron 32 (children = tile views only, shellIndex=-1), so below-shell re-add is a guard only; hidden offscreen views above shown tiles are left alone (cannot cover; re-adding on wake was the bug). `appendSwitch('disable-features','CalculateNativeWinOcclusion')` before ready; `view.setBackgroundColor('#ffffff')`; bounds clamped inside `getContentSize()` (CSS px = DIP, no DPR multiply); state log per shown tile: bounds, scaleFactor (`screen.getDisplayMatching(win.getBounds()).scaleFactor`), childIndex/childrenCount, shellIndex, attached, visible, placeholderMs, paint, removeCount. Diagnostics `tileViews` carries the same (diagnostics.js sanitized).
- **Harness (`/tmp/mm1029-test.js`, fake Muse distinct colours + real Electron/Xvfb/CDP + X composite screenshot):** 48/48 PASS — loaded bodies empty + no placeholder text, placeholderMs=0 across watchdog cycles, children = 4 shown tiles, X screenshot tile areas show fake colours (win.capturePage is shell-only, not used as proof), capturePage paint=ok ×4, removeCount frozen across >3 watchdog ticks + recover-all + layout assert + settings open/close, no watchdog-repaint log, drift repaired in place removeCount unchanged, layout 1↔4 Lite sleep/wake with tile 1 never reattached, sweep ON-only, names AiSolution/MD 02 stick + Term/for/you/Scheduled task rejected, return-to-chat error-page recovery, banner visible, settings/partition preservation. `node mirror/test-mirror.js` 34/34, `node --check` all JS.
- **Rollback:** extract/reinstall v1.0.28 over app folder (closed) or publish v1.0.28 latest again; userData/logins/config/partitions untouched. No partition names changed, no firebase-config.json/.github/workflows pushed.
- **NOT published:** builder prepared deliverables only; parent publishes (EXE via CI/Windows + plain zip + ui-bundle + manifest) with user permission. User-PC proof still needed: 4 tiles paint muse.ai on Windows, placeholderMs=0, paint=ok, removeCount frozen in diagnostics.

## v1.0.28 (2026-12-15) — desktop priority fix: error-page restore, placeholder tiles, "Term" name (NOT published)

Hermes live v1.0.27: 11 accounts, 4 shown, Always Allow ON-only sweeps correct. Muse 1 Failed: return-to-chat timeouts 03:37:36/03:39:41/03:41:46/03:43:51 UTC, each 60s, sweep restoring `chrome-error://chromewebdata/`. Other 3 shown tiles Loaded but capture showed placeholders. Muse 4 = "Term" (correct: Muse 1=AiSolution, Muse 2=MD 02).

- **Root causes (code):** (1) sweep/hunt captured `pageState().href` unconditionally as original chat; `captureChatReturnState` checked composer but not URL scheme; `navigateTileTo` loaded whatever it was given with the 60s `LOAD_CAP_MS` timer (never stored/cancelled); `did-finish-load` early-returned when status was Failed, so a later good load could leave the tile stuck Failed; sweep/hunt `finally` returns ran after releasing their in-progress flags, and `returnToChatAfterApprove` never checked sweep/hunt — overlapping navigations. (2) Watchdog/`recoverTileView` placeholder repair required bounds drift vs last-asserted bounds (expected==actual when layout asserted zero/invisible, view detached/crashed/on error page → no-op + `setVisible(true)`); renderer `reportTileRects` dedupe signature excluded `placeholderMs`, so main saw ~0 forever. (3) "Term" passed `isDistinctiveAccountName` (capitalised, not blocklisted) and the last-label-as-composer fallback in `scanAccountName`/`applyComposerAdjacentName` let stray UI become a name after 2 scans.
- **Fix 1 (`isGoodMuseUrl`, `noteLastGoodUrl/noteLastGoodChatUrl`, `sanitizeReturnTarget`, `acquireNavLock/releaseNavLock`, `beginTileLoad`, `cancelNavLoadTimer`, `recoverTileFromBadPage`):** only https muse.ai (fake-hook origin in VM) is ever cached/restored; last-good set on did-finish-load, last-good-chat when composer verified (post-load probe + captures), in-page SPA nav while Loaded. Refusals logged `[return-target]`. Sweep/hunt on bad/unknown page → recover last-good/home, abort cycle. Nav lock per account across sweep/hunt/return/return-tile (token passed for inner legs; skip logged `[nav-lock]`). `navigateTileTo` = `beginTileLoad(kind:'return', RETURN_TIMEOUT_MS=min(20s,env))`; timeout → plain `[return-to-chat] … timed out … recovering to Muse home`; timers stored per account, cancelled on success/failure/new navigation/destroy (`[nav-timer]` log for return timers). `did-finish-load` on good muse.ai always clears Failed + cancels timer; error page never Loaded/last-good. Manual Retry/reload goes to last-good/home.
- **Fix 2 (`tileViewState`, `tileViewProblems`, rewritten `recoverTileView`/`startTileViewWatchdog`, renderer placeholder bucket + 2s report interval):** watchdog verifies shown tiles: view exists, attached (`contentView.children`), bounds correct ≥80px, visible asserted, webContents not destroyed/crashed, URL muse.ai. Placeholder >5s (renderer `placeholderMs` now flows) or any broken invariant → reattach (z-order) or recreate in same partition + reload last-good/home (bad-URL reload throttled, cap 3/5min, skipped while nav lock held/loading). `[tile-view] state Muse N: status=… bounds=… visible=… attached=… crashed=… url=host/path placeholderMs=…` on change/60s; diagnostics doc `tileViews` (diagnostics.js sanitized, host/path only) + state payload.
- **Fix 3 (blocklist term/terms + generic nouns, `isComposerDistinctiveName`, `logAcceptedName`, `FALSE_AUTO_NAMES`):** composer/header acceptance requires digit OR mixed-case proper OR length≥5 with capital, stable 2 consecutive scans (existing streak), real composer anchor only (last-label fallback removed in both paths). Identity sources unchanged apart from blocklist. Every accepted/preserved name logs `[account-name] Muse N -> X (source: …, streak N)` once per name+source per run. Cached Term/for/Scheduled task/you cleared startup/profile; manual untouched.
- **Harness (`/tmp/mm1028-test.js`, fake Muse + real Electron/Xvfb/CDP, env-gated `test-action` hooks): 31/31 PASS** — cached false cleared + manual kept + partitions intact; AiSolution/MD 02 accepted+stick over scan cycles with source logs, Term/for/you/Scheduled task live labels rejected to Muse N; chrome-error original refused → last-good chat, Loaded, <20s; error-page tile + sweep → recovery home, not Failed, abort log; sweep+return overlap nav-lock skip; stale return timer cancelled, no late navigation; return timeout capped (8s env) plain log + home; detached/zero-bounds placeholder tile watchdog-recovered/reattached with state+recover logs; settings marker/Always Allow/layout + partition dirs preserved. `node mirror/test-mirror.js` 34/34. `node --check` all JS. muse.ai proxy-blocked on VM — fake Muse only.
- **Rollback:** extract/reinstall v1.0.27 over app folder (closed) or publish v1.0.27 latest again; userData/logins/config/partitions untouched. No partition names changed, no firebase-config.json/.github/workflows pushed.
- **NOT published:** builder prepared deliverables only; parent publishes (EXE via CI/Windows + plain zip + ui-bundle + manifest) with user permission. User-PC proof still needed: Muse 1 recovery on real muse.ai, placeholder tiles painting, Muse 4 back to Muse 4 with AiSolution/MD 02 sticking.

## v1.0.27 (2026-12-15 night) — name stick/no-chat-identity, config persistence, Lite 100, mirror hooks (NOT published)

Hermes QA v1.0.26: banner visible; upload fails config no/session no; false labels gone but Muse 1/2 ALSO generic (AiSolution/MD 02 lost, stability rule too strict); sweeps ON-only correct; RAM baseline 1284 MiB (11 accounts). Correction during build: Muse 4 misnamed "for" (assistant source) 2 min after startup; sidebar toggle clipping below account rows at 4-tile layout. Mirror agent finished companion.js /mirror + pairing/sessions/dedupe (34/34) + APK; desktop hooks integrated here.

- **Names (`isDistinctiveAccountName`, `beginNameScan/recordNameSighting/nameCorroborated/scheduleNameRescan`):** assistant/chat/sender/avatar-leaf extraction REMOVED from `scanAccountName` DOM scan — never identity. Stable sources profile/tooltip/element/header/storage/meta/title apply immediately. Composer-adjacent label (anchor Message/Attach/Dictate only — a Send control after the label must not become the anchor) applies only if distinctive (2–40, has letter, not sentence, blocklist incl. single common words for/the/and/with/from/this/that/…) AND streak ≥2 consecutive tile-scans (scanId per observation; tile-scan + name scan share one id). First sighting schedules rescan (`MUSE_MULTI_NAME_RESCAN_MS`, default 12s). Verified autoName preserved (auto never replaces; manual wins); false saved names cleared. Else Muse N.
- **Config:** startup auto-import searches userData/exe dir/app folder/resources and copies a valid config INTO userData overwriting placeholder (old copy-if-absent lost it again). Paste → userData forever; banner Set up scrolls+focuses Settings paste box; paste+login → diagnostics upload (mock-proven); `ensureFirebaseSession` refreshes near-expiry sessions; refresh on entry/resume/system-resume (`powerMonitor`)/focus (60s guard).
- **Lite (`MAX_ACCOUNTS=100`, `MAX_SHOWN_VIEWS=4`, `clampLayout`, `sleepAccountView`, `wakeHiddenAccount`, `liteStats`):** layouts 1–4 only (6/9 clamp to 4 everywhere incl. profile/state). Non-shown views sleep/destroy (busy or pending-OFF-Allow never slept; shown never idle-slept). Hidden ON wake in rotation slots=max(1,4−shown), priority order, priority queue for just-turned-ON, load→tile-scan/name→sweep (or direct-detection wait if sweep toggle off)→settle→sleep; cycle estimate logged `[lite]`. Hidden OFF = no view. Sidebar paged 40+Show more, search/add/remove in simple UI, id floor persisted (`nextAccountIdFloor`, never reuse id/partition). RAM diagnostics: per-view MB + `lite{saved,shown,live,hiddenAwake,sleeping}` (diagnostics.js passthrough); `[ram]` log line carries lite counts. VM fake-page RAM: shell ~139–149MB, total ~1036–1048MB, 5 live views ~92–95MB each at both 11 and 100 saved — vs user baseline 1284 MiB; model = shell + (shown+wake slots)×per-view, saved profiles ≈0.
- **Simple UI/clipping:** search+add/remove visible simple, advanced extras hidden, layout buttons 1/4, status shows sleeping count. `.acc{flex:0 0 auto;min-height:58px;overflow:visible}` + `.acc-line2{min-height:22px}` — rows no longer compress/clip the toggle (harness-measured inside row, scrollHeight≤clientHeight).
- **Mirror hooks (`startCompanion` actions):** `identity:()=>({userId:mirrorUserId()})` (username||email||loginId, shown in Settings), real `priority(id,{direction})`, `message` = wake-if-sleeping + fillComposer + Send click (Enter fallback) + composer-cleared verify, returns boolean only; `comment` wakes/sleeps hidden; `onPairingCode` → Settings → Companion code+expiry+ID+laptopId; stable `laptopId` persisted `userData/muse-multi-laptop-id.json` passed as opts; Revoke paired devices + New pairing code buttons (preload `revokeMirrorAll/newMirrorPairingCode`, IPC `mirror-revoke-all/mirror-new-pairing-code`); companion port-error retry (≤3). companion.js/mirror/android included in source zip + push; asar needs companion.js only (self-contained).
- **Rollback:** reinstall/extract v1.0.26 zip over the app folder (app closed) or publish v1.0.26 as latest again; userData (logins, partitions, config, laptopId, state) is untouched by rollback. Layout 6/9 saved by older versions clamp to 4 in v1.0.27 and restore as 4 if rolled back (set 6/9 again manually). No partition names changed (`persist:muse-<id>`), no firebase-config.json/.github/workflows pushed.
- **Harness (`/tmp/mm1027-test.js`, fake Muse + mock Firebase + Electron/Xvfb): 43/43 PASS** — names over ~15 accelerated tile-scan cycles (AiSolution/MD 02 stick sidebar+tile, Scheduled task/for rejected to Muse N, preserved after layout cycle; fake per-partition cookie assignment races load order so labels may land on a neighbouring tile in VM only), simple UI/layouts 1-4/search+add/advanced hidden, toggle clipping measured inside row, Lite rotation wake/sleep 5/6/7 + OFF never woke + live ≤5, 100 profiles paged/search/add-block/remove/fresh-id/partitions, config paste→userData→login→diag upload + resume refresh + auto-import overwriting placeholder, mirror pair wrong-ID 401/pair/state-whitelist/priority+dedupe/message sent/revoke-all. `node mirror/test-mirror.js` 34/34. `node --check` all JS.
- **NOT published:** no release created, no permission/billing changes. Deliverables in your_files; parent publishes only with user permission, attaching EXE (CI/Windows) + zip + ui-bundle + manifest.

## v1.0.26 (2026-12-15 night) — false account-name fix + diagnostics resume upload/banner (NOT published)

Hermes live report v1.0.25: 4 shown, 7 background (11 accounts); sidebar Muse 1=AiSolution, Muse 2=MD 02 correct; Muse 3="Scheduled task", Muse 4="you" false (assistant labels). Always Allow 2/11, sweeps only for 1+2 (correct), no real approval tested. Diagnostics upload failed on update resume; no cloud banner on dashboard. Instruction: prepare fixes WITHOUT publishing or changing permissions.

- **Names (`validAccountDisplayName(raw, src)`, `recordNameSighting`, `nameCorroborated`, `clearFalseAutoNames`):** blocklist exact + compact (wrapped "Scheduled ta k") + any blocked word in chat-derived labels; task/chat/review/approval words rejected unless `src==='profile'`. Identity sources (profile/tooltip/element/storage/meta/title) apply immediately; assistant/composer/header need identity corroboration or same value stable >=60s across scans (`MUSE_MULTI_NAME_STABLE_MS` test hook). `applyComposerAdjacentName` records sighting, applies only when corroborated. Saved false autoNames cleared at startup + after profile download, manual untouched, log `false auto name "..." cleared`.
- **Banner/diagnostics:** `authPayload.cloudConfigMissing` added; `cloudSessionMissing` now `loggedIn && !firebaseSession` (config no longer required). Renderer banner shows config-missing mode (Set up -> Settings cloud section) or session-missing mode (Log in -> relogin). `ensureFirebaseSession` config-missing logs + pushState instead of silently clearing. `enterApp` logs `[diagnostics-upload] attempt on entry (...) config yes/no, session yes/no` before forced upload.
- **Harness (`/tmp/mm1026-test.js`, fake Muse per-tile names + mock Firebase + Electron/Xvfb): 17/17 PASS** — config-missing dashboard banner + Set up opens Settings; AiSolution/MD 02 accepted after stability; Scheduled task/you rejected -> Muse 3/4 fallback; saved false names cleared; diagnostics attempt logged; resume config-missing entered + banner + attempt log; resume with session refreshed + diagnostics upload fired + no banner. Harness caught wrapped-label "Scheduled ta k" slipping through — word-level blocklist fixed it, re-ran 17/17.
- **NOT published:** no release created, no permissions changed. Deliverables in your_files; parent publishes only with user permission, attaching EXE+zip+ui-bundle+manifest.

## v1.0.25 (2026-12-14 night) — config-missing fix, Firebase session on resume, assistant-label names, More/Goals sweep

Real diagnostics from user PC v1.0.24: (1) "Profile sync: not configured" — config MISSING on installed copy (NSIS replaced app folder, config beside portable exe lost, userData copy never made because v1.0.24 copy-on-first-sight never saw a config at startup). That is the diagnostics-silence root cause. (2) Bottom-nav REAL labels ["Chat","Feed","Ideas","Goals","Library","More"] — no approval/history button. (3) Tile-scan labels end with account name after composer controls ("Dictate a message" -> "MD 02", "AiSolution"). (4) Sweep otherwise working.

- **Config:** `handleSaveCloudConfig` now allowed while logged in when no config; Settings simple-UI "Cloud login not set up" section (textarea+save, `settingsCloudText`) visible only when `!auth.firebase`; paste saves userData (survives updates), sets cloudSessionMissing banner, `ensureFirebaseSession` attempt. Startup search unchanged: userData -> exe dir -> app folder. Never embed real config in public release.
- **Session (`ensureFirebaseSession`, `saveFirebaseSession`, `encryptRefreshToken`):** refresh token persisted encrypted in `userData/muse-multi-firebase-session.json` (safeStorage `ss:` prefix; AES-256-GCM `aes:` fallback keyed by login-record salt+userData path when safeStorage unavailable — VM-proven necessity; legacy bare-base64 resume blobs still decrypt). Saved on login/refresh rotation/email change/resume-write. `enterApp` awaits ensure before entry diagnostics upload; resume falls back to stored token when meta carries none. Missing -> `cloudSessionMissing` banner (EN/বাংলা/Mixed) + `cloud-relogin` IPC overlay over running app (prefilled email, cancel, `handleLogin` allowed when cloudRelogin, `completeLogin` flushes pending diag/events/profile). Logs `[firebase-session] present/refreshed/missing`. Diagnostics text appends config/session yes/no.
- **Names:** assistant identity scan (sender/author/assistant testid/class, avatar-adjacent leaf text excluding button descendants) rank 2; composer-adjacent label (after Message/Attach/Dictate*/Send in control order, plus last label) rank 3, also applied directly from tile-scan labels (`applyComposerAdjacentName`); validation rejects composer words/times/counts/idle etc.; repeated candidates count-boosted; unnamed throttle 15s (composer renders late). Env `MUSE_MULTI_NAME_DEBUG=1` logs raw candidates. NOTE: harness runs pollute source accounts.json autoName (saveAccounts writes beside app in dev) — reset to null before zip/push.
- **Sweep:** `chooseBottomNavButton` kinds more/goals (exact label only, bypass forbidden); `openMoreMenuApproval` clicks More, logs `[bottom-nav] more-menu labels=[...]`, clicks Activity/Approvals/History menu entry only; bottom-nav place opener falls back to More menu; activity place falls back to Goals page (`openGoalsPage`, verify accepts Goals heading). Feed/Ideas/Library added to forbidden, never clicked; return via Chat unchanged.
- **Harness (`/tmp/mm1025-test.js`, fake Muse real nav labels + mock Firebase + Electron/Xvfb): 23/23 PASS** — sidebar MD 02 via composer, session file saved + token not plain, diagnostics uploaded, resume without embedded token refreshed from stored + diag flushed, offline-fallback entry -> banner -> relogin overlay/prefill/cancel -> flush + session re-saved, config-missing local login -> Settings paste visible in simple UI -> userData save -> banner -> relogin -> diag, sweep More->Activity->Review->Approve with real labels logged, Feed/Ideas/Library never a place.
- **Caveat:** real More-menu contents/Goals DOM + real Firebase write on user PC unproven until diagnostics lands; user must paste config once + login once if config still missing.

## v1.0.24 (2026-12-14 night) — account-name detection + diagnostics upload root-cause fix

Live failures after 1.0.23 auto-update: (1) real account names (MD02, AiSolution, LinkedIn Engagement) did not appear in the sidebar — name detection missed the real muse.ai DOM; (2) Firebase diagnostics still stale at 2026-12-14T14:04:30Z v1.0.18 despite 1.0.20→1.0.21→1.0.22→1.0.23, logins, and the 1.0.23 forced-upload-on-entry fix. Root cause of the silence: `uploadDiagnosticsLog` caught with bare `catch {}` and logged only "upload: no" — HTTP status/code/message were discarded, so auth/config/rules/quota failures were indistinguishable.

- **Diagnostics (`uploadDiagnosticsLog`, `diagUploadInfo`, `scheduleDiagRetry`):** every attempt records {lastAttemptAt,lastOkAt,lastError,attempts,configPresent,sessionPresent} persisted in `muse-multi-diagnostics-state.json` and shown in Settings → Diagnostics (last OK/failed + when + why) via state `diagnostics.uploadInfo`. Failure log: `[diagnostics-upload] diagnostics log upload: failed (<reason>) — HTTP <status> — <code> — <message>` (email-sanitized); success: `upload: ok`. Backoff retry 1m→5m→25m→1h (`MUSE_MULTI_DIAG_RETRY_MS` test hook), pending persisted, success clears error+backoff. 401/403 → force `refreshIdToken` once + retry REST write once (already REST, no SDK). No valid config → plain "Cloud login not configured on this copy" status + log (placeholder-after-installer case); toggle OFF → logged skipped. Config persistence: `firebase.loadFirebaseConfigWithSource` — a valid config found beside exe/app folder is copied into userData once at startup, so NSIS installer updates replacing the install folder cannot lose cloud login. `FirebaseError` now carries `.status`.
- **Account names (`scanAccountName`):** candidates from profile/avatar aria-label+title+img alt, `[role=tooltip]`/tooltip classes, display-name testids/classes, header h1/h2, meta og:title/author/profile:username, local+sessionStorage profile/name fields (token/session/auth keys excluded, plain-string name values + JSON walk depth 4), title pattern. Ranked profile>tooltip>element>header>storage>meta>title; strict `validAccountDisplayName` unchanged (2-40, no @/URL, ≤4 words, generic rejected — emails and chat sentences rejected in harness). Distinct candidate sets log `[account-name] Muse N name candidates=[MD02 (profile), ...]` / `none found on page` (names only). Scans: tile load +2.5s, tile-scan/sweep, new 5-min `startAccountNameTimer` (`MUSE_MULTI_NAME_SCAN_MS`). Manual rename wins; Settings hint when unnamed: double-click sidebar account, rename once, persists+syncs.
- **Harness (`/tmp/mm1024-test.js`, fake Muse + mock Firebase + real Electron/Xvfb): 13/13 PASS** — config-source unit; diagnostics 403-once → HTTP reason logged → session refresh → upload ok; candidates logged with MD02 (profile) preferred, email + chat-sentence candidates rejected, sidebar shows MD02, diag state lastOk recorded; no-config local login → plain cloud-login-not-configured log; persistent 403 → failure reason + retry queued. Note: run-2 must not share companion port 4780 with a just-killed run-1 (kill process group + wait). `node --check` all JS.
- **Caveat:** real muse.ai name location and the real Firebase failure reason on the user PC remain unproven until `[account-name] candidates` + `[diagnostics-upload]` lines land in the diagnostics doc; that instrumentation is the point of this build.

## v1.0.23 (2026-12-14 evening) — bottom-nav sweep coverage, tile recovery, hidden accounts, names, diagnostics, Lite mode

User evidence: Muse 2 tile blank placeholder "Muse is running in this tile." on v1.0.21; user circled muse.ai bottom nav (chat, approval/history, ideas/lightbulb, tasks/check-square, grid/apps, settings/hamburger) and asked the periodic check to use those real buttons, look at side chats and every important place, keep working minimized/background and for hidden Always-Allow-ON accounts (9-10 ON, 4 shown, rotation), show each Muse account's internal name instead of "Muse N", fix the diagnostics upload gap (last upload 20:04 Dhaka v1.0.18 despite 1.0.20/1.0.21 running), and make the UI simple/lite with RAM data. All in this one build; no feature removed.

- **Bottom nav (`BOTTOM_NAV_JS` in main.js):** widest row of >=3 icon-sized controls at viewport bottom; labels from aria-label/title/innerText/textContent; `[bottom-nav] labels=[...]` logged once per distinct set per account. Approval entry prefers labels matching approval/history/activity/review; chat prefers chat/chats/messages/home; forbidden: settings/preferences/grid/apps/ideas/lightbulb/menu/more/profile. Icon-only (empty or glyph-only, no letters/digits) -> logged position fallback (approval=index1, chat=index0) + landing page must verify approval/history/pending markers before any click, else abort that place and return. Return via chat button or original URL, composer verified. Minimized/hidden views report a 0x0 viewport in Electron — row detection then falls back to DOM rects (label scoring + verification still guard every click); this was the hidden-account sweep failure in harness (no-bottom-nav) and is fixed.
- **Sweep coverage:** per ON account, passes over chat -> bottom-nav -> side-chats -> activity until a full pass finds zero, max 5 approvals, 90s timeout (`SWEEP_MAX_APPROVALS`/`SWEEP_TIMEOUT_MS`, env overrides for tests). Place logs `[approval-sweep] place=... found=N`. Attempted-row signatures are per-sweep only (failures retry next sweep). Hunt (strong/weak indicator) also tries bottom-nav first and never races a running sweep. Safety unchanged: ON only, delay/countdown/click-verify, skip typing/countdown.
- **Tile recovery:** renderer `reportTileRects()` (tile-body rect + placeholder state, deduped) -> `tile-rects` IPC; `layoutViews()` positions from renderer rects (fallback computed geometry), asserts setVisible+setBounds, remembers expected; 10s watchdog (`MUSE_MULTI_TILE_WATCHDOG_MS`) repairs drift/placeholder-exposed->5s with bounds reset + focus/blur cycle only if the tile already held focus; `[tile-view] recover` log + `tile_view_recovered`/`bottom_nav_sweep` counters (75 total). Recovery hooks: enter-app, resize/maximize/restore/show, shell load/UI hot-swap, settings close, layout change, sweep/hunt/approve return.
- **Hidden ON accounts:** live offscreen views (`HIDDEN_OFFSCREEN_BOUNDS` x=-1400 1000x750, staggered `MUSE_MULTI_HIDDEN_STAGGER_MS`), created only for hidden ON accounts, destroyed if turned OFF while hidden (login stays in partition). Rotating sweep groups of 4 per periodic interval (stagger `MUSE_MULTI_HIDDEN_SWEEP_STAGGER_MS`), weak-indicator bypass, `[hidden-account] check/approved/rotation group=[...]` logs, `hidden_account_check/approved` counters, sidebar ON-first stable sort + "Hidden · auto-approving" badge, shown layout untouched, no focus steal (`focusTileView` hidden-skip). Already true before: shown-tile background throttling off since v1.0.14 + main-process timers; newly fixed: hidden accounts had no view at all, some layout paths re-enabled throttling, bottom-nav detection failed at 0x0 viewport.
- **Account names:** `autoName` + `nameSource auto|manual` per account (accounts.json + Firebase profile sync, manual wins locally and over synced auto). Strict detector `scanAccountName()` (profile/avatar aria-labels, profile testid/class elements, profile local-storage fields excluding token/session/auth keys, title patterns; 2-40 chars, no email/URL, generic names rejected). Sidebar + tile header show name with small `Muse N` secondary. Rename back to exact `Muse N` re-enables auto. Log `[account-name] Muse N: Muse N -> <name>`.
- **Diagnostics:** persisted `userData/muse-multi-diagnostics-state.json` {lastUploadAt,lastSeenVersion,lastHash,pending}; forced upload on every app entry (login/resume/update restart) naming version-change/stale/pending in the reason; hourly timer uploads if due/stale/pending/version-changed; no-session forced uploads persist pending=true and retry (never silently dropped); toggle OFF blocks all; sanitization unchanged.
- **Lite/simple mode + RAM:** `advancedMode` setting (default false = simple; persisted + profile-synced; EN/বাংলা/Mixed labels). Simple main screen: accounts + Always Allow + layout + update; search/add-remove/language/theme/delay/star and Settings priority/behaviour/comments/activity/diagnostics/companion/usage-detail behind `.advanced-only` + one Advanced toggle at top of Settings (`body[data-ui-mode]`). RAM: `collectRamMetrics()` maps `app.getAppMetrics()` to tile views by OS pid (shown/hidden/parked, MB + CPU), shell + total, `[ram]` log on app-entered (5s in) and diagnostics build (throttled 60s), carried in diagnostics doc `ram` (numbers/labels only) and Settings diagnostics box. Hidden OFF = no view/no RAM entry (harness-proven).
- **VM harness (fake Muse + real Electron/Xvfb, `/tmp/mm1023-test.js`):** labelled (login gate, drift recovery, sweep toggle, account name + manual rename + no-name reload, bottom+side+activity approved in one sweep, place logs, forbidden never clicked, zero-pending pass), icon-only position fallback, wrong-page verification abort (bottom not clicked, side+activity still approved), chat-card direct countdown, max-5, 9s-timeout respected, rotation (9 ON/4 shown, minimized, hidden pending approved, rotation groups, all 9 checked, ON on top, layout/bounds unchanged), lite (simple default, advanced hidden->toggle reveals, RAM numbers, hidden OFF no view), diagnostics resume/stale+version-change/toggle-OFF (upload attempt = forced deferred/pending in VM local-login mode; real Firebase write unproven in VM). Partitions unchanged (`persist:muse-<id>`); real muse.ai DOM/bottom-nav labels and real Windows minimized/RAM behaviour remain user-PC proofs — first `[bottom-nav]` + `[ram]` diagnostics lines settle them.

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
4. Build installer: `npm run build:win` → `dist/Muse-Multi-Setup-1.0.4.exe` (NSIS, x64, unsigned — SmartScreen on first run is normal: More info → Run anyway).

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
- Next version after this one is 1.0.4 (user rule: bump the version on every new build).

## Status 2026-12-10 07:10 (Asia/Dhaka) — v1.0.1 live test
- v1.0.1 delivered 06:56 (Review two-stage fix + version bump, commit 69a77a6d). The user is testing it now with a real approval card raised by this push: if the app works, it auto-clicks Review, then Approve, and this push lands without the user touching anything. The user must be running v1.0.1 (not 1.0.0) — the old build does not know the word "review".
- v1.0.1 CONFIRMED RUNNING (user photo 2026-12-10 07:16, title bar "Muse Multi — v1.0.1"): the approval WORKED ("Allowed · just now"), but the tile stayed stuck on the approval detail screen instead of returning to the chat, and the status bar still said "1 need Allow" with the sidebar still showing "Allow!" — a stale flag. Whether the approval was auto-clicked or manual is STILL unconfirmed (the push took ~303s, which points to manual, but not proven). Round 5 fixes both: post-approve goBack + grid return, and the stale flag (30s re-detection suppression + "Allowed" resolved cleanup) — see the section above. Next version after this one is 1.0.4.

## Version 1.0.2 (2026-12-10) — post-approve return + stale-flag fix, no other feature changes
- 1.0.2 = the round-5 fix (return to chat after approve via goBack, return to grid when the app auto-focused the tile, 30s suppression of re-detection of the same approved request, "Allowed" resolved cleanup for manual in-page approvals, queue dedupe) with the version bumped in package.json / package-lock.json and the displayed version (window title + sidebar brand) changed to v1.0.2. Zip is `Muse-Multi-Setup-1.0.2.zip`.
- No code changes besides the round-5 fix and the version strings.

## Version 1.0.3 (2026-12-10) — simple + beautiful UI redesign + blank-tile fix

User direction (2026-12-10 12:39): reload did NOT fix the blank white tiles — "something has gone wrong with it. Don't make it so complex — make a simple UI, and make it beautiful."

### Blank-tile fix
- Root cause (code, not proven on the user's PC): a WebContentsView is a native overlay on top of the renderer DOM. When muse.ai fails to load, the view stays BLANK WHITE and silently covers the tile's "Muse is loading…" text. There was NO did-fail-load handler at all, so a failed load stayed white forever with no error.
- Fix: each view now tracks load state ('loading' | 'loaded' | 'failed') via did-start-loading / did-finish-load / did-fail-load (main frame only, ERR_ABORTED ignored). A view is only positioned on screen once it has loaded — until then the tile shows a spinner; on failure it shows a plain-words error + a Retry button (reload-account does a fresh loadURL, not a plain reload). No blind reload loops. A blank-page check runs 4s after load: if the loaded muse.ai page has (almost) no readable text, the tile is marked failed with an error + Retry instead of staying blank.
- State reset checked (same report): loadState/saveState + userData path inspected — there is NO version migration and NO reset-on-update code path; the userData path (productName "Muse Multi") is identical across v1.0.0–1.0.3, so an update alone cannot lose Always Allow flags. The OFF 0/10 in the 12:37 photo most likely means the user toggled it off himself (one click on "Always Allow All" toggles all OFF) or the state file was lost outside the app. Guards added anyway: saveState now writes atomically (temp file + rename) and keeps a muse-multi-state.json.bak of the last good state; loadState falls back to the backup when the main file is missing or unparseable.

### Simple UI redesign
- Main screen now shows ONLY: top bar (layout 1/4/6/9 + Always Allow All + status + language + theme + Settings gear), slim sidebar (brand, search, accounts with per-account Always Allow + delay, + Add / − Remove), the grid, the Allow banner, and a slim Allow-queue strip (hidden when nobody waits).
- ONE Settings panel (gear icon, modal) holds everything else, all still working: priority mode, Sets A/B/C, resets, Bring-to-front / Sound / Sleep, Simulate Allow, comment templates, bulk comment, scheduler, auto-allow log, activity dashboard, daily summary, history, detection debug, companion, PIN, updates, pop-out, Next account, shortcuts, profile-sync text.
- Removed: the old always-visible panels grid, the "Panels" toggle, the #note placeholder paragraph, duplicated controls. The auto-allow engine, Review two-stage flow (round 4), post-approve goBack + stale-flag fix (round 5), companion server, PIN lock, dark/light switcher are unchanged. Partitions (persist:muse-<id>) and the state file format are unchanged.
- 1.0.3 = redesign + blank-tile fix + state guards, with the version bumped in package.json / package-lock.json and the displayed version (window title + sidebar brand) changed to v1.0.3. Zip is `Muse-Multi-Setup-1.0.3.zip`.

### Two engine bugs found by live testing (fixed in 1.0.3, NOT in earlier versions)
Testing ran the real app under Xvfb against a local fake-Muse page (two-page model: chat `/` with a Review link, detail `/review` with Approve) because this VM cannot load muse.ai. Both bugs were proven with logs, then fixed and re-proven (10/10 accounts, one clean Review → Approve cycle each, all views back on `/`, needsAllow empty, no stuck flags).
- **Electron goBack() is a no-op for these views (round-5 return was broken).** After the Review click navigated to the detail page, `history.length` is 2 and the active index is 1, yet BOTH `webContents.canGoBack()` and `navigationHistory.canGoBack()` return false, and an unconditional `goBack()` leaves the URL unchanged. The page's OWN `history.back()` DOES work (proven by probe). Fix: `returnToChatAfterApprove` now goes back via `executeJavaScript('history.back()')` (gated on `history.length > 1`); never reloads. The old code logged "no history to go back to, page left as-is" for every approval — that message was the symptom.
- **Mid-cycle re-detection race left accounts stuck in "needs Allow".** While the two-stage flow runs (Review clicked, detail page open), the preload re-detects the Approve button on the detail page and sends a second `allow-detected`. The Always Allow path never marked the request pending, so the "already flagged" guard could not tell it was the SAME request: a spurious second countdown started and ended "button not found" (stage 'none'), leaving 9/10 accounts stuck in needsAllow + queue. Fix: `handleAllow` now sets `acc.needsAllow = true` before starting the Always Allow countdown, so the existing guard blocks re-detections while a cycle is in flight; `finishAutoAllow` clears the flag on success and the 30s suppression covers post-approve detections.

## Version 1.0.4 (2026-12-10) — the 1.0.3 blank-tile fix did NOT work on the user's PC

User report (2026-12-10 15:25, screenshot, message "Not solved"): v1.0.3 IS running (title bar "Muse Multi — v1.0.3", new simple UI visible), but ALL FOUR tiles (Muse 1–4) are STILL BLANK WHITE — no spinner, no error message, no Retry button anywhere. Reloading a tile did not help. Always Allow All still OFF 0/10.

### Diagnosed cause (from the code + the photo — the failure mode on his PC is different from the one 1.0.3 fixed)
- v1.0.3 only proved the case where the load actually FAILS (did-fail-load fires → view hidden → DOM error visible). On his PC the load can "succeed" yet render blank: v1.0.3 positioned the view on `did-finish-load` (HTML arrived, before the SPA rendered). A WebContentsView is a native overlay — once positioned, it COVERS the DOM spinner/error, so the user never sees it.
- v1.0.3's 4s blank check only measured `body.innerText.length < 20`; a shell page can carry ≥20 chars (loading line, noscript, hidden text) while showing nothing, so the check passed and the view stayed positioned, blank, forever. The check ran once only, silently returned when `executeJavaScript` threw, and silently skipped non-muse.ai URLs. A crashed renderer shows blank white and fires `render-process-gone`, not `did-fail-load` — no handler existed.

### What changed in 1.0.4 (main.js, preload-ui.js, renderer/renderer.js, renderer/index.html, renderer/styles.css)
- **A view is never positioned until content is VERIFIED.** New load states: `loading` (spinner, view hidden) → `verifying` (HTML arrived, checking content, view hidden) → `loaded` (verified, positioned) → `failed` (error + Retry). Verification probes at 2s / 5s / 10s after `did-finish-load`; still blank at 10s = FAILED. Every timer is guarded by a load-generation counter (`loadGen`) so stale timers can't mark a newer page failed. `layoutViews()` positions a view ONLY when its status is `loaded` (which now means verified-loaded) — no exceptions, no race.
- **Stronger blank detection (not innerText alone):** the probe counts visible elements with non-zero size and real text or controls, body text length, body scrollHeight, and whether Muse's app root (`#__next` / `#root` / `main`) actually has children. The root falls back to `body` when the app root is empty (found by testing: the probe first scanned only an empty `#__next` and missed content outside it). A page counts as blank unless it has real visible content.
- **Crash / hang / never-loading are now failures, not silence:** `render-process-gone` → failed ("stopped unexpectedly… press Retry"); `unresponsive` during load/verify → failed; 20s load watchdog (page never finishes loading → failed); 15s verify watchdog (probe hangs → failed).
- **Two bugs found by testing 1.0.4 (fixed before delivery):**
  1. **Error page overwrote the failure.** When a navigation fails, Chromium shows an internal error page (`chrome-error://chromewebdata/`) and fires `did-finish-load` for it AFTER `did-fail-load` — the handler moved the tile to 'verifying' and it sat on the spinner for 10s before failing with the wrong ("page is still empty") message. Fix: `did-finish-load` returns early when the status is already 'failed', and a `chrome-error://` URL fails immediately with the real load error.
  2. **A positioned view covers the Settings modal and the PIN lock box.** A WebContentsView sits on top of ALL renderer DOM, so with tiles loaded the Settings modal's body was hidden behind the view (only the header showed) and the PIN overlay would be covered too. Fix: `layoutViews()` hides all views while the Settings modal is open (`settings-opened` / `settings-closed` IPC from the renderer) or while the app is PIN-locked; they return when the modal closes / the app unlocks.
- **Per-tile status pill** in the tile header (never covered by the view): "Loading…", "Checking page…", "✓ Loaded", "✗ Failed".
- **Diagnostics section in Settings:** per account — URL, load state, content verified (with probe numbers), last error — plus a "Copy diagnostics" button (copies the table as text; button confirms "Copied ✓"). The next user screenshot can now tell us the cause.
- **Unchanged:** the simple v1.0.3 UI exactly as is; the auto-allow engine, Review two-stage flow, `history.back()` return fix, and state handling; `persist:muse-<id>` partitions; no settings/state reset. Version 1.0.4 everywhere (package.json, package-lock.json, window title, sidebar brand, README). Zips: `Muse-Multi-Setup-1.0.4.zip` and `muse-multi-windows-final-v1.0.4.zip`.

### Testing (real app under Xvfb, local fake-Muse server on :48080 — this VM cannot load muse.ai, so the user's real load is NOT proven; he must confirm on his PC)
- **(a) Page that loads but is visually blank** (`/blank` — 200 with only a "Loading Muse, please wait…" line, 26 chars, which fools the old innerText check): PASS, re-verified with the final code. All 4 tiles show dark "Couldn't load Muse — Muse loaded but the page is still empty after 10 seconds (26 chars of text, 1 visible elements). Check your internet connection and press Retry." + Retry button, "✗ Failed" pills, no white anywhere (true X11 screen capture).
- **(b) Page that never finishes loading** (`/hang`): PASS. Spinner + "Loading Muse…" visible at ~8s (view hidden, nothing covered); at ~24s all tiles "✗ Failed — Muse is taking too long to load (the page never finished loading)…" + Retry (20s load watchdog).
- **(c) Normal page** (`/`): PASS with the final code. True screen capture shows the fake chat page actually rendered inside the tile (sidebar, conversation list, "Chat with Muse", Review link, Send message / New chat, composer). All 10 views verified-loaded.
- **Auto-allow regression:** PASS with the final code. Always Allow ON for Muse 1 → `autoAllowLog` shows one entry, id 1, clicked, delay 5, label "approve", stage "review-then-approve"; `needsAllow` cleared for Muse 1; view back on `/` and re-verified (10 visible elements, 266 chars).
- **Settings + Diagnostics:** PASS. Modal opens fully readable (views hidden while open — fix #2 above, proven by screen capture), 10 diag rows ("loaded / yes (266 chars, 10 visible, root 2 children) / —"), Copy button → "Copied ✓". After closing Settings the views return and the fake page is visible again.
- **State persistence:** PASS. Quit + relaunch with the same profile: `alwaysAllow` still `[1]` (also confirmed in the state file on disk), all 4 visible views re-loaded and verified.
- **Bonus — real muse.ai blocked on this VM:** a run that accidentally pointed at the real `https://muse.ai` failed with `ERR_TUNNEL_CONNECTION_FAILED` and the tile failed FAST with the correct message (no 10s spinner) — the did-fail-load path works; the error-page guard (fix #1) was proven by the same accident.
- No JS errors in any run's log. `node --check` passes on all 6 JS files.
- **Known pre-existing bug, NOT fixed:** `starred` is a `Set` serialized to `{}` so stars don't survive restart.

## Version 1.0.5 (2026-12-13 — final version at the user's request)

User said the current build "isn't running properly" and asked for one final version, tested and checked first. Then added: one single mandatory login (no way in without it; same password on another PC opens the main window; profile must match), and authorized Firebase setup now (he creates the project in his own Google account and sends the web `firebaseConfig`; app side built ready for it).

### Diagnosis carried over from v1.0.4
- On the user's PC all tiles showed `ERR_CERT_COMMON_NAME_INVALID` for muse.ai (v1.0.4 error display worked; the failure is a TLS certificate name mismatch on his PC/network — it loaded fine the same morning, something changed on his side). **App side ruled out:** grep of main.js/preloads/companion/sync/renderer found no `session.setProxy`, no proxy command-line switches, no `setCertificateVerifyProc`, no UA tricks — only one standard Chrome-like user-agent string in `createView`. **No certificate bypass was added** — that is a security decision for the user, explicitly out of scope. The `certificate-error` handler always calls `callback(false)`.

### What changed
- **Certificate errors say what they are.** Any `ERR_CERT_*` failure shows: "The security certificate for muse.ai doesn't match. Something on this PC or network may be intercepting the connection. Certificate: issued to <subject> by <issuer>. Check the PC's date and time. If a VPN or antivirus is running, try turning it off. Try a phone hotspot. Open muse.ai in Chrome — if Chrome also warns, it's the network, not this app." + Retry. Cert subject/issuer captured via Electron `certificate-error`, shown in the tile and in Settings → Diagnostics (with sync status line). The next user screenshot identifies the interceptor.
- **Mandatory login gate, exactly one gate.** First run creates the one login (ID + password ≥8 chars, confirm; plain errors). Every launch requires it. Enforcement is in the main process: views, scheduler, companion server and updater start only in `enterApp()` after login; all app IPC handlers are wrapped in an `onApp()` guard; pre-login state payload is minimal. Growing cooldown after failures (2s, 4s, … max 30s), never a permanent lockout. Password stored only as salted scrypt hash in `userData/muse-multi-login.json` — never plain text, never in repo/accounts.json. **The old optional PIN lock was removed entirely** (variables, IPC, preload bridge, overlay, Settings row → "Logged in as …"); old `pinHash` in state files is ignored and dropped on next save; accounts/settings/sessions untouched. No logout button (not requested; close+reopen re-gates).
- **Firebase login + profile sync (when configured).** `firebase.js` (new) talks to Firebase Auth + Firestore over REST — no SDK, no new dependency. With a valid `firebase-config.json` (searched in userData → beside the exe → app folder; dropping the file in activates it, no rebuild), the login is email + password verified by Firebase; first run signs up (`EMAIL_EXISTS` falls through to sign-in, so a second PC just works); the hashed credential is cached locally as an OFFLINE fallback only — a definitive online rejection never falls back, so a changed password really locks out the old one. Profile (accounts, names/colors/groups, priority, Always Allow flags/delays, templates, settings) downloads from `users/{uid}` on login and applies (remote wins; no doc → seed upload); changes upload debounced 3s, change-only (free-tier friendly). Muse sessions/cookies/password NEVER sync. Sync failure never blocks entry; Diagnostics says so. Shipped `firebase-config.json` is an empty placeholder (sync off, local gate); it is gitignored and NOT pushed to GitHub. `sync.js` rewritten: profile shape/sanitize/apply only; transport is firebase.js.
- Simple v1.0.4 UI unchanged otherwise; auto-allow engine, Review two-stage flow, `history.back()` return, verified-content loading, pills, Diagnostics, atomic save, `persist:muse-<id>` partitions all untouched. Version 1.0.5 everywhere. Next version is 1.0.6.

### Testing (real app under Xvfb + CDP driver, local servers — this VM cannot load muse.ai, so the user's real load is NOT proven; he must confirm on his PC. Live Firebase is NOT proven until his real config arrives.)
- **S1 local gate (fake Muse with hit counter): 26/26 PASS.** Setup screen first run; mismatched/short/empty rejected with plain errors; zero fake-server hits and companion refused before login; create → enters, 10 views load, pills Loaded, companion 200; auto-allow Review → Approve cycle for Muse 1 completed and flag cleared (accounts 2–10 correctly waited, Always Allow OFF); credential file = salted scrypt hash, no plain text in credential or state file; relaunch gated again (no view loads, companion refused), wrong password rejected with cooldown, correct enters, Always Allow Muse 1 still ON, logged-in-as shown. No JS errors.
- **S2 certificate error (HTTPS, mismatched self-signed cert CN=intercepted.example): 12/12 PASS.** All 4 tiles "✗ Failed" with the certificate-specific message + steps + "Certificate: issued to intercepted.example by intercepted.example", Retry present, never blank white, never "check your internet connection"; Diagnostics names the certificate + sync status. (Self-signed gives `ERR_CERT_AUTHORITY_INVALID`; the user's `ERR_CERT_COMMON_NAME_INVALID` takes the same `ERR_CERT_*` path.) The bad certificate is rejected — the intercepted page never loads.
- **S3 Firebase mock (fake Auth/Firestore REST, config in userData): 22/22 PASS.** Email label + toggle; sign-up enters; seed profile upload; Always Allow change → debounced upload carrying the flag, no password in profile; credential cached hashed; profile tampered server-side (rename + Always Allow [3]) → next sign-in downloads and applies it (remote wins); wrong password rejected while online (no fallback); Firebase unreachable → offline fallback entry with same email+password, Diagnostics says offline/local profile. No JS errors.
- **Unit checks:** Firestore value conversion round-trips (accounts/alwaysAllow/delays); sanitize strips password/cookie keys; placeholder config = not configured. `node --check` passes on all JS.
- **Bugs found by testing and fixed:** (1) login button stayed disabled from the initial loading state (`renderAuth` never re-enabled it); (2) confirm-password row + toggle link never hid (no CSS rule for bare `.hidden` on those elements — screenshots caught it); (3) profile upload could be starved forever because every `saveState()` reset the debounce timer (Allow detections fire constantly) — a pending timer is now left alone and reads the latest profile when it fires.
- **Known pre-existing bug, still NOT fixed:** `starred` is a `Set` serialized to `{}` so stars don't survive restart.


## Version 1.0.6 (2026-12-13) — simple instant loading restored + top-right in-app update

User report (2026-12-13 23:12–23:15, Lenovo, 893 MB free RAM): v1.0.5 login worked, Always Allow All ON 10/10, but after 3–4 minutes NOT ONE tile had loaded (Muse 2 Failed/timeout, Muse 1/3/4 spinning). Network fine, muse.ai loads in Chrome — app-side. First plan was sequential one-by-one loading; the user explicitly REJECTED it (23:22): v1.0.0/v1.0.1/v1.0.2 opened instantly, all tiles together, login pages instant, completely simple. He wants that back, then login on top, then features one by one, dropping any feature that causes problems. A sequential-loading build was tested (worked) and then discarded per his direction — do not reintroduce a queue/stagger.

### Loading model (v1.0.2 restored)
- WebContentsView positioned IMMEDIATELY when shown; page visible as it loads; all shown tiles load together. The v1.0.3/v1.0.4 verified-content gating (view hidden until probes confirm rendered content, verify watchdogs) is REMOVED — prime suspect for the spinning tiles. No queue, no stagger.
- Statuses: sleeping (not shown yet) → loading → loaded (did-finish-load) | failed. Pill in tile header. Dark view background until first paint.
- Error overlay ONLY on real failure: did-fail-load (main frame), render-process-gone, unresponsive while loading, chrome-error page, or page never finishes loading within 60s (single watchdog; never hides a loading page). Certificate message with issuer/subject kept; still NO bypass.
- Background accounts load when first shown (lazy view creation), then stay loaded (background-throttled). No new sleep machinery.
- File logging: userData/muse-multi.log, timestamped load/auth/update events with timings, rotates ~1MB. Settings → Diagnostics shows log path + recent entries; Copy diagnostics includes them.

### Top-right Update button + in-app update (user requirement 2026-12-13 23:13, locked 23:24)
- Checks GitHub Releases (MRShaonY/muse-multi-account, releases/latest) on entry, every 6h, and Settings "Check for updates". Semver compare.
- Newer release → prominent "⬆ Update available — vX.Y.Z · Click to update" button at the TOP-RIGHT. **Installs ONLY when he clicks it — never auto-download/install/restart.**
- Click: download asset `Muse-Multi-Setup-<version>.zip` with progress on the button, verify byte size, extract to temp, detached `updater-apply.js` (exe run as Node via ELECTRON_RUN_AS_NODE; `process.noAsar=true` or copying app.asar fails) waits for app exit, backs up replaced files to `.update-backup-<version>/`, copies over install folder (locked files renamed `.update-old` aside), rolls back on failure, relaunches. userData untouched; existing `firebase-config.json` + `accounts.json` beside exe preserved.
- electron-updater no longer used (cannot self-update a portable folder); dependency left in package.json, unused.
- **Release publishing — connector cannot do it:** GitHub connector has get_latest_release/list_releases (read) but NO create-release/upload-asset tool. Also the repo is PRIVATE: unauthenticated API returns 404 (verified live), so the app reports "no-release" honestly and stays quiet until either (a) repo made public (no secrets in it; real firebase-config.json never committed) or (b) zip hosted at a public URL. Publishing steps for user/Hermes are in README "Publishing an update release": tag v<version>, attach asset named exactly Muse-Multi-Setup-<version>.zip, publish. v1.0.6 itself is still one manual zip install; in-app updates work from the first published release after that.

### Stars bug fixed
`saveState` wrote the `starred` Set directly → JSON `{}` → stars lost on restart. Now `[...starred]`; also added to synced profile (sync.js allowed keys + build/sanitize + apply).

### Testing (VM Xvfb + CDP, fake-Muse + mock release servers; muse.ai proxy-blocked on VM, NOT proven — user confirms on PC)
- Instant loading: 4 shown tiles start within 0.02s of each other, all Loaded in 4.4s with first response delayed 4s; background 6 made zero requests until shown; shown background account loads. Zero loads before login.
- Streaming page: content present in tile while pill still "Loading…" (no gating). Blank-shell self-reloading page: Loaded immediately (gating gone).
- Real failure: socket-destroy → plain-words error + Retry (ERR_EMPTY_RESPONSE). Hang: all 4 start together, all Failed + Retry by 5s test cap.
- Login gate + Always Allow Review→Approve regression: 4/4 clicked, no stuck flags.
- Update vs mock release v1.0.7: button top-right (x=1237/1600), click → download/apply/relaunch; new exe installed, real firebase-config + accounts.json preserved, backup kept, new file present. Rollback proven when apply was forced to fail (old version restored). Check cases: up-to-date / 404 no-release / missing asset / offline / real private-repo GitHub → all honest statuses.
- Stars + Always Allow survive restart; version 1.0.6. node --check all JS.
- Bugs found by testing and fixed: temp copy of exe cannot run (DLLs beside original) → run exe in place + rename locked files; Electron asar-aware fs rejects copying app.asar → process.noAsar in apply script.
- NOT proven: real muse.ai load on his PC (if v1.0.2 also fails there now, suspect PC/network change since Dec 10 cert error), live Firebase (unchanged from 1.0.5), Windows-side update apply (tested with Linux Electron + fake install dir; rename-aside is the Windows mechanism), NSIS installer (still CI-only).

## Never do
- Never store passwords, cookies, or tokens in the repo. `.gitignore` blocks `node_modules/`, `dist/`, state files, and `firebase-config.json`.
- Never add a certificate bypass (`callback(true)` in `certificate-error`, `setCertificateVerifyProc` allow-all, `--ignore-certificate-errors`) without the user's explicit, informed decision — the app must keep refusing certificates that don't verify.
- Never auto-enable Always Allow for all accounts (default OFF everywhere; the user turns it on per account or with the Always Allow All button).
- Never change `persist:muse-<id>` for an existing account — that would log that account out.
- Never invent Firebase credentials or a GitHub repo — if they don't exist, leave the placeholders and say so in the report.

## Status 2026-12-14 00:20 Asia/Dhaka
- Repo made PUBLIC by user (approved 2026-12-13 23:52; done via his Hermes agent). Release v1.0.6 published with asset Muse-Multi-Setup-1.0.6.zip (113,756,012 bytes, SHA-256 verified by Hermes; placeholder config, no secrets). Update pipeline live: app checks releases, Update button top-right, installs only on user click.
- v1.0.2 confirmed instant-loading on user's PC 2026-12-13 23:50 (4 and 6 tiles, login + chat history intact) — root cause of v1.0.5 stuck tiles was the v1.0.3/v1.0.4 verified-content gating, removed in v1.0.6.
- Core-first rule (user 2026-12-13 23:51): multiple Muse accounts + auto allow first; extras only what he asks, one by one, drop any that break core. v1.0.6 scope = exactly four: instant multi-account loading, auto allow, password/login + Firebase, top-right Update button.
- This commit doubles as a live auto-approval test: approval card raised by this push should be auto-approved by the app (Review → Approve) with no user clicks.
- Live test 1 (2026-12-14 00:21): push approved in ~11s. User reports tile then sat on the permission/detail page instead of returning to chat, and predicts a second approval will NOT auto-approve from that state. Test 2 follows immediately to verify.

## Version 1.0.7 (2026-12-14) — return to chat after auto-approve (one fix only)

Live test on the user's PC (2026-12-14 00:21–00:22): two real approval cards auto-approved in ~11s and ~9s with no user clicks — auto-approval works. BUT the tile stayed on Muse's permission/activity page ("Allowed · just now" list, screenshot) instead of returning to chat. Root cause: the round-5 return fired `history.back()` once and never verified; Muse's permission UI is an in-page panel/route where Back is a no-op or steps only to the activity list. User's required loop: request -> auto approve -> return to chat -> next request -> auto approve -> return to chat.

### Fix
- Remember chat URL/state BEFORE clicking Review (`captureChatReturnState`, at detection and again in `tryAutoAllow`); a permission page never overwrites the remembered chat.
- After Approve (auto, manual, or resolved in-page): verified return — `pageState()` probe (composer visible + not permission-only + URL matches remembered chat). Escalate: history.back() up to 3x verified after each step (early exit when a step changes nothing), in-page Back/Close/Done control (exact labels only), Escape, finally `loadURL(remembered chat URL)` with normal load tracking. Stale-card refresh: if a Review card is still visible 3s after a non-loadURL return (cached chat DOM), reload remembered chat once.
- Same-request suppression is now fingerprint-based (preload hashes card text around the control, status/time words stripped): same fingerprint suppressed 30s; a genuinely new request triggers immediately inside the window. `tryAutoAllow` waits for an in-progress return before clicking, so back-to-back approvals stay in order.
- Every attempt/result logged (`approve-return-start/-returned/-failed/-stale`) to `muse-multi.log`.
- Unchanged: instant loading (no gating), login + Firebase, Always Allow + Review flow, top-right Update button (install only on click), simple UI, partitions. No new features (core-first).

### Testing (VM Xvfb + CDP, fake-Muse; muse.ai proxy-blocked on VM, NOT proven — user confirms on PC)
- Panel mode (permission = in-page panel, pushState, no popstate handler so history.back() does not restore chat): two consecutive cycles auto-approved AND back on chat after each; return via [history.back#1, history.back#2, history.back-noop, escape, loadURL], ~2.5s; final tile composer + "All done". Cycle 2 approved ~8s after cycle 1 (inside 30s window, different fingerprint).
- Route mode (permission = separate route): two cycles, return via [history.back#1, stale-card-refresh]; cycle 2 approved ~8.6s after cycle 1.
- Login gate created via UI in both runs; 4 tiles loaded together (loadSettled 6 panel / 10 route incl. return navigations). node --check all JS.
- Deliverables: Muse-Multi-Setup-1.0.7-firebase.zip (real config beside exe, verified inside), Muse-Multi-Setup-1.0.7.zip (PLAIN release asset, placeholder config — user/Hermes publishes as GitHub release v1.0.7; connector cannot create releases), source zip. This is the first version meant to arrive via the in-app Update button once the release is published.


## Version 1.0.8 (2026-12-14) — prefer "Always allow" when Muse offers it (one improvement)

User requirement (2026-12-14 00:46): approval cards often show an Always allow toggle/option beside Allow; the app clicked plain Allow every time, so the same approval kept coming back. Required: if an Always Allow option exists use it, otherwise plain Allow.

### Implementation (`clickApproval()` in main.js; both paths + manual Approve)
- One approval clicker used by direct-Allow and Review → permission page, and by the manual Approve button (same `tryAutoAllow`).
- Strict own-label matching as before (innerText / aria-label / title / input value, plus aria-labelledby target and associated/wrapping `<label>` for toggles): a toggle/button matches only when its label contains BOTH "always" and "allow" (< 60 chars). "Always" alone or "allow" alone never matches the toggle. Shadow DOMs + same-origin iframes pierced.
- Toggle/switch/checkbox OFF -> click it ON, verify state changed (checked / aria-checked / aria-pressed / data-state) with up to ~1s polling and one retry, re-find Allow (card may re-render), then click Allow/Approve. If it still will not turn ON, nothing is approved (no silent plain approve) and the failure is logged.
- Toggle already ON -> approve only, toggle never touched. Toggle state unreadable -> not clicked (it might already be ON), plain approve.
- Separate "Always allow" button -> clicked instead of plain Allow. A button carrying toggle state (aria-checked/aria-pressed/role switch/checkbox) is treated as a toggle, never as an action button.
- No Always allow control -> plain Allow/Approve exactly as before. Toggle alone with no Allow/Approve action is not an approval.
- Path logged per approval in `muse-multi.log`: `[allow-path: always-allow-toggle-on | always-allow-button | plain-allow]`, also stored in the auto-allow log entries. Return-to-chat (v1.0.7), fingerprint suppression, instant loading, login + Firebase, Update button: unchanged.
- Preload detection unchanged: an "Always allow" button already matches the approve kind, and a toggle beside Allow is flagged via the Allow button.

### Testing (VM Xvfb + CDP, fake-Muse variants; muse.ai proxy-blocked on VM, NOT proven — user confirms on PC)
- Login gate + instant loading regression: 0 page loads before login; after creating login via UI, 4 tiles loaded at 569/620/626/635 ms after the click (66 ms spread — together, no queue).
- (a) Direct Allow + Always allow toggle OFF: toggle clicked ON (stateAfter true), then Allow clicked with toggleState true, back on chat. Log: `[allow-path: always-allow-toggle-on]`.
- (b) Separate Always allow button: that button clicked, plain Allow never clicked, back on chat. Log: `[allow-path: always-allow-button]`.
- (c) Allow only: plain Allow clicked, back on chat. Log: `[allow-path: plain-allow]`.
- (d) Review -> permission page with Always allow toggle: two consecutive cycles, each Review -> toggle ON -> Approve (toggleState true), tile back on chat after each (return via history.back steps + Escape + loadURL of remembered chat). Log: two `review-then-approve` + `[allow-path: always-allow-toggle-on]` lines.
- (e) Toggle already ON: zero toggle clicks, Allow clicked with toggleState true — never turned off.
- node --check all JS; fresh asar verified (1.0.8, clickApproval markers, placeholder config). Sign step fails on VM after pack as before; portable zip is the deliverable.
- Deliverables: Muse-Multi-Setup-1.0.8-firebase.zip (real config beside exe, verified inside), Muse-Multi-Setup-1.0.8.zip (PLAIN release asset, placeholder config — parent publishes release v1.0.8 via the custom.github-releases connector), source zip.

## Version 1.0.9 (2026-12-14) — login screen: always offer Log in + paste cloud config + update on first screen

User screenshot (2026-12-14 12:46, plain v1.0.7 on another laptop): fresh install without Firebase config showed "Create your login" with NO way to switch to Log in — he already has a login and asked how existing users enter. Cause: `renderAuth()` hid the "I already have a login" toggle unless Firebase config was loaded. Then two additions same day: he will keep that plain install and update via the Update button (public asset can never carry his real config), and he will not log in yet — so where is the Update option? It sat behind the login gate.

### Changes (login screen + updater start only; core unchanged)
- Toggle ALWAYS visible on the auth screen, config or not, create or login mode.
- Login submit with no local record AND no Firebase config: plain error ("No login found on this PC, and cloud login is not set up in this copy. Use \"Set up cloud login (paste config)\" below…"), no cooldown (not a guessing attempt); wrong-password cooldown unchanged.
- Create mode without config: subtitle plainly says "This copy has no cloud sync, so the profile stays on this PC."
- Startup log line: `firebase config loaded: yes/no; local login record exists: yes/no` (no secrets).
- **Paste cloud config (one-time):** auth screen shows "Set up cloud login (paste config)" only when no config is loaded. Accepts the firebaseConfig as JSON or the Firebase-console JS snippet (`const firebaseConfig = {...};`, unquoted keys, single quotes, trailing commas — normalised, never eval'd). Validates non-empty apiKey/projectId/authDomain; saves string fields to `userData/firebase-config.json` (searched first at startup, untouched by in-app updates); takes effect immediately, no restart (label becomes Email, sign-in proceeds). Invalid: plain error, nothing saved. Contents never logged — only `cloud config saved via paste: yes/no`.
- **Update on the first screen:** update checker starts at app startup BEFORE login (1s initial check, then 6h; idempotent). Auth screen shows "⬆ Update available: vX.Y.Z — Update" when a newer release exists, a plain status line (up to date / checking / could not check), and a "Check for updates" link. Click = same download → size verify → apply → rollback → relaunch; install only on click. `check-for-updates`/`install-update` IPC open pre-login; views/scheduler/companion still start only after login. Main-screen top-right button unchanged.
- **Bug found by testing:** updater-apply inherited `ELECTRON_RUN_AS_NODE=1` into the relaunch spawn, so the updated app would start as plain Node. `relaunch()` now strips it from the child env.
- Auth-screen strings remain English-only (they were hardcoded English before; consistent, noted).

### Testing (VM Xvfb + CDP, fake-Muse + Firebase mock + mock releases; muse.ai proxy-blocked on VM, NOT proven — user confirms on PC)
- 54/54 PASS. (a) Fresh no-config: Create screen, toggle visible, no-cloud-sync subtitle, 0 page loads pre-login; toggle → Log in (confirm hidden); submit → clear no-login error, still gated, no cooldown. (d) Create local login → enters, 4 tiles together (32ms spread). Auto-allow regression: Always-allow toggle ON + Allow clicked, allow-path logged. (c) Relaunch: Log in screen, toggle visible, wrong password rejected + 2s cooldown, correct enters. (b) Firebase mock config: Email label, toggle visible, login-mode sign-in, profile downloaded/applied. (f) Garbage paste → clear error, no file; incomplete → missing-fields error, nothing saved. (e) Valid paste (JS wrapper) → Email mode at once, config in userData, contents not in log, sign-in + profile download work. (g) Restart → still firebase mode. (i) No newer release → no auth update button, status "up to date", Check link re-checks. (j) Pre-login: 0 Muse loads, companion refused, only updater ran. (h) Mock v1.0.10 → Update button on auth screen before login; click installs (marker replaced), firebase-config.json + accounts.json beside exe preserved, app relaunches to auth screen, userData log intact.
- node --check all JS; fresh asar verified (1.0.9, placeholder config). Sign step fails on VM after pack as before; portable zip is the deliverable.
- Deliverables: Muse-Multi-Setup-1.0.9-firebase.zip (real config beside exe, verified inside), Muse-Multi-Setup-1.0.9.zip (PLAIN release asset, placeholder config — parent publishes release v1.0.9 via the custom.github-releases connector so the plain 1.0.7 install updates via its Update button, then the user pastes the config once), source zip.

## Version 1.0.10 (2026-12-14) — usage analysis + automatic update download, restart on click

User requirements (2026-12-14 13:14–13:16): count events like standard apps record feedback so AiSolution can improve from data; store in his Firebase, strictly free (Spark, no billing); report must be a proper ANALYSIS with per-account breakdown (which account allowed how many times). Update decision supersedes install-only-on-click: "Download automatic, restart my click."

### Event counting / Usage report
- New `events.js`: fixed-shape daily aggregates in userData `muse-multi-events.json` (last 30 days, atomic save, debounced). Counts: app_open, login success/fail, tile load success (count/total/max ms) + fail kinds (timeout/cert/crash/hang/other), allow_detected, auto_allow + path breakdown (always-allow-toggle/button/plain-allow), auto/manual approve failures, manual_approve, return_to_chat success/fail, update check/fail/available/downloaded_auto/installed/fail, crash_or_hang, layout used.
- Per-account rows keyed locally by account id with the user's own label snapshot; upload/report keyed by label (duplicate labels get `(#id)` suffix). Per account: allow_detected, auto_allow + paths, manual, return OK/fail, tile load count/avg/max + fails/kinds. Email-shaped labels are replaced with `Muse <id>` — no Muse account emails, chat text, passwords, cookies, URLs, or button labels anywhere in store/report/upload.
- Settings → Usage report: today + last 7 days totals, per-account rows, derived auto-allow success % and return-to-chat success %, Copy report (markdown analysis), recording toggle default ON. EN/বাংলা/Mixed strings for the new Settings labels.
- Upload: Firestore REST PATCH whole day to `users/{uid}/eventSummaries/{yyyy-mm-dd}` (idempotent; retry never double-counts), after login + every 6h + best-effort on quit (2.5s cap). Only with Firebase session; otherwise local pending uploads after later cloud login. Dirty-signature tracking avoids duplicate writes; max 7 pending days per trigger. Failure silent, retry next trigger, log only `event summary upload: yes/no`. Free-tier math: Spark 20,000 writes/day, no billing possible; this uses a handful/day at most. Firestore rules must allow the subcollection: `match /users/{uid}/{document=**}` owner-only (README updated; user's published rules already recursive).
- Counting is fire-and-forget and must never slow/break core (multi-account + auto allow).

### Automatic update download
- Newer release → asset downloads + extracts automatically in background to userData `update-staging/v<version>/` (`.partial` then rename after size verify; ready.json marker), pre-login or inside, tiles untouched. Then "⬆ Update ready: vX.Y.Z — Restart to update" on BOTH auth screen and main top-right. Apply/relaunch only on click; never auto-restart.
- Staged update restored on next launch without re-download; partial/half-extracted staging cleaned on startup. Download failure → cleanup + fallback "Update available" click-to-download, retry next check, no error popup. Settings → App toggle "Download updates automatically" default ON; OFF = old behaviour. Turning ON with an available update starts the background download.
- `update_installed` is counted on the launch after apply (pending marker in event store; still on old version = update_fail/rollback).

### Testing (VM Xvfb + CDP, fake-Muse + Firebase/Firestore mock + mock GitHub releases; muse.ai proxy-blocked on VM, NOT proven — user confirms on PC)
- 37/37 assertions PASS. Firebase scenario: failed first upload did not block entry; app_open/login/tile-load durations/allow_detected/Always-allow-toggle path counted; per-account Muse 1 + Muse 2 auto-allow/label/timing rows; Settings analysis rows + success rates; recording toggle OFF stopped counting, ON resumed and retry uploaded exactly one Firestore write to `users/{uid}/eventSummaries/{date}`; payload contained labels, no email/password/chat text; quit upload at most one more write. Restart: counters + per-account rows persisted, wrong-password login_fail counted.
- Local-only scenario: no upload attempts without Firebase, local counting worked, pending summary uploaded after later Firebase login.
- Auto-update scenario: mock v1.0.11 downloaded automatically once with no click, Ready button on auth screen and main top-right, no restart/install change before click, `update_downloaded_auto` counted; click applied staged update + relaunched (mock), firebase-config/accounts preserved. Download failure fell back to Update available with no ready staging and `update_fail` counted. Toggle OFF downloaded nothing; seeded partial download cleaned on startup.
- Core regression covered in same runs: login gate, tiles loaded together, auto-allow + return-to-chat, update option first screen + inside. node --check all JS.
- Honest caveats: live Firebase/Firestore rules and real muse.ai/Windows apply remain unproven on VM (mocks used); user confirms on his PC. Sign step fails on VM after pack as before; portable zip is the deliverable.
- Deliverables: Muse-Multi-Setup-1.0.10-firebase.zip (real config beside exe, verified inside, never in GitHub), Muse-Multi-Setup-1.0.10.zip (PLAIN release asset, placeholder config — parent publishes release v1.0.10 via custom.github-releases), source zip.
- Note: accounts.json defaults restored to Muse 1–10 with palette colors/groups (a prior VM test had left "Cloud One"/single-color defaults in the source copy).

## Version 1.0.11 (2026-12-14) — update check must not depend on api.github.com (one fix)

User screenshot (2026-12-14 14:12, v1.0.9 on his laptop): Settings showed "Update check failed: GitHub answered HTTP 403" and no Update button appeared. Cause: unauthenticated api.github.com allows 60 requests/hour PER IP; his shared NAT IP quota was exhausted by others. From the VM the API works — it is his IP being limited, not the release (v1.0.10 was published and verified live).

### Fix (updater.js + main.js status/log only; core unchanged)
- Primary check: GET `https://github.com/MRShaonY/muse-multi-account/releases/latest` WITHOUT following the redirect; parse the Location header `…/releases/tag/vX.Y.Z` for the latest version. No api.github.com, no rate limit. (Verified live from VM: 302 → Location `…/releases/tag/v1.0.10`; checkForUpdate('1.0.9') → available 1.0.10 via redirect.)
- Asset URL constructed from the fixed naming convention: `…/releases/download/vX.Y.Z/Muse-Multi-Setup-X.Y.Z.zip`. Size unknown until download: verified against Content-Length, then `validateStaging()` requires `Muse Multi.exe` + `resources/app.asar` carrying the `"version": "X.Y.Z"` marker before staging/apply; rollback unchanged.
- Fallback: redirect route fails → old API route; both fail → plain UI status "Update check failed — it will retry automatically. Press Check for updates to try again now." Route + HTTP codes go to `muse-multi.log` only (`[update-check-failed] redirect route: …; api route: … HTTP 403 (rate limit)`). No popup; retry on the normal 6h cycle / manual check.
- Test hooks: `MUSE_MULTI_UPDATE_LATEST` (mock latest URL; download base derived by swapping `/latest` → `/download`), `MUSE_MULTI_UPDATE_API`, `MUSE_MULTI_UPDATE_DOWNLOAD_BASE`.
- Bug found by testing: in the Electron main process, fs is asar-aware, so `existsSync`/`readFileSync` on the staged `app.asar` do not see the plain file (fake asar reported "missing"). `validateStaging()` toggles `process.noAsar` around the check and restores it (same trick as updater-apply.js).
- Unchanged: auto-download in background, "Update ready — Restart to update" on first screen + inside, never auto-restart, event counting + per-account analysis, login gate, instant loading, auto-allow, partitions.

### Testing (VM mocks + Xvfb/CDP Electron; real muse.ai/Windows apply unproven — user confirms on PC)
- Updater unit/integration 14/14: mock redirect → v9.9.9 detected, asset URL constructed, API never called (403 irrelevant); download size-verified vs Content-Length, extract + staging validation pass; wrong version marker and missing exe rejected; already-latest → up-to-date; redirect 500 + API OK → fallback detects, detail logs both routes; both fail → error with both HTTP codes in detail, no asset; truncated download throws.
- Electron 15/15: mock redirect + API 403 → auth screen "Update ready: v9.9.9 — Restart to update" pre-login (auto-downloaded, API call count 0), login created + entered, top-right Ready button inside, tiles rendered, auto-allow clicked fake Allow (allow-path logged, redirect route logged), click Restart applied staged v9.9.9 + relaunched (mock), firebase-config.json + accounts.json beside exe preserved. Both routes failing (500 + 403) → plain retry status, no raw HTTP codes in UI, no Update button, login + app fully usable, log carries route + codes.
- node --check all JS; fresh asar verified (1.0.11, placeholder config). Sign step fails on VM after pack as before; portable zip is the deliverable.
- Deliverables: Muse-Multi-Setup-1.0.11-firebase.zip (real config beside exe, verified inside, never in GitHub — user extracts this over his 1.0.9-firebase folder once), Muse-Multi-Setup-1.0.11.zip (PLAIN release asset, placeholder config — parent publishes release v1.0.11 via custom.github-releases), source zip.

## Version 1.0.12 (2026-12-14) — update control always visible on the main screen (one improvement)

User requirement (2026-12-14 14:24): "check for update / update available — this should be on the first screen, on the main screen, somewhere." His standing rule: update option everywhere, first screen and inside. Before this, the main screen showed an Update button ONLY when an update was found; otherwise nothing, so the option looked missing.

### Change (renderer only; core unchanged)
- Main-screen top bar: one always-visible update control left of the ⚙ Settings button (`#updateBtn`, no longer hidden). Label by state (EN/বাংলা/Mixed i18n): checking "Checking for updates…" (disabled), up-to-date "✓ Up to date" (click = check again), downloading "⬆ Downloading update… N%" (disabled), ready "⬆ Update ready — Restart to update (vX.Y.Z)" (click = apply + relaunch), available "⬆ Update available — click to update (vX.Y.Z)" (click = download+install), error "Update check failed — retry" (click = check again), idle/no-release "Check for updates". Colour: neutral / green (ready+available) / amber (error), both themes. Tooltip carries the plain status message + last-checked time.
- Auth screen: existing Check for updates link + state button kept; status line now also shows the idle state. Settings Check for updates unchanged. Auto-download + restart-only-on-click, redirect-route check, event counting unchanged.

### Testing (VM Xvfb + CDP, mock redirect/API-403/fake-Muse; real muse.ai/Windows apply unproven — user confirms on PC)
- 23/23 assertions PASS. Up-to-date: auth status + Check link visible pre-login; main control visible left of gear, "✓ Up to date", click rechecks (checking label + disabled observed with slowed mock, redirect route hit), returns up-to-date. Core regression in same run: 4 tiles loaded together, auto-allow + return-to-chat counts, per-account usage report renders, Settings check present.
- Downloading→ready: slow mock asset → main control "⬆ Downloading update… 0%" visible+disabled, then green "⬆ Update ready — Restart to update (v9.9.9)"; auto-downloaded once with no click; click applied (mock) + relaunched, firebase-config.json + accounts.json preserved.
- Check failed (redirect 500 + API 403): auth plain failure status (no HTTP codes), main control amber "Update check failed — retry"; click retries and honestly stays failed; mock recovers → click shows "✓ Up to date".
- Available with auto-download OFF (seeded state): auth + main "⬆ Update available — click to update (v9.9.9)", nothing downloaded; click downloads once + applies + relaunches (mock).
- node --check all JS; fresh asar verified (1.0.12, placeholder config). Sign step fails on VM after pack as before; portable zip is the deliverable.
- Deliverables: Muse-Multi-Setup-1.0.12-firebase.zip (real config beside exe, verified inside, never in GitHub), Muse-Multi-Setup-1.0.12.zip (PLAIN release asset, placeholder config — parent publishes release v1.0.12 so his 1.0.11 auto-downloads it), source zip.

## Version 1.0.13 (2026-12-14) — update-apply loop fix + allow-matcher false positive

User log (2026-12-14, three failed applies v1.0.11 -> v1.0.12): apply starts, backs up 73 files, renames locked ffmpeg.dll aside, then "ERROR during copy: UNKNOWN copyfile staging\\icudtl.dat -> install\\icudtl.dat — rolling back"; rollback cannot restore icudtl.dat (UNKNOWN), Muse Multi.exe (EBUSY), v8_context_snapshot.bin (UNKNOWN); old version relaunches; staged update still ready -> loop. ROOT CAUSE: updater-apply ran AS the install exe (ELECTRON_RUN_AS_NODE, runner=exePath in place), so the apply process itself held Muse Multi.exe/icudtl.dat/v8_context_snapshot.bin open/mapped; copying over them failed even though the main app had quit. Rename-aside only saved ffmpeg.dll.

### Fix
- Windows apply = generated PowerShell script in temp, detached via `powershell.exe -NoProfile -ExecutionPolicy Bypass -File ...` (`buildPowerShellApplyScript` in updater.js; ASCII-only, paths single-quoted/-LiteralPath). Script: wait app pid exit (60s timeout+log), enumerate staging files, backup to `.update-backup-<version>`, rename-aside each destination before copying (10 retries, backoff), preserve firebase-config.json + accounts.json beside exe, verify installed resources/app.asar version marker, rollback from backup (rename-back) on any failure, cleanup `.update-old` leftovers best-effort, relaunch, step-by-step `[updater]` lines in muse-multi.log. No process from the install dir during copy.
- JS updater-apply.js kept for non-Windows/VM; aligned with marker verification + leftover cleanup. Header documents why Windows no longer uses it.
- Staged logic first: `prepareApply()` extracts `updater.js` (Windows generator) / `updater-apply.js` (elsewhere) from the STAGED update's resources/app.asar (minimal asar reader `extractAsarFile`, noAsar) into temp and uses it, so apply fixes take effect on the update that carries them. Fallback: installed copy. Log line: `apply via powershell|node (script source: staged|installed)`. Verified against the real built asar (staged source chosen).
- Failure honesty: pendingUpdateVersion mismatch on launch -> update_fail counted, `updateFailStreak` + `lastUpdateFailure {version,at,count}` persisted in event store (sanitized in events.js; never uploaded — day summaries only). Update state `install-failed`: main control "⬆ Update failed to install — click to retry (vX)" (EN/বাংলা/Mixed), auth-screen button same, Settings status via message; count>=2 message suggests manual firebase-zip extract. Click retries (re-apply staged, or re-download if staging gone). Check/download/restore paths preserve the failure state for the same version; a newer release supersedes and clears it; successful install clears streak + counts update_installed.
- Startup cleanup: `cleanupInstallLeftovers()` removes `*.update-old` / `*.old-*` files and stale `.update-backup-*` folders from the install dir (packaged or MUSE_MULTI_INSTALL_DIR), logs count.
- Allow matcher tightened (same log): Muse 3 repeatedly detected "সব ১০টা approve, ১৭ ডিসেম্বর সাজিয়ে দিন" and auto-allowed it twice. Approval BUTTON labels (preload matchesKind, main clickControl + clickApproval plain/always-button, pageState probe) must now be short (<=32 chars normalized), start with allow/approve or always allow/approve, <=5 words, no sentence punctuation. Review exact-match and Always-allow TOGGLE detection (both-words <60) unchanged.

### Testing (VM; real Windows copy/rename + muse.ai unproven — user PC is the proof)
- Unit/integration 49/49: PS script content assertions (wait pid, rename-aside, retries/backoff, preserve list, backup, marker verify, rollback, relaunch, [updater] logging, ASCII-only, apostrophe escaping, spaces in paths); prepareApply win32 installed fallback + staged generator preferred (mock asar marker script) + old staged logic fallback; extractAsarFile on mock and REAL built asar; JS apply staged success (exe/icudtl replaced, config/accounts preserved, marker logged) + rollback on marker mismatch (old files restored, relaunch); cleanup leftovers (3 removed, exe/config kept); matcher cases extracted from shipped preload+main code (long Bangla label rejected; Allow/Approve/Always allow/Allow once/Approve for this task accepted); events failure-field sanitize.
- Electron Xvfb+CDP 15/15 + clear-test: seeded pending 1.0.14 + staged ready.json on v1.0.13 -> auth + main + Settings show install-failed/retry (not silent ready), startup cleanup removed seeded .update-old, retry click applied staging to install dir + relaunched, config preserved, streak persisted (2). Core: up-to-date control visible, 4 tiles loaded together, long label never detected/clicked (status "No Allow waiting", log clean), two consecutive Review->Approve cycles auto-clicked with Always Allow All ON. Success-clear: pending == running version -> streak 0, lastUpdateFailure null, update_installed counted.
- node --check all JS; fresh asar verified in /tmp (1.0.13, PowerShell generator + matcher present, placeholder config, source package.json intact). Sign step fails on VM after pack as before; portable zip is the deliverable. No pwsh on VM, so the PowerShell script is content-asserted + reviewed, not syntax-checked by PowerShell itself.
- Deliverables: Muse-Multi-Setup-1.0.13-firebase.zip (real config beside exe verified inside, never in GitHub — user extracts over his folder once, app closed, because installed 1.0.11/1.0.12 apply is broken), Muse-Multi-Setup-1.0.13.zip (PLAIN release asset, placeholder config verified — parent publishes release v1.0.13), source zip.
- Next release after 1.0.13 is the end-to-end proof of the PowerShell apply on his PC.

## Version 1.0.14 (2026-12-14) — background auto-allow fix + force update (zero clicks)

Evidence (user log 2026-12-14, v1.0.13): three consecutive real approvals on Muse 1 all auto-allowed (Review->Approve, 3s delay) and returned to chat each time, but detection of the 3rd card lagged ~4m45s (card ~08:55Z, detected 08:59:33Z, auto-allowed in 3s) while he messaged from web — app background/occluded. REQUIREMENT (user, restated 2026-12-14 15:02): even while he works in Chrome or another app, Muse Multi running in the background must keep working and auto-allow by itself — window minimized to taskbar, fully covered, and unfocused; detection + auto-allow + return-to-chat must not depend on focus/visibility.

### Background fix
- Tile WebContentsViews, pop-out window and main window created with `webPreferences.backgroundThrottling: false`; layoutViews() re-asserts false for shown tiles and no longer throttles shown tiles while Settings is open (bounds-hidden only). Throttling remains for not-shown/failed/sleeping tiles (documented: background accounts do not auto-allow).
- Preload: MutationObserver on documentElement (survives body swap, covers portals), scans coalesced to max 1 per 400ms, 3s interval backstop, immediate scan on visibilitychange/focus/pageshow, alert throttle 5s with scheduled retry at window open. Rendered check = getClientRects + computed display/visibility (offsetParent is null for fixed cards); label fallback to control's own textContent when innerText layout is deferred while occluded. Main-process injected matchers synced (clickControl/clickApproval/pageState/clickReturnControl/listVisibleButtons/fillComposer).
- allow-detected log line now carries `[window: focused|unfocused/covered|minimized|hidden; page: visible|hidden]`.
- Scan cost: <=1 DOM scan/400ms/tile + 3s backstop; alerts <=1/5s/tile.

### Force update (user decision 2026-12-14 15:03, supersedes restart-on-click)
- Staged update installs + restarts AUTOMATICALLY after 10s grace countdown (env MUSE_MULTI_AUTO_INSTALL_DELAY_MS test hook) shown on update control + main-screen banner + auth button: "Updating to vX.Y.Z in Ns — Cancel". Cancel postpones to next check cycle / next launch; ready button remains for manual restart. Works pre-login and inside, background/minimized.
- Restart defers while auto-allow countdown/click/return-to-chat in progress (pendingCountdowns + new allowClickInProgress + returnInProgress), max ~60s then proceeds. VM test caught restart firing mid-click (countdown entry deleted before click finished) — fixed: entry stays until finishAutoAllow completes; manualApprove tracked too.
- Settings toggle "Install updates automatically (restart by itself)" default ON, persisted (autoInstallUpdates); OFF = previous ready-button behavior. Auto-download toggle unchanged.
- Failure honesty unchanged; one automatic attempt per staged version per launch (autoInstallAttempted set + install-failed guard); no tight retry loop.
- Updating TO 1.0.14 from 1.0.13 still needs his Restart click (force behavior arrives in 1.0.14); 1.0.14 is the PowerShell-apply end-to-end proof. From 1.0.14 onward zero clicks.

### Testing (VM Xvfb+CDP, fake-Muse; real Windows occlusion/apply + muse.ai unproven — user PC is the proof)
- Harness /tmp/mm114-test/harness.js: 24/24 PASS. Login gate (no tile loads pre-login), tiles together, update control visible, long Bangla label never detected, hidden-page timer probe (500ms interval ticked 6x/3.2s), card detected+auto-allowed+returned without refocus, Approve clicked, second consecutive cycle. Force-update: countdown pre-login, staged 9.9.9 auto-installed+relaunched no click, install replaced, firebase-config preserved; Cancel postpones past grace, ready button remains; toggle OFF ready-only; pending allow finished before restart; bad-marker apply rolled back, next launch install-failed honest, no retry loop.
- Caveat: Electron CDP has no Browser.getWindowForTarget / Emulation.setPageVisibilityOverride on this build, so true minimize could not be driven in VM; hidden behavior proven via timer probe + detection path + backgroundThrottling:false in source (3 creation sites). Real minimized/covered behavior proven on user PC.
- node --check all JS. Deliverables below; parent publishes release v1.0.14 (do not publish from build agent).

## Version 1.0.15 (2026-12-14) — sidebar Settings/Update, User ID + email change, update-restart login skip, PowerShell apply validated

User evidence: full-screen screenshot, ⚙ + update control pushed off the right edge by top-bar overflow ("stop putting icons in the corner"); 1.0.13->1.0.14 in-app apply apparently looped again (log pending); single-EXE installer delivered separately (GitHub Actions NSIS). Requests 16:15 User ID instead of email (both changeable), 16:16 no ID/password after an update restart.

### Sidebar placement
- #updateBtn + #settingsBtn moved into left sidebar under logo (.side-actions, full-width rows, "⚙ Settings" labelled, i18n settings key). Removed from top bar, not duplicated. Top bar overflow-proof: #status flex 1 1 120px min-width 0 ellipsis, other children flex none, wrap kept. Auth-screen update control unchanged; all update states/labels EN/বাংলা/Mixed unchanged.

### User ID / email change
- Settings -> Account (first section): current email, set/change username (sync.validUsername 3-30 [A-Za-z0-9._-], no @), change email (new email + current password; re-auth signInWithPassword, uid check, firebase.updateEmail accounts:update returnSecureToken; plain errors EMAIL_EXISTS / REQUIRES_RECENT_LOGIN / CREDENTIAL_TOO_OLD_LOGIN_AGAIN / INVALID_LOGIN_CREDENTIALS / INVALID_PASSWORD / INVALID_EMAIL / NETWORK / OPERATION_NOT_ALLOWED / TOO_MANY_ATTEMPTS / USER_DISABLED). Passwords never logged.
- Username in profile sync (sync.js ALLOWED_PROFILE_KEYS + build/sanitize; old profile without username never erases local) + local alias cache userData/muse-multi-alias.json {username,email}, written on username set / email change / profile download / successful login. Alias adopted only when its email matches the logged-in email.
- Login accepts Email or User ID (label + hint, create mode email-only): no-@ input resolves via alias cache only; unknown alias = plain "log in with email once here" error, no cooldown. Offline fallback uses resolved email. NO public username->email registry (would expose email); brand-new PC first login by email — stated in UI hint + README. Local-only mode: Login ID is the User ID, Account section explains, email/username controls disabled.

### Update-restart login skip (one-time token)
- writeResumeToken() only in applyStagedUpdate (restart actually begins: countdown expiry or manual Restart), only if logged in; deleted if spawnApply throws. Files userData/update-resume.json {sha256 tokenHash, loginId, email, username, targetVersion, expiresAt +15min, firebaseRefreshEncrypted} + update-resume.token (random 32B hex, mode 600). Never password. Refresh token only safeStorage-encrypted (DPAPI Windows) when available.
- consumeResumeToken() at startup always deletes both files; valid+unexpired+version==target -> tryResumeAfterUpdate: loggedIn synchronously, refresh Firebase session if possible, sync profile; refresh failure still enters local profile + plain syncStatus warning. Log "[update-resume] entered without password after update to vX". Invalid/expired/mismatch (failed apply, old version) -> normal login. Normal launches always ask password (standing rule).

### PowerShell apply validation + hardening
- pwsh 7.4.6 official tarball installed /tmp/pwsh on VM. Generated script: Parser::ParseFile SYNTAX OK; RUN end-to-end on Linux pwsh: success case (staging path with spaces+apostrophe "Shaon Yuvi's staging", install ...\Downloads\Muse-Multi-Setup-1.0.11-firebase, pid 0 guard, backup, rename-aside, preserve firebase-config/accounts, marker verify, result {ok:true}), missing-staging (result ok:false + relaunch attempted, exit 1), wrong-marker rollback (old exe/asar restored, result ok:false with reason). Only Linux artifact: Start-Process -WindowStyle unsupported on Linux pwsh (supported on Windows PS 5.1) — relaunch failure is caught+logged, never fatal.
- Hardening in buildPowerShellApplyScript: $ErrorActionPreference='Stop' + trap (log, Write-Result false, Relaunch, exit 1); Write-Result on EVERY exit path (success/rollback/early failures) to userData/update-apply-result.json {version,ok,error,at} (ConvertTo-Json, UTF8 no BOM); early failures relaunch previous version (except app-did-not-exit: no second copy); pid<=0 skips wait (Get-Process -Id 0 = System); Ensure-Dir via [IO.Directory]::CreateDirectory (New-Item -Path wildcard-interprets brackets); all other paths -LiteralPath, single-quoted with '' escaping; ExecutionPolicy Bypass -NoProfile spawn unchanged. JS updater-apply.js mirrors: --result, writeResult all paths, relaunch early failures, uncaught trap.
- main loadEventStore consumes result file exactly once: ok+version match = installed (streak clear); else failure streak+1 with error stored (events.js lastUpdateFailure.error) and shown in updateFailureMessage "Reason: ..."; pending marker fallback unchanged, no double count. prepareApply passes resultPath to staged+installed generators (old staged generator ignores extra opt safely).

### Testing (VM; real Windows PS5.1 apply + muse.ai unproven — user PC is the proof)
- Unit 21/21: validUsername matrix, profile carry/sanitize, PS assertions (trap/result/pid guard/no New-Item/ascii/spaces), firebase.updateEmail mock success+EMAIL_EXISTS.
- pwsh syntax + 3 run cases above.
- Electron Xvfb+CDP 42/42 (mock Firebase/Firestore + fake-Muse): create label Email, login label Email or User ID + new-PC hint, email login, sidebar controls present/not in topbar/labelled, visible + no top-bar clipping at 1600/900/700 (CDP device metrics), Account email shown, invalid username rejected, username saved + alias file + profile upload carries username, email change wrong-password/EMAIL_EXISTS/success + UI+alias follow, Review->Approve auto-clicked x4 tiles, long Bangla approve label never clicked, normal launch asks login, login by User ID resolves to new email, valid resume token enters without password + consumed + logged, expired token -> login + deleted, staged v1.0.16 force countdown on sidebar control -> zero-click apply, result ok, install replaced, resume token written with target+loginId, relaunch on old version -> login asked + token deleted + install-failed retry control honest.
- node --check all JS. Parent publishes release v1.0.15 (do not publish from build agent); installer EXE via GitHub Actions after push.

## Version 1.0.16 (2026-12-14) — TEST UPDATE: tile-scan diagnostics + diagnostics log auto-upload

Purpose: prove force update end-to-end on the user's PC (1.0.15 installed via EXE over 1.0.14; user approved a test update 16:42). Parent publishes release v1.0.16 (zip + Actions EXE); the app must download/install/restart by itself and skip login. Small, safe, diagnostic only — no new clicking behavior; force update, login skip, sidebar, username, background allow untouched.

Context: 2026-12-14 16:26 approval card in a side chat NOT auto-allowed on 1.0.14 because Muse 1 tile had a different conversation open (Hermes log: zero allow lines in the 1.0.14 session). Permanent fix (find pending approval account-wide, go approve, return) needs real Muse sidebar DOM evidence — pending user screenshot. v1.0.16 gathers that evidence from the log itself.

### Tile scan
- Main `runTileScan()` every ~60s (env MUSE_MULTI_TILE_SCAN_MS; first at min(15s, interval)): for each Always-Allow-ON account with a view and NO card currently detected (needsAllow/countdown/click in progress skips), log `[tile-scan] Muse N: path=<pathname> labels=[...]` — visible button/link labels via executeJavaScript (shadow DOM + same-origin iframes), deduped, max 40, each ≤60 chars, labels only. OFF accounts never scanned.
- Preload `maybeReportIndicators()`: when no approval hit, ≤1 check/3s, labels matching /review|approve|allow|pending|activity/i excluding exact Review, short approval labels and Always-allow toggles (known card), max 10, sent via `tile-indicator` IPC on set change or 30s resend (so turning Always Allow ON after the indicator appeared still reports; toggle-ON also clears main dedupe sig). Main logs `[tile-scan] Muse N: possible-indicator path=... labels=[...]` only for ON accounts, deduped 5 min per label set.
- Latest periodic + indicator line per account in statePayload diagnostics.tileScan; Settings → Diagnostics "Copy tile scan" (main-process clipboard IPC `copy-text` — renderer clipboard needs focused document and failed in VM; copied-feedback guarded against i18n re-render on state pushes).

### Diagnostics log auto-upload (user request 16:43)
- New `diagnostics.js` (pure, unit-tested): sanitizeLogLine(s) strips emails, URL query/fragment, Bearer/token=/api-key values, long hex/base64 blobs, exact known secrets (companion + session tokens), home-path user names; quoted labels truncated >60; line cap 500; tail cap 300. buildDiagnosticsDoc {version, updatedAt, platform, lines, eventSummaryToday}; tailHash change-only; isImportantLogLine (allow-detected/auto-allowed/install-failed/update fail-error; never diagnostics-upload's own lines).
- `firebase.uploadDiagnosticsDoc` PATCH `diagnostics/{uid}` (single doc overwrite). Triggers: after login + after update-resume, hourly (MUSE_MULTI_DIAG_HOURLY_MS), on quit best-effort (2.5s cap shared with event upload; quit bypasses rate cap, change-only still applies), ~30s after important line (writeLogLine hook; MUSE_MULTI_DIAG_DEBOUNCE_MS). Max ~1 write/5 min (MUSE_MULTI_DIAG_MIN_INTERVAL_MS) except quit. Guards: loggedIn + firebaseConfig + firebaseSession + toggle. Failure silent + status in Settings, retry next trigger.
- Settings toggle "Upload diagnostics log" default ON (state uploadDiagnostics persisted; EN/বাংলা/Mixed label+hint); OFF stops uploads; local-only mode: toggle disabled + plain note, nothing uploads.
- README carries the exact one-time Firestore rules line the user must paste so the assistant can read diagnostics only:
  `match /diagnostics/{uid} { allow read: if true; allow write: if request.auth != null && request.auth.uid == uid; }`
  Read public for that one sanitized doc only; everything else owner-only. Assistant then reads via Firestore REST with the web config.

### Testing (VM; real muse.ai/Windows apply/Firestore rules unproven — user PC + rules paste are the proof)
- Unit 21/21: sanitize email/query/bearer/secret/home-path/long-label/line+tail caps, doc shape, hash change-only, important-line + no self-trigger, uploadDiagnosticsDoc PATCH diagnostics/{uid} mock.
- Electron Xvfb+CDP 28/28 (mock Firebase/Firestore + fake Muse with Activity/Pending-approvals labels): title 1.0.16, Firebase login, diagnostics upload after login (sanitized, no email, eventSummaryToday), periodic tile-scan ON account with sidebar labels, possible-indicator logged, no scan for OFF account, Review->Approve auto-clicked, long Bangla label never clicked, allow lines trigger debounced diagnostics upload containing [auto-allowed], toggle ON/enabled, Copy tile scan, toggle OFF blocks + ON resumes, resume token enters without password, staged v1.0.17 force countdown -> zero-click apply + resume token written, local-only login + toggle disabled + note + zero uploads.
- node --check all JS. Parent publishes release v1.0.16 (do not publish from build agent); installer EXE via GitHub Actions after push.

## Version 1.0.17 (2026-12-14) — countdown loop + click-effectiveness + update guards

Evidence (user Firebase diagnostics log + screenshots 2026-12-14): (1) Muse 2 delay 5s, allow-detected every ~5.03s x118 (11:26:59Z-11:36:51Z), zero auto-allowed — handleAllow guard `needsAllow && !pendingCountdowns.has(id)` fell through while a countdown was pending and startCountdown cancelled+restarted it; delay == rescan interval so it never completed. (2) Inline chat Allow card auto-allowed twice (11:51:20Z, 11:51:54Z plain-allow) yet card stayed visible, re-detected ~5s; user's first manual click did not take (cursor not-clickable), second worked — likely first click only focused the WebContentsView. (3) Force update 1.0.15->1.0.16 from Program Files per-machine install: apply script never logged, app closed, no restart, EXE stayed 1.0.15 (Users ReadAndExecute). (4) Update check interval was 6h, release unseen for hours.

### Fixes
- Countdown: handleAllow ignores detections while pendingCountdowns/allowClickInProgress (throttled `[allow-ignored] countdown already running`); startCountdown returns false instead of cancelling an existing countdown. Cancel unchanged; distinct approval after completion fresh (fingerprint suppression unchanged).
- Click: focusTileView (webContents.focus(), focus state logged `[allow-click] ... [view focus: a->b]`) before clicking + before Review; plain cards mouse-first via probeApprovalCard (scrollIntoView, center coords, sendInputEvent move/down/up, path plain-allow+mouse); Always-allow toggle/button cards keep DOM clickApproval. verifyAutoClick after every auto click: wait 2.5s (MUSE_MULTI_CLICK_VERIFY_MS), probe same fingerprint; resolved = gone/Allowed/new card; still present = `[allow-click-ineffective]` + ONE retry with opposite method; still present = ineffectiveSuppress fingerprint 10 min (MUSE_MULTI_INEFFECTIVE_SUPPRESS_MS), stage click-ineffective, needsAllow/queue/banner kept, handleAllow suppresses re-detections (flag kept, throttled log), manual approve clears suppression.
- Update check: 30 min interval (MUSE_MULTI_UPDATE_CHECK_MS) + win focus check debounced 5 min (MUSE_MULTI_UPDATE_FOCUS_DEBOUNCE_MS, lastUpdateCheckStartedAt). Startup/manual unchanged.
- Writable guard: updater.isInstallDirWritable probe file; guardInstallWritable before force countdown (maybeScheduleAutoInstall) and in installUpdate (manual + download paths); blocked = status install-blocked, banner EN/বাংলা/Mixed updBlockedBanner ("Only for me" / run installer), auth button text, log `[updater] install dir not writable`, no quit/apply; check cycle re-probes and recovers to ready.
- Heartbeat: PS script + updater-apply.js write heartbeat first; prepareApply heartbeatPath in tmp, staged PS generator must contain HeartbeatPath else installed generator fallback; spawnApply returns prepared; applyStagedUpdate async waits <=5s (MUSE_MULTI_APPLY_HEARTBEAT_MS) before quit, else deletes resume token, clears pending, install-failed state, app stays open, log `[updater] apply heartbeat not seen`.

### Testing (VM; real muse.ai/Windows PS5.1 unproven — user PC is the proof)
- Unit 24/24: writable probe (root caveat: read-only dir still writable as root, skipped), PS heartbeat embedded/first, prepare/spawn heartbeat, source assertions (countdown guard, 30min, focus debounce, blocked state/banner, heartbeat abort).
- Electron loop 11/11: login, title 1.0.17, delay5 persistent card allowed once 6.0s (not looped, no duplicate), delay3/4 distinct cards, cancel stops, re-toggle allows, countdown-ignored logged.
- Electron ineffective 11/11: dom-dead card mouse-first trusted click, focus logged, plain-allow+mouse; never-resolving card mouse+DOM retry then suppression, event count stable 12s, Allow badge kept; heartbeat-abort (staged no-heartbeat apply in real asar) logged, app open, install untouched, failed state.
- Electron update 12/12: writable staged v1.0.18 force-applied + heartbeat seen + relaunch; non-writable install blocked banner, app open, no apply; heartbeat abort; periodic checks hit mock (3s env interval). Focus debounce unit/source-asserted only (CDP cannot flap real window focus reliably).
- node --check all JS. Parent publishes release v1.0.17 (do not publish from build agent); installer EXE via GitHub Actions after push. NOTE: updating TO 1.0.17 from a Program Files install still cannot self-apply (guard arrives in 1.0.17) — user needs "Only for me" reinstall once; from 1.0.17 onward blocked installs get the banner instead of silent close.

## Version 1.0.18 (2026-12-14) — NSIS silent-installer update apply + account-wide approval hunt

Evidence (user PC + Firebase diagnostics, 2026-12-14): force update 1.0.15→1.0.16 from Program Files and 1.0.16 portable→1.0.17 both downloaded/staged/counted down, app quit, detached PowerShell apply produced NO log lines, no relaunch, old version remained; Windows search then opened the old Program Files 1.0.15 copy and asked login. Separately, user clarified the missed-card case: he talks in a side chat, Allow arrives there, tile shows main chat, so no card enters tile DOM and auto-allow cannot detect it.

### Update apply redesign
- NSIS first: updater.pickExeAsset/assetUrls; checkViaRedirect/checkViaApi return exeAsset+zipAsset. downloadUpdateInBackground/installUpdate prefer EXE (downloadInstallerAsset: .partial -> rename -> validateInstaller MZ + >=1MiB), stagedUpdate {kind:'nsis', installerPath}; EXE missing/invalid/download fail logs fallback and uses zip staging {kind:'zip'}.
- Spawn choice: direct detached spawn of installer binary (updater.spawnInstaller, args /S --force-run, stdio ignore, windowsHide, cwd installer dir, ELECTRON_RUN_AS_NODE removed, unref). Justification: PowerShell -ExecutionPolicy Bypass -File from temp is exactly what AV/policy/job-object cleanup can kill and produced zero lines twice; cmd start/Explorer/schtasks add shell/registration moving parts and weaker pid verification. Direct NSIS binary is a normal installer process and its pid is verifiable.
- Verification/no silent close: applyNsisUpdate writes resume token + pendingUpdateVersion, spawnInstaller waits ~2s, watches spawn error/early exit, then process.kill(pid,0). Not alive = delete resume token, clear pending, install-failed plain state, log `[updater] NSIS installer not started ... app NOT quitting`, record failure, stay open. Alive = log pid, save state, quit after 600ms. NSIS runAfterFinish relaunches; resume token skips login only if target version landed.
- NSIS config: perMachine:false, runAfterFinish:true, deleteAppDataOnUninstall:false, oneClick:false, allowToChangeInstallationDirectory:true, shortcuts kept. NSIS route skips install-folder writable guard (installer installs per-user itself and migrates out of Program Files/portable). Zip fallback keeps writable guard + heartbeat guard.
- Diagnostics: state.diagnostics.install = installInfo() {exePath, installDir, packaged, version, warning, writable}; renderer Diagnostics + Copy diagnostics show running version/folder and bold warning for Program Files/portable/Downloads. README one-clean-install: close app, uninstall Program Files copy (no user-data delete), remove portable folder, install EXE Only for me, keep one copy, userData preserved.
- Update check unchanged: startup + 30min + focus debounce + manual; force countdown/Cancel unchanged.

### Account-wide pending approval hunt
- Trigger: Always-Allow-ON only, logged in, view exists, no card/countdown/click/return/hunt in progress. Strong labels /needs approval|needs review|pending approval|awaiting approval|approval needed|review needed/ hunt with 3min cooldown (MUSE_MULTI_HUNT_COOLDOWN_MS). Weak /new activity|unread/ only from tile-scan full-label source, first sighting baseline, later weak-label-set change hunts with 15min cooldown (MUSE_MULTI_HUNT_WEAK_COOLDOWN_MS). This baseline/source restriction was added after VM test showed persistent "Invite, new activity" + inconsistent indicator/tile-scan label sets would otherwise navigate on startup.
- Navigation: huntApproval remembers original URL in huntReturnLock + chatReturnState; captureChatReturnState returns lock so hunted chat cannot overwrite return target; returnToChatAfterApprove finally deletes lock; auto-approve failure deletes lock and leaves tile at card. huntClickChatsList clicks only visible strict labels exact "chats" or containing "open chat and side chats". huntClickPendingRow scans a/button/role button/listitem/option/li, visible only, own text <=160 chars, must match pending marker, smallest element wins. Up to 3 panel/row attempts, wait to HUNT_TIMEOUT_MS 45s for Review/Approve card; found = needsAllow + normal countdown/approve + return original. Abort/no row/timeout = delete lock, load original URL if changed, log `[approval-hunt]`. Never click unrelated chats/buttons.
- Caveat: real muse.ai sidebar/chats DOM unproven from VM (proxy-blocked). Strict-label best effort; every step logs [approval-hunt] for diagnosis. If real labels differ, tile-scan + hunt logs are the evidence for the next matcher update.

### Testing (VM; real Windows NSIS + real muse.ai DOM unproven — user PC is the proof)
- Unit 17/17: pickExeAsset/pickAsset/no-EXE fallback, assetUrls, validateInstaller accept/reject, spawnInstaller alive/instant-exit/missing, main NSIS kind/applyNsisUpdate/approval-hunt/return-lock markers, version 1.0.18, NSIS per-user+runAfterFinish.
- Electron Xvfb+CDP fake-Muse/mock-release 20/20: strong indicator hunt main->chats list->pending side-chat row->Review/Approve auto-allowed after 3s->return; no indicator = no hunt/navigation; strong indicator but no pending row = abort + return + no auto-allow; NSIS EXE asset staged, fake installer spawned+verified alive before quit, app exit 0, /S args received, resume token written; EXE 404 -> zip fallback, heartbeat seen before quit, app quit, new files installed, relaunch marker.
- node --check changed JS. Parent publishes release v1.0.18 (build agent must NOT publish); GitHub Actions installer EXE must be attached to release or NSIS route falls back to zip. User one-clean-install still required once because old Program Files/portable copies remain until removed.

## Version 1.0.19 (2026-12-14) — count ALL meaningful app events

User asked why ordinary activity did not show in Firebase, then said
"count all events". `events.js` now has a grouped catalog (64 counters:
App / Tiles and accounts / Allow / Update / Sync and diagnostics /
Companion / Settings) with per-account breakdowns, delay/layout/
companion-command breakdowns, grouped Settings Usage report + Copy
report, and the full counts in both the Firebase event summary and the
diagnostics document's `eventSummaryToday`. Legacy names (`auto_allow`,
`update_downloaded_auto`, `update_installed`, `update_fail`) stay in
sync beside canonical aliases (`auto_approve`,
`update_download_success`, `update_install_success/fail`,
`approve_fail`); pre-v1.0.19 days backfill the aliases on load.
`logout` is catalogued but reserved: there is no logout action in the
app yet, so it stays 0. Companion connect counts once per client per
run (state polls are not commands); companion commands count by fixed
type only. Diagnostics change-hash now includes the event summary
(minus the upload counters themselves) so counter-only changes flush
on the existing login/hourly/quit/important-event triggers without
self-triggered upload loops; event-summary upload counts itself before
snapshotting so its signature stays stable. No core allow/update
behavior changed.

### Event catalog (v1.0.19)

Daily counters, kept 30 days, per-account breakdown where relevant.
Counts, timings, and fixed labels only — never chat text, emails,
passwords, tokens, or URLs with query strings. Legacy v1.0.10 names
(`auto_allow`, `update_downloaded_auto`, `update_installed`,
`update_fail`) are kept in sync beside the clearer canonical names so
history stays comparable.

- **App:** `app_open`, `app_close`, `login_success`, `login_fail`,
  `logout` (reserved — the app has no logout action yet, so it stays 0),
  `update_resume_login`, `crash_or_hang`
- **Tiles and accounts:** `tile_load_success`, `tile_load_fail`
  (timeout/cert/crash/hang/other), `tile_reload`, `account_added`,
  `account_removed`, `layout_changed` (+ layouts used 1/4/6/9),
  `fullscreen_enter`, `fullscreen_exit`, `tile_focus`
- **Allow:** `toggle_on`, `toggle_off`, `always_allow_all_on`,
  `always_allow_all_off`, `delay_changed` (+ delay chosen 3s/4s/5s),
  `allow_detected`, `countdown_started`, `countdown_cancelled`,
  `auto_approve` (per account, + Always-allow toggle/button/plain path),
  `manual_approve`, `approve_fail`, `click_ineffective`, `click_retry`,
  `approval_hunt_start`, `approval_hunt_success`, `approval_hunt_fail`,
  `return_to_chat_success`, `return_to_chat_fail`
- **Update:** `update_check`, `update_check_fail`, `update_available`,
  `update_download_start`, `update_download_success`,
  `update_download_fail`, `update_countdown`, `update_install_start`,
  `update_install_success`, `update_install_fail`,
  `update_blocked_not_writable`, `heartbeat_abort`
- **Sync and diagnostics:** `profile_sync_success`, `profile_sync_fail`,
  `diagnostics_upload_success`, `diagnostics_upload_fail`,
  `event_summary_upload`
- **Companion:** `companion_connect` (once per client per app run),
  `companion_command` (by fixed type: allow / always_allow /
  always_allow_all / comment / other — comment text is never recorded)
- **Settings:** `settings_opened`, `username_set`, `email_changed`,
  `diagnostics_toggle_on`, `diagnostics_toggle_off`

Settings → Usage report shows the full catalog grouped (App / Tiles and
accounts / Allow / Update / Sync and diagnostics / Companion / Settings)
for today and the last 7 days, with per-account rows and Copy report.
The same counts ride in the Firebase event summary
(`users/{uid}/eventSummaries/{date}`) and in the diagnostics document's
`eventSummaryToday`, flushing on the existing triggers (login, hourly,
quit, important Allow/update events). Upload cadence is unchanged.

**Publish rule unchanged:** the parent publishes ONLY with the user's
permission. v1.0.19 was built, tested, zipped, and pushed to `main`;
the release was NOT published by the build agent.

## Version 1.0.20 (2026-12-14) — periodic Approval/Activity sweep + timestamped event log

Live evidence 2026-12-14: Muse 2 approval card in another chat, tile
showed a different chat; only weak indicator "Invite, new activity",
no hunt, no allow (baseline-only weak handling). Muse 1 hunt opened
the pending chat and timed out waiting for the card. User asked for a
periodic check of Muse's Approval/Activity options as a backup, and
for everything counted with date/time log for analysis/feedback.

### Periodic approval sweep
- Settings `approvalSweep` (default ON) + `approvalSweepMinutes`
  1/2/5 (default 2), persisted in state and synced in the Firebase
  profile (sync.js allowed keys). Scheduler tick in main.js:
  `startApprovalSweepTimer` on enterApp, per-account staggered
  `sweepNextAt`, env `MUSE_MULTI_SWEEP_MS` overrides interval (tests).
- `sweepApproval(id, reason)`: Always-Allow-ON only; skips on
  needsAllow/countdown/click/return/hunt/sweep in progress and when
  `pageState.typing` (focused composer with text). Remembers original
  chat (huntReturnLock), up to 3 approvals / 60s
  (`MUSE_MULTI_SWEEP_TIMEOUT_MS`): `sweepClickActivity` strict labels
  (exact activity/approvals/approval/review/pending approvals, else
  approvals word, else activity word; invite/unread/open-chat
  excluded) with chats-list fallback, pending-row click (existing
  hunt matcher), `waitForApprovalCard` scroll-to-bottom + label
  rescan, normal countdown/click-verify, `waitApproveSettled`, return
  to original chat in finally. Logs `[approval-sweep]`
  start/opened/found/approved/none/abort; counters
  approval_sweep_start/approved/none/abort (per account).
- Weak indicators now trigger `sweepApproval` sooner
  (`SWEEP_WEAK_COOLDOWN_MS` 60s from sweep end, env-overridable)
  instead of baseline-only; sweep toggle OFF = no weak sweep either.
- Hunt card-wait uses `waitForApprovalCard` with at least 20s
  (scroll + rescan incl. aria-labels).
- Caveat: real muse.ai Activity/Approvals DOM unproven from VM;
  strict-label best effort, [approval-sweep] logs are the evidence.

### Timestamped event log
- events.js: 68 counters; every counted event appends
  `{at, account, type, detail}` to `store.eventLog` (cap 2000, 30
  days, sanitized on load; detail fixed-label whitelist only).
  `recordCount(..., detail)`; detail=false suppresses the entry for
  legacy aliases counted beside canonical names (main recordEvents
  logs only the first). Tile load/auto-allow/layout/delay/companion
  recorders append with fixed details (ms, path, layout, delay, type).
- diagnostics.js: doc gains `recentEvents` (last 200, re-sanitized);
  main diagnostics hash includes recent events minus upload counters
  (no self-trigger loop). Settings Usage report lists recent events;
  Copy report (formatReport) includes last 50.

### Testing (VM; real muse.ai DOM + real Windows remain user-PC proofs)
- Unit 10/10: sweep counters/per-account, timestamped entries,
  alias suppression, detail whitelist, cap/sanitize, report section,
  diagnostics recentEvents sanitized+capped, sync sweep fields,
  main markers, version/partition.
- Electron Xvfb fake-Muse 3/3: pending entry in Activity (another
  chat) swept/approved/returned with timestamped sweep events;
  no-pending sweep returns, zero approvals; toggle OFF = no sweep.
- node --check all JS. Parent publishes ONLY with user permission;
  attach GitHub Actions installer EXE to the release or the NSIS
  update route falls back to zip.


## Version 1.0.21 (2026-12-14) — dynamic version label everywhere

Bug (Hermes verified on user PC): installed 1.0.20
(ProductVersion 1.0.20.0, %LOCALAPPDATA%\Programs\Muse Multi) but UI
showed hardcoded v1.0.19 in sidebar brand, page title and login card,
while status said up to date v1.0.20. User: update version display in
sidebar, login screen, everywhere.

Fix: single source of truth = `app.getVersion()` (package.json).
- preload-ui.js: `getAppVersion()` → `ipcMain.handle('get-app-version')`.
- renderer/index.html: title "Muse Multi", both brand `<small>` are
  `.app-version` with plain "Windows" fallback (no stale number).
- renderer.js: `applyAppVersion()` sets document.title + all
  `.app-version` labels; called from getAppVersion() on load and from
  every state payload (`version: app.getVersion()`, pre- and post-login).
- companion.js: `start(port, token, actions, version)`; page title/h1
  show the passed version (main passes app.getVersion()).
- main.js: eventStore initial sanitize version was hardcoded '1.0.20' →
  app.getVersion(). Settings/Diagnostics already dynamic
  (installInfo().version). Updater untouched (heartbeat/installer
  guards kept); 1.0.20 → 1.0.21 is the next NSIS force-update proof.
- Regression guard: grep over renderer/preload/companion/main finds no
  version literal outside comments; Electron Xvfb harness asserts
  title + both labels read v1.0.21 with login gate visible.
- Publish rule unchanged: parent publishes ONLY with user permission;
  attach the GitHub Actions installer EXE or NSIS route falls back to zip.

- Auto-update triggers added same version (user emphasis: update by
  itself whenever it comes online): startup pre-login (1s), after login
  (debounced), renderer window 'online' event -> 'network-online' IPC,
  main net.isOnline() 60s poll offline->online transition, window focus
  (5 min debounce), periodic 30 min. Every check logs
  [update-check-trigger] with its reason; online re-check bypasses
  debounce after a failed check; in-flight guard prevents duplicates.
  Force flow/guards unchanged (download, 10s cancel, silent NSIS,
  heartbeat, stay open with plain reason on failure, resume no-login).


## Version 1.0.22 (2026-12-14) — restart-free UI updates (remote UI bundle)

User requirement: minor updates (UI/layout/buttons/text/small features)
must appear inside the app WITHOUT restart or reinstall, like
server-driven apps. Engine/main-process changes still force-update
(silent NSIS, restart, no login). First install of 1.0.22 itself still
needs the normal auto update once; restart-free applies after that.

### Design
- New `ui-update.js` (in build files): manifest parse/validate
  {uiVersion, minAppVersion, sha256, size, notes}, semver compare,
  fixed-pattern own-repo asset URLs (constructed app-side from latest
  tag via github.com redirect route, same as updater; manifest can
  never redirect elsewhere), size+SHA-256 exact verify, own ZIP reader
  (stored+deflate) with whitelist html/js/css/png/svg/woff2, traversal
  guard, caps (50 entries, 2MB/entry, 5MB total), required
  index.html/renderer.js/styles.css. Storage userData/ui-bundle/
  <uiVersion>/ + active.json pointer (previous kept for rollback),
  staging userData/ui-bundle-staging/. Test hook
  MUSE_MULTI_UI_MANIFEST_URL (mock server only).
- UI-only publishing: upload new ui-bundle-<uiVersion>.zip +
  ui-manifest.json as assets on the CURRENT latest release (assets are
  mutable, no new tag) so the engine updater still sees its own
  version as latest and never force-restarts for a UI change. Normal
  engine releases carry a fresh bundle matching their renderer
  (initial bundle uiVersion 1.0.22 = first check no-op).
- main.js: instantUiUpdates setting (default ON, state + Firebase
  profile sync), resolveActiveUi at startup (cached bundle wins only
  if valid/compatible and not older than app; else bundled fallback),
  shell loads from bundle or bundled renderer, checkUiUpdate rides
  every engine-check trigger (start/login/online/focus/30min/manual),
  hot-swap reloads ONLY shell (tiles are separate WebContentsViews,
  login/layout/selection preserved via state re-push), defer while
  shell typing (renderer reports via shell-typing IPC) or countdown/
  click in progress (max 30s, logged), shell-ready ack with 10s
  timeout -> rollback to previous/bundled, did-fail-load rollback,
  toast via ui-updated IPC + lastUiUpdate in state, toggle OFF =
  bundled UI only + no checks. Logs [ui-update]; counters
  ui_update_check/downloaded/applied/failed/rollback (events.js,
  Usage report Update group); diagnostics doc + Settings show app
  version + UI version/source.
- Renderer: Settings App toggle + hint + version line (EN/বাংলা/Mixed),
  #uiToast, shellReady ack, typing report. Preload: toggleInstantUi
  Updates/shellReady/shellTyping/onUiUpdated. Future bundles MUST keep
  calling shellReady or they roll back by design.
- Tooling: scripts/make-ui-bundle.js + `npm run make-ui-bundle`
  (deterministic zip: fixed timestamps, deflate, CRC32 in ui-update.js).

### Testing (VM)
- Unit 15/15: semver, manifest parse/reject, URL pattern, zip
  roundtrip, traversal/whitelist/missing guards, mock-server
  checkAndStage good/up-to-date/minApp gate/hash-tamper/corrupt,
  active pointer, counters, diagnostics uiVersion, sync field,
  main markers/partitions.
- Electron Xvfb harness PASS: fake Muse + fake manifest server,
  login, publish UI 1.0.23 -> shell hot-swap, toast shown, login
  preserved, tile marker + server hit count unchanged (tile NOT
  reloaded); typing defer (1.0.24 waited, applied after typing
  stopped); tampered hash rejected keeping 1.0.24; toggle OFF back to
  bundled + blocks 1.0.26. Rollback harness PASS: no-ack bundle
  rolled back to bundled UI, login preserved.
- Caveat: real GitHub asset download + real Windows remain user-PC
  proofs. Parent publishes ONLY with user permission; release assets
  must include EXE + zip + ui-bundle-1.0.22.zip + ui-manifest.json.
