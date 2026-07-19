# Preaching Partner Scheduling — Research and Implementation Plan

**Status:** Implemented and verified locally on `codex/partner-scheduling-app`; not deployed

**Prepared:** July 18, 2026

**Live app remains unchanged:** https://lv-preaching.vercel.app — deployment requires Anthony's approval

## Outcome

Expand the existing Prime Time sign-up app into a roster-based partner scheduler where:

- The app admin can create, rename, reorder, archive, and restore age groups; create any number of groups inside each age group; create smaller units inside groups; and appoint or replace group leaders.
- Each group leader manages membership for one assigned group, while seeing the display-safe roster and preaching schedule for every group in the same age group.
- Unit leaders manage a smaller unit inside their group and can invite members into that unit.
- Invitations carry the recipient's age group, group, optional unit, and role, so accepting an invite places the person automatically without asking them to choose their own scope.
- Same-group partners are preferred, but any two available members in the same age group may preach together, including members from different groups.
- On Saturday, leaders bring the age group's groups together to plan the coming Prime Time week: day, time, preaching partner, and location.
- During the week, each assigned member can confirm that they are still available and still going with the scheduled partner, or report that plans changed.
- The Monday–Thursday week answers what needs attention; each daily view answers who is preaching, where, when, with whom, and whether the pair is still confirmed.

This is not a visual reskin. The current app has no roster, real identity, invitation hierarchy, age-group/group/unit structure, pair, confirmation, or audit record; its public dated-signups endpoint currently returns every name/group. Privacy must be rebuilt at the server/data layer before the new views can be trusted.

## Confirmed organization model

- **Age group:** The privacy and visibility boundary, for example Male Adult, Female Adult, or Female Young Adult. A non-admin user never discovers another age group.
- **Group:** A flexible subdivision inside an age group. Each age group can have one, two, three, or any other practical number of groups.
- **Unit:** A smaller subdivision inside a group, led by a unit leader.
- **Preaching pair:** Two people assigned together for a date, continuous time range, and place. A pair can cross groups but cannot cross age groups.
- **App admin:** Global administrator who manages age groups, groups, units, leader appointments, roles, and configuration.
- **Group leader:** Appointed by the app admin to one group. Manages that group's roster and units; can see and schedule across the entire age group.
- **Unit leader:** Invited into one specific unit. Can invite and manage members inside that unit and assist with Saturday planning.
- **Member:** Joins through a scoped invite. Can see all groups in the assigned age group, post availability, see published schedules, and confirm personal assignments.

The confirmed hierarchy is:

```text
Age group (privacy boundary)
├── Group 1
│   ├── Unit A
│   └── Unit B
├── Group 2
└── Group 3
```

No existing person or privilege should be inferred automatically from a free-text name, old device token, demographic label, or shared passcode.

### Remaining configuration choices

These are app settings rather than blockers for the organization model:

| Setting | Safe default |
| --- | --- |
| Pair duration | One continuous time range; leaders may create a separate pair for another range |
| Group of three | Allowed only by a group leader or app admin, with a recorded reason |
| Saturday planning week | Saturday opens the next Monday–Thursday week |
| Member confirmation | Each member confirms personally; leader may record a verbal response with an audit note |
| Partner response visibility | A member sees their own response and the assigned partner's simple Confirmed/Awaiting/Changed state, not the whole age group's private responses |
| Availability posting | Members can post/update availability before or during Saturday planning; leaders may record a verbal update |
| Location choice | Leaders set the final location; member preferences remain advisory |
| Language | Profile preference only unless church leadership later makes it a scheduling rule |

## Role and permission matrix

