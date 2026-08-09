# Male Young Adults Preaching Partner — Build and Release Plan

Last updated: August 9, 2026

> **Historical plan — Companion parked:** This plan defines the Preaching
> Companion pilot and is not the live production contract. The current app uses
> one username/email-plus-password sign-in, keeps `/partner` closed, and records
> the live boundaries in [CURRENT-CONTRACT.md](CURRENT-CONTRACT.md). Do not use
> its passkey, pilot, or root-cutover wording as current instructions.

## Outcome

Deliver a reliable Male Young Adults pilot, complete one successful Monday–Thursday cycle, then make Partner Scheduling the primary website and close legacy public writes. The legacy records remain private/read-only. This outcome is parked; no production Companion release is currently open.

The implementation is preserved as a release candidate on `codex/partner-scheduling-app`. Production Companion access, member invitations, reminders, and root cutover remain closed by the current release switch.

## Implemented launch scope

- Administrators create Male Young Adults groups; group leaders create/archive units.
- Leaders send one-use, revocable, placement-scoped invitations that expire after 72 hours.
- Members enroll through the ordinary username/email-plus-password account flow;
  the former passkey and 15-minute recovery-link wording is historical.
- Secure `__Host-` session cookies, private no-store responses, authentication rate limits, and server-derived capabilities protect the app.
- Members can save a weekly availability template, but must confirm each week.
- Delegated availability keeps actor, subject, old/new values, time, method, and reason.
- Suggestions prefer the same group, require an hour, extend where possible, allow repeat partners, use triples only to prevent an unmatched member, and never use bridges.
- Leaders privately generate/review/lock/reject/apply suggestions. Group leaders and global schedulers publish.
- Members save favorite regions/places, request new places, and either assigned partner may change a location.
- Location changes write history, reset both confirmation stages, and queue notices.
- Both partners confirm after publication and again on the preaching day.
- Optional phone numbers are verified, lookup-hashed, encrypted, and never exposed to human roles.
- Twilio workflows cover consent, preferences, STOP/HELP, signed/idempotent webhooks, delivery/failure history, retries, quiet hours, and default reminder timing.
- One legacy-base plus thirteen ordered Partner Postgres migrations protect empty installs, scope, overlap, revisions, confirmations, reminders, webhooks, direct database access, and the legacy privacy boundary.

## Privacy and role rules

- Only Male Young Adults members are eligible for the pilot.
- Members see active names and groups plus published schedules across Male Young Adults.
- Units, leadership roles, availability, phone numbers, and all other age groups remain hidden.
- Unit and group leaders prepare schedules within scope.
- Unit leaders cannot publish.
- Group leaders, overseers, and assistant overseers publish.
- App administrators manage organization and identity. They schedule only with a separate scheduling appointment.
- Legacy typed names are never converted to identities.

## Historical verification record

- Next.js is upgraded to 16.2.11 and the production dependency audit is clean.
- Lint, TypeScript, unit tests, production build, migration validation, clean/upgrade rehearsal, and browser suite pass.
- The Postgres service test covers inactive invitation acceptance → passkey activation/session state → weekly availability → production suggestion → approval/application → publication → both publication confirmations → partner location change → stale-confirmation rejection → reconfirmation → both day-of confirmations.
- Automated tests cover cross-age denial, stale revision rejection, overlap prevention, continuous-hour/no-bridge generation, member-facing privacy, phone-material deletion, STOP classification, duplicate webhooks, and monotonic delivery states. Real Twilio delivery/failure/retry/STOP and real-device phone-number checks remain explicit launch gates.
- Desktop and phone-size role journeys, accessibility, keyboard/focus, long-name, slow/error, and virtual-passkey journeys pass.

## Deferred reopening checklist

### 1. Operational pilot preparation

- Verify Supabase backup/restore.
- Create a database-isolated Vercel preview and rehearse the real migration.
- Verify logs, table counts, audit records, smoke tests, and security grants.
- Upgrade from Vercel Hobby or configure another authenticated scheduler for the ten-minute reminder cadence.
- Complete Twilio toll-free approval, secrets, webhooks, real delivery/failure, consent, STOP, and retry tests.
- Pass real iPhone and Android passkey/recovery/SMS checks.

### 2. Staged pilot

- Enroll Anthony and a backup administrator.
- Train the first group and unit leaders.
- Invite Male Young Adults group by group.
- Keep the legacy root unchanged.

### 3. Go-live gate

Complete one real Monday–Thursday week with:

- no serious privacy or security defect,
- reviewed and published schedules,
- working reminders,
- partner-selected locations,
- and both confirmation stages.

Fix serious findings and repeat affected tests. Then make Partner Scheduling the root and make legacy data private/read-only.

## Verification commands

```bash
npm run lint
npx tsc --noEmit --incremental false
npm test
npm run migrate:legacy:check
npm run migrate:partner:check
npm run migrate:partner:rehearse
npm audit --omit=dev
npm run build
npm run test:e2e
```

See [HANDOFF.md](HANDOFF.md) for the exact open gates and [SETUP-GUIDE.md](SETUP-GUIDE.md) for the safe migration and rollback procedure.
