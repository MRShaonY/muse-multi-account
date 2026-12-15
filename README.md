# Muse Multi — v1.0.36 (Windows)

Up to 100 saved Muse accounts in one Windows window, behind one mandatory login. Lite: 1 or 4 shown tiles, other profiles sleep (login kept on disk), per-account Always Allow with 3/4/5-second delay, Always Allow All button, Firebase login + cloud profile sync (optional), per-account usage analysis, Chrome + Mobile Mirror companions, fully automatic updates (download, install and restart by itself, 10s cancel grace), and an account-wide pending-approval finder for cards waiting in another chat.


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

## v1.0.31 (2026-12-15, NOT published — parent publishes via updater/release channel)

Mirror recipient stability + keyboard fix (Hermes Android 14 emulator QA, 720x1280, v1.0.27 APK: pairing over 10.0.2.2 to localhost-only sample server without LAN ✓, 3 fixture profiles ✓, Bengali switch ✓, priority reorder ✓, cold restart reconnect ✓; no real accounts tested):

- **Root cause (recipient A→B):** the mirror page kept the selected recipient only in the live `<select>` value, keyed by numeric account id. After priority reorder + cold restart the page rebuilt the select and silently defaulted to the first account. v1.0.30 did not fix this.
- **Recipient = stable profileId, persisted:** selection stored in `mm-target-profile` (localStorage, survives APK cold restart via DomStorage), restored by profileId after reorder/reconnect/restart. If the selected profile disappears, the composer is disabled with plain "Select an account" / "একটি অ্যাকাউন্ট বাছুন" — never a silent switch. Send button names the recipient ("Send to Sample 1 (TEST)").
- **Keyboard:** mirror Pair/Send dismiss the keyboard (blur + scroll pairing controls into view); Android Connect hides the soft keyboard (`hideSoftInputFromWindow` + clearFocus) and the activity uses `adjustResize|stateHidden`, so pairing controls stay usable at 720x1280.
- **Versioned QA APK:** versionName 1.0.31 / versionCode 3, debug-signed sideload QA only (not Play Store, not phone-tested — emulator proof is Hermes'), SHA-256 checksum file beside the APK.
- Sessions/settings/toggles/partitions preserved; no permission/billing/cloud changes. Mirror suite 52/52 (reorder+restart recipient preserved, missing profile explicit selection, keyboard markers).
- Rollback: extract/reinstall v1.0.30 zip over the app folder (closed) or publish v1.0.30 as latest again; userData/logins/config/partitions untouched. APK rollback: reinstall previous debug APK.

## v1.0.30 (2026-12-15, NOT published — parent publishes with user permission)

Mirror/companion integration fix (Hermes Android QA: APK asked for server URL + pairing but port 4780 had NO listener; fixtures 34/34, no phone pass claimed):

- **Root cause:** the companion server bound `0.0.0.0` with no verified-listening state — Settings showed a pairing code generated before `listen()` succeeded, so a failed/busy port (or a copy that never entered the app) looked ready while nothing listened. No enable/LAN/test controls, no status, no paired-device list.
- **Server actually starts, localhost-only by default:** after login/app entry (and system resume if it died) the mirror server listens on `127.0.0.1:4780`; port busy walks 4781–4785 and Settings shows the REAL port. Settings → Companion shows Listening yes/no + host:port + error, Enable toggle (default ON), LAN toggle (default OFF; ON binds `0.0.0.0` with plain warning — same-Wi-Fi devices can open the pairing page, still need ID + one-time code), Test-mode toggle, pairing code only when listening, paired devices, emulator + LAN URLs, firewall note (allow Private networks only; app changes no permissions). Log: `[companion] listening 127.0.0.1:4780 (localhost only)` / `listen failed … (EADDRINUSE)`.
- **Host acknowledgment:** pairing returns `ackId`+`hostAckAt`, desktop shows "Device paired" notification + paired-devices list; every command returns `receiptId`+`hostAckAt` (also on deduped replay and in recentResults). Stable `profileId` (`muse-<id>` / `sample-N`) in mirror state/results.
- **Test-only pairing path:** Settings Test mode (or `MUSE_MULTI_MIRROR_TEST=1`) serves isolated Sample 1–3 inert profiles only — real accounts/cookies/tiles never read or touched; pair with ID `test` + the Settings code; approve/message/priority act on fixtures, labelled TEST in UI/state/logs.
- **Offline/retry UI:** mirror page + Android APK show plain "Server unreachable" + Retry, pending command stays queued and resends with the same idempotency ID on reconnect/online (no duplicates). APK prefills emulator URL `http://10.0.2.2:4780/mirror`, versionCode 2 / 1.0.30, debug-signed sideload only.
- **Safe local-only enable steps (Hermes):** 1) Open Muse Multi, log in. 2) Settings (left sidebar) → Advanced ON → Companion: Enable ON; confirm "Listening 127.0.0.1:4780". 3) Emulator: turn LAN ON (or `adb reverse tcp:4780 tcp:4780` and use `http://127.0.0.1:4780/mirror` in the emulator); APK URL `http://10.0.2.2:4780/mirror`. 4) For QA without real data turn Test mode ON, pair ID `test` + code from Settings; expect Sample 1–3 + host ack. 5) Real phone: LAN ON, same Wi-Fi, use the Wi-Fi URL shown in Settings; Windows Firewall → allow Muse Multi on Private networks only. 6) Turn LAN/Test OFF when done. No public exposure: never port-forward 4780; outside home use Tailscale/tunnel.
- Sessions/settings/toggles/partitions preserved; no permission/billing/cloud changes. Mirror suite 45/45 (localhost bind, health, ack, stable IDs, test isolation) + desktop regression markers; real phone/emulator pass still Hermes proof.
- Rollback: extract/reinstall v1.0.29 zip over the app folder (closed) or publish v1.0.29 as latest again; userData/logins/config/partitions untouched.

## What's new in v1.0.29

