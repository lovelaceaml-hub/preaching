# LV Zion Worship Duty — Revised Design and Function Plan

Last updated: August 13, 2026

Status: **RELEASED AND VERIFIED.** The redesigned Worship Duty is live at
https://lvzion.vercel.app/worship (main commit `de0b95d`); Anthony's authenticated live
verification and the release documentation closed on August 13, 2026. Only the old
Firebase app's read-only legacy-warning period and its later redirect remain.

This document replaces the implementation scope in
`WORSHIP-IMPLEMENTATION-PLAN.md`. The older document remains as historical evidence.
Current sign-in is username or email plus password for every account. The public
`/demo/worship` route is explicitly outside this redesign and must remain unchanged.

## Locked product contract

- The signed-in screen title is **Worship Duty**. Phone navigation is Schedule,
  My Duties, authorized Songs/Manage destinations, and More. There is no
  Coordinator/Member mode switch.
- Schedule opens the next church service. A small notice points to a later personal
  duty. The first view is a compact service summary; the full published team expands
  into department accordions, with the member's department first.
- My Duties is a separate chronological list. Opening a duty records Seen for the
  current assignment version. Confirm I can serve remains explicit. Material changes
  create a new version, clear confirmation, and request reconfirmation.
- Change requests contain one category (Unavailable, Schedule conflict, Emergency,
  or Other) and an optional private note. The original assignment remains active.
  Requests move Pending → Claimed → Replacement prepared → Resolved only after the
  replacement is verified and republished. Claims are visible, nonexclusive,
  takeover-capable, and expire after 24 hours.
- Every coordinator of an affected department receives request alerts. Coordinator
  readiness combines all managed departments with Requests waiting, Needs
  assignments, Draft changes, Ready to publish, and Published statuses.
- Manual assignment and Create automatic draft are equal entry actions. Auto assign
  requires an explicit service checklist, fills open duties only, and preserves
  existing assignments. Balanced, fixed-order, and auditable Cast Lots remain.
- Publishing remains a reviewed department batch. Gaps, response counts, and
  unlinked accounts warn but do not block after explicit acknowledgement.
- Unsaved assignment and song-plan edits survive reloads in that browser and offer
  Resume or Discard.
- Availability supports dates/ranges, optional times, and weekly repetition with a
  required end date. Overlaps save successfully, state that the duty remains active,
  and immediately offer a linked change request.
- Songs is one workspace for service plan, library, history/insights, and runsheet.
  Assigned Presiders, Worship coordinators, and administrators edit. Worship members,
  administrators, and members of an administrator-controlled department allowlist
  view saved drafts. Other authorized departments are read-only.
- Each member may create one replaceable/revocable private calendar subscription and
  use an authenticated `.ics` download fallback. Calendar events include only the
  service label, date/time, and that member's own role, with stable UIDs and selected
  alarms.
- Members independently control assignment alerts, reminders, and request updates.
  Enabling alerts defaults all three on with 24-hour and 2-hour reminders. Early
  reminders honor their exact selected timing. Lock-screen copy remains generic.
- Offline storage is bounded to the member's own next duties and is cleared on
  sign-out. Team names, notes, resources, requests, accommodations, and coordinator
  data are excluded.
- Signed-in clients check a tiny private revision endpoint every 15 seconds. Member
  views apply updates while preserving the selected service. Coordinator views keep
  local drafts and require Review update before replacing workspace data.
- Light and follow-device dark themes ship together. Dark mode uses implementation
  judgment without a separately approved Figma reference; this is a recorded
  fidelity exception, not permission to weaken contrast or function.
- Anthony is the sole preview tester. Representative first-time-member usability is
  intentionally unverified. Documented noncritical findings may ship with Anthony's
  approval; critical gates may not.
- Recovery preparation is a verified encrypted backup plus ordinary source and
  deployment history. There is no runtime UI fallback or rehearsed rollback.
- No service-cancellation workflow is added. Backend defensive handling remains.

## Permission contract

