# Preaching Companion — Setup Guide

Last updated: July 30, 2026

This guide is for Anthony or a trusted technical operator. Members do not need to install software; they use a private invitation link and create a personal six-digit PIN.

## Current release boundary

- Public production: https://lv-preaching.vercel.app — commit `f77ef88` is live with Companion enabled only for the exact Male Young Adults pilot.
- Legacy fallback: https://lv-preaching.vercel.app/prime-time — preserve until the controlled rollout is complete.
- Protected Companion direction gallery: https://lv-preaching-git-codex-preaching-companion-lvzion.vercel.app/companion-directions — fictional data only, behind Vercel authentication.
- Protected clickable Companion Path model: `/companion-directions/companion-path` on the branch preview.
- Production branch: `main`.
- Companion backup branch: `codex/preaching-companion-iphone`.

Production is current through Partner migration `021`/schema `1021`. Protected backup schema `private_backup_pre_018_20260730` contains 68 copied tables and 930 rows with zero count mismatches and no browser-role access. Companion is enabled only when both production settings resolve to the exact Male Young Adults ID; omitting, disabling, or mismatching either value fails closed without deleting data.

## Local setup

```bash
git clone https://github.com/lovelaceaml-hub/preaching.git
cd preaching
npm install
npm run dev
```

Open http://localhost:3000.

Local development can use `SQLITE_PATH`, a temporary `ADMIN_PASSCODE`, and a test-only `PARTNER_PIN_PEPPER`. Never reuse production secrets. The first administrator is created through the bootstrap screen; after that, normal access uses username plus PIN or a passkey.

### Anthony’s sign-in-free private pilot

Install or refresh the dedicated supervised app; do not enable the bypass in ordinary development:

```bash
./scripts/install-private-pilot.sh
```

The installer discovers the current absolute nvm Node path, creates private runtime keys at `data/private-pilot.runtime.env` with mode `600`, builds the app, and installs `com.anthony.preaching-companion` as a Mac LaunchAgent. The supervised process binds only to `127.0.0.1:3012`, warms the app, and stores activity only in `data/private-pilot.sqlite`. It starts after Mac login and restarts if the process exits.

The installer reads the exact Mac hostname and Anthony login from the signed-in Tailscale client, configures only private HTTPS port `10000`, and verifies the local and tailnet paths. It preserves existing Tailscale ports `443` and `8443`. Do not use Funnel.

Then turn on Tailscale on the iPhone and open the private iPhone address printed by the installer in Safari. Choose **Share → Add to Home Screen → Add**.

The local app supplies realistic but unmistakably fictional sample use: 3 groups, 6 units, 12 word-combination member names, availability across the current and next week, 11 two-person schedules, a completed report, an overdue follow-up, and Bible-study progress plus a next appointment. The idempotent rows carry a versioned `private_pilot.mock_seed` audit marker and must never be copied to production.

To stop only this private app while preserving its database and runtime keys:

```bash
./scripts/uninstall-private-pilot.sh
```

Never add `PREACHING_PRIVATE_PILOT_AUTO_ADMIN=true` or the two Tailscale trust values to `.env.local`, Vercel, a shared preview, or the ordinary `npm run dev` command. They belong only in the installer-created, gitignored runtime file used by the loopback service. Production and shared Postgres are denied even if the flag is set accidentally.

## Environment variables

Store real values only in Vercel’s encrypted environment settings or a local untracked `.env.local`.

Required for production:

| Name | Purpose |
|---|---|
| `DATABASE_URL` | Supabase serverless transaction-pooler connection string on port `6543` |
| `ADMIN_PASSCODE` | One-time first-administrator bootstrap and legacy admin protection; use a unique random value of at least 12 characters |
| `PARTNER_WEBAUTHN_ORIGIN` | Exact HTTPS production origin |
| `PARTNER_WEBAUTHN_RP_ID` | Production hostname, without protocol or port |
| `PARTNER_RECIPIENT_HASH_KEY` | Keyed invitation/recovery recipient hashing |
| `PARTNER_RATE_LIMIT_KEY` | Authentication rate-limit hashing |
| `PARTNER_PIN_PEPPER` | Vercel-managed secret mixed into every per-user salted PIN hash; production PIN operations fail closed when absent |
| `PARTNER_PHONE_ENCRYPTION_KEY_V1` | Versioned phone-number encryption key |
| `PARTNER_PHONE_LOOKUP_KEY` | Phone lookup HMAC key |
| `PARTNER_MINISTRY_ENCRYPTION_KEY_V1` | Versioned AES-256-GCM key for contact identity/notes and private member home/work preaching details |
| `CRON_SECRET` | Protects reminder processing |

