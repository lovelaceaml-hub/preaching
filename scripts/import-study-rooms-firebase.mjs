import { createHash, randomBytes } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { basename, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import postgres from "postgres";

const RESOURCE_TYPES = Object.freeze(["room", "whiteboard", "tv"]);
const RESOURCE_UNITS = Object.freeze({
  room: Object.freeze(["room-1", "room-2", "room-3", "room-4"]),
  whiteboard: Object.freeze(["wb-1", "wb-2", "wb-3", "wb-4", "wb-5"]),
  tv: Object.freeze(["tv-1", "tv-2", "tv-3"]),
});
const PURPOSES = new Set([
  "contact",
  "new-member",
  "group",
  "study-member",
  "meeting",
  "other",
  "blocked",
]);
const SOURCE_STATUSES = new Map([
  ["approved", "confirmed"],
  ["pending", "pending_legacy"],
]);
const LOS_ANGELES = "America/Los_Angeles";

export class StudyRoomsImportError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "StudyRoomsImportError";
    this.code = code;
  }
}

function fail(code, message) {
  throw new StudyRoomsImportError(code, message);
}

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

export function stableJson(value) {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map((key) => (
      `${JSON.stringify(key)}:${stableJson(value[key])}`
    )).join(",")}}`;
  }
  return JSON.stringify(value);
}

export function normalizeDisplayName(value) {
  return typeof value === "string"
    ? value.normalize("NFKC").trim().replace(/\s+/gu, " ").toLocaleLowerCase("en-US")
    : "";
}

function cleanText(value, maximum, field, required = false) {
  const text = typeof value === "string" ? value.trim() : "";
  if (required && !text) fail("invalid_source", `${field} is required in an eligible reservation.`);
  if (text.length > maximum) fail("invalid_source", `${field} is too long in an eligible reservation.`);
  return text;
}

function firestoreSeconds(value) {
  if (typeof value === "bigint") return value;
  if (typeof value === "number" && Number.isSafeInteger(value)) return BigInt(value);
  if (typeof value === "string" && /^-?\d+$/.test(value)) return BigInt(value);
  if (value && typeof value === "object" && "integerValue" in value) {
    return firestoreSeconds(value.integerValue);
  }
  return null;
}

function timestampFromSeconds(secondsValue, nanosValue = 0) {
  const seconds = firestoreSeconds(secondsValue);
  const nanos = Number(nanosValue ?? 0);
  if (seconds === null || !Number.isInteger(nanos) || nanos < 0 || nanos > 999_999_999) {
    fail("invalid_source", "A source timestamp is invalid.");
  }
  const milliseconds = Number(seconds * 1000n);
  if (!Number.isSafeInteger(milliseconds)) fail("invalid_source", "A source timestamp is out of range.");
  const base = new Date(milliseconds);
  if (Number.isNaN(base.getTime())) fail("invalid_source", "A source timestamp is invalid.");
  const wholeSecond = base.toISOString().replace(/\.\d{3}Z$/, "");
  return nanos === 0 ? `${wholeSecond}Z` : `${wholeSecond}.${String(nanos).padStart(9, "0")}Z`;
}

export function normalizeSourceTimestamp(value, required = false) {
  if (value === null || value === undefined || value === "") {
    if (required) fail("invalid_source", "A required source timestamp is missing.");
    return null;
  }
  if (typeof value === "number") {
    const date = new Date(Math.abs(value) < 10_000_000_000 ? value * 1000 : value);
    if (Number.isNaN(date.getTime())) fail("invalid_source", "A source timestamp is invalid.");
    return date.toISOString();
  }
  if (typeof value === "string") {
    if (Number.isNaN(Date.parse(value))) fail("invalid_source", "A source timestamp is invalid.");
    return value;
  }
  if (typeof value === "object") {
    if ("timestampValue" in value) return normalizeSourceTimestamp(value.timestampValue, required);
    const seconds = value.seconds ?? value._seconds;
    const nanos = value.nanoseconds ?? value._nanoseconds ?? 0;
    if (seconds !== undefined) return timestampFromSeconds(seconds, nanos);
  }
  fail("invalid_source", "A source timestamp is invalid.");
}

function decodeFirestoreValue(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  if ("nullValue" in value) return null;
  if ("stringValue" in value) return String(value.stringValue);
  if ("booleanValue" in value) return Boolean(value.booleanValue);
  if ("integerValue" in value) return Number(value.integerValue);
  if ("doubleValue" in value) return Number(value.doubleValue);
  if ("timestampValue" in value) return value.timestampValue;
  if ("arrayValue" in value) return (value.arrayValue?.values ?? []).map(decodeFirestoreValue);
  if ("mapValue" in value) return decodeFirestoreFields(value.mapValue?.fields ?? {});
  return Object.fromEntries(Object.entries(value).map(([key, nested]) => [key, decodeFirestoreValue(nested)]));
}

function decodeFirestoreFields(fields) {
  return Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, decodeFirestoreValue(value)]));
}

function sourceDocuments(raw) {
  if (Array.isArray(raw)) return raw;
  if (!raw || typeof raw !== "object") fail("invalid_export", "The input must contain a JSON reservation collection.");
  const container = raw.bookings ?? raw.documents;
  if (Array.isArray(container)) return container;
  if (container && typeof container === "object") {
    return Object.entries(container).map(([id, data]) => ({ id, data }));
  }
  fail("invalid_export", "The input must contain a bookings or documents collection.");
}

function decodedDocument(document) {
  if (!document || typeof document !== "object" || Array.isArray(document)) {
    fail("invalid_export", "Every exported reservation must be a JSON object.");
  }
  let id = document.id ?? document.firestoreId ?? document.documentId;
  let data;
  if (document.fields && typeof document.fields === "object") {
    data = decodeFirestoreFields(document.fields);
    if (!id && typeof document.name === "string") id = basename(document.name);
    if (data.createdAt === undefined && document.createTime !== undefined) data.createdAt = document.createTime;
    if (data.updatedAt === undefined && document.updateTime !== undefined) data.updatedAt = document.updateTime;
  } else if (document.data && typeof document.data === "object" && !Array.isArray(document.data)) {
    data = decodeFirestoreValue(document.data);
  } else {
    data = { ...document };
    delete data.id;
    delete data.firestoreId;
    delete data.documentId;
  }
  if (typeof id !== "string" || id.length === 0) {
    fail("invalid_source", "A Firestore document ID is required in the export.");
  }
  return { id, data };
}

function partsAt(timestamp) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: LOS_ANGELES,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(timestamp));
  return Object.fromEntries(parts.map((part) => [part.type, part.value]));
}

export function localDateTimeToIso(date, time) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) {
    fail("invalid_source", "An eligible reservation has an invalid date or time.");
  }
  const [year, month, day] = date.split("-").map(Number);
  const [hour, minute] = time.split(":").map(Number);
  if (hour > 23 || minute > 59 || minute % 30 !== 0) {
    fail("invalid_source", "Eligible reservation times must use exact 30-minute boundaries.");
  }
  const requestedAsUtc = Date.UTC(year, month - 1, day, hour, minute, 0);
  let instant = requestedAsUtc;
  for (let index = 0; index < 3; index += 1) {
    const shown = partsAt(instant);
    const shownAsUtc = Date.UTC(
      Number(shown.year), Number(shown.month) - 1, Number(shown.day),
      Number(shown.hour), Number(shown.minute), Number(shown.second),
    );
    instant = requestedAsUtc - (shownAsUtc - instant);
  }
  const shown = partsAt(instant);
  if (`${shown.year}-${shown.month}-${shown.day}` !== date || `${shown.hour}:${shown.minute}` !== time) {
    fail("invalid_source", "An eligible reservation has a nonexistent local date or time.");
  }
  return new Date(instant).toISOString();
}

function weekday(date) {
  const parsed = new Date(`${date}T12:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) return NaN;
  return parsed.getUTCDay();
}