Tile-paint fix (Hermes live v1.0.28: return-to-chat fast and "Term" gone, but ALL 4 shown tiles showed only the shell placeholder "Muse is running in this tile" for over 100 seconds while the logs said loaded/visible/attached — and the watchdog's reattach/repaint never fixed it):

- **Healthy tiles are never reattached again.** The old watchdog removed and re-added every shown tile view every 60 seconds (and on shell load, window events, layout change, settings close, UI swap), toggling visibility each time. On Windows that can kill a child view's paint surface — all 4 tiles blanking together while every check read "healthy" fits exactly. Now a healthy tile is only asserted in place (bounds + visibility). A view is re-added only if truly detached/below the shell, recreated only if missing/crashed (same login partition), and bounds drift is repaired without touching the view hierarchy.
- **The placeholder test was lying.** Every loaded tile body contained the placeholder text under the native view, and the app detected "placeholder showing" by searching its own page text — always true once loaded, so the placeholder timer grew forever and kept triggering the reattach loop. A loaded tile body is now empty (text only while loading/sleeping/failed), the placeholder timer is real (0 when loaded), and paint is checked properly in the main process with a throttled `capturePage()` thumbnail (`paint=ok/blank/unknown` in the log; a blank capture gets one repaint nudge, never a recreate loop).
- **Windows paint guards:** native window occlusion calculation disabled (`CalculateNativeWinOcclusion`), white tile background, repaint invalidate after bounds changes, renderer rects clamped as CSS px = DIP (no DPI multiplication, `scaleFactor` logged), and child-order checked in layout.
- **Evidence in the log:** `[tile-view] state` per shown tile now carries bounds, scaleFactor, childIndex/childrenCount, attached, visible, real placeholderMs, paint state and removeCount — a healthy tile's removeCount must stay frozen.
- Honest caveat: proven on the VM fake-Muse harness only (composite X screenshot shows the 4 fake page colours painted in the tile areas; muse.ai is proxy-blocked there, and Windows compositor paint cannot be proven in a Linux VM). Real proof is the Hermes regression on the user PC. This build was NOT published by the builder; parent publishes with user permission.

## What's new in v1.0.28

Desktop priority fix (Hermes live v1.0.27: Muse 1 Failed with repeated 60s return-to-chat timeouts restoring `chrome-error://chromewebdata/`; 3 shown tiles Loaded but showing the "Muse is running in this tile." placeholder; Muse 4 labelled "Term"):

- **Never restore an error page.** Only a verified https muse.ai URL from a successful load is remembered as last-good (chat URL preferred). `chrome-error://`, `chrome://`, `about:blank`, `data:`, `devtools:` and any non-muse.ai URL are refused everywhere a return target is captured or restored. A sweep/hunt that finds the tile on a bad page recovers to last-good/home and aborts that cycle instead of looping. One navigation at a time per account (sweep/hunt/return lock, skips logged), return timeout max 20s then plain log + home recovery, stale timers cancelled, and a successful muse.ai load always clears Failed.
- **Placeholder tiles repair themselves.** The tile watchdog now verifies each shown tile actually painted — view attached, bounds correct, visible, webContents alive, URL is muse.ai — not just bounds drift. A placeholder exposed over 5 seconds (or any broken check) recreates/reattaches the view in the same partition and reloads the last-good URL. `[tile-view] state` lines (bounds/visible/URL host+path/crashed) go to the log and diagnostics.
- **Generic words are not account names.** "Term"/"terms" and short generic nouns are blocklisted; the composer-adjacent label must be distinctive (contains a digit like MD 02, mixed-case like AiSolution, or length ≥5 with a capital) and stable across 2 scans. Every accepted name logs its source. Cached false names clear on startup; manual renames untouched; otherwise the honest "Muse N" shows.
- Honest caveat: proven on the VM fake-Muse harness (31/31) only — muse.ai is proxy-blocked there. Real Windows/muse.ai proof is the Hermes regression on the user PC. This build was NOT published by the builder; parent publishes with user permission.

## What's new in v1.0.27

- **Account names stick — and chat text is never a name (Hermes QA v1.0.26).** Two live failures: Muse 1/2 fell back to generic (AiSolution / MD 02 lost by the too-strict v1.0.26 corroboration rule), and Muse 4 was misnamed "for" from assistant/chat text. Now: assistant/chat/sender labels are excluded as identity sources entirely. Identity comes only from stable sources (profile/avatar/tooltip/header/storage/meta/title — applied at once) plus the composer-adjacent label (the label after Message/Attach/Dictate, e.g. "Dictate a message" → "MD 02") only when it is distinctive (2–40 chars, has a letter, not a sentence, not blocklisted — blocklist now includes single common words: for, the, and, with, from, this, that, …) AND stable across 2 consecutive tile-scans. A first sighting schedules the rescan so the second scan actually happens. A verified name is preserved once accepted (auto detection never replaces it; manual rename still wins); otherwise the sidebar/tile honestly show "Muse N". False saved auto names are cleared on startup/profile download.
- **Cloud config: one paste lasts forever.** Startup auto-imports a valid `firebase-config.json` found beside the exe / in the app folder / resources into userData (overwriting a placeholder there — the old copy-only-if-absent rule could lose it again on the next installer update). The dashboard banner's Set up button opens Settings → cloud setup, scrolls to it and focuses the paste box; after paste + one login, diagnostics upload resumes (mock-verified end to end). The Firebase session refreshes on app entry, update resume, system resume and window focus (near-expiry sessions refresh instead of failing uploads).
- **Lite: 100 saved profiles, 1–4 active views.** Up to 100 accounts can be saved (sidebar search + paged list, add/remove in the simple UI; ids/partitions are never reused). Only 1 or 4 tiles are shown (old 6/9 layouts clamp to 4). Hidden Always-Allow-ON accounts no longer all stay live: they wake in rotation (layout 4 → 1 wake slot, layout 1 → up to 3; peak live views = shown + wake slots), run their approval check (direct detection + tile-scan + full sweep), then sleep — view closed, login kept in its `persist:muse-<id>` partition. Hidden OFF accounts have no view at all. Shown tiles stay live (no idle sleep). Honest trade-off: with very many hidden ON accounts the rotation cycle is longer than the check interval; the `[lite]` log line names the cycle estimate. Diagnostics RAM now carries per-view MB plus Lite counts (saved/shown/live/hidden-awake/sleeping) so RAM scales with live views, not saved profiles.
- **Simple UI polish + sidebar toggle clipping fixed.** Main screen stays accounts + Always Allow + layout + update (search/add/remove are part of accounts and visible in simple mode; extras behind Advanced). Account rows no longer compress and clip the Always Allow toggle below the row at 4-tile layout.
- **Mirror hooks wired (companion.js /mirror).** Pairing enforces the Muse Multi ID shown in Settings → Companion (pairing code + expiry shown there, one-time, 10 min), priority up/down really moves the account, mirror message fills the composer and presses Send in the laptop tile (verified cleared; sleeping tiles wake first and sleep again), stable persisted laptopId, and Settings has New pairing code + Revoke paired devices buttons. No Muse cookies/tokens/passwords ever leave the laptop (see `mirror/PROTOCOL.md`).
- Honest caveat: real muse.ai name labels, real Firebase write after paste, and real Windows RAM/sleep behaviour still need the user-PC proof; this build was NOT published — prepared only, parent publishes with user permission.

## What's new in v1.0.26

- **False account names fixed (Hermes live test v1.0.25).** Muse 1 = AiSolution and Muse 2 = MD 02 were correct, but Muse 3 became "Scheduled task" and Muse 4 became "you" from chat-area assistant labels. Generic/chat-derived labels are now blocklisted (you, assistant, scheduled task, main/side chat, idle, working, browser, review, approval, activity, feed, ideas, goals, library, more, message, reply, call, invite, new activity, open browser, stop task, and more; labels containing task/chat/review/approval words are rejected unless profile-sourced; wrapped labels like "Scheduled ta k" are caught too). Assistant/composer labels only apply when corroborated by a stable identity source (profile/avatar/tooltip/element/storage/meta/title) or stable across scans at least 60 seconds apart — otherwise the sidebar falls back to "Muse N". Already-saved false auto names are cleared on startup/profile download (manual renames untouched).
- **Diagnostics upload on update resume + dashboard banner.** Hermes live: diagnostics upload failed on update resume and no cloud banner appeared on the dashboard. Root cause: the banner condition required a Firebase config, so a config-missing copy showed nothing. The banner now shows on the dashboard whenever logged in without a cloud config ("Cloud login not set up…", Set up button opens Settings paste-config) or without a session ("Cloud login expired…", Log in button). Entry/resume always logs `[diagnostics-upload] attempt on entry … config yes/no, session yes/no` and forces the upload attempt; failures stay pending with retry, never silent.
- Sweep remains Always-Allow-ON only (verified live: sweeps ran only for Muse 1 and 2 at 2/11 ON). No real approval was tested in that report.
- Honest caveat: real muse.ai name stability and the real Firebase write after config paste still need the user-PC proof; this build was NOT published at Hermes/user instruction — fixes prepared only.

## What's new in v1.0.25

- **Cloud config missing on the installed copy — root cause of the diagnostics silence.** Real diagnostics from the user PC (v1.0.24): "Profile sync: not configured. Add firebase-config.json" — NSIS installer updates replaced the app folder, the config that lived beside the old portable exe was lost, and a userData copy was never made (the v1.0.24 copy-to-userData only fires when a config is found at startup). Fix: Settings now shows a plain **"Cloud login not set up"** section in the simple UI (not hidden behind Advanced) with **"Set up cloud login (paste config)"** reachable while logged in; one paste saves to userData forever, updates never lose it, then the banner asks for one login to resume sync + log upload. Startup still searches userData + app folder only. The real config is never embedded in public releases.
- **Firebase session survives update-resume.** The refresh token is now kept encrypted in userData (safeStorage/DPAPI, AES-256-GCM fallback when safeStorage is unavailable — never plain), refreshed silently on every app entry/resume (`[firebase-session] present/refreshed/missing` in the log), rotated tokens persisted. If the session is truly gone, a plain banner says "Cloud login expired — log in once to resume sync and log upload" with a Log in button (login overlay over the running app, cancel returns; app use never blocked); pending diagnostics/event uploads flush after re-login. Settings → Diagnostics shows cloud config yes/no + Firebase session yes/no + last upload error.
- **Account name from the visible assistant label.** Screenshots show the name inside the chat UI ("AiSolution" under the avatar, "LinkedIn Engagement" tooltip) and real tile-scan labels end with the name right after the composer controls ("Dictate a message", "MD 02"). Detection now also scans chat-area assistant identity labels (sender/author/assistant elements, avatar-adjacent name chips) and the label immediately after composer controls in scan order, ranked below profile/tooltip and above storage, same strict validation (composer/control words rejected). Applied to the sidebar immediately; manual rename still wins.
- **Bottom nav is Chat / Feed / Ideas / Goals / Library / More** (real labels from user-PC diagnostics — there is NO approval/history button). The sweep now opens **More**, logs its menu labels (`[bottom-nav] more-menu labels=[...]`), clicks an Activity/Approvals/History entry there, and also checks the **Goals** page for pending approvals. Feed/Ideas/Library are never clicked; return is via Chat.
- Honest caveat: the More-menu contents and Goals page on real muse.ai are still unproven from the VM; the menu-label log line from the real PC settles them. First entry after this update needs the one config paste + one login if the config is still missing.

## What's new in v1.0.24

- **Diagnostics upload failures are no longer silent.** Live failure: the Firebase diagnostics doc stayed stale at v1.0.18 through 1.0.20→1.0.23 updates and logins — the upload error was swallowed by a bare catch with no reason anywhere. Now every attempt logs its result plainly (`[diagnostics-upload] ok/failed … HTTP 403 — PERMISSION_DENIED — …`), Settings → Diagnostics shows last OK/failed time + reason + attempt count, failures retry with backoff (1m → 5m → 25m → 1h), a 401/403 forces one Firebase session refresh and retries the write once, a missing/placeholder config says plainly "Cloud login not configured on this copy", toggle OFF logs as skipped, and a valid config found beside the exe is copied into userData once so installer updates can never lose cloud login.
- **Account-name detection broadened + instrumented.** Real names (MD02, AiSolution, LinkedIn Engagement) did not appear after 1.0.23 — detection missed the real muse.ai DOM. Candidates now also come from avatar `title`/img `alt` (hover tooltip), tooltip elements, display-name testids/classes, header heading, meta tags, and sessionStorage name fields, ranked profile-area first, still strict (2–40 chars, no email/@, no chat sentences). Every distinct candidate set logs `[account-name] Muse N name candidates=[...]` (names only) so diagnostics shows what the real page offers. Scans run on load, on tile-scan/sweep, and every 5 minutes. If no name is detected, Settings says to double-click the account in the sidebar and rename once — manual rename persists and syncs, and always wins.
- Honest caveat: where muse.ai actually keeps the display name, and the real Firebase write failure reason on the user's PC, are unproven until the candidate/status lines land in diagnostics; v1.0.24 is the instrument that makes both visible.

## What's new in v1.0.23

- **Bottom-nav approval sweep (full coverage).** The periodic approval check now uses Muse's real bottom navigation (chat / approval-history / ideas / tasks / apps / settings). Buttons are identified by aria-label/title/text first; all bottom-nav labels are logged once per account (`[bottom-nav] labels=[...]`) so the real names reach diagnostics. If the buttons are icon-only (no letters), a logged position fallback is used (2nd icon = approval/history, 1st = chat, per the user's screenshot) and the landing page must verify as approval/history/activity before anything is clicked — otherwise that place is aborted and the tile returns to chat. Settings/grid/ideas/lightbulb/menu are never clicked. Each Always-Allow-ON account is checked in order: (1) current chat card, (2) bottom-nav approval/history pending entries, (3) chats/side-chats list entries with unread/needs-approval markers (opened, approved, returned), (4) Activity if distinct. Passes repeat until a full pass finds zero pending, or max 5 approvals, or 90 seconds; then it returns to the original chat and verifies the composer. Every place is logged: `[approval-sweep] place=chat|bottom-nav|side-chats|activity found=N`. A found pending is never left unapproved unless click verification fails — then it is logged plainly and retried next sweep. Skips while you are typing or a countdown is running.
- **Tile view recovery.** A loaded tile that showed only "Muse is running in this tile." (view not painting/positioned) is now repaired automatically: the renderer reports each tile body's real rect, main positions views from those rects, a 10-second watchdog compares expected vs actual bounds/visibility and fixes drift, and after sweep/hunt/layout change/update restart every shown tile's bounds+visibility are re-asserted. Recoveries log `[tile-view] recover ...` and count in the usage report (`tile_view_recovered`, `bottom_nav_sweep`).
- **Hidden Always-Allow accounts auto-approve too.** Layout 4 shown with Muse 6–10 hidden but Always Allow ON: hidden ON accounts get live offscreen views (staggered load, RAM guard: ON accounts only) and a rotating sweep in groups of 4, one group per periodic-check interval (default 2 min), so each hidden ON account is checked at least every ~4–6 minutes; weak-indicator accounts are checked immediately. Shown tiles/layout are never touched and hidden views never steal focus. Always-Allow-ON accounts automatically sort to the top of the sidebar (stable order; shown tiles stay as you chose). Logs: `[hidden-account] check/approved`, `[hidden-account] rotation group=[...]`. Background/minimized: already true since v1.0.14 for shown tiles (background throttling off, main-process timers); v1.0.23 extends it to hidden accounts and to bottom-nav detection in a minimized/0×0-viewport window.
- **Muse account names.** Each account's name set inside Muse (e.g. MD02, AiSolution, LinkedIn Engagement) is detected after tile load from profile/avatar labels, header name elements, title patterns or profile local-storage fields (strict — no chat-text scraping, no emails), stored per account, synced in the Firebase profile, and shown in the sidebar + tile header with a small "Muse N" secondary label. A manual rename always wins over detection (`nameSource: auto|manual`); a login/no-name page keeps the last name. Logged as `[account-name] Muse N -> <name>`.
- **Diagnostics upload gap fixed.** The sanitized diagnostics log now uploads on every app entry (login, update-resume entry, after update restart), on version change (last-seen version persisted), and via an hourly timer that survives restarts (last-upload time persisted in userData; stale >1h uploads at entry). Debounce/change-hash can no longer suppress version-change/app-entered uploads; if no Firebase session exists yet the upload is saved as pending and retried instead of silently dropped. Settings toggle OFF still blocks all uploads.
- **Lite/simple mode (default) + RAM numbers.** The main screen now shows only accounts, Always Allow, layout and update status. Priority, comments, companion, diagnostics detail, search, language/theme, delay selectors and other extras live behind one **Advanced** toggle in Settings (EN/বাংলা/Mixed labels; the choice is remembered and synced). No feature was removed. Hidden OFF accounts have no view at all; hidden ON accounts are offscreen with throttled rotation; only shown tiles are live otherwise. Diagnostics now carries per-tile RAM from Electron process metrics (sanitized numbers only, `[ram] shell …MB, total …MB, Muse 1 shown …MB, …`) so heaviness is data, not a guess.
- Honest caveat: the real muse.ai bottom-nav aria-labels and DOM are still unproven from the build VM (muse.ai is proxy-blocked there); the first `[bottom-nav] labels=[...]` line in diagnostics from the real PC settles the real names. Real Windows minimized/hidden/RAM behaviour likewise needs the user-PC proof; VM fake-Muse harness results are in HANDOVER.md.