Companion rollout controls:

| Name | Purpose |
|---|---|
| `PREACHING_COMPANION_ENABLED` | Must be exactly `true` to show contact/report screens; omitted or `false` hides them without deleting recorded data |
| `PREACHING_COMPANION_PILOT_AGE_GROUP_ID` | Stable database ID of the Male Young Adults age group; names are never used as an authorization boundary |
| `PREACHING_PRIVATE_PILOT_AUTO_ADMIN` | Local loopback-only Anthony pilot bypass. Set only by the dedicated `dev:pilot`/`start:pilot` commands; never persist or deploy it |

Required for stored invitation contacts and support replies:

| Name | Purpose |
|---|---|
| `PARTNER_INVITATION_CONTACT_ENCRYPTION_KEY_V1` | Versioned AES-GCM key for delivery-only invitation email/phone; may deliberately share the existing phone key during rotation |
| `PARTNER_SUPPORT_CONTACT_ENCRYPTION_KEY_V1` | Versioned AES-GCM key for optional support reply contacts and administrator notification-email preferences |
| `BREVO_API_KEY` | Invitation email and privacy-safe administrator support notifications |
| `PARTNER_EMAIL_FROM` | Verified Brevo sender address |
| `PARTNER_EMAIL_FROM_NAME` | Sender name shown in invitation/support mail |
| `PARTNER_INVITATION_SMS_ENABLED` | Keep `false` until the Twilio carrier gate passes |

Required when texting is enabled:

| Name | Purpose |
|---|---|
| `TWILIO_ACCOUNT_SID` | Twilio account |
| `TWILIO_AUTH_TOKEN` | Webhook validation and API authorization |
| `TWILIO_VERIFY_SERVICE_SID` | Phone-ownership verification |
| `TWILIO_MESSAGING_SERVICE_SID` | Approved toll-free reminder sender |

Use different database, origin, RP ID, secrets, and Twilio test configuration for previews. A preview must never point at production Supabase.

The protected design gallery does not need a database and is safe to review as fictional static content. Do not use the rest of that branch deployment for authenticated testing until an isolated preview database and preview-only secrets are configured.

## Safe migration procedure

The complete branch install path applies `migrations/legacy/000_base_schema.sql` before Partner migrations `000` through `021`. The Partner runner refuses to start when the shared legacy tables are absent. Both runners reject missing files, changed checksums, or failed transactions. Migrations `014`–`017` add the verified production identity/Companion foundation. Migration `018` adds append-only preaching counts; `019` adds seven-day member scheduling and review notifications; `020` adds encrypted member preaching profiles, calendar feeds, group-default contact visibility, and Bible teachers; `021` adds reusable group/unit join links with per-person approval.

1. Stop invitation and scheduling activity.
2. Verify a current restorable Supabase backup. On plans without managed backups, create and securely store a logical export outside the repository.
3. Record current table counts, the migration ledger, representative legacy-record checksums, and test restore access.
4. Run the checks and rehearsal locally:

```bash
npm run migrate:legacy:check
npm run migrate:partner:check
npm run migrate:partner:rehearse
```

5. Point `DATABASE_URL` at an isolated preview database and run:

```bash
npm run migrate:legacy
npm run migrate:partner
```

On a new database, the first command creates the shared Prime Time tables that Partner assignment foreign keys require. On an existing Prime Time database, it uses `CREATE IF NOT EXISTS`, adds a protected checksum ledger, enables the server-only boundary, and preserves all existing rows; review before/after counts anyway.

6. Deploy the branch preview with preview-only variables.
7. Run the complete browser smoke test and inspect authorization/audit logs.
8. Confirm existing same-name legacy records and all historical rows survive the upgrade.
9. Only after the preview passes, apply the same checked migrations to production.
10. Smoke-test the remediated Prime Time app before inviting anyone.

Production currently stops at `1017`. Before applying `018`–`021`, create and verify a fresh backup, keep `PREACHING_COMPANION_ENABLED=false`, rehearse the exact `1017` upgrade in an isolated database, and verify schema `1021`, RLS/revokes, unchanged legacy counts, and the existing scheduling/Prime Time journeys.

Never convert legacy typed names into authenticated member identities. Placement begins only through a scoped invitation.

### July 28 production migration record

Before migration, a private production backup was verified. The checked legacy migration and Partner migrations through `015` were then recorded in the ledgers. Post-migration verification found schema version `1015`, 1 legacy ledger entry, 16 Partner ledger entries, server-only table access intact, and unchanged legacy record counts.

### July 29 Companion production migration record

