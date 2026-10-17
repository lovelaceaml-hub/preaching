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

# Start here

**This app is LIVE.** Real congregation members use https://lvzion.vercel.app.
There is no staging environment. Pushing to `main` auto-deploys to production;
follow the current section's publication workflow.

Read these complete paths before any work:

1. `/Users/anthony/Projects/preaching/docs/HANDOFF.md`: the briefing. Read fact
   −1 at the top first. Sign-in is one form, username or email plus password,
   for members, coordinators, and administrators. Passkeys, PINs, magic-link
   sign-in, and generic step-up prompts are not current flows.
2. `/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md`: the active plan
   and its full `## Build log`. Sections 1A, 1B, 2, and 3 are complete. The
   August 30, 2026 research and review planning gate is complete. Section 4A,
   Administrator account services, APIs, roles, and audit, is implemented and
   gate-verified, including its UI integration and the first-gate closure
   (legacy module-grants route retired) on September 2, 2026 in the Claude
   lane. Section 4B.1 (transfer semantics suite, real PostgreSQL contention
   test, forward migration 046) is likewise implemented and gate-verified.
   Production release 1, on September 3, 2026 (candidate `93628e1`, merged to
   `main` as `a5689e2`, Vercel deployment Ready at 13:28), shipped both of
   these to production, along with migrations 043 through 049. Section 4B.2,
   shared source-freeze integration across writers, queues, workers, exports,
   and ingestion, remains a named residual item; the database-level freeze
   trigger already covers every table. On September 3, 2026 Anthony waived,
   for release purposes, the independent review that Sections 4A through 9A
   had carried as PENDING: no independent PASS is claimed for those sections,
   and the gap is a documentation item only. Do not tell a future agent to
   wait for a Sol and Terra review after September 7, 2026: that review will
   not happen for these sections.
   Canonical user-facing routes are `/manage` and `/me`, accessible from `/`,
   and are now live in current production as of release 1 (the release smoke
   check confirmed `/partner/manage` signed out redirects to the canonical
   `/manage`). Legacy `/partner/manage` and `/partner/me` remain in place as
   redirects to the canonical routes, and APIs are unchanged.
3. `/Users/anthony/Projects/preaching/docs/CURRENT-CONTRACT.md`: confirmed
   current production behavior only.
4. `/Users/anthony/Projects/preaching/docs/LV-ZION-RESEARCH-REVIEW-2026-08-30.md`:
   the durable, read-only planning ledger for Sections 4A through 10. It is
   planning evidence and does not make future behavior live.
5. `/Users/anthony/Projects/preaching/docs/PLAN-2026-ENTRY-REPAIR.md`: the
   completed August repair record when that history is needed.

Fast mode is enabled for this LV Zion plan as of August 30, 2026. Interpret
Anthony's word 'Soul' as Sol. Root Sol remains controller-only and never
implements or mutates project or production state. Up to 10 Sol agents, 20
Terra agents, and 100 Luna agents may run, subject to the platform hard limit
of 100 active agents total, including root and all models. All Sol agents are
limited to planning, research, architecture, coordination, inspection, and
review only. All Terra agents are limited to read-only review and challenge
only. Luna xhigh is the sole lane for implementation, verification,
documentation mutation, Git, migrations, deployments, feature flags, release,
and cutover. Current and future work uses immediate deterministic verification
and rollback evidence. No monitoring, observation, soak, or elapsed wait window
is a required gate or implementation lane. Current reset availability is 99
percent, and no Sol or Terra mutation or operations work is assigned even at
that level.
If either family falls below 40 percent weekly availability, Sol and Terra
return to these same original non-mutation roles. No new Sol or Terra mutation
capsule may start, and any running one stops at its next safe boundary for
Luna xhigh handoff.

Fast-mode parallel work requires independent read-only work or disjoint
absolute-path ownership. Shared migrations, schemas, authorization interfaces,
Git integration, release, production deployment, feature flags, and cutover
retain one explicit owner at a time. Root Sol remains controller-only
and never implements. Claude remains usage-gated to at most three calls total,
only after Sections 4B, 5A, and 9A.