| Role | Authority |
| --- | --- |
| Member | Published schedule, own duties, Seen/Can serve, availability, change requests, personal alerts/calendar/offline settings, and Songs when authorized. |
| Coordinator | Member authority plus roster, assignments, requests, accommodations, member invitations, department settings, saved drafts, review, and publishing only for assigned departments. |
| Administrator | All departments plus department/coordinator invitations, duty-role and Sheet structure, canonical imports, service generation, organization feature settings, song audience, module access, usage, backups, and guarded roster merges. |

The interface label remains Coordinator. Server authorization is the source of truth.

## Feature-setting hierarchy

- Administrator, organization-wide: alerts, calendar, full-team expansion, Songs,
  12-month member history, availability, and aggregate usage.
- Coordinator, per department: change requests, Auto assign, Seen/Can serve,
  role guidance/resources, and request claiming.
- Member: alert categories/timing, calendar feed, and offline own-duty storage.
- Permanent safeguards cannot be disabled: authentication, authorization, conflict
  checks, compatible-role rules, Sheet verification, audit logging, private-note
  protections, coordinator gap visibility, and unlinked-account warnings.

## Section 1 — Contract, component boundary, and preview

- Record the old-to-new audit as restored, already superseded, or intentionally
  retired. Update product, journey, hosting, design, and quality contracts.
- Split signed-in Worship from the unchanged public `/demo/worship` presentation.
- Provide a non-production authenticated preview that reads the real schedule only.
  Fill missing private-safe presentation data with names such as `Sample Member A`.
- Show one persistent Test mode banner. Preview mutations live only in browser
  storage across reloads until Reset preview data. Preview controls must be unable to
  call production mutation endpoints.

## Section 2 — Data contracts and settings

Add backward-compatible migrations and typed interfaces for assignment-version Seen
and confirmation; structured requests and claim expiry; organization, department,
and member preferences; role guidance/resource association; bounded weekly
recurrence; hashed calendar secrets with replacement/revocation history; one-year
anonymous aggregate usage; and audited access to encrypted scheduling-note details.
Never edit an applied migration and never issue concurrent server database reads.

## Section 3 — Member experience

- Members receive only published assignments; open slots remain coordinator-only.
- Duty detail shows date, time, role, optional short guidance, and one resource link,
  with Seen, Confirm I can serve, and Request a change actions.
- Declines use a preset member-visible reason plus optional note. Private request
  notes are visible only to authorized coordinators and administrators.
- Show 12 months of the member's own past assignments.
- Invitation completion opens My Duties when an assignment exists; otherwise it
  opens Schedule with a brief connection-success message.
- More contains personal settings. My Duties contains only compact alert/calendar
  status. The secure support form is contextual: scheduling/UI reports reach
  relevant coordinators and administrators; account/privacy/security reports remain
  administrator-only.

## Section 4 — Availability, alerts, calendar, offline, freshness

- Save overlap availability and immediately offer a pre-linked request.
- Alert categories are assignment published/changed, timed reminders, and request
  updates. Coordinators also receive department request alerts. A rate-limited
  self-only Send test alert is available.
- Calendar secrets never enter logs, analytics, referrers, or ordinary authenticated
  payloads. Subscription replacement revokes the previous secret.
- Offline own-duty data is bounded and cleared during every sign-out path.
- Revision polling uses private/no-store responses and preserves in-progress work.

## Section 5 — Coordinator dashboard, assignments, and requests

- Start with multi-department readiness, then drill into one department/service.
- Manual editing supports multiple rows followed by one Save draft. Browser-local
  drafts offer Resume and Discard.
- Constraints are visible by default. Encrypted detail requires a deliberate reveal
  and audits actor and record without logging or exposing the text elsewhere.
- Publish preview lists every affected service. Gaps and unlinked names require an
  explicit warning acknowledgement; unlinked assignees offer invitations.
- All request state changes are concurrency-safe and authorized to the department.

## Section 6 — Manage and administration

- Manage groups People, Requests, Songs, Department settings, and administrator-only
  System tools while preserving roster, invitations, access requests,
  accommodations, compatibility, Sheet preview/import, departments, roles, and
  service generation.
- Coordinators may edit role guidance and its one resource without gaining structural
  duty-role authority.
