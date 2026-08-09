# Study Rooms — Migration, Release, and Rollback Runbook

Last updated: August 9, 2026

> **Current-release note — August 9, 2026:** The live LV Zion
> [Study Rooms board](https://lvzion.vercel.app/rooms) is public, redacted, and
> read-only. Protected `/api/rooms/*` calls enforce a server-derived Rooms grant;
> the current page has no booking or management controls. [lvrooms.web.app](https://lvrooms.web.app)
> remains the separate booking scheduler. Use [CURRENT-CONTRACT.md](CURRENT-CONTRACT.md)
> for the compact live contract.

## Current boundary

**Dual-live owner decision, August 1, 2026.** `STUDY_ROOMS_ENABLED=true` serves
the LV Zion public board and public lobby, while `lvrooms.web.app` remains the
established Firebase scheduler and booking surface. The current LV Zion page is
read-only; protected Rooms APIs retain the server-side permission boundary. The
systems use separate databases and do not synchronize; never represent
availability from one as availability in the other.

Never commit an export, backup, database URL, encryption key, member name, or
other real church data. Store exports and encrypted backups outside the
repository with restricted local permissions.

### August 1, 2026 preparation record

The Firebase rollback snapshot was freshly encrypted and copied to the private
backup location; 129 of 129 documents restored into isolated rehearsal
collections and were then removed. The LV Zion production database received a
fresh encrypted 471-table/5,819-row backup, followed by a matching 206
non-empty-table restore rehearsal. A targeted repeat then recreated all six
Rooms tables from that encrypted backup: five empty tables at 0/0 and
`rooms_resource_units` at 12/12. The temporary schema was removed after each
comparison.
Migration `026` was applied with `STUDY_ROOMS_ENABLED` still off: 12 resource
units, six Rooms tables, RLS, zero browser grants, and 12 exclusion constraints
are present; zero Rooms reservations or allocations exist. Two identical
Firebase import dry runs found 18 eligible upcoming bookings: 4 uniquely linked
to active profiles, 14 unmatched, 0 ambiguous, and 0 database writes.

This preparation was completed before LV Zion was enabled. It did not retire
the Firebase scheduler.

The production database credential used during this preparation was rotated
through Supabase on August 1. The Vercel server-only `DATABASE_URL` and the
Keychain backup connection were updated, the replacement connection was
verified, and production deployment `dpl_3CL1uMqRbqstF8u4LZQeTHoYaAZJ` reached
Ready. Do not reuse the previous credential.

## Deferred future booking-workspace procedure

The numbered procedures below are retained for a future owner-approved booking
surface. They are not a request to expose booking controls on the current public
board or to retire the Firebase scheduler.

### 1. Prepare an isolated rehearsal

1. Create an isolated Supabase preview database that does not share production
   rows or secrets.
2. Apply the checked migrations through `026_study_rooms.sql` over its session
   pooler on port `5432`.
3. Set a preview-only `ROOMS_ENCRYPTION_KEY_V1` to an independent base64 32-byte
   key. Set `STUDY_ROOMS_ENABLED=true` only in that isolated preview.
4. Run the automated gates:

```bash
npm run lint
npx next typegen
npx tsc --noEmit --incremental false
npm test
npm run migrate:partner:rehearse
npm run backup:rehearse-restore -- --self-test
npm run build
npm run design:rooms:verify
npm run test:e2e:rooms
```

5. Complete phone and desktop journeys for booking, My reservations,
   coordinator management, the LV Zion launcher return, and offline/reconnect.
   Check `/rooms/tv` at 1280 × 720 and 1920 × 1080. Complete keyboard, 200%
   zoom, enlarged-text, and WCAG 2.2 AA checks.

### 2. Back up both systems

1. Export Firestore with the existing private Firebase project procedure. Keep
   the Functions source, database, previous Hosting release, and private
   repository intact.
2. Create a fresh encrypted LV Zion/Supabase backup using the church-data
   backup project. Verify the envelope includes all six Rooms tables:
   `rooms_resource_units`, `rooms_coordinator_appointments`,
   `rooms_reservations`, `rooms_reservation_allocations`,
   `rooms_private_notes`, and `rooms_audit_events`.
3. Download the encrypted envelope outside both repositories and run a real
   restore rehearsal with the same production backup key:

```bash
npm run backup:rehearse-restore -- /secure/outside-repo/lv-zion-backup.json.enc
```

4. Record the Firestore export count, eligible active/upcoming count, Supabase
   pre-import count, restored count, and all zero-mismatch results. Stop if the
   backup cannot be restored.

### 3. Rehearse and run the importer

The importer accepts a local JSON export and compares it with the target
database. Dry-run is the default. It considers approved and pending rows whose
exact ending is still in the future. Cancelled and historical rows remain in
Firebase.

```bash
DATABASE_URL='session-pooler-url' npm run rooms:import:firebase -- \
  --input /secure/outside-repo/study-rooms-export.json \
  --as-of 2026-07-31T12:00:00-07:00
```

Review input, eligible, confirmed, pending, linked, unmatched, ambiguous,
would-insert, and unchanged counts. A member is linked only when the normalized
name uniquely matches one active LV Zion profile. Unmatched or ambiguous rows
stay unclaimed for coordinator management. Never edit the export to force a
match.

Repeat the same dry run and confirm identical counts. Resolve every duplicate,
changed source record, unsupported unit, or conflict at its source; the
importer intentionally stops instead of guessing. After backups and count
review, run the same command once with `--apply`. Re-run without `--apply` and
confirm every imported row is now unchanged. Compare Firestore eligible totals
with imported plus unchanged totals before continuing.

### 4. First-use release gates

### August 1, 2026 dual-live activation record

1. A final encrypted Firebase 129-document snapshot was taken and preserved
   before import; the existing Firebase booking system was subsequently
   restored for continued use.
2. The importer dry-run reported 18 eligible active future reservations, then
   applied 18 rows and a final dry-run reported 18 unchanged rows: 4 matched a
   single active LV Zion account and 14 remained intentionally unclaimed for
   Room Coordinator management. Production shows 18 reservations, 18 active
   allocations, and 18 immutable import audits.
3. `STUDY_ROOMS_ENABLED=true` was deployed to LV Zion. `/rooms` is the public
   redacted read-only board, while `/rooms/tv` and its privacy-filtered endpoint
   are public. Authenticated Rooms APIs remain grant-protected.
4. `lvrooms.web.app` was restored as the existing Firebase scheduler. By
   owner decision it remains active alongside LV Zion; bookings do not
   synchronize between the two systems.
5. Automated implementation, privacy, migration-idempotency, and independent
   review checks passed. The release owner explicitly waived the 5–8
   representative-member no-instructions test because of time constraints.

Firebase Functions, Firestore data, the previous Hosting release, and the
private repository remain preserved. No Firebase resource was deleted.

The owner did not authorize a one-system cutover: the current LV Zion page does
not accept bookings. The Firebase scheduler therefore remains the booking
surface until a future owner-approved release changes that boundary.

### Historical first-use gates (not current release claims)

1. Test with 5–8 representative members without instructions. Record whether
   each person can choose a day/resource/start/end/purpose, confirm, find My
   reservations, and return to the launcher. Correct accepted usability
   findings before release.
2. Have a fresh independent reviewer check requirements, authorization,
   concurrency, regression, public-TV privacy, migration idempotency, audit
   immutability, cancellation, End early, and usability.
3. Confirm the public TV response contains only Study Room allocations,
   abbreviated display names and purposes, service bands, and safe timing data.
4. Set `ROOMS_ENCRYPTION_KEY_V1` in production. Apply migration `026`, repeat
   the real backup/restore check, and import only after the live booking window
   is paused.
5. Set `STUDY_ROOMS_ENABLED=true`, deploy the reviewed commit, and verify the
   home card, `/rooms`, `/rooms/tv`, authentication, and monitoring. Keep the
   release owner present until final source/import count comparison passes.

### Deferred one-system Firebase cutover

Only after LV Zion accepts bookings successfully, replace the old Firebase
Hosting page with a compatibility page that makes no Firebase booking writes:

- ordinary visits go to `https://lvzion.vercel.app/rooms`;
- visits with `?tv=1` go to `https://lvzion.vercel.app/rooms/tv`;
- the transition page has no old reservation form or management controls.

Verify both paths on the live `lvrooms.web.app` address and confirm there is no
interval in which two systems accept reservations. Preserve the prior Hosting
release so it can be restored.

### Rollback

1. Set `STUDY_ROOMS_ENABLED=false` and redeploy LV Zion. This hides every Rooms
   page and API without deleting imported reservations or audits.
2. Restore the previous Firebase Hosting release so the standalone scheduler
   accepts bookings again. Announce which single system is authoritative.
3. Preserve Supabase migration `026` and every imported, private-note, and audit
   row. Do not reverse the migration or delete data during incident response.
4. Compare bookings made after cutover before deciding any manual reconciliation.
5. Keep Firebase Functions, Firestore, Hosting history, and the private
   repository indefinitely until a separate owner-approved retirement review.

No Firebase deletion or permanent retirement is authorized by this runbook.