| Capability | Member | Unit leader | Group leader | App admin |
| --- | --- | --- | --- | --- |
| See display-safe roster/schedule | All groups in own age group | All groups in own age group | All groups in own age group | All age groups |
| Post availability / confirm assignment | Own | Own | Own; may record verbal response in scope | Any, audited |
| Invite members | No | Into assigned unit only | Into assigned group; optional unit | Any configured scope |
| Invite/replace unit leaders | No | No | Units inside assigned group | Any unit |
| Create/archive/reorder units | No | No | Assigned group | Any group |
| Manage member placement | Own profile only | Assigned unit | Assigned group | Any age group/group/unit |
| Pair and schedule members | No | No; report unit availability/exceptions to group leader | Entire own age group | All age groups |
| Publish Saturday schedule | No | No | Own age group | Any age group |
| Create/archive/reorder age groups or groups | No | No | No | Yes |
| Appoint/replace group leaders | No | No | No | Yes |
| Manage roles, audit, exports, settings | No | No | Scoped history only | Yes |

Every protected response is scoped on the server. Unauthorized age-group identifiers return a generic not-found response; protected pages use `private, no-store`; cross-age-group names, counts, search suggestions, invitations, notifications, and exports are treated as data leaks too.

### Field-level visibility

| Field | Member | Unit leader | Group leader | App admin |
| --- | --- | --- | --- | --- |
| Display name, group, unit | All groups in own age group | All groups in own age group | All groups in own age group | All age groups |
| Published date/time/place/partner | Own age group | Own age group | Own age group | All age groups |
| Confirmation response label | Own and assigned partner's simple state | Own unit planning scope | Own age group | All age groups |
| Draft schedule | Hidden until published | Hidden; unit leaders provide availability/exceptions only | Own age group | All age groups |
| Availability status | Own only | Assigned unit | Own age group | All age groups |
| Email/phone | Own only | Hidden by default | Hidden by default; reveal only for approved reminder operations | Administrative access, audited |
| Decline reason/private note | Author only | Need-to-know inside unit | Need-to-know inside age group | All age groups, audited |
| Invitation status | Own invitation | Invitations created for own unit | Invitations for own group/units | All invitations |
| Audit actor and before/after details | No | Own invitation actions | Scoped schedule/membership history | Full audit |

## Information architecture

### Member

- **Today:** next assignment, partner, time, place, response; then today's published age-group schedule.
- **My week:** four-day strip and personal assignment cards.
- **Saturday plan:** post or update availability; assignments become visible after the leader publishes the week.
- **Schedule:** published pairs for every group in the member's age group, filtered by day/group/unit/place.
- **People:** display-safe roster for every group in the age group.
- **Places:** preserve the existing directory and Maps links.

### Unit leader

- **Unit:** members and pending invitations for the assigned unit.
- **Saturday plan:** unit availability and exceptions; report information to the group leader without editing draft pairs.
- **Invite:** create one-use member invites that automatically place recipients in the same age group, group, and unit.

### Group leader

- **Saturday planning (home on Saturday):** next week's four day summaries with Missing availability, Needs partner, Needs location, and Ready.
- **This week (home Sunday–Thursday):** Scheduled, Awaiting confirmation, Changed, Needs partner, and Conflict.
- **Day workspace:** pair cards and the exception queue; Today automatically emphasizes current/next pairs.
- **People:** all age-group members for scheduling; edit/invite/placement controls only for the leader's assigned group and its units.
- **Group setup:** create/reorder/archive units, appoint unit leaders, and monitor invitation acceptance inside the assigned group.
- **Publish review:** exact changed pairs and unresolved warnings before sending the schedule.

### App admin

- **All-age-group overview:** exception counts only until an age group is opened.
- **Organization:** add/rename/reorder/archive/restore age groups, groups, and units; groups are never hard-coded to a fixed count.
- **Leadership:** invite, appoint, replace, or remove group leaders; optionally invite a unit leader directly with age-group/group/unit scope.
- **Scoped planning workspace:** identical interactions after selecting an age group.
- **Administration:** invitation history, role/membership changes, inactive members, audit, and migration exceptions.

## Scheduling state model

Keep these concepts separate:

