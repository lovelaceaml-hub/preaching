# Preaching Partner Scheduling — Research and Implementation Plan

**Status:** Planned, not implemented

**Prepared:** July 18, 2026

**Live app remains unchanged:** https://lv-preaching.vercel.app

## Outcome

Expand the existing Prime Time sign-up app into a roster-based partner scheduler where:

- A group leader sees all members in both operational groups inside the leader's age cohort and pairs them intentionally.
- A brother sees both groups and the published schedule inside his own age cohort, confirms or declines only his own assignments, and never receives another cohort's names or totals.
- The overseer sees and manages every cohort.
- The Monday–Thursday week answers what needs attention; each daily view answers who is preaching, where, when, with whom, and whether both people confirmed.

This is not a visual reskin. The current app has no roster, real identity, role, cohort, pair, confirmation, or audit record; its public dated-signups endpoint currently returns every name/group. Privacy must be rebuilt at the server/data layer before the new views can be trusted.

## Glossary and required decisions

- **Age cohort:** The privacy boundary. A user never discovers another cohort unless the user is the overseer.
- **Operational group:** One of exactly two roster groups inside a cohort; final church name pending.
- **Preaching team / pair:** Two people assigned together for a date, continuous time range, and place. This is not an operational group.
- **Brother/member:** Provisional name for an ordinary authenticated participant; exact eligible audience pending.
- **Group leader:** A scoped scheduler replacing the current all-powerful shared coordinator passcode.
- **Overseer:** The global role for every cohort and high-privilege administration.

The safest provisional model is:

```text
Age cohort (privacy boundary)
├── Operational group 1
└── Operational group 2
```

Leaders and brothers see both groups inside their cohort; the overseer sees all cohorts. Before production migration, church leadership must confirm:

1. The name of each age cohort and the two operational groups inside it.
2. How today's `Young Adult Male`, `Young Adult Female`, `Adult Male`, and `Adult Female` labels map into that structure.
3. Whether a leader may edit both groups or may edit only the leader's own group while viewing both.
4. Whether “brothers see both” includes only display names/published schedules (recommended) or any additional roster details. Contact details and private decline notes should remain restricted.

Also record these operating rules before the assignment schema is finalized:

- Whether “brothers” means every male member, appointed brothers, or another role, and what sisters/other current users should see.
- Whether leaders may pair across the two groups, and whether age or gender pairings have restrictions or preferences.
- Whether a pair stays together for one continuous evening range or may change every 30 minutes.
- Whether groups of three are allowed and who may approve them.
- Whether each assigned person confirms personally, a leader may confirm verbally on their behalf, or both.
- The weekly publish deadline, response deadline, reminder policy, and treatment of no response.
- Whether ordinary members continue submitting availability and requesting places, or leaders schedule directly from the roster.
- Whether English/Spanish remains only a language preference or affects scheduling.

No existing person or privilege should be inferred automatically from a free-text name, old device token, demographic label, or shared passcode.

### Decision register

Church leadership owns every item below. Each must be **Approved** in Phase 0 before the affected schema or workflow is implemented.

| Decision | Status | Required before |
| --- | --- | --- |
| Official cohort names and privacy boundaries | Pending | Membership schema/migration |
| Two operational group names per cohort and legacy-label mapping | Pending | Roster import/migration |
| Leader may edit both groups or only own group | Pending | Authorization policies |
| Meaning of “brothers” and visibility for sisters/other current users | Pending | Invitations/member views |
| Whether members see other people's response labels or only their own | Pending; recommended own response only | Published schedule/privacy views |
| Cross-group, age, gender, and family pairing rules | Pending | Assignment constraints |
| Pair lasts continuous range or may change per 30-minute slot | Pending | Assignment time model |
| Group-of-three rule and approver | Pending | Seat constraints |
| Personal versus leader-recorded verbal confirmation | Pending | Confirmation workflow |
| Publish/response deadlines, reminders, and no-response policy | Pending | Publication/notifications |
| Member-submitted availability/place requests versus leader scheduling | Pending | Availability workflow |
| Authentication method feasible for representative members | Pending | Auth implementation |
| English/Spanish as language only or scheduling dimension | Pending | Profile/group mapping |

## Role and permission matrix

