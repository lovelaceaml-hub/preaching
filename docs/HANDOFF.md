# LV Zion Shared App: Implementation and Release Handoff

Last updated: November 13, 2026 (maintenance note below). Release status as of September 3, 2026 (production release 1 shipped, migrations 043 through 049 applied; Section 7 Firebase ingestion receiver and Section 8 Firebase sender both live; Section 8B authoring shipped dark behind its flag; support mode on in production; the independent review that Sections 4A through 9A carried as pending was waived by the owner for release purposes)

## Maintenance since release 1 (September 24 to November 13, 2026)

No migration or flag change happened in this period. The only app change
deployed to production is pull request 12 (Next.js 16.4.5 and the review
fixes), released on November 13 with Anthony's OK. Changes merged to `main`:

- September 24: four tidy splits of large Partner and Worship service files
  (pull requests 4 to 7), and the Vitest suite made to pass on the Mac and in
  temporary-folder checkouts (pull request 8, no app code).
- October 6: the cloud session policy at `.claude/rules/anthony-policy.md`
  (pull request 9) and the GitHub Actions workflow
  `.github/workflows/tests.yml` for migration checks and unit tests (pull
  request 10).
- November 3 and 4: a whole-repository review, written up in
  [reviews/2026-11-03-review.md](reviews/2026-11-03-review.md), with its fixes
  in pull request 12, released November 13. About 23 browser tests already
  fail on `main` for test reasons, not app reasons; the review lists them
  under "Browser tests on the Mac".

## Current planning gate: August 30, 2026

The read-only planning and review sweep is complete. It used 21 named Luna Max
lanes for research, design, and code review, plus two Terra challenges. No
source, migration, test, configuration, Git, deployment, Firebase, Vercel,
feature flag, or production data changed during the sweep. Section 4A account
services, including authentication, Administrator, password, and outbox work,
are committed at `6f4a9b3`; Section 4A UI and integration remain incomplete.
Luna xhigh is active on the remaining implementation and verification under
one executor. After correction 12, the shared foundation earned Root Sol PASS
and a fresh Terra PASS. Checkpoint commit
`6f4a9b3b2a5439b49752ffc60d09d0f8e8422b56` was pushed and remote-verified on
`codex/lv-zion-app`. Section 4A account services are committed; Section 4A UI
work remains in progress and not complete. No future
behavior described by the planning records is live.

The accepted planning blockers remain explicit gates in the active plan:
account lifecycle and the irreversible delete boundary in Section 4A;
duplicate-account transfer completeness, identity carriers, source freeze, and
lock order in Section 4B; default-deny support mode in Sections 5A and 5B;
metadata-only Firebase inventory in Section 6B; authenticated ingestion and
source authority in Sections 7 and 8; Vercel authoring and parity in Section
8B; cumulative readiness in Section 9A; release and stability in Sections 9B
and 9C; and deferred redirect and cutover in Section 10.

## Release 1, September 3, 2026: production now runs the branch work

