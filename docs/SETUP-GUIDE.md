# LV Zion — Setup Guide

Last updated: August 8, 2026 (Step D3 — module grants enforced)

> ⚠️ **Sign-in changed completely on the evening of August 7, 2026.** One form:
> username OR email, plus a password — for administrators too. Passkeys, PINs,
> magic-link sign-in and every step-up ceremony are gone from the UI and the
> routes (the database tables are kept, unreachable). Sign-up is open at
> `/signup`. Anywhere below that describes a PIN, a passkey, or a step-up as
> the way in is history; read fact −1 at the top of `docs/HANDOFF.md`. The full
> rewrite of this guide is Section 5 of the current plan.

## Migration `031` — open sign-up's rate-limit operation

Section 1 of the simple sign-in plan adds one migration, and it is the smallest
kind: it widens the `CHECK` on `partner_auth_attempts.operation` to accept
`'signup'`. No new table, no new column, no new secret, no environment variable.

It is safe to deploy the code before applying it. `recordAuthOutcome`
deliberately swallows a CHECK violation — a `23514` must never replace a
member's real answer — so without the migration sign-up still works and only
its audit row is lost. Apply it the same way `027`–`030` were applied, from:

```
/Users/anthony/Projects/preaching/migrations/partner/031_open_signup_rate_limit.sql
```

Afterwards `SELECT version FROM partner_schema_migrations ORDER BY version DESC LIMIT 1`
should read `1031`.

## Migration `032` — per-app module grants

Step D1 of the Simple Sign-in plan adds the server-only
`partner_module_grants` table. It records which account may use Worship or
Rooms, who granted that access, when it started, and when it ended. It creates
no rows and opens no module by itself. The file is:

```
/Users/anthony/Projects/preaching/migrations/partner/032_module_grants.sql
```

This migration is additive and must remain immutable after application. It has
one active grant per person and module, preserves ended grants, checks the
grant and ending reasons, and explicitly enables row-level security while
revoking the table from `PUBLIC`, `anon`, and `authenticated`. Do not copy the
rooms-only RLS loop from migration `026`: it does not match a `partner_*` table.

### Anthony's production procedure and application record

Anthony owns the production database change. Apply it only after confirming a
current, restorable encrypted backup and recording the current migration
ledger, table counts, representative legacy-record checksums, and restore
access. This exact procedure was executed on August 8, 2026.

1. In the Supabase SQL editor for project `cvuwdlmlukepwfffpgdu`, first check:

   ```sql
   SELECT version
     FROM partner_schema_migrations
    ORDER BY version DESC
    LIMIT 1;
   ```

   Production is expected to be at `1030` before the pending `031`/`032` pair.
   Do not skip a version: if it is `1030`, apply
   `/Users/anthony/Projects/preaching/migrations/partner/031_open_signup_rate_limit.sql`
   first and then
   `/Users/anthony/Projects/preaching/migrations/partner/032_module_grants.sql`.
   If it is already `1031`, apply only `032`. If it is anything else, stop and
   reconcile the ledger before continuing.

2. Before choosing the runner, inspect the ordered checksum ledger as well:

   ```sql
   SELECT filename, checksum_sha256
     FROM partner_ordered_migrations
    ORDER BY filename;
   ```

   It must be a contiguous prefix of the checked-in files, with every returned
   checksum matching the corresponding file on disk: `000` through `030` when
   production is at `1030`, or `000` through `031` when it is at `1031`. If the
   ordered ledger is missing, has a gap, or has a checksum mismatch, stop and
   reconcile it with the established Management API procedure below. The
   `partner_schema_migrations` version alone is not enough to choose a pending
   file.

3. The preferred path is the repository runner with `DATABASE_URL` set out of
   band to the Supabase **session pooler on port `5432`** — never the app's
   transaction pooler on `6543`:

   ```bash
   cd /Users/anthony/Projects/preaching && npm run migrate:partner
   ```

   The runner reads the checked-in files, verifies every existing checksum,
   takes the ordered-migration advisory lock, applies pending files in order,
   and records each filename/checksum in `partner_ordered_migrations`. Do not
   print or paste `DATABASE_URL` into chat, documentation, or a repository.

4. If the production password is unavailable, use the established Supabase
   Management API procedure recorded in `docs/HANDOFF.md` instead of changing
   the app connection or resetting its password. Read each complete migration
   file byte-for-byte from the two absolute paths above, extract only its
   existing outer transaction body exactly as
   `/Users/anthony/Projects/preaching/scripts/migrate-partner.mjs` does, and
   send the body plus its matching `partner_ordered_migrations` filename and
   SHA-256 row as one transaction under the same
   `hashtext('partner_ordered_migrations')` advisory lock. Apply only the
   pending files in order — `031`, then `032` from schema `1030`, or `032` alone
   from schema `1031`. Do not retype or edit either file. The SQL editor is
   acceptable only for the same byte-exact, ordered procedure with both ledgers
   kept in sync.

5. After the run, verify all of the following in the SQL editor:

   ```sql
   SELECT version
     FROM partner_schema_migrations
    ORDER BY version DESC
    LIMIT 1;

   SELECT to_regclass('public.partner_module_grants');

   SELECT relrowsecurity
     FROM pg_class
    WHERE oid = 'public.partner_module_grants'::regclass;

   SELECT has_table_privilege('anon', 'public.partner_module_grants', 'SELECT'),
          has_table_privilege('authenticated', 'public.partner_module_grants', 'SELECT');

   SELECT count(*) FROM public.partner_module_grants;
   ```

   The latest version should be `1032`, the table should exist, RLS should be
   `true`, and both browser-role privilege checks should be `false`. The
   ordered ledger should contain 33 Partner migration rows. The final count
   query must return `0`; D1 grants no one access. Keep the verified backup and
   the migration files unchanged for the D2 rollout.

### August 8 production migration record

The current encrypted Preaching backup was verified before the change. The
schema ledger was at `1030`, while the custom ordered checksum ledger stopped
at `026`. Schema versions `1027`–`1030` and the representative objects from
`027`–`030` were checked first. Only the missing ordered-ledger metadata for
`027`–`030` was then reconciled with the exact checked-in SHA-256 values; those
migration bodies were not replayed. The exact `031` and `032` bodies were
applied in order under the `partner_ordered_migrations` advisory lock.

