# LV Zion Study Rooms — Unified Scheduler and Priority Overrides

## Summary

LV Zion becomes the only Study Rooms scheduler. The old Firebase app remains authoritative until every approved feature is built behind disabled flags, tested, migrated, and enabled in one controlled cutover.

The revised app will:

- Evolve the approved Open Span design into one full-day vertical schedule with sticky headers.
- Restore actual booking, My Reservations, history, cancellation, End Early, coordinator management, and the lobby display.
- Add priority overrides, priority waitlists, optional check-in, extensions, transfers, calendar export, reminders, resource descriptions, and issue reporting.
- Show unsigned visitors only generic **Open/Reserved** information.
- Update all boards automatically within 10 seconds.
- Remove the four-reservations-per-day cap.

Durable plan target: [PLAN-ROOMS-UNIFICATION.md](/Users/anthony/Projects/preaching/docs/PLAN-ROOMS-UNIFICATION.md).

## Decisions Locked

### Normal scheduling

- Eligible dates remain the next Tuesday and Saturday.
- Operating hours remain 10:00 AM–11:00 PM in 30-minute increments.
- Service blocks, closures, inactive resources, and actual unit conflicts remain absolute.
- Members may create unlimited reservations.
- Each reservation covers one resource: Study Room, Whiteboard, or TV.
- The booking flow will not suggest bundling or “Add another.”
- Unit selection defaults to any available unit, with optional numbered-unit preference.
- The app may offer an alternative unit but never silently substitute the requested unit.
- Concise resource features determine equivalence; restore Large/Vertical whiteboard and matching-podium information.
- Rooms-approved accounts book; other signed-in users receive a one-tap Rooms access-request path.

### Priority ladder

| Priority | Purposes |
| --- | --- |
| 1 — Highest | Contact |
| 2 | New Member |
| 3 | Meeting |
| 4 | Group Study, Study Member, Other |

- A routine Meeting may displace a Group Study or Study Member reservation.
- Priority applies only to confirmed member reservations—not services, closures, maintenance/safety holds, inactive units, or operating rules.

### Override workflow

- Show equivalent units and nearby times before opening the override form.
- Members request for themselves; coordinators may request on behalf of another approved member.
- Require category, short operational reason, why the exact slot matters, and confirmation that alternatives do not work.
- Prohibit contact names, phone numbers, study details, and other sensitive information in override reasons.
- The existing reservation remains confirmed until a coordinator approves a specific resolution.
- Any coordinator may decide, but nobody may approve an override that benefits themselves.
- Coordinators may correct a mistaken priority with a written reason; preserve both classifications and notify the requester.
- Compare all active requests for the same capacity before deciding.
- Higher priority normally leads. Equal-priority displacement requires an exceptional need and written justification.
- Use the least-disruptive resolution: truly equivalent unit, useful shortening, then full cancellation.
- An equivalent same-time move can take effect immediately with notice.
- A non-equivalent replacement requires owner acceptance, but refusal or silence does not veto an audited shortening or cancellation.
- There is no cutoff. Overrides may occur up to the start time.
- Overrides within two hours show a strong warning and send push plus in-app alerts.
- Failed/unavailable push delivery does not block the override; prominently flag the failure to coordinators.
- The displaced member sees the priority category and requester’s abbreviated name, but not private reasons.
- Recovery offers equivalent resources and nearby times with the original purpose prefilled.
- If the winning requester cancels, offer the original slot to the displaced member for 15 minutes or until start time.
- One administrator appeal is available with new information. The administrator cannot benefit from the outcome, and the original decision remains effective unless a conflict-safe reversal is possible.
- Only administrators may temporarily suspend override-request privileges for repeated misuse; ordinary booking remains available.
- Provide a private operations summary without public or named leaderboards.

### Day-of and convenience behavior

- Optional **I’m here** check-in; after 15 minutes, coordinators see “not checked in,” but nothing is cancelled.
- No no-show tracking, penalties, or inferred attendance history.
- Owners may extend in 30-minute increments if the same unit remains open.
- Opt-in push reminders default to 30 minutes before the reservation.
- Privacy-safe Add to Calendar includes time/resource; purpose is included only by explicit choice.
- Reservation transfer requires acceptance by another Rooms-approved member.
- Members may submit text-only resource problems. Coordinators may acknowledge them, but issue reports do not change availability; existing manual coordinator holds remain separate.
- No recurring reservations or saved booking templates.
- My Reservations shows upcoming items plus collapsed recent 90-day history.
- Member Home shows two abbreviated recent activity updates.

### Priority waitlist

- Members may join a priority waitlist instead of requesting displacement.
- Use the same four-level priority mapping.
- Highest priority receives the first offer; ties use earliest waitlist-request time.
- Each offer holds the opening for 15 minutes or until start time, then advances automatically.
- Restoration owed to a previously displaced member takes precedence over the waitlist.
- Joining a waitlist does not create a reservation or count against anything.
- Push failure does not freeze the queue.

## Interfaces and Data Contract

- Add `RoomsAppMode = "public" | "access-request" | "member" | "coordinator"`.
- Add server-derived `RoomPriorityLevel = 1 | 2 | 3 | 4`; clients never submit arbitrary numeric priority.
- New reservations accept one `resourceType` and optional `preferredUnitId`. Preserve imported legacy bundles as history, but never create new bundles.
- Remove the member reservation-count guard while retaining dates, hours, service blocks, and unit-conflict enforcement.
- Add additive migrations after migration 026; never rewrite migration 026.
- Persist access requests, override requests/decisions/appeals, waitlist entries/offers, transfers, check-ins, issue reports, resource feature tags, notification outcomes, and restoration holds.
- Keep audits append-only. Sensitive coordinator reasons stay server-only and out of public snapshots, URLs, push payloads, logs, and calendar exports.
- Public snapshot returns only dates, units, services/closures, and generic Open/Reserved occupancy.
- Signed-in shared snapshots use abbreviated names and safe purpose labels. Owners and coordinators receive their authorized detail.
- Add conflict-checked endpoints for override submission/decision/appeal, waitlist join/claim/withdrawal, check-in, extension, transfer, issue reporting, access requests, and full coordinator edits.
- Reuse the existing app push infrastructure with generic lock-screen copy such as “Your Study Rooms reservation changed.”
- Add separate disabled production flags for member booking, priority workflows, and day-of enhancements. All three enable together at cutover.
- Preserve the username/email plus password sign-in. Remove all stale passkey/step-up wording.

## Implementation Sections

### Section 1 — Persist the Contract and Approve the Revised Open Span Journeys

Setup: frontier · high (fallback: balanced · high) · Lane: Codex · Review: Sol (Opus waived by Anthony)<br>
Claude: Opus 5 · high — waived by Anthony: “No opus needed”<br>
Codex: gpt-5.6-sol · high (fallback: gpt-5.6-terra · high)<br>
Antigravity: gemini-3.1-pro-high · high (fallback: gemini-3.6-flash-high · high)<br>
Agents: `executor_luna` as the bounded single writer; no fan-out.

- Save this plan, decisions log, and empty Build log.
- Produce clickable phone and desktop journeys for public, access request, booking, override, displacement/recovery, waitlist, My Reservations, and coordinator operations.
- Use the existing LV Zion visual language and approved Open Span direction.
- Show one full-day vertical timeline with sticky resource/time headers and remove duplicate internal/global chrome.
- Preserve old approved references; freeze the new work as a numbered revision only after Anthony approves it.
- Update design, user-journey, and quality-contract documentation.
- Acceptance: every visible action works in the prototype, privacy states are accurate, and Anthony approves the complete phone/desktop journey.

## Frozen design targets

Status: **COMPLETE — APPROVED VISUAL TARGET AND FROZEN REVISION 4**.
Reference commit: `8c775fbc97812f63d6ba6faefe287f606574cb56`.

- **Target ID / direction:** `open-span-unified-scheduler-revision-4`, the
  approved Open Span evolution; rationale and visual rules live in
  [DESIGN.md](DESIGN.md) and [ROOMS-DESIGN-DIRECTIONS.md](ROOMS-DESIGN-DIRECTIONS.md).
- **Owner approval:** Anthony, 2026-08-10, `approvalRevision: 4`. Anthony
  explicitly waived Opus review with “No opus needed”; Sol’s independent
  correction verification remains APPROVED.
- **Clickable source:** local-only
  `http://127.0.0.1:3021/rooms-unification-preview`, guarded by
  `assertPreviewRouteAvailable()`, with a deterministic fictional fixture using
  the eligible Tuesday/August 11 and Saturday/August 15 states. It covers
  availability, public Open/Reserved, access request, booking, override,
  displacement/recovery, waitlist, My Reservations, coordinator operations, and
  empty/loading/error/success states without production data or writes.