## Login (mandatory — one ID, one password)

- **First run:** create your one login (ID + password, at least 8 characters, typed twice). **Every later launch** asks for it. There is no skip and no backdoor: no Muse view loads and nothing in the app works until you log in. Wrong attempts get a growing wait (2s, 4s, 8s… up to 30s) so guessing is slow, but you are never permanently locked out.
- The password is stored only as a salted scrypt hash in the app's userData folder (`muse-multi-login.json`) — never plain text, never in this repo.
- **With Firebase configured** (see Profile sync below), the login is your email + password verified by Firebase Authentication, and your profile syncs. The same email + password on another PC opens the app there with the same profile. A hashed copy is cached locally after a successful Firebase login so you can still enter when offline — same ID, same password, never two passwords to remember.
- **Without Firebase**, the login is local to this PC. The same ID + password works on another PC, but the profile there starts fresh until Firebase sync is set up. The create screen says so plainly ("This copy has no cloud sync…").
- **"I already have a login" is always there (v1.0.9).** The login/create toggle shows on the first screen whether or not Firebase is configured — existing users can always switch to Log in. (Before v1.0.9 the toggle only appeared with Firebase configured, so a fresh plain copy showed only "Create your login".)
- **Set up cloud login by pasting the config (v1.0.9).** A copy installed from the plain public release has no Firebase config (the public download can never carry your real one). On the login screen, **"Set up cloud login (paste config)"** lets you paste your `firebaseConfig` once — the whole `{...}` part, with or without the `const firebaseConfig =` wrapper. It is saved in userData (survives in-app updates), takes effect immediately with no restart, and then you sign in with your existing email + password and your profile downloads. One time per PC.
- **User ID (username) login (v1.0.15).** Settings → **Account** lets you set/change a User ID (3-30 characters: letters, numbers, dot, underscore, hyphen) and change your login email (new email + current password). After that, the login screen accepts **Email or User ID** — either one with the same password. The User ID syncs in your Firebase profile; each PC keeps a small local alias cache mapping it to your email. Honest limit: on a **brand-new PC, log in with email once first** — the profile download then teaches that PC your User ID, and it works there from then on. (A public User ID → email registry would expose your email to anyone, so it is deliberately not built.) In local-only mode your Login ID already is your User ID; the Account section says so.
- **Update restart does not ask the password (v1.0.15).** Normal launches always ask, as above. But when an update installs and restarts the app by itself, you come straight back in — no ID/password. Before the restart, the app writes a one-time resume token (random, hashed, ~15-minute expiry, never your password); the next launch consumes and deletes it, and only enters without password if the new version really landed. Cancelled/postponed updates write no token; a failed install, expired token or any normal launch asks the password as before.
- This login replaces the old optional PIN lock — there is exactly one gate now.

## How it works

- Each account is a separate Electron `WebContentsView` with its own session partition (`persist:muse-1` … `persist:muse-40`). Cookies/logins are fully separate. Log in once per tile and it stays logged in.
- `muse.ai` is loaded directly in the view, NOT in an iframe (Muse blocks iframe embedding).
- Allow is detected by `preload-allow.js` — when an approval control appears on a Muse page, the app flashes that tile and brings it to the front (unless Always Allow handles it). This is heuristic DOM watching; Muse has no official API. If Muse changes its approval UI, update `matchesKind()` in `preload-allow.js` and `clickControl()` / `tryAutoAllow()` in `main.js`.

## Always Allow (the main feature)

