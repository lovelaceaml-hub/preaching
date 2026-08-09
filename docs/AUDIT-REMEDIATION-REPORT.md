# Full Preaching App Audit and Remediation Report

Last updated: August 9, 2026 (historical audit refreshed)

> **Historical record:** This audit predates the August 7 simple-sign-in release
> and its production baseline `8a3334a`. Its PIN, passkey, pilot, and root-cutover
> findings describe the system under review at that time. For current behavior use
> [CURRENT-CONTRACT.md](CURRENT-CONTRACT.md), [HANDOFF.md](HANDOFF.md), and the
> [simple sign-in plan](PLAN-SIMPLE-SIGNIN-STEPS.md).

## Historical executive decision

- **Current live Prime Time build:** no-go as the approved continuing release. The live deployment was not changed during this work; release the remediated branch only after backup and protected-preview checks.
- **Remediated Prime Time branch:** ready for protected preview and a controlled legacy-only release after migration `012` is rehearsed against a restored copy.
- **Partner Scheduling pilot:** no-go for real members until physical passkeys, real SMS/STOP, backup restoration, operational scheduling, and a real Monday–Thursday pilot pass.
- **Root cutover:** not approved.

## Confirmed findings and corrections

### Critical

| Finding | Evidence | Member impact | Correction |
|---|---|---|---|
| Anonymous callers could retrieve names, groups, times, and locations from the legacy signup API. | `src/app/api/signups/route.ts`, legacy Home/Board/Signup clients | Anyone could enumerate future member whereabouts. | Public responses now contain occupancy fields only. Coordinator rosters require an expiring server-side session and private/no-store responses. Migration `012` applies RLS and revokes direct browser-role access. |

### High

| Finding | Evidence | Member impact | Correction |
|---|---|---|---|
| Legacy coordinator authentication replayed a shared passcode from browser storage and had no expiry/logout/throttling. | `src/app/api/admin/route.ts`, `src/lib/legacy-auth.ts`, Admin and Dispatch pages | Brute-force and long-lived browser access risk. | Random hashed server sessions, strict secure HttpOnly cookie, eight-hour expiry, revocation/logout, minimum passcode length, and persistent rate limits. |
| Legacy signup uniqueness used a display name instead of the browser owner. | `src/lib/db/postgres.ts`, `src/lib/db/sqlite.ts` | Same-name people could block or overwrite one another. | Owner-scoped transactional upsert; unsafe name index removed without deleting historical rows. |
| Partner invitation acceptance activated placement/leadership before passkey enrollment. | `src/lib/partner/service.ts`, `src/lib/partner/passkeys.ts` | Interrupted or malicious enrollment could leave an active account without a credential. | Claim creates inactive rows only. Final passkey verification revalidates inviter/scope and activates placement/leadership in the same transaction. |
| Protected-role deactivation and global appointment changes could race. | `src/lib/partner/service.ts`, `src/lib/partner/reauth.ts` | An inactive account could retain authority, or the last administrator could be removed concurrently. | Per-user transaction locks serialize authority changes; canonical active roles are re-read under lock; last-admin removal uses a global transaction lock; sensitive changes require recent passkey authentication. |
| Old assignment screens could confirm a revised assignment. | `src/lib/partner/service.ts`, Partner calendar/client types | A member could unknowingly confirm a changed time/place. | Both assignment and confirmation versions are required, locked, compared, and conditionally advanced. Location changes invalidate old confirmation requests. |
| Reminder jobs could automatically retry after an ambiguous provider result. | `src/lib/partner/texting.ts` | A member could receive duplicate texts. | Unknown results are held for reconciliation. Only explicit Twilio rate-limit failures are reclaimed with bounded backoff. |
| Postgres runtime could create the coordinator session table before its security migration. | `src/lib/db/postgres.ts`, migration `012` | A code-first deployment could expose authentication storage through an unsafe public schema. | Runtime now fails closed unless schema version 1012 is present and never creates the session table itself. |
| Partner migration `000` referenced the shared `locations` table, so a truly empty database could not bootstrap. | `migrations/legacy/000_base_schema.sql`, migration runners and rehearsal | A new or disaster-recovery install could fail before Partner tables existed. | A checked legacy-base migration now runs first; the Partner runner enforces that prerequisite, and the rehearsal begins from an actually empty database. |

### Medium

