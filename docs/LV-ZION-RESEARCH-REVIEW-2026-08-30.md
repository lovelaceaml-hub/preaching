# LV Zion App research and review record

Date: August 30, 2026

Status: pre-implementation planning gate only. No implementation section is
complete because of this record.

## Executive summary

This record consolidates the static source sweep, the prior foreign-key and
identity-carrier inventory, the accepted controller decisions, and the Terra
challenge requirements for the remaining LV Zion App plan. It is the durable
research reference for Sections 4A through 10.

The active implementation contract is:

- Root Sol coordinates user communication, planning, architecture, scope,
  integration, oversight, evidence inspection, and review routing. Root Sol
  remains controller-only, plans, inspects evidence, and reviews. Root Sol
  never implements or owns project, Git, release, feature-flag, monitoring,
  cutover, or production mutations.
- Luna Max `executor_luna` is the sole implementation, verification,
  documentation-mutation, Git, release, migration, feature-flag, monitoring,
  and cutover lane. Root Sol remains controller-only. Sol and Terra may plan,
  research, coordinate, review, and challenge, but never write or operate
  production. Current reset availability is 99 percent, so no under-40
  restriction is active. Below 40 percent, Sol returns to planning,
  architecture, coordination, and review only, and Terra returns to read-only
  review and challenge only. A Terra reviewer-role assignment is always
  read-only. Shared migrations, schemas, interfaces, call sites, Git
  integration, and production operations remain sequential under one Luna Max
  owner.
- No fallback to Luna high is authorized. If Luna Max is unavailable, retry or
  wait for Luna Max; do not silently substitute another implementation lane.
- Claude is usage-gated and may be used at most three times in this plan, only
  after Section 4B for administrator and transfer security, after Section 5A
  for support security, and after Section 9A for cumulative readiness. No
  per-section Claude review is mandatory.
- Anthony's August 30 instruction authorizes bounded assigned implementation
  and operations agents to finish every remaining plan section and all named
  in-scope project mutations, including section commits, final merge and push,
  production migrations and deployments, production release after every gate,
  sequential high-risk feature enablement after stability gates, monitoring
  operations, and deferred redirect or cutover mutations after parity gates.
  It never assigns mutation work to root Sol and does not waive backup,
  privacy, reconciliation, review, verification, or monitoring gates.
- Production remains unchanged during this research sweep. The research-sweep
  baseline was branch `codex/lv-zion-app` at `2683e7054aec20ebf18b08fe02b9118e91973ded`.
  The current planning baseline is branch `codex/lv-zion-app` at HEAD
  `94a7020c19db0a92728161528d5e57b5ebb347e1`.

Fast-mode capacity and ownership:

- Up to 10 Sol agents, 20 Terra agents, and 100 Luna agents may be used,
  subject to the platform hard cap of 100 total active agents including root.
  Root counts toward both the Sol maximum and the total. These are maxima, not
  a requirement to fan out.
- Independent lanes and disjoint-path lanes may parallelize. Shared schemas,
  interfaces, Git, migrations, deployments, release, feature flags,
  monitoring, cutover, and other production operations remain sequential under
  one Luna Max owner. Sol and Terra lanes are read-only planning, research,
  coordination, review, or challenge lanes. The separate Sol and Terra
  40 percent weekly-availability guards apply to their allowed read-only work.

The highest-risk findings are the account-lifecycle and transfer boundaries,
source freeze coverage, identity carriers without foreign keys, lock-order
interactions across Partner, Worship, and Rooms, the irreversible legacy
delete route, and test harness protection from inherited production database
configuration. Every finding has one owning section in the revised plan.

## Controller-approved correction ledger

- Section 4A: the shared foundation remains in progress, pending implementation and review. After its freeze, one sequential Luna Max owner handles four disjoint capsules in order: password asset, auth and outbox, admin account domain, then one integration owner. The password contract is 15 to 128 Unicode scalar values, rejects unpaired surrogates, stores the exact original, screens `NFC(lowercase(NFC(original)))` against the whole-secret official pinned SecLists 100,000 common-password asset, uses lazy server-only binary search, records provenance and third-party notice, avoids NFKC, substrings, and raw corpus storage, fails closed only on new-password setters, and leaves legacy sign-in unchanged. Canonical outbox events are `email_verification_initial`, `email_verification_resend`, `password_reset_request`, `password_reset_completed`, `email_change_old_approval`, `email_change_new_verification`, `email_change_completed_old_notice`, `email_change_completed_new_notice`, `email_address_claim_notice`, `account_recovery`, and `account_lifecycle_notice`. Tokens use HMAC-SHA256 with `lv-zion-email-token:v1:<purpose>:<stable-row-id>`, a 32-byte minimum versioned key, two-minute claim recovery, ten-minute sending timeout to `unknown`, retries at 1, 2, 5, and 10 minutes for at most five attempts, terminal transitions wiping encrypted recipient and token material immediately, minimal metadata retained for at most 30 days and then purged. Public verification keeps the exact 202 timing boundary and explicit resend. Email change approves the old address before verifying the new address. Recovery accepts the body only after fragment stripping, and password reset signs out and enqueues the owner notice. Passed-client-only transaction idempotency uses a 32-byte fingerprint, exact safe response and status replay for the same key and fingerprint, 409 for changed fingerprints or processing, and no nested pool. The admin domain requires frozen foundation exports, a domain-idempotency HTTP option that retains same-origin checks, invitation revision and durable delivery events, one `account_revision` owner, safe DTOs, current-session authority, last-admin protection, no permanent deletion, URL-safe IDs, PostgreSQL-only canonical routes, and zero Preaching activation. Strict legacy route retirement and integration ownership are implemented in the current tree but Section 4A is not complete. The password bundle checker and Next tracing guarantee are required before password or authentication consumers are integrated and before the first authentication implementation capsule, rerun after any password consumer or Next tracing change, and are not retroactive to the already-started foundation lifecycle capsule.
- Section 4A event-semantics correction: self-service reset signs the actor out, clears current and legacy cookies, and enqueues tokenless `password_reset_completed` after commit. `account_recovery` is exclusively token-bearing administrator- or leader-issued recovery delivery, never self-service reset. `email_address_claim_notice` is tokenless. Invitation delivery is not part of the frozen Partner outbox event union; the later Administrator domain must retain and harden the existing invitation delivery ledger or return for explicit schema/event expansion, and must not overload any authentication outbox event. All other canonical event names remain unchanged.
- Section 4B: one sequential Luna Max owner prepares migration `045_account_transfers.sql` with exhaustive foreign-key and non-foreign-key identity-carrier inventory, a static completeness gate, source freeze, journal, credentials never moving, role end and create, informational redirect only, stale-safe reversal, and real PostgreSQL contention evidence. Active or pending Rooms reservations are manual-review blockers. `rooms_calendar_exports` is immutable historical evidence with no secret token; preserve its source `user_id`; never move or replace.
  No revoke or reissue is permitted for that historical row. Lock order is app-admin quorum advisory lock when relevant, sorted authority advisory locks, sorted source and destination profiles, current-state rows, parents before children, journaling and revocation, then tombstone last.
