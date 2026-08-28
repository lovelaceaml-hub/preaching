# Section 2 — August 2026 Entry repair

Status: Section 3 production receipt gate active; August repair applied with 62 changes in 2 verified batches; same revision re-run verified as an idempotent no-op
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
| Deployment target | Release commit `0296be0` → [https://lvzion.vercel.app/worship](https://lvzion.vercel.app/worship), production receipt gate active and authenticated admin status verified; handoff documentation deployment `dpl_2c9pw73uQGAyvuKB4xitiT5SbX7m` is READY; approved August repair applied and the same revision re-run was a no-op |

## Outcome

Add a month-bounded August 2026 repair flow that reads only the `2026 Entry` tab, previews every assignment mapping, requires an explicit disposition for all 25 unmatched cells, never writes the human tab, leaves Media empty, applies only August changes through verified Worship publish batches, and is idempotent.

The live snapshot measured on August 19, 2026 contains 248 non-empty August assignment cells across the 16 app duty columns, with 25 cells unmatched by formatting-only normalization. The matching rule may trim/collapse whitespace, remove periods, and normalize a missing space after the title initial; it must not infer aliases, use fuzzy matching, cross departments, or create roster members. A decision is either an explicit active same-department roster ID or `leave_empty` with a required reason.

## Acceptance gates

1. The source tab is hard-coded as `2026 Entry` for this flow. The reader is bounded to August 1 through September 1, 2026, and the gateway has no write path in the repair code.
2. Preview returns all August mappings, their source row/cell, current database assignment, proposed result, status, source revision, roster choices, exact counts, and any blocking error. It must report 248 source cells and 25 unmatched cells for the current live snapshot.
3. Apply refuses to run until all 25 unmatched cells have explicit decisions, the source revision still matches, no pending app edits exist in the affected slots, Media is empty in the source, and a fresh unconsumed server receipt is available. It never silently maps an alias.
4. Apply changes only August 2026 service assignments. Existing identical rows remain untouched; changed rows use verified publish batches; `leave_empty` explicitly clears a target slot when needed; a changing apply consumes the receipt in the same transaction as its audit and assignment changes; a second apply of the same reviewed revision performs no database mutation and creates no new batch or receipt consumption.
5. Tests cover the month boundary, read-only gateway, formatting-only matching, explicit-resolution validation, Media protection, current-value preview, idempotent change planning, receipt replay, receipt expiry, and atomic receipt consumption.
6. Data-mutation order is strict: clean preview → explicit decisions → verified backup receipt → guarded production repair → live verification. The reviewed code must be exposed before the authenticated repair endpoint can run; that deployment is a technical prerequisite and no production database write occurs before the backup. Finish with deployment confirmation and post-deploy live verification. If a gate fails, stop and record the blocker.

## Protected boundaries

- Do not edit or deploy the unrelated Rooms Section 6 work currently on this branch unless the owner explicitly expands scope.
- Do not change the canonical `LV Zion Schedule` import contract or write to `2026 Entry`.
- Do not commit private sheet-connect data, roster exports, credentials, database files, or raw member-name snapshots.
- Do not create or apply an unrelated migration. The allowlisted receipt migration `042_worship_backup_receipts.sql` is applied; no other migration is part of this release.
- Do not write the human Sheet or change roster data. The separate owner decision for the August repair was provided on 2026-08-28 after the live receipt and authenticated admin status were reviewed, and the resulting apply is recorded below.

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

### Server receipt gate implementation - 2026-08-27

- The controller resumed implementation after the executor capsule stalled before writing. No lane switch or production operation occurred.
- Added the additive `042` receipt table with strict constraints, row-level security, no browser grants, append-only identity protection, and one-time consumption linked to the Entry repair audit event.
- Added strict Section 1 receipt validation, duplicate and conflicting replay handling, fresh receipt lookup, atomic consumption, and the bearer-authenticated internal POST endpoint. The server-only Vercel variable name is `LV_ZION_BACKUP_RECEIPT_SECRET`; no secret value was created, read, printed, or stored.
- Replaced the admin backup creation action with read-only Mac receipt status and refresh. Test mode now shows only a browser-local sample status and has no receipt creation semantics.
- The changing Entry repair locks a fresh receipt after source and database gates, writes the audit event with the receipt run ID, consumes the receipt in the same transaction, and leaves idempotent no-op applies receipt-free.
- Section 2 local verification passed: focused receipt and Entry tests 13/13, full Vitest 79 files / 697 tests, `npm run lint` with two pre-existing Rooms-config warnings only, `npm run migrate:partner:check` with 43 ordered migrations, `npm run migrate:partner:rehearse`, and `npm run build`.
- No production migration, deploy, production database write, human Sheet write, backup run, Keychain write, or Vercel environment change occurred.

### Review log

- Fresh Terra review approved the final implementation on 2026-08-19 with no actionable P0–P3 findings. The review verified source/database revalidation, shared department advisory locking for Media, immutable resolution manifests, the 248/25 gate, authorization/accessibility, and no Rooms paths changed.
- Terra's follow-up review found and the controller corrected one P2 edge case in the standalone month-divider guard: column A is now checked along with Service and all assignment cells. The follow-up review found no functional P0–P2 issues; the stale 12/12 test count in this log was corrected to the current 13/13 result.

### Section 2 independent review - 2026-08-27

- Terra review iteration 1 found one high-severity receipt identity issue: JavaScript timestamp normalization could collapse distinct sub-millisecond replay values. It also requested direct HTTP auth and transaction rollback evidence.
- The controller corrected the issue by requiring canonical UTC timestamps with exactly millisecond precision, which matches the Section 1 publisher output. Focused tests now cover the rejection, unauthenticated HTTP ingestion, and rollback after a simulated consumption failure.
- The review iteration ended `BLOCKED` before this correction. No second independent review was run; another review round requires Anthony's approval.

### Section 2 final independent review - 2026-08-28

- A fresh reviewer_terra review of the complete Section 2 payload returned `PASS` with no actionable findings. It verified receipt validation and replay handling, bearer authentication before body parsing, RLS and append-only enforcement, receipt locking and consumption inside the changing repair transaction, audit linkage, the receipt-free no-op path, admin-only status, read-only UI, the ordered additive migration, and the supplied focused and full test evidence.
- The controller's timestamp correction now rejects invalid calendar dates and sub-millisecond identity collisions while accepting the exact millisecond UTC format emitted by the Mac publisher. The corrected tests pass 13/13 focused cases.

### Section 3 production activation - 2026-08-28

- The production preflight found schema `1041`, 42 applied ordered migrations, matching local checksums for all 42, and migration `042_worship_backup_receipts.sql` as the only pending migration.
- Migration `042_worship_backup_receipts.sql` was applied through the documented transaction-locked Supabase Management API procedure. Production verification returned schema `1042`, the expected migration checksum `bffd3cc89ce7f07249da2a3361597aabcfcbffccc0dbbc91d04e2a9071740e56`, RLS enabled, one user trigger, no `anon` or `authenticated` SELECT grant, and zero receipt rows before activation.
- A new shared secret was generated and stored only in the account Keychain entry `church-backup-receipt-secret-v1` and the Vercel Production Secret `LV_ZION_BACKUP_RECEIPT_SECRET`. The endpoint URL was stored in the account Keychain entry `church-backup-receipt-endpoint`; no secret value entered this repository, logs, or review payload.
- Reviewed code commit `48d3420` was included in release commit `0296be0` on `main`. Vercel deployment `dpl_73nGKVcG6jGaABRg1BYWkPpY8pAZ` became READY and was aliased to [https://lvzion.vercel.app](https://lvzion.vercel.app). The live internal receipt route returned HTTP 401 for an unauthenticated submission.
- The latest real August 28 Mac backup completed 7/7 sources, verified 122 encrypted files on Google Drive, and delivered a receipt in one attempt. The authenticated admin panel shows `Fresh and available for Entry repair`, verified at 12:00:18 PM local time, with 516 tables, 9,367 rows, 82 skipped, 4,651,728 encrypted bytes, and 122 offsite files verified. The receipt is unconsumed.
- The authenticated admin status read passed from the signed-in Worship Duty management page. The refresh was read-only and did not create a backup or change production data. No August repair, human Sheet write, or roster-data write was attempted.

### Approved August repair - 2026-08-28

- Anthony approved the separate production apply decision after the live receipt and authenticated admin status were reviewed. The current read-only preview used the hard-coded `2026 Entry` source and returned revision `sha256:98bad693882f5f67763cd0eada947c2937b593ca28e347f885bfa8100d055941`: 248 source cells, 223 exact matches, 25 unmatched cells, 25 explicit decisions, 19 August services, 173 out-of-month rows ignored, and Media empty.
- All 25 unmatched cells were explicitly set to `leave_empty` with the required coordinator-review reason because no active same-department roster owner matched those source values. No alias, fuzzy match, cross-department mapping, or roster creation was used.
- The fresh Mac receipt was verified before apply: 7/7 backup sources completed, 122 encrypted files were verified offsite, and the receipt was unconsumed at the gate. The changing apply then completed with 62 assignment changes in 2 verified publish batches and consumed that receipt in the same server transaction as the repair audit and assignment changes.
- The identical reviewed revision was applied again immediately afterward. The server returned an idempotent no-op with 0 changed assignments and 0 verified batches, and the receipt remained consumed. This proves the second run performed no database mutation, created no new publish batch, and did not consume another receipt.
- Live verification passed in the authenticated Worship Duty management page: a repaired August duty that was empty in the preview displayed a populated published assignment after apply, while the Media department remained open and unassigned. The human `2026 Entry` tab was never written, and no roster data changed.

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
