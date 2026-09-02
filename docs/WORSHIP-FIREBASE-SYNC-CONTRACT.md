# LV Zion Worship Firebase sync wire contract

Status: authoritative Section 7 receiver and Section 8 sender contract,
frozen August 31, 2026. Implementation is pending. No production action is
implied by this document.

This contract is the single wire definition for the one-way Firebase to Vercel
Worship bridge. The Section 7 receiver and the Section 8 sender must use these
field names, limits, byte rules, status meanings, and test vectors. A section
must return here for any proposed protocol change before changing an
implementation or fixture.

## Request headers and authentication

Every request has these headers. Header names are case-insensitive under HTTP,
but the values are exact ASCII text.

| Header | Required value | Rule |
| --- | --- | --- |
| `X-LV-Zion-Sync-Timestamp` | `1788172800123` in the fixture below | Decimal Unix UTC milliseconds, exactly 13 ASCII digits, with no sign, whitespace, decimal point, or exponent. |
| `X-LV-Zion-Sync-Key-Id` | An active managed-key identifier | Non-empty ASCII identifier with only letters, digits, dot, underscore, colon, and hyphen, maximum 128 characters. The value is logged, but no secret is logged. |
| `X-LV-Zion-Sync-Signature` | `v1=<64 lowercase hexadecimal characters>` | The prefix is exactly `v1=` and the digest is exactly 64 lowercase hexadecimal characters. |
| `Content-Length` | Exact UTF-8 body byte count | Required decimal ASCII byte count. It must equal the actual raw body length and must be no greater than 1 MiB. |

The receiver checks framing and body size before JSON parsing. A declared
`Content-Length` greater than `1048576` is rejected with 413 before parsing.
The receiver stops and rejects an actual body over `1048576` bytes with 413.
Missing, non-decimal, mismatched, or otherwise malformed framing is rejected
with 400 when the body is not oversized. Chunked or absent length is not an
alternate path: the sender must provide `Content-Length`.

The signed timestamp must be within 300000 milliseconds before or after the
receiver's UTC clock. A missing, unknown, expired, future, or malformed key or
signature, including a timestamp outside that window, returns 401. The
five-minute rule is an authentication boundary, not a deployment delay.

The HMAC-SHA256 input is the following exact byte sequence, in order:

1. ASCII bytes for `lv-zion-worship-sync:v1\n`.
2. The exact ASCII timestamp header value, with no conversion or reformatting.
3. One ASCII newline byte.
4. The exact raw request body bytes, before parsing or reserialization.

The signature header is `v1=` followed by the lowercase hexadecimal HMAC
digest. The receiver authenticates raw bytes and never signs a parsed or
pretty-printed replacement body.

## Payload envelope

The body is UTF-8 JSON with no byte order mark. The top-level object has only
the keys defined for its mode. JSON is parsed only after framing and size
checks. After parsing, the receiver validates the strict schema and canonical
byte form described below.

Both modes contain these common fields in this order:

```json
{"version":1,"mode":"event","source":"lv-zion-duties","sourceSequence":42,"generatedAt":"1788172800000"}
```

- `version` is the JSON number `1`.
- `mode` is exactly `event` or `snapshot_part`.
- `source` is exactly `lv-zion-duties`.
- `sourceSequence` is a JSON decimal integer token from 0 through
  `9007199254740991`, inclusive. It has no sign, decimal point, exponent, or
  leading zero except for zero itself. This is the JavaScript safe-integer
  range and is compared as an integer, not as a floating-point approximation.
- `generatedAt` is a JSON string containing exactly 13 ASCII decimal digits
  representing UTC Unix milliseconds. It is source metadata and does not
  replace the signed header timestamp.

Unknown top-level or nested keys are malformed. The receiver rejects a body
whose raw bytes do not equal the canonical serialization for its parsed value.
This rejects alternate whitespace, key order, number spelling, and escaping
before any state transition.

