# Muse Multi Mirror Protocol (v1, incremental)

Browser mirror + Android APK share this protocol. One Muse Multi login,
same paired laptop profiles: the remote sends **commands**, the laptop tile
executes them, results sync back. **No cookie/token transfer** — the remote
never receives Muse cookies, session tokens, passwords, partitions or
diagnostics. Work always runs on the laptop.

Server: `companion.js` on the laptop, port **4780** (LAN / Tailscale /
Cloudflare Tunnel). Page: `GET /mirror` (mobile-first, EN/বাংলা).
Legacy token companion at `/` + `/api/*` is unchanged.

## Pairing

1. Laptop generates a pairing code `XXXX-XXXX` (unambiguous alphabet),
   **one-time**, expires in **10 min**, stored only as SHA-256 hash.
   Desktop shows it via `actions.onPairingCode(code, expiresAt)` /
   `server.mirror.pairingCode()` (Settings → Companion hook, see below).
   A fresh code is generated after each successful pair / expiry.
2. Remote: `POST /api/mirror/pair {userId, code, deviceName}`
   - `userId` must match the laptop's Muse Multi ID when the desktop
     provides `actions.identity()` (else any ID is bound to the session —
     wire the hook for real use).
   - Rate limit: 8 attempts / IP / 10 min → `429`.
   - Returns `{sessionToken, laptopId, userId, expiresAt}`.
3. Session token: 256-bit random, server keeps **only its SHA-256 hash**,
   scoped to one `laptopId` + `userId`, 30-day expiry, revocable
   (`POST /api/mirror/revoke`, or `server.mirror.revokeAll()` on desktop).
   A session from laptop A is meaningless on laptop B (isolation-tested).
4. Auth on every other call: header `x-mirror-session: <token>`
   (or `Authorization: Bearer <token>`).

## State sync (polling, 3 s)

`GET /api/mirror/state` → whitelist only:

```json
{ "laptopId": "…", "userId": "…", "version": "1.0.26", "serverTime": 0,
  "accounts": [{ "id": 1, "name": "AiSolution", "color": "#7c5cff",
                 "alwaysAllow": true, "needsAllow": false, "priority": 0 }],
  "pendingApprovals": [2],
  "recentResults": [{ "id": "…", "type": "message", "accountId": 1,
                      "status": "done", "result": {"ok": true}, "at": 0 }] }
```

## Commands (idempotent)

`POST /api/mirror/command`

```json
{ "id": "<client UUID — idempotency key>", "type": "message|comment|priority|always-allow|approve",
  "accountId": 1, "payload": { "text": "…" }, "createdAt": "<ISO>" }
```

Payloads: `message|comment {text}`, `always-allow {value}`,
`priority {direction:"up"|"down"}`, `approve {}`.
Credential-shaped payload keys (`cookie|token|password|session|auth`) are
stripped; text capped at 8000 chars; unknown account/type rejected.

Response `{id, status: "done"|"error", result, deduped}`.
**Dedupe:** the laptop keeps the last 500 command ids; a replayed id
(double-tap, retry, reconnect resend) returns the cached result with
`deduped:true` and never executes twice. Concurrent duplicates share one
execution. The mirror page stores an undelivered command in localStorage
and resends it **with the same id** on reconnect.
`GET /api/mirror/command/:id` fetches a result after reconnect.

Execution mapping (existing desktop actions): `approve → allow(id)`,
`always-allow → alwaysAllow(id,value)`, `comment → comment(id,text)`
(fillComposer). Honest fallbacks until desktop hooks land:
`message` without a send hook fills the composer and returns
`{filled:true, sent:false}`; `priority` without a hook returns
`status:"error", "priority hook not wired in desktop yet"`.

## Required desktop (main.js/renderer) hooks — NOT in this increment

In `startCompanion()` actions add:

```js
identity: () => ({ userId: accountEmail || loginId }),   // enforce pairing ID
priority: async (id, p) => { /* move in priorityOrder, saveState, layout */ },
message: async (id, text) => { /* fillComposer + press Send, verify */ },
onPairingCode: (code, expiresAt) => { /* show in Settings → Companion */ },
```

Plus: pass a stable `laptopId` (persist in userData) as 5th arg opts to
`companion.start(...)`; a "Revoke paired devices" button calling
`companionServer.mirror.revokeAll()`; add `mirror/**` + `android/**` are
NOT needed in the asar (companion.js is self-contained) — no package.json
change required for the mirror itself.

## Security notes

- Mirror traffic is plain HTTP on LAN by design (same as legacy companion);
  outside home use Tailscale/Cloudflare Tunnel (TLS) — never port-forward
  4780 raw to the internet.
- Sessions/pairing codes live in laptop memory only: restarting Muse Multi
  unpairs every device (safe default for this increment; persistence is a
  later, explicit decision).
- Approvals from the mirror run the same desktop `manualApprove` path;
  test fixtures only were used in VM tests, never a real approval card.

## Tests

`node mirror/test-mirror.js` — 34 checks: pairing (wrong user/code,
one-time, expiry, rate limit), hashed sessions, state whitelist/no-leak,
A/B isolation, toggle/priority/message/comment/approve round-trips on
inert fixtures, dedupe replay + concurrent, reconnect resume, revoke,
no-hook honesty, legacy regression. Preview: `node mirror/preview.js`.

## v1.0.34 messaging client

- State accounts add `profileId`, `threadId` (`<profileId>:main`),
  `preview`, `previewAt`, `unread`, `historyConnected`. Real accounts:
  preview/time/unread are `null` and `historyConnected:false` until tile
  chat history is wired — never faked. TEST mode samples carry clearly
  labelled fixture preview/unread/threads (`sampleCount` 1–100).
- `GET /api/mirror/thread?profileId=` → `{profileId, threadId,
  historyConnected, testMode, messages[]}`; real accounts return
  `historyConnected:false, messages:[]` + note until integration exists.
- Idle polling: send `x-state-hash: <stateHash from last state>`;
  unchanged state returns `{notModified:true, stateHash, serverTime}`
  (78 B) instead of the full list.
- Client: Chats list + conversation + separate Controls tab (Auto Allow
  never in chat), per-thread drafts, delivery states
  pending → host-confirmed → done, controls applied only after host ack.
  Preview: `mirror/make-preview.js`, benchmark: `mirror/benchmark.js`.

## v1.0.35 real chat history / preview / unread

- Extraction runs on the laptop tile only (`history.js` whitelist:
  text, role user/assistant, timestamp if present, thread id from URL;
  latest 50, 4000 chars/message, `[attachment]` placeholder, no URLs).
  Three selector strategies (`data-role`, `semantic-article`,
  `class-bubble`); matched strategy + counts logged on the laptop
  (never message text). muse.ai selectors unproven on VM.
- State accounts add `historyReason` (null when connected; else
  `tile-asleep|logged-out|history-not-loaded|extraction-empty|tile-failed`)
  and `previewStale`. Connected-empty (recognised chat surface, zero
  messages) is distinct from unavailable. Preview = latest snippet+time;
  unread = new assistant messages since host-tracked lastSeen (first
  sync = baseline).
- Per-profile mirror-share toggle (laptop Settings, default ON for
  paired devices): OFF profile absent from state entirely; thread/seen
  404, commands rejected.
- `GET /api/mirror/thread?profileId=` returns real whitelisted history
  on open (wakes tile if needed) or `historyConnected:false` + reason +
  `messages:[]`. History is never in the idle state poll.
- `POST /api/mirror/seen {profileId}` — explicit mark-seen on opening a
  conversation; returns host ack `{ok, unread, receiptId, hostAckAt}`.
  Thread fetch alone does not mark seen.
