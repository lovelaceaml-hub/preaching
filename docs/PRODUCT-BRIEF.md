# LV Zion — Product Brief

Last updated: July 29, 2026

## Product

- **Name:** LV Zion.
- **Modules:** Worship Duty first; Preaching later behind its release flag.
- **Audience:** LV Zion members, department coordinators, and
  administrators. Preaching keeps its narrower role and age-group boundaries.
- **Problem:** Worship scheduling currently depends on an insecure Firebase app,
  a master Sheet, and fragile song-plan wiring. Preaching is a separate app even
  though the same people need one trusted identity.
- **First Worship success:** A member signs in once, immediately sees the
  published schedule with their own duty highlighted, and acknowledges it.
- **First coordinator success:** A coordinator confirms the current roster,
  completes one department draft, publishes only owned Sheet columns, and sees
  a verified result.
- **Pilot outcome:** One coordinator proves roster, assignment, Sheet
  verification, member acknowledgement, and Presider song planning against a
  copied Sheet before any live migration.

## Worship Duty main tasks

1. Administrators create service dates, departments, and stable duty roles.
2. Coordinators maintain their roster, instructions, accommodations, and
   unavailability without crossing department boundaries.
3. Coordinators assign manually by default or create a reviewable automatic
   draft using balanced, fixed-order, or Cast Lots rules.
4. Publishing uses optimistic revision checks, writes only the coordinator’s
   department columns, rereads the Sheet, verifies the result, and audits it.
5. Members see the full published schedule, acknowledge duties, and submit
   change requests.
6. The assigned Presider builds and finalizes the song plan. Authorized help is
   audited and manual song selection always remains available.

## Shared-account privacy and authority

- One `partner_profiles` identity opens both modules.
- Administrators invite coordinators; coordinators invite department members.
- A person may hold several active department memberships.
- Administrators and coordinators need an active passkey and a recent passkey
  confirmation for privileged writes.
- Members may use a six-digit PIN and may add a passkey.
- Accommodations and sensitive instructions use versioned AES-256-GCM.
- Browser database roles have no direct access to application tables.
- Lock-screen pushes are generic; details appear only inside the authenticated
  app.
- Published schedule history remains identifiable for six months. Preaching
  contact retention follows the 12-month archive and 24-month warning plus
  30-day undo policy.

## Preaching Companion pilot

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

## Quality bar

The pilot requires WCAG 2.2 AA-conscious phone/desktop journeys, salted/peppered PINs, optional passkeys, secure recovery, checked Postgres migrations, encrypted contact/profile data, no collaborator/group/cross-age leakage, stale-write rejection, overlap prevention, calendar cancellation checks, verified backups/rollback, real-device tests, representative no-instructions tests, approved texting operations, and one successful real Monday–Sunday week.

## Out of scope for this pilot

- Spanish interface (required before wider expansion)
- Other age groups
- Ministry analytics beyond the required assignment counts, and automatic cutover
- Importing a roster from legacy typed names
- Contact ownership transfer, additional curricula, and automatic retirement of either legacy app

Legacy Prime Time remains available at `/prime-time` until the real pilot gate passes. The separate Bible Study Contact Tracker currently has no contact records; after the pilot it receives a read-only retirement notice linking to Preaching Companion while its private source and database remain preserved.

## Study Rooms module

- **Audience:** Signed-in LV Zion members reserving Study Rooms, Whiteboards, or
  TVs; named Room Coordinators; app administrators; and people viewing the
  privacy-filtered lobby TV.
- **Problem:** The reliable standalone scheduler looks and behaves like a
  separate product, identifies members only by typed name and device, and does
  not share the LV Zion account.
- **First success:** A member recognizes a truly open start, chooses the exact
  ending, selects a purpose, and receives a numbered unit with no hidden extra
  half hour.
- **Product decision:** Rebuild at `/rooms` as LV Zion’s third signed-in module,
  preserve the existing Tuesday/Saturday policy, and keep `/rooms/tv` public and
  privacy filtered.
- **Design decision:** Calm, clear, organized; same LV Zion family with a
  room-specific evergreen/mineral-teal identity. Three clickable directions
  require Anthony’s explicit selection before production UI implementation.
- **Migration boundary:** Import active future Firebase reservations only.
  Historical, cancelled, and declined records remain in Firebase. Exact unique
  normalized-name matches may link to a shared profile; ambiguous or unmatched
  bookings remain unclaimed for coordinator management.
