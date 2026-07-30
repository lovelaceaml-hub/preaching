# LV Zion Shared App — Implementation and Release Handoff

Last updated: July 30, 2026

## Release decisions

- **Current production:** https://lv-preaching.vercel.app runs approved commit `f77ef88` from `main`, at Supabase schema `1021`, with Companion enabled only for the Male Young Adults pilot age group.
- **Companion implementation:** is backed up on `codex/preaching-companion-iphone`; Anthony approved Companion Path for the final member UI.
- **Shared LV Zion Worship branch:** `codex/lv-zion-worship-duty` contains
  additive Worship migrations `022`–`025`, the shared account/session bridge,
  the approved Service Timeline implementation, secure administrator,
  coordinator, and member workspaces, canonical Sheet
  preview/import/publish, multi-department roster and assignment controls,
  request-bound availability exceptions, cross-department double-duty
  protection, reviewed-draft publishing with compensating Sheet rollback,
  Presider/member song plans, rule suggestions, generic push, and encrypted
  retention/backup workers.
- **Protected Worship design preview:**
  https://lv-preaching-git-codex-lv-zion-worship-duty-lvzion.vercel.app/worship-directions
  deployed successfully from commit `ef1a2fe`, carries `noindex`, frame denial,
  and Vercel authentication, and contains fictional data only. Anonymous
  requests redirect to Vercel SSO.
- **Current Worship verification:** 155 Vitest checks, ESLint, TypeScript,
  dependency audit, migration inventory, and empty/exact-`017` migration
  rehearsals through schema `1025` pass. The previous 22 dedicated
  phone/desktop Chromium journeys passed. The expanded 26-case suite is
  compiled, but its final run and the nine frozen pixel comparisons remain open
  because the Codex session could not relaunch Chromium after the final
  integrity repairs. These are recorded as open gates, not passes.
- **Still not a live pilot:** the encrypted backup envelope is integrity-tested,
  but a real restore into an isolated migrated database remains an external
  release gate. Real rule suggestions now use the preserved 509-song catalog;
  optional AI safely falls back to rules when unconfigured. Reusable
  special-service templates and broader event notifications remain completion
  work; manual songs, one-off special drafts, requested availability
  notifications, and publication notifications work without them.
- **Worship production boundary:** Anthony selected Service Timeline and its
  references are frozen. No copied-Sheet pilot or real encrypted restore has
  run, migrations `022`–`025` are not in production, and Firebase has not been
  retired.
- **Feature boundary:** contact/report screens are fail-closed unless `PREACHING_COMPANION_ENABLED=true` and the signed-in member’s stable age-group ID matches `PREACHING_COMPANION_PILOT_AGE_GROUP_ID`. Omitting or disabling the flag hides the screens without deleting recorded data.
- **Legacy Prime Time:** preserved temporarily at `/prime-time`. Its privacy/session remediation is included, and its historical records were preserved through migration.
- **Production database:** protected schema `private_backup_pre_018_20260730` copied 68 public tables and 930 rows with zero count mismatches and no browser-role access. Checked migrations `018`–`021` advanced production to schema `1021`; required tables have RLS, browser roles have zero direct grants, and production contained zero contacts or reports at release.
- **Pilot boundary:** seven-day availability, self-scheduling, profiles/calendar feeds, notifications, reusable joins, Contacts, and reports are fail-closed to the configured Male Young Adults ID. Non-pilot users retain Monday–Thursday, 4–8 PM scheduling even if pilot data was previously stored.
- **Anthony shared account limitation:** the existing production administrator has no active Male Young Adults roster placement, so personal Companion Contacts/profile controls are correctly hidden. Real member placement remains deferred; Anthony’s separate private Mac/iPhone sample app remains fully available without sign-in.
- **Old contact tracker:** remains private and unchanged. Its read-only retirement notice is deferred until the combined pilot succeeds.
- **Fictional preview:** remains safe for sample-only exploration at https://lv-preaching-partner-preview.vercel.app.
- **Protected Companion Path preview:** https://lv-preaching-git-codex-preaching-companion-lvzion.vercel.app/companion-directions serves the Companion code introduced in commit `8afab78`, with fictional data behind Vercel authentication.
- **Anthony private app:** `com.anthony.preaching-companion` supervises http://localhost:3012/partner on loopback and Tailscale privately proxies the installer-reported private iPhone address while the Mac is awake. Both paths open as the dedicated Anthony SQLite identity with no app sign-in.
- **Isolated storage:** `data/private-pilot.sqlite` contains only fictional Companion activity and zero legacy sign-up rows. Mode-`600` runtime keys live in the gitignored `data/private-pilot.runtime.env`.
- **Local sample activity:** the idempotent seed adds 3 fictional groups, 6 units, 12 fictional members, two weeks of availability, 11 two-person schedules, a completed report, Jordan Sample’s overdue follow-up, and Casey Sample’s completed subjects plus next study. None of this data exists in production.

