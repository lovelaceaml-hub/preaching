# LV Zion — Entry Repair Backup Receipt Gate

Status: Section 1 reviewed and committed locally; awaiting Section 2 kickoff
Owner: Anthony (production approval) · Sol (Codex controller)
Implementation lane: Codex
Source of truth: the Mac-owned `church-data-backup` job is the encrypted offsite backup system. Vercel's in-app Drive upload remains deliberately disabled.

## Outcome

Before the August 2026 Entry repair can change a production assignment, the
app must receive and consume a fresh, verified receipt from the Mac backup job.
The receipt proves that the Preaching Partner database was encrypted, copied to
the mounted Google Drive folder, and checksum-verified. It contains only timing,
counts, and digests—not member data, backup contents, credentials, or Drive
paths.

This replaces the broken admin-screen backup action. It must never turn on
`LV_ZION_BACKUP_DRIVE_FOLDER_ID`: that Vercel service-account upload cannot
write to Anthony's personal Drive and is intentionally disabled.

## Fixed decisions

- The Mac backup job creates the receipt only after the `supabase-preaching`
  snapshot succeeds and the complete encrypted offsite sync succeeds.
- Receipt delivery uses one server-only shared secret: Keychain on the Mac and
  a Vercel Production environment secret. The secret is never printed, stored
  in a file, committed, sent to a browser, or copied into review material.
- The app validates the receipt's shape and time, records it append-only, and
  accepts a duplicate delivery for the same run without creating a second row.
- A changing Entry repair must consume one unconsumed verified receipt that is
  no more than 30 minutes old. An idempotent no-op re-apply does not consume a
  new receipt.
- The browser can refresh the latest receipt status but cannot create or forge
  a receipt. Only the Mac job's authenticated internal endpoint may do that.
- The human `2026 Entry` tab stays read-only. No raw database or backup payload
  passes through Vercel, the UI, audit records, or Git.

## Acceptance evidence

1. A synthetic successful Mac backup run emits one privacy-safe receipt only
   after offsite verification; failed or incomplete runs emit none.
2. The internal receipt endpoint rejects missing/incorrect authentication,
   invalid timestamps, malformed bodies, and replayed conflicting data.
3. The database receipt is append-only and tracks one-time consumption by the
   Entry repair audit event.
4. Changing August repair applies fail closed without a fresh receipt, with a
   stale receipt, or after the receipt is consumed; idempotent no-op applies
   remain possible without a new receipt.
5. The admin screen accurately shows the latest receipt and explains that the
   Mac job, not Vercel, performs the backup.
6. The focused tests plus both repositories' declared checks pass. The complete
   diff is reviewed before a production deployment.
7. Production activation uses an exact, newly generated secret stored only in
   Keychain and Vercel Production, then records one verified receipt before the
   guarded August apply is attempted.

## Protected boundaries

- Do not set `LV_ZION_BACKUP_DRIVE_FOLDER_ID` or alter the Drive folder share.
- Do not run the August repair, write the human Sheet, modify real roster data,
  or create a production backup during Sections 1–2.
- Do not expose database connection strings, encryption keys, backup filenames,
  raw counts by table, source records, or any Keychain value.
- Preserve the unrelated untracked work captured in dirty-work baseline
  `DW-20260827-01`; it is outside this plan.
- Pushing `main` deploys production. Section 3 is the only section allowed to
  publish, and only after its review and configuration gates pass.

## Sections

### Section 1 — Mac backup receipt publisher

Setup: Luna implementation · max (fallback: Sol · xhigh) · Lane: Codex · Review: Sol controller + Terra independent
  Codex implementation: executor_luna · gpt-5.6-luna · max
  Codex controller: planner_sol · gpt-5.6-sol · max
  Codex independent review: reviewer_terra · gpt-5.6-terra · high · read-only
Agents: executor_luna owns the allowlisted code and tests; Sol owns scope, Git, documentation integration, and handoff; reviewer_terra is read-only
Reviewers: controller=Sol native /review; independent=reviewer_terra · gpt-5.6-terra · high
Hygiene: Haiku 4.5 · low sweep before review