- **Fidelity contract:**
  [rooms-unification-design-fidelity.config.mjs](../rooms-unification-design-fidelity.config.mjs)
  captures canonical 390 × 844 phone and 1440 × 900 desktop cases, all required
  primary/decisive/empty/loading/error/success roles, and no masks. The separate
  `/rooms-preview?...` targets are deterministic future implementation mappings;
  they must never be replaced with the source route to hide a mismatch.
- **Approval package:**
  `tests/rooms-unification-design-fidelity/approved/manifest.json` and its PNG
  references (15 cases, each with a SHA-256 hash), generated only by
  `npm run design:rooms:unification:approve`. Post-commit integrity verification
  passes all 15 manifest/reference hashes at commit
  `8c775fbc97812f63d6ba6faefe287f606574cb56`; `design:review` report generation
  also passes. The deliberately separate legacy `/rooms-preview?...` targets
  currently differ by 3.173%–17.229%; this is the open Sections 2–7
  implementation target, not a Section 1 failure.
- **Allowed deviations:** accessibility-only corrections may improve keyboard
  focus, screen-reader names, contrast, reduced motion, and zoom behavior when
  they preserve the approved Open Span hierarchy, privacy states, timeline
  geometry, labels, and action order. Record each such correction in the Build
  log; any visual-direction or workflow change requires Anthony re-review.
- **Revision rule:** keep Revision 3 Open Span/Quiet Ledger/Service-Day
  references intact. Any material change to this target requires Anthony to
  re-review, a new approval note/revision, and a new package; this Section 1
  target does not authorize production implementation.

### Section 2 — Access, Resource, and Scheduling Foundations

Setup: frontier · xhigh (fallback: frontier · high) · Lane: Claude — Anthony-authorized takeover for review, corrections, and closure · Review: Sol + fresh Opus<br>
Claude: Opus 5 · xhigh (fallback: Opus 5 · high)<br>
Codex: gpt-5.6-sol · xhigh (fallback: gpt-5.6-terra · high)<br>
Antigravity: gemini-3.1-pro-high · high (fallback: gemini-3.6-flash-high · high)<br>
Agents: Claude is the single writer for accepted corrections; use a fresh read-only Opus reviewer and the completed Sol review; no fan-out.

- Add module-access requests and administrator review.
- Add resource feature metadata and restore known Whiteboard/Podium traits.
- Convert new writes to one resource per reservation with optional numbered-unit preference.
- Remove the four-per-day limit.
- Add privacy-specific public/member/owner/coordinator projections.
- Preserve Postgres race protection and serialize server database reads because the pool maximum is one.
- Add feature flags, immutable audits, and safe activity/history projections.
- Acceptance: access boundaries, unlimited counts, date/hour/service rules, optional-unit behavior, and privacy projections pass integration tests.

### Section 3 — Public and Member Scheduler

Setup: frontier · high (fallback: balanced · high) · Lane: Codex — Anthony-authorized continuation in this chat · Review: Sol + fresh Opus<br>
Claude: Opus 5 · high (fallback: Sonnet 5 · high)<br>
Codex: gpt-5.6-sol · high (fallback: gpt-5.6-terra · high)<br>
Antigravity: gemini-3.1-pro-high · high (fallback: gemini-3.6-flash-high · high)<br>
Agents: Claude as the single writer; fresh read-only Sol and Opus reviewers; no fan-out.

- Replace the dead-loop “Sign in to book” behavior with public, access-request, and authenticated member modes.
- Implement the approved full-day schedule, two eligible dates, service bands, resource features, and optional preferred-unit booking.
- Add exact ending, purpose/details, confirmation, success, two recent updates, My Reservations, history, cancellation, and End Early.
- Make unsigned boards Open/Reserved only and signed-in shared boards abbreviated.
- Acceptance: complete desktop and phone journeys work without misleading actions or hidden booking dead ends.

### Section 4 — Priority Override Engine

Setup: frontier · xhigh (fallback: frontier · high) · Lane: Claude · Review: Sol + fresh Opus<br>
Claude: Opus 5 · xhigh (fallback: Opus 5 · high)<br>
Codex: gpt-5.6-sol · xhigh (fallback: gpt-5.6-terra · high)<br>
Antigravity: gemini-3.1-pro-high · high (fallback: gemini-3.6-flash-high · high)<br>
Agents: Claude as the single writer; fresh read-only Sol and Opus reviewers; no fan-out.

- Implement the locked priority mapping, alternative search, request form, competing-request comparison, coordinator decisions, reclassification, and self-approval prohibition.
- Apply equivalent move, shortening, cancellation, recovery, restoration, and expiry rules transactionally.
- Add equal-priority exceptional-need handling, one administrator appeal, misuse flags/suspensions, and permanent audit evidence.
- Ensure concurrent decisions cannot allocate the same resource or displace the wrong version of a reservation.
- Acceptance: every higher/equal/lower-priority scenario, self-interest case, last-minute decision, push-failure state, appeal, and cancellation restoration behaves exactly as locked.

### Section 5 — Day-of Reservation Tools

Setup: frontier · high (fallback: balanced · high) · Lane: Claude · Review: Sol + fresh Opus<br>
Claude: Opus 5 · high (fallback: Sonnet 5 · high)<br>
Codex: gpt-5.6-sol · high (fallback: gpt-5.6-terra · high)<br>
Antigravity: gemini-3.1-pro-high · high (fallback: gemini-3.6-flash-high · high)<br>
Agents: Claude as the single writer; fresh read-only Sol and Opus reviewers; no fan-out.

- Add optional check-in and coordinator-only unchecked status without no-show history.
- Add conflict-safe one-tap extension.
- Add opt-in reminders, privacy-safe calendar export, and accepted ownership transfer.
- Add text-only resource issue reporting and coordinator acknowledgement; do not connect reports to availability.
- Acceptance: tools work on phone/desktop, never expose private details, and never alter bookings based on missing check-in or issue reports.

### Section 6 — Priority Waitlist, Push, and Live Updates

Setup: gpt-5.6-sol · max planning; executor_luna / gpt-5.6-luna · max implementation (fallback: gpt-5.6-terra · high) · Lane: Codex · Review: Sol only — Anthony waived Opus on 2026-08-14<br>
Claude: Opus 5 · xhigh (fallback: Opus 5 · high) — not selected for this section<br>
Codex: gpt-5.6-sol · max planning; executor_luna / gpt-5.6-luna · max implementation (fallback: gpt-5.6-terra · high)<br>
Antigravity: gemini-3.1-pro-high · high (fallback: gemini-3.6-flash-high · high)<br>
Agents: `executor_luna` as the bounded single writer; no fan-out. Fresh read-only Sol review only.

- Implement priority/FIFO waitlist order, 15-minute claims, automatic advancement, withdrawal, expiry, and restoration precedence.
- Reuse privacy-safe Web Push for overrides, waitlist offers, restoration, transfers, and optional reminders.
- Update public, member, lobby, and coordinator boards within 10 seconds.
- Show last-updated and stale/offline states; never claim stale data is live.
- Acceptance: concurrent openings produce one valid offer, push failures advance correctly, and boards converge within 10 seconds.

### Section 7 — Coordinator Operations Console

Setup: frontier · high (fallback: balanced · high) · Lane: Claude · Review: Sol + fresh Opus<br>
Claude: Opus 5 · high (fallback: Sonnet 5 · high)<br>
Codex: gpt-5.6-sol · high (fallback: gpt-5.6-terra · high)<br>
Antigravity: gemini-3.1-pro-high · high (fallback: gemini-3.6-flash-high · high)<br>
Agents: Claude as the single writer; fresh read-only Sol and Opus reviewers; no fan-out.

- Build the full-day operational map and queues for access, overrides, appeals, waitlists, transfers, issues, and push failures.
- Allow audited edits to time, numbered unit, owner, purpose, encrypted private note, holds, and coordinator appointments.
- Add the private operations summary: queue age, outcomes by category, last-minute changes, push failures, restorations, and misuse flags.
- Keep issue acknowledgement separate from manual resource holds.
- Acceptance: coordinators can resolve every operational state without exposing private data or bypassing hard scheduling boundaries.

### Section 8 — Old Scheduler Retirement and Migration Rehearsal

Setup: frontier · xhigh (fallback: frontier · high) · Lane: Claude · Review: Sol + fresh Opus<br>
Claude: Opus 5 · xhigh (fallback: Opus 5 · high)<br>
Codex: gpt-5.6-sol · xhigh (fallback: gpt-5.6-terra · high)<br>
Antigravity: gemini-3.1-pro-high · high (fallback: gemini-3.6-flash-high · high)<br>
Agents: Claude as the single writer across explicitly assigned files; fresh read-only Sol and Opus reviewers; no fan-out.

