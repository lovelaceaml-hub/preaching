# Preaching Companion — Creation Guide

Last updated: July 29, 2026

This document explains how the launch candidate is built and why its boundaries matter.

## Product shape

The main address and installed app enter Preaching Companion at `/partner`. The previous public Prime Time home is preserved temporarily at `/prime-time` as a controlled fallback. The same private account now supports one complete workflow:

1. An authorized leader creates a one-use invitation or reusable group/unit join link. Every reusable-link applicant still requires an authorized approval and a private one-use setup link.
2. The member chooses a unique username and personal six-digit PIN and may optionally add a passkey.
3. The member records Monday–Sunday availability and chooses whether it repeats.
4. A member may create an immediately active schedule from confirmed availability; leaders are notified for nonblocking review.
5. Leaders generate regular recommendations or cast lots among availability-safe matches, then review private suggestions.
6. An authorized publisher releases the seven-day schedule on Sabbath.
7. Partners choose a location, optionally subscribe a calendar, and confirm after publication and on the preaching day.
8. The team records one shared assignment report and the exact required preaching counts.
9. New or existing contacts carry the assignment date, place, and partners into follow-up.
10. Members log append-only activity, schedule follow-ups/studies, assign a Bible teacher, and complete curriculum subjects.

Male Young Adults is the only launch scope. Other age groups are neither visible nor matchable.

## Technical architecture

- **Next.js 16.2.11 and React 19** provide the website and server APIs.
- **Postgres/Supabase** is authoritative in production.
- **SQLite** supports the existing local app and light local development.
- **Checked SQL migrations** create and upgrade the Partner Scheduling schema.
- **Node’s built-in scrypt** protects PIN credentials with per-user salts and a Vercel-managed pepper.
- **SimpleWebAuthn** provides optional Face ID/fingerprint registration and authentication.
- **Twilio Verify and Messaging Services** provide optional ownership verification and reminders.
- **Vercel** hosts the app and invokes the reminder endpoint.

Every private response is uncached. Renewable secure `__Host-` cookies keep a device signed in until manual logout or a credential/account boundary; sensitive changes still require recent PIN/passkey proof. PIN and passkey operations are rate-limited by IP and privacy-preserving identity key, and audit only sanitized outcome codes.

Anthony’s local pilot uses a deliberately separate authentication boundary. The `dev:pilot` and `start:pilot` scripts set the bypass only for that process and force Next.js to bind to `127.0.0.1`; the flag is removed from persistent `.env.local`. A direct request must have loopback URL and Host values. The private iPhone path uses Tailscale Serve while the backend remains loopback-only: the server requires the exact configured `.ts.net` host and exact `Tailscale-User-Login` identity header. Tailscale removes incoming identity-header spoofing before adding the verified tailnet identity. Both paths reject Vercel and `DATABASE_URL` and use only SQLite. The pilot idempotently provisions a dedicated Anthony member placement, then derives a synthetic app-administrator grant server-side. Ordinary development, shared previews, other Tailscale identities, and production continue through the normal session system.

The same local-only transaction adds a clearly marked fictional end-to-end dataset: Silver Harbor, Copper Meadow, and Quiet Summit; six fictional units; 12 word-combination members; two weeks of availability; 11 two-person schedules; a completed report with exact preaching counts; Jordan Sample’s overdue follow-up; and Casey Sample’s completed subjects plus scheduled study. Sensitive sample contact/event payloads use the same encryption boundary as the real model. A versioned week-specific audit marker makes the seed retry-safe and allows new fixture versions to upgrade an existing pilot database. These fixtures never run on Postgres, Vercel, or a non-loopback request.

Contact and private preaching-profile data use a separate versioned AES-256-GCM utility. Names, phone numbers, meeting details, home/work locations, work details, and free-text notes are ciphertext at rest; production fails closed without `PARTNER_MINISTRY_ENCRYPTION_KEY_V1`. Audit records contain only action names, opaque IDs, and safe counts/status facts. Sensitive values never enter URLs or notification payloads.

