# LV Zion App: unified member and Administrator platform

Status: approved product scope, revised for Sol-controlled Luna implementation, pre-implementation review pending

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
- **Agents:** use one Luna writer by default. Add read-only `explorer` or `planner_sol` agents only for a named, bounded sidecar. The workspace-write `tester` role is not described as read-only and is not used by this plan. Parallel writers require separate repositories or worktrees and disjoint absolute-path ownership. Shared migrations, authorization services, indexes, route contracts, and integration files always remain sequential.
- **No capacity fan-out:** this plan does not authorize a 100-agent resident workflow. It authorizes only the agents named in each section. A wider fan-out requires a separate Anthony-approved canary and revised ownership map.
- **Review:** Sol runs the native Codex controller review for every section. The plan preserves the requested independent Claude Opus 5 high review for each section because the work is user-facing, security-sensitive, or data-sensitive. A failed or rejected required review leaves the section pending.
- **Hygiene:** Haiku 4.5 low runs the mechanical sweep before substantive review.
- **One section at a time:** this is a Steps plan. Each section starts in a fresh chat and stops after its Build log, review, commit, push, and next-section handoff are complete.

## Repository and privacy boundaries

- Production is live and has no staging environment. Pushing reviewed `main` auto-deploys Vercel.
- All planning and implementation commits stay on `codex/lv-zion-app`. Section 9B is the only section allowed to merge that reviewed branch into `main`, and only after Anthony explicitly authorizes the production release.
- Postgres pool maximum is 1. Never put server database reads in `Promise.all`.
- Authentication is centralized in `src/lib/partner/service.ts`, `src/lib/partner/auth-policy.ts`, `src/lib/partner/http.ts`, `src/lib/partner/db.ts`, and `src/proxy.ts`. A section may change one of these only when its allowlist names the exact path and Sol has recorded the public-contract effect first.
- Never print, copy, prototype, screenshot, or send real member names, credentials, recovery data, passcode hashes, authentication tokens, push tokens, private images, or raw production exports.
- Use fictional fixtures for design and browser journeys. Use privacy-safe counts, hashes, identifiers, and status summaries for reconciliation evidence.
- Preserve unrelated Rooms work and the two pre-existing untracked plan files.
- Secrets belong only in Keychain, Firebase managed secrets, Vercel managed secrets, or another provider secret store already authorized by the repository contract.

## Global verification commands

Run from `/Users/anthony/Projects/preaching` unless a section says otherwise:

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

- Target ID: pending Section 1B
- Anthony approval date: pending Section 1B
- Selected direction and `docs/DESIGN.md`: pending Section 1A
- Committed directions and prototype paths: pending Sections 1A and 1B
- Fidelity manifest and reference commit: pending Section 1B
- Canonical viewports, deterministic fixture, required states, and allowed deviations: pending Section 1B
- Material visual changes after approval must return to Anthony for explicit reapproval.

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
- Verify: run the new LV Zion direction contract command recorded in `package.json`, confirm exactly two or three directions, inspect phone and desktop artifacts, run `git diff --check`, and confirm zero em dash or en dash characters in new user-facing artifacts.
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
- In scope: expand only Anthony's selected direction into one committed clickable member journey and one committed Administrator journey; include loading, empty, recoverable error, success, keyboard, focus, and reduced-motion states; create separate LV Zion design-contract and fidelity configs and scripts; freeze a stable target ID in this plan.
- Protected / out of scope: do not change production UI or existing Companion, Worship, or Rooms design targets, scripts, manifests, or reference images.
- Acceptance: the prototype works on phone and desktop using fictional fixtures; every required state is reachable; the new LV Zion approval command passes; this plan contains a `Frozen design targets` block with target ID, approval date, paths, reference commit, viewports, fixture, states, allowed deviations, and reapproval rule.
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
- In scope: add an additive server-only module catalog seeded with `worship`, `preaching`, and `rooms`; support `active`, `coming_soon`, and `archived`; preserve grants and history on archive; generalize access decisions; retain `actor.modules.worship` and `actor.modules.rooms`; add a compile-time server route registry in `src/lib/module-access.ts`; require an exact registry key and route match before activation.
- Protected / out of scope: no browser-derived authorization, no executable code generation from Administrator data, no removal of legacy actor fields, no route opening for Preaching, no production migration.
- Acceptance: catalog metadata and immutable keys persist; `coming_soon` and `archived` deny private route access to everyone, including administrators; Administrator dashboard authority remains available separately; active-module access source precedence is administrator role, direct grant, then Worship department membership; the public redacted Rooms board remains governed by its existing public policy and never becomes a private module grant; archived grants survive restoration; the account-only card's request state is informational text to ask an administrator and creates no new request record; existing zero-access registration remains a regression gate.
- Verify: `npm_config_cache=/tmp/npm-cache npx vitest run src/lib/module-access.test.ts src/lib/partner/module-access.integration.test.ts src/lib/partner/actor-authorization.test.ts`, `npm run test`, `npm_config_cache=/tmp/npm-cache npx tsc --noEmit --incremental false`, `npm run migrate:partner:check`, `npm run migrate:partner:rehearse`, `npm run build`, and `git diff --check`.
- Completion output: migration name and checksum, compatibility notes, changed files, test evidence, reviews, commit and push status, and Section 3 handoff.