- Work in both [preaching](/Users/anthony/Projects/preaching) and [study-room-scheduler](/Users/anthony/Projects/study-room-scheduler); add project instructions to the old repository before editing it.
- Add a server-enforced Firebase write kill switch, retirement shell, service-worker cache-version retirement, and redirect plan.
- Rehearse freeze/export/import/reconciliation repeatedly with checksums, counts, conflict reports, owner linking, unclaimed history, and encrypted backups.
- Verify cached old clients cannot continue creating Firebase reservations after the kill switch.
- Keep production flags disabled and old writes authoritative during rehearsal.
- Acceptance: rehearsal is idempotent, every source row is accounted for, stale clients cannot write after freeze, and rollback steps are proven.

### Section 9 — Controlled Cutover, Verification, and Handoff

Setup: frontier · xhigh (fallback: frontier · high) · Lane: Claude · Review: Sol + fresh Opus<br>
Claude: Opus 5 · xhigh (fallback: Opus 5 · high)<br>
Codex: gpt-5.6-sol · xhigh (fallback: gpt-5.6-terra · high)<br>
Antigravity: gemini-3.1-pro-high · high (fallback: gemini-3.6-flash-high · high)<br>
Agents: Claude owns cutover and verification, with one bounded Claude writer for corrections and fresh read-only Sol and Opus reviewers; no fan-out.

- Reconcile the active Worship/auth work first and protect all unrelated dirty files.
- Create the Rooms implementation branch/worktree from the then-current verified main.
- Freeze old Firebase writes, take final backups, run the final import/reconciliation, enable all Rooms flags together, and redirect the old URL.
- Verify production as unsigned visitor, access requester, member, displaced member, coordinator, administrator, lobby display, installed PWA, and stale old client.
- Roll back by disabling LV Zion write flags while preserving data. Re-enable old writes only after proving LV Zion accepted no conflicting writes.
- Update README, USER-MANUAL, SETUP-GUIDE, HANDOFF, release runbook, project map, live links, migration evidence, and Build log.
- Acceptance: the LV Zion scheduler is the single source of truth, the old URL safely retires, production passes all gates, backups are verified, and no split-brain write path remains.

## Test Plan

- Unit tests for priority mapping, privacy projections, date/time policy, unlimited counts, equivalent-resource matching, expiry, waitlist order, and recovery precedence.
- Database integration tests for concurrent booking, override, extension, restoration, transfer, waitlist claims, append-only audits, encryption, authorization, and version conflicts.
- API tests for every role, feature-flag state, malformed/sensitive request content, self-approval, appeals, suspensions, and generic push payloads.
- Playwright journeys on phone and desktop for public viewing, access request, booking, override, displacement, restoration, waitlist, check-in, extension, transfer, issues, calendar, and coordinator operations.
- Design fidelity against Anthony-approved frozen references; WCAG 2.2 AA keyboard, focus, contrast, zoom, motion, and screen-reader checks.
- Live-update tests proving convergence within 10 seconds and honest stale/offline behavior.
- Migration tests covering all old records, legacy bundles, owner linking, unclaimed history, conflict handling, retries, checksums, and cached Firebase clients.
- Full TypeScript, ESLint, Vitest, production build, database migration verification, dependency audit, performance checks, and independent Sol + Opus review before cutover.

## Accepted Risks and Deliberate Exclusions

- Last-minute overrides may take effect even when push fails.
- Coordinators may displace equal-priority bookings using documented judgment.
- Meetings outrank Group Study and Study Member reservations.
- Issue reports do not close a known-broken resource; coordinators must create a separate manual hold.
- There is no no-show tracking or automatic release.
- There are no reservation-count limits, recurring series, saved templates, resource bundles, or “Add another” shortcut.
- Public visitors receive no names or purposes.
- Full functionality is required before cutover, knowingly extending the dual-system period.
- The old approved design references remain preserved; revised references cannot be substituted merely to hide implementation mismatches.

## Build Log

Implementation mode: **Steps**—one numbered section per fresh task. Anthony transferred all remaining work to Claude on August 11, 2026, then directly asked Codex to finish the existing Section 2 task on August 13, 2026.

- **Section 1 — COMPLETE (2026-08-11):** the durable contract, fictional privacy-safe prototype, direct-query preview route, design candidate manifest, focused contract config, focused Playwright spec, and frozen Revision 4 approval package are present. The correction pass includes actor-boundary clamping, real alternative preselection, service-aware extension behavior, conflict-checked coordinator edits, recoverable-day switching, pressed-state accessibility semantics, and a resource-complete coordinator map for rooms, whiteboards, and TVs. The frozen package is committed at `8c775fbc97812f63d6ba6faefe287f606574cb56`.
- **Validation status (final current evidence after the focus fix):** TypeScript, targeted ESLint, and `git diff --check` PASS; isolated Next 16.2.11 Webpack production build (31 pages) PASS; design contract PASS; Playwright 28/28 desktop+phone PASS, including multi-surface Axe, keyboard, 320px, and resource-map coverage; final screenshots inspected; fresh Sol correction verification APPROVED. Anthony explicitly approved the complete phone/desktop unified Rooms prototype on August 10, 2026 and waived Opus review with “No opus needed.” Post-commit integrity verification passes all 15 manifest/reference hashes; the deliberate legacy `/rooms-preview?...` implementation comparison is expected to differ by 3.173%–17.229%, and `design:review` report generation PASS. Those mismatches are the open Sections 2–7 implementation target, not a Section 1 failure. No production changes were made.
- **Protected work:** unrelated Worship/auth changes, existing Open Span/Quiet Ledger/Service-Day references, Firebase/Vercel configuration, and the pre-existing `docs/UI-QUALITY-REPORT.md` edit remain preserved. Section 2 changes and the Section 3 scheduler are local to the approved Rooms production/test surface; no Section 4 or later-section workflow was started.
- **Section 2 — REVIEWED AND CLOSED LOCALLY (2026-08-14):** the existing Section 2 implementation was independently reviewed by Sol and retained with five accepted corrections: schedule-block writes now share the per-date booking lock; all child kill switches accept only their documented canonical environment names; new multi-resource rows cannot spoof `legacy_bundle` unless they are Firebase imports; the public scheduler projection includes every resource type, feature metadata, service bands, and generic closures; and the handoff now distinguishes the live public read board from disabled child writes. It adds additive Partner migration `039` (schema `1039`) for access requests, resource feature tags, schedule blocks, preferred unit metadata, and legacy-bundle preservation; pre-auth route boundaries, access-request submission/admin review with append-only Rooms audits, one-resource new writes with optional preferred-unit behavior, unlimited member counts, service/date/hour/overlap enforcement, privacy-specific public/member/owner/coordinator projections, safe activity/history, feature-tag projections, and the Firebase importer guard/legacy marker. All new reservation writes remain behind disabled child flags; old Firebase remains authoritative and no production deployment or migration has occurred.
- **Section 2 validation (2026-08-14):** focused Rooms/migration coverage `4 files / 37 tests PASS`; Firebase importer coverage `1 file / 14 tests PASS`; non-incremental TypeScript, targeted lint, and `git diff --check` pass after the Section 3 edits. Repository-wide Vitest is `64/65 files PASS, 513/516 tests PASS`: the only three failures remain in unchanged `src/lib/public-schedule-adapters.test.ts`, whose fixtures are pinned to expired `2026-08-08` and `2026-08-11` dates. The adapter and its test remain byte-for-byte unchanged.
- **Review/status:** the previously recorded fresh `reviewer_terra` correction review and controller Sol review passed with no blocker. A fresh required Opus review was attempted in read-only plan mode and remains blocked because the local `claude` CLI returned `Not logged in · Please run /login`. The unrelated pre-existing `docs/UI-QUALITY-REPORT.md` edit remains preserved. Section 2 is committed as `95aa34f` and pushed to the non-deploying branch; no production deployment, migration apply, flag enablement, Firebase retirement, or cutover action has occurred.
- **Lane continuation (2026-08-13):** Anthony directly asked Codex to finish this existing Section 2 task on the non-deploying branch. This supersedes the earlier Claude-only closure handoff for this section; no runtime is working on Rooms concurrently.
- **Section 3 lane continuation (2026-08-14):** Anthony directly asked Codex to review Section 2 and continue Section 3 in this same chat, followed by “Complete.” Codex is the single writer for this continuation on the non-deploying branch; Section 4 is explicitly out of scope. Opus remains unavailable because the local Claude CLI is not authenticated; the independent Sol review is complete.
- **Section 3 — IMPLEMENTED LOCALLY (2026-08-14):** `/rooms` now selects public, signed-in access-request, and Rooms-approved member modes from the current session. The scheduler carries two eligible dates, resource tabs for rooms/whiteboards/TVs, feature labels, service/closure bands, public Open/Reserved privacy, full-day starts, exact ending, purpose/details, preferred unit, confirmation/success, My Reservations, history, two recent updates, cancellation, and End Early. A public snapshot route supports date changes without authentication, and the deterministic `/rooms-preview` target uses the same scheduler for Section 3 states while preserving the coordinator and later-workflow preview paths.
- **Section 3 validation (2026-08-14):** production Webpack build PASS with `/api/rooms/public-snapshot`; dedicated Section 3 Playwright `6/6` desktop+phone PASS with public privacy, access request, date navigation, booking, My Reservations, overflow, and serious Axe coverage; existing Rooms preview suite `8/8` PASS, including TV privacy/offline and coordinator references. Migration ordering/check and rehearsal PASS. No production server, database, flag, Firebase, or deployment state was changed.
- **Section 3 lane switch and blocker fixes (2026-08-14):** Anthony assigned the correction pass to Claude ("claude fix"), so the lane moved Codex→Claude for this work; Claude is the single writer and no runtime is working on Rooms concurrently. An independent review of the Section 3 scheduler raised two release blockers, both now fixed in `src/components/rooms/RoomsSchedulerApp.tsx`. (1) My Reservations rendered only one card, so a member's second and later spans — which the plan deliberately allows and `getRoomsSnapshot` already returns — were invisible and uncancellable; every owned reservation now renders its own card with its own Cancel and End Early controls, upcoming spans first, cancelled rows kept in place without controls, and busy state tracked per reservation so one card saving never disables another. (2) The scheduler generated a fresh random `Idempotency-Key` for every mutation and passed it as a header, which overrode the stable signature-derived key in `src/lib/partner/client-http.ts` and let a double-tapped Confirm create two bookings; the caller-set header is removed from the reservation, cancel, end-early, and access-request calls (matching `RoomsApp.tsx`), `mutationKey()` is deleted, re-entry guards were added to the submit and per-reservation handlers, and Confirm/Cancel/End Early are disabled while their request is in flight.
- **Section 3 blocker validation (2026-08-14):** new `src/components/rooms/RoomsSchedulerApp.test.tsx` (jsdom component harness, matching `src/lib/use-web-share.test.tsx`) covers multi-card rendering with per-card controls, the double-tap Confirm issuing exactly one request, and the reservation POST carrying partnerFetch's stable key; each new test was confirmed to fail against the original defects. `npx vitest run src/components/rooms src/lib/rooms` PASS `7 files / 37 tests`; `npx tsc --noEmit --incremental false -p tsconfig.json` PASS; `git diff --check` clean. Supporting edits: a `.reservationList` column plus disabled-state rules in `src/components/rooms/design/rooms-unified-prototype.module.css`, and `tests/e2e/rooms-scheduler-section3.spec.ts` updated because two Cancel buttons now exist and each carries its own accessible name. Changes are uncommitted in the working tree; no build, lint, deploy, migration, or Firebase action was run, and the member-booking flag stays OFF until Anthony flips it.