1. **Availability:** Available, Unavailable, Unsure, or Unknown for each member/date/slot, normally posted before or during Saturday planning. Unknown is never treated as available.
2. **Planning week:** Preparing → Saturday planning open → Published → In progress → Closed, keyed to the next Monday–Thursday range.
3. **Assignment:** Draft → Published → Changed → Cancelled, with planning week, date, continuous time range, place, age group, creator, version, and timestamps. Each seat retains its member's group/unit snapshot so a cross-group pair is unambiguous.
4. **Pair seats:** Two explicit member IDs normally; same-group candidates rank first, but any member in the same age group is eligible. A group of three is a deliberate exception with a reason.
5. **Weekday confirmation:** Not requested → Awaiting → Still available/going → Plans changed. A changed response preserves history and marks the assignment **Needs attention** or **Needs partner**.

**Needs partner**, **Ready**, and **Conflict** are derived readiness states, not destructive assignment statuses. Replacing a declined seat closes that seat version, links its replacement, and retains both responses.

Hard-block a member from overlapping active assignments or another age group. Warn—not block—when the best available partner is in another group within the same age group. Also warn on partial overlap, unknown availability, unusual group of three, or last-minute change. Save the assignment and seats atomically; version checks handle two leaders editing at once.

## Data and authentication plan

### Identity

Use invited individual identities, secure HttpOnly cookie sessions, and scope-bearing one-use invitations. Prototype Supabase Auth email OTP/magic link first because the existing Supabase project can support it; compare a church-managed member PIN only if it can provide individual revocation, throttling, recovery, and equivalent security. Phone OTP requires explicit cost/consent approval.

The recipient never selects an age group, group, unit, or role during acceptance. The invitation records that placement beforehand:

- App admin → group leader invite: age group + group + `group_leader` role.
- App admin or group leader → unit leader invite: age group + group + unit + `unit_leader` role.
- Group leader → member invite: age group + assigned group + optional unit + `member` role.
- Unit leader → member invite: inherited age group + group + assigned unit + `member` role.

Invites are one-use, expiring, revocable, auditable, and bound to an intended address or delivery identity where practical. Define recovery, expired/replayed link handling, generic anti-enumeration messages, offboarding, session revocation, and stronger re-authentication/MFA for app-admin changes.

### Core tables

- `profiles`: stable user ID, display name, active state, language; do not store birth date.
- `age_groups`: privacy boundary, name, sort, active/archive state; no fixed enum.
- `groups`: variable children of an age group, name, sort, active/archive state.
- `units`: variable optional children of a group, name, sort, active/archive state.
- `memberships`: user, age group, group, optional unit, role, effective dates. Database rules ensure the group belongs to the age group and the unit belongs to the group.
- `invitations`: secure token hash, intended recipient, inviter, role, age group, group, optional unit, expiry, accepted/revoked timestamps.
- `availability`: user/date/slot/status and tightly restricted note.
- `planning_weeks`: age group, Monday start, Saturday planning state, publication revision/timestamps.
- `assignments`: planning week/date/time/place/status/creator/publisher/version. Pair ownership is the age group, not either member's group.
- `assignment_members`: assignment/user/seat, group/unit snapshots, active/replaced/removed lifecycle, replacement link, confirmation version/status/responded time/recording actor.
- `audit_events`: append-only before/after events for membership, pairing, publication, response overrides, exports, and high-privilege actions.

Use versioned SQL migrations rather than adding more consequential runtime `CREATE/ALTER TABLE` statements. Keep local SQLite behavior in parity, but test production authorization against Postgres.

### Authorization

Implement central `requireUser()` and `authorize(action, resource)` helpers. Every repository query includes verified allowed age-group, group, and unit scope; never accept actor ID, role, or authority from the request body. Use database RLS as defense in depth only after confirming the request connection uses verified JWT claims or a dedicated non-`BYPASSRLS` role—today's server pooler connection must not be assumed to make RLS effective.

### Organization and invitation invariants

