# Hosting Decision — LV Zion Shared App

Last reviewed: August 10, 2026

> **Current-release note — August 9, 2026:** The live app is
> [lvzion.vercel.app](https://lvzion.vercel.app), baseline commit `8a3334a`,
> Partner schema `1032`. Use [CURRENT-CONTRACT.md](CURRENT-CONTRACT.md) for the
> current route and permission boundary; the decision records below explain why
> this hosting architecture was retained.

## Decision

- **Recommendation:** Preserve the existing Vercel + west-region Supabase
  architecture for the shared LV Zion app.
- **Address:** [lvzion.vercel.app](https://lvzion.vercel.app) is the live
  production address; `lv-preaching.vercel.app` redirects to it.
- **Current action:** Keep production on `main` and preserve the current
  server-only database boundary. Worship Duty and the public Study Rooms board
  are available; Preaching Companion remains closed. The Firebase scheduler is
  separately live and is not synchronized with LV Zion.
- **Why:** The existing Next.js/Postgres foundation already supplies secure
  shared identity and server-only database access. The old Worship Firebase
  layer is retained only as rollback until the copied-Sheet pilot passes.
- **Cost:** No paid domain is required. Vercel Hobby remains the approved
  starting plan while the app is non-commercial and within current limits.
- **Privacy gate:** Before production, opt the Vercel account out of model
  training and confirm the current Hobby terms still fit this non-commercial
  use.

## Questionnaire record

| Question | Current answer |
| --- | --- |
| Application type | One installable full-stack React/Next.js PWA |
| Access | Organization-only and role-based |
| Authentication | Required; one username-or-email-plus-password form for every account |
| Database / real-time | Existing Supabase Postgres; real-time is not required for the primary journey |
| Uploads | Google Sheet API plus encrypted Google Drive backups |
| Background jobs / email | Daily Vercel backup/retention; Supabase Cron for timely generic pushes |
| Enrolled capacity | 300 accounts |
| Daily use | About 75 users × 10 opens |
| Peak simultaneous users | Test at 50 before release |
| Scheduled bursts | Worship publication and Preaching planning |
| Main user location | Las Vegas, Nevada |
| Data sensitivity | Sensitive personal contact and ministry information |
| Availability requirement | Organization-use availability; exact uptime target still needs Anthony’s answer before production |
| Cold-start tolerance | Measure first; do not purchase warming on assumption |
| Custom domain | No paid domain; `lvzion.vercel.app` target |
| Monthly budget | Start free; investigate before any paid upgrade |

## Architecture and settings

| Area | Decision |
| --- | --- |
| Web application | Existing Next.js project, renamed only at production cutover |
| Authentication | Shared LV Zion host-only session from username/email plus password |
| Database | Existing Supabase Postgres |
| Storage | Postgres plus a private Drive folder for encrypted 30-day backups |
| Region | Keep Vercel compute and Supabase database co-located near the Las Vegas audience where the existing plans support it |
| Static assets | Fingerprinted files: `public, max-age=31536000, immutable` |
| Public changing content | Route-specific CDN caching only when the content is safe to share |
| Private content | `private, no-store` |
| Deployment | Pushes to `main` publish the live production app; previews are for isolated checks |
| Expected cost | Vercel Hobby and existing Supabase free resources while current terms and measured usage permit |

### Worship redesign release boundary

- The authenticated `/worship-test` route is available only outside Vercel
  production. It reads the real signed-in schedule server-side and keeps test
  mutations in browser storage; its controls cannot call production mutations.
- `main` remains the only production branch. Anthony approves the complete
  preview before merge. There is no runtime UI fallback or rehearsed rollback;
  a verified encrypted backup is the required recovery preparation.
- The old Firebase app remains separate until release. It then stays read-only
  with a migration notice for one complete published schedule cycle before its
  redirect. The public `/demo/worship` route continues reading the legacy public
  schedule and is intentionally unchanged.

## Performance and cost contract

- LCP ≤ 2.5 seconds, INP ≤ 200 ms, and CLS ≤ 0.1 at p75.
- Cached public response ≤ 300 ms; normal authenticated response ≤ 800 ms at p95.
- Primary data visible ≤ 1.5 seconds.
- Warn above 300 KiB compressed initial JavaScript or 2 MiB initial transfer.
- Test 50 simultaneous representative users with no 5xx failures and no more than 2× response-time slowdown.
- Measure phone, repeat visit, cold/warm behavior, production fonts, and production assets.
- Record database, function, and bandwidth use at 50%, 70%, and 85%.
- Investigate database growth at 300 MB even if the plan limit is higher.
- Use provider budget alerts where the current account supports them. Any plan
  purchase or production change requires Anthony’s explicit approval.

## Upgrade or migration triggers

- The current plan terms do not permit the intended organization use.
- Measured cold starts or p95 responses fail after application and query optimization.
- Bandwidth, function, database, storage, backup, or collaboration usage reaches
  a measured threshold after application/query cleanup has been attempted.
- A Firebase migration has a measured security, speed, reliability, or cost benefit large enough to justify the migration risk.

Official sources checked: [Vercel plans](https://vercel.com/docs/plans),
[Vercel Hobby rules](https://vercel.com/docs/plans/hobby),
[Vercel Terms](https://vercel.com/legal/terms),
[Vercel Cron limits](https://vercel.com/docs/cron-jobs/usage-and-pricing),
and [Supabase billing](https://supabase.com/docs/guides/platform/billing-on-supabase).

## Study Rooms extension — current boundary

- Preserve the approved Vercel + west-region Supabase architecture. The live
  `/rooms` page is a public, redacted, read-only board; `/rooms/tv` is the public
  lobby display. Authenticated `/api/rooms/*` routes enforce the Rooms module
  grant server-side.
- Store reservations and numbered-unit allocations in the existing server-only
  Postgres database. Browsers never receive Supabase credentials or direct
  table access.
- Private member/coordinator responses remain `private, no-store`. The public
  TV endpoint may use an ETag and short safe CDN revalidation because its
  payload contains only abbreviated confirmed Study Room assignments.
- `STUDY_ROOMS_ENABLED=false` returns 404 from every Study Rooms page and API,
  including the public TV route. The current `/rooms` page does not expose
  booking or manage controls; [lvrooms.web.app](https://lvrooms.web.app) remains
  the separate booking scheduler while the calendars are dual-live.
- No new provider, paid plan, project, or domain is needed. The old Firebase
  project remains an intact rollback system and receives no production change
  before cutover authorization.

## LV Zion App Section 1A hosting decision

Decision date: August 28, 2026. Keep the existing Vercel plus Supabase architecture. Section 1A found no clear migration benefit that would justify changing providers, moving data, or adding a new deployment surface. This is a design contract only. It does not deploy, purchase, migrate, or change production.

### Current provider facts

The following official facts were checked on August 28, 2026:

- Vercel Hobby is $0 per month and includes 1M edge requests, 100GB fast transfer, 4 CPU-hours, 360GB-hours of memory, and 1M function invocations. Hobby is for personal, non-commercial use and has no SLA.
- Vercel Pro is $20 per month plus usage and includes cold-start prevention when the account needs that capability.
- Supabase Free is $0 and includes a 500MB database. It does not include free automatic backups.
- Supabase Pro is $25 per month and includes 8GB disk plus 7-day backups.

Official sources: [Vercel pricing](https://vercel.com/pricing), [Vercel Hobby plan](https://vercel.com/docs/plans/hobby), [Vercel limits](https://vercel.com/docs/limits), and [Supabase pricing](https://supabase.com/pricing).

### Backup and restore boundary

The current repository-managed external encrypted backup remains the recovery path. The `church-data-backup` project runs the Mac backup, writes encrypted copies locally and to Anthony's mounted Google Drive, and covers the full database. The latest August 28, 2026 run completed 7 of 7 sources, verified 122 encrypted files on Google Drive, and delivered its receipt in one attempt. The recorded production receipt showed 516 tables, 9,367 rows, 82 skipped, 4,651,728 encrypted bytes, and 122 offsite files verified before the approved repair.

A real restore rehearsal has passed in an isolated scratch schema. The durable record is `/Users/anthony/Projects/church-data-backup/docs/RESTORE-REHEARSAL.md`. The in-app Drive upload remains intentionally unused because a service account cannot create files in a personal My Drive without storage quota. No Section 1A work changes this backup boundary.

### Change triggers

Revisit hosting only after measured evidence shows that the current terms, cold-start behavior, bandwidth, function limits, database capacity, backup requirements, or organization use no longer fit. Any paid plan, provider migration, database move, or production deployment requires Anthony's explicit authorization.
