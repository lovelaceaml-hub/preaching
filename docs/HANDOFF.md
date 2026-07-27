# Preaching Partner — Release Handoff

Last updated: July 24, 2026

## What works now

The `codex/partner-scheduling-app` branch is a locally verified Male Young Adults launch candidate. It implements:

- scoped manual invitations, passkey enrollment/sign-in, and 15-minute recovery,
- reusable availability templates with explicit weekly confirmation,
- private deterministic suggestions and leader review,
- controlled publication and optimistic revision protection,
- favorite/requested/partner-selected locations with recorded capacity overrides,
- publication and day-of confirmations,
- optional verified/encrypted phone storage and Twilio reminder workflows,
- centralized authorization, private uncached responses, audit history, rate limits, and database access restrictions.

The existing public app remains at https://lv-preaching.vercel.app. No public root cutover has been made.

## Verification completed locally

- ESLint: passed
- TypeScript: passed
- Vitest: 36 tests passed
- Postgres service journey: invitation through location change and both confirmation stages passed
- Migration inventory: 12 ordered migrations validated
- Clean Postgres bootstrap and current-schema upgrade rehearsal: passed
- Production dependency audit: zero known vulnerabilities
- Next.js production build: passed
- Playwright: 27 passed, 1 intentionally skipped phone-project passkey case
- Desktop Chrome virtual-authenticator passkey enrollment, sign-out, and sign-in: passed
- Ten desktop/Pixel journeys on the real protected `/partner` pages cover member and delegated availability, unit-leader publication boundaries, suggestion warnings/edit prefilling, group-leader publication, and hidden-number texting setup.
- Sixteen desktop/Pixel preview journeys retain accessibility, keyboard/focus, long-name, privacy-state, and slow/error regression coverage.

These checks are necessary but do not prove real Face ID/fingerprint behavior, real carrier delivery, or production operations.

## ⚠️ Production database security — found and fixed 2026-07-26

**Row Level Security was disabled on all 18 public tables** in the live `lv-preaching`
Supabase project. A request carrying only the project's publishable key could read `signups`
(18 rows), `partner_profiles` and `partner_sessions` over PostgREST. This was verified by
making the requests, not inferred.

**Root cause:** the partner migration runner reports production at **version 2**, while this
repo contains migrations 000–011. Migrations **003–011 have never been applied to production**
— including `006_backfill_constraints_and_server_only_access.sql` and
`011_final_security_and_concurrency.sql`, the two that enable RLS and revoke browser-role
grants. The security work was written and committed but never reached the live database.

**A second gap:** 006 and 011 only list the `partner_*` tables. The legacy Prime Time tables —
`signups`, `locations`, `clusters` — are not covered, so applying those migrations alone would
still have left `signups` readable.

**What was done:** `migrations/production/2026-07-26_enable_rls_all_tables.sql` enables RLS on
all 18 tables with no policies. Because this app talks to Postgres directly as the table owner
(`src/lib/db/postgres.ts`) and never uses PostgREST, the owner bypasses RLS and the app is
unaffected — verified afterwards: `/api/directory` returned 73 KB of live region data and
`/api/signups?date=…` returned rows. The publishable key now sees zero rows and gets 401 on
write. Supabase's linter no longer reports any RLS-disabled error.

**This raises a launch gate, not lowers one.** Before the Partner rebuild goes live, the real
migration state of production must be reconciled — production is 9 migrations behind this
branch, and nobody knew. Run the outstanding migrations deliberately against a backup, not as
a side effect of a deploy.

## Release gates still open

1. **Supabase protection:** verify a current restorable backup and restore procedure.
2. **Isolated preview:** create/use a non-production database and secrets, apply migrations `000`–`011`, deploy the branch preview, and rerun smoke tests.
3. **Production migration:** record table counts, apply the same checked migrations, and verify that direct client roles cannot query partner tables.
4. **Twilio and scheduler:** finish Verify and toll-free Messaging Service approval, configure signed webhooks/secrets, upgrade from Vercel Hobby or configure another authenticated ten-minute scheduler, and pass consent/STOP/delivery/failure tests.
5. **Real devices:** pass iPhone and Android enrollment, sign-in, recovery, verification text, and reminder tests.
6. **People:** verify Anthony plus a backup administrator, train group/unit leaders, then invite Male Young Adults group by group.
7. **Pilot week:** complete one real Monday–Thursday cycle with no serious privacy/security defect, reviewed schedules, working reminders, partner-selected locations, and both confirmation stages.
8. **Cutover:** only after the pilot gate, make Partner Scheduling the root experience and close legacy public writes while preserving legacy history privately/read-only.

Twilio carrier review may extend the calendar. It does not weaken a launch gate.

## External systems

- **GitHub:** private repository `lovelaceaml-hub/preaching`
- **Vercel:** project `lv-preaching`
- **Supabase:** production project `lv-preaching`
- **Twilio:** Anthony-owned account; provider setup is not stored in the repository

Secrets belong in provider-managed environment settings, never documentation or source control.

## Safe operating sequence

1. Follow the backup and isolated migration steps in [SETUP-GUIDE.md](SETUP-GUIDE.md).
2. Complete operational and real-device testing.
3. Invite only a small leader/admin cohort.
4. Expand one group at a time.
5. Keep the legacy root available throughout the pilot.
6. Record any serious finding, fix it, and repeat the affected verification before continuing.

## Rollback

If a serious issue occurs, stop new invitations/publications/reminders, preserve audit evidence, and deploy the last security-compatible build in read-only maintenance mode. Do not redeploy an old build with broad database access. Restore data only from the verified backup and only when data was damaged.

## What Anthony must decide or provide

- Confirm or upgrade the Supabase backup/branching arrangement.
- Approve a Vercel Pro plan change or another authenticated scheduler for ten-minute reminders; Vercel Hobby supports only one cron run per day.
- Complete the Twilio toll-free registration in his account.
- Identify the backup administrator and first Male Young Adults group leader.
- Choose the real pilot week after the operational gates pass.