```allowlist
/Users/anthony/Projects/preaching/migrations/partner/043_module_catalog.sql
/Users/anthony/Projects/preaching/src/lib/module-access.ts
/Users/anthony/Projects/preaching/src/lib/partner/service.ts
/Users/anthony/Projects/preaching/src/lib/partner/types.ts
/Users/anthony/Projects/preaching/src/app/api/partner/module-grants
/Users/anthony/Projects/preaching/src/app/api/admin/modules
/Users/anthony/Projects/preaching/src/lib/module-access.test.ts
/Users/anthony/Projects/preaching/src/lib/partner/module-access.integration.test.ts
/Users/anthony/Projects/preaching/src/lib/partner/actor-authorization.test.ts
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
- In scope: replace visible Preaching product branding with LV Zion App; render module cards from the server catalog; keep open registration with zero initial grants; explain account-only, granted, coming soon, archived, unavailable, and request states; show Administrator only for server-derived active authority; preserve the public redacted schedule boundary.
- Protected / out of scope: do not grant modules during registration, expose admin state from browser guesses, open Preaching routes, or change public Rooms redaction.
- Acceptance: frozen design target matches on phone and desktop; registration creates a valid signed-in account with zero modules; card states and explanations are accurate; keyboard, loading, empty, error, success, and reduced-motion journeys pass.
- Verify: create `tests/e2e/lv-zion-member-home.spec.ts` for registration with zero modules and every catalog state; run `npm_config_cache=/tmp/npm-cache npx vitest run src/lib/module-access.test.ts src/lib/partner/email-auth.integration.test.ts src/lib/partner/actor-authorization.test.ts`; run `npm_config_cache=/tmp/npm-cache npx playwright test tests/e2e/lv-zion-member-home.spec.ts` on phone and desktop with axe assertions; run `npm run design:lv-zion:verify`, `npm run lint`, `npm run test`, `npm_config_cache=/tmp/npm-cache npx tsc --noEmit --incremental false`, `npm run build`, and `git diff --check`.
- Completion output: changed files, screenshots or fidelity evidence, journey results, reviews, commit and push status, limitations, and Section 4 handoff.

```allowlist
/Users/anthony/Projects/preaching/src/app/page.tsx
/Users/anthony/Projects/preaching/src/app/layout.tsx
/Users/anthony/Projects/preaching/src/app/signup
/Users/anthony/Projects/preaching/src/app/signin
/Users/anthony/Projects/preaching/src/components/AppFrame.tsx
/Users/anthony/Projects/preaching/src/components/LvZionModuleNav.tsx
/Users/anthony/Projects/preaching/src/app/manifest.ts
/Users/anthony/Projects/preaching/tests/e2e/lv-zion-member-home.spec.ts
```

## Section 4: Administrator accounts, access, roles, and audit

Setup: frontier controller xhigh, Luna implementation max, fallback Luna high, Lane: Codex, Review: controller + independent

Claude: Opus 5 high, fallback Sonnet 5 high

Codex: gpt-5.6-sol xhigh controller, gpt-5.6-luna max implementation, fallback gpt-5.6-luna high

Antigravity: gemini-3.1-pro-high high, fallback gemini-3.7-flash-high high

Agents: one `executor_luna` writer for the service, API, and UI contract in sequence. A read-only `explorer` may inventory linked ownership records. No parallel writers because transaction and authorization boundaries overlap.

Reviewers: controller=`gpt-5.6-sol` native review; independent=`Claude Opus 5` high, read-only

Hygiene: Haiku 4.5 low sweep before review

### Execution envelope

- Project / unit: LV Zion App, Section 4, Administrator accounts, access, roles, and audit
- Read first: `/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md`, `/Users/anthony/Projects/preaching/src/lib/partner/service.ts`, `/Users/anthony/Projects/preaching/src/components/partner/manage/ManagementApp.tsx`
- In scope: replace Preaching Companion organization framing with platform Administrator; provide searchable accounts, invitations, module access and source, organization placement, Worship departments, coordinator roles, sessions, and audit history; support profile correction, invitation replacement, recovery setup, suspension, reactivation, module grants, role changes, and deletion-request review.
- Protected / out of scope: never expose passwords; never transfer credentials; never remove the last administrator; never mutate authority, access, suspension, transfer, or deletion state without a required reason and audit event; do not weaken the existing proxy or legacy `/api/admin` boundary.
- Acceptance: every account lifecycle operation is server-authorized and audited; suspension revokes all active sessions; last-administrator protection applies to suspension, role removal, and deletion approval; deletion review never deletes automatically; effective access is explained; password material never appears in API responses or UI state.
- Verify: create and run `src/lib/partner/admin-accounts.integration.test.ts` for authorization, required reasons, session revocation, rollback, and last-admin guards; run `npm_config_cache=/tmp/npm-cache npx vitest run src/lib/partner/admin-accounts.integration.test.ts src/lib/partner/security.test.ts src/lib/partner/module-access.integration.test.ts`; run the Administrator Playwright journey added in this section; then run `npm run lint`, `npm run test`, `npm_config_cache=/tmp/npm-cache npx tsc --noEmit --incremental false`, `npm run migrate:partner:check`, `npm run migrate:partner:rehearse`, `npm run build`, and `git diff --check`.
- Completion output: operation matrix, transaction and audit evidence, changed files, reviews, commit and push status, limitations, and Section 4B handoff.

```allowlist
/Users/anthony/Projects/preaching/src/app/partner/manage/page.tsx
/Users/anthony/Projects/preaching/src/components/partner/manage/ManagementApp.tsx
/Users/anthony/Projects/preaching/src/components/partner/manage/MembersAccessPanel.tsx
/Users/anthony/Projects/preaching/src/components/partner/manage/InvitationsPanel.tsx
/Users/anthony/Projects/preaching/src/components/partner/manage/PeoplePanel.tsx
/Users/anthony/Projects/preaching/src/components/partner/manage/client.ts
/Users/anthony/Projects/preaching/src/components/partner/manage/types.ts
/Users/anthony/Projects/preaching/src/app/api/partner/members
/Users/anthony/Projects/preaching/src/app/api/partner/invitations
/Users/anthony/Projects/preaching/src/app/api/partner/module-grants/route.ts
/Users/anthony/Projects/preaching/src/app/api/partner/global-roles/route.ts
/Users/anthony/Projects/preaching/src/app/api/partner/recovery/route.ts
/Users/anthony/Projects/preaching/src/app/api/partner/audit/route.ts
/Users/anthony/Projects/preaching/src/app/api/admin/accounts
/Users/anthony/Projects/preaching/src/lib/partner/service.ts
/Users/anthony/Projects/preaching/src/lib/partner/types.ts
/Users/anthony/Projects/preaching/src/lib/partner/admin-accounts.integration.test.ts
/Users/anthony/Projects/preaching/migrations/partner/044_admin_account_lifecycle.sql
/Users/anthony/Projects/preaching/tests/e2e/lv-zion-admin-accounts.spec.ts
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

