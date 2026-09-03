# Worship Parking Lot and Offering departments

Status: Planned; not started. **Blocked** until the Section 2 `2026 Entry` repair capsule closes its production gates.
Owner: Anthony (decisions) · implementation lane owner named per section
Planned: Claude Code · Opus 5 · high · 2026-08-21 (planning only; no application code was changed)
Source of truth: the human `2026 Entry` tab is read-only input; the app database is the production output; the app-owned `LV Zion Schedule` tab is the app's own write surface.

## Setup

| Choice | Decision |
|---|---|
| Planning model | Claude · Opus 5 · high (planning chat, 2026-08-21) |
| Implementation model | Per section — see each section's setup line. Default `gpt-5.6-sol · high` |
| Lane | **Codex** for every section. Section 3 is an operator section Anthony performs in the live app, coordinated by the Codex-lane chat |
| Agent ownership | The Codex controller owns scope, implementation, docs and the Build log for its section; Anthony performs the production admin-UI steps in Section 3; one runtime at a time |
| Review | `Review: Sol + Opus` on Sections 1, 3, 5 and 6; `Review: Sol` on Sections 2 and 4. This is a live, member-facing app holding real congregation members' names |
| Plan-review gate | **Not satisfied after three attempts on 2026-08-21.** `gpt-5.6-sol · high` timed out at 10 minutes in the foreground; `gpt-5.6-terra · high` in the background exited 0 after listing the files, with no findings; `gpt-5.6-sol · high` in the background did the same. This matches the stall the Section 2 capsule records for its own Luna and Terra executors, so the likely cause is the local `codex exec` review path, not the brief. The critique brief is in the planning chat as a copy-paste block. Run it from an interactive terminal before Section 3, or accept the plan as reviewed by the author only |
| Deployment target | `main` → [https://lvzion.vercel.app/worship](https://lvzion.vercel.app/worship). **Pushing `main` auto-deploys production. There is no staging.** |
| Repository | `/Users/anthony/Projects/preaching` |
| Plan file | `/Users/anthony/Projects/preaching/docs/PLAN-WORSHIP-PARKING-OFFERING.md` |

## Outcome

The LV Zion Worship Duty app carries two more departments, matching the congregation's Google Sheet and the separate Firebase worship app exactly:

| Department | Duty roles, in order | Positions per service |
|---|---|---|
| Parking Lot | Parking #1, Parking #2, Parking #3, Parking #4, Parking #5 | 1 each |
| Offering | Offering #1, Offering #2, Offering #3, Offering #4, Offering #5, Offering #6 | 1 each |

Names, spelling, capitalization and order are copied from
`/Users/anthony/Projects/worship-duty-app/app.js` (`CATEGORIES`, commit `b344f59`)
so the two apps stay consistent. Both departments start with an **empty roster**,
matching `DEPARTMENTS_SEED` in that same file.

After this plan, an administrator can assign Parking and Offering duties in the
app, the `2026 Entry` reader understands the two new column blocks, and the
generator script and documentation describe eight departments instead of six.

## What people will actually see

**Nothing changes for congregation members until real names exist.** Three
separate things are empty today, and each is a person's decision, not a code
change:

1. The PARKING LOT and OFFERING column blocks in the human `2026 Entry` grid
   contain no names.
2. The two new departments will have no roster members, so there is nobody to
   assign.
3. With no assignments, the member schedule at `/worship` shows exactly what it
   shows today.

Say this plainly in the completion report. Delivering this plan and then telling
Anthony "Parking and Offering are live" without that sentence would be misleading.

## Sequencing dependency — read before starting anything

**No section of this plan may start until the Section 2 `2026 Entry` repair
capsule at `/Users/anthony/Projects/preaching/docs/PLAN-2026-ENTRY-REPAIR.md`
has closed its production gates and its Build log records the result.**

Reasons, all load-bearing:

- That capsule's acceptance gates hard-code the current source shape: **16 app
  duty columns, 248 non-empty August assignment cells, 25 unmatched cells.**
  They live in code as `ENTRY_REPAIR_EXPECTED_SOURCE_CELL_COUNT` and
  `ENTRY_REPAIR_EXPECTED_UNMATCHED_COUNT`
  (`src/lib/worship/entry-repair.ts:25-26`). Section 5 of this plan widens the
  same reader; doing that while the capsule is open would invalidate a gate the
  capsule is still trying to pass.
- The capsule's Protected boundaries forbid unrelated edits and unrelated
  deploys on its branch without the owner explicitly expanding scope.
- The capsule is stopped one step short of a production write: its authenticated
  read-only preview passed at revision
  `sha256:908110151b184e3cfc471e8c7aa91bafd266897151afd954ad364e9fef5ce79e`
  with 248/25 and 25 explicit decisions, and then the required verified backup
  failed because production has no `LV_ZION_BACKUP_DRIVE_FOLDER_ID`. **No
  production database write has occurred.** That blocker is Anthony's to clear.

**Branch fact, measured 2026-08-21:** `origin/main` and
`codex/section-2-entry-repair` are the same commit, `5ffaaf1`. The capsule's
code is already on `main` and already deployed. So the dependency is on the
capsule's *gates and Build log*, not on a merge. Local `main` is stale at
`1f430d5`; any implementation chat must `git fetch` and branch from
`origin/main`, never from the stale local `main`.

**A live risk this plan surfaces, and Section 1 must settle it.** The two new
column blocks were added to `2026 Entry` *after* the capsule recorded its
revision hash. The reader hashes the header row over the bounded window
`'2026 Entry'!A1:U2` — column U is `Media Booth #2`. If the new blocks were
appended entirely to the right of U, the hash and the 248/25 counts are
unchanged and the capsule can still apply. If any column was inserted at or
before U, the capsule's recorded revision is stale and it must re-preview before
it applies. Either way the capsule's owner needs to know. **Report the finding
in this plan's Build log and tell Anthony; do not act on the capsule.**

## What actually has to change — the mapped surface

Measured in the repository on 2026-08-21.

**Departments and duty roles are database rows, not code.** They live in
`worship_departments` and `worship_duty_roles`, created by migration
`/Users/anthony/Projects/preaching/migrations/partner/022_worship_duty.sql`
(lines 8 and 35). There is **no seed file and no migration** that enumerates the
six current departments, and **no new migration is needed** for this work.

**The member and admin UI is fully data-driven.** `getWorshipSnapshot`
(`src/lib/worship/db.ts:448`) reads `worship_departments` and
`worship_duty_roles` ordered by `sort_order`, and the components render whatever
comes back. **No UI file needs to change**, including `WorshipTimelineApp.tsx`,
`WorshipAdminPanel.tsx` and `WorshipCoordinatorTools.tsx`.

**Departments and roles are created through the live admin UI**, which is also
what writes the Sheet:

- `POST /api/worship/departments` → `createWorshipDepartment`
  (`src/lib/worship/service.ts:1246`). Database only; no Sheet write.
- `GET /api/worship/duty-roles/preview` → `previewWorshipDutyRoleColumn`
  (`src/lib/worship/service.ts:1415`). Returns `expectedHeaderRevision` and
  `nextColumnNumber`.
- `POST /api/worship/duty-roles` → `createWorshipDutyRole`
  (`src/lib/worship/service.ts:1437`). **Writes a new column header to the
  app-owned `LV Zion Schedule` tab and a row to the hidden `_LVZION_META` tab**
  through `WorshipGoogleSheetsGateway.createRoleColumn`
  (`src/lib/worship/google-sheets.ts:264`). `_LVZION_META` is the
  machine-maintained roles tab Anthony saw listing only 16 active roles.

**Files that genuinely change:**

| File | Change |
|---|---|
| `src/lib/worship/entry-repair.ts` | `ROLE_BINDINGS` (line 248) 16 → 27 entries; `MAX_SOURCE_COLUMNS` (line 29) 21 → 32; `ENTRY_REPAIR_HEADER_RANGE` (line 23) `A1:U2` → `A1:AF2`; the bounded row-range template at line 580 (`` `'2026 Entry'!A${start}:U${end}` ``) → `:AF`; the `rowNumberFromRange` regex at line 547 (`/!A(\d+):U\d+$/`) → `/!A(\d+):AF\d+$/`. `departmentCount` (line 957) is already derived from `ROLE_BINDINGS` and needs no edit |
| `src/lib/worship/entry-repair.test.ts` | The `headers` (line 38), `categoryHeaders` (line 62) and `fieldHeaders` (line 86) fixtures each gain the eleven new columns |
| `src/lib/worship/entry-repair.integration.test.ts` | The `headers` fixture (line 66) gains the same eleven columns |
| `scripts/build-worship-sheet-rows.mjs` | The `DEPARTMENTS` constant (line 69) gains the two departments |
| `docs/SHEET-CONNECT.md` | Department/duty-role table (line ~144), the numbered role-to-column map (lines ~304–330), and the "six departments" wording |
| `docs/HANDOFF.md`, `README.md`, `docs/CURRENT-CONTRACT.md` | Department counts and lists; the measured end state |

**Goes stale but does not break:** `src/lib/worship/roster-lifecycle.integration.test.ts`
has a fixed `DEPARTMENT_FILES` list of six roster CSV names (line ~84) and its
comment calls them "the six departments the Sheet defines." Extra generated
files are simply not iterated, so the suite still passes; the list and comment
are optional housekeeping in Section 4.

**Files deliberately not changed:** every `src/app/**` route, every
`src/components/worship/**` component, every file under `migrations/`, and
everything belonging to Study Rooms, Preaching Companion, or sign-in.

## Two Google Sheet tabs, two column maps — do not confuse them

| Tab | Who owns it | Current app columns | Where the new roles land |
|---|---|---|---|
| `2026 Entry` | The congregation, by hand | Duty labels through column **U** (`Media Booth #2`) | Already added by the congregation. Section 1 confirms the exact letters |
| `LV Zion Schedule` (`WORSHIP_GOOGLE_SHEET_TAB` in production) | The app | System columns A–H, then 16 app-created role columns **I–X** | The app appends **Y–AI** as each role is created, in creation order |
| `_LVZION_META` | The app, hidden and protected | 16 active role rows | The app appends 11 rows |

The app **never writes `2026 Entry`.** That rule is unchanged by this plan.

## Creating a role is effectively one-way on the Sheet

Verified in code, and it governs Section 3's stop conditions:

- `createWorshipDutyRole` writes the Sheet column **first**, then inserts the
  database row (`src/lib/worship/service.ts:1469` then `1487`). If the database
  insert fails, the caller gets `role_metadata_save_failed` (503) with the
  message "The Sheet column was created, but its app record needs administrator
  recovery" — an **orphan Sheet column with no app record**.
- Retrying after that error mints a **new** `roleId` and therefore appends a
  **second** column. Never retry a role that returned `role_metadata_save_failed`.
- **No gateway method removes a Sheet column.** `archiveWorshipDutyRole`
  (`service.ts:1704`) marks the `_LVZION_META` row `archived` and
  `deleteUnusedWorshipDutyRole` (`service.ts:1819`) removes the database row,
  but the column header stays in `LV Zion Schedule` in both cases.
- Both archive and delete require an `expectedSheetRevision`, so recovery is
  itself a guarded operation, not a quick undo.

Consequence: **Section 3 has no clean rollback.** Treat each of the eleven role
creations as a commitment, do them one at a time, and stop at the first anomaly.

## Acceptance gates

1. The Section 2 capsule's production gates are closed and its Build log records
   the outcome, before any section of this plan begins. Recorded in this plan's
   Build log with the capsule's final state quoted.
2. The live `2026 Entry` header rows are read read-only and the exact column
   letters of every Parking and Offering column are recorded, together with a
   statement of whether they sit entirely after column U or not.
3. The Google service account's current access level on the Sheet is proven, not
   assumed, before any role is created. `docs/HANDOFF.md` contains a direct
   conflict — line 1035 says Editor access was granted, lines 182 and 741 say the
   connected account is read-only — and role creation fails without write access.
4. After Section 3, `worship_departments` holds exactly two new active rows named
   `Parking Lot` and `Offering`, and `worship_duty_roles` holds exactly eleven
   new active rows with the exact names, order and `positions_per_service = 1`
   given in Outcome, `is_presider` false on all eleven. No existing department or
   role row is modified.
5. After Section 3, the `LV Zion Schedule` tab has exactly eleven new header
   columns in the stated order, `_LVZION_META` has exactly eleven matching active
   rows and **no orphan or duplicate column**, and `2026 Entry` is unchanged.
6. After Section 5, the bounded `2026 Entry` preview runs clean over the widened
   window, reports source-cell and unmatched counts that Anthony confirms against
   a fresh read, and reports **zero** Parking and Offering mappings while those
   columns are empty. If the counts move for any other reason, stop.
7. `npm run lint`, `npm run test` and `npm run build` all pass from
   `/Users/anthony/Projects/preaching` before any push.
8. Every deploy to `main` is a reviewed commit, and post-deploy live verification
   at [https://lvzion.vercel.app/worship](https://lvzion.vercel.app/worship) is
   recorded before the section is called done.
9. No roster member, no assignment and no notification is created by this plan.
   Both departments end with an empty roster, exactly like the Firebase app.

## Protected boundaries

- **Do not start while the Section 2 capsule is open.** Do not edit, re-run,
  re-preview, apply or deploy anything belonging to
  `docs/PLAN-2026-ENTRY-REPAIR.md`. If Section 1 finds something that capsule
  needs to know, write it in *this* plan's Build log and tell Anthony; do not
  touch that capsule's state.
- **Do not write the human `2026 Entry` tab, ever.** It is read-only input.
- **Do not change the canonical `LV Zion Schedule` import contract**, the system
  columns A–H, or `src/lib/worship/sheet-contract.ts`.
- **Never put concurrent server-side database reads in a `Promise.all`.** The
  Postgres pool is `max: 1` (`src/lib/db/connection.ts`). Every query is
  serialized through an in-process lock with a hard deadline, so a parallel
  fan-out now fails fast instead of hanging for 300 seconds — the rule still
  stands, because each read then burns its own deadline waiting in line.
  `getWorshipSnapshot` already carries a comment about the July 31, 2026 outage
  this caused. Read one at a time.
- **Pushing `main` auto-deploys to production and there is no staging.** Never
  push a commit that has not passed lint, test, build and review.
- Do not create a migration unless implementation proves the existing schema
  cannot hold these departments. It can.
- Do not touch Study Rooms, Preaching Companion, sign-in, or the separate
  Firebase apps at `/Users/anthony/Projects/worship-duty-app` and
  `https://lv-zion-duties.web.app`.
- Do not commit sheet-connect data, roster exports, member-name snapshots,
  credentials or database files. `data/sheet-connect/` is gitignored; keep it so.
- Do not import a roster, create an assignment, or send a notification.

## Sections

### Section 1 — Confirm the live Sheet shape and the write path
Setup: frontier · high (fallback: balanced · high) · Lane: Codex · Review: Sol + Opus
  Claude: Opus 5 · high  (fallback: Sonnet 5 · high)
  Codex:  gpt-5.6-sol · high  (fallback: gpt-5.6-terra · high)
  Antigravity: gemini-3.1-pro-high · high  (fallback: gemini-3.6-flash-high · high)
Agents: none
Writes code: no. Deploys: no. Read-only against the Sheet and production.

Read-only evidence gathering. Nothing else in this plan is safe without it.

1. Confirm in `docs/PLAN-2026-ENTRY-REPAIR.md`'s Build log that the Section 2
   capsule's production gates are closed. If they are not, stop and report; this
   is the plan's blocking precondition.
2. Read the `2026 Entry` header rows read-only and record: every Parking and
   Offering column's exact letter and label, whether they sit entirely to the
   right of column U, and the header text as `combineEntryRepairHeaderRows`
   (`src/lib/worship/entry-repair.ts:279`) would combine it — the merged category
   banner from row 1 plus the label from row 2.
3. Read `_LVZION_META` read-only and record the 16 current role rows and the next
   free column number on `LV Zion Schedule`.
4. Prove the service account's access level on the Sheet. Settle the
   `docs/HANDOFF.md` contradiction with a real observation, not by choosing a
   sentence. If the account cannot write, **stop**: Section 3 cannot run, and
   Anthony must re-share the Sheet with
   `lv-zion-worship@lv-zion-duties.iam.gserviceaccount.com` as an Editor.
5. Confirm the exact department and role names against
   `/Users/anthony/Projects/worship-duty-app/app.js` `CATEGORIES`.

**Acceptance:** gates 1, 2 and 3 satisfied and written into this plan's Build
log, with a plain go / no-go for Section 3.

### Section 2 — Prepare the code branch
Setup: balanced · medium (fallback: fast · low) · Lane: Codex · Review: Sol
  Claude: Sonnet 5 · medium  (fallback: Haiku 4.5 · low)
  Codex:  gpt-5.6-terra · medium  (fallback: gpt-5.6-luna · medium)
  Antigravity: gemini-3.6-flash-high · medium  (fallback: gemini-3.1-pro-high · medium)
Agents: none
Writes code: branch only. Deploys: no.

`git fetch`, then create `codex/worship-parking-offering` from `origin/main`
(**not** from the stale local `main` at `1f430d5`). Confirm a clean working tree
and that the new branch head matches `origin/main`. Record the base commit in the
Build log. Nothing else.

This is deliberately tiny so the first step of the real work is two minutes long.

### Section 3 — Create the two departments and eleven duty roles in production
Setup: frontier · high (fallback: frontier · xhigh) · Lane: Codex, with Anthony operating the live admin UI · Review: Sol + Opus
  Claude: Opus 5 · high  (fallback: Opus 5 · xhigh)
  Codex:  gpt-5.6-sol · high  (fallback: gpt-5.6-sol · xhigh)
  Antigravity: gemini-3.1-pro-high · high  (fallback: gemini-3.1-pro-high · xhigh)
Agents: none
Writes code: no. Writes production data and the app-owned Sheet: yes. **Not cleanly reversible — read "Creating a role is effectively one-way on the Sheet" first.**

No code changes. This is the documented operator sequence from
`docs/SHEET-CONNECT.md` steps 3–4, repeated for two more departments. The
coordinating chat prepares the exact click-by-click list; Anthony performs it
signed in as an administrator at
[https://lvzion.vercel.app/worship](https://lvzion.vercel.app/worship).

1. Create department **Parking Lot**, then department **Offering**, in that
   order, after the existing six. This touches the database only.
2. For each of the eleven roles, **one at a time**, in this exact order —
   Parking #1…#5, then Offering #1…#6 — press **Preview the next protected Sheet
   column** first (that is what supplies `expectedHeaderRevision`), then create
   the role with **Positions per service = 1** and **Presider unticked**.
3. Do **not** import a roster for either department. Both stay empty, matching
   the Firebase app.
4. After each department, re-read `_LVZION_META` read-only and confirm the new
   rows and columns landed where expected.

**Stop conditions — stop and report, never retry:**

- `role_metadata_save_failed` (503). The Sheet column exists with no app record.
  Retrying appends a second column. Recovery needs an administrator and an
  `expectedSheetRevision`; log the orphan column letter and stop.
- `sheet_role_create_failed` (409). The Sheet write itself was refused — usually
  access, a changed header revision, or a duplicate label.
- The preview's `expectedHeaderRevision` changed between preview and create.
  Someone else is editing the Sheet.
- A column landed anywhere other than the next free column.

**Acceptance:** gates 4 and 5. Record every created id, name and column letter,
and the final `_LVZION_META` row count, in the Build log.

### Section 4 — Update the generator script and the documentation
Setup: balanced · medium (fallback: fast · low) · Lane: Codex · Review: Sol
  Claude: Sonnet 5 · medium  (fallback: Haiku 4.5 · low)
  Codex:  gpt-5.6-terra · medium  (fallback: gpt-5.6-luna · medium)
  Antigravity: gemini-3.6-flash-high · medium  (fallback: gemini-3.1-pro-high · medium)
Agents: none
Writes code: yes, one script and documentation. Deploys: yes, after review.

1. `scripts/build-worship-sheet-rows.mjs` line 69: extend `DEPARTMENTS` with
   `{ name: "Parking Lot", slug: "parking-lot", duties: [...] }` and
   `{ name: "Offering", slug: "offering", duties: [...] }`, in that order, after
   Media. The script reads the published Sheet with no credentials and writes
   only into gitignored `data/sheet-connect/`.
2. `docs/SHEET-CONNECT.md`: the department/duty-role table, the numbered
   role-to-column map (extend to Y–AI), and every "six departments" phrase.
3. `README.md` and `docs/HANDOFF.md`: department counts and lists. Say explicitly
   that Parking Lot and Offering have empty rosters on purpose, the same way
   Media is already described.
4. Optional housekeeping: the `DEPARTMENT_FILES` list and its "six departments"
   comment in `src/lib/worship/roster-lifecycle.integration.test.ts`. The suite
   passes either way; leaving it stale is a documented choice, not an oversight.
5. Run `node scripts/build-worship-sheet-rows.mjs` once against the live
   published tabs and confirm it still completes and emits per-department files.
   Do not commit anything it wrote.

**Acceptance:** gate 7; documentation matches production exactly; no member name
enters Git.

### Section 5 — Widen the `2026 Entry` reader to the new column blocks
Setup: frontier · xhigh (fallback: frontier · high) · Lane: Codex · Review: Sol + Opus
  Claude: Opus 5 · xhigh  (fallback: Opus 5 · high)
  Codex:  gpt-5.6-sol · xhigh  (fallback: gpt-5.6-sol · high)
  Antigravity: gemini-3.1-pro-high · xhigh  (fallback: gemini-3.1-pro-high · high)
Agents: none
Writes code: yes. Deploys: yes, after review.

The correctness-critical section. It edits the same file the Section 2 capsule
depends on, which is why the whole plan waits.

1. `src/lib/worship/entry-repair.ts`:
   - Add eleven `ROLE_BINDINGS` entries (line 248) after `media:media_booth_2`,
     keyed `parking_lot:parking_1` … `parking_lot:parking_5` and
     `offering:offering_1` … `offering:offering_6`, with `departmentName`
     `"Parking Lot"` / `"Offering"` and `sourceColumnHeader` exactly matching the
     labels Section 1 recorded.
   - `MAX_SOURCE_COLUMNS` (line 29) 21 → 32.
   - `ENTRY_REPAIR_HEADER_RANGE` (line 23) `'2026 Entry'!A1:U2` →
     `'2026 Entry'!A1:AF2`.
   - The bounded row-range template (line 580) and the `rowNumberFromRange`
     regex (line 547) both move from `U` to `AF`. **Both must change together** —
     the regex parses the ranges the template builds, and a mismatch throws
     "The bounded 2026 Entry range is invalid."
   - Leave `ENTRY_REPAIR_DATE_RANGE` (`B3:C2001`, line 24) alone.
   - Leave `ENTRY_REPAIR_EXPECTED_SOURCE_CELL_COUNT` and
     `ENTRY_REPAIR_EXPECTED_UNMATCHED_COUNT` (lines 25–26) at their current
     values unless a fresh live preview proves otherwise. Empty columns
     contribute no cells, so these should not move. If they do move, **stop and
     report** — something other than this change altered the source.
   - `sourceColumnIndex` (line 380) requires **exactly one** header match per
     role, by suffix. Confirm no new label collides with an existing one.
   - Note that the source revision hash **will** change, because
     `revisionForSource` hashes the header row and the window is wider. That is
     expected here and is another reason this section follows Section 2's close.
2. Update the three header fixtures in `src/lib/worship/entry-repair.test.ts`
   (lines 38, 62, 86) and the one in
   `src/lib/worship/entry-repair.integration.test.ts` (line 66).
3. Add coverage for: the widened window still finds every original column; the
   eleven new bindings resolve to the expected indices; an empty Parking or
   Offering column produces zero mappings; and a duplicate or missing new header
   is rejected with the existing clear error.
4. Verify: `npm run lint`, `npm run test`, `npm run build`, `git diff --check`.
5. Deploy the reviewed commit to `main`, wait for the Vercel deployment to be
   Ready, then run the bounded **read-only preview** through the authenticated
   admin UI and record the new revision hash and counts in the Build log.

**Acceptance:** gates 6, 7 and 8. The preview is read-only; **do not apply.**

**If the preview fails after deploy:** the reader is read-only, so a failed
preview writes nothing. Record the exact error, revert the commit on `main`,
redeploy, and confirm the previous preview shape returns. No data recovery is
involved.

### Section 6 — Live verification, documentation close-out and handoff
Setup: frontier · high (fallback: balanced · medium) · Lane: Codex · Review: Sol + Opus
  Claude: Opus 5 · high  (fallback: Sonnet 5 · medium)
  Codex:  gpt-5.6-sol · high  (fallback: gpt-5.6-terra · medium)
  Antigravity: gemini-3.1-pro-high · high  (fallback: gemini-3.6-flash-high · medium)
Agents: none
Writes code: documentation only. Deploys: yes, after review.

1. Signed in as an administrator at
   [https://lvzion.vercel.app/worship](https://lvzion.vercel.app/worship),
   confirm Parking Lot and Offering appear with their eleven roles, in order,
   with empty rosters.
2. Confirm the member schedule is unchanged and no notification was sent.
3. Confirm `2026 Entry` is untouched and `LV Zion Schedule` / `_LVZION_META`
   match the Build log.
4. Update `docs/CURRENT-CONTRACT.md` and `docs/HANDOFF.md` with the measured end
   state, including the sentence that both new departments are intentionally
   empty and invisible to members until names are entered.
5. Update the README quick links and `/Users/anthony/Projects/README.md` if any
   status line changed.
6. Push, confirm the production deployment is Ready, and write the completion
   report: what works, the live link, how it was verified, and what is still
   Anthony's to do.

**Acceptance:** gates 8 and 9; every earlier gate re-confirmed in one place.

## Open decisions for Anthony

1. **Department order.** This plan puts Parking Lot and Offering after Media,
   matching the Firebase app and the Sheet. Say so if you want them elsewhere.
2. **Section 5 timing.** Widening the `2026 Entry` reader has no member-visible
   effect while those columns are empty. It can be done now for readiness, or
   deferred until the congregation starts filling the columns in. This plan
   assumes now.
3. **Rosters.** This plan creates none. When you are ready, importing them is the
   existing per-department CSV flow and is separate, small work.
4. **The plan-review gate.** The Sol critique did not return. Re-run it before
   Section 3, or accept this plan as author-reviewed only.

## Required verification commands

Run from `/Users/anthony/Projects/preaching`:

```text
npm run lint
npm run test
npm run build
```

Then the live checks named in Sections 3, 5 and 6.

## Build log

### Section 1 — halted at the blocking precondition — 2026-08-21

Setup as run: Claude Code · Opus 5 · high · Lane: Codex-lane chat, coordinating only · Review: not reached.
Writes code: no. Deploys: no. Sheet writes: none. Production database writes: none.

**Verdict: NO-GO for Section 3, and no-go for every other section of this plan.**
Section 1 stopped at its own step 1. Steps 2–5 were not performed.

**Gate 1 — not satisfied.** The Section 2 `2026 Entry` repair capsule at
`/Users/anthony/Projects/preaching/docs/PLAN-2026-ENTRY-REPAIR.md` has **not**
closed its production gates. Measured read-only on 2026-08-21:

- Its status line still reads `Status: Implementation reviewed; production gates pending`.
- Its newest Build log entry is still `### Authenticated preview gate — 2026-08-19`.
  There is no entry dated 2026-08-20 or 2026-08-21.
- That entry records the unchanged blocker verbatim: the required verified backup
  "stopped immediately because production has no `LV_ZION_BACKUP_DRIVE_FOLDER_ID`.
  It returned a generic 500 before snapshot/upload work; no backup receipt exists
  and no production database or human Sheet write occurred."
- Its own instruction is still standing: "Do not apply until Anthony confirms the
  exact existing Drive folder ID and it is configured for the production service
  account."
- Its gate 6 (`clean preview → explicit decisions → verified backup receipt →
  guarded production repair → live verification`) is therefore open at the backup
  step. Gates 3, 4 and 6 cannot be closed until the apply runs.

**Branch facts, measured 2026-08-21 after `git fetch origin`:** `origin/main` is
`5ffaaf1`; this chat's checkout `codex/section-2-entry-repair` is the same commit;
local `main` is stale at `1f430d5`. `docs/PLAN-2026-ENTRY-REPAIR.md` in the working
tree is byte-identical to `origin/main`, so the pending state above is the
published state, not a local lag. The last commit touching that plan is `5ffaaf1`
(2026-08-19, "Record Entry preview and backup gate").

**Gate 2 — not attempted.** The live `2026 Entry` header rows were not read.
**Gate 3 — not attempted.** The service account's access level on the Sheet was
not probed, so the `docs/HANDOFF.md` contradiction (line 1035 says Editor; lines
182 and 741 say read-only) is still unsettled.

**Consequently unresolved and still open for the capsule's owner:** whether the
new PARKING LOT and OFFERING column blocks sit entirely to the right of column U
(`Media Booth #2`). Until that is read, nobody can say whether the capsule's
recorded revision `sha256:908110151b184e3cfc471e8c7aa91bafd266897151afd954ad364e9fef5ce79e`
and its 248/25 counts are still valid. Nothing in the capsule was edited, re-run,
re-previewed, applied or deployed by this chat.

**What unblocks this plan (Anthony only):** configure
`LV_ZION_BACKUP_DRIVE_FOLDER_ID` for the production service account with the exact
existing Drive folder ID, let the capsule's owner take the backup, apply once,
prove the no-op re-preview, verify live, and record the outcome in the capsule's
Build log. Section 1 then re-runs from step 1 in a fresh chat.

**Next section when unblocked:** Section 1, re-run in full from step 1. Section 2
(create branch `codex/worship-parking-offering` from `origin/main`, never from the
stale local `main` at `1f430d5`) still follows Section 1, not this entry.