- Guarded roster merge selects two entries in one department, previews assignments,
  history, links, and Sheet cells, chooses survivor and reason, patches the canonical
  Sheet first, verifies observed revision, then merges references and audits. No
  automatic fuzzy merging.
- Create verified backup now uses the encrypted backup pipeline and shows completion
  time, integrity hash, and destination status without exposing raw private JSON.
- Administrator usage shows daily opens, unique signed-in users, confirmations,
  calendar setups, and change requests for one year, with no member drill-down.

## Section 7 — Unified Songs

- One Songs destination includes plan, library, history/insights, and runsheet.
- Use explicit Save plan. Reject stale concurrent saves without discarding local
  work. Preserve unsaved edits locally.
- Keep Presider-duty deep links and stable Songs navigation for every authorized
  viewer.

## Section 8 — Responsive visual and accessibility system

- Refine the approved cream, burgundy, navy, and gold Service Timeline direction.
- Keep member content compact and centered on desktop; coordinator workspaces may be
  wider. Compose intentionally for 320–430px phones and desktop.
- Support long names, text resizing/reflow, keyboard completion, visible focus,
  reduced motion, target sizing, and useful empty/loading/error/success states.
- Use semantic light/dark tokens and WCAG 2.2 AA contrast. No church/cross imagery,
  emoji, generic dashboard-card grids, or color-only status.

## Section 9 — Verification, release, and legacy retirement

Verify every permission, setting scope, compatibility exception, request transition,
claim expiry, confirmation reset, recurrence boundary, private-note audit, roster
merge, calendar lifecycle, notification idempotency/timing, offline clearing,
revision refresh, preview isolation, and usage aggregation. Run focused and full
tests, lint, non-incremental type-check, production build, service-worker parse,
performance checks, and the 50-user hosting contract. Use Anthony's account only for
real push/calendar testing and never alter production assignments for test data.

Critical blockers are scoped build/type/test failures; auth, privacy, or security
defects; preview production-write leakage; wrong-recipient delivery; backup failure;
an inaccessible core journey; Sheet/data-integrity failure; or a broken primary
member/coordinator workflow. After Anthony approves and all critical gates pass,
take and verify the production backup, merge to `main`, verify live journeys, and
update all manuals, privacy/design/hosting records, README links, and project index.

Only then, in `/Users/anthony/Projects/worship-duty-app`, disable writes,
notifications, and Sheet sync and show a legacy warning linking to
https://lvzion.vercel.app/worship. Keep it read-only for one full published schedule
cycle, then replace it with a redirect. The old app is a separate repository and no
legacy mutation is authorized before the release gate.

## Explicit accepted risks

- Representative first-time-member usability remains unverified by owner choice.
- There is no runtime UI fallback or rehearsed rollback.
- Anthony may approve documented noncritical release findings.
- Dark mode has no separately approved Figma reference.
- Public demo and signed-in Worship intentionally differ.
- Cancellation has no coordinator-designed journey.

## Completion evidence

1. Complete authenticated preview covering member, coordinator, and administrator
   paths with real schedule reads and sample-only/local-only mutations.
2. Backward-compatible schema rehearsal and independent schema/privacy review.
3. Phone and desktop journey tests, keyboard checks, automated accessibility scan,
   and explicit record of Anthony-only usability evidence.
4. Passing focused/full tests, lint, non-incremental type-check, production build,
   service-worker parse, performance/load checks, and preview-isolation proof.
5. Verified encrypted production backup before release; live verification after
   Anthony-approved deployment.

## Build log