### Event mode

An event has the common fields followed by `operation` and `service`. The
operation is exactly `upsert` or `delete` and the event contains one service,
never an array. An `upsert` service has every service field required by the
service schema below. A `delete` service contains only its non-empty `id`.

### Snapshot part mode

A snapshot part has the common fields followed by these fields and then
`services`:

| Field | Rule |
| --- | --- |
| `snapshotId` | Non-empty log-safe source ID shared by every part of one snapshot. |
| `partIndex` | JSON decimal integer from 0 through `partCount - 1`. |
| `partCount` | JSON decimal integer from 1 through 40. |
| `partSha256` | Lowercase SHA-256 of the canonical UTF-8 bytes of this part's `services` array. |
| `fullSha256` | Lowercase SHA-256 of the canonical UTF-8 bytes of the complete ordered services array assembled by `partIndex`. |
| `final` | Boolean completeness marker. It is true exactly when `partIndex` is `partCount - 1`; otherwise it is false. |
| `services` | Array of zero through 50 service objects. The full ordered snapshot has no more than 2000 services. |

The snapshot identity is the tuple `(source, sourceSequence, snapshotId)`. A
part identity is that tuple plus `partIndex`. All parts in one snapshot have
the same manifest fields: `version`, `mode`, `source`, `sourceSequence`,
`generatedAt`, `snapshotId`, `partCount`, and `fullSha256`. Only `partIndex`,
`partSha256`, and `services` vary by part. Therefore distinct indices may have
distinct raw-body hashes only when every shared manifest field, including the
exact `generatedAt` string, agrees. Parts are assembled by zero-based
`partIndex`; order received is irrelevant.

The receiver stages a part only after its part hash is correct. An exact
same-part repeat with the same snapshot identity, index, manifest, and raw
body hash returns 200 and does not duplicate state. A changed raw body or
part hash for an existing part identity is a conflicting part and returns 409.
A manifest mismatch, reuse of one `sourceSequence` for another event or
snapshot identity, or disagreement about a previously recorded snapshot also
returns 409. A `final` part is complete only after every index exists, all part
hashes match, the assembled service count is at most 2000, and the full hash
matches. A partial, failed, stale, or conflicting snapshot never replaces the
last-good schedule.

### Snapshot staging TTL and cleanup

The receiver stores `stagedAtMs` and `expiresAtMs` as integer UTC Unix
milliseconds from one numeric database transaction clock. The fixed staging
TTL is `1500000` milliseconds, 25 minutes, with
`expiresAtMs = stagedAtMs + 1500000`. A stage is valid only while
`dbNowMs < expiresAtMs`; `dbNowMs = expiresAtMs` is the inclusive expiry
boundary and is expired. This is the shortest explicit bound selected for the
maximum 40 parts, the existing 10-second request timeout, and at most three
sender attempts per part with a total per-part attempt budget of no more than
30 seconds, including bounded exponential backoff. It is a state cleanup rule,
not a release or completion delay. Even with one-at-a-time delivery, 40 x 30
seconds is 20 minutes, leaving five minutes for transaction and transport
scheduling overhead.

When a stage expires or any part conflict is detected, one transaction locks
the complete snapshot identity, deletes every staged part for that identity,
and records a privacy-safe ledger tombstone with identity, counts, hashes,
key ID, status, and timing only. The deletion does not change last-good data.
The tombstone causes every later part for the expired or conflicting identity
to return 409. Retrying requires a fresh snapshot identity: a new
`sourceSequence` and a new `snapshotId`. No later part may recreate a deleted
stage under the old identity.

## Service schema and limits

Service objects use only these fields, in this order:

```text
id, date, time, serviceLabel, worshipLabel, choirSong, sourceUpdatedAt, assignments
```

`choirSong` is optional. Every other field is required for an upsert or
snapshot service. `assignments` is an array of zero through 40 objects. Each
assignment object has only `dutyLabel` and `memberLabel`, both required.

