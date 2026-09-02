# LV Zion Worship operations runbook

Last reviewed: September 1, 2026

## What this runbook covers

This is the plain-language operator guide for the temporary Worship Duty data
authority and its planned transition into the shared LV Zion app. It is based
on the static [Firebase data inventory](</Users/anthony/Projects/preaching/docs/FIREBASE-DATA-INVENTORY.md>)
with SHA-256
`4fa17c519a3243cec69336c2cff5785d39c0fbbd6776516423e6d45a56b9f89c` and the
frozen [Worship Firebase sync contract](</Users/anthony/Projects/preaching/docs/WORSHIP-FIREBASE-SYNC-CONTRACT.md>)
with SHA-256
`6fe1519db42989f822d5a733688cd7c0b1ae5744f8b77791900419b67be4db96`.

The inventory uses repository and configuration evidence only. It did not query
Firebase, Firestore, Vercel, a database, a browser session, or production
runtime metadata. Every count is `not measured`, every live metadata field is
`not queried`, and no private value is reproduced here.

The status vocabulary in this guide is limited to `CURRENT PRODUCTION`,
`BRANCH ONLY`, `DEFAULT OFF`, `PLANNED`, and `CLOSED`. A status records the
documented source or release boundary. It does not prove deployment,
enablement, invocation, delivery, or current runtime health.

## Read this before operating

- [Current contract](</Users/anthony/Projects/preaching/docs/CURRENT-CONTRACT.md>)
  is the short description of current shared-app behavior.
- [Firebase data inventory](</Users/anthony/Projects/preaching/docs/FIREBASE-DATA-INVENTORY.md>)
  is the 13-row authority ledger and static evidence record.
- [Worship Firebase sync contract](</Users/anthony/Projects/preaching/docs/WORSHIP-FIREBASE-SYNC-CONTRACT.md>)
  is the only wire definition for later Section 7 and Section 8 work.
- [Worship Duty playbook](</Users/anthony/Projects/worship-duty-app/docs/PLAYBOOK.md>)
  is the current Firebase operator procedure for schedule edits and manual
  correction.
- [Troubleshooting](</Users/anthony/Projects/preaching/docs/TROUBLESHOOTING.md>)
  explains the common member and operator symptoms.

