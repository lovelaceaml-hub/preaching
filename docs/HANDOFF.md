# Preaching App — Remediation and Release Handoff

Last updated: July 28, 2026

## Release decisions

- **Current live Prime Time app:** **do not treat the currently deployed build as the approved long-term release.** Keep production read-only during this handoff. The fixes below are on `codex/partner-scheduling-app`, not on the live `main` deployment.
- **Remediated Prime Time build:** ready for an isolated preview and controlled production release after a verified backup. It preserves the existing records and workflow while closing the confirmed privacy and coordinator-session gaps.
- **Partner Scheduling pilot:** **not yet approved for real members.** The local candidate has no known critical or high code defect after remediation, but the external gates below still determine pilot readiness.
- **Fictional preview:** remains safe for sample-only exploration at https://lv-preaching-partner-preview.vercel.app.

No database migration, production-data change, message, invitation, deployment, or root cutover was performed during this remediation.

## July 28 Partner design integration

The supplied mobile redesign now informs the real `/partner` interface without replacing the secure Partner product model. The branch adds a coherent warm/slate/terracotta visual system, Instrument Sans, explicit half-hour availability controls, truthful readiness and confirmation states, typed mutation feedback, a four-day publication review, and a recorded-reason rejection dialog.

The design review deliberately did not add the prototype’s public named board, anonymous self-join, shared-passcode dispatch, “Live” claim, Counter, Casting Lots, or nonfunctional Spanish control. Production, data, invitations, and texting remain unchanged.

Leaders can now create an invitation without an email address and use the phone’s share menu or copy the private link into a trusted one-to-one message. Replacing a link requires confirmation and warns when it will cancel passkey setup already in progress. This changes only the protected branch interface; it did not send a message or create a real invitation.

Fresh July 28 evidence: ESLint, TypeScript, 41 Vitest tests, the Next.js production build, 50 Playwright journeys, real-page axe scans, 320px reflow, 200% text, both migration inventories, isolated preview verification, and the production dependency audit all passed. Two browser cases were intentionally skipped because they duplicate a passkey/reflow check already run in the other project.

## Confirmed defects corrected on the branch

### Critical/high

- Public signup responses no longer return member names or groups. Ordinary callers receive occupancy only; full rosters require a coordinator session.
- Legacy coordinator access now uses a random, expiring, revocable `__Host-` cookie. The passcode is used only to establish the session and is no longer replayed from browser storage.
- Owner tokens moved from URLs to a private request header, avoiding token leakage through history, logs, and referrers.
- Legacy signup writes are owner-scoped and transactional. Same-name members no longer overwrite one another, and multi-slot writes cannot partially commit.
- Partner invitations no longer activate a person, placement, or leadership appointment before passkey enrollment completes. An interrupted invite can safely resume enrollment.
- Protected Partner members cannot be deactivated while holding an active canonical leadership role. Last-administrator removal is serialized.
- Global role changes and phone-number replacement require recent passkey authentication.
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

## Verification

The final release checks for this branch passed:

- ESLint and TypeScript
- 41 Vitest unit/service/integration tests, including invitation activation, protected roles, stale confirmation, and Los Angeles week boundaries
- 1 legacy plus 13 Partner migration inventory
- actually empty bootstrap and exact production-boundary upgrade rehearsal with legacy-record preservation and RLS assertions
- zero known production dependency vulnerabilities
- Next.js production build
- 50 Playwright desktop/Pixel-size journeys, with two intentionally skipped duplicate phone-project cases
- public roster privacy, coordinator session revocation, role boundaries, keyboard/focus, long names, error recovery, and axe checks
- isolated preview artifact build and route-isolation verification

Command output from July 28 is the evidence for these checks; do not substitute older documentation claims for a fresh release run.

## External launch gates

1. **Backup and restore:** prove a current Supabase backup can be restored before applying migrations.
2. **Isolated upgrade:** record/apply legacy base `000`, then Partner migrations `000`–`012` to a non-production copy; compare table counts and representative legacy records, and verify RLS/grants through the actual deployment identities.
3. **Real Postgres concurrency:** use two independent connections against that isolated database to race overlapping seat inserts, schedule edits versus new seats, membership moves/deactivation versus assignments, administrator bootstrap, and leadership reservation. Also execute the actual migration runners against blank and legacy-populated disposable databases.
4. **Controlled Prime Time release:** smoke-test the remediated root on a protected preview, then deploy it without opening Partner invitations.
5. **Physical passkeys:** pass enrollment, sign-in, recent-authentication, interrupted invitation resume, and recovery on real iPhone and Android devices.
6. **Real texting:** complete Twilio toll-free approval and verify consent, delivery, failure, retry, signed webhook replay, HELP, and STOP behavior with real phones.
7. **Reminder operations:** configure an authenticated scheduler at the required cadence and verify monitoring/alerts.
8. **People and training:** enroll Anthony plus a backup administrator and train the first group/unit leaders.
9. **Pilot week:** complete one real Monday–Thursday cycle without a serious privacy, security, scheduling, or delivery defect.
10. **Cutover:** only after the pilot gate, make Partner Scheduling primary and close legacy public writes while preserving history privately.

The required database command order is `npm run migrate:legacy` followed by `npm run migrate:partner`. Against an existing Prime Time database, the first command records and secures the existing base without replacing legacy rows.

## Safe release sequence

1. Follow [SETUP-GUIDE.md](SETUP-GUIDE.md) against an isolated database.
2. Review the upgrade diff and record before/after counts.
3. Verify the remediated Prime Time preview on phone and desktop.
4. Release only the Prime Time remediation.
5. Complete physical passkey and real SMS gates.
6. Open Partner Scheduling to a small leader/admin cohort.
7. Expand group by group and complete the real pilot week.

## Rollback

If a serious issue occurs, stop new invitations, publications, reminders, and affected legacy writes; preserve audit evidence; and deploy the last security-compatible build in read-only maintenance mode. Never roll back to a build with broader database exposure. Restore data only from a verified backup when data was actually damaged.

## External systems

- Private source backup: `lovelaceaml-hub/preaching`
- Vercel project: `lv-preaching`
- Supabase project: `lv-preaching`
- Twilio: Anthony-owned account; provider secrets are not stored in this repository
