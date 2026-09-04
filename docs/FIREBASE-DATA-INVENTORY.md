# Firebase data inventory

Section 6B, LV Zion App

## Purpose and evidence posture

This is a privacy-safe, static repository inventory of the temporary Firebase
Worship Duty authority. It records resource names, schema keys, aggregate
status, authority, producers, consumers, boundaries, and later ownership. It
does not contain document contents, member names, credentials, tokens, secret
values, or raw exports.

The inventory was prepared from the repository evidence listed in [Evidence
sources](#evidence-sources). No Firebase console, Firestore query, database
query, browser session, deployment, or production operation was used.

For every row:

- Count: `not measured`
- Live metadata: `not queried`
- Freshness and runtime state: `not measured` and `not queried`

The status vocabulary is limited to `CURRENT PRODUCTION`, `BRANCH ONLY`,
`DEFAULT OFF`, `PLANNED`, and `CLOSED`. The classification vocabulary is
limited to `synchronized`, `already migrated`, `Vercel-only equivalent`,
`legacy-only`, `excluded secret or credential data`, and `intentionally
retained`. A status is a documented repository state, not a live measurement.

Preaching functionality is excluded. This inventory does not open, map, or
describe Preaching resources. Its current-facing state remains `CLOSED`, shown
as `Coming soon`, under the active plan.

## Inventory summary

| Firebase resource | Status | Classification | Count | Live metadata |
| --- | --- | --- | --- | --- |
| `schedule` | `CURRENT PRODUCTION` | `synchronized` | `not measured` | `not queried` |
| `app/members` | `CURRENT PRODUCTION` | `legacy-only` | `not measured` | `not queried` |
| `app/settings` | `CURRENT PRODUCTION` | `intentionally retained` | `not measured` | `not queried` |
| `app/departments` | `CURRENT PRODUCTION` | `legacy-only` | `not measured` | `not queried` |
| `app/nameMap` | `CURRENT PRODUCTION` | `legacy-only` | `not measured` | `not queried` |
| `app/songSettings` | `CURRENT PRODUCTION` | `excluded secret or credential data` | `not measured` | `not queried` |
| `app/presiders` | `CURRENT PRODUCTION` | `intentionally retained` | `not measured` | `not queried` |
| `tokens` | `CLOSED` | `excluded secret or credential data` | `not measured` | `not queried` |
| `requests` | `CURRENT PRODUCTION` | `legacy-only` | `not measured` | `not queried` |
| `songStats` | `CURRENT PRODUCTION` | `synchronized` | `not measured` | `not queried` |
| `setlists` | `CURRENT PRODUCTION` | `synchronized` | `not measured` | `not queried` |
| `sent` | `CLOSED` | `intentionally retained` | `not measured` | `not queried` |
| `pulse` | `CURRENT PRODUCTION` | `legacy-only` | `not measured` | `not queried` |

Each resource is classified exactly once. No resource is classified as a
`Vercel-only equivalent` because every row in scope is a Firebase resource.
No `already migrated` classification is asserted because the named evidence
does not prove a complete one-to-one migration for any of these 13 rows. The
current plan records the song rows in an existing Firebase and Vercel
dual-write pipeline. The Handoff independently observes Firebase song
resources and the Signal/shared-library path, but does not prove the Vercel
dual-write. Evidence: `/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md:L962-L969`;
`/Users/anthony/Projects/worship-duty-app/docs/HANDOFF.md:L312-L346`.

## Resource records

### 1. `schedule`

- **Status and classification:** `CURRENT PRODUCTION`; `synchronized`.
- **Schema:** One document per service. The documented identity is
  `YYYY-MM-DD_<service-label>`. Observed schedule keys are `date`, `time`,
  `service`, `worship`, `assignments`, optional `choirSong`, and optional
  `conflictOk`. The exact field set is the documented schema, not a claim
  about every live document.
- **Authority owner:** Firebase Firestore, as the materialized schedule
  authority during transition. **Relationships, current evidence:** The Google Sheet
  supplies recognized fields, while manual Firebase-only corrections and
  extra services can also exist. The client and scheduled Sheet sync produce
  schedule writes. `onScheduleWrite` consumes schedule updates for new-duty
  alerts, `dutyReminders` reads upcoming services, the ICS function reads a
  date window, and the public schedule function reads a bounded future window.
  Evidence: `/Users/anthony/Projects/worship-duty-app/docs/HANDOFF.md:L35-L39,L71-L87,L286-L295`;
  `/Users/anthony/Projects/worship-duty-app/functions/index.js:L106-L139,L145-L175,L245-L279,L325-L345`.
- **Current reads and writes:** `onScheduleWrite` reads before and after
  schedule snapshots. `dutyReminders` reads schedule documents and writes
  reminder markers under `sent`. `ics` and `publicSchedule` read schedule.
  `scheduledSheetSync` reads all existing schedule documents and writes new
  documents or merge patches. Evidence:
  `/Users/anthony/Projects/worship-duty-app/functions/index.js:L106-L175,L245-L279,L325-L345`.
- **Public and redacted boundary:** Firestore schedule reads are public under
  the current rules. The public HTTP projection emits only validated date,
  time, worship, service, and non-empty assignment keys and values. It omits
  settings, member-list data, requests, tokens, and other service metadata.
  Evidence: `/Users/anthony/Projects/worship-duty-app/firestore.rules:L4-L10`;
  `/Users/anthony/Projects/worship-duty-app/functions/public-schedule.js:L15-L38`;
  `/Users/anthony/Projects/worship-duty-app/functions/index.js:L263-L279`.
- **Bridge, cutover, and rollback:** Section 7 and Section 8 now send a
  validated one-way schedule projection to Vercel. The reviewed sender
  functions were deployed to the `lv-zion-duties` Firebase project on
  2026-09-03 and run on a 15 minute schedule, and the Section 7 receiver
  accepted a full test snapshot with a 202 response the same day. Adoption
  is pending: the accepted snapshot carries unresolved member-name mappings
  that require manual reconciliation before adoption, so the live Firebase
  schedule remains authoritative and unchanged. The bridge service-field
  allowlist is locked to `date`, `time`,
  `serviceLabel` mapped from Firebase `service`, `worshipLabel` mapped from
  Firebase `worship`, `assignments`, and `choirSong`. The required source
  identity and timestamp fields are `id`, `source`, `sourceSequence`,
  `generatedAt`, and `sourceUpdatedAt`. Transport envelope fields remain only
  those required by the frozen wire contract. `conflictOk` and every other
  unlisted schedule or document metadata field are explicitly excluded.
  Vercel must not write the Firebase schedule during transition. Before
  cutover, freeze Firebase schedule writers, send one final full projection,
  and compare privacy-safe hashes and counts. Retain Firebase schedule
  evidence for rollback. Historical actors, recipients, audit events, prior
  decisions, and other evidence remain linked to the account that acted and
  are never rewritten by the bridge. Active or pending conflicts and
  unresolved identity mappings remain manual-review items. Evidence:
  `/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md:L960-L969`;
  `/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md:L940-L944`;
  `/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md:L1946,L1948,L1950-L1952`;
  `/Users/anthony/Projects/preaching/docs/WORSHIP-FIREBASE-SYNC-CONTRACT.md:L55-L75,L77-L127`;
  `/Users/anthony/Projects/preaching/docs/WORSHIP-FIREBASE-SYNC-CONTRACT.md:L143-L168`;
  `/Users/anthony/Projects/worship-duty-app/docs/HANDOFF.md:L35-L39`.
- **Sheet correction rule:** Date plus the service label identify the schedule
  document using the parser's existing `date_service-slug` identity. For an
  existing document, `time`, `worship`, and `choirSong` update only when the
  incoming Sheet value is non-empty; a blank incoming value preserves the
  Firebase value. `assignments` updates only duties represented by the Sheet,
  including an explicit blank that clears that duty; omitted duties remain
  unchanged. Date and service identity are not patched on an existing
  document. A new document is created from the parsed date and service, with
  blank optional values represented as blank. A zero-service parse leaves
  Firestore untouched. Sheet precedence is the default for these explicitly
  represented fields. No Firebase-only override is permitted without a
  separately documented field-level authority contract. Evidence:
  `/Users/anthony/Projects/worship-duty-app/functions/sheet-lib.js:L25-L34,L116-L167,L170-L212`;
  `/Users/anthony/Projects/worship-duty-app/functions/index.js:L306-L311`;
  `/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md:L940-L944`.
- **Open mapping:** Unknown duties are skipped with a warning. Unknown or
  unresolved roster identities require an explicit later mapping queue and
  must never create an account, grant, or cross-department mapping. Evidence:
  `/Users/anthony/Projects/worship-duty-app/functions/sheet-lib.js:L128-L150`;
  `/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md:L988-L996`.

### 2. `app/members`

- **Status and classification:** `CURRENT PRODUCTION`; `legacy-only`.
- **Schema:** Document `app/members` with a `list` array. No list contents are
  recorded here. Evidence:
  `/Users/anthony/Projects/worship-duty-app/docs/HANDOFF.md:L40-L47`.
- **Authority owner:** Firebase Firestore for the legacy display roster.
  **Relationships, current evidence:** Producers evidenced in the bounded sources are the
  first client seed when the database is empty followed by its initial Sheet
  sync, the in-app page-load Sheet pull, and scheduled Sheet sync. The first
  client seed and initial Sheet sync are documented at Handoff `L62-L65`; the
  page-load pull, automatic member-list additions, and related Sheet behavior
  are documented at Handoff `L76-L87`. Scheduled Sheet sync reads the
  document, adds newly parsed non-song member identifiers after name-map
  canonicalization, and writes the merged `list`. The client app consumes the
  roster for the legacy Worship experience. Other producers or consumers are
  `unknown` from the bounded evidence. Evidence:
  `/Users/anthony/Projects/worship-duty-app/functions/index.js:L317-L334,L339-L345`;
  `/Users/anthony/Projects/worship-duty-app/docs/HANDOFF.md:L62-L87`.
- **Current reads and writes:** Named function evidence shows a read in
  `scheduledSheetSync` and a conditional write in the same function. No
  other read or write is asserted from the bounded function files. Evidence:
  `/Users/anthony/Projects/worship-duty-app/functions/index.js:L331-L345`.
- **Public and redacted boundary:** Firestore `app/*` reads are currently
  public. The public schedule HTTP projection does not read or emit this
  document. This inventory does not repeat its values. Evidence:
  `/Users/anthony/Projects/worship-duty-app/firestore.rules:L11-L14`;
  `/Users/anthony/Projects/worship-duty-app/functions/public-schedule.js:L15-L19`.
- **Bridge, cutover, and rollback:** Do not automatically create or merge
  Vercel accounts from this roster. Later mapping may expose privacy-safe
  candidates only in an authenticated Administrator reconciliation queue.
  Preserve the Firebase document as read-only rollback evidence. Evidence:
  `/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md:L962-L969`.
- **Sheet correction rule and open mapping:** New non-song Sheet identifiers
  are added to the list. Choir Song values are excluded from the list.
  Unresolved mappings remain manual review items. No automatic cross-department
  or account mapping is allowed. Evidence:
  `/Users/anthony/Projects/worship-duty-app/functions/sheet-lib.js:L147-L166`;
  `/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md:L939-L943`.

### 3. `app/settings`

- **Status and classification:** `CURRENT PRODUCTION`; `intentionally
  retained`.
- **Schema:** Document `app/settings` is documented with `features`,
  `pinHash`, `sitePinHash`, and `sheetUrl`. Named functions also read
  `schedulerName`. No setting values are recorded here. Evidence:
  `/Users/anthony/Projects/worship-duty-app/docs/HANDOFF.md:L40-L43`;
  `/Users/anthony/Projects/worship-duty-app/functions/index.js:L206-L211,L291-L293`.
- **Authority owner:** Firebase Firestore for legacy app configuration.
  **Relationships, current evidence:** `onRequestCreated` reads the
  scheduler target, and `scheduledSheetSync` reads the Sheet source location.
  The legacy client and Manage surface produce settings writes, but no such
  write is asserted from the named function files. Evidence:
  `/Users/anthony/Projects/worship-duty-app/functions/index.js:L198-L223,L281-L305`;
  `/Users/anthony/Projects/worship-duty-app/docs/PLAYBOOK.md:L76-L106`.
- **Current reads and writes:** The bounded functions read `schedulerName` and
  `sheetUrl`. No bounded function writes `app/settings`. The Firestore rules
  allow the current client read and authenticated write boundary for
  `app/*`. Evidence: `/Users/anthony/Projects/worship-duty-app/functions/index.js:L206-L207,L291-L293`;
  `/Users/anthony/Projects/worship-duty-app/firestore.rules:L11-L14`.
- **Public and redacted boundary:** The rules currently make `app/*` readable,
  even though the document can contain passcode hashes and other settings.
  The public schedule projection and ICS generator do not read settings. No
  setting value or credential material is reproduced in this inventory.
  Evidence: `/Users/anthony/Projects/worship-duty-app/firestore.rules:L11-L14`;
  `/Users/anthony/Projects/worship-duty-app/functions/public-schedule.js:L15-L19`;
  `/Users/anthony/Projects/worship-duty-app/functions/index.js:L245-L260`.
- **Bridge, cutover, and rollback:** Exclude settings, passcode hashes,
  authentication material, and unrelated configuration from every future
  schedule bridge payload and log. Preserve or retire such data only under a
  separate explicit security decision. Evidence:
  `/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md:L962-L969`.
- **Sheet correction rule and open mapping:** `sheetUrl` selects the published
  CSV source for the scheduled parser. It does not authorize a Sheet write or
  a Firebase-to-Sheet path. Any future correction precedence is field-specific
  and belongs to the later authority matrix. Evidence:
  `/Users/anthony/Projects/worship-duty-app/functions/index.js:L291-L306`;
  `/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md:L962-L969`.

### 4. `app/departments`

- **Status and classification:** `CURRENT PRODUCTION`; `legacy-only`.
- **Schema:** This is an `app/*` document path identified by the rules and
  handoff. Its field shape is not documented in the bounded source files, so
  field names and live values are `unknown`, with live metadata `not queried`.
  Evidence: `/Users/anthony/Projects/worship-duty-app/firestore.rules:L11-L14`;
  `/Users/anthony/Projects/worship-duty-app/docs/HANDOFF.md:L35-L47`.
- **Authority owner:** Firebase Worship Duty legacy `app/*` store and rules
  boundary. **Relationships, current evidence:** This resource is covered by
  the legacy Firebase rules, but the bounded static evidence does not prove a
  producer or consumer for `app/departments`. Producer: `unknown`.
  Consumer: `unknown`. The schedule parser derives duty categories from its
  static duty set rather than reading this document. The later LV Zion plan
  assigns Vercel authority to department records, but this inventory does not
  claim that a per-document migration has occurred. Evidence:
  `/Users/anthony/Projects/worship-duty-app/firestore.rules:L11-L14`;
  `/Users/anthony/Projects/worship-duty-app/functions/sheet-lib.js:L10-L19,L68-L72`;
  `/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md:L962-L969`.
- **Current reads and writes:** No read or write of this specific document is
  present in the named function files. The rules provide the current generic
  `app/*` boundary. Any client-side legacy access is not expanded here.
  Evidence: `/Users/anthony/Projects/worship-duty-app/firestore.rules:L11-L14`.
- **Public and redacted boundary:** Generic `app/*` reads are currently open,
  but neither the public schedule projection nor ICS function includes
  department metadata. This document's contents are not copied into the
  inventory. Evidence: `/Users/anthony/Projects/worship-duty-app/firestore.rules:L11-L14`;
  `/Users/anthony/Projects/worship-duty-app/functions/public-schedule.js:L15-L38`;
  `/Users/anthony/Projects/worship-duty-app/functions/ics-lib.js:L47-L60`.
- **Bridge, cutover, and rollback:** Do not send department metadata through
  the schedule bridge. Cutover leaves this resource in the Firebase legacy
  store until a later explicit reconciliation maps a Vercel department and
  proves same-department rules. Preserve the Firebase evidence for rollback;
  any conflict is a manual-review blocker, not an automatic merge. Evidence:
  `/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md:L939-L943,L994-L996`.
- **Sheet correction rule and open mapping:** Sheet duty categories are
  derived from the parser's duty names. A department mapping is therefore not
  established by the Sheet parser and remains unresolved for later ownership.
  Evidence: `/Users/anthony/Projects/worship-duty-app/functions/sheet-lib.js:L10-L19,L32-L34`.

### 5. `app/nameMap`

- **Status and classification:** `CURRENT PRODUCTION`; `legacy-only`.
- **Schema:** Document `app/nameMap` uses a `map` object whose conceptual
  entries are variant-to-canonical mappings. No entries are recorded here.
  Evidence: `/Users/anthony/Projects/worship-duty-app/docs/HANDOFF.md:L261-L267`.
- **Authority owner:** Firebase Firestore for legacy display and name
  normalization. **Relationships, current evidence:** The legacy client seeds
  `app/nameMap` on first load and produces edits through the Manage
  Data & Sync name-unification action. The song app subscribes to the same
  document and consumes the merged map. `ics` reads the map to canonicalize
  the requested member and assignments. `scheduledSheetSync` reads the map
  before merging and canonicalizes parsed assignments and the member list.
  Evidence: `/Users/anthony/Projects/worship-duty-app/docs/HANDOFF.md:L261-L267`;
  `/Users/anthony/Projects/worship-duty-app/functions/index.js:L245-L258,L313-L323`;
  `/Users/anthony/Projects/worship-duty-app/functions/ics-lib.js:L42-L60`.
- **Current reads and writes:** The documented client is the producer for
  first-load seeding and name-unification edits. Named functions read this
  document in the ICS request and scheduled Sheet sync, and no named
  function writes it. Evidence:
  `/Users/anthony/Projects/worship-duty-app/docs/HANDOFF.md:L261-L267`;
  `/Users/anthony/Projects/worship-duty-app/functions/index.js:L252-L258,L317-L323`.
- **Public and redacted boundary:** Firestore `app/*` reads are currently open.
  The public schedule projection does not use or emit the map. The ICS feed is
  public and uses the map for matching, so no map entries are copied here.
  Evidence: `/Users/anthony/Projects/worship-duty-app/firestore.rules:L11-L14`;
  `/Users/anthony/Projects/worship-duty-app/functions/public-schedule.js:L15-L38`;
  `/Users/anthony/Projects/worship-duty-app/functions/index.js:L240-L260`.
- **Bridge, cutover, and rollback:** Map values may be offered only to an
  authenticated Administrator reconciliation queue. They must never create
  or merge Vercel accounts automatically. Retain the Firebase map as
  read-only rollback evidence. Evidence:
  `/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md:L962-L969`.
- **Sheet correction rule and open mapping:** Name-map canonicalization runs
  before Sheet assignments are merged. A stale or disputed map entry is an
  explicit correction or mapping issue, not a reason to silently change a
  Vercel account. Evidence:
  `/Users/anthony/Projects/worship-duty-app/functions/index.js:L313-L323`;
  `/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md:L939-L943`.

### 6. `app/songSettings`

- **Status and classification:** `CURRENT PRODUCTION`; `excluded secret or
  credential data`.
- **Schema:** Song-planner settings include a song editor PIN according to the
  handoff. The field name and value are intentionally not copied here.
  Evidence: `/Users/anthony/Projects/worship-duty-app/docs/HANDOFF.md:L338-L346`.
- **Authority owner:** Firebase Worship Duty legacy song-planner settings store
  and rules boundary. **Relationships, current evidence:** The handoff
  identifies `app/songSettings` as a song-planner resource containing an editor
  PIN, but the bounded static evidence does not prove its producer or consumer.
  Producer: `unknown`. Consumer: `unknown`. The bounded schedule functions do
  not read or write this document. Evidence:
  `/Users/anthony/Projects/worship-duty-app/docs/HANDOFF.md:L338-L346`;
  `/Users/anthony/Projects/worship-duty-app/functions/index.js:L1-L350`.
- **Current reads and writes:** No read or write of this specific document is
  present in the named function files. Firestore rules place it under the
  generic `app/*` match. Evidence:
  `/Users/anthony/Projects/worship-duty-app/firestore.rules:L11-L14`.
- **Public and redacted boundary:** It is excluded from every bridge payload,
  log, inventory value, public schedule response, and ICS response. The
  current generic `app/*` rule is not treated as a safe bridge permission.
  Evidence: `/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md:L913,L915,L962-L969`;
  `/Users/anthony/Projects/worship-duty-app/functions/public-schedule.js:L15-L19`.
- **Bridge, cutover, rollback, and Sheet rule:** No bridge or Sheet conflict
  rule applies. Cutover keeps this credential-bearing resource in the Firebase
  legacy store and never transfers it. Preserve it for rollback, or retire it,
  only through a separate explicit security plan. Evidence:
  `/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md:L913,L915,L962-L969`.

### 7. `app/presiders`

- **Status and classification:** `CURRENT PRODUCTION`; `intentionally
  retained`.
- **Schema:** The resource is a song-planner presider metadata document under
  `app/presiders`. Its field shape and values are not documented in the named
  function source, so they remain unknown and are not queried. Evidence:
  `/Users/anthony/Projects/worship-duty-app/docs/HANDOFF.md:L338-L346`;
  `/Users/anthony/Projects/worship-duty-app/firestore.rules:L11-L14`.
- **Authority owner:** Firebase Worship Duty legacy song-planner presider store
  and rules boundary. **Relationships, current evidence:** The handoff names
  `app/presiders` as a song-planner resource, but the bounded static evidence
  does not establish its producer or consumer. Producer: `unknown`. Consumer:
  `unknown`. The bounded schedule functions do not read or write this
  document. Evidence:
  `/Users/anthony/Projects/worship-duty-app/docs/HANDOFF.md:L338-L346`;
  `/Users/anthony/Projects/worship-duty-app/functions/index.js:L1-L350`.
- **Current reads and writes:** No specific read or write is present in the
  named function files. Generic `app/*` rules currently cover it. Producer and
  consumer remain `unknown`; no bridge producer is asserted. Evidence:
  `/Users/anthony/Projects/worship-duty-app/firestore.rules:L11-L14`.
- **Public and redacted boundary:** Generic `app/*` reads are currently open.
  No bounded public schedule or ICS function reads or emits `app/presiders`.
  Section 6B decision: the future bridge and operational logs exclude this
  resource. No presider metadata is copied into this document. Evidence:
  `/Users/anthony/Projects/worship-duty-app/firestore.rules:L11-L14`;
  `/Users/anthony/Projects/worship-duty-app/functions/public-schedule.js:L15-L38`;
  `/Users/anthony/Projects/worship-duty-app/functions/ics-lib.js:L47-L60`.
- **Bridge, cutover, rollback, and Sheet rule:** No presider bridge or Sheet
  correction behavior is established by the bounded static evidence. Cutover
  excludes `app/presiders` from the schedule bridge, public schedule, ICS
  output, and operational logs. Retain the Firebase resource for rollback
  under the `intentionally retained` classification until a later song-specific
  authority contract defines ownership. No schedule Sheet correction
  precedence applies.
  Evidence for the current resource only:
  `/Users/anthony/Projects/worship-duty-app/docs/HANDOFF.md:L338-L346`.

### 8. `tokens`

- **Status and classification:** `CLOSED`; `excluded secret or credential
  data`.
- **Schema:** One document per registered push device. The documented schema
  includes a token document identifier and `name` and `updatedAt` fields. No
  identifier or field value is recorded here. Evidence:
  `/Users/anthony/Projects/worship-duty-app/docs/HANDOFF.md:L44-L47`.
- **Authority owner:** Firebase legacy token store. **Relationships, current
  evidence:** The client registration path produces token documents. Cloud Functions read token targets for push
  and delete targets reported invalid by the messaging provider. Evidence:
  `/Users/anthony/Projects/worship-duty-app/functions/index.js:L48-L103`;
  `/Users/anthony/Projects/worship-duty-app/docs/HANDOFF.md:L44-L47`.
- **Current reads and writes:** Named functions read all token documents and
  delete invalid targets. Client writes are documented but not implemented in
  the bounded function files. Evidence:
  `/Users/anthony/Projects/worship-duty-app/functions/index.js:L51-L60,L76-L95`.
- **Public and redacted boundary:** Current Firestore rules permit public reads
  and authenticated writes for `tokens/*`, but token material and push
  associations are closed to every future bridge, log, report, and inventory.
  This is a boundary requirement, not a claim that current rules provide
  privacy. Evidence: `/Users/anthony/Projects/worship-duty-app/firestore.rules:L14-L15`;
  `/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md:L913,L915,L962-L969`.
- **Bridge, cutover, rollback, and Sheet rule:** Never move push tokens,
  notification secrets, or credential-adjacent rows. No schedule cutover or
  Sheet correction rule applies. Preserve privately or retire under a
  separate security decision. Evidence:
  `/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md:L962-L969`.

### 9. `requests`

- **Status and classification:** `CURRENT PRODUCTION`; `legacy-only`.
- **Schema:** Schedule-change request documents are referenced with the
  fields `name`, `duty`, `date`, `service`, optional `note`, and `status`.
  Only field names are recorded. Evidence:
  `/Users/anthony/Projects/worship-duty-app/functions/index.js:L198-L238`.
- **Authority owner:** Firebase Worship Duty legacy request store and Cloud
  Functions request-trigger boundary. **Relationships, current evidence:**
  Producer: `unknown` from the bounded source. Consumers are `onRequestCreated`
  and
  `onRequestResolved`, which read request documents and send notifications for
  the create and pending-update paths. Evidence:
  `/Users/anthony/Projects/worship-duty-app/functions/index.js:L198-L238`.
- **Current reads and writes:** The bounded functions read `requests` on
  create and update triggers. They do not write request documents. Current
  Firestore rules permit public reads and authenticated writes. Evidence:
  `/Users/anthony/Projects/worship-duty-app/functions/index.js:L199-L238`;
  `/Users/anthony/Projects/worship-duty-app/firestore.rules:L15-L15`.
- **Public and redacted boundary:** Requests are not included in the public
  schedule projection or ICS feed. Their values are not copied into this
  inventory. Evidence: `/Users/anthony/Projects/worship-duty-app/functions/public-schedule.js:L15-L19`;
  `/Users/anthony/Projects/worship-duty-app/functions/index.js:L240-L260`.
- **Bridge, cutover, rollback, and Sheet rule:** Section 6B decision: keep
  this legacy request workflow outside the schedule bridge, public schedule
  projection, and ICS. Cutover does not move or replace request records; they
  remain Firebase legacy data until a separately documented request contract
  exists. Preserve Firebase request history for rollback and do not silently
  map it to a Vercel equivalent. No schedule Sheet correction applies. Evidence
  for current exclusion:
  `/Users/anthony/Projects/worship-duty-app/functions/public-schedule.js:L15-L19`;
  `/Users/anthony/Projects/worship-duty-app/functions/index.js:L240-L260`.

### 10. `songStats`

- **Status and classification:** `CURRENT PRODUCTION`; `synchronized`.
- **Schema:** One document per song identifier, containing append-only sung
  history and cached counts according to the handoff. Exact field names and
  values are not reproduced. Evidence:
  `/Users/anthony/Projects/worship-duty-app/docs/HANDOFF.md:L338-L346`.
- **Authority owner:** Existing Firebase and Vercel dual-write song pipeline.
  **Relationships, current evidence:** The current plan records `songStats` in
  that pipeline.
  Independently, the Handoff observes Firebase song resources and says that
  the in-app song planner and Signal ingest share `song-lib.js`; the Handoff
  does not prove the Vercel dual-write. The plan's dual-write statement is
  static plan evidence, not proof of deployment, enablement, invocation,
  delivery, or runtime health. This is a separate sink from the schedule
  bridge. Evidence:
  `/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md:L962-L969`;
  `/Users/anthony/Projects/worship-duty-app/docs/HANDOFF.md:L329-L346`.
- **Current reads and writes:** The named schedule functions do not read or
  write `songStats`. The bounded rules leave it open for the legacy song UI
  and Signal ingest path. Evidence:
  `/Users/anthony/Projects/worship-duty-app/functions/index.js:L1-L350`;
  `/Users/anthony/Projects/worship-duty-app/firestore.rules:L16-L22`.
- **Public and redacted boundary:** Current Firestore rules allow public reads
  and writes, but song data is not emitted by `publicSchedule`, `ics`, or the
  schedule bridge. Future parity uses counts and hashes only. Evidence:
  `/Users/anthony/Projects/worship-duty-app/firestore.rules:L16-L22`;
  `/Users/anthony/Projects/worship-duty-app/functions/public-schedule.js:L15-L38`;
  `/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md:L962-L969`.
- **Bridge, cutover, and rollback:** No new schedule bridge is planned for
  this row. During authorized cutover, stop only the Firebase side of the
  song ingest after Vercel parity is proven and preserve Vercel delivery.
  Preserve Firebase evidence for rollback. Evidence:
  `/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md:L962-L969`.
- **Sheet correction rule and open mapping:** The schedule Sheet parser does
  not write song statistics. Any song-history discrepancy belongs to the
  song-specific dual-write and parity owner, not schedule reconciliation.
  Evidence: `/Users/anthony/Projects/worship-duty-app/functions/sheet-lib.js:L116-L167`;
  `/Users/anthony/Projects/worship-duty-app/docs/HANDOFF.md:L329-L346`.

### 11. `setlists`

- **Status and classification:** `CURRENT PRODUCTION`; `synchronized`.
- **Schema:** One document per planned or sung service, with the service
  identifier as the document identity. The handoff defines the identifier
  scheme and treats the setlist as song-planner data. No document contents are
  recorded. Evidence: `/Users/anthony/Projects/worship-duty-app/docs/HANDOFF.md:L329-L341`.
- **Authority owner:** Existing Firebase and Vercel dual-write song pipeline.
  **Relationships, current evidence:** The current plan records `setlists` in
  that pipeline,
  matching `songStats`. Independently, the Handoff observes Firebase song
  resources and says that the in-app song planner and Signal ingest share the
  same pure song library. The Handoff does not prove the Vercel dual-write.
  The plan's dual-write statement is static plan evidence, not proof of
  deployment, enablement, invocation, delivery, or runtime health. This row is
  not a schedule sender input and has no new bridge. Evidence:
  `/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md:L962-L969`;
  `/Users/anthony/Projects/worship-duty-app/docs/HANDOFF.md:L312-L346`.
- **Current reads and writes:** The named schedule functions do not read or
  write `setlists`. The rules allow the legacy song UI and Signal path to read
  and write it. Evidence:
  `/Users/anthony/Projects/worship-duty-app/functions/index.js:L1-L350`;
  `/Users/anthony/Projects/worship-duty-app/firestore.rules:L16-L22`.
- **Public and redacted boundary:** Setlists are excluded from the public
  schedule projection, ICS output, schedule bridge, and this inventory's
  values. Future release parity uses privacy-safe counts and hashes. Evidence:
  `/Users/anthony/Projects/worship-duty-app/functions/public-schedule.js:L15-L38`;
  `/Users/anthony/Projects/worship-duty-app/functions/ics-lib.js:L63-L98`;
  `/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md:L962-L969`.
- **Bridge, cutover, rollback, and Sheet rule:** No new collection bridge is
  planned in Sections 7 or 8. During authorized cutover, stop only the
  Firebase side of song ingest after verified Vercel parity, preserving Vercel
  delivery. Schedule Sheet corrections do not rewrite setlists. Evidence:
  `/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md:L962-L969`;
  `/Users/anthony/Projects/worship-duty-app/functions/sheet-lib.js:L170-L212`.

### 12. `sent`

- **Status and classification:** `CLOSED`; `intentionally retained`.
- **Schema:** Internal reminder de-duplication marker documents contain `t`,
  an epoch-millisecond timestamp. Marker identity is derived from a service,
  duty, and assigned-target key, but no source value is copied here. Evidence:
  `/Users/anthony/Projects/worship-duty-app/docs/HANDOFF.md:L48-L50`;
  `/Users/anthony/Projects/worship-duty-app/functions/index.js:L150-L163`.
- **Authority owner:** Firebase Cloud Functions. **Relationships, current
  evidence:** Cloud Functions own marker creation, lookup, and pruning. `dutyReminders` reads a marker before
  sending and writes it before the attempt, then prunes markers older than the
  documented retention window. Evidence:
  `/Users/anthony/Projects/worship-duty-app/functions/index.js:L132-L175`.
- **Current reads and writes:** The function reads, sets, and deletes `sent`
  documents. Firestore rules deny all client reads and writes. Evidence:
  `/Users/anthony/Projects/worship-duty-app/functions/index.js:L156-L175`;
  `/Users/anthony/Projects/worship-duty-app/firestore.rules:L23-L24`.
- **Public and redacted boundary:** `sent` is functions-only under the current
  rules and is excluded from every public response, bridge payload, and log.
  Evidence: `/Users/anthony/Projects/worship-duty-app/firestore.rules:L23-L24`;
  `/Users/anthony/Projects/worship-duty-app/functions/public-schedule.js:L15-L19`.
- **Bridge, cutover, rollback, and Sheet rule:** Keep reminder markers out of
  all schedule and song bridges. Preserve or retire them only as part of a
  separate operational decision. A failed schedule sync must not alter marker
  state. Evidence: `/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md:L962-L969`;
  `/Users/anthony/Projects/worship-duty-app/functions/index.js:L308-L310`.

### 13. `pulse`

- **Status and classification:** `CURRENT PRODUCTION`; `legacy-only`.
- **Schema:** One document per day with plain integer usage counters. The
  documented shape contains no device identifiers, names, or free text. No
  counter value is recorded. Evidence:
  `/Users/anthony/Projects/worship-duty-app/firestore.rules:L25-L28`.
- **Authority owner:** Firebase Worship Duty legacy telemetry store and
  `pulse/*` rules boundary. **Relationships, current evidence:** Bounded static
  evidence does not prove a producer or consumer for this legacy usage-counter
  resource. Producer: `unknown`. Consumer: `unknown`. No named Cloud Function
  reads it, and no schedule or song bridge consumes it. Evidence:
  `/Users/anthony/Projects/worship-duty-app/functions/index.js:L1-L350`;
  `/Users/anthony/Projects/worship-duty-app/firestore.rules:L25-L28`.
- **Current reads and writes:** No read or write is present in the bounded
  function files. Current rules allow public reads and authenticated writes.
  Evidence: `/Users/anthony/Projects/worship-duty-app/firestore.rules:L25-L28`.
- **Public and redacted boundary:** The documented counter shape is aggregate
  only, but `pulse` is still excluded from schedule bridge payloads and public
  schedule output. No counter value is copied here. Evidence:
  `/Users/anthony/Projects/worship-duty-app/firestore.rules:L25-L28`;
  `/Users/anthony/Projects/worship-duty-app/functions/public-schedule.js:L15-L38`.
- **Bridge, cutover, rollback, and Sheet rule:** No bridge or Sheet correction
  operation applies. Cutover leaves `pulse` in the Firebase legacy store and
  does not create a Vercel telemetry equivalent. Retain the resource as legacy
  operational evidence for rollback unless a later explicit telemetry decision
  changes that boundary. Evidence:
  `/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md:L939-L943,L962-L969`.

## Shared sync and correction precedence

### Current Sheet path

The published CSV contract uses the columns `Month`, `Date`, `Service`,
`Worship`, `Time`, `Category`, `Duty`, and `Member`. `Category` is read but
ignored by the parser, which derives a category from the known duty names.
`Choir Song` is a special duty whose member cell is a song title, not a roster
entry. A blank member cell on a normal duty row explicitly clears that duty;
deleting a row leaves the existing duty untouched. Evidence:
`/Users/anthony/Projects/worship-duty-app/functions/sheet-lib.js:L10-L19,L116-L167`;
`/Users/anthony/Projects/worship-duty-app/docs/PLAYBOOK.md:L33-L39,L56-L69`.

The in-app pull runs on page load with a per-device throttle, and the scheduled
Cloud Function runs every two hours in the America/Los_Angeles time zone. The
scheduled function reads settings, fetches the published CSV, parses it, reads
the name map, reads existing schedule documents and the member list, then uses
bulk writes for schedule creates, merge patches, and new list entries. A zero
service parse leaves Firestore untouched. Evidence:
`/Users/anthony/Projects/worship-duty-app/docs/HANDOFF.md:L71-L87,L286-L295`;
`/Users/anthony/Projects/worship-duty-app/functions/index.js:L281-L350`.

### Precedence matrix

| Situation | Current static behavior | Required interpretation for later bridge work |
| --- | --- | --- |
| Date and service identity | The parser groups rows by ISO date and service label, then builds the existing `date_service-slug` document identity. For an existing document, date and service identity are used to find the target and are not patched. A changed identity targets a different document, leaving the old document unchanged. | Treat date and service identity as identity fields, not blanket Sheet updates. Reconciliation must resolve any old-versus-new identity mapping explicitly. |
| Existing `time` | A non-empty incoming Sheet time updates the existing Firebase value. A blank incoming time does not update it, so the Firebase value is preserved. | Sheet is the default source only when the time field is non-empty. A blank Sheet time is not permission to clear Firebase time. |
| Existing `worship` | A non-empty incoming Sheet worship value updates the existing Firebase value. A blank incoming worship value does not update it, so the Firebase value is preserved. | Sheet is the default source only when the worship field is non-empty. A blank Sheet worship value is not permission to clear Firebase worship. |
| Existing `choirSong` | A non-empty incoming Sheet `Choir Song` value updates the existing Firebase value. A blank `Choir Song` row does not update it, so the Firebase value is preserved. | Treat `choirSong` as a song field. Sheet is the default source only for a non-empty value. A blank is not permission to clear it. |
| Existing `assignments` | Only duties represented by the parsed Sheet update. A normal-duty blank explicitly clears that duty. An omitted duty is not touched. | Sheet is the default source for represented duties, including an explicit blank clear. Preserve omitted Firebase duties. |
| New service | The parser creates a document from the parsed date and service identity. Optional blank values are represented as blank on the new document. | Apply the frozen allowlist to the new document. Do not infer an identity mapping from a blank optional field. |
| Sheet parses to zero services | The scheduled function leaves Firestore untouched. | Preserve last-good data and surface the failed or empty input. |
| Name-map variant | `app/nameMap` canonicalization occurs before scheduled merge. | A disputed map entry is a manual mapping issue, not an account merge. |
| Firebase-only correction conflicts with Sheet | No blanket Firebase-wins behavior is present in the current parser. | Sheet is the default for fields and duties it explicitly represents, subject to the field matrix above. No extra Firebase-only override is allowed without a separately documented field-level authority contract. |

Evidence for the current behavior: `/Users/anthony/Projects/worship-duty-app/functions/sheet-lib.js:L25-L34,L140-L167,L175-L212`;
`/Users/anthony/Projects/worship-duty-app/functions/index.js:L306-L329`.
The later restriction is from `/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md:L939-L943,L962-L969`.

## Public, redacted, ICS, and PWA dependencies

### Firestore rule boundary

The current rules leave reads open for `schedule/*`, `app/*`, `tokens/*`,
`requests/*`, `songStats/*`, `setlists/*`, and `pulse/*`. Writes require a
signed-in session for schedule, app, tokens, requests, and pulse. Song stats
and setlists remain open for the legacy song UI and Signal ingest. `sent/*` is
denied to clients and is available to the Admin SDK functions. This is a static
description of the current rules, not a new security recommendation. Evidence:
`/Users/anthony/Projects/worship-duty-app/firestore.rules:L4-L28`.

### Public schedule function

`publicSchedule` reads future `schedule` documents, orders by date, limits the
result, applies `publicScheduleService`, and returns a version, generation
timestamp, and schedule-only service projection with public caching headers.
Invalid dates or times are dropped, and only bounded non-empty duty and member
strings are emitted. It cannot read settings, members, requests, tokens, or
other Firestore resources. Evidence:
`/Users/anthony/Projects/worship-duty-app/functions/index.js:L263-L279`;
`/Users/anthony/Projects/worship-duty-app/functions/public-schedule.js:L15-L38`.

### ICS and Hosting rewrite

`firebase.json` rewrites `/ics/**` to the `ics` function. The function queries
the `schedule` collection with a lower bound of 30 days ago (`date >= today
minus 30 days`) and no future upper bound, and reads `app/nameMap`. The pure
ICS library matches canonicalized assignments and emits a Pacific-time
calendar with two alarms. The feed is public under the documented open-read
model and is retained as a separate dependency. No redirect may remove or
rewrite this path until a separately approved equivalent passes subscribed-
client testing. Evidence:
`/Users/anthony/Projects/worship-duty-app/firebase.json:L25-L27`;
`/Users/anthony/Projects/worship-duty-app/functions/index.js:L240-L260`;
`/Users/anthony/Projects/worship-duty-app/functions/ics-lib.js:L21-L35,L47-L98`;
`/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md:L960-L970`.

### PWA dependency

The PWA depends on `manifest.json` and `sw.js`. The handoff describes a
network-first service worker, notification-click focus, and Firebase Cloud
Messaging background handling. Device-local state includes schedule fallback,
selected member, notification markers, Sheet sync markers, and song-planner
fallback state. This inventory does not reproduce any local data or push
material. Evidence:
`/Users/anthony/Projects/worship-duty-app/docs/HANDOFF.md:L62-L69,L396-L415`.

## Scheduled jobs and sink separation

### Existing Firebase functions

The bounded `functions/index.js` exports the existing schedule-write trigger,
hourly duty reminder, request-created and request-resolved triggers, public ICS
function, public schedule function, and two-hour scheduled Sheet sync. It also
contains the separate `onVercelScheduleWrite` and `worshipVercelReconcile`
sender exports. Sender implementation status is `CURRENT PRODUCTION`: the
reviewed functions were deployed to the `lv-zion-duties` Firebase project on
2026-09-03, the deployed configuration shows `LV_ZION_WORSHIP_SYNC_ENABLED`
as `true`, and the sender runs on a 15 minute schedule. The sender's source
still lives only on branch `codex/lv-zion-sync` in the Worship Duty
repository, not on `main`, and that branch has advanced past the deployed
artifact; this inventory does not assert that the deployed artifact and the
current branch tip are identical. These are repository-documented deployment
and configuration facts, not a live Firebase query, which this inventory does
not perform. The existing schedule-write trigger is a protected legacy
function and is not a bridge deploy target. Evidence:
`/Users/anthony/Projects/worship-duty-app/functions/index.js:L105-L350,L359-L400`;
`/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md:L1740,L1946,L1952`.

The two-hour Sheet job preserves fields the Sheet does not mention and uses a
bulk writer. The hourly reminder job uses `sent` markers and loads token
targets once per run. Evidence:
`/Users/anthony/Projects/worship-duty-app/functions/index.js:L132-L175,L281-L350`.

### Signal sink separation

The Signal song ingest pipeline is a separate song sink. The handoff states
that it reads the church Signal group, applies song picks through the shared
`song-lib.js`, and uses the same logic as the in-app song picker. It is not a
source or sink for the schedule projection and must not receive schedule
bridge payloads. During the later authorized cutover, only the Firebase side
of song delivery may be stopped after verified Vercel parity, while Vercel
delivery is preserved. Evidence:
`/Users/anthony/Projects/worship-duty-app/docs/HANDOFF.md:L329-L346`;
`/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md:L962-L969`.

No Signal content, group name, song title, member name, token, or secret is
recorded here.

## Migration, reconciliation, and cutover ownership

| Owner | Scope | Current status and boundary |
| --- | --- | --- |
| Section 6B | Static Firebase inventory and operator orientation | This document only. No live query, Firebase write, source edit, or production action. |
| Section 6A | Administrator operations UI and data clarity | Later owner. Before Section 7, it must show `unknown` or `not configured` for sync, mapping, and correction freshness and make no Firebase calls. |
| Section 7 | Vercel receiver, migration `048_worship_firebase_sync.sql`, run ledger, staging, mappings, reconciliation, last-good adoption | `CURRENT PRODUCTION` for deployment: migration `048_worship_firebase_sync.sql` applied in production release 1 on 2026-09-03, and the receiver accepted a full test snapshot from the Section 8 sender with a 202 response the same day. Adoption remains outstanding: the accepted snapshot carries unresolved member-name mappings, so the live schedule is unchanged. Section 7B, inserted after this section, owns the reconciliation-queue resolution surface that adoption needs. |
| Section 8 | Firebase sender and transition safeguards | `CURRENT PRODUCTION` for deployment, enablement, and runtime: the reviewed sender functions were deployed to `lv-zion-duties` on 2026-09-03 and are enabled on a 15 minute schedule, per the Worship Duty repository source at `/Users/anthony/Projects/worship-duty-app/functions/index.js:L359-L400`. Authority transition and final release verification remain `PLANNED`. It added only the reviewed sender functions, preserved `onScheduleWrite`, kept Signal handling separate, and remains subject to the reviewed deploy boundary. |
| Section 8B | Vercel Worship authoring, migration `049_worship_authority.sql`, source authority ledger, and transition | `CURRENT PRODUCTION` for the authoring code and migration: `049_worship_authority.sql` applied in production release 1 on 2026-09-03, shipped with `LV_ZION_WORSHIP_AUTHORING_ENABLED` set to `false`. Authority transition remains `PLANNED`; Firebase remains authoritative until final-sync parity is reviewed. |
| Section 9A | Cumulative readiness, privacy-safe parity, manifest, backup and restore evidence | Delivered as scattered tooling units and a full-tree gate pass; Section 9A never declared its own `READY_NOT_RELEASED` state. Production release 1 shipped on 2026-09-03 (migrations 043 through 049) under the owner's August 30, 2026 release authorization, and production release 2 followed the same day. This inventory asserts only that both releases shipped, not that Section 9A's own readiness criteria were formally satisfied. |
| Section 10 | Final mapping, freeze, final projection, authority switch, authoring smoke, exact redirects, immediate rollback checks, bridge disablement | `PLANNED` and owner-authorized only after written parity, reconciliation, backup, and review gates. |

Evidence: `/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md:L778-L810,L910-L944,L971-L998,L1021-L1048,L1060-L1088,L1131-L1243,L1325-L1398,L1740-L1743,L1946-L1957`.

## Open questions and later evidence requirements

The following are intentionally unresolved because this Section 6B task uses
static repository evidence only:

- Live document counts, sizes, freshness, last-write times, and runtime health:
  `not measured`; live metadata: `not queried`.
- Exact field shapes for `app/departments`, `app/presiders`, `songStats`, and
  `setlists` beyond the schema names and descriptions recorded above.
- A complete Firebase-to-Vercel identity and department mapping. Unknown
  identities must remain in an explicit reconciliation queue and must not
  create accounts, grants, or cross-department links.
- The current Sheet precedence is the default for explicitly represented
  fields. No additional Firebase-only override contract exists in this
  static inventory. Any future exception is `unknown` until a separately
  documented field-level authority contract authorizes it.
- The Section 8 sender has been deployed, enabled, and invoked: it is
  `CURRENT PRODUCTION` in `lv-zion-duties` on a 15 minute schedule, and its
  test snapshot was accepted by the Section 7 receiver with a 202 response on
  2026-09-03. Delivery is not yet fully adopted: the accepted snapshot carries
  unresolved member-name mappings, so the receiver has not adopted it as the
  live projection. Section 7B, inserted after Section 7, owns the
  reconciliation-queue resolution surface that adoption needs. The Section 8B
  authority transition (`LV_ZION_WORSHIP_AUTHORING_ENABLED`) remains off and
  `PLANNED`. Evidence for sender source presence:
  `/Users/anthony/Projects/worship-duty-app/functions/index.js:L359-L400`;
  deployment, enablement, and receiver acceptance:
  `/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md:L1740,L1946,L1948,L1950-L1952,L1957`.
- Runtime confirmation of current PWA caches, installed clients, scheduled
  jobs, or Signal delivery state. Those values were not queried.

Later Section 7, 9A, and 10 evidence must remain privacy-safe: counts, hashes,
source identifiers, status, timestamps, and mapping summaries only. No raw
documents, names, credentials, tokens, private field values, or secret values
may enter the ledger or review payload. Evidence:
`/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md:L939-L943,L988-L996,L1131-L1243,L1325-L1398`.

## Evidence sources

All sources below are local repository files read without live querying:

1. `/Users/anthony/Projects/preaching/docs/PLAN-LV-ZION-APP.md`, Section 6A,
   Section 6B, authority matrix, Sections 7, 8, 8B, 9A, 9B, 9C, and 10 at
   `L778-L810`, `L894-L970`, `L972-L1019`, `L1021-L1061`, `L1063-L1132`,
   `L1134-L1252`, `L1254-L1299`, `L1301-L1333`, and `L1335-L1381`.
2. `/Users/anthony/Projects/worship-duty-app/functions/index.js`, Firebase
   triggers, public endpoints, ICS rewrite target, and scheduled Sheet sync at
   `L1-L350`.
3. `/Users/anthony/Projects/worship-duty-app/functions/sheet-lib.js`, parser,
   duty schema, and merge behavior at `L1-L218`.
4. `/Users/anthony/Projects/worship-duty-app/functions/public-schedule.js`,
   redacted public projection at `L1-L41`.
5. `/Users/anthony/Projects/worship-duty-app/functions/ics-lib.js`, name-map
   matching and calendar generation at `L1-L100`.
6. `/Users/anthony/Projects/worship-duty-app/firebase.json`, Hosting rewrite
   and function source at `L1-L35`.
7. `/Users/anthony/Projects/worship-duty-app/firestore.rules`, collection
   read and write boundary at `L1-L30`.
8. `/Users/anthony/Projects/worship-duty-app/docs/HANDOFF.md`, architecture,
   Sheet sync, song planner, Signal, PWA, and local-state evidence at
   `L28-L90`, `L256-L295`, `L297-L350`, and `L396-L415`.
9. `/Users/anthony/Projects/worship-duty-app/docs/PLAYBOOK.md`, operating
   procedures, rules, scheduled sync, and console map at `L22-L74`,
   `L141-L177`, and `L225-L249`.
10. `/Users/anthony/Projects/worship-duty-app/README.md`, static app and
    deployment orientation at `L1-L122`.
11. `/Users/anthony/Projects/preaching/docs/WORSHIP-FIREBASE-SYNC-CONTRACT.md`,
    frozen envelope, service schema, privacy boundary, and section ownership
    at `L48-L75`, `L77-L127`, `L143-L174`, `L176-L231`, `L238-L261`,
    and `L322-L332`.

This document is an evidence-only orientation. It does not authorize a live
query, migration, sender, route, deployment, cutover, or redirect.
