# LV Zion Simple Sign-in — the remaining work, in 14 small steps

**Status: CLOSED, history only (marked 2026-11-04).** The simple sign-in work shipped and the active plan is now [PLAN-LV-ZION-APP.md](PLAN-LV-ZION-APP.md). Read this file for history, not as current instructions.
Written 2026-08-08 for a Codex handoff. Supersedes Sections 2–5 of
`/Users/anthony/.claude/plans/don-t-start-section-11-robust-mochi.md`, whose
Section 1 is shipped and whose Build log stays as history.

---

## Read this before touching anything

**LV Zion is LIVE.** Real congregation members use
https://lvzion.vercel.app right now. There is no staging environment.

**Sign-in changed completely on the evening of 2026-08-07 (Section 1, shipped).**
One form: username OR email, plus a password — administrators included. Passkeys,
PINs, magic-link sign-in and every step-up / re-authentication ceremony were
removed from the UI and the routes. The database tables are KEPT and simply
unreachable. Sign-up is open at `/signup`; a new account holds no permissions.

**Any document that says otherwise is history.** The compatibility page at
`/Users/anthony/Projects/preaching/docs/CODEX-HANDOFF.md` now redirects readers
to the current sources; its original July 31 body is preserved under
`/Users/anthony/Projects/preaching/docs/history/` for provenance only. The
session-start briefing is `/Users/anthony/Projects/preaching/docs/HANDOFF.md` —
**read fact −1 at the very top of it first.**

### Who does what

| Model | Role |
|---|---|
| **Sol** | Orchestrator. Reads this file, dispatches one step at a time, checks the result against that step's Verify block, appends to the Build log at the bottom. **Does group D itself** — that is the schema change on live member data. |
| **Luna** | Does groups A, B, C and E1. **One step per run.** Every step below is sized to fit one run. |
| **Terra** | Reviewer, read-only. Runs after **B2**, after **C1**, and after **D3**. Its rubric is written into those steps. |

### Delivery

Each step ends with its verification and Build log entry. Commit changes when
they are ready, and publish them when the current step and release workflow
call for it. This plan does not impose a blanket commit-only or no-push rule.

### Standing constraints — these have bitten before

- **The Postgres pool is `max: 1`.** Never put concurrent database reads in a
  `Promise.all` on the server. That exact shape once hung `/worship` for 300
  seconds against empty tables. The reasoning is in
  `/Users/anthony/Projects/preaching/src/lib/db/connection.ts:55-75`.
  **Scope this to server-side DB reads only** —
  `/Users/anthony/Projects/preaching/src/components/partner/manage/client.ts`
  has three `Promise.all` calls that fan out *browser* HTTP requests. Those are
  fine. Do not "fix" them.
- **Never delete data.** Nothing is ever dropped from the database. Retired
  tables stay and go unreachable.