| Capability | Brother/member | Group leader | Overseer |
| --- | --- | --- | --- |
| See own profile and assignments | Yes | Yes | Yes |
| See display-safe roster for both groups in own cohort | Yes | Yes | All cohorts |
| See published schedule for both groups in own cohort | Yes | Yes | All cohorts |
| See draft schedule and availability | Own only | Own cohort | All cohorts |
| Confirm/decline assignment | Own only | Own; verbal override only with reason | Any, audited override |
| Create/change/unpair/publish teams | No | Own cohort (provisional) | All cohorts |
| Manage cohort/team membership and roles | No | No | Yes |
| See contact details/private notes/audit | No | Only fields explicitly needed | Yes, least privilege |

Every protected response is scoped on the server. Unauthorized cohort identifiers return a generic not-found response; protected pages use `private, no-store`; cross-cohort counts, search suggestions, notifications, and exports are treated as data leaks too.

### Field-level visibility

| Field | Brother/member | Group leader | Overseer |
| --- | --- | --- | --- |
| Display name and operational group | Both groups in own cohort | Both groups in own cohort | All cohorts |
| Published date/time/place/partner | Own cohort | Own cohort | All cohorts |
| Confirmation/decline response label | Own response only pending approval | Authorized cohort | All cohorts |
| Draft schedule | Own invitation only if policy allows; recommended hidden | Authorized cohort | All cohorts |
| Availability status | Own only | Authorized cohort | All cohorts |
| Email/phone | Own only | Hidden by default; reveal only if reminder operations require it | Administrative access, audited |
| Decline reason/private note | Author and authorized leader handling replacement; hidden from partner/ordinary roster | Authorized cohort, need-to-know | All cohorts, audited |
| Audit actor and before/after details | No | Own actions and relevant schedule history only | Full audit |
| Notification content/delivery status | Own | Authorized cohort | All cohorts |

## Information architecture

### Brother/member

- **Today:** next assignment, partner, time, place, response; then today's published cohort schedule.
- **My week:** four-day strip and personal assignment cards.
- **Schedule:** published pairs for both permitted groups, filtered by day/group/place.
- **People:** display-safe roster for both groups.
- **Places:** preserve the existing directory and Maps links.

### Group leader

- **This week (home):** four day summaries with Scheduled, Awaiting, Declined, Unpaired, Conflict.
- **Day workspace:** pair cards and the exception queue; Today automatically emphasizes current/next teams.
- **People:** complete scoped roster, team, availability, current assignment, and filter/search.
- **Publish review:** exact changed pairs and unresolved warnings before sending the schedule.

### Overseer

- **All-cohort overview:** exception counts only until a cohort is opened.
- **Scoped leader workspace:** identical interactions after selecting a cohort.
- **Administration:** roster invitations, membership/role changes, inactive members, audit and migration exceptions.

## Scheduling state model

Keep these concepts separate:

1. **Availability:** Available, Unavailable, Unsure, or Unknown for each member/date/slot. Unknown is never treated as available.
2. **Assignment:** Draft → Published → Cancelled, with date, continuous time range, place, cohort, optional scheduling-group owner, creator, version, and timestamps. Each seat retains its member's roster-group snapshot so a permitted cross-group pair is unambiguous.
3. **Team seats:** Two explicit member IDs normally; a group of three is a deliberate exception with a reason. Two people merely sharing a location/slot are not automatically a pair.
4. **Member response:** Not sent → Awaiting response → Confirmed or Declined. A later decline preserves history and marks the assignment **Needs partner**.

**Needs partner**, **Ready**, and **Conflict** are derived readiness states, not destructive assignment statuses. Replacing a declined seat closes that seat version, links its replacement, and retains both responses.

Hard-block a member from overlapping active assignments or another cohort. Warn on partial availability overlap, unknown availability, pending response, unusual group of three, or last-minute change. Save the assignment and seats atomically; version checks handle two leaders editing at once.

## Data and authentication plan

### Identity