Only fictional `.test` invitation delivery was exercised during release. Texting and reminder delivery remain disabled until their separate operational gates pass.

## July 29 Companion implementation

- Today now carries the Companion Path from weekly preparation to assignment, shared results, overdue follow-ups, and upcoming studies.
- Assignment reports attach the published date, place, and team; partners can record no new contact, several new contacts, or activity on an existing contact.
- Contacts retain call/text actions, quick logs, seven-day reminders, scheduled studies, DNC, response ratings, history, and the complete named subjects for Elohim Academy, Staff of Moses, and Preaching Academy.
- Contact activity defaults to the owner’s current group; the owner may restrict it to named partners or add a Bible teacher. Organization authority never grants contact access.
- Sensitive contact identity and free text use versioned AES-256-GCM encryption. Audits and notifications keep plaintext out.
- Migration `016` retains RLS and removes browser-role table access, while server permissions derive from the signed-in actor. Migration `017` pins the append-only trigger function to a safe search path.
- Append-only events, idempotent mutations, assignment/report transaction locks, and stale version checks protect history and concurrent use.
- The exact screenshot preaching taxonomy is append-only inside the shared report: adult 20s–70s, young-adult worker/university M/F, and high/middle-school student M/F.
- Availability now covers all seven days from 6 AM–10 PM and may repeat until changed. Members can create an active schedule from confirmed availability, leave Partner needed, select a same-age partner, or enter a known cross-age username.
- Leaders receive privacy-safe notifications, may confirm/request changes without blocking the plan, can publish the seven-day Sabbath schedule, and can cast lots among safe matches.
- Me stores encrypted preferred/home/work planning details. A one-time calendar download is static; the private always-sync calendar carries later time/place changes and cancellation tombstones.
- Organization includes reusable group/unit join links with per-person leader approval. Places separates University campuses, The Strip, and Community. Contact cards and Support are compact.
- The private Mac pilot opens directly as Anthony. Its process-only switch, double loopback host check, SQLite-only gate, dedicated identity, collision-safe username, history-preserving placement setup, and random local contact key keep that convenience separate from real authentication.
- The page shell is prebuilt, private-pilot actor bootstrap is cached only through the current planning week, independent reads are parallel, and the directory has a short client cache. Snapshot reuse is limited to the fixed Anthony pilot identity, and the retrying launcher warms the page/identity before handing off.

## Companion release gates

1. **Done:** complete the independent code/privacy review and correct accepted findings.
2. **Done:** verify the protected pre-Companion production snapshot, then apply additive migrations `016` and `017` with the feature disabled.
3. **Done for release:** the protected fictional Companion Path gallery, authenticated browser journey, private SQLite persistence journey, and physical iPhone Home Screen walkthrough passed.
4. Conduct no-instructions testing with 5–8 representative members and correct blocking usability findings.
5. **Enabled:** production is restricted to Male Young Adults. Complete one real Monday–Sunday week before broader rollout.