- An active membership has exactly one age group and one group; unit is optional.
- The group must belong to the membership's age group, and the unit must belong to that group.
- A group leader has one active appointed group scope. Future multiple leaders become multiple appointments, not another role type.
- A group leader cannot transfer a member to another group. The app admin performs cross-group or cross-age-group transfers after an impact preview.
- Archiving preserves history. A group/unit cannot be archived until future assignments and leader appointments are resolved or explicitly transferred.
- Invitation tokens use secure randomness, are stored only as hashes, expire, work once, and are revoked when the target or inviter authority becomes inactive.
- Acceptance is one transaction: validate invite → establish identity → create membership/role → mark accepted → audit. Partial acceptance cannot exist.

## API plan

- `GET /api/me` — identity, role, and permitted age-group/group/unit scope.
- `GET /api/age-groups` — permitted scopes only; members receive only their own age group.
- `GET /api/age-groups/:id/organization` — groups/units plus role-appropriate leader/member summaries.
- `GET /api/age-groups/:id/members` — display-safe age-group roster or leader planning fields based on role.
- `POST/PATCH /api/admin/age-groups|groups|units` — add, rename, and reorder organization records; archiving/restoring uses the explicit audited endpoints below rather than hard-delete.
- `POST /api/invitations` — role-scoped invitation creation; server derives or validates placement from inviter scope.
- `POST /api/invitations/:token/accept` — one-use acceptance that atomically creates identity/membership and records the inviter chain.
- `POST /api/invitations/:id/revoke` and `/resend` — authorized inviter/admin only; resend atomically revokes the old token and creates a new invitation.
- `PATCH /api/memberships/:id/placement` — app admin for cross-group/age-group transfer; group leader for unit assignment inside the assigned group. Preview future-assignment/role impact, then apply atomically and audit.
- `POST /api/memberships/:id/deactivate` and `/restore` — preserve historical records; terminate active sessions and future authority as required.
- `POST /api/leader-appointments` — app-admin-only group-leader appointment; group leaders may create unit-leader invitations instead.
- `POST /api/leader-appointments/:id/end` and `/replace` — app admin for group leaders, group leader/admin for scoped unit leaders; replacement atomically ends the old appointment when the new invite is accepted.
- `POST /api/organization/:type/:id/archive` and `/restore` — resolve/transfer future assignments and active leadership before state change.
- `GET /api/calendar?from=&to=&ageGroupId=` — published member view or draft/availability leader view.
- `PUT /api/availability/:date/:slot` — own response only.
- `POST/PATCH /api/assignments` — group leader/app admin only; validate same age group, availability, overlap, and permissions; permit different groups in that age group.
- `POST /api/assignments/:id/confirmation` — own response; a verbal override records who, method, and reason.
- `POST /api/age-groups/:ageGroupId/planning-weeks/:weekStart/publish` — atomically publish the reviewed Monday–Thursday week after scope verification and return exact invitation/notification results. Retrying the same revision cannot duplicate messages.

Retire the public unscoped `GET /api/signups?date=` at cutover. Never place device tokens or personal identifiers in query strings.

## Screen and interaction specification

### Organization and leadership

- App admin sees age groups at the top, dynamic groups inside each age group, and optional units inside a group.
- Every level supports Add, Rename, Reorder, Archive, and Restore where authorized. Permanent deletion is limited to unused records with no history.
- Group cards show active group leader, pending replacement invite, unit/member counts, and unresolved future assignments.
- **Appoint group leader** requires age group + group + intended recipient and repeats the scope before sending.
- Group leaders see the organization read-only outside their group; inside it they manage units, unit leaders, members, and pending invitations.

### Invitation acceptance

- Sender chooses only roles permitted by their scope; out-of-scope age groups/groups/units are never returned to the browser.
- Before sending: “This person will join [Age group] · [Group] · [Unit] as [Role].”
- Recipient sees inviter, placement, and role, then one primary **Accept and join** action. There is no organization chooser.
- Pending invitations show delivery, expiry, accepted/revoked state, and Resend/Revoke. Resend invalidates the old token.

### Weekly cadence