`service.id` and `snapshotId` use the exact log-safe ASCII grammar
`[A-Za-z0-9._:-]{1,128}`. They are opaque source identifiers, never member
labels or values derived from member labels. A lowercase ASCII slug maps ASCII
uppercase letters to lowercase, replaces each maximal run of non-`[a-z0-9]`
characters with one hyphen, trims leading and trailing hyphens, and does not
transliterate non-ASCII characters. The sender rejects an ID equal to a member
label or to that label's lowercase ASCII slug, and the receiver repeats that
defense-in-depth check. All other `id`, date, time, label,
`choirSong`, `sourceUpdatedAt`, `dutyLabel`, and `memberLabel` values are
bounded to 128 Unicode scalar values and must not contain C0 controls. `id`,
labels, and `choirSong` are non-empty when present. `date` is `YYYY-MM-DD`,
`time` is `HH:mm` in the source service timezone, and `sourceUpdatedAt` is
exactly 13 ASCII decimal UTC Unix milliseconds. The date and time are display
and scheduling fields, not authentication timestamps.

The body limit is 1 MiB, each snapshot part has at most 50 services, each
service has at most 40 assignments, and a full snapshot has at most 2000
services. The receiver enforces declared and actual body size before parsing.
These limits apply to both sender modes and every nested array or bounded
field.

## Sequence, staging, adoption, and responses

The receiver records a privacy-safe run ledger keyed by source sequence and
raw body hash. A source sequence is one global source revision across both
event and snapshot modes. The event identity includes `(source,
sourceSequence, mode=event)` and its exact raw body hash. A lower sequence than
the last adopted sequence is stale. Known exact event or same-part repeats are
recognized from the ledger before stale rejection and return 200. The same
event sequence and same raw body hash is an exact repeat; a changed event body,
or reuse of that sequence for a different event or any snapshot, returns 409.
The source sequence and all snapshot parts are checked inside the transaction
that stages or adopts them.

After a complete valid snapshot passes mapping and authority checks, adoption
atomically replaces or pointer-swaps the entire source-owned service and
assignment projection. Services absent from the assembled snapshot are
removed from that source-owned projection. An empty complete snapshot is valid
and clears the source-owned projection. The last-adopted sequence and snapshot
identity are updated in that same transaction as the projection. A rollback
injection or any failed adoption rolls back the projection, stage deletion,
and last-adopted sequence together, leaving the last-good projection intact.
Service IDs must be unique across the assembled snapshot. A duplicate ID is a
400 payload error and cannot be staged or adopted.

| Status | Meaning and required state effect |
| --- | --- |
| 200 | The event or complete snapshot was adopted, an exact repeat was safely acknowledged, or a valid snapshot part was safely staged. A staged part never changes the live schedule. |
| 202 | A complete, valid snapshot has unresolved member mappings. It is recorded for reconciliation and is not adopted. |
| 400 | Malformed JSON, schema, canonical form, source, sequence, date, field, framing, hash, duplicate service ID, identifier grammar, or configured limit. |
| 401 | Missing or invalid authentication, key ID, signature, or signed timestamp window. |
| 409 | Stale sequence, same sequence with a different hash, sequence reuse across event or snapshot identity, conflicting part, manifest mismatch, duplicate snapshot disagreement, later part after expiry or conflict, or authority conflict. |
| 413 | Declared or actual request body is over 1048576 bytes. |

An event upsert with an unresolved member mapping is an authority conflict and
returns 409 without adoption. A complete snapshot with unresolved mappings
uses 202 so the explicit reconciliation queue can resolve it without changing
last-good data. Unknown names never create accounts, grants, departments, or
cross-department mappings. Manual mappings are explicit, scoped, audited, and
required before adoption.