Postflight verified schema `1032`, 33 schema-ledger rows, 33 ordered Partner
rows ending at `032_module_grants.sql`, the `partner_module_grants` table with
RLS enabled, `false` SELECT privileges for both `anon` and `authenticated`,
and zero grant rows. The Preaching backup export contained 488 tables and
6,007 rows. The broader multi-source backup job also recorded unrelated
Firestore permission errors; the Preaching export itself was successful.

## Per-app access enforcement — Step D3

The server derives `actor.modules` for every signed-in account. Worship Duty
opens only when the account has an active Worship department membership, an
active Worship grant, or app-administrator authority. Study Rooms opens only
with an active Rooms grant or app-administrator authority. A grant-less account
can still sign in and manage its own account, but authenticated Worship and
Rooms pages and APIs return a calm account-not-included response before reading
module data. The public `/rooms` board and `/api/rooms/tv` remain intentionally
read-only and actor-free; booking still requires the authenticated Rooms API.

Phone verification also requires the Worship module before its rate-limit
bucket or Twilio verification call is reached. Do not replace these checks with
a generic signed-in or congregation-standing test.

**Count who cannot sign in yet, before telling anyone to try.** Existing
accounts hold PINs, not passwords, and their only self-service route back is
"Forgot password", which needs a verified address:

```sql
SELECT count(*) FROM partner_profiles
 WHERE active = 1 AND deleted_at IS NULL AND email_verified_at IS NULL;
```

Anyone in that count needs a leader-issued recovery link from
`/partner/manage` instead.

This guide is for Anthony or a trusted technical operator. Members do not need
to install software; they use a private invitation link and create a personal
six-digit PIN.

## Current release boundary

- Public production: https://lvzion.vercel.app — the shared LV Zion app is
  temporarily sign-in-free. Worship Duty and Study Rooms render read-only,
  schedule-only feeds from their established Firebase schedules; Preaching
  alone uses sample data. LV Zion's real data APIs remain authenticated.
- The project was **not** renamed to get that address — renaming releases
  `lv-preaching.vercel.app` to strangers. It was added as an additional domain
  on the same project, and the old address redirects to it.
- Passkeys are bound to the address that created them, so everyone signs in once
  on the new address and re-registers Face ID/fingerprint. Username plus PIN is
  unaffected **for members**; administrators and Worship coordinators are
  passkey-only and cannot sign in with a PIN at all. See "The address moved to
  lvzion.vercel.app" in `docs/HANDOFF.md` before moving the address again — a
  sole administrator locks themselves out otherwise.
- Current Worship Firebase app: preserve as the rollback system. This launch
  deliberately does **not** retire https://lv-zion-duties.web.app and does
  **not** rewire the Signal song-ingest daemon that its song sub-app feeds.
- Worship design record: `/worship-directions` on the protected branch preview.
  Anthony selected Service Timeline; `/worship-preview` is the fictional
  implementation walkthrough after the latest branch deploy.
- Legacy fallback: https://lvzion.vercel.app/prime-time — preserve until the controlled rollout is complete.
- Protected Companion direction gallery: https://lv-preaching-git-codex-preaching-companion-lvzion.vercel.app/companion-directions — fictional data only, behind Vercel authentication.
- Protected clickable Companion Path model: `/companion-directions/companion-path` on the branch preview.
- Production branch: `main`.
- Companion backup branch: `codex/preaching-companion-iphone`.
- Shared Worship implementation branch: `codex/lv-zion-worship-duty`.
- Study Rooms is live at https://lvzion.vercel.app/rooms. Its August 1 import
  added 18 active future reservations (4 account-linked; 14 unclaimed legacy
  bookings). At Anthony's direction, https://lvrooms.web.app remains a second,
  live Firebase scheduler. The two calendars do not synchronize.

Production is current through Partner migration `026`/schema `1026`, applied
August 1, 2026. A fresh encrypted external backup captured 471 tables and
5,819 rows and passed a 206 non-empty-table restore rehearsal plus a targeted
six-Rooms-table repeat. The Supabase-managed database password was rotated and
the protected Vercel and Keychain connections verified afterward. The final
cutover source snapshot held 129 documents; the idempotent importer produced
18 active reservation/allocation pairs and 18 import audits.

Migrations `022`–`025` are purely additive, so the deployed production commit
`f77ef88` — which asserts schema `1021` exactly — keeps running unchanged
against `1025`. Do not point a branch preview at production Supabase.

### Feature switches

| Variable | Effect |
|---|---|
| `PREACHING_COMPANION_ENABLED` | Master Companion switch. Anything other than exactly `true` hides every Companion screen without deleting data. |
| `PREACHING_COMPANION_PILOT_AGE_GROUP_ID` | **Unset or blank** = Companion is open to every age group. **Set** = Companion is confined to that exact age-group ID. A present-but-malformed value confines and matches nothing, so a typo cannot accidentally open the module. |
| `WORSHIP_ENABLED` | Fail-open. Leave it unset in production. Setting it to exactly `false` returns `404` from every `/worship*` page and every `/api/worship/*` route. `/api/internal/*` is unaffected because it is CRON-authenticated. |
| `WORSHIP_TEMPORARY_PUBLIC_ACCESS` | Exactly `true` lets anyone view the published Worship schedule at `/worship`; omitted or any other value sends a signed-out visitor to `/partner/access`. **Still `true` after the flip, by Anthony's decision** — the congregation can glance at the duty schedule without an account. Names on that page are shortened by `publicPersonName` and the page is `noindex`; see fact 15 of `docs/HANDOFF.md`. It does not expose private Companion/contact APIs. |
| `WORSHIP_TEMPORARY_ADMIN_PIN` | **REMOVED from Vercel Production on August 7, 2026 at the go-live flip. Do not put it back without reading fact 15 of `docs/HANDOFF.md`.** It signed a stranger in as the first active `app_admin`, and that actor clears every passkey step-up in Worship. With it absent, `/worship/admin-access` returns `404` and every temporary session already issued is refused immediately — the check is in `temporaryWorshipAdminActorFromCookie`, not only at issue time, because the cookie is signed with `PARTNER_PIN_PEPPER` rather than with the PIN. |
| `LV_ZION_PUBLIC_DEMO` | Master public-release switch. **Set to `false` in Vercel Production on August 7, 2026 — the go-live flip.** It fails OPEN, so it must be exactly `false`; anything else, including absent, puts the demo back. Setting it to `true` (or removing it) and redeploying is the whole-launch rollback: it closes the member surfaces, the request-access front door and the worship join pages in one move. |
| `LEGACY_PRIME_TIME_ENABLED` | Fails CLOSED. The legacy Prime Time app — `/prime-time`, `/signup`, `/board`, `/locations`, `/me`, `/admin`, `/dispatch`, `/api/directory`, `/api/signups`, `/api/admin` — answers only when this is exactly `true`. It is set nowhere, by Anthony's decision at the flip, because LV Zion replaces it. Demo mode used to hide those paths as a side effect; this makes it a decision. Nothing is deleted. |