**Ownership:**

- `/Users/anthony/Projects/church-data-backup/scripts/backup.mjs`
- `/Users/anthony/Projects/church-data-backup/scripts/receipt.mjs` (new)
- `/Users/anthony/Projects/church-data-backup/test/receipt.test.mjs` (new)
- `/Users/anthony/Projects/church-data-backup/package.json`
- `/Users/anthony/Projects/church-data-backup/docs/HANDOFF.md`

**Deliver:** a testable, retry-safe receipt publisher that runs only after a
complete verified encrypted sync and reports no sensitive values. Read its
endpoint URL and secret only from the Keychain. It must not make the scheduled
job fail merely because Vercel is temporarily unavailable; it reports the
missing delivery so the repair remains safely blocked.

**Verify:** `npm test`, `npm run backup:dry`, and focused receipt tests with a
mock endpoint.

```allowlist
/Users/anthony/Projects/church-data-backup/scripts/backup.mjs
/Users/anthony/Projects/church-data-backup/scripts/receipt.mjs
/Users/anthony/Projects/church-data-backup/test/receipt.test.mjs
/Users/anthony/Projects/church-data-backup/package.json
/Users/anthony/Projects/church-data-backup/docs/HANDOFF.md
```

### Section 2 — Server-enforced receipt and Entry repair gate

Setup: Luna implementation · max (fallback: Sol · xhigh) · Lane: Codex · Review: Sol controller + Terra independent
  Codex implementation: executor_luna · gpt-5.6-luna · max
  Codex controller: planner_sol · gpt-5.6-sol · max
  Codex independent review: reviewer_terra · gpt-5.6-terra · high · read-only
Agents: executor_luna owns the allowlisted code and tests; Sol owns scope, Git, documentation integration, and handoff; reviewer_terra is read-only
Reviewers: controller=Sol native /review; independent=reviewer_terra · gpt-5.6-terra · high
Hygiene: Haiku 4.5 · low sweep before review

**Ownership:**

- `/Users/anthony/Projects/preaching/migrations/partner/042_worship_backup_receipts.sql` (new)
- `/Users/anthony/Projects/preaching/src/lib/worship/backup-receipts.ts` (new)
- `/Users/anthony/Projects/preaching/src/lib/worship/backup-receipts.test.ts` (new)
- `/Users/anthony/Projects/preaching/src/lib/worship/entry-repair.ts`
- `/Users/anthony/Projects/preaching/src/lib/worship/entry-repair.integration.test.ts`
- `/Users/anthony/Projects/preaching/src/app/api/internal/worship-backup-receipts/route.ts` (new)
- `/Users/anthony/Projects/preaching/src/app/api/worship/administration/backup/route.ts`
- `/Users/anthony/Projects/preaching/src/components/worship/WorshipAdminPanel.tsx`
- `/Users/anthony/Projects/preaching/src/components/worship/WorshipTestManagePanel.tsx`
- `/Users/anthony/Projects/preaching/docs/PLAN-2026-ENTRY-REPAIR.md`
- `/Users/anthony/Projects/preaching/docs/HANDOFF.md`

**Deliver:** an append-only receipt store, authenticated internal ingestion,
admin-readable status, one-time consumption inside the changing repair
transaction, and full fail-closed coverage. Replace the Vercel backup creation
button with a clear status/refresh interface for the Mac-owned backup.

**Verify:** focused receipt and Entry repair tests, `npm run lint`, `npm run test`,
`npm run build`, and a production-safe migration dry review. No production apply.