Use invited individual identities, secure HttpOnly cookie sessions, and overseer-managed membership. The exact method is a Phase 0 decision after testing representative members' access to email/phone and recovery needs. Prototype Supabase Auth email OTP/magic link first because the existing Supabase project can support it; compare a church-managed member PIN only if it can provide individual revocation, throttling, recovery, and equivalent security. Phone OTP requires explicit cost/consent approval. Do not allow self-selection of role, cohort, or team. Define invitation ownership, recovery, expired/replayed link handling, generic anti-enumeration messages, offboarding, session revocation, and stronger re-authentication/MFA where available for overseer privilege changes.

### Core tables

- `profiles`: stable user ID, display name, active state, language; do not store birth date.
- `cohorts`: privacy/age boundary.
- `teams`: exactly two active operational groups per cohort; roster membership, not necessarily pair ownership.
- `memberships`: user, cohort, team, role, effective dates.
- `availability`: user/date/slot/status and tightly restricted note.
- `assignments`: cohort/date/time/place/status/optional scheduling-group owner/creator/publisher/version. Do not force one roster group onto a cross-group pair.
- `assignment_members`: assignment/user/seat, roster-team snapshot, active/replaced/removed lifecycle, replacement link, response version, confirmation/responded time/recording actor.
- `audit_events`: append-only before/after events for membership, pairing, publication, response overrides, exports, and high-privilege actions.

Use versioned SQL migrations rather than adding more consequential runtime `CREATE/ALTER TABLE` statements. Keep local SQLite behavior in parity, but test production authorization against Postgres.

### Authorization

Implement central `requireUser()` and `authorize(action, resource)` helpers. Every repository query includes verified allowed cohort IDs; never accept actor ID, role, or cohort authority from the body. Use database RLS as defense in depth only after confirming the request connection uses verified JWT claims or a dedicated non-`BYPASSRLS` role—today's server pooler connection must not be assumed to make RLS effective.

## API plan

- `GET /api/me` — identity, role, permitted cohort IDs.
- `GET /api/cohorts` — permitted scopes only.
- `GET /api/cohorts/:id/members` — display-safe or leader roster based on role.
- `GET /api/calendar?from=&to=&cohortId=` — published member view or draft/availability leader view.
- `PUT /api/availability/:date/:slot` — own response only.
- `POST/PATCH /api/assignments` — scoped leader/overseer; transactionally validate membership, availability, time overlap, and permissions.
- `POST /api/assignments/:id/confirmation` — own response; a verbal override records who, method, and reason.
- `POST /api/cohorts/:cohortId/schedule-days/:date/publish` — atomically publish the reviewed cohort/day revision after server-side scope verification, set responses to Awaiting, and return an idempotency key plus exact notification results. Retrying the same revision cannot duplicate invitations.

Retire the public unscoped `GET /api/signups?date=` at cutover. Never place device tokens or personal identifiers in query strings.

## Screen and interaction specification

### Week overview

- Monday–Thursday strip with text counts for Unpaired, Awaiting, Declined, and Conflict.
- Scope control: fixed cohort; Both groups / Group 1 / Group 2. Only overseer sees a cohort switcher.
- Dominant action: **Pair people** when exceptions exist; **Review and publish** when drafts are ready.
- Complete state: **Ready** plus the number of published pairs; no celebratory emoji.

### Daily workspace

- Default sections: Needs attention, Current/next (Today only), Published pairs, Draft pairs.
- Each `PairCard` shows two named seats, a response label per seat, operational group, continuous time range, place, and visible Change/Unpair actions.
- Desktop uses week rail + schedule + exception/inspector rail. Phone uses one column and a staged full-screen pair flow.
- The default view omits empty locations; Places remains separately searchable.

### Pair builder

1. Choose the first member from Needs pairing or roster.
2. Choose a compatible partner, sorted by available/unpaired/conflict-free first. Disabled candidates state the reason.
3. Confirm overlapping time range and location.
4. Review and save draft; announce success and offer **Undo** / **Pair next**.

Never require drag-and-drop. If desktop drag is later added, every action also has a single-pointer button/list path.

### Brother confirmation

- Show exact partner/date/time/place before the decision.
- Primary: **Confirm I'm preaching**. Secondary: **I can't make it**.
- A decline reason is optional and private. Changing a response is allowed and audited.
- Network failure retains the attempted choice with Retry; success is announced to assistive technology.

## System states that must be designed and tested