The pilot code release is complete. Old-tracker retirement, other age groups, analytics, transfer, added curricula, real member placement changes, and expanded texting remain deliberately deferred.

## Private Mac/iPhone phase

Anthony’s private fictional-data app is complete. On July 29, 2026, Anthony installed it from Safari, opened it from the iPhone Home Screen, and confirmed that it worked without an app sign-in. The real loopback app was used to plan a preaching time with a selected partner and place, confirm an assignment, complete an exact-count report, create Riley Sample, add append-only contact history, and inspect Casey Sample’s study progress. A manually witnessed supervised service restart preserved the plan, two completed reports, three contacts, and eight ministry events locally and through Tailscale.

The app is installable on iPhone through Safari **Share → Add to Home Screen**. The manifest, Apple icon, standalone metadata, and production service-worker registration are checked in the private browser suite. The worker caches only public icons and same-origin Next static assets; it never intercepts HTML, Partner routes, APIs, manifests, or private data.

The private app remains isolated and unchanged. Production code and migrations are live through `021`, but no real member import, roster-placement change, Twilio setup, group invitation rollout, or old-tracker retirement was performed.

## July 29 branch verification

- ESLint and TypeScript passed.
- All 85 unit/service/integration tests passed with `npm test -- --hookTimeout=120000`; the explicit allowance prevents a cold PGlite startup from being mistaken for a failed test. Coverage includes the loopback/Tailscale private-pilot boundary, public-static-only service worker, launcher/key setup, nonempty-database preservation, encrypted fictional fixture idempotency, an older-local-database upgrade, owner/collaborator/group/leader/admin/cross-age boundaries, SQLite append-only triggers, DNC dashboard filtering, stale versions, and a simultaneous PostgreSQL report completion-versus-write race.
- The 1 legacy and 22 Partner migrations passed inventory and rehearsal from empty plus the exact production `017` boundary through branch schema `021`; the rehearsal asserts RLS, no PUBLIC grants, append-only triggers, and hardened trigger-function search paths.
- The production build passed, with zero known production dependency vulnerabilities.
- All 81 applicable shared-app Playwright journeys passed on desktop and Pixel-size Chromium; 5 duplicate phone-project checks were intentionally skipped.
- The dedicated private-pilot suite passed 8 checks, with 4 intentional single-run/phone skips: automatic Anthony access, install metadata and active service worker, all fictional groups, 13 members including Anthony, 11 seeded schedules, Contacts and Organization access, logout re-entry, real follow-up/report/contact persistence, the persisted desktop activity rendered on the phone journey, phone layout, primary data under 1.5 seconds, and 50 concurrent identity reads under 1.5 seconds.
- Fresh independent reviewers found no P0/P1 code or security defect. Their P2 documentation, persisted-phone assertion, database file-mode, process-ownership, test-evidence, and Tailscale port-ownership findings were corrected before final handoff.

The previously deployed source/visual preview, pre-Companion database snapshot, and production schema through `017` are verified. The expanded `018`–`021` work remains branch-only; production stays disabled. The private physical-device check passed; the shared authenticated preview journey, no-instructions study, and real pilot week are still intentionally incomplete.

### July 29 production database record

- Before migration `016`, schema `private_backup_pre_016_20260729` copied all 61 public tables. Its manifest and every source/backup row count matched; `anon` and `authenticated` cannot use the backup schema.
- Additive migrations `016` and `017` completed with the Companion feature disabled. No contact key was added to the deployed app and no contact/report record was created.
- Production reports schema version `1017`, 18 ordered migration checksums, 18 schema-ledger versions, seven of seven Companion tables under RLS, and zero browser-role grants.
- The Supabase security advisor no longer reports a mutable search path for `partner_reject_ministry_event_mutation`. Its seven Companion notices are informational because these server-only tables deliberately use deny-all RLS with no browser policies.
- Vercel built commit `8afab78` as a non-production branch deployment. The Companion Path route returned `200`, `noindex`, no-store caching, and the expected CSP, frame, referrer, content-type, and permissions headers through authenticated preview access.