- Section 4C: split the browser guard into 4C0, Administrator shell and directory into 4C1a, account detail and lifecycle into 4C1b, and transfer and reversal into 4C2. Use URL-addressable route links rather than APG tabs, persist only validated non-PII state, and fall back safely for invalid or unauthorized state. Add explicit recovery target, pending verification, effective access sources and denials, non-destructive deletion review, saved-but-refresh-failed state, focus lifecycle, contrast, 44px targets, 390 x 844, 1440 x 900, 320 CSS pixels, 200 percent text, keyboard, back, refresh, bookmark, and fictional fixtures. No global member rail or bottom bar is authorized. Section 4C0 owns the initial shared browser guard before any 4C browser run, Section 6A revalidates it before its own browser work, and Section 9A runs the cumulative final guard.
- Sections 5A and 5B: 5A waits for completed, reviewed, committed 4A, 4B, and 4C and migration `046_admin_support_sessions.sql` follows 045. The dual principal is the exact current-session app-admin actor and ordinary-member subject; administrator targets are denied and coordinator subjects lose coordinator and admin capability in the support projection. Use a separate hash-only 15-minute `SameSite=Strict` cookie with no URL, body, storage, or cache token, one active session per actor, five successful rolling-24-hour actor-target starts, a 30-minute cooldown, failed starts excluded from the success quota, transport throttles, database clock, and no idle timeout. The exact positive allowlist covers start, context, exit, home, Worship, Rooms, activity, the dedicated read-only module-access explanation support facade, the dedicated support facades for those member views, and actor logout only; generic module and Administrator APIs are denied. Direct Worship and Rooms APIs, all mutations, and Preaching are denied. Every disclosure is committed to audit, and start atomically creates session, permanent event, and member activity. 5B uses an explicit start panel, persistent read-only banner with exact identities, reason, and expiry, always-visible exit, allowed navigation only, no target browser storage or cache, and multi-tab, back, refresh, PWA, expiry, focus, accessibility, and frozen viewport checks.
- Sections 6B and 6A: run 6B, then 6A, then 7, then 8. 6B is a complete static operator orientation and plans `docs/OPERATIONS-RUNBOOK.md`, reconciling README, CURRENT-CONTRACT, HANDOFF, SETUP-GUIDE, USER-MANUAL, and TROUBLESHOOTING. Use only `CURRENT PRODUCTION`, `BRANCH ONLY`, `DEFAULT OFF`, `PLANNED`, and `CLOSED`. The exactly 13 bounded Firebase rows are `schedule`, `app/members`, `app/settings`, `app/departments`, `app/nameMap`, `app/songSettings`, `app/presiders`, `tokens`, `requests`, `songStats`, `setlists`, `sent`, and `pulse`. Use repository and configuration evidence only, never live Firebase metadata; counts are `not measured` and live metadata is `not queried`. Preaching current-facing instructions are closed or Coming soon. Before Section 7, 6A shows Worship sync, mapping, and correction freshness as `unknown` or `not configured`, uses a safe operations DTO and URL-addressable Administrator areas, and makes no Firebase calls. It records truthful Rooms fixes, the private-pilot `VERCEL_ENV` guard, source and freshness UI, and no Firebase calls. The exact Preaching-only closure inventory is limited to legacy Partner pages and APIs for assignments, availability, calendar, calendar export, calendar feed, contacts, group join links, join applications, leaders, locations, ministry, planning weeks, preaching profile, reminders, self assignments, suggestions, and Twilio. Shared auth, account, admin, support, notification, recovery, invitation, and organization routes remain open.
- Sections 7 and 8: migration `047_worship_firebase_sync.sql` owns exact raw-body HMAC ingestion, event and multipart snapshot modes, source sequence, staging, last-good adoption, manual mappings, and set-based SQL in one transaction with no automatic account or grant creation. Section 8 owns the separate Firebase sender repository, write-freeze controls, Signal sink separation, client freeze UI, service-worker retirement, retry and unknown outcome handling, source-only schedule reads, default-disabled behavior, narrow deployment, and no deployment before 9B. Preserve the existing `onScheduleWrite` hash and protected resources; only `functions:onVercelScheduleWrite` and `functions:worshipVercelReconcile` are later in scope.
- Section 8B: migration `048_worship_authority.sql` owns the Worship source and transition ledger, exact management routes with expected revision and idempotency, regular and extra services, Media, Parking, Offering, choir song, publish, edit, cancel, rollback, history, and audit. Split privileged bundles, remove the initial private request waterfall, scope offline state and drafts by actor, organization, department, and version with TTL and logout or account-switch clearing, preserve truthful offline and focus behavior, and keep Firebase authoritative until reviewed cutover. Automatic rollback is allowed only before a later Vercel-authored revision; afterward freeze and reconcile.
- Section 9A: use sequential gates 9A.1 test boundary and synthetic scope, 9A.2 migration, real PostgreSQL, backup, and rollback, 9A.3 browser, accessibility, PWA, fidelity, and performance, and 9A.4 immutable candidate and reviews. One Luna Max writer is sequential, with no fallback and no Sol or Terra writer. Classified release-only tests exclude Preaching functionality while proving closure. Every launcher sanitizes environment, rejects all database aliases and production markers, uses a fresh temp database and one worker, rejects `process.env` spreading and fixed SQLite, and avoids `networkidle`. Artifacts use a unique mode-0700 `/private/tmp/lv-zion-9a-<run-id>/` directory only. Use fictional fixture provenance, real loopback PostgreSQL `lv_zion_9a_*`, PGlite only as support, expanded nonzero synthetic backup coverage, additive rollback truth, actual fidelity within the frozen 1 percent ceiling, and physical VoiceOver and TalkBack evidence. Budgets are LCP p75 <=2500ms, INP p75 <=200ms, CLS p75 <=0.1, dynamic TTFB p95 <=800ms, primary data p75 <=1500ms, initial JS <=300KiB, initial transfer <=2MiB, load p95 <=1200ms, slowdown <=2.0, 50 concurrent requests, cold start <=1500ms, zero duplicate initial private requests, and private waterfall depth <=1. Both repositories require privacy, secret, and dependency scans. Missing loopback PostgreSQL or TalkBack blocks readiness. The final unchanged manifest receives Sol review, fresh Terra challenge, and the one authorized Claude or Opus checkpoint. The only final state is `READY_NOT_RELEASED`.
- Sections 9B, 9C, and 10: 9A adds a tested Supabase Management API production migration executor with non-network prepare and Section 9B-only apply, exact candidate manifest and fresh backup receipt, ordered checksums, advisory lock, ledger, and redacted output. Before 9B, record privacy-safe production smoke identities or fixtures and a current documentation-only deployment-skip or non-deploying release-evidence mechanism as evidence tasks, not another general approval. One Luna Max release owner handles Git, Management API migrations, Vercel, and only the two exact Firebase functions; flags remain off. Monitor T0, +15m, +1h, +6h, +12h, and +24h, and roll back Vercel and sender on specified triggers while keeping additive schema. After 24 stable hours, 9C enables support, proves its smoke, proves its kill switch, restores only after success, then repeats for transfers, with no real support or transfer and Worship authoring off, followed by another 24-hour stability gate. Section 10 then requires zero unresolved mappings and a fresh backup, freezes Firebase UI writes, scheduled Sheet synchronization, and only the Firebase Signal sink while Vercel sink and announcement continue, sends the final full projection and proves parity, transactionally switches authority from Firebase to Vercel while authoring remains off, then enables Worship authoring, verifies a privacy-safe Vercel-authored write, and deploys only reviewed `/` and `/index.html` 302 redirects. Retain ICS, manifest, service worker, icons, functions, and the Firebase project and database. Monitor 24 hours, then disable bridge. A Vercel-authored write requires freeze and reconciliation, never automatic authority rollback.

## Explicit exclusions

This sweep did not access a database, production runtime, Firebase, Vercel,
secrets, real member records, or a live member account. It did not edit source
code, migrations, tests, configuration, Git state, deployments, flags, or
production data. It did not open Preaching functionality, redesign the
Worship or Rooms modules, modify the Firebase sender, or change the two
protected untracked plans:

- `/Users/anthony/Projects/preaching/docs/PLAN-ENTRY-REPAIR-BACKUP-RECEIPTS.md`, SHA-256 `64b80780e6e2ce92694d8ac22a4a58326da3c133283a15eb40a010f56f18293d`
- `/Users/anthony/Projects/preaching/docs/PLAN-WORSHIP-PARKING-OFFERING.md`, SHA-256 `fb354f2f6da8d49d88ac339a65a6ec99fe439b7a4de77f4e5bf50363158ee96d`

All evidence used here came from static repository files, migration source,
existing tests and types, fictional fixtures, and the owner-authorized
planning record. No member names, contact details, credentials, tokens, raw
exports, or secret values were recorded.

## Source ledger

The following primary sources were checked on August 30, 2026. They are
references for the decisions below, not permission to broaden the plan.

