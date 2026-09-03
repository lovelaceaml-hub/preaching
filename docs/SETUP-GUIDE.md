# LV Zion — Setup Guide

Last updated: September 1, 2026 (Section 6B operator orientation)

> ⚠️ **Sign-in changed completely on the evening of August 7, 2026.** One form:
> username OR email, plus a password — for administrators too. Passkeys, PINs,
> magic-link sign-in and every step-up ceremony are gone from the UI and the
> routes (the database tables are kept, unreachable). Sign-up is open at
> `/signup`. Anywhere below that describes a PIN, a passkey, or a step-up as
> the way in is history; read fact −1 at the top of `docs/HANDOFF.md`. This
> guide has been swept for the current simple sign-in flow; remaining mentions
> are historical implementation records or server-side legacy names.

Use [CURRENT-CONTRACT.md](CURRENT-CONTRACT.md) for the compact live route and
permission map. This guide contains both current operator procedures and dated
release records; dated records are not instructions to restore retired access
paths.

## Historical production migration record: `031`-`032`

Migration `031` widened the `CHECK` on `partner_auth_attempts.operation` to
accept `'signup'`. Migration `032` added server-derived Worship and Rooms
module grants. The August 8 rollout applied both in production; no new rows were
created by that rollout.

The migrations are additive and immutable. `recordAuthOutcome` deliberately
swallows a CHECK violation so a missing rate-limit migration cannot replace a
member's real answer; a current production deployment must still contain both
files in its ordered ledger. The source files are:

```
/Users/anthony/Projects/preaching/migrations/partner/031_open_signup_rate_limit.sql
```

