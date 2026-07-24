# Preaching Partner — Setup Guide

Last updated: July 24, 2026

This guide is for Anthony or a trusted technical operator. Members do not need to install software; when the pilot opens, they use the invitation link and create a passkey.

## Current release boundary

- Public production: https://lv-preaching.vercel.app — keep the legacy root working.
- Partner entrance: https://lv-preaching.vercel.app/partner — not yet open for member invitations.
- Fictional preview: https://lv-preaching-partner-preview.vercel.app — contains no real accounts, contacts, database, or secrets.
- Release branch: `codex/partner-scheduling-app`.

Do not merge to `main`, apply production migrations, or invite members until the corresponding launch gates in [HANDOFF.md](HANDOFF.md) are complete.

## Local setup

```bash
git clone https://github.com/lovelaceaml-hub/preaching.git
cd preaching
npm install
npm run dev
```

Open http://localhost:3000.

Local development can use `SQLITE_PATH` and a temporary `ADMIN_PASSCODE`. Never reuse the production passcode. The first Partner Scheduling administrator is created through the bootstrap screen; after that, normal access uses passkeys.

## Environment variables

Store real values only in Vercel’s encrypted environment settings or a local untracked `.env.local`.

Required for production:

| Name | Purpose |
|---|---|
| `DATABASE_URL` | Supabase Postgres connection string |
| `ADMIN_PASSCODE` | One-time first-administrator bootstrap and legacy admin protection |
| `PARTNER_WEBAUTHN_ORIGIN` | Exact HTTPS production origin |
| `PARTNER_WEBAUTHN_RP_ID` | Production hostname, without protocol or port |
| `PARTNER_RECIPIENT_HASH_KEY` | Keyed invitation/recovery recipient hashing |
| `PARTNER_RATE_LIMIT_KEY` | Authentication rate-limit hashing |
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

The partner migrations are `000` through `011` in `migrations/partner/`. The runner rejects missing files, changed checksums, or failed transactions.

1. Stop invitation and scheduling activity.
2. Verify a current restorable Supabase backup. On plans without managed backups, create and securely store a logical export outside the repository.
3. Record current table counts and test restore access.
4. Run the checks and rehearsal locally:

```bash
npm run migrate:partner:check
npm run migrate:partner:rehearse
```

5. Point `DATABASE_URL` at an isolated preview database and run:

```bash
npm run migrate:partner
```

6. Deploy the branch preview with preview-only variables.
7. Run the complete browser smoke test and inspect authorization/audit logs.
8. Only after the preview passes, apply the same checked migrations to production.
9. Smoke-test production before inviting anyone.

Never convert legacy typed names into authenticated member identities. Placement begins only through a scoped invitation.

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
npm run migrate:partner:check
npm run migrate:partner:rehearse
npm audit --omit=dev
npm run build
npm run test:e2e
```

Also verify on real iPhone and Android hardware:

- first passkey enrollment,
- sign-out and passkey sign-in,
- leader-assisted recovery,
- phone verification and STOP,
- location change and both reconfirmations,
- and slow/error behavior.

## Rollback

Do not roll back to an older build that exposes partner tables. If a serious issue appears:

1. Stop new invitations, publications, reminder processing, and legacy public writes as appropriate.
2. Redeploy the last security-compatible release in read-only maintenance mode.
3. Preserve audit and delivery records.
4. Restore from the verified backup only if the migration itself damaged data.
5. Correct the issue in a branch, repeat the preview checks, and redeploy.