function requestedResources(data) {
  const needs = data.needs && typeof data.needs === "object" ? data.needs : {};
  for (const [type, needed] of Object.entries(needs)) {
    if (needed && !RESOURCE_TYPES.includes(type)) {
      fail("unsupported_resource", "An eligible reservation requests a retired or unsupported resource.");
    }
  }
  const requested = RESOURCE_TYPES.filter((type) => Boolean(needs[type]));
  if (data.resourceType !== null && data.resourceType !== undefined && data.resourceType !== "") {
    if (typeof data.resourceType !== "string" || !RESOURCE_TYPES.includes(data.resourceType)) {
      fail("unsupported_resource", "An eligible reservation requests a retired or unsupported resource.");
    }
    if (!requested.includes(data.resourceType)) requested.push(data.resourceType);
  }
  if (requested.length === 0) fail("invalid_source", "An eligible reservation has no requested resource.");
  return requested;
}

function assignedResources(data, requested, status) {
  const source = data.assignments && typeof data.assignments === "object" ? data.assignments : {};
  for (const [type, unit] of Object.entries(source)) {
    if (unit !== null && unit !== undefined && unit !== "" && !RESOURCE_TYPES.includes(type)) {
      fail("unsupported_resource", "An eligible reservation has an assignment for a retired or unsupported resource.");
    }
  }
  const singularAssignment = data.assignment;
  if (singularAssignment !== null && singularAssignment !== undefined && singularAssignment !== ""
      && (typeof data.resourceType !== "string" || !RESOURCE_TYPES.includes(data.resourceType))) {
    fail("invalid_assignment", "An eligible reservation has an assignment without a valid resource type.");
  }
  const assignments = {};
  for (const type of RESOURCE_TYPES) {
    const mappedUnit = source[type];
    const singularUnit = data.resourceType === type ? singularAssignment : null;
    const hasMappedUnit = mappedUnit !== null && mappedUnit !== undefined && mappedUnit !== "";
    const hasSingularUnit = singularUnit !== null && singularUnit !== undefined && singularUnit !== "";
    if (hasMappedUnit && hasSingularUnit && mappedUnit !== singularUnit) {
      fail("invalid_assignment", "An eligible reservation has conflicting representations of its assigned unit.");
    }
    const unit = hasMappedUnit ? mappedUnit : hasSingularUnit ? singularUnit : null;
    if (unit !== null && unit !== undefined && unit !== "") {
      if (!requested.includes(type) || !RESOURCE_UNITS[type].includes(unit)) {
        fail("invalid_assignment", "An eligible reservation has an invalid assigned unit.");
      }
      assignments[type] = unit;
    }
  }
  if (status === "confirmed" && requested.some((type) => !assignments[type])) {
    fail("invalid_assignment", "An approved reservation is missing an assigned unit.");
  }
  return assignments;
}

