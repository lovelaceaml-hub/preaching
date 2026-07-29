# Preaching Companion — Product Brief

Last updated: July 29, 2026

## Product

- **Name:** Preaching Companion.
- **Audience:** Male Young Adults members, unit leaders, group leaders, overseers, assistant overseers, and app administrators.
- **Problem:** Scheduling and ministry follow-up currently live in separate apps. Members lose the connection between the partner/place assignment, the person they met, the next follow-up, and that person’s study progress.
- **First successful moment:** A member opens a published assignment, records what happened, and sees the resulting contact or follow-up already connected to the correct partner, place, and date.
- **Pilot outcome:** One secure app carries a Male Young Adults member from weekly availability through a reviewed assignment, shared result report, private contact follow-up, and Bible-study progress without weakening the existing scheduling or privacy boundaries.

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