- **Move and merge:** active module grants, active organization memberships and placements, active global and scoped roles, Worship roster links and department memberships, Worship member preferences and accommodations, Rooms coordinator appointments, Rooms reservation `owner_user_id`, active notification preferences, and future assignment-member ownership.
- **Destination wins on collision:** verified email, username, password credential, recovery configuration, notification destination, and any already-active equivalent grant, membership, or role. Source values may fill only a destination field that is empty and non-credential.
- **Never move:** password credentials, email-auth tokens, recovery tokens, passkeys, PIN credentials, sessions, auth attempts, invitation secrets, support-session secrets, push tokens, or any credential-adjacent row.
- **Preserve historical actor references:** `created_by`, `updated_by`, `approved_by`, `reviewed_by`, `recorded_by`, `inviter`, `actor_user_id`, audit events, prior reservation decisions, prior assignment versions, and other evidence of who actually acted stay linked to the source account.
- **Source cleanup after verified apply:** revoke all source sessions and pending auth or recovery tokens, cancel unaccepted invitations addressed to the source identity, end duplicate active grants or roles that were merged, deactivate the source profile, and retain an immutable redirect reference to the destination account.
- **Eligibility:** both accounts must be active at preview; destination must already have a usable credential; source and destination must differ; transferring the last administrator is refused unless destination already holds active administrator authority; suspended or already-transferred accounts are refused.
- **Concurrency and replay:** preview returns an opaque transfer revision derived from both account versions and the complete move/collision set; apply locks the two profile rows in stable ID order, re-computes the preview, rejects stale revisions, runs one transaction, records one transfer ID, and returns the prior result on an exact idempotent replay.
- **Rollback:** any collision or failed verification rolls back the full transaction and leaves both accounts active and sessions unchanged.

