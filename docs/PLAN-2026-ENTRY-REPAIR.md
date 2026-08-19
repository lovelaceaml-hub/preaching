# Section 2 — August 2026 Entry repair

Status: Implementation reviewed; production gates pending
Owner: Sol (Codex controller)
Implementation lane: Codex
Source of truth: the live, human-maintained `2026 Entry` tab is read-only input; the app database remains the production output.

## Setup

| Choice | Decision |
|---|---|
| Planning model | GPT-5.6-Sol · max |
| Implementation model | GPT-5.6-Sol · max controller fallback (Luna and Terra capsules stalled before writing) |
| Lane | Codex |
| Agent ownership | Sol controls scope, implementation, documentation, and production gates; Terra independently reviews the release |
| Review | Sol + Terra · high, fresh independent data-integrity review |
| Deployment target | `main` → [https://lvzion.vercel.app/worship](https://lvzion.vercel.app/worship), only after backup, repair, review, and live verification |

## Outcome

Add a month-bounded August 2026 repair flow that reads only the `2026 Entry` tab, previews every assignment mapping, requires an explicit disposition for all 25 unmatched cells, never writes the human tab, leaves Media empty, applies only August changes through verified Worship publish batches, and is idempotent.

The live snapshot measured on August 19, 2026 contains 248 non-empty August assignment cells across the 16 app duty columns, with 25 cells unmatched by formatting-only normalization. The matching rule may trim/collapse whitespace, remove periods, and normalize a missing space after the title initial; it must not infer aliases, use fuzzy matching, cross departments, or create roster members. A decision is either an explicit active same-department roster ID or `leave_empty` with a required reason.

## Acceptance gates

1. The source tab is hard-coded as `2026 Entry` for this flow. The reader is bounded to August 1 through September 1, 2026, and the gateway has no write path in the repair code.
2. Preview returns all August mappings, their source row/cell, current database assignment, proposed result, status, source revision, roster choices, exact counts, and any blocking error. It must report 248 source cells and 25 unmatched cells for the current live snapshot.
3. Apply refuses to run until all 25 unmatched cells have explicit decisions, the source revision still matches, no pending app edits exist in the affected slots, and Media is empty in the source. It never silently maps an alias.
4. Apply changes only August 2026 service assignments. Existing identical rows remain untouched; changed rows use verified publish batches; `leave_empty` explicitly clears a target slot when needed; a second apply of the same reviewed revision performs no database mutation and creates no new batch.
5. Tests cover the month boundary, read-only gateway, formatting-only matching, explicit-resolution validation, Media protection, current-value preview, and idempotent change planning.
6. Data-mutation order is strict: clean preview → explicit decisions → verified backup receipt → guarded production repair → live verification. The reviewed code must be exposed before the authenticated repair endpoint can run; that deployment is a technical prerequisite and no production database write occurs before the backup. Finish with deployment confirmation and post-deploy live verification. If a gate fails, stop and record the blocker.

## Protected boundaries

- Do not edit or deploy the unrelated Rooms Section 6 work currently on this branch unless the owner explicitly expands scope.
- Do not change the canonical `LV Zion Schedule` import contract or write to `2026 Entry`.
- Do not commit private sheet-connect data, roster exports, credentials, database files, or raw member-name snapshots.
- Do not create a migration unless implementation proves the existing schema cannot support the repair safely.

## Build log

### Section 2 kickoff — 2026-08-19

- Grounded the target in `/Users/anthony/Projects/preaching/AGENTS.md`, `/Users/anthony/Projects/preaching/docs/HANDOFF.md`, and `/Users/anthony/Projects/preaching/docs/SHEET-CONNECT.md`.
- Confirmed the target is the Vercel/Supabase `preaching` app, not the legacy Firebase worship app.
- Read the live public `2026 Entry` tab without writing it. The current August slice is 248 non-empty app-duty cells; strict formatting-only matching leaves 25 unmatched cells.
- Confirmed Media has no source values and the active Media roster is empty; the repair must preserve that state rather than inventing Media assignments.
- Current implementation branch is `codex/rooms-section-7`; its existing Rooms Section 7 commit and any pre-existing Rooms work remain protected from this capsule. The Section 2 working tree currently has only the controller's plan-pointer edits plus this plan.

### Implementation log

- The GPT-5.6-Luna executor capsule was closed after it remained running without writing code. No files or production state changed.
- A GPT-5.6-Terra fallback capsule was also closed after it remained running without writing code. Sol is implementing the bounded code scope locally; Terra remains the required independent reviewer.
- Implemented the read-only, August-bounded source reader, complete mapping preview, exact 248-cell/25-unmatched production shape gate, explicit same-department resolutions, Media-empty protection, verified idempotent apply, API routes, admin UI, and focused unit/integration coverage.
- Current local gates for the merged-header and blank-divider correction passed: targeted repair tests 13/13, full Vitest 78 files / 687 tests, non-incremental TypeScript, ESLint (two pre-existing Rooms-config warnings only), production build, and `git diff --check`.

### Review log

- Fresh Terra review approved the final implementation on 2026-08-19 with no actionable P0–P3 findings. The review verified source/database revalidation, shared department advisory locking for Media, immutable resolution manifests, the 248/25 gate, authorization/accessibility, and no Rooms paths changed.
- Terra's follow-up review found and the controller corrected one P2 edge case in the standalone month-divider guard: column A is now checked along with Service and all assignment cells. The follow-up review found no functional P0–P2 issues; the stale 12/12 test count in this log was corrected to the current 13/13 result.

### Production log

- The reviewed commit `2ebd948` was exposed on production `main` and Vercel deployment `dpl_C1csXDmDp8A7CfWa1tkJ7WUMBSzH` became Ready. The first authenticated read-only preview stopped before any write with `The 2026 Entry tab must contain exactly one Presider column.` This identified the live Sheet layout: merged category banner on row 1, actual field labels on row 2, and data beginning on row 3. No backup or production database write occurred.
- The correction now reads the two header rows read-only, combines them for suffix matching, scans `B3:C2001`, keeps real row numbers in source cell keys, and ignores only a completely blank repeated month-label row. Focused repair tests (13/13), the full suite (78 files / 687 tests), type-check, lint, and production build pass. Corrected production deployment `dpl_2SaJBbcbz3r2133mkBggkqT6N3vy` is Ready for commit `31c9988`.

### Authenticated preview gate — 2026-08-19

- The live read-only preview passed with revision `sha256:908110151b184e3cfc471e8c7aa91bafd266897151afd954ad364e9fef5ce79e`: 248 source cells, 223 exact matches, 25 unmatched, 25 explicit decisions, 19 August source rows, 173 out-of-month rows ignored, and Media empty.
- The 25 decisions were entered in the admin UI using active same-department roster IDs where the roster offered the reviewed owner, and `leave_empty` with the required coordinator-review reason for the seven unmatched values with no active same-department choice. Revalidation kept the same revision and enabled Apply.
- The required verified backup call was attempted before Apply but stopped immediately because production has no `LV_ZION_BACKUP_DRIVE_FOLDER_ID`. It returned a generic 500 before snapshot/upload work; no backup receipt exists and no production database or human Sheet write occurred. Do not apply until Anthony confirms the exact existing Drive folder ID and it is configured for the production service account.

## Required verification commands

Run from `/Users/anthony/Projects/preaching`:

```text
npm run lint
npm run test
npm run build
```

Then run the bounded live preview through the authenticated admin UI or its API, record the preview revision and explicit decision count in this Build log, create and verify the configured encrypted backup, apply once, re-run the preview to prove the no-op, verify the live `/worship` admin panel, and deploy only the reviewed commit to `main`.