The supervised installer generates and preserves the random 32-byte local ministry key and other runtime secrets in the ignored, mode-`600` `data/private-pilot.runtime.env`. The dedicated SQLite database is `data/private-pilot.sqlite`; it never reuses the legacy development database. The sign-in bypass never weakens the encryption-key requirement or derives contact encryption from a public/default value.

The installable web app registers a deliberately narrow service worker. It may cache only public icon files and same-origin `/_next/static/` build assets. It never intercepts or caches HTML, `/partner`, `/api`, the manifest, contact data, reports, or other private responses.

The production page shell is statically prebuilt because it contains no private request data; authenticated information still arrives from server-owned `no-store` APIs. Private-pilot actor setup is cached only through the current planning week, account and organization reads begin together, independent schedule reads run in parallel, and the non-personal location directory has a short client cache. Only the fixed Anthony private-pilot identity may reuse its same-week snapshot while refreshing; normal signed-in accounts never receive module-cached schedule data. `start:pilot` polls and warms the page shell and actor before announcing that the local pilot is ready.

Passkey credential metadata uses native PostgreSQL arrays and booleans in production, while the local SQLite adapter serializes those same values as JSON and `0`/`1`. The shared persistence path makes that driver boundary explicit so a successful device prompt cannot fail during the final credential save.

Invitation delivery is deliberately fail-safe. Optional email/phone contacts are validated, encrypted with AES-GCM, masked in responses, and purged after the delivery-retention period. Brevo email and carrier-gated Twilio delivery never control whether the invitation is saved; Copy/Share remains available. The one-use token is returned only when created or replaced. Replacing a link is explicitly confirmed because it revokes the existing link and cancels incomplete enrollment tied to it.

Group- and unit-leader management exposes both safe paths in one place: an authorized leader may appoint an eligible active member immediately or invite someone new with a reviewed title and private link. A replacement invitation carries the current appointment ID, so the server keeps the existing leader active until the invited replacement completes PIN setup and then performs the handoff atomically.

Titles are stored independently from names and use a fixed domain: Pastor, Elder, Missionary, Deacon, Brother, and Sister. Ordinary server responses abbreviate titles and calculate collision-safe compact names so hidden surnames are never sent merely for client-side formatting. Full identity appears only in authorized editing/selection responses.

Archive is a preview-and-commit workflow. Permanent deletion has a separate impact preview, authority checks, and typed-name confirmation. Admin cascades remove active identity/credential/contact/role/invitation state while schedules and audits retain anonymous tombstones. The last active administrator cannot remove their own authority.

## Authorization and privacy

The server derives capabilities from current canonical placements and appointments. It never accepts a client’s claimed age group, group, unit, or role as authority.

- A person has one placement; scoped leadership appointments and global appointments are separate, overlapping, and historical.
- Unit leaders act inside their unit. Group leaders act inside their group.
- Group leaders, overseers, and assistant overseers can publish.
- App administrators manage organization and identity; they schedule only if separately appointed.
- Ordinary members receive active names, group names, published schedules, and confirmed positive availability inside Male Young Adults. Units, private notes, unavailable times, phones, and cross-age rosters remain hidden.
- Contact access is separate from organization authority: the owner’s current group has read-only feed access by default; the owner can restrict it to named collaborators and can assign partner or Bible-teacher roles.
- Leaders and app administrators receive no automatic contact access. The owner alone changes identity fields, visibility, and collaborator membership; collaborators may append activity or remove themselves.

The database removes direct public, anonymous, and authenticated access to partner tables. Server-side code is the only application access path.

Phone numbers are normalized, lookup-hashed, and AES-GCM encrypted with a versioned key. Human-facing APIs never return the decrypted number. Only the sending process decrypts it briefly.

## Data and migrations

The full application starts with the ordered legacy base in `migrations/legacy/`, then applies Partner migrations in `migrations/partner/`:

- Legacy `000` creates the shared clusters, locations, and historical sign-up tables required by a genuinely empty installation.
- `000` creates the complete baseline.
- `001`–`004` add identity, authorization, passkeys, recovery, contacts, rate limits, availability, suggestions, and history.
- `005` adds launch workflows.
- `006` backfills legacy schema details, enforces assignment overlap protection, enables row-level security, and revokes direct application roles.
- `007`–`010` add phone verification, manual invitation labels, new-place request details, and region favorites.
- `011` reapplies server-only database access after every launch table exists and closes final authorization, confirmation, and schedule-overlap races.
- `012` adds the legacy coordinator-session store and applies the server-only database boundary to legacy tables.
- `013` adds member/invitation titles, normalized login names, salted PIN credentials, PIN authentication operations, and PIN-authenticated sessions.
- `014` adds case-insensitive usernames, renewable persistent sessions, encrypted/masked invitation delivery contacts, admin invitation grants, and mutation-idempotency records.
- `015` adds support inbox records, encrypted active-administrator notification preferences, soft-deletion metadata, and immutable anonymous tombstones for historical references.
- `016` adds encrypted ministry contacts, collaborator membership, shared assignment reports, append-only ministry events, completed curriculum subjects, and report-to-contact links.
- `017` pins the append-only ministry trigger function to a safe, explicit schema search path.
- `018` adds append-only preaching-count events with the exact adult, young-adult, and student taxonomy.
- `019` expands scheduling to all seven days/6 AM–10 PM and adds member-created schedule review plus privacy-safe notifications.
- `020` adds encrypted member preaching details, private calendar feeds, group-default contact visibility, and Bible-teacher collaborators.
- `021` adds reusable group/unit join links and encrypted per-person approval requests.

Each migration runner uses its own ledger and SHA-256 checksums. Every file runs in a short transaction. The rehearsal starts from an actually empty database, applies the legacy base and all Partner migrations, and separately upgrades the exact documented production boundary through every remaining migration.

Important constraints cover active placement scope, all 224 weekly half-hour responses, serialized non-overlapping member assignments, member/leader review versions, confirmation versions, reminder uniqueness, append-only counts/events, and atomic webhook idempotency/side effects.

Assignment reports are locked to the published assignment and created once inside a transaction. The report snapshots the assignment date, location, and team membership, while contact creation automatically grants those partners collaborator access. Event rows and completed-subject rows reject update/delete operations. Contact/report mutations use idempotency keys and contact identity/settings updates require the current record version, so safe retries cannot duplicate work and stale screens cannot silently overwrite the owner’s changes.

Legacy free-text sign-ups remain historical records. A matching typed name never becomes proof of identity.

## Scheduling design

Availability is stored as half-hour blocks Monday through Sunday from 6 AM through 10 PM. A member may repeat the template until changed or require a fresh weekly confirmation.

The interface presents each block as an explicit Yes / Maybe / No segmented choice with a 48-pixel repeated hit target. A typed feedback component keeps errors, warnings/information, and successes visually and programmatically distinct.

The scheduling solver:

- requires at least 60 continuous shared minutes,
- extends assignments longer where availability permits,
- prefers the same group and then another Male Young Adults group,
- treats repeat partners neutrally,
- uses a three-person team only to avoid leaving someone unmatched,
- never creates bridge handoffs,
- and may produce multiple non-overlapping daily assignments with workload/travel warnings.

Regular recommendations preserve the deterministic preference order. **Casting lots** adds an opaque random lot seed that changes tie-breaking without bypassing confirmed availability, overlap, safety, or scope checks.

Member self-assignment uses the same overlap and availability transaction checks. A selected same-age partner must be confirmed Available for the complete range. A known cross-age partner is entered by exact username, remains nonblocking, and receives no cross-age roster disclosure. The assignment is published immediately with a visible pending leader review.

Generation saves an input snapshot and creates private draft suggestions. Leaders may approve, edit, reject, or lock them. Rejection uses a labeled dialog and requires an audit reason. Applying and publishing use optimistic revision checks and short transactions so concurrent edits fail visibly instead of silently overwriting one another.

