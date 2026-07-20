# Preaching Partner Scheduling — Build and Release Plan

Last updated: July 19, 2026

## Current status

The fictional phone preview is released at https://lv-preaching-partner-preview.vercel.app. The existing public app remains unchanged at https://lv-preaching.vercel.app. Security, migration, capability, encrypted-contact, and deterministic-solver foundations are checked in on `codex/partner-scheduling-app`, but the secured pilot runtime is not yet connected and no production migration has been applied.

The current production deployment remains online. Before pushing or deploying this branch, restore the Production-only `DATABASE_URL` in Vercel and verify that Preview has no production database or admin secret.

## Controlled release

1. **Phone design preview:** separate sample-only Vercel project with every role and no production systems.
2. **Secured pilot:** invited users use the stable `/partner` address while the current public app remains available.
3. **Official cutover:** Partner Scheduling becomes primary, legacy history becomes private/read-only, and obsolete public writes close.

## Organization and roles

- Age groups are dynamic privacy boundaries, such as Male Adult, Female Adult, or Female Young Adult.
- Each age group can contain any number of groups; each group can contain optional units.
- Members can see published schedules across every group in their own age group, but never another age group.
- Unit leaders and group leaders can record availability and prepare teams throughout their age group.
- Unit leaders cannot publish. Group leaders publish their age group.
- Overseers and assistant overseers schedule and publish globally. Multiple assistants may report to one active overseer.
- App admins manage structure, identities, phones, recovery, group leaders, overseers, and assistants. An app admin needs a separate scheduling appointment to schedule.
- A global overseer appointment does not make a person eligible to preach; the person also needs an ordinary roster placement.
- One person may hold multiple explicit appointments.

## Weekly Preparation

Primary navigation is Today, Weekly Preparation, Schedule, People, Places, and Me. On the Sabbath, leaders land on the coming Monday–Thursday week.

Weekly Preparation has four stages:

1. Availability
2. Coverage
3. Team suggestions
4. Review week

Everyone enters exact availability in 30-minute blocks from 4–8 PM. Each day begins as **Not answered**. Delegated entries record actor, subject, old value, new value, date, method, and timestamp. A member may replace a delegated response while preserving history. The whole week saves transactionally; a later change that affects a published team enters the exception queue.

## Automatic team suggestions

Authorized leaders choose the age group, week, days, and whether to **Include other groups**. The switch is off for each new run, and another age group is never included. Generation creates private suggestions only.

Candidate scope is:

1. Members from the selected group, regardless of unit
2. Members from another group in the same age group, only when enabled

Unit names remain visible for leaders but do not change matching priority.

Matching uses 30-minute atomic blocks, merges identical consecutive teams, excludes Unavailable and Not answered, and offers Not sure only as an acknowledged fallback. It never overlaps a member or replaces locked/published work.

The deterministic optimizer first maximizes ordinary pairs, then same-group coverage, then optional cross-group coverage. A three-person team may cover an otherwise unmatched member. A bridge handoff may link two adjacent assignments only when an ordinary pair or three-person team cannot provide equal or better coverage. Fairness uses recent assignments, wait time, repeated partners, bridge burden, schedule compactness, and stable tie-breakers.

Every run records its input snapshot/hash, algorithm version, objective result, and run ID. A time-limited result is labeled a good draft, not proven best.

## Review, publishing, and confirmation

Suggestion cards show type, day/time, location status, members/groups/units, availability, explanation, workload, warnings, and acknowledgment needs. Leaders may apply, change, keep a member/change teammate, reject, lock, apply selected, or regenerate unlocked suggestions.

Review Week groups teams by day and shows team counts, missing availability, unmatched members, missing locations, changed availability, exceptions, unpublished changes, and revision. Publishing requires explicit confirmation and an audit record. Change, Replace, and Unpair preserve history; affected members reconfirm after republishing. Members see only a partner's simple confirmation state, never private reasons.

## Identity, invitation, and privacy

- Invitations use normalized E.164 phone numbers, a keyed lookup hash, and separately authenticated encryption.
- Leaders may enter a phone number but roster/invitation APIs never return it to them.
- Shared/no-phone users receive a one-time enrollment code from an app admin.
- Native Share is primary with Copy Link fallback; states never claim delivery.
- Acceptance creates a restricted session; full access starts after passkey enrollment.
- Returning users use WebAuthn through Face ID, fingerprint, or device lock.
- Group leaders issue 15-minute recovery links inside their group; app admins recover protected leaders/global roles.
- Derived capabilities, not scattered role-name checks, protect every server action.

## Data and migration rules

- Roster placement, scoped leadership, and global appointments are separate and historical.
- Weekly availability, suggestion runs, assignments, revisions, confirmations, exceptions, and audit events are versioned.
- Ordered checked-in migrations replace request-time schema changes.
- Existing locations remain.
- Legacy free-text signups remain private history and never become member identities automatically.
- Rollback uses a patched read-only maintenance deployment, never the old privacy-leaking build.

## Release gates

### Preview — complete

- Separate static deployment opens on phone and desktop.
- Fictional data, every role, every preparation stage, and every team type are demonstrable.
- No production environment variables, APIs, contacts, passkeys, or database access.
- Automated desktop/phone journeys and axe scan pass.

### Secured pilot — pending

- Wire authoritative passkey, recovery, availability, solver, publishing, invitations, and audit APIs.
- Add the complete baseline migration, remove request-time DDL, and prove a clean Postgres bootstrap.
- Finish and integration-test the linked two-assignment bridge apply transaction and whole-week fairness objective.
- Pass full authorization, privacy, migration, concurrency, and stale-revision suites.
- Complete real workflows with Anthony, an overseer, assistants, leaders, unit leaders, and members from multiple groups.
- Do not cut over the public app during the pilot.

### Broad launch — pending

- Pass phone/desktop Playwright, accessibility, keyboard/focus, reflow/zoom, long-name, reduced-motion, and screen-reader checks.
- Complete first-time usability testing with five to eight representative users without coaching.
- Verify backup, migration, deployment, smoke tests, logs, monitoring, and rollback.
- Update all guides and approve the final cutover explicitly.

## Verification commands

```bash
npm run migrate:partner:check
npm run lint
npm test
npx tsc --noEmit --incremental false
npm run build
npx playwright test
```