`031` left the database at schema `1031`; the August 8 production rollout then
applied `032` and recorded schema `1032`. A later [August 28 production activation
record](HANDOFF.md#verified-production-activation) documents migration `042` /
schema `1042` as the last locally documented and verified state. Live schema was
not queried in this documentation pass.

Migration `032` adds the server-only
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

### Current Partner migration runner safety

The checked-in Partner migration set is loaded by one shared validator and
manifest serializer. It requires regular non-symlink files named
`NNN_lowercase_slug.sql`, contiguous ordinals from `000`, valid UTF-8 without
NUL bytes, exact file-byte SHA-256 checksums, one outer transaction, and the
expected schema-version declaration. Migrations `000` and `036` are the only
historical files without a schema-version declaration.

Run these local checks with `DATABASE_URL`, database aliases, and production
environment markers unset:

```bash
npm run migrate:partner:check
npm run migrate:partner:manifest
npm run migrate:partner:rehearse
```

The check and manifest commands do not create a database client. The rehearsal
uses fresh in-memory PGlite databases only. Every rehearsal and apply path uses
the same manifest, exact-prefix reconciliation, and one-transaction-per-file
engine. Replaying an exact prefix writes nothing. Unknown, gapped, renamed, or
checksum-drifted ordered-ledger rows fail closed, as does a missing recorded
schema version or a pending file whose schema version already exists.

The apply runner accepts an isolated database connection only after its target
is classified. It rejects transaction-pooler port `6543`, known production
databases under an isolated target, production aliases, and environment flag
overrides. The repository runner refuses `--target=production` before creating
a Postgres client. [Section 9B](PLAN-LV-ZION-APP.md#section-9b-anthony-authorized-production-release)
is the only production application procedure and records the exact reviewed
signals `--target=production`, `--authority=section-9b`, and
`--expected-manifest-sha256=<reviewed digest>`. No environment variable can
override those signals. Connection strings and passwords are never printed.

### Section 9B migration executor (prepare and guarded apply)

`scripts/execute-supabase-management-migrations.mjs` is the Section 9B
tooling that performs the reviewed Supabase Management API production
procedure. It has three modes:

```bash
npm run migrate:partner:check
npm run migrate:partner:prepare -- --expected-manifest-sha256=<digest printed above>
node scripts/execute-supabase-management-migrations.mjs --self-test
```

`--prepare` validates the checked-in migration directory through the same
shared validator `npm run migrate:partner:check` uses, then requires the
resulting manifest digest to match the `--expected-manifest-sha256` you pass
in; it prints the ordered plan (filenames, checksums, target schema version)
and exits `0`, or exits `2` with a precise diagnostic on any mismatch. It
opens no database connection and needs no credentials. `--self-test` proves
the directory validation rejects a corrupted checksum and a duplicated
ordinal.

`--apply` is refused unless `--target=production`, `--authority=section-9b`,
and a matching `--expected-manifest-sha256` are all present. No environment
variable can override those three signals; they are exact command-line-only
flags. Once every flag is correct, `--apply` performs a real, guarded run
against the Supabase Management API
(`POST https://api.supabase.com/v1/projects/<ref>/database/query`):

```bash
node scripts/execute-supabase-management-migrations.mjs --apply \
  --target=production --authority=section-9b \
  --expected-manifest-sha256=<reviewed digest> \
  --backup-receipt=<absolute path to a church-data-backup receipt JSON> \
  --run-root=<absolute path under /private/tmp>

# or the package.json alias, with the same flags appended:
npm run migrate:partner:apply-production -- \
  --expected-manifest-sha256=<reviewed digest> \
  --backup-receipt=<absolute path> --run-root=<absolute path under /private/tmp>

# rehearse the exact same checks without applying anything:
node scripts/execute-supabase-management-migrations.mjs --apply --dry-run \
  --target=production --authority=section-9b \
  --expected-manifest-sha256=<reviewed digest> \
  --backup-receipt=<absolute path>

# or check the app's own live receipt instead of a file:
node scripts/execute-supabase-management-migrations.mjs --apply --dry-run \
  --target=production --authority=section-9b \
  --expected-manifest-sha256=<reviewed digest> \
  --backup-receipt=live
```

**Preconditions, checked in this order, every one fail-closed:**

1. **Credentials (Keychain, with one documented fallback for the token
   only).** The project reference is read only from Keychain service
   `lv-zion-app`, account `SUPABASE_MANAGEMENT_PROJECT_REF`
   (`cvuwdlmlukepwfffpgdu`), with no fallback. The access token is read from
   Keychain service `lv-zion-app`, account
   `SUPABASE_MANAGEMENT_ACCESS_TOKEN` first; if that item is absent, the one
   documented fallback is the Supabase CLI's own credential file at
   `$HOME/.supabase/access-token` (read, trimmed, never printed), and using
   it prints the one-line notice `token source: supabase-cli-file`. No
   environment variable and no repository file is ever a source for either
   value.
2. **A fresh production backup receipt, from a file or live from the
   database.** `--backup-receipt=<absolute path>` points to a receipt JSON
   written by the `church-data-backup` job (format
   `lv-zion-backup-receipt`, version `1`, source `supabase-preaching`,
   `offsite.verified: true`, `offsite.encryptedFileCount > 0`), with a
   canonical UTC `verifiedAt` timestamp no more than 30 minutes old by the
   local clock. `--backup-receipt=live` instead reads the newest row of the
   app's own `worship_backup_receipts` table (the table
   `src/lib/worship/backup-receipts.ts` reads and writes; the backup job
   never writes a receipt file, only `POST`s it to the app's receipt route),
   over the same Management API, in one read-only query that also asks the
   database for its own clock (`now()`); the same fields are checked
   (format, version, source, run id, offsite verified and file count), plus
   that the row is not already `consumed_at`, and freshness is judged
   against the database's clock rather than this machine's. It never
   updates or consumes the row. Only the receipt's run id and age are ever
   printed (minutes for a file, seconds for `live`, both labeled with their
   source). A real apply never skips this check; `--apply --dry-run
   --dry-run-skip-receipt` is the only way to skip it, for a rehearsal that
   does not need a real backup on hand.
3. **Pre-flight over the API.** Two read-only queries, namely
   `select current_setting('server_version')` and
   `select max(version) as version from partner_schema_migrations`, give the
   live schema version. The plan is every manifest migration whose declared
   version exceeds the live version; the run refuses unless the live version
   exactly matches the declared version of the last migration outside the
   plan (no gaps, no unknown live version). `--dry-run` stops here, having
   made exactly those two queries, and prints the plan without applying
   anything.
4. **Apply loop, five queries per migration, no cross-request lock.** The
   Supabase Management API is stateless per request, so a Postgres
   session-scoped advisory lock taken in one call cannot span the next one;
   this executor does not attempt one, and never did anything but pretend to
   in an earlier draft. Concurrency safety is instead: (a) a single-operator
   rule, documented in the script header, that only one person runs `--apply`
   against a given project at a time, and (b) a version-drift check as a
   best-effort safety net, not a substitute for that rule. For each planned
   migration, in manifest order:
   1. The file's checksum is re-verified fresh from disk (a defense against
      the file changing on disk during a run that already passed the digest
      gate at startup).
   2. Immediately before sending the body, `select max(version) from
      partner_schema_migrations` is re-run and must still equal the previous
      migration's declared version (or the pre-flight live version, for the
      first planned migration); a mismatch refuses with ledger outcome
      `version_drift`.
   3. The body is sent as one query, wrapped in `BEGIN;`/`COMMIT;` if it is
      not already wrapped (checked-in bodies already carry their own outer
      transaction, per `scripts/migrate-partner.mjs`'s convention).
   4. `select version from partner_schema_migrations where version = <declared>`
      confirms the schema-version row landed, or the run refuses to continue
      (`readback_missing`).
   5. `INSERT INTO partner_ordered_migrations (filename, checksum_sha256)
      VALUES (<filename>, <checksum>)`, the same table and columns
      `scripts/migrate-partner.mjs` writes (its `applied_at` column fills in
      by that table's own default), records the ordered-ledger row as a
      separate query, then a readback query confirms it landed, or the run
      refuses to continue (`ordered_ledger_missing`).

   The run stops at the first failure and prints the failing filename and the
   API error text with any credential-looking string redacted.
5. **Ledger.** One JSON line per attempted migration (filename, checksum,
   declared version, start/finish timestamps, API status, and outcome, but
   never the SQL or a secret) is appended to `<run-root>/migration-ledger.jsonl`.
   `--run-root` is required for a real apply and must be an absolute path
   under `/private/tmp`, created with mode `0700`. The ledger path is printed
   at the end of the run.
6. **Single-operator rule.** Never start a second `--apply` against the same
   project while one is already in progress. This is procedural, not
   mechanical: nothing in this script or the Management API can enforce it,
   so the version-drift check in step 4 exists only to fail closed if it is
   ever violated, not to make violating it safe.

Both Keychain items must live only in the macOS Keychain, matching the
existing `lv-zion-app` service already used for `DATABASE_URL_SESSION`. The
executor never reads a repository file, a `.env` file, or a plain environment
variable for either credential.

### Historical August 8 production migration record

The numbered steps in this historical record document the August 8 change and
are not a current production procedure. Use [Section 9B](PLAN-LV-ZION-APP.md#section-9b-anthony-authorized-production-release) for every current production migration.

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

   The August 8 application record started at `1030`, applied `031` and then
   `032` in order, and recorded schema `1032`. If
   a future check returns anything other than the current documented version,
   stop and reconcile the ledger before applying any new file; do not reapply
   `031` or `032`.

2. Before choosing the runner, inspect the ordered checksum ledger as well:

   ```sql
   SELECT filename, checksum_sha256
     FROM partner_ordered_migrations
    ORDER BY filename;
   ```

   It must be a contiguous prefix of the checked-in files, with every returned
   checksum matching the corresponding file on disk: the current ledger is the
   contiguous `000` through `032` prefix. If the
   ordered ledger is missing, has a gap, or has a checksum mismatch, stop and
   reconcile it with the established Management API procedure below. The
   `partner_schema_migrations` version alone is not enough to choose a pending
   file.

3. The preferred path is the repository runner with `DATABASE_URL` set out of
   band to the Supabase **session pooler on port `5432`** — never the app's
   transaction pooler on `6543`:

   ```bash
   cd /Users/anthony/Projects/preaching
   npm run migrate:partner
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
   `hashtext('partner_ordered_migrations')` advisory lock. The August 8
   application used this byte-exact procedure for `031` and `032`; do not
   reapply those files. For a future migration, use the current ledger and the
   same ordered-lock procedure. Do not retype or edit migration files.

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

   The August 8 postflight record read version `1032`, the table existed, RLS was
   `true`, and both browser-role privilege checks were `false`. The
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

The August 8 postflight record verified schema `1032`, 33 schema-ledger rows, 33
ordered Partner rows ending at `032_module_grants.sql`, the `partner_module_grants` table with
RLS enabled, `false` SELECT privileges for both `anon` and `authenticated`,
and zero grant rows. The Preaching backup export contained 488 tables and
6,007 rows. The broader multi-source backup job also recorded unrelated
Firestore permission errors; the Preaching export itself was successful.

## Per-app access enforcement — Step D3

The server derives `actor.modules` for every signed-in account. Worship Duty
opens only when the account has an active Worship department membership, an
active Worship grant, or app-administrator authority. Private Rooms APIs require
an active Rooms grant or app-administrator authority. A grant-less account can
still sign in and manage its own account; protected Worship and Rooms data return
a calm account-not-included response before module data is read. The public
`/rooms` board and `/api/rooms/tv` remain intentionally redacted, read-only, and
actor-free; the current page does not expose booking controls.

Phone verification also requires the Worship module before its rate-limit
bucket or Twilio verification call is reached. Do not replace these checks with
a generic signed-in or congregation-standing test.

**Count who cannot sign in yet, before telling anyone to try.** Existing
accounts created before the password change may not have a password. Their only
self-service route back is **Forgot password**, which needs a verified address:

```sql
SELECT count(*) FROM partner_profiles
 WHERE active = 1 AND deleted_at IS NULL AND email_verified_at IS NULL;
```

Anyone in that count without a verified address needs a coordinator or
administrator to add or confirm a recovery address from `/partner/manage`
before they can request a reset.

This guide is for Anthony or a trusted technical operator. Members do not need
to install software; they use `/signup` or a private invitation link and create
a username plus password.

## Current release boundary

- Public production: https://lvzion.vercel.app — the shared LV Zion app is live.
  Worship Duty requires a signed-in account with Worship access. Study Rooms
  exposes a redacted public, read-only day board; authenticated `/api/rooms/*`
  routes require a signed-in account with Rooms access. The current `/rooms`
  page does not expose booking or management controls. Preaching Companion is
  parked and its route is closed. LV Zion's real data APIs remain authenticated.
- The project was **not** renamed to get that address — renaming releases
  `lv-preaching.vercel.app` to strangers. It was added as an additional domain
  on the same project, and the old address redirects to it.
- Everyone uses the same sign-in form at `/signin`: username or email address
  plus password. A confirmed email address can be used as the identifier and is
  required for password-reset recovery. The old passkey/PIN address-move
  procedure is historical and no longer applies.
- Current Worship Firebase app: preserve it unchanged until Anthony approves
  the complete revised Worship preview and every critical release gate passes.
  After the approved LV Zion release, disable legacy writes, notifications, and
  Sheet sync; show the legacy warning for one complete published schedule cycle;
  then redirect to https://lvzion.vercel.app/worship. It is recovery history,
  not a runtime UI fallback.
- Worship design record: `/worship-directions` and `/worship-preview` are
  fictional local design references. Authenticated local `/worship-test` reads
  the real schedule but keeps every mutation in browser-local Test mode.
  Anthony selected Service Timeline for the live Worship implementation.
- Legacy fallback: the former Prime Time route is closed in production and is
  preserved only as historical data and rollback evidence.
- Protected Companion direction gallery: https://lv-preaching-git-codex-preaching-companion-lvzion.vercel.app/companion-directions — fictional data only, behind Vercel authentication.
- Protected clickable Companion Path model: `/companion-directions/companion-path` on the branch preview.
- Production branch: `main`.
- Companion backup branch: `codex/preaching-companion-iphone`.
- Shared Worship implementation branch: `codex/lv-zion-worship-duty`.
- Study Rooms is live at https://lvzion.vercel.app/rooms. Its August 1 import
  added 18 active future reservations (4 account-linked; 14 unclaimed legacy
  bookings). At Anthony's direction, https://lvrooms.web.app remains a second,
  live Firebase scheduler. The two calendars do not synchronize.

The last locally documented and verified production database state is Partner
migration `042`/schema `1042`, recorded in the [August 28 production activation
record](HANDOFF.md#verified-production-activation). Live schema was not queried
in this documentation pass. The earlier
module-grants rollout verified a fresh encrypted Preaching export of 488 tables
and 6,007 rows, with the new table under RLS, no browser-role SELECT privilege,
and zero grant rows. The earlier Rooms import produced 18 active
reservation/allocation pairs and 18 import audits. The Supabase-managed database
password was rotated and the protected Vercel and Keychain connections verified
afterward.

The older `f77ef88` release and its `1021`/`1025` schema statements are preserved
as history. The published baseline `8a3334a` and schema `1032` belong to the
earlier module-grants record. The last locally documented production schema is
`1042` after migration `042`, as recorded in the [August 28 production activation
record](HANDOFF.md#verified-production-activation). Live schema was not queried
in this documentation pass. Do not point a branch preview at production
Supabase.

## Firebase Worship authority and transition boundary

Use the [Operations Runbook](OPERATIONS-RUNBOOK.md) for the complete operator
sequence and the [Firebase data inventory](FIREBASE-DATA-INVENTORY.md) for the
13-resource ledger. The inventory SHA-256 is
`4fa17c519a3243cec69336c2cff5785d39c0fbbd6776516423e6d45a56b9f89c`.

The Firebase Worship Duty app remains the current materialized schedule
authority during transition. Current production uses [Members & access](https://lvzion.vercel.app/partner/manage)
and [account](https://lvzion.vercel.app/partner/me); branch-only `/manage` and
repurposed `/me` are not live until a later release. The Google Sheet supplies recognized fields and
explicitly represented duties. Firebase-only corrections remain possible for
fields the Sheet does not represent. The future bridge is one way from the
Firebase schedule to a planned Vercel projection. It does not write the Sheet,
write Firebase from Vercel, or carry rosters, settings, requests, tokens, song
collections, reminder markers, credentials, or secrets.

For an existing service, non-empty Sheet `time`, `worship`, and `choirSong`
values update their matching Firebase fields. Blank optional values preserve
those Firebase fields. For a new service, blank optional values are stored
blank. A represented duty with a blank member cell explicitly clears that duty,
while an omitted duty remains unchanged. Date and service identity are not
patched. A zero-service parse leaves Firebase unchanged. This is field-level
Sheet precedence, not a blanket replacement rule.

The static sender source is `BRANCH ONLY` and `DEFAULT OFF`. The receiver,
production migration, sender deployment, authoring enablement, and authority
cutover are `PLANNED`. Counts are `not measured` and live metadata is `not
queried`. Do not run a Firebase deploy, migration, writer freeze, bridge
enablement, redirect, or cutover from this guide. Use the active plan only after
its written review, backup, parity, reconciliation, and rollback gates pass.

If a duty or roster identity cannot be resolved, keep it as a manual-review
item. Do not create an account, grant, or department mapping to make the issue
disappear. Preserve historical actors and audit evidence.

### Feature switches

| Variable | Effect |
|---|---|
| `PREACHING_COMPANION_ENABLED` | Master Companion switch. Anything other than exactly `true` hides every Companion screen without deleting data. |
| `PREACHING_COMPANION_PILOT_AGE_GROUP_ID` | Applies only if Companion is opened. **Unset or blank** = Companion is open to every age group. **Set** = Companion is confined to that exact age-group ID. A present-but-malformed value confines and matches nothing. |
| `WORSHIP_ENABLED` | Fail-open. Leave it unset in production. Setting it to exactly `false` returns `404` from every `/worship*` page and every `/api/worship/*` route. `/api/internal/*` is unaffected because it is CRON-authenticated. |
| `WORSHIP_TEMPORARY_PUBLIC_ACCESS` | Retired with the temporary public-access module in Step B1. The code no longer reads this variable; remove the obsolete production variable after the B1 deployment. `/worship` now requires ordinary sign-in. |
| `WORSHIP_TEMPORARY_ADMIN_PIN` | Retired and absent from Vercel Production. The temporary admin module, page, form, and API were deleted in Step B1; `/worship/admin-access` returns `404`. Never add this variable back. |
| `LV_ZION_PUBLIC_DEMO` | Master public-release switch. **Set to `false` in Vercel Production on August 7, 2026 — the go-live flip.** It fails OPEN, so it must be exactly `false`; anything else, including absent, puts the demo back. Setting it to `true` (or removing it) and redeploying is the whole-launch rollback: it closes the member surfaces, the request-access front door and the worship join pages in one move. |
| `LEGACY_PRIME_TIME_ENABLED` | Fails CLOSED. The legacy Prime Time app — `/prime-time`, `/board`, `/locations`, `/me`, `/admin`, `/dispatch`, `/api/directory`, `/api/signups`, `/api/admin` — answers only when this is exactly `true`. LV Zion’s current `/signup` is separate and remains open. Nothing is deleted. |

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

### Historical release bridges

The public-demo and temporary Worship-admin bridges described in older release
records are closed. The current release has `LV_ZION_PUBLIC_DEMO=false`, the
temporary Worship access module has been deleted, and `/worship` uses ordinary
username-or-email plus password sign-in. `/worship/admin-access` returns `404`.
Keep `WORSHIP_TEMPORARY_ADMIN_PIN` absent and remove the obsolete
`WORSHIP_TEMPORARY_PUBLIC_ACCESS` variable; neither is a current way into the
app. Do not remove API authorization or database checks to make a page public.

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

Local development can use `SQLITE_PATH`, a temporary `ADMIN_PASSCODE`, and a
test-only `PARTNER_PIN_PEPPER`. Never reuse production secrets. The first
administrator is created through the bootstrap screen with a username and
password. Every account uses the same username-or-email plus password sign-in;
permissions decide which modules and management screens open.

**Email verification and password-reset delivery do not run on SQLite.** They need
Postgres, so on a local SQLite database every email-auth endpoint answers
`503 email_auth_unavailable` — which is the correct behaviour to see, not a
misconfiguration. Username/password sign-in still uses the normal form. The flows
are proven against real migrations on a real Postgres by
`src/lib/partner/email-auth.integration.test.ts`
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
| `PARTNER_RECIPIENT_HASH_KEY` | Keyed invitation/recovery recipient hashing |
| `PARTNER_RATE_LIMIT_KEY` | Authentication rate-limit hashing |
| `PARTNER_PIN_PEPPER` | Legacy-named server secret used as the documented fallback for password hashing; never treat it as a member credential or print its value |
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

Required for confirmed-email identifiers and password-reset recovery:

| Name | Purpose |
|---|---|
| `PARTNER_EMAIL_LOOKUP_KEY` | Base64 HMAC key, 32 bytes or more, that turns a member's address into the only searchable value stored for it. Without it no account can be found by address, and password-reset requests answer `503`. |
| `PARTNER_EMAIL_ENCRYPTION_KEY_V1` | Base64 32-byte AES-256-GCM key for the account email itself. Keep it distinct from the phone, ministry, worship, rooms, and backup keys. |
| `PARTNER_PASSWORD_PEPPER` | Optional. Secret mixed into every salted password hash; falls back to `PARTNER_PIN_PEPPER`, which production already has. Set a separate value if you would rather rotate the two independently. |
| `PARTNER_EMAIL_FROM` | The address verification and password-reset messages come from. **Required** for those messages; username/password sign-in remains available without email delivery. |
| `RESEND_API_KEY` **or** `BREVO_API_KEY` | Whichever is set decides the provider; Resend wins if both are. The choice is about what each one asks of the account owner, not about the code — see the table below. |

These fail closed on purpose. A production deployment missing either key does not
fall back to a weaker scheme and does not write a row it could not read back — it
reports password-reset or email-verification delivery as unavailable while
leaving username/password sign-in working.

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
`1027` itself and reports password-reset and verification delivery unavailable until
it lands.

### Migration `028` — the request-access front door

Section 4 adds one table, `partner_access_requests`, and nothing else: no new columns
on an existing table, no new secret, no environment variable. It reuses
`PARTNER_MINISTRY_ENCRYPTION_KEY_V1` for the requester's name and note, and the
`PARTNER_EMAIL_*` keys for the address — all three are already in Vercel Production.

It is fully idempotent (`CREATE TABLE IF NOT EXISTS`, `CREATE OR REPLACE FUNCTION`,
`DROP TRIGGER IF EXISTS` before `CREATE TRIGGER`, `INSERT … ON CONFLICT DO NOTHING`
on the version row) and takes no lock on a hot table. Until it is applied, the front
door reports itself unavailable (`503`) rather than erroring, exactly as the
email-auth delivery endpoints do for `027`.

Apply it the same way `027` was applied — through the Supabase SQL editor or the
Management API, with the file at:

```
/Users/anthony/Projects/preaching/migrations/partner/028_access_requests.sql
```

Afterwards, `SELECT version FROM partner_schema_migrations ORDER BY version DESC LIMIT 1`
should read `1028`.

**The front door is open in the current production release.** With
`LV_ZION_PUBLIC_DEMO=false`, the page and both APIs are reachable. Migration `028`
is already applied; the switch only controls the release boundary and does not
change the password sign-in rules.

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
`043`. The Partner runner refuses to start when the shared legacy tables are
absent. Both runners reject missing files, changed checksums, or failed
transactions. Migration `022` adds the server-only Worship domain. Migration
`023` adds retention, generic push-delivery bookkeeping, and capacity
monitoring. Migration `024` adds the isolated Worship-invitation enrollment
bridge for new shared accounts. Migration `025` adds request-bound
unavailable-duty confirmations, cross-department account locking, the
corrected notification constraint, and final release-integrity indexes/RLS.
Migration `026` adds the complete server-only Study Rooms domain and exact
per-unit conflict constraints. Migrations `027`–`031` add email-auth, front-door,
reminder, song, and signup-rate-limit support. Migration `032` adds per-account
Worship and Rooms grants. Pending revised-Worship migrations `033`–`038` add
versioned responses/requests/settings, member landing and Support routing,
delivery/calendar/freshness contracts, privacy-preserving exact daily usage,
version-checked unified Songs, and the promised twelve-month identifiable member
schedule window. All remain additive; do not remove or rename previous migrations.
Migrations `039` through `043` add the Rooms access foundations, priority
overrides, day-of tools, Worship backup receipts, and the module catalog.

Use this sequence for an isolated preview only. The repository runner is
isolated-database only and rejects every Supabase host, including session and
transaction poolers. It never applies production SQL. Production migration
uses the Section 9B Supabase Management API procedure, which is the sole
production SQL application path.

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
10. Only after the pilot and Anthony’s release approval, hand the reviewed
    manifest digest and backup evidence to the Section 9B production procedure.
11. Keep Firebase available until post-cutover parity is verified.

Production is current through the simple sign-in and module-grants work recorded
in the current plan. For new changes, check the live migration ledgers and the
current plan before applying anything; do not use the old `1021`/`1025` release
boundary below as a pending-work instruction.

### Copied-Sheet pilot (skipped for this launch — reference only)

Anthony decided on July 30, 2026 to skip the copied-Sheet pilot and share the
service account straight into the live "LV Zion Worship Duty Schedule". The
accepted mitigations are: the Sheet layer only ever writes columns it owns and
verifies each write by reading it back, it refuses to write against a stale
revision and rolls back compensatingly on failure, Anthony confirms the
`import-preview` output before any import, and the Sheet's own version history is
the whole-Sheet rollback. No `sheet-write` or publish happens except on an
explicit human action, and every Sheet action requires a signed-in account with
the appropriate module permissions.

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

### Partner email outbox processing

The durable Partner email outbox is processed by
`/api/internal/partner/outbox/process`. The checked-in Vercel cron invokes this
route once daily, which is valid on Vercel Hobby and is only a fallback. The
application also schedules a best-effort processor after a successful response;
the database outbox remains the source of truth when that runtime hook is not
available.

For timely delivery in production, a later operations step must provision
Supabase Cron plus Vault and `pg_net` to call the authenticated route every
minute. That scheduler is not provisioned by this lane. Use the following
shape only after the production URL and the Vault secret have been approved:

```sql
select cron.schedule(
  'lv-zion-partner-outbox',
  '* * * * *',
  $$select net.http_post(
    url := 'https://lvzion.vercel.app/api/internal/partner/outbox/process',
    headers := jsonb_build_object('Authorization', 'Bearer ' ||
      (select decrypted_secret from vault.decrypted_secrets
        where name = 'lv_zion_cron_secret')),
    body := '{}'::jsonb,
    timeout_milliseconds := 55000);$$
);
```

Keep the route's `CRON_SECRET` in Vercel and the matching value in Vault. Do
not put either value in the repository, and do not treat this SQL as evidence
that the production scheduler has been installed.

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
carried across. LV Zion uses its account and module permissions; a second shared
secret would be a step backwards.

### Owner steps to finish Section 7

1. ✅ **Done August 7, 2026.** Migrations `029` and `030` are applied to
   production, in that order. Schema reads `1030`. The applied result was
   compared object-by-object against a clean replay of all 31 migration files —
   152 columns, constraints, indexes and function bodies, identical fingerprint
   `4abd45563c1008a0b8b65dfa5dd54385` on both sides — and the existing data was
   re-counted afterwards and is unchanged.

2. ✅ **Done August 9, 2026.** The approved export was rehearsed and imported
   into production without pruning. The source contained 509 catalog songs, 110
   setlists, 659 ordered setlist items, 351 songs with history, 1,016 history
   rows, 9 presiders, and 9 aliases. Production now contains that imported data;
   two older non-imported setlists and three production-only history rows were
   preserved because pruning was not requested. Trigger verification found zero
   stats mismatches and zero orphaned stats rows.

   The export is read-only and the import defaults to a dry run, so the first
   two commands change nothing:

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

The presider's picker lives inside Worship Duty. It is built and **enabled in
production** as of August 9, 2026. The published `8a3334a` build was redeployed
after the production flag was added and reached Ready at
[lvzion.vercel.app](https://lvzion.vercel.app/). Three conditions must all hold
before the tab is drawn, and the server decides all three:

1. `WORSHIP_SONG_PLANNER_ENABLED` is exactly `"true"` in Vercel Production. It
   is now set in Vercel Production and the planner still **fails closed** if the
   flag is absent or any other value — the deliberate opposite of
   `LV_ZION_PUBLIC_DEMO`.
2. Migration `030` is applied. It is.
3. `worship_song_catalog` has at least one active row. The Section 7 import has
   run and the catalog contains 509 active source songs.

The order is complete: run the import, set the switch, redeploy, and verify the
live Worship page. If the picker is absent after a fresh sign-in, record the
exact screen and treat it as a production UI/session defect.

```bash
vercel env add WORSHIP_SONG_PLANNER_ENABLED production
```

Enter `true` when prompted, then redeploy so the value loads. Remove it again
with `vercel env rm WORSHIP_SONG_PLANNER_ENABLED production` — never chain the
two commands with `&&` on one line, which silently loses the second (see the
Brevo note above).

Nothing about the planner is visible to the congregation either way: it lives
behind member sign-in, which is itself behind demo mode until Section 10.

### August 9 assignment-source status

The human `2026 Entry` tab contains 457 assignment values for the 134-service
LV Zion window. The 376 values that exactly match an active roster in the
required department are published in production through six verified batches;
the remaining 81 values are held for explicit owner mapping. No new roster
names or notifications were created. The hidden `LV Zion Schedule` role cells
remain blank because the connected Sheet account is read-only, so do not treat
the human grid as the app's canonical tab or edit it by hand.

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
is the SHA-256 of a token you set as the `__Host-lv_zion_session` cookie. The
session's `auth_generation` must equal the profile's, and the account must have
the module permission required for the planner. There is no separate passkey or
step-up ceremony in the current sign-in flow.

**PGlite's socket server is not a substitute.** It was tried first and the
app's `postgres` driver failed against it with `bind message supplies 1
parameters, but prepared statement "" requires 0`. Use a real Postgres.

### An open decision, not a defect: song names and their separate retention rule

Migration `038` preserves twelve months of identifiable member schedule history.
The separate imported song-history tables still carry an older, currently manual
six-month identity-redaction option, while `worship_song_usage_history` contains no
presider, roster, assignment, or account id so song facts can outlive either
window. The imported song history reaches back to January 2026 and carries names.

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

- fresh-account sign-up, username/email-plus-password sign-in, including two people with the same first name,
- password-reset recovery and manual logout,
- the installed icon safe area and minimal **Support** control on signed-out/error screens,
- coordinator-assisted recovery-address setup and old-session revocation,
- phone verification and STOP,
- location change and both reconfirmations,
- slow/error behavior;
- reusable group-link application and group/unit leader approval;
- seven-day 6 AM–10 PM availability, same-day self-assignment, cross-age exact-username partner, nonblocking leader review, and casting lots;
- one-time and always-sync calendar setup, schedule change, cancellation, and feed revocation; and
- the full Companion path: exact preaching counts, assignment report, multiple/new/existing contacts, seven-day follow-up, scheduled study, completed subject, DNC, group-default visibility, owner/partners-only privacy, named partner/Bible-teacher access.

For the legacy Prime Time fallback, also verify that public board/home responses contain counts only, owner lookups use the private request header, coordinator sign-in survives navigation, sign-out revokes access, and two people with the same display name retain separate records.

For Study Rooms, also verify the complete phone and desktop booking path,
cross-device My reservations, coordinator account authorization, 720p/1080p lobby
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