Opening Companion to all age groups is therefore an environment change, not a
deployment of new code: delete `PREACHING_COMPANION_PILOT_AGE_GROUP_ID` and
redeploy. Re-adding it re-confines the module immediately.

## Section 10 — the go-live flip (done, August 7, 2026)

What was actually changed in Vercel Production, in this order:

1. Deployed the pre-flip hardening first, so nothing opened onto old code.
2. `vercel env add LV_ZION_PUBLIC_DEMO production` → `false`.
3. `vercel env rm WORSHIP_TEMPORARY_ADMIN_PIN production`.
4. Redeployed, because Vercel snapshots the environment at build time and a
   variable that is not present at build time does not load.

Nothing else was touched. `PARTNER_REMINDERS_ENABLED`,
`WORSHIP_SONG_PLANNER_ENABLED` and `LEGACY_PRIME_TIME_ENABLED` are all still
absent and all three fail closed, so the flip opened the doors without mailing
the congregation, without switching on a planner with an empty song book, and
without handing the legacy app back to the internet.

**Never chain `vercel env rm … && vercel env add …` on one line** — the second
command is silently lost. That cost an hour in Section 3.

### Rolling the launch back

```bash
npx vercel env rm LV_ZION_PUBLIC_DEMO production
```

Then redeploy. With the variable absent, `isPublicDemoMode()` fails open and every
member surface, the front door and the join pages close again in one move. The
alternative, keeping the app open but taking one module down, is
`WORSHIP_ENABLED=false` or `STUDY_ROOMS_ENABLED=false`.

### Opening Preaching Companion

The flip deliberately left it closed. To open it:

```bash
cd /Users/anthony/Projects/preaching && npx vercel env rm PREACHING_COMPANION_ENABLED production
```

then add it again as exactly `true` (a separate command — see the chaining warning
above) and redeploy. The home page card and the module switcher both follow that one
variable, so nothing else needs changing.

### Temporary public LV Zion demo mode

This is the current owner-approved release state. `LV_ZION_PUBLIC_DEMO` is
enabled by default, so all member-facing paths for Worship, Preaching, and
Study Rooms go to their separate public-release pages. Worship Duty and Study
Rooms use their established schedule-only Firebase feeds as the live read-only
source of truth, inside the shared top app switcher. Preaching uses built-in
fictional fixtures and displays **Not released yet — public demo view**.

Do not remove API authorization or database checks to make this mode public.
The browser demos must remain the only member-facing paths. Legacy Prime Time
screens and its public-data APIs, plus the Rooms lobby API, are disabled during
demo mode. To restore the real
member app, set `LV_ZION_PUBLIC_DEMO=false` in Vercel Production and redeploy;
then run the normal authenticated release verification before telling members
to sign in again.

### Temporary public Worship launch mode

This is a narrowly scoped bridge while member accounts are being finished. It
is not a general authentication design: visitors may read only published
Worship services and their published duties. The bottom **Temporary Admin
access** link creates a signed, HTTP-only, 12-hour Worship-only session after
the operator enters the Vercel-stored temporary PIN. Use **Lock admin** in the
Worship header whenever that temporary session is no longer needed. It does
not create a Partner session, so `/partner` and every private contact endpoint
remain unavailable.

To turn it off, delete both `WORSHIP_TEMPORARY_PUBLIC_ACCESS` and
`WORSHIP_TEMPORARY_ADMIN_PIN` from the Vercel Production environment, then
redeploy. This invalidates the temporary path immediately; existing temporary
cookies cannot authorize a request after the switch is absent. Record the
date in `docs/CODEX-HANDOFF.md`.

### Routes that must not appear in production

`/worship-preview`, `/worship-directions`, `/companion-directions`,
`/partner-preview`, and their direction and implementation-state sub-routes
return `404` whenever `VERCEL_ENV=production`. They deliberately key off
`VERCEL_ENV` rather than `NODE_ENV`, because the local design gates run against
production builds and still need these routes to render.

## Local setup

```bash
git clone https://github.com/lovelaceaml-hub/preaching.git
cd preaching
npm install
npm run dev
```

Open http://localhost:3000.

Local development can use `SQLITE_PATH`, a temporary `ADMIN_PASSCODE`, and a test-only `PARTNER_PIN_PEPPER`. Never reuse production secrets. The first administrator is created through the bootstrap screen and must finish passkey registration. Members may sign in with an emailed link, an email and password, or a username plus PIN; administrators and Worship coordinators sign in with a passkey.

**Email sign-in does not run on SQLite.** It needs Postgres, so on a local SQLite
database every email endpoint answers `503 email_auth_unavailable` — which is the
correct behaviour to see, not a misconfiguration. The flows are proven against real
migrations on a real Postgres by `src/lib/partner/email-auth.integration.test.ts`
(`npx vitest run src/lib/partner/email-auth.integration.test.ts`), which runs PGlite
in-process and needs no server.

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

Required for Worship Duty:

| Name | Purpose |
|---|---|
| `WORSHIP_ENCRYPTION_KEY_V1` | Base64 32-byte AES-256-GCM key for accommodations, instructions, push subscriptions, and change-request details |
| `WORSHIP_GOOGLE_SHEET_ID` | ID of the approved canonical master Sheet or copied pilot Sheet |
| `WORSHIP_GOOGLE_SHEET_TAB` | Exact schedule worksheet title |
| `WORSHIP_GOOGLE_SERVICE_ACCOUNT_EMAIL` | Restricted Google service account shared only into the approved Sheet and private backup folder |
| `WORSHIP_GOOGLE_PRIVATE_KEY` | Google service-account private key stored only as a Vercel secret |
| `LV_ZION_BACKUP_ENCRYPTION_KEY_V1` | Independent base64 32-byte key for complete encrypted backup envelopes |
| `LV_ZION_BACKUP_DRIVE_FOLDER_ID` | Private Drive folder shared only with the backup service account |
| `LV_ZION_FUNCTION_BUDGET` | Current Vercel plan function-invocation allowance used for 50/70/85% alerts |
| `LV_ZION_BANDWIDTH_BUDGET_BYTES` | Current Vercel plan bandwidth allowance used for 50/70/85% alerts |
| `PARTNER_CONTACT_RETENTION_HMAC_KEY` | Independent base64 32-byte HMAC key used to preserve only a non-reversible DNC phone marker after contact deletion |
| `WORSHIP_WEB_PUSH_VAPID_PUBLIC_KEY` | Public browser push key |
| `WORSHIP_WEB_PUSH_VAPID_PRIVATE_KEY` | Private server push key |
| `WORSHIP_WEB_PUSH_SUBJECT` | Administrator `mailto:` or HTTPS contact URI used by Web Push |
| `WORSHIP_WEB_PUSH_ALLOWED_HOSTS` | Optional comma-separated additional trusted push-provider hostnames; default Google, Mozilla, and Apple providers are already allowlisted |
| `LV_ZION_DATABASE_BUDGET_MB` | Monitoring budget; defaults to the documented free-tier allowance |
| `LV_ZION_FUNCTION_INVOCATIONS` | Optional trusted provider usage total supplied to the daily snapshot; leave unset rather than guessing |
| `LV_ZION_BANDWIDTH_BYTES` | Optional trusted provider bandwidth total supplied to the daily snapshot; leave unset rather than guessing |

Required for Study Rooms when the module is enabled:

| Name | Purpose |
|---|---|
| `STUDY_ROOMS_ENABLED` | Fail-closed module switch; only exact `true` enables `/rooms`, `/rooms/tv`, and every Rooms API |
| `ROOMS_ENCRYPTION_KEY_V1` | Independent base64 32-byte AES-256-GCM key for private coordinator notes |

Use separate keys for database fields and backup envelopes. Generate keys with
a trusted password manager or `openssl rand -base64 32`; never paste them into
the repository, a screenshot, or chat.

Companion rollout controls:

| Name | Purpose |
|---|---|
| `PREACHING_COMPANION_ENABLED` | Must be exactly `true` to show contact/report screens; omitted or `false` hides them without deleting recorded data |
| `PREACHING_COMPANION_PILOT_AGE_GROUP_ID` | Stable database ID of the Male Young Adults age group; names are never used as an authorization boundary |
| `PREACHING_PRIVATE_PILOT_AUTO_ADMIN` | Local loopback-only Anthony pilot bypass. Set only by the dedicated `dev:pilot`/`start:pilot` commands; never persist or deploy it |

Required for member email sign-in (magic links, passwords, account recovery):

| Name | Purpose |
|---|---|
| `PARTNER_EMAIL_LOOKUP_KEY` | Base64 HMAC key, 32 bytes or more, that turns a member's address into the only searchable value stored for it. Without it no account can be found by address, and every email sign-in endpoint answers `503`. |
| `PARTNER_EMAIL_ENCRYPTION_KEY_V1` | Base64 32-byte AES-256-GCM key for the account email itself. Keep it distinct from the phone, ministry, worship, rooms, and backup keys. |
| `PARTNER_PASSWORD_PEPPER` | Optional. Secret mixed into every salted password hash; falls back to `PARTNER_PIN_PEPPER`, which production already has. Set a separate value if you would rather rotate the two independently. |
| `PARTNER_EMAIL_FROM` | The address the link comes from. **Required** — without a sender nothing can be delivered, so no member can sign in by email. |
| `RESEND_API_KEY` **or** `BREVO_API_KEY` | Whichever is set decides the provider; Resend wins if both are. The choice is about what each one asks of the account owner, not about the code — see the table below. |

These fail closed on purpose. A production deployment missing either key does not
fall back to a weaker scheme and does not write a row it could not read back — it
reports email sign-in as unavailable and leaves PIN and passkey sign-in working.

**Choosing the provider.** `src/lib/partner/email-delivery.ts` supports both and picks
by which key is present, so moving between them is one environment variable and no code
change. They differ only in what they ask of the account owner:

| | Resend | Brevo |
|---|---|---|
| Free allowance | 3,000/month, 100/day | 300/day |
| Sends from | **a domain you own and verify** — no domain, no sending to members | a domain, **or** a single verified address such as a Gmail |
| Wants a postal address | no | yes, on the account |
| Deliverability | DKIM/SPF aligned to your own domain | Brevo signs its own `<id>.brevosend.com` subdomain and rewrites the From line to it when the sender is an address it cannot authenticate, such as a Gmail. Authenticated, but under Brevo's name and on shared reputation. |

LV Zion runs on Brevo with a Gmail sender, so members see `@brevosend.com` on the From
line. Anthony accepted that on August 6, 2026 after reading a real send, which reached a
Gmail inbox. A domain of his own remains the upgrade — LV Zion's name on the From line
and reputation that is nobody else's — and it would also replace `lvzion.vercel.app`
with a real address. Treat it as a Section 5 or Section 10 decision, not a blocker.

Generate and store both keys without them ever appearing in chat, a file, or a
screenshot — the value is piped straight from `openssl` into Vercel:

```bash
cd /Users/anthony/Projects/preaching && printf '%s' "$(openssl rand -base64 32)" | npx vercel env add PARTNER_EMAIL_LOOKUP_KEY production --sensitive
```

```bash
cd /Users/anthony/Projects/preaching && cd /Users/anthony/Projects/preaching && printf '%s' "$(openssl rand -base64 32)" | npx vercel env add PARTNER_EMAIL_ENCRYPTION_KEY_V1 production --sensitive
```

The provider key and the sender address are typed in when prompted:

```bash
cd /Users/anthony/Projects/preaching && npx vercel env add RESEND_API_KEY production --sensitive
```

```bash
cd /Users/anthony/Projects/preaching && npx vercel env add PARTNER_EMAIL_FROM production --sensitive
```

