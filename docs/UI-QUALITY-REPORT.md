# UI Quality Report — Preaching Partner Scheduling

> Archived July 19 report for the separate fictional preview. It is retained as design evidence, not as the current release status. Bridge handoffs exist only in that sample preview and are disabled for launch. See [Release Handoff](HANDOFF.md) for the current candidate, verified checks, and open gates.

Last verified: July 19, 2026

## Release decision

- **Phone design preview:** released at https://lv-preaching-partner-preview.vercel.app
- **Current member website:** unchanged at https://lv-preaching.vercel.app
- **Secured pilot:** not ready for member access
- **Official cutover:** not approved

**Operational hold:** The current production deployment is still running, but its `DATABASE_URL` project setting must be re-entered before any future production deployment. The feature branch must not be pushed until that setting is restored and Production/Preview scopes are rechecked.

The released preview is a fictional, resettable design demonstration. It is a separate static Vercel project with no environment variables, production database, contacts, passkeys, or production API routes.

## Evidence completed

| Gate | Result | Evidence |
| --- | --- | --- |
| Production build | Pass | Next.js optimized build completed with TypeScript checks |
| Lint | Pass | ESLint completed with no findings |
| TypeScript | Pass | `tsc --noEmit --incremental false` completed |
| Foundation unit tests | Pass | 29 tests: solver, single-age-group boundary, roles/capabilities, assistant supervision, phone encryption, and auth policy |
| Migration validation | Pass | Four ordered checksummed migrations validated without applying them |
| Desktop preview journey | Pass | 8 Playwright journeys covering group-first scope, day accordions, member draft privacy, global age-group selection, generation, full and partial publishing, role boundaries, keyboard, and axe |
| Phone preview journey | Pass | The same 8 journeys pass on a Pixel 5 viewport with no horizontal overflow |
| Automated accessibility scan | Pass | No axe violations on the primary preparation screen |
| Isolated deployment | Pass | Preview root returns 200; production API and `/partner` routes return 404 |
| Reproducible isolation test | Pass | A clean `npm ci` artifact build/start proves only `/` and `/_not-found` exist |
| Preview secrets check | Pass | Separate project has no environment variables |
| Independent review | Pass with pilot blockers | Preview, scheduling, security, schema, recovery, and authorization findings were corrected and retested |

## Demonstrable preview coverage

- Every role: Member, Unit Leader, Group Leader, Overseer, Assistant Overseer, and App Admin
- Dynamic fictional age groups and multiple groups
- Today, Weekly Preparation, Schedule, People, Places, and Me
- Availability, Coverage, Team suggestions, and Review week stages
- Include-other-groups switch with same-age-group boundary
- Two-person, three-person, and linked bridge-handoff explanations
- Select/apply, individual apply, teammate change, reject, lock, and regenerate actions
- Real two-step sample publication confirmation and browser-only receipt
- Correct scheduling boundary: unit leaders prepare but do not publish; app admins do not schedule without another appointment
- Monday–Thursday summaries with team counts, unique-person counts, covered spans, and complete chronological detail
- Member schedules hide private drafts; cross-group bridge detail appears only after explicit leader inclusion and publication

## Required before secured pilot

- Replace the current prototype `/api/partner/*` runtime with the new capability-based endpoints.
- Add a complete checked-in baseline migration, remove request-time DDL, and rehearse from a clean Postgres database.
- Complete the atomic two-assignment persistence/apply contract for bridge handoffs and enforce immutable suggestion transitions against real Postgres.
- Connect passkey registration/login, enrollment sessions, recovery, throttling, and session invalidation.
- Connect transactional weekly availability, versioned suggestion runs, locking/apply, publishing, exceptions, replacement, and unpair endpoints.
- Back up the pilot database, rehearse all migrations and rollback, then apply migrations only to the pilot environment.
- Complete the full role × resource × age-group direct-API authorization suite.
- Complete concurrency and stale-revision integration tests against Postgres.
- Run keyboard, focus, screen-reader, 200% zoom, 320px reflow, long-name, reduced-motion, and physical-phone checks.
- Complete coached-free pilot journeys with the representative roles listed in the release plan.

## Required before official cutover

- Finish the secured pilot without privacy, authorization, scheduling, or migration failures.
- Preserve legacy signup history as private/read-only data without converting free-text names into identities.
- Verify production backup, migration, smoke tests, monitoring, and the patched read-only rollback deployment.
- Make Partner Scheduling primary and return `410 Gone` only from obsolete public signup/write endpoints after final approval.

The preview passing is evidence for the design, interaction model, and deterministic scheduling foundation. It is not evidence that the current production `/partner` runtime is safe for real member information.
