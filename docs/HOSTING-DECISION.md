# Hosting Decision — LV Zion Shared App

Last reviewed: July 29, 2026

## Decision

- **Recommendation:** Preserve the existing Vercel + west-region Supabase
  architecture and add Worship Duty as `/worship`.
- **Address:** Use `lvzion.vercel.app`; fall back to `lv-zion.vercel.app` if the
  first name is claimed before deployment. Both returned Vercel
  `DEPLOYMENT_NOT_FOUND` on July 29, 2026, but a free project name is not
  reserved until assigned.
- **Current action:** Use only a protected feature-branch preview. Do not rename
  the current project, migrate the production database, change the live Sheet,
  or retire Firebase during implementation.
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
| Authentication | Required; one shared PIN/passkey account |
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
| Authentication | Shared LV Zion host-only session, PINs, and passkeys |
| Database | Existing Supabase Postgres |
| Storage | Postgres plus a private Drive folder for encrypted 30-day backups |
| Region | Keep Vercel compute and Supabase database co-located near the Las Vegas audience where the existing plans support it |
| Static assets | Fingerprinted files: `public, max-age=31536000, immutable` |
| Public changing content | Route-specific CDN caching only when the content is safe to share |
| Private content | `private, no-store` |
| Deployment | Protected branch preview first; production branch remains unchanged |
| Expected cost | Vercel Hobby and existing Supabase free resources while current terms and measured usage permit |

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

## Study Rooms extension — July 31, 2026

- Preserve the approved Vercel + west-region Supabase architecture; add the
  authenticated module at `/rooms` and the privacy-filtered public display at
  `/rooms/tv`.
- Store reservations and numbered-unit allocations in the existing server-only
  Postgres database. Browsers never receive Supabase credentials or direct
  table access.
- Private member/coordinator responses remain `private, no-store`. The public
  TV endpoint may use an ETag and short safe CDN revalidation because its
  payload contains only abbreviated confirmed Study Room assignments.
- `STUDY_ROOMS_ENABLED=false` returns 404 from every Study Rooms page and API,
  including the public TV route. Branch previews remain the only release path
  until design approval, migration rehearsal, backup restore, and QA pass.
- No new provider, paid plan, project, or domain is needed. The old Firebase
  project remains an intact rollback system and receives no production change
  before cutover authorization.