Current production uses [Members & access](https://lvzion.vercel.app/partner/manage)
and [account](https://lvzion.vercel.app/partner/me). The canonical `/manage`
and repurposed `/me` routes are `BRANCH ONLY` and are not live until a later
release. Their legacy redirect behavior exists on this branch only, not in
current production. This runbook does not change those routes.

## Current and future behavior

### Current production

The Firebase Worship Duty app at
[lv-zion-duties.web.app](https://lv-zion-duties.web.app) remains the materialized
schedule authority during the transition. Google Sheet synchronization and
Firebase-only manual corrections can therefore both be present in the Firebase
schedule. The shared LV Zion app at [lvzion.vercel.app](https://lvzion.vercel.app)
is also current production, but the planned Firebase bridge is not a current
runtime authority or cutover.

The 6B documentation package is a static branch artifact. The Section 8 sender
source is `BRANCH ONLY` and `DEFAULT OFF`. The Section 7 receiver, the Vercel
source-owned projection, Vercel Worship authoring, and final cutover are
`PLANNED`. No statement in this guide proves that any of those future pieces
are deployed, enabled, invoked, or delivering data.

Preaching is `CLOSED` in the current-facing product and appears as `Coming
soon` where a module card is shown. Do not open, enable, or troubleshoot a
Preaching path as part of Worship operations.

### Future transition boundary

The planned bridge has one direction:

```text
Google Sheet -> Firebase schedule materialization -> planned signed bridge -> planned Vercel projection
```

Vercel must not write the Firebase schedule during the transition. The bridge
does not read or write the Google Sheet directly. It also does not carry member
rosters, settings, requests, tokens, song collections, reminder markers,
telemetry, credentials, or secrets.

The bridge is not a second editing screen. It sends only the reviewed schedule
projection, with service and assignment fields allowed by the frozen contract.
The sender authenticates the exact raw request bytes with a managed HMAC key.
The receiver accepts one event or a bounded multipart full snapshot, validates
the sequence and hashes, stages a complete snapshot before adoption, and keeps
the last-good projection when input fails. These are future implementation
rules, not current production proof.

## The 13 Firebase resources

Each resource appears once in the inventory. The `Bridge treatment` column
describes the future bridge boundary, not a live query result.

| Resource | Status | Classification | Authority owner | Bridge treatment | Cutover treatment | Rollback treatment | Count | Live metadata |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `schedule` | `CURRENT PRODUCTION` | `synchronized` | Firebase Firestore during transition | Schedule fields only, one way to Vercel | Freeze Firebase writers, then send one final projection after parity review | Retain Firebase schedule evidence and last-good Vercel projection | `not measured` | `not queried` |
| `app/members` | `CURRENT PRODUCTION` | `legacy-only` | Firebase legacy roster | No automatic account or grant mapping | Keep in Firebase and use only for explicit reconciliation | Preserve the Firebase roster as rollback evidence | `not measured` | `not queried` |
| `app/settings` | `CURRENT PRODUCTION` | `intentionally retained` | Firebase legacy configuration | `CLOSED` for settings and authentication material | Do not transfer settings or credentials | Preserve privately or retire only under a separate security decision | `not measured` | `not queried` |
| `app/departments` | `CURRENT PRODUCTION` | `legacy-only` | Firebase Worship Duty legacy `app/*` store and rules boundary | No department payload; manual same-department review | Keep in Firebase until explicit Vercel mapping is reviewed | Preserve Firebase department evidence and reject conflicting mapping | `not measured` | `not queried` |
| `app/nameMap` | `CURRENT PRODUCTION` | `legacy-only` | Firebase legacy name normalization | Mapping candidates only, never automatic account merge | Keep in Firebase while mappings are reconciled | Preserve the Firebase map and prior identity decisions | `not measured` | `not queried` |
| `app/songSettings` | `CURRENT PRODUCTION` | `excluded secret or credential data` | Firebase Worship Duty legacy song-planner settings store and rules boundary | `CLOSED` | Never transfer; retain Firebase security boundary | Preserve or retire only under a separate security decision | `not measured` | `not queried` |
| `app/presiders` | `CURRENT PRODUCTION` | `intentionally retained` | Firebase Worship Duty legacy song-planner presider store and rules boundary | No schedule bridge payload | Keep in Firebase and exclude from schedule cutover | Retain Firebase presider evidence until a song-specific decision | `not measured` | `not queried` |
| `tokens` | `CLOSED` | `excluded secret or credential data` | Firebase legacy notification path | `CLOSED` | Never transfer token material or associations | Preserve privately or retire only under a separate security decision | `not measured` | `not queried` |
| `requests` | `CURRENT PRODUCTION` | `legacy-only` | Firebase Worship Duty legacy request store and Cloud Functions request-trigger boundary | No schedule bridge payload | Leave request history in Firebase; no schedule cutover applies | Preserve Firebase request history and do not silently replace it | `not measured` | `not queried` |
| `songStats` | `CURRENT PRODUCTION` | `synchronized` | Existing Firebase and Vercel song pipeline | No new Section 7 or Section 8 collection bridge | Stop only the Firebase song-ingest side after Vercel parity | Preserve Firebase evidence and Vercel delivery for rollback | `not measured` | `not queried` |
| `setlists` | `CURRENT PRODUCTION` | `synchronized` | Existing Firebase and Vercel song pipeline | No new Section 7 or Section 8 collection bridge | Stop only the Firebase song-ingest side after Vercel parity | Preserve Firebase evidence and Vercel delivery for rollback | `not measured` | `not queried` |
| `sent` | `CLOSED` | `intentionally retained` | Firebase Cloud Functions | `CLOSED` | Keep reminder markers out of schedule cutover | Preserve or retire only under a separate operational decision | `not measured` | `not queried` |
| `pulse` | `CURRENT PRODUCTION` | `legacy-only` | Firebase Worship Duty legacy telemetry store and `pulse/*` rules boundary | No bridge payload | Leave telemetry in Firebase; no Vercel equivalent is created | Preserve Firebase telemetry evidence unless a later decision changes the boundary | `not measured` | `not queried` |

The table gives the operator the boundary at a glance. The inventory has the
source paths and detailed relationships for every row. Do not infer a count,
last-write time, freshness value, deployed function, or enabled flag from this
table. An authority owner names the current legacy store or function boundary;
it does not prove a producer or consumer. Those relationships can remain
`unknown` from bounded static evidence and are recorded separately in the
inventory.

## Authority and correction rules

### Schedule fields

Firebase owns the materialized schedule while the transition is incomplete.
The current Google Sheet parser uses date and service identity to find an
existing document. It does not patch those identity fields. A changed identity
targets a different document and does not rename the old document.

For an existing service, the Sheet is the default source for fields and duties
it explicitly represents:

| Input | Current result |
| --- | --- |
| Non-empty `Time` | Updates Firebase `time` |
| Blank `Time` | Preserves the existing Firebase `time` |
| Non-empty `Worship` | Updates Firebase `worship` |
| Blank `Worship` | Preserves the existing Firebase `worship` |
| Non-empty `Choir Song` | Updates Firebase `choirSong` |
| Blank `Choir Song` | Preserves the existing Firebase `choirSong` |
| Duty row with a member value | Updates that represented duty |
| Duty row with a blank member cell | Explicitly clears that represented duty |
| Duty omitted from the Sheet | Preserves that Firebase duty |
| Sheet parses to zero services | Leaves Firebase unchanged |

This is field-level precedence, not a blanket Sheet replacement and not a
blanket Firebase override. A manual correction may remain in a field the Sheet
does not represent. A non-empty Sheet value for a represented field or duty
takes precedence on the next sync.

The special `Choir Song` row carries a song title in the member cell. It is not
a roster member and does not create an assignment. A blank optional field on a
new service is represented as blank. The Sheet does not directly write to
Vercel.

### Roster and name mapping

`app/members` is a legacy display roster. `app/nameMap` canonicalizes known
variants before assignment merge and supports the legacy song and calendar
paths. Neither resource is an account directory.

An unknown or disputed identity is a manual-review item. It must not create a
Vercel account, grant, department link, or cross-department mapping. A future
reconciliation queue must use an explicit, scoped, audited mapping before a
complete snapshot can be adopted. Historical actors, recipients, audit events,
and prior decisions remain attached to the record that created them.

### Manual correction sequence

Use this sequence for a correction that belongs in Firebase:

1. Confirm whether the Sheet explicitly represents the field or duty. If it
   does, correct the Sheet value or use the documented Sheet row behavior.
2. If the Sheet does not represent the field or duty, use the Firebase Manage
   procedure in the [Worship Duty playbook](</Users/anthony/Projects/worship-duty-app/docs/PLAYBOOK.md>).
   This covers app-only assignments, one-off services, and other legacy fields
   outside the published Sheet projection.
3. Recheck the service in the Firebase app and preserve only a privacy-safe
   result such as status, count, or hash. Do not paste a document, name, token,
   credential, or secret into a ticket, log, screenshot, or handoff.
4. If the next Sheet sync changes the value, treat that as field-level
   precedence. Do not add a hidden Firebase override.

An unknown duty may be skipped with a warning by the parser. Resolve the duty
or identity explicitly before treating the schedule as ready for future
reconciliation.

## Future bridge safety and rollback

The planned Section 7 receiver and Section 8 sender must use the frozen sync
contract. Its key operational rules are:

- The request has a signed timestamp, managed key identifier, exact raw-body
  HMAC signature, and exact UTF-8 body length.
- A full snapshot is staged by ordered part index and hash. It is not live until
  every part, manifest field, service ID, mapping check, and full hash passes.
- An exact repeat is acknowledged safely. A changed part, conflicting manifest,
  stale sequence, sequence reuse, expired stage, or later part after cleanup is
  rejected without replacing the last-good schedule.
- A complete snapshot with unresolved mappings is recorded for manual review and
  is not adopted. Unknown identities never create accounts or grants.
- Adoption replaces the source-owned projection atomically, removes services
  absent from a complete snapshot, supports an empty complete snapshot, and
  updates the last-adopted sequence in the same transaction.
- Logs, receipts, status DTOs, and audit records contain IDs, counts, hashes,
  key IDs, statuses, and timing only. They do not contain member names, raw
  bodies, credentials, tokens, signatures, or secrets.

The rollback posture is simple: retain Firebase schedule evidence until the
future parity and cutover gates pass. A failed, partial, stale, oversized,
malformed, unauthorized, or conflicting input leaves the last-good Vercel
projection unchanged. A transaction failure rolls back staging and adoption
together. Rollback never rewrites historical actors, recipients, decisions,
or audit evidence.

No bridge disablement, Firebase writer freeze, migration, production
deployment, feature enablement, redirect, or authority cutover is part of this
documentation task. A later authorized release operator must follow the named
Section 9B and Section 10 gates in the [active plan](</Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md>).

## Operator sequence

Use this sequence for ordinary schedule work:

1. Read the [current contract](</Users/anthony/Projects/preaching/docs/CURRENT-CONTRACT.md>)
   and identify whether the request concerns the current Firebase schedule,
   the current shared app, or a future planned bridge.
2. For a normal schedule update, edit the approved Google Sheet and let the
   documented Firebase sync path process the represented fields. Do not delete
   a row to clear a duty. Blank the member cell when an explicit clear is
   intended.
3. For a Firebase-only correction, use the Manage procedure in the
   [Worship Duty playbook](</Users/anthony/Projects/worship-duty-app/docs/PLAYBOOK.md>)
   and confirm that the Sheet does not own that field or duty.
4. Review the resulting schedule in the Firebase app. Record only aggregate or
   status evidence. Keep names and private values out of operations records.
5. If the issue concerns the shared app, use its authenticated current route
   and the [troubleshooting guide](</Users/anthony/Projects/preaching/docs/TROUBLESHOOTING.md>).
   Do not treat a difference between current systems as proof that the future
   bridge is running.
6. If the request mentions a bridge, migration, sender, receiver, freeze,
   cutover, or parity, stop ordinary edits and hand it to the named future
   section owner. Do not improvise a Firebase deploy or a Vercel write.

## Troubleshooting quick map

### The Sheet change did not appear

Confirm the row has the expected date, service, duty, and member fields. A
non-empty `Time`, `Worship`, or `Choir Song` value updates its field. A blank
optional value preserves the Firebase value. A blank member cell clears that
represented duty. A deleted row leaves the duty unchanged because an omitted
duty is outside the Sheet's authority.

### A manual fix was overwritten

The Sheet is the default source for a field or duty it explicitly represents.
Correct the Sheet row when that is the intended source. Keep Firebase-only
corrections in fields the Sheet does not represent. Do not create an unrecorded
override.

### A name or duty is unknown

Treat it as a manual mapping or parser warning. Do not create an account, grant,
or department link to make the warning disappear. Record only the fact that a
mapping is unresolved and send the item through the later audited process.

### Firebase and the shared app do not match

The Section 7 receiver and Section 8 sender are `PLANNED`, and the sender source
is `BRANCH ONLY` plus `DEFAULT OFF`. Current differences do not prove delivery
failure or a cutover. Do not force parity by editing unrelated data. Preserve
the Firebase schedule and escalate through the active plan.

### Someone asks for counts or freshness

This static package does not query live metadata. Report `not measured` for
counts and `not queried` for live metadata. Do not add names, raw documents,
credentials, tokens, secrets, or private values to satisfy a reporting request.

### Someone asks to enable or roll back the bridge

Do not change a flag, freeze a writer, deploy a function, run a migration, or
redirect a route from this runbook. Those are `PLANNED` release operations and
require the written backup, review, parity, reconciliation, and rollback gates
in the active plan.

## Privacy boundary

The inventory and this runbook intentionally contain only schema names,
classifications, statuses, paths, hashes, and operational rules. They exclude
document contents, member names, email addresses, credentials, authentication
material, push tokens, signatures, raw request bodies, private notes, and
secret values.

The future bridge may carry schedule member labels inside the authenticated
request body because the schedule projection requires them. It must not copy
those labels into logs, status records, audit payloads, receipts, screenshots,
or review artifacts. If a support or review request includes a raw value, stop
and replace it with a privacy-safe identifier, count, hash, status, or timing
summary.

## Freeze coverage

This section is not part of the Firebase bridge above. It records a Postgres
migration rule for the LV Zion App account services, placed here at the
current work order's direction because this is the shared operations runbook.

Migration `045_account_transfers.sql` attaches an enabled trigger named
`trg_partner_transfer_source_freeze` to every base table in schema `public`,
except the three dedicated account transfer tables, which carry their own
guards. That attachment runs once, at 045 apply time, against whatever tables
exist then. Any later migration that creates a new table in schema `public`
must attach `trg_partner_transfer_source_freeze` to it directly, or re-run the
045 sweep, or writes to that table would silently bypass the source freeze
that `partner_profiles.transfer_in_progress` is meant to enforce. The coverage
test at
[account-transfer-freeze-coverage.integration.test.ts](</Users/anthony/Projects/preaching/src/lib/partner/account-transfer-freeze-coverage.integration.test.ts>)
enforces this rule: it fails if any covered table loses the trigger, and it
proves the gap is real by creating a throwaway table after the full migration
set and confirming the trigger is absent on it.

## Evidence paths

The static evidence for this runbook is kept in these local files:

- [Firebase data inventory](</Users/anthony/Projects/preaching/docs/FIREBASE-DATA-INVENTORY.md>)
- [Worship Firebase sync contract](</Users/anthony/Projects/preaching/docs/WORSHIP-FIREBASE-SYNC-CONTRACT.md>)
- [Worship Duty handoff](</Users/anthony/Projects/worship-duty-app/docs/HANDOFF.md>)
- [Worship Duty playbook](</Users/anthony/Projects/worship-duty-app/docs/PLAYBOOK.md>)
- [Worship Duty function exports](</Users/anthony/Projects/worship-duty-app/functions/index.js>)
- [Sheet parser and merge rules](</Users/anthony/Projects/worship-duty-app/functions/sheet-lib.js>)
- [Public schedule projection](</Users/anthony/Projects/worship-duty-app/functions/public-schedule.js>)
- [ICS library](</Users/anthony/Projects/worship-duty-app/functions/ics-lib.js>)
- [Firebase hosting configuration](</Users/anthony/Projects/worship-duty-app/firebase.json>)
- [Firestore rules](</Users/anthony/Projects/worship-duty-app/firestore.rules>)

This runbook is documentation only. It does not authorize a live query,
Firebase write, Google Sheet write, migration, deployment, bridge enablement,
redirect, cutover, or access to private data.