```allowlist
/Users/anthony/Projects/preaching/migrations/partner/042_worship_backup_receipts.sql
/Users/anthony/Projects/preaching/src/lib/worship/backup-receipts.ts
/Users/anthony/Projects/preaching/src/lib/worship/backup-receipts.test.ts
/Users/anthony/Projects/preaching/src/lib/worship/entry-repair.ts
/Users/anthony/Projects/preaching/src/lib/worship/entry-repair.integration.test.ts
/Users/anthony/Projects/preaching/src/app/api/internal/worship-backup-receipts/route.ts
/Users/anthony/Projects/preaching/src/app/api/worship/administration/backup/route.ts
/Users/anthony/Projects/preaching/src/components/worship/WorshipAdminPanel.tsx
/Users/anthony/Projects/preaching/src/components/worship/WorshipTestManagePanel.tsx
/Users/anthony/Projects/preaching/docs/PLAN-2026-ENTRY-REPAIR.md
/Users/anthony/Projects/preaching/docs/HANDOFF.md
```

### Section 3 — Controlled production activation and repair handoff

Setup: Sol controller operation · max (fallback: Sol · xhigh) · Lane: Codex · Review: Sol controller + Terra independent
  Codex controller: planner_sol · gpt-5.6-sol · max
  Codex independent review: reviewer_terra · gpt-5.6-terra · high · read-only
Agents: no implementation executor; Sol alone owns the production migration, Keychain/Vercel secret configuration, deploy decision, and release handoff; reviewer_terra is read-only
Reviewers: controller=Sol native /review; independent=reviewer_terra · gpt-5.6-terra · high
Hygiene: Haiku 4.5 · low sweep before review

**Deliver:** apply the additive production migration, configure the new shared
secret in Keychain and Vercel Production, deploy only reviewed code, prove a
fresh receipt reaches the live app, and update the repair plan with the exact
next guarded sequence. Do not apply the August repair in this section unless
Anthony separately asks after reviewing the live receipt.

**Verify:** Vercel Production environment presence (not value), authenticated
admin status read, receipt visibility, migration checksum, live route check,
and remote commit/deployment confirmation.

```allowlist
/Users/anthony/Projects/preaching/docs/PLAN-2026-ENTRY-REPAIR.md
/Users/anthony/Projects/preaching/docs/HANDOFF.md
/Users/anthony/Projects/preaching/README.md
/Users/anthony/Projects/README.md
```

## Build log

### Planning — 2026-08-27

- Confirmed the old in-app backup button fails by design when
  `LV_ZION_BACKUP_DRIVE_FOLDER_ID` is unset. The personal Google Drive backup
  is performed successfully by `/Users/anthony/Projects/church-data-backup`.
- Found a missing enforcement boundary: the existing Entry repair apply route
  does not receive or validate a backup receipt. The replacement is an
  authenticated, privacy-safe, Mac-originated receipt with one-time use for a
  changing repair.
- Pre-plan baseline: `preaching` HEAD `5ffaaf17f2a6bde46a683ab916c54ae52a6c17f2`;
  `church-data-backup` state to be recorded before Section 1 edits. Pre-existing
  dirty work is preserved under opaque baseline `DW-20260827-01` using
  controller-held SHA-256 evidence; it is not part of this plan.
- No production configuration, database change, backup run, Sheet write, or
  Entry repair has occurred during planning.

### Workflow correction — 2026-08-27

- Anthony selected **Steps**. The original draft incorrectly named Sol as the
  implementation model. The corrected plan assigns Sections 1 and 2 to the
  `executor_luna` role (`gpt-5.6-luna · max`); Sol remains controller-only and
  `reviewer_terra` remains the independent, read-only high-risk reviewer.
- Section 3 is intentionally a Sol-only production operation because it changes
  live configuration and deploy state. No Luna task may perform those actions.

### Section 1 pre-review — 2026-08-27

- Confirmed the Section 1 setup line matches the active Codex lane: the
  implementation capsule is `executor_luna` (`gpt-5.6-luna · max`); Sol owns
  review, documentation, Git, and integration; `reviewer_terra` is the planned
  independent read-only reviewer. No lane switch occurred.
- Confirmed the repository baseline immediately before controller edits:
  `church-data-backup` is on `main` at `2ebd5dc11094c290ce9321bb75f6a777b71a4710`.
  Its working tree contains only the four Section 1 paths named above—two
  tracked modifications and two new files—and no unrelated project paths.
  The unrelated work recorded under `DW-20260827-01` remains outside scope and
  untouched.