- **Do not touch:** the Preaching Companion module's internals (it is parked),
  `PARTNER_REMINDERS_ENABLED`, `WORSHIP_SONG_PLANNER_ENABLED`,
  `LEGACY_PRIME_TIME_ENABLED`, `PREACHING_COMPANION_ENABLED`,
  `/api/rooms/tv` (the lobby wall display's feed), or
  `/api/internal/song-ingest` (the Signal robot's endpoint, bearer token).
- **`publicPersonName`** (`/Users/anthony/Projects/preaching/src/lib/public-name.ts`)
  is the single name-shortening rule and survives everything.
- **Never edit an applied migration.** The runner stores a checksum and will
  refuse. Add a new numbered file instead.

### The baseline every step must leave intact

```bash
cd /Users/anthony/Projects/preaching && npm test && npm run lint && npx tsc --noEmit --incremental false && npm run build
```

**470 Vitest tests · ESLint clean · TypeScript clean · production build clean ·
32 migrations validated.** `npm audit --omit=dev` reports 3 findings that are
pre-existing and are not yours.

### Corrections to the old plan

The old plan is wrong on seven points. They are already corrected inside the
steps below, but if you go back and read it, know this:

1. `join/[token]/page.tsx` does **not** redirect into `/partner`. It already goes
   to `/`. The only such redirect is `AppShell.tsx:105`.
2. `hasTemporaryAdminPin` is **not** in `flags.ts`. It is
   `temporary-public-access.ts:37`.
3. **`getPublicWorshipSchedule` is two different functions.** Deleting the
   Firebase one breaks `/demo/worship`.
4. There is **no build-id mechanism** for the service worker. One has to be
   introduced.
5. Making `layout.tsx` read `cookies()` would turn **27** prerendered routes
   dynamic, not 3.
6. The temporary-admin consumer list **omits `WorshipTimelineApp.tsx`** — 8 edit
   sites.
7. Migration 026's RLS block is a `DO $$` loop that matches only `rooms\_%`.
   Copied for a `partner_*` table it matches nothing and **silently leaves the
   new table with no RLS**.

---

# Group A — Never strand the user

*Was Section 2. Luna. Three steps, independent of each other — any order.*

---

## Step A1 — Make a deploy reach an installed phone app

**Goal:** shipping new code must replace the old service worker on a phone that
has LV Zion installed, without anyone clearing site data.

**Files**
- `/Users/anthony/Projects/preaching/public/sw.js` (132 lines)
- `/Users/anthony/Projects/preaching/src/components/PwaRegistration.tsx` (23 lines)

**What is already right — do not redo it**
- `activate` (`sw.js:45-64`) already sweeps every cache whose name starts with a
  known prefix but is not the current one. Bumping the version suffix
  self-cleans. Do not rewrite this.
- `self.skipWaiting()` (`sw.js:41`) is already unconditional on install.
- Both registration sites already pass `updateViaCache: "none"`. Keep them
  identical.

**What to do**
1. In `sw.js`, introduce a single version constant near the top and use it for
   **both** cache names. Today they are hardcoded `v1`:
   - `sw.js:3` → `lv-zion-offline-v1`
   - `sw.js:7` → `preaching-companion-public-static-v1`
   There is no build-id injection anywhere in this repo — `next.config.ts` has no
   `generateBuildId` and nothing writes into `sw.js`. **Introduce a plain
   hand-bumped constant** (e.g. `const VERSION = "2026-08-08a";`) and say in a
   comment that it must be bumped whenever cached assets change. Do not invent a
   build pipeline for this.
2. Bump that constant off `v1` in this same step, so the first deploy carrying
   this change is itself the one that evicts the old caches.
3. Replace `Response.error()` at **`sw.js:71`** with an inline HTML `Response`
   (a `new Response(html, { headers: { "Content-Type": "text/html" } })`) saying
   the person is offline and to reconnect. Today, if `/offline` is missing from
   the cache, the browser shows its own "can't be reached" chrome — a blank
   dead-end. Keep the existing `caches.match(OFFLINE_URL)` attempt first.
4. In `PwaRegistration.tsx`, add a **loop-guarded one-shot reload**: listen for
   `navigator.serviceWorker.addEventListener("controllerchange", …)` and reload
   once. Guard with a module-level boolean so a worker that keeps claiming cannot
   put the page in a reload loop. Do not add this to
   `WorshipNotificationControl.tsx`.

**Do not touch**
- The `push` and `notificationclick` handlers (`sw.js:94-131`) — worship
  notifications depend on them.
- The cache-first behaviour for `/_next/static/` (`sw.js:77-92`). Hashed assets
  are meant to be cached forever; the fix is eviction, not strategy.
- `/Users/anthony/Projects/preaching/src/app/offline/page.tsx` — it is fine.

**Verify**
```bash
cd /Users/anthony/Projects/preaching && npm run build && npm run lint && npx tsc --noEmit --incremental false && node -e "new (require('vm').Script)(require('fs').readFileSync('public/sw.js','utf8')); console.log('sw.js parses')"
```
Then confirm by reading: no literal `v1` remains in `sw.js`, and `Response.error()`
appears nowhere in it.

**Anthony's proof, which you cannot run for him.** Write this into the build log
as an owner step: *install the current production site on your phone (Safari →
Share → Add to Home Screen), then after the deploy, open it and confirm it shows
the new version without you clearing site data.*

**Build log:** what the version constant is called, and that the offline fallback
no longer returns a network error.

**Then commit and publish when the step is ready to ship.**

---

## Step A2 — Nothing lands on a blank page

**Goal:** close the three ways a member currently reaches an unstyled 404 or a
dead redirect.

**Files**
- NEW `/Users/anthony/Projects/preaching/src/app/not-found.tsx`
- `/Users/anthony/Projects/preaching/src/components/partner/AppShell.tsx`
- `/Users/anthony/Projects/preaching/src/proxy.ts`

**What to do**
1. **Add a root `not-found.tsx`.** There is none today, so every 404 — including
   the ones `proxy.ts` returns for closed Companion routes — falls through to
   Next's built-in page, unstyled and outside the app frame. Model it on
   `/Users/anthony/Projects/preaching/src/app/loading.tsx` (21 lines) for tone and
   colours. It needs a heading, one plain sentence, and a link to `/`.
2. **`AppShell.tsx:105`** currently does `router.replace("/partner")` when a
   signed-in member opens a Companion route while Companion is closed. `/partner`
   answers 404, so that is a redirect into a dead end. Change it to `/`.
   (The condition is `companionRouteBlocked`, defined at `AppShell.tsx:69-72`.)
3. **Fix the off-by-slash in `proxy.ts:217-222`.** `isCompanionRoute` uses
   `startsWith` with a **trailing slash**, so the bare forms slip the kill switch
   and render the real Companion page even though Companion is closed:
   `/partner/schedule`, `/partner/contacts`, `/partner/places`,
   `/partner/availability`. All four are linked from the app's own nav
   (`AppShell.tsx:40-42`). The correct pattern already exists 128 lines up at
   **`proxy.ts:89`**: `pathname === X || pathname.startsWith(`${X}/`)`. Apply that
   shape to each of the five entries.

**Do not touch**
- `/Users/anthony/Projects/preaching/src/app/partner/join/[token]/page.tsx`. The
  old plan claims it redirects to `/partner`. **It does not** — it already goes to
  `/`. Leave it alone.
- The paths deliberately NOT in `isCompanionRoute` — `/partner/me`,
  `/partner/manage`, `/partner/access`, `/partner/email`, `/partner/join/*`,
  `/partner/recover/*`, `/partner/request-access*`. Those are shared-account
  surfaces and must stay reachable.
- The `config.matcher` at `proxy.ts:15-33`.

**Verify**
```bash
cd /Users/anthony/Projects/preaching && npx vitest run src/proxy.test.ts && npm run lint && npx tsc --noEmit --incremental false
```
Add a case to `/Users/anthony/Projects/preaching/src/proxy.test.ts` proving the
bare `/partner/schedule` now 404s when `PREACHING_COMPANION_ENABLED` is unset.

**Build log:** the four paths that were slipping the kill switch.

**Then commit and publish when the step is ready to ship.**

---

## Step A3 — No 24-hour browser lockout

**Goal:** a failed auth request must never brick a device for a day.

**File**
- `/Users/anthony/Projects/preaching/src/lib/partner/client-http.ts` (215 lines)

**The problem, precisely.** `partnerFetch` derives an idempotency key from
`method + path + the whole request body`, SHA-256s it, and stores it in
`localStorage` under `preaching-partner-mutation:<hash>` for **24 hours**
(`client-http.ts:4`, `:31-33`, `:53`). If a response ever carries
`X-Idempotency-Status: completion-unconfirmed`, the record is marked and **every
later request with that same signature is refused client-side before any network
call** (`client-http.ts:139-146`), with no way to clear it. For
`/api/partner/auth/logout` and `DELETE /api/partner/auth/email` the body is
empty, so the signature is fixed per browser — one bad record and the person
cannot sign out for 24 hours.

**What to do**
1. Widen the early return in `idempotencyKeyFor` at **`client-http.ts:41-44`** so
   it also returns the all-null shape for paths starting `/api/partner/auth/`.
   That is sufficient on its own: every downstream branch is already null-guarded,
   no `Idempotency-Key` header is sent, and the server only engages idempotency
   when the header arrives (`src/lib/partner/http.ts:162`). **No server change is
   needed.**
2. Add a **one-time sweep** that removes any existing `preaching-partner-mutation:`
   keys for auth paths from `localStorage` on load, so devices already stranded
   unstick themselves. Without this, step 1 only stops new records.
3. Leave the `mutation_in_progress` / `mutation_status_unknown` retention at
   `client-http.ts:162-178` alone for non-auth routes — that behaviour is correct.

**Do not touch.** Five `partnerFetch` calls still hit auth routes, and
`/Users/anthony/Projects/preaching/src/components/partner/AccountEmailSettings.tsx:77`
puts a **plaintext password inside the hashed signature**. The exemption fixes
that as a side effect. The auth *forms* already bypass `partnerFetch` entirely via
`/Users/anthony/Projects/preaching/src/components/auth/auth-fetch.ts` — do not
route them back through `partnerFetch`.

**Verify**
```bash
cd /Users/anthony/Projects/preaching && npm test && npm run lint && npx tsc --noEmit --incremental false
```
Add a unit test asserting that a POST to `/api/partner/auth/logout` produces no
`Idempotency-Key` header and writes nothing to `localStorage`.

**Build log:** that auth routes no longer take an idempotency key, and that the
sweep clears already-stranded devices.

**Then commit and publish when the step is ready to ship.**

---

# Group B — Worship walls up

*Was the first half of Section 3. Luna. **B1 before B2.***

---

## Step B1 — Delete the temporary public access module

**Goal:** remove the shared-PIN back door into Worship. It is already keyless in
production (`WORSHIP_TEMPORARY_ADMIN_PIN` was deleted from Vercel at the go-live
flip), but the door is still in the code — and the check that used to fence that
actor off (`privilegedPasskeySatisfied`) was deleted in Section 1.

**This step is pure deletion. Make no behaviour choices.**

**Delete these files outright**
```
/Users/anthony/Projects/preaching/src/lib/worship/temporary-public-access.ts
/Users/anthony/Projects/preaching/src/lib/worship/temporary-public-access.test.ts
/Users/anthony/Projects/preaching/src/app/worship/admin-access/page.tsx          (and the empty dir)
/Users/anthony/Projects/preaching/src/components/worship/TemporaryWorshipAdminAccessForm.tsx
/Users/anthony/Projects/preaching/src/app/api/worship/temporary-admin-access/route.ts
/Users/anthony/Projects/preaching/src/app/api/worship/temporary-admin-access/route.test.ts   (and the empty dir)
```

**Then fix every consumer**

| File | What |
|---|---|
| `src/lib/worship/flags.ts` | Delete lines **34-43** (`isTemporaryPublicWorshipAccessEnabled` + its doc). Keep `isWorshipDisabled` and `isSongPlannerEnabled`. |
| `src/lib/partner/http.ts` | Delete the import at **15-18**, the `temporaryWorshipAccess?: boolean;` option at **120**, and collapse the actor ternary at **149-157** to `options.loadActor === false ? null : await ordinaryActor();` |
| `src/lib/worship/http.ts` | Delete the single line **74** (`temporaryWorshipAccess: true,`) |
| `src/lib/partner/types.ts` | Delete **33-34** (the JSDoc and `temporaryWorshipAdmin?: boolean;`) |
| `src/lib/partner/access-requests.ts` | Delete `refuseTemporaryAdmin` (**154-168**) and its two call sites at **526** and **638**. `PartnerError` is still used at 172 — keep the import. |
| `src/lib/worship/songs.ts` | Delete `refuseTemporaryWorshipAdmin` (~**327-339**) and its call site at **345** |
| `src/app/worship/page.tsx` | Delete the `temporary-public-access` import block (**22-27**), `isTemporaryPublicWorshipAccessEnabled` from the flags import (**17**), and the two props at **134** and **135-137** (`songPlannerAvailable` becomes plain). The signed-out branch is B2's job — leave it for now. |
| `src/components/worship/WorshipTimelineApp.tsx` | **The old plan misses this file.** 8 sites: **294-295**, **306-307**, **344-348** (the "Lock admin" button), **1671**, **1683**, **1713**, **2050-2069** (`lockTemporaryAdmin`), **2095-2096** |

**Tests that must be updated, not skipped**
```
src/lib/worship/kill-switch.test.ts                    (lines 5, 11, 16-17, 46-51)
src/lib/partner/http.test.ts                           (the vi.doMock at 67-70 and doUnmock at 76)
src/lib/partner/access-requests.integration.test.ts    (the whole it() block at 563-580)
src/lib/worship/songs.integration.test.ts              (the whole it() block at 393-400)
```

**Do not touch**
- `WORSHIP_TEMPORARY_PUBLIC_ACCESS` in Vercel. **Code deploys first, the
  environment variable second** — that order is deliberate. Removing the variable
  is an owner step; note it in the build log for Anthony.
- `isTemporaryWorshipAdmin` (`temporary-public-access.ts:201`) needs no consumer
  hunt — it already has none. It dies with the file.
- The `.claude/launch.json` entry `lv-zion-golive-publicschedule` becomes
  meaningless. Leave it; it is a local dev convenience, not shipped code.

**Verify**
```bash
cd /Users/anthony/Projects/preaching && grep -rn "temporaryWorshipAdmin\|temporary-public-access\|TemporaryWorship\|temporary-admin-access\|WORSHIP_TEMPORARY_PUBLIC_ACCESS" src/ tests/ ; echo "--- above must be EMPTY ---" ; npm test && npm run lint && npx tsc --noEmit --incremental false && npm run build
```

**Build log:** the file count deleted, and that removing the Vercel variable is
still owed.

**Then commit and publish when the step is ready to ship.**

---

## Step B2 — Worship asks people to sign in, and says why plainly

**Goal:** signed-out visitors go to sign-in; a signed-in member without Worship
gets an honest sentence instead of a fake "unavailable" screen.

**Files**
- `/Users/anthony/Projects/preaching/src/app/worship/page.tsx` (141 lines)
- Delete `/Users/anthony/Projects/preaching/src/components/worship/WorshipPublicSchedule.tsx` (201 lines)
- Delete `/Users/anthony/Projects/preaching/src/lib/worship/public-schedule.test.ts`
- `/Users/anthony/Projects/preaching/src/lib/worship/db.ts`
- `/Users/anthony/Projects/preaching/src/lib/worship/types.ts`

**What to do**
1. In `worship/page.tsx`, collapse the actor resolution at **68-73** to
   `const actor = await actorFromSessionToken(token).catch(() => null);` and
   replace the whole signed-out branch at **74-92** with
   `if (!actor) redirect("/signin?returnTo=/worship");`
2. Replace the fake-unavailable path. Today an authorization denial is hidden
   inside a generic "unavailable" screen (`unavailable` is set in the `catch` at
   **98-102**). A member whose account simply does not include Worship Duty should
   see a plain, calm sentence — *"Worship Duty isn't on your account yet. Ask your
   coordinator to add you."* — not a fault screen. Keep the genuine
   database-failure path as "unavailable"; only the authorization case changes.
   Model the panel on the one already in
   `/Users/anthony/Projects/preaching/src/app/rooms/page.tsx:51-66`.
3. Delete the now-dead public schedule: the component file, the **Postgres**
   `getPublicWorshipSchedule` (`worship/db.ts:499-536`), `toPublicWorshipServices`
   (`worship/db.ts:545-559`), and the types `WorshipPublicAssignment` /
   `WorshipPublicService` (`worship/types.ts:190-214`).
4. Clean the imports that go unused as a result — `worship/db.ts:13`
   (`publicPersonName`) and `worship/db.ts:23` (`WorshipPublicService`). ESLint
   will fail otherwise.

**Do not touch — this one will break the site**
- `/Users/anthony/Projects/preaching/src/lib/firebase-public-schedules.ts`. It
  exports a **different function with the same name**, `getPublicWorshipSchedule`
  at line 93, used by `/demo/worship`. Deleting it breaks that page.
- `/Users/anthony/Projects/preaching/src/lib/public-name.ts`. `publicPersonName`
  must survive — the lobby TV uses it via
  `rooms/service.ts` → `publicRoomName` → `publicPersonName`.
- `groupServicesByMonth` / `initialScheduleMonthKey` in
  `src/lib/worship/schedule-months.ts` — `WorshipTimelineApp` still uses them.
- `worship/page.tsx`'s existing `robots: { index: false, follow: false }`
  (line 39-41). Keep it.

**Terra reviews after this step.** Rubric: is any Worship surface still reachable
signed out; did any `temporaryWorshipAdmin`, passkey or PIN remnant survive in a
reachable path; does the new denial sentence leak anything about other members.

**Verify**
```bash
cd /Users/anthony/Projects/preaching && npm test && npm run lint && npx tsc --noEmit --incremental false && npm run build && grep -rn "WorshipPublicSchedule\|toPublicWorshipServices\|WorshipPublicService" src/ ; echo "--- above must be EMPTY ---"
```
Also confirm `/demo/worship` still builds and
`grep -n "getPublicWorshipSchedule" src/lib/firebase-public-schedules.ts` still
returns line 93.

**Build log:** that the Firebase namesake was deliberately left alone.

**Then commit and publish when the step is ready to ship.**

---

# Group C — Rooms opens, Preaching sleeps

*Was the second half of Section 3. Luna. Independent of each other.*

---

## Step C1 — A public Study Rooms day board

**Goal:** anyone can see which study rooms are taken, at the same level of detail
the lobby TV already shows in public. The current LV Zion page is deliberately
redacted and read-only; protected Rooms APIs retain the server-side grant
boundary, while actual booking remains at the separate Firebase scheduler.

**Files**
- `/Users/anthony/Projects/preaching/src/app/rooms/page.tsx` (85 lines)
- `/Users/anthony/Projects/preaching/src/lib/public-schedule-adapters.ts`
- `/Users/anthony/Projects/preaching/src/components/rooms/RoomsApp.tsx` (1151 lines)

**What to do**
1. **`rooms/page.tsx:49`** currently does
   `if (!actor) redirect("/signin?returnTo=/rooms")`. Replace that with a public
   render: call `getPublicRoomTvSnapshot` from
   `/Users/anthony/Projects/preaching/src/lib/rooms/service.ts:962` **directly**
   (a server function call, not an HTTP request), adapt it, and pass
   `publicSchedule` to `RoomsApp`. One sequential call — the pool is `max: 1`.
2. **Write a new adapter** in `public-schedule-adapters.ts`, a sibling of
   `roomsScheduleSnapshot` (**150-193**). Copy that function's shape: it builds a
   full `RoomsSnapshotView`, hardcodes `purpose: "other"` at line **160**, sets
   `capabilities` to the anonymous shape at **178-183**, and lists **rooms only**
   at **184-189**. `getPublicRoomTvSnapshot` returns a flatter shape
   (`{unitId, start, end, name, purpose}`) so a straight reuse will not typecheck.
3. **Fix the polling guard — this is the real bug in this step.**
   `RoomsApp.tsx:296` reads `if (previewMode) return;`. A public board passing
   only `publicSchedule` would poll `/api/rooms/snapshot` every 30 seconds
   (`RoomsApp.tsx:320`) — and that endpoint requires a session. Change line 296 to
   `if (previewMode || publicSchedule) return;` and add `publicSchedule` to the
   dependency array at line **310**.
   Then audit the other `previewMode`-only guards for the same problem:
   **332** (`changeDate`), **364**, **407**, **969**, **1044**, **1078**.
4. Add `robots: { index: false, follow: false }` to the `metadata` at
   `rooms/page.tsx:17-20`. It has none today, unlike `/worship`.
5. Keep the public board read-only. Do not add a booking CTA to the current
   `/rooms` page; if a member needs to book or manage a room, direct them to the
   separate [https://lvrooms.web.app](https://lvrooms.web.app) scheduler. The
   protected `/api/rooms/*` routes continue to enforce Rooms access server-side.

**Do not touch**
- `/api/rooms/tv` or its route — the physical lobby screen reads it.
- The `publicSchedule` prop itself. It **already exists** on `RoomsApp`
  (default at line 254, type at 264) and ~20 render sites already honour it
  correctly. You are adding a caller and fixing one guard, not building a feature.
- `getPublicRoomTvSnapshot`'s redaction: `publicRoomName` and `publicPurpose`
  are what keep names short and purposes coarse. Do not widen what it returns.
- Whiteboards and TVs. **Study rooms only** on the public board.

**Terra reviews after this step.** Rubric: can a stranger learn more from the
public `/rooms` board than the lobby TV already shows on the wall; does the page
make any authenticated request; is it excluded from search engines.

**Verify**
```bash
cd /Users/anthony/Projects/preaching && npm test && npm run lint && npx tsc --noEmit --incremental false && npm run build
```
Then, with a dev server running and **no** session cookie, load `/rooms` and
confirm: it renders a board, it does **not** redirect, and the network tab shows
**no** request to `/api/rooms/snapshot` even after 60 seconds.

**Build log:** the polling guard fix, and that whiteboards/TVs stay private.

**Then commit and publish when the step is ready to ship.**

---

## Step C2 — Preaching goes to sleep

**Goal:** the home page says "Coming soon" and the module switcher stops offering
a tab that 404s. Zero changes inside the Preaching module itself.

**Files**
- `/Users/anthony/Projects/preaching/src/app/page.tsx` (246 lines)
- `/Users/anthony/Projects/preaching/src/components/LvZionModuleNav.tsx` (89 lines)
- `/Users/anthony/Projects/preaching/src/components/AppFrame.tsx`
- `/Users/anthony/Projects/preaching/src/app/layout.tsx`

**What to do**
1. **The home card** is `page.tsx:112-127`. Make it permanently muted: no `href`
   (the `ModuleCard` component at `page.tsx:178` already renders a non-clickable
   `<section>` when `href` is undefined), eyebrow **"Coming soon"**, action text
   that does not invite a click. Anthony's decision: it is greyed and not
   clickable, and he will return to it later.
2. **The nav tab.** `LvZionModuleNav.tsx:44-46` conditionally inserts the
   `/partner` tab. Remove that spread and the demo entry at line **39**, then
   remove the now-unused `preachingEnabled` prop: its destructure (**21**), doc
   (**24-32**) and type (**33**).
3. **Unwind the prop chain**, or leave it — your choice, but be consistent:
   `AppFrame.tsx:13, 17, 87` and `layout.tsx:63-67, 72`. If you remove it from
   the nav you must at minimum stop passing it there.

**Watch for this — it will fail lint**
Removing the card and tab orphans imports:
- `page.tsx:2` — `MapPinned`
- `page.tsx:9` — `isCompanionConfinedToPilot` (its only use is `preachingConfined`
  at line 24, which only the card uses)
- `LvZionModuleNav.tsx:5` — `MapPinned`

Also check the hero copy at `page.tsx:83-93`, which branches on
`preachingEnabled` at lines **87** and **89** and will read oddly once the card
is permanently muted.

**Do not touch**
- Anything under `/Users/anthony/Projects/preaching/src/app/partner/` or
  `src/lib/partner/` beyond what is listed. The module is parked, not deleted.
- `PREACHING_COMPANION_ENABLED`. The routes stay closed by that existing switch;
  this step only stops advertising them.
- `proxy.ts:124-128` — that `preachingEnabled` is a **different local variable**
  fed by the proxy's own logic. Leave it.

**Verify**
```bash
cd /Users/anthony/Projects/preaching && npm test && npm run lint && npx tsc --noEmit --incremental false && npm run build && npx vitest run tests/e2e/public-demo.spec.ts 2>/dev/null || true
```
Then load `/` and confirm the Preaching card is visibly muted and not a link, and
the switcher shows two tabs.

**Build log:** that the module's own code was untouched.

**Then commit and publish when the step is ready to ship.**

---

# Group D — Per-app permissions

*Was Section 4. **Sol does this group itself** — it is a schema change on live
member data and the hardest work remaining. Five steps, strictly in order.*

---

## Step D1 — Migration 032: the grants table

**Goal:** a table that records "this person may use Worship / Rooms", who granted
it, and when it ended.

**File:** NEW `/Users/anthony/Projects/preaching/migrations/partner/032_module_grants.sql`

**The runner's rules — it will refuse otherwise**
(`/Users/anthony/Projects/preaching/scripts/migrate-partner.mjs`)
- Filename must match `/^\d{3}_[a-z0-9_]+\.sql$/` — three digits, underscore,
  lowercase only. No hyphens, no capitals.
- Numbering must be gapless. `031` exists, so this is `032`.
- The file must be exactly: optional `--` comments, then `BEGIN;`, the body, and
  `COMMIT;` with nothing after.
- The last statement before `COMMIT;` inserts the ledger row. Version is
  `1000 + file number`, so **`1032`**.
- Applied migrations are checksummed and immutable. Never edit one.

**House style:** read `/Users/anthony/Projects/preaching/migrations/partner/031_open_signup_rate_limit.sql`
(42 lines) first — a long comment block explaining *why*, then the change.

**Shape.** Mirror `rooms_coordinator_appointments`
(`migrations/partner/026_study_rooms.sql:40-67`): TEXT primary key; `user_id`,
`granted_by_user_id`, `ended_by_user_id` all `REFERENCES partner_profiles(id)`;
`started_at`/`ended_at` as an open interval rather than a boolean; reason columns
with `char_length(trim(...)) BETWEEN 1 AND 500` checks; `CHECK (ended_at IS NULL
OR ended_at >= started_at)`. Add `module TEXT NOT NULL CHECK (module IN
('worship','rooms'))`.

**The partial unique index differs from the one you are copying.**
`rooms_coordinator_appointments` uses `(user_id) WHERE ended_at IS NULL`. This
table is per module, so it must be:
```sql
CREATE UNIQUE INDEX IF NOT EXISTS uniq_partner_active_module_grant
  ON partner_module_grants(user_id, module) WHERE ended_at IS NULL;
```

**⚠️ Do NOT copy migration 026's RLS block.** It is a `DO $$` loop over
`pg_tables WHERE tablename LIKE 'rooms\_%'`. Copied verbatim it matches nothing,
succeeds silently, and leaves this table **with no row-level security at all**.
Write the statements explicitly:
```sql
ALTER TABLE partner_module_grants ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE partner_module_grants FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON TABLE partner_module_grants FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON TABLE partner_module_grants FROM authenticated;
  END IF;
END;
$$;
```
The `IF EXISTS` guards are required — a local dev Postgres has no Supabase roles
and the migration must still run there.

**Do not touch**
- Any existing file in `/Users/anthony/Projects/preaching/migrations/partner/`.
  They are checksummed and immutable; the runner refuses a changed one.
- The production database. Applying this is Anthony's step, not yours.
- `migrations/partner/026_study_rooms.sql` — read it, copy the table shape, but
  change nothing in it.

**Verify**
```bash
cd /Users/anthony/Projects/preaching && npm run migrate:partner:check && npm run migrate:partner:rehearse
```
The rehearsal replays every migration into a throwaway in-memory database. It
must report **33** Partner migrations.

**Applying it to production is an owner step.** Do not run it. Write the exact
procedure into the build log and into `docs/SETUP-GUIDE.md`, following how
migrations 027–031 were documented.

**Then commit and publish when the step is ready to ship.**

---

## Step D2 — Work out what each account may open

**Goal:** one pure function, one extra indexed read, `actor.modules`.

**Files**
- NEW `/Users/anthony/Projects/preaching/src/lib/module-access.ts`
- `/Users/anthony/Projects/preaching/src/lib/partner/service.ts`
- `/Users/anthony/Projects/preaching/src/lib/partner/types.ts`

**The rule**
- `worship` = an active grant **OR** an active worship department membership **OR**
  app admin
- `rooms` = an active grant **OR** app admin

**Where the read goes.** `buildActor` is `service.ts:282-330`. It already does
three sequential reads: memberships (**288-290**), `canonicalAuthorizationSnapshot`
(**291-293**), `activeWorshipDepartmentRoles` (**295-298**). Insert **one** more
`await` immediately after line 298, before the `return` at 303. Add `modules` to
the returned object and to `PartnerActor` in `types.ts:29-53`.

**No `Promise.all` in this path.** There is none there today — deliberately. Keep
it that way. (Browser-side `Promise.all` in `manage/client.ts` is unrelated and
must not be touched.)

**Tolerate an un-migrated database.** Production may run this code before
migration 032 is applied. Copy the `to_regclass` existence probe from
`activeWorshipDepartmentRoles` (`service.ts:337-339`) and return no grants when
the table is absent. Without this the site goes down between deploy and
migration.

**Also do:** `actorDto` (`service.ts:123-169`) is what reaches the browser. It does
**not** currently expose `communityStanding`. Add `modules` to its `scopes` object
(around line 153-167) so the client can render from it.

**Do not touch**
- `canonicalAuthorizationSnapshot` (`service.ts:218-280`) or
  `activeWorshipDepartmentRoles` (`service.ts:332-354`). Read them as the pattern
  to copy; change neither.
- The three `Promise.all` calls in
  `/Users/anthony/Projects/preaching/src/components/partner/manage/client.ts`.
  They fan out browser HTTP requests, not pool queries. They are correct.
- `communityStanding`. It retires in D3, not here — removing it now breaks the
  Rooms and phone-verification checks that currently depend on it.

**Verify**
```bash
cd /Users/anthony/Projects/preaching && npm test && npm run lint && npx tsc --noEmit --incremental false
```
Add integration coverage in the style of the existing PGlite suites (they run the
real migrations): an app admin gets both modules; a worship member gets worship
and not rooms; a fresh sign-up gets neither; an ended grant does not count.

**Then commit and publish when the step is ready to ship.**

---

## Step D3 — Make the grants actually decide things

**Goal:** pages and APIs enforce `actor.modules`, and the interim check retires.

**What to do**
1. The Worship denial built in **B2** now checks `actor.modules.worship`.
2. Authenticated Rooms booking APIs and service functions check
   `actor.modules.rooms`. The C1 public `rooms/page.tsx` remains actor-free by
   design: it is the read-only board and must stay public.
3. Retire `communityStanding`. It was added in Section 1 as an explicit stopgap —
   `types.ts:38-48` says so — and it is checked in
   `/Users/anthony/Projects/preaching/src/lib/rooms/service.ts`
   (`requireCommunityStanding`) and
   `/Users/anthony/Projects/preaching/src/lib/partner/texting.ts`
   (`startPhoneVerification`). Replace both with the right module check, and
   remove the field from `types.ts`, `buildActor`, `private-pilot.ts:334`, and the
   test fixtures that set it.

**Do not touch**
- `/api/rooms/tv` and `/api/internal/song-ingest`. Neither takes an actor.
- The public Rooms board from C1 — it has no actor at all and must keep working.

**Terra reviews after this step.** Rubric: can an account with no grants reach any
Worship or Rooms data through any page or API; is any check enforced only in the
UI; did retiring `communityStanding` leave a route with no check at all.

**Verify**
```bash
cd /Users/anthony/Projects/preaching && grep -rn "communityStanding" src/ ; echo "--- above must be EMPTY ---" ; npm test && npm run lint && npx tsc --noEmit --incremental false && npm run build
```

**Then commit and publish when the step is ready to ship.**

---

## Step D4 — The "Members & access" screen

**Goal:** Anthony turns Worship and Rooms on or off per person, and can finally
set the backup administrator's email.

**File:** `/Users/anthony/Projects/preaching/src/components/partner/manage/ManagementApp.tsx` (597 lines) + a new panel file + a new API route

**There is no panel registry — four exact edits add a tab:**
1. **line 19** — the `Tab` union type
2. **lines 29-35** — the `TABS` array (`{ id, label, icon }`)
3. **lines 99-103** — the role visibility filter. Restrict this panel to
   `app_admin`, the same way `support` is.
4. **lines 132-148** — the render chain (`{tab === "..." && <Panel />}`)

**Follow `SupportPanel`** (`src/components/partner/manage/SupportPanel.tsx`, 114
lines) — it is the existing admin-only panel that takes no props and fetches its
own data. Follow `PeoplePanel.tsx:98-101` for how a panel calls an API directly
with `partnerFetch`.

**The backup administrator's email** already has a working endpoint:
`/Users/anthony/Projects/preaching/src/app/api/partner/members/[id]/recovery-email/route.ts`
→ `setRecoveryEmailForAccount` (`src/lib/partner/email-auth.ts:1251`). It has
never had a UI, and that is why LV Zion still has one usable administrator. Give
it a field on this screen. **Note:** that route's doc comment at lines 13-19 is
stale — it still talks about a passkey step-up, which no longer exists. Fix the
comment while you are there.

**Every grant change must be audited** — follow the audit pattern already used by
the appointment code.

**Do not touch** the three `Promise.all` calls in
`src/components/partner/manage/client.ts` (**15**, **55**, **74**). They fan out
browser HTTP requests, not pool queries. They are correct.

**Verify**
```bash
cd /Users/anthony/Projects/preaching && npm test && npm run lint && npx tsc --noEmit --incremental false && npm run build
```
Then open `/partner/manage` as an admin, toggle a grant, and confirm an audit row
was written.

**Then commit and publish when the step is ready to ship.**

---

## Step D5 — The home page follows the grants

**Goal:** cards and tabs show what the person can actually open. A grant-less
account sees "no apps yet — ask your coordinator".

**Files:** `/Users/anthony/Projects/preaching/src/app/page.tsx`,
`/Users/anthony/Projects/preaching/src/components/AppFrame.tsx`,
`/Users/anthony/Projects/preaching/src/components/LvZionModuleNav.tsx`

**⚠️ Do NOT make `RootLayout` read `cookies()`.**
`/Users/anthony/Projects/preaching/src/app/layout.tsx` is a static server
component today. Making it read `cookies()` turns **27 statically prerendered
routes dynamic** — verified against `.next/prerender-manifest.json`, and it
includes `/privacy`, `/terms`, `/offline`, `/manifest.webmanifest`,
`/partner/manage`, `/partner/me` and `/partner/schedule`. The service worker
installs from `/offline`.

**Instead:** read the session in a small `async` server component rendered inside
`AppFrame`'s chrome slot, so only that subtree opts into dynamic rendering. The
prop channel layout → `AppFrame` → `LvZionModuleNav` already exists
(`layout.tsx:72` → `AppFrame.tsx:13,17` → `AppFrame.tsx:87` →
`LvZionModuleNav.tsx:19-34`) — you are adding a value, not a pattern.

`/Users/anthony/Projects/preaching/src/app/page.tsx` is already `force-dynamic`
(line 13) and already loads the actor (line 22), so the home cards need no new
plumbing at all.

**Never re-derive access in the browser.** The server decides; the client renders.

**Do not touch**
- `/Users/anthony/Projects/preaching/src/app/layout.tsx`'s static nature — see the
  warning above. This is the one change in this step that could take pages down.
- `/Users/anthony/Projects/preaching/src/app/offline/page.tsx`. The service worker
  installs from it, so it must stay statically prerendered.
- The Preaching card. It is permanently muted by decision (step C2), regardless of
  any grant.

**Verify**
```bash
cd /Users/anthony/Projects/preaching && npm run build 2>&1 | grep -E "○|ƒ" | head -40
```
Compare that list against `git stash`-ed output — `/privacy`, `/terms` and
`/offline` must still be `○ (Static)`. Then `npm test && npm run lint && npx tsc --noEmit --incremental false`.

**Then commit and publish when the step is ready to ship.**

---

# Group E — Finish

---

## Step E1 — Make the documentation true

*Luna. Prose only — no code changes.*

**Goal:** no document tells a member or an operator to use a PIN, a passkey, or a
step-up.

**Counted, not guessed:**

| File | Lines | Passages | Shape of the work |
|---|---|---|---|
| `/Users/anthony/Projects/preaching/docs/USER-MANUAL.md` | 467 | **16** | Two near-total rewrites: **253-289** ("Join and sign in" → "If you cannot sign in at all") and **73-94** (temporary launch access). Plus single-sentence swaps at 58, 121, 203-204, 232. Line **279** says coordinators and administrators *cannot* use passwords — the exact opposite of the truth now. |
| `/Users/anthony/Projects/preaching/docs/SETUP-GUIDE.md` | 992 | **25** | Already carries a ⚠️ banner at 5-11 — keep it, it is correct. Groups at 32-59, 99, 172, 202, 245-249, 296-308, 482, 685-694, 769-772, 954-970. |
| `/Users/anthony/Projects/preaching/docs/TROUBLESHOOTING.md` | 225 | **20** | Densest. **Four whole sections stop making sense** — 17-20, 66-72, 131-133 get deleted; **93-101** ("PIN sign-in fails") gets replaced with a password equivalent. Add **"I can't sign in"**. |

**Also:**
- `/Users/anthony/Projects/preaching/docs/HANDOFF.md` — fact −1 at the top is
  current and correct. Sweep the body for contradictions below it.
- `/Users/anthony/Projects/preaching/docs/CODEX-HANDOFF.md` — keep it as a short
  compatibility redirect; preserve the original body only as dated history.
- `/Users/anthony/Projects/preaching/README.md` and
  `/Users/anthony/Projects/README.md` — already updated for Section 1; check they
  still match after Groups B–D.

**Do not touch — keep these.** Operator env-var checks that are still real —
`PARTNER_PIN_PEPPER` still signs things (`TROUBLESHOOTING.md:101`),
and the email delivery checks at `TROUBLESHOOTING.md:112` still matter for reset
links. Verify against the code before deleting an operator instruction.

**Verify**
```bash
cd /Users/anthony/Projects/preaching && grep -rniE "six-digit PIN|passkey|Face ID|fingerprint|magic link|step.up" docs/USER-MANUAL.md docs/TROUBLESHOOTING.md | grep -viE "removed|history|no longer|was |used to" ; echo "--- above should be empty or clearly historical ---"
```

**Then commit and publish when the step is ready to ship.**

---

## Step E2 — Anthony's walkthrough

*Not an AI step. Sol writes this out as a tap-by-tap checklist and stops.*

On a real phone, in this order:

1. **Sign up fresh** at [https://lvzion.vercel.app/signup](https://lvzion.vercel.app/signup) → land on home → see
   "no apps yet".
2. **Grant yourself Worship and Rooms** from [Members & access](https://lvzion.vercel.app/partner/manage)
   → reload → both cards open.
3. **See a duty** in [Worship Duty](https://lvzion.vercel.app/worship). Open
   [Study Rooms](https://lvzion.vercel.app/rooms) and confirm that the public board
   stays redacted and read-only: a Rooms grant does not make booking or manage
   controls appear on the current page. If you test actual booking or management,
   do it separately at [https://lvrooms.web.app](https://lvrooms.web.app) and report
   that result as the independent Firebase scheduler; the calendars do not sync.
4. **Forgot password** round trip: sign out, use [Sign in](https://lvzion.vercel.app/signin)
   to reset by email, then sign back in.
5. **A stranger's view:** in a private window, [Study Rooms](https://lvzion.vercel.app/rooms)
   shows the public board and [Worship Duty](https://lvzion.vercel.app/worship) asks
   for sign-in.
6. **The PWA proof from A1:** with the app installed, a new deploy must reach it
   without clearing site data.
7. The two checks deferred since the old plan: the coordinator Sheet-write, and
   iPhone push (VAPID-based, independent of the removed passkey *sign-in* — it
   should still work, but it has never been checked since).

---

# Build log

*Sol appends one entry per step: date, what shipped, any deviation, what the next
step must know, and whether the step's sizing was right.*

<!-- Section 1 (2026-08-07) is recorded in the old plan file and is not repeated here. -->

- **2026-08-08 — Step A1 complete.** `public/sw.js` now uses the hand-bumped
  `VERSION = "2026-08-08a"` for both cache names, so the first deploy carrying
  this change evicts the old `v1` caches. If `/offline` is not cached, the worker
  now returns an inline HTML page that says the person is offline and to
  reconnect, instead of `Response.error()`. `PwaRegistration` listens for
  `controllerchange` and reloads once, with a module-level loop guard; the
  notification handlers and static-asset cache strategy were left unchanged.
  Verification: `next build --webpack`, ESLint, TypeScript, `sw.js` parsing, and
  the no-`v1`/no-`Response.error()` assertions all passed. The default Turbopack
  build was stopped after several silent minutes; its Webpack fallback passed.
  The first Webpack retry was blocked only by the sandbox's DNS restriction for
  `fonts.googleapis.com`, then passed with network access enabled. **Owner step
  remains:** install the current production site from
  [https://lvzion.vercel.app](https://lvzion.vercel.app) on the phone with
  Safari → Share → Add to Home Screen, then after Anthony pushes and deploys,
  open it and confirm the new version arrives without clearing site data.
  **Next:** Step A2 — Nothing lands on a blank page. Sizing was right: one
  focused client/PWA change fit this step.

- **2026-08-08 — Step A2 complete.** The root app now has a styled not-found
  page with a clear route home, and `PartnerAppShell` sends a signed-in member
  home instead of redirecting a blocked Companion screen into `/partner`'s
  404. The Companion kill switch now covers the bare `/partner/schedule`,
  `/partner/contacts`, `/partner/places`, and `/partner/availability` paths as
  well as their child routes; the same exact-or-child pattern also covers
  assignments. Verification: the new bare-schedule regression test first
  reproduced the defect as `200`, then the focused proxy suite passed all 20
  tests, ESLint passed, and TypeScript passed with incremental compilation off.
  The shared-account surfaces, join page, and proxy matcher were left unchanged.
  **Next:** Step A3 — No 24-hour browser lockout. Sizing was right: one focused
  routing and fallback-page change fit this step.

- **2026-08-08 — Step A3 complete.** `partnerFetch` now exempts every
  `/api/partner/auth/*` request from client idempotency keys, so auth requests
  send no `Idempotency-Key` header and write nothing to the mutation store. The
  one-time browser-load sweep removes path-tagged auth records plus the legacy
  fixed-signature logout and email-delete records that could strand a device;
  non-authentication idempotency behavior remains unchanged. `auth-fetch.ts` and
  server-side idempotency handling were left untouched. Verification: the exact
  required `npm test`, `npm run lint`, and `npx tsc --noEmit --incremental false`
  commands passed — 474 tests across 58 files, 7 skipped, ESLint clean, and
  TypeScript clean. The first cold parallel test run hit unrelated integration
  timeouts; the affected suites passed with the repository's generous timeout
  settings, and the exact full command passed on the final run. **Next:** Step
  B1 — Delete the temporary public access module. Sizing was right: one focused
  client-helper change and its unit coverage fit this step.

- **2026-08-08 — Step B1 complete.** Deleted the six temporary public-access
  source/test files and removed both now-empty route directories: the shared
  Worship admin actor/cookie module, its admin-access page and form, and its
  temporary-admin API route plus tests. Removed every consumer from the
  partner route wrapper, Worship route, actor type, access-request and song
  services, Worship page/timeline, and home-page copy/links; the related
  refusal and kill-switch tests were removed with the retired behavior. The
  public Worship path now uses ordinary signed-in session resolution, so the
  deleted shared-PIN actor cannot be recreated by any page or API.
  Verification: the B1 source/test reference scan was empty; focused B1 tests
  passed 53/53; the final full suite passed 462 tests across 56 files; ESLint,
  TypeScript with incremental compilation disabled, and `next build --webpack`
  all passed. The default Turbopack build was stopped after a bounded silent
  wait; the repository's established Webpack fallback passed and its route
  list contains neither deleted route. **Owner step remains:** after this code
  deploys, remove `WORSHIP_TEMPORARY_PUBLIC_ACCESS` from Vercel Production;
  do not remove it before the code is live. **Next:** Step B2 — Worship asks
  people to sign in, and says why plainly. Sizing was right: one focused
  security deletion fit this step.

- **2026-08-08 — Step B2 complete.** Signed-out visitors still resolve through
  the ordinary session cookie and are sent to `/signin?returnTo=/worship`.
  A signed-in member whose account does not have Worship Duty now sees the
  exact sentence, “Worship Duty isn't on your account yet. Ask your coordinator
  to add you.” Genuine database failures continue through the existing
  “unavailable” path. Deleted the temporary Postgres public schedule component
  and test, `getPublicWorshipSchedule`, its public projection, and the two
  public schedule types; the separate Firebase `/demo/worship` implementation
  and `/Users/anthony/Projects/preaching/src/lib/firebase-public-schedules.ts`
  were left unchanged. Verification: focused Worship tests passed 155/155;
  the full suite passed 455 tests across 55 files; ESLint, TypeScript with
  incremental compilation disabled, and `next build --webpack` all passed. The
  default Turbopack build was stopped after a bounded silent wait; the Webpack
  route list still contains `/demo/worship` and `/worship`. An independent
  Terra read-only review passed the six B2 authorization, deletion, Firebase,
  reachable-path, and scope checks. **Next:** Step C1 — A public Study Rooms
  day board. Sizing was right: one focused access-message and public-schedule
  deletion fit this step.

- **2026-08-08 — Step C1 complete.** `/rooms` now renders the redacted public
  Study Rooms day board directly from `getPublicRoomTvSnapshot`, adapted into
  the existing read-only `RoomsApp` path. The public snapshot exposes only the
  four study rooms; whiteboards and TVs remain private. Public polling,
  online-recovery, date, booking, management, and reservation mutation paths
  all stop before calling private APIs, and open slots link to “Sign in to
  book” at `/signin?returnTo=/rooms`. The route is marked `noindex, nofollow`.
  Verification: 455 Vitest tests across 55 files passed; ESLint, TypeScript,
  and `next build --webpack` passed. The default Turbopack build was stopped
  after a bounded silent wait, matching the earlier steps' behavior. An
  anonymous 60-second Playwright check against local `/rooms` returned 200,
  stayed on `/rooms`, and recorded zero requests to `/api/rooms/snapshot`.
  The local database was unavailable, so that browser check exercised the
  public unavailable fallback rather than populated reservation cells. Terra's
  independent C1 review passed the public redaction, private-request guards,
  robots, and sign-in-link checks. **Next:** Step C2 — Preaching goes to sleep.
  Sizing was right: one public caller, adapter, and read-only guard change fit
  this step.

- **2026-08-08 — Step C2 complete.** The home page now keeps Preaching visibly
  muted as a non-clickable **Coming soon** card, with no route or preview
  invitation from the shared home. The LV Zion module switcher now offers only
  Worship Duty and Study Rooms in both live and demo chrome; the parked
  Preaching module, its direct demo route, and its existing route switch were
  left untouched. The unused `preachingEnabled` prop chain and the old home-card
  pilot/preview logic were removed. Verification: 455 Vitest tests across 55
  files passed; ESLint and TypeScript passed; the production Webpack build
  passed and retained `/demo/preaching` as a route. The focused public-home
  Playwright check passed on desktop and 390px phone views (2/2), confirming the
  muted card, no Preaching card link, and the two-tab switcher. The full legacy
  `public-demo.spec.ts` file was also attempted; its remaining failures are
  local-fixture issues outside C2 (the Firebase schedule label is unavailable
  in this isolated checkout, and the existing axe loop loses its page context
  during the demo navigation). The default Turbopack build was blocked by the
  isolated checkout's out-of-root dependency symlink, so Webpack was the
  established fallback. **Next:** Group D — per-app permissions, beginning
  with Step D1 — Migration 032: the grants table. Sizing was right: one small
  home/navigation retirement fit this step.

- **2026-08-08 — Step D1 complete.** Added
  `/Users/anthony/Projects/preaching/migrations/partner/032_module_grants.sql`
  with the per-person/per-module open grant interval, grant and ending reasons,
  foreign keys to `partner_profiles`, the active-grant uniqueness rule, and
  explicit guarded RLS plus browser-role revokes. The migration is additive and
  creates no grants. Local verification passed:
  `npm_config_cache=/tmp/npm-cache npm run migrate:partner:check` validated 33
  ordered Partner migrations, and
  `npm_config_cache=/tmp/npm-cache npm run migrate:partner:rehearse` replayed 1
  legacy and 33 Partner migrations from empty plus the documented production
  boundary through 021.

  **Production owner procedure — executed August 8, 2026.** Before applying,
  a current restorable encrypted backup was confirmed and the current
  ledger, table counts, representative legacy checksums, and restore access.
  In the Supabase SQL editor for project `cvuwdlmlukepwfffpgdu`, query the
  latest `partner_schema_migrations` version. Production is expected at 1030:
  apply the complete, byte-exact
  `/Users/anthony/Projects/preaching/migrations/partner/031_open_signup_rate_limit.sql`
  first, then the complete, byte-exact
  `/Users/anthony/Projects/preaching/migrations/partner/032_module_grants.sql`.
  If the ledger is already 1031, apply only 032; any other version requires
  reconciliation before proceeding. The preferred application path is
  preceded by a `partner_ordered_migrations` preflight: it must be a contiguous
  prefix of the checked-in files (`000` through `030` at schema 1030, or `000`
  through `031` at schema 1031) and every returned checksum must match its
  corresponding file. A schema-ledger version alone is not enough; stop on a
  missing row, gap, or mismatch. Then use
  `cd /Users/anthony/Projects/preaching && npm run migrate:partner` with
  `DATABASE_URL` held out of band and pointed at the Supabase session pooler on
  port 5432, never the app's transaction pooler on 6543. If the password is
  unavailable, use the established Management API process in
  `/Users/anthony/Projects/preaching/docs/HANDOFF.md`: read the files from
  those absolute paths without retyping, extract their existing outer
  transaction bodies using the runner's expression, and send each body with
  its matching `partner_ordered_migrations` checksum row under the same
  `hashtext('partner_ordered_migrations')` advisory lock, in order. Afterward,
  verify latest schema version 1032, 33 ordered Partner rows,
  `to_regclass('public.partner_module_grants')`, RLS `true`, false SELECT
  privileges for `anon` and `authenticated`, and
  `SELECT count(*) FROM public.partner_module_grants;` returning `0`. Keep the
  backup and migration files unchanged. The preflight found schema ledger
  `1030`, but the custom ordered checksum ledger stopped at `026`; schema
  versions `1027`–`1030` and the representative `027`–`030` objects were
  verified. Under the same advisory lock, only the missing ordered-ledger
  metadata for `027`–`030` was reconciled with the exact local checksums; those
  migration bodies were not replayed. The exact `031` and `032` bodies were
  then applied in order and recorded. Postflight returned schema `1032`, 33
  schema-ledger rows, 33 ordered rows ending at `032_module_grants.sql`, the
  new table with RLS `true`, `false` browser-role SELECT privileges, and zero
  rows. The backup's Preaching export was healthy (488 tables and 6,007 rows);
  the broader backup job also reported unrelated Firestore permission errors.

  **Next:** Step D2 — Work out what each account may open. Sizing was right: one
  new additive table plus its owner procedure fit this step.

- **2026-08-08 — Step D2 complete.** Added the pure `deriveModuleAccess`
  function in `/Users/anthony/Projects/preaching/src/lib/module-access.ts`:
  Worship opens for an active module grant, an active Worship department
  membership, or an app administrator; Rooms opens for an active module grant
  or an app administrator. `buildActor` now performs one additional sequential,
  user-indexed grant read after the existing Worship membership read, with the
  `to_regclass` guard returning no grants when migration `032` is not present.
  `PartnerActor.modules` and `actorDto().scopes.modules` now carry the server's
  decision; `communityStanding`, the browser-side request fan-outs, and both
  applied migrations remain unchanged.
  Verification: the D2 pure/integration tests passed, including app-admin,
  Worship-only, fresh-signup, active/ended, future-start, other-user, and
  missing-table cases; the exact `npm test && npm run lint && npx tsc --noEmit
  --incremental false` check passed with 458 tests across 57 files, ESLint
  clean, and TypeScript clean. `npm run build` passed on the default Turbopack
  production build. A fresh Terra read-only review passed the requirements,
  regression, security, pool-discipline, and scope rubric; its P3 test-gap
  finding was resolved before this entry. No production database action was
  performed, and the applied migration files remain immutable.
  **Next:** Step D3 — Make the grants actually decide things. Sizing was right:
  one guarded actor read, pure derivation, and focused integration coverage fit
  this step.

- **2026-08-08 — Step D3 complete.** The B2 Worship denial now checks
  `actor.modules.worship` before the page reads Worship data, and the central
  authenticated Worship route wrapper enforces the same decision for every
  Worship API. Every authenticated Rooms API and Rooms service entry point now
  requires `actor.modules.rooms`; the C1 public `/rooms` board remains
  intentionally actor-free and read-only. Phone verification now requires the
  Worship module before its rate-limit bucket or Twilio service is touched.
  Removed `communityStanding` from `PartnerActor`, `buildActor`, the private
  pilot, and all source/test fixtures. The grant-less Rooms integration case,
  route authorization ordering, and phone-verification ordering are covered.
  Verification passed: 464 Vitest tests across 59 files, ESLint clean,
  TypeScript clean, `git diff --check` clean, and the Webpack production build
  passed. The default Turbopack build was stopped after a bounded silent wait;
  Webpack is the established fallback for this checkout. Terra's independent
  read-only D3 review passed after the rate-limit ordering fix; its only
  remaining test-gap note is that coverage relies on the central wrappers and
  service guards rather than iterating every protected endpoint individually.
  **Next:** Step D4 — The “Members & access” screen. Sizing was right: the
  central route hook, service defenses, and stopgap retirement fit this step.

- **2026-08-08 — Step D4 complete.** Added the admin-only Members & access tab
  at `/partner/manage`, backed by
  `/Users/anthony/Projects/preaching/src/app/api/partner/module-grants/route.ts`.
  Administrators can review active accounts, give or end direct Worship Duty
  and Study Rooms grants with a required reason, and update a backup
  administrator's recovery email through the existing verified-email service.
  Grant changes lock the target authority row, write the grant mutation and
  its appointment-style audit row in the same transaction, and fail closed
  until the grants table exists. The stale recovery-route comment now reflects
  active app-administrator authorization. The three browser-side `Promise.all`
  calls in `src/components/partner/manage/client.ts` were not changed.
  Verification passed: the focused module-access integration test (3 tests),
  the full suite (465 tests across 59 files), ESLint, TypeScript, and
  `git diff --check`. The default Turbopack build was stopped after a bounded
  silent wait; the established Webpack fallback completed the production build
  successfully. Terra's independent read-only D4 review passed its
  authorization, audit, recovery-email, accessibility, regression, and scope
  rubric. After publication, the remaining owner check is to open
  [https://lvzion.vercel.app/partner/manage](https://lvzion.vercel.app/partner/manage)
  as an app administrator, use Members & access to toggle a test direct grant,
  and confirm the matching audit row.
  **Next:** Step D5 — The home page follows the grants. Sizing was right: one
  admin-only panel, one guarded mutation route, and focused grant-history
  coverage fit this step.

- **2026-08-08 — Step D5 complete.** The home page now uses the server-derived
  `actor.modules` decision for the Worship Duty and Study Rooms cards. A
  grant-less signed-in account sees the exact guidance “No apps yet — ask your
  coordinator.” and neither denied card is a link; Worship-only, Rooms-only,
  both-module, signed-out, and public-demo states retain the intended copy and
  navigation. The Preaching card remains unchanged and non-clickable. The
  shared module nav projects only the existing server-authoritative
  `/api/partner/me` `scopes.modules` response, so the browser never derives
  access from roles or memberships; a signed-in account sees only its granted
  tabs, while signed-out and demo behavior stays as before.

  The root layout remains static and does not read cookies. A server component
  in the root chrome was tested but made `/offline`, `/privacy`, `/terms`, and
  the other previously static routes dynamic in this checkout, so the
  server-DTO projection is the retained implementation. Verification passed:
  the full suite (465 tests across 59 files), ESLint, TypeScript,
  `git diff --check`, and the Webpack production build. The build preserved
  `○ /offline`, `○ /privacy`, `○ /terms`, `○ /partner/manage`,
  `○ /partner/me`, `○ /partner/schedule`, and `○ /manifest.webmanifest`;
  `/` remains dynamic. Headless phone-width checks confirmed the signed-out
  home, no Preaching links, and grantless/Worship-only nav projections from
  mocked server DTO responses. Terra's independent read-only D5 review passed
  its card, tab, static-route, security, regression, and scope rubric; it noted
  that the manual browser evidence is not yet a durable automated UI test.
  **Next:** Step E1 — Make documentation true. Sizing was right: the home
  state branches and server-authoritative module navigation fit this step.

- **2026-08-08 — Step E1 complete.** Rewrote the current member and operator
  guidance in `/Users/anthony/Projects/preaching/docs/USER-MANUAL.md`,
  `/Users/anthony/Projects/preaching/docs/SETUP-GUIDE.md`,
  `/Users/anthony/Projects/preaching/docs/TROUBLESHOOTING.md`,
  `/Users/anthony/Projects/preaching/docs/HANDOFF.md`, and the project
  `README.md` so they describe one username-or-email-plus-password form for
  every account, password reset as the only self-service recovery path, signed-in
  Worship, the public redacted Rooms board versus permissioned booking/manage
  actions, and parked Preaching Companion. Historical PIN/passkey/biometric,
  emailed-sign-in-link, and step-up wording is now explicitly fenced as history;
  server-side legacy secret names remain documented only as implementation names.
  The master index at `/Users/anthony/Projects/README.md` now places a current-status
  warning before its dated LV Zion release row and adds the current contract note.
  `docs/CODEX-HANDOFF.md` now serves as a short compatibility redirect; the
  original July 31 body is preserved under `docs/history/` as a historical
  review record.

  Verification passed: the prescribed member-facing stale-auth scan returned no
  unqualified matches; `git diff --check` passed; only the five Markdown files
  above changed in the project worktree; protected source/layout/offline/Preaching
  files were untouched; and Terra's fresh independent read-only review passed the
  current-contract, historical-fencing, link, regression, and scope rubric. No
  runtime or database changes were made. **Next:** Step E2 — Anthony's walkthrough.
  Sizing was right: the documentation sweep and one master-index correction fit
  this step.

- **2026-08-09 — Step E2 walkthrough: NOT PASSED; admin-profile access blocked.** Anthony
  reports that sign-in succeeds, but the tested account shows no visible app
  information, no duty schedule, no Presider song-selection control, and no
  admin access to add or change anything. Anthony clarifies that he is the only
  account-holder and intended app administrator. This is an admin-profile
  authorization mismatch until the server confirms that the signed-in
  username/email resolves to the active canonical `app_admin` appointment; the
  app does not infer ownership from the person using the phone. Do not create a
  second account or ask Anthony to grant himself access. Verify or restore the
  correct profile server-side before rerunning the affected checks.

  The Presider planner is a separate known owner gate: the song catalog import
  has not run and `WORSHIP_SONG_PLANNER_ENABLED` remains off, so its control is
  not expected even after account access is restored. Signup/grant setup,
  password reset, signed-out redirects, PWA refresh, Sheet-write, iPhone push,
  and the Rooms-board result were not reported individually. E2 remains open
  and not passed. Sizing was right: the owner report identified an
  authorization/setup blocker rather than a code change.

- **2026-08-09 — Production owner/data check.** A read-only production query
  confirmed that the account Anthony identified is active and verified, has an
  active canonical `app_admin` appointment, an active administrator membership,
  and two usable sessions. No owner grant, replacement account, or database
  mutation was performed. Production has 134 published Worship services but
  zero assignments; all 49 imported roster entries have no linked account, and
  the song catalog is empty. Therefore the missing personal duty and Presider
  picker are data/feature-gate findings, while missing Members & access remains
  a direct UI/session-projection check at
  [https://lvzion.vercel.app/partner/manage?tab=access](https://lvzion.vercel.app/partner/manage?tab=access).
  E2 remains open and not passed; the remaining owner checkpoints are still
  unreported.

- **2026-08-09 — Approved song import and assignment-source check.** The
  approved local export was validated and imported without pruning: 509 catalog
  songs, 110 setlists, 659 setlist items, 351 songs with history, and 1,016
  history rows, plus 9 presiders and 9 aliases. Production also retains two
  older non-imported setlists and three production-only history rows. The
  `WORSHIP_SONG_PLANNER_ENABLED=true` flag was added to Vercel Production and
  the confirmed published `8a3334a` build was redeployed; it is Ready and
  aliased at [https://lvzion.vercel.app](https://lvzion.vercel.app).
  The canonical `LV Zion Schedule` tab is still blank in its duty columns. The
  human `2026 Entry` tab has 457 assignment values for services in the app's
  July–December window, but 81 fail exact active-roster matching in the required
  department. No assignment or roster mutation was made from that tab. E2
  remains open and not passed.

- **2026-08-09 — Exact-match assignment import.** The owner-approved source was
  re-read: 457 assignment values are in the app's July–December window, 376
  match active department rosters exactly, and 81 remain unresolved. The
  connected Google Sheet account returned `403 PERMISSION_DENIED` for a write,
  so the canonical hidden `LV Zion Schedule` role cells remain blank and the
  human `2026 Entry` tab was not edited. The 376 exact matches were nevertheless
  imported into production through the same assignment constraints and verified
  publish-batch shape used by the canonical import: 376 published assignments,
  six verified batches, one audit event, and zero notification rows. No new
  roster names were created. E2 remains open and not passed; the 81 mappings and
  the canonical-tab reconciliation still require owner direction.

- **2026-08-14 — Server-render de-duplication (Claude lane, Anthony-assigned
  audit fix).** `buildActor` now takes an optional `precomputed` argument, and
  `actorFromSessionToken` hands down the authorization snapshot and worship
  roles it already read for the session-lifetime decision instead of letting the
  actor build repeat them — five duplicate sequential round trips removed from
  every server render. The every-call schema probes are now cached once per
  process, positive results only, matching the existing `songs.ts` pattern:
  `ensureWorshipSchema`, `ensureRoomsSchema`, and the `to_regclass` existence
  checks in `activeWorshipDepartmentRoles` and `activeModuleGrants`, each with a
  reset-for-tests export. A missing migration or absent table is never cached,
  so a module still comes up on its own after its migration runs. No
  authorization behavior changed: this is de-duplication and caching only, the
  sqlite path and `activeActorForUser` are untouched, and every read stays
  sequential for the `max: 1` pool. `createSession` computes the same two values
  but never calls `buildActor`, so it had no duplication to remove and was left
  alone. New focused tests: `src/lib/partner/actor-authorization.test.ts`,
  `src/lib/worship/schema-cache.test.ts`, `src/lib/rooms/schema-cache.test.ts`;
  `src/lib/partner/module-access.integration.test.ts` now clears the probe cache
  after it drops the grants table, because dropping a live table is a test-only
  move the cache is not meant to model. Verification: `npx vitest run` across
  `src/lib/partner`, `src/lib/worship`, `src/lib/rooms` and
  `src/lib/module-access.test.ts` — 444 passed, 55 files; `npx tsc --noEmit
  --incremental false -p tsconfig.json` clean. `src/lib/public-schedule-adapters.test.ts`
  fails on hard-coded August 8 dates both with and without this change and is
  untouched here. Full gates (`npm run build`, `npm run lint`) are run by the
  coordinator; nothing was committed, pushed, or deployed.

- **2026-08-14 — Merge sweep to main (Claude lane).** Anthony directed "merge
  everything, Claude take over and finish." The hard-coded-date test repair
  (`public-schedule-adapters.test.ts` pinned with fake timers, 7/7 passing),
  the auth-doc reconciliation, the server-render de-duplication above, and the
  two stranded commits (historical handoff doc reference; the `useOnline`
  public-Rooms server-render fix) are now all on `main`, verified with the
  full Vitest suite, ESLint, non-incremental TypeScript, and the Webpack
  production build before the deploying push. **Step E2 remains OPEN and not
  passed:** the 81 unresolved assignment mappings and canonical-tab
  reconciliation still require owner direction, and the remaining owner
  walkthrough checkpoints (Members & access at
  `/partner/manage?tab=access`, signup/grant setup, password reset, PWA
  refresh, Sheet-write, iPhone push, Rooms board) are still unreported. Those
  are owner actions, not code changes; no step status changed in this entry.
