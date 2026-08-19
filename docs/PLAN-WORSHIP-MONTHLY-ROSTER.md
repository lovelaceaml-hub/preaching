# LV Zion Worship Duty — Current-Month Roster and Schedule Completion

Status: IN PROGRESS — Steps Section 1 implementation complete; Sol review pending.

Execution envelope: Planner `planner_sol` (`gpt-5.6-sol`, max) · Implementer `executor_luna` (`gpt-5.6-luna`, max) · Lane: Codex · Review: Sol native `/review` only · Claude/Opus reviewer: none.

## Desired result

The Vercel worship app at https://lvzion.vercel.app will let an authorized administrator:

1. See all six departments in one clear workspace: Lobby, Media, Translation, Usher Brothers, Usher Sisters, and Worship.
2. See the complete schedule for the selected month, with every populated duty grouped by service and department.
3. Use the signed-in account's display name as the canonical roster name for every roster entry linked to that account. Linked accounts will have one consistent name across departments; unlinked source names will not be renamed by guesswork.
4. Populate the current month from the read-only worship schedule source, including every app-supported duty that is filled in the sheet. Future months remain available only as already-imported data; this work is bounded to the selected current month.

Initial data target: August 2026, the current month at planning time.

## Guardrails

- This work applies only to the Vercel/Next app in `/Users/anthony/Projects/preaching`; do not change the Firebase app.
- The human Google Sheet tab `2026 Entry` is a read-only source. Do not overwrite it or restructure it.
- Import and repair are month-bounded and idempotent. Do not delete or rewrite other months.
- Do not send assignment notifications during the repair/import.
- Existing approved Service Timeline visual direction remains frozen. Changes are additive behavior, clarity, accessibility, and data completeness; no new visual art direction is introduced without Anthony's approval.
- Production data changes require a preview, a recoverable backup/export, an audit record, and live browser verification before release is called complete.
- Do not invent account identities for people who are not linked. A source label may remain an unlinked roster entry until an administrator identifies the person.

## Current evidence

- Production is `https://lvzion.vercel.app`; the current signed-in account is Anthony Lovelace and is an App admin with Worship enabled.
- The admin workspace exists, but its readiness screen and department flow do not make the complete month/all-department view obvious.
- The production member view for August 18 showed 10 published assignments while the source row contains 13 app-supported assignments; Usher Sisters was missing from that service.
- The August source has 19 service rows and 248 filled app-role assignment cells: Worship 62, Usher Sisters 57, Usher Brothers 57, Lobby 38, Translation 34, and Media 0.
- Existing matching leaves 25 August cells requiring explicit alias resolution or safe unlinked roster creation. Known documented aliases include `B. Gio`/`B. Giomar` and `D. Chris`/`D. Chris Kane`; translation variants and `S. Estefany` require a preview rather than silent merging.

## Section 1 — Account-linked roster naming and all-department visibility

Setup: Planner Sol · `gpt-5.6-sol` · max · Implementer Luna · `gpt-5.6-luna` · max · Lane: Codex · Review: Sol native `/review` only · Agents: none (single writer for identity/data behavior)

### Contract

- A linked account's account display name is authoritative for its roster name in every department.
- Existing source labels remain available as aliases for import matching, but the user-facing linked roster name is consistent.
- An administrator can see and switch to all six departments without needing a hidden or department-specific permission path.
- Add an explicit all-departments view for the selected month, retaining the approved Service Timeline interaction for department-specific editing.
- Keep member access scoped to the member's own duties and the departments they are allowed to view; this is an admin/coordinator visibility improvement, not a permissions bypass.

### Acceptance checks

- Anthony's linked roster entries display `Anthony Lovelace` consistently wherever he is assigned.
- The all-department selector/list contains Lobby, Media, Translation, Usher Brothers, Usher Sisters, and Worship.
- The selected month shows every service and every nonblank supported duty, including departments with zero assignments such as Media, without falsely presenting blank duties as filled.
- Existing department-level assignment, review, publish, and member-duty behavior remains intact.

### Steps execution envelope — Section 1

- Project/unit: `/Users/anthony/Projects/preaching` — account-linked roster naming and all-department/month schedule behavior.
- Read first: `/Users/anthony/Projects/preaching/docs/PLAN-WORSHIP-MONTHLY-ROSTER.md`, `/Users/anthony/Projects/preaching/docs/HANDOFF.md`, `/Users/anthony/Projects/preaching/src/components/worship/SignedInWorshipDutyApp.tsx`.
- In scope: the authorization/view-model/component paths needed to make all departments and the selected month visible, plus focused tests and the smallest supporting data contract changes for linked roster names.
- Protected/out of scope: Firebase, the human Google Sheet, unrelated Rooms work, future-month import, production data mutation, notifications, and any redesign beyond the approved Service Timeline direction.
- Verification: focused tests for authorization, linked-name consistency, department coverage, and month selection; then `cd /Users/anthony/Projects/preaching && npm test && npm run lint && npx tsc --noEmit --incremental false && npm run build` with `npm_config_cache=/tmp/npm-cache` for npm/npx commands.
- Required completion output: Build-log facts, changed files and observable behavior, verification commands/results, Sol native review status, commit/push status, limitations/deviations, and the handoff to Section 2. No production import or deploy is complete until its later section is executed.