- The candidate delivers a closed, privacy-safe receipt shape; complete-run
  gating; Keychain-only endpoint and secret lookup; bounded idempotent POST
  retries; non-failing missing delivery; and focused mock-endpoint tests.
- Verification before review: `npm test` passed 18/18; `npm run test:receipt`
  passed 9/9; `git diff --check` passed. `npm run backup:dry` ran without
  writing backups but exited 1 because Firebase CLI credentials were unavailable;
  it reported the four Firebase sources as credential failures, two Supabase
  sources as awaiting setup, and Personal Plaud as reachable. No Keychain value
  was written and no production state was changed.
- Planned evidence destination: this Build log, the native Sol `/review`
  output, and the history-free `reviewer_terra` verdict. The next chat must
  wait for this Section 1 commit before starting Section 2; no deployment,
  production backup, Sheet write, or repair apply is part of this section.

### Section 1 review and correction — 2026-08-27

- Native Sol `/review` found two actionable issues in the candidate: concurrent
  full backup invocations could combine one run's counts with another run's
  encrypted-file digest, and terminal delivery results reported the configured
  retry count instead of the attempts actually made (with a stale HTTP status
  possible after a later network error).
- Sol accepted both findings. The publisher now tracks actual attempts and
  clears terminal HTTP status on network failure. Full runs now re-enter under
  macOS `/usr/bin/lockf` with a retained lock anchor, so the kernel serializes
  every real run and releases the advisory lock after a crash without PID
  reclamation. The receipt tests cover both delivery diagnostics.
- The required history-free Terra review (`reviewer_terra · gpt-5.6-terra ·
  high · read-only`) found one material race in the first PID-lock correction:
  two concurrent stale-lock reclaimers could each remove and recreate the same
  lock. That correction was replaced with the kernel-backed lockf wrapper; the
  code and documentation were updated and the affected checks were rerun.
- Post-correction verification: `npm test` passed 20/20; `npm run test:receipt`
  passed 11/11; all three JavaScript files passed `node --check`; and
  `git diff --check` passed. The original `npm run backup:dry` limitation is
  unchanged: Firebase CLI credentials are unavailable in this shell, while
  Personal Plaud is reachable and no backup or Keychain write occurs.

### Section 1 final independent review — 2026-08-27

- After Anthony approved the second review round, a fresh history-free,
  read-only `reviewer_terra` payload (`gpt-5.6-terra · high`) was assembled
  from the corrected Section 1 files, unchanged dependency context, handoff,
  repository contract, baseline files, and facts-only acceptance context. It
  excluded the prior review conclusions. Terra returned **passed** and found
  no material correctness, privacy, security, regression, test/evidence, or
  handoff defect.
- Final declared checks after the clean review: `npm test` passed 20/20;
  `npm run test:receipt` passed 11/11; all three JavaScript files passed
  `node --check`; and `git diff --check` passed. `npm run backup:dry` remained
  read-only and made no backup or Keychain write, but exited 1 because the
  Firebase CLI credentials are unavailable in this shell; Personal Plaud was
  reachable and both Supabase sources remain awaiting setup.
- The requested Haiku 4.5 · low hygiene sweep could not run because the local
  Claude CLI is not logged in. Deterministic read-only hygiene checks passed:
  required files, allowlist scope, README links, forbidden Drive-upload
  setting scan, and whitespace validation.
- Section 1 is ready for the controller-owned local commit. No deployment,
  production configuration, backup run, Sheet write, repair apply, or
  Keychain write has occurred; Section 2 remains blocked until this commit is
  recorded.

### Section 1 commit — 2026-08-27

- Committed only the five reviewed Section 1 paths in
  `church-data-backup` as `6d5c281371c8e065f6bfa74c36455464181353aa`
  (`Publish verified Mac backup receipts`). The target repository is clean and
  one commit ahead of `origin/main`; nothing was pushed.
- Section 1 is complete. Section 2 remains intentionally unstarted and must
  use its own allowlist, review payload, checks, and approval boundary.
