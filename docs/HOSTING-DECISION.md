# Hosting Decision — Combined Preaching

Last reviewed: July 29, 2026

## Decision

- **Recommendation:** Preserve the existing Vercel + Supabase architecture.
- **Current action:** Use only the protected `codex/preaching-companion` branch preview. Do not change production.
- **Why:** The current full-stack Next.js and Postgres design is already implemented, tested, and deployed. A Firebase migration has no documented security, speed, reliability, or cost benefit for this project.
- **Plan boundary:** Confirm the current Vercel plan permits organization use before any production release. Vercel Hobby is currently limited to personal, non-commercial use.

## Questionnaire record

| Question | Current answer |
| --- | --- |
| Application type | Full-stack React/Next.js |
| Access | Organization-only and role-based |
| Authentication | Required; existing PIN/passkey access |
| Database / real-time | Existing Supabase Postgres; real-time is not required for the primary journey |
| Uploads | Not required for the Companion pilot |
| Background jobs / email | Existing project behavior only; no new service added by this pilot |
| Daily visits | Not yet measured |
| Peak simultaneous users | Test at 50 before release |
| Scheduled bursts | Possible around preaching planning and assignment times |
| Main user location | Las Vegas, Nevada |
| Data sensitivity | Sensitive personal contact and ministry information |
| Availability requirement | Organization-use availability; exact uptime target still needs Anthony’s answer before production |
| Cold-start tolerance | Measure first; do not purchase warming on assumption |
| Custom domain | Preserve the existing deployment |
| Monthly budget | Not yet approved for a plan change |

## Architecture and settings

| Area | Decision |
| --- | --- |
| Web application | Existing Next.js deployment on Vercel |
| Authentication | Existing application authentication and passkeys |
| Database | Existing Supabase Postgres |
| Storage | Existing project storage only; no new bucket |
| Region | Keep Vercel compute and Supabase database co-located near the Las Vegas audience where the existing plans support it |
| Static assets | Fingerprinted files: `public, max-age=31536000, immutable` |
| Public changing content | Route-specific CDN caching only when the content is safe to share |
| Private content | `private, no-store` |
| Deployment | Protected branch preview first; production branch remains unchanged |
| Expected cost | Existing plan cost plus metered overages; verify current plan terms and provider usage before release |

## Performance and cost contract

- LCP ≤ 2.5 seconds, INP ≤ 200 ms, and CLS ≤ 0.1 at p75.
- Cached public response ≤ 300 ms; normal authenticated response ≤ 800 ms at p95.
- Primary data visible ≤ 1.5 seconds.
- Warn above 300 KiB compressed initial JavaScript or 2 MiB initial transfer.
- Test 50 simultaneous representative users with no 5xx failures and no more than 2× response-time slowdown.
- Measure phone, repeat visit, cold/warm behavior, production fonts, and production assets.
- Use provider budget alerts where the current account supports them. Any plan purchase or production change requires Anthony’s explicit approval.

## Upgrade or migration triggers

- The current plan terms do not permit the intended organization use.
- Measured cold starts or p95 responses fail after application and query optimization.
- Bandwidth, function, database, storage, backup, or collaboration limits approach the current quota.
- A Firebase migration has a measured security, speed, reliability, or cost benefit large enough to justify the migration risk.

Official sources checked: [Vercel plans](https://vercel.com/docs/plans), [Vercel Hobby rules](https://vercel.com/docs/plans/hobby), and [Supabase billing](https://supabase.com/docs/guides/platform/billing-on-supabase).