| Area | Primary source | Use in this plan |
|---|---|---|
| WCAG | [W3C Web Content Accessibility Guidelines 2.2](https://www.w3.org/TR/WCAG22/) | Testable requirements for contrast, resize, reflow, keyboard access, focus, authentication, status messages, and error prevention. |
| ARIA patterns | [W3C WAI ARIA Authoring Practices Guide](https://www.w3.org/WAI/ARIA/apg/) | Dialog, menu, tabs only where semantically justified, disclosure, focus, and live-region patterns. |
| Apple | [Apple Human Interface Guidelines accessibility](https://developer.apple.com/design/human-interface-guidelines/accessibility/) | VoiceOver, touch, focus, motion, legibility, and platform behavior for iPhone and installed-app checks. |
| Android | [Android accessibility guidance](https://developer.android.com/guide/topics/ui/accessibility) | TalkBack, touch target, content description, focus, and platform accessibility checks. |
| MDN accessibility | [MDN Accessibility](https://developer.mozilla.org/en-US/docs/Web/Accessibility) | Semantic HTML, accessible widgets, mobile accessibility, keyboard behavior, and status communication. |
| OWASP ASVS | [OWASP Application Security Verification Standard](https://owasp.org/www-project-application-security-verification-standard/) | Server-side authorization, session, input, logging, data protection, and verification structure. |
| OWASP authentication | [OWASP Authentication Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html) | Password, recovery, timing equivalence, session invalidation, enumeration resistance, and abuse controls. |
| NIST identity | [NIST SP 800-63B](https://pages.nist.gov/800-63-4/sp800-63b.html) | Password and authenticator lifecycle, recovery, verifier behavior, and compromise-resistant handling. |
| HTTP rate limits | [RFC 6585](https://www.rfc-editor.org/rfc/rfc6585) | 428 stale-precondition and 429 rate-limit response semantics, including non-cacheable responses. |
| PWA | [web.dev Learn PWA](https://web.dev/learn/pwa/) | Installability, service worker boundaries, offline behavior, and update expectations. |
| Next.js | [Next.js App Router documentation](https://nextjs.org/docs/app) and [Next.js caching documentation](https://nextjs.org/docs/app/building-your-application/caching) | Server and client boundary, route behavior, cache invalidation, dynamic data, and build-time versus request-time state. |
| Cache API | [MDN Cache](https://developer.mozilla.org/en-US/docs/Web/API/Cache), [MDN CacheStorage](https://developer.mozilla.org/en-US/docs/Web/API/CacheStorage), and [MDN Progressive Web Apps](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps) | Explicit cache names, safe public-only cache scope, account switching, stale data labels, and cleanup. |
| Form errors | [GOV.UK error message](https://design-system.service.gov.uk/components/error-message/) | Preserve entered values, connect errors to fields, explain recovery, and distinguish service failure from invalid input. |
| Persistent notices | [GOV.UK notification banner](https://design-system.service.gov.uk/components/notification-banner/) | Persistent support-mode and operational notices with readable status and no hidden critical content. |
| Alerts | [U.S. Web Design System alert](https://designsystem.digital.gov/components/alert/) | Consistent informational, warning, error, and success states that do not rely on color alone. |

These sources support the local product contract but do not turn local targets
into universal standards. In particular, WCAG does not prescribe a universal
16px body size or a universal 44px target for every control. Those are local
product targets recorded below.

## Typography and accessibility contract

The frozen target remains `LV-ZION-CURRENT-1B-20260828`, with phone `390 x 844`
and desktop `1440 x 900`. Preserve the selected Current LV Zion family, the LV
Zion wordmark, and the module-specific Worship and Rooms palettes and
typography exceptions. Do not normalize all tokens or remove material
gradients without a section-specific approved correction.

Product targets:

- Running prose is `1rem / 1.5`, with the same body size on phone and desktop,
  and a reading measure of about 60ch.
- Labels use `12 / 16` or `14 / 20` when their hierarchy requires it.
- Supplemental text is no smaller than `11 / 16`.
- Actions use `14-16 / 20-24` and preferred touch targets are `44 x 44` CSS
  pixels.
- Compact card summaries and privacy metadata may use the approved smaller
  text exception only when they remain legible, labeled, and not the sole
  carrier of meaning.

Required checks for every changed interactive surface:

- Semantic landmarks, correct heading order, visible labels, accessible names,
  status messages, error association, and no color-only meaning.
- Keyboard navigation, visible focus, focus restoration after dialogs and
  menus, inert background content, and no focus obscured by fixed navigation.
- Phone `390 x 844`, desktop `1440 x 900`, `320` CSS pixel reflow, 200 percent
  text resizing, orientation, reduced motion, and text-spacing checks.
- Loading, error, empty, success, retry, offline, and stale-data states where
  the surface can reach them. A failed request must not appear saved.
- Axe checks on the main, pending, error, offline, dialog, menu, and recovery
  states, using fictional fixtures.

## Compatible design options

The approved design direction is Current LV Zion. The following families remain
compatible because they preserve its calm service utility intent:

1. Quiet State Cards: short state summary, next action, and one explicit
   recovery path. Use for account, access, support, and sync states.
2. Operational Ledger: ordered rows with a clear scope, status, source, last
   update, and action. Use for Administrator lists, audit history, and sync
   runs.
3. Progressive Review: summary first, detail on demand, explicit collision or
   refusal reason, then one confirm action. Use for deletion review, transfer,
   support start, and cutover.

Administrator navigation uses URL-addressable route links or query links for
   meaningful sections. It does not use APG tabs as a substitute for
   navigation. Preserve the home launcher and frozen identity. Do not add a new
   global home rail or bottom bar. Any tab-like control inside one page must
   follow the appropriate APG pattern and preserve URL, back, refresh, and
   bookmark behavior.

## Navigation and PWA contract

- `LV Zion` remains the visible way home. `LV Zion App` remains the browser and
  installed-app product name.
- Meaningful Administrator areas have addressable links, stable query state,
  page titles, and usable back and bookmark behavior. A direct link must land
  on the same bounded area without relying on prior client state.
- The home launcher remains the first route. No new global navigation rail or
  bottom bar is added to solve Administrator navigation.
- Private account, support, transfer, and audit data never enters a service
  worker cache. Public Rooms and public schedule behavior retain their
  documented redaction boundary.
- Account-switch and logout paths clear or partition client drafts, caches,
  IndexedDB, local storage, and service-worker keys by account. A previous
  account's draft, activity, or support context must never appear after a
  switch.
- Offline screens preserve only the last known safe shell, identify stale
  data, avoid claiming a write succeeded, and provide retry or sign-in escape.
- Browser launchers use loopback, a fresh temporary database, one worker, and
  fail closed on `DATABASE_URL`, persistent SQLite paths, production hosts,
  aliases, or Vercel production markers.

## Registration, authentication, Administrator, and support policy

### Registration and authentication

The current product shape remains one username-or-email plus password form.
The following accepted policy belongs to Sections 3 and 4A and must not be
replaced by a new credential ceremony:

- Verification resend returns one constant acknowledgement to every caller,
  uses atomic supersession, applies independent IP and subject limits and a
  cooldown, and preserves the approved signup limits.
- Verification never grants a module. New accounts begin with zero grants and
  remain visibly pending until verified.
- New, signup, and reset passwords require at least 15 characters. Existing
  stored credentials remain valid until changed. Use a substantial
  privacy-safe common and compromised-password blocklist without logging the
  submitted password.
- Password reset revokes all sessions and ends at the sign-in page. It does
  not create a new session cookie. A recovery-success owner notification uses a
  durable post-commit or outbox path.
- Email change requires old-mailbox approval followed by new-mailbox
  verification. It does not create a generic step-up, passkey, PIN, or
  magic-link contract.
- Malformed URL fragments, path token exposure, delivery-state honesty,
  timing equivalence, suspension races, and session races are explicit tests.

### Administrator lifecycle

Section 4A uses the current session only and requires `requireAppAdmin` for
every `/api/partner/admin/*` operation. Every operation has a required reason,
server-side authorization, passed transaction client, last-administrator
protection, and an append-only PII-minimized lifecycle audit. The lifecycle
state is distinct from ordinary profile active or inactive state. The reachable
legacy irreversible delete route is disabled or replaced by a non-destructive
deletion review before the rest of lifecycle work is exposed.

### Support mode

Section 5A owns these exact defaults:

- Central path plus a positive method allowlist only. The administrator is the
  actor and the selected member is the subject. Administrator targets are
  denied.
- One active session per administrator, a 15-minute absolute lifetime, and no
  separate idle timeout.
- At most five successful creations per actor-target pair in a rolling 24
  hours, followed by a 30-minute cooldown. Failed starts are audited and
  rate-limited but do not count as successful creations.
- Store token hashes only. Create immediate member activity. Use permanent,
  PII-minimized append-only audit records. Do not send a separate email by
  default.
- Recheck the feature flag, administrator authority, target state, support
  state, expiry, rate limit, and allowlist on every request. Use `no-store`.
- Terminate on flag disable, expiry, logout, authority loss, administrator
  suspension, target suspension, target deactivation, or relevant role loss.
- Support has no credential access, write capability, lifecycle control,
  destructive action, or impersonating authentication cookie.

## Ranked code-review findings and owning sections

| Rank | Finding | Owner | Required evidence |
|---|---|---|---|
| P0 | Reachable legacy delete can irreversibly remove or redact account state without the new lifecycle contract. | Section 4A | Legacy route and service paths are disabled or replaced, all admin APIs require current-session `requireAppAdmin`, deletion review is non-destructive, and lifecycle audit is append-only. |
| P0 | Account transfer can orphan grants, roles, reservations, preferences, or queued work unless every writer observes source freeze and the transaction uses one lock order. | Section 4B | Matrix coverage, source-freeze rejection tests, lock-order and deadlock tests, stale preview, idempotency, rollback, and journal completeness. |
| P0 | Credentials, sessions, tokens, passkeys, PINs, push secrets, calendar/export secrets, and invitation secrets must never be rebound to the destination. | Sections 4A and 4B | Credential collision tests prove destination retention and source revoke; no secret values appear in output, logs, or journal. |
| P1 | Direct mutation of immutable scoped or global role identity violates migration triggers and history semantics. | Section 4B | End source appointment, create destination appointment, preserve actor history, and pass role, placement, supervisor, and last-admin tests. |
| P1 | Transfer matrix omitted active leader appointments, module denials, current availability/templates, reminders, event notifications, feeds, song visibility, presiders, open requests, suspensions, and denormalized identity carriers. | Section 4B | Durable matrix below and a static completeness test that fails on an unclassified FK, array, JSON, polymorphic, contact-hash, or free-text identity carrier. |
| P1 | Authentication verification and recovery can leak account existence or leave stale sessions and cookies. | Section 3 and Section 4A | Constant acknowledgements, timing-equivalent responses, independent limits, atomic supersession, session revocation, no-cookie reset end, and suspension race tests. |
| P1 | Test launchers may inherit `DATABASE_URL`, persistent SQLite paths, production hosts, or Vercel markers. | Sections 3, 4C0 through 4C2, 6A, and 9A | Section 4C0 owns the initial shared guard, Section 6A revalidates it before its browser work, and Section 9A runs the cumulative final guard. Each gate proves a fresh temporary database, one worker, production marker rejection, and environment-file suppression before browser tests. |
| P1 | Support mode can confuse actor and subject or expose a write or credential path. | Section 5A and Section 5B | Positive route/method allowlist, dual actor-subject audit, every denied route, expiry, cooldown, termination, and activity tests. |
| P1 | Firebase inventory or ingestion can expose names, credentials, or partial snapshots and replace last-good data. | Sections 6B and 7 | Metadata-only inventory, bounded HMAC staging, sequence and hash checks, partial cleanup, key rotation, and last-good preservation. |
| P1 | Rooms status can report Open after an initial failure or cache a failed TV result. | Section 6A | Initial failure, retry, response race, hydration, date and policy drift, and no-cache TV checks. |
| P1 | External Sheet workflows cannot be enclosed in a database transaction and can drift during transfer or cutover. | Sections 4B, 8B, and 10 | Pre and post revision checks, frozen source, parity hashes, manual review on drift, and no silent rollback across external side effects. |
| P2 | Administrator information architecture can use tabs that are not URL-addressable or lose state on refresh. | Sections 4C1a, 4C1b, and 4C2 | Route-link, query-link, direct URL, back, refresh, bookmark, and phone and desktop checks. |
| P2 | Existing design targets can be normalized or refreshed to hide regressions. | All UI sections | Frozen target integrity, explicit material-change reapproval, and accessibility-only deviation rule. |

## Complete duplicate-account transfer classification

The following matrix is the static source-of-truth inventory. It includes each
direct user/member/actor FK and each related current-state, credential,
notification, support, audit, history, invitation, or denormalized identity
carrier found in migrations 000 through 043. Migration 044 and 045 are planned
but absent from this baseline. Code consumers are named so implementation can
cross-check service queries and types.

Every migration filename below is shorthand for the exact absolute path
`/Users/anthony/Projects/preaching/migrations/partner/<filename>`. The line
ranges are from that file. Source consumer paths are written as absolute paths.

### Matrix legend

- `Move or merge` means active current state follows the destination only after
  table-specific uniqueness and scope checks.
- `Destination wins` means an equivalent destination row or field remains and
  a source-only non-credential value may fill an empty destination field.
- `Never move` means revoke, expire, or replace the source secret or session;
  never rebind its row to the destination.
- `Preserve actor` means retain the source ID because it records who acted.
- `Manual review` means no silent reassignment is allowed. Open workflows,
  ambiguous ownership, safety blockers, and external side effects use this
  class.
- `Tombstone` means the source profile becomes a non-authenticating lifecycle
  record with an informational redirect. It is never an authentication alias.

### Partner identity, authorization, scheduling, and support

| Migration and table/columns | Code consumer | Class | Collision and history rule | Concurrency concern |
|---|---|---|---|---|
| `000_base_schema.sql:11-18` `partner_profiles` | `/Users/anthony/Projects/preaching/src/lib/partner/service.ts:1655-1860` | Tombstone source, destination wins usable fields | Keep source lifecycle record and immutable informational redirect. | Lock both profiles by ascending ID, verify revisions, set source freeze first. |
| `000_base_schema.sql:20-24` `partner_identities.user_id` | `/Users/anthony/Projects/preaching/src/lib/partner/email-auth.ts:175-237,940-1111` | Move or merge only after provider and subject uniqueness; destination wins equivalent verified identity | Same verified email or provider subject stays destination. Keep source identity evidence. | Identity uniqueness races sign-in and transfer. Lock both profiles and identity rows. |
| `000_base_schema.sql:68-88` `partner_memberships.user_id`, `created_by` | `/Users/anthony/Projects/preaching/src/lib/partner/service.ts:408-541,4823-5160`; `/Users/anthony/Projects/preaching/src/lib/partner/ministry-service.ts:161-167` | Move or merge active membership; preserve creator | Destination wins an equivalent organization/group/unit membership. Ended rows and creator remain source. | Lock organization, membership, placement, and role rows in fixed order. |
| `000_base_schema.sql:95-110` `partner_leader_appointments.user_id`, `ended_by` | `/Users/anthony/Projects/preaching/src/lib/partner/service.ts:4823-5160` | Manual review or explicit move or merge; omitted from old matrix | Equivalent active appointment can destination-win only after scope and last-admin checks. Ended history stays source. | Competes with membership, placement, role, and last-admin locks. |
| `000_base_schema.sql:116-133` `partner_invitations.inviter_user_id`, `accepted_by_user_id`, `revoked_by_user_id` | `/Users/anthony/Projects/preaching/src/lib/partner/service.ts:1655-1860,4823-5160` | Preserve actor; cancel pending invitation addressed to source | Accepted and revoked evidence stays source. Pending source invitation is cancelled with reason. Recipient is contact data, not a direct user FK. | Lock invitation before acceptance or cancellation; reject acceptance after source freeze. |
| `000_base_schema.sql:138-147` `partner_sessions.user_id` | `/Users/anthony/Projects/preaching/src/lib/partner/service.ts:624-776,1061-1067`; `/Users/anthony/Projects/preaching/src/lib/partner/email-auth.ts:561-624` | Never move; revoke source sessions | Destination sessions are unchanged. Source session chain remains evidence. | Revoke under source lock and reject new authentication while frozen. |
| `000_base_schema.sql:151-163` `partner_availability.user_id`, `recorded_by_user_id` | `/Users/anthony/Projects/preaching/src/lib/partner/service.ts:5200-5580` | Move or merge current availability; preserve recorder | Destination wins equivalent current slot. Historical recorder stays source. | Lock authority then availability rows; include revision in preview. |
| `000_base_schema.sql:168-179` `partner_planning_weeks.published_by_user_id` | `/Users/anthony/Projects/preaching/src/lib/partner/service.ts:5200-5580` | Preserve actor | Published history never rewrites. | Reject source publish after freeze and lock planning row. |
| `000_base_schema.sql:182-200` `partner_assignments.created_by_user_id` | `/Users/anthony/Projects/preaching/src/lib/partner/service.ts:6012-6508` | Preserve actor | Assignment ownership follows members, not creator. | Existing trigger uses user authority then assignment; transfer must pre-lock compatibly. |
| `000_base_schema.sql:204-224` `partner_assignment_members.user_id`, `recorded_by_user_id` | `/Users/anthony/Projects/preaching/src/lib/partner/service.ts:6012-6508`; `/Users/anthony/Projects/preaching/src/lib/partner/ministry-service.ts:1052-1202` | Move or merge active member; preserve recorder | Destination wins equivalent active member. Old recorded evidence remains source. | `006_backfill_constraints_and_server_only_access.sql:86-140` locks user authority then assignment. |
| `000_base_schema.sql:230-245` `partner_audit_events.actor_user_id` | `/Users/anthony/Projects/preaching/src/lib/partner/service.ts:7939-8173` | Preserve actor | Never substitute destination. | Audit insert must reject frozen source; transfer journal is separate. |
| `001_identity_and_authorization.sql:7-30` `partner_roster_placements.user_id`, `created_by_user_id`, `ended_by_user_id` | `/Users/anthony/Projects/preaching/src/lib/partner/service.ts:4380-4760,4823-5160` | Move or merge active placement; preserve actors | Destination wins same scope. Ended placement history stays source. | Membership and placement validation must run under locks. |
| `001_identity_and_authorization.sql:36-80` `partner_scoped_role_appointments.user_id`, `appointed_by_user_id`, `ended_by_user_id` | `/Users/anthony/Projects/preaching/src/lib/partner/service.ts:4380-4760` | Move or merge through end/create if needed; preserve actors | Destination wins equivalent scoped role. Direct identity mutation must not bypass placement validation. | Trigger at `001:82-114` requires active matching placement; lock placement first. |
| `001_identity_and_authorization.sql:139-164` `partner_global_role_appointments.user_id`, `appointed_by_user_id`, `ended_by_user_id` | `/Users/anthony/Projects/preaching/src/lib/partner/service.ts:4380-4760` | Move or merge only through end/create; preserve actors | Destination wins equivalent role. Source appointment remains history. | Immutable trigger at `001:208-231` rejects user, role, supervisor, started_at, or appointed_by changes. |
| `002_webauthn_sessions_and_recovery.sql:6-29` `partner_webauthn_credentials.user_id`, `revoked_by_user_id` | `/Users/anthony/Projects/preaching/src/lib/partner/service.ts:1655-1860`; `/Users/anthony/Projects/preaching/src/lib/partner/enrollment.ts:172-244` | Never move; revoke source passkeys | Destination passkeys stay. Source credential is never attached to destination. | Lock credentials and sessions before tombstone and reject new authentication. |
| `002_webauthn_sessions_and_recovery.sql:35-55` `partner_webauthn_challenges.user_id`, `session_id` | `/Users/anthony/Projects/preaching/src/lib/partner/enrollment.ts:60-171`; `/Users/anthony/Projects/preaching/src/lib/partner/email-auth.ts:940-1111` | Never move; expire source challenge | Challenge evidence is not a destination credential. | Lock challenge and session before expiration. |
| `002_webauthn_sessions_and_recovery.sql:61-84` `partner_recovery_tokens.target_user_id`, `issued_by_user_id`, `revoked_by_user_id` | `/Users/anthony/Projects/preaching/src/lib/partner/recovery.ts:19-125` | Never move; revoke source recovery tokens; preserve issuer and revoker | Destination recovery configuration wins. Open source tokens are revoked. | `recovery.ts:88-125` locks token and enrollment rows; token accept must fail after freeze. |
| `002_webauthn_sessions_and_recovery.sql:158-174` `partner_restricted_enrollment_sessions.user_id`, invitation and recovery token FKs | `/Users/anthony/Projects/preaching/src/lib/partner/enrollment.ts:60-171` | Never move; expire source enrollment session | Invitation and token history remains source. | Lock enrollment, invitation, and token before revoke. |
| `002_webauthn_sessions_and_recovery.sql:180-188` `partner_auth_bootstrap_state.consumed_by_user_id` | `/Users/anthony/Projects/preaching/src/lib/partner/enrollment.ts:60-171` | Never move active bootstrap authority; preserve consumed actor | Do not make source bootstrap state usable by destination. | Freeze source before consume. |
| `003_contacts_rate_limits_and_sharing.sql:6-33` `partner_phone_identities.user_id`, `bound_by_user_id`, `replaced_by_identity_id` | `/Users/anthony/Projects/preaching/src/lib/partner/texting.ts:266-430` | Move or merge unique active phone; destination wins collision; preserve bound and replacement history | Duplicate normalized phone stays destination. Revoke source active identity if equivalent exists. | Unique phone and active-user indexes race verification and replacement. |
| `003_contacts_rate_limits_and_sharing.sql:41-52` invitation contacts and `invitation_id` | `/Users/anthony/Projects/preaching/src/lib/partner/service.ts:1655-1860` | Cancel pending source-addressed invitation; preserve accepted or revoked evidence | Contact hash and delivery data are not a new identity. | Lock invitation and referenced account before cancellation. |
| `003_contacts_rate_limits_and_sharing.sql:60-80` `partner_auth_attempts.user_id`, `credential_id` | `/Users/anthony/Projects/preaching/src/lib/partner/service.ts:1655-1860` | Never move; revoke or retain evidence | No credential linkage is rebound. | Reject new attempts under source freeze before cleanup. |
| `003_contacts_rate_limits_and_sharing.sql:104-116` `partner_share_events.actor_user_id`, invitation and recovery token FKs | `/Users/anthony/Projects/preaching/src/lib/partner/service.ts:7939-8173` | Preserve actor and event evidence | Never rewrite actor or token relation. | Append-only event insert rejects frozen source. |
| `004_availability_suggestions_and_assignment_history.sql:7-63` `partner_availability_week_revisions.user_id`, `updated_by_user_id` | `/Users/anthony/Projects/preaching/src/lib/partner/service.ts:5200-5580` | Move or merge current revision; preserve updater | Destination wins equivalent current revision. Old revisions remain source evidence. | Lock revision rows and reject stale opaque preview. |
| `004_availability_suggestions_and_assignment_history.sql:26-54` `partner_availability_history.target_user_id`, `actor_user_id`, `revision_id` | `/Users/anthony/Projects/preaching/src/lib/partner/service.ts:5200-5580` | Preserve historical subject and actor | Never rewrite target or actor. | Append-only history insert rejects frozen source. |
| `004_availability_suggestions_and_assignment_history.sql:151-187` `partner_suggestion_runs.actor_user_id`, `first_user_id` | `/Users/anthony/Projects/preaching/src/lib/partner/service.ts:6012-6322` | Preserve actor and candidate evidence; open source workflow is manual review | Recompute any destination suggestion instead of rewriting a run. | Lock run and child items before journal. |
| `004_availability_suggestions_and_assignment_history.sql:277-312` `partner_suggestion_items.decision_by_user_id`, `locked_by_user_id`, `member_ids`, `expected_assignment_versions` | `/Users/anthony/Projects/preaching/src/lib/partner/service.ts:6012-6322` | Preserve actors and denormalized evidence; pending source item is manual review or recompute | Never rewrite array or JSON evidence. | Arrays and JSON bypass FK locks; hash them into preview revision. |
| `004_availability_suggestions_and_assignment_history.sql:357-370` `partner_suggestion_item_members.user_id` | `/Users/anthony/Projects/preaching/src/lib/partner/service.ts:6012-6322` | Move or merge only after recompute; otherwise manual review | Destination wins equivalent pending candidate. Old item remains evidence. | Lock item, members, and assignment versions parent first. |
| `004_availability_suggestions_and_assignment_history.sql:372-385` `partner_suggestion_bridge_groups.acknowledged_by_user_id` | `/Users/anthony/Projects/preaching/src/lib/partner/service.ts:6012-6322` | Preserve actor | No rewrite. | Serialize acknowledgment with item and run locks. |
| `004_availability_suggestions_and_assignment_history.sql:415-433` `partner_suggestion_item_actions.actor_user_id` | `/Users/anthony/Projects/preaching/src/lib/partner/service.ts:6012-6322` | Preserve actor | No rewrite. | Reject append after source freeze. |
| `004_availability_suggestions_and_assignment_history.sql:557-602` `partner_assignment_versions.actor_user_id`, `partner_assignment_seat_versions.user_id` | `/Users/anthony/Projects/preaching/src/lib/partner/service.ts:6012-6508` | Preserve historical versions; current seat requires explicit move or merge | Do not rewrite old seat versions. Create a new destination version for current state. | Lock assignment before version and seat rows. |
| `005_launch_workflows.sql:7-55` template revisions, templates, and confirmations with `user_id` and `actor_user_id` | `/Users/anthony/Projects/preaching/src/lib/partner/service.ts:5200-5894` | Move or merge current template and confirmation; preserve actors | Destination wins equivalent current state. Old revisions remain source. | Lock authority and template revision rows. |
| `005_launch_workflows.sql:69-73` `partner_member_location_favorites.user_id`, `removed_by_user_id` | `/Users/anthony/Projects/preaching/src/lib/partner/service.ts:5200-5894` | Move or merge preference; preserve removal actor | Destination wins same location. | Lock unique user/location rows. |
| `005_launch_workflows.sql:85-91` `partner_location_requests.requested_by_user_id`, `reviewed_by_user_id` | `/Users/anthony/Projects/preaching/src/lib/partner/service.ts:5200-5894` | Pending source request manual review or cancel; preserve actors | Closed request history stays source. | Lock request before review or transfer. |
| `005_launch_workflows.sql:128-153` assignment location changes and member confirmations actor columns | `/Users/anthony/Projects/preaching/src/lib/partner/service.ts:6012-6508` | Preserve actors | No rewrite. | Assignment lock precedes history insert. |
| `005_launch_workflows.sql:166-184` `partner_contact_preferences.consent_recorded_by_user_id` | `/Users/anthony/Projects/preaching/src/lib/partner/texting.ts:266-430` | Move current contact preference with destination contact; preserve consent actor | Destination contact wins. | Resolve contact collision before reminder locks. |
| `005_launch_workflows.sql:190-274` `partner_reminder_jobs.user_id` and delivery/webhook rows | `/Users/anthony/Projects/preaching/src/lib/partner/texting.ts:696-826,884-970` | Move pending job only if safe to cancel and recreate; preserve delivery history | Sent delivery and webhook evidence stay source. Source pending job must not deliver. | Queue claim uses `SKIP LOCKED`; transfer must claim or mark under lock and be worker-aware. |
| `005_launch_workflows.sql:293-296` capacity warning override actor columns | `/Users/anthony/Projects/preaching/src/lib/partner/service.ts:6012-6508` | Preserve actors | No rewrite. | Lock location and assignment before journal. |
| `007_phone_verification.sql:6-14` `partner_phone_verification_attempts.user_id` | `/Users/anthony/Projects/preaching/src/lib/partner/texting.ts:266-430` | Never move; expire or retain evidence | No destination rebinding. | Lock attempts before phone merge. |
| `010_region_favorites.sql:8-12` `partner_member_region_favorites.user_id`, `removed_by_user_id` | `/Users/anthony/Projects/preaching/src/lib/partner/service.ts:5200-5894` | Move or merge preference; preserve removal actor | Destination wins duplicate region favorite. | Lock unique user/region rows. |
| `013_management_titles_and_pin_access.sql:43-56` `partner_pin_credentials.user_id` | `/Users/anthony/Projects/preaching/src/lib/partner/service.ts:1655-1860,624-776` | Never move; revoke source PIN | Destination keeps its own credential. | Revoke under source authority lock. |
| `014_identity_sessions_and_invitation_delivery.sql:92-100` `partner_mutation_requests.actor_user_id` | `/Users/anthony/Projects/preaching/src/lib/partner/idempotency.ts:21-129` | Preserve idempotency and actor history | Do not delete as source cleanup. Use a dedicated transfer key. | Key hashes revision, source, destination, reason; same key replay returns prior result, different parameters return 409. |
| `015_support_deletion_and_tombstones.sql:8,41,45,49,57` deletion actor columns and tombstones | `/Users/anthony/Projects/preaching/src/lib/partner/service.ts:1655-1860` | Preserve deleter; tombstone source | Never rewrite deleted_by. Tombstone is not auth. | Insert tombstone last. |
| `015_support_deletion_and_tombstones.sql:65` `partner_support_requests.requester_user_id` | `/Users/anthony/Projects/preaching/src/lib/partner/support.ts:185-365` | Preserve historical requester | Do not use deletion behavior that nulls requester. | Lock requests after profiles; reject source updates. |
| `016_preaching_companion.sql:7-122` ministry contacts owner, collaborators, reports, report members, events, and linked contacts | `/Users/anthony/Projects/preaching/src/lib/partner/ministry-service.ts:136-167,262-293,349,1052-1202`; `/Users/anthony/Projects/preaching/src/lib/partner/member-preaching-service.ts:38-163` | Move or merge current owner/collaborator/report membership; preserve all report and event actors | Destination wins duplicate current collaboration. Open workflow is manual review. History remains source. | Lock contact/report parent before child rows. |
| `018_preaching_counts.sql:9` `partner_preaching_count_events.actor_user_id` | `/Users/anthony/Projects/preaching/src/lib/partner/member-preaching-service.ts:38-163` | Preserve actor | No rewrite. | Append-only count event rejects frozen source. |
| `019_seven_day_member_scheduling.sql:25-29` `partner_availability_preferences.user_id`, `updated_by_user_id` | `/Users/anthony/Projects/preaching/src/lib/partner/service.ts:5200-5894` | Move or merge current preference; destination wins equivalent; preserve updater | Historical updates stay source. | Lock preference and revision. |
| `019_seven_day_member_scheduling.sql:40` `partner_assignments.leader_reviewed_by_user_id` | `/Users/anthony/Projects/preaching/src/lib/partner/service.ts:6012-6508` | Preserve reviewer | No rewrite. | Lock assignment before review write. |
| `019_seven_day_member_scheduling.sql:48-67` `partner_notifications.recipient_user_id` | `/Users/anthony/Projects/preaching/src/lib/partner/service.ts:7939-8173` | Preserve event recipient; not a preference | Never rewrite recipient. A destination notice must be a new provenance-bearing event. | Queue insertion and delivery race transfer. |
| `020_member_profile_calendar_and_contact_defaults.sql:15-23` `partner_member_preaching_profiles.user_id` | `/Users/anthony/Projects/preaching/src/lib/partner/member-preaching-service.ts:38-163` | Move or merge current profile; destination wins non-empty equivalent fields | Source fills only empty non-credential destination fields. | Lock profile rows and include row revision. |
| `020_member_profile_calendar_and_contact_defaults.sql:27-35` `partner_calendar_feeds.user_id` | `/Users/anthony/Projects/preaching/src/lib/partner/calendar-feed.ts:41-142` | Never move secret-bearing feed; revoke source and issue new destination feed | Never copy token or hash. | Lock feed and revoke before tombstone. |
| `021_reusable_group_join_links.sql:13-16,35` join-link actors and application reviewer | `/Users/anthony/Projects/preaching/src/lib/partner/service.ts:4823-5160` | Preserve actors; pending source application/link manual review or revoke | Accepted history stays source. | Lock link then application. |
| `027_email_sign_in_and_passwords.sql:71-81` `partner_password_credentials.user_id` | `/Users/anthony/Projects/preaching/src/lib/partner/email-auth.ts:747-824,1229-1300` | Never move; destination credential wins collision; revoke source | Never copy or rebind password row. | Lock both credential rows and reject source writes. |
| `027_email_sign_in_and_passwords.sql:83-170` `partner_email_auth_tokens.user_id` | `/Users/anthony/Projects/preaching/src/lib/partner/email-auth.ts:217-288,561-624` | Never move; revoke open source tokens | Spent and expired evidence stays source. | Token consume locks token, profile, and session; transfer makes stale consume fail. |
| `028_access_requests.sql:32-85` access request reviewer plus encrypted requester fields | `/Users/anthony/Projects/preaching/src/lib/partner/service.ts:4823-5160` | Pending source request manual review or cancel; reviewer preserves actor | Closed request stays source; no silent requester rewrite. | Lock request and profiles. |
| `032_module_grants.sql:19-24` `partner_module_grants.user_id`, `granted_by_user_id`, `ended_by_user_id` | `/Users/anthony/Projects/preaching/src/lib/partner/service.ts:3822-4055` | Move or merge active grant; destination wins equivalent; preserve actors | Ended grant history stays source. | `service.ts:951-964` sorts authority user locks; add freeze gate to all writes. |
| `043_module_catalog.sql:90-98` `partner_module_denials.user_id`, `denied_by_user_id`, `ended_by_user_id` | `/Users/anthony/Projects/preaching/src/lib/partner/service.ts:3822-4055` | Manual review for grant versus denial conflict; equivalent denial destination-wins only after effective-access check | Never turn source denial into a destination grant or silently erase it. Preserve actors. | Lock grants and denials together; active unique indexes at `043:110-115` race writes. |

### Worship

| Migration and table/columns | Code consumer | Class | Collision and history rule | Concurrency concern |
|---|---|---|---|---|
| `022_worship_duty.sql:8-76` departments, duty roles, and compatible-pair actor columns | `/Users/anthony/Projects/preaching/src/lib/worship/service.ts:285-510,4230-4450` | Preserve organizational actors | Never rewrite created, archived, or configured actors. | Lock department and role parents before memberships or assignments. |
| `022_worship_duty.sql:83-109` `worship_roster_entries.user_id`, archived and created actors | `/Users/anthony/Projects/preaching/src/lib/worship/service.ts:285-510,640-715,6887-7065`; `/Users/anthony/Projects/preaching/src/lib/worship/db.ts:273-318` | Move or merge active roster link; preserve actors | Destination wins equivalent department/role/season entry. Archived row remains source. | Existing merge locks sorted roster IDs only at `service.ts:6887-6897`; account locks must precede this without inversion. |
| `022_worship_duty.sql:116-180` `worship_department_memberships.user_id`, invited and ended actors | `/Users/anthony/Projects/preaching/src/lib/worship/service.ts:285-510`; `/Users/anthony/Projects/preaching/src/lib/worship/db.ts:210-239` | Move or merge active department membership; preserve actors | Destination wins equivalent membership. Ended membership stays source. | Validation trigger requires department and role state; lock department, membership, roster, and role. |
| `022_worship_duty.sql:182-191` `worship_roster_confirmations.coordinator_user_id` | `/Users/anthony/Projects/preaching/src/lib/worship/db.ts:546-590` | Preserve confirmation actor and evidence | Do not substitute destination. | Serialize with roster lock. |
| `022_worship_duty.sql:218-235` `worship_accommodations.subject_user_id`, `updated_by_user_id` | `/Users/anthony/Projects/preaching/src/lib/worship/service.ts:652-790,840-1030`; `/Users/anthony/Projects/preaching/src/lib/worship/db.ts:652-790` | Move or merge active accommodation; destination wins equivalent; preserve updater | Source-only state moves or recreates. | Lock account and accommodation before roster/service writes. |
| `022_worship_duty.sql:285-314` `worship_unavailability` actor columns and roster/service/role dependencies | `/Users/anthony/Projects/preaching/src/lib/worship/service.ts:3040-3620,4230-4450` | Current state follows active roster only through explicit move; actors and revoked history preserve; open source request manual review | Never rewrite creator or revoker. | Existing trigger order is roster, service, user at `025:63-90`; reconcile with account locks. |
| `022_worship_duty.sql:327-459` rules, resources, invitations, sheet, and seasonal actor columns | `/Users/anthony/Projects/preaching/src/lib/worship/service.ts:285-510,6986-7045` and `/Users/anthony/Projects/preaching/src/lib/worship/invitations.ts:155-609` | Preserve actors; cancel pending source invitation; external Sheet workflow manual review | Accepted invitation and configuration history stays source. | Invitation acceptance locks invitation and child rows; Sheet patch is outside database transaction. |
| `022_worship_duty.sql:466-555` services, override confirmations, and publish batches actor columns | `/Users/anthony/Projects/preaching/src/lib/worship/service.ts:4230-5164,6986-7045` | Preserve actors | Published and verified history stays source. | Lock service before assignments; use pre and post revision around Sheet patch. |
| `022_worship_duty.sql:570-761` `worship_assignments` actor columns and roster/service/role FKs | `/Users/anthony/Projects/preaching/src/lib/worship/service.ts:3040-3620,4230-4450,4892-5164` | Assignment follows roster identity; all actor columns preserve | Prior versions and decisions remain source. | `025:63-90` trigger locks roster, service, then user. |
| `022_worship_duty.sql:763-782` `worship_change_requests.requested_by_user_id`, `reviewed_by_user_id` | `/Users/anthony/Projects/preaching/src/lib/worship/service.ts:5470-5960` | Closed actors preserve; open source request manual review or cancel | Never silently reattribute pending request. | Lock request, assignment, and account. |
| `022_worship_duty.sql:830-936` song plans actors and `worship_song_plan_visibility.user_id`, `granted_by_user_id` | `/Users/anthony/Projects/preaching/src/lib/worship/service.ts:6134-6680` | Preserve plan actors; move or merge active visibility with destination winning equivalent | Do not rewrite plan history or grant actor. | Lock plan and visibility rows. |
| `022_worship_duty.sql:961-972` `worship_push_subscriptions.user_id` | `/Users/anthony/Projects/preaching/src/lib/worship/push.ts:275-351,480-498` | Never move; revoke source push subscription | Never copy endpoint or token. | Revoke under source lock before queue work. |
| `022_worship_duty.sql:977-999` `worship_notifications.recipient_user_id`, `actor_user_id` | `/Users/anthony/Projects/preaching/src/lib/worship/push.ts:371-478,606-735` | Preserve recipient and actor event history | New destination informational notice is separate; old event stays source. | Notification claims use `FOR UPDATE OF notification SKIP LOCKED`. |
| `022_worship_duty.sql:1029-1063` `worship_audit_events.actor_user_id` | `/Users/anthony/Projects/preaching/src/lib/worship/service.ts:5470-5960` | Preserve actor | Never rewrite. | Reject source audit writes after freeze. |
| `024_worship_invitations.sql:7-17` `worship_enrollment_sessions.user_id`, invitation FK | `/Users/anthony/Projects/preaching/src/lib/worship/invitations.ts:519-569` | Never move; expire source enrollment session | Invitation remains history. | Lock enrollment then invitation. |
| `025_worship_release_integrity.sql:7-30` `worship_unavailability_override_requests.requested_by_user_id` and parent FKs | `/Users/anthony/Projects/preaching/src/lib/worship/service.ts:3040-3620` | Pending source request manual review or cancel; preserve requester | Closed evidence remains source. | Trigger lock order is roster, service, user. |
| `030_song_module.sql:96-157,297-304` setlist presider and `worship_song_presiders.user_id` | `/Users/anthony/Projects/preaching/src/lib/worship/songs.ts:312-592,776-948` | Move or merge active presider relation only with service collision checks; preserve history | `worship_song_history.marked_by` is free text and stays source. | Lock service, setlist, and presider rows. |
| `033_worship_design_function.sql:9-18,108-190` assignment seen/confirmed and change-request actor columns | `/Users/anthony/Projects/preaching/src/lib/worship/service.ts:4892-5960` | Preserve actors; pending source claim manual review | Never rewrite acknowledgements or claims. | Assignment and request locks must follow global order. |
| `033_worship_design_function.sql:250-343` role guidance and organization/department settings actor columns | `/Users/anthony/Projects/preaching/src/lib/worship/service.ts:285-510` | Preserve actors | Organizational settings do not become destination actor history. | Lock role or organization parent. |
| `033_worship_design_function.sql:345-365` `worship_member_preferences.user_id` | `/Users/anthony/Projects/preaching/src/lib/worship/member-settings.ts:40-162` | Move or merge current preference; destination wins equivalent | Source fills only empty non-credential destination value. | User upsert must reject source freeze and lock both rows. |
| `033_worship_design_function.sql:367-412` `worship_calendar_feeds.user_id` and replacement trigger | `/Users/anthony/Projects/preaching/src/lib/worship/member-settings.ts:164-220` | Never move secret-bearing feed; revoke and issue new destination feed | Trigger requires same user on replacement, so direct user update is invalid. | Lock and revoke feed before tombstone. |
| `033_worship_design_function.sql:414-425` song viewer department actor columns | `/Users/anthony/Projects/preaching/src/lib/worship/service.ts:6134-6680` | Preserve grant and revoke actors; embedded viewer identity requires manual review | No actor rewrite. | Lock plan and department access rows. |
| `033_worship_design_function.sql:470-501` `worship_sensitive_detail_access.accessed_by_user_id` | `/Users/anthony/Projects/preaching/src/lib/worship/service.ts:6134-6680` | Preserve access actor | Never rewrite sensitive evidence. | Reject source audit insert after freeze. |
| `023_lv_zion_retention.sql:15-32` `worship_push_deliveries.subscription_id`, `notification_id`; `partner_contact_retention_jobs.contact_id` | `/Users/anthony/Projects/preaching/src/lib/worship/push.ts:480-735`; `/Users/anthony/Projects/preaching/src/lib/partner/texting.ts:749-826` | Preserve delivery and retention history | Source subscription never moves; current contact ownership follows partner rule. | Retention cleanup at `023:895-1052` can race preview and must serialize. |

### Rooms

| Migration and table/columns | Code consumer | Class | Collision and history rule | Concurrency concern |
|---|---|---|---|---|
| `026_study_rooms.sql:40-67` `rooms_coordinator_appointments.user_id`, appointed and ended actors | `/Users/anthony/Projects/preaching/src/lib/rooms/service.ts:850-1030`; `/Users/anthony/Projects/preaching/src/lib/rooms/authorization.ts:14-51` | Move or merge active coordinator appointment; preserve actors | Destination wins equivalent appointment. | Lock room and organization appointment rows before grants and reservations. |
| `026_study_rooms.sql:69-139` `rooms_reservations.owner_user_id`, created, decided, cancelled, ended-early actors | `/Users/anthony/Projects/preaching/src/lib/rooms/service.ts:206-315,399-545,650-740`; `/Users/anthony/Projects/preaching/src/lib/rooms/internals.ts:434-527` | Active or pending owner is manual review unless a later bounded move rule is approved; concluded, cancelled, and declined are history | Never rewrite concluded rows or actor refs. Active collision, capacity, date, and override state require explicit decision. | Reservation path is advisory lock then row lock at `service.ts:412-417,501-506`; create also locks date and capacity. |
| `026_study_rooms.sql:162-180` reservation allocations | `/Users/anthony/Projects/preaching/src/lib/rooms/service.ts:399-545,650-740` | Follows reservation; move only with approved active reservation move | Do not orphan allocation or rewrite concluded state. | Lock reservation before allocations and capacity. |
| `026_study_rooms.sql:300-312` private note updater and reservation FK | `/Users/anthony/Projects/preaching/src/lib/rooms/service.ts:449-527` | Preserve updater and note history | No actor or content rewrite. | Reservation lock before note. |
| `026_study_rooms.sql:317-350` Rooms audit actor and reservation FKs | `/Users/anthony/Projects/preaching/src/lib/rooms/internals.ts:139-166` | Preserve actor | Never rewrite. | Audit follows reservation lock. |
| `039_rooms_access_resource_foundations.sql:77-127` schedule block creator and resource FKs | `/Users/anthony/Projects/preaching/src/lib/rooms/internals.ts:169-175` | Preserve creator | Resource state is not account ownership. | Trigger takes schedule-date advisory lock, with lexical date order. |
| `039_rooms_access_resource_foundations.sql:129-158` `rooms_access_requests.requester_user_id`, `reviewed_by_user_id` | `/Users/anthony/Projects/preaching/src/lib/rooms/access.ts:95-297` | Open source request manual review or cancel; preserve reviewer | Closed request history stays source. | Access path locks rooms-access user, requester, profile, grant, audit. |
| `040_rooms_priority_overrides.sql:20-79` override request actors | `/Users/anthony/Projects/preaching/src/lib/rooms/overrides.ts:420-535,760-910` | Pending source request manual review or cancel; preserve actors | Closed request stays source. | Lock request, reservation, schedule, and capacity in canonical order. |
| `040_rooms_priority_overrides.sql:171-214` override decisions decided and displaced users | `/Users/anthony/Projects/preaching/src/lib/rooms/overrides.ts:760-910,1410-1590` | Preserve historical decision and displaced identity | Never rewrite history. | Lock reservation and override before append. |
| `040_rooms_priority_overrides.sql:234-256` replacement offers displaced and response actors | `/Users/anthony/Projects/preaching/src/lib/rooms/overrides.ts:1410-1590,1910-2088` | Pending source offer manual review or revoke; accepted history preserves | Do not rewrite offer actors. | Offer and reservation locks must not invert. |
| `040_rooms_priority_overrides.sql:309-338` restoration holds displaced user | `/Users/anthony/Projects/preaching/src/lib/rooms/overrides.ts:2200-2450` | Active source hold manual review; historical hold preserves | No destination substitution. | Lock hold, reservation, schedule, capacity. |
| `040_rooms_priority_overrides.sql:393-418` appeals appellant and decision actor | `/Users/anthony/Projects/preaching/src/lib/rooms/overrides.ts:1910-2088` | Pending source appeal manual review or cancel; preserve decision actor | Closed appeal stays source. | Lock parent override before appeal. |
| `040_rooms_priority_overrides.sql:462-477` priority reclassification correction actor | `/Users/anthony/Projects/preaching/src/lib/rooms/overrides.ts:760-910` | Preserve actor | No rewrite. | Reservation and override lock first. |
| `040_rooms_priority_overrides.sql:486-517` `rooms_override_suspensions.user_id`, created and lifted actors | `/Users/anthony/Projects/preaching/src/lib/rooms/overrides.ts:2090-2185` | Active suspension is an eligibility blocker and manual review | Never silently remove or move suspension. | Check under reservation and override locks before eligibility. |
| `040_rooms_priority_overrides.sql:524-586` `rooms_notifications.user_id` | `/Users/anthony/Projects/preaching/src/lib/rooms/notifications.ts:104-199`; `/Users/anthony/Projects/preaching/src/lib/rooms/overrides.ts:2570-2660` | Preserve event recipient and history | Never rewrite source event. New destination event needs provenance. | Delivery is post-commit; mark source pending rows before worker delivery. |
| `041_rooms_day_of_tools.sql:26-34` check-in member | `/Users/anthony/Projects/preaching/src/lib/rooms/day-of.ts:1280-1410` | Preserve historical member or actor | Never rewrite check-in evidence. | Reservation lock before check-in. |
| `041_rooms_day_of_tools.sql:45-62` extension actor | `/Users/anthony/Projects/preaching/src/lib/rooms/day-of.ts:1280-1410` | Preserve actor | No rewrite. | Reservation lock first. |
| `041_rooms_day_of_tools.sql:72-87,293-316` `rooms_reservation_reminders.user_id`, reservation FK and immutability guard | `/Users/anthony/Projects/preaching/src/lib/rooms/day-of.ts:504-665` | Cancel and recreate or manual review for future reminder; never direct rebind | Sent reminder stays source. Guard forbids direct identity update and deletion. | Canonical order is reservation advisory, reservation row, reminder row at `day-of.ts:619-639`. |
| `041_rooms_day_of_tools.sql:101-108` `rooms_calendar_exports.user_id` | `/Users/anthony/Projects/preaching/src/lib/rooms/day-of.ts:668-800` | Immutable historical evidence; no secret token; preserve source `user_id`; never move or replace | Preserve export history as immutable evidence. | Lock the historical row only for read-consistent classification. |
| `041_rooms_day_of_tools.sql:123-150` reservation transfer offer actors | `/Users/anthony/Projects/preaching/src/lib/rooms/day-of.ts:800-1140` | Pending offer involving source manual review or revoke; accepted history preserves | Never rewrite offer or response actor. | `day-of.ts:973-1065` locks offer then reservation, so reconcile with reservation canonical order. |
| `041_rooms_day_of_tools.sql:218-243` issue report actors | `/Users/anthony/Projects/preaching/src/lib/rooms/day-of.ts:1280-1410` | Preserve actors | No rewrite. | Resource or reservation lock first. |
| `042_worship_backup_receipts.sql:7-38` backup receipt and `consumed_by_audit_id` | `/Users/anthony/Projects/preaching/src/app/api/internal/worship-backup-receipts/route.ts:21-58`; `/Users/anthony/Projects/preaching/src/lib/worship/backup-receipts.ts:284-361,423-500`; `/Users/anthony/Projects/preaching/src/lib/worship/entry-repair.ts:1330-1358`; `/Users/anthony/Projects/preaching/src/lib/worship/db.ts:513-535` | Preserve evidence | Receipt remains linked to the append-only audit event. | Lock the audit event before receipt consumption; the row is PostgreSQL-only and one-time consumable. |

### Non-FK identity carriers and parent dependencies

These values can carry identity without a foreign key and therefore must be
included in preview hashing and classification:

| Carrier | Location | Class |
|---|---|---|
| Suggestion candidate array and expected versions JSON | `004_availability_suggestions_and_assignment_history.sql:277-312` | Preserve immutable evidence; recompute active destination suggestion. |
| Invitation recipient contact hashes and delivery fields | `000_base_schema.sql:116-133`, `022_worship_duty.sql:396-426`, `028_access_requests.sql:32-85` | Cancel pending source-addressed invitation or request; never treat hash as a transferable credential. |
| Polymorphic resource IDs and JSON payloads | `019_seven_day_member_scheduling.sql:48-67`, Rooms and Worship notification payloads | Preserve event evidence; active destination notice is new and explicit. |
| Support department arrays and encrypted requester fields | `015_support_deletion_and_tombstones.sql:65`, `028_access_requests.sql:32-85` | Preserve historical request; open source request is manual review. |
| Song history free text | `030_song_module.sql:197-212` | Preserve exactly as historical actor evidence. |
| Rooms override and issue-report evidence | `040_rooms_priority_overrides.sql:171-477`, `041_rooms_day_of_tools.sql:218-243` | Preserve decision, displacement, and report history. |
| Parent organization, group, unit, department, role, service, reservation, assignment, invitation, suggestion, and audit IDs | `000:68-88`, `001:7-80`, `002:158-200`, `004:151-433`, `022:83-761`, `025:7-30`, `026:69-180`, `040:20-418` | Lock parent before children and journal dependencies even when the direct user FK is historical. |

## Stable lock order and concurrency contract

The implementation must use PostgreSQL only. Partner has SQLite compatibility
branches for ordinary features, but Rooms and Worship require PostgreSQL as
shown by `/Users/anthony/Projects/preaching/src/lib/rooms/internals.ts:126-137`
and `/Users/anthony/Projects/preaching/src/lib/worship/push.ts:269-273`.

The proposed global order is:

1. Validate request shape and idempotency without changing account state. The
   key includes transfer revision, source ID, destination ID, and reason.
2. When the operation requires an app-admin quorum, acquire the shared
   app-admin quorum advisory transaction lock defined by Section 4A before any
   account lock. This serializes last-admin and lifecycle checks.
3. Acquire existing Partner per-user authority advisory locks for every
   affected user, including source and destination, sorted by stable user ID.
   This matches the authority writer family at
   `/Users/anthony/Projects/preaching/src/lib/partner/service.ts:951-964`.
4. Lock the source and destination `partner_profiles` rows in ascending
   primary-key order. Verify active eligibility, distinct IDs, destination
   credential, suspension state, last-admin protection, and the opaque preview
   revision. Set source `transfer_in_progress` before child writes.
5. Lock current account-owned rows in fixed table order and primary-key order:
   identities and phones, memberships, placements, leader appointments,
   scoped and global roles, grants and denials, current availability and
   templates, preferences, current ministry ownership, Worship memberships,
   roster, accommodations, visibility, and Rooms coordinator and candidate
   active owner rows.
6. Lock dependent parents before children: organizations and groups before
   memberships and placements, departments and roles before Worship roster and
   assignments, reservations before allocations, notes, reminders and offers,
   override requests before decisions, offers, holds and appeals, invitations
   before enrollment and membership, and suggestion runs before items and
   actions.
7. Reconcile existing trigger orders before implementation. Partner assignment
   member triggers use user authority then assignment at
   `006_backfill_constraints_and_server_only_access.sql:86-140`; schedule
   changes sort user IDs then assignment at
   `011_final_security_and_concurrency.sql:45-59`; Worship assignment triggers
   use roster, service, then user at `025_worship_release_integrity.sql:63-90`;
   Rooms reservation paths use advisory then row lock at
   `/Users/anthony/Projects/preaching/src/lib/rooms/service.ts:412-417,501-506`;
   Rooms reminders use reservation advisory, reservation row, then reminder at
   `/Users/anthony/Projects/preaching/src/lib/rooms/day-of.ts:619-639`;
   schedule blocks use date advisory locks at
   `039_rooms_access_resource_foundations.sql:99-127`. The implementation
   must pre-lock or refactor nested paths so no code takes source or destination
   in reverse order. In particular, any Worship trigger that currently obtains
   roster and service locks before its user lock must be entered only after the
   sorted user authority locks are already held, or be refactored before
   transfer is enabled.
8. Journal every current-state row and before value before or with its move,
   merge, revoke, cancel, or end/create operation. Preserve historical actors,
   recipients, events, and audits. Recompute revisions while locks are held.
9. Revoke source sessions, open auth and recovery tokens, passkeys, PINs,
   push subscriptions, export/feed secrets, and source pending invitations or
   requests according to the matrix. Tombstone source last. Commit all current
   state together or roll back all of it.

Concurrency tests must run transfer against grant, role, membership,
availability, Worship roster and assignment, Rooms reservation, reminder,
notification, invitation, recovery, feed, and retention workers. The test at
`/Users/anthony/Projects/preaching/src/lib/rooms/day-of.integration.test.ts:609-627`
already documents advisory and row-lock inversion as a deadlock risk.

## Manual-review blockers

The following always stop silent transfer:

- Grant versus denial conflict, active or pending Rooms reservation collision,
  active Rooms suspension, open request or offer, unresolved ownership, or
  external Google Sheet workflow.
- Active leader appointment where scope or last-admin outcome is ambiguous.
- Preaching or ministry current ownership until its module contract is explicit.
- A pending reminder, notification, export, invitation, enrollment, recovery,
  or support workflow whose destination behavior is not explicitly safe.
- A denormalized array, JSON, contact hash, polymorphic ID, or free-text value
  that cannot be classified as current state or immutable evidence.
- Any changed account, moved row, revision, or journal row during reversal.

## Queue and retention races

The transfer source freeze must be checked by all writer and queue paths before
claiming work. Partner reminder claims use `SKIP LOCKED` in
`/Users/anthony/Projects/preaching/src/lib/partner/texting.ts:749-826`.
Worship notifications claim with `FOR UPDATE OF notification SKIP LOCKED` in
`/Users/anthony/Projects/preaching/src/lib/worship/push.ts:377-430` and process
after commit at `:606-735`. Rooms notifications deliver after commit in
`/Users/anthony/Projects/preaching/src/lib/rooms/notifications.ts:149-199`.
Invitation acceptance, recovery acceptance, phone verification, feed revoke,
push subscription writes, and Rooms day-of offers can all race transfer. The
retention cleanup at `023_lv_zion_retention.sql:895-1052` can purge evidence
while a preview is open. Preview must include an opaque revision over these
sets, and apply must reject a changed set rather than retrying blindly.

## Verification contract for transfer

Section 4B must add focused integration coverage for:

- Every matrix class, including leader appointments, module denials, current
  availability, reminders, notifications, feeds, song visibility, presiders,
  open requests, suspensions, arrays, JSON, contact hashes, and free text.
- Destination credential retention and source credential/session/token/push/
  export revoke, with no secret values in response or journal.
- Immutable role end/create, placement validation, last-admin protection,
  grant versus denial collision, Rooms reservation collision and suspension,
  open invitation/request cancellation, and external Sheet manual review.
- Stable lock order, source-freeze rejection, stale preview, full rollback,
  exact replay, same-key different-parameter 409, journal completeness, and
  stale reversal refusal.
- PostgreSQL-only rejection or explicit unsupported response for SQLite paths.

## Final section ownership and verification matrix

The active plan records exact allowlists. This summary gives each accepted
finding one owner and its gate.

The current planned implementation choice is a Luna Max `executor_luna` for
every row below. Luna Max is the sole implementation, verification,
documentation-mutation, Git, release, migration, feature-flag, monitoring,
and cutover lane. Root Sol is controller-only. Sol and Terra may plan,
research, coordinate, review, and challenge, but never write or operate
production. Current reset availability is 99 percent, so no under-40
restriction is active. Below 40 percent, Sol returns to planning, architecture,
coordination, and review only, and Terra returns to read-only review and
challenge only. Shared interfaces and call sites remain sequential under one
Luna Max owner.

| Section | Bounded assigned implementation agent | Accepted work and allowlist boundary | Exact gate |
|---|---|---|---|
| 4A | Current plan: Luna Max `executor_luna`; root Sol oversight | Legacy delete route and service, auth and email routes/services, email page/form, durable outbox or notification support, migration runner hardening, lifecycle migration, admin APIs, lifecycle tests, and current-session admin authorization. | The assigned implementation agent executes focused admin lifecycle Vitest, nested-client and last-admin tests, migration check and rehearsal, lint, typecheck, build, full tests, and `git diff --check`; root Sol inspects evidence and reviews. |
| 4B | Current plan: Luna Max `executor_luna`; root Sol oversight | Transfer migration/service/tests/API and `docs/PLAN-LV-ZION-APP.md`; complete matrix above, source freeze, PostgreSQL gate, lock order, journal, reversal, and idempotency. | The assigned implementation agent executes transfer integration, security and database guard suites, stale and concurrent tests, migration checks, rehearsal, typecheck, build, and diff check; root Sol inspects evidence and reviews. |
| 4C0 | Current plan: Luna Max `executor_luna`; root Sol oversight | Shared browser and test guard, environment sanitization, fresh temporary database, one worker, and no `networkidle` before Administrator browser work. | The assigned implementation agent proves rejected production aliases and markers, sanitized environment, temporary database, one worker, and guard failure blocking downstream 4C units; root Sol inspects evidence and reviews. |
| 4C1a | Current plan: Luna Max `executor_luna`; root Sol oversight | Administrator shell, directory, invitations, access, and URL-addressable navigation within the frozen LV Zion identity. | The assigned implementation agent executes shell and directory browser tests at phone and desktop, axe, URL/back/bookmark checks, safe fallback, and full UI verification; root Sol inspects evidence and reviews. |
| 4C1b | Current plan: Luna Max `executor_luna`; root Sol oversight | Account detail and lifecycle interface with explicit recovery target, pending verification, effective access sources and denials, deletion review, and saved-but-refresh-failed state. | The assigned implementation agent executes lifecycle browser tests, focus and accessibility checks, URL state checks, and full UI verification; root Sol inspects evidence and reviews. |
| 4C2 | Current plan: Luna Max `executor_luna`; root Sol oversight | Transfer and reversal interface only, behind the server flag; `AccountTransferPanel`, client/types, transfer E2E, error/loading/empty/retry/focus states. | The assigned implementation agent executes transfer UI browser tests, flag-off tests, axe, URL/back/bookmark checks, and full UI verification; root Sol inspects evidence and reviews. |
| 5A | Current plan: Luna Max `executor_luna`; root Sol oversight | Support persistence, policy, APIs, audit, route/method allowlist, dual actor and subject context, rates, cooldown, expiry, termination. | The assigned implementation agent executes support security integration suite, every denied route, flag-off, nested client, audit/activity, migration check, typecheck, build, and diff check. One optional Claude call may follow this section. Root Sol inspects evidence and reviews. |
| 5B | Current plan: Luna Max `executor_luna`; root Sol oversight | Support start/exit/banner/member activity UI, no policy changes, no credential or write actions. | The assigned implementation agent executes the support browser journey on phone and desktop, accessibility and restriction assertions, lint, tests, typecheck, build, and diff check; root Sol inspects evidence and reviews. |
| 6B | Current plan: Luna Max `executor_luna` documentation writer; root Sol oversight | Complete static operator orientation and privacy-safe Firebase authority inventory before 6A. Repository and configuration evidence only; exactly 13 resource rows; counts `not measured`, live metadata `not queried`; operational docs and explicit exclusions. | The assigned implementation agent executes repository comparison, no-live-query check, no-sensitive-field scan, link checks, and diff check; root Sol inspects evidence and reviews, then a read-only Terra reviewer challenges. |
| 6A | Current plan: Luna Max `executor_luna`; root Sol oversight | Administrator operations and status UI after 6B; Rooms false-Open initial failure, TV no-cache failure, races, hydration/date/policy drift, off-grid closure, future-start grants, Preaching legacy API hard-404, private-pilot `VERCEL_ENV` guard. | After 4C0 passes, the assigned implementation agent revalidates the shared guard immediately before operations browser work, then executes E2E with phone, desktop, axe, false-open and TV cache checks, focused tests, lint, typecheck, build, and diff check; root Sol inspects evidence and reviews. |
| 7 | Current plan: Luna Max `executor_luna`; root Sol oversight | Bounded HMAC ingestion, staging, sequence, multipart snapshots, partial cleanup, last-good preservation, key rotation, raw-body handling, mapping and reconciliation. | The assigned implementation agent executes the ingestion integration matrix, migration check and rehearsal, typecheck, build, privacy scan, and diff check; root Sol inspects evidence and reviews. |
| 8 | Current plan: Luna Max `executor_luna` in `/Users/anthony/Projects/worship-duty-app`; root Sol oversight | Sender-only exports `onVercelScheduleWrite` and `worshipVercelReconcile`; never modify or redeploy `onScheduleWrite`; exact functions only. | The assigned implementation agent executes sender tests, mocked endpoint retries and limits, prohibited-field scan, source-freeze and sink-separation checks, and diff check in the sender repo; root Sol inspects evidence and reviews. |
| 8B | Current plan: Luna Max `executor_luna`; root Sol oversight | Vercel Worship authoring and cutover, plus local-storage/draft scoping, offline truth, focus, sequential reads, success status, authority controls, and authoring. | The assigned implementation agent executes authoring and transition tests, fictional browser journey, flag-off and parity evidence, typecheck, build, and diff check; root Sol inspects evidence and reviews. |
| 9A | Current plan: Luna Max `executor_luna`; root Sol oversight | Shared E2E production guard, synthetic fixtures, migration manifest/checksum/rehearsal, backup rehearsal, final candidate manifest, PWA account switch, performance, deferred findings. | The assigned implementation agent executes the cumulative final guard, then global commands and one-worker E2E, restore rehearsal, privacy scan, and final manifest; root Sol inspects evidence and reviews, then a read-only Terra reviewer challenges. One optional Claude cumulative call may follow. |
| 9B | Current plan: Luna Max `executor_luna`; root Sol oversight | Authorized production migrations, deployments, release, and monitoring operations only after `READY_NOT_RELEASED`, backup age and restore gate, manifest match, exact deploys, flags off, live privacy-safe smoke, and 24-hour stability. | The assigned implementation agent executes the release checklist, migrations, deployments, live smoke, monitoring, and rollback evidence under root Sol oversight; root Sol inspects evidence and reviews. No release mutation occurs before every gate passes. |
| 9C | Current plan: Luna Max `executor_luna`; root Sol oversight | Separate support and transfer feature enablement after 24-hour stability; one flag at a time, smoke, kill switch, rollback, and monitoring. | The assigned implementation agent executes each enablement, smoke, kill switch, rollback, and monitoring operation under root Sol oversight; root Sol inspects evidence and reviews. Each feature has separate authorization, timestamps, deployment ID, privacy-safe evidence, and final flag state. |
| 10 | Current plan: Luna Max `executor_luna`; root Sol oversight | Deferred Firebase redirect, parity, reconciliation zero, final snapshot, source freeze, redirect exclusions, monitoring, rollback, and cutover mutations. | The assigned implementation agent executes backup and parity checks, authoring smoke, ICS/public schedule and bookmark checks, ordered rollback rehearsal, monitoring, and cutover mutations under root Sol oversight; root Sol inspects evidence and reviews, then a read-only Terra reviewer challenges. |

## Planning gate result

This record is complete as a pre-implementation planning artifact. It does not
mark Sections 4A through 10 complete. The revised plan, handoff, contract, and
project orientation must point to this record, assign every accepted finding,
and keep production unchanged until the named gates pass.