| Finding | Evidence | Member impact | Correction |
|---|---|---|---|
| Date-sensitive pages could ship stale prerendered weeks. | `src/app/layout.tsx` | Wrong dates flashed and hydration recovered unpredictably. | Request-time rendering is forced for date-dependent pages. |
| Friday selected the previous planning week. | `src/components/partner/schedule/partner-client.ts` | Leaders could plan the wrong Monday–Thursday cycle. | Las Vegas Friday–Sunday now advances to the upcoming Monday, with boundary tests. |
| Multi-slot signup and cluster/location writes were not atomic. | database adapters and admin API | Partial saves could leave inconsistent state. | Each logical write now uses one transaction. |
| Loading and network failures often appeared as empty or successful states. | legacy Home, Board, Locations, Me, Admin, Dispatch | Members/coordinators could act on incomplete data. | Explicit loading/error/retry states and response checks were added; failed dialogs stay open. |
| Keyboard/focus and accessible names were incomplete. | `SlotTimeline`, Dispatch, Partner pair builder, shell/navigation components | Keyboard and screen-reader users could not reliably identify or escape controls. | Named controls, state semantics, skip links, native/focus-trapped dialogs, Escape/restoration, language sync, and larger targets. |
| Partner management action colors failed AA text contrast. | Partner management UI components | Low-vision users could struggle to read primary actions. | Primary colors were darkened and rechecked in desktop/phone axe journeys. |

### Low

| Finding | Evidence | Member impact | Correction |
|---|---|---|---|
| Nonexistent ISO dates passed validation. | `src/lib/dates.ts` | Invalid dates could reach database logic. | Exact calendar component round-trip validation and leap-year tests. |
| Owner tokens appeared in query strings. | legacy Me/API client | Tokens could leak to logs, history, or referrers. | Owner lookup/cancellation uses a private request header. |
| Preview dependency claims drifted from the protected app. | `preview-deploy-template` | A supposedly safe sample artifact retained a vulnerable dependency line. | Template upgraded to Next.js 16.2.11; isolated artifact audit/build/routes pass. |

## Clean-review areas

- Parameterized SQL and React escaping were retained.
- Legacy write validation still enforces dates, preaching days, allowed slots/groups, name/token bounds, and active locations.
- Partner authorization remains server-derived and age-group scoped.
- Assignment overlap, suggestion revisions, publication revisions, webhook idempotency/signatures, STOP classification, phone encryption, and hidden-number APIs retained passing automated coverage.
- Assignment writers and database triggers share sorted per-member transaction locks, so concurrent seat inserts and schedule edits cannot both pass a stale overlap check.
- Twilio event deduplication, delivery transitions, and STOP side effects use one database transaction; a forced STOP-processing error proves the event insert rolls back.
- The fictional preview remains isolated from production APIs, secrets, accounts, and data.
- Legacy typed names remain historical data and are never converted into Partner identities.

## Verification evidence

- ESLint: pass
- TypeScript: pass
- Vitest: 41/41 pass
- Migration inventory: 1 ordered legacy file plus 13 ordered Partner files pass
- Actually empty bootstrap and exact production-boundary upgrade through `002`: pass, including legacy-record preservation and RLS assertions
- Production dependency audit: 0 known vulnerabilities
- Next.js production build: pass; date/member routes render dynamically
- Playwright: 33 pass across desktop and Pixel-size projects; 1 intentionally skipped duplicate phone-project passkey case
- Desktop virtual-authenticator passkey enrollment/sign-out/sign-in: pass
- Isolated preview artifact: build pass; root 200 and production API/Partner routes 404

## Gates that cannot be closed locally

- restore an actual Supabase backup and compare the real upgrade;
- verify RLS/grants using the real production deployment and browser identities;
- run the actual migration runners and two-connection advisory-lock races on a disposable real Postgres database; PGlite verifies outcomes sequentially but cannot prove lock behavior;
- enroll, step up, sign in, and recover with physical iPhone and Android passkeys;
- verify real SMS delivery/failure/retry, HELP, and STOP behavior;
- verify the authenticated reminder scheduler and monitoring;
- complete coached-free first-use and screen-reader checks;
- run one real Monday–Thursday pilot.

See [Release Handoff](HANDOFF.md) for the safe sequence and [Setup Guide](SETUP-GUIDE.md) for the migration procedure.