### Execution envelope

- Project / unit: LV Zion App, Section 4B, Duplicate-account transfer contract and implementation
- Read first: `/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md`, `/Users/anthony/Projects/preaching/src/lib/partner/service.ts`, `/Users/anthony/Projects/preaching/migrations/partner/044_admin_account_lifecycle.sql`
- In scope: preview-first transfer APIs and Administrator UI implementing the locked matrix; transaction, revision, idempotency, audit, and source deactivation behavior.
- Protected / out of scope: never transfer credentials or rewrite historical actor references; no apply without preview revision and required reason; no automatic deletion.
- Acceptance: the read-only inventory confirms every live foreign key is classified in the matrix before writing; preview lists every move, merge, preserved reference, collision, revocation, and refusal; apply is atomic and stale-safe; exact replay is idempotent; source deactivates only after post-write verification inside the transaction.
- Verify: create `src/lib/partner/account-transfer.integration.test.ts`; test every matrix class, stable lock ordering, stale preview, collision rollback, exact replay, last-admin refusal, session revocation, and unchanged credentials; run `npm_config_cache=/tmp/npm-cache npx vitest run src/lib/partner/account-transfer.integration.test.ts src/lib/partner/security.test.ts`, the transfer Playwright journey, `npm run test`, `npm_config_cache=/tmp/npm-cache npx tsc --noEmit --incremental false`, `npm run migrate:partner:check`, `npm run migrate:partner:rehearse`, `npm run build`, and `git diff --check`.
- Completion output: final table-by-table matrix, changed files, transaction and test evidence, reviews, commit and push status, limitations, and Section 5A handoff.

```allowlist
/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md
/Users/anthony/Projects/preaching/migrations/partner/045_account_transfers.sql
/Users/anthony/Projects/preaching/src/lib/partner/account-transfer.ts
/Users/anthony/Projects/preaching/src/lib/partner/account-transfer.integration.test.ts
/Users/anthony/Projects/preaching/src/app/api/admin/accounts/transfer
/Users/anthony/Projects/preaching/src/components/partner/manage/AccountTransferPanel.tsx
/Users/anthony/Projects/preaching/src/components/partner/manage/ManagementApp.tsx
/Users/anthony/Projects/preaching/src/components/partner/manage/client.ts
/Users/anthony/Projects/preaching/src/components/partner/manage/types.ts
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
- In scope: separate support-session persistence, server context, policy, API, and audit model; administrator is always the actor and target member is always the subject; maximum lifetime is 15 minutes; one active support session per administrator; creation requires a reason; explicit exit, expiry, administrator logout, administrator authority loss or suspension, and target suspension or deactivation terminate the session.
- Protected / out of scope: preserve `src/lib/partner/support.ts` and all existing support-request APIs unchanged; no member credential issuance, password or recovery-secret access, credential changes, write actions, destructive actions, administrator-authority changes, silent impersonation, or repurposing of support-request records.
- Acceptance: support mode is default-deny and read-only; the positive allowlist is limited to viewing the target's member home, Worship member view, Rooms member view, module access explanation, and member-visible activity; every request rechecks administrator authority, target state, session state, expiry, and allowed route; audit events store both identities, reason, scope, start, use, termination, and expiry; records follow the permanent audit-retention policy unless a later approved retention plan changes it.
- Verify: create `src/lib/partner/support-session.integration.test.ts`; test the positive allowlist, every denied credential and mutation route, 15-minute boundary, one-active-session rule, logout and authority revocation, target suspension, actor and subject audit fields, and rollback; run `npm_config_cache=/tmp/npm-cache npx vitest run src/lib/partner/support-session.integration.test.ts src/lib/partner/security.test.ts src/lib/partner/http.test.ts`, `npm run test`, `npm_config_cache=/tmp/npm-cache npx tsc --noEmit --incremental false`, `npm run migrate:partner:check`, `npm run migrate:partner:rehearse`, `npm run build`, and `git diff --check`.
- Completion output: positive action and route matrix, audit and expiry evidence, changed files, reviews, commit and push status, limitations, and Section 5B handoff.

```allowlist
/Users/anthony/Projects/preaching/migrations/partner/046_admin_support_sessions.sql
/Users/anthony/Projects/preaching/src/lib/partner/support-session.ts
/Users/anthony/Projects/preaching/src/lib/partner/support-session-policy.ts
/Users/anthony/Projects/preaching/src/lib/partner/support-session.integration.test.ts
/Users/anthony/Projects/preaching/src/app/api/admin/support-sessions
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
- In scope: Administrator start and exit controls, unavoidable banner, target identity, exact expiration, read-only route navigation, and member-visible support activity; create a new `SupportModePanel.tsx` and leave the existing `SupportPanel.tsx` ticket inbox intact.
- Protected / out of scope: no support policy changes, no hidden or dismissible active banner, no credential or destructive controls, no member-auth cookie or credential creation.
- Acceptance: banner persists on every allowed screen until exit or expiry; keyboard and screen-reader users receive the same identity and expiry information; forbidden destinations remain unavailable; member activity shows administrator identity, reason, start, end, and status without secrets.
- Verify: create `tests/e2e/lv-zion-support-mode.spec.ts`; run it on phone and desktop with fictional accounts; run `npm_config_cache=/tmp/npm-cache npx playwright test tests/e2e/lv-zion-support-mode.spec.ts`; run the accessibility assertions in that spec, `npm run lint`, `npm run test`, `npm_config_cache=/tmp/npm-cache npx tsc --noEmit --incremental false`, `npm run build`, and `git diff --check`.
- Completion output: interface evidence, accessibility and restriction results, changed files, reviews, commit and push status, limitations, and Section 6 handoff.