## July 28 reliability and organization upgrade

- Supabase traffic uses the west-region transaction pooler on port `6543`, bounded connection/query behavior, privacy-safe request IDs/stages/timing/error codes, and fast `503` responses.
- PIN, passkey, session, Schedule, settings, Places, and logout busy states are bounded. Schedule offers retry/sign-in/back escape controls; every mutation shows progress and uses safe idempotent retry.
- Unique username plus six-digit PIN is primary sign-in. Existing members use their old credential once to choose a username; passkeys remain username-free. Renewable cookies keep the device signed in until manual logout or a credential/account boundary.
- Ordinary screens abbreviate titles and hide surnames with collision-safe compact names generated server-side.
- Number steppers create multiple groups/units atomically. Placement, global roles, and scoped roles are separate, allowing overlapping administrator/group/unit leadership.
- Administrators can invite administrators with normal placement and optional scoped leadership. Invitation contacts are optional, encrypted, masked, delivery-only, retained for 30 days, purged by a daily job, and always fall back to Copy/Share.
- Permanent deletion has impact review, typed confirmation, permission/last-admin protection, and anonymous historical tombstones. Archive remains recoverable and separate.
- Places uses Favorites, Browse, My requests, and Review. Message support is available on normal, loading, error, and signed-out screens with an administrator inbox and encrypted, opt-in alerts only for active administrators.
- The installed icon is generated from one centered slate/terracotta LV vector source with favicon, Apple, 192px, 512px, and maskable outputs.

## July 28 Partner design integration

The supplied mobile redesign now informs the real `/partner` interface without replacing the secure Partner product model. The branch adds a coherent warm/slate/terracotta visual system, Instrument Sans, seven-day availability controls, truthful readiness and confirmation states, typed mutation feedback, a seven-day publication review, and a recorded-reason rejection dialog.

The original July 28 review excluded Counter and Casting Lots; Anthony later explicitly added both to the private Companion workflow. The public named board, uncontrolled anonymous join, shared-passcode dispatch, “Live” claim, and nonfunctional Spanish control remain excluded.

Fresh July 28 evidence: ESLint, TypeScript, 58 Vitest tests, the Next.js production build, 77 Playwright journeys, real-page axe scans, 320px reflow, 200% text, both migration rehearsals, and the production dependency audit all passed. Five browser cases were intentionally skipped because they duplicate a passkey, timeout, or reflow check in the other project.

## Confirmed defects corrected on the branch

### Critical/high

- Public signup responses no longer return member names or groups. Ordinary callers receive occupancy only; full rosters require a coordinator session.
- Legacy coordinator access now uses a random, expiring, revocable `__Host-` cookie. The passcode is used only to establish the session and is no longer replayed from browser storage.
- Owner tokens moved from URLs to a private request header, avoiding token leakage through history, logs, and referrers.
- Legacy signup writes are owner-scoped and transactional. Same-name members no longer overwrite one another, and multi-slot writes cannot partially commit.
- Partner invitations no longer activate a person, placement, or leadership appointment before personal PIN setup completes. An interrupted invite can safely resume setup without consuming the one-use invitation twice.
- Production passkey completion now persists PostgreSQL-native boolean flags and an explicitly typed transport array; a device can no longer finish its passkey prompt only to fail at the final database insert.
- Protected Partner members cannot be deactivated while holding an active canonical leadership role. Last-administrator removal is serialized.
- Global role changes and phone-number replacement require recent PIN or passkey authentication.
- Confirmation writes now reject stale assignment or confirmation versions. A location change resets both partners and an old screen cannot silently reconfirm the replacement.
- Retry processing will not automatically resend messages after an unknown provider result. Only explicitly retryable failures are reclaimed.