1. **Before Saturday:** Members post initial Monday–Thursday availability; Unknown remains visible.
2. **Saturday:** Leaders resolve missing availability, choose partner/time/location, and publish the coming week.
3. **Sunday–Thursday:** Each assigned member confirms **Still available — we're going** or **Plans changed**.
4. **Day of preaching:** Today prioritizes Changed, Awaiting, Needs partner, and current/next pairs.
5. **After Thursday:** The week closes read-only except audited admin correction; next Saturday planning becomes primary.

### Saturday planning overview

- Defaults to the next Monday–Thursday week and shows Missing availability, Needs partner, Needs location, Ready, and Conflict.
- Scope control: fixed age group for non-admins; **All groups** plus a dynamic list of however many groups currently exist. Only app admins see an age-group switcher.
- Members from the same group rank first in partner suggestions; **Other groups in this age group** appears immediately afterward.
- Dominant action: **Plan next week** or **Pair people** when exceptions exist; **Review and publish week** when drafts are ready.
- Complete state: **Ready** plus the number of published pairs; no celebratory emoji.

### Daily workspace

- Default sections: Needs attention, Current/next (Today only), Published pairs, Draft pairs.
- Each `PairCard` shows two named seats, each member's group/unit, continuous time range, place, personal/partner confirmation state, and visible Change/Unpair actions.
- Desktop uses week rail + schedule + exception/inspector rail. Phone uses one column and a staged full-screen pair flow.
- The default view omits empty locations; Places remains separately searchable.

### Pair builder

1. Choose the first member from Needs pairing or roster.
2. Choose a compatible partner: available/unpaired/conflict-free people from the same group first, then other groups in the same age group. Disabled candidates state the reason.
3. Confirm overlapping time range and location.
4. Review and save draft; announce success and offer **Undo** / **Pair next**.

Never require drag-and-drop. If desktop drag is later added, every action also has a single-pointer button/list path.

### Weekday member confirmation

- Show exact partner/date/time/place before the decision.
- Primary: **Still available — we're going**. Secondary: **Plans changed**.
- Show the assigned partner's simple Awaiting/Confirmed/Plans changed state so the pair can tell whether they are still going together.
- A decline reason is optional and private. Changing a response is allowed and audited.
- Network failure retains the attempted choice with Retry; success is announced to assistive technology.

## System states that must be designed and tested

- First age group with no groups; group with no leader; group with no units; unit with no members.
- Invitation pending, delivered, failed, expired, revoked, used, wrong recipient, inviter lost authority, target archived, and acceptance transaction failed.
- Leader replacement pending/accepted; member transfer; attempted archive with future assignments; restore from archive.
- First roster with no members; member with no availability; day with no schedule.
- Loading and slow refresh; offline/retry; expired session; forbidden/not-found scope.
- Duplicate display names; long names; inactive/offboarded member.
- One/many group filters; long names; archived group visible only in history.
- Partial overlap; no same-group partner; cross-group partner; no age-group partner; group of three.
- Pair saved by another leader; stale version; member becomes unavailable mid-flow.
- Awaiting response, confirmed, declined, changed after confirmation, cancelled.
- Draft schedule with warnings; publish success/failure; notification unavailable.
- Spanish copy expansion, 200% zoom/reflow, keyboard-only use, and reduced motion.

## Phased delivery and delegated work packages

One writer owns overlapping production files. Independent agents review each milestone with distinct requirements, security, and usability rubrics.

### Phase 0 — Confirm domain and acceptance contract

- **Product agent:** Record final age-group names, current group/unit structure, leader appointments, confirmation cadence, and invitation delivery method.
- **Design agent:** Turn the approved Week Command Board direction into complete phone and desktop journeys with realistic roster names and all core states.
- **Reviewer agent:** Check that every requested role and visibility rule appears in observable acceptance criteria.
- **Exit evidence:** Real age-group/group/unit list and group-leader appointments recorded; role/field matrix approved; invitation delivery and identity prototype completed by representative members; wireframes cover organization, scoped invite, Saturday planning, publishing, and weekday confirmation.