- First roster with no members; member with no availability; day with no schedule.
- Loading and slow refresh; offline/retry; expired session; forbidden/not-found scope.
- Duplicate display names; long names; inactive/offboarded member.
- Partial availability overlap; no compatible partner; group of three.
- Pair saved by another leader; stale version; member becomes unavailable mid-flow.
- Awaiting response, confirmed, declined, changed after confirmation, cancelled.
- Draft schedule with warnings; publish success/failure; notification unavailable.
- Spanish copy expansion, 200% zoom/reflow, keyboard-only use, and reduced motion.

## Phased delivery and delegated work packages

One writer owns overlapping production files. Independent agents review each milestone with distinct requirements, security, and usability rubrics.

### Phase 0 — Confirm domain and acceptance contract

- **Product agent:** Resolve every decision-register item and update the product brief/journeys with real cohort, team, role, pairing, confirmation, deadline, and identity rules.
- **Design agent:** Turn the approved Week Command Board direction into complete phone and desktop journeys with realistic roster names and all core states.
- **Reviewer agent:** Check that every requested role and visibility rule appears in observable acceptance criteria.
- **Exit evidence:** Every decision row Approved; signed role/field matrix; roster source and legacy mapping; identity prototype completed by representative members; annotated wireframes for the full pair–publish–confirm loop.

### Phase 1 — Identity, roster, and privacy foundation

- **Backend/auth agent:** Add versioned Postgres/SQLite migrations, invited identities, secure sessions, profiles/cohorts/teams/memberships, scoped repositories, and defense-in-depth policies.
- **Roster UI agent:** Build overseer invitation/import/mapping and scoped People views without editing backend files owned by the backend agent.
- **Security reviewer:** Test direct HTTP access across every role × endpoint, guessed IDs, caches, sign-out, invitation/recovery, rate limits, and logs.
- **Exit evidence:** A brother cannot discover another cohort by UI or direct request; leader and overseer scopes are correct; roster import preview/rollback works.

### Phase 2 — Availability, assignments, and pairing

- **Data agent:** Add availability, assignments, seats, audit events, constraints, transactions, and optimistic versioning.
- **Leader UI agent:** Build Week overview, Day workspace, exception queue, and accessible Pair builder.
- **Accessibility reviewer:** Complete pairing with keyboard and phone without dragging; verify focus, labels, status messages, target size, reflow, and all failure states.
- **Exit evidence:** A leader pairs every eligible roster member, cannot create an overlap/cross-cohort pair, and recovers cleanly from a concurrent edit.

### Phase 3 — Publication and confirmation

- **Workflow agent:** Implement draft review, publish, member responses, decline/replacement behavior, and audit history.
- **Member UI agent:** Build Today/My week confirmation cards and published same-cohort schedule.
- **Reliability reviewer:** Test retry/idempotency, response changes, expired sessions, mid-flow updates, and no silent history loss.
- **Exit evidence:** Each member response is visible to the leader; a decline reopens Needs partner; no person receives or sees another cohort's assignment.

### Phase 4 — Migration and controlled rollout

- **Migration agent:** Back up Supabase, add new structures behind a flag, stage mappings, produce exception report, shadow-read comparisons, and rehearse restore.
- **QA agent:** Run Playwright/axe on desktop and phone plus manual first-use tests with 5–8 representative users.
- **Release reviewer:** Inspect schema/diff, privacy evidence, rollback evidence, docs, live smoke test, and production monitoring.
- **Exit evidence:** Reviewed zero-loss migration; old public endpoint disabled/scoped; shared passcode rotated; legacy device tokens expired; live role journeys pass.

### Phase 5 — Optional enhancements after adoption

Automatic pair suggestions, SMS reminders, casting lots, preaching counter, analytics, calendar feeds, and PWA/offline improvements. Each requires its own privacy/cost/operations decision and must not delay the core scheduling workflow.

## Migration and rollback

