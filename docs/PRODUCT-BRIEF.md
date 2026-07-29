# Preaching Companion — Product Brief

Last updated: July 29, 2026

## Product

- **Name:** Preaching Companion.
- **Audience:** Male Young Adults members, unit leaders, group leaders, overseers, assistant overseers, and app administrators.
- **Problem:** Scheduling and ministry follow-up currently live in separate apps. Members lose the connection between the partner/place assignment, the person they met, the next follow-up, and that person’s study progress.
- **First successful moment:** A member opens a published assignment, records what happened, and sees the resulting contact or follow-up already connected to the correct partner, place, and date.
- **Pilot outcome:** One secure app carries a Male Young Adults member from weekly availability through a reviewed assignment, shared result report, private contact follow-up, and Bible-study progress without weakening the existing scheduling or privacy boundaries.

## Main tasks

1. Members join securely, confirm weekly availability, and receive a published partner/place assignment.
2. Either assigned partner opens one shared result report and records no new contact, one or more new contacts, or activity on an existing contact.
3. New contacts inherit the assignment date, place, and assigned partners; contact identity and notes remain encrypted.
4. Members see overdue follow-ups, upcoming studies, complete activity history, and progress through the three launch curricula.
5. Leaders continue to manage organization, prepare teams, resolve exceptions, and publish without receiving automatic access to private ministry contacts.
6. Members may optionally share a contact with their current group or enable verified scheduling text reminders.

## Launch rules

- Monday–Thursday, 4–8 PM, in 30-minute blocks.
- At least one continuous shared hour per team.
- Same group preferred; another Male Young Adults group allowed.
- Repeat partners are not penalized.
- A team of three is used only to prevent an unmatched member.
- No bridge handoffs.
- Multiple non-overlapping daily assignments are allowed with workload/travel warnings.
- Capacity is advisory; overrides require a reason.

## Privacy and authority

- Male Young Adults is the only pilot eligibility and visibility boundary.
- Ordinary members see active names/groups and published schedules.
- Units, roles, availability, phones, private drafts, and other age groups remain hidden.
- A ministry contact is visible only to its owner and named collaborators by default. Assigned partners become collaborators when a contact is linked to their assignment.
- Optional group visibility follows the owner’s current active group. Moving groups removes the old group’s access and grants the new group access.
- Leaders and app administrators have no blanket contact access. They see a contact only when they are the owner, a collaborator, or a member of an explicitly shared group.
- Contact names, phone numbers, meeting details, and free-text notes are encrypted at rest and removed from audit/log payloads.
- Unit leaders prepare but do not publish.
- Group leaders, overseers, and assistant overseers publish.
- App administrators manage organization and identity but do not schedule unless separately appointed.
- Phone numbers are service-only encrypted secrets and are never shown to human roles.
- All authoritative scope is derived on the server.

## Quality bar

The pilot requires WCAG 2.2 AA-conscious phone/desktop journeys, salted/peppered PINs, optional passkeys, secure recovery, checked Postgres migrations, encrypted contact data, no collaborator/group/cross-age leakage, stale-write rejection, overlap prevention, verified backups/rollback, real-device tests, representative no-instructions tests, approved texting operations, and one successful real Monday–Thursday week.

## Out of scope for this pilot

- Spanish interface (required before wider expansion)
- Other age groups
- Preaching counters, casting lots, ministry analytics, and automatic cutover
- Importing a roster from legacy typed names
- Contact ownership transfer, additional curricula, and automatic retirement of either legacy app

Legacy Prime Time remains available at `/prime-time` until the real pilot gate passes. The separate Bible Study Contact Tracker currently has no contact records; after the pilot it receives a read-only retirement notice linking to Preaching Companion while its private source and database remain preserved.
