# LV Zion — Creation Guide

Last updated: August 9, 2026

This document explains how the shared Worship Duty, Preaching, and Study Rooms app is built
and why its boundaries matter.

> **Current-release note — August 9, 2026:** Use [CURRENT-CONTRACT.md](CURRENT-CONTRACT.md)
> for live behavior. The dated launch narrative and implementation detail below are
> preserved as history and do not restore retired demo, PIN, passkey, or step-up flows.

## Product shape

The installed app starts at `/`. Home derives module cards on the server: Worship
Duty and Study Rooms are available, while Preaching Companion is parked behind a
closed release gate and appears as **Coming soon**. One manifest and service worker
cover the same origin so members do not install competing apps.

### Current release boundary

- **Authentication:** every account uses one username-or-email-plus-password form;
  this includes administrators. Password reset requires a confirmed email. PIN
  sign-in, passkeys, passwordless magic links, and step-up prompts are not current
  UI or route behavior.
- **Worship Duty:** `/worship` is signed-in and server-authorized. The actor's
  current Worship membership, module grant, or administrator authority decides
  access before schedule data is read.
- **Study Rooms:** `/rooms` is the public redacted, read-only day board. The
  authenticated `/api/rooms/*` boundary requires the Rooms module or administrator
  authority. The current page does not expose booking or management controls.
- **Preaching Companion:** `/partner` is closed in production and is not offered
  by the home page or module switcher.