The sender treats 200 and 202 as accepted outcomes. It does not retry a 400,
401, 409, or 413 without a newly corrected request. Sender retry behavior and
transport timing are implementation details of Section 8, but retries must
reuse the same sequence and exact body for an idempotent outcome.
This transport retry rule applies while the outcome is unknown. After expiry
or conflict cleanup, a new application attempt uses the fresh snapshot identity
defined above rather than reusing the deleted identity.

Required validation coverage includes both part orders for the documented
snapshot, an exact same-part repeat while staged and after adoption, a changed
existing part, a changed shared manifest field including `generatedAt`, and
reuse of one sequence for another event or snapshot. It also includes stage
checks one millisecond before expiry and exactly at `expiresAtMs`, transactional
conflict cleanup, refusal of a later part after cleanup, unchanged last-good
data, duplicate service IDs, removal of an old service absent from a new full
snapshot, empty-snapshot clearing, and rollback injection.

Identifier coverage accepts one-character and 128-character values matching
`[A-Za-z0-9._:-]{1,128}`. It rejects empty and 129-character values, controls,
whitespace, noncanonical or non-ASCII forms, and service or snapshot IDs that
are equal to or derived from a member label.

## Privacy, failure safety, and key rotation

Logs, run ledgers, receipts, and status DTOs contain only IDs, source
sequence, counts, hashes, key ID, status, and timing. They never contain raw
bodies, member names, labels, credentials, tokens, signatures, or secrets.
Request bodies may contain member labels because the schedule projection
requires them, but those labels are not copied to logs, audit payloads, or
review artifacts.

Failed, stale, partial, oversized, malformed, unauthorized, or conflicting
input never replaces the last-good schedule. Failed transactions roll back
staging and adoption together, while safely staged partial parts remain
non-live ledger state subject to bounded cleanup.

The receiver and sender use managed keys identified by `X-LV-Zion-Sync-Key-Id`.
The existing 24-hour old-key and new-key overlap is a functional security
behavior for key rotation. It is tested at its boundary and never postpones
release or completion.

The existing Firebase `onScheduleWrite` trigger remains unchanged. Section 8
may add only the separately named sender functions
`onVercelScheduleWrite` and `worshipVercelReconcile`, using source-only reads
and this contract. No sender failure may change the existing trigger,
notifications, public schedule, ICS behavior, or Firebase editing.

## Canonicalization and test vectors

Canonical JSON for this contract is UTF-8, one line, no leading or trailing
whitespace, no byte order mark, and no trailing newline. Objects use the key
order defined by their mode and schema. Arrays preserve their specified
order. Strings use JSON quoting with only the escaping required by JSON.
Numbers use the shortest decimal form accepted by the schema. The examples
below contain ASCII fictional labels so their UTF-8 bytes are directly
inspectable.

`bodySha256` is SHA-256 of the exact raw body bytes. `signature` is the HMAC
defined above. The vectors assume a receiver clock of `1788172800123`, key ID
`test-fixture`, and this fixed fictional test-only key:

```text
lv-zion-sync-test-key-only-20260831
```

The key must exist only in local test code or a one-off verification command;
it must never be accepted by a deployed receiver or stored in a managed secret
store. Every vector uses `Content-Length` equal to its exact UTF-8 byte count.

### Event upsert vector

```json
{"version":1,"mode":"event","source":"lv-zion-duties","sourceSequence":42,"generatedAt":"1788172800000","operation":"upsert","service":{"id":"svc-2026-09-05-am","date":"2026-09-05","time":"09:00","serviceLabel":"Sabbath Service","worshipLabel":"Morning Worship","choirSong":"Morning Light","sourceUpdatedAt":"1788172799000","assignments":[{"dutyLabel":"Presider","memberLabel":"Avery Sample"},{"dutyLabel":"Reader","memberLabel":"Jordan Example"}]}}
```

### Event delete vector

```json
{"version":1,"mode":"event","source":"lv-zion-duties","sourceSequence":44,"generatedAt":"1788172802000","operation":"delete","service":{"id":"svc-2026-09-05-am"}}
```