### Medium/low

- Friday through Sunday consistently selects the upcoming Monday planning week in Las Vegas time.
- New cluster plus location creation is atomic.
- Migration `012_legacy_security_boundary.sql` adds the legacy session store, removes the unsafe name uniqueness assumption, enables RLS, and revokes browser-role table access.
- A real empty-install rehearsal now applies the legacy base before all Partner migrations; a separate rehearsal upgrades the documented production boundary through every checked migration.
- Assignment seat inserts and schedule edits share per-member database transaction locks before overlap checks.
- Twilio webhook deduplication and its delivery/STOP side effects now commit or roll back as one transaction.
- Dynamic request rendering prevents date-sensitive pages from being frozen at build time.
- Security and no-store headers are applied centrally.
- Empty, loading, retry, mutation-error, keyboard, focus, dialog, language, control-label, contrast, and touch-target behavior was strengthened across legacy and Partner screens.
- The deployable fictional preview uses the same patched Next.js dependency line and has a clean production dependency audit.

## July 28 scheduling baseline verification (historical)

These checks describe the scheduling release before the July 29 Companion work. Use **July 29 branch verification** above for the current branch:

- ESLint and TypeScript
- 58 Vitest unit/service/integration tests, including username normalization, compact-name collisions, overlapping roles, atomic bulk creation, admin invitations, optional delivery fallback, idempotent retries, deletion/tombstones, support inbox, and SQLite/Postgres PIN enrollment
- 1 legacy plus 16 Partner migration inventory
- actually empty bootstrap and exact production-boundary upgrade rehearsal with legacy-record preservation and RLS assertions
- zero known production dependency vulnerabilities
- Next.js production build
- 77 Playwright desktop/Pixel-size journeys, with five intentionally skipped duplicate phone-project cases
- public roster privacy, coordinator session revocation, role boundaries, keyboard/focus, long names, error recovery, and axe checks
- isolated preview artifact build and route-isolation verification

Command output from July 28 is the evidence for these checks; do not substitute older documentation claims for a fresh release run.

## Remaining rollout gates

1. **Physical authentication:** verify PIN setup/sign-in/recovery plus optional Face ID/fingerprint on real iPhone and Android devices before broad invitations.
2. **Real texting:** complete Twilio toll-free approval and verify consent, delivery, failure, retry, signed webhook replay, HELP, and STOP with real phones before enabling texts.
3. **Reminder operations:** configure an authenticated scheduler at the required cadence and verify monitoring/alerts before enabling reminders.
4. **People and training:** enroll Anthony plus a backup administrator and train the first group/unit leaders.
5. **Pilot week:** complete one real Monday–Sunday cycle without a serious privacy, security, scheduling, or delivery defect.
6. **Legacy retirement:** after the controlled rollout, close legacy public writes while preserving history privately.

The required database command order is `npm run migrate:legacy` followed by `npm run migrate:partner`. Against an existing Prime Time database, the first command records and secures the existing base without replacing legacy rows.

## Controlled rollout sequence

1. Anthony signs in with his existing PIN/passkey, chooses a username if prompted, and verifies Schedule plus manual logout on his iPhone.
2. Enroll a backup administrator and the first leaders.
3. Create invitations individually through the protected app.
4. Keep texting off until carrier and real-device checks pass.
5. Expand group by group and complete the real pilot week.
6. Retire the legacy fallback only after the rollout is stable.

## Rollback

If a serious issue occurs, stop new invitations, publications, reminders, and affected legacy writes; preserve audit evidence; and deploy the last security-compatible build in read-only maintenance mode. Never roll back to a build with broader database exposure. Restore data only from a verified backup when data was actually damaged.

## External systems

- Private source backup: `lovelaceaml-hub/preaching`
- Vercel project: `lv-preaching`
- Supabase project: `lv-preaching`
- Twilio: Anthony-owned account; provider secrets are not stored in this repository
