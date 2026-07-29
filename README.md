# LV Preaching

A mobile-friendly app for organizing Las Vegas preaching work.

## Quick links and release status

- **Preaching Partner:** https://lv-preaching.vercel.app — the main address and installed app open the private Partner experience.
- **Legacy Prime Time fallback:** https://lv-preaching.vercel.app/prime-time — preserved temporarily for historical sign-ups and controlled fallback.
- **Fictional phone preview:** https://lv-preaching-partner-preview.vercel.app — sample data only, safe to explore and reset.
- **Private source backup:** `github.com/lovelaceaml-hub/preaching`.

The July 28 upgrade adds bounded loading and retry states, username-and-PIN access, long-lived device sessions, compact private names, overlapping admin/group/unit leadership, bulk group/unit creation, admin invitations, optional encrypted invitation contacts, permanent deletion with tombstones, organized Places, in-app support, and a corrected LV app icon. The production database is current through Partner migration `015`. Texting remains off until carrier approval and real-device delivery checks pass.

## Documentation

- [User Manual](docs/USER-MANUAL.md) — what members and leaders do
- [Setup Guide](docs/SETUP-GUIDE.md) — safe setup, secrets, migrations, and deployment
- [Creation Guide](docs/CREATION-GUIDE.md) — architecture and design decisions
- [Partner Scheduling Plan](docs/PARTNER-SCHEDULING-PLAN.md) — launch gates and current status
- [Troubleshooting](docs/TROUBLESHOOTING.md) — common member and operator problems
- [Handoff](docs/HANDOFF.md) — verified state, remaining gates, and rollback
- [Audit Remediation Report](docs/AUDIT-REMEDIATION-REPORT.md) — severity-ranked findings, corrections, and release decisions
- [Agentic Design Research](docs/DESIGN-RESEARCH-2026-07-28.md) — evidence, resolved disagreements, and the approved visual integration
- [All documents](docs/)

## Partner Scheduling behavior

- Administrators edit age groups, groups, people, and leaders. Group leaders edit units, unit leaders, and people in their group; unit leaders manage ordinary members in their unit.
- Invitations require Pastor, Elder, Missionary, Deacon, Brother, or Sister. Administrators can invite another administrator, and authorized leaders can create multiple groups/units without losing an invitation in progress.
- One-use invitation links expire after 72 hours. The intended placement becomes active only after the member creates a personal six-digit PIN.
- Members sign in with a unique username plus PIN. Existing accounts may use their old name once to choose a username. Face ID/fingerprint remains a username-free option, and the device stays signed in until manual logout or credential recovery.
- Ordinary screens abbreviate titles and hide surnames unless same-first-name collisions require a last initial or full surname. Identity selectors retain full names.
- Every mutation shows progress, prevents duplicate taps, and can safely retry with the same idempotency key.
- Archive shows its impact and blockers before confirmation, cascades only through empty child records, and keeps archived records restorable.
- Delete shows an impact preview and typed-name warning. Historical schedules/audits keep anonymous tombstones and cannot be restored.
- A saved availability template pre-fills Monday–Thursday, 4–8 PM in 30-minute blocks. It does not count until the member confirms that week.
- The deterministic solver prefers the same group, requires one shared continuous hour, may use a three-person team only to avoid leaving someone unmatched, and never creates bridge handoffs.
- Suggestions remain private until reviewed. Group leaders, overseers, or assistant overseers publish.
- Either assigned partner can choose or change the location. A change resets both partners’ confirmations.
- Each partner confirms after publication and again on the preaching day.
- Texting is optional. Phone numbers are separately encrypted, never returned to human roles, and used only by the sending service.
- Invitation email/phone details are optional, encrypted, masked, retained only for delivery, and fall back to Copy/Share if delivery is unavailable.
- Places is organized into Favorites, Browse, My requests, and leader Review. Message support remains available on normal, loading, error, and signed-out screens.
- Members see active names and groups plus published Male Young Adults schedules. Units, roles, availability, phone numbers, and every other age group remain private.

## Development

```bash
npm install
npm run dev
```

Open http://localhost:3000. The legacy app uses local SQLite automatically. Partner Scheduling uses SQLite for ordinary local UI work and Postgres for migration and service integration tests.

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
npm run test:e2e
```

Never commit `.env.local`, database connection strings, Twilio credentials, encryption keys, passcodes, exported member data, or database backups.

## Hosting and data

The production app runs on Vercel and stores live data in Supabase. `main` is the production branch, so a push can deploy publicly.

The complete empty-install path starts with `migrations/legacy/000_base_schema.sql`, followed by `migrations/partner/000_base_schema.sql` through `015_support_deletion_and_tombstones.sql`. Both runners are ordered, checksummed, and transactional; the Partner runner fails closed if the shared legacy base is absent. Legacy free-text sign-ups are preserved as history and are never converted into member identities.

For an approved isolated database or production window, run `npm run migrate:legacy` before `npm run migrate:partner`. On an existing Prime Time database, the legacy migration records and secures the existing base tables without replacing their rows.

The master location list is [src/data/locations-seed.json](src/data/locations-seed.json). Existing location data is preserved; leaders approve genuinely new member requests before those places become selectable.
