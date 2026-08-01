# LV Zion

One private, installable app for Worship Duty, Preaching Companion, and the
release-ready Study Rooms third module.

## Quick links and release status

- **Live app today:** https://lvzion.vercel.app — the shared LV Zion app is in temporary public release mode. Worship Duty and Study Rooms render their established live Firebase schedules through read-only schedule-only feeds behind the shared top app switcher; Preaching is the only fictional demo. No LV Zion member sign-in, private records, or reservation notes are exposed.
- **Preaching release state:** Preaching is deliberately labeled **Not released yet — public demo view**. Its sample workspace is safe to explore and reset in the browser; it does not write or read the production schedule.
- **Temporary Worship launch mode:** the public may view the published Worship
  schedule without an account. The bottom-of-schedule **Temporary Admin
  access** link is deliberately short-lived and Vercel-controlled; it exists
  only while Anthony completes the member sign-in rollout. It never opens
  Preaching Companion or private contact data.
- **Launch in progress:** Anthony approved a plan on July 30, 2026 that releases
  Worship Duty and opens Preaching Companion to **every** age group from one
  shared app, moving production to `lvzion.vercel.app`. Sections 1–7 (merge,
  launch code changes, docs and gates, service account and environment,
  production migrations, production deploy, domain move) are complete, and
  Section 8 delivered Supabase Cron for Worship pushes, opened Companion to
  all age groups, and finished with the Sheet connection
  ([docs/SHEET-CONNECT.md](docs/SHEET-CONNECT.md)) **complete**: the app's own
  Sheet tab feeds the live schedule — 134 published services, six departments,
  sixteen duty roles, verified in the database and the member timeline. Roster
  CSVs are generated and paste-ready whenever wanted. What remains is
  Section 9's post-launch verification.
- **Worship Duty implementation:** Anthony selected **Service Timeline**, design
  approval revision 2. The secure coordinator, member, and administrator
  journeys are live. The old Firebase app https://lv-zion-duties.web.app stays
  live as the rollback system for this launch, and the Signal song-ingest daemon
  it feeds is deliberately unchanged.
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
validate every foreign key at commit. `--self-test` proves the script still
works; the real release gate is the same command pointed at an envelope
downloaded from the private Drive backup folder.

`design:verify` compares the Companion design gallery against the real `/partner`
screens and currently reports 3–31% differences on all nine cases. That is not a
regression: `origin/main` — the code running in production — produces byte-for-byte
the same nine numbers. The gallery reference and the real screen have different
page chrome, so the 1% threshold cannot be met as configured. See
[Handoff](docs/HANDOFF.md) for the open decision.

Never commit `.env.local`, database connection strings, Twilio credentials, encryption keys, passcodes, exported member data, or database backups.

## Hosting and data

The production app runs on Vercel and stores live data in Supabase. `main` is the production branch, so a push can deploy publicly.

The complete branch install path starts with `migrations/legacy/000_base_schema.sql`, followed by `migrations/partner/000_base_schema.sql` through `026_study_rooms.sql`. Both runners are ordered, checksummed, and transactional; the Partner runner fails closed if the shared legacy base is absent. Production is current through `026`/schema `1026`; the Rooms module is still disabled and contains no imported reservations. Legacy free-text sign-ups remain preserved as history and are never converted into member identities.

For an approved isolated database or production window, run `npm run migrate:legacy` before `npm run migrate:partner`. On an existing Prime Time database, the legacy migration records and secures the existing base tables without replacing their rows. Run production migrations over the Supabase **session pooler on port `5432`** — the runner takes a session-level advisory lock that the transaction pooler on `6543` cannot hold.

The master location list is [src/data/locations-seed.json](src/data/locations-seed.json). Existing location data is preserved; leaders approve genuinely new member requests before those places become selectable.
