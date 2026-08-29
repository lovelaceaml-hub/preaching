# LV Zion App: unified member and Administrator platform

Status: Section 3 complete, fully verified and review-complete locally, commit 9d037c7 pushed to origin/codex/lv-zion-app, Section 4A ready and not started, Sol-controlled Luna lane

## Outcome

Rename the visible Vercel product to **LV Zion App** while keeping [https://lvzion.vercel.app](https://lvzion.vercel.app). Preserve authentication, Worship Duty, Study Rooms, and organization foundations, then add a catalog-driven member home and a complete Administrator section.

New accounts begin with no module access. Administrators grant access per active module. Preaching stays visible as **Coming soon**. The Firebase Worship Duty app remains the temporary schedule authority and synchronizes one way into Vercel until Anthony explicitly authorizes the final redirect.

No production launch, Firebase redirect, account deletion, destructive migration, or real-data reconciliation follows automatically from this plan.

## Locked product decisions

- Main repository: `/Users/anthony/Projects/preaching`
- Temporary Firebase sender repository: `/Users/anthony/Projects/worship-duty-app`
- Live URL: [https://lvzion.vercel.app](https://lvzion.vercel.app)
- Visible product name: `LV Zion App`
- Active member modules: `worship` and `rooms`
- Closed module: `preaching`, visible as `Coming soon`
- New registration: account and session, zero module grants
- Module removal: archive and block new access, never delete records or history
- Vercel authority: accounts, grants, roles, preferences, audit, catalog, and future relationships
- Firebase authority during transition: legacy Worship schedule fields only
- Study Rooms Firebase retirement: outside this plan
- Design family: calm service utility
- Prototype data: fictional only
- Release authority: Anthony alone

## Sol-controlled Luna execution contract

- **Controller:** `gpt-5.6-sol`. Sol owns user communication, architecture, scope, section capsules, shared interfaces, integration, Git state, verification, review routing, and release decisions.
- **Implementation:** `executor_luna`, pinned to `gpt-5.6-luna` at max effort. Luna writes only the bounded files assigned by the current section and returns evidence to Sol. Sol does not replace Luna as the production writer unless Anthony approves a recorded section-boundary change.
- **Agents:** use one Luna writer by default. Add read-only `explorer` or `planner_sol` agents only for a named, bounded sidecar. The workspace-write `tester` role is not described as read-only and is not used by this plan. `doc-writer` may run only after the section's code writer has finished, owns only named documentation paths, and never touches code, migrations, tests, Git, or deployment. Parallel writers require separate repositories or worktrees and disjoint absolute-path ownership. Shared migrations, authorization services, indexes, route contracts, and integration files always remain sequential.
- **No capacity fan-out:** this plan does not authorize a 100-agent resident workflow. It authorizes only the agents named in each section. A wider fan-out requires a separate Anthony-approved canary and revised ownership map.
- **Review:** Sol runs the native Codex controller review for every section. The plan preserves the requested independent Claude Opus 5 high review for each section because the work is user-facing, security-sensitive, or data-sensitive. A required independent review has no model substitute. Sonnet fallback is advisory only and can never satisfy the required Opus gate. A failed or rejected required review leaves the section pending.
- **Hygiene:** Haiku 4.5 low runs a read-only, reporting-only mechanical sweep before substantive review. Any accepted hygiene fix returns to the section's single Luna writer.
- **Fallback runtimes:** Antigravity setup lines are boundary-switch fallbacks only. They authorize no work unless Anthony explicitly changes the section lane and Sol records that switch in the Build log.
- **One section at a time:** this is a Steps plan. Each section starts in a fresh chat and stops after its Build log, review, commit, push, and next-section handoff are complete.

## Repository and privacy boundaries

- Production is live and has no staging environment. Pushing reviewed `main` auto-deploys Vercel.
- All planning and implementation commits stay on `codex/lv-zion-app`. Section 9B is the only section allowed to merge that reviewed branch into `main`, and only after Anthony explicitly authorizes the production release.
- Postgres pool maximum is 1. Never put server database reads in `Promise.all`.
- Inside every transaction, every helper receives and uses that transaction's single client. No helper may acquire another pool connection until the transaction ends. Sections 4A, 4B, 5A, and 7 include a nested-acquisition failure test.
- Authentication is centralized in `src/lib/partner/service.ts`, `src/lib/partner/auth-policy.ts`, `src/lib/partner/http.ts`, `src/lib/partner/db.ts`, and `src/proxy.ts`. A section may change one of these only when its allowlist names the exact path and Sol has recorded the public-contract effect first.
- Real member names may move only between production Firebase and production Vercel through the authenticated Worship bridge and may appear only in the authenticated Administrator reconciliation UI. They never enter logs, Build logs, docs, fixtures, prototypes, screenshots, review evidence, or reviewer-visible artifacts.
- Never print, copy, prototype, screenshot, or send credentials, recovery data, passcode hashes, authentication tokens, push tokens, private images, or raw production exports.
- Use fictional fixtures for design and browser journeys. Use privacy-safe counts, hashes, identifiers, and status summaries for reconciliation evidence.
- Preserve unrelated Rooms work and the two pre-existing untracked plan files.
- Secrets belong only in Keychain, Firebase managed secrets, Vercel managed secrets, or another provider secret store already authorized by the repository contract.

## Global verification commands

Run from `/Users/anthony/Projects/preaching` unless a section says otherwise. Every integration and Playwright run uses `LV_ZION_TEST_MODE=true`, `SQLITE_PATH=/private/tmp/lv-zion-app-tests.sqlite`, and no `DATABASE_URL`. Section 2 adds a fail-closed guard that refuses any test target matching the production host or any Vercel production environment. Playwright uses `workers=1` because the database pool maximum is 1.

```text
npm run lint
npm run test
npm_config_cache=/tmp/npm-cache npx tsc --noEmit --incremental false
npm run migrate:partner:check
npm run migrate:partner:rehearse
npm run build
git diff --check
```

Use `npm_config_cache=/tmp/npm-cache` for any npm or npx dependency operation. Do not run server database reads concurrently.

## Required pre-implementation adversarial reviews

Section 1A cannot start until both reviews below are recorded as resolved in the Build log.

1. `planner_sol` reads the canonical plan, AGENTS, and HANDOFF in read-only mode and attacks architecture, ownership, safety, testability, rollback, and Luna sizing.
2. Claude Opus 5 high reads an owner-only isolated copy of this plan with write tools disabled and performs the same independent attack.

Both reviewers receive this verdict-neutral brief:

```text
You are a read-only adversarial plan reviewer. Do not edit files or Git state. Argue against the plan. Identify missing decisions, unsafe assumptions, untestable acceptance criteria, scope creep, rollback gaps, sequencing defects, live-production risks, and sections too ambiguous or too large for executor_luna. Check Sol-controlled Luna routing, exact ownership, design freeze, module access, account lifecycle, duplicate transfer, support mode, Firebase authority and synchronization, release readiness, production release, and deferred redirect. Return actionable findings highest severity first. End with APPROVED, CHANGES_REQUIRED, or BLOCKED. Do not include real member names, credentials, reviewer verdicts from another review, or raw production data.
```

If the Opus call cannot run, the Build log records the exact failure and the review remains pending. No other model silently substitutes for the required Opus attack.

## Frozen design targets

- Target ID: `LV-ZION-CURRENT-1B-20260828`
- Anthony approval date: August 28, 2026
- Selected direction and `docs/DESIGN.md`: Current LV Zion, recorded in Section 1A and expanded here for Section 1B
- Prototype entry: `docs/design/lv-zion-app/prototype/index.html`
- Prototype checks: `docs/design/lv-zion-app/prototype/prototype.spec.ts` and `playwright.lv-zion-prototype.config.ts`
- Fidelity configuration: `lv-zion-app-design-fidelity.config.mjs`
- Fidelity manifest: `docs/design/lv-zion-app/fidelity/approved/manifest.json`
- Reference commit: `237996362b88a5ce4992a02260f1d83488fd29a1`
- Canonical viewports: phone `390 x 844` and desktop `1440 x 900`
- Deterministic fixture: Avery Sample appears only in the member journey, with fictional September 2026 schedule data. The Administrator journey uses no member names and requires the explicit `authority=confirmed` entry state.
- Required states: loading, empty, recoverable error, success, offline or network unavailable, keyboard, visible focus, and reduced motion. Every state is reachable through the prototype query routes and covered by the dedicated Playwright checks.
- Allowed deviations: semantic accessibility markup, visible keyboard focus, reduced-motion behavior, and browser rendering differences that preserve the selected silhouette and interaction contract. No material visual deviation is allowed after freeze.
- Material change definition: a change to layout structure, navigation model, required state inventory, color roles, typography roles, or the signature service interaction.
- Reapproval rule: any material change returns to Anthony for explicit reapproval. References must not be updated to conceal a mismatch.

## Section 1A: Design contracts, directions, and Anthony's choice

Setup: frontier controller high, Luna implementation max, fallback Luna high, Lane: Codex, Review: controller + independent

Claude: Opus 5 high, fallback Sonnet 5 high

Codex: gpt-5.6-sol high controller, gpt-5.6-luna max implementation, fallback gpt-5.6-luna high

Antigravity: gemini-3.1-pro-high high, fallback gemini-3.7-flash-high high

Agents: `explorer` read-only for current journey and asset inventory, then one `executor_luna` writer for contracts and direction artifacts. No parallel writers.

Reviewers: controller=`gpt-5.6-sol` native review; independent=`Claude Opus 5` high, read-only

Hygiene: Haiku 4.5 low sweep before review

### Execution envelope

- Project / unit: LV Zion App, Section 1A, Design contracts, directions, and Anthony's choice
- Read first: `/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md`, `/Users/anthony/Projects/preaching/AGENTS.md`, `/Users/anthony/Projects/preaching/docs/HANDOFF.md`
- In scope: confirm the preserved baseline; complete product, hosting, journey, asset-source, and design-candidate contracts; create two or three privacy-safe phone and desktop directions in the calm service utility family; obtain Anthony's explicit choice and record it.
- Protected / out of scope: no production UI, database, auth, Firebase, Vercel, or real member data changes; do not absorb unrelated Rooms work or the two protected untracked plans.
- Acceptance: exactly two or three genuinely different directions are committed with phone and desktop evidence; all content is fictional; Anthony's exact selection and date are recorded; the LV Zion contract does not modify or reuse the existing Companion, Worship, or Rooms design configs.
- Verify: run `npm run design:lv-zion:directions`, confirm exactly two or three directions, inspect phone and desktop artifacts, run `git diff --check`, and confirm zero em dash or en dash characters in new user-facing artifacts.
- Completion output: Build log facts, direction paths, Anthony's recorded choice, changed files, verification results, reviews, commit and push status, limitations, and Section 1B handoff.

```allowlist
/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md
/Users/anthony/Projects/preaching/docs/DESIGN.md
/Users/anthony/Projects/preaching/docs/DESIGN-CANDIDATES.json
/Users/anthony/Projects/preaching/docs/ASSET-SOURCES.md
/Users/anthony/Projects/preaching/docs/HOSTING-DECISION.md
/Users/anthony/Projects/preaching/docs/design/lv-zion-app
/Users/anthony/Projects/preaching/lv-zion-app-design-contract.config.mjs
/Users/anthony/Projects/preaching/package.json
```

## Section 1B: Clickable prototype and frozen fidelity target

Setup: frontier controller high, Luna implementation max, fallback Luna high, Lane: Codex, Review: controller + independent

Claude: Opus 5 high, fallback Sonnet 5 high

Codex: gpt-5.6-sol high controller, gpt-5.6-luna max implementation, fallback gpt-5.6-luna high

Antigravity: gemini-3.1-pro-high high, fallback gemini-3.7-flash-high high

Agents: one `executor_luna` writer for the selected prototype and separate LV Zion fidelity configuration. A read-only `explorer` may inspect the approved artifacts first. No parallel writers.

Reviewers: controller=`gpt-5.6-sol` native review; independent=`Claude Opus 5` high, read-only

Hygiene: Haiku 4.5 low sweep before review

### Execution envelope

- Project / unit: LV Zion App, Section 1B, Clickable prototype and frozen fidelity target
- Read first: `/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md`, `/Users/anthony/Projects/preaching/docs/DESIGN.md`, `/Users/anthony/Projects/preaching/docs/design/lv-zion-app`
- In scope: expand only Anthony's selected direction into one committed clickable member journey and one committed Administrator journey; include loading, empty, recoverable error, success, keyboard, focus, and reduced-motion states; create separate `design:lv-zion:contract`, `design:lv-zion:approve`, `design:lv-zion:verify`, and `design:lv-zion:review` scripts and configs; freeze a stable target ID in this plan; confirm existing `test:e2e`, `performance:verify`, and `backup:rehearse-restore` scripts remain available.
- Protected / out of scope: do not change production UI or existing Companion, Worship, or Rooms design targets, scripts, manifests, or reference images.
- Acceptance: the prototype works on phone and desktop using fictional fixtures; every required state is reachable; all four named LV Zion design commands pass; this plan contains a `Frozen design targets` block with target ID, approval date, paths, reference commit, viewports, fixture, states, allowed deviations, and reapproval rule. Material change means a change to layout structure, navigation model, required state inventory, color roles, typography roles, or the signature interaction. Any such change returns to Anthony rather than updating the target silently.
- Verify: run the new `design:lv-zion:contract`, `design:lv-zion:approve`, and prototype Playwright commands added in this section; complete keyboard and reduced-motion walkthroughs; run `git diff --check`.
- Completion output: frozen target ID, prototype paths, fidelity manifest, changed files, verification results, reviews, commit and push status, limitations, and Section 2 handoff.

```allowlist
/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md
/Users/anthony/Projects/preaching/docs/DESIGN.md
/Users/anthony/Projects/preaching/docs/DESIGN-CANDIDATES.json
/Users/anthony/Projects/preaching/docs/ASSET-SOURCES.md
/Users/anthony/Projects/preaching/docs/design/lv-zion-app
/Users/anthony/Projects/preaching/lv-zion-app-design-contract.config.mjs
/Users/anthony/Projects/preaching/lv-zion-app-design-fidelity.config.mjs
/Users/anthony/Projects/preaching/playwright.lv-zion-prototype.config.ts
/Users/anthony/Projects/preaching/package.json
```

## Section 2: Module catalog and access foundation

Setup: frontier controller xhigh, Luna implementation max, fallback Luna high, Lane: Codex, Review: controller + independent

Claude: Opus 5 high, fallback Sonnet 5 high

Codex: gpt-5.6-sol xhigh controller, gpt-5.6-luna max implementation, fallback gpt-5.6-luna high

Antigravity: gemini-3.1-pro-high high, fallback gemini-3.7-flash-high high

Agents: one `executor_luna` writer. An optional `explorer` may map consumers read-only before implementation. No parallel writers because schema, authorization, APIs, and compatibility types share one contract.

Reviewers: controller=`gpt-5.6-sol` native review; independent=`Claude Opus 5` high, read-only

Hygiene: Haiku 4.5 low sweep before review

### Execution envelope

- Project / unit: LV Zion App, Section 2, Module catalog and access foundation
- Read first: `/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md`, `/Users/anthony/Projects/preaching/src/lib/partner/service.ts`, `/Users/anthony/Projects/preaching/src/lib/partner/types.ts`
- In scope: add an additive server-only module catalog seeded with `worship`, `preaching`, and `rooms`; support `active`, `coming_soon`, and `archived`; preserve grants and history on archive; generalize access decisions; retain `actor.modules.worship` and `actor.modules.rooms`; add a compile-time server route registry in `src/lib/module-access.ts`; require an exact registry key and route match before activation; add explicit module-denial records and the non-production test-database guard.
- Protected / out of scope: no browser-derived authorization, no executable code generation from Administrator data, no removal of legacy actor fields, no route opening for Preaching, no production migration.
- Acceptance: catalog metadata and immutable keys persist; `coming_soon` and `archived` deny private route access to everyone, including administrators, through the central auth policy and proxy; Administrator dashboard authority remains available separately; for active modules, an explicit denial outranks administrator role, direct grant, and Worship department membership; administrator role otherwise grants every active private module; revoking access creates or updates the explicit denial and the response names every suppressed source; granting clears the denial and creates the direct grant; the public redacted Rooms board remains governed by its existing public policy and never becomes a private module grant; archived grants and denials survive restoration; the account-only card's request state is informational text to ask an administrator and creates no new request record; existing zero-access registration remains a regression gate; placeholder modules report `canActivate=false` until a matching route registry entry ships; every integration test fails closed when `DATABASE_URL` is set, the target host matches production, or Vercel production markers are present.
- Verify: `npm_config_cache=/tmp/npm-cache npx vitest run src/lib/module-access.test.ts src/lib/partner/module-access.integration.test.ts src/lib/partner/actor-authorization.test.ts`, `npm run test`, `npm_config_cache=/tmp/npm-cache npx tsc --noEmit --incremental false`, `npm run migrate:partner:check`, `npm run migrate:partner:rehearse`, `npm run build`, and `git diff --check`.
- Completion output: migration name and checksum, compatibility notes, changed files, test evidence, reviews, commit and push status, and Section 3 handoff.

```allowlist
/Users/anthony/Projects/preaching/migrations/partner/043_module_catalog.sql
/Users/anthony/Projects/preaching/src/lib/module-access.ts
/Users/anthony/Projects/preaching/src/lib/partner/service.ts
/Users/anthony/Projects/preaching/src/lib/partner/types.ts
/Users/anthony/Projects/preaching/src/lib/partner/auth-policy.ts
/Users/anthony/Projects/preaching/src/lib/partner/http.ts
/Users/anthony/Projects/preaching/src/lib/partner/test-database-guard.ts
/Users/anthony/Projects/preaching/src/lib/partner/test-database-guard.test.ts
/Users/anthony/Projects/preaching/src/proxy.ts
/Users/anthony/Projects/preaching/src/app/api/partner/module-grants
/Users/anthony/Projects/preaching/src/app/api/partner/admin/modules
/Users/anthony/Projects/preaching/src/lib/module-access.test.ts
/Users/anthony/Projects/preaching/src/lib/partner/module-access.integration.test.ts
/Users/anthony/Projects/preaching/src/lib/partner/actor-authorization.test.ts
/Users/anthony/Projects/preaching/src/lib/partner/private-pilot.ts
/Users/anthony/Projects/preaching/src/lib/worship/http.ts
/Users/anthony/Projects/preaching/src/lib/rooms/http.ts
/Users/anthony/Projects/preaching/src/lib/rooms/internals.ts
/Users/anthony/Projects/preaching/src/lib/rooms/service.integration.test.ts
/Users/anthony/Projects/preaching/src/lib/rooms/day-of.integration.test.ts
/Users/anthony/Projects/preaching/src/lib/rooms/overrides.integration.test.ts
/Users/anthony/Projects/preaching/src/test/vitest-database-guard.ts
/Users/anthony/Projects/preaching/vitest.config.ts
```

## Section 3: LV Zion App member home and registration journey

Setup: frontier controller high, Luna implementation max, fallback Luna high, Lane: Codex, Review: controller + independent

Claude: Opus 5 high, fallback Sonnet 5 high

Codex: gpt-5.6-sol high controller, gpt-5.6-luna max implementation, fallback gpt-5.6-luna high

Antigravity: gemini-3.1-pro-high high, fallback gemini-3.7-flash-high high

Agents: one `executor_luna` writer. A separate `explorer` may perform a read-only frozen-journey check after the writer finishes. No concurrent UI writers.

Reviewers: controller=`gpt-5.6-sol` native review; independent=`Claude Opus 5` high, read-only

Hygiene: Haiku 4.5 low sweep before review

### Execution envelope

- Project / unit: LV Zion App, Section 3, LV Zion App member home and registration journey
- Read first: `/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md`, `/Users/anthony/Projects/preaching/docs/DESIGN.md`, `/Users/anthony/Projects/preaching/src/app/page.tsx`
- In scope: change browser and installed-app product metadata to LV Zion App while preserving the approved visible LV Zion wordmark; render the approved module cards from a server-owned member-safe catalog projection; keep open registration with zero initial grants and a durable verification-pending result; deliberately set the signup policy to five attempts per IP per hour while retaining the separate five-per-subject layer; show unverified accounts as pending in the existing Administrator access panel and reject every direct grant path until email verification; explain account-only, granted, coming soon, archived, unavailable, and informational request states; show Administrator only for server-derived active authority; preserve the public redacted schedule boundary.
- Protected / out of scope: do not grant modules during registration, infer admin or module state in the browser, open Preaching routes, add a new navigation rail or bottom bar, change the approved card order or palette, redesign the full Administrator workspace, change public Rooms redaction, or change the separate Worship, Rooms, and Lobby TV design families.
- Acceptance: the frozen target remains the Current LV Zion design at 390 by 844 and 1440 by 900; running prose uses a 16px baseline while approved compact metadata may remain smaller; actions remain at least 44 by 44 CSS pixels; registration creates a valid signed-in pending account with zero modules and a durable next step; the sixth signup attempt from one IP within an hour returns 429; unverified accounts are visibly pending and every direct grant path rejects them without a grant or audit mutation; card states and explanations are accurate; signed-out navigation fails closed; keyboard, loading, empty, error, success, offline, and reduced-motion journeys pass; 200 percent text resize and 320 CSS pixel reflow are tested separately; `manifest.ts` changes only `name` and `short_name`, while `id`, `start_url`, and `scope` remain byte-equivalent to the pre-section values; any material fidelity change returns to Anthony.
- Verification split: the real server policy and authorization are proved by PGlite integration tests, while the real Next.js page is exercised through a loopback-only, production-database-denying, `LV_ZION_TEST_MODE=true` browser harness with fictional fixtures. Test-only fixture selection must be impossible when that environment flag is absent and must never create browser authority.
- Verify: create `tests/e2e/lv-zion-member-home.spec.ts` for the registration result, every catalog state, pending Administrator state, auth landmarks, phone and desktop fidelity, keyboard, focus, 200 percent text resize, 320 CSS pixel reflow, reduced motion, and axe; add focused integration coverage for signup rate limiting and unverified grant rejection; run `npm_config_cache=/tmp/npm-cache npx vitest run src/lib/module-access.test.ts src/lib/lv-zion-member-home.test.ts src/lib/partner/signup-rate-limit.integration.test.ts src/lib/partner/module-access.integration.test.ts src/lib/rooms/access.integration.test.ts src/lib/partner/email-auth.integration.test.ts src/lib/partner/actor-authorization.test.ts`; run the dedicated one-worker member-home Playwright configuration; run `npm run design:lv-zion:verify`, `npm run lint`, `npm run test`, `npm_config_cache=/tmp/npm-cache npx tsc --noEmit --incremental false`, `npm run build`, and `git diff --check`.
- Completion output: changed files, screenshots or fidelity evidence, journey results, reviews, commit and push status, limitations, and Section 4A handoff.

```allowlist
/Users/anthony/Projects/preaching/src/app/page.tsx
/Users/anthony/Projects/preaching/src/app/layout.tsx
/Users/anthony/Projects/preaching/src/app/signup/page.tsx
/Users/anthony/Projects/preaching/src/app/signin/page.tsx
/Users/anthony/Projects/preaching/src/components/AppFrame.tsx
/Users/anthony/Projects/preaching/src/components/LvZionMemberHome.tsx
/Users/anthony/Projects/preaching/src/components/LvZionHomeStatus.tsx
/Users/anthony/Projects/preaching/src/components/LvZionModuleNav.tsx
/Users/anthony/Projects/preaching/src/components/auth/AuthFormFallback.tsx
/Users/anthony/Projects/preaching/src/components/auth/SignUpForm.tsx
/Users/anthony/Projects/preaching/src/components/auth/SignInForm.tsx
/Users/anthony/Projects/preaching/src/components/partner/manage/MembersAccessPanel.tsx
/Users/anthony/Projects/preaching/src/app/manifest.ts
/Users/anthony/Projects/preaching/src/lib/module-access.ts
/Users/anthony/Projects/preaching/src/lib/lv-zion-member-home.ts
/Users/anthony/Projects/preaching/src/lib/lv-zion-member-home.test.ts
/Users/anthony/Projects/preaching/src/lib/partner/types.ts
/Users/anthony/Projects/preaching/src/lib/partner/service.ts
/Users/anthony/Projects/preaching/src/lib/partner/auth-policy.ts
/Users/anthony/Projects/preaching/src/lib/partner/rate-limit.ts
/Users/anthony/Projects/preaching/src/lib/partner/signup-rate-limit.integration.test.ts
/Users/anthony/Projects/preaching/src/lib/partner/sqlite-auth.integration.test.ts
/Users/anthony/Projects/preaching/src/lib/partner/module-access.integration.test.ts
/Users/anthony/Projects/preaching/src/lib/partner/email-auth.integration.test.ts
/Users/anthony/Projects/preaching/src/lib/partner/actor-authorization.test.ts
/Users/anthony/Projects/preaching/src/lib/rooms/access.ts
/Users/anthony/Projects/preaching/src/lib/rooms/access.integration.test.ts
/Users/anthony/Projects/preaching/tests/e2e/lv-zion-member-home.spec.ts
/Users/anthony/Projects/preaching/tests/e2e/primary-entrypoint.spec.ts
/Users/anthony/Projects/preaching/playwright.lv-zion-member.config.ts
/Users/anthony/Projects/preaching/scripts/start-lv-zion-member-e2e.mjs
/Users/anthony/Projects/preaching/scripts/start-lv-zion-member-e2e.test.ts
/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md
/Users/anthony/Projects/preaching/docs/HANDOFF.md
/Users/anthony/Projects/preaching/README.md
/Users/anthony/Projects/README.md
```

## Section 4A: Administrator account services, APIs, roles, and audit

Setup: frontier controller xhigh, Luna implementation max, fallback Luna high, Lane: Codex, Review: controller + independent

Claude: Opus 5 high, fallback Sonnet 5 high

Codex: gpt-5.6-sol xhigh controller, gpt-5.6-luna max implementation, fallback gpt-5.6-luna high

Antigravity: gemini-3.1-pro-high high, fallback gemini-3.7-flash-high high

Agents: one `executor_luna` writer for the migration, service, API, and integration-test contract. A read-only `explorer` may inventory linked ownership records. No parallel writers because transaction and authorization boundaries overlap.

Reviewers: controller=`gpt-5.6-sol` native review; independent=`Claude Opus 5` high, read-only

Hygiene: Haiku 4.5 low sweep before review

### Execution envelope

- Project / unit: LV Zion App, Section 4A, Administrator account services, APIs, roles, and audit
- Read first: `/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md`, `/Users/anthony/Projects/preaching/src/lib/partner/service.ts`, `/Users/anthony/Projects/preaching/src/lib/partner/auth-policy.ts`
- In scope: build the server contract for searchable accounts, invitations, module access and source, organization placement, Worship departments, coordinator roles, sessions, and audit history; support profile correction, invitation replacement, recovery setup, suspension, reactivation, module grants, role changes, and non-destructive deletion-request review; place every new privileged route under `/api/partner/admin/*`, protected by the standard active session plus `requireAppAdmin` policy.
- Protected / out of scope: never expose passwords; never transfer credentials; never remove the last administrator; never mutate authority, access, suspension, role, or deletion state without a required reason and audit event; do not create new routes under the legacy `/api/admin` namespace.
- Acceptance: every account lifecycle operation is server-authorized and audited; unauthenticated, ordinary-member, and legacy-token-only requests are rejected; suspension revokes all active sessions; last-administrator protection applies to suspension, role removal, and deletion approval; deletion approval means suspend the account, revoke sessions and grants, redact only approved profile contact fields, retain audit and historical actor references, and mark `deletion_approved` with reason, actor, and timestamp; irreversible deletion remains out of scope and requires a separate Anthony-authorized plan; effective access is explained; password material never appears in API responses; every transaction helper uses the passed transaction client and nested pool acquisition fails a regression test.
- Verify: create and run `src/lib/partner/admin-accounts.integration.test.ts` for authorization, required reasons, deletion terminal state, session revocation, rollback, nested acquisition, and last-admin guards; run `npm_config_cache=/tmp/npm-cache npx vitest run src/lib/partner/admin-accounts.integration.test.ts src/lib/partner/security.test.ts src/lib/partner/module-access.integration.test.ts src/lib/partner/test-database-guard.test.ts`; then run `npm run lint`, `npm run test`, `npm_config_cache=/tmp/npm-cache npx tsc --noEmit --incremental false`, `npm run migrate:partner:check`, `npm run migrate:partner:rehearse`, `npm run build`, and `git diff --check`.
- Completion output: operation matrix, transaction and audit evidence, changed files, reviews, commit and push status, limitations, and Section 4B handoff.

```allowlist
/Users/anthony/Projects/preaching/src/app/api/partner/members
/Users/anthony/Projects/preaching/src/app/api/partner/invitations
/Users/anthony/Projects/preaching/src/app/api/partner/module-grants/route.ts
/Users/anthony/Projects/preaching/src/app/api/partner/global-roles/route.ts
/Users/anthony/Projects/preaching/src/app/api/partner/recovery/route.ts
/Users/anthony/Projects/preaching/src/app/api/partner/audit/route.ts
/Users/anthony/Projects/preaching/src/app/api/partner/admin/accounts
/Users/anthony/Projects/preaching/src/lib/partner/service.ts
/Users/anthony/Projects/preaching/src/lib/partner/types.ts
/Users/anthony/Projects/preaching/src/lib/partner/auth-policy.ts
/Users/anthony/Projects/preaching/src/lib/partner/http.ts
/Users/anthony/Projects/preaching/src/lib/partner/admin-accounts.integration.test.ts
/Users/anthony/Projects/preaching/migrations/partner/044_admin_account_lifecycle.sql
```

## Section 4B: Duplicate-account transfer contract and implementation

Setup: frontier controller xhigh, Luna implementation max, fallback Luna high, Lane: Codex, Review: controller + independent

Claude: Opus 5 high, fallback Sonnet 5 high

Codex: gpt-5.6-sol xhigh controller, gpt-5.6-luna max implementation, fallback gpt-5.6-luna high

Antigravity: gemini-3.1-pro-high high, fallback gemini-3.7-flash-high high

Agents: `explorer` first performs a read-only foreign-key inventory. Sol records the final transfer matrix in this section before one `executor_luna` writer starts. No parallel writers.

Reviewers: controller=`gpt-5.6-sol` native review; independent=`Claude Opus 5` high, read-only

Hygiene: Haiku 4.5 low sweep before review

### Transfer matrix locked before implementation

- **Move and merge:** active module grants, active organization memberships and placements, active global and scoped roles, Worship roster links and department memberships, Worship member preferences and accommodations, Rooms coordinator appointments, ownership of Rooms reservations that have not concluded, active notification preferences, and future assignment-member ownership. Concluded and cancelled reservations remain historical and do not move.
- **Destination wins on collision:** verified email, username, password credential, recovery configuration, notification destination, and any already-active equivalent grant, membership, or role. Source values may fill only a destination field that is empty and non-credential.
- **Never move:** password credentials, email-auth tokens, recovery tokens, passkeys, PIN credentials, sessions, auth attempts, invitation secrets, support-session secrets, push tokens, or any credential-adjacent row.
- **Preserve historical actor references:** `created_by`, `updated_by`, `approved_by`, `reviewed_by`, `recorded_by`, `inviter`, `actor_user_id`, audit events, prior reservation decisions, prior assignment versions, and other evidence of who actually acted stay linked to the source account.
- **Source cleanup after verified apply:** revoke all source sessions and pending auth or recovery tokens, cancel unaccepted invitations addressed to the source identity, end duplicate active grants or roles that were merged, deactivate the source profile, retain tombstoned email and username uniqueness, and retain an immutable informational redirect reference to the destination account. The redirect is never consulted during authentication.
- **Eligibility:** both accounts must be active at preview; destination must already have a usable credential; source and destination must differ; transferring the last administrator is refused unless destination already holds active administrator authority; suspended or already-transferred accounts are refused.
- **Concurrency and replay:** preview returns an opaque transfer revision derived from both account versions and the complete move/collision set; apply locks the two profile rows in stable ID order, sets `transfer_in_progress` on the source, makes every grant, membership, role, reservation-owner, and preference write reject that source, re-computes the preview, rejects stale revisions, runs one transaction, records one transfer ID, and returns the prior result on an exact idempotent replay. The idempotency key is the hash of transfer revision, source ID, destination ID, and reason. Reusing that key with different parameters returns 409.
- **Rollback and correction:** any collision or failed verification rolls back the full transaction and leaves both accounts active and sessions unchanged. The transfer journal stores the exact moved rows and before-values. A preview-first reversal may apply only that journal when neither account nor moved row has changed since transfer; otherwise reversal is blocked for manual review. No broad database restore is automatic.

### Execution envelope

- Project / unit: LV Zion App, Section 4B, Duplicate-account transfer contract and implementation
- Read first: `/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md`, `/Users/anthony/Projects/preaching/src/lib/partner/service.ts`, `/Users/anthony/Projects/preaching/migrations/partner/044_admin_account_lifecycle.sql`
- In scope: preview-first transfer and reversal service APIs implementing the locked matrix; transaction, source freeze, revision, idempotency, audit, source deactivation, and default-off `LV_ZION_ACCOUNT_TRANSFER_ENABLED` gate.
- Protected / out of scope: never transfer credentials or rewrite historical actor references; no apply without preview revision and required reason; no automatic deletion.
- Acceptance: the read-only inventory confirms every live foreign key is classified in the matrix before writing; preview lists every move, merge, preserved reference, collision, revocation, and refusal; all writes reject a `transfer_in_progress` source; apply is atomic and stale-safe; exact replay is idempotent and same-key-different-parameters returns 409; a concurrent mid-apply grant cannot be orphaned; source deactivates only after post-write verification inside the transaction; the feature returns 404 while its flag is off; reversal preview and apply obey the journal and stale checks; every transaction helper uses the passed client.
- Verify: create `src/lib/partner/account-transfer.integration.test.ts`; test every matrix class, stable lock ordering, stale preview, collision rollback, concurrent grant rejection, exact replay, key conflict, last-admin refusal, session revocation, unchanged credentials, default-off flag, successful reversal, and stale reversal refusal; run `npm_config_cache=/tmp/npm-cache npx vitest run src/lib/partner/account-transfer.integration.test.ts src/lib/partner/security.test.ts src/lib/partner/test-database-guard.test.ts`, `npm run test`, `npm_config_cache=/tmp/npm-cache npx tsc --noEmit --incremental false`, `npm run migrate:partner:check`, `npm run migrate:partner:rehearse`, `npm run build`, and `git diff --check`.
- Completion output: final table-by-table matrix, changed files, transaction and test evidence, reviews, commit and push status, limitations, and Section 4C handoff.

```allowlist
/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md
/Users/anthony/Projects/preaching/migrations/partner/045_account_transfers.sql
/Users/anthony/Projects/preaching/src/lib/partner/account-transfer.ts
/Users/anthony/Projects/preaching/src/lib/partner/account-transfer.integration.test.ts
/Users/anthony/Projects/preaching/src/lib/partner/service.ts
/Users/anthony/Projects/preaching/src/app/api/partner/admin/accounts/transfer
```

## Section 4C: Administrator account interface and lifecycle journeys

Setup: frontier controller high, Luna implementation max, fallback Luna high, Lane: Codex, Review: controller + independent

Claude: Opus 5 high, fallback Sonnet 5 high advisory only

Codex: gpt-5.6-sol high controller, gpt-5.6-luna max implementation, fallback gpt-5.6-luna high

Antigravity: boundary-switch fallback only, gemini-3.1-pro-high high

Agents: one `executor_luna` UI writer. A separate `explorer` may perform a read-only accessibility walkthrough after implementation.

Reviewers: controller=`gpt-5.6-sol` native review; independent=`Claude Opus 5` high, read-only, no substitute

Hygiene: Haiku 4.5 low read-only sweep before review

### Execution envelope

- Project / unit: LV Zion App, Section 4C, Administrator account interface and lifecycle journeys
- Read first: `/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md`, `/Users/anthony/Projects/preaching/src/lib/partner/types.ts`, `/Users/anthony/Projects/preaching/src/components/partner/manage/ManagementApp.tsx`
- In scope: replace Preaching Companion organization framing with platform Administrator; build searchable account, invitation, access, organization, Worship role, session, audit, deletion-review, transfer, and reversal interfaces against the recorded Sections 4A and 4B contracts.
- Protected / out of scope: no service, migration, authentication-policy, or transfer-contract changes; no password or secret display; no transfer or reversal control while its server flag is off.
- Acceptance: every lifecycle operation previews impact, requires a reason where specified, confirms server success, and displays effective access source; pending unverified registrations are clearly labeled and cannot receive grants; deletion approval explains its non-destructive terminal state; transfer and reversal are disabled with plain-language explanation while the flag is off; phone, desktop, keyboard, loading, empty, error, and success journeys pass.
- Verify: create `tests/e2e/lv-zion-admin-accounts.spec.ts` and `tests/e2e/lv-zion-account-transfer.spec.ts`; run both with `LV_ZION_TEST_MODE=true`, `SQLITE_PATH=/private/tmp/lv-zion-app-tests.sqlite`, `DATABASE_URL` unset, and Playwright `workers=1`; include axe checks; run `npm run lint`, `npm run test`, `npm_config_cache=/tmp/npm-cache npx tsc --noEmit --incremental false`, `npm run build`, and `git diff --check`.
- Completion output: interface and journey evidence, changed files, reviews, commit and push status, limitations, and Section 5A handoff.

```allowlist
/Users/anthony/Projects/preaching/src/app/partner/manage/page.tsx
/Users/anthony/Projects/preaching/src/components/partner/manage/ManagementApp.tsx
/Users/anthony/Projects/preaching/src/components/partner/manage/MembersAccessPanel.tsx
/Users/anthony/Projects/preaching/src/components/partner/manage/InvitationsPanel.tsx
/Users/anthony/Projects/preaching/src/components/partner/manage/PeoplePanel.tsx
/Users/anthony/Projects/preaching/src/components/partner/manage/AccountTransferPanel.tsx
/Users/anthony/Projects/preaching/src/components/partner/manage/client.ts
/Users/anthony/Projects/preaching/src/components/partner/manage/types.ts
/Users/anthony/Projects/preaching/tests/e2e/lv-zion-admin-accounts.spec.ts
/Users/anthony/Projects/preaching/tests/e2e/lv-zion-account-transfer.spec.ts
```

## Section 5A: Support-session security foundation

Setup: frontier controller xhigh, Luna implementation max, fallback Luna high, Lane: Codex, Review: controller + independent

Claude: Opus 5 high, fallback Sonnet 5 high

Codex: gpt-5.6-sol xhigh controller, gpt-5.6-luna max implementation, fallback gpt-5.6-luna high

Antigravity: gemini-3.1-pro-high high, fallback gemini-3.7-flash-high high

Agents: one `executor_luna` writer for server policy, persistence, APIs, and tests. A separate `explorer` may inspect the finished restriction matrix read-only.

Reviewers: controller=`gpt-5.6-sol` native review; independent=`Claude Opus 5` high, read-only

Hygiene: Haiku 4.5 low sweep before review

### Execution envelope

- Project / unit: LV Zion App, Section 5A, Support-session security foundation
- Read first: `/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md`, `/Users/anthony/Projects/preaching/src/lib/partner/service.ts`, `/Users/anthony/Projects/preaching/src/lib/partner/support.ts`
- In scope: separate support-session persistence, server context, policy, API, and audit model under `/api/partner/admin/support-sessions`; administrator is always the actor and target member is always the subject; maximum lifetime is 15 minutes; one active support session per administrator; maximum five creations per administrator and target per rolling 24 hours with a 30-minute cooldown; creation requires a reason; explicit exit, expiry, administrator logout, administrator authority loss or suspension, and target suspension or deactivation terminate the session; default-off `LV_ZION_SUPPORT_MODE_ENABLED` gate.
- Protected / out of scope: preserve `src/lib/partner/support.ts` and all existing support-request APIs unchanged; no member credential issuance, password or recovery-secret access, credential changes, write actions, destructive actions, administrator-authority changes, silent impersonation, or repurposing of support-request records.
- Acceptance: support mode returns 404 while its flag is off; when enabled it is default-deny and read-only; the positive allowlist is limited to viewing the target's member home, Worship member view, Rooms member view, module access explanation, and member-visible activity; subject resolution occurs only in the server support context and never replaces the authenticated actor; every request rechecks administrator authority, target state, session state, expiry, rate limit, and allowed route through central auth and HTTP policy; member activity is created immediately at session start and no email notification is sent by default; audit events store both identities, reason, scope, start, use, termination, and expiry; records follow the permanent audit-retention policy; every transaction helper uses the passed client.
- Verify: create `src/lib/partner/support-session.integration.test.ts`; test the default-off flag, positive allowlist, every denied credential and mutation route, 15-minute boundary, one-active-session rule, five-per-day limit, cooldown, logout and authority revocation, target suspension, immediate member activity, actor and subject audit fields, nested acquisition, and rollback; run `npm_config_cache=/tmp/npm-cache npx vitest run src/lib/partner/support-session.integration.test.ts src/lib/partner/security.test.ts src/lib/partner/http.test.ts src/lib/partner/test-database-guard.test.ts`, `npm run test`, `npm_config_cache=/tmp/npm-cache npx tsc --noEmit --incremental false`, `npm run migrate:partner:check`, `npm run migrate:partner:rehearse`, `npm run build`, and `git diff --check`.
- Completion output: positive action and route matrix, audit and expiry evidence, changed files, reviews, commit and push status, limitations, and Section 5B handoff.

```allowlist
/Users/anthony/Projects/preaching/migrations/partner/046_admin_support_sessions.sql
/Users/anthony/Projects/preaching/src/lib/partner/support-session.ts
/Users/anthony/Projects/preaching/src/lib/partner/support-session-policy.ts
/Users/anthony/Projects/preaching/src/lib/partner/support-session.integration.test.ts
/Users/anthony/Projects/preaching/src/lib/partner/auth-policy.ts
/Users/anthony/Projects/preaching/src/lib/partner/http.ts
/Users/anthony/Projects/preaching/src/app/api/partner/admin/support-sessions
```

## Section 5B: Support-mode interface and member activity

Setup: frontier controller high, Luna implementation max, fallback Luna high, Lane: Codex, Review: controller + independent

Claude: Opus 5 high, fallback Sonnet 5 high

Codex: gpt-5.6-sol high controller, gpt-5.6-luna max implementation, fallback gpt-5.6-luna high

Antigravity: gemini-3.1-pro-high high, fallback gemini-3.7-flash-high high

Agents: one `executor_luna` UI writer. A separate `explorer` may perform a read-only accessibility and restriction walkthrough afterward.

Reviewers: controller=`gpt-5.6-sol` native review; independent=`Claude Opus 5` high, read-only

Hygiene: Haiku 4.5 low sweep before review

### Execution envelope

- Project / unit: LV Zion App, Section 5B, Support-mode interface and member activity
- Read first: `/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md`, `/Users/anthony/Projects/preaching/src/lib/partner/support-session-policy.ts`, `/Users/anthony/Projects/preaching/src/components/AppFrame.tsx`
- In scope: Administrator start and exit controls, unavoidable banner, target identity, exact expiration, read-only route navigation across the member home, Worship member view, and Rooms member view, plus a new member-visible activity surface; create a new `SupportModePanel.tsx` and leave the existing `SupportPanel.tsx` ticket inbox intact.
- Protected / out of scope: no support policy changes, no hidden or dismissible active banner, no credential or destructive controls, no member-auth cookie or credential creation.
- Acceptance: banner persists on every allowed screen until exit or expiry; keyboard and screen-reader users receive the same identity and expiry information; forbidden destinations remain unavailable; member activity shows administrator identity, reason, start, end, and status without secrets; the UI is unavailable while the server flag is off; any material fidelity change returns to Anthony.
- Verify: create `tests/e2e/lv-zion-support-mode.spec.ts`; run it on phone and desktop with fictional accounts; run `npm_config_cache=/tmp/npm-cache npx playwright test tests/e2e/lv-zion-support-mode.spec.ts`; run the accessibility assertions in that spec, `npm run lint`, `npm run test`, `npm_config_cache=/tmp/npm-cache npx tsc --noEmit --incremental false`, `npm run build`, and `git diff --check`.
- Completion output: interface evidence, accessibility and restriction results, changed files, reviews, commit and push status, limitations, and Section 6A handoff.

```allowlist
/Users/anthony/Projects/preaching/src/components/partner/manage/SupportModePanel.tsx
/Users/anthony/Projects/preaching/src/components/partner/manage/ManagementApp.tsx
/Users/anthony/Projects/preaching/src/components/partner/manage/client.ts
/Users/anthony/Projects/preaching/src/components/partner/manage/types.ts
/Users/anthony/Projects/preaching/src/components/AppFrame.tsx
/Users/anthony/Projects/preaching/src/app/page.tsx
/Users/anthony/Projects/preaching/src/components/worship/MemberWorshipDutyApp.tsx
/Users/anthony/Projects/preaching/src/components/rooms/RoomsSchedulerApp.tsx
/Users/anthony/Projects/preaching/src/components/MemberActivityPanel.tsx
/Users/anthony/Projects/preaching/src/app/api/partner/me/route.ts
/Users/anthony/Projects/preaching/tests/e2e/lv-zion-support-mode.spec.ts
```

## Section 6A: Platform operations interface and data clarity

Setup: frontier controller high, Luna implementation max, fallback Luna high, Lane: Codex, Review: controller + independent

Claude: Opus 5 high, fallback Sonnet 5 high

Codex: gpt-5.6-sol high controller, gpt-5.6-luna max implementation, fallback gpt-5.6-luna high

Antigravity: gemini-3.1-pro-high high, fallback gemini-3.7-flash-high high

Agents: one `executor_luna` writer for UI and operational integration. No documentation writer runs in this section.

Reviewers: controller=`gpt-5.6-sol` native review; independent=`Claude Opus 5` high, read-only

Hygiene: Haiku 4.5 low sweep before review

### Execution envelope

- Project / unit: LV Zion App, Section 6A, Platform operations interface and data clarity
- Read first: `/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md`, `/Users/anthony/Projects/preaching/docs/HANDOFF.md`, `/Users/anthony/Projects/preaching/src/components/partner/manage/ManagementApp.tsx`
- In scope: Administrator areas for Apps, Accounts, Access and roles, Worship Duty, Study Rooms, Support, Audit, and System status; reuse existing Worship and Rooms server capabilities; show source, last update, freshness, unresolved mappings, counts, Sheet-overridden-by-Firebase correction counts, and actionable errors; explain at placeholder-module creation time that activation is disabled until a matching code registry entry ships.
- Protected / out of scope: no duplicate scheduling logic, no Preaching route or feature-flag opening, no change to Study Rooms Firebase retirement plan, no raw member-name inventory in docs.
- Acceptance: each area is reachable and permission-correct; system status explains data clearly; operational components reuse existing services; placeholder activate controls are disabled with an explanation; Firebase-only corrections override conflicting Sheet values during transition and the status area surfaces those override counts; Preaching remains Coming soon; any material fidelity change returns to Anthony.
- Verify: create `tests/e2e/lv-zion-admin-operations.spec.ts` and `src/components/partner/manage/SystemStatusPanel.test.tsx`; run `npm_config_cache=/tmp/npm-cache npx vitest run src/components/partner/manage/SystemStatusPanel.test.tsx src/components/worship/MemberWorshipDutyApp.test.ts src/components/rooms/RoomsSchedulerApp.test.tsx`; run `npm_config_cache=/tmp/npm-cache npx playwright test tests/e2e/lv-zion-admin-operations.spec.ts` with phone, desktop, and axe assertions; run `npm run design:lv-zion:verify`, `npm run lint`, `npm run test`, `npm_config_cache=/tmp/npm-cache npx tsc --noEmit --incremental false`, `npm run build`, and `git diff --check`.
- Completion output: operations map, changed files, reviews, commit and push status, limitations, and Section 6B handoff.

```allowlist
/Users/anthony/Projects/preaching/src/components/partner/manage/ManagementApp.tsx
/Users/anthony/Projects/preaching/src/components/partner/manage/AppsPanel.tsx
/Users/anthony/Projects/preaching/src/components/partner/manage/SystemStatusPanel.tsx
/Users/anthony/Projects/preaching/src/components/partner/manage/SystemStatusPanel.test.tsx
/Users/anthony/Projects/preaching/src/components/partner/manage/client.ts
/Users/anthony/Projects/preaching/src/components/partner/manage/types.ts
/Users/anthony/Projects/preaching/src/components/worship/WorshipAdminPanel.tsx
/Users/anthony/Projects/preaching/src/components/rooms/RoomsSchedulerApp.tsx
/Users/anthony/Projects/preaching/src/app/partner/manage/page.tsx
/Users/anthony/Projects/preaching/tests/e2e/lv-zion-admin-operations.spec.ts
```

## Section 6B: Firebase collection inventory and operational documentation

Setup: balanced controller high, Luna documentation xhigh, fallback Luna high, Lane: Codex, Review: controller + independent

Claude: Opus 5 high required independent reviewer, Sonnet 5 high advisory only

Codex: gpt-5.6-sol high controller, gpt-5.6-luna xhigh documentation writer, fallback gpt-5.6-luna high

Antigravity: boundary-switch fallback only, gemini-3.7-flash-high high

Agents: one `doc-writer` after Sol completes the read-only inventory. It owns only the three documentation paths below.

Reviewers: controller=`gpt-5.6-sol` native review; independent=`Claude Opus 5` high, read-only, no substitute

Hygiene: Haiku 4.5 low read-only sweep before review

### Execution envelope

- Project / unit: LV Zion App, Section 6B, Firebase collection inventory and operational documentation
- Read first: `/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md`, `/Users/anthony/Projects/worship-duty-app/docs/HANDOFF.md`, `/Users/anthony/Projects/worship-duty-app/docs/PLAYBOOK.md`
- In scope: inventory every Firebase Worship collection and classify it as synchronized, already migrated, Vercel-only equivalent, legacy-only, excluded secret or credential data, or intentionally retained; document source, authority, fields allowed across the bridge, cutover treatment, and rollback treatment using names, schema labels, counts, and hashes only.
- Protected / out of scope: no Firestore read that prints document contents or member names; no code, config, secret, Firebase, or production change; no Study Rooms retirement change.
- Acceptance: every documented collection has exactly one classification; the inventory agrees with the authority matrix; excluded credentials and tokens are explicit; manual Firebase corrections and their Sheet conflict rule are documented; HANDOFF and USER-MANUAL explain current transition behavior in plain language.
- Verify: compare the inventory to repository source and existing docs read-only; confirm no member names, credentials, tokens, raw documents, or private values appear; run link checks and `git diff --check`.
- Completion output: collection counts by classification, changed docs, verification evidence, reviews, commit and push status, limitations, and Section 7 handoff.

```allowlist
/Users/anthony/Projects/preaching/docs/FIREBASE-DATA-INVENTORY.md
/Users/anthony/Projects/preaching/docs/HANDOFF.md
/Users/anthony/Projects/preaching/docs/USER-MANUAL.md
```

## Worship transition authority matrix

| Data | Authority before cutover | Bridge behavior | Cutover rule |
| --- | --- | --- | --- |
| `schedule/*` service date, time, service name, worship label, assignments, and choir-song projection | Firebase Firestore materialized schedule. It combines Google Sheet fields with manual Firebase-only corrections and extra services. | Sections 7 and 8 send the validated Firestore projection one way to Vercel. Vercel never writes it back. | Freeze all Firebase schedule writers first, then send one final full projection and compare hashes and counts. |
| Google Sheet source and scheduled Sheet synchronization | Google Sheet remains upstream for the fields its documented parser recognizes. | The new bridge does not read or write the Sheet directly. | Pause scheduled Sheet synchronization during the authorized freeze window. Never add a Firestore-to-Sheet path. |
| Firebase `app/members` and `app/nameMap` | Firebase supports legacy display and name normalization only. | Values may be offered only to the explicit Administrator reconciliation queue. They never create or merge Vercel accounts automatically. | Preserve as read-only rollback evidence. |
| Vercel profiles, credentials, sessions, grants, roles, departments, preferences, support records, and audit | Vercel | Never sent to Firebase. | Remain Vercel-only. |
| Firebase tokens, passcode hashes, settings secrets, `sent/*`, and authentication data | Firebase legacy internal data | Excluded from every bridge payload and log. | Preserve privately or retire under a separate explicit security plan. |
| Song setlists, song statistics, and sung history | Existing Firebase and Vercel dual-write pipeline | No new collection bridge in Sections 7 or 8. Compare privacy-safe counts and hashes during release readiness. | During authorized cutover, stop only the Firebase side of `/Users/anthony/tools/song-ingest` after Vercel parity is proven. Preserve Vercel delivery. |
| ICS and public schedule functions | Firebase before and after this plan's redirect | No behavior change during bridge implementation. | Exclude their exact Hosting paths and function rewrites from the redirect. Keep Firebase serving them until a separately approved Vercel equivalent passes subscribed-client testing. |

Every HTTP body is bounded to 1 MiB, 50 services, 40 assignments per service, 128 characters per identifier or label, and ISO 8601 timestamps. A full snapshot may contain at most 2,000 services split into ordered parts with one snapshot ID, part index, part count, per-part hash, full-snapshot hash, source sequence, and final completeness marker. Vercel stages parts and adopts nothing until every part and hash is present; missing, duplicate-conflicting, or expired partial snapshots are rejected and removed without changing the last-good schedule. Authentication uses a managed HMAC secret over the exact body plus timestamp, rejects timestamps outside five minutes, and records a key ID without recording the secret or signature. Rotation accepts old and new managed keys for a 24-hour overlap, then removes the old key after both sender modes prove the new key.

## Section 7: Vercel Firebase ingestion and reconciliation

Setup: frontier controller xhigh, Luna implementation max, fallback Luna high, Lane: Codex, Review: controller + independent

Claude: Opus 5 high, fallback Sonnet 5 high

Codex: gpt-5.6-sol xhigh controller, gpt-5.6-luna max implementation, fallback gpt-5.6-luna high

Antigravity: gemini-3.1-pro-high high, fallback gemini-3.7-flash-high high

Agents: one `executor_luna` writer. A read-only `explorer` may inspect existing Worship source contracts first. No parallel writers because ingestion, ledger, mapping, and reconciliation share transactions.

Reviewers: controller=`gpt-5.6-sol` native review; independent=`Claude Opus 5` high, read-only

Hygiene: Haiku 4.5 low sweep before review

### Execution envelope

- Project / unit: LV Zion App, Section 7, Vercel Firebase ingestion and reconciliation
- Read first: `/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md`, `/Users/anthony/Projects/preaching/src/lib/firebase-public-schedules.ts`, `/Users/anthony/Projects/preaching/vercel.json`
- In scope: authenticated idempotent ingestion endpoint and durable run ledger; event and ordered multipart full-snapshot modes; globally monotonic source sequence, source revision, service IDs, approved schedule fields, assignment names, timestamps, part and payload hashes; explicit roster mappings; unresolved-name queue; last success and attempt status; managed-key rotation support. Section 7 accepts scheduled full snapshots, while Section 8 owns the Firebase scheduler that sends them. No `vercel.json` change is required.
- Protected / out of scope: unknown names never create accounts or cross departments; Firebase authentication tokens, push tokens, passcode hashes, credentials, and unrelated collections are rejected or excluded; failed sync never replaces the last verified schedule.
- Acceptance: HMAC, five-minute timestamp, key ID, 1 MiB body, 50-service part, 40-assignment, 2,000-service snapshot, and 128-character limits are enforced before staging; source sequence must be strictly greater than the last adopted sequence, including for a validly signed in-window request; stale, replayed, malformed, oversized, partial, expired, and conflicting payloads fail predictably; exact valid repeats are idempotent; explicit same-department mapping is required; complete multipart snapshots repair missed events; no partial snapshot changes live data; the internal route returns 401 for unauthenticated and ordinary-member session requests, sets `Cache-Control: no-store`, and is absent from public navigation and indexing; status and all logs contain counts, hashes, key IDs, source IDs, and timing only, never member names; the last verified Vercel schedule remains active after any failed run; transaction helpers never acquire a nested connection.
- Verify: create `src/lib/worship/firebase-sync.integration.test.ts`; run HMAC, rotation overlap, timestamp, signed stale sequence, replay, event, multipart full snapshot, missing part, conflicting part, expiry, limits, mapping, conflict, nested acquisition, rollback, no-store, member-session 401, and preserve-last-good cases with `npm_config_cache=/tmp/npm-cache npx vitest run src/lib/worship/firebase-sync.integration.test.ts src/lib/worship/service.test.ts src/lib/partner/test-database-guard.test.ts`; run `npm run migrate:partner:check`, `npm run migrate:partner:rehearse`, `npm run test`, `npm_config_cache=/tmp/npm-cache npx tsc --noEmit --incremental false`, `npm run build`, and `git diff --check`.
- Completion output: API contract, ledger and mapping evidence, changed files, reviews, commit and push status, limitations, and Section 8 handoff.

```allowlist
/Users/anthony/Projects/preaching/migrations/partner/047_worship_firebase_sync.sql
/Users/anthony/Projects/preaching/src/lib/worship/firebase-sync.ts
/Users/anthony/Projects/preaching/src/lib/worship/firebase-sync.integration.test.ts
/Users/anthony/Projects/preaching/src/app/api/internal/worship-firebase-sync
/Users/anthony/Projects/preaching/src/components/worship/WorshipAdminPanel.tsx
```

## Section 8: Firebase sender and transition safeguards

Setup: frontier controller xhigh, Luna implementation max, fallback Luna high, Lane: Codex, Review: controller + independent

Claude: Opus 5 high, fallback Sonnet 5 high

Codex: gpt-5.6-sol xhigh controller, gpt-5.6-luna max implementation, fallback gpt-5.6-luna high

Antigravity: gemini-3.1-pro-high high, fallback gemini-3.7-flash-high high

Agents: one `executor_luna` writer in `/Users/anthony/Projects/worship-duty-app`. A separate `explorer` may verify payload minimization and retry behavior read-only. No writer may touch the Vercel repository in this section.

Reviewers: controller=`gpt-5.6-sol` native review; independent=`Claude Opus 5` high, read-only

Hygiene: Haiku 4.5 low sweep before review

### Execution envelope

- Project / unit: LV Zion App, Section 8, Firebase sender and transition safeguards
- Read first: `/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md`, `/Users/anthony/Projects/worship-duty-app/docs/HANDOFF.md`, `/Users/anthony/Projects/worship-duty-app/functions/index.js`
- In scope: add new exported functions `onVercelScheduleWrite` and `worshipVercelReconcile` without modifying or redeploying the existing `onScheduleWrite`; maintain a global source sequence transactionally; send bounded event projections and ordered multipart full snapshots; retry, deduplication, timeout, failure logging, managed secret and key-ID references, 24-hour rotation overlap, and privacy-safe parity counts and hashes.
- Protected / out of scope: no Firebase user-experience change, redirect, hosting shutdown, auth token, push token, passcode hash, credential, or unrelated collection transfer; no secret in either repository or logs.
- Acceptance: sender emits only the authority-matrix schedule fields; event and periodic paths share one canonical projection, monotonic sequence, chunking algorithm, and hashes; retries are limited to three attempts with exponential delay and a 10-second request timeout; duplicate revisions do not create duplicate Vercel runs; Vercel failures never fail the existing notification trigger or Firebase editing; logs and failure receipts contain revision, sequence, counts, hashes, key ID, timing, and status only, never member names; existing push, reminder, `onScheduleWrite`, ICS, scheduled Sheet sync, public schedule, and song behavior remain unchanged; Completion output records exact exported function names and narrow deploy command.
- Verify: from `/Users/anthony/Projects/worship-duty-app/functions`, run `npm test` and the new `node --test test/worship-sync.test.js`; run the local mocked-endpoint test for success, timeout, retry exhaustion, duplicate revision, and full snapshot; inspect the fixture and captured logs for prohibited fields; run `git diff --check` in `/Users/anthony/Projects/worship-duty-app`.
- Completion output: sender contract, privacy evidence, retry evidence, changed files, reviews, commit and push status, limitations, and Section 8B handoff.

```allowlist
/Users/anthony/Projects/worship-duty-app/functions/index.js
/Users/anthony/Projects/worship-duty-app/functions/worship-sync.js
/Users/anthony/Projects/worship-duty-app/functions/test/worship-sync.test.js
/Users/anthony/Projects/worship-duty-app/functions/package.json
/Users/anthony/Projects/worship-duty-app/functions/package-lock.json
/Users/anthony/Projects/worship-duty-app/firebase.json
/Users/anthony/Projects/worship-duty-app/docs/HANDOFF.md
/Users/anthony/Projects/worship-duty-app/docs/PLAYBOOK.md
/Users/anthony/Projects/worship-duty-app/README.md
```

## Section 8B: Complete Vercel Worship authoring and cutover controls

Setup: frontier controller xhigh, Luna implementation max, fallback Luna high, Lane: Codex, Review: controller + independent

Claude: Opus 5 high, fallback Sonnet 5 high

Codex: gpt-5.6-sol xhigh controller, gpt-5.6-luna max implementation, fallback gpt-5.6-luna high

Antigravity: gemini-3.1-pro-high high, fallback gemini-3.7-flash-high high

Agents: one `executor_luna` writer in the Vercel repository. An `explorer` may first inventory existing Worship authoring read-only. No parallel writers because service mutation, assignments, publication, source authority, and audit share one transaction contract.

Reviewers: controller=`gpt-5.6-sol` native review; independent=`Claude Opus 5` high, read-only

Hygiene: Haiku 4.5 low sweep before review

### Execution envelope

- Project / unit: LV Zion App, Section 8B, Complete Vercel Worship authoring and cutover controls
- Read first: `/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md`, `/Users/anthony/Projects/preaching/src/lib/worship/service.ts`, `/Users/anthony/Projects/preaching/src/components/worship/WorshipAdminPanel.tsx`
- In scope: inventory and complete Vercel authoring for regular and extra services, service date and time, service and worship labels, choir song line, Media, Parking, Offering, assignment drafts, publish, cancellation, rollback, history, validation, audit, and source-authority status; reuse existing generation and assignment services; add missing service-management routes; keep imported Firebase rows read-only while Firebase is authoritative; add an atomic authority transition that can move from `firebase` to `vercel` only after a verified final snapshot; add a default-off `LV_ZION_WORSHIP_AUTHORING_ENABLED` feature flag.
- Protected / out of scope: no cutover, Firebase write freeze, Sheet shutdown, redirect, production flag enablement, or production mutation; no duplicate scheduling engine when an existing server capability can be reused.
- Acceptance: the fictional Administrator journey can create, edit, cancel, publish, and roll back every schedule field listed in the authority matrix; published assignment and song history remain auditable; bridge-owned rows reject Vercel mutation before cutover; the authority transition is transactional, reasoned, audited, reversible before any subsequent Vercel-authored write, and rejects transition unless final-sync parity evidence is current; after transition, the ingestion endpoint records and rejects schedule adoption rather than overwriting Vercel-authored data; the Google Sheet becomes a read-only historical source after cutover and its scheduled synchronization has no ongoing upstream authority; when the feature flag is off, every new authoring route fails closed and the UI explains that Firebase remains authoritative.
- Verify: add focused service-authoring, authority-transition, nested-connection, permission, audit, flag-off, imported-row, publish, cancellation, rollback, and post-transition-ingestion tests; run those tests with the global non-production guard and one worker; run `npm run test`, `npm_config_cache=/tmp/npm-cache npx tsc --noEmit --incremental false`, `npm run build`, the fictional Worship Administrator Playwright journey, and `git diff --check`.
- Completion output: exact existing capabilities reused, new authoring routes, feature-flag behavior, authority-transition contract, changed files, reviews, commit and push status, limitations, and Section 9A handoff.

```allowlist
/Users/anthony/Projects/preaching/migrations/partner/048_worship_authority.sql
/Users/anthony/Projects/preaching/src/lib/worship/service.ts
/Users/anthony/Projects/preaching/src/lib/worship/service.test.ts
/Users/anthony/Projects/preaching/src/lib/worship/firebase-sync.ts
/Users/anthony/Projects/preaching/src/lib/worship/firebase-sync.integration.test.ts
/Users/anthony/Projects/preaching/src/app/api/worship/services/manage
/Users/anthony/Projects/preaching/src/app/api/worship/services/[serviceId]/manage
/Users/anthony/Projects/preaching/src/app/api/worship/services/[serviceId]/cancel
/Users/anthony/Projects/preaching/src/app/api/worship/assignments/draft
/Users/anthony/Projects/preaching/src/components/worship/WorshipAdminPanel.tsx
/Users/anthony/Projects/preaching/tests/lv-zion-worship-authoring.spec.ts
```

## Section 9A: Full release readiness with no production mutation

Setup: frontier controller xhigh, Luna implementation max for bounded fixes, fallback Luna high, Lane: Codex, Review: controller + independent

Claude: Opus 5 high, fallback Sonnet 5 high

Codex: gpt-5.6-sol xhigh controller, gpt-5.6-luna max bounded fixes, fallback gpt-5.6-luna high

Antigravity: gemini-3.1-pro-high high, fallback gemini-3.7-flash-high high

Agents: Sol runs the verification commands. One `explorer` may inspect evidence read-only. A sequential `doc-writer` may then update only the named documentation paths. If verification finds a production defect, Sol must first add its exact path and acceptance criterion to this section before spawning one `executor_luna` fixer.

Reviewers: controller=`gpt-5.6-sol` native cumulative review; independent=`Claude Opus 5` high, read-only cumulative completion review

Hygiene: Haiku 4.5 low sweep before review

### Execution envelope

- Project / unit: LV Zion App, Section 9A, Full release readiness with no production mutation
- Read first: `/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md`, `/Users/anthony/Projects/preaching/docs/HANDOFF.md`, `/Users/anthony/Projects/preaching/AGENTS.md`
- In scope: migration inventory and rehearsal, unit and integration tests, lint, TypeScript, production build, Playwright, accessibility, LV Zion fidelity, performance, restore rehearsal, cumulative security and privacy review, fictional phone and desktop journeys, Firebase sender tests, and a final-candidate manifest for both repositories.
- Protected / out of scope: no production migration, environment change, secret creation, merge to `main`, Vercel deploy, Firebase deploy, live reconciliation, hosting redirect, or production walkthrough.
- Acceptance: all acceptance scenarios below pass against local or protected fictional fixtures; every migration is additive and rehearsed in manifest order; backup restore rehearsal passes; support mode, account transfer, and Vercel Worship authoring remain default-off; after all documentation changes, Sol freezes a final-candidate manifest containing every commit SHA, migration filename and checksum, deployable function name, feature-flag state, and changed-file hash for both repositories; the Sol and Opus cumulative reviews evaluate exactly that manifest; the final branch tree and commit SHAs must still match it after reviews; the only valid completion state is `READY_NOT_RELEASED` until Anthony separately authorizes Section 9B.
- Verify: from `/Users/anthony/Projects/preaching`, run the global commands, `npm run test:e2e`, the Section 1B `design:lv-zion:verify` and `design:lv-zion:review` commands, `npm run performance:verify`, `npm run backup:rehearse-restore`, and a repository secret and privacy scan; from `/Users/anthony/Projects/worship-duty-app/functions`, run `npm test` and `node --test test/worship-sync.test.js`; run the sequential docs update, freeze the final-candidate manifest, inspect both cumulative diffs, then run the declared Sol and Opus cumulative reviews against that exact manifest. Any accepted code fix requires its exact path to be added to this allowlist first, reruns every affected section's focused tests and required section reviews, updates docs, and produces a new final-candidate manifest before the cumulative reviews.
- Completion output: `READY_NOT_RELEASED` or exact blocker, complete verification matrix, restore evidence, cumulative review results, changed files, commits and non-production branch pushes, remaining limitations, and Section 9B authorization handoff.

```allowlist
/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md
/Users/anthony/Projects/preaching/docs/HANDOFF.md
/Users/anthony/Projects/preaching/docs/UI-QUALITY-REPORT.md
/Users/anthony/Projects/preaching/docs/USER-MANUAL.md
/Users/anthony/Projects/preaching/README.md
/Users/anthony/Projects/preaching/AGENTS.md
/Users/anthony/Projects/README.md
```

## Section 9B: Anthony-authorized production release

Setup: frontier controller xhigh, Luna implementation max only for a newly bounded defect, fallback Luna high, Lane: Codex, Review: controller + independent

Claude: Opus 5 high, fallback Sonnet 5 high

Codex: gpt-5.6-sol xhigh controller, gpt-5.6-luna max bounded implementation, fallback gpt-5.6-luna high

Antigravity: gemini-3.1-pro-high high, fallback gemini-3.7-flash-high high

Agents: none for production operations. Sol performs the owner-authorized release sequentially. If a defect appears, stop and return to a newly narrowed Luna capsule rather than patching production during release.

Reviewers: controller=`gpt-5.6-sol` release-evidence review; independent=`Claude Opus 5` high only if the reviewed payload changes after Section 9A

Hygiene: Haiku 4.5 low sweep before any renewed review

### Release order

1. Record Anthony's explicit release authorization and confirm Section 9A is `READY_NOT_RELEASED` with unchanged reviewed manifests.
2. Obtain and verify a production backup receipt created no more than 60 minutes before the first migration and after the last production write included in the release baseline. Stop if it is missing, older, incomplete, restore-unverified, or already consumed. Mark it consumed when the first migration begins.
3. Read the migration filenames and SHA-256 checksums from Section 9A's unchanged final-candidate manifest. Apply exactly that reviewed list in manifest order using the repository's documented transaction-locked Supabase Management API procedure. Verify each checksum, schema version, RLS, grants, and expected empty or seeded counts before continuing.
4. Store the Vercel bridge keys only in Vercel managed secrets. Merge the reviewed `codex/lv-zion-app` branch into reviewed `main`, confirm the final-candidate manifest is unchanged, then push `main` once. That push is the Vercel production deployment.
5. Wait for Vercel Ready, record the pre-release and new deployment IDs, then verify an unsigned ingestion request and an ordinary-member session request both return 401 with `Cache-Control: no-store`. Verify home, registration, Administrator, Worship, Rooms, and Preaching Coming soon with privacy-safe evidence.
6. Store the matching Firebase bridge keys only in Firebase managed secrets. Deploy only the exact new exported functions recorded by Section 8's reviewed manifest, currently `onVercelScheduleWrite` and `worshipVercelReconcile`, using a narrow `firebase-tools deploy --only` command from `/Users/anthony/Projects/worship-duty-app`. Never include `onScheduleWrite`, Hosting, or Firestore rules.
7. Trigger one full Worship projection, verify authenticated ingestion, counts, mapping queue, freshness, and preserved last-good schedule. Confirm `LV_ZION_SUPPORT_MODE_ENABLED`, `LV_ZION_ACCOUNT_TRANSFER_ENABLED`, and `LV_ZION_WORSHIP_AUTHORING_ENABLED` remain off.
8. Monitor for 24 hours. Stable means zero unauthorized successful requests, zero loss or replacement of last-good schedule after any failed run, zero failed full reconciliation left unresolved, and no material live-journey regression. Otherwise execute rollback and leave Section 9B incomplete.

### Execution envelope

- Project / unit: LV Zion App, Section 9B, Anthony-authorized production release
- Read first: `/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md`, `/Users/anthony/Projects/preaching/docs/HANDOFF.md`, `/Users/anthony/Projects/worship-duty-app/docs/HANDOFF.md`
- In scope: only the release order above after Anthony's explicit authorization.
- Protected / out of scope: no code edits, unreviewed migration, Firebase Hosting deploy, Firestore rules deploy, Firebase write freeze, redirect, or data deletion.
- Acceptance: the backup receipt was created no more than 60 minutes before the first production mutation, includes every production write completed before that mutation, passes restore verification, and is marked consumed when the first migration starts; production schema and deployment IDs are recorded; the live journeys pass; Firebase schedule editing remains available; one full sync succeeds; failed sync preserves last-good Vercel data; all three high-risk feature flags remain off; the 24-hour stability gate passes; rollback identifiers are recorded.
- Rollback: immediately roll Vercel back to the recorded pre-release deployment and disable the new Firebase sender if a material defect appears. Keep additive database tables and migrations in place, do not run destructive down migrations, and leave Firebase schedule editing live.
- Verify: execute and record every numbered release gate, plus unsigned and member-session ingestion checks, live privacy-safe smoke tests, one full-sync receipt, feature-flag checks, and the complete 24-hour monitoring window.
- Completion output: Anthony authorization, backup receipt age and consumption evidence, manifest-derived migration checksums, Vercel and Firebase deployment IDs, live verification, feature-flag state, rollback identifiers, 24-hour monitoring result, limitations, and Section 9C authorization handoff.

```allowlist
/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md
/Users/anthony/Projects/preaching/docs/HANDOFF.md
/Users/anthony/Projects/worship-duty-app/docs/HANDOFF.md
```

## Section 9C: Owner-authorized high-risk feature enablement

Setup: frontier controller xhigh, Luna implementation max only for a newly bounded defect, fallback Luna high, Lane: Codex, Review: controller + independent

Claude: Opus 5 high, fallback Sonnet 5 high

Codex: gpt-5.6-sol xhigh controller, gpt-5.6-luna max bounded implementation, fallback gpt-5.6-luna high

Antigravity: gemini-3.1-pro-high high, fallback gemini-3.7-flash-high high

Agents: none for production operations. Sol enables each feature sequentially only after a separate Anthony authorization. A defect returns to a newly bounded Luna capsule and renewed affected-section review.

Reviewers: controller=`gpt-5.6-sol` production-evidence review; independent=`Claude Opus 5` high only if reviewed code changes

Hygiene: Haiku 4.5 low sweep before any renewed review

### Execution envelope

- Project / unit: LV Zion App, Section 9C, Owner-authorized high-risk feature enablement
- Read first: `/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md`, `/Users/anthony/Projects/preaching/docs/HANDOFF.md`
- In scope: after Section 9B's 24-hour stability gate, separately ask Anthony whether to enable support mode and whether to enable duplicate-account transfer; enable one flag at a time; perform a fictional or designated privacy-safe production smoke journey; verify support expiry, cooldown, member activity, and termination; verify transfer preview, stale-preview rejection, atomic apply, tombstoned source, and preview-first reversal evidence.
- Protected / out of scope: no Vercel Worship authoring enablement, Firebase freeze, redirect, real transfer, real support session, or combined flag enablement without separate authorization; no code edit during enablement.
- Acceptance: each enabled feature has its own Anthony authorization, timestamp, prior flag state, new flag state, deployment ID, privacy-safe smoke evidence, kill-switch check, and rollback evidence; a failed check turns that feature off immediately without changing the other feature.
- Verify: inspect managed flag state, run each approved privacy-safe journey, verify audit and affected-member activity, then turn the feature off once as a kill-switch rehearsal and restore it only if Anthony authorized continued enablement.
- Completion output: separate authorization and evidence for each feature, final flag states, kill-switch results, limitations, and Section 10 blocked handoff.

```allowlist
/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md
/Users/anthony/Projects/preaching/docs/HANDOFF.md
```

## Section 10: Deferred Firebase redirect

Setup: frontier controller xhigh, Luna implementation max, fallback Luna high, Lane: Codex, Review: controller + independent

Claude: Opus 5 high, fallback Sonnet 5 high

Codex: gpt-5.6-sol xhigh controller, gpt-5.6-luna max implementation, fallback gpt-5.6-luna high

Antigravity: gemini-3.1-pro-high high, fallback gemini-3.7-flash-high high

Agents: one `executor_luna` writer only after Anthony explicitly authorizes the redirect. A separate `explorer` may verify final parity and redirect behavior read-only. No parallel writers.

Reviewers: controller=`gpt-5.6-sol` native review; independent=`Claude Opus 5` high, read-only

Hygiene: Haiku 4.5 low sweep before review

### Execution envelope

- Project / unit: LV Zion App, Section 10, Deferred Firebase redirect
- Read first: `/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md`, `/Users/anthony/Projects/worship-duty-app/docs/HANDOFF.md`, `/Users/anthony/Projects/preaching/docs/HANDOFF.md`
- In scope: only after Anthony's explicit authorization and verified Section 8B Vercel authoring readiness, use this stable order: record current Vercel and Firebase deployment IDs; resolve the Administrator reconciliation queue to zero unresolved mappings while confirming the cumulative confirmed-mapping count never decreases; verify a new backup and restore receipt; enable `LV_ZION_WORSHIP_AUTHORING_ENABLED` and complete a fictional production authoring smoke journey; pause Firebase UI schedule writes, scheduled Sheet synchronization, and only the Firebase side of the Signal song pipeline; keep the sender alive; send one final full projection from frozen Firestore; compare privacy-safe counts and hashes; transactionally switch schedule authority from `firebase` to `vercel`; verify Vercel authoring again; deploy a narrow Hosting redirect for the interactive app routes only; monitor; then disable bridge delivery while retaining its ledger.
- Protected / out of scope: no work before Anthony authorizes; never delete the Firebase project or database without separate explicit authorization; never disable the bridge before verified parity and monitoring; never redirect or rewrite the exact existing Firebase ICS, public schedule, and subscribed-client paths until a separately approved Vercel equivalent passes subscribed-client testing; never treat the Google Sheet as an upstream authority after cutover.
- Acceptance: zero unresolved mappings and a nondecreasing confirmed-mapping count; matching approved service, assignment, roster-mapping, setlist, and song-history counts and hashes; Firebase schedule writes, scheduled Sheet sync, and Firebase song writes are frozen while reads remain available; the Google Sheet is retained read-only as historical evidence with scheduled synchronization disabled; Vercel successfully authors every field in the authority matrix after the atomic authority switch; exact ICS and public schedule paths remain served by Firebase without redirect; old interactive installed links and bookmarks route to [https://lvzion.vercel.app/worship](https://lvzion.vercel.app/worship); Firebase data, the pre-cutover deployment, and the bridge ledger remain recoverable; Vercel song delivery continues.
- Rollback order: remove the Hosting redirect; switch schedule authority back to `firebase` only if no Vercel-authored write occurred, otherwise stop for an owner-approved reconciliation plan; unfreeze Firebase UI schedule writes; resume scheduled Sheet synchronization; resume the Firebase side of song delivery; re-enable the bridge sender; run full parity reconciliation; verify Firebase interactive, ICS, public schedule, song, and Vercel last-good behavior before closing rollback.
- Verify: final frozen-source reconciliation, backup restore evidence, privacy-safe parity report, full Vercel authoring journey, authority-state receipt, explicit checks for scheduled Sheet state, Signal Vercel delivery, excluded ICS paths, excluded public schedule paths, Firebase Hosting interactive redirect, installed PWA link, bookmark, Vercel Worship, ordered rollback rehearsal, and post-redirect monitoring receipts.
- Completion output: Anthony authorization record, parity evidence, redirect deployment evidence, rollback state, monitoring result, reviews, commits and pushes, and final plan completion record.

```allowlist
/Users/anthony/Projects/worship-duty-app/index.html
/Users/anthony/Projects/worship-duty-app/firebase.json
/Users/anthony/Projects/worship-duty-app/firestore.rules
/Users/anthony/Projects/worship-duty-app/functions/index.js
/Users/anthony/Projects/worship-duty-app/functions/worship-sync.js
/Users/anthony/Projects/worship-duty-app/docs/HANDOFF.md
/Users/anthony/Projects/worship-duty-app/README.md
/Users/anthony/tools/song-ingest/firestore.js
/Users/anthony/tools/song-ingest/ingest.js
/Users/anthony/tools/song-ingest/lvzion.js
/Users/anthony/tools/song-ingest/test/lvzion.test.js
/Users/anthony/tools/song-ingest/test/tee.test.js
/Users/anthony/tools/song-ingest/README.md
/Users/anthony/Projects/preaching/docs/HANDOFF.md
/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md
```

## Public interfaces and data additions

- `ModuleCatalogEntry`: immutable key, editable name and description, internal route, approved icon key, status, access policy, order, timestamps, and archive metadata.
- `ModuleAccessDecision`: module key, effective access, source, catalog state, and denial explanation.
- Administrator module APIs under `/api/partner/admin/modules`: list, create placeholder, update metadata, reorder, archive, and restore.
- Administrator account APIs under `/api/partner/admin/accounts`: directory, profile correction, suspension and reactivation, transfer preview and apply, deletion-request handling, active sessions, and audit history.
- `AdminSupportSession`: administrator, target member, permitted scope, start, expiry, termination, and audit references.
- Firebase synchronization APIs: authenticated ingestion, reconciliation status, source revision, counts, conflicts, and run history.
- Existing Worship and Rooms authorization fields remain compatible until every consumer uses catalog-driven access.

## Acceptance scenarios

1. A new registration signs in successfully and receives zero modules.
2. An administrator can grant and revoke each active module with a required reason.
3. Effective access explains direct grant, administrator role, or Worship department membership.
4. Coming-soon and archived modules cannot be opened or granted.
5. Archiving and restoring a module preserves grants and history.
6. Account suspension revokes sessions without deleting records.
7. Duplicate-account transfer is previewed, atomic, audited, and leaves credentials unmoved.
8. Support mode expires, displays a banner, records the administrator, blocks credentials and destructive actions, and appears in member activity.
9. Firebase delivery is authenticated, idempotent, replay-safe, bounded, and recoverable through reconciliation.
10. Unknown Firebase names never create accounts or silently map across departments.
11. Failed synchronization preserves the last verified Vercel schedule and shows a clear Administrator warning.
12. Worship, Study Rooms, registration, account-only home, Administrator, offline, loading, empty, and recoverable-error journeys pass on phone and desktop.
13. No Firebase redirect or production launch occurs without Anthony's explicit approval.

## Build log

### Planning baseline, 2026-08-28

- Entry Repair is formally complete and live at repository `HEAD` `4cf27b1efe4ed8433cb54a4d59fe77b7ef205f68`.
- Branch at planning baseline: `codex/section-2-entry-repair`, with `HEAD` matching `origin/main` and no tracked changes.
- Authorized external owner-only baseline ID: `lv-zion-preflight-20260828T201026Z`. It preserves the tracked diff and byte-for-byte snapshots with SHA-256 evidence for the two pre-existing untracked plans.
- Protected untracked files: `/Users/anthony/Projects/preaching/docs/PLAN-ENTRY-REPAIR-BACKUP-RECEIPTS.md` and `/Users/anthony/Projects/preaching/docs/PLAN-WORSHIP-PARKING-OFFERING.md`.
- This plan must not absorb, stage, overwrite, or discard those files or unrelated Rooms work.
- Section 1 must confirm `HEAD`, branch, and baseline evidence immediately before its first edit. If anything changed, Sol records a replacement authorized baseline before implementation.
- Firebase sender repository baseline: `/Users/anthony/Projects/worship-duty-app` was clean on `main` at `2465df10a2ae0f821a0f495b17b7a4653bf4c80f`. Section 8 must confirm or replace this baseline before its first edit.
- `/Users/anthony/tools/song-ingest` is a credential-adjacent local service. Section 10 must record only authorized path, object type, mode, and SHA-256 evidence before any edit. Its contents never enter Git, the review baseline cache, logs, or reviewer payloads.

### Plan routing revision, 2026-08-28

- Anthony selected the Steps workflow with Sol-controlled Luna implementation and agents when applicable.
- Sol remains the sole controller. Each production section delegates bounded writing to `executor_luna`; read-only and documentation agents are used only where named.
- No 100-agent fan-out is authorized. Shared database, auth, migration, UI integration, Git, review, and release surfaces remain sequential.
- Required pre-implementation adversarial reviews are complete. Sol and independent Opus findings are resolved in this plan. Section 1A may start only in a fresh implementation chat.
- A read-only Luna topology review completed. Accepted findings: keep one Luna writer per section, keep Sections 7 and 8 sequential despite separate repositories, preserve centralized auth and the existing support-request workflow, correct the PWA source path to `src/app/manifest.ts`, and require exact-path authorization before any Section 9 defect fix.
- The first independent Opus launch failed before review because the local Claude CLI is signed out. No plan content was exposed to a running reviewer. Opus review remains pending and must be retried only after Anthony signs in.
- Anthony completed persistent Claude CLI authorization. A second isolated Opus 5 high attempt received a 687-line verdict-sanitized plan payload and a verdict-neutral brief. The sanitized plan hash was `b54fefd85001f23c8b78630613c84b3fc03664119856b7b0f14c24bc7d7ada22`; the self-contained wrapper hash was `828276d908d1d508cf52eeaf55da3afe641f07fae1aac496b8e75237d1171363`.
- That Opus process exited successfully but returned no plan findings or verdict. It attempted prohibited workspace inspection despite write and read tools being disabled, so the result is invalid and is not an approval. The reviewer made no project or Git changes. Per the review contract, no automatic retry was launched. Independent Opus review remains pending until Anthony authorizes one revised attempt.
- Anthony explicitly authorized one revised Opus retry. Claude Opus 5 high reviewed the same 687-line sanitized artifact with tools disabled and returned `CHANGES_REQUIRED` with 35 actionable findings. The sanitized plan hash was `b54fefd85001f23c8b78630613c84b3fc03664119856b7b0f14c24bc7d7ada22`; the self-contained retry wrapper hash was `4df4b3deed85335ab3ebdceb47b719ca48b8d6c64fc1e4adbec6f0524d5b0b24`. No project or Git changes came from the reviewer.
- Sol accepted every material Opus finding into one controller revision: central access ownership and privileged API namespace; complete Vercel Worship authoring before redirect; bounded multipart snapshots; fail-closed non-production tests with one worker; explicit access-denial precedence; corrected Vercel and Firebase deployment order; separate Firebase trigger exports; support and transfer kill switches, rate limits, activity, transfer lock, reversal, idempotency, and deletion terminal state; bridge-only real-name handling; narrower Administrator and operations sections; PWA identity preservation; registration abuse and verification controls; monotonic signed revisions and key rotation; private no-store ingestion; placeholder activation blocking; reservation and source-account transfer rules; single-client transactions; concrete backup, manifest, monitoring, redirect-exclusion, and rollback gates; manual Firebase correction precedence; and material-design reapproval. No second Opus pass was launched because the review contract requires Anthony's approval before another round.
- The required Sol adversarial attack completed with `BLOCKED`. Every substantive finding was accepted into this revision: canonical project pointers and a non-production branch contract; separate design direction and prototype sections; a compile-time route registry and access precedence; a separate transfer section with a transfer matrix, lock order, stale-preview rule, idempotency, and rollback; separate support security and UI sections with a 15-minute default-deny read-only policy; a field-level Firebase authority matrix and freeze-first cutover; separate readiness and production release sections; corrected agent capabilities; narrow defect capsules; exact named verification tests; and the npm cache prefix.
- The non-production branch `codex/lv-zion-app` was created from baseline `4cf27b1efe4ed8433cb54a4d59fe77b7ef205f68`. It does not deploy production.
- Canonical planning commit `d206e88` was pushed to `origin/codex/lv-zion-app`. It contains this plan plus the AGENTS, HANDOFF, and README pointers. No `main` push or production deployment occurred.
- Review-resolution commit `37deb1a` records the complete accepted Opus disposition, the expanded 18-section execution sequence, and the resolved active-plan pointers. It contains planning documents only and makes no production code or deployment change.
- The pre-implementation review gate is closed. Planning remains on `codex/lv-zion-app`; implementation starts with Section 1A in a fresh chat and follows the section execution envelope exactly.

### Section 1A implementation preparation, 2026-08-28

- The Section 1A implementation baseline was confirmed at `d2b9a215c14622a01fca4907c738582d448a2cbc` (`d2b9a21`) on `codex/lv-zion-app`. The parent baseline ID `lv-zion-preflight-20260828T201026Z` remains preserved above.
- The two protected untracked plans remain unchanged. Their SHA-256 values are `64b80780e6e2ce92694d8ac22a4a58326da3c133283a15eb40a010f56f18293d` for `docs/PLAN-ENTRY-REPAIR-BACKUP-RECEIPTS.md` and `fb354f2f6da8d49d88ac339a65a6ec99fe439b7a4de77f4e5bf50363158ee96d` for `docs/PLAN-WORSHIP-PARKING-OFFERING.md`.
- The private Stitch project is `6171600301694180482`, `LV Zion App: Privacy-Safe Design Directions`, using design system `assets/11942062911601571949`.
- Three direction packages are present with fictional September 2026 data only: Service Ledger under `docs/design/lv-zion-app/service-ledger`, Open Index under `docs/design/lv-zion-app/open-index`, and Current LV Zion under `docs/design/lv-zion-app/current-lv-zion`. Each package contains phone and desktop HTML and PNG evidence plus `direction.json`.
- The comparison board is `docs/design/lv-zion-app/index.html`. The separate LV Zion candidate manifest is `docs/design/lv-zion-app/DESIGN-CANDIDATES.json`; the existing Companion manifest was not modified.
- The generated HTML evidence was corrected locally where it named a `church` symbol, and a remote placeholder avatar was replaced with fictional text initials. All six PNGs were re-rendered and visually inspected. No cross, church building, religious symbol, real-person photo, or emoji remains in the corrected evidence.
- No production UI, source code, database, auth policy, Firebase, Vercel, real member data, existing design config, or existing design manifest changed. The `download_assets` helper returned no local files, so the six authoritative `get_screen` download URLs were used directly for local evidence.
- The Section 1A setup line remains accurate: frontier controller high, Luna implementation max, Lane Codex, and review controller plus independent. Anthony's direction selection is recorded below. Controller review, independent review, and hygiene review are pending. Section 1A is not marked complete.

### Section 1A direction selection, 2026-08-28

- Anthony's exact feedback was: "I acutally dont really like any of those designs. I like how it currently is designed".
- Anthony selected **Current LV Zion** on August 28, 2026. It preserves the existing current design language and member-home hierarchy. Production UI remains unchanged.
- **Service Ledger** and **Open Index** remain rejected alternatives. All three direction records are genuinely distinct and retain fictional September 2026 data only.
- Selected evidence is under `docs/design/lv-zion-app/current-lv-zion` with phone and desktop HTML and PNG files plus `direction.json`. The repository-derived evidence records baseline `d2b9a215c14622a01fca4907c738582d448a2cbc` and the current source files.
- The selected direction and approval date are now recorded in `docs/DESIGN.md`, the comparison board, the product brief, and the user journey contract. No production UI or protected existing design package changed.
- Controller review, independent review, and hygiene review remain pending. Section 1A is not marked complete and Section 1B remains blocked on those gates.

### Section 1A review disposition, 2026-08-28

- Haiku 4.5 low completed the tool-free reporting sweep. It found no actionable hygiene fix. Reported missing links were payload-omission false positives. Remote CDN and font references remain only in rejected Stitch evidence HTML and are documented as evidence-only, not production dependencies. Differing PNG dimensions are intentional.
- Sol controller manual review of the complete Section 1A allowlist passed with no actionable defect after visual inspection and the Study Rooms read-only correction. Native `/review` was unavailable in this surface, so this manual review is the allowed fallback.
- The isolated owner-only no-`.git` payload manifest hash is `79bf9baa46c2432dd16a490bfe5912721470153993dbc610c4f28b5bfeb20509`.
- The Haiku brief hash is `10abab050a2403cca0459729ad6e59257d9066aef3915cb5aaf620a73e245473`.
- The Opus brief hash is `72baf49079e55d37549e2d2fb4b24bd6d9e9adc63d3d02f8f7d3633088ceacba`.
- Claude Opus 5 high ran tool-free with safe mode, strict empty MCP, tools disabled, no persistence, and plan permission mode. The process exited successfully but returned no text, findings, or verdict. The result is invalid and is not an approval. Per the review contract, no automatic retry was launched. Anthony approval is required before one revised retry.
- Section 1A remains pending independent review approval and the required review gates. No other file changed in this review-fact update. No commit, push, deployment, or review retry was performed.

### Section 1A authorized Opus retry, 2026-08-28

- Anthony explicitly approved one revised Claude Opus 5 high retry. A tool-free Opus readiness canary using the same saved authorization and safe flags returned JSON success with `result` `READY` and canonical model `claude-opus-5`.
- The single authorized actual retry used the unchanged owner-only no-`.git` payload, unchanged verdict-neutral Opus brief hash `72baf49079e55d37549e2d2fb4b24bd6d9e9adc63d3d02f8f7d3633088ceacba`, `--safe-mode`, strict empty MCP, tools disabled, no session persistence, model `opus`, effort `high`, plan permission mode, and structured JSON output.
- The retry exited without any stdout review payload, findings, JSON result, or verdict. It is invalid and is not approval. No model substitute was used. Per the review contract, no further automatic retry is allowed.
- Section 1A remains pending independent review approval and the required review gates. Section 1B remains blocked. No commit, push, deployment, or additional review retry was performed.

### Section 1A final user-authorized compact Opus retry, 2026-08-28

- Anthony explicitly authorized the final compact retry by saying: "approve final retry."
- A new owner-only no-`.git` Section 1A-only payload contained the relevant contracts, selected HTML, all three direction metadata files, the validator, and `package.json`. Every manifest entry was verified before launch. The payload manifest hash was `8f5a38f486155846b70611bfd3ca18e5b96c9bf05921febae247f3262f19b3f9`, and the verdict-neutral brief hash was `585c0e379fb7275ef634e8040fd9dfcf2af05d01cd49da1bb5ef862cbb152e2b`.
- The canonical Claude Opus 5 connection itself had passed the earlier readiness canary. The actual tool-free Claude Opus 5 high run used safe mode, strict empty MCP, tools disabled, no persistence, plan permission mode, and structured JSON output, then exited without stdout review payload, JSON result, findings, or verdict.
- This final retry is invalid and is not approval. No substitute reviewer claim is made. No further retry is authorized or appropriate in this task.
- Section 1A remains pending and Section 1B remains blocked. No commit, push, deployment, or additional review retry was performed.

### Section 1A completion and independent-gate waiver, 2026-08-28

- Anthony explicitly authorized completion by saying: "Waive Opus and commit Section 1A". This records the owner's waiver of the required independent Claude Opus 5 gate after the documented invalid attempts.
- Truthful review disposition: Haiku 4.5 low completed its reporting sweep with no accepted fix; Sol controller manual review passed with no actionable defect; independent Claude Opus 5 review was attempted as required but returned invalid empty results and was explicitly waived by Anthony. No independent Opus approval is claimed.
- The shared policy now automatically launches the first already-required Opus review without separate approval. After `CHANGES_REQUIRED`, `BLOCKED`, no verdict, or an invalid result, it asks Anthony to choose retry, waive, or stop pending, so later review authority is explicit.
- The private `claude-config` commit `06c74fe` was pushed to `origin/main`, and generated adapters match. The audit passes the changed policy and configuration checks. Unrelated pre-existing failures for a blanket Codex trust parent and dirty `claude-skills` and `projects-index` repositories were left untouched.
- Section 1A is complete under the owner waiver. Section 1B is ready for a fresh chat. No LV Zion repository main push or production deployment occurred.

### Section 1B implementation pre-review facts, 2026-08-28

- Target ID: `LV-ZION-CURRENT-1B-20260828`. Anthony's approval date remains August 28, 2026.
- The selected Current LV Zion direction was expanded into a static clickable member journey and a separate Administrator prototype journey under `docs/design/lv-zion-app/prototype/index.html`.
- The dedicated Playwright spec is `docs/design/lv-zion-app/prototype/prototype.spec.ts`, with `playwright.lv-zion-prototype.config.ts` defining the phone `390 x 844` and desktop `1440 x 900` projects.
- The fidelity configuration is `lv-zion-app-design-fidelity.config.mjs`. The approved reference manifest and generated references are under `docs/design/lv-zion-app/fidelity/approved/`.
- The deterministic member fixture is Avery Sample with fictional September 2026 data. The Administrator fixture contains no member names and requires the explicit `authority=confirmed` entry state.
- Covered member states are loading, empty, recoverable error, success, and offline or network unavailable. Covered interaction requirements are keyboard access, visible focus, and reduced motion. The Administrator journey covers the authority gate, dashboard, account access, bounded module work, success, and offline safe shell.
- Administrator state routes are fail-closed: a missing `authority=confirmed` query returns to the blocked member-safe gate, including for offline state coverage.
- `npm run design:lv-zion:contract` passed. The dedicated Playwright command passed all 20 tests across phone and desktop. `npm run design:lv-zion:approve` passed and generated 10 approved references.
- A repeat approval invocation was intentionally refused because approved references already existed. No reference was replaced, and the approved manifest remained unchanged.
- Controller fidelity verification against the references frozen in commit `237996362b88a5ce4992a02260f1d83488fd29a1` initially found two member-home mismatches: `member-home-phone` at `3.957%` and `member-home-desktop` at `3.706%`. The other eight cases were `0.000%`, and the Playwright suite passed `20/20`.
- The prototype-only correction aligned member-home typography, spacing, card sizing, footer placement, and action icon treatment with the committed selected evidence. No approved reference, manifest, fidelity configuration, mask, threshold, or source evidence changed.
- Final `npm run design:lv-zion:verify` passed all 10 fidelity cases: `member-home-phone` `0.000%`, `member-home-desktop` `0.026%`, and the other eight cases `0.000%`.
- The required external Haiku sweep and independent Claude Opus 5 review were not run. They are recorded as waived in the final disposition below, and no independent approval is claimed.
- Allowed deviations are limited to semantic accessibility markup, visible focus, reduced-motion behavior, and browser rendering differences that preserve the selected silhouette and interaction contract. Material changes require Anthony's explicit reapproval.
- No production UI, source app code, database, authentication, Firebase, Vercel, existing design package, or protected untracked plan changed. No commit, push, or deployment was performed by this implementation lane.

### Section 1B final review and owner waiver, 2026-08-28

- The required external Haiku launch was blocked before execution because exporting the isolated about 950 KB review package to Claude lacked specific authorization. No review payload left the Mac.
- Anthony chose option 2 to waive the Haiku and independent Claude Opus 5 review gates and finish with Sol only.
- Haiku and Opus were not run, and no independent approval is claimed. Sol controller manual review passed with no actionable defect.
- Local contract, 20 of 20 Playwright tests, axe zero violations, keyboard, visible focus, reduced motion, fidelity results, protected path check, privacy scan, and diff check passed.
- Final fidelity values for the current prototype, verified against the references frozen in commit `237996362b88a5ce4992a02260f1d83488fd29a1`: `member-home-phone` `0.000%`, `member-home-desktop` `0.026%`, and the other eight cases `0.000%`.
- No production UI, database, authentication, Firebase, Vercel, Companion, Worship, or Rooms target changed. No deployment occurred.
- Section 1B is complete under Anthony's explicit owner waiver. Section 2 is ready for a fresh chat. No independent review approval is claimed.

### Section 2 implementation and pending review gate, 2026-08-28

- Section 2 baseline HEAD `592735c7c6e356caff11412b37f36318b58d71de` on `codex/lv-zion-app`. Protected untracked plans remained byte-identical with their already recorded hashes.
- One `executor_luna` writer implemented only the Section 2 implementation allowlist. No production migration, deployment, main push, browser-derived authorization, executable Administrator code, legacy actor field removal, or Preaching release occurred.
- Migration `043_module_catalog.sql` uses schema version `1043` and SHA-256 `2ff841c7792af620f77b617df6607e4cdef4d4e28e209298d857ed013aa8120b`.
- Catalog seeds `worship` active, `preaching` `coming_soon`, `rooms` active. Actor compatibility booleans remain. Explicit denial precedence, route registry, server-only admin catalog routes, and test database guard are present.
- Focused verification passed 46 of 46 tests across the four Section 2 files plus proxy regression coverage. The focused song-ingest rerun passed 25 of 25. TypeScript no-emit passed. Lint passed with zero errors and two unrelated existing warnings. Migration check validated 44 ordered migrations. Rehearsal passed. Production build passed. `git diff --check` and added-text dash scan passed.
- The latest full `npm test` run passed all 707 executable Vitest tests but remains nonzero because Vitest collects the committed Section 1B Playwright prototype spec. The same collection failure was reproduced at the pre-Section-2 baseline commit, where the baseline-observed unrelated timing test also timed out. Do not call the full suite green.
- Sol controller manual diff review found and resolved the initial future-module grant restriction, the proxy compatibility regression, and one lint naming error. No actionable controller finding remains.
- Haiku 4.5 low launched tool-free against an owner-only isolated payload but the Claude CLI reported `Not logged in` before accepting any payload tokens. No hygiene verdict exists.
- After the Sonnet hygiene finding was fixed, the required isolated Claude Opus 5 high review was launched through `/Users/anthony/.claude/scripts/run-codex-claude-review.sh` with safe mode, strict empty MCP, tools disabled, no persistence, and a self-contained verdict-neutral payload. The runner completed without a visible verdict/result, so the Opus gate is invalid and Section 2 is pending Anthony's required choice to retry, waive, or stop.
- Resumed pre-review audit on 2026-08-28 used the same sole `executor_luna` writer against the preserved payload. It changed only `src/lib/module-access.ts` and `src/lib/module-access.test.ts`: public Rooms routes remain public, and a compatibility `moduleKey` that does not match `key` fails closed.
- Fresh focused Vitest verification passed 46 of 46 tests across `src/lib/module-access.test.ts`, `src/lib/partner/module-access.integration.test.ts`, `src/lib/partner/actor-authorization.test.ts`, `src/lib/partner/test-database-guard.test.ts`, and `src/proxy.test.ts`.
- The final full `npm run test` executed 708 of 708 tests across 80 passing files but exited 1 because Vitest collected `docs/design/lv-zion-app/prototype/prototype.spec.ts` and Playwright rejected `test.describe` in Vitest. The full suite is not called green.
- Resumed verification passed TypeScript, migration check for 44 ordered migrations, empty-database rehearsal plus the documented production boundary through 021, the production build, `git diff --check`, and the added-text dash scan. Lint passed with zero errors and two pre-existing unrelated anonymous-default-export warnings.
- Migration `043_module_catalog.sql` remains SHA-256 `2ff841c7792af620f77b617df6607e4cdef4d4e28e209298d857ed013aa8120b`. Protected plan hashes remain `64b80780e6e2ce92694d8ac22a4a58326da3c133283a15eb40a010f56f18293d` and `fb354f2f6da8d49d88ac339a65a6ec99fe439b7a4de77f4e5bf50363158ee96d`.
- The earlier invalid Opus result remains historical evidence. The resumed review disposition is recorded below. Section 2 is not complete.
- The approved bounded Claude hygiene launcher does not support Haiku. A truthful Sonnet reporting-only fallback was attempted through `/Users/anthony/.claude/scripts/run-codex-claude-agent.sh`; it exited status 1 with no findings or result, and an escalated auth status check confirmed Claude was logged in. Therefore no valid Haiku hygiene result exists.
- Sol xhigh controller manual review checked the full Section 2 diff and context after Luna's two fixes and found no additional material issue at that point.
- A fresh history-free, verdict-neutral Opus payload contained 11 manifest entries, no `.git` or symlinks, manifest hash `65d194590128db79e0ea93e9291f3b19dae4ac4bc2c3948d693354f957768cd9`, self-contained wrapper hash `e66a0f7f0ff1d2d0bbf7b391872323544c4b5edafa2e7f6a6cd611260a614655`, and 101045 wrapper bytes. The approved `/Users/anthony/.claude/scripts/run-codex-claude-review.sh` launcher ran Claude Opus 5 high tool-free with safe mode, empty MCP, no persistence, and structured verdict enforcement. It returned `CHANGES_REQUIRED` with non-empty review text.
- Material findings from the fresh Opus review are: an absent or unreadable catalog currently denies all modules and needs deliberate tested handling; app clock versus DB clock can delay revocation; registry-backed route or access-policy edits can disable shipped modules; protocol-relative routes are accepted; full decision metadata is exposed to every signed-in client; central authorization helpers are currently unused with an unsafe legacy fallback; the proxy registry check is tautological; archived grant visibility and preservation need an explicit test; and guard scope and connection variable coverage are incomplete.
- Per policy, no fix, retry, waiver, commit, push, migration, or deployment occurred. Section 2 remains pending Anthony's choice: retry after corrections, waive Opus and continue, or stop pending.

### Section 2 additional user-requested Claude review, 2026-08-28

- Anthony asked to continue from the pending Claude review. This authorized one fresh review attempt without authorizing a waiver, commit, release, or production action.
- The approved review launcher does not accept Haiku, so Claude Sonnet 5 high performed the mechanical hygiene sweep as a stronger model substitution. It returned `CHANGES_REQUIRED` because the first package omitted unchanged proxy evidence, left one test group without the production-database guard, did not trace the inherited account-only informational boundary, and described the Administrator API scope ambiguously.
- The hygiene findings were addressed before Opus. `src/lib/partner/actor-authorization.test.ts` now invokes the guard in both describe blocks. `src/lib/partner/module-access.integration.test.ts` now proves that an archived Rooms catalog denies an app administrator and that restoring the catalog restores administrator access. Fresh focused verification then passed 46 of 46 tests across the five Section 2 regression files.
- A new verdict-neutral package included the complete baseline-to-current implementation diff, every new file, unchanged proxy and private-route evidence, the approved account-only prototype excerpt, the corrected contract, and factual verification evidence. The manifest hash was `cb39224aa257d06bd56662a9d6be0e1606095b496c9a116e9a68af01de4378ce`; the self-contained prompt hash was `384b3b10a1f60b40079ad3d9c2b6c187c52a917f47e150fe927ddbfb75169049`; the result hash was `6f8007d7d3e74ca4fc0b0c2ced96336cfc4fa545aa63e39d2d340c3b4fed6bbd`.
- Claude Opus 5 high returned `CHANGES_REQUIRED`. Its highest finding is that a missing catalog table or non-Postgres actor path currently removes Worship and Rooms access for everyone, including administrators, which creates a migration-order outage risk and an untested SQLite regression.
- Additional findings cover dormant grants becoming hidden and temporarily unrevokable, protocol-relative catalog routes passing validation, divergent grant and denial response shapes, manual rather than structural test-database guarding, a compile-time-constant proxy branch, two unmodelled Administrator API error paths, expanded member-visible catalog details, and the full Vitest suite remaining permanently nonzero because it collects the Playwright prototype spec.
- No Opus finding was fixed after the verdict, no second review was launched, and no waiver, commit, push, migration, deployment, or production change occurred. Section 2 remains pending Anthony's required choice: fix the findings and authorize one retry, waive the Opus gate and continue, or stop and leave Section 2 pending.

### Section 2 completion and owner waiver, 2026-08-29

- Anthony directed the controller to keep correcting findings and retrying automatically until five consecutive unsuccessful review results. Five Claude rounds were completed. Each valid finding was assessed and the accepted corrections were locally verified before the next round.
- Anthony then selected option 2: waive the Claude review gate, complete Section 2, commit the Section 2 payload, and push only the non-production `codex/lv-zion-app` branch. No independent Claude approval is claimed.
- Final migration `043_module_catalog.sql` uses schema version `1043` and SHA-256 `2d93ac885fe0670e1989107613571b40bd439c6a5e991288ad9abeba569c3dda`.
- Final verification passed all 711 Vitest tests across 80 files. TypeScript no-emit passed. ESLint passed with zero errors and two unrelated existing Rooms configuration warnings. The migration check validated 44 ordered migrations, migration rehearsal passed, the production build passed, and `git diff --check` passed.
- Sol controller review confirmed that the implementation is bounded to the Section 2 access foundation, keeps Preaching unavailable, retains legacy actor booleans only as compatibility fields, routes private Worship and Rooms authorization through the central server decision, and makes no production change.
- Accepted residual risks under the owner waiver are: the private-pilot actor uses the seeded catalog instead of live catalog state; access-source enumeration in the write response can drift from actor derivation; a new arbitrary catalog row can be stored as active while remaining non-activatable; migration 043 assumes the original grant constraint name; and database-clock filtering can expose a narrow clock-skew collision for a legacy future-dated interval. Optional review notes about timestamp formatting, catalog write clocks, null description handling, denial display, test ordering, fixed production host names, and optional decision typing are also deferred.
- No migration was applied, no Vercel setting changed, no deployment occurred, and `main` was not changed. Section 3 is ready for a fresh chat from the pushed Section 2 branch.

### Section 3 research, challenge, and implementation preparation, 2026-08-29

- Section 3 began on `codex/lv-zion-app` at `164faf1ffea802f1db8c4e22ff77b91bebd2318f`, matching `origin/codex/lv-zion-app`. The only pre-existing worktree changes were the two protected untracked plans. Their recorded SHA-256 values were rechecked and remained unchanged.
- Seventeen Luna Max agents completed the requested research, frozen-design, accessibility, security, performance, registration, PWA, Worship, Rooms, Administrator, and test-harness sweep. One Terra reviewer performed a separate challenge. No sweep agent edited files, changed Git, accessed production, or used real member data.
- The research verdict supports the approved Current LV Zion target, a 16px running-prose baseline, locally preferred 44px action targets, visible form and action labels, separate 200 percent resize and 320 CSS pixel reflow checks, server-owned authorization, and least-privilege registration. WCAG itself does not set a universal 16px minimum, and 44px is the local preferred target rather than the WCAG AA minimum.
- Anthony's active Section 3 contract is the explicit owner decision for five signup attempts per IP per hour. The separate five-per-subject bucket remains. The sixth same-IP attempt must return 429. Shared-network impact is an accepted tradeoff for this section and will be verified rather than silently replaced with the current 30-per-IP value.
- Accepted must-fix findings are: member cards are hardcoded instead of catalog-driven; Study Rooms copy promises booking despite the read-only contract; the visible Administrator entry is absent; signed-out module navigation exposes private tabs after a 401; auth pages lack a main landmark; signup loses the verification-pending result; the signup IP bucket is 30 rather than five; unverified accounts can receive direct grants through both the central grant service and the Rooms request path; the current Administrator access panel does not show pending or block grant controls; the real Next.js page has no dedicated Section 3 browser fixture or fidelity proof.
- The Section 3 allowlist is expanded only for those accepted findings, their focused tests, and the loopback-only browser harness. The full Administrator workspace redesign, account lifecycle rewrite, Worship and Rooms module redesigns, and all production release work remain in their existing later sections.
- Later-scope sweep findings are retained for their owning sections: Worship server waterfalls and bundle size, account-unsafe offline and draft storage, dialog and mobile-menu focus, Rooms TV false-open and hydration states, Rooms retry and date-response races, schedule semantics, Administrator contrast and tab semantics, and signup timing and concurrency hardening. None is silently treated as a Section 3 completion requirement.
- Browser fixtures may use only fictional data and only when `LV_ZION_TEST_MODE=true`. They must be selected and interpreted on the server, must not grant browser authority, must run on loopback with one worker, and must reject inherited production database configuration. Real rate-limit and grant rules remain covered by PGlite integration tests.
- The approved visual wordmark remains `LV Zion`. Browser metadata, Apple web app metadata, and manifest `name` and `short_name` become `LV Zion App`. Manifest `id`, `start_url`, and `scope` remain byte-equivalent. Preaching stays disabled and has no action route.
- Root Sol performed only research synthesis, scope planning, and Build log ownership. Production writing remains assigned to one sequential `executor_luna` at Luna Max. No production source, migration, deployment, main push, or live data changed during preparation.
- Final review iteration 3 accepted four bounded corrections before completion: prefer the Vercel-owned client address header before the canonicalized fallback; reject database configuration loaded from Next production env files in the isolated browser launcher; keep explanatory prose at the Section 3 16px baseline while preserving compact labels and metadata; and run axe checks across authentication, pending, error, and offline states. One sequential Luna Max writer owns those corrections. No later-section module redesign or production release scope is added.
- The first corrected fidelity rerun passed 30 of 32 journeys but rejected both frozen screenshots after every card summary and privacy notice was enlarged. The research contract already classifies approved card text and compact privacy notices as the stated smaller-text exception. Correction iteration 5 therefore keeps the hero description and signup pending body at 16px, restores only approved compact card summaries and privacy metadata, and leaves the references and 0.01 threshold unchanged.

### Section 3 completion, 2026-08-29

- Section 3 started from baseline `164faf1ffea802f1db8c4e22ff77b91bebd2318f` on `codex/lv-zion-app`. Production at [https://lvzion.vercel.app](https://lvzion.vercel.app) remains unchanged and follows `main`; no production deployment, migration, or environment change occurred. Every Section 3 feature below remains branch work and is not live.
- Seventeen Luna Max research, design, and code-review agents plus one Terra challenge completed the non-Preaching sweep. The approved Current LV Zion direction remains frozen. Later-scope findings remain with their owning sections and are not Section 3 blockers: Worship waterfall, bundle, offline, and focus work; Rooms TV false-open, hydration, races, and semantics; Administrator contrast, tab semantics, and phone layout; and account lifecycle timing and concurrency.
- What now works locally: a catalog-driven member home; accurate granted, account-only, denied, coming soon, archived, unavailable, and informational states; Preaching disabled with no route; a server-derived Administrator entry to `/partner/manage`; open registration with zero grants and a durable email-verification pending state; pending-account UI; verified-only direct grants on PostgreSQL with intentional legacy SQLite compatibility; five signup attempts per IP per hour and five per subject; signed-out navigation fails closed; an accessible auth and forgot-password flow; LV Zion App metadata while the visible wordmark stays LV Zion; unchanged manifest `id`, `start_url`, and `scope`; and read-only Rooms.
- The browser harness is fixed to `127.0.0.1:3218`, uses one worker and a fresh temporary SQLite database, rejects inherited or project network database configuration and production host or Vercel targets, forces private-pilot authority off, verifies Next 16 env-file suppression against installed `@next/env`, and cleans temporary files. Dependence on current Next 16 internal processed-env behavior is regression-covered and is not a user action.
- Final fresh evidence: dedicated real-app Playwright `32/32` in `45.0s` with one worker at desktop `1440 x 900` and phone `390 x 844`; focused Vitest `9 files/93 tests`; full Vitest `83 files/738 tests`; TypeScript no-emit passed; ESLint passed with `0` errors and two pre-existing Rooms configuration warnings; the frozen verifier passed `20/20`; fidelity `member-home-phone` `0.000%`, `member-home-desktop` `0.026%`, and every other frozen case `0.000%`; the production build passed inside the isolated real-app browser harness. The approved PNGs and `0.01` threshold are unchanged.
- Review disposition: the third and final permitted Claude Opus review returned `CHANGES_REQUIRED` with one P3: signed-in zero-grant informational cards looked like filled buttons while inert. Luna Max corrected informational-request to use a muted presentation and added account-only browser coverage for `aria-disabled`, absent `href`, transparent background, and zero border radius. Granted Link rendering and frozen references were unchanged. Two browser navigation-context races were stabilized with committed-document and data-design-ready waits without changing product behavior. A fresh final independent Terra challenge returned `PASS` with no actionable P0 to P3 finding after both corrections. No Claude approval is claimed.
- The cold-cache browser build initially stalled inside the restricted sandbox because Next could not fetch the approved Google font. A network-authorized local rerun completed the build and all tests. This is verification-environment evidence, not a product defect or user action.
- Section 3 is fully verified and review-complete locally. Section 4A is ready and not started. Production is unchanged and no deployment occurred.

### Section 3 Git closure, 2026-08-29

- The Section 3 implementation and pre-Git documentation were committed in `/Users/anthony/Projects/preaching` as `9d037c7` with subject `Complete LV Zion App Section 3` and pushed successfully to `origin/codex/lv-zion-app`.
- Both protected untracked plans remain outside the commit and unchanged. Nothing was merged to `main`, deployed, migrated, or changed in production; the live production app remains unchanged.

### Section status

- Section 1A: complete under Anthony's explicit independent-review waiver
- Section 1B: complete under Anthony's explicit owner waiver
- Section 2: complete under Anthony's explicit owner waiver after five unsuccessful Claude results
- Section 3: complete, fully verified and review-complete locally after final independent Terra PASS; commit `9d037c7` pushed to `origin/codex/lv-zion-app`
- Section 4A: ready and not started
- Section 4B: pending Section 4A
- Section 4C: pending Section 4B
- Section 5A: pending Section 4C
- Section 5B: pending Section 5A
- Section 6A: pending Section 5B
- Section 6B: pending Section 6A
- Section 7: pending Section 6B
- Section 8: pending Section 7
- Section 8B: pending Section 8
- Section 9A: pending Section 8B
- Section 9B: blocked pending Section 9A `READY_NOT_RELEASED` and Anthony's explicit production-release authorization
- Section 9C: blocked pending Section 9B's 24-hour stability gate and separate Anthony authorization for each high-risk feature
- Section 10: blocked until Anthony explicitly authorizes the Firebase redirect after Section 9B stability evidence and Section 8B authoring readiness