| Date | Section | Result | Verification / next gate |
| --- | --- | --- | --- |
| 2026-08-10 | 1 | Started on `codex/lv-zion-auth-doc-reconciliation`; clean worktree and non-production branch confirmed. Existing approved Service Timeline/Figma direction and public-demo exception preserved. | Save contracts, complete feature audit, isolate preview mutations, then run focused preview tests. |
| 2026-08-10 | 1 | Complete. Added the old-app feature audit, separate signed/public component boundaries, authenticated non-production `/worship-test`, a persistent Test mode banner, browser-local assignment/automatic-draft/publish state, Reset preview data, and local-only member responses. Preview/direction routes no longer register the service worker, preventing controller-change reloads during isolated review. | TypeScript clean; ESLint clean; 22 focused tests pass; production build passes; 13/13 desktop and 13/13 phone Worship browser tests pass. Section 2 schema and authorization review is next. |
| 2026-08-10 | 2 | Complete. Added backward-compatible migration 1033, version-bound Seen/Can serve fields, structured request and audited private-note contracts, scoped settings, role guidance/resources, bounded weekly recurrence, private calendar-feed history, anonymous one-year usage retention, and live Songs authorization for Presiders, Worship coordinators, administrators, and the administrator allowlist. The existing daily maintenance cron now enforces retention even when no Worship writes occur. | Rehearsed all 34 Partner migrations; 70 Section 2 tests pass; non-incremental TypeScript, ESLint, and diff checks pass. Independent schema/privacy review passed on iteration 3 with no findings. Full suite: 478 pass; two pre-existing Rooms fixtures are pinned to expired 2026-08-08 data, and one song-ingest test timed out only under full-suite load then passed 25/25 alone. Section 3 member journeys are next. |
| 2026-08-10 | 3 | Complete. Replaced the signed-in member landing experience with Worship Duty: next-service summary, later-duty notice, department accordions, chronological My Duties, 12-month history, Seen and explicit Can serve actions, categorized private change requests, invitation-aware landing, Worship-scoped support, and a separate authorized Manage destination with no member/coordinator mode switch. Added coordinator-visible scheduling/UI support routing while preserving administrator-only account, privacy, and security reports. | Rehearsed all 35 Partner migrations; 26 focused service/support/Postgres tests pass; non-incremental TypeScript, ESLint, diff checks, and production build pass. The new member journey passes phone and desktop browser tests. The independent member usability/accessibility review passed on iteration 2 with no findings. The broader Worship suite has 20 unchanged journeys passing; its two legacy Availability runs now require the Section 4 More flow and its two legacy member Song-plan runs require the Section 7 Songs destination. A support-panel contrast regression found by that run was corrected and passes at phone and desktop widths. Section 4 member settings and delivery protections are next. |
| 2026-08-10 | 4 | Complete. Added all-day/date-range/optional-time availability with bounded weekly Las Vegas wall-clock recurrence, active-duty interval overlap and linked change requests; separate assignment/reminder/request alert controls with 24-hour and 2-hour defaults, self-only test alerts, coordinator request alerts, five-minute scheduled delivery with durable deduplication, and generic lock-screen copy; one replaceable hashed calendar feed plus authenticated ICS; bounded own-duty offline storage cleared at sign-out; and safe 15-second member/coordinator revision handling. Preview mutations use preview-only browser keys and never call production mutation endpoints. | Rehearsed all 36 Partner migrations; 40 focused privacy/timing/migration tests pass, including both DST boundaries, late-evening recurrence dates, partial overlap, calendar disable, secret replacement, stale-retry opt-out, reminder deduplication, and offline clearing. TypeScript, ESLint, service-worker parse, diff checks, production build, and four phone/desktop Section 4 browser journeys pass. Independent privacy/delivery review passed on iteration 5 with no findings. Section 5 coordinator readiness and requests are next. |
| 2026-08-10 | 5 | Complete. Added the combined multi-department readiness overview and action statuses; multi-row manual drafts and explicit Auto Assign service checklists with Resume/Discard browser recovery; open-slot-only balanced/fixed/Cast Lots generation that preserves existing duties and rejects concurrent occupation; audited private-note reveal; visible 24-hour request claims/takeover; replacement-prepared state through verified republish; affected-service publish review with explicit gap/unlinked acknowledgement and preselected invitations; and preset member-visible decline reasons. | All 187 Worship component/service tests pass; non-incremental TypeScript, ESLint, diff checks, and production build pass; all 32 Worship browser journeys pass at phone and desktop widths. Replacement-member and Auto Assign race regressions pass. Independent scheduling/concurrency/authorization/usability review passed on iteration 3 with no findings. Section 6 Manage and administrator operations are next. |
| 2026-08-10 | 6 | Complete. Grouped Manage into People, Requests, Songs, Department settings, and administrator-only System tools; preserved the existing management operations; added a guarded same-department roster merge with account/history/assignment/Sheet preview, required survivor and reason, exact-revision canonical Sheet write before database references, compensating Sheet recovery, and audit evidence; added administrator-triggered encrypted backup with restore rehearsal, SHA-256 receipt, and verified destination status; and added one-year anonymous daily usage totals. Exact unique-user counts use day-scoped server-keyed tokens on one Las Vegas date boundary, scheduled deletion, no member drill-down, and no retained cross-day identity. | Rehearsed all 37 Partner migrations; all 189 Worship component/service tests pass; the 34 focused migration, usage, roster-merge, and backup tests pass; non-incremental TypeScript, ESLint, diff checks, and production build pass. The guarded merge/backup/usage journey passes at phone and desktop widths with automated accessibility checks. Independent authorization, privacy, destructive-operation, Sheet-integrity, backup, and usability review passed on iteration 3 with no findings. Section 7 unified Songs is next. |
| 2026-08-10 | 7 | Complete. Replaced the separate Song plans/New Song paths with one authorized Songs workspace for service plan, runsheet, library, and history/insights. Assigned Presiders, Worship coordinators, and administrators can edit; Worship members and administrator-allowlisted departments can view saved drafts. Explicit Save plan uses version-checked optimistic locking, rejects stale writes without discarding local edits, and restores unsaved browser drafts. Presider duties deep-link to their exact service. Legacy song plans bridge into separate deterministic setlists without hybridizing an existing same-service plan. Authenticated Test mode uses a browser-local Songs fixture and Reset clears every preview-owned key; the public demo remains unchanged. | Rehearsed all 38 Partner migrations, including the required 1037 schema ledger/gate and same-service bridge regression. All 195 Worship component/service tests pass; the 29 focused Songs, migration-gate, and preview-reset tests pass; scoped TypeScript, ESLint, and diff checks pass. The isolated Songs save/reload journey passes with automated accessibility checks on phone and desktop and makes no Songs mutation request. Independent permission, concurrency, preview-isolation, migration, and Presider-journey review passed on iteration 3 with no findings. Section 8 responsive visual and accessibility refinement is next. |
| 2026-08-10 | 8 | Complete. Added scoped semantic light/dark tokens for the signed-in member and coordinator surfaces while preserving the approved cream, burgundy, navy, and gold direction. Follow-device dark mode now covers schedule, navigation, forms, dialogs, Songs/Manage states, contextual Support, and Support error/success feedback without styling the frozen public demo. The member journey stays compact on desktop and uses bottom phone navigation; coordinator workspaces remain wider. Authenticated Test mode now links Member and Manage safely, keeps the Worship Duty title, removes the role switch, and resets member, Songs, and coordinator browser-local state. | All 195 Worship component/service tests pass. The complete pre-review browser suite passed 36/36 across phone and desktop; the added/fixed dark Support, 320px, 200% text, long-name, keyboard, reduced-motion, state, and Reset regressions pass in focused phone/desktop runs. Scoped TypeScript, ESLint, and diff checks pass. A production build passed before the final CSS-only Support correction; the immediate final rerun compiled but was stopped by an unrelated active Rooms-prototype type error, so the repository-wide build remains a Section 9 gate. Automated serious/critical accessibility scans cover light and dark member/coordinator journeys plus empty/loading/error/success and Support normal/error/success states. Independent visual, responsive, accessibility, preview, and public-demo-boundary review passed on iteration 3 with no findings. Dark mode still has no separately approved Figma reference by owner decision; complete preview approval remains a Section 9 gate. |
| 2026-08-10 | 9 | Anthony preview ready; release verification remains in progress and no production action has been taken. Updated the member manual, setup/creation guides, privacy notice, current-plan README link, and a dedicated frozen-public-Worship regression. Added migration `038` after the release audit found that the older six-month cleanup contradicted the approved twelve-month member-history journey; the public maintenance entry point now preserves the full year while its internal aggregation and audit-detail redaction remain intact. Authenticated Test mode at `http://127.0.0.1:3218/worship-test` now offers non-elevating Member, Presider, Coordinator, and Administrator journeys; every sample mutation, including Support, Songs, and Manage, stays in preview-owned browser storage. | All 39 migrations validate/rehearse; the retention regression proves a seven-month published duty remains and a thirteen-month duty is purged. All 198 Worship tests pass. A production build completed after the isolation fixes and before the final preview-only Support-state harness; non-incremental type-check, lint (zero Worship errors), service-worker parse, and 39 unchanged phone/desktop journeys pass. The focused authenticated isolation journey passes after exercising Test Support, read-only Member Songs, Presider/Coordinator/Administrator destinations, and observing zero non-GET `/api/**` requests. The final repository-wide build rerun is currently blocked by an unrelated active Rooms-prototype type error; the full suite has 505 passing tests and two unrelated, already-recorded Rooms fixture failures pinned to the expired date 2026-08-08. Independent release review passed on iteration 3 with no remaining preview-readiness finding. Anthony approval, performance/50-user evidence, real Anthony-only push/calendar checks, verified production backup, migrations, merge, live verification, and legacy retirement have not occurred. |
| 2026-08-11 | 9 | Anthony approved the preview. Release implementation, migrations, and production deployment are complete on `main` at `de0b95d`; control of the remaining release work was handed completely to Claude in `docs/CLAUDE-WORSHIP-RELEASE-HANDOFF.md`. A first deployment exposed production preview pages because the earlier guard trusted a missing Vercel marker. Commit `de0b95d` replaced that with loopback-only request-boundary 404s plus page-level defense in depth. | Fresh encrypted backup and restore verification passed; migrations `033`–`038` applied and schema/RLS/browser-grant checks passed; controlled full suite passed 524 tests with 3 skipped; type-check, lint, build, service-worker parse, focused browser checks, and the 50-user contract passed. Independent release review iteration 6 passed. Vercel deployment `dpl_6w3gHsAgGbtE5reQBgX8g3AgJnsy` is Ready and live; all 11 preview/direction probes return empty private/no-store 404s. Remaining gates: Anthony-only authenticated member/coordinator/calendar/alert/support verification, final documentation reconciliation, then the separate old Firebase app's read-only warning period. The old app has not been changed or redirected. |
| 2026-08-13 | 9 | Anthony-only authenticated live verification complete in a Claude-controlled browser session against production commit `de0b95d`. Member Schedule, My Duties, and More rendered correctly, including invitation-aware empty/gated states; authenticated calendar export and the full calendar subscription create/replace/revoke lifecycle passed on Anthony's account only; 15-second revision polling held its cadence; administrator/coordinator Manage readiness, Lobby department workspace, and unified Songs opened correctly; Worship-context Support routing was confirmed without a real send. Zero console errors and zero Vercel production runtime errors in the last 24 hours. Two limitations recorded: Anthony's account has no linked roster duty, so duty detail and populated My Duties/history could not be exercised live (their empty/gated states did); and the self-only test alert/push could not run in the embedded Browser pane (Notification permission denied there), so Anthony must run the ~2-minute test-alert check on his phone. Anthony approved two documented noncritical findings for a follow-up task rather than blocking release: (1) the Manage readiness overlay's "Close readiness overview" button renders underneath the fixed app navigation at both 460px and 1280px widths and routes taps to Rooms instead of dismissing (Escape also does not dismiss; "Open workspace" is the workaround); (2) the Songs workspace "Your presider duties" list shows every service since July under Anthony's personal label even though his account has no presider duties (an administrator-view mislabeling, not a data leak). Full evidence reconciled into this plan, `docs/CLAUDE-WORSHIP-RELEASE-HANDOFF.md`, `docs/HANDOFF.md`, `docs/UI-QUALITY-REPORT.md`, and the worktree README. | Live verification evidence recorded above; no production assignment was created, changed, or published during verification. Documentation closure is complete. The only remaining gate is Section 9's old-app legacy retirement: put `/Users/anthony/Projects/worship-duty-app` into read-only legacy-warning mode, hold it for one full published schedule cycle, then redirect to https://lvzion.vercel.app/worship. |
