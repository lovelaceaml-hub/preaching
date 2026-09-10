# LV Zion

Last reviewed: September 1, 2026

One private, installable app with Worship Duty and Study Rooms available; the
Preaching Companion release is parked for later.

## Quick links and release status

- [AGENTS.md](AGENTS.md): the runtime-neutral project contract every writer reads first
- **LV Zion is LIVE to the congregation (August 7, 2026).** Public demo mode ended
  with the Section 10 flip: `LV_ZION_PUBLIC_DEMO` is `false` in Vercel Production.
  Production follows `main`; the last locally documented and verified production
  database state is Partner migration `042` / schema `1042`, recorded in the
  [August 28 production activation record](docs/HANDOFF.md#verified-production-activation).
  Live schema was not queried in this documentation pass. The server-enforced backup
  receipt gate is live. The
  approved August Entry repair applied 62 assignment changes in 2 verified
  batches, and the same revision re-run was an idempotent no-op. The human
  `2026 Entry` tab remains read-only.
  - [https://lvzion.vercel.app](https://lvzion.vercel.app) — the home page
  - [Worship Duty](https://lvzion.vercel.app/worship) — sign-in required to see the
    published schedule and your own duties
  - [Members & access](https://lvzion.vercel.app/partner/manage) and [account](https://lvzion.vercel.app/partner/me): current production routes for authorized administrators and members
  - Branch-only canonical `/manage` and repurposed `/me` routes are not live until a later release. Their legacy redirect behavior exists on this branch only, not in current production.
  - [Study Rooms](https://lvzion.vercel.app/rooms) — the redacted day board is public
    and read-only. Authenticated Rooms APIs require a Rooms grant; the established
    [Firebase scheduler](https://lvrooms.web.app) remains separately live while the
    calendars are dual-live and do not synchronize
  - [Sign in](https://lvzion.vercel.app/signin) — **one form: your username or your
    email, plus your password.** Administrators too. Passkeys, PINs, magic links and
    every re-ask were removed on the evening of August 7, 2026
  - [Create an account](https://lvzion.vercel.app/signup) — **sign-up is open.** Anyone
    can make an account; it starts with no apps on it until a coordinator adds them
  - [Ask for an account](https://lvzion.vercel.app/partner/request-access) — the public
    front door: a coordinator approves and mails the invitation
  - ⚠️ Existing members who have no password use **Forgot password** on the sign-in
    page. It requires a confirmed email address; accounts without one need a recovery
    address added by a coordinator or administrator.
- **⚠️ Worship Duty and Study Rooms are available; Preaching Companion is deliberately closed.**
  `PREACHING_COMPANION_ENABLED` is present in Vercel Production but is not exactly
  `"true"`, so `/partner` answers `404` for everyone. The pre-flip review found this —
  demo mode had been masking it since August 1. The home page says "Coming soon"
  and the module switcher does not draw a Preaching tab. Reopening it requires a
  new owner-approved release decision; do not change the production switch as a
  routine walkthrough step.
- **Lobby wall display:** [https://lvzion.vercel.app/rooms/tv](https://lvzion.vercel.app/rooms/tv)
  — a large-type, no-buttons, auto-refreshing four-room board. **This is the URL for the
  physical screen in the church lobby.** ⚠️ Since the flip it reads **LV Zion's own**
  reservations rather than the Firebase ones, and the two calendars do not sync — a room
  booked at https://lvrooms.web.app does **not** appear on the wall. No Firebase retirement
  is currently authorized; `/demo/rooms/tv` now redirects here, so an old bookmark still works.
- **Rolling the launch back** is one variable: remove `LV_ZION_PUBLIC_DEMO` from Vercel
  Production and redeploy. `isPublicDemoMode()` fails open, so the member surfaces, the
  front door and the join pages all close again in one move.
- **Current contract:** [CURRENT-CONTRACT.md](docs/CURRENT-CONTRACT.md) is the compact
  live-state reference. The active forward plan is
  [PLAN-LV-ZION-APP.md](docs/PLAN-LV-ZION-APP.md); read its Build log before
  changing anything. The completed August repair evidence remains in
  [PLAN-2026-ENTRY-REPAIR.md](docs/PLAN-2026-ENTRY-REPAIR.md).
- **Worship data authority:** the static [Firebase data inventory](docs/FIREBASE-DATA-INVENTORY.md)
  and [operations runbook](docs/OPERATIONS-RUNBOOK.md) cover all 13 Firebase
  resources, field-level Sheet precedence, manual correction, privacy, and
  rollback. Inventory SHA-256 is
  `4fa17c519a3243cec69336c2cff5785d39c0fbbd6776516423e6d45a56b9f89c`.
  Counts are `not measured` and live metadata is `not queried`.
- **Worship bridge status:** the [frozen sync contract](docs/WORSHIP-FIREBASE-SYNC-CONTRACT.md)
  is the only future wire authority. The sender source is `BRANCH ONLY` and
  `DEFAULT OFF`; the receiver and cutover remain `PLANNED`. No deployment,
  migration, enablement, or cutover is claimed by these documents.
- **Forward app work:** Section 2's module catalog and access foundation is
  complete on `codex/lv-zion-app` under Anthony's explicit Claude review waiver.
  Section 3 is complete, fully verified, and review-complete locally after a final
  independent Terra `PASS`. The third and final permitted Claude Opus review
  returned `CHANGES_REQUIRED` with one P3 that was corrected; no Claude approval
  is claimed. Commit `9d037c7` was pushed successfully to
  `origin/codex/lv-zion-app`. Section 4A account services, including
  authentication, Administrator, password, and outbox work, are committed at
  `6f4a9b3`. On September 2, 2026 the Claude lane (Codex pool exhausted)
  retired the legacy module-grants route to close the Section 4A first gate,
  verified Section 4B.1 with a full transfer matrix suite and a real
  PostgreSQL contention test, and added forward migration 046. All gates pass;
  the independent review is pending Sol and Terra after September 7, 2026, so
  Sections 4A and 4B.1 stay open. Section 4C1 added the Administrator
  audit view and the canonical invitation routes, plus `tests/e2e/lv-zion-admin-accounts.spec.ts` with 14 journeys that pass on both phone and desktop under a full browser matrix. A production build fix now resolves the password blocklist asset from project root in this branch, while production on `main` was never affected. Section 4C is implemented and gate-verified, including the Administrator interface with the audit view, canonical invitation routes, and transfer screens, with independent review still pending. Helper routing uses Gemini 3.8 Flash for most UI and test units and Codex Spark for mechanical units, with Claude reviewing helper diffs, while nothing is deployed and production stays on `main`. See the
  [active plan](docs/PLAN-LV-ZION-APP.md) and [handoff](docs/HANDOFF.md).
  Production still follows `main` and remains unchanged; no deployment occurred.
  Commit `9ee85f1` lands Rooms fail-closed repairs, and commit `18f72cd` lands the cumulative browser guard across all LV Zion Playwright configs and specs. On September 2, 2026 the branch gained Section 5A support-session security (migration 047), the Section 7 Firebase ingestion receiver (migration 048), the Section 8B client-safety unit, backend authoring routes with the authority transition ledger (migration 049), and the Administrator authoring screens with the schedule-authority surface, and the Section 9A.4 candidate manifest and release scans, each with a Claude controller review PASS and independent review pending; Section 5B support-mode interface landed on September 3, 2026 with both member browser journeys green. On September 3 Anthony reduced the review tier to one controller pass per unit, waived the pending independent reviews for release, and authorized the release train to proceed without owner pauses. Release 1 shipped on September 3, 2026: production `main` at `a5689e2` (deployment `dpl_5Cy1ynYnp6cz1j7f5RhxUteF2fHj`) with migrations 043 through 049 applied (schema 1049); support mode was switched on the same afternoon (Section 9C step 1); account transfer and Worship authoring stay off behind their flags until Anthony turns them on.
- **Receipt gate:** [Entry repair handoff](docs/PLAN-2026-ENTRY-REPAIR.md) records
    the reviewed server gate, production migration, live deployment, verified
    Mac receipt consumed by the approved repair, authenticated admin status
    proof, and the idempotent re-run. The human `2026 Entry` tab remains
    read-only.
- **Study Rooms unification (Sections 4–5 integrated dark):** the reviewed
  priority-override and day-of reservation tools are included in the current
  `main` release. Production migrations `039` → `040` → `041` were applied first
  and verified at schema `1041`. The child flags
  `ROOMS_MEMBER_BOOKING_ENABLED`, `ROOMS_PRIORITY_WORKFLOWS_ENABLED`, and
  `ROOMS_DAY_OF_ENHANCEMENTS_ENABLED` remain absent, so none of the new member
  writes or workflows are available yet. The established
  [Firebase scheduler](https://lvrooms.web.app) remains authoritative and does
  not synchronize with LV Zion. The complete evidence and Section 6 handoff are
  in [PLAN-ROOMS-UNIFICATION.md](docs/PLAN-ROOMS-UNIFICATION.md). Anthony waived
  a new Opus release review on August 14; the Sol-only release review approved.
- **The shared temporary Worship admin PIN is GONE (August 7, 2026).**
  `WORSHIP_TEMPORARY_ADMIN_PIN` was removed from Vercel Production at the flip, so
  `/worship/admin-access` answers `404` and every session it had already issued is
  refused immediately. That PIN signed a stranger in as the first active administrator
  and cleared every passkey step-up in Worship. **Do not put it back** without reading
  fact 15 of [docs/HANDOFF.md](docs/HANDOFF.md).
- **The legacy Prime Time app is deliberately shut,** on its own fail-closed switch
  `LEGACY_PRIME_TIME_ENABLED`. Demo mode used to hide it as a side effect; the flip made
  it a decision. Nothing is deleted — one variable brings all eleven paths back.
- **Launch completed July 30 – August 8, 2026:** the production deployment,
  simple sign-in, email recovery, front door, module-grants boundary, and Sheet
  connection ([docs/SHEET-CONNECT.md](docs/SHEET-CONNECT.md)) are complete. The
  app's own Sheet tab feeds the live schedule with 134 published services, six
  departments, and sixteen duty roles. Preaching Companion remains parked and
  closed. The E1 documentation work closed August 8. On August 9 Anthony
  reported that sign-in succeeds but the tested account has no visible app data,
  duty schedule, Presider song-selection control, or admin controls. A read-only
  production check confirms the account is already active, verified, and an
  app administrator. On August 9 the 509-song source was imported and the
  production planner gate was enabled on the published `8a3334a` build. E2 is
  not passed: the app's canonical `LV Zion Schedule` tab still has zero duty
  cells because the connected Sheet account is read-only. The human `2026 Entry`
  tab has 457 assignments in the app's July–December window; 376 exact matches
  are now published in production through six verified batches, while 81 need
  explicit roster-name mapping. No notifications were created.
- **Rosters are loaded (August 6, 2026): 49 members across five departments** — Worship
  19, Usher Sisters 9, Usher Brothers 8, Translation 7, Lobby 6. **Media is 0 on
  purpose**: the Sheet lists no Media Booth members yet. Every name matches the Sheet
  export byte for byte. The entries are name-only: **no account is linked to any of them
  yet**; linking needs a worship invitation the member accepts and completes through
  the current password setup.
- **There are two administrator accounts.** Both use the same username-or-email plus
  password sign-in. The backup account still needs a confirmed recovery address and
  password setup if Anthony has not completed those owner steps; the Members & access
  screen provides the recovery-email control.
- **Simple sign-in is LIVE and proven on the real site (August 7, 2026).** Everyone,
  including administrators and coordinators, uses one form with a username or email
  and a password. Password reset by email is the only self-service recovery path and
  requires a confirmed address. Migration `027` is applied, the email-delivery secrets
  are in Vercel, and password reset was proven on production.
  Mail sends through **Brevo** and arrives from Brevo's authenticated `@brevosend.com`
  subdomain — Anthony's accepted choice; a domain of his own would put LV Zion's name on
  the From line but is not required. `email-delivery.ts` also supports Resend and picks
  by whichever key is set.
- **The front door is built and open (August 7, 2026).** A member of the
  congregation with no account at all can now ask for one at
  `/partner/request-access`: name, email, department, optional note. LV Zion answers
  the same sentence whoever asked, mails a confirmation link, and only once that link
  is opened does the request reach the department coordinator, under Worship →
  **Invites & requests**. Approving creates a real invitation and **emails it** — the
  coordinator only ever sees a masked address like `n••••••@example.com`. When the
  member accepts, the address they already proved is on their account **already
  verified**, so the member can set a password and sign in with the normal form.
  The page and both APIs are open in the current production release. A confirmed
  request can be approved, and the invitation can be completed with a password.
  Migration `028` was applied to production on August 7, 2026 (Section 5); the
  dated August 7-8 rollout record read schema `1032` after the module-grants
  rollout. The later [August 28 production activation record](docs/HANDOFF.md#verified-production-activation)
  documents migration `042` / schema `1042` as the last locally documented and
  verified state. Live schema was not queried in this documentation pass.
- **Duty reminders are built and deliberately dark (August 7, 2026).** They go out by
  **email** through Brevo — the same sender as reset and verification mail — with SMS still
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
- **The song module is imported into LV Zion (August 9, 2026).** Migration `030`
  creates the tables the New Song system needs —
  the 509-song catalog, setlists with their songs in order, append-only sung history, a
  trigger-maintained times-sung/last-sung cache, presiders and the name-variant map.
  The church's source remains in Firebase, where it stays canonical until the Signal
  robot is retired. The whole import was rehearsed against a throwaway database built
  from every migration and the **real** 110 setlists, 351 songs with history and 1,016
  sung entries: it matched exactly. The approved import then populated production
  without pruning; older production-only rows were preserved. Run the rehearsal any
  time with `npm run songs:export && npm run songs:rehearse` — that touches nothing
  live. **Migrations `029` and `030` are applied to production** (August 7, 2026;
  schema `1032`, verified object-by-object against a clean replay of all 33 migration
  files). At that August 7 rollout, the recorded schema was `1032`; the later
  [August 28 production activation record](docs/HANDOFF.md#verified-production-activation)
  documents migration `042` / schema `1042` as the last locally documented and
  verified state. Live schema was not queried in this documentation pass.
  **One decision is Anthony's:** the
  imported history carries member names going back to January 2026, which is older than
  the app's own six-month retention rule — the function that would age those names out
  exists and is deliberately switched off, with both options written out in the setup
  guide.
- **The presider's song planner is built and enabled in production (August 9, 2026).** The New
  Song picker from the Firebase app now lives inside Worship Duty: a presider opens
  their own service, searches the 509-song book by title or number, sorts it by least
  sung or longest since sung, sees how many days ago each song was last used, orders
  the list, sets the Glory and Thanks songs, and marks the service sung — which is what
  updates every count. Coordinators can plan for anyone and record a song sung with no
  plan behind it. A Presider duty row carries a "Plan the songs for this service" link
  straight into it. The production flag is now true and the catalog is populated. If
  the picker is absent after a fresh sign-in, record the exact screen for the live
  UI/session check; do not create another account.
- **The Signal song robot now writes to LV Zion too (August 7, 2026).** When somebody
  posts the hymn numbers in the worship Signal group after a service, that service is
  now recorded in LV Zion as well as in Firebase. Firebase stays the master copy until
  the retirement step. If LV Zion is unreachable the robot holds the service in a retry
  queue and delivers it on the next run — and the Signal reading, the Firebase write,
  and the church-announcements feed that shares the same connection are untouched
  either way. Each delivery logs a parity line comparing the two systems into
  `~/tools/song-ingest/ingest.log`.
- **The former public-demo behavior is historical.** It ended on August 7, 2026 when
  `LV_ZION_PUBLIC_DEMO=false` went live. The current public split is described above:
  Worship uses the shared sign-in form, Study Rooms exposes only its redacted board
  publicly, and Preaching Companion remains parked and closed. The old
  `/partner/access`, `/partner/email`, and `/partner/recover/*` behavior is retained
  only in the handoff history.
- **Off-site backup: live and rehearsed.** The production database is backed up nightly
  at 3:30 AM by [`/Users/anthony/Projects/church-data-backup`](</Users/anthony/Projects/church-data-backup/README.md>),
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
- **Study Rooms release record:** Three fictional, clickable phone-and-desktop
  directions are preserved on the protected feature branch. Anthony selected
  **Open Span** on July 31, 2026. The real public redacted `/rooms` board,
  public `/rooms/tv` lobby, server-only Postgres domain, and dry-run Firebase
  importer are integrated into LV Zion's production code. On August 1, the
  additive migration, encrypted backup/restore rehearsal, and two identical
  Firebase import dry runs passed (18 active upcoming bookings; 4 uniquely
  linked, 14 deliberately unclaimed). The production database credential was
  then rotated through Supabase, its Vercel and backup Keychain connections
  were verified, and the production deployment passed. On August 1,
  `STUDY_ROOMS_ENABLED=true` opened the public board and public lobby. The
  final Firebase import reconciled 18 active future reservations (4
  account-linked and 14 deliberately unclaimed for future coordinator management).
  By Anthony's August 1 decision, the established Firebase scheduler at
  `lvrooms.web.app` remains live alongside LV Zion. The two systems are
  independent calendars; reservations do not synchronize between them.
  The [protected Study Rooms preview](https://lv-preaching-git-codex-lv-zion-study-rooms-lvzion.vercel.app/rooms-preview)
  is the approved August 1 full-day phone timeline; its exact phone reference
  is frozen at approval revision 3.
- **Protected Worship review:** https://lv-preaching-git-codex-lv-zion-worship-duty-lvzion.vercel.app/worship-directions keeps all three fictional design records. The implemented fictional journey is `/worship-preview`; the branch preview must redeploy before that route reflects the latest commit.
- **Revised Worship Duty release is LIVE and verified (August 13, 2026).**
  [Worship design and function plan](docs/PLAN-WORSHIP-DESIGN-FUNCTION.md)
  Section 9 is complete: production deployment (commit `de0b95d`) and
  Anthony-only authenticated live verification both passed, with two recorded
  limitations and two Anthony-approved documented noncritical findings; see
  [Claude Worship Release Handoff](docs/CLAUDE-WORSHIP-RELEASE-HANDOFF.md) for
  the full record. The only remaining Worship release work is the old Firebase
  app's read-only legacy-warning period and later redirect.
  [Worship implementation plan](docs/WORSHIP-IMPLEMENTATION-PLAN.md) is the older launch record.
- **Production address:** https://lvzion.vercel.app, added as an additional
  domain on July 30, 2026. The Vercel project was never renamed, because
  renaming would release `lv-preaching.vercel.app` to strangers; the old address
  stays assigned to the same project and redirects. The current sign-in form is
  the same on either address: username or email plus password; no passkey or
  device re-registration is part of the current release.
- **Anthony’s private Mac app:** http://localhost:3012/partner — starts automatically, skips sign-in, and uses its own encrypted sample database.
- **Anthony’s private iPhone app:** use the private address printed by `./scripts/install-private-pilot.sh` — Home Screen installation and sign-in-free opening were verified by Anthony on July 29, 2026; it is available only through Anthony’s Tailscale identity while the Mac is awake.
- **Protected Companion Path preview:** https://lv-preaching-git-codex-preaching-companion-lvzion.vercel.app/companion-directions — the approved phone-and-desktop direction with fictional data; Vercel authentication protects the branch deployment.
- **Clickable Companion Path model:** `/companion-directions/companion-path` on the protected preview — the complete fictional Today-to-follow-up journey plus important states.
- **Legacy Prime Time:** https://lvzion.vercel.app/prime-time — closed in production;
  preserved only for historical sign-up and route records.
- **Fictional phone preview:** https://lv-preaching-partner-preview.vercel.app — sample data only, safe to explore and reset.
- **Private source backup:** `github.com/lovelaceaml-hub/preaching`.

## Historical release record (pre-simple-signin)

The July 30 release record adds the Anthony-approved Companion Path, Today/Schedule/Contacts/Places/Me navigation, seven-day 6 AM–10 PM availability, member-created schedules, leader review, reusable group join links, private calendar sync, exact preaching counts, casting lots, shared reports, encrypted contact/profile details, Bible teachers, follow-up, studies, DNC, and append-only history. It is preserved as design and implementation history; the Companion route is closed in the current production release.

The July 30 Worship release adds the repaired Service Timeline Worship Duty module: shared account invitations, server-side account and module authorization, reviewed-draft Google Sheet publishing with exact rollback, cross-department assignment protection, multi-department rosters, requested availability exceptions, full member schedules, Presider song plans, a 509-song rule catalog, six-month retention, generic push, and encrypted backup rehearsal. Additive migrations `022`–`025` were applied to production on July 30, 2026 behind a verified 75-table/938-row logical backup, taking it to schema `1025`.

The branch also carries the launch changes Anthony approved on July 30, 2026: a
two-module home at `/`, Companion opening to all age groups the moment
`PREACHING_COMPANION_PILOT_AGE_GROUP_ID` is removed from the environment, a
`WORSHIP_ENABLED=false` kill switch covering every Worship page and API route,
production `404`s for every preview and design-gallery route, and an installed
PWA that starts at the shared home instead of inside one module. The current
simple sign-in change replaced the earlier PIN/passkey credential split with one
username-or-email plus password form for every account.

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
- [Operations Runbook](docs/OPERATIONS-RUNBOOK.md): Worship authority, Sheet precedence, bridge boundary, and rollback
- [Firebase Data Inventory](docs/FIREBASE-DATA-INVENTORY.md): static 13-resource authority ledger
- [Worship Firebase Sync Contract](docs/WORSHIP-FIREBASE-SYNC-CONTRACT.md): frozen future bridge wire contract
- [Handoff](docs/HANDOFF.md) — verified state, remaining gates, and rollback
- [Audit Remediation Report](docs/AUDIT-REMEDIATION-REPORT.md) — severity-ranked findings, corrections, and release decisions
- [Worship Implementation Plan](docs/WORSHIP-IMPLEMENTATION-PLAN.md) — approved shared-app decisions, security, retention, and rollout gates
- [Worship Design Directions](docs/WORSHIP-DESIGN-DIRECTIONS.md) — Service Timeline approval and the three preserved design records
- [Study Rooms Design Directions](docs/ROOMS-DESIGN-DIRECTIONS.md) — Open Span approval and the three preserved clickable directions
- [Study Rooms Release Runbook](docs/STUDY-ROOMS-RELEASE-RUNBOOK.md) — backup, migration, count comparison, cutover, and rollback gates
- [Agentic Design Research](docs/DESIGN-RESEARCH-2026-07-28.md) — evidence, resolved disagreements, and the approved visual integration
- [All documents](docs/)

### Which documents are current, and which are historical

The [Current Release Contract](docs/CURRENT-CONTRACT.md) is the shortest live
reference. Use the [Handoff](docs/HANDOFF.md), [User Manual](docs/USER-MANUAL.md),
[Setup Guide](docs/SETUP-GUIDE.md), [Troubleshooting](docs/TROUBLESHOOTING.md), and
[August 2026 Entry Repair Plan](docs/PLAN-2026-ENTRY-REPAIR.md) for current operations.

The design, audit, research, and pre-launch planning documents are retained as
dated records. Each now carries a current-contract note where its historical
authentication, pilot, or rollout details could otherwise be mistaken for live
instructions. [Authentication History](docs/AUTHENTICATION-HISTORY.md) explains
the retired flows. [Codex Handoff](docs/CODEX-HANDOFF.md) is now only a short
compatibility redirect; its original body is preserved under `docs/history/`.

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
- Members sign in with a unique username or email plus password. Existing accounts may use their old name once to choose a username; members without a password use the password-reset path. The device stays signed in until manual logout or credential recovery.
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
npm run migrate:partner:manifest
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

The complete branch install path starts with `migrations/legacy/000_base_schema.sql`, followed by the checked-in Partner migrations `000` through `044`, including `044_admin_account_lifecycle.sql`. `migrations/partner/045_account_transfers.sql` remains untracked branch work and is not a checked-in commit or production migration. Both runners are ordered, checksummed, and transactional; the Partner runner fails closed if the shared legacy base is absent. The 18 tables added by Rooms migrations `039` to `041` have RLS enabled and no direct browser-role grants; only the ten approved resource feature tags were seeded, and all new workflow tables began empty. The Rooms domain still holds the 18 imported reservations, allocations, and audits; legacy free-text sign-ups remain preserved as history and are never converted into member identities.

### Partner migration safety boundary

Run `npm run migrate:partner:check`, `npm run migrate:partner:manifest`, and `npm run migrate:partner:rehearse` without `DATABASE_URL` or production environment markers. They load the checked-in files, validate their exact bytes and schema declarations, emit the versioned manifest, and rehearse against fresh in-memory PGlite. The rehearsal never opens a network connection.

For an approved isolated database, run `npm run migrate:legacy` before `npm run migrate:partner` with a session connection on port `5432`. The runner requires an exact ordered checksum prefix, applies each pending file in its own transaction, and commits its ordered-ledger row in that same transaction. It refuses the transaction pooler on `6543`, known production databases under an isolated target, production aliases, and inherited authority flags.

[Section 9B](docs/PLAN-LV-ZION-APP.md#section-9b-anthony-authorized-production-release) is the only production application procedure. The repository runner refuses `--target=production` before creating a Postgres client. Section 9B uses the exact signals `--target=production`, `--authority=section-9b`, and `--expected-manifest-sha256=<reviewed digest>` as its reviewed handoff record. No environment variable overrides this gate, and connection strings or passwords are never printed.

The master location list is [src/data/locations-seed.json](src/data/locations-seed.json). Existing location data is preserved; leaders approve genuinely new member requests before those places become selectable.