```allowlist
/Users/anthony/Projects/preaching/src/components/partner/manage/SupportModePanel.tsx
/Users/anthony/Projects/preaching/src/components/partner/manage/ManagementApp.tsx
/Users/anthony/Projects/preaching/src/components/partner/manage/client.ts
/Users/anthony/Projects/preaching/src/components/partner/manage/types.ts
/Users/anthony/Projects/preaching/src/components/AppFrame.tsx
/Users/anthony/Projects/preaching/src/app/api/partner/me/route.ts
/Users/anthony/Projects/preaching/tests/e2e/lv-zion-support-mode.spec.ts
```

## Section 6: Platform operations and data clarity

Setup: frontier controller high, Luna implementation max, fallback Luna high, Lane: Codex, Review: controller + independent

Claude: Opus 5 high, fallback Sonnet 5 high

Codex: gpt-5.6-sol high controller, gpt-5.6-luna max implementation, fallback gpt-5.6-luna high

Antigravity: gemini-3.1-pro-high high, fallback gemini-3.7-flash-high high

Agents: one `executor_luna` writer for UI and operational integration. After code stabilizes, one `doc-writer` Luna agent may update only the documentation paths in the allowlist. Writers run sequentially.

Reviewers: controller=`gpt-5.6-sol` native review; independent=`Claude Opus 5` high, read-only

Hygiene: Haiku 4.5 low sweep before review

### Execution envelope

- Project / unit: LV Zion App, Section 6, Platform operations and data clarity
- Read first: `/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md`, `/Users/anthony/Projects/preaching/docs/HANDOFF.md`, `/Users/anthony/Projects/preaching/src/components/partner/manage/ManagementApp.tsx`
- In scope: Administrator areas for Apps, Accounts, Access and roles, Worship Duty, Study Rooms, Support, Audit, and System status; reuse existing Worship and Rooms server capabilities; show source, last update, freshness, unresolved mappings, counts, and actionable errors; inventory Firebase collections and classify each.
- Protected / out of scope: no duplicate scheduling logic, no Preaching route or feature-flag opening, no change to Study Rooms Firebase retirement plan, no raw member-name inventory in docs.
- Acceptance: each area is reachable and permission-correct; system status explains data clearly; operational components reuse existing services; Firebase inventory has one classification per collection; Preaching remains Coming soon.
- Verify: create `tests/e2e/lv-zion-admin-operations.spec.ts` and `src/components/partner/manage/SystemStatusPanel.test.tsx`; run `npm_config_cache=/tmp/npm-cache npx vitest run src/components/partner/manage/SystemStatusPanel.test.tsx src/components/worship/MemberWorshipDutyApp.test.ts src/components/rooms/RoomsSchedulerApp.test.tsx`; run `npm_config_cache=/tmp/npm-cache npx playwright test tests/e2e/lv-zion-admin-operations.spec.ts` with phone, desktop, and axe assertions; run `npm run design:lv-zion:verify`, `npm run lint`, `npm run test`, `npm_config_cache=/tmp/npm-cache npx tsc --noEmit --incremental false`, `npm run build`, and `git diff --check`.
- Completion output: operations map, data-source inventory, changed files, reviews, commit and push status, limitations, and Section 7 handoff.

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
/Users/anthony/Projects/preaching/docs/HANDOFF.md
/Users/anthony/Projects/preaching/docs/USER-MANUAL.md
/Users/anthony/Projects/preaching/docs/FIREBASE-DATA-INVENTORY.md
/Users/anthony/Projects/preaching/tests/e2e/lv-zion-admin-operations.spec.ts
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
| ICS and public schedule functions | Firebase until redirect | No behavior change during bridge implementation. | Verify installed links and calendar feeds before and after redirect. Keep a documented rollback deployment. |

