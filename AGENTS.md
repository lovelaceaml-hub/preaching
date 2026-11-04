## Full-suite testing requires Anthony's explicit approval (2026-10-17)

This rule applies to every agent and project, including delegated agents, CI,
release wrappers and scheduled jobs. It supersedes any older instruction below
that says to run a full suite by default.

- Run a full repository or project test suite only when Anthony's current prompt
  explicitly requests full-suite testing, or after recommending the exact suite
  and receiving his explicit approval immediately before executing it.
- Approval covers only the named project, suite and run. A generic request to
  test, verify, finish, release or deploy is not approval for a full suite.
- Keep focused checks tied to the change: selected test files or cases, syntax,
  types, lint, guards and limited smoke checks. Do not recreate a full suite by
  splitting it into several supposedly focused commands.
- Full suites must not start automatically on pushes, pull-request updates,
  merges or schedules. In workflows, use a manual dispatch and an explicit
  `full_suite_approved` input that defaults to false. Agents may set it true only
  for the current user-authorized run; a release request alone does not qualify.
- Pass this rule and the precise approved scope to every helper. Before invoking
  a script, package command, deploy hook or workflow, inspect what it runs. Report
  focused evidence and any full suite left unrun without claiming a full pass.

<!-- BEGIN:nextjs-agent-rules -->
# This is NOT the Next.js you know

This version has breaking changes: APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing code. Heed deprecation notices.
<!-- END:nextjs-agent-rules -->

# LV Zion (preaching repo)

LV Zion is the church's private, installable web app: Worship Duty, Study Rooms, and a built but closed Preaching Companion. It is LIVE: real congregation members use https://lvzion.vercel.app, and there is no staging environment. Next.js on Vercel, data in Supabase Postgres. Repo: https://github.com/lovelaceaml-hub/preaching (private).
Current status and next steps: docs/HANDOFF.md.

## Active plan

- docs/PLAN-LV-ZION-APP.md. Its `### Section status` list and `## Build log` record what shipped and the open residuals.

## Read first

- docs/CURRENT-CONTRACT.md: confirmed current production behavior only.
- docs/HANDOFF.md
- docs/PLAN-LV-ZION-APP.md
- docs/OPERATIONS-RUNBOOK.md: Worship data authority, Sheet rules, rollback.
- docs/LV-ZION-RESEARCH-REVIEW-2026-08-30.md: planning evidence only; it does not make future behavior live.

## Check your work

- `npm run lint`
- `npx tsc --noEmit --incremental false`
- Focused Vitest files for what you changed, for example `npx vitest run src/lib/partner/security.test.ts`. The full `npm test` suite only with Anthony's explicit approval (rule at the top). Some integration files need Postgres or the native SQLite module.
- `npm run build`
- Browser tests: `npm run test:e2e` and the other `test:e2e:*` scripts in package.json.
- Migrations, offline only: `npm run migrate:partner:check` and `npm run migrate:partner:rehearse`.
- Release privacy scan: `npm run scan:release`.
- The Worship design gate (`npm run design:worship:verify`) is known to fail until the design prototype is updated to the redesign Anthony asked for. Do not re-approve it just to make it pass (plan Build log, 2026-09-04).

## Rules for this project

- Pushing to `main` deploys to production. Work on a branch, and merge to `main` only as a verified release Anthony has authorized.
- Only with Anthony's authorization for the task: applying production migrations (never by hand), changing production flags or environment variables, deploying Firebase, or redirecting Firebase. Applied migrations are additive and immutable.
- Never perform a real account transfer, merge or deletion on real member records. Enabling a capability is not permission to move anyone's data.
- Firebase (the `worship-duty-app` repo) stays the Worship schedule authority and syncs one way into this app. The schedule-authority change (cutover and redirect) is off the agenda for good: never plan, propose, schedule, list it as remaining work, name it as a blocker, or build toward it. Anthony raises it himself or it does not happen. The shipped mechanism (`worship_authority_state`, `transitionWorshipAuthority`, `LV_ZION_WORSHIP_AUTHORING_ENABLED`) stays in place and switched off.
- The member labels Firebase sends are the congregation's official member names. Matching them to roster entries is mechanical, not a question for Anthony.
- Cross-repo Firebase and Sheet safety rules are in the `lv-zion-firebase-apps` skill.
- Sign-in is one form (username or email, plus password) for members, coordinators and administrators. Passkeys, PINs, magic-link sign-in and step-up prompts are retired (docs/AUTHENTICATION-HISTORY.md). docs/CODEX-HANDOFF.md is superseded and still describes PIN and passkey sign-in: do not work from it.
- Canonical routes are `/manage` and `/me`, reached from `/`. `/partner/manage` and `/partner/me` only redirect to them.
- Authorization is server-owned. New signups start with zero module grants, Preaching stays closed as "Coming soon", public Rooms stays redacted and read-only, and private Worship and Rooms access must never be derived in the browser.
- The Postgres pool is `max: 1` (src/lib/db/connection.ts): never put concurrent database reads in a server-side `Promise.all`. Inside a transaction every helper must use the passed transaction client; a nested pool acquisition is a bug.
- Use fictional fixtures for design and browser journeys. Keep real member names, credentials, tokens, recovery data, secrets and raw production exports out of source, docs, logs, tests, screenshots and review payloads. Never commit `.env.local`, connection strings, passcodes, member exports or database backups.
- docs/PLAN-WORSHIP-PARKING-OFFERING.md and docs/PLAN-ENTRY-REPAIR-BACKUP-RECEIPTS.md are separate, not-started plans: do not edit or remove them unless Anthony asks to work on them.