function ownerIndex(profiles) {
  const result = new Map();
  for (const profile of profiles) {
    if (!(profile.active === true || Number(profile.active) === 1)) continue;
    const normalized = normalizeDisplayName(profile.display_name ?? profile.displayName);
    if (!normalized) continue;
    const ids = result.get(normalized) ?? [];
    ids.push(String(profile.id));
    result.set(normalized, ids);
  }
  return result;
}

function recordFromDocument(document, profilesByName, activeProfileIds, now) {
  const sourceStatus = cleanText(document.data.status, 40, "Status").toLowerCase();
  const status = SOURCE_STATUSES.get(sourceStatus);
  if (!status) return { ignored: "status" };
  const date = cleanText(document.data.date, 10, "Date", true);
  const start = cleanText(document.data.start, 5, "Start", true);
  const end = cleanText(document.data.end, 5, "End", true);
  const startsAt = localDateTimeToIso(date, start);
  const endsAt = localDateTimeToIso(date, end);
  if (Date.parse(endsAt) <= now.getTime()) return { ignored: "past" };
  if (![2, 6].includes(weekday(date))) {
    fail("invalid_day", "An eligible reservation is not on Tuesday or Saturday.");
  }
  if (Date.parse(endsAt) <= Date.parse(startsAt)) {
    fail("invalid_range", "An eligible reservation has an invalid time range.");
  }

  const displayName = cleanText(document.data.name ?? document.data.displayName, 120, "Display name", true);
  const normalizedName = normalizeDisplayName(displayName);
  const ownerMatches = profilesByName.get(normalizedName) ?? [];
  const ownerUserId = ownerMatches.length === 1 ? ownerMatches[0] : null;
  const ownerMatch = ownerMatches.length === 1 ? "linked" : ownerMatches.length === 0 ? "unmatched" : "ambiguous";
  const requestedResourceTypes = requestedResources(document.data);
  const assignments = assignedResources(document.data, requestedResourceTypes, status);
  const purpose = cleanText(document.data.purpose, 40, "Purpose", true);
  if (!PURPOSES.has(purpose)) fail("invalid_purpose", "An eligible reservation has an unsupported purpose.");
  const purposeDetails = cleanText(document.data.purposeOther ?? document.data.purposeDetails, 240, "Purpose details") || null;
  if (purpose === "other" && !purposeDetails) {
    fail("invalid_purpose", "An Other reservation is missing purpose details.");
  }

  const endedEarlyFrom = cleanText(document.data.endedEarlyFrom, 5, "Original end");
  const originalEndsAt = endedEarlyFrom ? localDateTimeToIso(date, endedEarlyFrom) : endsAt;
  if (Date.parse(originalEndsAt) < Date.parse(endsAt)) {
    fail("invalid_early_end", "An eligible reservation's original ending is earlier than its current ending.");
  }
  const sourceCreatedAt = normalizeSourceTimestamp(document.data.createdAt);
  const sourceUpdatedAt = normalizeSourceTimestamp(document.data.updatedAt);
  const sourceDecidedAt = normalizeSourceTimestamp(document.data.decidedAt);
  const endedEarlyAt = normalizeSourceTimestamp(document.data.endedEarlyAt);
  const endedEarlyBy = cleanText(document.data.endedEarlyBy, 160, "Early-ending actor") || null;
  let endedEarlyByUserId = null;
  if (endedEarlyBy && activeProfileIds.has(endedEarlyBy)) endedEarlyByUserId = endedEarlyBy;
  if (endedEarlyBy === "member" && ownerUserId) endedEarlyByUserId = ownerUserId;

  const canonicalSource = {
    firestoreId: document.id,
    date,
    start,
    end,
    originalEnd: endedEarlyFrom || end,
    displayName,
    requestedResourceTypes,
    assignments,
    purpose,
    purposeDetails,
    sourceStatus,
    sourceCreatedAt,
    sourceUpdatedAt,
    sourceDecidedAt,
    endedEarlyAt,
    endedEarlyBy,
  };
  const sourceSha256 = sha256(stableJson(canonicalSource));
  const idHash = sha256(`firebase-study-room:${document.id}`);
  return {
    record: {
      id: `room-firebase-${idHash.slice(0, 32)}`,
      legacyFirestoreId: document.id,
      legacySourceSha256: sourceSha256,
      ownerUserId,
      ownerMatch,
      displayNameSnapshot: displayName,
      bookingDate: date,
      startsAt,
      endsAt,
      originalEndsAt,
      requestedResourceTypes,
      assignments,
      purpose,
      purposeDetails,
      status,
      decidedAt: sourceDecidedAt,
      endedEarlyAt,
      endedEarlyByUserId,
      sourceCreatedAt,
      sourceUpdatedAt,
      sourceDecidedAt,
      auditId: `rooms-audit-import-${idHash.slice(0, 32)}`,
      auditAfter: {
        source: "firebase_import",
        sourceStatus,
        sourceCreatedAt,
        sourceUpdatedAt,
        sourceDecidedAt,
        endedEarlyFrom: endedEarlyFrom || null,
        endedEarlyAt,
        endedEarlyBy,
      },
    },
  };
}