**Lane change, September 1, 2026.** The Codex weekly pool reached 100 percent
used, so Anthony moved implementation to the Claude lane at the Section 4A and
4B boundary. While this lane is active: Fable coordinates only; Claude Sonnet 5
and Opus 5 subagents implement bounded work orders with absolute-path
allowlists; Codex Spark handles bounded mechanical units and verification runs
through `codex-dispatch`; Antigravity Gemini 3.8 Flash (High) or Gemini 3.1 Pro implements bounded
UI, test, documentation, and non-authorization backend units, and Codex Spark
implements exactly specified units as well as mechanical ones; a helper quota
never pauses work, the unit moves to the next available implementer; Claude keeps authorization, transfer, lifecycle, migration,
and credential-adjacent code. Claude grades every
helper's output, and a fresh Claude Opus 5 reviewer stands in for the Sol and
Terra gates until the Codex pool refills. The three-call Claude usage gate
above is superseded. Every other gate, boundary, protected file, and privacy
rule in this file is unchanged. The full record is the Build log entry "Lane
change to Claude at the Section 4A and 4B boundary, 2026-09-01" in
`/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md`.

This full plan continues sequentially in the current chat. Do not require a
fresh chat between sections. Preserve the current section gates, Build log,
required reviews, safety, privacy, protected files, and current authorization.
At each section boundary, complete the active plan Build log, required review,
section commit and push, and next-section handoff before starting the next
unit. A runtime or lane change requires a recorded section-boundary decision.

All planning and implementation commits stay on `codex/lv-zion-app`. Only
Section 9B may merge the reviewed branch into `main`, and only after Anthony's
explicit production-release authorization. Never deploy, migrate, change a
production flag, redirect Firebase, or cut over authority before the named
section gates and owner authorization.

Preserve unrelated Rooms work and these pre-existing untracked plans. Never
edit, stage, overwrite, or discard them:

- `/Users/anthony/Projects/preaching/docs/PLAN-ENTRY-REPAIR-BACKUP-RECEIPTS.md`
- `/Users/anthony/Projects/preaching/docs/PLAN-WORSHIP-PARKING-OFFERING.md`

`/Users/anthony/Projects/preaching/docs/CODEX-HANDOFF.md` is superseded. It
still describes PIN and passkey sign-in. Do not work from it.

The Postgres pool is `max: 1`: never put concurrent database reads in a
`Promise.all` on the server. As of August 14, 2026 every query is serialized
through an in-process lock and carries a hard deadline, so a wedged connection
fails fast instead of hanging for 300 seconds. The rule still stands because
each read then uses its own deadline while waiting in line. Inside a
transaction, every helper must use the passed transaction client. A nested pool
acquisition is a failure. See
`/Users/anthony/Projects/preaching/src/lib/db/connection.ts`.

Use fictional fixtures for design and browser journeys. Keep real member names,
credentials, tokens, recovery data, secrets, and raw production exports out of
source, docs, logs, tests, screenshots, and review payloads. Authorization is
server-owned. New signup begins with zero module grants, Preaching remains
closed as Coming soon, public Rooms remains redacted and read-only, and
private Worship and Rooms access must not be derived in the browser.

## Owner direction, 2026-09-03: fewer reviews, no waiting, cheapest pools first

- Review tier: one controller review per unit on a non-Claude pool (Gemini 3.1 Pro or the Antigravity Claude Sonnet 4.6 pool) or Claude Sonnet 5; never Opus by default; a missing or failed reviewer never stops the release train (record it and continue).
- Implementation: Gemini 3.8 Flash or 3.1 Pro first, Codex when its pools have headroom, Claude Sonnet or Haiku only when a pool is capped or the work is authorization-critical. Claude Fable coordinates only.
- Release: Section 9B runs under the August 30 authorization without owner pauses; owner-only evidence (VoiceOver, TalkBack) is recorded as not measured rather than blocking.