### Snapshot part vectors

The two parts below have `snapshotId` `snap-2026-09-05-weekend`, `partCount`
2, and `fullSha256` over the ordered two-service array. The first part is not
final. The second part is final.

```json
{"version":1,"mode":"snapshot_part","source":"lv-zion-duties","sourceSequence":43,"generatedAt":"1788172801000","snapshotId":"snap-2026-09-05-weekend","partIndex":0,"partCount":2,"partSha256":"f7fa1e9d39d88a70e57bf61e81e3421637dac5079f7161a5a42c2d4e6f6f3587","fullSha256":"e7324a2ac7ded131b4d502dff6841ea4ebd022f753c284c709a2950119a24da3","final":false,"services":[{"id":"svc-2026-09-05-am","date":"2026-09-05","time":"09:00","serviceLabel":"Sabbath Service","worshipLabel":"Morning Worship","choirSong":"Morning Light","sourceUpdatedAt":"1788172799000","assignments":[{"dutyLabel":"Presider","memberLabel":"Avery Sample"},{"dutyLabel":"Reader","memberLabel":"Jordan Example"}]}]}
```

```json
{"version":1,"mode":"snapshot_part","source":"lv-zion-duties","sourceSequence":43,"generatedAt":"1788172801000","snapshotId":"snap-2026-09-05-weekend","partIndex":1,"partCount":2,"partSha256":"44fe5c1bbc170e71cf1a0c666046502f351b787375e0eb124caa6b55a49a682e","fullSha256":"e7324a2ac7ded131b4d502dff6841ea4ebd022f753c284c709a2950119a24da3","final":true,"services":[{"id":"svc-2026-09-06-pm","date":"2026-09-06","time":"18:00","serviceLabel":"Sunday Service","worshipLabel":"Evening Worship","sourceUpdatedAt":"1788259199000","assignments":[{"dutyLabel":"Presider","memberLabel":"Riley Fiction"}]}]}
```

The following table is filled from the exact bytes above by the local
verification command before this contract is accepted. It is part of the
contract and must remain byte-for-byte reproducible.

| Vector | Content-Length | bodySha256 | X-LV-Zion-Sync-Signature |
| --- | ---: | --- | --- |
| Event upsert | 449 | `f03f578dd9402ee4c01e48ed31d4b7359c361fc0fd39bd570f1b5a9140a4ecb5` | `v1=d60123ee993bf4870f3d285da3ea7ffb78f9198e9d85aa97a4bcc34fce40acd3` |
| Event delete | 162 | `3030238b4cc3daa54bf7ab9fe55c96703756694bce8621ef66db4d869299d4b8` | `v1=1e6c062f1783fc33f01e3b0fd02d858dce217f322930585bd09b13976d56b192` |
| Snapshot part 0 | 680 | `4def391913ccf03d779e16d9a09147a3b7fe2f1be792801f47fbbe3ba6c5f8d3` | `v1=33b6397a4e3fbd0a7445b82f0e42afe4510eb808f7f08be057b665496f18dd78` |
| Snapshot part 1 | 597 | `0aa63c4b7ef1631b3639b89b7837a7ecc7e92b9f111a01e1547973c3947d6e50` | `v1=65194603a03086f3b7228a8aa11318a188c85edbc93ddf855fb2e8b58e9539d9` |

## Section handoff and immediate verification

Section 7 owns the receiver, run ledger, staging, mapping, reconciliation,
and last-good adoption. Section 8 owns the sender repository, source-only
projection, sequencing, retries, and the two new exports. Both sections must
run the vectors above through local tests before any implementation gate is
claimed. The required immediate safety sequence is preflight, backup and
restore evidence, review, implementation or deploy when authorized, immediate
privacy-safe smoke and parity checks, kill-switch or rollback proof, then
proceed or complete. This protocol freeze itself changed documentation only,
and no implementation or production action occurred.