export function prepareImport(raw, profiles, options = {}) {
  const now = options.now instanceof Date ? options.now : new Date(options.now ?? Date.now());
  if (Number.isNaN(now.getTime())) fail("invalid_now", "The comparison time is invalid.");
  const documents = sourceDocuments(raw).map(decodedDocument);
  const seen = new Set();
  for (const document of documents) {
    if (seen.has(document.id)) fail("duplicate_source_id", "The export contains a duplicate Firestore document ID.");
    seen.add(document.id);
  }
  const profilesByName = ownerIndex(profiles);
  const activeProfileIds = new Set(profiles.filter((profile) => (
    profile.active === true || Number(profile.active) === 1
  )).map((profile) => String(profile.id)));
  const records = [];
  const stats = { input: documents.length, ignoredStatus: 0, ignoredPast: 0 };
  for (const document of documents) {
    const result = recordFromDocument(document, profilesByName, activeProfileIds, now);
    if (result.ignored === "status") stats.ignoredStatus += 1;
    else if (result.ignored === "past") stats.ignoredPast += 1;
    else if (result.record) records.push(result.record);
    else fail("invalid_source", "An eligible reservation could not be prepared.");
  }
  records.sort((first, second) => first.legacyFirestoreId.localeCompare(second.legacyFirestoreId));
  return { records, stats };
}

