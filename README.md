# LV Preaching

A mobile-friendly app for organizing Las Vegas preaching work.

## Quick links and release status

- **Current member website:** https://lv-preaching.vercel.app — the existing Prime Time sign-up app remains public at the root.
- **Partner Scheduling pilot entrance:** https://lv-preaching.vercel.app/partner — do not invite members yet. The remediated candidate is on `codex/partner-scheduling-app`; its database migration and deployment are still gated.
- **Fictional phone preview:** https://lv-preaching-partner-preview.vercel.app — sample data only, safe to explore and reset.
- **Private source backup:** `github.com/lovelaceaml-hub/preaching`.

The branch closes the audit’s confirmed legacy privacy/session defects and hardens Partner Scheduling’s invitations, protected roles, stale confirmations, retry behavior, migrations, and phone/desktop accessibility. It is not yet a live member release: production was intentionally left unchanged, and the Supabase backup/restore, isolated upgrade, Twilio approval, real-device checks, and one complete Monday–Thursday pilot remain gates.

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

- Administrators create Male Young Adults groups. Group leaders create and archive units.
- One-use invitation links expire after 72 hours. The intended placement becomes active only after passkey enrollment succeeds.
- Members finish enrollment with Face ID, fingerprint, or device unlock. Recovery links last 15 minutes.
- A saved availability template pre-fills Monday–Thursday, 4–8 PM in 30-minute blocks. It does not count until the member confirms that week.
- The deterministic solver prefers the same group, requires one shared continuous hour, may use a three-person team only to avoid leaving someone unmatched, and never creates bridge handoffs.
- Suggestions remain private until reviewed. Group leaders, overseers, or assistant overseers publish.
- Either assigned partner can choose or change the location. A change resets both partners’ confirmations.
- Each partner confirms after publication and again on the preaching day.
- Texting is optional. Phone numbers are separately encrypted, never returned to human roles, and used only by the sending service.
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

The current production app runs on Vercel and stores live data in Supabase. A push to `main` can deploy publicly, so launch work stays on the `codex/partner-scheduling-app` branch until the release gates pass.

The complete empty-install path starts with `migrations/legacy/000_base_schema.sql`, followed by `migrations/partner/000_base_schema.sql` through `012_legacy_security_boundary.sql`. Both runners are ordered, checksummed, and transactional; the Partner runner fails closed if the shared legacy base is absent. Production migration must happen only after a verified Supabase backup and isolated rehearsal. Legacy free-text sign-ups are preserved as history and are never converted into member identities.

For an approved isolated database or production window, run `npm run migrate:legacy` before `npm run migrate:partner`. On an existing Prime Time database, the legacy migration records and secures the existing base tables without replacing their rows.

The master location list is [src/data/locations-seed.json](src/data/locations-seed.json). Existing location data is preserved; leaders approve genuinely new member requests before those places become selectable.