- **Lane switch to Claude and merge to main (2026-08-14, evening):** Anthony
  directed "merge everything, Claude take over and finish." Claude (Fable
  coordinator) is now the implementation lane for the remaining sections.
  Sections 1–3 had already reached `origin/main`; this pass merged the two
  remaining stranded commits — the historical handoff doc reference fix from
  `codex/section9-skill-reference` and the `useOnline`/`useSyncExternalStore`
  public-Rooms server-render fix from `Lovelace/bold-germain-fae8e7` — into
  `main`, verified (full Vitest, ESLint, non-incremental TypeScript, Webpack
  production build), and pushed, which deploys. Migration `039` remains
  unapplied in production and every child write flag remains off, so the
  deployed Section 2–3 code stays inert by design; old Firebase remains
  authoritative for reservations. An in-flight Section 3 polish (double-submit
  guards in `RoomsSchedulerApp.tsx`) exists uncommitted in the primary
  worktree and stays owned by its session; it was not touched or merged here.

- **Section 4 — IMPLEMENTED AND REVIEWED (2026-08-14, branch `claude/rooms-section-4`, not merged):**
  the Priority Override Engine is complete behind the disabled
  `ROOMS_PRIORITY_WORKFLOWS_ENABLED` child flag. Claude lane (Fable
  coordinator dispatching an Opus 5 single writer). Additive migration
  `040_rooms_priority_overrides.sql` (schema `1040`) adds nine RLS-protected
  tables — override requests (immutable original priority plus effective
  priority and preserved corrected classification), append-only decisions with
  competing-request comparison evidence, replacement offers, restoration
  holds, appeals (`UNIQUE` one per request), append-only reclassifications,
  admin-only suspensions, and privacy-safe notifications with per-channel
  delivery outcomes — with status-transition whitelists, terminal-row
  immutability, append-only and `BEFORE TRUNCATE` guards. `src/lib/rooms/`
  gains `priority.ts` (server-derived `RoomPriorityLevel` 1–4,
  sensitive-content screening), `overrides.ts` (submission, alternatives,
  decision with server-enforced least-disruptive ladder, equal-priority
  exceptional-need gate, benefit prohibitions including on-behalf submitters
  and competing requesters, appeals with conflict-safe-only reversal,
  suspensions, restoration, recovery), `notifications.ts` (post-commit push
  seam; failure never blocks an override), `internals.ts` (extraction from
  `service.ts`, verified byte-identical, plus restoration-hold capacity
  blocking), and 12 flag-gated API routes. Concurrency: request/offer/
  reservation/schedule/capacity lock order, reservation `version` checks under
  `FOR UPDATE`, per-unit GiST exclusion as backstop; decisions and offer
  acceptance reject once the target has started and re-compare competition.
- **Section 4 review (2026-08-14):** independent Sol (Codex `gpt-5.6-sol`,
  xhigh, read-only) and fresh Opus reviews ran on the full diff; 24 findings
  triaged, 17 accepted and fixed (suspension-lifecycle lockout, declined-offer
  acceptance, server-side ladder enforcement with a new optional requested
  sub-window on submission, restoration holds now excluding booking capacity
  for non-beneficiaries, appeal-reversal geometry, benefit-test gaps,
  post-start boundary, migration-guard tightening, and more). A second
  read-only Opus pass on the fix delta confirmed 8/10 areas (flag-off booking
  path proven byte-identical) and raised two blockers — sensitive-content
  false positives on real church vocabulary and a request/offer lock-order
  inversion — both fixed with the church-vocabulary exempt list, date-form
  exclusion, and a shared `rooms-override-request` advisory lock heading both
  transactions.
- **Section 4 validation (2026-08-14):** focused rooms suite 86 tests PASS;
  full `npx vitest run` 73 files / 628 tests PASS; ESLint 0 errors;
  non-incremental `tsc` clean; `migrate:partner:check` 41 ordered migrations
  and `rehearse` from empty PASS; `next build --webpack` PASS (31 pages, 12
  new routes). Under parallel load the worship `roster-lifecycle` and
  `song-ingest` integration files flaked twice and passed 51/51 in isolation;
  both are untouched by this diff. No deploy, no production migration, no
  flag change, no Firebase action; old Firebase remains authoritative.
- **Section 4 recorded notes (deliberate, no code):** (1) deploying this code
  requires migration `040` applied to the production database first — same
  sequencing rule as Section 2's `1039` bump; do not merge to `main` before
  applying `040`. (2) `exceptional_justification` is permanent append-only
  audit evidence by design. (3) Suspensions have no maximum duration —
  Anthony's call if "temporary" needs a cap. (4) The `restoration_hold_failed`
  audit record has no coordinator-facing reader until Section 7's console; a
  process death between a cancellation commit and its hold write loses the
  hold silently (inherent to post-commit compensation). (5) A coordinator who
  filed an on-behalf request cannot decide competitors for the same capacity;
  with only two involved coordinators a third manager or admin must decide —
  deliberate widening of the self-approval rule. (6) A shortening releases the
  tail beyond the requester's window (single-span reservations cannot split);
  the member is told their retained window. (7) The post-start boundary uses
  the strict reading: no mutation of an in-progress reservation, including
  shortening its remaining time — flagged in case Anthony wants the looser
  reading. (8) The PGlite adapter cannot reproduce a true Postgres deadlock,
  so the N2 fix is proven structurally (single lock order) and pinned by a
  contract test. (9) The sensitive-content screen stays deliberately coarse;
  coordinator review is the real control. (10) Sol also flagged that member
  UI surfaces (override form, recovery screens) are not in this section —
  they belong to Sections 5–7 per the section split.