The bridge payload is bounded to 1 MiB, 2,000 services, 100 assignments per service, 128 characters per identifier or label, and ISO 8601 timestamps. Authentication uses a managed HMAC secret over the exact body plus timestamp, rejects timestamps outside five minutes, and records a key ID without recording the secret or signature.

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
- In scope: authenticated idempotent ingestion endpoint and durable run ledger; event and full-snapshot modes; source revision, service IDs, approved schedule fields, assignment names, timestamps, and payload hash; explicit roster mappings; unresolved-name queue; last success and attempt status. Section 7 accepts scheduled full snapshots, while Section 8 owns the Firebase scheduler that sends them.
- Protected / out of scope: unknown names never create accounts or cross departments; Firebase authentication tokens, push tokens, passcode hashes, credentials, and unrelated collections are rejected or excluded; failed sync never replaces the last verified schedule.
- Acceptance: HMAC, five-minute timestamp, key ID, 1 MiB body, 2,000-service, 100-assignment, and 128-character limits are enforced before adoption; stale, replayed, malformed, oversized, and conflicting payloads fail predictably; exact valid repeats are idempotent; explicit same-department mapping is required; a full snapshot repairs missed events; status reports counts and freshness without names; the last verified Vercel schedule remains active after any failed run.
- Verify: create `src/lib/worship/firebase-sync.integration.test.ts`; run HMAC, timestamp, replay, event, full-snapshot, limit, mapping, conflict, rollback, and preserve-last-good cases with `npm_config_cache=/tmp/npm-cache npx vitest run src/lib/worship/firebase-sync.integration.test.ts src/lib/worship/service.test.ts`; run `npm run migrate:partner:check`, `npm run migrate:partner:rehearse`, `npm run test`, `npm_config_cache=/tmp/npm-cache npx tsc --noEmit --incremental false`, `npm run build`, and `git diff --check`.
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
- In scope: bounded Cloud Function projection after Worship `schedule/*` changes; retry, deduplication, timeout, failure logging, and a periodic full-snapshot sender; managed secret reference; privacy-safe parity counts and hashes.
- Protected / out of scope: no Firebase user-experience change, redirect, hosting shutdown, auth token, push token, passcode hash, credential, or unrelated collection transfer; no secret in either repository or logs.
- Acceptance: sender emits only the authority-matrix schedule fields; event and periodic paths share one canonical projection and hash; retries are limited to three attempts with exponential delay and a 10-second request timeout; duplicate revisions do not create duplicate Vercel runs; Vercel failures never fail the existing notification trigger or Firebase editing; logs contain revision, counts, timing, and status only; existing push, reminder, ICS, scheduled Sheet sync, public schedule, and song behavior remain unchanged.
- Verify: from `/Users/anthony/Projects/worship-duty-app/functions`, run `npm test` and the new `node --test test/worship-sync.test.js`; run the local mocked-endpoint test for success, timeout, retry exhaustion, duplicate revision, and full snapshot; inspect the fixture and captured logs for prohibited fields; run `git diff --check` in `/Users/anthony/Projects/worship-duty-app`.
- Completion output: sender contract, privacy evidence, retry evidence, changed files, reviews, commit and push status, limitations, and Section 9 handoff.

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

## Section 9A: Full release readiness with no production mutation

Setup: frontier controller xhigh, Luna implementation max for bounded fixes, fallback Luna high, Lane: Codex, Review: controller + independent

Claude: Opus 5 high, fallback Sonnet 5 high

Codex: gpt-5.6-sol xhigh controller, gpt-5.6-luna max bounded fixes, fallback gpt-5.6-luna high

Antigravity: gemini-3.1-pro-high high, fallback gemini-3.7-flash-high high

Agents: Sol runs the verification commands. One `explorer` may review the completed evidence read-only, followed by sequential `doc-writer` for final docs. If verification finds a production defect, Sol must first add its exact path and acceptance criterion to this section before spawning one `executor_luna` fixer.

Reviewers: controller=`gpt-5.6-sol` native cumulative review; independent=`Claude Opus 5` high, read-only cumulative completion review