**Rotating `PARTNER_EMAIL_LOOKUP_KEY` orphans every stored address**: the lookup hash
is derived from it, so after a rotation no member resolves by email until each address
is re-hashed. Treat it as permanent unless you are prepared to run that backfill.

Migration `027` creates the tables. It is additive — new columns on `partner_profiles`,
two new tables, and widened `CHECK` constraints — and applies to a live database
without blocking traffic. Apply it before or with the deploy; the code detects schema
`1027` itself and reports email sign-in unavailable until it lands.

### Migration `028` — the request-access front door

Section 4 adds one table, `partner_access_requests`, and nothing else: no new columns
on an existing table, no new secret, no environment variable. It reuses
`PARTNER_MINISTRY_ENCRYPTION_KEY_V1` for the requester's name and note, and the
`PARTNER_EMAIL_*` keys for the address — all three are already in Vercel Production.

It is fully idempotent (`CREATE TABLE IF NOT EXISTS`, `CREATE OR REPLACE FUNCTION`,
`DROP TRIGGER IF EXISTS` before `CREATE TRIGGER`, `INSERT … ON CONFLICT DO NOTHING`
on the version row) and takes no lock on a hot table. Until it is applied, the front
door reports itself unavailable (`503`) rather than erroring, exactly as email sign-in
does for `027`.

Apply it the same way `027` was applied — through the Supabase SQL editor or the
Management API, with the file at:

```
/Users/anthony/Projects/preaching/migrations/partner/028_access_requests.sql
```

Afterwards, `SELECT version FROM partner_schema_migrations ORDER BY version DESC LIMIT 1`
should read `1028`.

**Applying it does not open the front door.** The page and both of its APIs stay shut
while `LV_ZION_PUBLIC_DEMO` is anything other than the string `"false"`. Opening them
is the Section 10 go-live flip, and it happens in the same move as member sign-up.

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

The protected Worship and Preaching design galleries do not need a database and
are safe to review as fictional static content. Do not use authenticated branch
routes until an isolated preview database and preview-only secrets exist.

Before production, open the Vercel account privacy settings and opt out of model
training. Recheck the current Hobby terms and confirm the app remains
non-commercial.

## Safe migration procedure

The complete branch install path applies
`migrations/legacy/000_base_schema.sql` before Partner migrations `000` through
`026`. The Partner runner refuses to start when the shared legacy tables are
absent. Both runners reject missing files, changed checksums, or failed
transactions. Migration `022` adds the server-only Worship domain. Migration
`023` adds retention, generic push-delivery bookkeeping, and capacity
monitoring. Migration `024` adds the isolated Worship-invitation enrollment
bridge for new shared accounts. Migration `025` adds request-bound
unavailable-duty confirmations, cross-department account locking, the
corrected notification constraint, and final release-integrity indexes/RLS.
Migration `026` adds the complete server-only Study Rooms domain and exact
per-unit conflict constraints. It must remain additive; do not remove or rename
the previous migrations.

Run them against production only inside the launch sequence below, after a fresh
verified backup schema. **Use the Supabase session pooler on port `5432` for the
migration run**, never the transaction pooler on `6543`: the runner takes a
session-level advisory lock that the transaction pooler cannot hold. The app's
own `DATABASE_URL` stays on `6543`.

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

6. Share only a copied Sheet and private test backup folder with the preview
   service account.
7. Deploy the branch preview with preview-only variables.
8. Run the complete browser smoke test, cross-department denial checks, Sheet
   publish verification, retention preview, and encrypted backup restore.
9. Confirm existing same-name legacy records and all historical rows survive.
10. Only after the pilot and Anthony’s release approval, apply the same checked
    migrations to production and move the live Sheet.
11. Keep Firebase available until post-cutover parity is verified.

Production currently stops at `1021`. Migrations `018`–`021` are already applied.
Before applying `022`–`025`, create and verify a fresh backup schema, confirm the
`1021`→`1025` rehearsal passes locally, and then verify schema `1025`, 26 ledger
rows, RLS/revokes, unchanged legacy counts, and every existing scheduling
journey. The migrations are purely additive, so the currently deployed build
(`f77ef88`) keeps running correctly against `1025` until the new build ships.

### Copied-Sheet pilot (skipped for this launch — reference only)

Anthony decided on July 30, 2026 to skip the copied-Sheet pilot and share the
service account straight into the live "LV Zion Worship Duty Schedule". The
accepted mitigations are: the Sheet layer only ever writes columns it owns and
verifies each write by reading it back, it refuses to write against a stale
revision and rolls back compensatingly on failure, Anthony confirms the
`import-preview` output before any import, and the Sheet's own version history is
the whole-Sheet rollback. No `sheet-write` or publish happens except on an
explicit human action, and every Sheet action requires a passkey step-up.

The account was created on July 30, 2026 as
`lv-zion-worship@lv-zion-duties.iam.gserviceaccount.com`, with no Google Cloud
project roles — its only access is per-file Drive sharing. Two things about the
live Sheet were discovered while wiring it up and are recorded in
`docs/HANDOFF.md` → "Production configuration": the Sheet is owned by another
member rather than by Anthony, and its real header row is row 2 while this code
reads row 1. Read `docs/HANDOFF.md` before connecting the Sheet for real.

The original procedure is kept here in case a future change warrants a copied
Sheet again:

1. Copy the master Worship Sheet.
2. Create a dedicated Google service account with no domain-wide authority.
3. Share only the copied Sheet and one private backup folder with that account.
4. Configure the preview-only Sheet ID, tab, service-account email, and private
   key.
5. Confirm role-column preview, protected `_LVZION_META`, stale-version
   blocking, owned-column writes, reread verification, and failure recovery.
6. Compare every app result with the copied Sheet before the live Sheet is
   shared.

Never convert legacy typed names into authenticated member identities. Placement begins only through a scoped invitation.

### Restore rehearsal

```bash
npm run backup:rehearse-restore -- /path/outside/the/repo/lv-zion-critical-2026-07-31.json.enc
```

This is the release gate that proves a backup can actually be recovered. It
decrypts a real downloaded envelope with the production code path, builds a
throwaway in-memory PostgreSQL from the checked-in migrations through `026`,
restores every row with all foreign keys deferred so `COMMIT` validates the whole
dataset at once, then checks row counts against the envelope and confirms the
representative accounts, departments, services, assignments, and encrypted
accommodations plus Study Rooms reservations, allocations, and encrypted notes
survived. It never connects to Supabase and never writes to
production.

