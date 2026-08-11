# LV Zion — Product Brief

Last updated: August 10, 2026

> **Current-release note — August 9, 2026:** This is a product-definition record.
> The live contract is [CURRENT-CONTRACT.md](CURRENT-CONTRACT.md): Worship Duty
> and a public read-only Study Rooms board are available, Preaching Companion is
> closed, and all accounts use username/email plus password. The detailed
> Companion pilot below is retained as parked product history.

## Product

- **Name:** LV Zion.
- **Modules:** Worship Duty and Study Rooms are available; Preaching Companion is
  parked behind its release flag.
- **Audience:** LV Zion members, department coordinators, and
  administrators. Preaching keeps its narrower role and age-group boundaries.
- **Problem:** Worship scheduling needs one trusted identity around the canonical
  Sheet workflow. Study Rooms also needs a clear public board while its separate
  Firebase booking scheduler remains live.
- **First Worship success:** A member signs in once, opens the next service,
  sees a later-duty notice when relevant, opens My Duties, and explicitly
  confirms the current version of an assignment.
- **First coordinator success:** A coordinator confirms the current roster,
  completes one department draft, publishes only owned Sheet columns, and sees
  a verified result.
- **Current outcome:** The canonical `LV Zion Schedule` Sheet tab is connected,
  the production schedule is live, and the current release keeps the Firebase
  scheduler as a separate booking system.

## Worship Duty main tasks

1. Administrators create service dates, departments, and stable duty roles.
2. Coordinators maintain their roster, instructions, accommodations, and
   unavailability without crossing department boundaries.
3. Coordinators assign manually by default or create a reviewable automatic
   draft using balanced, fixed-order, or Cast Lots rules.
4. Publishing uses optimistic revision checks, writes only the coordinator’s
   department columns, rereads the Sheet, verifies the result, and audits it.
5. Members use Schedule for the next service and My Duties for every upcoming
   assignment; Seen and Confirm I can serve are separate and version-aware.
6. Members save bounded availability, alert/calendar/offline preferences, and
   structured change requests whose private notes remain department-scoped.
7. Coordinators resolve requests only after a prepared replacement is verified
   and republished; claims are visible and expire after 24 hours.
8. The assigned Presider, Worship coordinators, and administrators edit one
   Songs workspace. Authorized viewers can read saved drafts.

The detailed replacement contract and release gates are in
[PLAN-WORSHIP-DESIGN-FUNCTION.md](PLAN-WORSHIP-DESIGN-FUNCTION.md). The public
`/demo/worship` schedule is frozen and intentionally does not adopt the signed-in
redesign.

## Shared-account privacy and authority

- One `partner_profiles` identity opens both modules.
- Administrators invite coordinators; coordinators invite department members.
- A person may hold several active department memberships.
- Every account uses one username-or-email-plus-password form, including
  administrators and coordinators. Current privileged access is server-derived;
  PIN sign-in, passkeys, magic links, and step-up prompts are retired from the
  UI and routes.
- Accommodations and sensitive instructions use versioned AES-256-GCM.
- Browser database roles have no direct access to application tables.
- Lock-screen pushes are generic; details appear only inside the authenticated
  app.
- Published schedule history remains identifiable for six months. Preaching
  contact retention follows the 12-month archive and 24-month warning plus
  30-day undo policy.

## Historical Preaching Companion pilot (parked)

- **Audience:** Male Young Adults members, unit leaders, group leaders,
  overseers, assistant overseers, and app administrators.
- **Problem:** Members lose the connection between the partner/place
  assignment, the person they met, the next follow-up, and that person’s study
  progress.
- **First successful moment:** A member opens a published assignment, records
  what happened, and sees the resulting contact or follow-up already connected
  to the correct partner, place, and date.
- **Pilot outcome:** One secure app carries a Male Young Adults member from
  weekly availability through a reviewed assignment, shared result report,
  private contact follow-up, and Bible-study progress without weakening the
  existing scheduling or privacy boundaries.

## Main tasks