### Phase 1 — Identity, roster, and privacy foundation

- **Backend/auth agent:** Add versioned Postgres/SQLite migrations, invited identities, secure sessions, profiles/age-groups/groups/units/memberships/invitations, scoped repositories, and defense-in-depth policies.
- **Roster UI agent:** Build app-admin organization/leadership tools, hierarchical invitation flows, and scoped People views without editing backend files owned by the backend agent.
- **Security reviewer:** Test direct HTTP access across every role × endpoint, guessed IDs, caches, sign-out, invitation/recovery, rate limits, and logs.
- **Exit evidence:** A member cannot discover another age group by UI or direct request; group/unit leader and app-admin scopes are correct; an accepted invite lands in the encoded age group/group/unit with no self-selection; roster import preview/rollback works.

### Phase 2 — Availability, assignments, and pairing

- **Data agent:** Add availability, assignments, seats, audit events, constraints, transactions, and optimistic versioning.
- **Leader UI agent:** Build Week overview, Day workspace, exception queue, and accessible Pair builder.
- **Accessibility reviewer:** Complete pairing with keyboard and phone without dragging; verify focus, labels, status messages, target size, reflow, and all failure states.
- **Exit evidence:** A leader pairs every eligible age-group member, sees same-group candidates first, can deliberately choose another group in the same age group, cannot create an overlap/cross-age-group pair, and recovers cleanly from a concurrent edit.

### Phase 3 — Publication and confirmation

- **Workflow agent:** Implement draft review, publish, member responses, decline/replacement behavior, and audit history.
- **Member UI agent:** Build Saturday availability, Today/My week confirmation cards, partner response visibility, and the published same-age-group schedule.
- **Reliability reviewer:** Test retry/idempotency, response changes, expired sessions, mid-flow updates, and no silent history loss.
- **Exit evidence:** Each response is visible to the appropriate leader and assigned partner; Plans changed reopens Needs attention; no person receives or sees another age group's assignment.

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
6. Auto-propose a pair only for exactly two verified, eligible, same-age-group people with identical continuous overlap and place. Prefer the same group but allow a reviewed cross-group proposal. Leave one person, more than two, partial overlap, duplicate, cross-age-group, or ambiguous rows for human review.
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

1. The app admin can add, rename, reorder, archive, and restore age groups, groups, and units without code changes or fixed group-count limits.
2. The app admin can invite/replace group leaders; group leaders can invite unit leaders and members; unit leaders can invite members. Acceptance automatically applies the invitation's age-group/group/unit/role scope.
3. Every member can see the display-safe roster and published schedule for all groups in the assigned age group, and no other age-group data by interface or direct request.
4. A group leader manages membership only for the assigned group but can view and schedule eligible members across the whole age group.
5. Saturday planning captures the next Monday–Thursday dates, continuous time range, partner, and location; same-group candidates rank first and cross-group pairs inside the age group remain allowed.
6. During the week, each assigned member can confirm **Still available — we're going** or **Plans changed**, and can see the assigned partner's simple response state.
7. Week and daily views expose missing availability, needs partner, needs location, awaiting, changed, conflict, draft, published, and confirmed states in text.
8. Each assignment has two explicit seats, date, continuous time range, location, creator, version, group/unit snapshots, and per-member response.
9. Double-booking, cross-age-group pairing, unauthorized invitation/placement writes, and stale concurrent saves are rejected server-side.
10. Existing sign-ups and location data survive a restore-tested, reviewable migration with a rollback window.
11. The invite–Saturday plan–publish–weekday confirm journey passes phone, desktop, keyboard, 200% zoom, Spanish, axe, and manual no-instructions testing.
12. Documentation, private backup, audit events, monitoring, and live smoke tests are complete before release.

See `WIREFRAMES.md` for annotated phone/desktop layouts and `UI-QUALITY-REPORT.md` for the executable role × resource verification gate.