`npm run backup:rehearse-restore -- --self-test` exercises the same path
with a synthetic envelope and is useful for confirming the script itself still
works after a schema change. It is **not** a substitute for the real run.

`LV_ZION_BACKUP_ENCRYPTION_KEY_V1` must be the same key the envelope was written
with. Keep the downloaded envelope outside the repository and delete it when the
rehearsal is done — the script refuses to read one from inside the repo.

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

Before enabling reminders, configure an approved scheduler to call the same
endpoint at least every ten minutes with `CRON_SECRET`. Vercel Hobby allows
many cron definitions but each definition may run only once per day and with
hour-level timing precision, so it cannot deliver timely reminders or Worship
pushes. Use Supabase Cron plus Vault/`pg_net` to call the authenticated
notification processor. Keep daily backup and retention work on Vercel Cron.

**Worship pushes are already on Supabase Cron (July 31, 2026).** On project
`cvuwdlmlukepwfffpgdu`: `pg_cron` 1.6.4 and `pg_net` 0.20.3 are installed, the
Bearer token lives in Vault as `lv_zion_cron_secret`, and job `1`,
`lv-zion-worship-notifications`, runs `*/5 * * * *` as `postgres`:

```sql
select net.http_get(
  url := 'https://lvzion.vercel.app/api/internal/worship-notifications/process',
  headers := jsonb_build_object('Authorization', 'Bearer ' ||
    (select decrypted_secret from vault.decrypted_secrets
      where name = 'lv_zion_cron_secret')),
  timeout_milliseconds := 55000);
```

Check it with `select * from cron.job_run_details order by start_time desc` for
the schedule and `select status_code, content from net._http_response order by id
desc` for what the app actually answered. A `401` there means the Vault secret
and Vercel's `CRON_SECRET` have drifted apart; re-create the Vault secret rather
than changing the app. The daily Vercel cron on the same route is left in place
as a harmless fallback — the processor is idempotent.

**Reminder processing is on the same footing as of August 7, 2026 (Section 6).**
`/api/partner/reminders/process` is meant to run every ten minutes on Supabase
Cron, with the daily Vercel cron kept as a harmless fallback (the processor is
idempotent). The job SQL is an owner step — see "Owner steps to finish Section 6"
below.

### How reminders decide whether to send anything

Two independent switches, and BOTH must be set exactly. The gate is
`reminderGate()` in `src/lib/partner/reminder-gate.ts` and it **fails closed** —
the opposite of `isPublicDemoMode()`, deliberately:

| Variable | Value that opens it |
|---|---|
| `LV_ZION_PUBLIC_DEMO` | exactly `"false"` (the Section 10 go-live flip) |
| `PARTNER_REMINDERS_ENABLED` | exactly `"true"` (reminders' own switch) |

`PARTNER_REMINDERS_ENABLED` is **not set anywhere today**, so reminders are dark:
the cron runs, the invitation-contact purge happens, and nothing is queued and
nothing is sent. The two switches are separate on purpose — opening the doors to
visitors must not, on the same afternoon and by accident, also start mailing the
whole congregation.

Underneath the gate there is a second, stronger guarantee: a reminder can only
be delivered to a **verified account email** or a **verified, consented phone**.
A roster entry is a name, not an account — the 49 imported members have neither,
so there is no address for the processor to reach even if both switches were on.
`src/lib/partner/reminder-delivery.integration.test.ts` proves both halves
against the real migrations.

### Channel: Brevo email first, Twilio SMS underneath

Migration `029` lets a delivery record `provider = 'brevo'`. There is no channel
column on the job: the channel is resolved per job at send time by
`resolveReminderChannel` — verified account email wins, a consented phone is the
fallback, and a member with neither has their job cancelled rather than retried.

Email won because every onboarded member has one (it is how they sign in), it
costs nothing, and it does not wait on Twilio's toll-free verification, which
has never been cleared. The emailed body deliberately says **less** than a text:
no partner, address, date or time — an inbox can be shared, forwarded, and
outlive the account, so the mail says only that something is waiting and links
to `/partner`, where the reader must be signed in to learn anything.

### Web push: assessed, and deliberately not used for these reminders

Web push is **already built and already live**, for Worship Duty: VAPID keys, an
encrypted `worship_push_subscriptions` table, the in-app subscribe control
(`WorshipNotificationControl`), and a queue processor on Supabase Cron every
five minutes. A member with the PWA installed already gets duty pushes.

It was not extended to Companion reminders in Section 6, for a concrete reason
rather than a shrug: `worship_notifications` is worship-shaped — its
`notification_type` is a closed list of worship events and its rows carry
`service_id` / `assignment_id` foreign keys. Pushing a Companion reminder means
a second subscription surface, a second consent UI, and a migration widening a
worship table's meaning — a project, not a wire. Email reaches 100% of onboarded
members today with no new surface at all. Revisit after go-live, when there are
real members to ask whether they want it.

### Owner steps to finish Section 6

Nothing here sends anything — the gate stays shut until Anthony sets
`PARTNER_REMINDERS_ENABLED`.

1. ✅ **Done August 7, 2026.** Migration `029` is applied to production.

2. Create the ten-minute cron job, in the Supabase SQL editor for project
   `cvuwdlmlukepwfffpgdu`:

```sql
select cron.schedule(
  'lv-zion-partner-reminders',
  '*/10 * * * *',
  $$select net.http_get(
      url := 'https://lvzion.vercel.app/api/partner/reminders/process',
      headers := jsonb_build_object('Authorization', 'Bearer ' ||
        (select decrypted_secret from vault.decrypted_secrets
          where name = 'lv_zion_cron_secret')),
      timeout_milliseconds := 55000)$$);
```

   Check it the same way as the Worship job: `select * from cron.job_run_details
   order by start_time desc` for the schedule, and `select status_code, content
   from net._http_response order by id desc` for what the app answered. While
   the gate is shut the body reads
   `{"gate":{"live":false,"reason":"public_demo_mode"},...}` — that is success,
   not a fault.

## Section 7 — the song module

Migration `030` creates the song module's own tables: the 509-song catalog,
setlists and their ordered songs, append-only sung history, a trigger-maintained
stats cache, the presider list and the variant→canonical name map. They sit
beside `worship_song_plans` rather than inside it, because the ported data has
no LV Zion service row and no Presider assignment, and because migration 023's
retention worker purges plan items into an aggregate after six months — which
would destroy exactly the sung history this module exists to keep.

The Firestore editor PIN (`app/songSettings.editorPinHash`) is deliberately not
carried across. LV Zion has accounts, roles and passkey step-up; a second shared
secret would be a step backwards.

### Owner steps to finish Section 7

1. ✅ **Done August 7, 2026.** Migrations `029` and `030` are applied to
   production, in that order. Schema reads `1030`. The applied result was
   compared object-by-object against a clean replay of all 31 migration files —
   152 columns, constraints, indexes and function bodies, identical fingerprint
   `4abd45563c1008a0b8b65dfa5dd54385` on both sides — and the existing data was
   re-counted afterwards and is unchanged.

2. **This is the one still outstanding.** Import the songs. The export is read-only and the import defaults to a dry
   run, so the first two commands change nothing:

```bash
cd /Users/anthony/Projects/preaching && npm run songs:export && npm run songs:rehearse
```

   The rehearsal applies every migration to a throwaway in-memory database,
   imports the export into it, and prints the verification diff. Nothing on
   production is contacted. When it reads "Rehearsal clean", run the real
   import against production with `DATABASE_URL` set (session pooler, port
   `5432`, never `6543`):

```bash
cd /Users/anthony/Projects/preaching && npm run songs:import -- --input data/song-export/songs.json --verify
```

   That is still a dry run: it prints what it would insert and update. Add
   `--apply` to write, in one transaction under an advisory lock.

The export file contains real member names — presiders, whoever marked a
service sung, and Signal sender names. It is written under `data/`, which is
gitignored. Do not move it anywhere else.

## Section 8 — the song planner

The presider's picker lives inside Worship Duty. It is built and **switched
off**. Three conditions must all hold before the tab is even drawn, and the
server decides all three:

1. `WORSHIP_SONG_PLANNER_ENABLED` is exactly `"true"` in Vercel Production. It
   is set nowhere today, and it **fails closed** — the deliberate opposite of
   `LV_ZION_PUBLIC_DEMO`.
2. Migration `030` is applied. It is.
3. `worship_song_catalog` has at least one active row — that is, the Section 7
   import above has run. Until then the planner reports itself unavailable in
   plain words rather than opening onto an empty song book.

So the order is: run the import, then set the switch.

```bash
vercel env add WORSHIP_SONG_PLANNER_ENABLED production
```

Enter `true` when prompted, then redeploy so the value loads. Remove it again
with `vercel env rm WORSHIP_SONG_PLANNER_ENABLED production` — never chain the
two commands with `&&` on one line, which silently loses the second (see the
Brevo note above).

Nothing about the planner is visible to the congregation either way: it lives
behind member sign-in, which is itself behind demo mode until Section 10.

### Walking through it locally before the switch is flipped

The planner needs Postgres — it refuses on SQLite by design — so the ordinary
`.env.local` dev server cannot show it. The reproducible recipe is a throwaway
Postgres in Docker plus the `lv-zion-songs` entry in
`/Users/anthony/Projects/.claude/launch.json`, which points at
`postgres://postgres:postgres@127.0.0.1:5434/postgres` and sets
`WORSHIP_SONG_PLANNER_ENABLED=true`:

```bash
docker run -d --name lvzion-songs-pg -e POSTGRES_PASSWORD=postgres -p 5434:5432 postgres:17-alpine
```

Then apply every file in
`/Users/anthony/Projects/preaching/migrations/partner/` to it, seed a profile,
a Worship department, a Presider duty role, a roster entry, a published service
with a verified publish batch, and a `partner_sessions` row whose `token_hash`
is the SHA-256 of a token you set as the `__Host-lv_zion_session` cookie. Two
details cost time and are worth writing down: the session's `auth_generation`
must equal the profile's (inserting a passkey credential bumps the profile's),
and an admin or coordinator also needs
`authentication_method = 'passkey'` with a recent `last_authenticated_at`, or
every write answers `passkey_step_up_required`.