Publishing is deliberately two-step. **Review & publish** opens a seven-day summary with the current revision, draft count, and unresolved readiness items. Only **Publish next week** calls the publication endpoint.

## Visual system

The July 28 design pass adapts the supplied prototype’s visual language without importing its legacy behavior:

- Instrument Sans is served through `next/font`.
- Semantic tokens in `src/app/globals.css` define the warm canvas, paper/card surfaces, slate text, terracotta accent, focus, success, warning, and danger colors.
- Light terracotta is decorative; darker terracotta is used for small text and primary controls to preserve contrast.
- Phone navigation floats above the safe area; desktop retains the role-aware planning rail.
- Missing confirmation data is represented as absent, not converted to “Awaiting.”

The complete reasoning and source record are in [DESIGN-RESEARCH-2026-07-28.md](DESIGN-RESEARCH-2026-07-28.md).

## Permanent design-to-build gate

The protected branch now treats Anthony’s approved Companion Path as a versioned acceptance target:

1. `/companion-directions` keeps all three compositions and links to clickable key moments.
2. `/companion-directions/companion-path` contains the complete fictional Today → report → contact → follow-up journey and important states for phone and desktop review.
3. `design:approve` freezes privacy-safe 390 × 844 and 1440 × 900 references plus hashes.
4. `design:verify` compares the real Partner routes with the approved references and fails above 1% changed pixels.
5. `design:review` creates the local reference/actual/difference gallery.
6. `performance:verify` checks a production build for Core Web Vitals, response time, transfer size, cold-start evidence, and representative load.

The gate uses deterministic fictional API fixtures and hides no navigation, heading, primary action, composition, or signature design element. A failed comparison is corrected in the implementation; references are changed only after Anthony approves a material design revision. The hosting decision remains Vercel + Supabase for this existing app unless measurements show a clear migration benefit.

## Location and confirmation design

Places separates Favorites, category/region/cluster Browse, My requests, and leader Review. University campuses and The Strip are first-class categories. Members can search/filter, save favorite regions/places, or request a genuinely new place. Approved locations have traffic-based capacity warnings, not hard limits. An override must preserve its reason.

Support is a minimal icon on normal, loading, error, and signed-out shells. Optional reply contacts are encrypted/masked, administrators track status in-app, and email notifications contain only a secure app link.

Either assigned partner may change a location. The transaction writes immutable history, increments the assignment revision, resets both confirmation stages, and queues action-needed notices.

Publication and day-of confirmations are independent and tied to the assignment version. A missing day-of response creates alerts but never silently cancels the assignment.

## Text delivery design

Consent and reminder categories are explicit. Scheduled jobs use `America/Los_Angeles`, claim work with `FOR UPDATE SKIP LOCKED`, and carry idempotency keys. Stale processing jobs become retryable only when no provider send was started; an ambiguous provider result is held for operator reconciliation so the service does not knowingly send a duplicate. Signed Twilio webhooks record deliveries/failures and process STOP-family commands without duplicate effects. Quiet hours are 8 PM–8 AM.

## Verification design

The automated suite includes:

- solver and security unit tests,
- a PGlite service-level journey from invitation through both confirmations,
- member self-scheduling through leader review, calendar versioning, cancellation, and feed revocation,
- reusable join-link multi-application approval and stale-review rejection,
- exact preaching-taxonomy and seven-day time-window assertions,
- clean-bootstrap and current-schema upgrade rehearsals,
- a production-schema PGlite check for native passkey boolean and transport storage,
- production dependency audit, lint, TypeScript, and Next production build,
- desktop and Pixel browser journeys for every role,
- duplicate-name PIN setup/sign-in, rate limiting, recovery revocation, and missing-pepper fail-closed checks,
- Chrome virtual-authenticator optional passkey enrollment/sign-in,
- accessibility, keyboard/focus, long-name, slow, and error-state checks.

Virtual authenticators and Twilio mocks do not replace the required real-device and real-message tests.