Hygiene: Haiku 4.5 low sweep before review

### Execution envelope

- Project / unit: LV Zion App, Section 9A, Full release readiness with no production mutation
- Read first: `/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md`, `/Users/anthony/Projects/preaching/docs/HANDOFF.md`, `/Users/anthony/Projects/preaching/AGENTS.md`
- In scope: migration inventory and rehearsal, unit and integration tests, lint, TypeScript, production build, Playwright, accessibility, LV Zion fidelity, performance, restore rehearsal, cumulative security and privacy review, fictional phone and desktop journeys, Firebase sender tests, and a cumulative reviewed-tree manifest.
- Protected / out of scope: no production migration, environment change, secret creation, merge to `main`, Vercel deploy, Firebase deploy, live reconciliation, hosting redirect, or production walkthrough.
- Acceptance: all acceptance scenarios below pass against local or protected fictional fixtures; both repository diffs match their frozen reviewed manifests; every migration is additive and rehearsed in order; backup restore rehearsal passes; the only valid completion state is `READY_NOT_RELEASED` until Anthony separately authorizes Section 9B.
- Verify: from `/Users/anthony/Projects/preaching`, run the global commands, `npm run test:e2e`, the Section 1B `design:lv-zion:verify` and `design:lv-zion:review` commands, `npm run performance:verify`, `npm run backup:rehearse-restore`, and a repository secret and privacy scan; from `/Users/anthony/Projects/worship-duty-app/functions`, run `npm test` and `node --test test/worship-sync.test.js`; inspect both cumulative diffs and manifests; run the declared Sol and Opus cumulative reviews.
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
2. Obtain and verify a fresh production backup receipt. Stop if it is missing, stale, incomplete, or already consumed where a consuming operation requires it.
3. Apply only migrations `043` through `047` in numeric order using the repository's documented transaction-locked Supabase Management API procedure. Verify each checksum, schema version, RLS, grants, and expected empty or seeded counts before continuing.
4. Store bridge secrets only in Vercel and Firebase managed secrets. Verify an unsigned Vercel ingestion request returns 401 before enabling Firebase delivery.
5. Merge the reviewed `codex/lv-zion-app` branch into reviewed `main`, confirm the cumulative commit manifest is unchanged, then push `main` once. That push is the Vercel production deployment.
6. Wait for Vercel Ready, record the pre-release and new deployment IDs, and verify home, registration, Administrator, Worship, Rooms, and Preaching Coming soon with privacy-safe evidence.
7. Deploy only the reviewed Firebase functions named by Section 8, using `npm_config_cache=/tmp/npm-cache npx firebase-tools deploy --only functions:onScheduleWrite,functions:worshipVercelReconcile` from `/Users/anthony/Projects/worship-duty-app`. Do not deploy Hosting or Firestore rules.
8. Trigger one full Worship projection, verify authenticated ingestion, counts, mapping queue, freshness, and preserved last-good schedule, then monitor failed-run receipts before declaring the release stable.

### Execution envelope

- Project / unit: LV Zion App, Section 9B, Anthony-authorized production release
- Read first: `/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md`, `/Users/anthony/Projects/preaching/docs/HANDOFF.md`, `/Users/anthony/Projects/worship-duty-app/docs/HANDOFF.md`
- In scope: only the release order above after Anthony's explicit authorization.
- Protected / out of scope: no code edits, unreviewed migration, Firebase Hosting deploy, Firestore rules deploy, Firebase write freeze, redirect, or data deletion.
- Acceptance: production schema and deployment IDs are recorded; the live journeys pass; Firebase schedule editing remains available; one full sync succeeds; failed sync preserves last-good Vercel data; rollback identifiers are recorded.
- Rollback: immediately roll Vercel back to the recorded pre-release deployment and disable the new Firebase sender if a material defect appears. Keep additive database tables and migrations in place, do not run destructive down migrations, and leave Firebase schedule editing live.
- Verify: execute and record every numbered release gate, plus an unauthorized ingestion check, live privacy-safe smoke tests, one full-sync receipt, and post-release error monitoring.
- Completion output: Anthony authorization, backup receipt evidence, migration checksums, Vercel and Firebase deployment IDs, live verification, rollback identifiers, monitoring result, limitations, and Section 10 blocked handoff.