- **Section 5 — IMPLEMENTED AND REVIEWED (2026-08-14, branch
  `claude/rooms-section-5`):** the day-of reservation tools are complete behind the disabled
  `ROOMS_DAY_OF_ENHANCEMENTS_ENABLED` child flag. Additive migration
  `041_rooms_day_of_tools.sql` (schema `1041`) adds six RLS-protected tables —
  check-ins (one per reservation, append-only), extensions (append-only
  evidence with a 30-minute-increment CHECK), reminder preferences (the one
  member-editable row, with immutable ownership), calendar-export evidence
  (append-only, recording only whether the owner chose to include their
  purpose), transfer offers (status-transition whitelist, immutable terms,
  one pending offer per reservation), and text-only issue reports (open →
  acknowledged only, immutable report text) — each with `BEFORE TRUNCATE`
  guards and explicit `REVOKE`. It also widens the `rooms_notifications` kind
  whitelist for the six Section 5 kinds. `src/lib/rooms/day-of.ts` carries all
  server logic; `internals.ts` gains `unitIsOpenForWindow` (the extension's
  availability question, reusing the same allocation + restoration-hold reads
  `assignUnit` uses) and the shared `requireRoomsApprovedMember` moved out of
  `overrides.ts`. Twelve flag-gated API routes plus the member scheduler
  surface (`RoomsSchedulerApp.tsx`, My Reservations) complete the section;
  coordinator data — unchecked status, the issue queue, transfer visibility —
  is exposed only through API/projections, with the console left to Section 7.
- **⚠️ SECTION 5 DEPLOY ORDER — READ BEFORE ANY MERGE:** migration `041` MUST
  be applied to the production database BEFORE this branch reaches `main`.
  This is not the usual "nice to sequence it" note. `REQUIRED_ROOMS_SCHEMA_VERSION`
  is now `1041`, and that gate is checked on EVERY Study Rooms read, including
  the public board and the lobby TV. Merging the code without the migration
  makes all of Study Rooms throw — **the disabled child flags do not protect
  you**, because the schema gate runs before any flag is consulted. Same rule
  for `039` and `040`, which also remain unapplied. Apply `039`, `040`, `041`,
  in that order, then merge.
- **Section 5 recorded notes (deliberate):** (1) an extension raises
  `original_ends_at` as well as `ends_at`, because migration 026 requires
  `original_ends_at >= ends_at` and End Early measures against it; `GREATEST`
  keeps a previously shortened reservation's longer original span. (2)
  `offered_to_user_id` is optional: an open offer may be accepted by any
  Rooms-approved member, a directed offer only by the named one. The locked
  decision says "acceptance by another Rooms-approved member" without naming a
  recipient, so both shapes are supported and the member UI offers the open
  form (a member directory is coordinator surface, Section 7). (3) The calendar
  export is a POST, not a GET, so building it passes `partnerRoute`'s
  same-origin check before it records privacy evidence. (4) Check-in relaxes
  the post-start boundary by nature and extension does so deliberately (end
  only, never the start, never after the reservation ended); transfers keep
  Section 4's strict reading and are refused once the slot has started. (5)
  Day-of controls are guarded per reservation card, so a saving control blocks
  the rest of that card but no other card. (6) Reminder delivery is the
  Section 4 notification seam only — `deliverDueRoomReminders` records and
  attempts, and real Web Push remains Section 6. A stale preference cannot
  fire, because the sweep requires the preference to still belong to the
  current owner of a still-confirmed, not-yet-started reservation. (7)
  **Coordinator check-in status is SAME-DAY ONLY, by design.** It is a
  deliberate capability reduction, not an oversight or a missing feature:
  serving any date would let a coordinator walk back through past Tuesdays and
  Saturdays and reconstruct exactly the attendance history the plan forbids —
  "no no-show tracking, penalties, or inferred attendance." The route defaults
  to today and the service rejects every other date, so absence is unreadable
  the moment the day ends. **Section 7's operations console must not quietly
  re-add a date picker for this view.** Any change here needs Anthony's
  explicit decision, because it reverses a locked privacy decision.
- **Section 5 review and fix pass (2026-08-14):** independent Sol (Codex,
  read-only) and a fresh adversarial Opus pass both returned CHANGES REQUIRED;
  all 22 findings were accepted and fixed in one pass, each with a binding
  test. Blockers: coordinator check-in status is pinned to the current Las
  Vegas day so historical absence is underivable (there is no no-show history,
  and this surface can no longer compute one); `unitIsOpenForWindow` now tests
  the unit's `active` flag, so an extension cannot walk into a deactivated
  room; `version` is REQUIRED on extension and transfer-offer creation instead
  of silently optional; the reservation advisory lock now precedes the
  `FOR UPDATE` row lock in EVERY mutator — End Early had them inverted against
  Section 5's extension, a real cross-instance deadlock — pinned by a contract
  test that records both advisory and row locks and asserts the two paths
  agree; the reminder opt-in gained a real production caller
  (`/api/internal/rooms-reminders`, CRON_SECRET bearer, auth-before-flag so it
  leaks nothing) plus honest member-facing copy; and stale transfer offers are
  now filtered out of every inbox and superseded on the next offer, instead of
  sitting in the unique pending index forever with an Accept that could only
  409. Majors: the reminder sweep re-checks reservation status, owner, and
  start time inside the per-reminder transaction under the reservation lock;
  the coordinator acknowledgement note no longer reaches `rooms_audit_events`.
  Minors and hardening: failed issue reports keep the member's typed text;
  extension is exactly one 30-minute increment per call; the directed-transfer
  recipient lookup returns one generic `transfer_recipient_invalid` so it
  cannot be walked as a membership oracle; the two SSR list reads gained
  recency windows and LIMITs; `lockHeld` makes the availability helper's
  contract explicit; the calendar download surfaces the server's real message;
  the extension-unavailable reason is visible text with `aria-describedby`
  rather than a phone-invisible `title`; migration `041` gained a directed-
  offer acceptance guard and a resource-unit foreign key; ICS escaping covers a
  lone `\r` and folding counts UTF-8 octets; a repeat check-in returns 200; the
  check-ins route validates its date parameter; the client projection no longer
  carries the transfer recipient's id.