function rangesOverlap(first, second) {
  return Date.parse(first.startsAt) < Date.parse(second.endsAt)
    && Date.parse(second.startsAt) < Date.parse(first.endsAt);
}

export function reconcileImport(prepared, existingReservations = [], existingAllocations = []) {
  const existingBySourceId = new Map(existingReservations.map((row) => [
    String(row.legacy_firestore_id ?? row.legacyFirestoreId),
    String(row.legacy_source_sha256 ?? row.legacySourceSha256),
  ]));
  const toInsert = [];
  let unchanged = 0;
  for (const record of prepared.records) {
    const existingHash = existingBySourceId.get(record.legacyFirestoreId);
    if (existingHash !== undefined) {
      if (existingHash !== record.legacySourceSha256) {
        fail("changed_duplicate", "An already-imported Firestore reservation has changed; nothing was applied.");
      }
      unchanged += 1;
    } else {
      toInsert.push(record);
    }
  }

  const occupied = existingAllocations.filter((allocation) => (
    allocation.active !== false && allocation.active !== 0
  )).map((allocation) => ({
    resourceUnitId: String(allocation.resource_unit_id ?? allocation.resourceUnitId),
    startsAt: new Date(allocation.starts_at ?? allocation.startsAt).toISOString(),
    endsAt: new Date(allocation.ends_at ?? allocation.endsAt).toISOString(),
  }));
  for (const record of toInsert.filter((candidate) => candidate.status === "confirmed")) {
    for (const unit of Object.values(record.assignments)) {
      const candidate = { resourceUnitId: unit, startsAt: record.startsAt, endsAt: record.endsAt };
      if (occupied.some((existing) => (
        existing.resourceUnitId === unit && rangesOverlap(candidate, existing)
      ))) {
        fail("allocation_conflict", "An assigned unit overlaps another active reservation; nothing was applied.");
      }
      occupied.push(candidate);
    }
  }

  const counts = {
    eligible: prepared.records.length,
    confirmed: prepared.records.filter((record) => record.status === "confirmed").length,
    pending: prepared.records.filter((record) => record.status === "pending_legacy").length,
    linked: prepared.records.filter((record) => record.ownerMatch === "linked").length,
    unmatched: prepared.records.filter((record) => record.ownerMatch === "unmatched").length,
    ambiguous: prepared.records.filter((record) => record.ownerMatch === "ambiguous").length,
    toInsert: toInsert.length,
    unchanged,
  };
  return { ...prepared, toInsert, counts };
}

export async function loadState(sql) {
  const profiles = await sql`
    SELECT id, display_name, active
      FROM partner_profiles
     WHERE active = 1
  `;
  const existingReservations = await sql`
    SELECT legacy_firestore_id, legacy_source_sha256
      FROM rooms_reservations
     WHERE legacy_firestore_id IS NOT NULL
  `;
  const existingAllocations = await sql`
    SELECT resource_unit_id, starts_at, ends_at, active
      FROM rooms_reservation_allocations
     WHERE active
  `;
  return { profiles, existingReservations, existingAllocations };
}

export function planWithState(raw, state, now) {
  return reconcileImport(
    prepareImport(raw, state.profiles, { now }),
    state.existingReservations,
    state.existingAllocations,
  );
}

// `runNonce` keeps import audit evidence append-only across repeats: after a
// documented rollback (DELETE of the imported reservations), a re-import must
// write a SECOND audit row for the same source document rather than colliding
// with the surviving first row — rooms_audit_events is append-only by trigger,
// so the first row can never be removed. Each apply run passes a fresh nonce.
export function importAuditId(record, runNonce) {
  if (!runNonce) return record.auditId;
  return `rooms-audit-import-${createHash("sha256")
    .update(`${record.legacyFirestoreId}:${runNonce}`)
    .digest("hex")
    .slice(0, 32)}`;
}

