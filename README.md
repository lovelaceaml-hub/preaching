# LV Zion

One private, installable app for Worship Duty and, when released, Preaching.

## Quick links and release status

- **Worship Duty implementation:** Anthony selected **Service Timeline**. The
  secure coordinator, member, and administrator journeys are implemented and
  are not released. The previous 22-case phone/desktop suite passed; the
  expanded 26-case suite is compiled but must rerun after the final integrity
  repairs because this session could not relaunch Chromium. The live Firebase
  app, production Sheet, and production database are unchanged.
- **Protected Worship review:** https://lv-preaching-git-codex-lv-zion-worship-duty-lvzion.vercel.app/worship-directions keeps all three fictional design records. The implemented fictional journey is `/worship-preview`; the branch preview must redeploy before that route reflects the latest commit.
- **Approved shared-app plan:** [Worship implementation plan](docs/WORSHIP-IMPLEMENTATION-PLAN.md).
- **Intended production address:** `https://lvzion.vercel.app`, with
  `https://lv-zion.vercel.app` as the free fallback. Neither address has been
  assigned to production yet.
- **Preaching Companion production foundation:** https://lv-preaching.vercel.app — the main address currently runs the verified scheduling release; Companion contacts remain gated until the protected pilot.
- **Anthony’s local private pilot:** http://localhost:3012/partner — `npm run start:pilot` binds only to this Mac, skips sign-in, opens as Anthony administrator, and fills the pilot with clearly fictional groups, members, availability, and partner schedules.
- **Protected Companion Path preview:** https://lv-preaching-git-codex-preaching-companion-lvzion.vercel.app/companion-directions — the approved phone-and-desktop direction with fictional data; Vercel authentication protects the branch deployment.
- **Clickable Companion Path model:** `/companion-directions/companion-path` on the protected preview — the complete fictional Today-to-follow-up journey plus important states.
- **Legacy Prime Time fallback:** https://lv-preaching.vercel.app/prime-time — preserved temporarily for historical sign-ups and controlled fallback.
- **Fictional phone preview:** https://lv-preaching-partner-preview.vercel.app — sample data only, safe to explore and reset.
- **Private source backup:** `github.com/lovelaceaml-hub/preaching`.

The July 29 shared-app branch adds the Anthony-approved Preaching Companion foundation plus the repaired Service Timeline Worship Duty module: shared account invitations, passkey enforcement, reviewed-draft Google Sheet publishing with exact rollback, cross-department assignment protection, multi-department rosters, requested availability exceptions, full member schedules, Presider song plans, a 509-song rule catalog, six-month retention, generic push, and encrypted backup rehearsal. Additive branch migrations run through `025`; they have been rehearsed locally but have **not** been applied to production. Production remains safely feature-disabled at migration `017`, with its verified backup and zero contacts or assignment reports. An isolated database, copied-Sheet pilot, real restore, final browser/fidelity checks, first-user testing, and one real pilot schedule remain release gates.

## Documentation

- [User Manual](docs/USER-MANUAL.md) — what members and leaders do
- [Setup Guide](docs/SETUP-GUIDE.md) — safe setup, secrets, migrations, and deployment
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

For Anthony’s private local pilot:

```bash
npm run build
npm run start:pilot
```

Then open http://localhost:3012/partner. The pilot command generates a private local encryption key when needed, binds only to `127.0.0.1`, skips sign-in, grants the dedicated Anthony pilot identity app-administrator plus Male Young Adults member access, and warms the page before use. It also adds 3 fictional word-combination groups, 12 fictional members, two weeks of availability, and 10 paired schedules without touching production. The bypass flag must not be placed in `.env.local`, Vercel, or an ordinary `npm run dev` command.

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
npm run design:verify
npm run design:review
npm run performance:verify
```

Never commit `.env.local`, database connection strings, Twilio credentials, encryption keys, passcodes, exported member data, or database backups.

## Hosting and data

The production app runs on Vercel and stores live data in Supabase. `main` is the production branch, so a push can deploy publicly.

The complete branch install path starts with `migrations/legacy/000_base_schema.sql`, followed by `migrations/partner/000_base_schema.sql` through `021_reusable_group_join_links.sql`. Both runners are ordered, checksummed, and transactional; the Partner runner fails closed if the shared legacy base is absent. Production remains at `017` until the additive `018`–`021` rollout is separately backed up, approved, and executed. Legacy free-text sign-ups are preserved as history and are never converted into member identities.

For an approved isolated database or production window, run `npm run migrate:legacy` before `npm run migrate:partner`. On an existing Prime Time database, the legacy migration records and secures the existing base tables without replacing their rows.

The master location list is [src/data/locations-seed.json](src/data/locations-seed.json). Existing location data is preserved; leaders approve genuinely new member requests before those places become selectable.