Before migration `016`, protected schema `private_backup_pre_016_20260729` copied all 61 public tables. Its manifest and every row count matched the source, and browser roles have no access to it. Migrations `016` and `017` were then applied with the feature disabled. Production verification found schema version `1017`, 18 exact ordered checksums, 18 schema-ledger versions, seven of seven Companion tables under RLS, zero browser-role grants, zero contacts, and zero reports. The server-only deny-all tables intentionally produce informational “RLS enabled, no policy” advisor notices.

### July 30 Companion production release record

Before migration `018`, protected schema `private_backup_pre_018_20260730` copied all 68 public tables and all 930 rows. Source and backup counts matched, and anonymous/authenticated roles cannot access the backup. Checked migrations `018`–`021` advanced production to schema `1021` with 22 ordered checksum matches, required RLS, zero browser-role grants, unchanged legacy sign-ups, and zero contacts/reports. Production settings enable Companion only for the exact Male Young Adults ID. Commit `f77ef88` passed 89 Vitest tests, 83 applicable production browser journeys across desktop/phone, 8 private-pilot browser journeys, TypeScript, ESLint, dependency audit, design contract, build, migration checks, and independent review before deployment.

## Twilio setup

Anthony owns the Twilio account.

1. Create a Verify Service for phone ownership.
2. Create a Messaging Service using a toll-free sender.
3. Submit and wait for toll-free verification approval.
4. Configure the delivery-status and incoming-message webhook URLs under `/api/partner/twilio/`.
5. Add the four Twilio environment variables.
6. Test verification, each reminder category, delivery/failure recording, duplicate webhooks, STOP, HELP, number replacement/deletion, and quiet hours on real devices.

Do not enable reminders merely because code tests pass. Carrier approval and real delivery evidence are release gates.

The app exposes `/api/partner/reminders/process` for authenticated scheduled processing. Its checked-in Vercel cron runs daily so expired invitation delivery contacts are purged even while reminders are disabled. Administrators opt into privacy-safe support alerts from the support inbox; the address is encrypted and only active administrators with that preference receive the secure app link.

Before enabling reminders, configure an approved scheduler to call the same endpoint at least every ten minutes with `CRON_SECRET`. The current Vercel Hobby plan permits only one cron run per day, so it cannot meet reminder timing. Upgrade to Vercel Pro or configure another authenticated scheduler before enabling member reminders.

## Release verification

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
npm run design:verify
npm run design:review
npm run performance:verify
```

`design:approve` is intentionally separate and must run only after Anthony explicitly approves a direction or a material revision. It freezes privacy-safe phone/desktop references and hashes. Never run it merely to clear a mismatch. `design:verify` compares the real Companion routes with those references; `design:review` creates a local reference/actual/difference gallery. `performance:verify` must run against a production build and records Core Web Vitals, transfer size, response time, and 50-request load evidence.

Also verify on real iPhone and Android hardware:

- invitation username/PIN setup and sign-in, including two people with the same first name,
- optional Face ID/fingerprint enrollment and sign-in,
- stalled PIN/passkey/Schedule recovery controls and manual logout,
- the installed icon safe area and minimal **Support** control on signed-out/error screens,
- leader-assisted PIN recovery and old-session/passkey revocation,
- phone verification and STOP,
- location change and both reconfirmations,
- slow/error behavior;
- reusable group-link application and group/unit leader approval;
- seven-day 6 AM–10 PM availability, same-day self-assignment, cross-age exact-username partner, nonblocking leader review, and casting lots;
- one-time and always-sync calendar setup, schedule change, cancellation, and feed revocation; and
- the full Companion path: exact preaching counts, assignment report, multiple/new/existing contacts, seven-day follow-up, scheduled study, completed subject, DNC, group-default visibility, owner/partners-only privacy, named partner/Bible-teacher access.

For the legacy Prime Time fallback, also verify that public board/home responses contain counts only, owner lookups use the private request header, coordinator sign-in survives navigation, sign-out revokes access, and two people with the same display name retain separate records.

## Rollback

The preferred Companion rollback is to set `PREACHING_COMPANION_ENABLED=false` and redeploy. This hides the new screens while preserving schedules, contacts, counts, reports, feeds, applications, and append-only history. Do not drop migrations `016`–`021` or roll back to an older build that exposes partner tables. If a serious issue appears:

1. Stop new invitations, publications, reminder processing, and legacy public writes as appropriate.
2. Redeploy the last security-compatible release in read-only maintenance mode.
3. Preserve audit and delivery records.
4. Restore from the verified backup only if the migration itself damaged data.
5. Correct the issue in a branch, repeat the preview checks, and redeploy.
