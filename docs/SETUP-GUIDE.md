# Preaching Partner — Setup Guide

Last updated: July 28, 2026

This guide is for Anthony or a trusted technical operator. Members do not need to install software; they use a private invitation link and create a personal six-digit PIN.

## Current release boundary

- Public production: https://lv-preaching.vercel.app — opens Partner Scheduling.
- Legacy fallback: https://lv-preaching.vercel.app/prime-time — preserve until the controlled rollout is complete.
- Fictional preview: https://lv-preaching-partner-preview.vercel.app — contains no real accounts, contacts, database, or secrets.
- Production branch: `main`.

The production schema is current through Partner migration `013`. Do not create real invitations until the first administrator creates a personal PIN and verifies sign-in on a physical device.

## Local setup

```bash
git clone https://github.com/lovelaceaml-hub/preaching.git
cd preaching
npm install
npm run dev
```

Open http://localhost:3000.

Local development can use `SQLITE_PATH` and a temporary `ADMIN_PASSCODE`. Never reuse the production passcode. The first Partner Scheduling administrator is created through the bootstrap screen; after that, normal access uses full name plus PIN or an optional passkey.

## Environment variables

Store real values only in Vercel’s encrypted environment settings or a local untracked `.env.local`.

Required for production:

| Name | Purpose |
|---|---|
| `DATABASE_URL` | Supabase Postgres connection string |
| `ADMIN_PASSCODE` | One-time first-administrator bootstrap and legacy admin protection; use a unique random value of at least 12 characters |
| `PARTNER_WEBAUTHN_ORIGIN` | Exact HTTPS production origin |
| `PARTNER_WEBAUTHN_RP_ID` | Production hostname, without protocol or port |
| `PARTNER_RECIPIENT_HASH_KEY` | Keyed invitation/recovery recipient hashing |
| `PARTNER_RATE_LIMIT_KEY` | Authentication rate-limit hashing |
| `PARTNER_PIN_PEPPER` | Vercel-managed secret mixed into every per-user salted PIN hash; production PIN operations fail closed when absent |
| `PARTNER_PHONE_ENCRYPTION_KEY_V1` | Versioned phone-number encryption key |
| `PARTNER_PHONE_LOOKUP_KEY` | Phone lookup HMAC key |
| `CRON_SECRET` | Protects reminder processing |

Required when texting is enabled:

| Name | Purpose |
|---|---|
| `TWILIO_ACCOUNT_SID` | Twilio account |
| `TWILIO_AUTH_TOKEN` | Webhook validation and API authorization |
| `TWILIO_VERIFY_SERVICE_SID` | Phone-ownership verification |
| `TWILIO_MESSAGING_SERVICE_SID` | Approved toll-free reminder sender |

Use different database, origin, RP ID, secrets, and Twilio test configuration for previews. A preview must never point at production Supabase.

## Safe migration procedure

The complete empty-install path applies `migrations/legacy/000_base_schema.sql` before Partner migrations `000` through `013`. The Partner runner refuses to start when the shared legacy tables are absent. Both runners reject missing files, changed checksums, or failed transactions. Migration `013` adds reviewed member/invitation titles, normalized login names, salted PIN credentials, PIN audit/rate-limit operations, and PIN-authenticated sessions while preserving existing passkeys.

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

Never convert legacy typed names into authenticated member identities. Placement begins only through a scoped invitation.

### July 28 production migration record

Before migration, a private production snapshot was verified. The checked legacy migration and Partner migrations through `013` were then recorded in the ledgers. Post-migration verification found schema version `1013`, 1 legacy ledger entry, 14 Partner ledger entries, server-only table access intact, and unchanged legacy record counts.

## Twilio setup

Anthony owns the Twilio account.

1. Create a Verify Service for phone ownership.
2. Create a Messaging Service using a toll-free sender.
3. Submit and wait for toll-free verification approval.
4. Configure the delivery-status and incoming-message webhook URLs under `/api/partner/twilio/`.
5. Add the four Twilio environment variables.
6. Test verification, each reminder category, delivery/failure recording, duplicate webhooks, STOP, HELP, number replacement/deletion, and quiet hours on real devices.

Do not enable reminders merely because code tests pass. Carrier approval and real delivery evidence are release gates.

The app exposes `/api/partner/reminders/process` for authenticated scheduled processing. Configure an approved scheduler to call it at least every ten minutes with `CRON_SECRET`. The current Vercel Hobby plan permits only one cron run per day, so it cannot meet the launch timing. Upgrade to Vercel Pro or configure another authenticated scheduler before enabling member reminders.

## Release verification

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

Also verify on real iPhone and Android hardware:

- invitation PIN setup and sign-in, including two people with the same display name,
- optional Face ID/fingerprint enrollment and sign-in,
- leader-assisted PIN recovery and old-session/passkey revocation,
- phone verification and STOP,
- location change and both reconfirmations,
- and slow/error behavior.

For the legacy Prime Time fallback, also verify that public board/home responses contain counts only, owner lookups use the private request header, coordinator sign-in survives navigation, sign-out revokes access, and two people with the same display name retain separate records.

## Rollback

Do not roll back to an older build that exposes partner tables. If a serious issue appears:

1. Stop new invitations, publications, reminder processing, and legacy public writes as appropriate.
2. Redeploy the last security-compatible release in read-only maintenance mode.
3. Preserve audit and delivery records.
4. Restore from the verified backup only if the migration itself damaged data.
5. Correct the issue in a branch, repeat the preview checks, and redeploy.