- **Section 5 review closure — APPROVED (2026-08-14):** independent Sol (Codex
  `gpt-5.6-sol`, high, read-only) and a fresh adversarial Opus review both ran
  on the full diff; 22 findings were accepted and fixed in one pass. A second
  read-only Opus confirmation pass on the fix delta verified all 17 substantive
  findings CONFIRMED FIXED, audited the now-unified advisory-before-row lock
  order across every reservation mutator, cleared the transfer-supersede path
  and the internal reminder route for abuse, and returned **APPROVED** with
  three minors. Those three are fixed in this final pass: the check-ins route
  defaults to today rather than the next eligible booking day (the old default
  400'd on every non-operating day); the reminder caveat is now persistent text
  beside an enabled reminder instead of only a transient save notice; and the
  same-day-only check-in decision is recorded above as deliberate. No finding
  from any reviewer was disputed or skipped.
- **Section 5 validation (2026-08-14, final):** focused
  `vitest run src/lib/rooms src/components/rooms` **12 files / 136 tests PASS**
  — 26 day-of integration tests, 6 new migration-guard tests, 10 of the 14
  scheduler UI tests, a 2-test route-binding suite that calls every Section 5
  handler unsigned with the flag off and demands 404 rather than 401, and a
  2-test check-ins date-default suite. Full repository `vitest run` **75 files
  / 670 tests PASS** (measured before this final three-minor pass, which added
  4 tests and touched no other suite); ESLint
  **0 errors**; non-incremental `tsc` clean; `migrate:partner:check` 42 ordered
  migrations and `migrate:partner:rehearse` from empty PASS;
  `next build --webpack` PASS; `git diff --check` clean. An earlier run's two
  worship flakes (`roster-lifecycle`, `song-ingest`) passed 51/51 in isolation
  and passed in the final full run; both files are untouched by this diff, and
  this matches the Section 4 pattern under parallel load. No deploy, no
  production migration, no flag change, no Firebase action.
- **Sections 4–5 production integration (2026-08-14):** Anthony chose the
  integrate-first route and explicitly waived a new Opus release review. A fresh
  Sol-only release review returned **APPROVED — GO**. The exact candidate
  (`98265fd` → `b04d121` → `565a925`) passed the full repository suite **76 files /
  674 tests**, focused Rooms **12 files / 136 tests** after one transient
  load-sensitive timing rerun, TypeScript, ESLint (**0 errors; 2 existing design
  warnings**), all 42 ordered migration checks, empty migration rehearsal, the
  31-page Webpack production build, and `git diff --check`.
- **Production migration evidence (2026-08-14):** a fresh encrypted backup
  completed **7/7** and Google Drive verified **110 encrypted files**. The
  canonical single-connection runner then applied `039` → `040` → `041` before
  the code release. Production is schema `1041` with 42 contiguous ordered
  ledger rows and exact new checksums `9422c75e…`, `e79fe7ee…`, and
  `58d98f0b…`. All 18 new tables have RLS enabled and zero browser-role grants;
  the ten expected resource feature tags exist, every new workflow table began
  empty, all constraints validate, and the six profiles / 18 reservations / 18
  allocations / 12 resource units / 18 Rooms audits remained unchanged.
- **Release boundary (2026-08-14):** the two reviewed section commits were
  fast-forwarded onto local `main` after the database verification and are
  shipped by this release's single `main` push. The three production child flag
  names remain absent, so member booking, priority workflows, and day-of tools
  remain invisible. Old Firebase remains authoritative; no cutover, flag flip,
  or Firebase change occurred.
- **Section 6 Codex lane kickoff (2026-08-14):** Anthony approved the replacement
  execution block for this section: `gpt-5.6-sol · max` planning, one bounded
  `executor_luna / gpt-5.6-luna · max` implementation capsule, Codex lane, and
  fresh Sol-only review. Anthony explicitly waived Opus on 2026-08-14. Work uses
  the normal local project folder on branch `codex/rooms-section-6`; no worktree
  or fan-out is authorized. Production flags, Firebase, cutover, and deployment
  remain outside this section.
- **Section 6 — IMPLEMENTED LOCALLY (2026-08-15, branch-only):** additive Partner
  migration `042_rooms_waitlist_push_live_updates.sql` raises the schema gate to
  `1042`, adds server-only waitlist entries/offers and module-scoped Rooms push
  subscriptions, and hardens the immutable schedule-lock helper. Waitlist offers
  use server-derived priority then FIFO, 15-minute/start-time deadlines,
  restoration precedence, advisory/day/capacity locks, unique pending-capacity
  backstops, pass/withdraw/expiry, and automatic advancement. The authenticated
  `/api/internal/rooms-reminders` sweep now processes reminder leads and waitlist
  expiry sequentially. The production Supabase Cron/Vault/`pg_net` job is configured
  at one-minute cadence but remains intentionally dormant while the child flags are
  absent: its first verified request returned the expected `404 not_found`. Push delivery
  uses the encrypted existing VAPID transport with generic module-safe payloads,
  dead-subscription revocation, independent Rooms consent, and no browser-wide
  unsubscribe. Member waitlist/offers, public/member/lobby/coordinator polling,
  last-verified timestamps, stale/offline/reconnecting states, and the fixed
  service-worker destination allow-list are covered by binding tests. Public and TV
  SQL projections omit names and purposes structurally, not only by redaction.
- **Section 6 advisor decision (2026-08-15):** Supabase's expected INFO notices
  for server-only RLS tables remain accepted. The one WARN on
  `public.rooms_schedule_block_lock()` is not materially exploitable today: it is
  default `SECURITY INVOKER`, the table has no browser grants, and the body calls
  only `pg_catalog` built-ins. We still pinned its `search_path` to the empty path
  in additive migration `042` (039 remains immutable) and added a regression test
  proving the `proconfig` pin and trigger locking behavior. The four new 042 trigger
  helpers are pinned the same way to avoid introducing mutable-path warnings.
- **Section 6 validation (2026-08-15):** Rooms suite `15 files / 163 tests PASS`;
  full repository Vitest `79 files / 701 tests PASS`; route, migration, push/privacy,
  waitlist concurrency/state-machine, member inbox, sequential-poll, stale/offline,
  and fixed-service-worker bindings are included. Non-incremental TypeScript PASS;
  ESLint PASS with only the two pre-existing design config warnings; migration
  order/rehearsal PASS (`43` ordered Partner migrations); explicit Webpack production
  build PASS; Rooms Playwright desktop/phone/Axe/offline journey PASS (`8/8`).
  Frozen design verify recorded the existing target/reference fixture/date mismatch
  (15 cases over the one-percent threshold); design review still generated its
  report successfully. Performance verification stopped at the pre-existing invalid
  `coldStart.measuredOn` config before starting a server. At this validation
  checkpoint, repeat Sol review and production scheduling were still the controller
  gate. Migration 042 is not applied to production; flags remain absent; Firebase
  remains authoritative; no deploy, merge, or cutover occurred.
- **Section 6 Sol correction capsule (2026-08-15):** the fresh Sol review returned
  `CHANGES_REQUIRED`, not approval. The bounded follow-up keeps restoration expiry
  and waitlist advancement in one locked transaction for both cron and late claim,
  records one durable advancement row per released capacity unit (so two openings
  in one span cannot collapse), and enqueues cancellation/end-early releases in
  the booking transaction before best-effort post-commit delivery. Push consent and
  the read-only coordinator board now follow the priority-or-day-of capability;
  single-flight schedule/private-waitlist/lobby/coordinator polling prevents
  overlapping max:1 reads. The correction is still branch-only and awaits the
  controller's repeat Sol review; production schema remains `1041`, flags remain
  absent, and no cron/deploy/merge/cutover occurred.
- **Section 6 correction verification (2026-08-15):** focused correction bindings
  and the full Vitest rerun remain green at `79 files / 701 tests`; the Rooms
  subset is `15 files / 163 tests`. The initial member verification now uses one
  deferred schedule-then-private-waitlist cycle, and coordinator reads use the
  narrow OR-flagged live projection without private notes or member-directory
  queries. Non-incremental TypeScript, ESLint, migration check/rehearsal, and
  the Webpack build also pass.
  Direct Rooms browser coverage is `8/8`; the package wrapper's Turbopack build
  remains a pre-existing timeout. Design fidelity verify records the known
  approved-target/reference fixture/date mismatch (all 15 cases exceed the
  one-percent threshold) and review exits `0`; performance remains blocked before
  server startup by the existing invalid `coldStart.measuredOn` value. These
  harness limitations are recorded rather than changed in Section 6. This checkpoint
  preceded the final release review; no production schema, deployment, merge,
  cutover, or flag change occurred.
- **Section 6 final release confirmation (2026-08-15):** fresh Sol-only review is
  **APPROVED — GO**; Anthony's Opus waiver from August 14 remains in force. Production
  remains deliberately dark: Supabase project `cvuwdlmlukepwfffpgdu` is schema
  `1041`, migration `042` is not applied, and all three Rooms child flags remain
  absent. Vault contains one cron secret. Supabase Cron job `2`,
  `lv-zion-rooms-reminders`, is owned by `postgres` and runs at `* * * * *` through
  the existing Vault/`pg_net` GET pattern. Its first verified run (`cron.job_run_details`
  run `4228`, 2026-08-15 09:34:00Z) completed with `1 row`; response `4229` was
  `404`, `timed_out=false`, body code `not_found`, which is the expected dormant
  response while both child flags are off. Firebase remains authoritative; no
  deploy, merge, cutover, or flag change occurred. Section 7 is next and has not
  started. The known design target/reference fixture/date mismatch and the
  pre-server `coldStart.measuredOn` performance harness limitation remain recorded.
- **Section 7 kickoff and lane switch (2026-08-19):** Anthony asked to start the
  next Rooms section and, on being told Section 6 was already complete, confirmed
  **Section 7** and chose the **Codex lane** (the plan's original Section 7 setup
  named the Claude lane; this switch is recorded here at the section boundary per
  policy). Execution block: planning `gpt-5.6-sol · max` (Fable coordinates from a
  Claude Code chat through the `codex-dispatch` skill), one bounded
  `executor_luna / gpt-5.6-luna · max` implementation capsule (fallback:
  `gpt-5.6-terra · high`, reported not silent), no fan-out; review = read-only Sol
  critique of the work order plus a fresh read-only **Opus** code review of the
  diff (plan tier `Sol + Opus`; the Section 6 Opus waiver does not carry over).
  Work happens on new branch `codex/rooms-section-7`, cut from
  `codex/rooms-section-6` because Section 6 remains unmerged (migration `042`,
  schema gate `1042`); no worktree. Migration `042` is still not applied to
  production, all three child flags remain absent, cron stays dormant, Firebase
  remains authoritative; production schema, flags, Firebase, deploy, merge, and
  cutover remain outside Section 7. Housekeeping done at this boundary: the
  unrelated, uncommitted Worship monthly-roster Section 1 edits that had been made
  in this working tree on `codex/rooms-section-6` were moved to their own branch
  `codex/worship-monthly-roster` (cut from `main`, pushed) so the Rooms tree is
  clean; only `src/lib/worship/push.ts` differs between the two bases and the
  Worship change does not touch it. Section 7 implementation has not started.
- **Section 7 — IMPLEMENTED AND REVIEWED (2026-08-19, branch `codex/rooms-section-7`,
  not merged):** the Coordinator Operations Console is complete behind the existing
  coordinator seam (`priorityWorkflowsOrDayOf`). Codex lane, dispatched from a Claude
  Code chat through `codex-dispatch` (Fable coordinating; `executor_luna /
  gpt-5.6-luna · max` as the single writer across three sequential capsules: server,
  UI, corrections; no fallback was needed). Additive migration
  `043_rooms_coordinator_console.sql` (schema `1043`) adds `rooms_resource_holds`
  (unit-scoped manual coordinator holds — maintenance / safety / coordinator-reserved —
  with immutable terms, one-way ending, per-unit GiST exclusions, the 039-style
  per-day lock trigger, RLS/REVOKE, TRUNCATE guard) and append-only
  `rooms_push_follow_ups` (one resolution per notification, resolved requires a
  reason), and widens the notification-kind whitelist to 21 (`coordinator_reservation_edited`).
  Manual holds are **absolute**: `manualHoldBlocks` (no flag guard) now participates in
  `assignUnit`, `unitIsOpenForWindow`, and the override engine's `unitIsFree`, and
  holds render as generic "Reserved" on member, public, and TV boards. New
  `src/lib/rooms/console.ts` carries the map/queues/summary/members/detail reads and
  the audited mutators (same-date reservation edit of time/unit/owner/purpose/details
  with trigger-safe delete→update→insert allocation rewrite, encrypted private note
  upsert, hold create/end with generic conflict lists and waitlist release, push retry
  (60-second rate limit, one-time resolve), coordinator transfer revoke, waitlist
  sweep) behind 12 `/api/rooms/console/**` routes; the three hold list/detail/end
  routes gate on `STUDY_ROOMS_ENABLED` + manager only so holds stay endable with child
  flags off. `RoomsOperationsConsole.tsx` replaces the read-only Section 6 board on
  `/rooms` for managers: prototype-faithful hero → full-day map (resource tabs, sticky
  axes, full-width service bands, check-in badges from server state) → queue rail with
  PRIVATE SUMMARY and nine queues (Access, Priority overrides, Appeals, Waitlist,
  Transfers, Resource issues, Push failures, Restorations, Misuse) → queue detail →
  edit/hold panels; single-flight map (10 s) and queues (30 s) polling with
  generation+date matching and hidden-tab pause, fail-closed controls unless `live`,
  an explicit "Unverified" map state, and a new fictional preview at
  `/rooms-preview?role=coordinator&screen=console` (the frozen
  `?screen=manage` reference and `roomsPreviewSnapshot()` are byte-identical).
- **Section 7 deliberate decisions (recorded, no code):** (1) coordinator edits are
  same-date only — moving a booking to another day is an audited Cancel + Direct add;
  (2) the reservation row is immutable (note-only) once started, while a priority
  request targets it, while a transfer offer is pending, for legacy multi-resource
  bundles, and for legacy `blocked` reservations; (3) access review, appeal decisions,
  suspensions, and coordinator appointments stay admin-only (counts for every manager,
  actions for admins); (4) coordinators cannot force-expire a live waitlist offer or
  approve a transfer; they can run the sweep and revoke a pending offer with a reason;
  (5) holds never cancel or move bookings — conflicts are resolved first; the rollback
  runbook step for rolling code back past Section 7 is "end every active manual hold
  first", because Section 6 code ignores them; (6) `rooms_schedule_blocks` get no
  create/end UI this section (deferred); (7) the Section 4 note claiming a
  `restoration_hold_failed` audit exists was inaccurate — nothing writes it; the
  Restorations queue lists open restoration holds instead and no repair path was
  invented; (8) `listRoomOverrideQueue`'s Section 4 `pushFailures` field is left
  as-is; the console uses a stricter definition (failed/unavailable/stale-queued, no
  resolved follow-up), so the two counts may differ; (9) accepted `max: 1` residual:
  ~7 sequential reads per 10 s plus ~10 per 30 s per coordinator; (10) the
  `RecordingSql` lock-order contract test pins advisory → row → day → capacity for the
  edit, hold end, and push retry.
- **Section 7 review evidence:** plan-tier **Sol + Opus**. Sol (`gpt-5.6-sol · high`,
  read-only) critiqued the implementation specification and returned 20 material
  findings (6 blockers: holds missing from public/TV/member boards and the override
  engine, wrong column names, no waitlist release on edits, legacy bundles, an
  impossible stale-queued query, flag-off stranding); an Opus verification pass of the
  revision found 5 more blockers (cross-date UPDATE vs the `booking_date` CHECK, the
  026 allocation trigger vs the write order, a fifth `unitIsFree` call site, a
  lock-order contradiction, flag-gated holds defeating absolute safety holds). All 25
  were resolved in revision 3 before any code was written; none rejected. Capsule A
  reported its one honest blocker (026's `rooms_prepare_allocation` BEFORE trigger
  overwrites allocation times) and was resumed with the delete→update→insert sequence.
  Fresh read-only Opus code reviews of the server diff (4 majors: a reader for an audit
  nothing writes, an unauthorized broadening of `requireRoomsApprovedMember` across 11
  Section 4–6 call sites, a weakened `access.ts` gate, test gaps) and the UI diff (6
  majors: `suggestedEnd` never rendered, preview going stale after 15 s, preview date
  switch destroying the fixture, a tautological stale-response test, ended coordinator
  appointments shown active, restorations built on removed data) both returned CHANGES
  REQUIRED; one correction capsule fixed every S/U/P item; the Opus confirmation pass
  returned 24/25 RESOLVED with one test-strength item (U4) fixed by the coordinator and
  proven by mutation (guard removed → test fails). **Final verdict: APPROVED with no
  blocker/major open** — the three non-blocking notes (the now-unmounted
  `RoomsCoordinatorBoard.tsx` is a follow-up deletion; the band-occupant rule is
  verified by inspection only; a transient poll failure blanks the map to "Unverified"
  rather than keeping the last verified grid) are recorded here, not fixed.
- **Section 7 validation (2026-08-19, final):** Rooms `vitest run src/lib/rooms
  src/components/rooms` **17 files / 201 tests PASS**; full repository `vitest run`
  **79 files / 735 tests PASS + 1 skipped** with the known load-sensitive worship
  `song-ingest` file passing 25/25 in isolation (untouched by this diff, same pattern
  as Sections 4–6); non-incremental `tsc` clean; `eslint .` **0 errors** (the two
  pre-existing design-config warnings); `migrate:partner:check` **44** ordered
  migrations and `rehearse` from empty PASS; `next build --webpack` PASS; Rooms
  Playwright **10/10** (8 existing + the new console journey on desktop and phone with
  Axe serious/critical = none after a one-value contrast correction on the service-band
  caption, an accessibility-only allowed deviation); `git diff --check` clean. Harness
  limitations recorded, not fixed: legacy `rooms-design-fidelity` verify shows the
  same 7 member-screen mismatches (6–15 %) on the untouched baseline commit as on this
  tree (proven by a throwaway baseline worktree; `manage-desktop`, `loading`, `error`
  pass), the unification fixture/date mismatch persists (review report still generates),
  and `performance:verify` stops at the pre-existing invalid `coldStart.measuredOn`.
  Migration `042`/`043` are not applied to production; all three child flags remain
  absent; the cron stays dormant; Firebase remains authoritative; no deploy, merge, or
  cutover occurred.
- **Section 7 lane/workspace note (2026-08-19):** at kickoff a concurrent interactive
  Codex session (Worship "August 2026 Entry repair", Section 2) began writing into the
  normal project folder and committed onto the local `codex/rooms-section-7` branch
  (`b1eb2e1`). Anthony chose to move Rooms to a fresh clone: Section 7 was built,
  verified, and committed in `/Users/anthony/Projects/preaching-rooms-s7` on
  `codex/rooms-section-7` cut from the Section 6 tip `516ba0b` and pushed to origin.
  The main folder's local `codex/rooms-section-7` (with the Worship commit) therefore
  diverges from origin; that Worship commit belongs on a Worship branch and must not be
  pushed over the Rooms branch. Setup line was accurate (Luna · max single executor,
  Sol critique + Opus review); the split into three capsules and the fresh-clone
  workspace are the only deviations.

- **Owner directive (2026-08-19, Anthony, at the Section 7 → 8 boundary):** "Don't
  retire anything until it's 100% running." Nothing in the old Firebase scheduler is
  retired, redirected, frozen, or killed until the LV Zion scheduler is verified
  100% running in production. Section 8 is therefore rehearsal-only: the write kill
  switch ships disabled, the retirement shell and redirect stay unpublished, and
  Firebase remains authoritative; actual retirement is Section 9, after cutover
  verification. Branch housekeeping after Section 7: the normal folder's local
  `codex/rooms-section-7` was re-pointed to origin (`f0734e3`); the Worship commit
  `b1eb2e1` that had landed on it is preserved on
  `codex/worship-entry-repair-b1eb2e1-backup` (the Worship session now works on
  `codex/section-2-entry-repair`).

- **Section 8 — IMPLEMENTED AND REVIEWED, REHEARSAL ONLY (2026-08-19, not merged, nothing deployed):**
  Claude lane (Fable coordinating; Opus 5 single writer per the setup line; read-only
  explorer agents for grounding only). Two branches, both pushed, neither merged:
  `claude/rooms-section-8` in this repository (commits `c9d7860` → `ff8bdec` →
  `10fffc9`, cut from `origin/codex/rooms-section-7` `7d76ac0`) and
  `claude/rooms-section-8-retirement-rehearsal` in
  `/Users/anthony/Projects/study-room-scheduler` (commits `1081187` → `f8d1371` →
  `1622ac5`, cut from its `main` `3d932e5`; the plan-required `AGENTS.md` project
  instructions were added there before any edit). **The owner directive was honored
  end-to-end: no deploy of any kind in either repository, no Firebase rules/functions/
  hosting change reached production, no freeze document exists, no Supabase change
  (production stays schema `1041`, migrations `042`/`043` still unapplied, child flags
  absent, cron dormant), and https://lvrooms.web.app is untouched and authoritative.**
  Deliverables: (1) a server-enforced Firebase write kill switch that SHIPS DISABLED —
  one `app/writeFreeze` document (strict boolean, absent today) read inside every
  mutating Cloud Function transaction plus a `writesFrozen()` gate on the one direct
  client write (owner cancellation) in `firestore.rules`; admin sessions and rate-limit
  state stay deliberately unguarded so admins can read during a freeze; the flip tool
  `tools/freeze.mjs` is emulator-first and refuses production without
  `--allow-production` + `--project lvz-rooms` + `STUDY_ROOMS_FREEZE_CONFIRM=lvz-rooms`.
  (2) The retirement shell and service-worker cache retirement, built and tested but
  NOT published: `cutover/sw.js` (served as `/sw.js` only by `firebase.cutover.json`)
  deletes every `srs-v*` cache, unregisters, and reloads clients onto the redirect
  shell; `firebase.json` now ignores `cutover/**` and `tools/**` so no ordinary deploy
  can publish them (binding test). (3) The redirect plan as a document only:
  `docs/RETIREMENT-PLAN.md` in the old repository, including the honest record that
  the `/cutover/` notice page has been quietly reachable since the deliberate Aug 1
  compatibility work (`c0430c8`) and that `firebase.cutover.json` was used once in the
  Aug 1 cutover/rollback drill. (4) The offline migration rehearsal
  (`npm run rooms:migrate:rehearse`, `scripts/rehearse-rooms-migration.mjs` + fictional
  fixture): freeze instant required explicitly (embedded `frozenAt` wins over
  `--frozen-at`), per-document and manifest checksums over the importer's own
  normalization (every supported export shape), complete row accounting with an
  independent structural count (input = eligible + ignored, eligible = inserted +
  unchanged = linked + unmatched + ambiguous), owner linking and unclaimed history
  verified in-database, legacy bundles preserved, idempotent second apply, drift
  (`changed_duplicate`) refusal, allocation-conflict abort with no partial writes, a
  database EXCLUDE backstop asserting raw SQLSTATE `23P01` through the production
  error mapping, documented rollback (DELETE imported reservations; allocations
  cascade; append-only audits persist) proven with a clean re-import, two-cycle
  repeatability convergence, and an AES-256-GCM encrypted backup round trip — the
  name-bearing reconciliation report exists ONLY inside the sealed envelope, stdout
  carries counts alone, and an external (real) export is refused unless the real
  32-byte `LV_ZION_BACKUP_ENCRYPTION_KEY_V1` is set. The importer gained exported
  seams (`normalizedDocuments`, `applyImportInTransaction`, `mapImportDatabaseError`,
  `loadState`, `insertRecord`, `stableJson`) and a per-run audit nonce so a
  rollback re-import appends fresh audit evidence instead of colliding; flag-off
  behavior is unchanged (no `src/` or migration files touched; **no migration 044 —
  deliberate: nothing schema-shaped was needed and 026–043 stay untouched**).
- **Section 8 review evidence (plan tier Sol + fresh Opus, both fresh and read-only):**
  initial Sol critique returned 5 material findings and a fresh Opus code review of
  both diffs returned 7 (including the pre-existing live `/cutover/` exposure and the
  hosting ignore gap) — all 12 accepted and fixed across two fix commits, none
  disputed; a Sol confirmation pass returned **APPROVED** (every finding CONFIRMED
  FIXED, no new findings) and, after it raised two last items (a tautological
  cross-check and two record inaccuracies, both fixed), the final read-only Opus
  confirmation returned **APPROVED**. Recorded caveat from that final pass: the
  independent row-count assertion is drift protection — today the raw walk and the
  importer agree by construction, and the pathological inputs fail earlier with
  their own errors.
- **Section 8 validation (2026-08-19, final trees):** preaching — full `vitest run`
  **82 files / 749 tests PASS** (an earlier mid-section run showed only the known
  load-sensitive worship `roster-lifecycle`/`song-ingest` flakes, which passed
  26/26 and 25/25 in isolation; both files untouched); scripts subset 44/44; Rooms
  subset **221 tests PASS**; non-incremental `tsc` clean (after clearing a stale
  `.next` from the other session's branch); `eslint .` 0 errors (2 pre-existing
  design-config warnings); `migrate:partner:check` **44** ordered and `rehearse`
  from empty PASS; `next build --webpack` PASS; Rooms Playwright **10/10**;
  rehearsal CLI passes all ten phases. Old repository — root suite 18, cutover 7,
  functions 21, and the emulator suites (Firestore emulator via `emulators:exec`,
  Temurin JDK at `~/tools/jdk`) rules 9 + freeze-writes 6 PASS, three consecutive
  clean runs after serializing the two suites into separate emulator projects;
  `ui-smoke` PASS. The stale-client acceptance is proven server-side: the real
  client SDK against the real rules cannot create (always) or cancel (while frozen),
  the real function write paths refuse submit/end-early/cleanup while frozen — with
  the freeze read inside each write transaction so a mid-flight flip retries and
  refuses — the onCall wrapper answers frozen submissions with the read-only message
  before touching the shared per-address rate counter, and lifting the freeze
  restores writes immediately (switch rollback proof). Design-fidelity and
  performance harnesses were not run: no UI surface changed; the known Section 7
  limitations (legacy member-screen mismatches identical on baseline, the
  unification fixture/date mismatch, invalid `coldStart.measuredOn`, the
  load-sensitive `song-ingest` flake) remain recorded, not fixed.
- **Section 8 workspace note:** the normal folder was on the idle Worship checkout
  (`codex/section-2-entry-repair`, clean at `5ffaaf1`) at kickoff; Section 8 worked
  on its own branch in this folder per the kickoff and checked the Worship branch
  back out, clean and untouched, at close. Setup line was accurate (Opus 5 · xhigh,
  Claude single writer, Sol + fresh Opus). The open Sections 6–7 release-route
  decision (apply `042` then `043` to production before any merge to `main`, as
  Sections 4–5 were sequenced) remains Anthony's and was not acted on.

## Next Action

Next up: **Section 9 — Controlled Cutover, Verification, and Handoff** (plan lane
Claude; Anthony may switch at the boundary). Start it only in a fresh chat with the
kickoff prompt, and ONLY after Anthony confirms the LV Zion scheduler is verified
100% running in production and gives the cutover go — the owner directive above
stands, and Section 8 retired nothing: the kill switch ships disabled, the
retirement shell/redirect stay unpublished, and Firebase remains authoritative.
Sections 6–8 are complete but unmerged: `codex/rooms-section-7` (origin) carries
migrations `042`/`043`, `claude/rooms-section-8` (origin) stacks the rehearsal on
top, and `claude/rooms-section-8-retirement-rehearsal` (origin, old repository)
carries the switch and shell. Production is schema `1041`, all child flags remain
absent, the cron is dormant. Before or at the start of Section 9, Anthony must
decide the Sections 6–8 release route (apply `042` then `043` to production before
any merge to `main`, exactly as Sections 4–5 were sequenced) and the old-repo
deploy sequencing in `study-room-scheduler/docs/RETIREMENT-PLAN.md`. No deployment,
merge, redirect, retirement, or cutover is authorized until then.

The Section 6 execution block and three inherited Section 5 handoffs below are
retained as historical evidence for the completed unit.

**Section 6 execution block**

- Planning: `gpt-5.6-sol · max`
- Implementation: `executor_luna / gpt-5.6-luna · max`
- Lane: `Codex`
- Review: `Sol only` — Anthony waived Opus on August 14, 2026
- Agents: `executor_luna` single executor; no fan-out

**Section 6 inherits three concrete Section 5 handoffs:**

1. **Schedule the reminder sweep.** `/api/internal/rooms-reminders` exists and
   works (CRON_SECRET bearer, same shape as `/api/partner/reminders/process`,
   idempotent). It needs a schedule fine-grained enough to honour the 10/15/30/
   60/120-minute lead times — **Vercel crons on this plan are daily and cannot
   do it**, so use the Supabase Cron path the partner reminder processor
   already uses.
2. **Real Web Push delivery.** Section 5 routes every reminder, transfer, and
   acknowledgement through the Section 4 notification seam, which currently
   records every push as `unavailable`. Wire the real transport with the
   generic lock-screen copy.
3. **Retire the reminder caveat copy (completed in Section 6).** The enabled
   reminder control now uses the encrypted Rooms transport, so the launch-pending
   sentence and its two binding assertions were removed from the scheduler UI and
   test suite.

Old Firebase remains authoritative, child write flags remain off, and no
cutover work is authorized yet.