export async function insertRecord(sql, record, runNonce = null) {
  await sql`
    INSERT INTO rooms_reservations (
      id, owner_user_id, display_name_snapshot, booking_date, starts_at, ends_at,
      original_ends_at, requested_resource_types, purpose, purpose_details, status,
      source, legacy_bundle, created_by_user_id, decided_at, decided_by_user_id,
      ended_early_at, ended_early_by_user_id, legacy_firestore_id,
      legacy_source_sha256, source_created_at, source_updated_at, source_decided_at,
      imported_at, created_at, updated_at
    ) VALUES (
      ${record.id}, ${record.ownerUserId}, ${record.displayNameSnapshot},
      ${record.bookingDate}, ${record.startsAt}, ${record.endsAt},
      ${record.originalEndsAt}, ${sql.array(record.requestedResourceTypes)},
      ${record.purpose}, ${record.purposeDetails}, ${record.status},
      'firebase_import', TRUE, NULL, ${record.decidedAt}, NULL,
      ${record.endedEarlyAt}, ${record.endedEarlyByUserId}, ${record.legacyFirestoreId},
      ${record.legacySourceSha256}, ${record.sourceCreatedAt}, ${record.sourceUpdatedAt},
      ${record.sourceDecidedAt}, CURRENT_TIMESTAMP, COALESCE(${record.sourceCreatedAt}::timestamptz, CURRENT_TIMESTAMP),
      COALESCE(${record.sourceUpdatedAt}::timestamptz, ${record.sourceCreatedAt}::timestamptz, CURRENT_TIMESTAMP)
    )
  `;
  for (const type of RESOURCE_TYPES) {
    const unit = record.assignments[type];
    if (!unit) continue;
    const allocationHash = sha256(`${record.legacyFirestoreId}:${type}:${unit}`);
    await sql`
      INSERT INTO rooms_reservation_allocations (
        id, reservation_id, resource_unit_id, resource_type, starts_at, ends_at
      ) VALUES (
        ${`room-allocation-import-${allocationHash.slice(0, 32)}`},
        ${record.id}, ${unit}, ${type}, ${record.startsAt}, ${record.endsAt}
      )
    `;
  }
  await sql`
    INSERT INTO rooms_audit_events (
      id, actor_user_id, action, resource_type, resource_id, before_json,
      after_json, reason, created_at
    ) VALUES (
      ${importAuditId(record, runNonce)}, NULL, 'rooms.firebase_import', 'rooms_reservation',
      ${record.id}, NULL, ${sql.json(record.auditAfter)},
      'Imported from the retired Firebase scheduler export', CURRENT_TIMESTAMP
    )
  `;
}

/**
 * Every export shape the importer accepts (array, bookings/documents
 * container, Firestore REST documents, id→data map), normalized to
 * `{ id, data }` pairs. The Section 8 rehearsal runs its checksums, drift
 * mutation, and encrypted backup over this normalized form so no supported
 * shape can silently degrade to an empty or mis-keyed snapshot.
 */
export function normalizedDocuments(raw) {
  return sourceDocuments(raw).map(decodedDocument);
}

/**
 * The exact transaction body production `--apply` runs: advisory lock, plan
 * against in-transaction state, insert. Exported so the offline rehearsal
 * exercises the same code path rather than a re-implementation.
 */
export async function applyImportInTransaction(tx, raw, now, runNonce) {
  await tx`SELECT pg_advisory_xact_lock(hashtext('rooms_firebase_import'))`;
  const plan = planWithState(raw, await loadState(tx), now);
  for (const record of plan.toInsert) await insertRecord(tx, record, runNonce);
  return plan;
}

/** The production error mapping for a failed database import, exported for the rehearsal. */
export function mapImportDatabaseError(error) {
  if (error instanceof StudyRoomsImportError) return error;
  if (error?.code === "23P01" || error?.code === "23505") {
    return new StudyRoomsImportError("database_conflict", "The database detected a duplicate or allocation conflict; no changes were applied.");
  }
  return new StudyRoomsImportError("database_error", `The database operation failed${error?.code ? ` (${error.code})` : ""}; no changes were applied.`);
}