- Per-account toggle, default OFF. Turn it ON once for an account and every time that account asks Allow, the app waits the chosen delay (3, 4 or 5 seconds, default 5s) and clicks the Allow button automatically — **only when Muse actually shows a real Allow/Approve button**. A countdown shows in the tile and you can Cancel that one auto-allow.
- **"Always allow" is preferred when Muse offers it (v1.0.8):** approval cards often show an Always allow toggle/option beside plain Allow. The app now uses it: an OFF Always allow toggle is turned ON first (and verified), then Allow is clicked; a separate "Always allow" button is clicked instead of plain Allow; with no Always allow option it clicks plain Allow exactly as before. A toggle that is already ON is never touched. This stops the same approval coming back again and again. Which path was taken is logged (`allow-path: always-allow-toggle-on / always-allow-button / plain-allow` in `muse-multi.log`). The manual Approve button follows the same preference.
- **Works in the background (requirement, v1.0.14):** while Muse Multi is running, detection + auto-allow + return-to-chat keep working even when the window is **minimized to the taskbar, fully covered by Chrome/another app, or unfocused** — you do not need to look at it. Shown tiles are created with Chromium background throttling off, the approval scan is MutationObserver-driven (400ms-coalesced) with a 3s backstop interval, and opening Settings no longer pauses detection. (Tiles not shown in the grid and sleeping tiles still do not auto-allow.) Fixed after a real log showed a card detected ~4m45s late while the app was in the background.
- **Pending approval in another chat (v1.0.18):** if the tile shows the main chat while Allow is waiting in a side chat (or the reverse), Always Allow now hunts for it account-wide. A strong indicator ("needs approval", "needs review", "pending approval", "awaiting approval", "approval needed", "review needed") starts a hunt, at most once per 3 minutes per account. Weak activity labels ("new activity" / "unread") are baselined on first sighting and only hunt when the weak-label set later changes, at most once per 15 minutes, so persistent sidebar UI does not cause repeated navigation. The hunt remembers the original chat, clicks only the strict chats-list control ("Chats" / "Open chat and side chats"), then only a small row/control whose own text carries a pending-approval marker. It never clicks unrelated chats or buttons. When the Review/Allow card is found, the normal delay/countdown/approve flow runs and the tile returns to the original chat. If no marked chat/card is found, it aborts and returns to the original chat. Every step is logged as `[approval-hunt]`. Honest caveat: the real muse.ai sidebar DOM cannot be proven from the build VM; matching is deliberately strict-label based, and the log shows exactly where a real hunt stopped.
- **What auto-allow CANNOT do:** answer a question Muse asks in plain text. If Muse writes "Was this you? ... I won't do anything until your answer comes" and waits for a typed reply, there is no button to click — nothing can be auto-approved, and the app now says so plainly on the tile and in the queue ("No Allow button found — reply in the chat") instead of leaving "needs Allow" hanging. The same applies to the manual Approve button: it reports "no button found" instead of failing silently.
- Big **Always Allow All** button in the top toolbar: one click turns Always Allow ON for ALL accounts (green, ON · 10/10), click again to turn all OFF (grey, OFF · 0/10). If only some are ON it shows PARTIAL (amber).
- Every auto-allow is logged with time and delay (Auto-Allow log panel). If the button is not found (Muse changed its UI), it falls back to the manual Allow flow and notifies you.
- **Manual Approve button (fix, 2026-12-10):** every tile that needs Allow now has a green **Approve** button in its header, and every row in the Allow queue has one too (plus one in the yellow banner). It clicks the Allow button inside that account's Muse page and tells you whether it worked — if no button is found, the request stays waiting and a banner says so. This exists because v1.0 had no in-app Approve button at all: the tile only said "Allow needed — approve it", so the user had to click inside the Muse page.
- **Always Allow turned ON after a request arrived (fix, 2026-12-10):** if an Allow request was already waiting (it arrived while Always Allow was OFF) and you then turn Always Allow ON for that account (or ON for all), the countdown now starts immediately with that account's 3/4/5s delay. Before this fix the pending request was never auto-allowed.
- **Broader button detection (fix, 2026-12-10):** the app now recognises any visible button whose text, aria-label or title *contains* "allow" or "approve" (label under 60 characters), not only buttons that say exactly "Allow"/"Approve". Detection is still heuristic — if Muse renames the button entirely, update `matchesKind()` in `preload-allow.js` and `clickControl()` / `tryAutoAllow()` in `main.js` (keep the two in sync).
- **Deeper detection (fix, 2026-12-10, round 2):** the scan now also pierces open shadow DOMs, looks inside same-origin iframes, reads `<input>` button values (they have no innerText), and clicks with a full pointer sequence (pointerdown → mousedown → pointerup → mouseup → click) instead of only `el.click()`, so frameworks that gate on pointer events react too. This round was needed because Always Allow was ON *before* the request arrived and still nothing was clicked — the failure was in detection or in the click itself, not in the toggle.
- **Strict detection, no false positives (fix, 2026-12-10, round 3):** the matcher now ONLY fires on a real clickable control (`<button>`, `[role="button"]`, `<input type="button|submit">`) whose OWN label contains "allow" or "approve". The old matcher also fired on the words "confirm" / "waiting for approval" and on bare links — and it flagged a plain chat question as "Allow needed" when there was no button at all. A flag now means "button found". (The scan still pierces shadow DOMs and same-origin iframes.)
- **"Review" two-stage flow (fix, 2026-12-10, round 4) — the real root cause:** user photos proved Muse's approval UI is NOT an Allow/Approve button. The chat shows "A task needs review" with a **"Review"** link, and only AFTER clicking Review does an Approve/Decline detail appear. All three earlier rounds assumed the button says Allow/Approve, so the matcher never saw Review and the app said "No Allow waiting" while the user approved manually. The matcher now also recognises a control whose OWN label is exactly "review" (case-insensitive; `<a>` is a candidate for Review only, since it is a text link), and auto-allow runs in two stages: click an Allow/Approve button directly if one is visible, otherwise click "Review", then poll up to ~5s for the Approve button to appear and click it. The manual Approve button runs the same two-stage flow. Both stages are logged (e.g. "Review → Approve") and the Detection debug panel records the matched label and the stage reached. If Review was clicked but no Approve button appears within 5s, the request stays flagged and the tile/queue say plainly "Review opened — no Approve button appeared yet; approve it in the chat" instead of silently clearing.
- **Return to the chat after an approval (fix, v1.0.7):** the loop is approval request → auto approve → back to chat → next request → auto approve → back to chat. The app remembers the chat URL before clicking Review, then after Approve it returns and VERIFIES the tile is really back on the chat (composer visible, permission page gone), escalating as needed: history Back (checked after each step), an in-page Back/Close control, Escape, and finally loading the remembered chat URL. This matters because Muse's permission page is an in-page panel where a single unverified Back did nothing — live test 2026-12-14: two real approvals auto-approved in ~11s and ~9s, but the tile stayed on the permission page. A genuinely new request (different action text) triggers auto-allow immediately even within 30s of the last approve; only re-detection of the SAME request is suppressed. Every return attempt is logged to `muse-multi.log`.
- **Stale "Allow!" flag after an approval (fix, 2026-12-10, round 5):** the status bar and sidebar used to keep saying "1 need Allow" / "Allow!" even after the approval showed "Allowed". Two causes: (1) the approval detail page keeps a Review link visible after the approval, so the app kept re-detecting the SAME already-approved request and re-flagging it — detections within 30s of a successful approve are now ignored (a genuinely new request is picked up by the next scan after that window); (2) if you approve inside the Muse page yourself (not via the app's Approve button), the app never ran any of its clearing code — now the page scan also watches for the "Allowed ·" marker, and when the detail shows "Allowed" with no Review/Approve button left, the app clears the flag and returns to the chat.
- **Detection debug panel (fix, 2026-12-10, round 2):** under the Allow queue there is now a "Detection debug" box. When an Allow request is detected it records the matched button text; when auto-allow (or manual Approve) finds no button, it records the first ~20 visible button labels actually on the page, plus the event in History. Next time it fails, read that box and the real Allow label is right there.
- **If auto-allow never fires at all:** the Allow prompt may not be an in-page button. If Muse asks with a native browser-level permission prompt (or a JS `confirm()` dialog) instead of a DOM button, no DOM scan can see it — that needs a different handler (`session.setPermissionRequestHandler` / dialog handling) and cannot be fixed by widening the matcher. Tell the agent what the prompt looks like (a screenshot settles it).
- Safety: auto-allow approves whatever Muse asked for on that account. Only turn it on for accounts you fully trust. It is never ON by default.

## Install (Windows)

1. Download `Muse-Multi-Setup-1.0.18.exe` from the GitHub Releases page and run the installer. Choose **"Only for me"** so it installs in your user folder and future automatic updates can install without admin permission. (The portable `Muse-Multi-Setup-1.0.18.zip` also exists: unzip and run `Muse Multi.exe`.)
2. Run it. If Windows SmartScreen appears (unsigned build): **More info → Run anyway** — normal for a self-built app. A code-signing certificate (~$200–400/year) would remove this warning; it is optional.
3. First run: create your Muse Multi login (see Login above), then log in once per tile in Muse. After that the Muse logins persist, and each launch asks only for your Muse Multi login.

### One clean install (important if old copies exist)

If Windows search opens an old version, or Settings → Diagnostics warns that Muse Multi is running from Program Files, a portable folder, or Downloads, clean up once:

1. Close Muse Multi completely.
2. Uninstall the **Program Files** copy from Windows Settings → Apps (do **not** tick/delete user data if asked).
3. Delete/remove the old portable folder copy (for example a `Muse Multi Portable` folder under `%LOCALAPPDATA%\Programs` or an extracted folder in Downloads).
4. Install the new EXE and choose **"Only for me"**.
5. Keep only one Muse Multi. Your login, settings and Muse account sessions live in userData, separate from the app folder, so they are preserved.
6. Open Settings → Diagnostics: it now shows **"Running Muse Multi vX.Y.Z from <folder>"** and warns plainly if that folder looks like an old/multiple install.

Or run from source (needs Node.js 20 LTS):
```powershell
cd muse-multi-account-windows
npm install
npm start
```

## Updating — your data is safe

- Your data (Muse logins in the partitions, account list, settings, Always Allow flags, templates) lives in Electron **userData** (`%APPDATA%\Muse Multi`), separate from the app folder. Installing a newer version over the old one does NOT log you out and does NOT erase settings.
- **In-app update:** the app checks GitHub Releases automatically (on startup before login, every 30 minutes, when the window regains focus (debounced), and any time you click the update control or Settings → "Check for updates"). **The update control is always visible (v1.0.12; moved v1.0.15)** in the left sidebar under the Muse Multi logo, as a full-width row above the ⚙ Settings row (they were top-bar corner icons and got pushed off the right edge by top-bar overflow), and its label always shows the state: "Check for updates", "Checking for updates…", "✓ Up to date" (click checks again), "⬆ Downloading update…", "⬆ Update ready — Restart to update", "⬆ Updating to vX.Y.Z in Ns — Cancel", "⬆ Update available — click to update", or "Update check failed — retry". The login screen shows the same state with its own Check for updates link. When a new version is out, it **downloads and stages automatically in the background** — on the login screen or inside, without interrupting tiles — then **installs and restarts by itself** after a 10-second grace countdown (**"⬆ Updating to vX.Y.Z in Ns — Cancel"** on the update control, a banner on the main screen, and the login screen). **No clicks at all** — Cancel postpones to the next check cycle or next launch, and the restart waits for any in-progress auto-allow to finish first (up to ~60s). If the background download fails, the button falls back to "Update available" (click downloads + installs) and retries on the next check. Settings → App has **"Download updates automatically"** and **"Install updates automatically (restart by itself)"** (both default ON); turning install OFF restores the old "Update ready — Restart to update" button behavior. A staged update survives closing the app; partial downloads are cleaned and re-downloaded. Your logins/settings are preserved, and the update restart does not ask for your password. **Update apply was redesigned in v1.0.18:** the app prefers the release installer `Muse-Multi-Setup-<version>.exe`, validates it (real EXE header + minimum size), writes the one-time resume token, starts the installer directly as a detached process with silent args `/S --force-run`, and verifies the installer process is actually alive before quitting. If the installer does not start, the app stays open and shows "Update failed to install — click to retry" instead of silently closing. The per-user NSIS installer overwrites the per-user install and relaunches the app (`runAfterFinish`), so a Program Files or portable copy is migrated to the normal per-user location. Only if the EXE asset is missing/invalid does it fall back to the old zip staging + PowerShell apply, still protected by the install-folder writable guard and apply heartbeat. Settings → Diagnostics shows the running version and install folder plainly, with a warning for Program Files/portable/Downloads copies. The check reads the `github.com/…/releases/latest` redirect (not `api.github.com`, whose 60-requests/hour-per-IP limit blocked checks on shared IPs with HTTP 403); if a check ever fails, Settings says so in plain words and it retries automatically.
- **Manual update:** unzip the new portable zip over the old folder (app closed first). Same result.
- The ONLY ways to lose data: a full uninstall with "delete user data" ticked, or deleting `%APPDATA%\Muse Multi` by hand. Never change `persist:muse-<id>` partition names in an update — that would log that account out.

## Publishing an update release (for the in-app Update button)

The repo is `MRShaonY/muse-multi-account`. The app checks its **GitHub Releases** (`releases/latest`) and prefers the installer asset named exactly **`Muse-Multi-Setup-<version>.exe`**; the portable **`Muse-Multi-Setup-<version>.zip`** is the fallback asset. A release without the EXE still works through the zip fallback, but the reliable NSIS route needs the EXE attached.

**Important:** the app checks without signing in, and GitHub hides private repos from signed-out requests (the API answers 404). So for the Update button to work, either make the repo **public** (it contains no secrets — `firebase-config.json` with real values is never committed) or host the zip at another public URL and point the checker there. Until then the app honestly reports "No update release found yet" in Settings and stays quiet — it never fakes "up to date".

To publish a release (github.com, signed in as the owner, or via his Hermes agent):
1. Bump `version` everywhere, build the portable zip (`npm run pack`, zip `dist/win-unpacked/` contents as `Muse-Multi-Setup-<version>.zip`), and build/obtain the NSIS installer `Muse-Multi-Setup-<version>.exe` (GitHub Actions / real Windows; the Linux VM cannot build NSIS).
2. Repo → **Releases → Draft a new release** → tag `v<version>` (e.g. `v1.0.7`) → title `Muse Multi v<version>`.
3. Attach `Muse-Multi-Setup-<version>.exe`, `Muse-Multi-Setup-<version>.zip`, `ui-bundle-<version>.zip` and `ui-manifest.json` as release assets (exact names — the app looks for them, EXE first; build the UI bundle with `npm run make-ui-bundle`).
4. **Publish release.** Installed apps see it on their next check (30 minutes, focus, startup, or manual click), download automatically, show the 10-second cancel countdown, then install and restart by themselves with no password prompt.

## Instant UI updates — no restart (v1.0.22)

Minor updates (UI, layout, buttons, text, small features) now arrive **inside the app without restart or reinstall**, like server-driven apps. Bigger engine/main-process changes still use the automatic update above (download, install, restart by itself, no login).

- The renderer ships as `ui-bundle-<uiVersion>.zip` + `ui-manifest.json` (`uiVersion`, `minAppVersion`, `sha256`, `size`, `notes`) as assets on the same GitHub release. The app checks on start, after login, when the network returns, on focus, every 30 minutes, and on manual Check for updates (the same triggers as the engine update).
- A newer bundle is downloaded to userData, verified by exact size + SHA-256, checked against `minAppVersion`, extracted with a file whitelist (html/js/css/png/svg/woff2), path-traversal guard and size caps, then hot-swapped by reloading **only the shell** — Muse tiles are separate views and do not reload or lose login/state. A toast says "UI updated to X — no restart needed". The swap waits while you are typing in the shell or an auto-allow countdown is running (max 30s).
- Safety: URLs are constructed by the app from the fixed repo/release/asset names (never taken from the manifest); hash mismatch, corrupt or incompatible bundles are discarded and the current UI stays; if a new shell fails to load or acknowledge, it rolls back to the previous UI automatically. Only renderer files are remote — preload/main never are. Settings → App → **"Instant UI updates (no restart)"** (default ON) is the kill switch; OFF returns to the bundled UI. Settings/Diagnostics show app version + UI version.
- First install of v1.0.22 itself still arrives via the normal automatic update once; restart-free applies to UI updates after that.

### Publishing a UI-only update (no new app release)

1. Edit `renderer/`, then build the bundle: `node scripts/make-ui-bundle.js <uiVersion> <minAppVersion>` (e.g. `node scripts/make-ui-bundle.js 1.0.23 1.0.22`). This writes `ui-bundle-<uiVersion>.zip` + `ui-manifest.json` with the SHA-256.
2. Upload **both files as assets on the current latest GitHub release** (replace the old `ui-manifest.json`; release assets are mutable, no new tag — so the engine updater still sees its own version as latest and does not force a restart).
3. Installed apps pick it up on their next check and hot-swap with no restart. Every normal engine release must also carry a fresh bundle + manifest matching its renderer (`npm run make-ui-bundle`), so the first UI check after an engine update is a no-op.

## Profile sync (optional — Firebase)

- The app works fully offline/local without Firebase: the login gate is then a local ID + password on this PC only.
- With Firebase, the login is your email + password (Firebase Authentication) and your profile — account list, names/colors/groups, priority, Always Allow flags/delays, templates, settings — syncs through Firestore (`users/{uid}`), change-only and debounced (free-tier friendly). Same login on another PC → same profile. If sync fails (offline, rules, quota) the app still opens with the local profile and says so in Settings → Diagnostics; entry is never blocked on sync.
- Setup (once, in your own Google account): create a Firebase project (free tier is enough), enable **Authentication → Email/Password**, create **Firestore** in production mode, register a **Web app**, and set owner-only Firestore rules:
  ```
  rules_version = '2';
  service cloud.firestore {
    match /databases/{database}/documents {
      match /users/{uid}/{document=**} {
        allow read, write: if request.auth != null && request.auth.uid == uid;
      }
      match /diagnostics/{uid} { allow read: if true; allow write: if request.auth != null && request.auth.uid == uid; }
    }
  }
  ```
- Then put the Web app's `firebaseConfig` values into `firebase-config.json` — beside `Muse Multi.exe`, in the app folder, or in `%APPDATA%\Muse Multi` — and restart the app. Dropping the file in activates Firebase login + sync with no rebuild. The shipped `firebase-config.json` is an empty placeholder (sync off). The web config is a public project identifier, not a secret — but never put a password or private key in it, and never commit a filled-in copy (it is in `.gitignore`).
- What NEVER syncs: Muse passwords, cookies, login sessions, and your Muse Multi password. Each Muse account needs a one-time login per new PC.

## Usage report — event counting + per-account analysis (v1.0.10; all events v1.0.19)

Settings → **Usage report** counts how the app is working, like standard apps record feedback, so problems can be improved from data instead of guesses:

- Counted per day: **all meaningful app events** — see the full grouped catalog under "What's new in v1.0.19" below (app, tiles/accounts, Allow, update, sync/diagnostics, companion, Settings), plus tile load timing, failure kinds, auto-allow paths, layouts/delays chosen, and companion commands by type.
- **Per-account breakdown:** for each account label (for example "Muse 1") — Allow detected, auto-allowed, Always allow vs plain Allow, manual approvals, return-to-chat OK/failed, average/slowest tile load, and load failures. The report shows today + last 7 days, with derived rates (auto-allow success %, return-to-chat success %).
- **Copy report** copies a clean markdown analysis to paste to AiSolution.
- What is recorded: counts, timing totals, and your own account labels only. **Never** chat text, Muse account emails, passwords, cookies, URLs, or button labels. An email-shaped account label is replaced with "Muse <id>" in the report/upload.
- Local file: `muse-multi-events.json` in userData (last 30 days), survives restart/update. Counting is fire-and-forget and can be turned off in Settings → Usage report (default ON).
- **Firebase upload (free):** when logged in with Firebase, one aggregated document per day uploads to `users/{uid}/eventSummaries/{yyyy-mm-dd}` in your own project — after login, every 6 hours, and best-effort on quit. Whole-day summaries are idempotent, so offline retries never double-count. That is at most a handful of Firestore writes per day (Spark free tier allows 20,000 writes/day and cannot bill you). Without Firebase login, summaries stay local and upload later once you sign in. Upload failure never blocks or pops up; it retries at the next trigger.

## Diagnostics log auto-upload + tile scan (v1.0.16; approval hunt v1.0.18)

- **The log uploads itself (Firebase mode).** After login, hourly while running, on quit (best effort), and within ~30 seconds after an Allow is detected/auto-allowed or an update fails, the app uploads ONE sanitized document to Firestore `diagnostics/{uid}` in your own Firebase project (overwritten each time): app version, platform, the last ~300 lines of `muse-multi.log`, and today's event summary. Uploads are debounced (at most ~1 write per 5 minutes, quit excepted) and change-only — an unchanged log is never re-written. That is a handful of writes a day, inside the free Spark plan. AiSolution can then read the log directly instead of you relaying lines by hand.
- **Sanitized before upload:** email addresses, tokens (including the companion token), URL query strings and home-folder user names are stripped, long quoted label text is truncated to 60 characters, and each line is capped. Timestamps, account names (Muse 1, Muse 2…), versions and short button labels stay — they are the diagnostic value. Passwords are never logged anywhere in the app. Settings → Diagnostics → **"Upload diagnostics log"** (default ON) turns this off; in local-only mode nothing uploads and Settings says so.
- **One-time Firestore rules addition (paste once).** So AiSolution can read that one sanitized document without your login, add this line inside `match /databases/{database}/documents { ... }` in Firebase console → Firestore → Rules, then Publish:
  ```
  match /diagnostics/{uid} { allow read: if true; allow write: if request.auth != null && request.auth.uid == uid; }
  ```
  Read is public for **this one sanitized diagnostics document only** — your profile, event summaries and everything else stay owner-only under the `users/{uid}` rule, and only you (signed in as yourself) can write the diagnostics doc. Until you paste it, uploads still work; AiSolution just cannot read the doc yet.
- **Tile scan (missed-card evidence).** If an approval card arrives in a conversation that is not open in that account's tile, the card never enters the tile and auto-allow cannot see it (real case 2026-12-14). To diagnose that, every ~60 seconds each Always-Allow-ON account with no card currently detected logs one `[tile-scan]` line: the tile's URL path + visible button/link labels (deduped, max 40, labels only — no chat text). A label that looks like a pending-approval indicator outside the known card (review/approve/allow/pending/activity, e.g. a sidebar Activity badge) is logged immediately as `[tile-scan] … possible-indicator …`. Since v1.0.18 a strong pending-approval indicator also starts the conservative account-wide approval hunt described under Always Allow; weak activity labels are baselined first so persistent UI does not trigger repeated navigation. Settings → Diagnostics → **"Copy tile scan"** copies the latest line per account to paste to AiSolution if a card was missed.

## Chrome + Mobile Live Companions (local network, no Firebase needed)

- The app serves a companion page on your PC at `http://localhost:4780` (port shown in the app, with a token). Any browser on the same Wi-Fi / Tailscale network can open it with that token, see the live account grid, press Allow, and toggle Always Allow. The work always runs on this PC — the companion only shows and controls it.
- From outside the home network, use Tailscale or a Cloudflare Tunnel pointing at port 4780.
- The phone companion is the same page (mobile-friendly) — sign in with the same token and you get the full grid, updates and Always Allow controls, not just an Allow notification.

## Use

- Top bar: 1 / 4 grid buttons (Lite, v1.0.27), Always Allow All, Update available, language EN / বাংলা / Mixed, Dark / Light, Panels.
- Left list: click an account to open it, drag to reorder priority, double-click to rename, ★ to star. Per-account Always Allow switch + 3/4/5s delay selector on every row (when you have more than 10 accounts it shrinks to a colour-only switch: green = ON, grey = OFF).
- Click a tile for fullscreen, Esc for grid. Ctrl+1…9 to switch accounts.
- Settings (gear icon): priority/Sets/resets, behaviour toggles, Simulate Allow, comment templates, bulk comment, comment scheduler, Auto-Allow log, activity dashboard, daily summary, history, Usage report (per-account analysis + Copy report), Diagnostics, companion info, logged-in-as, automatic update download toggle, Check for updates, pop-out to second monitor.
- Sets A/B/C: save the current account order as a set, click a set letter to load it. Priority / Layout / Full Reset buttons in the sidebar.

## Limits (honest)

- Allow detection is heuristic — if Muse changes its button text, update the lists in `preload-allow.js` / `main.js`.
- Lite (v1.0.27): only shown tiles (1–4) plus one hidden Always-Allow rotation wake are live WebViews; up to 100 saved profiles sleep with logins kept in their partitions. RAM scales with live views, not saved profiles (per-view MB in Settings → Diagnostics).
- Very fast activity across many accounts from one device can occasionally trigger Muse verification.
- Unsigned installer shows SmartScreen on first run (see Install).
- In-app update needs a published GitHub Release the app can see signed-out (public repo — see Publishing above). Without it, the app works fully and reports the check honestly in Settings.
- Firebase sync and remote companions need the setup steps above; without them the app is local-only, which is the default.

## What's new in v1.0.21

Dynamic version label everywhere (user request 2026-12-14). The installed
app was 1.0.20 but the sidebar, window title and login card still showed a
hardcoded v1.0.19, while update status correctly said up to date v1.0.20.
Now the only source is Electron `app.getVersion()` (package.json), exposed
via the `get-app-version` IPC and every state payload: sidebar brand, login
card, document/window title, Settings/Diagnostics and the companion page
all show the running version, and no version number is hardcoded in UI
code (regression grep guard). If the version cannot be read, the label
shows plain "Windows" — never a stale number. Auto-update triggers (zero clicks, sidebar click only speeds a check):
app start before login, right after login, the moment the network comes
back online (renderer online event + main-process net poll), window
focus, and every 30 minutes — then the existing force flow (background
download, 10s cancel countdown, silent NSIS install, restart, no login).
This release is the next force-update proof (1.0.20 → 1.0.21).

## What's new in v1.0.20

Periodic Approval/Activity sweep backup + timestamped event log
(user requests 2026-12-14). Live evidence: a Muse 2 approval card sat
in another chat while the tile showed a different chat — only the weak
"Invite, new activity" label was visible, no hunt ran, nothing allowed;
a Muse 1 hunt opened the pending chat but timed out waiting for the
card.

### Periodic approval sweep (backup plan)
- Every interval (default 2 min; Settings choice 1/2/5 min, staggered
  per account) each Always-Allow-ON tile briefly opens Muse's
  Activity/Approvals area (strict labels incl. bottom-nav aria-labels;
  "Invite, new activity" is excluded), approves pending entries through
  the normal delay/countdown/click-verify flow (max 3 per sweep, ~60s
  timeout), and returns to the original chat. Aborts and returns on any
  ambiguity; never clicks unrelated items.
- Skips while a countdown/click/hunt/return is running or the user is
  actively typing in that tile (focused composer with text).
- Weak indicators ("Invite, new activity", unread chats) now trigger a
  sweep sooner with a 60s cooldown (from sweep end) instead of the old
  baseline-only waiting that missed the live card.
- Hunt/sweep card-wait: scrolls to the bottom and re-scans labels incl.
  aria-labels for at least 20s before timing out.
- Settings → Usage report: "Periodic approval check" toggle (default
  ON) + interval choice, EN/বাংলা/Mixed. OFF stops sweeps; direct
  detection is unchanged. The setting syncs in the Firebase profile.
- Every step logs `[approval-sweep]` start/found/approved/none/abort.
- Caveat: the real muse.ai Activity/Approvals DOM is unproven from
  the build VM (proxy-blocked); matching is strict-label best effort
  and the sweep log shows exactly where it stops on the real page.

### Timestamped event log (analysis)
- Every counted event (68 counters incl. new approval_sweep_*) also
  appends `{at, account, type, detail}` — ISO date-time, account label,
  fixed event type, fixed detail label only (allow path, failure kind,
  layout, delay, command type). Never chat text, emails, passwords,
  tokens, or URLs.
- Rolling local log in userData (`muse-multi-events.json`): cap 2000
  entries / 30 days.
- The Firebase diagnostics document now carries the last ~200 event
  entries (`recentEvents`, sanitized again before upload) beside the
  counts, so delays/failures can be analyzed from Firebase.
- Settings → Usage report shows a recent-events list (date-time |
  account | event | detail); Copy report includes it.

## What's new in v1.0.19

**Count ALL meaningful app events** (user request 2026-12-14: "count all
events"). The v1.0.10 daily counters now cover the whole app — app
open/close, login and update-resume login, tiles/accounts/layout/
fullscreen/focus, every Always Allow action (toggles, delay changes,
countdowns, auto/manual approve, click ineffective/retry, approval
hunts, return-to-chat), the full update pipeline (check, download,
countdown, install, blocked-not-writable, heartbeat abort), profile
sync, diagnostics/event-summary uploads, companion connections and
commands by type, and Settings actions. No behavior change to the core
allow/update flows; this version only counts.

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

## What's new in v1.0.18

- **Reliable update apply via the NSIS installer.** Live failures on 2026-12-14: force update downloaded, staged and counted down correctly, then the app quit and the detached PowerShell apply script produced no log lines at all and never relaunched (twice: Program Files 1.0.15→1.0.16 and portable 1.0.16→1.0.17). The apply step no longer depends on PowerShell. The app downloads `Muse-Multi-Setup-<version>.exe`, validates it, writes the resume token, spawns the installer directly (detached, silent `/S --force-run`), verifies the installer pid is alive, and only then quits. Direct spawn was chosen over `cmd.exe /c start`, Explorer handoff and `schtasks`: fewer moving parts, no shell/script file for AV or policy to block, and the pid can be verified before quitting. If the installer does not start, the app stays open with a plain failure message — never a silent close. NSIS is configured per-user (`perMachine: false`), `runAfterFinish: true`, and `deleteAppDataOnUninstall: false`. The zip/PowerShell path remains only as a fallback when the EXE asset is missing or invalid, with the v1.0.17 writable guard + heartbeat.
- **One clean install + install-folder warning.** Settings → Diagnostics shows the running version and exact install folder, and warns when running from Program Files, a portable folder, or Downloads. Follow "One clean install" above once: close the app, uninstall the Program Files copy, remove the portable folder, install the EXE choosing **"Only for me"**, keep only one Muse Multi. Logins/settings/Muse sessions in userData are preserved.
- **Account-wide pending-approval finder.** If Allow is waiting in a side chat while the tile shows the main chat (or vice versa), a strong "needs approval"-style indicator starts a conservative hunt: remember original chat → open chats list → open only a row marked pending approval → normal countdown/approve → return to original chat. Weak "new activity/unread" labels are baselined and only hunt on a later change, with cooldowns (strong 3 minutes, weak 15 minutes). No unrelated chats/buttons are clicked; timeout/no marked row aborts back to the original chat. All steps log `[approval-hunt]`. Caveat: real muse.ai sidebar DOM is unproven from the VM, so matching is strict-label based and the log is the evidence if Muse's labels differ.
- Everything else unchanged: core multiple accounts + background auto-allow, countdown-loop and click-effectiveness fixes, force update with 10s cancel, login skip after update, sidebar Settings/Update, User ID login, diagnostics upload.

## What's new in v1.0.17

- **Countdown-restart loop fixed.** Real log (2026-12-14): Muse 2 delay 5s, the Allow card was re-detected every ~5 seconds and every re-detection restarted the auto-allow countdown — with delay equal to the rescan interval it never finished (118 detections, zero auto-allowed). A countdown already running is now never restarted; re-detections log `[allow-ignored] countdown already running` and the click happens at the original deadline. Cancel still works; the next distinct approval starts fresh.
- **Click-effectiveness verification + focus + real mouse.** The inline chat Allow card was auto-allowed twice yet stayed visible, and the user's first manual click on it did not take (likely it only focused the tile). Now the tile view is focused before clicking and plain Allow cards are clicked with real mouse input events (`plain-allow+mouse`); Always-allow toggle/button cards keep the DOM flow. After every auto click the card is re-scanned (~2.5s): gone/"Allowed" = resolved; still present = `[allow-click-ineffective]` and one retry with the other method. Still present after the retry: auto-click pauses for that exact request for 10 minutes, the Allow flag/badge stays visible, and the banner says to approve it in the chat — no click loop. Click lines log the view focus state.
- **Update check every 30 minutes + on window focus** (was every 6 hours — a release published just after a check sat unseen; focus checks are debounced to at most one per 5 minutes). Startup and manual checks unchanged.
- **Install-folder writable guard.** Per-machine installs (e.g. `C:\Program Files`, where normal users cannot write) can never self-update: before any apply — force countdown or manual Restart click — the app probe-writes the install folder. Not writable = no quit, no apply; a plain banner (EN/বাংলা/Mixed) says the update is ready but the install folder needs admin permission and to reinstall choosing **"Only for me"** or run the new installer (logins/settings preserved), and the log records `[updater] install dir not writable`. Each check cycle re-probes, so it recovers by itself if the folder becomes writable.
- **Apply heartbeat.** The update helper writes a heartbeat file as its first action; the app quits only after seeing it (max 5s). No heartbeat = the helper never started — the update aborts, the app stays open and shows the failed state instead of closing silently and never restarting.
- Everything else unchanged: core multiple accounts + background auto-allow, force update, login skip after update, sidebar Settings/Update, User ID login, diagnostics upload.

## What's new in v1.0.16

- **Test update.** v1.0.16 exists first to prove force update end-to-end on the user's PC: v1.0.15 should download, install and restart into v1.0.16 by itself (10s cancel grace, no clicks) and come back in without asking the password.
- **Tile-scan diagnostics** (see Diagnostics above): periodic `[tile-scan]` label lines for Always-Allow-ON accounts + immediate `possible-indicator` lines, Settings **Copy tile scan**. Evidence-gathering for the missed-card case (card in a conversation not open in the tile); no new clicking behavior.
- **Diagnostics log auto-upload** (see Diagnostics above): sanitized log tail + today's event summary to Firestore `diagnostics/{uid}` after login / hourly / on quit / ~30s after allow or update-failure lines, debounced and change-only, Settings toggle default ON, local mode uploads nothing. Needs the one-time Firestore rules line in the README so AiSolution can read the doc.
- Everything else unchanged: core multiple accounts + background auto-allow, force update, login skip after update, sidebar Settings/Update, User ID login.

## What's new in v1.0.15

- **Settings + Update moved to the sidebar.** The ⚙ and update control were top-bar corner icons and top-bar overflow pushed them off the right edge of the screen (user screenshot, full-screen). They are now full-width labelled rows in the left sidebar under the Muse Multi logo: update status row + "⚙ Settings". The top bar itself is overflow-proof (status text truncates, controls never clip). The login-screen update control is unchanged.
- **User ID login + email change.** Settings → Account (top of Settings): current email shown, set/change User ID, change email with current-password re-auth. Login accepts Email or User ID; brand-new PC logs in by email once first (see Login). Username syncs in the profile and is cached locally per PC.
- **No password after an update restart.** One-time hashed resume token (~15 min), written only when the update restart actually begins, consumed on the next launch; only a landed update skips the login. Normal launches always ask.
- **PowerShell apply hardened + validated.** The generated Windows apply script was syntax-checked and run end-to-end with PowerShell 7.4.6 on the build VM (success, missing-staging and rollback cases, paths with spaces and an apostrophe). It now traps any error, logs its own start/failure to `muse-multi.log`, writes `userData/update-apply-result.json` (`{version, ok, error, at}`) that the next launch reads for the install-failed state (with the plain reason), relaunches the previous version on early failures, guards a missing/zero pid, and creates folders without wildcard interpretation. Real Windows PowerShell 5.1 apply is still proven only on the user's PC.
- Everything else unchanged: core multiple accounts + background auto-allow, force update zero clicks, event counting, login gate, instant loading.

## What's new in v1.0.14

- **Force update — zero clicks.** Check, download, install and restart are all automatic now (user decision 2026-12-14, superseding restart-on-click). When an update is staged, a 10-second grace countdown shows on the update control, a main-screen banner and the login screen (**"Updating to vX.Y.Z in Ns — Cancel"**); doing nothing installs and reopens the app by itself, pre-login or inside, minimized or covered. Cancel postpones to the next check cycle or next launch (the Restart button remains). The restart defers while an auto-allow countdown/click is in progress (max ~60s). Settings → App → **"Install updates automatically (restart by itself)"** (default ON) restores the old ready-button behavior when OFF. A failed install still shows "Update failed to install — click to retry" and never auto-retries in a loop (one automatic attempt per version per launch). Note: updating TO v1.0.14 from v1.0.13 still needs that one Restart click, because the automatic behavior arrives in v1.0.14; from then on, zero clicks.
- **Background auto-allow fixed.** Requirement: minimized to the taskbar, fully covered by Chrome/another app, or unfocused — detection + auto-allow + return-to-chat must not depend on focus/visibility. A real log (2026-12-14) showed the 3rd approval card detected ~4m45s late while the app was in the background (then auto-allowed in 3s). Shown tiles, the pop-out and the main window now run with Chromium `backgroundThrottling: false` from creation; the preload scan is MutationObserver-driven on `documentElement` (400ms-coalesced, 3s interval backstop, immediate scan on visibility/focus/pageshow); opening Settings no longer throttles shown tiles; rendered-checks no longer rely on `offsetParent` (fixed-position cards) and labels fall back to the control's own text when `innerText` layout is deferred while occluded. Detection log lines now record window + page visibility. Scan cost: at most one DOM scan per 400ms per tile plus the 3s backstop; alerts still throttled to 1 per 5s per tile.
- Everything else unchanged: matcher strictness, Always-allow preference, return-to-chat, update control always visible, PowerShell apply + staged logic, event counting + per-account analysis, login gate, instant loading.

## What's new in v1.0.13

- **Update install fixed — no more update loop.** v1.0.11→v1.0.12 failed to install three times on the user's PC: the install step ran AS the app exe itself, so it held `Muse Multi.exe` / `icudtl.dat` / `v8_context_snapshot.bin` open, copying over them failed, rollback failed too, the old version relaunched, and "Update ready" showed again forever. On Windows the install step is now a generated PowerShell script in temp, run by `powershell.exe` — no process from the app folder exists while files copy. It waits for the app to exit, backs up, renames each file aside before copying (with retries), preserves your `firebase-config.json` + `accounts.json`, verifies the new version marker, rolls back on any failure, and relaunches. The install logic is read from the downloaded update itself when possible, so future install fixes take effect on the update that carries them.
- **Install failure is honest now.** If an update ever fails to install again, the update control (main screen + login screen) and Settings say **"Update failed to install — click to retry"** instead of silently showing "Update ready" in a loop. After two failures it suggests the manual zip extract. A successful install clears it.
- **Auto-allow no longer clicks long chat labels.** A label that merely contains the word "approve" mid-sentence (for example a Bangla task title) was detected and auto-clicked. Approval buttons must now be short labels starting with Allow/Approve ("Allow", "Approve", "Always allow", "Allow once", "Approve for this task"). The Review flow and Always-allow toggle detection are unchanged.
- **One manual step for this version:** because the installed v1.0.11/v1.0.12 install step is the broken one, extract `Muse-Multi-Setup-1.0.13-firebase.zip` over the app folder once (app closed first). Logins and settings are preserved. From v1.0.13 onward, in-app updates install by themselves again — the next release is the proof.
- Everything else unchanged: automatic background download, restart only on your click, update control always visible, event counting + per-account analysis, login gate, instant loading.

## What's new in v1.0.12

- **Update option always visible on the main screen.** Before, the top-right Update button appeared only when an update existed, so it looked missing. Now one update control sits in the top bar (left of ⚙ Settings) at all times and its label shows the state: "Check for updates" / "Checking for updates…" / "✓ Up to date" (click to check again) / "⬆ Downloading update…" / "⬆ Update ready — Restart to update" / "⬆ Update available — click to update" / "Update check failed — retry". Labels follow the EN / বাংলা / Mixed switcher. The login screen keeps its Check for updates link and update button with the same states; Settings keeps its Check for updates button.
- Everything else unchanged: automatic background download, restart only on your click, redirect-route check (no api.github.com rate limit), event counting + per-account analysis, login gate, instant loading, auto-allow.

## What's new in v1.0.11

- **Update check fixed — no more "GitHub answered HTTP 403".** The check used `api.github.com`, which allows only 60 unauthenticated requests per hour per IP; on a shared NAT IP that quota is used up by other people, so every check failed and no Update button ever appeared. The app now reads the latest version from the `github.com/…/releases/latest` redirect (no rate limit) and downloads the fixed-name `Muse-Multi-Setup-<version>.zip` asset. The API is only a fallback if that route itself fails. Downloaded updates are verified by size, successful extract, and the version marker inside the app package before anything is applied. If both routes fail, Settings shows a plain "Update check failed — it will retry automatically" (details in `muse-multi.log`), never a raw HTTP code.
- Everything else unchanged: automatic background download, "Update ready — Restart to update" on the first screen and inside, restart only on your click, event counting + per-account analysis, login gate, instant loading, auto-allow.

## What's new in v1.0.10

- **Usage report with per-account analysis.** The app counts events (app opens, logins, tile load times/failures, Allow detected, auto-allow by Always-allow/plain path, manual approvals, return-to-chat success/failure, updates, crashes/hangs) per day and **per account label**, shows today + last 7 days with success rates in Settings, and **Copy report** produces a markdown analysis to paste to AiSolution. Counts + labels only — no chat text, emails, passwords, cookies, or URLs. Recording can be turned off in Settings.
- **Daily summary to your Firebase, free.** With Firebase login, one aggregated document per day (`users/{uid}/eventSummaries/{date}`) uploads after login, every 6 hours, and on quit — a handful of writes a day, far inside the free Spark quota (20,000 writes/day, no billing possible). Offline summaries stay local and retry; nothing blocks or pops up.
- **Download automatic, restart on your click.** A newer release now downloads and stages in the background (login screen or inside, tiles untouched), then "⬆ Update ready — Restart to update" waits on both screens. The app never restarts by itself. Download failure falls back to click-to-download; Settings can turn automatic download off.

## What's new in v1.0.9

- **"I already have a login" always shows.** The login/create toggle is now always visible on the first screen, with or without Firebase config. Before, a fresh copy without config showed only "Create your login" and existing users had no way to switch to Log in.
- **Set up cloud login by pasting the config.** On a copy without Firebase config, the login screen offers "Set up cloud login (paste config)": paste your `firebaseConfig` once, it saves to userData (survives updates), cloud login turns on immediately, and you sign in with your existing login. No need to switch to a different zip.
- **Update option on the first screen.** The update check now runs at app startup, before login. If a newer release exists, an "⬆ Update available: vX.Y.Z — Update" button shows on the login screen (plus a "Check for updates" link). Install still happens only when you click. Views, scheduler and companion still start only after login.
- Login mode with no local login and no cloud config now explains itself plainly instead of "Wrong ID or password", and the create screen states when a copy has no cloud sync. A startup log line records whether a Firebase config and a local login record were found (yes/no only).
- Fixed: the in-app updater's relaunch could inherit `ELECTRON_RUN_AS_NODE` and start the new version as plain Node instead of the app.
- Everything else unchanged: instant loading, return-to-chat, Always-allow preference, top-right Update button after login, simple UI.

## What's new in v1.0.8

- **Always allow is preferred when Muse offers it (the one improvement).** If an approval card shows an Always allow toggle, the app turns it ON (verified) and then clicks Allow; if it shows a separate "Always allow" button, that is clicked instead of plain Allow; if there is no Always allow option, plain Allow is clicked exactly as before. An already-ON toggle is never switched off. Works in both approval paths (direct Allow in chat and Review → permission page) and for the manual Approve button. The path taken is logged per approval. Return-to-chat after approve (v1.0.7) is unchanged.
- Everything else unchanged: instant loading, login + Firebase, Always Allow per-account toggles/delay, top-right Update button (installs only on click), simple UI.

## What's new in v1.0.7

- **Tile returns to chat after auto-approve (the one fix).** Approval request → auto approve → back to chat → next request → auto approve → back to chat, in a loop. The return is verified, not assumed: history Back first (checked), then in-page Back/Close, Escape, and finally loading the remembered chat URL. Manual Approve returns the same way. Return attempts are logged to `muse-multi.log`.
- Everything else unchanged: instant loading, login + Firebase, Always Allow, top-right Update button (installs only on click), simple UI.

## What's new in v1.0.6

- **Simple instant loading is back (like v1.0.0–v1.0.2).** Shown tiles load together and the page is visible as it loads — no waiting, no one-by-one queue, no content-verification gating (that v1.0.3/v1.0.4 layer was removed at the user's direction; it is the prime suspect for tiles spinning for minutes without showing). Background accounts load when first shown. Only a real failure (network error, crash, certificate mismatch, or a page that never finishes loading within 60 seconds) shows the plain-words error + Retry overlay.
- **Top-right Update button + in-app update.** The app checks GitHub Releases automatically; when a newer version exists, "⬆ Update available" appears at the top-right. It installs ONLY when you click it — never auto-installs or auto-restarts. Download progress shows on the button; the app closes, installs with rollback safety, and reopens. Logins, settings and `firebase-config.json` are preserved.
- **App log + better Diagnostics.** Every load (with timings), failure, login and update check is written to `%APPDATA%\Muse Multi\muse-multi.log`. Settings → Diagnostics shows the log path and recent entries; Copy diagnostics includes them.
- **Stars fixed.** Starred accounts now survive restart (they were silently lost before) and sync with the profile.
- Login gate, Firebase sync, Always Allow + Review → Approve, certificate message, simple UI: unchanged.

## What's new in v1.0.5

- **Mandatory login gate.** One single login (ID + password) now guards the app: first run creates it, every launch requires it, and nothing loads before it — no Muse views, no companion, no way around it. Wrong attempts wait longer each time. The password is stored only as a salted hash. This replaces the old optional PIN lock.
- **Firebase login + profile sync (when configured).** With a real `firebase-config.json` in place, the login is verified by Firebase Authentication (email + password) and your profile syncs through Firestore, so the same login on another PC opens the same profile. A hashed local copy lets you still enter offline with the same password. Without a config, the login is local-only. See Profile sync above.
- **Certificate errors now say what they are.** If muse.ai's security certificate doesn't match (something on the PC/network intercepting the connection, or a wrong PC clock), the tile says exactly that, lists the checks (date/time, VPN/antivirus, phone hotspot, try Chrome), and names the bad certificate — "issued to X by Y" — in the tile and in Settings → Diagnostics. The app never accepts a certificate that doesn't verify; there is no bypass.
- The simple look, Always Allow, the Review → Approve flow, and your logins/settings are unchanged.

## What's new in v1.0.4

- **Blank tiles can no longer stay silent.** A tile only shows its Muse page once the app has verified real content is actually rendered. While a page is loading or being checked you see a spinner; if it stays blank, crashes, or never finishes loading, the tile shows a plain-words error and a Retry button — never a blank white tile. Each tile header shows its status (Loading… / Checking page… / ✓ Loaded / ✗ Failed).
- **Diagnostics in Settings (gear icon).** Per account: the page URL, load state, whether content was verified, and the last error — with a "Copy diagnostics" button. If a tile ever goes blank again, open Settings and send us that table (or a screenshot of it) — it tells us the cause.
- The simple v1.0.3 look is unchanged, and Always Allow, the Review → Approve flow, and your logins/settings are unchanged.

## Files

- `main.js` — window, views, grid layout, Allow engine, Always Allow + delay, queue, scheduler, companion server, in-app updater
- `updater.js` / `updater-apply.js` — GitHub-Releases update check/download; NSIS installer spawn/validation first, zip + generated PowerShell apply only as fallback (backup + rollback)
- `preload-allow.js` — inside each Muse view, watches for Allow/Approve buttons
- `preload-ui.js` — safe IPC bridge for the UI window
- `renderer/` — sidebar, topbar, tiles, panels, i18n (EN default, বাংলা, Mixed), dark/light
- `companion.js` — local HTTP companion server (port 4780, token-gated; starts after login)
- `firebase.js` — Firebase Auth + Firestore REST (login + profile sync + daily event summaries; inactive without a config)
- `events.js` — v1.0.10 daily event counters, per-account analysis, report formatting (counts + labels only)
- `sync.js` — profile shape: what syncs, sanitising, applying a downloaded profile
- `accounts.json` — account names/colors/groups/partitions only (NO passwords, NO cookies)
- `firebase-config.json` — shipped empty placeholder; fill in your Web config to turn Firebase on (never commit a filled-in copy)
- `firebase-config.example.json` — example Firebase config shape
- `package.json` — Electron 32, electron-builder, `npm start` / `npm run build:win`
- `run.bat` — Windows double-click runner
