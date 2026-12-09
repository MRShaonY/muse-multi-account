# Muse Multi — Handover for any Muse agent (v1.0, Windows final)

Owner: Mahabubur Rahman Shaon Yuvi. Windows Electron app, v1.0.0. 10+ Muse accounts in one window, split-screen grid, Allow priority. **Mac DMG is NOT built yet** — only when the user asks for it.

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
4. Build installer: `npm run build:win` → `dist/Muse-Multi-Setup-1.0.0.exe` (NSIS, x64, unsigned — SmartScreen on first run is normal: More info → Run anyway).

## v1.0 build note (2026-12-09, Linux build VM)
- The v1.0.0 release was built on a Linux VM: `dist/Muse-Multi-Setup-1.0.0.zip` (105 MB, portable — unzip and run `Muse Multi.exe`). It was verified: zip contains `Muse Multi.exe` + `resources/app.asar` with all app files; the app launches under Xvfb and the companion server answers on port 4780 with token auth.
- The NSIS `.exe` installer could NOT be produced on this VM: electron-builder needs Wine for NSIS/rcedit, and Wine is killed by this VM's seccomp filter ("Bad system call") even after installing wine64 + wine32. On any real Windows PC (or CI), `npm run build:win` produces the NSIS installer natively — the committed `package.json` already targets NSIS.
- Note for future agents: `asar extract-file <asar> package.json` EXTRACTS into the current directory and overwrites the source package.json (the asar's copy is electron-builder's stripped runtime metadata). Never run it with cwd inside the project; extract to /tmp instead.
5. Mac (only when user asks): `npm run build:mac` — needs a Mac or CI; same Firebase backend, same profile.

## Update flow (v1.0)
1. User tells the change in Bangla in chat.
2. Agent pulls latest from GitHub, edits only what was asked, runs `node --check` on changed JS.
3. Test the changed flow (grid switch, Simulate Allow, Always Allow toggle + delay if touched).
4. Bump `version` in `package.json`, `npm run build:win`, upload the new installer + `dist/latest.yml` to a new GitHub Release. The app's auto-updater picks it up; the "Update available" button appears in the user's app.
5. Updating does NOT log the user out: logins live in Electron userData partitions, not in the app folder. Manual install-over-old has the same effect.

## Never do
- Never store passwords, cookies, or tokens in the repo. `.gitignore` blocks `node_modules/`, `dist/`, and state files.
- Never auto-enable Always Allow for all accounts (default OFF everywhere; the user turns it on per account or with the Always Allow All button).
- Never change `persist:muse-<id>` for an existing account — that would log that account out.
- Never invent Firebase credentials or a GitHub repo — if they don't exist, leave the placeholders and say so in the report.