- **Separate scheduler:** [lvrooms.web.app](https://lvrooms.web.app) remains the
  actual booking surface by owner decision. Its calendar and LV Zion's calendar
  are separate and do not synchronize.

### Historical temporary public-demo boundary (superseded)

The former public-demo release defaulted `LV_ZION_PUBLIC_DEMO` to enabled. Its proxy sent
every browser request for `/worship*`, `/partner*`, and `/rooms*` into a public
release route. Worship Duty and Study Rooms keep their established Vercel
interfaces while rendering server-fetched, schedule-only Firebase projections,
so both always match their source systems without copying data into LV Zion or
adding a synchronization path. Preaching alone renders committed fictional
fixtures. Every route shares an
always-visible top app switcher for Home, Worship Duty, Preaching, and Study
Rooms; Preaching carries the exact label **Not released yet — public demo
view**.

This is intentionally a routing boundary, not an authorization bypass: real
APIs retain their ordinary authenticated server checks, while legacy LV Zion
public-data APIs (including the former Rooms lobby feed) are stopped by the
proxy. The schedule projections are validated again before LV Zion renders
them, and no browser reads either Firebase database. The home page does not
load a member session in public mode. The owner restores normal private routes
only by setting `LV_ZION_PUBLIC_DEMO=false` in Vercel and deploying a new
build.

During the temporary public Worship launch mode, `/worship` has a separate
server-rendered public schedule data path plus a client-side month navigator.
It reads only published services and published assignments; account metadata,
rosters, drafts, availability, Preaching Companion, and private contact APIs
remain behind their normal boundaries. The bottom Admin access path uses a
Vercel-encrypted PIN to mint a signed, HTTP-only 12-hour **Worship-only**
cookie. That cookie is interpreted
only by `worshipRoute`; it is never accepted by Partner/Companion routes. The
Worship header includes a same-origin **Lock admin** action that expires this
cookie early. When there are several active administrators, the temporary
path uses the first stable active administrator solely for Worship audit and
authorization; it does not authenticate anyone to Partner/Companion. Its
feature switch defaults off, and removing the Production switch and PIN
restores normal member sign-in immediately.

Worship Duty uses the shared identity tables and adds:

1. Administrator-to-coordinator and coordinator-to-member department invites.
2. Multi-department membership with server-derived authorization.
3. Roster management, encrypted accommodations, and mandatory current-roster
   confirmation before assignment.
4. Manual and reviewable automatic assignment strategies.
5. A canonical Google Sheet contract with stable role IDs, owned columns,
   revision checks, reread verification, and append-only audits.
6. Member acknowledgement/change requests and versioned Presider song plans.
7. Generic Web Push, twelve-month identifiable schedule retention, and encrypted daily backups.

Study Rooms is the third module. It reuses the shared account and adds an
authenticated booking workspace at `/rooms`, a privacy-filtered public lobby at
`/rooms/tv`, exact numbered-unit allocation, cross-device ownership, appointed
Room Coordinators, encrypted private notes, and immutable audit history. The
standalone Firebase scheduler remains a separately live legacy system by
Anthony's August 1, 2026 decision. Its Functions, Firestore data, previous
Hosting release, and private repository remain preserved. Firebase and LV Zion
reservations do not synchronize.

Preaching Companion remains the second module, but it is parked and closed in
production. The previous public Prime Time routes are fail-closed and redirect
to the shared home. The preserved ministry workflow is:

1. An authorized leader creates a one-use invitation or reusable group/unit join link. Every reusable-link applicant still requires an authorized approval and a private one-use setup link.
2. The member chooses a unique username and password; a confirmed email enables self-service password reset.
3. The member records Monday–Sunday availability and chooses whether it repeats.
4. A member may create an immediately active schedule from confirmed availability; leaders are notified for nonblocking review.
5. Leaders generate regular recommendations or cast lots among availability-safe matches, then review private suggestions.
6. An authorized publisher releases the seven-day schedule on Sabbath.
7. Partners choose a location, optionally subscribe a calendar, and confirm after publication and on the preaching day.
8. The team records one shared assignment report and the exact required preaching counts.
9. New or existing contacts carry the assignment date, place, and partners into follow-up.
10. Members log append-only activity, schedule follow-ups/studies, assign a Bible teacher, and complete curriculum subjects.

Male Young Adults was the only launch scope in this historical Companion release.
Other age groups were neither visible nor matchable under that retired boundary.

## Current technical architecture

- **Next.js 16.2.11 and React 19** provide the website and server APIs.
- **Supabase Postgres** is authoritative in production; SQLite is for local work
  and the isolated fictional pilot only.
- Checked SQL migrations extend through Partner
  `038_worship_twelve_month_history.sql`. Production remains at schema `1032`
  until Anthony approves the revised Worship release and its verified backup.
- Passwords use Node's built-in `scrypt` with per-account salts and a server-side
  pepper. The legacy `PARTNER_PIN_PEPPER` name may remain as a fallback secret;
  it is not a member credential. Legacy PIN/passkey tables remain for history but
  are unreachable from current UI and routes.
- Module cards and protected actions derive from server-side account state. The
  module-grants table is RLS-protected and has no browser-role SELECT privilege.
- Google Sheets remains the canonical Worship schedule contract. The app writes
  only authorized role columns, rereads the revision, and audits the result.
- Web Push payloads are generic. Private responses are `no-store`, and the service
  worker caches only public static assets, never HTML, APIs, or member data.
- Vercel hosts the live app; the separate Firebase scheduler remains independent.

## Historical technical architecture (superseded detail)

> **Historical record only:** The credential split described in this section
> was removed on August 7, 2026. It explains earlier migrations and tests, not
> the current sign-in, authorization, or deployment contract.

- **Next.js 16.2.11 and React 19** provide the website and server APIs.
- **Postgres/Supabase** is authoritative in production.
- **SQLite** supports the existing local app and light local development.
- **Checked SQL migrations** create and upgrade the Partner Scheduling schema.
- **Node’s built-in scrypt** protected the retired PIN credentials with per-user
  salts and a Vercel-managed pepper.
- **SimpleWebAuthn** provided the retired Face ID/fingerprint registration and
  authentication path.
- **SimpleWebAuthn was mandatory in that historical release** for privileged
  Worship writes by administrators and coordinators; members could remain
  PIN-only.
- **Google Sheets API** reads the canonical schedule and writes only
  authorization-checked role columns. Administrator imports are previewed,
  require an unchanged revision, and reread the Sheet before the database
  transaction.
- The canonical schedule contract reserves columns A–H for Service ID, Service
  Date, Service Slot, Service Name, Local Start Time, Timezone, Service State,
  and Revision. Stable role columns begin at I; `_LVZION_META` maps immutable
  role IDs so display-name changes do not move assignments.
- **Web Push** delivers generic lock-screen notices without names, duties, or
  schedule details.
- **Google Drive API** stores independently encrypted daily backup envelopes in
  one private folder for 30 days. Collection uses a repeatable-read database
  transaction and cleanup follows every Drive result page.
- **Twilio Verify and Messaging Services** provide optional ownership verification and reminders.
- **Vercel** hosts the app and invokes the reminder endpoint.
- **Study Rooms remains server-authoritative.** Clients may display a schedule
  snapshot, but one Postgres transaction chooses the lowest continuously
  available numbered unit. Per-unit exclusion constraints enforce exact
  `[start, end)` conflicts even during concurrent requests.

In that historical release, every private response was uncached. The shared
`__Host-lv_zion_session` cookie had a role-sensitive absolute boundary: 12
hours for administrators, 30 days for coordinators, and 180 days for members.
Privileged writes required a recent passkey session rather than only a PIN.
PIN and passkey operations were rate-limited by IP and a privacy-preserving
identity key, and audited only sanitized outcome codes.

Anthony’s local pilot uses a deliberately separate authentication boundary. The `dev:pilot` and `start:pilot` scripts set the bypass only for that process and force Next.js to bind to `127.0.0.1`; the flag is removed from persistent `.env.local`. A direct request must have loopback URL and Host values. The private iPhone path uses Tailscale Serve while the backend remains loopback-only: the server requires the exact configured `.ts.net` host and exact `Tailscale-User-Login` identity header. Tailscale removes incoming identity-header spoofing before adding the verified tailnet identity. Both paths reject Vercel and `DATABASE_URL` and use only SQLite. The pilot idempotently provisions a dedicated Anthony member placement, then derives a synthetic app-administrator grant server-side. Ordinary development, shared previews, other Tailscale identities, and production continue through the normal session system.

The same local-only transaction adds a clearly marked fictional end-to-end dataset: Silver Harbor, Copper Meadow, and Quiet Summit; six fictional units; 12 word-combination members; two weeks of availability; 11 two-person schedules; a completed report with exact preaching counts; Jordan Sample’s overdue follow-up; and Casey Sample’s completed subjects plus scheduled study. Sensitive sample contact/event payloads use the same encryption boundary as the real model. A versioned week-specific audit marker makes the seed retry-safe and allows new fixture versions to upgrade an existing pilot database. These fixtures never run on Postgres, Vercel, or a non-loopback request.

Contact and private preaching-profile data use a separate versioned AES-256-GCM utility. Names, phone numbers, meeting details, home/work locations, work details, and free-text notes are ciphertext at rest; production fails closed without `PARTNER_MINISTRY_ENCRYPTION_KEY_V1`. Audit records contain only action names, opaque IDs, and safe counts/status facts. Sensitive values never enter URLs or notification payloads.

The supervised installer generates and preserves the random 32-byte local ministry key and other runtime secrets in the ignored, mode-`600` `data/private-pilot.runtime.env`. The dedicated SQLite database is `data/private-pilot.sqlite`; it never reuses the legacy development database. The sign-in bypass never weakens the encryption-key requirement or derives contact encryption from a public/default value.

The installable web app registers a deliberately narrow service worker. It may cache only public icon files and same-origin `/_next/static/` build assets. It never intercepts or caches HTML, `/partner`, `/api`, the manifest, contact data, reports, or other private responses.

The production page shell is statically prebuilt because it contains no private request data; authenticated information still arrives from server-owned `no-store` APIs. Private-pilot actor setup is cached only through the current planning week, account and organization reads begin together, independent schedule reads run in parallel, and the non-personal location directory has a short client cache. Only the fixed Anthony private-pilot identity may reuse its same-week snapshot while refreshing; normal signed-in accounts never receive module-cached schedule data. `start:pilot` polls and warms the page shell and actor before announcing that the local pilot is ready.

The retired passkey credential metadata used native PostgreSQL arrays and
booleans in production, while the local SQLite adapter serialized those values
as JSON and `0`/`1`. That persistence path remains relevant only to legacy data
compatibility while the unreachable tables are kept.

Invitation delivery is deliberately fail-safe. Optional email/phone contacts are validated, encrypted with AES-GCM, masked in responses, and purged after the delivery-retention period. Brevo email and carrier-gated Twilio delivery never control whether the invitation is saved; Copy/Share remains available. The one-use token is returned only when created or replaced. Replacing a link is explicitly confirmed because it revokes the existing link and cancels incomplete enrollment tied to it.

Worship invitation links place their one-use bearer token in the URL fragment,
which browsers do not send to Vercel access logs. The join page removes the
fragment from browser history immediately and sends the token only inside
same-origin HTTPS POST bodies.

Group- and unit-leader management exposes both safe paths in one place: an authorized leader may appoint an eligible active member immediately or invite someone new with a reviewed title and private link. A replacement invitation carries the current appointment ID, so the server keeps the existing leader active until the invited replacement completes ordinary password-based account setup and then performs the handoff atomically.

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
- `022` adds the complete server-only Worship Duty domain: departments, stable
  roles, multi-department memberships, rosters, encrypted accommodations,
  unavailability, seasonal windows, services, assignment constraints,
  revisioned publishing, change requests, song plans, generic notifications,
  retention aggregates, and append-only audits.
- `023` adds retention workers, do-not-contact tombstones, per-subscription push
  delivery, and database/function/bandwidth usage snapshots.
- `024` adds a server-only Worship enrollment bridge so a Worship invitation
  can create the shared account without creating a fake Preaching placement.
- `025` binds unavailable-duty confirmations to a coordinator’s exact request,
  enforces same-account double-duty protection across departments, corrects
  Worship notification types, and preserves the server-only RLS/revoke
  boundary.
- `026` adds four Study Rooms, five Whiteboards, three TVs, reservations and
  allocations, coordinator appointments, versioned encrypted private notes,
  immutable audits, server-only RLS/revokes, and per-unit Postgres exclusion
  constraints over each active exact `[start, end)` range.
- `027`–`032` add email/password authentication, front-door/recovery support,
  reminders, the song catalog/setlists, signup throttling, and per-account
  module grants.
- `033` adds version-bound Worship responses, structured request claims,
  scoped settings, role guidance/resources, recurrence, calendar-secret
  history, private-detail audits, song audiences, and aggregate usage.
- `034` adds invitation-aware member landing and contextual Support routing.
- `035` adds alert categories/timing, reminder idempotency, calendar feeds,
  revision checks, and bounded recurrence safeguards.
- `036` stores exact daily Worship unique-user counts with day-scoped
  server-keyed tokens deleted after the Las Vegas day closes.
- `037` adds optimistic song-plan versions and bridges legacy plans into
  deterministic separate unified setlists without hybridizing existing plans.
- `038` changes the maintenance entry point to preserve twelve months of
  identifiable member schedule history while retaining the existing anonymous
  aggregation and six-month audit-detail redaction.

Each migration runner uses its own ledger and SHA-256 checksums. Every file runs in a short transaction. The rehearsal starts from an actually empty database, applies the legacy base and all Partner migrations, and separately upgrades the exact documented production boundary through every remaining migration.

Important constraints cover active placement scope, all 224 weekly half-hour responses, serialized non-overlapping member assignments, member/leader review versions, confirmation versions, reminder uniqueness, append-only counts/events, and atomic webhook idempotency/side effects.

Assignment reports are locked to the published assignment and created once inside a transaction. The report snapshots the assignment date, location, and team membership, while contact creation automatically grants those partners collaborator access. Event rows and completed-subject rows reject update/delete operations. Contact/report mutations use idempotency keys and contact identity/settings updates require the current record version, so safe retries cannot duplicate work and stale screens cannot silently overwrite the owner’s changes.

Legacy free-text sign-ups remain historical records. A matching typed name never becomes proof of identity.

The Study Rooms Firebase importer follows the same rule. It links an active
future reservation only when a normalized display name has exactly one active
LV Zion profile match. Unmatched and ambiguous rows remain unclaimed legacy
bookings for a coordinator; the importer never guesses. Its default mode is a
database-compared dry run, and `--apply` inserts the reviewed plan in one locked
transaction. Repeated unchanged input is skipped; duplicate IDs, altered source
records, unsupported units, or allocation conflicts stop the entire run.

Worship records remain server-only even though the production database is
Supabase. Every `worship_*` table has RLS enabled, with grants removed from
`PUBLIC`, `anon`, and `authenticated`. Application routes use the server
connection only. Accommodations, department instruction source text, change
request details, and push subscription JSON are encrypted with
versioned AES-256-GCM and record-bound additional authenticated data.

Rule-based song suggestions use the 509-entry catalog mechanically migrated
from the earlier Worship Duty source. The server ranks retained anonymous song
usage without receiving member identities or accommodations. The optional AI
choice currently returns that rule result when no AI provider is configured,
so an outage or missing budget cannot block manual song planning.

The master Sheet remains authoritative. Role creation writes a header and a
protected `_LVZION_META` row that binds the database role ID to its column.
Publishing validates a deterministic revision and a coordinator-owned patch,
writes only those cells with `RAW` input, rereads them, and marks records
published only after verification.

Manual assignment and Auto Assign share the same database constraints.
Unavailable members require a confirmation tied to the exact member, service,
role, and position. A second duty in one service requires an approved
compatible-role pair or a recorded reason. Department scheduling locks,
database triggers, and publish-time state updates keep those rules in force
when requests arrive concurrently or bypass the browser.

The real `/worship` module uses the approved cream, burgundy, navy, and gold
**Service Timeline** direction with separate signed-in member and coordinator
components. Member Schedule opens the next church service, expands the
published team by department, and links to chronological My Duties. Coordinator
Manage begins with multi-department readiness and loads one authorized
department workspace without merging department data. Phone primary navigation
is Schedule, My Duties, authorized Songs/Manage, and More; there is no
member/coordinator mode switch.

Seen and Can serve are separate, version-bound responses. A material assignment
change increments the version and clears prior confirmation. Change requests
move Pending → Claimed → Replacement prepared → Resolved only after the
replacement is verified and republished. Claims expire after 24 hours. Private
request/scheduling text is encrypted; deliberate reveals audit actor and record
without copying the text into the audit.

Manual and automatic assignment are equal entry paths. Browser-local drafts
recover after reload; Auto Assign requires an explicit service checklist and
fills open slots only. Publishing remains a verified department Sheet batch.
Gaps and unlinked accounts require acknowledgement but do not block, while
authorization, compatibility, conflict, revision, and audit safeguards remain
server enforced.

Songs is one workspace over service plan, runsheet, catalog, and anonymous
history/insights. The server derives viewing/editing from administrator,
Worship-coordinator/member, assigned-Presider, and administrator-allowlist
facts. Every explicit save supplies the loaded version; a stale save returns a
conflict and leaves the browser draft intact.

Follow-device dark mode is scoped to signed-in Worship through semantic tokens.
The frozen `/demo/worship` component remains outside the signed-in boundary and
does not receive those tokens. Authenticated `/worship-test` reads the real
schedule server-side while all preview mutations stay in browser storage; Reset
removes member, Songs, and coordinator preview records.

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

- The app uses a local system sans-serif stack so production builds and page
  rendering never depend on a third-party font request.
- Semantic tokens in `src/app/globals.css` define the warm canvas, paper/card surfaces, slate text, terracotta accent, focus, success, warning, and danger colors.
- Light terracotta is decorative; darker terracotta is used for small text and primary controls to preserve contrast.
- Phone navigation floats above the safe area; desktop retains the role-aware planning rail.
- Missing confirmation data is represented as absent, not converted to “Awaiting.”

The complete reasoning and source record are in [DESIGN-RESEARCH-2026-07-28.md](DESIGN-RESEARCH-2026-07-28.md).

## Permanent design-to-build gate

The protected branch treats Anthony’s approved Service Timeline and Companion
Path as separate versioned acceptance targets:

1. `/worship-directions` preserves all three Worship records, while
   `/worship-directions/service-timeline` is the approved composition.
2. `/worship-preview` walks the implemented coordinator/member states with
   fictional data.
3. `design:worship:approve`, `design:worship:verify`, and
   `design:worship:review` manage the nine frozen Worship references.

The Companion gate remains:

1. `/companion-directions` keeps all three compositions and links to clickable key moments.
2. `/companion-directions/companion-path` contains the complete fictional Today → report → contact → follow-up journey and important states for phone and desktop review.
3. `design:approve` freezes privacy-safe 390 × 844 and 1440 × 900 references plus hashes.
4. `design:verify` compares the real Partner routes with the approved references and fails above 1% changed pixels.
5. `design:review` creates the local reference/actual/difference gallery.
6. `performance:verify` checks a production build for Core Web Vitals, response time, transfer size, cold-start evidence, and representative load.

The Study Rooms gate follows the same immutable-reference rule:

1. `/rooms-directions` preserves Open Span, Quiet Ledger, and Service-Day
   Chapters; Anthony selected Open Span.
2. `/rooms-preview` renders the real component with fictional availability,
   booking, reservation, coordinator, empty, loading, error, and success states.
3. `design:rooms:verify` compares the real component with the ten approved phone
   and desktop references; approved files change only after Anthony approves a
   material design revision.
4. `test:e2e:rooms` exercises the member journey, coordinator references,
   WCAG checks, privacy-filtered lobby cache/reconnect behavior, and 720p/1080p
   display fit.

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
- legacy-schema compatibility checks for stored passkey metadata that is no longer reachable from the UI,
- production dependency audit, lint, TypeScript, and Next production build,
- desktop and Pixel browser journeys for every role,
- historical PIN and passkey persistence tests retained to guard legacy data while the tables remain,
- current username/email-plus-password setup, sign-in, reset, rate-limit, and missing-pepper fail-closed checks,
- accessibility, keyboard/focus, long-name, slow, and error-state checks.

Virtual authenticators and Twilio mocks do not replace the required real-device and real-message tests.
