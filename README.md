# Muse Multi — v1.0.4 (Windows, final)

10+ Muse accounts in one Windows window. Split grid 1 / 4 / 6 / 9, priority, Allow brings to front, per-account Always Allow with 3/4/5-second delay, Always Allow All button, cloud profile sync (optional), Chrome + Mobile Live Companions, auto-update.

## How it works

- Each account is a separate Electron `WebContentsView` with its own session partition (`persist:muse-1` … `persist:muse-40`). Cookies/logins are fully separate. Log in once per tile and it stays logged in.
- `muse.ai` is loaded directly in the view, NOT in an iframe (Muse blocks iframe embedding).
- Allow is detected by `preload-allow.js` — when an approval control appears on a Muse page, the app flashes that tile and brings it to the front (unless Always Allow handles it). This is heuristic DOM watching; Muse has no official API. If Muse changes its approval UI, update `matchesKind()` in `preload-allow.js` and `clickControl()` / `tryAutoAllow()` in `main.js`.

## Always Allow (the main feature)

- Per-account toggle, default OFF. Turn it ON once for an account and every time that account asks Allow, the app waits the chosen delay (3, 4 or 5 seconds, default 5s) and clicks the Allow button automatically — **only when Muse actually shows a real Allow/Approve button**. A countdown shows in the tile and you can Cancel that one auto-allow.
- **What auto-allow CANNOT do:** answer a question Muse asks in plain text. If Muse writes "Was this you? ... I won't do anything until your answer comes" and waits for a typed reply, there is no button to click — nothing can be auto-approved, and the app now says so plainly on the tile and in the queue ("No Allow button found — reply in the chat") instead of leaving "needs Allow" hanging. The same applies to the manual Approve button: it reports "no button found" instead of failing silently.
- Big **Always Allow All** button in the top toolbar: one click turns Always Allow ON for ALL accounts (green, ON · 10/10), click again to turn all OFF (grey, OFF · 0/10). If only some are ON it shows PARTIAL (amber).
- Every auto-allow is logged with time and delay (Auto-Allow log panel). If the button is not found (Muse changed its UI), it falls back to the manual Allow flow and notifies you.
- **Manual Approve button (fix, 2026-12-10):** every tile that needs Allow now has a green **Approve** button in its header, and every row in the Allow queue has one too (plus one in the yellow banner). It clicks the Allow button inside that account's Muse page and tells you whether it worked — if no button is found, the request stays waiting and a banner says so. This exists because v1.0 had no in-app Approve button at all: the tile only said "Allow needed — approve it", so the user had to click inside the Muse page.
- **Always Allow turned ON after a request arrived (fix, 2026-12-10):** if an Allow request was already waiting (it arrived while Always Allow was OFF) and you then turn Always Allow ON for that account (or ON for all), the countdown now starts immediately with that account's 3/4/5s delay. Before this fix the pending request was never auto-allowed.
- **Broader button detection (fix, 2026-12-10):** the app now recognises any visible button whose text, aria-label or title *contains* "allow" or "approve" (label under 60 characters), not only buttons that say exactly "Allow"/"Approve". Detection is still heuristic — if Muse renames the button entirely, update `matchesKind()` in `preload-allow.js` and `clickControl()` / `tryAutoAllow()` in `main.js` (keep the two in sync).
- **Deeper detection (fix, 2026-12-10, round 2):** the scan now also pierces open shadow DOMs, looks inside same-origin iframes, reads `<input>` button values (they have no innerText), and clicks with a full pointer sequence (pointerdown → mousedown → pointerup → mouseup → click) instead of only `el.click()`, so frameworks that gate on pointer events react too. This round was needed because Always Allow was ON *before* the request arrived and still nothing was clicked — the failure was in detection or in the click itself, not in the toggle.
- **Strict detection, no false positives (fix, 2026-12-10, round 3):** the matcher now ONLY fires on a real clickable control (`<button>`, `[role="button"]`, `<input type="button|submit">`) whose OWN label contains "allow" or "approve". The old matcher also fired on the words "confirm" / "waiting for approval" and on bare links — and it flagged a plain chat question as "Allow needed" when there was no button at all. A flag now means "button found". (The scan still pierces shadow DOMs and same-origin iframes.)
- **"Review" two-stage flow (fix, 2026-12-10, round 4) — the real root cause:** user photos proved Muse's approval UI is NOT an Allow/Approve button. The chat shows "A task needs review" with a **"Review"** link, and only AFTER clicking Review does an Approve/Decline detail appear. All three earlier rounds assumed the button says Allow/Approve, so the matcher never saw Review and the app said "No Allow waiting" while the user approved manually. The matcher now also recognises a control whose OWN label is exactly "review" (case-insensitive; `<a>` is a candidate for Review only, since it is a text link), and auto-allow runs in two stages: click an Allow/Approve button directly if one is visible, otherwise click "Review", then poll up to ~5s for the Approve button to appear and click it. The manual Approve button runs the same two-stage flow. Both stages are logged (e.g. "Review → Approve") and the Detection debug panel records the matched label and the stage reached. If Review was clicked but no Approve button appears within 5s, the request stays flagged and the tile/queue say plainly "Review opened — no Approve button appeared yet; approve it in the chat" instead of silently clearing.
- **Return to the chat after an approval (fix, 2026-12-10, round 5):** after an approval succeeds, the tile used to stay stuck on the approval detail page ("Allowed · just now") instead of going back to the chat. Now, ~1s after a successful approve (auto or manual), the app goes back in that view's history — the Review click pushed a history entry, so Back returns to the chat. If there is no history to go back to, the page is left exactly as-is; the app never reloads the page. If the app itself brought that tile to the front for this Allow, it also returns to the grid layout it replaced; a tile you opened yourself is never yanked away. The return is logged in History ("approve-returned").
- **Stale "Allow!" flag after an approval (fix, 2026-12-10, round 5):** the status bar and sidebar used to keep saying "1 need Allow" / "Allow!" even after the approval showed "Allowed". Two causes: (1) the approval detail page keeps a Review link visible after the approval, so the app kept re-detecting the SAME already-approved request and re-flagging it — detections within 30s of a successful approve are now ignored (a genuinely new request is picked up by the next scan after that window); (2) if you approve inside the Muse page yourself (not via the app's Approve button), the app never ran any of its clearing code — now the page scan also watches for the "Allowed ·" marker, and when the detail shows "Allowed" with no Review/Approve button left, the app clears the flag and returns to the chat.
- **Detection debug panel (fix, 2026-12-10, round 2):** under the Allow queue there is now a "Detection debug" box. When an Allow request is detected it records the matched button text; when auto-allow (or manual Approve) finds no button, it records the first ~20 visible button labels actually on the page, plus the event in History. Next time it fails, read that box and the real Allow label is right there.
- **If auto-allow never fires at all:** the Allow prompt may not be an in-page button. If Muse asks with a native browser-level permission prompt (or a JS `confirm()` dialog) instead of a DOM button, no DOM scan can see it — that needs a different handler (`session.setPermissionRequestHandler` / dialog handling) and cannot be fixed by widening the matcher. Tell the agent what the prompt looks like (a screenshot settles it).
- Safety: auto-allow approves whatever Muse asked for on that account. Only turn it on for accounts you fully trust. It is never ON by default.

## Install (Windows)

1. Download `Muse-Multi-Setup-1.0.4.exe` from the GitHub Releases page (or use the installer file given to you).
2. Run it. If Windows SmartScreen appears (unsigned build): **More info → Run anyway** — normal for a self-built app. A code-signing certificate (~$200–400/year) would remove this warning; it is optional.
3. First run: log in once per tile in Muse. After that the logins persist.

Or run from source (needs Node.js 20 LTS):
```powershell
cd muse-multi-account-windows
npm install
npm start
```

## Updating — your data is safe

- Your data (Muse logins in the partitions, account list, settings, Always Allow flags, templates) lives in Electron **userData** (`%APPDATA%\Muse Multi`), separate from the app folder. Installing a newer version over the old one does NOT log you out and does NOT erase settings.
- **Auto-update:** the app checks GitHub Releases on startup. When a new version is out, an **"Update available"** button appears in the top bar — click it and it downloads, then restarts into the new version. Settings → "Check for updates" checks on demand.
- **Manual update:** download the new installer and run it over the old install. Same result.
- The ONLY ways to lose data: a full uninstall with "delete user data" ticked, or deleting `%APPDATA%\Muse Multi` by hand. Never change `persist:muse-<id>` partition names in an update — that would log that account out.

## GitHub setup (for auto-update + source of truth)

The user asked how to give the GitHub link. Steps (do this once, on github.com, signed in as the user):
1. Create a **private** repo named **`muse-multi-account`** (New → Private → name `muse-multi-account`).
2. In this folder: `git init` (if needed), `git add .`, `git commit -m "Muse Multi v1.0"`, `git remote add origin https://github.com/<YOUR-USERNAME>/muse-multi-account.git`, `git push -u origin main`.
3. In `package.json`, change `"publish": { "owner": "YOUR_GITHUB_USERNAME", ... }` to your real GitHub username, then rebuild. Without this, auto-update cannot find releases — the app still works fully, it just cannot check for updates.
4. To release an update: bump `version` in `package.json`, run `npm run build:win`, then upload the `dist/Muse-Multi-Setup-<version>.exe` (and the `latest.yml` in `dist/`) to a new GitHub Release. The app's auto-updater reads that release.
5. Give the repo link to any agent that should update the app later — that repo is the single source of truth. Never keep two live copies.

## Profile sync (optional — Firebase)

- The app works fully offline/local without Firebase.
- To sync the account list, priority, Always Allow flags and templates to another PC: create a Firebase project (free tier is enough), copy `firebase-config.example.json` to `firebase-config.json` and fill in your keys. NEVER commit `firebase-config.json` — it is in `.gitignore`. See `sync.js` for the wiring points (`uploadProfile` / `downloadProfile`).
- What NEVER syncs: Muse passwords, cookies, login sessions. Each Muse account needs a one-time login per new PC.

## Chrome + Mobile Live Companions (local network, no Firebase needed)

- The app serves a companion page on your PC at `http://localhost:4780` (port shown in the app, with a token). Any browser on the same Wi-Fi / Tailscale network can open it with that token, see the live account grid, press Allow, and toggle Always Allow. The work always runs on this PC — the companion only shows and controls it.
- From outside the home network, use Tailscale or a Cloudflare Tunnel pointing at port 4780.
- The phone companion is the same page (mobile-friendly) — sign in with the same token and you get the full grid, updates and Always Allow controls, not just an Allow notification.

## Use

- Top bar: 1 / 4 / 6 / 9 grid buttons, Always Allow All, Update available, language EN / বাংলা / Mixed, Dark / Light, Panels.
- Left list: click an account to open it, drag to reorder priority, double-click to rename, ★ to star. Per-account Always Allow switch + 3/4/5s delay selector on every row (when you have more than 10 accounts it shrinks to a colour-only switch: green = ON, grey = OFF).
- Click a tile for fullscreen, Esc for grid. Ctrl+1…9 to switch accounts.
- Panels (bottom): Auto-Allow log + Allow queue (with Snooze), comment templates, bulk comment, comment scheduler, activity dashboard, daily summary, history, companion info, Settings (app PIN lock, Check for updates, pop-out to second monitor).
- Sets A/B/C: save the current account order as a set, click a set letter to load it. Priority / Layout / Full Reset buttons in the sidebar.

## Limits (honest)

- Allow detection is heuristic — if Muse changes its button text, update the lists in `preload-allow.js` / `main.js`.
- 10 WebViews at once use real RAM; 16GB recommended. "Sleep inactive tiles" in the sidebar throttles background views.
- Very fast activity across many accounts from one device can occasionally trigger Muse verification.
- Unsigned installer shows SmartScreen on first run (see Install).
- Auto-update needs the GitHub repo + a published release (see GitHub setup). Without it, the app works but cannot auto-update.
- Firebase sync and remote companions need the setup steps above; without them the app is local-only, which is the default.

## What's new in v1.0.4

- **Blank tiles can no longer stay silent.** A tile only shows its Muse page once the app has verified real content is actually rendered. While a page is loading or being checked you see a spinner; if it stays blank, crashes, or never finishes loading, the tile shows a plain-words error and a Retry button — never a blank white tile. Each tile header shows its status (Loading… / Checking page… / ✓ Loaded / ✗ Failed).
- **Diagnostics in Settings (gear icon).** Per account: the page URL, load state, whether content was verified, and the last error — with a "Copy diagnostics" button. If a tile ever goes blank again, open Settings and send us that table (or a screenshot of it) — it tells us the cause.
- The simple v1.0.3 look is unchanged, and Always Allow, the Review → Approve flow, and your logins/settings are unchanged.

## Files

- `main.js` — window, views, grid layout, Allow engine, Always Allow + delay, queue, scheduler, companion server, auto-updater
- `preload-allow.js` — inside each Muse view, watches for Allow/Approve buttons
- `preload-ui.js` — safe IPC bridge for the UI window
- `renderer/` — sidebar, topbar, tiles, panels, i18n (EN default, বাংলা, Mixed), dark/light
- `companion.js` — local HTTP companion server (port 4780, token-gated)
- `sync.js` — cloud profile sync shape (Firebase stub — no keys, no network until configured)
- `accounts.json` — account names/colors/groups/partitions only (NO passwords, NO cookies)
- `firebase-config.example.json` — example Firebase config (copy to `firebase-config.json`, never commit)
- `package.json` — Electron 32, electron-builder, electron-updater, `npm start` / `npm run build:win`
- `run.bat` — Windows double-click runner