1. Members join securely, set repeating or one-week availability for any day, and receive or create a partner/place assignment.
2. Either assigned partner opens one shared result report and records no new contact, one or more new contacts, or activity on an existing contact.
3. New contacts inherit the assignment date, place, and assigned partners; contact identity and notes remain encrypted.
4. Members see overdue follow-ups, upcoming studies, complete activity history, and progress through the three launch curricula.
5. Leaders continue to manage organization, prepare teams, resolve exceptions, and publish without receiving automatic access to private ministry contacts.
6. Group activity is the contact default; the owner may restrict a contact to named partners and may appoint a Bible teacher.
7. Members can add a one-time calendar file or subscribe to a private always-sync feed that carries changes and cancellations.
8. Shared reports record the required preaching category/age counts exactly.

## Launch rules

- Monday–Sunday, 6 AM–10 PM, in 30-minute blocks.
- At least one continuous shared hour per team.
- Same group preferred; another Male Young Adults group allowed.
- Repeat partners are not penalized.
- A team of three is used only to prevent an unmatched member.
- No bridge handoffs.
- Multiple non-overlapping daily assignments are allowed with workload/travel warnings.
- Capacity is advisory; overrides require a reason.
- A member-created schedule is active immediately from confirmed availability. Leader review and partner confirmation are visible but do not block preaching.
- Leaders publish the reviewed weekly schedule on Sabbath (Saturday).

## Privacy and authority

- Male Young Adults is the only pilot eligibility and visibility boundary.
- Ordinary members see active names/groups and published schedules.
- Units, roles, private notes, unavailable times, phones, private drafts, and other age groups remain hidden. Members may see confirmed positive availability inside their own age group for partner selection.
- A ministry contact’s activity feed is visible to the owner’s current group by default. Assigned partners become collaborators when a contact is linked to their assignment.
- The owner may restrict visibility to named partners or add a Bible teacher. Group sharing follows the owner’s current active group; moving groups changes the group view.
- Leaders and app administrators have no blanket contact access. They see a contact only when they are the owner, a collaborator, or a member of an explicitly shared group.
- Contact names, phone numbers, meeting details, and free-text notes are encrypted at rest and removed from audit/log payloads.
- Unit leaders prepare but do not publish.
- Group leaders, overseers, and assistant overseers publish.
- App administrators manage organization and identity but do not schedule unless separately appointed.
- Phone numbers are service-only encrypted secrets and are never shown to human roles.
- All authoritative scope is derived on the server.

## Quality bar for any future Companion reopening

Any future Companion reopening requires WCAG 2.2 AA-conscious phone/desktop
journeys, salted password hashes, verified-email recovery, checked Postgres
migrations, encrypted contact/profile data, no collaborator/group/cross-age
leakage, stale-write rejection, overlap prevention, calendar cancellation
checks, verified backups/rollback, real-device tests, representative
no-instructions tests, approved texting operations, and one successful real
Monday–Sunday week. These are not current production access claims.

## Out of scope for this pilot

- Spanish interface (required before wider expansion)
- Other age groups
- Ministry analytics beyond the required assignment counts, and automatic cutover
- Importing a roster from legacy typed names
- Contact ownership transfer, additional curricula, and automatic retirement of either legacy app

Legacy Prime Time is closed by the current production switch and remains only as
preserved history. The separate Bible Study Contact Tracker remains private and
unchanged; any future retirement notice is a separate owner-approved action.

## Study Rooms module — current release boundary

- **Audience:** People viewing the public redacted Study Rooms board or lobby TV;
  separately, authorized signed-in actors using the protected Rooms APIs.
- **Problem:** The reliable standalone scheduler looks and behaves like a
  separate product, identifies members only by typed name and device, and does
  not share the LV Zion account.
- **Current success:** A visitor can view a privacy-filtered public day board;
  authenticated `/api/rooms/*` calls require a server-derived Rooms grant or
  administrator authority.
- **Product decision:** Keep `/rooms` as the public read-only board and keep
  `/rooms/tv` public and privacy filtered. The current page does not expose
  booking or management controls.
- **Booking boundary:** Use [lvrooms.web.app](https://lvrooms.web.app) for actual
  booking while the two calendars remain separate and unsynchronized.
- **Design decision:** Calm, clear, organized; the room-specific evergreen and
  mineral-teal direction remains the design record for a future booking surface.
- **Migration boundary:** The production import contains active future Firebase
  reservations only. Historical, cancelled, and declined records remain in
  Firebase. Exact unique normalized-name matches may link to a shared profile;
  ambiguous or unmatched bookings remain unclaimed for future coordinator
  management.