```allowlist
/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md
/Users/anthony/Projects/preaching/docs/HANDOFF.md
/Users/anthony/Projects/worship-duty-app/docs/HANDOFF.md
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
- In scope: only after Anthony's explicit authorization, use this stable order: record current Vercel and Firebase deployment IDs; clear all mappings; verify backup and restore evidence; pause Firebase UI schedule writes, scheduled Sheet synchronization, and only the Firebase side of the Signal song pipeline; keep the read-only sender alive; send one final full projection from frozen Firestore; compare privacy-safe counts and hashes; redirect old Hosting to `/worship`; monitor; then disable the bridge sender.
- Protected / out of scope: no work before Anthony authorizes; never delete the Firebase project or database without separate explicit authorization; never disable the bridge before verified parity and monitoring.
- Acceptance: zero unresolved mappings; matching approved service, assignment, roster-mapping, setlist, and song-history counts and hashes; Firebase schedule writes, scheduled Sheet sync, and Firebase song writes are frozen while reads remain available; ICS and public schedule behavior are either preserved at their documented URLs or explicitly redirected with tested compatibility; old installed links and bookmarks route to [https://lvzion.vercel.app/worship](https://lvzion.vercel.app/worship); Firebase data and the pre-cutover deployment remain recoverable; Vercel song delivery continues.
- Verify: final frozen-source reconciliation, backup restore evidence, privacy-safe parity report, explicit checks for scheduled Sheet sync, Signal Vercel delivery, ICS, public schedule, Firebase Hosting redirect, installed PWA link, bookmark, Vercel Worship, rollback deployment, and post-redirect monitoring receipts.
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
- Administrator module APIs: list, create placeholder, update metadata, reorder, archive, and restore.
- Administrator account APIs: directory, profile correction, suspension and reactivation, transfer preview and apply, deletion-request handling, active sessions, and audit history.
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
- Required pre-implementation adversarial reviews are pending: Sol plan attack and independent Opus plan attack. Section 1 cannot start until both are resolved in this Build log.
- A read-only Luna topology review completed. Accepted findings: keep one Luna writer per section, keep Sections 7 and 8 sequential despite separate repositories, preserve centralized auth and the existing support-request workflow, correct the PWA source path to `src/app/manifest.ts`, and require exact-path authorization before any Section 9 defect fix.
- The first independent Opus launch failed before review because the local Claude CLI is signed out. No plan content was exposed to a running reviewer. Opus review remains pending and must be retried only after Anthony signs in.
- Anthony completed persistent Claude CLI authorization. A second isolated Opus 5 high attempt received a 687-line verdict-sanitized plan payload and a verdict-neutral brief. The sanitized plan hash was `b54fefd85001f23c8b78630613c84b3fc03664119856b7b0f14c24bc7d7ada22`; the self-contained wrapper hash was `828276d908d1d508cf52eeaf55da3afe641f07fae1aac496b8e75237d1171363`.
- That Opus process exited successfully but returned no plan findings or verdict. It attempted prohibited workspace inspection despite write and read tools being disabled, so the result is invalid and is not an approval. The reviewer made no project or Git changes. Per the review contract, no automatic retry was launched. Independent Opus review remains pending until Anthony authorizes one revised attempt.
- The required Sol adversarial attack completed with `BLOCKED`. Every substantive finding was accepted into this revision: canonical project pointers and a non-production branch contract; separate design direction and prototype sections; a compile-time route registry and access precedence; a separate transfer section with a transfer matrix, lock order, stale-preview rule, idempotency, and rollback; separate support security and UI sections with a 15-minute default-deny read-only policy; a field-level Firebase authority matrix and freeze-first cutover; separate readiness and production release sections; corrected agent capabilities; narrow defect capsules; exact named verification tests; and the npm cache prefix.
- The non-production branch `codex/lv-zion-app` was created from baseline `4cf27b1efe4ed8433cb54a4d59fe77b7ef205f68`. It does not deploy production.
- Canonical planning commit `d206e88` was pushed to `origin/codex/lv-zion-app`. It contains this plan plus the AGENTS, HANDOFF, and README pointers. No `main` push or production deployment occurred.
- The only remaining pre-implementation blocker is the independent Opus attack after Claude sign-in. Section 1A cannot start until its findings are resolved in this Build log.

### Section status

- Section 1A: blocked pending independent Opus plan attack
- Section 1B: pending Section 1A and Anthony's direction choice
- Section 2: pending Section 1B
- Section 3: pending Section 2
- Section 4: pending Section 3
- Section 4B: pending Section 4
- Section 5A: pending Section 4B
- Section 5B: pending Section 5A
- Section 6: pending Section 5B
- Section 7: pending Section 6
- Section 8: pending Section 7
- Section 9A: pending Section 8
- Section 9B: blocked pending Section 9A `READY_NOT_RELEASED` and Anthony's explicit production-release authorization
- Section 10: blocked until Anthony explicitly authorizes the Firebase redirect after Section 9B stability evidence
