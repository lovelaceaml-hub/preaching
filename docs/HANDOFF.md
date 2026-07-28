# Preaching App — Remediation and Release Handoff

Last updated: July 28, 2026

## Release decisions

- **Partner Scheduling:** approved for the controlled production rollout at https://lv-preaching.vercel.app. The main address and installed app enter `/partner`; signed-out people are sent to `/partner/access`.
- **Legacy Prime Time:** preserved temporarily at `/prime-time`. Its privacy/session remediation is included, and its historical records were preserved through migration.
- **Production database:** current through Partner schema version `1013`, with 1 legacy and 14 Partner ledger entries. A private pre-release snapshot has matching legacy row counts.
- **Fictional preview:** remains safe for sample-only exploration at https://lv-preaching-partner-preview.vercel.app.

No real invitation or message was created during release. Texting and reminder delivery remain disabled until their separate operational gates pass.

## July 28 management and sign-in repair

- Every manageable age group, group, unit, member, group leader, and unit leader has a text-labeled **Edit** action.
- Member profiles carry a separately stored controlled title. Existing gaps show **Title needed**; new invitations require a title and transfer it into the activated profile.
- Invitation creation can add and automatically select a new group/unit without discarding entered fields.
- Archive previews active-member, leader, and invitation blockers inside its dialog, archives empty descendants transactionally, and exposes ordered restore actions.
- Full name plus personal six-digit PIN is primary sign-in. Existing passkeys remain available and members can add Face ID/fingerprint after PIN access is working.
- PINs use built-in scrypt, per-user salts, a Vercel-managed pepper, generic failures, audit outcome codes, and IP/name rate limits. Recovery revokes old sessions and passkeys.

## July 28 Partner design integration

The supplied mobile redesign now informs the real `/partner` interface without replacing the secure Partner product model. The branch adds a coherent warm/slate/terracotta visual system, Instrument Sans, explicit half-hour availability controls, truthful readiness and confirmation states, typed mutation feedback, a four-day publication review, and a recorded-reason rejection dialog.

The design review deliberately did not add the prototype’s public named board, anonymous self-join, shared-passcode dispatch, “Live” claim, Counter, Casting Lots, or nonfunctional Spanish control.

Leaders can create an invitation without an email address and use the phone’s share menu or copy the private link into a trusted one-to-one message. Replacing a link requires confirmation and warns when it will cancel setup already in progress. The release did not send a message or create a real invitation.

Fresh July 28 evidence: ESLint, TypeScript, 49 Vitest tests, the Next.js production build, 66 Playwright journeys, real-page axe scans, 320px reflow, 200% text, both migration inventories, isolated preview verification, and the production dependency audit all passed. Two browser cases were intentionally skipped because they duplicate a passkey/reflow check already run in the other project.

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

## Verification

The final release checks for this branch passed:

- ESLint and TypeScript
- 49 Vitest unit/service/integration tests, including invitation/PIN activation, PostgreSQL credential storage, title ordering, archive blockers, protected roles, stale confirmation, and Los Angeles week boundaries
- 1 legacy plus 14 Partner migration inventory
- actually empty bootstrap and exact production-boundary upgrade rehearsal with legacy-record preservation and RLS assertions
- zero known production dependency vulnerabilities
- Next.js production build
- 66 Playwright desktop/Pixel-size journeys, with two intentionally skipped duplicate phone-project cases
- public roster privacy, coordinator session revocation, role boundaries, keyboard/focus, long names, error recovery, and axe checks
- isolated preview artifact build and route-isolation verification

Command output from July 28 is the evidence for these checks; do not substitute older documentation claims for a fresh release run.

## Remaining rollout gates

1. **Physical authentication:** verify PIN setup/sign-in/recovery plus optional Face ID/fingerprint on real iPhone and Android devices before broad invitations.
2. **Real texting:** complete Twilio toll-free approval and verify consent, delivery, failure, retry, signed webhook replay, HELP, and STOP with real phones before enabling texts.
3. **Reminder operations:** configure an authenticated scheduler at the required cadence and verify monitoring/alerts before enabling reminders.
4. **People and training:** enroll Anthony plus a backup administrator and train the first group/unit leaders.
5. **Pilot week:** complete one real Monday–Thursday cycle without a serious privacy, security, scheduling, or delivery defect.
6. **Legacy retirement:** after the controlled rollout, close legacy public writes while preserving history privately.

The required database command order is `npm run migrate:legacy` followed by `npm run migrate:partner`. Against an existing Prime Time database, the first command records and secures the existing base without replacing legacy rows.

## Controlled rollout sequence

1. Anthony signs in once with his existing passkey and creates his personal six-digit PIN under **Me**.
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