**PGlite's socket server is not a substitute.** It was tried first and the
app's `postgres` driver failed against it with `bind message supplies 1
parameters, but prepared statement "" requires 0`. Use a real Postgres.

### An open decision, not a defect: names and the six-month rule

Migration 023 states LV Zion's retention rule — identifiable worship data does
not survive past six months — and `worship_song_usage_history` was built with no
presider, roster, assignment or account id precisely so song facts could outlive
that window. The imported song history reaches back to January 2026 and carries
names.

Migration `030` therefore defines `worship_redact_song_identity(cutoff)`, which
removes the names and keeps the song facts. **It is not wired into the
maintenance cron.** Running it is irreversible, and on the day it first ran it
would clear the presider from every service before roughly February 2026.
Whether LV Zion keeps presider names on its own worship history indefinitely is
Anthony's decision. Two ways to settle it:

- **Keep the names.** Do nothing; record the decision in `docs/HANDOFF.md` as a
  deliberate carve-out from the 023 rule, with the reason (this is the church's
  own record of its worship, not member contact data).
- **Age them out.** Add `SELECT worship_redact_song_identity()` to
  `runLvZionMaintenance` in `src/lib/worship/retention-worker.ts`, behind a
  `to_regprocedure` check so it is a no-op until `030` is applied.

The re-import path already respects whichever answer is chosen: a row carrying
`identity_redacted_at` keeps its redaction, and a later import will not put the
name back.

The checked-in backup job runs once daily. Confirm that it uploads an encrypted
envelope from one repeatable-read snapshot, follows every Drive listing page,
prunes files older than 30 days, and passes decryption/integrity validation.
That validation is not a substitute for the release-gate restore into an
isolated database with foreign-key and representative-record checks.
Vercel does not retry failed cron invocations, so the next-day check and
operator alert are required.

Do not call the Worship pilot restored until a fresh envelope has been imported
into a separate migrated database and its foreign keys plus representative
accounts, departments, services, assignments, and encrypted accommodations
have been checked. The application deliberately does not restore into the live
database.

## Section 9 — the Signal song robot's dual-write

`~/tools/song-ingest` is a LaunchAgent that runs every five minutes. It is the
**sole** process reading the `LV | Worship Volunteers` Signal group, and it also
carries the tee that feeds `~/tools/church-announcements`. Since Section 9 it
writes each service to LV Zion as well as to Firestore. Firestore stays
canonical; Section 11 removes the Firestore write.

**The endpoint:** `POST /api/internal/song-ingest`, bearer-authenticated with
`SONG_INGEST_TOKEN`. It lives under `/api/internal`, which `proxy.ts` does not
match, so public demo mode does not hide it — a daemon must be able to record
Saturday's service whether or not members can sign in yet. It does **not** read
`WORSHIP_SONG_PLANNER_ENABLED`: the dual-write has to run before that switch is
flipped, because the point is that LV Zion is already carrying the record when
presiders arrive. `GET` on the same path returns counts only, for a parity check.

With no `SONG_INGEST_TOKEN` set, both verbs answer `503` — the endpoint refuses
rather than accepting anonymous writes.

### Where the token lives

Two copies, and neither is in a repository:

- **Vercel Production**, as `SONG_INGEST_TOKEN`.
- **The login Keychain** on Anthony's Mac, as the generic password
  `lv-zion-song-ingest`. `run-ingest.sh` loads it into
  `LV_ZION_SONG_INGEST_TOKEN` before starting the daemon.

```bash
security find-generic-password -s lv-zion-song-ingest -w
```

`config.json` in the song-ingest repo is committed to GitHub and must never hold
the token. It names the Keychain service instead. If the Keychain read fails,
`ingest.js` logs `lv-zion dual-write OFF: …` and everything else — the Signal
read, the Firestore write, the announcements tee — carries on exactly as before.

To rotate: set a new value in both places, then redeploy. A daemon holding the
old token gets `401`, which it treats as a **permanent** refusal and parks the
payload in `lvzion-outbox/rejected/` — nothing is lost, but it needs a person.

### What happens when LV Zion is unreachable

Nothing is lost and the Signal side is untouched. The daemon writes Firestore
first, and only then posts to LV Zion:

- **Transient** (DNS, refused, timeout, 5xx, `503` because a migration is late,
  `429`): the payload goes to `~/tools/song-ingest/lvzion-outbox/` and the next
  run replays it. The drain runs **before** `signal-cli receive` and is bounded
  three ways — 25 files, a 60-second budget, and an immediate stop at the first
  transient failure — so an endpoint that is down cannot delay the Signal read.
- **Permanent** (`4xx` other than 408/429 — a malformed payload, a wrong token):
  the payload moves to `lvzion-outbox/rejected/`. It is never deleted.

Replaying is safe: `applySung` skips a song that already has a history entry for
that service, and `worship_song_history`'s primary key `(song_key, service_key)`
refuses a duplicate underneath it.

### Reading the parity line

Every successful post logs one line into `~/tools/song-ingest/ingest.log`:

```
lv-zion OK setlist=2026-08-08_morning created history+=4 parity=songs:match history:match counters:match
```

Three separate claims:

- **`songs:`** and **`history:`** must match today. Both systems ran the same
  `applySung` over the same setlist, so `MISMATCH` here is a real defect and the
  line prints both lists.
- **`counters:`** is expected to read `N behind` until the one-time Firestore
  history import has run — LV Zion's tables start empty, so a song sung eleven
  times since January reads 1 there and 11 in Firestore. It turns into
  `counters:match` by itself once the import lands. `counters:MISMATCH … ahead
  in lv-zion` is a different thing entirely and is a genuine failure.

A whole-system parity check, rather than a per-message one:

```bash
curl -s https://lvzion.vercel.app/api/internal/song-ingest \
  -H "Authorization: Bearer $(security find-generic-password -s lv-zion-song-ingest -w)"
```

and compare against a fresh export plus `npm run songs:import -- --verify`.

### Owner steps

1. **Run the song import** (still open from Section 7): `npm run songs:export`
   then `npm run songs:import -- --input data/song-export/songs.json --apply`
   against production. Until it runs, LV Zion holds only the services the robot
   has filed since the repoint, the planner stays unavailable by design, and
   every parity line reads `counters: N behind`.
2. **Then** set `WORSHIP_SONG_PLANNER_ENABLED=true` (above). Import first,
   switch second.

### Checking the daemon by hand

```bash
tail -40 ~/tools/song-ingest/ingest.log
```

```bash
ls ~/tools/song-ingest/lvzion-outbox ~/tools/song-ingest/lvzion-outbox/rejected
```

Both tests run without a network and without touching production:

```bash
cd ~/tools/song-ingest && node test/tee.test.js && node test/lvzion.test.js
```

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
npm run test:e2e:rooms
npm run design:verify
npm run design:review
npm run design:rooms:verify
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

For Study Rooms, also verify the complete phone and desktop booking path,
cross-device My reservations, coordinator passkey management, 720p/1080p lobby
fit, lobby cache/reconnect, Tuesday/Saturday and service-band rules, concurrent
allocation, public privacy, and the default dry-run importer. The required
no-instructions study uses 5–8 representative members. It was explicitly
waived by the release owner for the August 1 time-constrained cutover and
should be completed before any material Rooms redesign.

## Rollback

Study Rooms rollback starts by setting `STUDY_ROOMS_ENABLED=false` and
redeploying. Preserve migration `026`, imported rows, audits, Firebase
Functions, Firestore data, the previous Firebase Hosting release, and the
private scheduler repository. Never delete or permanently retire Firebase
without a separate owner-approved review. See the release runbook for the
single-system cutover and compatibility-page requirements.

The preferred Companion rollback is to set `PREACHING_COMPANION_ENABLED=false` and redeploy. This hides the new screens while preserving schedules, contacts, counts, reports, feeds, applications, and append-only history. Do not drop migrations `016`–`021` or roll back to an older build that exposes partner tables. If a serious issue appears:

1. Stop new invitations, publications, reminder processing, and legacy public writes as appropriate.
2. Redeploy the last security-compatible release in read-only maintenance mode.
3. Preserve audit and delivery records.
4. Restore from the verified backup only if the migration itself damaged data.
5. Correct the issue in a branch, repeat the preview checks, and redeploy.
