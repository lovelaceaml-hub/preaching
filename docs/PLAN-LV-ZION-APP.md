# LV Zion App: unified member and Administrator platform

Status: Sections 1A, 1B, 2, and 3 complete; this August 30, 2026 research gate is complete; Section 4A is ready and not started; Sol-controlled Luna lane

## Outcome

Rename the visible Vercel product to **LV Zion App** while keeping [https://lvzion.vercel.app](https://lvzion.vercel.app). Preserve authentication, Worship Duty, Study Rooms, and organization foundations, then add a catalog-driven member home and a complete Administrator section.

New accounts begin with no module access. Administrators grant access per active module. Preaching stays visible as **Coming soon**. The Firebase Worship Duty app remains the temporary schedule authority and synchronizes one way into Vercel until Anthony explicitly authorizes the final redirect.

No production launch, Firebase redirect, account deletion, destructive migration, or real-data reconciliation follows automatically from this plan. Anthony's August 30, 2026 owner instruction authorizes finishing every remaining section, all named in-scope project mutations, section commits, final merge and push, production release after all written 9A and 9B gates, sequential high-risk feature enablement after stability gates, and deferred redirect or cutover after parity gates. It does not waive any backup, privacy, reconciliation, verification, review, rollback, or monitoring gate.

No irreversible operation is permitted outside the named section envelope and its written safety, privacy, backup, verification, review, reconciliation, rollback, and monitoring gates.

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
- Current owner authorization, August 30, 2026: finish every remaining section and all named in-scope project mutations; make section commits; complete the final merge and push; release to production after all written 9A and 9B gates; enable high-risk features sequentially after their stability gates; and perform the deferred redirect or cutover after parity gates. No further approval pause is needed for these already named operations. Safety, privacy, backup, reconciliation, review, rollback, and monitoring gates remain mandatory.
- Current bounded design authorization, August 30, 2026: material changes needed to make Administrator sections URL-addressable are authorized within the frozen Current LV Zion family. This does not authorize a new global member-home rail or bottom bar. Preserve the deliberate Worship and Rooms design families unless a proven accessibility defect requires a bounded correction.

## Sol-controlled Luna execution contract

- **Controller:** `gpt-5.6-sol`. Sol owns user communication, architecture, scope, section capsules, shared interfaces, integration oversight, Git-state oversight, verification oversight, review routing, and release decisions. Sol does not implement, run the executor's verification, merge or push release state, or mutate production.
- **Implementation:** every Luna implementation worker is `executor_luna`, pinned to `gpt-5.6-luna` at max effort. A bounded Sol or Terra subagent may implement when explicitly assigned, with its exact model and effort recorded in the capsule and its applicable weekly availability at least 40 percent. Each worker writes only the bounded files assigned by the current section or capsule and returns evidence to Sol. Root Sol remains controller-only and does not implement, run executor verification, merge or push release state, or mutate production.
- **Agents:** fast mode is enabled for this project. The August 30 planning gate completed 21 named Luna Max read-only research, design, and code-review lanes plus two Terra challenges; those lanes produced findings only and do not grant implementation authority. The project may use up to 10 Sol agents, 20 Terra agents, and 100 Luna agents, subject to the platform hard cap of 100 active agents total including root. Parallel independent read-only lanes and disjoint absolute-path implementation capsules are allowed only after Sol records the ownership map. Sol subagents and Terra subagents may implement, test, document, perform Git work, release, enable flags, or cut over only when explicitly assigned bounded ownership with their exact model and effort recorded and their applicable weekly availability is at least 40 percent. Reviewer-role Terra agents remain read-only. Luna implementation workers remain at max effort. Shared migrations, schemas, authorization services, indexes, route contracts, interfaces, Git integration, release, flags, cutover, and production operations always remain with one explicit owner and run sequentially.
- **Availability safeguard:** before each new Sol or Terra mutation or operations dispatch, root Sol inspects and records the visible weekly availability percentage when available. If the applicable Sol or Terra allowance is below 40 percent, or cannot be confirmed, that family returns to its original role: Sol subagents perform planning, architecture, coordination, and review only; Terra subagents perform read-only review and challenge only. No new mutation or operations capsule for that family starts. Any already-running Sol or Terra mutation capsule stops at its next safe boundary and hands off to Sol or Luna. Luna Max is the implementation lane for work from a family below threshold or with unconfirmed availability. This is a routing safeguard, not a new user approval pause.
- **Review:** Sol runs the native Codex controller review for every section. Terra is the read-only independent challenge and review when assigned that reviewer role. A Terra subagent assigned implementation is not the reviewer for that same work unless the capsule explicitly separates the roles. Claude is usage-gated and may be used at most three times total, only after Section 4B for administrator and transfer security, after Section 5A for support security, and after Section 9A for cumulative readiness. No per-section Claude review is mandatory, and no other model silently substitutes for a required Terra review.
- **Hygiene:** a bounded `executor_luna` worker at Luna Max performs each read-only, reporting-only mechanical sweep before substantive review. Any accepted hygiene fix stays with the owning section's Luna writer.
- **Fallback runtimes:** Antigravity setup lines are boundary-switch fallbacks only. They authorize no work unless Anthony explicitly changes the section lane and Sol records that switch in the Build log.
- **Section boundaries:** this is a Steps plan executed in the current chat with the required dependency order. Shared sections stop after their Build log, review, commit, push, and next-section handoff are complete. Fast-mode independent read-only lanes or disjoint implementation capsules may run in parallel only when their absolute-path ownership and dependencies do not overlap and Sol records the map first. A fresh chat is not required or implied. Only Sol may record a section-boundary handoff or a deliberate runtime change before the next section starts.

## Repository and privacy boundaries

- Production is live and has no staging environment. Pushing reviewed `main` auto-deploys Vercel.
- All planning and implementation commits stay on `codex/lv-zion-app`. Section 9B is the only section allowed to merge that reviewed branch into `main`, and only after its written gates pass under Anthony's current owner authorization.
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

The planning gate is now recorded in this document and must be kept current at
each section boundary. Sol performs the controller attack. Terra performs the
independent read-only challenge. Claude is not mandatory here and is reserved
for the three usage-gated post-section calls named in the routing contract.

The August 30 research ledger is the complete evidence table for this planning
gate: `/Users/anthony/Projects/preaching/docs/LV-ZION-RESEARCH-REVIEW-2026-08-30.md`.
It records 21 Luna Max read-only research, design, and code-review lanes and two
Terra challenges. The accepted findings below are implementation constraints,
not a claim that any future behavior is live.

Both required reviewers receive this verdict-neutral brief:

```text
You are a read-only adversarial plan reviewer. Do not edit files or Git state. Argue against the plan. Identify missing decisions, unsafe assumptions, untestable acceptance criteria, scope creep, rollback gaps, sequencing defects, live-production risks, and sections too ambiguous or too large for executor_luna. Check Sol-controlled Luna routing, exact ownership, design freeze, module access, account lifecycle, duplicate transfer, support mode, Firebase authority and synchronization, release readiness, production release, and deferred redirect. Return actionable findings highest severity first. End with APPROVED, CHANGES_REQUIRED, or BLOCKED. Do not include real member names, credentials, reviewer verdicts from another review, or raw production data.
```

If a required Terra challenge cannot run, the Build log records the exact failure and the review remains pending. No other model silently substitutes for the required Terra challenge.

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
- Typography targets: running prose is `1rem / 1.5` at the same body size on phone and desktop, about 60ch; labels are `12 / 16` or `14 / 20`; supplemental text is no smaller than `11 / 16`; actions are `14-16 / 20-24`; and `44 x 44` CSS pixels is preferred for targets. These are product targets, not universal WCAG mandates.
- Preserve the deliberate module-specific Worship and Rooms palettes and typography exceptions. Do not normalize all tokens or remove material gradients without a section-specific approved correction.

## Section 1A: Design contracts, directions, and Anthony's choice

Setup: frontier controller high, Luna implementation max, fallback Luna high, Lane: Codex, Review: controller + independent

Claude: no call for this section; only the usage-gated checkpoints after Sections 4B, 5A, and 9A may use Claude.

Codex: gpt-5.6-sol high controller, gpt-5.6-luna max implementation, fallback gpt-5.6-luna high

Antigravity: gemini-3.1-pro-high high, fallback gemini-3.7-flash-high high

Agents: `explorer` read-only for current journey and asset inventory, then one `executor_luna` writer for contracts and direction artifacts. No parallel writers.

Reviewers: controller=`gpt-5.6-sol` native review; independent=`Terra` read-only challenge and review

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

Claude: no call for this section; only the usage-gated checkpoints after Sections 4B, 5A, and 9A may use Claude.

Codex: gpt-5.6-sol high controller, gpt-5.6-luna max implementation, fallback gpt-5.6-luna high

Antigravity: gemini-3.1-pro-high high, fallback gemini-3.7-flash-high high

Agents: one `executor_luna` writer for the selected prototype and separate LV Zion fidelity configuration. A read-only `explorer` may inspect the approved artifacts first. No parallel writers.

Reviewers: controller=`gpt-5.6-sol` native review; independent=`Terra` read-only challenge and review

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

Claude: no call for this section; only the usage-gated checkpoints after Sections 4B, 5A, and 9A may use Claude.

Codex: gpt-5.6-sol xhigh controller, gpt-5.6-luna max implementation, fallback gpt-5.6-luna high

Antigravity: gemini-3.1-pro-high high, fallback gemini-3.7-flash-high high

Agents: one `executor_luna` writer. An optional `explorer` may map consumers read-only before implementation. No parallel writers because schema, authorization, APIs, and compatibility types share one contract.

Reviewers: controller=`gpt-5.6-sol` native review; independent=`Terra` read-only challenge and review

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

Claude: no call for this section; only the usage-gated checkpoints after Sections 4B, 5A, and 9A may use Claude.

Codex: gpt-5.6-sol high controller, gpt-5.6-luna max implementation, fallback gpt-5.6-luna high

Antigravity: gemini-3.1-pro-high high, fallback gemini-3.7-flash-high high

Agents: one `executor_luna` writer. A separate `explorer` may perform a read-only frozen-journey check after the writer finishes. No concurrent UI writers.

Reviewers: controller=`gpt-5.6-sol` native review; independent=`Terra` read-only challenge and review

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

Setup: frontier controller xhigh, Luna implementation max, Lane: Codex, Review: controller + independent

Claude: no call for this section; only the usage-gated checkpoints after Sections 4B, 5A, and 9A may use Claude.

Codex: gpt-5.6-sol xhigh controller, gpt-5.6-luna max implementation, fallback gpt-5.6-luna high

Antigravity: inactive and unauthorized. No Antigravity fallback runs unless Anthony records a section-boundary change in the Build log.

Agents: after the first static/API safety gate and shared schema and interface freeze, the Section 4A order is: one owner freezes migration 044, shared services, and interfaces; bounded parallel Luna Max capsules cover the admin domain, auth and outbox, password consumers and documentation, migration runner, and Rooms future-start grant; one bounded integration owner, defaulting to `executor_luna` at Luna Max, reconciles those capsules and owns the migration, service, API, and integration-test contract; then Sol review and the assigned Terra challenge run before the Section 4B handoff. A Sol or Terra subagent may take a named capsule or the integration owner role only when explicitly assigned with its exact model and effort recorded in the capsule. Root Sol remains controller-only, reviewer-role Terra remains read-only, and overlapping shared files and production operations retain one explicit owner.
Availability: before any Sol or Terra mutation or operations dispatch, root Sol records visible weekly availability. The applicable family needs at least 40 percent; below threshold or unconfirmed returns the affected Sol family to planning, architecture, coordination, and review only or the affected Terra family to read-only review and challenge only, blocks new family capsules, and stops any running family mutation capsule at its next safe boundary for Sol or Luna handoff. This is routing only, not a new approval pause.

Reviewers: controller=`gpt-5.6-sol` native review; independent=`Terra` read-only challenge and review

Hygiene: the same bounded `executor_luna` at Luna Max performs a read-only, reporting-only mechanical sweep before review; no separate hygiene runtime.

### First gate: static and API safety matrix

Before any lifecycle or authentication change, Section 4A must produce and pass the static and API safety matrix. `/Users/anthony/Projects/preaching/src/lib/partner/admin-route-inventory.ts` and its test enumerate every privileged route, including module grants, global roles, recovery, audit, organization deletion, member deletion, membership deactivate and restore, the Administrator module routes, and every other privileged route. The matrix records the route, method, actor and session requirement, mutation disposition, legacy-cookie disposition, feature flag, and focused test. Canonical privileged writes move under `/api/partner/admin/*`; every existing `/api/partner/admin/*` route must use a strict current-session-only admin wrapper, and the inventory test fails until every route does so. Retired old privileged routes hard-fail with zero state change and reject legacy-cookie-only calls. Every legacy destructive deletion endpoint, including `/api/partner/organization/delete` and `/api/partner/members/[id]/delete`, hard-fails with zero mutation before any lifecycle behavior is allowed to run. Membership deactivate and restore routes that call `setMembershipActive` must either hard-fail with zero mutation or route through the canonical admin lifecycle path with current-session authorization, and focused tests must prove the disposition. The focused inventory command must pass before lifecycle or authentication work begins.

### Persisted email-change workflow

Migration `044_admin_account_lifecycle.sql` persists one open email-change request per user with exactly these states: `pending_old_approval`, `pending_new_verification`, `completed`, `cancelled`, and `expired`. The start, approve-old, verify-new, and cancel route family is `/Users/anthony/Projects/preaching/src/app/api/partner/auth/email/change`. Each token is single-use and stored only as a hash, delivered first as a URL fragment and then submitted by POST. Every request expires after 24 hours in total. A new request supersedes the old request, old-mailbox approval precedes delivery to the new address, and completion is atomic: update the address, increment auth generation, revoke sessions, return the user to sign-in without a new cookie, and enqueue durable notifications to both old and new addresses through the outbox. A first address with no verified old mailbox remains a single-address verification flow, not a two-mailbox replacement. Cancellation, expiry, replay, enumeration-safe responses, and rollback are required test cases.

### Lifecycle state, lock, and transaction contract

Migration `044_admin_account_lifecycle.sql` uses exactly these lifecycle states: `operational`, `suspended`, `deletion_review`, and `deactivated`. `active` remains a compatibility state, while authentication requires the profile to be active, lifecycle state `operational`, not deleted, not locked, and at the matching `auth_generation`. Review rows use `pending`, `approved`, and `cancelled`. Every lifecycle transition increments `auth_generation` and revokes sessions transactionally. A database `BEFORE INSERT` session guard takes the same per-user authority lock and rechecks profile and lifecycle state before inserting a session. All privileged mutations revalidate the exact current session and active app-admin role inside the transaction. Sign-in revalidates the exact submitted credential after locks. Reset revokes sessions, clears current and legacy cookies, and never issues a new session. The last-admin quorum counts only authenticating active administrators.

Canonical lock order is app-admin quorum advisory lock when needed, then sorted per-user authority advisory locks, sorted profile row locks, sessions, credentials and auth tokens, roles, grants and denials, and lifecycle audit. The same advisory-before-profile order applies to transfer work in Section 4B. The allowlisted `/Users/anthony/Projects/preaching/src/lib/partner/enrollment.ts` path participates in these enrollment and session invariants.

### Password contract and offline blocklist asset

Newly established passwords are 15 to 128 Unicode code points. Preserve and hash the exact submitted string with no composition or rotation. Existing stored credentials remain valid for sign-in. For blocklist screening only, derive a temporary NFC plus lowercase canonical form and compare that whole secret against a substantial common and compromised-password digest blocklist. Never substring-match, normalize the stored secret, or replace whole-secret comparison with a partial match. Use an offline pinned SecLists digest asset: `/Users/anthony/Projects/preaching/src/lib/partner/password-blocklist.sha256.bin` is paired with `/Users/anthony/Projects/preaching/src/lib/partner/password-blocklist.meta.json`, which records the source tag, source commit, source hash, and digest count. The asset is server-only and the bundle check must fail if it is missing, corrupt, mismatched, or exposed to a client bundle. A missing or corrupt asset returns 503 only for new-secret operations; existing credential sign-in remains available. Never keep the raw corpus in Git and never log candidate passwords or candidate hashes. Verify new-password UI and call sites in `/Users/anthony/Projects/preaching/src/components/auth/SignUpForm.tsx`, `/Users/anthony/Projects/preaching/src/app/partner/recover/page.tsx`, and `/Users/anthony/Projects/preaching/src/components/partner/AccountEmailSettings.tsx` against this contract. The legacy path-token page is retirement-only and is not a new-password call site.

### Outbox and verification delivery contract

Enqueue a durable typed outbox row inside the business state-change transaction. External delivery occurs only after commit. Use an encrypted recipient snapshot, hash-only reconstructable domain-separated tokens, and enumerated event and template types. Never store plaintext message, address, or token payloads. Outbox states are `queued`, `claimed`, `sending`, `accepted`, `retry_wait`, `failed`, `unknown`, and `cancelled`; ambiguous `sending` is not auto-retried. Allow at most five attempts with delays of 1, 2, 5, and 10 minutes. Terminal rows wipe encrypted recipient material and retain only minimal metadata for 30 days. Rollback leaves neither the state change nor its outbox row. Verification resend uses a constant `202` response, a 60-per-IP-per-hour limit, a 5-per-subject-per-hour limit, and a 60-second cooldown. Public reset and resend responses use one 300ms minimum timing policy plus 0 to 50ms injected cryptographic jitter, tested with a virtual clock and not as a wall-clock CI gate.

### Recovery boundary

The legacy path-token recovery page and API hard-fail with zero mutation before token lookup: `/Users/anthony/Projects/preaching/src/app/partner/recover/[token]/page.tsx` and `/Users/anthony/Projects/preaching/src/app/api/partner/recovery/[token]/accept/route.ts`. The current recovery page and accept route are `/Users/anthony/Projects/preaching/src/app/partner/recover/page.tsx` and `/Users/anthony/Projects/preaching/src/app/api/partner/recovery/accept/route.ts`; they use guarded request bodies. Recovery and email fragment pages immediately strip the fragment before guarded decoding and POST body submission.

### Execution envelope

- Project / unit: LV Zion App, Section 4A, Administrator account services, APIs, roles, and audit
- Read first: `/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md`, `/Users/anthony/Projects/preaching/src/lib/partner/service.ts`, `/Users/anthony/Projects/preaching/src/lib/partner/auth-policy.ts`
- Mandatory installed Next 16 first reads for applicable writers: `/Users/anthony/Projects/preaching/node_modules/next/dist/docs/01-app/01-getting-started/15-route-handlers.md`, `/Users/anthony/Projects/preaching/node_modules/next/dist/docs/01-app/02-guides/authentication.md`, `/Users/anthony/Projects/preaching/node_modules/next/dist/docs/01-app/02-guides/data-security.md`, `/Users/anthony/Projects/preaching/node_modules/next/dist/docs/01-app/02-guides/backend-for-frontend.md`, and `/Users/anthony/Projects/preaching/node_modules/next/dist/docs/01-app/02-guides/environment-variables.md`. Record the resolved installed paths in each capsule before dispatch.
- In scope: first disable or replace the reachable permanent-delete route and service with a non-destructive deletion-review operation. The static and API safety matrix above is the first gate. Cover searchable accounts, invitations, module access and source, organization placement, Worship departments, coordinator roles, sessions, and audit history; profile correction, invitation replacement, recovery setup, suspension, reactivation, module grants, role changes, membership deactivation and restoration, and deletion review. Every canonical privileged write is under `/api/partner/admin/*` and requires the current authenticated session plus `requireAppAdmin`, with no legacy token or browser-only authority path. Membership routes that call `setMembershipActive` must hard-fail with zero mutation or use the canonical admin lifecycle route. Add a distinct lifecycle state for deletion review, an append-only PII-minimized lifecycle audit, a required reason, and a last-administrator guard. All transaction helpers use the passed client, and suspension/session races are serialized and tested.
- In scope, authentication: make verification resend visible with a constant `202` response, token supersession, independent 60-per-IP-per-hour and 5-per-subject-per-hour limits plus a 60-second cooldown while preserving the approved signup limits, and no module grant from verification. Require 15 to 128 Unicode code points for newly established, signup, and reset passwords while keeping stored credentials valid. Preserve and hash the exact submitted string, and for blocklist screening only compare a temporary NFC plus lowercase canonical form as one whole secret. Never substring-match or normalize the stored secret. Add the offline pinned SecLists digest asset and server-only bundle checks described above. Reset revokes sessions and returns to sign-in without issuing a new cookie. Owner notification is durable and post-commit. Email change implements the persisted workflow above, with no generic step-up, passkey, PIN, or magic-link flow. Correct malformed fragments, URL tokens, delivery state, timing, proxy and key fail-closed behavior, and outbox or notification failures.
- In scope, compatibility hardening: add migration-runner checks for ordered filenames, checksums, transaction-client use, and production boundaries. Local migrate, check, and rehearse scripts always reject production-like `DATABASE_URL` values, aliases, and production markers with no override. Only the reviewed Section 9B Supabase Management API procedure may apply production migrations, using `--target=production --authority=section-9b --expected-manifest-sha256=<reviewed digest>` after the reviewed manifest is fixed; no environment flag is an override. Migration `044_admin_account_lifecycle.sql` must DB-block profile active `1` to `0` without an explicit lifecycle transition, while invitation activation `0` to `1` is allowed only from the operational state. Add the Rooms active-grant `started_at` check and regression coverage. Preserve the current catalog access contract and keep future Preaching functionality closed. The safety need to hard-404 legacy Preaching APIs while its catalog flag is off is recorded for Section 6A, not implemented here.
- Protected / out of scope: never expose passwords, password-blocklist contents, recovery secrets, verification tokens, push tokens, or raw email addresses; never transfer credentials; never remove the last administrator; never mutate authority, access, suspension, role, or lifecycle state without a required reason and audit event; never perform permanent deletion or rewrite historical actors; every legacy destructive deletion endpoint must remain zero-mutation and reject legacy-cookie-only callers; legacy path-token recovery must hard-fail before token lookup or mutation; local migration scripts must never accept a production override; production migration application is restricted to the reviewed Section 9B Supabase Management API procedure with the reviewed manifest digest; do not create routes under the legacy `/api/admin` namespace; do not add generic step-up or passkey requirements; do not open Preaching, change public Rooms redaction, or use real member data or production access.
- Acceptance: the first static and API safety gate passes before lifecycle or authentication work. The complete route inventory enumerates module grants, global roles, recovery, audit, organization and member deletion, membership deactivate and restore, and every other privileged route; canonical privileged writes are under `/api/partner/admin/*`; retired old privileged routes make zero state change and reject legacy-cookie-only calls. `/api/partner/organization/delete` and `/api/partner/members/[id]/delete` hard-fail with zero mutation before any lifecycle work, membership deactivate and restore either hard-fail with zero mutation or route through canonical admin lifecycle authorization, and deletion approval produces only a distinct non-destructive terminal state with suspension, session and grant revocation, approved contact redaction, retained history, append-only PII-minimized audit, actor, reason, and timestamp. Every `/api/partner/admin/*` request fails closed without a current active app-admin session; ordinary members, legacy-token-only callers, suspended actors, and stale sessions are rejected. Suspension and concurrent lifecycle writes are race-safe. Last-administrator protection applies to suspension, role removal, deletion review, and approval. Verification resend has one constant response, supersedes prior tokens, and applies independent IP and subject limits without changing the signup limit. Verification never grants a module. New, signup, and reset passwords enforce the 15-character minimum plus the privacy-safe blocklist; existing stored credentials remain valid. Reset revokes all sessions and redirects to sign-in with no new cookie. Email change uses one open request per user and exactly the persisted states above, with single-use hashed fragment tokens submitted by POST, 24-hour total expiry, supersession, old approval before new delivery, atomic completion, auth-generation increment, session revocation, sign-in return without a new cookie, and durable outbox notifications to old and new addresses. Cancellation, expiry, replay, enumeration-safe responses, and rollback are covered. Malformed fragments, URL tokens, delivery states, proxy/key failures, and timing edges fail closed. Migration `044_admin_account_lifecycle.sql` DB-blocks profile active `1` to `0` without an explicit lifecycle transition and permits invitation activation `0` to `1` only from the operational state. Local migrate, check, and rehearse scripts reject production-like database URLs, aliases, and markers with no override, while only the reviewed Section 9B Supabase Management API procedure can apply production migrations. Migration checks and Rooms `started_at` checks are explicit. Password material, tokens, secrets, raw addresses, and historical actor references never appear in responses or audit payloads. Every transaction helper uses the passed client and nested pool acquisition fails a regression test.
- Additional acceptance, lifecycle and database: Migration `044_admin_account_lifecycle.sql` uses only `operational`, `suspended`, `deletion_review`, and `deactivated`, with `active` retained only as a compatibility state. Authentication requires profile active plus lifecycle `operational`, not deleted, not locked, and matching generation. Review rows use `pending`, `approved`, and `cancelled`. The migration DB-blocks profile active `1` to `0` without an explicit lifecycle transition and permits invitation activation `0` to `1` only from the operational state. The canonical lock order is app-admin quorum advisory lock when needed, sorted per-user authority advisory locks, sorted profile row locks, sessions, credentials and auth tokens, roles, grants and denials, and lifecycle audit. The `BEFORE INSERT` session guard repeats the per-user lock and profile check, all privileged mutations revalidate the exact current session and active app-admin role inside the transaction, every lifecycle transition increments `auth_generation` and revokes sessions, sign-in checks the exact credential after locks, reset clears current and legacy cookies without creating a session, and the last-admin quorum includes only authenticating active administrators. PGlite is authoritative for PostgreSQL locking and triggers. SQLite covers legacy sign-in, new password rules, reset sign-out and session revocation, and safe upgrade, or fails before unsupported lifecycle mutation. Race tests use deterministic barriers and no sleeps.
- Additional acceptance, password and delivery: newly established passwords accept 15 to 128 Unicode code points, preserve and hash the exact submitted string, have no composition or rotation, and use a temporary NFC plus lowercase canonical form only for whole-secret blocklist comparison. Never substring-match or normalize the stored secret. The pinned SecLists digest metadata includes source tag, source commit, source hash, and count; the asset is server-only, raw corpus is absent from Git, candidate passwords and hashes are never logged, and missing or corrupt assets return 503 only for new-secret operations. Durable typed outbox rows are inserted inside the state-change transaction, delivery occurs only after commit, encrypted recipient snapshots and hash-only domain-separated tokens are used, event and template types are enumerated, terminal states wipe encrypted recipient material after 30 days, and rollback leaves neither state nor outbox row. Outbox states are `queued`, `claimed`, `sending`, `accepted`, `retry_wait`, `failed`, `unknown`, and `cancelled`; ambiguous `sending` is not auto-retried, and at most five attempts use 1, 2, 5, and 10 minute delays. Verification resend is constant `202` with 60-per-IP-per-hour, 5-per-subject-per-hour, and 60-second cooldown limits. Public reset and resend responses use the 300ms minimum timing policy plus 0 to 50ms injected cryptographic jitter, verified with a virtual clock and not as a wall-clock CI gate.
- Additional acceptance, guard and route inventory: the static/API inventory fails until every existing `/api/partner/admin/*` route uses the strict current-session-only admin wrapper and until all legacy destructive, membership, organization, member, module, role, recovery, audit, and other privileged routes have a disposition. The guard rejects every network database alias and production marker plus persistent or non-temp SQLite paths, rechecks immediately before database open, and redacts values. The focused gate runs sequentially with one worker before lifecycle or authentication work.
- Additional acceptance, canonical administrator API: `partnerAdminRoute` reads the current cookie only, live-checks session, profile, generation, and active app-admin role, and write routes require `Idempotency-Key`, request fingerprint, required reason, and expected revision. Same key with the same fingerprint replays the safe response, while a changed fingerprint returns 409. Account search defaults to 25 and caps at 50 using keyset pagination over display name and ID, with exact keyed email lookup only. Safe DTOs exclude raw email, phone, tokens, credential IDs, IP and user-agent hashes, and encrypted values. New `/api/partner/admin/accounts/**`, `/api/partner/admin/invitations/**`, and `/api/partner/admin/audit` routes are canonical; old destructive and membership routes return authorization-aware 401 or 410 outcomes with zero domain mutation, and the inventory test fails until every existing `/api/partner/admin/*` route uses the strict wrapper.
- Additional acceptance, recovery and timing: legacy path-token recovery page and API hard-fail before token lookup or mutation. Recovery and email fragment pages strip the fragment immediately before guarded decoding and POST body submission. The first address without a verified old mailbox stays a single-address verification flow. All public reset and resend timing uses the 300ms minimum plus injected 0 to 50ms cryptographic jitter policy with virtual-clock tests.
- Additional verification, password and migration gate: from `/Users/anthony/Projects/preaching`, run `npm_config_cache=/tmp/npm-cache npx vitest run /Users/anthony/Projects/preaching/src/lib/partner/password-policy.test.ts /Users/anthony/Projects/preaching/scripts/partner-migrations.test.ts` and `/Users/anthony/Projects/preaching/scripts/check-password-policy-bundle.mjs`. The tests must prove exact-string preservation and hashing, temporary NFC plus lowercase whole-secret screening, no substring match or stored-secret normalization, source tag, source commit, source hash, digest count, server-only asset handling, and production-like database refusal with no override. The bundle check and test runner are required before the first lifecycle or auth implementation capsule.
- Verify: first run `npm_config_cache=/tmp/npm-cache npx vitest run src/lib/partner/admin-route-inventory.test.ts` and require the static/API safety matrix test to enumerate module grants, global roles, recovery, audit, organization/member deletion, membership deactivate and restore, and every other privileged route, fail on any unclassified privileged route, prove canonical `/api/partner/admin/*` writes, prove zero-mutation retired routes, prove legacy-cookie-only rejection, and prove `/api/partner/organization/delete`, `/api/partner/members/[id]/delete`, `/api/partner/memberships/[id]/deactivate`, and `/api/partner/memberships/[id]/restore` hard-fail or route canonically with zero mutation before any lifecycle work. Then create and run `/Users/anthony/Projects/preaching/src/lib/partner/admin-accounts.integration.test.ts` for route authorization, required reasons, deletion terminal state, membership deactivate and restore disposition, session revocation, suspension races, rollback, nested acquisition, and last-admin guards; `/Users/anthony/Projects/preaching/src/lib/partner/auth-boundary.integration.test.ts` for resend constant responses, token supersession, independent limits, verification no-grant, 15-character password and blocklist policy, reset cookie/session behavior, persisted email-change states and route family, fragment-to-POST token handling, 24-hour expiry, supersession, cancellation, expiry, replay, enumeration-safe responses, delivery and timing failures, proxy and key failures; `/Users/anthony/Projects/preaching/src/lib/partner/outbox.test.ts` for post-commit owner notification; `/Users/anthony/Projects/preaching/scripts/partner-migrations.test.ts` for production-like `DATABASE_URL`, aliases, markers, and no-override refusal; `/Users/anthony/Projects/preaching/src/lib/partner/http.test.ts` for request method, route, and zero-mutation boundaries; `/Users/anthony/Projects/preaching/src/lib/rooms/access.integration.test.ts` for active-grant `started_at`; and the existing `/Users/anthony/Projects/preaching/src/lib/partner/security.test.ts`, `/Users/anthony/Projects/preaching/src/lib/partner/email-auth.integration.test.ts`, `/Users/anthony/Projects/preaching/src/lib/partner/email-delivery.test.ts`, `/Users/anthony/Projects/preaching/src/lib/partner/signup-rate-limit.integration.test.ts`, `/Users/anthony/Projects/preaching/src/lib/partner/actor-authorization.test.ts`, `/Users/anthony/Projects/preaching/src/lib/partner/postgres-workflow.integration.test.ts`, `/Users/anthony/Projects/preaching/src/lib/partner/test-database-guard.test.ts`, and `/Users/anthony/Projects/preaching/src/proxy.test.ts`. Run `npm_config_cache=/tmp/npm-cache npx vitest run --maxWorkers=1 --minWorkers=1 src/lib/partner/admin-route-inventory.test.ts src/lib/partner/postgres-guard.test.ts src/lib/partner/module-access.integration.test.ts src/lib/partner/sqlite-auth.integration.test.ts src/lib/partner/sqlite-upgrade.integration.test.ts scripts/partner-migrations.test.ts src/lib/partner/http.test.ts src/lib/partner/admin-accounts.integration.test.ts src/lib/partner/auth-boundary.integration.test.ts src/lib/partner/outbox.test.ts src/lib/partner/security.test.ts src/lib/partner/email-auth.integration.test.ts src/lib/partner/email-delivery.test.ts src/lib/partner/signup-rate-limit.integration.test.ts src/lib/partner/actor-authorization.test.ts src/lib/partner/postgres-workflow.integration.test.ts src/lib/partner/test-database-guard.test.ts src/lib/rooms/access.integration.test.ts src/proxy.test.ts` sequentially with one worker and no parallel invocation; run `/Users/anthony/Projects/preaching/scripts/check-password-policy-bundle.mjs`; run `npm run lint`, `npm run test`, `npm_config_cache=/tmp/npm-cache npx tsc --noEmit --incremental false`, `npm run migrate:partner:check`, `npm run migrate:partner:rehearse`, `npm run build`, and `git diff --check`. Verify the password metadata source tag, source commit, source hash, and count, the server-only bundle boundary, all new-password UI and call sites, deterministic race barriers with no sleeps, and the complete route and migration dispositions. Browser coverage is deferred to the Section 4C guard and journeys; production release evidence is deferred to Section 9A.
- Completion output: operation matrix, transaction and audit evidence, changed files, reviews, commit and push status, limitations, and Section 4B handoff.

```allowlist
/Users/anthony/Projects/preaching/src/app/api/partner/members
/Users/anthony/Projects/preaching/src/app/api/partner/invitations
/Users/anthony/Projects/preaching/src/app/api/partner/members/[id]/delete/route.ts
/Users/anthony/Projects/preaching/src/app/api/partner/members/[id]/delete-impact/route.ts
/Users/anthony/Projects/preaching/src/app/api/partner/memberships/[id]/deactivate/route.ts
/Users/anthony/Projects/preaching/src/app/api/partner/memberships/[id]/restore/route.ts
/Users/anthony/Projects/preaching/src/app/api/partner/organization/delete/route.ts
/Users/anthony/Projects/preaching/src/app/api/partner/organization/delete-impact/route.ts
/Users/anthony/Projects/preaching/src/app/api/partner/module-grants/route.ts
/Users/anthony/Projects/preaching/src/app/api/partner/global-roles/route.ts
/Users/anthony/Projects/preaching/src/app/api/partner/recovery/route.ts
/Users/anthony/Projects/preaching/src/app/api/partner/recovery/[token]/accept/route.ts
/Users/anthony/Projects/preaching/src/app/api/partner/audit/route.ts
/Users/anthony/Projects/preaching/src/app/api/partner/admin/accounts/**
/Users/anthony/Projects/preaching/src/app/api/partner/admin/invitations/**
/Users/anthony/Projects/preaching/src/app/api/partner/admin/audit
/Users/anthony/Projects/preaching/src/app/api/partner/admin/modules/route.ts
/Users/anthony/Projects/preaching/src/app/api/partner/admin/modules/[moduleKey]/route.ts
/Users/anthony/Projects/preaching/src/app/api/partner/auth/bootstrap/route.ts
/Users/anthony/Projects/preaching/src/app/api/partner/auth/email/route.ts
/Users/anthony/Projects/preaching/src/app/api/partner/auth/email/consume/route.ts
/Users/anthony/Projects/preaching/src/app/api/partner/auth/email/inspect/route.ts
/Users/anthony/Projects/preaching/src/app/api/partner/auth/email/link/route.ts
/Users/anthony/Projects/preaching/src/app/api/partner/auth/email/change
/Users/anthony/Projects/preaching/src/app/api/partner/auth/enroll/route.ts
/Users/anthony/Projects/preaching/src/app/api/partner/auth/logout/route.ts
/Users/anthony/Projects/preaching/src/app/api/partner/auth/password/route.ts
/Users/anthony/Projects/preaching/src/app/api/partner/auth/signin/route.ts
/Users/anthony/Projects/preaching/src/app/api/partner/auth/signup/route.ts
/Users/anthony/Projects/preaching/src/app/api/partner/auth/username/route.ts
/Users/anthony/Projects/preaching/src/app/api/partner/recovery/accept/route.ts
/Users/anthony/Projects/preaching/src/app/api/partner/members/[id]/recovery-email/route.ts
/Users/anthony/Projects/preaching/src/app/api/partner/notifications/route.ts
/Users/anthony/Projects/preaching/src/app/api/partner/phone/verification/start/route.ts
/Users/anthony/Projects/preaching/src/app/api/partner/phone/verification/check/route.ts
/Users/anthony/Projects/preaching/src/lib/partner/service.ts
/Users/anthony/Projects/preaching/src/lib/partner/admin-accounts.ts
/Users/anthony/Projects/preaching/src/lib/partner/admin-route-inventory.ts
/Users/anthony/Projects/preaching/src/lib/partner/admin-route-inventory.test.ts
/Users/anthony/Projects/preaching/src/lib/partner/http.test.ts
/Users/anthony/Projects/preaching/src/lib/partner/types.ts
/Users/anthony/Projects/preaching/src/lib/partner/auth-policy.ts
/Users/anthony/Projects/preaching/src/lib/partner/http.ts
/Users/anthony/Projects/preaching/src/lib/partner/email-auth.ts
/Users/anthony/Projects/preaching/src/lib/partner/email-delivery.ts
/Users/anthony/Projects/preaching/src/lib/partner/email-identity.ts
/Users/anthony/Projects/preaching/src/lib/partner/recovery.ts
/Users/anthony/Projects/preaching/src/lib/partner/recovery-authority.ts
/Users/anthony/Projects/preaching/src/lib/partner/enrollment.ts
/Users/anthony/Projects/preaching/src/lib/partner/rate-limit.ts
/Users/anthony/Projects/preaching/src/lib/partner/outbox.ts
/Users/anthony/Projects/preaching/src/lib/partner/password-policy-contract.ts
/Users/anthony/Projects/preaching/src/lib/partner/password-policy.ts
/Users/anthony/Projects/preaching/src/lib/partner/password-blocklist.sha256.bin
/Users/anthony/Projects/preaching/src/lib/partner/password-blocklist.meta.json
/Users/anthony/Projects/preaching/src/lib/partner/deletion.ts
/Users/anthony/Projects/preaching/src/lib/partner/invitation-delivery.ts
/Users/anthony/Projects/preaching/src/lib/partner/support.ts
/Users/anthony/Projects/preaching/src/lib/partner/db.ts
/Users/anthony/Projects/preaching/src/lib/rooms/access.ts
/Users/anthony/Projects/preaching/src/lib/db/connection.ts
/Users/anthony/Projects/preaching/src/lib/partner/test-database-guard.ts
/Users/anthony/Projects/preaching/src/lib/partner/admin-accounts.integration.test.ts
/Users/anthony/Projects/preaching/src/lib/partner/auth-boundary.integration.test.ts
/Users/anthony/Projects/preaching/src/lib/partner/outbox.test.ts
/Users/anthony/Projects/preaching/src/lib/partner/password-policy.test.ts
/Users/anthony/Projects/preaching/src/lib/partner/postgres-guard.test.ts
/Users/anthony/Projects/preaching/src/lib/partner/module-access.integration.test.ts
/Users/anthony/Projects/preaching/src/lib/partner/sqlite-auth.integration.test.ts
/Users/anthony/Projects/preaching/src/lib/partner/sqlite-upgrade.integration.test.ts
/Users/anthony/Projects/preaching/src/lib/partner/security.test.ts
/Users/anthony/Projects/preaching/src/lib/partner/email-auth.integration.test.ts
/Users/anthony/Projects/preaching/src/lib/partner/email-delivery.test.ts
/Users/anthony/Projects/preaching/src/lib/partner/signup-rate-limit.integration.test.ts
/Users/anthony/Projects/preaching/src/lib/partner/actor-authorization.test.ts
/Users/anthony/Projects/preaching/src/lib/partner/postgres-workflow.integration.test.ts
/Users/anthony/Projects/preaching/src/lib/partner/test-database-guard.test.ts
/Users/anthony/Projects/preaching/scripts/partner-migrations.test.ts
/Users/anthony/Projects/preaching/src/lib/rooms/access.integration.test.ts
/Users/anthony/Projects/preaching/src/proxy.ts
/Users/anthony/Projects/preaching/src/proxy.test.ts
/Users/anthony/Projects/preaching/node_modules/next/dist/docs/01-app/01-getting-started/15-route-handlers.md
/Users/anthony/Projects/preaching/node_modules/next/dist/docs/01-app/02-guides/authentication.md
/Users/anthony/Projects/preaching/node_modules/next/dist/docs/01-app/02-guides/data-security.md
/Users/anthony/Projects/preaching/node_modules/next/dist/docs/01-app/02-guides/backend-for-frontend.md
/Users/anthony/Projects/preaching/node_modules/next/dist/docs/01-app/02-guides/environment-variables.md
/Users/anthony/Projects/preaching/src/app/signin/page.tsx
/Users/anthony/Projects/preaching/src/app/signup/page.tsx
/Users/anthony/Projects/preaching/src/app/partner/access/page.tsx
/Users/anthony/Projects/preaching/src/app/partner/email/page.tsx
/Users/anthony/Projects/preaching/src/app/partner/recover/page.tsx
/Users/anthony/Projects/preaching/src/app/partner/recover/[token]/page.tsx
/Users/anthony/Projects/preaching/src/components/auth/AuthFormFallback.tsx
/Users/anthony/Projects/preaching/src/components/auth/SignInForm.tsx
/Users/anthony/Projects/preaching/src/components/auth/SignUpForm.tsx
/Users/anthony/Projects/preaching/src/components/auth/auth-fetch.ts
/Users/anthony/Projects/preaching/src/components/partner/AccountEmailSettings.tsx
/Users/anthony/Projects/preaching/src/components/partner/manage/client.ts
/Users/anthony/Projects/preaching/src/components/partner/manage/ManagementApp.tsx
/Users/anthony/Projects/preaching/src/components/partner/manage/PeoplePanel.tsx
/Users/anthony/Projects/preaching/src/components/partner/manage/MembersAccessPanel.tsx
/Users/anthony/Projects/preaching/src/components/partner/manage
/Users/anthony/Projects/preaching/migrations/partner/044_admin_account_lifecycle.sql
/Users/anthony/Projects/preaching/scripts/migrate-partner.mjs
/Users/anthony/Projects/preaching/scripts/check-partner-migrations.mjs
/Users/anthony/Projects/preaching/scripts/partner-migration-manifest.mjs
/Users/anthony/Projects/preaching/scripts/generate-password-blocklist.mjs
/Users/anthony/Projects/preaching/scripts/check-password-policy-bundle.mjs
/Users/anthony/Projects/preaching/package.json
/Users/anthony/Projects/preaching/README.md
/Users/anthony/Projects/preaching/docs/SETUP-GUIDE.md
/Users/anthony/Projects/preaching/docs/THIRD-PARTY-NOTICES.md
/Users/anthony/Projects/preaching/docs/USER-MANUAL.md
/Users/anthony/Projects/preaching/docs/TROUBLESHOOTING.md
/Users/anthony/Projects/preaching/src/app/api/internal/partner-outbox/process/route.ts
/Users/anthony/Projects/preaching/vercel.json
```

## Section 4B: Duplicate-account transfer contract and implementation

Setup: frontier controller xhigh, Luna implementation max, Lane: Codex, Review: controller + independent

Claude: one usage-gated call is permitted after this section for administrator and transfer security; no other Claude call is authorized.

Codex: gpt-5.6-sol xhigh controller, gpt-5.6-luna max implementation, fallback gpt-5.6-luna high

Antigravity: inactive and unauthorized. No Antigravity fallback runs unless Anthony records a section-boundary change in the Build log.

Agents: one bounded implementation owner, defaulting to `executor_luna` at Luna Max, reads the complete foreign-key inventory and transfer matrix in `/Users/anthony/Projects/preaching/docs/LV-ZION-RESEARCH-REVIEW-2026-08-30.md`, then implements only the named contract. A Sol or Terra subagent may take that owner role only when explicitly assigned with its exact model and effort recorded in the capsule. Root Sol remains controller-only, reviewer-role Terra remains read-only, and no parallel writers are allowed.
Availability: before any Sol or Terra mutation or operations dispatch, root Sol records visible weekly availability. The applicable family needs at least 40 percent; below threshold or unconfirmed returns the affected Sol family to planning, architecture, coordination, and review only or the affected Terra family to read-only review and challenge only, blocks new family capsules, and stops any running family mutation capsule at its next safe boundary for Sol or Luna handoff. This is routing only, not a new approval pause.

Reviewers: controller=`gpt-5.6-sol` native review; independent=`Terra` read-only challenge and review; the permitted Claude checkpoint is additional and usage-gated

Hygiene: the same bounded `executor_luna` at Luna Max performs a read-only, reporting-only mechanical sweep before review; no separate hygiene runtime.

### Transfer matrix locked before implementation

- **Move and merge safety:** active module grants, active organization memberships and placements, active global and scoped roles, Worship roster links and department memberships, Worship member preferences and accommodations, Rooms coordinator appointments, active notification preferences, and future assignment-member ownership may move or merge. Concluded, cancelled, or declined Rooms reservation rows remain immutable historical records and do not move. Active or pending Rooms reservation rows never move automatically and remain manual-review blockers below.
- **Destination wins on collision:** verified email, username, recovery configuration, notification destination, and any already-active equivalent grant, membership, or role. A destination credential remains at the destination. Source credential values never fill a destination field, and source credentials are revoked after verified apply. Source values may fill only an empty, non-credential destination field.
- **Never move:** password credentials, email-auth tokens, recovery tokens, passkeys, PIN credentials, sessions, auth attempts, invitation secrets, support-session secrets, push tokens, export secrets, or any credential-adjacent row.
- **Preserve historical actor references:** `created_by`, `updated_by`, `approved_by`, `reviewed_by`, `recorded_by`, `inviter`, `actor_user_id`, recipients, audit events, prior reservation decisions, prior assignment versions, and other evidence of who actually acted stay linked to the source account and are never rewritten.
- **Roles and source cleanup:** immutable historical roles end and are recreated for the destination only when the role is an active, safe current role. After verified apply, revoke all source sessions and pending auth or recovery tokens, cancel unaccepted invitations addressed to the source identity, revoke and reissue export credentials, end duplicate active grants or roles that were merged, deactivate the source profile, retain tombstoned email and username uniqueness, and retain an immutable informational redirect reference to the destination account. The redirect is never consulted during authentication.
- **Manual-review blockers:** grant and denial conflicts, active or pending Rooms reservations, live suspensions, open access requests or transfer offers, external Google Sheet workflows, current Preaching or ministry ownership, and any other collision that cannot be classified as a safe current move or merge stop the transfer for manual review. No automatic decision rewrites those records.
- **Source freeze and authority:** every writer, queue, notification worker, export, and ingestion path observes `transfer_in_progress` and rejects source writes while preview or apply is active. Only PostgreSQL is supported for transfer preview, apply, and reversal. No SQLite compatibility path may perform a transfer.
- **Eligibility:** both accounts must be active at preview; destination must already have a usable credential; source and destination must differ; transferring the last administrator is refused unless destination already holds active administrator authority; suspended or already-transferred accounts are refused.
- **Concurrency and replay:** preview returns an opaque transfer revision derived from both account versions and the complete move, merge, collision, blocker, and revocation set; apply acquires the app-admin quorum advisory lock when needed, then sorted per-user authority advisory locks, sorted profile row locks, sessions, credentials and auth tokens, roles, grants and denials, and lifecycle audit. It sets `transfer_in_progress` on the source, makes every grant, membership, role, reservation-owner, preference, writer, and queue write reject that source, re-computes the preview, rejects stale revisions, runs one transaction, records one transfer ID and full journal, and returns the prior result on an exact idempotent replay. The idempotency key is the hash of transfer revision, source ID, destination ID, and reason. Reusing that key with different parameters returns 409.
- **Rollback and correction:** any collision, manual-review blocker, or failed verification rolls back the full transaction and leaves both accounts active and sessions unchanged. The transfer journal stores the exact moved rows, before-values, ended roles, revoked credentials, and reissued exports. A preview-first reversal may apply only that journal when neither account nor moved row has changed since transfer; otherwise reversal is blocked for manual review. Tombstoning occurs last. No broad database restore is automatic.

### Execution envelope

- Project / unit: LV Zion App, Section 4B, Duplicate-account transfer contract and implementation
- Read first: `/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md`, `/Users/anthony/Projects/preaching/docs/LV-ZION-RESEARCH-REVIEW-2026-08-30.md`, `/Users/anthony/Projects/preaching/src/lib/partner/service.ts`, `/Users/anthony/Projects/preaching/migrations/partner/044_admin_account_lifecycle.sql`
- In scope: preview-first transfer and reversal service APIs implementing the locked matrix in `/Users/anthony/Projects/preaching/docs/LV-ZION-RESEARCH-REVIEW-2026-08-30.md`; PostgreSQL-only transaction, stable lock order, source freeze, opaque revision, idempotency, full journal, audit, safe current-row move or merge, destination-wins collision handling, credential and export revocation or reissue, source deactivation, last-admin protection, manual-review blockers, tombstone-last ordering, and default-off `LV_ZION_ACCOUNT_TRANSFER_ENABLED` gate.
- Protected / out of scope: never transfer or copy credentials, sessions, tokens, push tokens, export secrets, or historical actor, recipient, audit, event, or evidence references; no apply without preview revision, required reason, and no blockers; no SQLite transfer path; no automatic deletion, broad restore, live support session, active reservation move, open request or offer merge, external Sheet mutation, current Preaching or ministry ownership rewrite, or production enablement.
- Acceptance: the complete research ledger confirms every live foreign key is classified in the matrix before writing. The machine-checked inventory at `/Users/anthony/Projects/preaching/src/lib/partner/account-transfer-inventory.test.ts` must fail on any unclassified current or new user, member, profile, or actor foreign key and every array, JSON, polymorphic, contact-hash, or free-text identity carrier, and must match the durable research matrix before apply or reversal code can pass. Preview lists every safe move, merge, destination collision, preserved reference, ended immutable role, manual-review blocker, credential or export revocation, refusal, and source cleanup. Every writer and queue rejects a `transfer_in_progress` source. PostgreSQL-only apply is atomic and stale-safe with one transaction, stable lock order, opaque revision, full journal, required reason, tombstone last, and passed transaction client. Exact replay is idempotent and same-key-different-parameters returns 409. A concurrent mid-apply grant cannot be orphaned. Destination credentials remain unchanged, source credentials and exports are revoked or reissued, historical references never change, and source deactivates only after post-write verification inside the transaction. The feature returns 404 while its flag is off. Reversal preview and apply obey journal and stale checks, and stale or changed rows require manual review.
- Verify: create `/Users/anthony/Projects/preaching/src/lib/partner/account-transfer-inventory.test.ts` and require `npm_config_cache=/tmp/npm-cache npx vitest run src/lib/partner/account-transfer-inventory.test.ts` to fail on any unclassified current or new user, member, profile, or actor foreign key and every array, JSON, polymorphic, contact-hash, or free-text identity carrier, then to pass only when the machine-checked inventory matches the durable research matrix. Create `/Users/anthony/Projects/preaching/src/lib/partner/account-transfer.integration.test.ts`; test every matrix class, safe memberships and placements, grants and denials, immutable roles, active and pending Rooms reservations, live suspensions, open requests and offers, external Sheet and current Preaching or ministry blockers, stable lock ordering, source freeze across writers and queues, stale preview, collision rollback, concurrent grant rejection, exact replay, key conflict, last-admin refusal, session and token revocation, unchanged destination credentials, export revoke and reissue, PostgreSQL-only enforcement, default-off flag, full journal, successful reversal, and stale reversal refusal. Include `/Users/anthony/Projects/preaching/src/lib/rooms/service.ts`, `/Users/anthony/Projects/preaching/src/lib/rooms/overrides.ts`, `/Users/anthony/Projects/preaching/src/lib/rooms/authorization.ts`, `/Users/anthony/Projects/preaching/src/lib/rooms/access.ts`, `/Users/anthony/Projects/preaching/src/lib/worship/service.ts`, `/Users/anthony/Projects/preaching/src/lib/worship/roster-lifecycle.integration.test.ts`, `/Users/anthony/Projects/preaching/src/lib/partner/access-requests.ts`, `/Users/anthony/Projects/preaching/src/lib/partner/invitation-delivery.ts`, `/Users/anthony/Projects/preaching/src/lib/partner/support-session.ts`, `/Users/anthony/Projects/preaching/src/lib/partner/db.ts`, `/Users/anthony/Projects/preaching/src/lib/db/connection.ts`, and `/Users/anthony/Projects/preaching/src/lib/partner/test-database-guard.test.ts` in the review surface. Run `npm_config_cache=/tmp/npm-cache npx vitest run src/lib/partner/account-transfer.integration.test.ts src/lib/partner/security.test.ts src/lib/partner/test-database-guard.test.ts src/lib/rooms/access.integration.test.ts src/lib/rooms/service.integration.test.ts src/lib/rooms/overrides.integration.test.ts src/lib/worship/roster-lifecycle.integration.test.ts`, `npm run test`, `npm_config_cache=/tmp/npm-cache npx tsc --noEmit --incremental false`, `npm run migrate:partner:check`, `npm run migrate:partner:rehearse`, `npm run build`, and `git diff --check`.
- Completion output: final table-by-table matrix, changed files, transaction and test evidence, reviews, commit and push status, limitations, and Section 4C handoff.

```allowlist
/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md
/Users/anthony/Projects/preaching/migrations/partner/045_account_transfers.sql
/Users/anthony/Projects/preaching/src/lib/partner/account-transfer.ts
/Users/anthony/Projects/preaching/src/lib/partner/account-transfer-inventory.test.ts
/Users/anthony/Projects/preaching/src/lib/partner/account-transfer.integration.test.ts
/Users/anthony/Projects/preaching/src/lib/partner/service.ts
/Users/anthony/Projects/preaching/src/lib/partner/types.ts
/Users/anthony/Projects/preaching/src/lib/partner/auth-policy.ts
/Users/anthony/Projects/preaching/src/lib/partner/http.ts
/Users/anthony/Projects/preaching/src/lib/partner/db.ts
/Users/anthony/Projects/preaching/src/lib/partner/access-requests.ts
/Users/anthony/Projects/preaching/src/lib/partner/invitation-delivery.ts
/Users/anthony/Projects/preaching/src/lib/partner/support-session.ts
/Users/anthony/Projects/preaching/src/lib/rooms/service.ts
/Users/anthony/Projects/preaching/src/lib/rooms/overrides.ts
/Users/anthony/Projects/preaching/src/lib/rooms/authorization.ts
/Users/anthony/Projects/preaching/src/lib/rooms/access.ts
/Users/anthony/Projects/preaching/src/lib/worship/service.ts
/Users/anthony/Projects/preaching/src/lib/worship/roster-lifecycle.integration.test.ts
/Users/anthony/Projects/preaching/src/lib/db/connection.ts
/Users/anthony/Projects/preaching/src/app/api/partner/admin/accounts/transfer
```

## Section 4C: Administrator account interface and lifecycle journeys

Setup: frontier controller high, Luna implementation max, Lane: Codex, Review: controller + independent

Claude: no call for this section; only the usage-gated checkpoints after Sections 4B, 5A, and 9A may use Claude.

Codex: gpt-5.6-sol high controller, gpt-5.6-luna max implementation, fallback gpt-5.6-luna high

Antigravity: inactive and unauthorized. No Antigravity fallback runs unless Anthony records a section-boundary change in the Build log.

Agents: one bounded UI implementation owner, defaulting to `executor_luna` at Luna Max. The owner performs the read-only accessibility walkthrough within the named allowlist after implementation. A Sol or Terra subagent may take that owner role only when explicitly assigned with its exact model and effort recorded in the capsule. Root Sol remains controller-only, reviewer-role Terra remains read-only, and no parallel writers are allowed.
Availability: before any Sol or Terra mutation or operations dispatch, root Sol records visible weekly availability. The applicable family needs at least 40 percent; below threshold or unconfirmed returns the affected Sol family to planning, architecture, coordination, and review only or the affected Terra family to read-only review and challenge only, blocks new family capsules, and stops any running family mutation capsule at its next safe boundary for Sol or Luna handoff. This is routing only, not a new approval pause.

Reviewers: controller=`gpt-5.6-sol` native review; independent=`Terra` read-only challenge and review, no substitute

Hygiene: the same bounded `executor_luna` at Luna Max performs a read-only, reporting-only mechanical sweep before review; no separate hygiene runtime.

### Execution envelope

- Project / unit: LV Zion App, Section 4C, Administrator account interface and lifecycle journeys
- Read first: `/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md`, `/Users/anthony/Projects/preaching/src/lib/partner/types.ts`, `/Users/anthony/Projects/preaching/src/components/partner/manage/ManagementApp.tsx`
- Implementation order: 4C1 is the first and only active Luna unit for lifecycle and account directory UI. Complete its focused review and handoff before 4C2 starts. 4C2 then adds transfer and reversal UI against the locked Section 4B contract. One `executor_luna` writer is active at a time; no concurrent UI writer or design rewrite is allowed.
- In scope, 4C1: replace Preaching Companion organization framing with platform Administrator; build URL-addressable searchable account, invitation, access, organization, Worship role, session, audit, deletion-review, and recovery-admin interfaces against the Section 4A contract. The UI must expose explicit recovery-admin selection, pending verification state, effective access source and denials, required reasons, impact previews, and a truthful saved-but-refresh-failed state.
- In scope, 4C2: add URL-addressable transfer preview, apply, and reversal journeys against Section 4B. Show every move, merge, collision, preserved reference, blocker, revocation, and stale result. Keep transfer and reversal controls disabled with a plain-language explanation while `LV_ZION_ACCOUNT_TRANSFER_ENABLED` is off.
- In scope, browser safety and navigation: before any Section 4C browser test, harden the shared guard and every LV Zion Playwright configuration and launcher against inherited `DATABASE_URL`, persistent SQLite, production aliases or markers, non-temporary databases, and multiple workers. Cover URL, back, and bookmark navigation, platform Administrator framing, contrast, focus restore, inert dialogs, loading, error, empty, retry, clipboard fallback, fictional fixtures, phone `390 x 844`, desktop `1440 x 900`, `320` CSS pixels, `200%` text, text spacing, orientation, reduced motion, and axe.
- Protected / out of scope: no service, migration, authentication-policy, or transfer-contract changes from the UI unit; no password, credential, token, or secret display; no transfer or reversal control while its server flag is off; no new global member-home rail or bottom bar; no redesign of Worship or Rooms; no material change to the frozen Current LV Zion target without Anthony reapproval; no real member data, production database, or production browser session.
- Acceptance: 4C1 lifecycle operations preview impact, require reasons where specified, confirm server success, display effective access source and denials, and preserve the saved-but-refresh-failed distinction. Pending unverified registrations are clearly labeled and cannot receive grants. Recovery-admin selection is explicit and never inferred from the browser. Deletion approval explains its non-destructive terminal state. 4C2 previews and displays the complete transfer and reversal contract, remains unavailable while its flag is off, and refuses stale or blocked operations. Administrator routes are URL-addressable inside the frozen platform framing without adding a global rail or bottom bar. Back, forward, direct URL, and bookmark navigation preserve the correct tab and safe authorization boundary. The hardened browser harness rejects inherited or persistent production state and runs one worker with fictional fixtures. Phone, desktop, keyboard, loading, empty, error, success, retry, clipboard fallback, 320 CSS pixel, 200 percent text, text spacing, orientation, reduced-motion, and axe checks pass.
- Verify: before browser work, run `/Users/anthony/Projects/preaching/src/lib/partner/test-database-guard.test.ts`, `/Users/anthony/Projects/preaching/src/test/vitest-database-guard.ts`, and `/Users/anthony/Projects/preaching/scripts/start-lv-zion-member-e2e.test.ts` plus the new `/Users/anthony/Projects/preaching/scripts/start-lv-zion-admin-e2e.test.ts` and `/Users/anthony/Projects/preaching/scripts/start-lv-zion-account-transfer-e2e.test.ts`; prove `DATABASE_URL` is unset or rejected, SQLite is fresh and temporary, production host and Vercel markers are rejected, and `workers=1` is enforced. Create `/Users/anthony/Projects/preaching/tests/e2e/lv-zion-admin-accounts.spec.ts` for 4C1 and `/Users/anthony/Projects/preaching/tests/e2e/lv-zion-account-transfer.spec.ts` for 4C2. Run both with `LV_ZION_TEST_MODE=true`, `SQLITE_PATH=/private/tmp/lv-zion-app-tests.sqlite`, `DATABASE_URL` unset, a loopback base URL, and Playwright `workers=1`; include URL and bookmark navigation, all required states, fictional fixtures, and axe checks. Run `npm_config_cache=/tmp/npm-cache npx playwright test tests/e2e/lv-zion-admin-accounts.spec.ts tests/e2e/lv-zion-account-transfer.spec.ts --workers=1`, `npm run lint`, `npm run test`, `npm_config_cache=/tmp/npm-cache npx tsc --noEmit --incremental false`, `npm run build`, and `git diff --check`. Any guard failure blocks browser testing and is fixed in the guard unit before the next run.
- Completion output: interface and journey evidence, changed files, reviews, commit and push status, limitations, and Section 5A handoff.

```allowlist
/Users/anthony/Projects/preaching/src/app/partner/manage/page.tsx
/Users/anthony/Projects/preaching/src/app/globals.css
/Users/anthony/Projects/preaching/src/components/partner/manage/ManagementApp.tsx
/Users/anthony/Projects/preaching/src/components/partner/manage/MembersAccessPanel.tsx
/Users/anthony/Projects/preaching/src/components/partner/manage/InvitationsPanel.tsx
/Users/anthony/Projects/preaching/src/components/partner/manage/PeoplePanel.tsx
/Users/anthony/Projects/preaching/src/components/partner/manage/AccountTransferPanel.tsx
/Users/anthony/Projects/preaching/src/components/partner/manage/ui.tsx
/Users/anthony/Projects/preaching/src/components/partner/manage/OverviewPanel.tsx
/Users/anthony/Projects/preaching/src/components/partner/manage/StructurePanel.tsx
/Users/anthony/Projects/preaching/src/components/partner/manage/SupportPanel.tsx
/Users/anthony/Projects/preaching/src/components/partner/manage/icons.tsx
/Users/anthony/Projects/preaching/src/components/partner/manage/mock-data.ts
/Users/anthony/Projects/preaching/src/components/partner/manage/client.ts
/Users/anthony/Projects/preaching/src/components/partner/manage/types.ts
/Users/anthony/Projects/preaching/src/components/AppFrame.tsx
/Users/anthony/Projects/preaching/src/components/partner/AppShell.tsx
/Users/anthony/Projects/preaching/src/lib/partner/navigation.ts
/Users/anthony/Projects/preaching/src/lib/partner/client-http.ts
/Users/anthony/Projects/preaching/src/lib/partner/test-database-guard.ts
/Users/anthony/Projects/preaching/src/lib/partner/test-database-guard.test.ts
/Users/anthony/Projects/preaching/src/test/vitest-database-guard.ts
/Users/anthony/Projects/preaching/playwright.config.ts
/Users/anthony/Projects/preaching/playwright.lv-zion-member.config.ts
/Users/anthony/Projects/preaching/playwright.lv-zion-prototype.config.ts
/Users/anthony/Projects/preaching/playwright.private-pilot.config.ts
/Users/anthony/Projects/preaching/playwright.public-demo.config.ts
/Users/anthony/Projects/preaching/playwright.rooms-section3.config.ts
/Users/anthony/Projects/preaching/playwright.rooms-unification.config.ts
/Users/anthony/Projects/preaching/playwright.rooms.config.ts
/Users/anthony/Projects/preaching/playwright.worship.config.ts
/Users/anthony/Projects/preaching/playwright.lv-zion-admin.config.ts
/Users/anthony/Projects/preaching/playwright.lv-zion-account-transfer.config.ts
/Users/anthony/Projects/preaching/scripts/start-lv-zion-member-e2e.mjs
/Users/anthony/Projects/preaching/scripts/start-lv-zion-member-e2e.test.ts
/Users/anthony/Projects/preaching/scripts/start-lv-zion-admin-e2e.mjs
/Users/anthony/Projects/preaching/scripts/start-lv-zion-admin-e2e.test.ts
/Users/anthony/Projects/preaching/scripts/start-lv-zion-account-transfer-e2e.mjs
/Users/anthony/Projects/preaching/scripts/start-lv-zion-account-transfer-e2e.test.ts
/Users/anthony/Projects/preaching/tests/e2e/lv-zion-admin-accounts.spec.ts
/Users/anthony/Projects/preaching/tests/e2e/lv-zion-account-transfer.spec.ts
```

## Section 5A: Support-session security foundation

Setup: frontier controller xhigh, Luna implementation max, Lane: Codex, Review: controller + independent

Claude: one usage-gated call is permitted after this section for support security; no other Claude call is authorized.

Codex: gpt-5.6-sol xhigh controller, gpt-5.6-luna max implementation, fallback gpt-5.6-luna high

Antigravity: inactive and unauthorized. No Antigravity fallback runs unless Anthony records a section-boundary change in the Build log.

Agents: one bounded implementation owner, defaulting to `executor_luna` at Luna Max, owns server policy, persistence, APIs, and tests. The owner performs any read-only restriction-matrix inspection within the named allowlist. A Sol or Terra subagent may take that owner role only when explicitly assigned with its exact model and effort recorded in the capsule. Root Sol remains controller-only, reviewer-role Terra remains read-only, and no parallel writers are allowed.
Availability: before any Sol or Terra mutation or operations dispatch, root Sol records visible weekly availability. The applicable family needs at least 40 percent; below threshold or unconfirmed returns the affected Sol family to planning, architecture, coordination, and review only or the affected Terra family to read-only review and challenge only, blocks new family capsules, and stops any running family mutation capsule at its next safe boundary for Sol or Luna handoff. This is routing only, not a new approval pause.

Reviewers: controller=`gpt-5.6-sol` native review; independent=`Terra` read-only challenge and review; the permitted Claude checkpoint is additional and usage-gated

Hygiene: the same bounded `executor_luna` at Luna Max performs a read-only, reporting-only mechanical sweep before review; no separate hygiene runtime.

### Execution envelope

- Project / unit: LV Zion App, Section 5A, Support-session security foundation
- Read first: `/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md`, `/Users/anthony/Projects/preaching/src/lib/partner/service.ts`, `/Users/anthony/Projects/preaching/src/lib/partner/support.ts`
- In scope: separate support-session persistence, server context, policy, API, and audit model under `/api/partner/admin/support-sessions`; define one exact path and method allowlist; keep the administrator as actor and target member as subject; deny administrator targets; use a 15-minute absolute lifetime with no separate idle timeout; allow one active session per administrator; allow five successful actor-target creations per rolling 24 hours with a 30-minute cooldown; require a reason. Failed starts are audited and rate-limited but never consume the successful quota. Store only a hash of the support token. Explicit exit, expiry, administrator logout, administrator authority or account loss, and target suspension, deactivation, or state loss terminate the session. Check `LV_ZION_SUPPORT_MODE_ENABLED` on every request and send `Cache-Control: no-store`.
- Protected / out of scope: preserve `/Users/anthony/Projects/preaching/src/lib/partner/support.ts` and all existing support-request APIs unchanged; no administrator target, member credential issuance, password or recovery-secret access, credential changes, write actions, destructive actions, administrator-authority changes, silent impersonation, token value storage, or repurposing of support-request records. Support mode remains default-off and read-only, and no production or real-member operation is in scope.
- Acceptance: support mode returns 404 while its flag is off and every request rechecks the flag, actor authority, actor account state, target state, session state, absolute expiry, rate limits, and the exact path and method allowlist through central auth and HTTP policy. Only the approved read-only member-home, Worship member view, Rooms member view, module-access explanation, and member-visible activity routes are allowed. Administrator targets and all credentials, secrets, mutations, exports, and destructive routes are denied. Subject resolution occurs only in server support context and never replaces the authenticated actor. One active session per administrator, five successful actor-target starts per rolling 24 hours, and a 30-minute cooldown are enforced. Failed starts are permanently audited and rate-limited without consuming successful quota. The token is hash-only. Member activity is created immediately at session start, no email notification is sent by default, and audit events store both identities, reason, scope, start, use, termination, and expiry in a permanent PII-minimized append-only record. Logout, authority or account loss, target state loss, expiry, and flag disable terminate active sessions. Every response is no-store and every transaction helper uses the passed client.
- Verify: create `/Users/anthony/Projects/preaching/src/lib/partner/support-session.integration.test.ts` and `/Users/anthony/Projects/preaching/src/lib/partner/support-session-policy.test.ts`; test the default-off flag on every route, exact path and method allowlist, administrator-target denial, positive read-only routes, every denied credential, export, write, and destructive route, 15-minute boundary with no idle extension, one-active-administrator rule, five successful actor-target creations per rolling 24 hours, 30-minute cooldown, failed-start audit and non-consuming quota, hash-only token storage, logout and authority or account loss, target suspension or deactivation, immediate member activity, actor and subject audit fields, no-store headers, nested acquisition, rollback, and flag-disable termination. Include `/Users/anthony/Projects/preaching/src/lib/partner/support.ts`, `/Users/anthony/Projects/preaching/src/lib/partner/auth-policy.ts`, `/Users/anthony/Projects/preaching/src/lib/partner/http.ts`, `/Users/anthony/Projects/preaching/src/lib/partner/http.test.ts`, `/Users/anthony/Projects/preaching/src/lib/partner/security.test.ts`, `/Users/anthony/Projects/preaching/src/lib/partner/postgres-workflow.integration.test.ts`, `/Users/anthony/Projects/preaching/src/lib/partner/test-database-guard.test.ts`, and `/Users/anthony/Projects/preaching/src/lib/db/connection.ts` in the review surface. Run `npm_config_cache=/tmp/npm-cache npx vitest run src/lib/partner/support-session.integration.test.ts src/lib/partner/support-session-policy.test.ts src/lib/partner/security.test.ts src/lib/partner/http.test.ts src/lib/partner/postgres-workflow.integration.test.ts src/lib/partner/test-database-guard.test.ts`, `npm run test`, `npm_config_cache=/tmp/npm-cache npx tsc --noEmit --incremental false`, `npm run migrate:partner:check`, `npm run migrate:partner:rehearse`, `npm run build`, and `git diff --check`.
- Completion output: positive action and route matrix, audit and expiry evidence, changed files, reviews, commit and push status, limitations, and Section 5B handoff.

```allowlist
/Users/anthony/Projects/preaching/migrations/partner/046_admin_support_sessions.sql
/Users/anthony/Projects/preaching/src/lib/partner/support-session.ts
/Users/anthony/Projects/preaching/src/lib/partner/support-session-policy.ts
/Users/anthony/Projects/preaching/src/lib/partner/support-session.integration.test.ts
/Users/anthony/Projects/preaching/src/lib/partner/support-session-policy.test.ts
/Users/anthony/Projects/preaching/src/lib/partner/support.ts
/Users/anthony/Projects/preaching/src/lib/partner/auth-policy.ts
/Users/anthony/Projects/preaching/src/lib/partner/http.ts
/Users/anthony/Projects/preaching/src/lib/partner/http.test.ts
/Users/anthony/Projects/preaching/src/lib/partner/security.test.ts
/Users/anthony/Projects/preaching/src/lib/partner/postgres-workflow.integration.test.ts
/Users/anthony/Projects/preaching/src/lib/partner/test-database-guard.test.ts
/Users/anthony/Projects/preaching/src/lib/db/connection.ts
/Users/anthony/Projects/preaching/src/app/api/partner/admin/support-sessions
```

## Section 5B: Support-mode interface and member activity

Setup: frontier controller high, Luna implementation max, Lane: Codex, Review: controller + independent

Claude: no call for this section; only the usage-gated checkpoints after Sections 4B, 5A, and 9A may use Claude.

Codex: gpt-5.6-sol high controller, gpt-5.6-luna max implementation, fallback gpt-5.6-luna high

Antigravity: inactive and unauthorized. No Antigravity fallback runs unless Anthony records a section-boundary change in the Build log.

Agents: one bounded UI implementation owner, defaulting to `executor_luna` at Luna Max. The owner performs the read-only accessibility and restriction walkthrough within the named allowlist afterward. A Sol or Terra subagent may take that owner role only when explicitly assigned with its exact model and effort recorded in the capsule. Root Sol remains controller-only, reviewer-role Terra remains read-only, and no parallel writers are allowed.
Availability: before any Sol or Terra mutation or operations dispatch, root Sol records visible weekly availability. The applicable family needs at least 40 percent; below threshold or unconfirmed returns the affected Sol family to planning, architecture, coordination, and review only or the affected Terra family to read-only review and challenge only, blocks new family capsules, and stops any running family mutation capsule at its next safe boundary for Sol or Luna handoff. This is routing only, not a new approval pause.

Reviewers: controller=`gpt-5.6-sol` native review; independent=`Terra` read-only challenge and review

Hygiene: the same bounded `executor_luna` at Luna Max performs a read-only, reporting-only mechanical sweep before review; no separate hygiene runtime.

### Execution envelope

- Project / unit: LV Zion App, Section 5B, Support-mode interface and member activity
- Read first: `/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md`, `/Users/anthony/Projects/preaching/src/lib/partner/support-session-policy.ts`, `/Users/anthony/Projects/preaching/src/components/AppFrame.tsx`
- In scope: Administrator start and exit controls, unavoidable banner, target identity, exact expiration, read-only route navigation across the member home, Worship member view, and Rooms member view, plus a new member-visible activity surface; create a new `SupportModePanel.tsx` and leave the existing `SupportPanel.tsx` ticket inbox intact.
- Protected / out of scope: no support policy changes, no hidden or dismissible active banner, no credential or destructive controls, no member-auth cookie or credential creation.
- Acceptance: banner persists on every allowed screen until exit or expiry; keyboard and screen-reader users receive the same identity and expiry information; forbidden destinations remain unavailable; member activity shows administrator identity, reason, start, end, and status without secrets; the UI is unavailable while the server flag is off; any material fidelity change returns to Anthony.
- Verify: create `tests/e2e/lv-zion-support-mode.spec.ts`; run it on phone and desktop with fictional accounts; run `npm_config_cache=/tmp/npm-cache npx playwright test tests/e2e/lv-zion-support-mode.spec.ts`; run the accessibility assertions in that spec, `npm run lint`, `npm run test`, `npm_config_cache=/tmp/npm-cache npx tsc --noEmit --incremental false`, `npm run build`, and `git diff --check`.
- Completion output: interface evidence, accessibility and restriction results, changed files, reviews, commit and push status, limitations, and Section 6B handoff.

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

Setup: frontier controller high, Luna implementation max, Lane: Codex, Review: controller + independent

Claude: no call for this section; only the usage-gated checkpoints after Sections 4B, 5A, and 9A may use Claude.

Codex: gpt-5.6-sol high controller, gpt-5.6-luna max implementation, fallback gpt-5.6-luna high

Antigravity: inactive and unauthorized. No Antigravity fallback runs unless Anthony records a section-boundary change in the Build log.

Agents: one bounded implementation owner, defaulting to `executor_luna` at Luna Max, owns UI and operational integration after Section 6B is complete. A Sol or Terra subagent may take that owner role only when explicitly assigned with its exact model and effort recorded in the capsule. Root Sol remains controller-only, reviewer-role Terra remains read-only, and no parallel UI or documentation writer runs in this section.
Availability: before any Sol or Terra mutation or operations dispatch, root Sol records visible weekly availability. The applicable family needs at least 40 percent; below threshold or unconfirmed returns the affected Sol family to planning, architecture, coordination, and review only or the affected Terra family to read-only review and challenge only, blocks new family capsules, and stops any running family mutation capsule at its next safe boundary for Sol or Luna handoff. This is routing only, not a new approval pause.

Reviewers: controller=`gpt-5.6-sol` native review; independent=`Terra` read-only challenge and review

Hygiene: the same bounded `executor_luna` at Luna Max performs a read-only, reporting-only mechanical sweep before review; no separate hygiene runtime.

### Execution envelope

- Project / unit: LV Zion App, Section 6A, Platform operations interface and data clarity
- Read first: `/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md`, `/Users/anthony/Projects/preaching/docs/HANDOFF.md`, `/Users/anthony/Projects/preaching/src/components/partner/manage/ManagementApp.tsx`
- Execution order: Section 6B runs immediately after Section 5B and completes its privacy-safe Firebase authority inventory before this section starts. This document keeps the numeric labels 6A and 6B, but the required implementation order is 6B, then 6A. Browser testing in this section is blocked until the shared non-production Playwright guard in Section 9A has been pulled forward and passes.
- In scope: Administrator areas for Apps, Accounts, Access and roles, Worship Duty, Study Rooms, Support, Audit, and System status; reuse existing Worship and Rooms server capabilities; show source, last update, freshness, unresolved mappings, counts, Sheet-overridden-by-Firebase correction counts, and actionable errors; explain at placeholder-module creation time that activation is disabled until a matching code registry entry ships.
- In scope, accepted Rooms findings: correct the Rooms initial-load failure, TV no-cache false-open behavior, response and hydration races, date and off-grid closure handling, and policy drift; retain public Rooms redaction exactly as it is; complete future grant checks here only if Section 4A has not already completed them, without opening Preaching.
- In scope, accepted platform and legacy findings: enforce the private-pilot `VERCEL_ENV` guard in addition to host checks, and hard-404 every legacy Preaching API wrapper while the Preaching catalog flag is off. This records a safety closure only. It does not open, migrate, or otherwise implement Preaching functionality.
- Protected / out of scope: no duplicate scheduling logic, no Preaching route or feature-flag opening, no change to the Study Rooms Firebase retirement plan, no public Rooms redaction change, no raw member-name inventory in docs, no production or real-member data, and no unrelated partner API behavior.
- Acceptance: each area is reachable and permission-correct; system status explains data clearly; operational components reuse existing services; placeholder activate controls are disabled with an explanation; Firebase-only corrections override conflicting Sheet values during transition and the status area surfaces those override counts; Rooms initial, TV, hydration, date, off-grid, and policy cases fail closed and preserve public redaction; private-pilot production environment checks fail closed; every legacy Preaching API wrapper returns a hard 404 while its catalog flag is off; Preaching remains Coming soon; any material fidelity change returns to Anthony.
- Verify: create `/Users/anthony/Projects/preaching/tests/e2e/lv-zion-admin-operations.spec.ts` and `/Users/anthony/Projects/preaching/src/components/partner/manage/SystemStatusPanel.test.tsx`; run `npm_config_cache=/tmp/npm-cache npx vitest run src/components/partner/manage/SystemStatusPanel.test.tsx src/components/worship/MemberWorshipDutyApp.test.ts src/components/rooms/RoomsSchedulerApp.test.tsx src/lib/rooms/access.integration.test.ts src/lib/rooms/day-of.integration.test.ts src/lib/rooms/overrides.integration.test.ts src/lib/rooms/policy.test.ts src/lib/rooms/routes.flag-off.test.ts src/lib/rooms/kill-switch.test.ts src/lib/rooms/service.integration.test.ts src/lib/partner/private-pilot.test.ts src/proxy.test.ts`; run `npm_config_cache=/tmp/npm-cache npx playwright test tests/e2e/lv-zion-admin-operations.spec.ts` with phone, desktop, and axe assertions only after the Section 9A guard passes; run `npm run design:lv-zion:verify`, `npm run lint`, `npm run test`, `npm_config_cache=/tmp/npm-cache npx tsc --noEmit --incremental false`, `npm run build`, and `git diff --check`. Verify the hard 404 with `/Users/anthony/Projects/preaching/tests/e2e/legacy-security.spec.ts`, `/Users/anthony/Projects/preaching/tests/e2e/partner-production-ui.spec.ts`, `/Users/anthony/Projects/preaching/src/lib/partner/companion-policy.test.ts`, and the private-pilot and proxy tests listed below. Record that production remains unchanged.
- Completion output: operations map, Rooms and legacy-closure evidence, changed files, reviews, commit and push status, limitations, and Section 7 handoff.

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
/Users/anthony/Projects/preaching/src/app/rooms/page.tsx
/Users/anthony/Projects/preaching/src/app/rooms/tv/page.tsx
/Users/anthony/Projects/preaching/src/app/api/rooms/public-snapshot/route.ts
/Users/anthony/Projects/preaching/src/app/api/rooms/snapshot/route.ts
/Users/anthony/Projects/preaching/src/app/api/rooms/tv/route.ts
/Users/anthony/Projects/preaching/src/app/api/rooms/day-of/route.ts
/Users/anthony/Projects/preaching/src/app/api/rooms/check-ins/route.ts
/Users/anthony/Projects/preaching/src/app/api/rooms/reservations
/Users/anthony/Projects/preaching/src/app/api/rooms/access-requests
/Users/anthony/Projects/preaching/src/app/api/rooms/overrides
/Users/anthony/Projects/preaching/src/app/api/rooms/override-offers
/Users/anthony/Projects/preaching/src/app/api/rooms/override-suspensions
/Users/anthony/Projects/preaching/src/components/rooms/RoomsApp.tsx
/Users/anthony/Projects/preaching/src/components/rooms/RoomsTv.tsx
/Users/anthony/Projects/preaching/src/components/rooms/rooms-app.module.css
/Users/anthony/Projects/preaching/src/components/rooms/rooms-tv.module.css
/Users/anthony/Projects/preaching/src/lib/rooms/access.ts
/Users/anthony/Projects/preaching/src/lib/rooms/authorization.ts
/Users/anthony/Projects/preaching/src/lib/rooms/day-of.ts
/Users/anthony/Projects/preaching/src/lib/rooms/day-of.integration.test.ts
/Users/anthony/Projects/preaching/src/lib/rooms/flags.ts
/Users/anthony/Projects/preaching/src/lib/rooms/http.ts
/Users/anthony/Projects/preaching/src/lib/rooms/internals.ts
/Users/anthony/Projects/preaching/src/lib/rooms/kill-switch.test.ts
/Users/anthony/Projects/preaching/src/lib/rooms/check-ins-route.test.ts
/Users/anthony/Projects/preaching/src/lib/rooms/migration.test.ts
/Users/anthony/Projects/preaching/src/lib/rooms/overrides.integration.test.ts
/Users/anthony/Projects/preaching/src/lib/rooms/policy.test.ts
/Users/anthony/Projects/preaching/src/lib/rooms/policy.ts
/Users/anthony/Projects/preaching/src/lib/rooms/routes.flag-off.test.ts
/Users/anthony/Projects/preaching/src/lib/rooms/schema-cache.test.ts
/Users/anthony/Projects/preaching/src/lib/rooms/service.integration.test.ts
/Users/anthony/Projects/preaching/src/lib/rooms/service.ts
/Users/anthony/Projects/preaching/src/lib/rooms/types.ts
/Users/anthony/Projects/preaching/src/lib/rooms/notifications.ts
/Users/anthony/Projects/preaching/src/proxy.ts
/Users/anthony/Projects/preaching/src/proxy.test.ts
/Users/anthony/Projects/preaching/src/lib/partner/private-pilot.ts
/Users/anthony/Projects/preaching/src/lib/partner/private-pilot-fixtures.ts
/Users/anthony/Projects/preaching/src/lib/partner/private-pilot.test.ts
/Users/anthony/Projects/preaching/src/lib/partner/companion-access.ts
/Users/anthony/Projects/preaching/src/lib/partner/companion-policy.test.ts
/Users/anthony/Projects/preaching/src/lib/partner/member-preaching-service.ts
/Users/anthony/Projects/preaching/src/lib/partner/ministry-service.ts
/Users/anthony/Projects/preaching/src/lib/partner/ministry.integration.test.ts
/Users/anthony/Projects/preaching/src/lib/partner/navigation.ts
/Users/anthony/Projects/preaching/src/lib/partner/http.ts
/Users/anthony/Projects/preaching/src/app/api/partner/assignments
/Users/anthony/Projects/preaching/src/app/api/partner/availability
/Users/anthony/Projects/preaching/src/app/api/partner/calendar-export
/Users/anthony/Projects/preaching/src/app/api/partner/calendar-feed
/Users/anthony/Projects/preaching/src/app/api/partner/calendar
/Users/anthony/Projects/preaching/src/app/api/partner/contacts
/Users/anthony/Projects/preaching/src/app/api/partner/group-join-links
/Users/anthony/Projects/preaching/src/app/api/partner/join-applications
/Users/anthony/Projects/preaching/src/app/api/partner/leaders
/Users/anthony/Projects/preaching/src/app/api/partner/locations
/Users/anthony/Projects/preaching/src/app/api/partner/ministry
/Users/anthony/Projects/preaching/src/app/api/partner/planning-weeks
/Users/anthony/Projects/preaching/src/app/api/partner/preaching-profile
/Users/anthony/Projects/preaching/src/app/api/partner/reminders
/Users/anthony/Projects/preaching/src/app/api/partner/self-assignments
/Users/anthony/Projects/preaching/src/app/api/partner/suggestions
/Users/anthony/Projects/preaching/src/app/api/partner/twilio
/Users/anthony/Projects/preaching/src/app/api/partner/organization
/Users/anthony/Projects/preaching/src/app/api/partner/support
/Users/anthony/Projects/preaching/tests/e2e/lv-zion-admin-operations.spec.ts
/Users/anthony/Projects/preaching/tests/e2e/legacy-security.spec.ts
/Users/anthony/Projects/preaching/tests/e2e/partner-production-ui.spec.ts
/Users/anthony/Projects/preaching/tests/e2e/partner-companion.spec.ts
```

## Section 6B: Firebase collection inventory and operational documentation

Setup: frontier controller xhigh, Luna implementation max, Lane: Codex, Review: controller + independent

Claude: no call for this section; only the usage-gated checkpoints after Sections 4B, 5A, and 9A may use Claude.

Codex: gpt-5.6-sol xhigh controller, gpt-5.6-luna max implementation, fallback gpt-5.6-luna high

Antigravity: inactive and unauthorized. No Antigravity fallback runs unless Anthony records a section-boundary change in the Build log.

Agents: one bounded documentation implementation owner, defaulting to `executor_luna` at Luna Max, performs the metadata-only inventory and writes only the three documentation paths below under Sol oversight. A Sol or Terra subagent may take that owner role only when explicitly assigned with its exact model and effort recorded in the capsule. Root Sol remains controller-only, reviewer-role Terra remains read-only, and no parallel writers or source, Firebase, credential, or production edits are allowed.
Availability: before any Sol or Terra mutation or operations dispatch, root Sol records visible weekly availability. The applicable family needs at least 40 percent; below threshold or unconfirmed returns the affected Sol family to planning, architecture, coordination, and review only or the affected Terra family to read-only review and challenge only, blocks new family capsules, and stops any running family mutation capsule at its next safe boundary for Sol or Luna handoff. This is routing only, not a new approval pause.

Reviewers: controller=`gpt-5.6-sol` native review; independent=`Terra` read-only challenge and review, no substitute

Hygiene: the same bounded `executor_luna` at Luna Max performs a read-only, reporting-only mechanical sweep before review; no separate hygiene runtime.

### Execution envelope

- Project / unit: LV Zion App, Section 6B, Firebase collection inventory and operational documentation
- Execution order: this is the first implementation unit after Section 5B. It must finish before Section 6A UI or browser testing begins. The bounded Luna Max executor performs the read-only research inventory and writes only the privacy-safe result under Sol oversight; Sol reviews and records decisions only.
- Read first: `/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md`, `/Users/anthony/Projects/worship-duty-app/docs/HANDOFF.md`, `/Users/anthony/Projects/worship-duty-app/docs/PLAYBOOK.md`, `/Users/anthony/Projects/worship-duty-app/functions/index.js`, `/Users/anthony/Projects/worship-duty-app/functions/sheet-lib.js`, `/Users/anthony/Projects/worship-duty-app/functions/public-schedule.js`, `/Users/anthony/Projects/worship-duty-app/functions/ics-lib.js`, `/Users/anthony/Projects/worship-duty-app/firebase.json`, `/Users/anthony/Projects/worship-duty-app/firestore.rules`, `/Users/anthony/Projects/worship-duty-app/README.md`
- In scope: execute the privacy-safe Firebase authority inventory before Section 6A. Current authorization permits live metadata counts, hashes, and schema names only. Inventory every Firebase Worship collection and classify it exactly once as synchronized, already migrated, Vercel-only equivalent, legacy-only, excluded secret or credential data, or intentionally retained; record the source authority, bridge-allowed fields, cutover treatment, rollback treatment, manual-correction precedence, and external Sheet conflict rule. Use schema names, labels, counts, and hashes only, with no document contents or member names in docs.
- In scope, accepted transfer constraints: credentials, sessions, tokens, push secrets, export secrets, and other secrets never cross the bridge; historical actors, recipients, audits, events, and evidence never rewrite; Firebase-only corrections remain explicit and win over conflicting Sheet values only where the authority matrix allows; the inventory must identify data that needs manual review rather than silently mapping it.
- Protected / out of scope: no document read that prints document contents or member names; no code, config, secret, Firebase, or production change; no Study Rooms retirement change; no source or destination credential movement; no names or secret values in docs, logs, fixtures, screenshots, or review payloads.
- Acceptance: every documented collection has exactly one classification and one authority owner; the inventory agrees with the Section 4B matrix and names every excluded credential or token class; manual Firebase corrections and their Sheet conflict rule are documented; rollback preserves Firebase evidence and never rewrites historical actors; HANDOFF and USER-MANUAL explain current transition behavior in plain language; the ledger is sufficient for Section 7 staging and Sections 9A and 10 parity checks without exposing private values.
- Verify: compare the inventory to `/Users/anthony/Projects/worship-duty-app/functions/index.js`, `/Users/anthony/Projects/worship-duty-app/functions/sheet-lib.js`, `/Users/anthony/Projects/worship-duty-app/functions/public-schedule.js`, `/Users/anthony/Projects/worship-duty-app/functions/ics-lib.js`, `/Users/anthony/Projects/worship-duty-app/firebase.json`, `/Users/anthony/Projects/worship-duty-app/firestore.rules`, and existing docs read-only; record only aggregate counts, hashes, and schema names; confirm no member names, credentials, tokens, raw documents, private values, or secret values appear; run link checks, a privacy scan, and `git diff --check`. Do not start Section 6A browser tests until this review and the Section 9A test-database guard are recorded as passed.
- Completion output: privacy-safe collection counts by classification, authority and cutover ledger, changed docs, verification evidence, reviews, commit and push status, limitations, and Section 6A handoff.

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

Setup: frontier controller xhigh, Luna implementation max, Lane: Codex, Review: controller + independent

Claude: no call for this section; only the usage-gated checkpoints after Sections 4B, 5A, and 9A may use Claude.

Codex: gpt-5.6-sol xhigh controller, gpt-5.6-luna max implementation, fallback gpt-5.6-luna high

Antigravity: inactive and unauthorized. No Antigravity fallback runs unless Anthony records a section-boundary change in the Build log.

Agents: one bounded implementation owner, defaulting to `executor_luna` at Luna Max, owns the ingestion, ledger, mapping, and reconciliation contract. The owner performs any read-only Worship source-contract inspection within the named allowlist. A Sol or Terra subagent may take that owner role only when explicitly assigned with its exact model and effort recorded in the capsule. Root Sol remains controller-only, reviewer-role Terra remains read-only, and no parallel writers are allowed because ingestion, ledger, mapping, and reconciliation share transactions.
Availability: before any Sol or Terra mutation or operations dispatch, root Sol records visible weekly availability. The applicable family needs at least 40 percent; below threshold or unconfirmed returns the affected Sol family to planning, architecture, coordination, and review only or the affected Terra family to read-only review and challenge only, blocks new family capsules, and stops any running family mutation capsule at its next safe boundary for Sol or Luna handoff. This is routing only, not a new approval pause.

Reviewers: controller=`gpt-5.6-sol` native review; independent=`Terra` read-only challenge and review

Hygiene: the same bounded `executor_luna` at Luna Max performs a read-only, reporting-only mechanical sweep before review; no separate hygiene runtime.

### Execution envelope

- Project / unit: LV Zion App, Section 7, Vercel Firebase ingestion and reconciliation
- Read first: `/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md`, `/Users/anthony/Projects/preaching/src/lib/firebase-public-schedules.ts`, `/Users/anthony/Projects/preaching/vercel.json`
- In scope: authenticated, idempotent bounded HMAC raw-body ingestion endpoint and durable run ledger; event and ordered multipart full-snapshot modes; staging and cleanup of partial snapshots; globally monotonic source sequence, source revision, service IDs, approved schedule fields, assignment names, timestamps, part and payload hashes; explicit roster mappings; unresolved-name queue; last-good data, last success, attempt status, managed-key rotation, and bounded retries. Section 7 accepts scheduled full snapshots, while Section 8 owns the Firebase sender that sends them. No `vercel.json` change is required.
- Protected / out of scope: unknown names never create accounts or cross departments; Firebase authentication tokens, push tokens, passcode hashes, credentials, export secrets, and unrelated collections are rejected or excluded; failed sync never replaces the last verified schedule; Section 8 is sender-only in `/Users/anthony/Projects/worship-duty-app` and must never modify or redeploy `onScheduleWrite`.
- Acceptance: HMAC authenticates the exact raw body with a managed key; five-minute timestamp, key ID, 1 MiB body, 50-service part, 40-assignment, 2,000-service snapshot, and 128-character limits are enforced before staging; source sequence must be strictly greater than the last adopted sequence, including for a validly signed in-window request; stale, replayed, malformed, oversized, partial, expired, and conflicting payloads fail predictably; exact valid repeats are idempotent; explicit same-department mapping is required; complete multipart snapshots repair missed events; missing, duplicate-conflicting, or expired partial data is cleaned without changing last-good data; retries are bounded and do not duplicate adoption; no partial snapshot changes live data; the internal route returns 401 for unauthenticated and ordinary-member session requests, sets `Cache-Control: no-store`, and is absent from public navigation and indexing; status, audit, and logs contain counts, hashes, key IDs, source IDs, and timing only, never member names; the last verified Vercel schedule remains active after any failed run; transaction helpers never acquire a nested connection.
- Verify: create `/Users/anthony/Projects/preaching/src/lib/worship/firebase-sync.integration.test.ts`; run HMAC, raw-body, rotation overlap, timestamp, signed stale sequence, replay, event, ordered multipart full snapshot, missing part, conflicting part, expiry and cleanup, limits, mapping, conflict, retry, nested acquisition, rollback, no-store, member-session 401, and preserve-last-good cases with `npm_config_cache=/tmp/npm-cache npx vitest run src/lib/worship/firebase-sync.integration.test.ts src/lib/worship/service.test.ts src/lib/partner/test-database-guard.test.ts`; inspect `/Users/anthony/Projects/preaching/src/lib/db/connection.ts`, `/Users/anthony/Projects/preaching/src/lib/worship/db.ts`, `/Users/anthony/Projects/preaching/src/lib/worship/types.ts`, and `/Users/anthony/Projects/preaching/src/lib/worship/service.ts` for transaction ownership; run `npm run migrate:partner:check`, `npm run migrate:partner:rehearse`, `npm run test`, `npm_config_cache=/tmp/npm-cache npx tsc --noEmit --incremental false`, `npm run build`, and `git diff --check`. Verify that the existing `/Users/anthony/Projects/worship-duty-app/functions/index.js` `onScheduleWrite` export is unchanged by Section 8 and that no sender failure alters it.
- Completion output: API contract, ledger and mapping evidence, changed files, reviews, commit and push status, limitations, and Section 8 handoff.

```allowlist
/Users/anthony/Projects/preaching/migrations/partner/047_worship_firebase_sync.sql
/Users/anthony/Projects/preaching/src/lib/worship/firebase-sync.ts
/Users/anthony/Projects/preaching/src/lib/worship/firebase-sync.integration.test.ts
/Users/anthony/Projects/preaching/src/lib/worship/db.ts
/Users/anthony/Projects/preaching/src/lib/worship/types.ts
/Users/anthony/Projects/preaching/src/lib/worship/service.ts
/Users/anthony/Projects/preaching/src/lib/worship/service.test.ts
/Users/anthony/Projects/preaching/src/lib/db/connection.ts
/Users/anthony/Projects/preaching/src/lib/partner/test-database-guard.ts
/Users/anthony/Projects/preaching/src/lib/partner/test-database-guard.test.ts
/Users/anthony/Projects/preaching/src/app/api/internal/worship-firebase-sync
/Users/anthony/Projects/preaching/src/components/worship/WorshipAdminPanel.tsx
/Users/anthony/Projects/preaching/scripts/migrate-partner.mjs
/Users/anthony/Projects/preaching/scripts/check-partner-migrations.mjs
/Users/anthony/Projects/preaching/package.json
/Users/anthony/Projects/preaching/vitest.config.ts
```

## Section 8: Firebase sender and transition safeguards

Setup: frontier controller xhigh, Luna implementation max, Lane: Codex, Review: controller + independent

Claude: no call for this section; only the usage-gated checkpoints after Sections 4B, 5A, and 9A may use Claude.

Codex: gpt-5.6-sol xhigh controller, gpt-5.6-luna max implementation, fallback gpt-5.6-luna high

Antigravity: inactive and unauthorized. No Antigravity fallback runs unless Anthony records a section-boundary change in the Build log.

Agents: one bounded implementation owner, defaulting to `executor_luna` at Luna Max in `/Users/anthony/Projects/worship-duty-app`. The owner performs read-only payload-minimization and retry checks within the named allowlist. A Sol or Terra subagent may take that owner role only when explicitly assigned with its exact model and effort recorded in the capsule. Root Sol remains controller-only, reviewer-role Terra remains read-only, no parallel writers are allowed, and no writer may touch the Vercel repository in this section.
Availability: before any Sol or Terra mutation or operations dispatch, root Sol records visible weekly availability. The applicable family needs at least 40 percent; below threshold or unconfirmed returns the affected Sol family to planning, architecture, coordination, and review only or the affected Terra family to read-only review and challenge only, blocks new family capsules, and stops any running family mutation capsule at its next safe boundary for Sol or Luna handoff. This is routing only, not a new approval pause.

Reviewers: controller=`gpt-5.6-sol` native review; independent=`Terra` read-only challenge and review

Hygiene: the same bounded `executor_luna` at Luna Max performs a read-only, reporting-only mechanical sweep before review; no separate hygiene runtime.

### Execution envelope

- Project / unit: LV Zion App, Section 8, Firebase sender and transition safeguards
- Read first: `/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md`, `/Users/anthony/Projects/worship-duty-app/docs/HANDOFF.md`, `/Users/anthony/Projects/worship-duty-app/functions/index.js`
- In scope: add new exported functions `onVercelScheduleWrite` and `worshipVercelReconcile` without modifying or redeploying the existing `onScheduleWrite`; maintain a global source sequence transactionally; send bounded event projections and ordered multipart full snapshots; retry, deduplication, timeout, failure logging, managed secret and key-ID references, 24-hour rotation overlap, source-freeze observance, and privacy-safe parity counts and hashes. This section is sender-only and does not implement the Vercel receiver.
- Protected / out of scope: no Firebase user-experience change, redirect, hosting shutdown, auth token, push token, passcode hash, credential, or unrelated collection transfer; no secret in either repository or logs; no edit or redeploy of `onScheduleWrite`; no Vercel source, migration, configuration, or production mutation; every writer and queue must continue to observe the Section 4B source freeze during transfer or cutover.
- Acceptance: sender emits only the authority-matrix schedule fields; event and periodic paths share one canonical projection, monotonic sequence, chunking algorithm, and hashes; retries are limited to three attempts with exponential delay and a 10-second request timeout; duplicate revisions do not create duplicate Vercel runs; Vercel failures never fail the existing notification trigger or Firebase editing; logs and failure receipts contain revision, sequence, counts, hashes, key ID, timing, and status only, never member names; existing push, reminder, `onScheduleWrite`, ICS, scheduled Sheet sync, public schedule, and song behavior remain unchanged; the sender observes an active source freeze and cannot write through it; completion output records exact exported function names and narrow deploy command.
- Verify: from `/Users/anthony/Projects/worship-duty-app/functions`, run `npm test` and the new `node --test test/worship-sync.test.js`; run the local mocked-endpoint test for success, timeout, retry exhaustion, duplicate revision, full snapshot, source freeze, and prohibited-field rejection; inspect the fixture and captured logs for prohibited fields; compare the pre-section and post-section `onScheduleWrite` export and deployment allowlist; run `git diff --check` in `/Users/anthony/Projects/worship-duty-app`.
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

Setup: frontier controller xhigh, Luna implementation max, Lane: Codex, Review: controller + independent

Claude: no call for this section; only the usage-gated checkpoints after Sections 4B, 5A, and 9A may use Claude.

Codex: gpt-5.6-sol xhigh controller, gpt-5.6-luna max implementation, fallback gpt-5.6-luna high

Antigravity: inactive and unauthorized. No Antigravity fallback runs unless Anthony records a section-boundary change in the Build log.

Agents: one bounded implementation owner, defaulting to `executor_luna` at Luna Max in the Vercel repository. The owner performs any read-only Worship-authoring inventory within the named allowlist. A Sol or Terra subagent may take that owner role only when explicitly assigned with its exact model and effort recorded in the capsule. Root Sol remains controller-only, reviewer-role Terra remains read-only, and no parallel writers are allowed because service mutation, assignments, publication, source authority, and audit share one transaction contract.
Availability: before any Sol or Terra mutation or operations dispatch, root Sol records visible weekly availability. The applicable family needs at least 40 percent; below threshold or unconfirmed returns the affected Sol family to planning, architecture, coordination, and review only or the affected Terra family to read-only review and challenge only, blocks new family capsules, and stops any running family mutation capsule at its next safe boundary for Sol or Luna handoff. This is routing only, not a new approval pause.

Reviewers: controller=`gpt-5.6-sol` native review; independent=`Terra` read-only challenge and review

Hygiene: the same bounded `executor_luna` at Luna Max performs a read-only, reporting-only mechanical sweep before review; no separate hygiene runtime.

### Execution envelope

- Project / unit: LV Zion App, Section 8B, Complete Vercel Worship authoring and cutover controls
- Read first: `/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md`, `/Users/anthony/Projects/preaching/src/lib/worship/service.ts`, `/Users/anthony/Projects/preaching/src/components/worship/WorshipAdminPanel.tsx`
- In scope: inventory and complete Vercel authoring for regular and extra services, service date and time, service and worship labels, choir song line, Media, Parking, Offering, assignment drafts, publish, cancellation, rollback, history, validation, audit, and source-authority status; reuse existing generation and assignment services; add missing service-management routes; keep imported Firebase rows read-only while Firebase is authoritative; add an atomic authority transition that can move from `firebase` to `vercel` only after a verified final snapshot; add a default-off `LV_ZION_WORSHIP_AUTHORING_ENABLED` feature flag.
- In scope, accepted offline and UX findings: scope Worship local-storage data and drafts to the signed-in account, clear them on logout and account switch, show a truthful offline state, preserve dialog and menu focus, remove the bundle and read waterfall, report the correct authoring success state, and make the Firebase-to-Vercel authority transition visible and recoverable. Offline drafts must never become another account's data or imply that a write succeeded.
- Protected / out of scope: no cutover, Firebase write freeze, Sheet shutdown, redirect, production flag enablement, or production mutation; no duplicate scheduling engine when an existing server capability can be reused; no credential, session, or push-token storage in offline state; no global member-home navigation redesign.
- Acceptance: the fictional Administrator journey can create, edit, cancel, publish, and roll back every schedule field listed in the authority matrix; published assignment and song history remain auditable; bridge-owned rows reject Vercel mutation before cutover; local storage and drafts are account-scoped, cleared on logout and account switch, and never contain prohibited secrets; offline, loading, error, and saved-but-refresh-failed states are truthful; dialogs and menus restore focus and are inert while closed; bundle and read waterfalls meet the performance budget; success is shown only after the durable server result; authoring and authority transition receipts identify source, revision, and freshness; the authority transition is transactional, reasoned, audited, reversible before any subsequent Vercel-authored write, and rejects transition unless final-sync parity evidence is current; after transition, the ingestion endpoint records and rejects schedule adoption rather than overwriting Vercel-authored data; the Google Sheet becomes a read-only historical source after cutover and its scheduled synchronization has no ongoing upstream authority; when the feature flag is off, every new authoring route fails closed and the UI explains that Firebase remains authoritative.
- Verify: add focused service-authoring, authority-transition, nested-connection, permission, audit, flag-off, imported-row, publish, cancellation, rollback, post-transition-ingestion, offline-storage, logout-clearing, account-switch, focus, bundle, waterfall, and truthful-success tests; run them with the global non-production guard and one worker; run `/Users/anthony/Projects/preaching/tests/private-pilot-pwa-service.test.ts`, `/Users/anthony/Projects/preaching/src/lib/worship/preview-storage.test.ts`, `/Users/anthony/Projects/preaching/src/lib/partner/client-http.test.ts`, `/Users/anthony/Projects/preaching/src/app/api/partner/auth/logout/route.ts` coverage, and the Worship E2E journey; run `npm run performance:verify`, `npm run test`, `npm_config_cache=/tmp/npm-cache npx tsc --noEmit --incremental false`, `npm run build`, the fictional Worship Administrator Playwright journey with one worker, and `git diff --check`. Inspect the PWA and shared configs before every browser run.
- Completion output: exact existing capabilities reused, new authoring routes, feature-flag behavior, authority-transition contract, changed files, reviews, commit and push status, limitations, and Section 9A handoff.

```allowlist
/Users/anthony/Projects/preaching/migrations/partner/048_worship_authority.sql
/Users/anthony/Projects/preaching/src/lib/worship/service.ts
/Users/anthony/Projects/preaching/src/lib/worship/service.test.ts
/Users/anthony/Projects/preaching/src/lib/worship/firebase-sync.ts
/Users/anthony/Projects/preaching/src/lib/worship/firebase-sync.integration.test.ts
/Users/anthony/Projects/preaching/src/lib/worship/db.ts
/Users/anthony/Projects/preaching/src/lib/worship/types.ts
/Users/anthony/Projects/preaching/src/lib/worship/preview-storage.ts
/Users/anthony/Projects/preaching/src/lib/worship/preview-storage.test.ts
/Users/anthony/Projects/preaching/src/lib/worship/preview-fixture.ts
/Users/anthony/Projects/preaching/src/components/worship/WorshipOfflineDuties.tsx
/Users/anthony/Projects/preaching/src/components/rooms/preview-fixture.ts
/Users/anthony/Projects/preaching/src/components/AppFrame.tsx
/Users/anthony/Projects/preaching/src/components/partner/AppShell.tsx
/Users/anthony/Projects/preaching/src/lib/partner/client-http.ts
/Users/anthony/Projects/preaching/src/lib/partner/client-http.test.ts
/Users/anthony/Projects/preaching/src/lib/partner/auth-policy.ts
/Users/anthony/Projects/preaching/src/app/api/partner/auth/logout/route.ts
/Users/anthony/Projects/preaching/src/app/offline/page.tsx
/Users/anthony/Projects/preaching/src/app/api/worship/services/manage
/Users/anthony/Projects/preaching/src/app/api/worship/services/[serviceId]/manage
/Users/anthony/Projects/preaching/src/app/api/worship/services/[serviceId]/cancel
/Users/anthony/Projects/preaching/src/app/api/worship/assignments/draft
/Users/anthony/Projects/preaching/src/components/worship/WorshipAdminPanel.tsx
/Users/anthony/Projects/preaching/tests/lv-zion-worship-authoring.spec.ts
/Users/anthony/Projects/preaching/tests/private-pilot-pwa-service.test.ts
/Users/anthony/Projects/preaching/tests/private-pilot-e2e/private-pilot.spec.ts
/Users/anthony/Projects/preaching/tests/e2e/lv-zion-member-home.spec.ts
/Users/anthony/Projects/preaching/tests/e2e/worship-timeline.spec.ts
/Users/anthony/Projects/preaching/tests/e2e/partner-timeouts.spec.ts
/Users/anthony/Projects/preaching/scripts/performance-quality.mjs
/Users/anthony/Projects/preaching/performance-quality.config.mjs
/Users/anthony/Projects/preaching/playwright.config.ts
/Users/anthony/Projects/preaching/playwright.worship.config.ts
/Users/anthony/Projects/preaching/playwright.private-pilot.config.ts
/Users/anthony/Projects/preaching/vitest.config.ts
/Users/anthony/Projects/preaching/src/test/vitest-database-guard.ts
/Users/anthony/Projects/preaching/package.json
```

## Section 9A: Full release readiness with no production mutation

Setup: frontier controller xhigh, Luna implementation max for verification and bounded fixes, Lane: Codex, Review: controller + independent

Claude: one usage-gated call is permitted after this section for cumulative readiness; no other Claude call is authorized.

Codex: gpt-5.6-sol xhigh controller, gpt-5.6-luna max bounded fixes, fallback gpt-5.6-luna high

Antigravity: inactive and unauthorized. No Antigravity fallback runs unless Anthony records a section-boundary change in the Build log.

Agents: one bounded readiness implementation owner, defaulting to `executor_luna` at Luna Max, performs the release-readiness verification, any explicitly allowlisted scoped fixes, and the named documentation updates under Sol oversight. The same owner performs the read-only evidence inspection. A Sol or Terra subagent may take that owner role only when explicitly assigned with its exact model and effort recorded in the capsule. Root Sol remains controller-only, reviewer-role Terra remains read-only, and no parallel writers are allowed.
Availability: before any Sol or Terra mutation or operations dispatch, root Sol records visible weekly availability. The applicable family needs at least 40 percent; below threshold or unconfirmed returns the affected Sol family to planning, architecture, coordination, and review only or the affected Terra family to read-only review and challenge only, blocks new family capsules, and stops any running family mutation capsule at its next safe boundary for Sol or Luna handoff. This is routing only, not a new approval pause.

Reviewers: controller=`gpt-5.6-sol` native cumulative review; independent=`Terra` read-only cumulative challenge and review; the permitted Claude checkpoint is additional and usage-gated

Hygiene: the same bounded `executor_luna` at Luna Max performs a read-only, reporting-only mechanical sweep before review; no separate hygiene runtime.

### Execution envelope

- Project / unit: LV Zion App, Section 9A, Full release readiness with no production mutation
- Read first: `/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md`, `/Users/anthony/Projects/preaching/docs/HANDOFF.md`, `/Users/anthony/Projects/preaching/AGENTS.md`
- In scope: migration inventory and rehearsal, unit and integration tests, lint, TypeScript, production build, Playwright, accessibility, LV Zion fidelity, performance, restore rehearsal, cumulative security and privacy review, fictional phone and desktop journeys, Firebase sender tests, and a final-candidate manifest for both repositories.
- In scope, accepted verification findings: pull the shared E2E production-database guard forward before any Section 4C browser test; reject inherited `DATABASE_URL`, persistent SQLite, production aliases and markers, non-temporary databases, production `VERCEL_ENV`, and multiple workers; use synthetic-only default roster and account fixtures; verify the migration manifest, checksum and rehearsal path; invoke the correct backup rehearsal; run the exact final-candidate manifest and privacy scan; cover PWA account switching, logout clearing, offline state, local drafts, focus restoration, bundle and read-waterfall budgets, and every deferred finding from Sections 4A through 8B.
- Protected / out of scope: no production migration, environment change, secret creation, merge to `main`, Vercel deploy, Firebase deploy, live reconciliation, hosting redirect, or production walkthrough.
- Acceptance: all acceptance scenarios below pass against local or protected fictional fixtures; every migration is additive and rehearsed in manifest order; the shared guard passes before any unsafe full E2E run and before Section 4C browser tests; no test can inherit `DATABASE_URL`, a persistent SQLite path, a production alias or marker, a production `VERCEL_ENV`, a non-temporary database, or more than one worker; default roster fixtures contain synthetic values only; backup restore self-test passes through the package's `backup:rehearse-restore` script with its required `--self-test` argument; PWA account switching, logout clearing, offline and draft behavior, focus restoration, bundle and read-waterfall budgets, and deferred findings pass; support mode, account transfer, and Vercel Worship authoring remain default-off; after all documentation changes, the Luna Max executor freezes a final-candidate manifest containing every commit SHA, migration filename and checksum, deployable function name, feature-flag state, and changed-file hash for both repositories, plus a privacy scan result; Sol and Terra evaluate exactly that manifest, with the permitted Claude checkpoint only after this section; the final branch tree and commit SHAs must still match it after review; the only valid completion state is `READY_NOT_RELEASED` until the written Section 9B gates pass under the current owner authorization.
- Verify: from `/Users/anthony/Projects/preaching`, first run the shared guard tests at `/Users/anthony/Projects/preaching/src/lib/partner/test-database-guard.test.ts`, `/Users/anthony/Projects/preaching/src/lib/partner/test-database-guard.ts`, `/Users/anthony/Projects/preaching/src/test/vitest-database-guard.ts`, and `/Users/anthony/Projects/preaching/scripts/start-lv-zion-member-e2e.test.ts`; inspect every Playwright config and launcher in the allowlist for `DATABASE_URL`, production aliases and markers, persistent databases, and worker count; then run `npm run test:e2e`, the Section 1B `design:lv-zion:verify` and `design:lv-zion:review` commands, `npm run performance:verify`, and `npm run backup:rehearse-restore -- --self-test`, which resolves to `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON /Users/anthony/Projects/preaching/scripts/rehearse-backup-restore.mjs --self-test`; run the repository secret and privacy scan, PWA account-switch and offline tests, local-storage and draft tests, and one-worker fictional phone and desktop journeys. From `/Users/anthony/Projects/worship-duty-app/functions`, run `npm test` and `node --test test/worship-sync.test.js`; run the sequential documentation update, freeze the exact final-candidate manifest, record its privacy scan, inspect both cumulative diffs, then run the declared Sol controller review and Terra challenge against that exact manifest. Any accepted code fix requires its exact path to be added to this allowlist first, reruns every affected section's focused tests and required section reviews, updates docs, and produces a new final-candidate manifest before cumulative review.
- Completion output: `READY_NOT_RELEASED` or exact blocker, complete verification matrix, guard evidence, migration manifest and checksum evidence, restore evidence, performance and PWA evidence, final-candidate manifest and privacy scan, cumulative review results, changed files, commits and non-production branch pushes, remaining limitations, and Section 9B authorization handoff.

```allowlist
/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md
/Users/anthony/Projects/preaching/docs/HANDOFF.md
/Users/anthony/Projects/preaching/docs/UI-QUALITY-REPORT.md
/Users/anthony/Projects/preaching/docs/USER-MANUAL.md
/Users/anthony/Projects/preaching/README.md
/Users/anthony/Projects/preaching/AGENTS.md
/Users/anthony/Projects/README.md
/Users/anthony/Projects/preaching/playwright.config.ts
/Users/anthony/Projects/preaching/playwright.lv-zion-member.config.ts
/Users/anthony/Projects/preaching/playwright.lv-zion-prototype.config.ts
/Users/anthony/Projects/preaching/playwright.private-pilot.config.ts
/Users/anthony/Projects/preaching/playwright.public-demo.config.ts
/Users/anthony/Projects/preaching/playwright.rooms-section3.config.ts
/Users/anthony/Projects/preaching/playwright.rooms-unification.config.ts
/Users/anthony/Projects/preaching/playwright.rooms.config.ts
/Users/anthony/Projects/preaching/playwright.worship.config.ts
/Users/anthony/Projects/preaching/playwright.lv-zion-admin.config.ts
/Users/anthony/Projects/preaching/playwright.lv-zion-account-transfer.config.ts
/Users/anthony/Projects/preaching/vitest.config.ts
/Users/anthony/Projects/preaching/package.json
/Users/anthony/Projects/preaching/src/lib/partner/test-database-guard.ts
/Users/anthony/Projects/preaching/src/lib/partner/test-database-guard.test.ts
/Users/anthony/Projects/preaching/src/test/vitest-database-guard.ts
/Users/anthony/Projects/preaching/scripts/start-lv-zion-member-e2e.mjs
/Users/anthony/Projects/preaching/scripts/start-lv-zion-member-e2e.test.ts
/Users/anthony/Projects/preaching/scripts/start-lv-zion-admin-e2e.mjs
/Users/anthony/Projects/preaching/scripts/start-lv-zion-admin-e2e.test.ts
/Users/anthony/Projects/preaching/scripts/start-lv-zion-account-transfer-e2e.mjs
/Users/anthony/Projects/preaching/scripts/start-lv-zion-account-transfer-e2e.test.ts
/Users/anthony/Projects/preaching/scripts/setup-private-pilot-env.mjs
/Users/anthony/Projects/preaching/scripts/setup-private-pilot-env.test.ts
/Users/anthony/Projects/preaching/scripts/start-private-pilot.mjs
/Users/anthony/Projects/preaching/scripts/prepare-preview-deploy.mjs
/Users/anthony/Projects/preaching/scripts/check-partner-migrations.mjs
/Users/anthony/Projects/preaching/scripts/migrate-partner.mjs
/Users/anthony/Projects/preaching/scripts/rehearse-backup-restore.mjs
/Users/anthony/Projects/preaching/scripts/performance-quality.mjs
/Users/anthony/Projects/preaching/performance-quality.config.mjs
/Users/anthony/Projects/preaching/src/lib/worship/preview-storage.ts
/Users/anthony/Projects/preaching/src/lib/worship/preview-storage.test.ts
/Users/anthony/Projects/preaching/src/lib/worship/preview-fixture.ts
/Users/anthony/Projects/preaching/src/components/worship/WorshipOfflineDuties.tsx
/Users/anthony/Projects/preaching/src/components/rooms/preview-fixture.ts
/Users/anthony/Projects/preaching/src/app/offline/page.tsx
/Users/anthony/Projects/preaching/src/app/manifest.ts
/Users/anthony/Projects/preaching/src/components/AppFrame.tsx
/Users/anthony/Projects/preaching/src/components/partner/AppShell.tsx
/Users/anthony/Projects/preaching/src/lib/partner/client-http.ts
/Users/anthony/Projects/preaching/src/lib/partner/client-http.test.ts
/Users/anthony/Projects/preaching/src/app/api/partner/auth/logout/route.ts
/Users/anthony/Projects/preaching/src/lib/worship/authorization.ts
/Users/anthony/Projects/preaching/src/lib/worship/authorization.test.ts
/Users/anthony/Projects/preaching/src/lib/worship/service.ts
/Users/anthony/Projects/preaching/src/lib/worship/service.test.ts
/Users/anthony/Projects/preaching/src/lib/worship/firebase-sync.ts
/Users/anthony/Projects/preaching/src/lib/worship/firebase-sync.integration.test.ts
/Users/anthony/Projects/preaching/src/lib/partner/private-pilot-fixtures.ts
/Users/anthony/Projects/preaching/src/lib/partner/private-pilot.test.ts
/Users/anthony/Projects/preaching/src/lib/partner/preview/sample-week.ts
/Users/anthony/Projects/preaching/src/lib/partner/preview/sample-week.test.ts
/Users/anthony/Projects/preaching/tests/private-pilot-pwa-service.test.ts
/Users/anthony/Projects/preaching/tests/private-pilot-e2e/private-pilot.spec.ts
/Users/anthony/Projects/preaching/tests/e2e/worship-timeline.spec.ts
/Users/anthony/Projects/preaching/tests/e2e/partner-timeouts.spec.ts
```

## Section 9B: Anthony-authorized production release

Setup: frontier controller xhigh, Luna implementation max for owner-authorized release operations and any newly bounded defect, Lane: Codex, Review: controller + independent

Claude: no call for this section; only the usage-gated checkpoints after Sections 4B, 5A, and 9A may use Claude.

Codex: gpt-5.6-sol xhigh controller, gpt-5.6-luna max bounded implementation, fallback gpt-5.6-luna high

Antigravity: inactive and unauthorized. No Antigravity fallback runs unless Anthony records a section-boundary change in the Build log.

Agents: one bounded release implementation owner, defaulting to `executor_luna` at Luna Max, performs the owner-authorized release sequentially, including the reviewed migration, deployment, merge, and push operations, under Sol oversight. A Sol or Terra subagent may take that owner role only when explicitly assigned with its exact model and effort recorded in the capsule. Root Sol remains controller-only, reviewer-role Terra remains read-only, and no parallel production operations are allowed. If a defect appears, stop and return to a newly narrowed bounded capsule rather than patching production during release.
Availability: before any Sol or Terra mutation or operations dispatch, root Sol records visible weekly availability. The applicable family needs at least 40 percent; below threshold or unconfirmed returns the affected Sol family to planning, architecture, coordination, and review only or the affected Terra family to read-only review and challenge only, blocks new family capsules, and stops any running family mutation capsule at its next safe boundary for Sol or Luna handoff. This is routing only, not a new approval pause.

Reviewers: controller=`gpt-5.6-sol` release-evidence review; independent=`Terra` read-only challenge and review

Hygiene: the same bounded `executor_luna` at Luna Max performs a read-only, reporting-only mechanical sweep before any renewed review; no separate hygiene runtime.

### Release order

1. Confirm the current August 30, 2026 owner authorization recorded in this plan, with no additional approval pause for these named operations, and confirm Section 9A is `READY_NOT_RELEASED` with unchanged reviewed manifests.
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
- In scope: only the release order above after Section 9A is `READY_NOT_RELEASED` and its written gates pass under the current owner authorization.
- Protected / out of scope: no code edits, unreviewed migration, Firebase Hosting deploy, Firestore rules deploy, Firebase write freeze, redirect, or data deletion.
- Acceptance: the current owner authorization is already recorded and no additional approval pause is required for the named release operations; the backup receipt was created no more than 60 minutes before the first production mutation, includes every production write completed before that mutation, passes restore verification, and is marked consumed when the first migration starts; production schema and deployment IDs are recorded; the live journeys pass; Firebase schedule editing remains available; one full sync succeeds; failed sync preserves last-good Vercel data; all three high-risk feature flags remain off; the 24-hour stability gate passes; rollback identifiers are recorded.
- Rollback: immediately roll Vercel back to the recorded pre-release deployment and disable the new Firebase sender if a material defect appears. Keep additive database tables and migrations in place, do not run destructive down migrations, and leave Firebase schedule editing live.
- Verify: execute and record every numbered release gate, plus unsigned and member-session ingestion checks, live privacy-safe smoke tests, one full-sync receipt, feature-flag checks, and the complete 24-hour monitoring window.
- Completion output: Anthony authorization, backup receipt age and consumption evidence, manifest-derived migration checksums, Vercel and Firebase deployment IDs, live verification, feature-flag state, rollback identifiers, 24-hour monitoring result, limitations, and Section 9C authorization handoff.

```allowlist
/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md
/Users/anthony/Projects/preaching/docs/HANDOFF.md
/Users/anthony/Projects/worship-duty-app/docs/HANDOFF.md
```

## Section 9C: Owner-authorized high-risk feature enablement

Setup: frontier controller xhigh, Luna implementation max for owner-authorized feature operations and any newly bounded defect, Lane: Codex, Review: controller + independent

Claude: no call for this section; only the usage-gated checkpoints after Sections 4B, 5A, and 9A may use Claude.

Codex: gpt-5.6-sol xhigh controller, gpt-5.6-luna max bounded implementation, fallback gpt-5.6-luna high

Antigravity: inactive and unauthorized. No Antigravity fallback runs unless Anthony records a section-boundary change in the Build log.

Agents: one bounded feature implementation owner, defaulting to `executor_luna` at Luna Max, enables and verifies each named feature sequentially after the Section 9B stability gate, under Sol oversight. A Sol or Terra subagent may take that owner role only when explicitly assigned with its exact model and effort recorded in the capsule. Root Sol remains controller-only, reviewer-role Terra remains read-only, and no parallel feature operations are allowed. The current August 30, 2026 owner authorization covers the named support and transfer enablement after the written gates, so no additional approval pause is required. A defect returns to a newly bounded capsule and renewed affected-section review.
Availability: before any Sol or Terra mutation or operations dispatch, root Sol records visible weekly availability. The applicable family needs at least 40 percent; below threshold or unconfirmed returns the affected Sol family to planning, architecture, coordination, and review only or the affected Terra family to read-only review and challenge only, blocks new family capsules, and stops any running family mutation capsule at its next safe boundary for Sol or Luna handoff. This is routing only, not a new approval pause.

Reviewers: controller=`gpt-5.6-sol` production-evidence review; independent=`Terra` read-only challenge and review

Hygiene: the same bounded `executor_luna` at Luna Max performs a read-only, reporting-only mechanical sweep before any renewed review; no separate hygiene runtime.

### Execution envelope

- Project / unit: LV Zion App, Section 9C, Owner-authorized high-risk feature enablement
- Read first: `/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md`, `/Users/anthony/Projects/preaching/docs/HANDOFF.md`
- In scope: after Section 9B's 24-hour stability gate, use the current recorded owner authorization for support mode and duplicate-account transfer; enable one flag at a time; perform a fictional or designated privacy-safe production smoke journey; verify support expiry, cooldown, member activity, and termination; verify transfer preview, stale-preview rejection, atomic apply, tombstoned source, and preview-first reversal evidence.
- Protected / out of scope: no Vercel Worship authoring enablement, Firebase freeze, redirect, real transfer, or real support session; no combined flag enablement because support and transfer remain separate sequential operations; no code edit during enablement.
- Acceptance: each enabled feature records its current owner-authorization reference, timestamp, prior flag state, new flag state, deployment ID, privacy-safe smoke evidence, kill-switch check, and rollback evidence; a failed check turns that feature off immediately without changing the other feature; no additional approval pause is inserted for the two named operations after the written gates pass.
- Verify: inspect managed flag state, run each approved privacy-safe journey, verify audit and affected-member activity, then turn each feature off once as a kill-switch rehearsal and restore it only while all written gates remain satisfied and the current owner authorization covers continued enablement; otherwise leave it off.
- Completion output: separate authorization and evidence for each feature, final flag states, kill-switch results, limitations, and Section 10 blocked handoff.

```allowlist
/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md
/Users/anthony/Projects/preaching/docs/HANDOFF.md
```

## Section 10: Deferred Firebase redirect

Setup: frontier controller xhigh, Luna implementation max, Lane: Codex, Review: controller + independent

Claude: no call for this section; only the usage-gated checkpoints after Sections 4B, 5A, and 9A may use Claude.

Codex: gpt-5.6-sol xhigh controller, gpt-5.6-luna max implementation, fallback gpt-5.6-luna high

Antigravity: inactive and unauthorized. No Antigravity fallback runs unless Anthony records a section-boundary change in the Build log.

Agents: one bounded cutover implementation owner, defaulting to `executor_luna` at Luna Max, performs the deferred redirect and cutover only after the written parity, reconciliation, backup, stability, and review gates pass under the current August 30, 2026 owner authorization. The same owner performs final parity and redirect verification. A Sol or Terra subagent may take that owner role only when explicitly assigned with its exact model and effort recorded in the capsule. Root Sol remains controller-only, reviewer-role Terra remains read-only, and no parallel cutover operations are allowed.
Availability: before any Sol or Terra mutation or operations dispatch, root Sol records visible weekly availability. The applicable family needs at least 40 percent; below threshold or unconfirmed returns the affected Sol family to planning, architecture, coordination, and review only or the affected Terra family to read-only review and challenge only, blocks new family capsules, and stops any running family mutation capsule at its next safe boundary for Sol or Luna handoff. This is routing only, not a new approval pause.

Reviewers: controller=`gpt-5.6-sol` native review; independent=`Terra` read-only challenge and review

Hygiene: the same bounded `executor_luna` at Luna Max performs a read-only, reporting-only mechanical sweep before review; no separate hygiene runtime.

### Execution envelope

- Project / unit: LV Zion App, Section 10, Deferred Firebase redirect
- Read first: `/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md`, `/Users/anthony/Projects/worship-duty-app/docs/HANDOFF.md`, `/Users/anthony/Projects/preaching/docs/HANDOFF.md`
- In scope: only after the written parity, reconciliation, backup, stability, and review gates pass under the current August 30, 2026 owner authorization and verified Section 8B Vercel authoring readiness, use this stable order: record current Vercel and Firebase deployment IDs; resolve the Administrator reconciliation queue to zero unresolved mappings while confirming the cumulative confirmed-mapping count never decreases; verify a new backup and restore receipt; enable `LV_ZION_WORSHIP_AUTHORING_ENABLED` and complete a fictional production authoring smoke journey; pause Firebase UI schedule writes, scheduled Sheet synchronization, and only the Firebase side of the Signal song pipeline; keep the sender alive; send one final full projection from frozen Firestore; compare privacy-safe counts and hashes; transactionally switch schedule authority from `firebase` to `vercel`; verify Vercel authoring again; deploy a narrow Hosting redirect for the interactive app routes only; monitor; then disable bridge delivery while retaining its ledger. No additional approval pause is required for these named operations.
- Protected / out of scope: no work before the written gates; never delete the Firebase project or database without separate explicit authorization; never disable the bridge before verified parity and monitoring; never redirect or rewrite the exact existing Firebase ICS, public schedule, and subscribed-client paths until a separately approved Vercel equivalent passes subscribed-client testing; never treat the Google Sheet as an upstream authority after cutover.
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
13. No Firebase redirect or production launch occurs without the written gates and Anthony's current owner authorization.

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

### Planning gate and execution reset, 2026-08-30

- The completed research and design sweep used 21 named Luna Max read-only research, design, and code-review lanes plus two Terra read-only challenges. The lanes produced findings only. No source, migration, test, package, lock, configuration, setting, secret, deployment, Git state, production data, or real member data changed during the sweep.
- The complete evidence table is `/Users/anthony/Projects/preaching/docs/LV-ZION-RESEARCH-REVIEW-2026-08-30.md`. Key blockers accepted into their owning sections are the reachable permanent-delete route and account lifecycle races in Section 4A; auth verification, password, reset, email-change, timing, proxy, key, and outbox failures in Section 4A; transfer matrix, credential, historical-reference, blocker, source-freeze, transaction, and reversal rules in Section 4B; the sequential 4C1 lifecycle and 4C2 transfer UI split plus the guarded browser harness; support-session limits and termination in Section 5A; Firebase authority inventory before UI in Section 6B; Rooms initial, TV, hydration, date, off-grid, policy, private-pilot, and closed Preaching API safety in Section 6A; bounded ingestion and sender separation in Sections 7 and 8; account-safe Worship offline, draft, focus, waterfall, and authoring transition behavior in Section 8B; and the shared E2E guard, synthetic fixtures, manifest, backup rehearsal, privacy scan, PWA, performance, and deferred findings in Section 9A.
- Routing is now unambiguous: root Sol oversees, coordinates, plans, reviews, and records decisions but never implements or operates production changes; fast mode permits up to 10 Sol agents, 20 Terra agents, and 100 Luna agents subject to the platform hard cap of 100 active agents including root. Independent read-only lanes and disjoint absolute-path implementation capsules may run in parallel only after Sol records the ownership map. Sol or Terra subagents may implement, test, document, perform Git work, release, enable flags, or cut over only with explicit bounded ownership plus recorded model and effort and at least 40 percent applicable weekly availability; reviewer-role Terra remains read-only. Before each new Sol or Terra mutation or operations dispatch, root Sol records visible weekly availability when available. If either applicable family is below 40 percent or unconfirmed, that family returns to its original role, with Sol planning, architecture, coordination, and review only, Terra read-only review and challenge only, no new family mutation or operations capsule, and any running family capsule stopping at its next safe boundary for Sol or Luna handoff. Luna implementation workers remain at max effort. Shared migrations, schemas, services, interfaces, Git integration, release, flags, cutover, and production operations keep one explicit owner and remain sequential. Claude is usage-gated to at most three calls total, only after Sections 4B, 5A, and 9A. Required section dependencies and handoffs remain sequential in this current chat, and unbounded resident fan-out is not authorized.
- Anthony's current August 30, 2026 instruction explicitly authorizes completing Sections 4A through 10, the named in-scope mutations, section commits, final merge and push, production release after all written 9A and 9B gates, sequential high-risk flag enablement after the 24-hour stability gate, and Section 10 cutover after parity and reconciliation gates. Backup, safety, privacy, verification, review, reconciliation, rollback, and monitoring gates are not waived, but no additional approval pause is required for those named operations.
- The bounded design authorization covers material changes required to make Administrator sections URL-addressable within `LV-ZION-CURRENT-1B-20260828`. It does not authorize a global member-home rail or bottom bar. Quiet State Cards, Operational Ledger, and Progressive Review remain compatible patterns. Typography targets remain product targets, not universal WCAG mandates, and the deliberate Worship and Rooms design families remain intact unless a proven accessibility defect requires a bounded correction.
- Required execution order is Section 4A, Section 4B, Section 4C1, Section 4C2, Section 5A, Section 5B, Section 6B, Section 6A, Section 7, Section 8, Section 8B, Section 9A, Section 9B, Section 9C, then Section 10. The shared test-database guard is pulled forward before Section 4C browser testing. No new implementation section is marked complete by this planning gate; prior Sections 1A through 3 remain recorded as completed historical work. Section 4A is ready and not started.
- This planning gate changed documentation only. Production, `main`, deployments, migrations, settings, secrets, and live data remain unchanged. Historical Build log entries, including earlier fresh-chat and Claude-review evidence, remain preserved as historical records.

### Accepted finding ownership ledger, 2026-08-30

The full absolute-path allowlist, acceptance criteria, and verification commands remain in each section body. This ledger is the cross-section routing index.

| Finding | Owning section and path surface | Required gate |
| --- | --- | --- |
| Delete safety, account lifecycle, and authentication boundaries | Section 4A, `/Users/anthony/Projects/preaching/src/app/api/partner/members/[id]/delete/route.ts`, `/Users/anthony/Projects/preaching/src/lib/partner/service.ts`, auth and outbox tests | Non-destructive terminal state, current-session Administrator auth, audit, reason, last-admin protection, race and migration checks pass before 4B. |
| Duplicate-account transfer and reversal | Section 4B, `/Users/anthony/Projects/preaching/docs/LV-ZION-RESEARCH-REVIEW-2026-08-30.md`, `/Users/anthony/Projects/preaching/src/lib/partner/account-transfer.ts`, transfer integration tests | Locked matrix, PostgreSQL transaction, source freeze, journal, stale-safe reversal, and credential and historical-reference protections pass before 4C. |
| Administrator lifecycle and transfer interface | Section 4C, `/Users/anthony/Projects/preaching/src/components/partner/manage/ui.tsx`, `/Users/anthony/Projects/preaching/src/app/globals.css`, Playwright configs and launchers | 4C1 lifecycle completes its review before 4C2 transfer; the shared non-production guard passes before browser testing. |
| Support-session security | Section 5A, `/Users/anthony/Projects/preaching/src/lib/partner/support-session.ts`, support policy and integration tests | Exact path and method allowlist, 15-minute absolute session, quota, cooldown, hash-only token, actor and subject audit, termination, and no-store checks pass before 5B. |
| Firebase authority inventory | Section 6B, `/Users/anthony/Projects/worship-duty-app/functions/index.js`, `/Users/anthony/Projects/worship-duty-app/firestore.rules`, privacy-safe documentation paths | Every collection has one classification, metadata only is recorded, secrets and names are excluded, and the review passes before 6A. |
| Rooms, private pilot, and closed Preaching APIs | Section 6A, `/Users/anthony/Projects/preaching/src/app/rooms/page.tsx`, `/Users/anthony/Projects/preaching/src/lib/rooms/access.ts`, `/Users/anthony/Projects/preaching/src/proxy.ts`, legacy security tests | Rooms initial, TV, hydration, date, off-grid, and policy cases fail closed; `VERCEL_ENV` is guarded; legacy Preaching wrappers hard-404 while the flag is off. |
| Vercel ingestion and Firebase sender | Sections 7 and 8, `/Users/anthony/Projects/preaching/src/lib/worship/firebase-sync.ts`, `/Users/anthony/Projects/worship-duty-app/functions/worship-sync.js` | Bounded raw-body HMAC, staging, sequence, cleanup, last-good, rotation, retries, source freeze, and unchanged `onScheduleWrite` pass. |
| Worship authoring, offline data, drafts, focus, and performance | Section 8B, `/Users/anthony/Projects/preaching/src/lib/worship/preview-storage.ts`, `/Users/anthony/Projects/preaching/src/components/worship/WorshipOfflineDuties.tsx`, logout and performance tests | Account-scoped and cleared offline state, truthful recovery, focus behavior, durable success, authority transition, bundle, and read-waterfall checks pass while the flag stays off. |
| Release readiness, guard, manifest, backup, privacy, PWA, and deferred findings | Section 9A, shared Playwright and Vitest configs, `/Users/anthony/Projects/preaching/src/lib/partner/test-database-guard.ts`, `/Users/anthony/Projects/preaching/scripts/rehearse-backup-restore.mjs` | Guard passes before 4C browser tests; synthetic fixtures, `--self-test` backup rehearsal, exact manifest, privacy scan, PWA, performance, Sol, Terra, and permitted Claude gates pass to reach `READY_NOT_RELEASED`. |
| Production release, high-risk enablement, and final cutover | Sections 9B, 9C, and 10, `/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md` plus the named cross-repository release allowlists | Luna Max performs operations under Sol oversight only after written backup, stability, parity, reconciliation, review, and rollback gates; current owner authorization is already recorded and no additional pause is inserted for named operations. |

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
- Section 6B: pending Section 5B
- Section 6A: pending Section 6B
- Section 7: pending Section 6A
- Section 8: pending Section 7
- Section 8B: pending Section 8
- Section 9A: pending Section 8B
- Section 9B: blocked pending Section 9A `READY_NOT_RELEASED` and its written release gates under the current owner authorization
- Section 9C: blocked pending Section 9B's 24-hour stability gate and its written release evidence under the current owner authorization
- Section 10: blocked pending Section 9C evidence plus written parity, reconciliation, backup, stability, and review gates under the current owner authorization