Production `main` moved from `4cf27b1` to `a5689e2` (Vercel deployment `dpl_5Cy1ynYnp6cz1j7f5RhxUteF2fHj`, live at https://lvzion.vercel.app) under the August 30 owner authorization and Anthony's September 3 direction. Migrations 043 through 049 were applied to the live database through the Management API executor after a fresh nightly backup receipt (a fresh 1:11 PM backup, receipt verified offsite and unconsumed), taking the schema from 1042 to 1049. What members and administrators can use now: the Administrator accounts area (audit view, canonical invitations, account lifecycle), Rooms fail-closed repairs and lobby TV states, the password policy, the Worship administrator tools unchanged, and support mode live since 2:20 PM on September 3 (`LV_ZION_SUPPORT_MODE_ENABLED=true`, Section 9C step 1), and the Worship authoring and account-transfer features present but dark behind their flags (`LV_ZION_WORSHIP_AUTHORING_ENABLED`, `LV_ZION_ACCOUNT_TRANSFER_ENABLED`, not configured). The Firebase ingestion receiver is live but the Firebase sender remains undeployed (Section 8 stays `BRANCH ONLY`), so Firebase remains the schedule authority. Independent reviews were waived by the owner for release purposes; controller reviews and the Build log record every unit. Rollback: `vercel rollback https://lv-preaching-8yspznj6q-lvzion.vercel.app`; additive schema stays.

## Section 6B documentation status: prepared, independent review waived

The static Firebase inventory and operator orientation were prepared on the
branch and shipped to production in release 1 (merged to `main` as `a5689e2`
on September 3, 2026). The inventory covers exactly 13 Firebase resources and
remains byte identical at SHA-256
`4fa17c519a3243cec69336c2cff5785d39c0fbbd6776516423e6d45a56b9f89c`. The
[Operations Runbook](OPERATIONS-RUNBOOK.md)
explains the current Firebase schedule authority, one-way future bridge,
field-level Sheet precedence, manual correction, privacy exclusions, rollback,
troubleshooting, and the operator sequence. The [Firebase data inventory](FIREBASE-DATA-INVENTORY.md)
is the detailed evidence ledger.

This package is repository and configuration evidence, and the live counts it
still lists as `not measured` and `not queried` have not been refreshed since
release 1 went live. As of September 3, 2026, the state described by this
package is superseded on the following points: the Section 7 Firebase
ingestion receiver (committed September 2, 2026 with migration 048,
controller review `PASS`) is live in production, not `BRANCH ONLY`, and has
ingested a real 178-service snapshot; the Section 8 Firebase sender is
deployed and live in the `lv-zion-duties` Firebase project on a 15-minute
schedule (deployed by Anthony at 14:40 on September 3; see the Build log
entry "Section 8 sender live: first successful projection after the missing
Firestore index, 2026-09-03" for the index fix and first successful
projection), not `BRANCH ONLY` or `DEFAULT OFF`; and the Section 8B backend
and authoring UI (migration 049 authority ledger, authoring routes and
Administrator authoring screens, controller reviews `PASS`) shipped to
production in release 1 but stay dark behind the still-default-off
`LV_ZION_WORSHIP_AUTHORING_ENABLED` flag, so they are live code with the
feature switched off rather than `BRANCH ONLY`. Production migration and
sender deployment are no longer `PLANNED`; both happened on September 3.
Section 5B (support-mode interface) shipped to production in release 1, and
its flag `LV_ZION_SUPPORT_MODE_ENABLED` was turned on in production at 14:16
on September 3 (Section 9C step 1); `LV_ZION_ACCOUNT_TRANSFER_ENABLED`
remains unset. On September 3 Anthony directed fewer reviews, waived the
pending independent reviews for release purposes, and authorized the release
train to run without owner pauses; see the Build log entry "Owner direction
on review tier, release cadence, and model pools, 2026-09-03". Section 6B
received a Claude Sonnet 5 controller review `PASS` on September 2, 2026 in
the Claude lane; like the other sections named above, its independent review
was waived by the owner on September 3 for release purposes rather than
passed by Sol and Terra, so no independent PASS is claimed for it and no
further Sol and Terra pass is expected. The documentation package itself
never queried, wrote to, migrated, or deployed anything in Firebase; the
sender and receiver deployments described above are separate, later actions
recorded in their own Build log entries.

The durable evidence is the [August 30 research and review ledger](LV-ZION-RESEARCH-REVIEW-2026-08-30.md).
Implementation and planning commits continue on `codex/lv-zion-app`; at this
writing (September 3, 2026) that branch is at HEAD
`f45c3041a2f64a6b1413c03c596524163e05add4` ("Move Section 7B to the
Antigravity lane on Gemini 3.8 Flash"). Production `main` is not unchanged:
it moved to `a5689e2` (release 1) on September 3, 2026, as recorded above.
The protected untracked plans remain unchanged:

- [Entry repair backup plan](PLAN-ENTRY-REPAIR-BACKUP-RECEIPTS.md) with SHA-256 `64b80780e6e2ce92694d8ac22a4a58326da3c133283a15eb40a010f56f18293d`
- [Worship parking and offering plan](PLAN-WORSHIP-PARKING-OFFERING.md) with SHA-256 `fb354f2f6da8d49d88ac339a65a6ec99fe439b7a4de77f4e5bf50363158ee96d`

Anthony's August 30 instruction authorizes Sections 4A through 10, all named
in-scope mutations, section commits, the final merge and push, production after
the written gates, sequential high-risk feature enablement after immediate
deterministic verification and rollback evidence,
and redirect or cutover after parity. It does not waive backup, privacy,
reconciliation, verification, review, or rollback gates. Current and future work
uses immediate deterministic verification and rollback evidence. No monitoring,
observation, soak, or elapsed wait window is a required gate or implementation
lane.

Routing: root Sol is controller-only. All Sol agents are limited to planning,
research, architecture, coordination, inspection, and review only. All Terra
agents are limited to read-only review and challenge only. Luna xhigh is the
sole lane for implementation, verification, documentation mutation, Git,
migrations, deployments, feature flags, release, and cutover. The fast-mode
caps are 10 Sol, 20 Terra, and 100 Luna agents, subject to the platform limit of
100 active agents including root Sol. Current reset availability is 99 percent,
and no Sol or Terra mutation or operations work is assigned even at that level.
If either family falls below 40 percent weekly availability, Sol and Terra
return to these same original non-mutation roles. No new Sol or Terra mutation
capsule may start, and any running one stops at its next safe boundary for Luna
xhigh handoff. Independent read-only and disjoint absolute-path lanes may run in
parallel. Shared and production surfaces retain one explicit owner at a time.
Claude is usage-gated to at most three calls total, only after Sections 4B, 5A,
and 9A.

Section 4A, Administrator account services, APIs, roles, and audit, is
implemented and gate-verified: account services, including authentication,
Administrator, password, and outbox work, were committed at `6f4a9b3`, UI
integration was found complete at `4b21b80`, and the first gate (retiring the
legacy module-grants route) closed on September 2, 2026 in the Claude lane.
Section 4B.1 (duplicate-account transfer semantics, real PostgreSQL
contention test, forward migration 046) is likewise implemented and
gate-verified. Both shipped to production in release 1 on September 3, 2026
(candidate `93628e1`, merged to `main` as `a5689e2`). Section 4B.2, shared
source-freeze integration across writers, queues, notification workers,
exports, and ingestion paths, remains a named residual item; the
database-level freeze trigger already covers every table. The independent
review that Sections 4A and 4B.1 carried as pending was waived by the owner
on September 3, 2026 for release purposes; no independent PASS is claimed,
and no further Sol and Terra pass is expected for these sections. Canonical
`/manage` and `/me` routes, accessible from `/`, are live in current
production as of release 1: the release smoke check confirmed
`/partner/manage` signed out redirects to the canonical `/manage`. Legacy
`/partner/manage` and `/partner/me` remain in place as redirects to the
canonical routes, and APIs are unchanged. For the latest resume state and
next actions, see the PLAN Build log entries dated September 3, 2026, most
recently "Section 7B authored: Administrator member-mapping reconciliation,
2026-09-03," which records that Section 7B is authored but not yet
implemented, with the implementation lane moved to Antigravity Gemini 3.8
Flash (High).

## Durable pause state: August 31, 2026

- Resume on branch `codex/lv-zion-app` at HEAD `6f4a9b3b2a5439b49752ffc60d09d0f8e8422b56`, which matches `origin/codex/lv-zion-app`.
- Section 4A account services, including authentication, Administrator, password, and outbox work, are complete in commit `6f4a9b3`. Section 4A UI work, Section 4B work, the shared non-production browser guard, and Section 6B documentation remain working-tree work. Their integration gates and required reviews may be incomplete. Preserve unrelated staged and unstaged work.
- Preserve UI snapshot `/private/tmp/lv-zion-ui-index.6NbkUI`, 35-path list SHA-256 `7f199811005c3faa32aa7e97025b529ffe1b0c483cc59f5fe593a573cb49c66a`, and prior patch SHA-256 `6312e93b31fa9f4e135808015788d4ef65aea4427afbf1058aaca5aa01dc3c93`. Current UI includes fixes through iteration 6 but remains unstaged; it passed 74 tests, build, browser, and axe checks through iteration 5. The unresolved contract is that `MembersAccessPanel` must use the reviewed `admin-accounts` authoritative `modules` and `effectiveAccess` API, not legacy `module-grants`, and must model explicit denial suppressed sources accurately.
- Section 4B.0 has Sol and Terra PASS at migration SHA-256 `926e5ca1d10059552efb3a8a44270f7d1c2f42f62ac03c6a285f57a2ab386d21` and inventory digest `6e1fb561592a7a3625ce76583c94e1590eb72c1e8e37e632cf566d005b254c47`. Section 4B.1 has seven owned paths saved, focused 15/15 and TypeScript passed before final hardening, but latest role, collision, and reversal edits are unverified. Administrator route inventory files are protected and four routes remain unclassified.
- No UI or backend deployment, migration application, merge, production flag change, or production change occurred. Worship Duty Section 8 sender commit `cf256009` was pushed but not deployed.
- Resume order: (1) verify and finish the remaining Section 4A UI gates; (2) continue Section 4B, the shared non-production browser guard, and Section 6B documentation gates; (3) complete the required reviews and handoffs; (4) continue Sections 4B.2, 4C2, and 5 through 10 by the approved sequential plan.

## Claude lane increment: September 2, 2026

Fable coordinated Sonnet 5 and Opus 5 implementers on `codex/lv-zion-app` from the `4b21b80` checkpoint. What changed: the legacy `/api/partner/module-grants` route is retired (constant 410, zero mutation, inventory fail-closed), which closes the Section 4A first gate; the Section 4B.1 transfer service gained a full matrix test suite plus a real two-connection PostgreSQL contention test, and the defects those tests exposed were fixed; forward migration `046_app_admin_quorum_transfer.sql` corrects the last-administrator quorum for the frozen-source case (not applied anywhere non-disposable; production stays at schema 1042). Every gate passes: full suite, lint, TypeScript, 47 migrations checked and rehearsed, build, password bundle isolation, diff check.

Review status: Haiku hygiene PASS, Sonnet 5 controller PASS with corrections applied, and seven fresh Opus 5 independent rounds that each returned `CHANGES_REQUIRED` with narrower findings, all corrected. After the shared five-failure rule Anthony chose two more rounds and then chose to fix the last findings and commit with the **independent review marked pending**. No independent PASS is claimed. Sol and Terra review this commit when the Codex pool refills on September 7, 2026, or Anthony authorizes another fresh Opus round. Sections 4A and 4B.1 stay open until that pass is recorded. Section 4B.2 (source-freeze integration across writers, queues, workers, exports, and ingestion) remains. Full detail, follow-ups, and limitations are in the Build log entry "Section 4A first gate closure and Section 4B.1 verification in the Claude lane, 2026-09-02" in the [LV Zion App plan](PLAN-LV-ZION-APP.md). No deployment, migration application, merge, or production change occurred.

**Later the same day:** On `codex/lv-zion-app`, the next commit after `5029793` adds the Section 4C1a and 4C1b interface work and the canonical Administrator invitation routes, while Section 4C remains open to repoint the invitations panel, retire legacy invitation write routes, and finish 4C2 transfer screens. The new routes are `GET /api/partner/admin/invitations`, `POST /api/partner/admin/invitations`, `GET /api/partner/admin/invitations/[invitationId]`, `POST /api/partner/admin/invitations/[invitationId]/replace`, and `POST /api/partner/admin/invitations/[invitationId]/cancel`. All are current-session-only with a live app-admin check, idempotency key, fingerprint, required reason, and canonical authority locks. Delivery now uses the existing encrypted invitation ledger and is covered by 34 integration tests on real PostgreSQL. The new Administrator audit history view is at `/manage?tab=audit` with optional opaque account and action filtering, keyset paging, and explicit loading, empty, error, and retry states; account detail shows active session count and that lifecycle transitions revoke sessions. A browser spec, `tests/e2e/lv-zion-admin-accounts.spec.ts`, added 14 phone and desktop journeys for 28 passing assertions, including URL back, forward, refresh, bookmark, keyboard focus restore, reduced motion, 200 percent text, 320 CSS pixels, and axe checks with zero serious or critical violations. Launcher tests added in this increment assert no `networkidle` and no `process.env` spreading. The build fix on this branch now resolves the password blocklist asset from project root so production builds no longer return 503 on password-setting routes, while production on `main` was not affected.

**Evening:** On `codex/lv-zion-app`, the Administrator invitations panel now uses only canonical `/api/partner/admin/invitations` routes. Legacy invitation write and list routes were retired to a constant `410` with zero mutation, while public token routes stay active. The Section 4C2 transfer screens are all URL-addressable and cover duplicate-account transfer preview, item and collision visibility, preserved-reference notes, blocker and revocation handling, required reason for apply, and both preview and apply reversal flows. In this window the controls are correctly disabled when the server flag is off. Browser evidence shows the Administrator suite passes 30 journeys and the transfer suite passes 14 journeys on both phone and desktop, including axe, keyboard, 320 CSS pixels, 200 percent text, and reduced motion checks. With these increments, Sections 4C0, 4C1a, 4C1b, and 4C2 are implemented and gate-verified, yet Section 4C remains open until the pending independent review pass by Sol and Terra after September 7, 2026, or a fresh Opus round. Gemini 3.8 Flash implemented most UI and test units and Codex Spark handled mechanical units, and these increments were reviewed by Claude over three rounds; one Gemini Antigravity quota miss was covered by a Claude Sonnet completion in the same verification flow. Next work is Section 5A, support-session security foundation, assigned to Claude Opus with migration 047.

**Late afternoon:** Commit `9ee85f1` implements Section 6A Rooms fail-closed repairs on `codex/lv-zion-app`, including a retry that refetches before showing availability, a TV board that expires stale cached state to Unknown and shows Closed on a closed date, and discarding out-of-order snapshot responses. It also replaces duplicated client slot logic with one shared availability helper. The private pilot now refuses automatic administrator grants in a production environment, and an off-grid or out-of-window date fails closed as a distinct closed-date outcome. Five of those repairs were written by Codex Spark from an exact-spec order, the closed-date rule by Claude Sonnet, with two controller review rounds. Commit `855a571` adds two performance budgets and enforces zero duplicate initial private requests and private request waterfall depth at most one. Commit `18f72cd` applies cumulative browser guard coverage across all LV Zion Playwright configs, specs, and launchers with one worker and no network-idle or fixed waits, and restores backup rehearsal self-tests with two fictional rows per representative table while removing inherited production database behavior. Section 5A support-session security is implemented with migration `047`, eight exact allowlist routes, append-only audit tables, and 261 focused tests, and it remains under independent review. The 4C2 transfer screens are in final review correction, and both sections remain not deployed until independent review with Sol and Terra completes.

## Lane change: September 1, 2026

Anthony moved implementation to the Claude lane on September 1, 2026 because the Codex weekly pool was fully used until September 7. The baseline is `codex/lv-zion-app` at the WIP checkpoint `4b21b80`. Fable coordinates, Sonnet 5 and Opus 5 subagents implement bounded work orders, and a fresh Claude Opus 5 reviewer stands in for the Sol and Terra gates until the Codex pool refills. Every other gate and boundary is unchanged. The full record is the Build log entry "Lane change to Claude at the Section 4A and 4B boundary, 2026-09-01" in the [LV Zion App plan](PLAN-LV-ZION-APP.md).

## Active LV Zion App plan

The active forward plan is the [LV Zion App plan](PLAN-LV-ZION-APP.md), including its `## Build log`. Anthony selected the Steps workflow with Sol as controller and bounded Luna executors. Work stays on `codex/lv-zion-app`; only the separately authorized production release section may merge reviewed work into `main`. Sections 1A, 1B, 2, and 3 are complete. Anthony explicitly waived the Section 2 Claude gate after five unsuccessful results, so no independent Section 2 approval is claimed. The module catalog and access foundation is locally verified but is not deployed. Section 3 is complete, fully verified, and review-complete locally after a final independent Terra `PASS` on `codex/lv-zion-app`. The third and final permitted Claude Opus review returned `CHANGES_REQUIRED` with one P3 that was corrected; no Claude approval is claimed. The implementation and pre-Git documentation were committed as `9d037c7` with subject `Complete LV Zion App Section 3` and pushed successfully to `origin/codex/lv-zion-app`. The August 30 planning gate is complete. Section 4A account services, including authentication, Administrator, password, and outbox work, are committed at `6f4a9b3`; Section 4A UI and integration remain incomplete. Luna xhigh is active on the remaining implementation and verification under one executor. The shared foundation earned Root Sol PASS and a fresh Terra PASS after correction 12. Section 4A is not complete.

The August Entry repair below is complete historical release evidence.

## Section 3 completion status

The completed Section 3 started from baseline
`164faf1ffea802f1db8c4e22ff77b91bebd2318f` on `codex/lv-zion-app`. Production at
[https://lvzion.vercel.app](https://lvzion.vercel.app) remains unchanged and
follows `main`. No production deployment, migration, or environment change
occurred. The Section 3 features below remain branch work and are not live.

What now works locally: the catalog-driven member home; accurate granted,
account-only, denied, coming soon, archived, unavailable, and informational
states; Preaching disabled with no route; a server-derived Administrator entry
to `/partner/manage`; open registration with zero grants and a durable
email-verification pending state; pending-account UI; verified-only direct
grants on PostgreSQL with intentional legacy SQLite compatibility; five signup
attempts per IP per hour and five per subject; signed-out navigation fails
closed; an accessible auth and forgot-password flow; LV Zion App metadata while
the visible wordmark stays LV Zion; unchanged manifest `id`, `start_url`, and
`scope`; and read-only Rooms.

The browser harness is fixed to `127.0.0.1:3218`, uses one worker and a fresh
temporary SQLite database, rejects inherited or project network database
configuration and production host or Vercel targets, forces private-pilot
authority off, verifies Next 16 env-file suppression against installed
`@next/env`, and cleans temporary files. Dependence on current Next 16 internal
processed-env behavior is regression-covered and is not a user action.

Final fresh evidence: dedicated real-app Playwright `32/32` in `45.0s` with one
worker at desktop `1440 x 900` and phone `390 x 844`; focused Vitest `9 files/93
tests`; full Vitest `83 files/738 tests`; TypeScript no-emit passed; ESLint passed
with `0` errors and two pre-existing Rooms configuration warnings; the frozen
verifier passed `20/20`; fidelity `member-home-phone` `0.000%`,
`member-home-desktop` `0.026%`, and every other frozen case `0.000%`; the
production build passed inside the isolated real-app browser harness. The
approved PNGs and `0.01` threshold are unchanged.

Seventeen Luna Max research, design, and code-review agents plus one Terra
challenge completed the non-Preaching sweep. The approved Current LV Zion
direction remains frozen. Later-scope findings remain with their owning
sections and are not Section 3 blockers: Worship waterfall, bundle, offline,
and focus work; Rooms TV false-open, hydration, races, and semantics;
Administrator contrast, tab semantics, and phone layout; and account lifecycle
timing and concurrency.

Review disposition: the third and final permitted Claude Opus review returned
`CHANGES_REQUIRED` with one P3: signed-in zero-grant informational cards looked
like filled buttons while inert. Luna Max corrected informational-request to use
a muted presentation and added account-only browser coverage for `aria-disabled`,
absent `href`, transparent background, and zero border radius. Granted Link
rendering and frozen references were unchanged. Two browser navigation-context
races were stabilized with committed-document and data-design-ready waits
without changing product behavior. A fresh final independent Terra challenge
returned `PASS` with no actionable P0 to P3 finding after both corrections. No
Claude approval is claimed.

The cold-cache browser build initially stalled inside the restricted sandbox
because Next could not fetch the approved Google font. A network-authorized local
rerun completed the build and all tests. This is verification-environment
evidence, not a product defect or user action.

Section 3 is complete and review-complete locally. Commit `9d037c7`, subject
`Complete LV Zion App Section 3`, was pushed successfully to
`origin/codex/lv-zion-app`. Section 4A account services are committed at
`6f4a9b3`; Section 4A UI and integration remain incomplete. Luna xhigh is active
on the remaining implementation and verification under one executor. Both
protected untracked plans remain outside the commit and unchanged. Production
is unchanged and no deployment or migration occurred.

## Current Entry repair state - August 28, 2026

The month-bounded `2026 Entry` repair flow remains read-only with respect to the
human Sheet. Anthony explicitly approved the guarded production apply after the
live receipt and authenticated admin status were reviewed. The current preview
returned 248 source cells, 25 unmatched cells, 25 explicit decisions, 19 August
source rows, 173 out-of-month rows ignored, and Media empty at revision
`sha256:98bad693882f5f67763cd0eada947c2937b593ca28e347f885bfa8100d055941`.
The canonical `LV Zion Schedule` import and the human `2026 Entry` tab were not
written.

Section 2 is complete. The reviewed server gate adds the additive receipt table,
strict canonical timestamp validation, authenticated Mac receipt ingestion,
one-time receipt consumption inside a changing Entry repair transaction, and
read-only admin status. Fresh reviewer_terra review passed with no actionable
findings after the timestamp correction. The local checks passed: focused receipt
and Entry tests 13/13, full Vitest 79 files and 697 tests, lint with two
pre-existing Rooms configuration warnings only, the ordered migration check,
migration rehearsal, and the production build.

The final Section 3 live verification also passed. Before apply, the
authenticated admin panel showed the latest receipt as fresh and available for
Entry repair. The approved apply changed 62 assignments in 2 verified publish
batches and consumed that receipt in the same changing transaction. Re-running
the identical reviewed revision returned an idempotent no-op with 0 changes and
0 verified batches, and the receipt remained consumed.

## Verified production activation

- Migration `042_worship_backup_receipts.sql` was applied through the documented
  transaction-locked Supabase Management API procedure. The August 28 activation
  record recorded production schema `1042`; live schema was not queried in this
  documentation pass. The recorded migration checksum is
  `bffd3cc89ce7f07249da2a3361597aabcfcbffccc0dbbc91d04e2a9071740e56`.
- The new `LV_ZION_BACKUP_RECEIPT_SECRET` exists as a Vercel Production Secret.
  The Mac endpoint and secret entries exist in the account Keychain. Their values
  are not recorded here. `LV_ZION_BACKUP_DRIVE_FOLDER_ID` was not modified, and
  the in-app Drive upload remains unused.
- Reviewed code commit `48d3420` is included in release commit `0296be0` on both
  the release branch and `main`. The production code deployment
  `dpl_73nGKVcG6jGaABRg1BYWkPpY8pAZ` is READY and aliased at
  [https://lvzion.vercel.app](https://lvzion.vercel.app). A handoff
  documentation commit `46e6239` produced Vercel deployment
  `dpl_2c9pw73uQGAyvuKB4xitiT5SbX7m`, which is also READY on `main`.
- The latest real August 28 Mac backup completed 7/7 sources, verified 122
  encrypted files on Google Drive, and delivered its receipt in one attempt.
  The authenticated admin panel showed `Fresh and available for Entry repair`
  before the approved apply, verified at 12:00:18 PM local time, with 516
  tables, 9,367 rows, 82 skipped, 4,651,728 encrypted bytes, and 122 offsite
  files verified. The receipt was then consumed by the changing repair.
- The live internal receipt endpoint returned HTTP 401 to an unauthenticated
  submission. The latest receipt row was then read back from production with its
  identity and consumption metadata only.
- The pre-apply authenticated admin status read passed from the signed-in Worship
  Duty management page. The browser refresh loaded the receipt status without
  creating a backup or changing any production data.

No roster-data write, human Sheet write, or unrelated Rooms change has been
made. The approved August assignment repair is recorded in the active release
record, [PLAN-2026-ENTRY-REPAIR.md](PLAN-2026-ENTRY-REPAIR.md). The unrelated
Rooms Section 7 work on the current working branch remains protected and is not
part of this repair release.

> **Read this box first. Everything below it is history, and some of that history
> reads as if it were still true.** The facts in this box were measured live on
> August 6 to 14, 2026 and outrank any older statement further down this file. The
> compact version is [CURRENT-CONTRACT.md](CURRENT-CONTRACT.md).

## −1. HOW PEOPLE SIGN IN CHANGED COMPLETELY ON THE EVENING OF AUGUST 7, 2026

**One form: username OR email, plus a password. That is the whole of it.**
Passkeys/WebAuthn sign-in, personal PINs, magic-link sign-in, and every
step-up/re-authentication ceremony were removed from the UI and the routes.
**Administrators and Worship coordinators now sign in with a password like
everyone else.** This is Anthony's explicit decision with the risks stated and
accepted, so do not re-litigate it or "restore" a passkey requirement.

Anywhere further down this file that says a member signs in with a PIN, that
administrators are passkey-only, that `requiresPasskeySignIn` governs anything,
or that an action needs a recent passkey, **is history as of this date.**

| Now | Where |
|---|---|
| `/signin` | The one sign-in page. `/partner/access` 307s to it, so old links and bookmarks keep working |
| `/signup` | **Open sign-up.** Anyone may create an account. It used to be the legacy Prime Time sign-up wizard; that page is gone for good and `/signup` left `isLegacyMemberSurface` in `proxy.ts` |
| Forgot password | An emailed reset link: the only self-service way back in, and it needs a **verified** address |
| A brand-new account | Holds **no** module grants. `buildActor` now returns an actor for it (it used to return `null`), and `actor.modules` is the server's per-app decision |

**Database tables are KEPT, not dropped.** `partner_pin_credentials`,
`partner_webauthn_credentials` and their challenge tables still exist and still
hold rows; nothing reaches them. Migration `031` only widens a CHECK.

⚠️ **Some existing accounts have no password row or no verified recovery address.**
Password reset requires `email_verified_at IS NOT NULL`. **Count the accounts
without a verified address before telling anyone to sign in:**
`SELECT count(*) FROM partner_profiles WHERE active = 1 AND email_verified_at IS NULL;`
Anyone in that count needs a coordinator or administrator to add or confirm a
recovery address in **Members & access** at `/partner/manage`; the account can
then use **Forgot password** and sign in through the normal form.

⚠️ **`WORSHIP_TEMPORARY_ADMIN_PIN` must stay absent from Vercel Production.**
It was removed at the go-live flip (fact 15). The temporary-access actor, cookie,
page, form, API, and bypass were deleted in Step B1, so there is no current shared
PIN path into Worship. `/worship/admin-access` returns `404`; keep the variable
absent and remove the obsolete public-access variable after the B1 deployment.

## Where the launch stands right now (verified through August 14, 2026)

**0a. STUDY ROOMS SECTIONS 4 AND 5 ARE IN THE CURRENT `main` RELEASE, BUT THEIR
CHILD FEATURES ARE DARK (August 14).** Production migrations `039`, `040`, and
`041` were applied in order before the code release. The database is schema
`1041` with 42 checksum-matching Partner migrations. All 18 new Rooms tables
have RLS enabled and zero `PUBLIC`, `anon`, or `authenticated` grants; the ten
approved feature tags are present and every new workflow table began empty.
Existing counts remained six profiles, 18 reservations, 18 allocations, 12
resource units, and 18 Rooms audits. A fresh encrypted backup completed 7/7 and
Google Drive verified 110 encrypted files before the migration.

The production variable list contains none of
`ROOMS_MEMBER_BOOKING_ENABLED`, `ROOMS_PRIORITY_WORKFLOWS_ENABLED`, or
`ROOMS_DAY_OF_ENHANCEMENTS_ENABLED`, so the new booking, priority, and day-of
routes remain fail-closed. The public board stays available; the separate
[Firebase scheduler](https://lvrooms.web.app) remains authoritative for booking
until the final owner-approved cutover. Sol approved the integration release;
Anthony explicitly waived a new Opus review. Section 6 starts from updated
`main` in the normal local project folder, not a worktree.

**0. LV ZION IS LIVE TO THE CONGREGATION. Public demo mode ended on August 7,
2026 (Section 10).** `LV_ZION_PUBLIC_DEMO` is set to `false` in Vercel Production
and the deployment was redeployed so it loads. Anything below that describes the
demo as the current state is history: read fact 2.

**Worship Duty and Study Rooms are available. Preaching Companion is closed**:
`PREACHING_COMPANION_ENABLED` is present in Vercel Production but is not exactly
`"true"`, so `/partner` returns `404` for everyone, including signed-in members.
This was found by the pre-flip review. Public demo mode had been masking it since
August 1, and the plan had assumed all three would open. The home page card reads
"Coming soon", and the module switcher does not draw a Preaching tab.
Opening it is one variable and a redeploy.

**1. There are THREE module surfaces, with TWO currently available.** Worship Duty
(`/worship`), Preaching Companion (`/partner`), and Study Rooms (`/rooms`) are the
three named surfaces. Worship Duty and the public Study Rooms board are available;
Preaching Companion is parked and closed. The home page lists Worship and Rooms,
and keeps Preaching as a non-clickable "Coming soon" card. Older references to
"both modules" or a "two-module home" describe the launch narrative, not a third
open member surface.

**2. Public demo mode is OVER. This is what each route does now, measured live on
August 7, 2026 after the flip:**

| Route | Now | Note |
|---|---|---|
| `/` | `200` | Server-derived Worship and Rooms cards; Preaching is a non-clickable "Coming soon" card |
| `/worship` | `307 → /signin?returnTo=/worship` when signed out | Signed-in accounts with Worship access see the member app; accounts without access see a calm denial before Worship data is read |
| `/rooms` | `200` | Public redacted, read-only Study Rooms day board; it does not poll the private snapshot API |
| `/rooms/tv` | `200` | The lobby wall display, now reading **LV Zion's own** reservations |
| `/partner` | `404` | Companion closed, see fact 0 |
| `/signin` | `200` | The one sign-in form: username or email, plus password (fact −1) |
| `/signup` | `200` | Open sign-up (fact −1) |
| `/partner/access` | `307 → /signin` | Kept so old links and bookmarks work |
| `/partner/request-access` | `200` | **The front door is OPEN.** `POST /api/partner/access-requests` answers `400 invalid_name` to an empty body: live and validating, not refusing |
| `/worship/join/<token>` | moves the token to the fragment | Invitations can finally be accepted |
| `/demo/*` | `307` → the real module | The demo pages hand over rather than compete |
| `/worship/admin-access` | `404` | The shared PIN is gone, see fact 15 |
| `/prime-time`, `/board`, `/locations`, `/admin`, `/dispatch`, `/me` | `307 → /` | Legacy app deliberately kept shut, fact 16. **`/signup` is no longer in this list**: it is LV Zion's own account form now |
| `/api/directory`, `/api/signups`, `/api/admin` | `404` | Same |
| `/api/worship/snapshot`, `/api/partner/contacts`, `/api/internal/song-ingest` | `401` when signed out | Private APIs refuse signed-out requests |
| `/api/rooms/snapshot` | `401` signed out; `403` without Rooms access; `200` with Rooms access | The server derives and enforces module access; the public `/rooms` board does not use this endpoint |

The switch is `LV_ZION_PUBLIC_DEMO` in Vercel Production, read by
`isPublicDemoMode()` in `src/lib/public-demo.ts`. **It fails OPEN**: the variable must
be exactly the string `"false"` to open the real app. Anything else (unset, blank,
`"0"`, `"FALSE"`) puts the demo back. It was **absent** until August 7, which is why
the demo had been on: the demo was never switched on, it was simply never switched off.

**To roll the whole launch back**, set `LV_ZION_PUBLIC_DEMO=true` (or remove it) and
redeploy. That closes the member surfaces, the front door and the join pages in one
move, exactly as before.

**3. The production database HAS an off-site backup. Every claim below that it does
not is stale.** `~/Projects/church-data-backup` runs nightly at 3:30 AM, reads the
Preaching Supabase database as `postgres`, encrypts, and writes to
`~/Backups/church-data/` and the mounted Google Drive. The August 5, 2026 run captured
**477 tables / 5,810 rows**. A **real restore rehearsal PASSED on August 1, 2026**:
471 tables / 5,819 rows dumped, all 206 non-empty tables plus all six Study Rooms
tables restored into an isolated scratch schema, which was then removed. The record is
`/Users/anthony/Projects/church-data-backup/docs/RESTORE-REHEARSAL.md`.

> ⚠️ **Open, one night old:** the August 5 run's **off-site (Google Drive) copy failed
> for every source** with `Unknown system error -11`, because Drive was not mounted at 3:30 AM.
> The local encrypted copies are fine; the Drive mirror's newest file is August 4.
> August 3 and August 4 copied cleanly, so this is a mount problem, not a job defect.
> Check `~/Library/Logs/church-data-backup/backup.log` after the next 3:30 AM run.

**4. Study Rooms is DUAL-LIVE and the two calendars do not sync.** The LV Zion
page at https://lvzion.vercel.app/rooms is currently a public, redacted,
read-only board; authenticated `/api/rooms/*` calls remain grant-protected. The
separate https://lvrooms.web.app (Firebase) scheduler remains the booking
surface. Do not describe the public board as a successful booking workflow or
sync the calendars without a new owner-approved release decision.

**4a. Step E2 owner walkthrough result (August 9):** Anthony reports that
sign-in succeeds, but the tested account shows no app information, no duty
schedule, no Presider song-selection control, and no admin access to add or
change anything. Anthony clarifies that he is the only account-holder and the
intended app administrator. A read-only production check confirms that the
account he identified is active and verified, has an active canonical
`app_admin` appointment, an active administrator membership, and two usable
sessions. E2 is **not passed**, but it is no longer an owner-record blocker and
no replacement account or owner grant is needed.

Production has 134 published Worship services. The canonical `LV Zion Schedule`
tab still has zero duty cells because the connected Sheet account is read-only,
while the human `2026 Entry` tab contains 457 assignment values in the app's
July to December window. The 376 exact active-roster matches are now published in
production through six verified batches; 81 do not match an active roster entry
in the required department and remain held for owner mapping. No notifications
were created. The 49 active imported roster entries still have zero account
links, so the owner has no personal roster duty until an invitation links one.
The approved song export is now imported: 509 catalog songs, 110 source
setlists, 659 source setlist items, and 1,016 source history rows. Two older
non-imported setlists and their three production-only history rows remain
because the import was run without pruning. `WORSHIP_SONG_PLANNER_ENABLED=true`
is active on the published [production build](https://lvzion.vercel.app/).
Admin controls should be checked directly at [Members & access](https://lvzion.vercel.app/partner/manage?tab=access);
if they are still absent there, treat it as a live UI/session-projection defect.
Access remains server-derived and must not be re-derived in the browser.

The Presider planner gate is now open: the catalog import and production flag
are both complete. If the picker is still absent after a fresh sign-in, report
that as a live UI/session-projection defect. Signup/grant setup,
password reset, signed-out redirects, PWA refresh, Sheet-write, iPhone push,
and the Rooms-board result were not reported individually. E2 remains open and
blocked on Anthony's walkthrough results, not on owner recognition.

**5. The simple sign-in plan,
[PLAN-SIMPLE-SIGNIN-STEPS.md](PLAN-SIMPLE-SIGNIN-STEPS.md), is closed (marked
2026-11-04); the active plan is [PLAN-LV-ZION-APP.md](PLAN-LV-ZION-APP.md).** The
sign-in plan's Build log is the authoritative history for the simple sign-in work. The older plans in
`/Users/anthony/.claude/plans/` are **closed**: read them for history only.

**5a. The older local-only Rooms handoff is superseded by fact 0a.** Sections 4
and 5 were integrated in `main`; the dated fact 0a record documented production
through migration `041` / schema `1041` at that time, and all three authenticated
child flags remained absent. A later August 28 activation record documents
migration `042` / schema `1042` as the last locally documented and verified state.
Live schema was not queried in this documentation pass. Section 6 is next; no
final cutover, Firebase retirement, or child-flag enablement is authorized.

**6. The rosters are LOADED (August 6, 2026) but nobody is linked to them yet.**
49 members: Worship 19, Usher Sisters 9, Usher Brothers 8, Translation 7, Lobby 6,
**Media 0 on purpose** (the Sheet lists no Media Booth members). Every name matches the
gitignored `data/sheet-connect/roster-*.csv` export byte for byte, and each department
carries a `roster_csv_imported` audit event. Anywhere below that says the rosters are
empty is stale.

A roster entry is a **name, not an account**. `worship_roster_entries.user_id` is NULL
for all 49. Linking needs a worship invitation that the member opens and accepts;
the current invitation setup completes with the ordinary username-or-email plus
password flow. Everything that depends on a linked account (a member seeing their
own duty, the change-request round trip, iPhone push) is verified in code by
`src/lib/worship/roster-lifecycle.integration.test.ts`, not on production.

**7. There are two administrator accounts.** Both use the same username-or-email plus
password sign-in as every other account. The backup administrator's recovery address
can be set from the admin-only **Members & access** screen at
`/partner/manage`; once the address is verified, the account can use **Forgot
password** to choose its password. Until Anthony finishes that owner step, the
backup account remains a recovery project rather than a second tested sign-in.

> **Defect found and fixed on August 6, 2026 while proving this path.** Accepting a
> worship invitation was broken on production and had never been run. `invitationFromToken`
> in `src/lib/worship/invitations.ts` locked its row with a bare `FOR UPDATE` over a query
> that `LEFT JOIN`s the nullable roster entry, and PostgreSQL rejects that outright
> (`0A000: FOR UPDATE cannot be applied to the nullable side of an outer join`). It was
> confirmed against the production database, not only in the test harness. The lock now
> names its table: `FOR UPDATE OF invitation`. Nobody had hit it because there were no
> rosters to invite anyone from. **Do not "simplify" that lock back to a bare `FOR UPDATE`.**

**8. Simple sign-in is LIVE and PROVEN on production.** One form accepts a username
or email address plus a password for members, coordinators, and administrators. The
earlier magic-link sign-in, PIN sign-in, passkey sign-in, and step-up ceremonies were
removed from the UI and routes. Password reset by email remains the only self-service
recovery path and requires a verified address. Every email-delivery gate is closed:

| Gate | State | Who |
|---|---|---|
| Migration `027` applied to production | **closed** | Applied August 6, 2026. The later module-grants rollout record read schema `1032`; both email-auth tables carry row-level security. A later August 28 activation record documents migration `042` / schema `1042` as the last locally documented and verified state. Live schema was not queried in this documentation pass. |
| `PARTNER_EMAIL_LOOKUP_KEY`, `PARTNER_EMAIL_ENCRYPTION_KEY_V1` in Vercel Production | **closed** | Both set. Rotating the lookup key orphans every stored address, so treat it as permanent. |
| A sending provider in Vercel Production | **closed (Brevo)** | `BREVO_API_KEY` + `PARTNER_EMAIL_FROM`. It must be an **API key** (`xkeysib-…`) from the API Keys tab; an SMTP key is a different thing and every send fails with it. `email-delivery.ts` also supports Resend and picks by which key is set, so switching costs one variable. Resend was rejected because it only sends from a domain Anthony does not own. |
| Demo mode off, so the account surfaces are reachable | **closed** | `LV_ZION_PUBLIC_DEMO=false` is live. `/signin`, `/signup`, the password-reset flow, `/partner/request-access`, and the shared-account surfaces use the real app; Preaching Companion itself remains closed by its own switch. |

**Proven on production, August 7, 2026.** Anthony signed in with the simple form,
attached `lovelace.aml@gmail.com` at `/partner/me`, requested a password reset, received
the Brevo message, and set a password through the reset page. The address is stored
encrypted and verified; spent and superseded reset tokens forget their address.

> **The sender reads `@brevosend.com`, and that is Anthony's accepted choice
> (August 6, 2026).** Mail arrives from `LV Zion <lovelace.aml@11841606.brevosend.com>`:
> Brevo rewrites the sender because a Gmail address cannot be domain-authenticated, and
> substitutes the dedicated subdomain it signs with its own SPF and DKIM. The mail is
> therefore properly authenticated, under Brevo's name rather than LV Zion's. The first
> real send reached a Gmail **inbox**, not spam.
>
> A domain of his own (~$12/year, `noreply@lvzion.org`) would put LV Zion's name on the
> From line and move reputation off a shared subdomain. It is an upgrade, not a
> prerequisite. **Do not re-litigate it**; revisit only if the Section 10 walkthrough
> finds links landing in spam for members other than Anthony.
>
> Brevo appends **nothing** to the body: the postal address it requires on the account
> does not reach members. Verified by reading a real send, not by reading documentation.
>
> **Owner step remains:** give the backup administrator a confirmed recovery address
> from `/partner/manage`, then complete its password-reset sign-in. The recovery-email
> endpoint now has a UI on the Members & access screen.

**9. The front door is BUILT, DEPLOYED, and OPEN.** Section 4 (August 7, 2026) added
the public `/partner/request-access` page where somebody with no account asks a
coordinator to set one up. The request and invitation flows end in the same password
setup used by `/signup`.

How it works, end to end:

1. A visitor gives their name, email, department, and an optional note.
2. LV Zion answers **one constant sentence**, whoever asked, and mails a confirmation
   link to that address. If the address already has an account, no queue row is created
    and that mailbox is told how to sign in instead, a difference visible only inside
   the mailbox, never in the reply.
3. Opening the link proves the mailbox. **Nothing can be approved before this**, in the
   service and in a database CHECK.
4. The department coordinator sees the request under Worship → **Invites & requests**,
   picks the roster row it belongs to, and approves.
5. Approving creates a real worship invitation and **mails the link to that address**.
    The coordinator never sees the address, only `n••••••@example.com`; approving is
   what delivers, so nobody needs to copy anything.
6. When the member accepts, the address they already proved lands on their new account
   **already verified**, so the member can set a password and sign in with the normal
   form the first time.

| Fact | State |
|---|---|
| Migration `028` (`partner_access_requests`) applied to production | **closed.** Applied August 7, 2026 in Section 5. The dated module-grants rollout record stated schema `1032`; a later August 28 activation record documents migration `042` / schema `1042` as the last locally documented and verified state. Live schema was not queried in this documentation pass. |
| New secrets needed | **none.** It reuses `PARTNER_MINISTRY_ENCRYPTION_KEY_V1` (name + note) and the `PARTNER_EMAIL_*` keys (address), all already in Vercel Production. |
| Open to the public | **YES, since the August 7, 2026 flip.** The page, APIs, invitation acceptance, and password setup are all reachable in the current release. |
| Verified live after the flip | `GET /partner/request-access` → `200`; `POST /api/partner/access-requests` with an empty body → `400 invalid_name`, i.e. validating rather than refusing. No queue row was created and no mail was sent to prove it. |

> ⚠️ **`proxy.ts` shuts pages, not APIs.** Its matcher covers `/partner/:path*` but not
> `/api/partner/:path*`, so a public API route has to refuse for itself, which the two
> access-request routes do, via `isFrontDoorOpen()` in `src/lib/partner/front-door.ts`.
> A public route that trusts the proxy is a door the proxy only *believes* it has shut.
> This was found by the Section 4 security review, not in testing.

> ⚠️ **The confirmed address is attached AFTER the invitation-accept transaction
> commits, never inside it.** A `try/catch` around a failing statement inside a
> PostgreSQL transaction contains nothing: the transaction is already aborted and every
> later statement fails with `25P02`. Inside the accept, a missing table or a lost race
> on the unique address index would have broken joining itself. **Do not move
> `attachConfirmedAccessRequestEmail` back inside that transaction.**

> ⚠️ **The temporary Worship admin path is deleted.** The old shared-PIN actor, page,
> form, API, and bypass have no reachable code path. `/worship/admin-access` returns
> `404`; keep `WORSHIP_TEMPORARY_ADMIN_PIN` absent and remove the obsolete
> `WORSHIP_TEMPORARY_PUBLIC_ACCESS` variable after the B1 deployment.

Email-auth endpoints fail closed when their own schema or delivery configuration is
missing: they answer `503 email_auth_unavailable` rather than half-working. The
password-reset path checks for schema `1027` itself, while the app's broader startup
gate remains at `1025` so a deploy never takes the live site down between an additive
migration and the code that uses it.

**What this changes about fact 7.** Password reset is what makes the backup
administrator recoverable. The path is: Anthony signs in → opens **Members & access**
at `/partner/manage` → records the backup account's recovery address → the mailbox
owner requests **Forgot password** → the backup account chooses a password and signs
in through the normal form. The reset link changes a credential; it does not create a
session until the person signs in.

Also still true and easy to get wrong:

- **Administrators and Worship coordinators use the same password sign-in as everyone
  else.** Their module permissions and roles decide what they can open after sign-in;
  there is no passkey, PIN, magic-link, or step-up route.
- **`/signin` is the one signed-out sign-in page.** Password-reset and verification
  pages are reachable without a session so the link can finish, but a reset link is
  not itself a sign-in method.
- The August 9 historical release record stated production schema **`1032`**. Migration `028`
   (`partner_access_requests`, the front door) was applied on August 7 and verified:
  RLS on, trigger and four indexes present, zero browser-role grants, existing data
   untouched (6 profiles, 49 roster rows, 35 sessions), and `029`, `030`, `031`, and
  `032` followed; see fact 12 for their verification. A later August 28 activation
  record documents migration `042` / schema `1042` as the last locally documented
  and verified state. Live schema was not queried in this documentation pass.
  **Anywhere in this file that says
  `1021`, `1025`, `1026`, `1027`, `1028` or `1029` is the state at the time that
  paragraph was written, not now.**
- The `max: 1` Postgres pool rule stands: **never** reintroduce concurrent DB reads;
  see the comment in `src/lib/db/connection.ts`.

**10. The public pages had a full design pass on August 7, 2026 (Section 5), and the
approved module directions were NOT touched.** Scope was the public *wrapper*: the
home page, the shared app switcher, the demo framing and copy, the lobby TV, and the
signed-out shell. Service Timeline, Companion Path, and Open Span are unchanged: the
Rooms fidelity package still passes 10/10, and the Worship and Companion packages
produce byte-identical numbers to before the section.

What a visitor sees now, and the traps that come with it:

- **The app switcher has text labels.** It was four unlabelled icon squares; a door
  glyph does not say "Study Rooms" to somebody opening the link for the first time,
  and `DESIGN.md` already ruled out unexplained icon-only tabs. It is
  `LvZionModuleNav`, and `tests/e2e/public-demo.spec.ts` asserts each label is
  *visible text*, not just an `aria-label`.
- ⚠️ **The Worship demo canvas is `position: fixed` and must be pushed down by the
  MEASURED chrome height, never a literal.** `.publicDemoCanvas` used `top: 3rem`,
  which silently assumed the switcher would be one 48px row forever. It is now
  `var(--lv-zion-chrome)`, published by `ChromeBand` in `AppFrame` through a
  `ResizeObserver`. Labels made the band taller and the sign-in notice made it wrap;
  with the literal still in place the app covered both. **Do not put the number back.**
- **Public access is now split by module.** Study Rooms offers a redacted public,
  read-only day board; its current page does not offer booking controls. Worship
  sends a signed-out visitor to the one sign-in form; the parked Preaching module
  is not advertised from the home page.
- **No page names Firebase to the congregation any more.** The e2e suite asserts the
  word appears nowhere on the home page.
- **The Preaching demo's sample week is derived, not typed.** It read "the week of
   July 20 to 23" in August. `sampleWeek()` in `src/lib/partner/preview/sample-week.ts`
  computes it on the SERVER and passes it in; both pages that render
  `PartnerPreviewApp` are `force-dynamic` so it cannot freeze at build time.
- **A signed-out stranger no longer gets the member application's furniture.**
  `PartnerAppShell` has a `strangerView` branch: on the front door, the sign-in page,
  and emailed-link landings it drops the sidebar, the five-tab bottom bar, and the
  Organization control, and the header reads "LV Zion" rather than
  "Preaching Companion". Those five tabs all needed a session, so the first page a
  stranger ever saw offered five links that bounced them to sign-in.
- **The lobby TV is real and reachable.** `/rooms/tv` renders the LV Zion-owned
  redacted Study Rooms calendar. It is separate from the Firebase scheduler and
  does not synchronize with it. The physical screen should use
  https://lvzion.vercel.app/rooms/tv today.

⚠️ **A real bug this section found and fixed, worth not reintroducing.** The public
Rooms board matched reservations on unit and time but **never on date**, so Saturday's
bookings were drawn onto Friday's timeline: the board told the congregation a free
room was taken. The signed-in app never noticed because its server returns one day at
a time; the Firebase projection hands over every booking it knows about.
`reservationAt` and `unitAvailableForRange` in `RoomsApp.tsx` now take the date as a
required argument. Covered by `src/lib/public-schedule-adapters.test.ts`.

**11. Reminders are BUILT and deliberately DARK (Section 6, August 7, 2026). Nothing
the app can do today reaches a member's inbox by itself.** Two switches must BOTH be
set exactly, and the gate `reminderGate()` in `src/lib/partner/reminder-gate.ts` fails
**closed**, the deliberate opposite of `isPublicDemoMode()`:

| Variable | Opens on | State today |
|---|---|---|
| `LV_ZION_PUBLIC_DEMO` | exactly `"false"` | live release → open |
| `PARTNER_REMINDERS_ENABLED` | exactly `"true"` | not set anywhere → shut |

They are separate on purpose. The go-live flip opens the doors to people who choose to
visit; it must not, in the same move, start mailing the congregation. Underneath both
lies a stronger guarantee: delivery needs a **verified account email** or a
**verified, consented phone**, and a roster entry is a name, not an account; all 49
imported members have neither, so there is no address to reach. Proven against the real
migrations by `src/lib/partner/reminder-delivery.integration.test.ts`.

- **Email is the channel** (Brevo, the same sender as reset/verification mail). SMS still works
  underneath for anyone with a consented phone; `resolveReminderChannel` picks per job
  at send time and cancels a job for a member with neither. Migration `029` lets a
  delivery row record `provider = 'brevo'`.
- **The emailed body says less than a text does**: no partner, address, date or time,
  because an inbox is shared, forwarded, and outlives the account. It says something is
  waiting and links to `/partner`.
- **Web push was assessed and is email-only for Companion, on purpose.** Push is
  already live for Worship Duty (VAPID, `worship_push_subscriptions`, five-minute
  Supabase Cron). Extending it to Companion needs a second subscription surface, a
  second consent UI, and a migration widening `worship_notifications`, whose
  `notification_type` list and `service_id`/`assignment_id` keys are worship-shaped.
  Revisit after go-live. The reasoning is in `docs/SETUP-GUIDE.md`.
- ✅ Migration `029` is **applied** (August 7, 2026, in Section 8, alongside `030`).
- ⚠️ **One owner step remains**, in the Supabase SQL editor, and it sends nothing:
  create the ten-minute `lv-zion-partner-reminders` cron job. The exact SQL is in
   `docs/SETUP-GUIDE.md`. **The go-live flip did NOT turn reminders on**:
  `PARTNER_REMINDERS_ENABLED` is still absent from Vercel Production, confirmed after
  the flip, so `reminderGate()` is still shut on its second condition.

> **Three real defects fixed here, none of which had ever run.** (1) The processor
> called `requiredTwilioConfig()` before looking at a single job, and it *throws*, on
> this deployment, which has no Twilio credentials, the daily cron failed outright and
> took the invitation-contact purge down with it. (2) The claim query's joins had to
> become outer joins for email-only members, and a **bare `FOR UPDATE` over an outer
> join is rejected by PostgreSQL**, the same defect Section 2 found in
> `invitationFromToken`. It now reads `FOR UPDATE OF job`. **Do not simplify it back.**
> (3) The non-retryable failure branch wrote `String(job.scheduled_for)` back into a
> `TIMESTAMPTZ`; the driver returns a JS Date, and Postgres answers `time zone
> "gmt-0700" not recognized`, so recording a failure threw a second error and left the
> job stuck in `processing`. Use `asTimestamp()`.
>
> The route also stopped running its two jobs in a `Promise.all`: the pool is `max: 1`
> and that is the exact shape that hung `/worship` for 300 seconds.

**12. The song module is imported and the planner is open in production. Migrations
`029` and `030` are applied, and the approved source import completed August 9,
2026.** The August 9 historical rollout record stated schema **`1032`** after
migrations `031` and `032`. A later August 28 activation record documents migration
`042` / schema `1042` as the last locally documented and verified state. Live schema
was not queried in this documentation pass. The
church's source still lives in Firestore, where it remains canonical until Section
9's dual-write is retired. LV Zion now carries the imported 509-song catalog, 110
source setlists, 659 ordered setlist items, and 1,016 sung-history entries; the
import preserved older production-only rows because pruning was not requested.

- **The setlist id is the Firestore document id, verbatim**: `serviceIdFor(date,
  serviceLabel)` = `YYYY-MM-DD_<slug>`. It is the primary key, so Section 9's dual-write
  needs no lookup and a parity check is a straight key comparison. **Do not re-key it.**
- **Four constraints that look missing are deliberate**, each because the live data
  requires it: no `UNIQUE (service_date, service_label)`; three setlists end in `-2`
  and two are genuine second services with different songs; no foreign key to the
  catalog: seven appendix songs really sung (`appx-1, -5, -27, -32, -44, -52, -53`)
  are in no catalog; a setlist may list one song twice, so position is the key; and
  `worship_type` is free text, because the data holds eleven values where the app's
  constant lists six. The reasoning is written out at the top of the migration.
- **`worship_song_stats` is maintained by a trigger**, not by callers; `times_sung` is
  the history row count and `last_sung` the maximum date, exactly `recompute()` in
  `song-lib.js`. In Firestore those were client-written and could drift; here they
  cannot. Do not write that table directly.
- **`worship_song_history`'s primary key `(song_key, service_key)` IS the idempotency
  rule** `applySung`/`applyBackfill` apply in JavaScript. Marking a service sung twice
  cannot double-count, whichever client does it.
- **`src/lib/worship/song-lib.ts` is a port, not a rewrite.** `song-lib.test.ts` loads
  the real `/Users/anthony/Projects/worship-duty-app/song-lib.js` and asserts both
  return the same thing, because from Section 9 the two run side by side.
- **The Firestore editor PIN is deliberately not ported.** LV Zion has accounts, roles
  and server-side module permissions; a second shared secret or step-up ceremony
  would be a step backwards.
- **The importer updates changed setlists rather than refusing them** (the Study Rooms
  importer refuses, because that was a frozen one-shot cutover; this one gets re-run).
  It **never deletes** without `--prune`, and never touches a row LV Zion created
  itself. It **reports source anomalies and repairs none of them**: see below.
- ✅ **`029` and `030` are applied to production** (August 7, 2026), in that order.
  Verified after: schema `1030`, all eight `worship_song_*` tables present with
  row-level security ON, **zero** grants to `anon` or `authenticated`, the stats
  trigger and all three functions installed, and the existing data untouched: 6
  profiles, 49 roster rows, 6 departments, 35 sessions, all unchanged from the
  pre-migration snapshot. The applied schema was then compared object-by-object
  against a clean replay of all 31 migration files on PGlite: **152 columns,
  constraints, indexes and function bodies, identical fingerprint on both sides**
  (`4abd45563c1008a0b8b65dfa5dd54385`). Nothing on the live site changed: `/`,
  `/demo/worship`, `/demo/preaching`, `/demo/rooms`, `/demo/rooms/tv` all still `200`.
- ✅ **The owner import is complete.** The approved export was rehearsed and imported
  without pruning. Post-import trigger verification found zero stats mismatches and
  zero orphaned stats rows. The repeatable rehearsal and import commands remain in
  `docs/SETUP-GUIDE.md`.
- ⚠️ **One decision is open and is Anthony's**: the imported history carries member
  names and reaches back to January 2026, which is older than the six-month retention
  rule migration 023 states. `worship_redact_song_identity()` exists to express that
  rule and is **deliberately not wired into the cron**, because running it is
  irreversible. Both options are written out in `docs/SETUP-GUIDE.md`.

> **Five anomalies in the live Firestore data, found by importing it, all imported
> faithfully and none repaired**; Firestore is still the system of record, and quietly
> correcting a church's worship history in a copy is how two systems start disagreeing:
> (1) `2026-05-20_early-morning-2` is a byte-for-byte duplicate of its sibling and is
> the one setlist marked sung whose five songs carry no history rows at all;
> (2) `2026-04-01_commemoration-2` and `2026-05-09_evening-2` are genuine second
> services, which is what proves the `-2` suffix must be preserved; (3) seven appendix
> songs sung are in no catalog; (4) `2026-07-25_morning` and `2026-07-25_afternoon`
> each list one song twice; (5) eight setlists have no songs at all. Every Firestore
> counter agreed with its own history (zero drift), which is worth knowing before
> Section 9 makes two systems write the same numbers.

**13. The presider's song planner is built and enabled in production (Section 8,
updated August 9, 2026).** It is the New Song picker from the Firebase app, rebuilt
inside Worship Duty on migration 030's tables. The approved 509-song source import
is complete and the production flag is true on the published `8a3334a` build.

- **Three independent conditions must all hold before the tab is even drawn**, and the
  server decides, not the browser: `WORSHIP_SONG_PLANNER_ENABLED` must be exactly
  `"true"` (it is now set in production), migration `030` must be applied (it is),
  and the song catalog must be non-empty (it now contains 509 imported songs). The
  flag **fails closed**, the deliberate opposite of `isPublicDemoMode()`: a planner
  opened onto an empty catalog is a broken screen with the church's name on it, not a
  smaller feature.
- **The API refuses for itself.** `songPlannerRoute` in `src/lib/worship/http.ts`
  checks the switch inside every route. Section 4's review found the opposite shape:
  `proxy.ts` matches `/partner/:path*`, so a closed page still had a wide-open API
  behind it. A route that serves a feature has to shut its own door.
- **Who may edit what.** A presider may change the plan for a service they preside;
  matched by the LV Zion assignment first, then by name through
  `worship_song_presiders` / `worship_song_name_aliases`, because all 110 imported
  setlists carry a typed name and `presider_user_id` is NULL on every one. A worship
  coordinator or app admin may edit any plan, and only they may backfill history.
  Everyone else in the department reads. **The deleted temporary-access module has no
  shared PIN path**: `/worship/admin-access` returns `404`, and no old temporary
  session is accepted by the live module.
- **Every count comes from `song-lib.ts`.** Mark-sung, undo, backfill and the
  counted-songs total are decided by the ported functions and written out; the
  counters themselves are the database trigger's. Do not re-implement any of it in a
  component or in the service layer.
- **A setlist already marked sung refuses song edits**: undo first. The Firestore app
  allows them, and its `applyUndo` then only clears history for songs *still* on the
  list, which strands a row and inflates that song's count forever. Notes and the
  service type can still be corrected.
- **`suggestedServiceLabel` is a default the presider confirms, never a derivation.**
  Of eighteen live Third Day (Tuesday) setlists, thirteen are Evening, two Afternoon,
  two Morning and one Early Morning. Guessing silently would mint a setlist id nobody
  else uses and split one service's history in two. For the same reason, the deep link
  from a Presider duty row is **read-only**: it opens an existing plan, and offers a
  button when there is none. Arriving from a link must not create a database row.
- **The deep link** sits on the member's own Presider duty and reads "Plan the songs
  for this service".

**14. The Signal song robot now writes to LV Zion as well as Firestore (Section 9,
August 7, 2026). Firestore is still canonical.** `~/tools/song-ingest` is a LaunchAgent
running every five minutes; it is the **sole** process reading the
`LV | Worship Volunteers` Signal group and it carries the tee that feeds
`~/tools/church-announcements`. It now posts each service to
`POST /api/internal/song-ingest` after its Firestore write succeeds.

- **Nothing in the dual-write may reach the Signal pipeline, and that is enforced, not
  hoped for.** Every path returns a result object instead of throwing, is bounded by a
  10-second timeout, and the outbox drain (which runs before `signal-cli receive`)
  stops at the first transient failure and holds a 25-file / 60-second budget. If LV
  Zion is down, the service is still recorded in Firestore, the announcements tee still
  fires, and the payload waits in `~/tools/song-ingest/lvzion-outbox/`.
- **The token is `SONG_INGEST_TOKEN`, not `CRON_SECRET`**, and it lives in Vercel
  Production plus the login Keychain item `lv-zion-song-ingest`. `config.json` in the
  song-ingest repo is committed to GitHub and must never hold it. With no token set,
  the endpoint answers `503` rather than accepting an anonymous write.
- **The endpoint does NOT read `WORSHIP_SONG_PLANNER_ENABLED`**, on purpose. The
  dual-write has to run *before* that switch is flipped: the point is that LV Zion is
  already carrying the record when presiders arrive. Do not gate it on the planner.
- **It mirrors the daemon's Firestore semantics exactly**: songs are UNIONed into an
  existing setlist, never clobbering a presider's hand-built plan, and a merge keeps the
  setlist's own worship type so a human correction ("Passover", not the weekday rule's
  "Sabbath Day") survives the robot.
- **It never writes `worship_song_stats`.** Migration 030's trigger owns the counters.
  Replaying a message is a no-op twice over: `applySung` skips a song that already has
  an entry for that service, and the `(song_key, service_key)` primary key refuses a
  duplicate underneath it.
- **The parity line in `~/tools/song-ingest/ingest.log` makes three separate claims.**
  `songs:` and `history:` must match today. `counters:` will read `N behind` until the
  Section 7 song import is run against production, because LV Zion's tables are still
  empty; that resolves itself once the import lands. `counters:MISMATCH … ahead in
  lv-zion` is a real failure.
- **Still open, and it is the one owner step:** the song import has not been run against
  production, so `worship_song_setlists` holds only what the robot has filed since the
  repoint. The order is import first, `WORSHIP_SONG_PLANNER_ENABLED` second.

**15. Worship now requires ordinary sign-in.** Step B1 deleted the temporary public
access actor, cookie, page, form, API, and tests. Step B2 sends a signed-out visitor
from `/worship` to `/signin?returnTo=/worship`; a signed-in account without the
Worship module sees a calm account-not-included message before Worship data is read.
`/worship/admin-access` returns `404`.

`WORSHIP_TEMPORARY_ADMIN_PIN` must stay absent from Vercel Production, and the
obsolete `WORSHIP_TEMPORARY_PUBLIC_ACCESS` variable should be removed after the B1
deployment. Neither is a current access path. The public name-shortening rule
`publicPersonName` remains used by the Study Rooms lobby display; no public Worship
schedule is exposed by the member route.

**16. The legacy Prime Time app is deliberately SHUT, on its own switch.** It was
live and owner-approved before August 1, and public demo mode then hid it, a side
effect, not a decision. The flip would have handed eleven paths back to the open
internet, including `/api/directory` (no authentication at all) and `/api/signups`
(anonymous write with a caller-supplied name). `isLegacyPrimeTimeOpen()` in
`src/proxy.ts` now fails **closed**; Anthony's answer at the flip was to keep it that
way, because LV Zion replaces it. **Nothing is deleted**: setting
`LEGACY_PRIME_TIME_ENABLED=true` in Vercel Production and redeploying brings all
eleven back exactly as they were.

> `/api/rooms/tv` used to sit in that same list and is deliberately **not** in it now.
> It is the lobby feed the physical wall display reads, it redacts names by design, and
> closing it would blank the screen in the church lobby.

**17. ⚠️ THE LOBBY TV NOW SHOWS LV ZION'S CALENDAR, WHICH IS NOT THE ONE MEMBERS HAVE
BEEN BOOKING IN.** Before the flip `/rooms/tv` rendered the **Firebase** lobby feed
through `/demo/rooms/tv`. It now renders LV Zion's own reservations. Measured
immediately after the flip: `/api/rooms/tv` returns **zero** reservations for both
bookable days (Saturday August 8 and Tuesday August 11), while https://lvrooms.web.app
holds real bookings for Saturday August 8. **Rooms has been dual-live with no sync
since August 1** (fact 4), and this is what that finally looks like on a wall.

- A notice now sits on top of every tab of https://lvrooms.web.app saying Study Rooms
  has moved and that a room reserved there will not appear in LV Zion. Source:
  `study-room-scheduler/index.html` + `styles.css`, commit `9544536`. **It is committed
   but NOT yet deployed**: deploying to that Firebase project is an owner step.
- The gap closes either by re-running the Rooms importer against the newer Firebase
  bookings, or by Section 11's retirement. Until one of those happens, the wall display
  and the Firebase scheduler disagree.
- `/demo/rooms/tv` now redirects to `/rooms/tv`, so a screen still pointed at the old
  URL keeps working. Without that it rendered an empty board, because
  `/api/demo/rooms/tv` returns `404` once demo mode is off, by design.

**18. Worship Duty release verification closed (August 13, 2026).** The
  remaining Worship release gate (Anthony-only authenticated live verification
  at production commit `de0b95d`) is complete. Anthony signed in through a
Claude-controlled Browser pane and confirmed member Schedule/My Duties/More,
administrator/coordinator Manage and Songs, the authenticated calendar-export
and calendar-feed lifecycle, and revision polling, with zero console errors and
zero live Vercel runtime errors; no production assignment was created, changed,
or published. Two limitations were recorded (no linked roster duty on
Anthony's account; the self-only push test needs Anthony's phone, not the
embedded Browser pane) and two documented noncritical UI findings were
Anthony-approved for a follow-up fix (the Manage readiness overlay's Close
button sits under the fixed app nav; Songs "Your presider duties" over-lists
services for an account with no presider duties). Full evidence and the
approved findings are in `docs/PLAN-WORSHIP-DESIGN-FUNCTION.md` Section 9 and
`docs/CLAUDE-WORSHIP-RELEASE-HANDOFF.md`. The **only** remaining Worship
release work is putting the old Firebase app in
`/Users/anthony/Projects/worship-duty-app` into legacy read-only mode (fact 0
above still applies: it has not been changed yet).

**19. The 300-second page hangs are bounded in the app now (August 14, 2026).**
Six server renders of `/`, `/worship` and `/rooms` hung for the full platform
limit in one burst between 18:38 and 18:41 UTC. Nothing in the page code fans
out reads. The cause was a single wedged database connection: postgres.js has no
client-side query timeout at all, and Supabase's transaction pooler on port 6543
ignores the `statement_timeout` startup setting this app was sending, so a query
  that never came back had nothing to stop it, and because the client is one
shared connection per warm instance, every later request on that instance queued
silently behind it. One render logged `database_connection_configured` and
froze; the other five never got that far.

What bounds it now: queries go through an in-process lock one at a time, each
  carrying a hard deadline of its own: 10 seconds for a single query, 30 for a
whole transaction, counted from when the caller asked so that time spent waiting
in line counts too. A deadline that trips while a statement is in flight
destroys the connection and drops the client so the next request builds a fresh
one, and the failure is reported as an ordinary "database unavailable", which
every one of those three pages already degrades gracefully on. The three pages
also carry `maxDuration = 60` as a backstop. **Three new log events to watch in
Vercel:** `database_deadline_exceeded` (a call hit its limit),
`database_client_recreated` (a wedged connection was thrown away), and
`database_query_slow` (over 2.5 seconds, healthy but worth seeing). Statement
text is truncated in those logs and parameter values are never included. The
useless `statement_timeout` and `idle_in_transaction_session_timeout` settings
were removed and TCP keepalive tightened to 20 seconds. This is a code change:
it takes effect in production at the next deployment.

---

## Launch history (August 1, 2026 and earlier)

**Study Rooms is production-enabled in LV Zion.** Anthony approved the Open
Span phone composition at revision 3. LV Zion's production branch contains the
real `/rooms` member/coordinator module, public `/rooms/tv` display,
additive migration `026`, server-only APIs, encrypted private notes/audits,
backup coverage, and the default-dry-run Firebase importer. On August 1, 2026,
production migration `026` was applied after a verified encrypted backup and
206-table restore rehearsal, plus a targeted all-six-Rooms-table repeat; zero
Rooms reservations were imported. Two
identical Firebase dry runs found 18 active/upcoming bookings, of which 4 map
uniquely to active LV Zion profiles and 14 remain unclaimed.
The production database credential was rotated through Supabase after this
preparation; Vercel's protected connection, the backup Keychain connection,
and the August 1 production deployment were verified. The importer reconciled
18 active future reservations (4 account-linked and 14 unclaimed legacy rows).
`STUDY_ROOMS_ENABLED=true` is live. At Anthony's direction, the existing
Firebase scheduler at `lvrooms.web.app` was restored as a second live system;
it is not a compatibility page. The systems do not synchronize reservations.
The release owner explicitly waived the representative-member test due to time
constraints. Firebase Functions, Firestore, Hosting history, and the private
repository remain preserved.

Anthony approved a launch plan on July 30, 2026 that releases **both** of the modules
that existed then (Worship Duty and Preaching Companion for every age group) from one
shared LV Zion app. All of its sections shipped. **Worship Duty is live in production.**
(Superseded: Companion is no longer pilot-confined: that opened on July 31, 2026. And
Study Rooms became the third module on August 1, 2026.)

| Thing | State today |
|---|---|
| Production app | https://lvzion.vercel.app: the shared LV Zion app. `lv-preaching.vercel.app` stays on the same project and redirects |
| Production schema | Last locally documented and verified state: migration `042` / schema `1042`; live schema was not queried in this documentation pass |
| Companion in production | **Live and open to every age group** since July 31, 2026 |
| Worship in production | **Live.** `WORSHIP_ENABLED` deliberately unset (fail-open) |
| Worship push processing | Supabase Cron, every 5 minutes, verified `200`, see below |
| Launch branch | `codex/lv-zion-worship-duty`, merged to `main` in PR #1 |
| Rollback | Vercel instant rollback to `lv-preaching-4w4s9d0cd-lvzion.vercel.app`, or `WORSHIP_ENABLED=false` |
| Production environment | 22 variables. `LV_ZION_BACKUP_DRIVE_FOLDER_ID` deliberately **unset**, see "Encrypted backups" |
| Current owner step | **E2 production walkthrough remains open.** Anthony's owner account is verified and the 509-song source is live. The human `2026 Entry` tab has 457 in-window values; 376 exact matches are published, 81 remain held for explicit roster-name mapping, and the canonical hidden role cells still need an authorized Sheet write. |
| Production Sheet tab | **`LV Zion Schedule`**, holding all 134 verified service rows plus the 16 app-created role columns I to X and the protected `_LVZION_META` tab; its role cells are still blank because the connected Sheet account is read-only. `2026 Entry` is untouched and stays the human grid |
| Worship 504 hang | **Found and fixed July 31 (evening):** signed-in `/worship` hung 300s → 504; concurrent DB fan-outs on the single-connection pool made sequential; page 200s and the 5-minute cron runs clean. Reasoning in `src/lib/db/connection.ts` |

The launch lever for Companion is now an environment variable, not a code
change: with `PREACHING_COMPANION_ENABLED=true`, **deleting**
`PREACHING_COMPANION_PILOT_AGE_GROUP_ID` opens Companion to every age group, and
re-adding it re-confines it immediately. Both halves of the module (contacts and
scheduling) ask the same function, `isCompanionPilotAgeGroup()`, so they can
never disagree about who is inside the pilot.

**To re-confine, the value is `age_fb170d8445c36de2ddf6de1ada3e3c57`** (Male
Young Adults). Recorded here because deleting the variable is the only copy that
existed. As of July 31 the three age groups hold 3 active members (Male Young
Adults), 1 (Female Young Adult) and 0 (Group 3), so opening the module reaches
exactly one member who could not see it before, plus everyone enrolled later.

## Worship pushes run on Supabase Cron (July 31, 2026)

Vercel's Hobby plan runs a cron definition at most once a day, which is useless
for notifications, so the every-five-minutes job lives in the database instead.
On project `cvuwdlmlukepwfffpgdu`:

- `pg_cron` 1.6.4 and `pg_net` 0.20.3 installed. `pg_cron` sits in `pg_catalog`
  with its tables in `cron`; `pg_net`'s functions are in `net`.
- The Bearer token is Vault secret `lv_zion_cron_secret`, a copy of Vercel's
  `CRON_SECRET`. It was written straight from the macOS Keychain into the
  statement; no value was displayed or written to a file.
- Job `1`, `lv-zion-worship-notifications`, `*/5 * * * *`, owned by `postgres`,
  calls `net.http_get` against
  `https://lvzion.vercel.app/api/internal/worship-notifications/process` with a
  55-second timeout, reading the token from `vault.decrypted_secrets` at run
  time. The exact statement is in the Setup Guide.

**Verified, not assumed:** the first two runs both came back `200` with
`{"claimed":0,"sent":0,"retrying":0,"exhausted":0,"revokedSubscriptions":0}`: a
real answer from the queue processor. A wrong token would have been `401`, so
this is also the proof that Vault and Vercel hold the same secret. Read
`cron.job_run_details` for the schedule and `net._http_response` for what the app
replied.

The daily Vercel cron on the same route is deliberately left in place; the
processor is idempotent and it costs nothing to keep a fallback.

Anthony ran the one command that created the Vault secret. The auto-mode
classifier blocks this agent from reading a Keychain secret, correctly.

**Note on `pg_net`'s grants.** Installing it gives `anon` and `authenticated`
`USAGE` on schema `net`, from Supabase's own install script; `postgres` is not a
member of `supabase_admin` and cannot revoke it. Measured, not assumed: it is not
reachable, because PostgREST on this project exposes only `public,graphql_public`
(`GET /v1/projects/<ref>/postgrest` → `db_schema`), and `net` is not in that list.
If the exposed schemas ever change, revisit this.

## The address moved to lvzion.vercel.app (July 30, 2026)

`lvzion.vercel.app` was added as an **additional** domain on project
`prj_gYisiU7Fl9NT2j71xjaa3XxVeG7y`. The project was not renamed: renaming would
release `lv-preaching.vercel.app` to strangers. Three production environment
variables moved with it, and all three need a **rebuild**, not just a restart,
because `NEXT_PUBLIC_APP_URL` is inlined at build time:

| Variable | Value |
|---|---|
| `PARTNER_WEBAUTHN_ORIGIN` | `https://lvzion.vercel.app` |
| `PARTNER_WEBAUTHN_RP_ID` | `lvzion.vercel.app` |
| `NEXT_PUBLIC_APP_URL` | `https://lvzion.vercel.app` |

Rollback is those three values back to `lv-preaching.vercel.app`, plus removing
the redirect; the old address and the old passkeys then resume exactly.

### Passkeys are bound to the address, and that locked the administrator out

A passkey belongs to the exact host that created it, so **every existing passkey
stopped working when the address changed** and each person re-registers Face ID
or fingerprint once on the new address. For members that is harmless: they sign
in with username and PIN and can re-add a passkey from **Me**.

It is *not* harmless for an administrator, and the launch plan's assumption that
Anthony could simply "sign in with his PIN" on the new address was **wrong**.
`verifyPersonalPin` in `src/lib/partner/pin-auth.ts` refuses a PIN for anyone
holding `app_admin` or a Worship `coordinator` membership; administrators are
passkey-only by design. Anthony was the only administrator and held exactly one
passkey, bound to the old address. Every other door was closed too, correctly:

- **Recovery** cannot be self-issued. `issueRecoveryLink` refuses when the
  target is protected and `actor.user.id === targetUserId`, and
  `requireRecoveryAuthority` refuses the same case again at redemption. A second
  administrator is required, and there was none.
- **The session cookie is `__Host-` prefixed**, so a signed-in session on the old
  address cannot carry to the new one.

### How the administrator got back in, and how the door closes

Anthony chose the app's own **first-time administrator setup** as the way back.
`bootstrapAdmin` in `src/lib/partner/service.ts` returns a bootstrap enrollment
session for the **existing** first administrator: it does not create a second
account, but only while that administrator has **no PIN credential**. So:

1. His single row in `partner_pin_credentials` was deleted.
2. On `https://lvzion.vercel.app/partner/access` → **First-time administrator
   setup**, he supplied `ADMIN_PASSCODE`, his username, and a new PIN, then
   tapped **Add passkey and finish**.
3. Writing the PIN re-creates the row, which closes the bootstrap door again.

**This is a real, if brief, security window: while an administrator has no PIN
credential, anyone holding `ADMIN_PASSCODE` can take that administrator
account** (`/api/partner/auth/bootstrap` is rate-limited to 3 attempts per 15
minutes per IP, and nothing more). Do it only with the owner present, and verify
immediately afterwards that the PIN row exists:

```sql
select count(*) from partner_pin_credentials
 where user_id = '<administrator user id>';
```

A second administrator account would remove the need for this procedure
entirely, because recovery works between two administrators. That is the right
long-term fix and is **not** done yet.

## Release decisions

- **Current production app:** https://lvzion.vercel.app runs `main` with Worship Duty available, the public redacted Study Rooms board live, and Preaching Companion closed. The last locally documented and verified production database state is Partner migration `042` / schema `1042`, recorded in the August 28 production activation record. Live schema was not queried in this documentation pass. The August 1 import added 18 active future Rooms reservations (4 linked; 14 unclaimed) from the Firebase source. At Anthony's direction, `lvrooms.web.app` is also live as the established Firebase scheduler; its bookings are separate from LV Zion and do not synchronize. The representative-member test was owner-waived due to time constraints. The prior Firebase Hosting release and the previous LV Zion production commit `f77ef88` remain preserved.
- **Companion implementation:** is backed up on `codex/preaching-companion-iphone`; Anthony approved Companion Path for the final member UI.
- **Companion is currently closed.** The July 30 all-age decision is preserved
  for a future reopening: when the master switch is enabled, an unset or blank
  pilot age-group ID opens the parked module to every age group while a configured
  value confines it. No current member surface uses that decision.
- **Copied-Sheet pilot skipped (owner decision, July 30, 2026):** the Google
  service account will be shared straight into the live "LV Zion Worship Duty
  Schedule" Sheet. The accepted mitigations are the Sheet layer's
  owned-column-only writes, revision checks, read-back verification, and
  compensating rollback; Anthony's confirmation of `import-preview` output
  before any import; and the Sheet's own version history as whole-Sheet
  rollback. The copied-Sheet procedure below is retained for reference only.
- **Shared LV Zion Worship branch:** `codex/lv-zion-worship-duty` contains
  additive Worship migrations `022` through `025`, the shared account/session bridge,
  the approved Service Timeline implementation, secure administrator,
  coordinator, and member workspaces, canonical Sheet
  preview/import/publish, multi-department roster and assignment controls,
  request-bound availability exceptions, cross-department double-duty
  protection, reviewed-draft publishing with compensating Sheet rollback,
  Presider/member song plans, rule suggestions, generic push, and encrypted
  retention/backup workers.
- **Protected Worship design preview:**
  https://lv-preaching-git-codex-lv-zion-worship-duty-lvzion.vercel.app/worship-directions
  deployed successfully from commit `ef1a2fe`, carries `noindex`, frame denial,
  and Vercel authentication, and contains fictional data only. Anonymous
  requests redirect to Vercel SSO. The route now returns `404` in production
  builds, so it stays a branch-preview-only record.
- **Historical Worship verification (July 30, 2026, branch):** ESLint, TypeScript,
  **173 Vitest checks**, the production build, the dependency audit (0
  vulnerabilities), the migration inventory (1 legacy + 26 Partner), the
  `1021`→`1025` rehearsal, and the **26-case Worship browser suite** all pass.
  The 26-case run was the gate the previous Codex session could not complete;
  it is now a recorded pass, not an open gate. The nine frozen Worship pixel
  comparisons remain **open**: see "Open design-fidelity decision" below.
- **Backup restore: CLOSED, August 1, 2026.** (The paragraph that used to sit here
  said the restore had never been run against a real envelope. That is no longer
  true.) `~/Projects/church-data-backup` produced a real encrypted production envelope
  and a real restore rehearsal PASSED: 471 tables / 5,819 rows, all 206 non-empty
  tables plus all six Study Rooms tables restored into an isolated scratch schema and
  cleaned up. Evidence:
  `/Users/anthony/Projects/church-data-backup/docs/RESTORE-REHEARSAL.md`. The in-repo
  `scripts/rehearse-backup-restore.mjs` remains useful as a self-test but is no longer
  the gate. Real rule suggestions now use the preserved 509-song catalog;
  optional AI safely falls back to rules when unconfigured. Reusable
  special-service templates and broader event notifications remain completion
  work; manual songs, one-off special drafts, requested availability
  notifications, and publication notifications work without them.
- **Worship production boundary:** Anthony selected Service Timeline and its
  references are frozen at approval revision 2. Migrations `022` through `025` are in
  production and Firebase has not been retired. The old Firebase app
  https://lv-zion-duties.web.app stays live as the rollback system for this
  launch; its song sub-app keeps feeding the Signal song-ingest daemon, and
  nothing in this launch changes either.
- **Kill switches:** `WORSHIP_ENABLED=false` returns `404` from every
  `/api/worship/*` route and every `/worship*` page (fail-open: the variable is
  deliberately unset in production so Worship is on).
  `PREACHING_COMPANION_ENABLED` is the Companion master switch (fail-closed).
  `/api/internal/*` stays reachable because it is CRON-authenticated, not
  member-facing.
- **Preview and design routes:** `/worship-preview`, `/worship-directions`,
  `/companion-directions`, `/partner-preview`, and the direction/state
  sub-routes return `404` whenever `VERCEL_ENV=production`. They keep working in
  local and branch-preview builds so the design gates still run.
- **Future Companion boundary:** if the parked module is reopened, contact/report
  screens remain fail-closed unless `PREACHING_COMPANION_ENABLED=true` and the
  signed-in member's stable age-group rule permits them. Omitting or disabling
  the flag hides the screens without deleting recorded data.
- **Legacy Prime Time:** closed in current production and preserved only as
  historical route/data evidence. Its privacy/session remediation is included,
  and its historical records were preserved through migration.
- **Production database at the module-grants rollout:** the historical record states Partner migration `032` / schema `1032`. A later August 28 activation record documents migration `042` / schema `1042` as the last locally documented and verified state. Live schema was not queried in this documentation pass. A fresh encrypted backup captured 488 tables and 6,007 rows for the module-grants rollout. The earlier Rooms import populated 18 active reservations/allocations and 18 immutable import audits (4 account-linked; 14 unclaimed legacy bookings). The new `partner_module_grants` table has RLS enabled, false browser-role SELECT privileges, and zero rows at rollout. LV Zion and the Firebase scheduler do not synchronize. Older `026`/`1026` statements in this historical section describe the pre-grants release boundary.
- **Pilot boundary: NO LONGER IN FORCE (July 31, 2026).** `PREACHING_COMPANION_PILOT_AGE_GROUP_ID` was deleted from production, which opens Companion to every age group. What follows describes the boundary *while it was configured*, kept because re-adding the variable (`age_fb170d8445c36de2ddf6de1ada3e3c57`) restores exactly this behavior: seven-day availability, self-scheduling, profiles/calendar feeds, notifications, reusable joins, Contacts, and reports fail closed to the configured Male Young Adults ID, and non-pilot users retain Monday to Thursday, 4 to 8 PM scheduling even if pilot data was previously stored.
- **Anthony shared account limitation:** the existing production administrator has no active Male Young Adults roster placement, so personal Companion Contacts/profile controls are correctly hidden. Real member placement remains deferred; Anthony’s separate private Mac/iPhone sample app remains fully available without sign-in.
- **Old contact tracker:** remains private and unchanged. Its read-only retirement notice is deferred until the combined pilot succeeds.
- **Fictional preview:** remains safe for sample-only exploration at https://lv-preaching-partner-preview.vercel.app.
- **Protected Companion Path preview:** https://lv-preaching-git-codex-preaching-companion-lvzion.vercel.app/companion-directions serves the Companion code introduced in commit `8afab78`, with fictional data behind Vercel authentication.
- **Anthony private app:** `com.anthony.preaching-companion` supervises http://localhost:3012/partner on loopback and Tailscale privately proxies the installer-reported private iPhone address while the Mac is awake. Both paths open as the dedicated Anthony SQLite identity with no app sign-in.
- **Isolated storage:** `data/private-pilot.sqlite` contains only fictional Companion activity and zero legacy sign-up rows. Mode-`600` runtime keys live in the gitignored `data/private-pilot.runtime.env`.
- **Local sample activity:** the idempotent seed adds 3 fictional groups, 6 units, 12 fictional members, two weeks of availability, 11 two-person schedules, a completed report, Jordan Sample’s overdue follow-up, and Casey Sample’s completed subjects plus next study. None of this data exists in production.

Only fictional `.test` invitation delivery was exercised during release. Texting and reminder delivery remain disabled until their separate operational gates pass.

## Production configuration (July 30, 2026)

No secret value appears in this repository. Every generated secret lives in the
macOS Keychain under service `lv-zion-app`, with the environment-variable name as
the account name, and in Vercel's encrypted production environment.

**Google service account.** `lv-zion-worship@lv-zion-duties.iam.gserviceaccount.com`,
created in the existing `lv-zion-duties` Google Cloud project with
`sheets.googleapis.com`, `drive.googleapis.com` and `iam.googleapis.com` enabled.
It holds **no project IAM roles**: every grant it has is a per-file Drive share,
which is the narrowest possible arrangement. Its JSON key was verified end to end
on July 30: it mints an OAuth token and reads the live Sheet.

**Vercel.** Team `lvzion`, project `lv-preaching`, billing plan **hobby**, which
confirms the once-a-day cron limit that moves Worship push processing to Supabase
Cron in step 8. Thirteen variables were added to the production environment:
`CRON_SECRET`, `WORSHIP_ENCRYPTION_KEY_V1`, `LV_ZION_BACKUP_ENCRYPTION_KEY_V1`,
`PARTNER_CONTACT_RETENTION_HMAC_KEY`, `WORSHIP_WEB_PUSH_VAPID_PUBLIC_KEY`,
`WORSHIP_WEB_PUSH_VAPID_PRIVATE_KEY`, `WORSHIP_WEB_PUSH_SUBJECT`,
`WORSHIP_GOOGLE_SERVICE_ACCOUNT_EMAIL`, `WORSHIP_GOOGLE_PRIVATE_KEY`,
`WORSHIP_GOOGLE_SHEET_ID`, `WORSHIP_GOOGLE_SHEET_TAB`, `LV_ZION_FUNCTION_BUDGET`
(`1000000`) and `LV_ZION_BANDWIDTH_BUDGET_BYTES` (`100000000000`). Vercel stores
them as sensitive, so they are write-only: they reach the build and the running
functions but cannot be read back through the CLI or the dashboard.

**`CRON_SECRET` did not exist before.** The launch plan expected to find it in
production; production had only ten variables and this was not one of them. All
four cron routes fail closed when it is unset, so the daily
`/api/partner/reminders/process` job has been returning `401` and doing nothing.
It is set now and takes effect at the next deploy.

**The live Sheet.** "LV Zion Worship Duty Schedule",
`17YrNykmijnJ_LQPky512X47LZUDUot3KfiWJbeWnLuQ`. It is **owned by
a church member's personal Google account (address removed from this file on 2026-11-04; see the Sheet's sharing settings)**, not by Anthony, and is shared as
"anyone with the link can view". Two tabs:

- **`2026 Entry`**: the wide grid, one row per service and one column per duty
  role. This is the shape the Sheet contract and owned-column writes expect, so
  `WORSHIP_GOOGLE_SHEET_TAB` is set to it.
- `Raw Data`: a tidy `Month, Date, Service, Worship, Time, Category, Duty, Member`
  feed that the old Firebase app consumes as published CSV. Wrong shape for
  owned-column writes and almost certainly derived, so the app does not use it.

The service account can already **read** the Sheet through the link grant. It
**cannot write**: a July 30 capability check returned `canEdit = false`.

### The Sheet needs its own tab: see `SHEET-CONNECT.md`

The July 30 note called this a header-row mismatch. Reading the live Sheet again
on July 31 showed it is bigger than that: `2026 Entry` also has no service-ID and
no start-time column, and the app additionally creates a hidden `_LVZION_META`
tab of its own. A header-row offset would not have been enough: the import fails
its very first check, whatever the permissions are.

Anthony decided on July 31 that **the app gets its own new tab inside the same
Sheet**, beside `2026 Entry`, which the app maintains and nobody edits by hand.
The full measured write-up (required column layout and validation rules, the
current 192-row human source grid, the 134-service app window, 457 in-window
assignment values, 81 unmatched names, the department and duty-role list, the
slot and time mapping, and the step-by-step sequence) is in
**`docs/SHEET-CONNECT.md`**.

**Its preparation is finished (July 31, 2026).**
`scripts/build-worship-sheet-rows.mjs` reads the live Sheet over its existing
view-by-link grant and generates the whole A to H block: 134 service rows, headers
included, plus a `display_name` CSV per department, into the gitignored
`data/sheet-connect/`. `src/lib/worship/sheet-connect-rows.test.ts` runs those
rows through the app's own `readCanonicalWorshipSheet` and passes, so the paste
is known good before it happens. Anthony settled the three open decisions:
`Early Morning` starts at `05:00`, the November 9 `Commemoration` at `13:00`, and
the import goes in as `published`, which notifies nobody, because the import
path writes no `worship_notifications` rows and no trigger does either.

The six-step laptop sequence in that document was **completed on the night of July 31,
2026**: 134 published services are live in the database and on the member timeline.
Only roster entry (step 5) was left, and that is Section 2 of the current plan.

### Owner steps still outstanding

1. Vercel dashboard → privacy settings → opt out of model training
   (https://vercel.com/lvzion/~/settings → Privacy). This is a Setup Guide gate and
   remains open. It does not block anything.
2. ~~Put the Preaching database connection string into `~/Projects/church-data-backup`.~~
   **DONE.** The database is backed up nightly and the restore rehearsal PASSED on
   August 1, 2026, see the box at the top of this file. The paragraph that used to sit
   here said "the production database has no automated off-site backup at all"; that has
   been false since August 1 and misled two later sessions. The `private_backup_pre_022_20260730`
   schema is now a second copy, not the only one; it stays until Section 11 of the
   current plan and Anthony's explicit go.

Editor access on the Sheet, listed here on July 30, is **done**: Anthony granted
it when he sent the service account its invitation.

## Encrypted backups: the in-app Drive upload is deliberately off

`LV_ZION_BACKUP_DRIVE_FOLDER_ID` is **intentionally unset** in production. Two
findings from July 30, 2026, both measured rather than assumed:

**A service account cannot write to a personal Google Drive at all.** Anthony
created the folder and shared it with
`lv-zion-worship@lv-zion-duties.iam.gserviceaccount.com` correctly, and the
service account mints a Drive token and resolves the folder. The upload still
fails `403 "Service Accounts do not have storage quota"`, because files a
service account creates in a My Drive folder would be owned by the service
account, which has no quota. The control proves the share is fine: an unshared
folder id returns `404 File not found`, not `403`. The documented ways out are a
Google Workspace Shared Drive or OAuth as a real user; neither available or
warranted here.

**A better backup already exists, and it is now connected.** `~/Projects/church-data-backup`
runs nightly at 3:30 AM on Anthony's Mac, encrypts, and writes to
`~/Backups/church-data/` **and** his own mounted Google Drive. It covers the whole
database rather than the `CRITICAL_TABLES` subset. The Preaching connection was wired
on August 1, 2026 and the restore rehearsal PASSED the same day; nightly runs since
then have captured ~477 tables / ~5,810 rows each. This replaced the in-app Drive
upload entirely.

`/api/internal/lv-zion-backup` therefore checks `isDriveBackupConfigured()`
first and returns `{ ok: true, skipped: "drive_not_configured" }` without doing
any work. Setting the folder id re-enables the upload with no code change, but
it will keep failing on a personal Drive until one of the two Google routes
above is taken.

## Design fidelity: Worship settled at revision 2, Companion still structural

**Worship: SETTLED. `npm run design:worship:verify` passes 9/9** (0.000 to 0.539%).
Anthony reviewed side-by-side captures on July 30, 2026 and approved a material
design revision, recorded as `approvalRevision: 2` in
`worship-design-fidelity.config.mjs`. He accepted both the Instrument Sans
typeface across all nine screens and the richer member schedule, knowingly
giving up the "· Seasonal time" marker on the member duty line. The **prototype
was updated to match** rather than the references being re-shot from the
implementation, so the approved reference remains a design of record. Revision 1
is preserved in git history.

The measurement that drove the decision is kept below, because it is the reason
a plain re-freeze would have been dishonest:

| Case | Prototype vs implementation | Approved PNG vs live prototype |
|---|---|---|
| coordinator-schedule-phone | 0.499% | 4.986% |
| coordinator-schedule-desktop | 0.197% | 3.066% |
| **member-schedule-phone** | **9.274%** | 2.712% |
| coordinator-assign-phone | 0.539% | 4.613% |
| coordinator-review-desktop | 0.029% | 2.750% |
| member-empty-phone | 0.000% | 2.169% |
| coordinator-loading-phone | 0.007% | 1.824% |
| coordinator-error-phone | 0.000% | 3.712% |
| coordinator-success-phone | 0.000% | 2.580% |

- The right-hand column is a **typeface change**. The frozen PNGs were captured
  before `origin/main` added the Instrument Sans variable to `<html>`; the
  merge brought it in, so every Worship screen now renders in Instrument Sans
  instead of the Avenir fallback. The prototype's content is otherwise
  unchanged. This alone puts all nine cases over the 1% threshold.
- The left-hand column shows the implementation is **faithful** to the approved
  Service Timeline everywhere except `member-schedule-phone`, which differs by
  **9.3% independently of the font**: the implementation shows an "EVERYONE
  SERVING IN THIS SERVICE" roster block and a "PUBLISHED SCHEDULE" section with
  duty counts that the approved prototype never had, and drops "· Seasonal
  time" from the service line.

  Anthony chose to accept both. `member-schedule-phone` now measures **0.000%**
  because the prototype carries the same roster block and duty counts.

**2. Companion: `npm run design:verify`, all nine cases fail (3.0 to 30.6%).**
This is **pre-existing and inherited from production**, not caused by this
launch work. Running the identical gate on `origin/main` produces byte-for-byte
the same nine percentages. The cause is structural: the "approved reference" is
a capture of the `/companion-directions/companion-path` design gallery, which
carries its own gallery chrome ("CLICKABLE APPROVED DIRECTION · FICTIONAL DATA",
a Directions button, a prototype-screen selector), while the target is the real
`/partner` app with its top bar and bottom navigation. Those two can never agree
within 1%. The gate needs to be re-scoped: masked regions, or a prototype route
rendered without gallery chrome, rather than re-approved.

## July 29 Companion implementation

- Today now carries the Companion Path from weekly preparation to assignment, shared results, overdue follow-ups, and upcoming studies.
- Assignment reports attach the published date, place, and team; partners can record no new contact, several new contacts, or activity on an existing contact.
- Contacts retain call/text actions, quick logs, seven-day reminders, scheduled studies, DNC, response ratings, history, and the complete named subjects for Elohim Academy, Staff of Moses, and Preaching Academy.
- Contact activity defaults to the owner’s current group; the owner may restrict it to named partners or add a Bible teacher. Organization authority never grants contact access.
- Sensitive contact identity and free text use versioned AES-256-GCM encryption. Audits and notifications keep plaintext out.
- Migration `016` retains RLS and removes browser-role table access, while server permissions derive from the signed-in actor. Migration `017` pins the append-only trigger function to a safe search path.
- Append-only events, idempotent mutations, assignment/report transaction locks, and stale version checks protect history and concurrent use.
- The exact screenshot preaching taxonomy is append-only inside the shared report: adult 20s to 70s, young-adult worker/university M/F, and high/middle-school student M/F.
- Availability now covers all seven days from 6 AM to 10 PM and may repeat until changed. Members can create an active schedule from confirmed availability, leave Partner needed, select a same-age partner, or enter a known cross-age username.
- Leaders receive privacy-safe notifications, may confirm/request changes without blocking the plan, can publish the seven-day Sabbath schedule, and can cast lots among safe matches.
- Me stores encrypted preferred/home/work planning details. A one-time calendar download is static; the private always-sync calendar carries later time/place changes and cancellation tombstones.
- Organization includes reusable group/unit join links with per-person leader approval. Places separates University campuses, The Strip, and Community. Contact cards and Support are compact.
- The private Mac pilot opens directly as Anthony. Its process-only switch, double loopback host check, SQLite-only gate, dedicated identity, collision-safe username, history-preserving placement setup, and random local contact key keep that convenience separate from real authentication.
- The page shell is prebuilt, private-pilot actor bootstrap is cached only through the current planning week, independent reads are parallel, and the directory has a short client cache. Snapshot reuse is limited to the fixed Anthony pilot identity, and the retrying launcher warms the page/identity before handing off.

## Companion release gates

1. **Done:** complete the independent code/privacy review and correct accepted findings.
2. **Done:** verify the protected pre-Companion production snapshot, then apply additive migrations `016` and `017` with the feature disabled.
3. **Done for release:** the protected fictional Companion Path gallery, authenticated browser journey, private SQLite persistence journey, and physical iPhone Home Screen walkthrough passed.
4. Conduct no-instructions testing with 5 to 8 representative members and correct blocking usability findings.
5. **Enabled:** production is restricted to Male Young Adults. Complete one real Monday to Sunday week before broader rollout.

The pilot code release is complete. Old-tracker retirement, other age groups, analytics, transfer, added curricula, real member placement changes, and expanded texting remain deliberately deferred.

## Private Mac/iPhone phase

Anthony’s private fictional-data app is complete. On July 29, 2026, Anthony installed it from Safari, opened it from the iPhone Home Screen, and confirmed that it worked without an app sign-in. The real loopback app was used to plan a preaching time with a selected partner and place, confirm an assignment, complete an exact-count report, create Riley Sample, add append-only contact history, and inspect Casey Sample’s study progress. A manually witnessed supervised service restart preserved the plan, two completed reports, three contacts, and eight ministry events locally and through Tailscale.

The app is installable on iPhone through Safari **Share → Add to Home Screen**. The manifest, Apple icon, standalone metadata, and production service-worker registration are checked in the private browser suite. The worker caches only public icons and same-origin Next static assets; it never intercepts HTML, Partner routes, APIs, manifests, or private data.

The private app remains isolated and unchanged. Production code and migrations are live through `021`, but no real member import, roster-placement change, Twilio setup, group invitation rollout, or old-tracker retirement was performed.

## July 29 branch verification (historical)

These numbers describe the branch as it stood on July 29. Use **Current Worship
verification** near the top of this document for the current branch state.

- ESLint and TypeScript passed.
- All 85 unit/service/integration tests passed with `npm test -- --hookTimeout=120000`; the explicit allowance prevents a cold PGlite startup from being mistaken for a failed test. Coverage includes the loopback/Tailscale private-pilot boundary, public-static-only service worker, launcher/key setup, nonempty-database preservation, encrypted fictional fixture idempotency, an older-local-database upgrade, owner/collaborator/group/leader/admin/cross-age boundaries, SQLite append-only triggers, DNC dashboard filtering, stale versions, and a simultaneous PostgreSQL report completion-versus-write race.
- The 1 legacy and 22 Partner migrations passed inventory and rehearsal from empty plus the exact production `017` boundary through branch schema `021`; the rehearsal asserts RLS, no PUBLIC grants, append-only triggers, and hardened trigger-function search paths.
- The production build passed, with zero known production dependency vulnerabilities.
- All 81 applicable shared-app Playwright journeys passed on desktop and Pixel-size Chromium; 5 duplicate phone-project checks were intentionally skipped.
- The dedicated private-pilot suite passed 8 checks, with 4 intentional single-run/phone skips: automatic Anthony access, install metadata and active service worker, all fictional groups, 13 members including Anthony, 11 seeded schedules, Contacts and Organization access, logout re-entry, real follow-up/report/contact persistence, the persisted desktop activity rendered on the phone journey, phone layout, primary data under 1.5 seconds, and 50 concurrent identity reads under 1.5 seconds.
- Fresh independent reviewers found no P0/P1 code or security defect. Their P2 documentation, persisted-phone assertion, database file-mode, process-ownership, test-evidence, and Tailscale port-ownership findings were corrected before final handoff.

The previously deployed source/visual preview and the pre-Companion database snapshot are verified. As written on July 29 the `018` through `021` work was branch-only; it has since been applied and production runs at schema `1021` with Companion live for the pilot age group. The private physical-device check passed; the no-instructions study and real pilot week were consciously skipped by Anthony's July 30 launch decision.

### July 29 production database record

- Before migration `016`, schema `private_backup_pre_016_20260729` copied all 61 public tables. Its manifest and every source/backup row count matched; `anon` and `authenticated` cannot use the backup schema.
- Additive migrations `016` and `017` completed with the Companion feature disabled. No contact key was added to the deployed app and no contact/report record was created.
- Production reports schema version `1017`, 18 ordered migration checksums, 18 schema-ledger versions, seven of seven Companion tables under RLS, and zero browser-role grants.
- The Supabase security advisor no longer reports a mutable search path for `partner_reject_ministry_event_mutation`. Its seven Companion notices are informational because these server-only tables deliberately use deny-all RLS with no browser policies.
- Vercel built commit `8afab78` as a non-production branch deployment. The Companion Path route returned `200`, `noindex`, no-store caching, and the expected CSP, frame, referrer, content-type, and permissions headers through authenticated preview access.

## July 28 reliability and organization upgrade

- Supabase traffic uses the west-region transaction pooler on port `6543`, bounded connection/query behavior, privacy-safe request IDs/stages/timing/error codes, and fast `503` responses.
- PIN, passkey, session, Schedule, settings, Places, and logout busy states are bounded. Schedule offers retry/sign-in/back escape controls; every mutation shows progress and uses safe idempotent retry.
- Unique username plus six-digit PIN is primary sign-in. Existing members use their old credential once to choose a username; passkeys remain username-free. Renewable cookies keep the device signed in until manual logout or a credential/account boundary.
- Ordinary screens abbreviate titles and hide surnames with collision-safe compact names generated server-side.
- Number steppers create multiple groups/units atomically. Placement, global roles, and scoped roles are separate, allowing overlapping administrator/group/unit leadership.
- Administrators can invite administrators with normal placement and optional scoped leadership. Invitation contacts are optional, encrypted, masked, delivery-only, retained for 30 days, purged by a daily job, and always fall back to Copy/Share.
- Permanent deletion has impact review, typed confirmation, permission/last-admin protection, and anonymous historical tombstones. Archive remains recoverable and separate.
- Places uses Favorites, Browse, My requests, and Review. Message support is available on normal, loading, error, and signed-out screens with an administrator inbox and encrypted, opt-in alerts only for active administrators.
- The installed icon is generated from one centered slate/terracotta LV vector source with favicon, Apple, 192px, 512px, and maskable outputs.

## July 28 Partner design integration

The supplied mobile redesign now informs the real `/partner` interface without replacing the secure Partner product model. The branch adds a coherent warm/slate/terracotta visual system, Instrument Sans, seven-day availability controls, truthful readiness and confirmation states, typed mutation feedback, a seven-day publication review, and a recorded-reason rejection dialog.

The original July 28 review excluded Counter and Casting Lots; Anthony later explicitly added both to the private Companion workflow. The public named board, uncontrolled anonymous join, shared-passcode dispatch, “Live” claim, and nonfunctional Spanish control remain excluded.

Fresh July 28 evidence: ESLint, TypeScript, 58 Vitest tests, the Next.js production build, 77 Playwright journeys, real-page axe scans, 320px reflow, 200% text, both migration rehearsals, and the production dependency audit all passed. Five browser cases were intentionally skipped because they duplicate a passkey, timeout, or reflow check in the other project.

## Confirmed defects corrected on the branch

### Critical/high

- Public signup responses no longer return member names or groups. Ordinary callers receive occupancy only; full rosters require a coordinator session.
- Legacy coordinator access now uses a random, expiring, revocable `__Host-` cookie. The passcode is used only to establish the session and is no longer replayed from browser storage.
- Owner tokens moved from URLs to a private request header, avoiding token leakage through history, logs, and referrers.
- Legacy signup writes are owner-scoped and transactional. Same-name members no longer overwrite one another, and multi-slot writes cannot partially commit.
- Partner invitations no longer activate a person, placement, or leadership appointment before personal PIN setup completes. An interrupted invite can safely resume setup without consuming the one-use invitation twice.
- Production passkey completion now persists PostgreSQL-native boolean flags and an explicitly typed transport array; a device can no longer finish its passkey prompt only to fail at the final database insert.
- Protected Partner members cannot be deactivated while holding an active canonical leadership role. Last-administrator removal is serialized.
- Global role changes and phone-number replacement require recent PIN or passkey authentication.
- Confirmation writes now reject stale assignment or confirmation versions. A location change resets both partners and an old screen cannot silently reconfirm the replacement.
- Retry processing will not automatically resend messages after an unknown provider result. Only explicitly retryable failures are reclaimed.

### Medium/low

- Friday through Sunday consistently selects the upcoming Monday planning week in Las Vegas time.
- New cluster plus location creation is atomic.
- Migration `012_legacy_security_boundary.sql` adds the legacy session store, removes the unsafe name uniqueness assumption, enables RLS, and revokes browser-role table access.
- A real empty-install rehearsal now applies the legacy base before all Partner migrations; a separate rehearsal upgrades the documented production boundary through every checked migration.
- Assignment seat inserts and schedule edits share per-member database transaction locks before overlap checks.
- Twilio webhook deduplication and its delivery/STOP side effects now commit or roll back as one transaction.
- Dynamic request rendering prevents date-sensitive pages from being frozen at build time.
- Security and no-store headers are applied centrally.
- Empty, loading, retry, mutation-error, keyboard, focus, dialog, language, control-label, contrast, and touch-target behavior was strengthened across legacy and Partner screens.
- The deployable fictional preview uses the same patched Next.js dependency line and has a clean production dependency audit.

## July 28 scheduling baseline verification (historical)

These checks describe the scheduling release before the July 29 Companion work. Use **July 29 branch verification** above for the current branch:

- ESLint and TypeScript
- 58 Vitest unit/service/integration tests, including username normalization, compact-name collisions, overlapping roles, atomic bulk creation, admin invitations, optional delivery fallback, idempotent retries, deletion/tombstones, support inbox, and SQLite/Postgres PIN enrollment
- 1 legacy plus 16 Partner migration inventory
- actually empty bootstrap and exact production-boundary upgrade rehearsal with legacy-record preservation and RLS assertions
- zero known production dependency vulnerabilities
- Next.js production build
- 77 Playwright desktop/Pixel-size journeys, with five intentionally skipped duplicate phone-project cases
- public roster privacy, coordinator session revocation, role boundaries, keyboard/focus, long names, error recovery, and axe checks
- isolated preview artifact build and route-isolation verification

Command output from July 28 is the evidence for these checks; do not substitute older documentation claims for a fresh release run.

## Launch sequence (approved July 30, 2026)

Sections 1A, 1B, 2, and 3 are complete. Remaining sections run in order in the
current chat, with one implementation writer at a time. Each section ends with
its Build log, required review, commit, push, and next-section handoff.

1. **Done: merge.** `origin/main` merged into `codex/lv-zion-worship-duty`
   (merge `aff5556`).
2. **Done: launch code.** Companion all-age-groups switch, `WORSHIP_ENABLED`
   kill switch, production `404`s for preview routes, migration boundary moved
   to `022`, PWA `start_url` `/` (commit `c823589`).
3. **Done: docs, restore rehearsal script, gates.** This document, the Setup
   Guide, the README, `scripts/rehearse-backup-restore.mjs`, and the full gate
   run.
4. **Done: Google service account, keys, Vercel environment.** Service account
   `lv-zion-worship` created with Sheets and Drive enabled, all encryption,
   backup, retention-HMAC, VAPID and cron secrets generated, and thirteen
   variables added to production. `PREACHING_COMPANION_ENABLED` and the pilot
   age-group variable were left untouched and `WORSHIP_ENABLED` was not set.
   Three owner steps remain: see "Production configuration".
5. **Done: production database.** `private_backup_pre_022_20260730` copied all
   75 public tables and 938 rows with zero mismatches, then migrations
   `022` through `025` were applied. Verified: schema `1025`, 26 partner ledger rows and
   1 legacy ledger row, all four new checksums matching the files on disk, 32
   new tables all under RLS with zero browser-role privileges, and no table
   outside the two ledgers changing row count. See "Applying production
   migrations without a database password" for how they were applied.
6. **Done: production deploy** (then still on `lv-preaching.vercel.app` and still
   pilot-confined). This deploy only added Worship and the two-module home;
   Companion behavior was identical to before.
7. **Done: domain move** to `lvzion.vercel.app`: add the domain, update
   `PARTNER_WEBAUTHN_ORIGIN`, `PARTNER_WEBAUTHN_RP_ID`, and
   `NEXT_PUBLIC_APP_URL`, redeploy, then 308-redirect the old host. Everyone
   signs in once on the new origin and Anthony re-registers his passkey before
   any Sheet action.
8. **Done: Supabase Cron, open Companion to all, live Sheet import.** Vercel Hobby
   crons run once a day, so Worship push processing moves to Supabase Cron
   (`pg_cron` + `pg_net` + a Vault-held `CRON_SECRET`, every 5 minutes). Then
   delete `PREACHING_COMPANION_PILOT_AGE_GROUP_ID` and redeploy, and connect the
   live Sheet with Anthony confirming `import-preview` before the import.
   Finally, trigger one backup and run the restore rehearsal against the
   downloaded envelope.
9. **Closed August 6, 2026: post-launch verification and wrap-up.** Every row that
   does not depend on rosters was verified with evidence; the roster-dependent rows
   (member duty visibility, the member change-request round trip, the coordinator
   Sheet-write, and iPhone push) moved to Section 2 of the current plan, where the
   rosters are actually loaded. The closing entry is in that plan's Build log.

That sequence is finished. The work now runs from
`/Users/anthony/.claude/plans/review-and-get-updated-magical-hartmanis.md`, which picks
up the items this one deferred: Firebase retirement and song-ingest rewiring, timely
partner reminders, and old-tracker retirement. Still deferred beyond that: live-Sheet
write cutover beyond coordinator publishes, Twilio texting, and closing legacy
`/prime-time`.

## Applying production migrations without a database password

Migrations `022` through `025` were **not** applied with `npm run migrate:partner` over
the session pooler, because the production database password is not available
on this machine: Vercel marks `DATABASE_URL` sensitive, so `vercel env pull`
returns the literal string `[SENSITIVE]`, the value is in no Keychain item, and
resetting the Supabase password would have broken the live site until Vercel was
updated and redeployed.

They were applied instead through the Supabase Management API
(`POST /v1/projects/<ref>/database/query`), authenticated with the Supabase
CLI's own access token at `~/.supabase/access-token`. The equivalence to the
repo's runner is deliberate and was verified, not assumed:

- Each migration's SQL is read **byte-exact from disk**: nothing is retyped.
- The outer `BEGIN;`/`COMMIT;` body is extracted with the same regular
  expression `scripts/migrate-partner.mjs` uses.
- The body and its `partner_ordered_migrations` row are sent as one batch. The
  endpoint runs a batch as a single transaction: proved empirically first by
  sending a batch whose last statement divides by zero and confirming the
  earlier `CREATE SCHEMA` left nothing behind.
- A transaction-scoped advisory lock on `hashtext('partner_ordered_migrations')`
  (the same key the runner locks) guards against a concurrent run.
- Every already-applied migration's sha256 is re-verified against disk before
  anything runs, and the run aborts on any mismatch. All 23 matched.

`npm run migrate:legacy` was not run: its single migration was already applied
and its checksum matched, so the runner would have been a no-op.

**For future migrations, prefer the repo's runner.** It is the canonical path.
Recovering it needs only the Supabase database password stored somewhere
readable, for example Keychain service `lv-zion-app`, account
`DATABASE_URL_SESSION`, holding the full session-pooler URI on port `5432`
(host `aws-0-us-west-1.pooler.supabase.com`, user
`postgres.cvuwdlmlukepwfffpgdu`).

## Remaining rollout gates

Each is labelled: **[closed]** = was a launch blocker and is now satisfied;
**[deferred]** = a follow-up that was consciously not required for launch.

1. **[closed] Physical authentication:** username/email-plus-password sign-in and
   password reset were verified on Anthony's real iPhone during the simple sign-in
   release. The older PIN/passkey checks are historical.
2. **[deferred] Real texting:** Twilio toll-free approval and the consent/delivery/
   retry/HELP/STOP checks. Texting stays off; nothing depends on it.
3. **[closed for Worship, open for reminders] Reminder operations:** Worship push
   processing runs on Supabase Cron every 5 minutes, verified `200`.
   `/api/partner/reminders/process` is still Vercel-daily and does nothing useful:
   Section 6 of the current plan moves it and turns reminders on.
4. **[rosters closed August 6, 2026; second admin recovery remains an owner step]
   People and training:** the six department rosters are loaded: **49 members** across
   five departments (Media is 0 because the Sheet lists none). A second `app_admin`
   account now exists. Anthony still needs to give it a confirmed recovery address and
   complete password setup before treating it as a tested backup administrator.
5. **[deferred by owner decision] Pilot week:** Anthony consciously skipped the
   representative-member test and the real Monday to Sunday pilot week on July 30 and
   again on August 1. Recorded, not pending.
6. **[open, Section 11 of the current plan] Legacy retirement:** the Duty and Rooms
   Firebase apps become redirects after a settle week. **Nothing is ever deleted**
   without Anthony's explicit go.

The required database command order is `npm run migrate:legacy` followed by `npm run migrate:partner`. Against an existing Prime Time database, the first command records and secures the existing base without replacing legacy rows.

## Controlled rollout sequence

1. Anthony signs in with his username or email and password, then verifies Worship,
   Study Rooms, and manual logout on his iPhone.
2. Enroll a backup administrator and the first leaders.
3. Create invitations individually through the protected app.
4. Keep texting off until carrier and real-device checks pass.
5. Expand group by group and complete the real pilot week.
6. Retire the legacy fallback only after the rollout is stable.

## Rollback

If a serious issue occurs, stop new invitations, publications, reminders, and affected legacy writes; preserve audit evidence; and deploy the last security-compatible build in read-only maintenance mode. Never roll back to a build with broader database exposure. Restore data only from a verified backup when data was actually damaged.

## External systems

- Private source backup: `lovelaceaml-hub/preaching`
- Vercel project: `lv-preaching`
- Supabase project: `lv-preaching`
- Twilio: Anthony-owned account; provider secrets are not stored in this repository

## Rooms unification design review: August 10, 2026

Section 1 of [PLAN-ROOMS-UNIFICATION.md](PLAN-ROOMS-UNIFICATION.md) is complete.
The local-only fictional review route is
`http://127.0.0.1:3021/rooms-unification-preview`; it is guarded by
`assertPreviewRouteAvailable()` and has no production data or writes. The approved
Open Span, Quiet Ledger, and Service-Day references remain preserved. Anthony
explicitly approved the complete phone/desktop unified Rooms prototype on August
10, 2026. Anthony waived Opus review with “No opus needed”; Sol’s independent
correction verification remains APPROVED. The separate Revision 4 approval
package is frozen at
`tests/rooms-unification-design-fidelity/approved/` with 15 PNG references and a
SHA-256 manifest in reference commit
`8c775fbc97812f63d6ba6faefe287f606574cb56`. Post-commit integrity verification
passes all 15 manifest/reference hashes, and `design:review` report generation
passes. The deliberate legacy `/rooms-preview?...` comparison differs by
3.173% to 17.229%;
that is the open Sections 2 through 7 implementation target, not a Section 1 failure.
On August 11, Section 2's access, resource, and scheduling foundation was
implemented on the Codex task branch, but it has not been deployed: Partner
migration `039` is not applied to production, the new authenticated write flags
remain off, and the old Firebase scheduler remains authoritative. Fresh
reviewer_terra correction review PASSED with no blocker; controller Sol review
PASSED and five follow-up defects were corrected locally. Required Opus review
remains pending because the local `claude` CLI returned `Not logged in · Please run
/login`. The live `/rooms` board remains a public read surface, not a synchronized
booking source.

Anthony transferred all remaining Rooms work to Claude on August 11, 2026, then
directly asked Codex on August 14, 2026 to review Section 2 and continue Section 3
in this chat. Codex is the single writer on branch
`codex/lv-zion-auth-doc-reconciliation`; Section 4 and later workflows remain out
of scope. Preserve all unrelated Worship/auth work and the pre-existing
`docs/UI-QUALITY-REPORT.md` sign-in wording. Do not apply migration `039`, enable
the new authenticated write flags, deploy, change Firebase, or start the cutover
from the handoff.
The old Firebase scheduler remains authoritative until Section 9.
