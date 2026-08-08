# LV Zion

One private, installable app with three live modules: Worship Duty, Preaching
Companion, and Study Rooms.

## Quick links and release status

- **LV Zion is LIVE to the congregation (August 7, 2026).** Public demo mode ended
  with the Section 10 flip: `LV_ZION_PUBLIC_DEMO` is `false` in Vercel Production.
  - [https://lvzion.vercel.app](https://lvzion.vercel.app) — the home page
  - [Worship Duty](https://lvzion.vercel.app/worship) — the published schedule is open
    to everyone **with names shortened** ("Anthony L."); sign in to see your own duties
  - [Study Rooms](https://lvzion.vercel.app/rooms) — sign-in required
  - [Sign in](https://lvzion.vercel.app/signin) — **one form: your username or your
    email, plus your password.** Administrators too. Passkeys, PINs, magic links and
    every re-ask were removed on the evening of August 7, 2026
  - [Create an account](https://lvzion.vercel.app/signup) — **sign-up is open.** Anyone
    can make an account; it starts with no apps on it until a coordinator adds them
  - [Ask for an account](https://lvzion.vercel.app/partner/request-access) — the older
    front door, still open: a coordinator approves and mails the invitation
  - ⚠️ **Existing members have no password yet.** They held PINs. Each one uses
    "Forgot password" on the sign-in page, which needs an address they have already
    confirmed — Anthony tells each person
- **⚠️ It opened TWO modules, not three. Preaching Companion is deliberately closed.**
  `PREACHING_COMPANION_ENABLED` is present in Vercel Production but is not exactly
  `"true"`, so `/partner` answers `404` for everyone. The pre-flip review found this —
  demo mode had been masking it since August 1. The home page says "Preparing for
  release" and the module switcher does not draw a Preaching tab. Opening it is one
  variable and a redeploy; the command is in [docs/SETUP-GUIDE.md](docs/SETUP-GUIDE.md).
- **Lobby wall display:** [https://lvzion.vercel.app/rooms/tv](https://lvzion.vercel.app/rooms/tv)
  — a large-type, no-buttons, auto-refreshing four-room board. **This is the URL for the
  physical screen in the church lobby.** ⚠️ Since the flip it reads **LV Zion's own**
  reservations rather than the Firebase ones, and the two calendars do not sync — a room
  booked at https://lvrooms.web.app does **not** appear on the wall. That ends with the
  Section 11 retirement. `/demo/rooms/tv` now redirects here, so an old bookmark still works.
- **Rolling the launch back** is one variable: remove `LV_ZION_PUBLIC_DEMO` from Vercel
  Production and redeploy. `isPublicDemoMode()` fails open, so the member surfaces, the
  front door and the join pages all close again in one move.
- **What is being built next:** the current program is the eleven-section plan at
  `/Users/anthony/.claude/plans/review-and-get-updated-magical-hartmanis.md` — easier
  sign-up, the six department rosters, a second administrator, duty reminders, the song
  planner ported in from the Firebase app, a design pass on the public pages, the
  go-live flip, and finally retiring the two overlapping Firebase apps. **Read its Build
  log first.** The previous plan (`pick-up-this-plan-ancient-blossom.md`) is closed.
- **The shared temporary Worship admin PIN is GONE (August 7, 2026).**
  `WORSHIP_TEMPORARY_ADMIN_PIN` was removed from Vercel Production at the flip, so
  `/worship/admin-access` answers `404` and every session it had already issued is
  refused immediately. That PIN signed a stranger in as the first active administrator
  and cleared every passkey step-up in Worship. **Do not put it back** without reading
  fact 15 of [docs/HANDOFF.md](docs/HANDOFF.md).
- **The legacy Prime Time app is deliberately shut,** on its own fail-closed switch
  `LEGACY_PRIME_TIME_ENABLED`. Demo mode used to hide it as a side effect; the flip made
  it a decision. Nothing is deleted — one variable brings all eleven paths back.
- **Launch completed July 30 – August 1, 2026:** merge, launch code changes, docs and
  gates, service account and environment, production migrations, production deploy,
  domain move, Supabase Cron for Worship pushes, Companion opened to **every** age
  group, and the Sheet connection ([docs/SHEET-CONNECT.md](docs/SHEET-CONNECT.md))
  **complete** — the app's own Sheet tab feeds the live schedule with 134 published
  services, six departments, and sixteen duty roles, verified in the database and the
  member timeline. Post-launch verification closed August 6, 2026.
- **Rosters are loaded (August 6, 2026): 49 members across five departments** — Worship
  19, Usher Sisters 9, Usher Brothers 8, Translation 7, Lobby 6. **Media is 0 on
  purpose**: the Sheet lists no Media Booth members yet. Every name matches the Sheet
  export byte for byte. The entries are name-only: **no account is linked to any of them
  yet**, because linking needs a worship invitation the member accepts, and public demo
  mode redirects `/worship/join`. Linking happens at the go-live flip.
- **There are now two administrator accounts,** but only one is usable. The second
  ("Anthony Lovelace Backup Admin") exists with the `app_admin` appointment and
  deliberately **no PIN and no passkey** — nobody can sign in as it. Anthony enrolls its
  credentials at the go-live flip (Section 10), which is his own decision on
  August 6, 2026, taken because demo mode redirects every enrollment page today. Until
  then his single account remains the only working administrator.
- **Member email sign-in is LIVE and proven on the real site (August 6, 2026).** Members
  can sign in with a link mailed to a confirmed address or with email + password, reset a
  password by email, and — the point of the section — rescue an account whose passkey is
  gone. Administrators and coordinators still sign in with a passkey only; an emailed
  recovery gives them a *setup* session, never a signed-in one. Migration `027` is
  applied, all four secrets are in Vercel, and the whole path was walked on production:
  signed in, address added at `/partner/me`, real message received, link opened.
  Mail sends through **Brevo** and arrives from Brevo's authenticated `@brevosend.com`
  subdomain — Anthony's accepted choice; a domain of his own would put LV Zion's name on
  the From line but is not required. `email-delivery.ts` also supports Resend and picks
  by whichever key is set.
- **The front door is built and deliberately shut (August 7, 2026).** A member of the
  congregation with no account at all can now ask for one at
  `/partner/request-access`: name, email, department, optional note. LV Zion answers
  the same sentence whoever asked, mails a confirmation link, and only once that link
  is opened does the request reach the department coordinator, under Worship →
  **Invites & requests**. Approving creates a real invitation and **emails it** — the
  coordinator only ever sees a masked address like `n••••••@example.com`. When the
  member accepts, the address they already proved is on their account **already
  verified**, so emailed-link and password sign-in work the first time.
  **It is not open to the public yet, on purpose:** the page and both of its APIs stay
  shut while `LV_ZION_PUBLIC_DEMO` is on, because an approved invitation cannot be
  accepted until `/worship/join` opens. Setting that variable to `"false"` at the
  go-live flip opens the front door, the join pages, and member sign-up together.
  Migration `028` was applied to production on August 7, 2026 (Section 5); production
  schema reads `1028`.
- **Duty reminders are built and deliberately dark (August 7, 2026).** They go out by
  **email** through Brevo — the same sender as the sign-in mail — with SMS still
  working underneath for anyone who has verified a phone. Nothing can leave the
  building today: two switches must BOTH be set exactly (`LV_ZION_PUBLIC_DEMO=false`
  **and** `PARTNER_REMINDERS_ENABLED=true`), and the gate fails **closed**, unlike demo
  mode. Underneath that, delivery needs a verified account email or consented phone,
  and the 49 imported roster entries are names, not accounts — there is no address to
  reach. Web push already runs for Worship duty notifications; extending it to
  Companion reminders was assessed and deliberately deferred, with the reasoning in
  [docs/SETUP-GUIDE.md](docs/SETUP-GUIDE.md). **Owner steps outstanding:** apply
  the ten-minute Supabase Cron job — copy-paste SQL in
  [docs/SETUP-GUIDE.md](docs/SETUP-GUIDE.md), and it sends nothing while the gate is
  shut. (Migration `029` is applied.)
- **The song module has a home in LV Zion, and the move is rehearsed but not made
  (August 7, 2026).** Migration `030` creates the tables the New Song system needs —
  the 509-song catalog, setlists with their songs in order, append-only sung history, a
  trigger-maintained times-sung/last-sung cache, presiders and the name-variant map.
  The church's songs are still in Firebase, where they stay canonical until the Signal
  robot is repointed. The whole import was rehearsed against a throwaway database built
  from every migration and the **real** 110 setlists, 351 songs with history and 1,016
  sung entries: it matched exactly and re-running it changed nothing. Run it yourself
  any time with `npm run songs:export && npm run songs:rehearse` — that touches nothing
  live. **Migrations `029` and `030` are applied to production** (August 7, 2026;
  schema `1030`, verified object-by-object against a clean replay of all 31 migration
  files). **The one owner step left is the import itself** — `npm run songs:import`,
  copy-paste in [docs/SETUP-GUIDE.md](docs/SETUP-GUIDE.md) — which changes nothing a
  visitor can see. **One decision is Anthony's:** the
  imported history carries member names going back to January 2026, which is older than
  the app's own six-month retention rule — the function that would age those names out
  exists and is deliberately switched off, with both options written out in the setup
  guide.
- **The presider's song planner is built and switched off (August 7, 2026).** The New
  Song picker from the Firebase app now lives inside Worship Duty: a presider opens
  their own service, searches the 509-song book by title or number, sorts it by least
  sung or longest since sung, sees how many days ago each song was last used, orders
  the list, sets the Glory and Thanks songs, and marks the service sung — which is what
  updates every count. Coordinators can plan for anyone and record a song sung with no
  plan behind it. A Presider duty row carries a "Plan the songs for this service" link
  straight into it. It stays dark until `WORSHIP_SONG_PLANNER_ENABLED=true` is set in
  Vercel **and** the songs have been imported; with an empty catalog it says so instead
  of opening onto a blank screen.
- **The Signal song robot now writes to LV Zion too (August 7, 2026).** When somebody
  posts the hymn numbers in the worship Signal group after a service, that service is
  now recorded in LV Zion as well as in Firebase. Firebase stays the master copy until
  the retirement step. If LV Zion is unreachable the robot holds the service in a retry
  queue and delivers it on the next run — and the Signal reading, the Firebase write,
  and the church-announcements feed that shares the same connection are untouched
  either way. Each delivery logs a parity line comparing the two systems into
  `~/tools/song-ingest/ingest.log`.
- **Demo mode is now session-aware.** `/partner/access`, `/partner/email`, and
  `/partner/recover/*` are always reachable, and any request carrying a session cookie
  gets the real Preaching pages. The public still sees the demos, and Worship and Rooms
  stay demo-only for everyone until the go-live flip. Before this, demo mode redirected
  the sign-in page too, which locked the administrator out of his own app.
- **Off-site backup: live and rehearsed.** The production database is backed up nightly
  at 3:30 AM by [`~/Projects/church-data-backup`](../church-data-backup/README.md),
  encrypted, to `~/Backups/church-data/` and Google Drive. A real **restore rehearsal
  PASSED on August 1, 2026** (471 tables / 5,819 rows; all 206 non-empty tables plus all
  six Study Rooms tables). Any older statement in this repository that there is no
  off-site backup is stale.
- **Worship Duty implementation:** Anthony selected **Service Timeline**, design
  approval revision 2. The secure coordinator, member, and administrator
  journeys are live. The old Firebase app https://lv-zion-duties.web.app stays
  live as the rollback system for this launch. The Signal song-ingest daemon it
  feeds now writes to LV Zion as well (see the dual-write above); its Firebase
  write stays until the retirement step.
- **Study Rooms is live:** Three fictional, clickable phone-and-desktop
  directions are preserved on the protected feature branch. Anthony selected
  **Open Span** on July 31, 2026. The real authenticated `/rooms` module,
  public `/rooms/tv` lobby, server-only Postgres domain, and dry-run Firebase
  importer are integrated into LV Zion's production code. On August 1, the
  additive migration, encrypted backup/restore rehearsal, and two identical
  Firebase import dry runs passed (18 active upcoming bookings; 4 uniquely
  linked, 14 deliberately unclaimed). The production database credential was
  then rotated through Supabase, its Vercel and backup Keychain connections
  were verified, and the production deployment passed. On August 1,
  `STUDY_ROOMS_ENABLED=true` opened the member module and public lobby. The
  final Firebase import reconciled 18 active future reservations (4
  account-linked and 14 deliberately unclaimed for coordinator management).
  By Anthony's August 1 decision, the established Firebase scheduler at
  `lvrooms.web.app` remains live alongside LV Zion. The two systems are
  independent calendars; reservations do not synchronize between them.
  The [protected Study Rooms preview](https://lv-preaching-git-codex-lv-zion-study-rooms-lvzion.vercel.app/rooms-preview)
  is the approved August 1 full-day phone timeline; its exact phone reference
  is frozen at approval revision 3.
- **Protected Worship review:** https://lv-preaching-git-codex-lv-zion-worship-duty-lvzion.vercel.app/worship-directions keeps all three fictional design records. The implemented fictional journey is `/worship-preview`; the branch preview must redeploy before that route reflects the latest commit.
- **Approved shared-app plan:** [Worship implementation plan](docs/WORSHIP-IMPLEMENTATION-PLAN.md).
- **Production address:** https://lvzion.vercel.app, added as an additional
  domain on July 30, 2026. The Vercel project was never renamed, because
  renaming would release `lv-preaching.vercel.app` to strangers; the old address
  stays assigned to the same project and redirects. Passkeys are bound to the
  address that created them, so everyone signs in once on the new one and
  re-registers Face ID or fingerprint.
- **Anthony’s private Mac app:** http://localhost:3012/partner — starts automatically, skips sign-in, and uses its own encrypted sample database.
- **Anthony’s private iPhone app:** use the private address printed by `./scripts/install-private-pilot.sh` — Home Screen installation and sign-in-free opening were verified by Anthony on July 29, 2026; it is available only through Anthony’s Tailscale identity while the Mac is awake.
- **Protected Companion Path preview:** https://lv-preaching-git-codex-preaching-companion-lvzion.vercel.app/companion-directions — the approved phone-and-desktop direction with fictional data; Vercel authentication protects the branch deployment.
- **Clickable Companion Path model:** `/companion-directions/companion-path` on the protected preview — the complete fictional Today-to-follow-up journey plus important states.
- **Legacy Prime Time fallback:** https://lvzion.vercel.app/prime-time — preserved temporarily for historical sign-ups and controlled fallback.
- **Fictional phone preview:** https://lv-preaching-partner-preview.vercel.app — sample data only, safe to explore and reset.
- **Private source backup:** `github.com/lovelaceaml-hub/preaching`.

The July 30 release adds the Anthony-approved Companion Path, Today/Schedule/Contacts/Places/Me navigation, seven-day 6 AM–10 PM availability, member-created schedules, leader review, reusable group join links, private calendar sync, exact preaching counts, casting lots, shared reports, encrypted contact/profile details, Bible teachers, follow-up, studies, DNC, and append-only history. Production was protected by a verified 68-table/930-row logical backup before checked migrations `018`–`021` advanced it to schema `1021`. The release is fail-closed to the exact Male Young Adults age-group ID and had zero production contacts or reports at release. Anthony’s current shared-production administrator account has no Male Young Adults roster placement, so its personal Companion Contacts/profile controls correctly remain hidden; changing real member placement is explicitly deferred.

The July 30 Worship release adds the repaired Service Timeline Worship Duty module: shared account invitations, passkey enforcement, reviewed-draft Google Sheet publishing with exact rollback, cross-department assignment protection, multi-department rosters, requested availability exceptions, full member schedules, Presider song plans, a 509-song rule catalog, six-month retention, generic push, and encrypted backup rehearsal. Additive migrations `022`–`025` were applied to production on July 30, 2026 behind a verified 75-table/938-row logical backup, taking it to schema `1025`.

The branch also carries the launch changes Anthony approved on July 30, 2026: a
two-module home at `/`, Companion opening to all age groups the moment
`PREACHING_COMPANION_PILOT_AGE_GROUP_ID` is removed from the environment, a
`WORSHIP_ENABLED=false` kill switch covering every Worship page and API route,
production `404`s for every preview and design-gallery route, and an installed
PWA that starts at the shared home instead of inside one module. Administrators
and Worship coordinators are passkey-only; members keep username plus PIN.

Study Rooms is active in both systems by Anthony's August 1 owner decision:
the new shared-account module at `lvzion.vercel.app/rooms` and the established
Firebase scheduler at `lvrooms.web.app`. They are independent calendars and
must not be assumed to synchronize. The representative-member no-instructions
test was waived because of time constraints. The Preaching database has a
verified encrypted off-site backup and restore rehearsal. The nine frozen
Worship references were settled at revision 2 and pass 9/9.

## Documentation

- [User Manual](docs/USER-MANUAL.md) — what members and leaders do
- [Setup Guide](docs/SETUP-GUIDE.md) — safe setup, secrets, migrations, and deployment
- [Sheet Connect](docs/SHEET-CONNECT.md) — what the Worship Google Sheet needs, the generated rows and rosters, and the six steps to connect it
- [Creation Guide](docs/CREATION-GUIDE.md) — architecture and design decisions
- [Product Brief](docs/PRODUCT-BRIEF.md) — Companion scope, privacy, and pilot boundaries
- [User Journeys](docs/USER-JOURNEYS.md) — assignment-to-follow-up flows and system states
- [Design Direction](docs/DESIGN.md) — Companion Path approval and responsive visual rules
- [Hosting Decision](docs/HOSTING-DECISION.md) — provider, access, cost, speed, and upgrade triggers
- [UI Quality Report](docs/UI-QUALITY-REPORT.md) — automated evidence and human gates
- [Partner Scheduling Plan](docs/PARTNER-SCHEDULING-PLAN.md) — launch gates and current status
- [Troubleshooting](docs/TROUBLESHOOTING.md) — common member and operator problems
- [Handoff](docs/HANDOFF.md) — verified state, remaining gates, and rollback
- [Audit Remediation Report](docs/AUDIT-REMEDIATION-REPORT.md) — severity-ranked findings, corrections, and release decisions
- [Worship Implementation Plan](docs/WORSHIP-IMPLEMENTATION-PLAN.md) — approved shared-app decisions, security, retention, and rollout gates
- [Worship Design Directions](docs/WORSHIP-DESIGN-DIRECTIONS.md) — Service Timeline approval and the three preserved design records
- [Study Rooms Design Directions](docs/ROOMS-DESIGN-DIRECTIONS.md) — Open Span approval and the three preserved clickable directions
- [Study Rooms Release Runbook](docs/STUDY-ROOMS-RELEASE-RUNBOOK.md) — backup, migration, count comparison, cutover, and rollback gates
- [Agentic Design Research](docs/DESIGN-RESEARCH-2026-07-28.md) — evidence, resolved disagreements, and the approved visual integration
- [All documents](docs/)

### Which documents are current, and which are not

Corrected to reality on August 6, 2026 — trust these: **[Handoff](docs/HANDOFF.md)**
(start here — its top box is the current truth), this README, and
[Codex Handoff](docs/CODEX-HANDOFF.md) (marked superseded; kept for its review log).

**Still written in the pre-launch "Male Young Adults pilot" voice** and not yet
corrected — read them for design intent, not for current state:
`SETUP-GUIDE.md`, `TROUBLESHOOTING.md` (dated July 29, and it has no entry for the most
likely live question, "why do I see a demo instead of the real app?"),
`USER-MANUAL.md`, `UI-QUALITY-REPORT.md`, `PRODUCT-BRIEF.md`,
`PARTNER-SCHEDULING-PLAN.md`, `WORSHIP-IMPLEMENTATION-PLAN.md`, `HOSTING-DECISION.md`,
`AUDIT-REMEDIATION-REPORT.md`, `USER-JOURNEYS.md`, `CREATION-GUIDE.md`, `DESIGN.md`,
`ROOMS-DESIGN-DIRECTIONS.md`, `DESIGN-RESEARCH-2026-07-28.md`, and
`STUDY-ROOMS-RELEASE-RUNBOOK.md` (which still describes the Firebase cutover as
pending; it is deliberately dual-live instead). Sections 5, 10, and 11 of the current
plan rewrite the member-facing ones as their features land.

## Partner Scheduling behavior

Preaching Companion preserves all scheduling behavior below and adds:

- Today joins preparation, the next assignment, Record results, overdue follow-ups, and upcoming studies.
- A shared assignment report carries the date, place, and preaching team into new or existing contact activity.
- Contact activity defaults to the owner’s current group. The owner may switch to owner/partners only and may add a named Bible teacher.
- Leaders and administrators have no automatic access to private contact details.
- Names, phone numbers, meeting details, and free-text notes are encrypted with a versioned key and excluded from audits, URLs, and notification payloads.
- Activity/study history is append-only, retries are idempotent, and stale owner edits are rejected.

- Administrators edit age groups, groups, people, and leaders. Group leaders edit units, unit leaders, and people in their group; unit leaders manage ordinary members in their unit.
- Invitations require Pastor, Elder, Missionary, Deacon, Brother, or Sister. Administrators can invite another administrator, and authorized leaders can create multiple groups/units without losing an invitation in progress.
- One-use invitation links expire after 72 hours. Group and unit leaders may also create a reusable join link; every applicant still requires leader approval before receiving a one-use setup link.
- Members sign in with a unique username plus PIN. Existing accounts may use their old name once to choose a username. Face ID/fingerprint remains a username-free option, and the device stays signed in until manual logout or credential recovery.
- Ordinary screens abbreviate titles and hide surnames unless same-first-name collisions require a last initial or full surname. Identity selectors retain full names.
- Every mutation shows progress, prevents duplicate taps, and can safely retry with the same idempotency key.
- Archive shows its impact and blockers before confirmation, cascades only through empty child records, and keeps archived records restorable.
- Delete shows an impact preview and typed-name warning. Historical schedules/audits keep anonymous tombstones and cannot be restored.
- Availability covers Monday–Sunday, 6 AM–10 PM in 30-minute blocks. Members can repeat the same schedule until changed or require a fresh weekly confirmation.
- Members may create an active schedule for themselves from confirmed availability, optionally choose an available age-group partner, or enter the exact username of a known member outside the age group. Leaders are notified and can confirm or request changes without blocking the preaching plan.
- The solver prefers the same group, requires one shared continuous hour, may use a three-person team only to avoid leaving someone unmatched, and never creates bridge handoffs. Leaders may use the regular recommendation or availability-safe **Cast lots**.
- Suggestions remain private until reviewed. Group leaders, overseers, or assistant overseers publish.
- Either assigned partner can choose or change the location. A change resets both partners’ confirmations.
- Each partner confirms after publication and again on the preaching day.
- Texting is optional. Phone numbers are separately encrypted, never returned to human roles, and used only by the sending service.
- Invitation email/phone details are optional, encrypted, masked, retained only for delivery, and fall back to Copy/Share if delivery is unavailable.
- Places is organized into Favorites, Browse, My requests, and leader Review, with dedicated **University campuses** and **The Strip** categories.
- Members see published Male Young Adults schedules and confirmed positive availability so they can form their own teams. Units, roles, private notes, unavailable times, phone numbers, and every other age group remain private.
- Shared reports count exactly: Male Adult and Female Adult by 20s–70s; Young Adult by Office Worker/University Student and M/F; Student by High School/Middle School and M/F.

## Development

```bash
npm install
npm run dev
```

Open http://localhost:3000 for the normal authenticated development app.

Install or refresh Anthony’s supervised private app:

```bash
./scripts/install-private-pilot.sh
```

Then open http://localhost:3012/partner. The installer builds the app, supervises it with a Mac LaunchAgent, binds only to `127.0.0.1`, and uses `data/private-pilot.sqlite` instead of the legacy or production database. It creates private mode-`600` runtime keys outside source control and preserves them across upgrades.

The sample journey includes 3 fictional groups, 12 fictional members, 11 paired schedules, one completed report, Jordan Sample’s overdue follow-up, and Casey Sample’s study history and next appointment. Anthony can safely add more sample plans, reports, contacts, follow-ups, and studies; reloads and Mac service restarts preserve them.

On Anthony’s iPhone, turn on Tailscale and open the private iPhone address printed by the installer in Safari. Choose **Share → Add to Home Screen → Add**. Tailscale Serve keeps the app private, strips spoofed identity headers, and supplies Anthony’s verified identity to the loopback-only backend. The server requires the exact configured `.ts.net` host and Tailscale login; another tailnet user, a public request, Vercel, or shared Postgres cannot receive the pilot administrator.

The legacy app uses local SQLite automatically. Partner Scheduling uses SQLite for ordinary local UI work and Postgres for migration and service integration tests.

Run the release checks:

```bash
npm run lint
npx next typegen
npx tsc --noEmit --incremental false
npm test
npm run migrate:legacy:check
npm run migrate:partner:check
npm run migrate:partner:rehearse
npm audit --omit=dev
npm run build
npm run test:e2e:worship
npm run design:worship:verify
npm run test:e2e
npm run test:e2e:private-pilot
npm run design:contract
npm run design:verify
npm run design:review
npm run performance:verify
npm run backup:rehearse-restore -- --self-test
```

`performance:verify` remains the fail-closed protected-production gate and needs production-only cookie/provider evidence. The private app’s 1.5-second primary-data and 50-concurrent-request checks run inside `test:e2e:private-pilot`.

`backup:rehearse-restore` restores an encrypted backup envelope into a throwaway
in-memory PostgreSQL built from the checked-in migrations and lets PostgreSQL
validate every foreign key at commit. `--self-test` proves the script still works.
It is no longer the release gate: the in-app Drive upload was abandoned (a Google
service account has no storage quota and cannot write to a personal Drive), and the
real restore rehearsal now runs in `~/Projects/church-data-backup` — it **PASSED on
August 1, 2026**.

`design:verify` compares the Companion design gallery against the real `/partner`
screens and currently reports 3–31% differences on all nine cases. That is not a
regression: `origin/main` — the code running in production — produces byte-for-byte
the same nine numbers. The gallery reference and the real screen have different
page chrome, so the 1% threshold cannot be met as configured. See
[Handoff](docs/HANDOFF.md) for the open decision.

Never commit `.env.local`, database connection strings, Twilio credentials, encryption keys, passcodes, exported member data, or database backups.

## Hosting and data

The production app runs on Vercel and stores live data in Supabase. `main` is the production branch, so a push can deploy publicly.

The complete branch install path starts with `migrations/legacy/000_base_schema.sql`, followed by `migrations/partner/000_base_schema.sql` through `029_reminder_email_channel.sql`. Both runners are ordered, checksummed, and transactional; the Partner runner fails closed if the shared legacy base is absent. Production is current through `028`/schema `1028`; `029` (the reminder email channel) is written and checked in, awaiting the owner step in [docs/SETUP-GUIDE.md](docs/SETUP-GUIDE.md). The Rooms module is **enabled** (`STUDY_ROOMS_ENABLED=true`, August 1, 2026) and holds 18 imported active future reservations (4 account-linked, 14 unclaimed). Legacy free-text sign-ups remain preserved as history and are never converted into member identities.

For an approved isolated database or production window, run `npm run migrate:legacy` before `npm run migrate:partner`. On an existing Prime Time database, the legacy migration records and secures the existing base tables without replacing their rows. Run production migrations over the Supabase **session pooler on port `5432`** — the runner takes a session-level advisory lock that the transaction pooler on `6543` cannot hold.

The master location list is [src/data/locations-seed.json](src/data/locations-seed.json). Existing location data is preserved; leaders approve genuinely new member requests before those places become selectable.