1. Export and restore-test an encrypted Supabase backup; capture counts/checksums.
2. Add new tables and APIs append-only behind a feature flag; leave legacy tables intact.
3. Choose a past/future cutoff; preserve each legacy row's original ID, name, group, device provenance hash, date, slot, location, and migration result.
4. Invite identities and explicitly map every member. Report duplicate names, multiple devices, unknown people, and unclear group mappings; never merge solely by normalized name.
5. Coalesce only consecutive slots with identical verified person, date, group, and location into a proposed continuous range while preserving source-row links. A null location becomes availability; a chosen location remains chosen-location provenance and is staged as a draft candidate.
6. Auto-propose a pair only for exactly two verified, eligible, same-cohort people with identical continuous overlap and place. Leave one person, more than two, partial overlap, duplicate, cross-cohort, or ambiguous rows for human review.
7. Reconcile source rows = migrated + explicitly excluded + unresolved; compare per-day/person/slot/location counts and publish example mappings in the migration report.
8. Shadow-read old/new dates and compare totals; run the full permission suite.
9. Cut over role by role; keep legacy records read-only for the rollback window.
10. Revoke the shared passcode, expire device tokens, remove unscoped endpoints, and purge secrets after retention approval.

## Research basis

- [Planning Center scheduler overview](https://pcoservices.zendesk.com/hc/en-us/articles/1260800165209-Introduction-for-schedulers) — team-scoped scheduling and requests.
- [Planning Center conflicts and blockouts](https://pcoservices.zendesk.com/hc/en-us/articles/204461360-Scheduling-conflicts-and-blockouts) — surface conflict-free people first and explain conflicts.
- [Planning Center schedule responses](https://pcoservices.zendesk.com/hc/en-us/articles/204460250-Manage-your-schedule) — per-assignment accept/decline states.
- [Microsoft Shifts schedule groups](https://support.microsoft.com/en-US/Teams/free/create-a-team-schedule-in-shifts) — explicit schedule groups and member assignment.
- [Microsoft Shifts schedule filters/conflicts](https://support.microsoft.com/en-gb/office/change-or-filter-the-schedule-view-in-shifts-863a9660-776d-4cba-81d1-631b27c91bcd) — day/week views and visible conflicts.
- [WCAG 2.2](https://www.w3.org/TR/WCAG22/) — focus, target size, non-drag alternatives, labels, errors, and status messages.
- [Supabase row-level security](https://supabase.com/docs/guides/database/postgres/row-level-security) and [RBAC/custom claims](https://supabase.com/docs/guides/database/postgres/custom-claims-and-role-based-access-control-rbac) — defense-in-depth authorization patterns.
- [Supabase passwordless email](https://supabase.com/docs/guides/auth/auth-email-passwordless), [sessions](https://supabase.com/docs/guides/auth/sessions), and [rate limits](https://supabase.com/docs/guides/auth/rate-limits) — identity prototype constraints, session behavior, and delivery/throttling limits.
- [OWASP Authentication](https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html) and [Session Management](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html) — generic errors, secure cookies, revocation, logging, and session lifecycle.
- [PostgreSQL constraints](https://www.postgresql.org/docs/current/ddl-constraints.html) — database enforcement for uniqueness/integrity.
- [Nielsen Norman Group usability testing overview](https://media.nngroup.com/media/articles/attachments/UsabilityTesting101_Letter_Size.pdf) — basis for 5–8 representative qualitative participants.

These sources inform patterns; the proposed church workflow and data model are product inferences grounded in this repository and Anthony's request.

## Release acceptance criteria

1. A leader can see every active member in both groups of the authorized cohort and intentionally form/change pairs.
2. A brother can see both groups' display-safe published schedule in his cohort, and no other cohort data by interface or direct API request.
3. The overseer can view and manage all cohorts with a clear active-scope indicator.
4. Week and daily views expose unpaired, awaiting, declined, conflict, draft, published, and confirmed states in text.
5. Each assignment has two explicit seats, date, continuous time range, location, creator, version, and per-member response.
6. Double-booking, cross-cohort pairing, unauthorized writes, and stale concurrent saves are rejected server-side.
7. Existing sign-ups and location data survive a restore-tested, reviewable migration with a rollback window.
8. The pair–publish–confirm journey passes phone, desktop, keyboard, 200% zoom, Spanish, axe, and manual no-instructions testing.
9. Documentation, private backup, audit events, monitoring, and live smoke tests are complete before release.

See `WIREFRAMES.md` for annotated phone/desktop layouts and `UI-QUALITY-REPORT.md` for the executable role × resource verification gate.