## Section 2 — Read-only current-month source import

Setup: Planner Sol · `gpt-5.6-sol` · max · Implementer Luna · `gpt-5.6-luna` · max · Lane: Codex · Review: Sol native `/review` only · Agents: none (single writer for production data path)

### Implementation

- Add an admin-only, month-bounded import/repair path that reads the exact `2026 Entry` tab and maps only the app-supported duty columns.
- Preserve the existing source contract: `Presider`, `Sermon`, `Prayer of Thanks`, `Closing Prayer`, and `Choir Song` map to Worship; the three Usher Sisters columns, three Usher Brothers columns, two Lobby columns, and two Translation columns map to their departments. Parking, Offering, and other non-app columns remain out of scope. Media remains visible and empty when the source has no Media assignments.
- Normalize harmless punctuation/spacing differences for matching, while requiring an explicit mapping or new unlinked roster entry when names remain ambiguous.
- Provide a preview showing source row, service date, department, duty, source name, resolved roster name, and unresolved items before applying.
- Apply assignments idempotently for the selected month, preserve published status where appropriate, avoid notifications, and record source/month/counts/mapping decisions for auditability.
- Start with August 2026 and keep the code path reusable for later month-by-month imports without importing the entire year.

### Data acceptance checks

- All 19 August services are present and selectable.
- All 248 filled app-supported source cells are represented by published assignments after mapping/repair.
- No duplicate assignment is created when the same month is imported again.
- The 25 previously unmatched cells are either explicitly mapped or represented by clearly labeled unlinked roster entries; none is silently dropped.

## Section 3 — Production repair and live verification

Setup: Planner Sol · `gpt-5.6-sol` · max · Implementer Luna · `gpt-5.6-luna` · max · Lane: Codex · Review: Sol native `/review` only · Agents: executor_luna implements after Anthony selects the execution mode

### Release sequence

1. Run focused unit/integration checks for name resolution, month bounds, role mapping, idempotence, and authorization.
2. Run the project verification baseline with the required Mac npm cache workaround:
   `cd /Users/anthony/Projects/preaching && npm test && npm run lint && npx tsc --noEmit --incremental false && npm run build`
3. Generate a data preview and a recoverable production backup/export before applying August data.
4. Apply the approved current-month repair/import, then verify database counts and source-to-app reconciliation.
5. Verify the live Vercel flow in a real browser: sign in, open admin workspace, see every department, open the all-department August schedule, inspect all 19 services, and confirm Anthony's account name appears consistently in My Duties.
6. Deploy only the verified branch through the existing Vercel production workflow; do not push `main` unintentionally.

## Section 4 — Documentation and handoff

Setup: Planner Sol · `gpt-5.6-sol` · max · Implementer Luna · `gpt-5.6-luna` · max · Lane: Codex · Review: Sol native `/review` only · Agents: none

- Update `/Users/anthony/Projects/preaching/README.md`, `docs/HANDOFF.md`, and `docs/USER-MANUAL.md` with the current Vercel URL, all-department workflow, month-bounded import workflow, and the linked-account naming rule.
- Keep the plan Build log current with implementation, verification, Sol review, backup, and release evidence. No Claude/Opus review is part of this plan.
- Inspect the final diff for unrelated changes, commit with an intentional message including the required `Implemented-by` and `Reviewed-by` trailers, and verify the private GitHub backup if the project remains backup-safe.

## Build log

| Date | Runtime | Event | Evidence |
|---|---|---|---|
| 2026-08-18 | Codex | Baseline and live diagnosis completed | Vercel worship page and admin workspace inspected; production is missing part of the August 18 team; Google Sheet metadata and August source rows read without editing. |
| 2026-08-18 | Codex | Plan drafted | Requirements converted into the four sections above; implementation intentionally deferred until execution mode is selected. |
| 2026-08-18 | Codex | Steps mode selected | Section 1 is the active unit; Sol plans, executor_luna implements at max effort, and Sol native review is required. Claude/Opus review is excluded. |
| 2026-08-18 | executor_luna | Section 1 started | Baseline recorded on `codex/rooms-section-6`; only the untracked plan file existed before implementation. Scope is limited to admin all-department/month visibility and linked-name presentation. |
| 2026-08-18 | executor_luna | Section 1 implementation and verification complete; Sol review pending | All-department selected-month view, linked account-name presentation, and focused coverage tests implemented. Full Vitest, lint, TypeScript, and webpack production build pass; approved design verifier remains open at 3/9 due existing route/reference differences. No production data, Firebase code, notifications, or deployment changed. |
| 2026-08-19 | Claude (Fable, coordinator) | Section 1 work moved to its own branch | The uncommitted Section 1 edits were relocated from `codex/rooms-section-6` (an unmerged Rooms branch) to new branch `codex/worship-monthly-roster`, cut from `main`, so Rooms Section 7 can start in a clean tree. Only `src/lib/worship/push.ts` differs between the two bases and Section 1 does not touch it. Sol review still pending. |

## Open implementation decisions

- Use the linked account display name as the canonical user-facing roster name; preserve unlinked source labels until an administrator links them.
- Treat August 2026 as the first repair target and keep later imports month-bounded.
- Resolve ambiguous names in the preview/apply flow rather than silently merging people.