export async function runDatabaseImport(raw, databaseUrl, options = {}) {
  const apply = options.apply === true;
  const now = options.now instanceof Date ? options.now : new Date(options.now ?? Date.now());
  const db = postgres(databaseUrl, { max: 1, prepare: false });
  try {
    const tableCheck = await db`
      SELECT to_regclass('public.rooms_reservations')::text AS reservations,
             to_regclass('public.rooms_reservation_allocations')::text AS allocations,
             EXISTS (
               SELECT 1 FROM partner_schema_migrations WHERE version = 1039
             ) AS foundations
    `;
    if (!tableCheck[0]?.reservations || !tableCheck[0]?.allocations || !tableCheck[0]?.foundations) {
      fail("schema_missing", "The Study Rooms database migration has not been applied.");
    }
    if (!apply) return planWithState(raw, await loadState(db), now);
    const runNonce = randomBytes(8).toString("hex");
    return await db.begin(async (tx) => applyImportInTransaction(tx, raw, now, runNonce));
  } catch (error) {
    throw mapImportDatabaseError(error);
  } finally {
    await db.end({ timeout: 5 });
  }
}

export function summaryLines(plan, apply) {
  return [
    `Study Rooms Firebase ${apply ? "apply" : "dry-run"} complete.`,
    `Input: ${plan.stats.input}; eligible: ${plan.counts.eligible}; ignored status: ${plan.stats.ignoredStatus}; ignored past: ${plan.stats.ignoredPast}.`,
    `Confirmed: ${plan.counts.confirmed}; legacy pending: ${plan.counts.pending}.`,
    `Owners linked: ${plan.counts.linked}; unmatched: ${plan.counts.unmatched}; ambiguous: ${plan.counts.ambiguous}.`,
    `${apply ? "Inserted" : "Would insert"}: ${plan.counts.toInsert}; unchanged: ${plan.counts.unchanged}.`,
  ];
}

function parseArguments(argv) {
  const options = { apply: false, input: null, now: new Date() };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--apply") options.apply = true;
    else if (argument === "--input") options.input = argv[++index] ?? null;
    else if (argument === "--as-of") options.now = new Date(argv[++index] ?? "");
    else if (argument === "--help") options.help = true;
    else fail("invalid_arguments", "An unsupported command-line option was provided.");
  }
  return options;
}

async function main() {
  const options = parseArguments(process.argv.slice(2));
  if (options.help) {
    console.log("Usage: node scripts/import-study-rooms-firebase.mjs --input <local-export.json> [--apply] [--as-of <ISO timestamp>]");
    console.log("DATABASE_URL is required for comparison. The default is read-only; --apply writes one transaction.");
    return;
  }
  if (!options.input || /^[a-z][a-z0-9+.-]*:\/\//i.test(options.input)) {
    fail("invalid_input_path", "Provide a local JSON export path with --input.");
  }
  if (Number.isNaN(options.now.getTime())) fail("invalid_now", "The --as-of timestamp is invalid.");
  const inputPath = resolve(options.input);
  const inputStats = await stat(inputPath).catch(() => null);
  if (!inputStats?.isFile()) fail("invalid_input_path", "The local JSON export file was not found.");
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) fail("database_required", "DATABASE_URL is required to compare the secure export with LV Zion.");
  let raw;
  try {
    raw = JSON.parse(await readFile(inputPath, "utf8"));
  } catch {
    fail("invalid_export", "The local export is not valid JSON.");
  }
  const plan = await runDatabaseImport(raw, databaseUrl, options);
  for (const line of summaryLines(plan, options.apply)) console.log(line);
  if (!options.apply) console.log("No database rows were changed. Re-run with --apply only after reviewing these counts and completing backups.");
}

const invokedPath = process.argv[1] ? pathToFileURL(resolve(process.argv[1])).href : "";
if (import.meta.url === invokedPath) {
  main().catch((error) => {
    const message = error instanceof StudyRoomsImportError
      ? error.message
      : "The importer stopped before making changes.";
    console.error(`Study Rooms import stopped: ${message}`);
    process.exitCode = 1;
  });
}
