/**
 * Section 7: the Vercel side of the one-way Firebase to Vercel Worship bridge.
 *
 * The wire is frozen at docs/WORSHIP-FIREBASE-SYNC-CONTRACT.md and this module
 * is the only thing that reads it. Everything the contract calls a boundary is
 * a boundary here:
 *
 *   - the HMAC covers the EXACT raw request bytes, never a reparsed or
 *     reserialized replacement, so a body that survives verification is the
 *     same body the sender signed;
 *   - framing and size are checked before any JSON parse, so an oversized or
 *     mis-framed request never reaches the parser;
 *   - the parsed value is re-serialized in the contract's key order and
 *     compared to the raw bytes, which is what rejects alternate whitespace,
 *     key order, number spelling, and escaping in one check rather than a
 *     dozen partial ones;
 *   - every state transition happens inside ONE transaction that also reads the
 *     database clock, takes the source lock, and writes the ledger, so a
 *     partial, stale, expired, or conflicting run can never leave the last-good
 *     projection half-replaced.
 *
 * Connection discipline. `src/lib/db/connection.ts` caps the pool at a single
 * connection, so nothing here fans out reads and nothing here calls
 * `getPartnerDb()` from inside a transaction body. Every statement in the
 * transaction runs on the `tx` handle it was given. A nested acquisition would
 * deadlock the one connection against itself.
 *
 * Privacy. The run ledger, every receipt this module returns, and every log
 * line the route writes carry identifiers, counts, hashes, a key id, a status,
 * and timing only. Member labels live in exactly two places: the projection,
 * which needs them to show a schedule, and the reconciliation queue, which
 * exists so an Administrator can resolve one. They are never copied into a
 * receipt, a ledger row, or a log.
 */
import { createHash, createHmac, timingSafeEqual } from "node:crypto";

import { newId } from "@/lib/partner/crypto";
import { getPartnerDb, type PartnerSql } from "@/lib/partner/db";

import {
  WORSHIP_AUTHORITY_SCOPE,
  type WorshipAuthoritativeSource,
} from "./types";

// ---------------------------------------------------------------------------
// Contract constants. Every one of these is a number the frozen contract fixes.
// ---------------------------------------------------------------------------

export const WORSHIP_SYNC_SOURCE = "lv-zion-duties";
export const WORSHIP_SYNC_VERSION = 1;
export const WORSHIP_SYNC_HMAC_PREFIX = "lv-zion-worship-sync:v1\n";
export const WORSHIP_SYNC_MAX_BODY_BYTES = 1_048_576;
export const WORSHIP_SYNC_MAX_PART_SERVICES = 50;
export const WORSHIP_SYNC_MAX_SNAPSHOT_SERVICES = 2000;
export const WORSHIP_SYNC_MAX_ASSIGNMENTS = 40;
export const WORSHIP_SYNC_MAX_PART_COUNT = 40;
export const WORSHIP_SYNC_MAX_TEXT_LENGTH = 128;
export const WORSHIP_SYNC_TIMESTAMP_WINDOW_MS = 300_000;
export const WORSHIP_SYNC_STAGING_TTL_MS = 1_500_000;
export const WORSHIP_SYNC_MAX_SEQUENCE = 9_007_199_254_740_991;

/**
 * The environment names this receiver uses for managed keys.
 *
 * The frozen contract names the three request headers and the rotation
 * behavior but deliberately names no environment variable, so Section 7 chose
 * these and records the choice here rather than in a comment somewhere else:
 *
 *   LV_ZION_WORSHIP_SYNC_KEYS
 *     A JSON object mapping a key id to either the secret string directly, or
 *     to `{ "secret": "...", "retiredAtMs": <UTC ms> }` for a key that is being
 *     rotated out. Two keys are therefore valid at once for the whole overlap,
 *     and the key id header selects which one verifies.
 *
 *   LV_ZION_WORSHIP_SYNC_KEY_ROTATION_OVERLAP_MS
 *     How long a retired key stays acceptable after its `retiredAtMs`. It
 *     defaults to the contract's 24 hours. A retired key verifies while
 *     `timestampMs < retiredAtMs + overlapMs`; exactly at that value it is
 *     expired, matching the inclusive-expiry convention the contract uses for
 *     snapshot staging.
 */
export const WORSHIP_SYNC_KEYS_ENV = "LV_ZION_WORSHIP_SYNC_KEYS";
export const WORSHIP_SYNC_KEY_ROTATION_OVERLAP_MS_ENV =
  "LV_ZION_WORSHIP_SYNC_KEY_ROTATION_OVERLAP_MS";
export const WORSHIP_SYNC_DEFAULT_ROTATION_OVERLAP_MS = 24 * 60 * 60 * 1000;

/**
 * The fictional key printed in the contract's test-vector section. It exists
 * here only so a deployed receiver can refuse it: the contract requires that it
 * never authenticate anything outside local test code.
 */
export const WORSHIP_SYNC_FORBIDDEN_TEST_KEY = "lv-zion-sync-test-key-only-20260831";

const ID_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;
const DECIMAL_13_PATTERN = /^[0-9]{13}$/;
const HEX_64_PATTERN = /^[a-f0-9]{64}$/;
const SIGNATURE_PATTERN = /^v1=[a-f0-9]{64}$/;
const CONTENT_LENGTH_PATTERN = /^[0-9]{1,10}$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const TIME_PATTERN = /^\d{2}:\d{2}$/;
const CONTROL_PATTERN = /[\u0000-\u001f\u007f]/u;

// ---------------------------------------------------------------------------
// Public shapes
// ---------------------------------------------------------------------------

export type WorshipSyncStatus = 200 | 202 | 400 | 401 | 409 | 413;
export type WorshipSyncMode = "event" | "snapshot_part";

export interface WorshipSyncKey {
  readonly keyId: string;
  readonly secret: string;
  /** Null for a current key; a UTC millisecond stamp for one being rotated out. */
  readonly retiredAtMs: number | null;
}

/** Everything a log line, a ledger row, or a status DTO is allowed to carry. */
export interface WorshipSyncReceipt {
  status: WorshipSyncStatus;
  code: string;
  keyId: string | null;
  source: string | null;
  sourceSequence: number | null;
  mode: WorshipSyncMode | null;
  snapshotId: string | null;
  partIndex: number | null;
  partCount: number | null;
  serviceCount: number | null;
  assignmentCount: number | null;
  unresolvedCount: number | null;
  bodySha256: string | null;
  partSha256: string | null;
  fullSha256: string | null;
  repeated: boolean;
  adopted: boolean;
  durationMs: number;
}

export interface WorshipSyncResult {
  status: WorshipSyncStatus;
  code: string;
  receipt: WorshipSyncReceipt;
}

export interface WorshipSyncRequest {
  /** The exact bytes of the request body, read before any JSON parse. */
  rawBody: Uint8Array;
  contentLength: string | null;
  timestamp: string | null;
  keyId: string | null;
  signature: string | null;
}

export interface WorshipSyncOptions {
  db?: PartnerSql;
  /** The receiver's own UTC clock, used only for the signed-timestamp window. */
  nowMs?: number;
  keyring?: readonly WorshipSyncKey[];
  rotationOverlapMs?: number;
  env?: Readonly<Record<string, string | undefined>>;
  /**
   * The numeric database clock. Staging TTLs are measured on it, never on the
   * receiver's clock, so a skewed serverless instance cannot expire or extend a
   * stage. Tests pass a virtual clock instead of sleeping.
   */
  databaseClockMs?: (tx: PartnerSql) => Promise<number>;
  /**
   * Rollback injection. Called inside the adoption transaction after the
   * projection has been replaced and before the transaction commits, so a throw
   * proves the projection, the stage deletion, and the last-adopted sequence
   * roll back together.
   */
  onBeforeAdoptionCommit?: (tx: PartnerSql) => Promise<void>;
}

// ---------------------------------------------------------------------------
// Canonical JSON and hashing
// ---------------------------------------------------------------------------

function sha256Hex(value: string | Uint8Array): string {
  return createHash("sha256").update(value).digest("hex");
}

/**
 * The contract's canonical form: UTF-8, one line, no leading or trailing
 * whitespace, no byte order mark, no trailing newline, and the key order each
 * mode defines. `JSON.stringify` over an object literal built in that order
 * produces exactly that, which is why validation rebuilds the value rather than
 * inspecting the incoming text.
 */
function canonicalJson(value: unknown): string {
  return JSON.stringify(value);
}

// ---------------------------------------------------------------------------
// Payload validation
// ---------------------------------------------------------------------------

/** A refusal that already knows its contract status and its log-safe code. */
class SyncRefusal extends Error {
  constructor(
    readonly status: WorshipSyncStatus,
    readonly code: string,
  ) {
    super(code);
    this.name = "SyncRefusal";
  }
}

function refuse(status: WorshipSyncStatus, code: string): never {
  throw new SyncRefusal(status, code);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requireKeys(value: Record<string, unknown>, keys: readonly string[]): void {
  const actual = Object.keys(value);
  if (actual.length !== keys.length) refuse(400, "unknown_or_missing_key");
  for (const key of keys) {
    if (!Object.prototype.hasOwnProperty.call(value, key)) refuse(400, "unknown_or_missing_key");
  }
}

/**
 * Bounded to 128 Unicode scalar values, never a UTF-16 length, so an emoji or
 * any other astral character counts once. C0 controls and DEL are refused, and
 * an unpaired surrogate is refused because it has no UTF-8 encoding at all.
 */
function boundedText(value: unknown, code: string): string {
  if (typeof value !== "string" || value.length === 0) refuse(400, code);
  const text = value as string;
  if (CONTROL_PATTERN.test(text)) refuse(400, code);
  let scalars = 0;
  for (let index = 0; index < text.length; index += 1) {
    const unit = text.charCodeAt(index);
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = text.charCodeAt(index + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) refuse(400, code);
      index += 1;
    } else if (unit >= 0xdc00 && unit <= 0xdfff) {
      refuse(400, code);
    }
    scalars += 1;
    if (scalars > WORSHIP_SYNC_MAX_TEXT_LENGTH) refuse(400, code);
  }
  return text;
}

function logSafeId(value: unknown, code: string): string {
  if (typeof value !== "string" || !ID_PATTERN.test(value)) refuse(400, code);
  return value as string;
}

function sequenceNumber(value: unknown): number {
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < 0 ||
    value > WORSHIP_SYNC_MAX_SEQUENCE
  ) {
    refuse(400, "invalid_sequence");
  }
  return value as number;
}

function millisecondString(value: unknown, code: string): string {
  if (typeof value !== "string" || !DECIMAL_13_PATTERN.test(value)) refuse(400, code);
  return value as string;
}

function hexDigest(value: unknown, code: string): string {
  if (typeof value !== "string" || !HEX_64_PATTERN.test(value)) refuse(400, code);
  return value as string;
}

/**
 * The sender's own lowercase ASCII slug, repeated here as defence in depth. It
 * lowercases ASCII letters, collapses every run of non `[a-z0-9]` into one
 * hyphen, trims hyphens, and does not transliterate non-ASCII characters.
 */
export function worshipSyncAsciiSlug(value: string): string {
  return value
    .replace(/[A-Z]/g, (character) => character.toLowerCase())
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function assertIdIsNotMemberLabel(id: string, memberLabels: readonly string[]): void {
  for (const label of memberLabels) {
    if (id === label || id === worshipSyncAsciiSlug(label)) {
      refuse(400, "id_derived_from_member_label");
    }
  }
}

export interface WorshipSyncAssignment {
  dutyLabel: string;
  memberLabel: string;
}

export interface WorshipSyncService {
  id: string;
  date: string;
  time: string;
  serviceLabel: string;
  worshipLabel: string;
  choirSong?: string;
  sourceUpdatedAt: string;
  assignments: WorshipSyncAssignment[];
}

function validAssignments(value: unknown): WorshipSyncAssignment[] {
  if (!Array.isArray(value)) refuse(400, "invalid_assignments");
  const list = value as unknown[];
  if (list.length > WORSHIP_SYNC_MAX_ASSIGNMENTS) refuse(400, "too_many_assignments");
  return list.map((entry) => {
    if (!isPlainObject(entry)) refuse(400, "invalid_assignments");
    requireKeys(entry, ["dutyLabel", "memberLabel"]);
    return {
      dutyLabel: boundedText(entry.dutyLabel, "invalid_duty_label"),
      memberLabel: boundedText(entry.memberLabel, "invalid_member_label"),
    };
  });
}

function validDate(value: unknown): string {
  if (typeof value !== "string" || !DATE_PATTERN.test(value)) refuse(400, "invalid_date");
  const text = value as string;
  if (new Date(`${text}T00:00:00Z`).toISOString().slice(0, 10) !== text) {
    refuse(400, "invalid_date");
  }
  return text;
}

function validTime(value: unknown): string {
  if (typeof value !== "string" || !TIME_PATTERN.test(value)) refuse(400, "invalid_time");
  const [hour, minute] = (value as string).split(":").map(Number);
  if (hour > 23 || minute > 59) refuse(400, "invalid_time");
  return value as string;
}

/** A full service, in the contract's exact field order. */
function validService(value: unknown): WorshipSyncService {
  if (!isPlainObject(value)) refuse(400, "invalid_service");
  const hasChoirSong = Object.prototype.hasOwnProperty.call(value, "choirSong");
  requireKeys(
    value,
    hasChoirSong
      ? ["id", "date", "time", "serviceLabel", "worshipLabel", "choirSong", "sourceUpdatedAt", "assignments"]
      : ["id", "date", "time", "serviceLabel", "worshipLabel", "sourceUpdatedAt", "assignments"],
  );
  const service: WorshipSyncService = {
    id: logSafeId(value.id, "invalid_service_id"),
    date: validDate(value.date),
    time: validTime(value.time),
    serviceLabel: boundedText(value.serviceLabel, "invalid_service_label"),
    worshipLabel: boundedText(value.worshipLabel, "invalid_worship_label"),
    ...(hasChoirSong ? { choirSong: boundedText(value.choirSong, "invalid_choir_song") } : {}),
    sourceUpdatedAt: millisecondString(value.sourceUpdatedAt, "invalid_source_updated_at"),
    assignments: validAssignments(value.assignments),
  };
  return service;
}

/** The canonical object for one service, rebuilt in the contract's key order. */
function canonicalService(service: WorshipSyncService): Record<string, unknown> {
  return service.choirSong === undefined
    ? {
        id: service.id,
        date: service.date,
        time: service.time,
        serviceLabel: service.serviceLabel,
        worshipLabel: service.worshipLabel,
        sourceUpdatedAt: service.sourceUpdatedAt,
        assignments: service.assignments.map((assignment) => ({
          dutyLabel: assignment.dutyLabel,
          memberLabel: assignment.memberLabel,
        })),
      }
    : {
        id: service.id,
        date: service.date,
        time: service.time,
        serviceLabel: service.serviceLabel,
        worshipLabel: service.worshipLabel,
        choirSong: service.choirSong,
        sourceUpdatedAt: service.sourceUpdatedAt,
        assignments: service.assignments.map((assignment) => ({
          dutyLabel: assignment.dutyLabel,
          memberLabel: assignment.memberLabel,
        })),
      };
}

export type WorshipSyncEventPayload = {
  mode: "event";
  version: number;
  source: string;
  sourceSequence: number;
  generatedAt: string;
  operation: "upsert" | "delete";
  service: WorshipSyncService | { id: string };
};

export type WorshipSyncSnapshotPayload = {
  mode: "snapshot_part";
  version: number;
  source: string;
  sourceSequence: number;
  generatedAt: string;
  snapshotId: string;
  partIndex: number;
  partCount: number;
  partSha256: string;
  fullSha256: string;
  final: boolean;
  services: WorshipSyncService[];
};

export type WorshipSyncPayload = WorshipSyncEventPayload | WorshipSyncSnapshotPayload;

/**
 * Parses, validates, and proves the body is canonical.
 *
 * The last step is the important one: the value is rebuilt in the contract's
 * key order and its serialization is compared to the raw bytes. A body that
 * parses to the right value but was not written in canonical form is refused
 * before any state moves, which is what the contract means by rejecting
 * alternate whitespace, key order, number spelling, and escaping.
 */
export function parseWorshipSyncBody(rawBody: Uint8Array): WorshipSyncPayload {
  let text: string;
  try {
    // `fatal` refuses invalid UTF-8 outright, and `ignoreBOM: false` leaves a
    // byte order mark in the string so the contract's no-BOM rule can see it.
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(rawBody);
  } catch {
    refuse(400, "invalid_utf8");
  }
  if (text.charCodeAt(0) === 0xfeff) refuse(400, "byte_order_mark");
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    refuse(400, "invalid_json");
  }
  if (!isPlainObject(parsed)) refuse(400, "invalid_json");
  const body = parsed as Record<string, unknown>;

  if (body.version !== WORSHIP_SYNC_VERSION) refuse(400, "invalid_version");
  if (body.source !== WORSHIP_SYNC_SOURCE) refuse(400, "invalid_source");
  const sourceSequence = sequenceNumber(body.sourceSequence);
  const generatedAt = millisecondString(body.generatedAt, "invalid_generated_at");

  let payload: WorshipSyncPayload;
  let canonical: Record<string, unknown>;

  if (body.mode === "event") {
    requireKeys(body, [
      "version",
      "mode",
      "source",
      "sourceSequence",
      "generatedAt",
      "operation",
      "service",
    ]);
    if (body.operation !== "upsert" && body.operation !== "delete") {
      refuse(400, "invalid_operation");
    }
    const operation = body.operation as "upsert" | "delete";
    if (operation === "delete") {
      if (!isPlainObject(body.service)) refuse(400, "invalid_service");
      requireKeys(body.service as Record<string, unknown>, ["id"]);
      const id = logSafeId((body.service as Record<string, unknown>).id, "invalid_service_id");
      payload = {
        mode: "event",
        version: WORSHIP_SYNC_VERSION,
        source: WORSHIP_SYNC_SOURCE,
        sourceSequence,
        generatedAt,
        operation,
        service: { id },
      };
      canonical = {
        version: WORSHIP_SYNC_VERSION,
        mode: "event",
        source: WORSHIP_SYNC_SOURCE,
        sourceSequence,
        generatedAt,
        operation,
        service: { id },
      };
    } else {
      const service = validService(body.service);
      assertIdIsNotMemberLabel(
        service.id,
        service.assignments.map((assignment) => assignment.memberLabel),
      );
      payload = {
        mode: "event",
        version: WORSHIP_SYNC_VERSION,
        source: WORSHIP_SYNC_SOURCE,
        sourceSequence,
        generatedAt,
        operation,
        service,
      };
      canonical = {
        version: WORSHIP_SYNC_VERSION,
        mode: "event",
        source: WORSHIP_SYNC_SOURCE,
        sourceSequence,
        generatedAt,
        operation,
        service: canonicalService(service),
      };
    }
  } else if (body.mode === "snapshot_part") {
    requireKeys(body, [
      "version",
      "mode",
      "source",
      "sourceSequence",
      "generatedAt",
      "snapshotId",
      "partIndex",
      "partCount",
      "partSha256",
      "fullSha256",
      "final",
      "services",
    ]);
    const snapshotId = logSafeId(body.snapshotId, "invalid_snapshot_id");
    const partCount = body.partCount;
    const partIndex = body.partIndex;
    if (
      typeof partCount !== "number" ||
      !Number.isInteger(partCount) ||
      partCount < 1 ||
      partCount > WORSHIP_SYNC_MAX_PART_COUNT
    ) {
      refuse(400, "invalid_part_count");
    }
    if (
      typeof partIndex !== "number" ||
      !Number.isInteger(partIndex) ||
      partIndex < 0 ||
      partIndex >= (partCount as number)
    ) {
      refuse(400, "invalid_part_index");
    }
    const partSha256 = hexDigest(body.partSha256, "invalid_part_sha256");
    const fullSha256 = hexDigest(body.fullSha256, "invalid_full_sha256");
    if (typeof body.final !== "boolean") refuse(400, "invalid_final");
    if (body.final !== ((partIndex as number) === (partCount as number) - 1)) {
      refuse(400, "invalid_final");
    }
    if (!Array.isArray(body.services)) refuse(400, "invalid_services");
    const rawServices = body.services as unknown[];
    if (rawServices.length > WORSHIP_SYNC_MAX_PART_SERVICES) refuse(400, "too_many_services");
    const services = rawServices.map((entry) => validService(entry));
    const memberLabels = services.flatMap((service) =>
      service.assignments.map((assignment) => assignment.memberLabel),
    );
    assertIdIsNotMemberLabel(snapshotId, memberLabels);
    for (const service of services) assertIdIsNotMemberLabel(service.id, memberLabels);
    const canonicalServices = services.map((service) => canonicalService(service));
    // The part hash is checked before anything is staged, exactly as the
    // contract requires: "The receiver stages a part only after its part hash
    // is correct."
    if (sha256Hex(canonicalJson(canonicalServices)) !== partSha256) {
      refuse(400, "part_hash_mismatch");
    }
    payload = {
      mode: "snapshot_part",
      version: WORSHIP_SYNC_VERSION,
      source: WORSHIP_SYNC_SOURCE,
      sourceSequence,
      generatedAt,
      snapshotId,
      partIndex: partIndex as number,
      partCount: partCount as number,
      partSha256,
      fullSha256,
      final: body.final,
      services,
    };
    canonical = {
      version: WORSHIP_SYNC_VERSION,
      mode: "snapshot_part",
      source: WORSHIP_SYNC_SOURCE,
      sourceSequence,
      generatedAt,
      snapshotId,
      partIndex: partIndex as number,
      partCount: partCount as number,
      partSha256,
      fullSha256,
      final: body.final,
      services: canonicalServices,
    };
  } else {
    refuse(400, "invalid_mode");
  }

  if (canonicalJson(canonical) !== text) refuse(400, "non_canonical_body");
  return payload;
}

// ---------------------------------------------------------------------------
// Managed keys and rotation overlap
// ---------------------------------------------------------------------------

function parseOverlapMs(value: string | undefined): number {
  if (value === undefined || value.trim() === "") return WORSHIP_SYNC_DEFAULT_ROTATION_OVERLAP_MS;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0) {
    throw new Error(`${WORSHIP_SYNC_KEY_ROTATION_OVERLAP_MS_ENV} must be a non-negative integer.`);
  }
  return parsed;
}

/**
 * Reads the managed keyring. A malformed keyring is a configuration fault, not
 * a request fault: it throws rather than silently authenticating nothing, so a
 * deployment mistake is visible instead of looking like a sender outage.
 */
export function loadWorshipSyncKeyring(
  env: Readonly<Record<string, string | undefined>> = process.env,
): WorshipSyncKey[] {
  const raw = env[WORSHIP_SYNC_KEYS_ENV]?.trim();
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(`${WORSHIP_SYNC_KEYS_ENV} must be a JSON object of key id to secret.`);
  }
  if (!isPlainObject(parsed)) {
    throw new Error(`${WORSHIP_SYNC_KEYS_ENV} must be a JSON object of key id to secret.`);
  }
  const deployed = env.VERCEL_ENV === "production" || env.NODE_ENV === "production";
  const keys: WorshipSyncKey[] = [];
  for (const [keyId, entry] of Object.entries(parsed)) {
    if (!ID_PATTERN.test(keyId)) {
      throw new Error(`${WORSHIP_SYNC_KEYS_ENV} has a key id outside the contract grammar.`);
    }
    let secret: unknown;
    let retiredAtMs: number | null = null;
    if (typeof entry === "string") {
      secret = entry;
    } else if (isPlainObject(entry)) {
      secret = entry.secret;
      if (entry.retiredAtMs !== undefined && entry.retiredAtMs !== null) {
        if (typeof entry.retiredAtMs !== "number" || !Number.isInteger(entry.retiredAtMs)) {
          throw new Error(`${WORSHIP_SYNC_KEYS_ENV} has a non-integer retiredAtMs.`);
        }
        retiredAtMs = entry.retiredAtMs;
      }
    }
    if (typeof secret !== "string" || secret.length === 0) {
      throw new Error(`${WORSHIP_SYNC_KEYS_ENV} has an empty secret.`);
    }
    if (deployed && secret === WORSHIP_SYNC_FORBIDDEN_TEST_KEY) {
      throw new Error(
        "The contract's fictional test-only sync key is never accepted by a deployed receiver.",
      );
    }
    keys.push({ keyId, secret, retiredAtMs });
  }
  return keys;
}

export function worshipSyncSignature(
  rawBody: Uint8Array,
  timestamp: string,
  secret: string,
): string {
  const input = Buffer.concat([
    Buffer.from(WORSHIP_SYNC_HMAC_PREFIX + timestamp + "\n", "ascii"),
    Buffer.from(rawBody),
  ]);
  return `v1=${createHmac("sha256", secret).update(input).digest("hex")}`;
}

function keyIsValidAt(key: WorshipSyncKey, timestampMs: number, overlapMs: number): boolean {
  if (key.retiredAtMs === null) return true;
  return timestampMs < key.retiredAtMs + overlapMs;
}

// ---------------------------------------------------------------------------
// Database helpers. Every one of these takes the transaction handle it runs on.
// ---------------------------------------------------------------------------

type Row = Record<string, unknown>;

async function defaultDatabaseClockMs(tx: PartnerSql): Promise<number> {
  const row = await tx.get<Row>(
    `SELECT (EXTRACT(EPOCH FROM clock_timestamp()) * 1000)::BIGINT AS now_ms`,
  );
  return Number(row?.now_ms ?? 0);
}

interface LedgerInput {
  source: string;
  sourceSequence: number;
  mode: WorshipSyncMode;
  operation?: "upsert" | "delete" | null;
  bodySha256: string;
  keyId: string;
  status: WorshipSyncStatus;
  code: string;
  snapshotId?: string | null;
  partIndex?: number | null;
  partCount?: number | null;
  partSha256?: string | null;
  fullSha256?: string | null;
  serviceCount?: number | null;
  assignmentCount?: number | null;
  unresolvedCount?: number | null;
  repeated?: boolean;
  tombstone?: boolean;
  dbNowMs: number;
  durationMs: number;
}

async function insertLedgerRow(tx: PartnerSql, input: LedgerInput): Promise<void> {
  const accepted = (input.status === 200 || input.status === 202) && !input.repeated;
  await tx.run(
    `INSERT INTO worship_firebase_sync_runs
       (id, source, source_sequence, mode, operation, body_sha256, key_id, status,
        outcome, snapshot_id, part_index, part_count, part_sha256, full_sha256,
        service_count, assignment_count, unresolved_count, accepted, repeated,
        tombstone, db_now_ms, duration_ms)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      newId("wfr"),
      input.source,
      input.sourceSequence,
      input.mode,
      input.operation ?? null,
      input.bodySha256,
      input.keyId,
      input.status,
      input.code,
      input.snapshotId ?? null,
      input.partIndex ?? null,
      input.partCount ?? null,
      input.partSha256 ?? null,
      input.fullSha256 ?? null,
      input.serviceCount ?? null,
      input.assignmentCount ?? null,
      input.unresolvedCount ?? null,
      accepted,
      input.repeated ?? false,
      input.tombstone ?? false,
      input.dbNowMs,
      input.durationMs,
    ],
  );
}

/**
 * Deletes a whole stage and records the contract's privacy-safe tombstone.
 *
 * The delete is keyed by (source, sourceSequence), not by snapshot id, because
 * one of the conflicts it answers IS a second snapshot id claiming a sequence
 * that already names another. Leaving the first stage behind would let a
 * refused identity keep occupying the sequence until its TTL ran out.
 */
async function cleanUpStage(
  tx: PartnerSql,
  identity: { source: string; sourceSequence: number },
  ledger: Omit<LedgerInput, "tombstone" | "repeated">,
): Promise<void> {
  await tx.run(
    `DELETE FROM worship_firebase_sync_snapshot_parts
      WHERE source = ? AND source_sequence = ?`,
    [identity.source, identity.sourceSequence],
  );
  await insertLedgerRow(tx, { ...ledger, tombstone: true });
}

// ---------------------------------------------------------------------------
// The receiver
// ---------------------------------------------------------------------------

function emptyReceipt(status: WorshipSyncStatus, code: string, durationMs: number): WorshipSyncReceipt {
  return {
    status,
    code,
    keyId: null,
    source: null,
    sourceSequence: null,
    mode: null,
    snapshotId: null,
    partIndex: null,
    partCount: null,
    serviceCount: null,
    assignmentCount: null,
    unresolvedCount: null,
    bodySha256: null,
    partSha256: null,
    fullSha256: null,
    repeated: false,
    adopted: false,
    durationMs,
  };
}

/**
 * The whole receiver. Framing, size, authentication, and schema all run before
 * a connection is taken; every state transition runs inside the single
 * transaction that follows.
 */
export async function receiveWorshipFirebaseSync(
  request: WorshipSyncRequest,
  options: WorshipSyncOptions = {},
): Promise<WorshipSyncResult> {
  const startedAt = Date.now();
  const elapsed = () => Math.max(0, Date.now() - startedAt);
  const env = options.env ?? process.env;

  // --- 1. Framing and size, before any parse -------------------------------
  const declaredLength = request.contentLength;
  if (declaredLength !== null && CONTENT_LENGTH_PATTERN.test(declaredLength)) {
    if (Number(declaredLength) > WORSHIP_SYNC_MAX_BODY_BYTES) {
      return refusal(413, "body_too_large", elapsed());
    }
  }
  if (request.rawBody.byteLength > WORSHIP_SYNC_MAX_BODY_BYTES) {
    return refusal(413, "body_too_large", elapsed());
  }
  if (declaredLength === null || !CONTENT_LENGTH_PATTERN.test(declaredLength)) {
    return refusal(400, "invalid_content_length", elapsed());
  }
  if (Number(declaredLength) !== request.rawBody.byteLength) {
    return refusal(400, "content_length_mismatch", elapsed());
  }

  // --- 2. Authentication ---------------------------------------------------
  const timestamp = request.timestamp;
  const keyId = request.keyId;
  const signature = request.signature;
  if (timestamp === null || !DECIMAL_13_PATTERN.test(timestamp)) {
    return refusal(401, "unauthenticated", elapsed());
  }
  if (keyId === null || !ID_PATTERN.test(keyId)) {
    return refusal(401, "unauthenticated", elapsed());
  }
  if (signature === null || !SIGNATURE_PATTERN.test(signature)) {
    return refusal(401, "unauthenticated", elapsed());
  }
  const timestampMs = Number(timestamp);
  const receiverNowMs = options.nowMs ?? Date.now();
  if (Math.abs(receiverNowMs - timestampMs) > WORSHIP_SYNC_TIMESTAMP_WINDOW_MS) {
    return refusal(401, "unauthenticated", elapsed());
  }
  const overlapMs =
    options.rotationOverlapMs ?? parseOverlapMs(env[WORSHIP_SYNC_KEY_ROTATION_OVERLAP_MS_ENV]);
  const keyring = options.keyring ?? loadWorshipSyncKeyring(env);
  const key = keyring.find((candidate) => candidate.keyId === keyId);
  if (!key || !keyIsValidAt(key, timestampMs, overlapMs)) {
    return refusal(401, "unauthenticated", elapsed());
  }
  const expected = Buffer.from(worshipSyncSignature(request.rawBody, timestamp, key.secret), "ascii");
  const presented = Buffer.from(signature, "ascii");
  if (
    expected.length !== presented.length ||
    !timingSafeEqual(expected, presented)
  ) {
    return refusal(401, "unauthenticated", elapsed());
  }

  // --- 3. Schema, canonical form, and limits -------------------------------
  const bodySha256 = sha256Hex(request.rawBody);
  let payload: WorshipSyncPayload;
  try {
    payload = parseWorshipSyncBody(request.rawBody);
  } catch (error) {
    if (error instanceof SyncRefusal) {
      const receipt = emptyReceipt(error.status, error.code, elapsed());
      receipt.keyId = keyId;
      receipt.bodySha256 = bodySha256;
      return { status: error.status, code: error.code, receipt };
    }
    throw error;
  }

  // --- 4. One transaction for every state transition -----------------------
  const db = options.db ?? getPartnerDb();
  const clock = options.databaseClockMs ?? defaultDatabaseClockMs;
  try {
    return await db.transaction(async (tx) => {
      const dbNowMs = await clock(tx);
      // Serialize every run for this source behind one row lock, so a
      // concurrent retry cannot stage or adopt beside this one.
      await tx.run(
        `INSERT INTO worship_firebase_sync_state (source) VALUES (?)
         ON CONFLICT (source) DO NOTHING`,
        [payload.source],
      );
      const stateRow = await tx.get<Row>(
        `SELECT last_adopted_sequence FROM worship_firebase_sync_state
          WHERE source = ? FOR UPDATE`,
        [payload.source],
      );
      const lastAdopted = Number(stateRow?.last_adopted_sequence ?? -1);
      // Section 8B: after cutover the bridge is history, not authority. Once
      // Vercel owns the schedule, adopting a Firebase snapshot would overwrite
      // Vercel-authored services with an older picture of the same days, so
      // the run is refused before dispatch. The refusal RETURNS rather than
      // throws, because its ledger row is the evidence that the bridge is
      // still sending and has to survive the commit.
      const authorityRow = await tx.get<Row>(
        `SELECT authoritative_source FROM worship_authority_state WHERE scope = ?`,
        [WORSHIP_AUTHORITY_SCOPE],
      );
      const authoritativeSource = (
        authorityRow?.authoritative_source === undefined || authorityRow?.authoritative_source === null
          ? "firebase"
          : String(authorityRow.authoritative_source)
      ) as WorshipAuthoritativeSource;
      if (authoritativeSource === "vercel") {
        return await rejectForAuthority(tx, payload, bodySha256, keyId, dbNowMs, elapsed);
      }
      const context: RunContext = {
        tx,
        payload,
        bodySha256,
        keyId,
        dbNowMs,
        lastAdopted,
        elapsed,
        onBeforeAdoptionCommit: options.onBeforeAdoptionCommit,
      };
      return payload.mode === "event"
        ? await handleEvent(context, payload)
        : await handleSnapshotPart(context, payload);
    });
  } catch (error) {
    if (error instanceof SyncRefusal) {
      // A refusal thrown inside the transaction rolls the transaction back on
      // its way out, which is the point: nothing it touched survives.
      return { status: error.status, code: error.code, receipt: receiptFor(payload, bodySha256, keyId, error.status, error.code, elapsed()) };
    }
    throw error;
  }
}

function refusal(status: WorshipSyncStatus, code: string, durationMs: number): WorshipSyncResult {
  return { status, code, receipt: emptyReceipt(status, code, durationMs) };
}

/**
 * The post-cutover refusal.
 *
 * The ledger row records the run under the outcome `rejected_authority`, so an
 * operator reading the ledger can see exactly how long the bridge kept sending
 * after the transition and with which sequences. The caller is told
 * `authority_transferred`, which names the reason rather than the bookkeeping.
 * Neither carries a member label: identifiers, hashes, counts, and timing only,
 * exactly as the frozen contract's privacy section requires.
 */
async function rejectForAuthority(
  tx: PartnerSql,
  payload: WorshipSyncPayload,
  bodySha256: string,
  keyId: string,
  dbNowMs: number,
  elapsed: () => number,
): Promise<WorshipSyncResult> {
  const snapshot = payload.mode === "snapshot_part" ? payload : null;
  await insertLedgerRow(tx, {
    source: payload.source,
    sourceSequence: payload.sourceSequence,
    mode: payload.mode,
    operation: payload.mode === "event" ? payload.operation : null,
    bodySha256,
    keyId,
    status: 409,
    code: "rejected_authority",
    snapshotId: snapshot?.snapshotId ?? null,
    partIndex: snapshot?.partIndex ?? null,
    partCount: snapshot?.partCount ?? null,
    partSha256: snapshot?.partSha256 ?? null,
    fullSha256: snapshot?.fullSha256 ?? null,
    serviceCount: snapshot?.services.length ?? null,
    dbNowMs,
    durationMs: elapsed(),
  });
  return {
    status: 409,
    code: "authority_transferred",
    receipt: receiptFor(payload, bodySha256, keyId, 409, "authority_transferred", elapsed()),
  };
}

function receiptFor(
  payload: WorshipSyncPayload,
  bodySha256: string,
  keyId: string,
  status: WorshipSyncStatus,
  code: string,
  durationMs: number,
): WorshipSyncReceipt {
  const receipt = emptyReceipt(status, code, durationMs);
  receipt.keyId = keyId;
  receipt.bodySha256 = bodySha256;
  receipt.source = payload.source;
  receipt.sourceSequence = payload.sourceSequence;
  receipt.mode = payload.mode;
  if (payload.mode === "snapshot_part") {
    receipt.snapshotId = payload.snapshotId;
    receipt.partIndex = payload.partIndex;
    receipt.partCount = payload.partCount;
    receipt.partSha256 = payload.partSha256;
    receipt.fullSha256 = payload.fullSha256;
    receipt.serviceCount = payload.services.length;
  }
  return receipt;
}

interface RunContext {
  tx: PartnerSql;
  payload: WorshipSyncPayload;
  bodySha256: string;
  keyId: string;
  dbNowMs: number;
  lastAdopted: number;
  elapsed: () => number;
  onBeforeAdoptionCommit?: (tx: PartnerSql) => Promise<void>;
}

/** The accepted ledger anchors already recorded for this sequence. */
async function anchorsForSequence(
  tx: PartnerSql,
  source: string,
  sourceSequence: number,
): Promise<Row[]> {
  return tx.all<Row>(
    `SELECT mode, part_index, snapshot_id, body_sha256, status
       FROM worship_firebase_sync_runs
      WHERE source = ? AND source_sequence = ? AND accepted
      ORDER BY part_index NULLS FIRST`,
    [source, sourceSequence],
  );
}

async function tombstoneExists(
  tx: PartnerSql,
  source: string,
  sourceSequence: number,
): Promise<boolean> {
  const row = await tx.get<Row>(
    `SELECT 1 AS present FROM worship_firebase_sync_runs
      WHERE source = ? AND source_sequence = ? AND tombstone LIMIT 1`,
    [source, sourceSequence],
  );
  return row !== undefined;
}

// ---------------------------------------------------------------------------
// Event mode
// ---------------------------------------------------------------------------

async function handleEvent(
  context: RunContext,
  payload: WorshipSyncEventPayload,
): Promise<WorshipSyncResult> {
  const { tx, bodySha256, keyId, dbNowMs } = context;
  const base = {
    source: payload.source,
    sourceSequence: payload.sourceSequence,
    mode: "event" as const,
    operation: payload.operation,
    bodySha256,
    keyId,
    dbNowMs,
  };

  // A known exact repeat is recognized from the ledger BEFORE stale rejection,
  // exactly as the contract orders those two checks.
  const anchors = await anchorsForSequence(tx, payload.source, payload.sourceSequence);
  const eventAnchor = anchors.find((row) => row.mode === "event");
  if (eventAnchor) {
    if (String(eventAnchor.body_sha256) === bodySha256) {
      await insertLedgerRow(tx, {
        ...base,
        status: 200,
        code: "exact_repeat",
        repeated: true,
        durationMs: context.elapsed(),
      });
      return succeed(payload, bodySha256, keyId, 200, "exact_repeat", context.elapsed(), {
        repeated: true,
      });
    }
    return conflict(context, base, "sequence_reuse");
  }
  if (anchors.length > 0) {
    // The sequence already names a snapshot identity.
    return conflict(context, base, "sequence_reuse");
  }
  if (await tombstoneExists(tx, payload.source, payload.sourceSequence)) {
    return conflict(context, base, "sequence_reuse");
  }
  if (payload.sourceSequence <= context.lastAdopted) {
    return conflict(context, base, "stale_sequence");
  }

  if (payload.operation === "delete") {
    const id = (payload.service as { id: string }).id;
    await tx.run(
      `DELETE FROM worship_firebase_sync_services WHERE source = ? AND service_id = ?`,
      [payload.source, id],
    );
    const count = await projectionServiceCount(tx, payload.source);
    await updateAdoptedState(tx, payload.source, {
      sequence: payload.sourceSequence,
      mode: "event",
      snapshotId: null,
      fullSha256: null,
      adoptedAtMs: dbNowMs,
      serviceCount: count,
    });
    if (context.onBeforeAdoptionCommit) await context.onBeforeAdoptionCommit(tx);
    await insertLedgerRow(tx, {
      ...base,
      status: 200,
      code: "event_adopted",
      serviceCount: count,
      durationMs: context.elapsed(),
    });
    return succeed(payload, bodySha256, keyId, 200, "event_adopted", context.elapsed(), {
      adopted: true,
      serviceCount: count,
    });
  }

  const service = payload.service as WorshipSyncService;
  const unresolved = await unresolvedLabels(tx, payload.source, [service]);
  if (unresolved.length > 0) {
    // The contract makes an unresolved event an authority conflict rather than
    // a reconciliation case: only a complete snapshot may sit in the queue.
    await recordUnresolved(tx, payload.source, payload.sourceSequence, dbNowMs, unresolved);
    return conflict(context, { ...base, unresolvedCount: unresolved.length }, "authority_conflict");
  }

  const existing = await tx.get<Row>(
    `SELECT ordinal FROM worship_firebase_sync_services
      WHERE source = ? AND service_id = ?`,
    [payload.source, service.id],
  );
  const ordinal = existing ? Number(existing.ordinal) : await nextOrdinal(tx, payload.source);
  await tx.run(
    `DELETE FROM worship_firebase_sync_services WHERE source = ? AND service_id = ?`,
    [payload.source, service.id],
  );
  await insertService(tx, payload.source, service, ordinal, payload.sourceSequence, dbNowMs);
  const count = await projectionServiceCount(tx, payload.source);
  await updateAdoptedState(tx, payload.source, {
    sequence: payload.sourceSequence,
    mode: "event",
    snapshotId: null,
    fullSha256: null,
    adoptedAtMs: dbNowMs,
    serviceCount: count,
  });
  if (context.onBeforeAdoptionCommit) await context.onBeforeAdoptionCommit(tx);
  await insertLedgerRow(tx, {
    ...base,
    status: 200,
    code: "event_adopted",
    serviceCount: count,
    assignmentCount: service.assignments.length,
    durationMs: context.elapsed(),
  });
  return succeed(payload, bodySha256, keyId, 200, "event_adopted", context.elapsed(), {
    adopted: true,
    serviceCount: count,
    assignmentCount: service.assignments.length,
  });
}

// ---------------------------------------------------------------------------
// Snapshot part mode
// ---------------------------------------------------------------------------

async function handleSnapshotPart(
  context: RunContext,
  payload: WorshipSyncSnapshotPayload,
): Promise<WorshipSyncResult> {
  const { tx, bodySha256, keyId, dbNowMs } = context;
  const base = {
    source: payload.source,
    sourceSequence: payload.sourceSequence,
    mode: "snapshot_part" as const,
    bodySha256,
    keyId,
    snapshotId: payload.snapshotId,
    partIndex: payload.partIndex,
    partCount: payload.partCount,
    partSha256: payload.partSha256,
    fullSha256: payload.fullSha256,
    serviceCount: payload.services.length,
    dbNowMs,
  };

  // A tombstone for this sequence refuses EVERY later part, whether the stage
  // died of expiry or of conflict, and it is checked before the exact-repeat
  // rule. The contract's cleanup section is the more specific of the two: after
  // a stage is deleted, nothing under that identity is accepted again, and a
  // retry needs a fresh sequence and a fresh snapshot id.
  if (await tombstoneExists(tx, payload.source, payload.sourceSequence)) {
    return conflict(context, base, "stage_cleaned_up");
  }
  const anchors = await anchorsForSequence(tx, payload.source, payload.sourceSequence);
  if (anchors.some((row) => row.mode === "event")) {
    return conflictWithCleanup(context, base, "sequence_reuse");
  }
  if (anchors.some((row) => String(row.snapshot_id) !== payload.snapshotId)) {
    return conflictWithCleanup(context, base, "sequence_reuse");
  }
  const partAnchor = anchors.find((row) => Number(row.part_index) === payload.partIndex);
  if (partAnchor) {
    if (String(partAnchor.body_sha256) === bodySha256) {
      await insertLedgerRow(tx, {
        ...base,
        status: 200,
        code: "exact_repeat",
        repeated: true,
        durationMs: context.elapsed(),
      });
      return succeed(payload, bodySha256, keyId, 200, "exact_repeat", context.elapsed(), {
        repeated: true,
      });
    }
    // A changed body for an existing part identity is the contract's
    // conflicting part: the whole stage goes and a tombstone takes its place.
    return conflictWithCleanup(context, base, "conflicting_part");
  }
  if (payload.sourceSequence <= context.lastAdopted) {
    // A stage under a sequence the projection has already passed is orphaned,
    // so the refusal takes it with it rather than leaving it to time out.
    return conflictWithCleanup(context, base, "stale_sequence");
  }

  const staged = await tx.all<Row>(
    `SELECT part_index, part_count, generated_at, full_sha256, part_sha256,
            body_sha256, is_final, service_count, staged_at_ms, expires_at_ms
       FROM worship_firebase_sync_snapshot_parts
      WHERE source = ? AND source_sequence = ? AND snapshot_id = ?
      ORDER BY part_index`,
    [payload.source, payload.sourceSequence, payload.snapshotId],
  );

  if (staged.length > 0) {
    // Expiry is measured on the database clock, and the boundary is inclusive:
    // dbNowMs === expiresAtMs is expired.
    const expiresAtMs = Number(staged[0].expires_at_ms);
    if (dbNowMs >= expiresAtMs) {
      await cleanUpStage(
        tx,
        { source: payload.source, sourceSequence: payload.sourceSequence },
        { ...base, status: 409, code: "stage_expired", durationMs: context.elapsed() },
      );
      return { status: 409, code: "stage_expired", receipt: receiptFor(payload, bodySha256, keyId, 409, "stage_expired", context.elapsed()) };
    }
    const first = staged[0];
    const manifestAgrees =
      Number(first.part_count) === payload.partCount &&
      String(first.generated_at) === payload.generatedAt &&
      String(first.full_sha256) === payload.fullSha256;
    if (!manifestAgrees) {
      await cleanUpStage(
        tx,
        { source: payload.source, sourceSequence: payload.sourceSequence },
        { ...base, status: 409, code: "manifest_mismatch", durationMs: context.elapsed() },
      );
      return { status: 409, code: "manifest_mismatch", receipt: receiptFor(payload, bodySha256, keyId, 409, "manifest_mismatch", context.elapsed()) };
    }
  }

  const stagedAtMs = staged.length > 0 ? Number(staged[0].staged_at_ms) : dbNowMs;
  await tx.run(
    `INSERT INTO worship_firebase_sync_snapshot_parts
       (source, source_sequence, snapshot_id, part_index, part_count, generated_at,
        full_sha256, part_sha256, body_sha256, is_final, service_count,
        services_canonical_json, staged_at_ms, expires_at_ms)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      payload.source,
      payload.sourceSequence,
      payload.snapshotId,
      payload.partIndex,
      payload.partCount,
      payload.generatedAt,
      payload.fullSha256,
      payload.partSha256,
      bodySha256,
      payload.final,
      payload.services.length,
      canonicalJson(payload.services.map((service) => canonicalService(service))),
      stagedAtMs,
      stagedAtMs + WORSHIP_SYNC_STAGING_TTL_MS,
    ],
  );

  const complete = staged.length + 1 === payload.partCount;
  if (!complete) {
    await insertLedgerRow(tx, {
      ...base,
      status: 200,
      code: "part_staged",
      durationMs: context.elapsed(),
    });
    return succeed(payload, bodySha256, keyId, 200, "part_staged", context.elapsed(), {});
  }
  return adoptSnapshot(context, payload, base);
}

/**
 * Assembles, verifies, and adopts a complete snapshot inside the same
 * transaction that staged its last part.
 */
async function adoptSnapshot(
  context: RunContext,
  payload: WorshipSyncSnapshotPayload,
  base: Omit<LedgerInput, "status" | "code" | "durationMs">,
): Promise<WorshipSyncResult> {
  const { tx, bodySha256, keyId, dbNowMs } = context;
  const identity = { source: payload.source, sourceSequence: payload.sourceSequence };
  const parts = await tx.all<Row>(
    `SELECT part_index, part_sha256, services_canonical_json
       FROM worship_firebase_sync_snapshot_parts
      WHERE source = ? AND source_sequence = ? AND snapshot_id = ?
      ORDER BY part_index`,
    [payload.source, payload.sourceSequence, payload.snapshotId],
  );
  for (let index = 0; index < parts.length; index += 1) {
    if (Number(parts[index].part_index) !== index) {
      await cleanUpStage(tx, identity, {
        ...base,
        status: 409,
        code: "incomplete_snapshot",
        durationMs: context.elapsed(),
      });
      return { status: 409, code: "incomplete_snapshot", receipt: receiptFor(payload, bodySha256, keyId, 409, "incomplete_snapshot", context.elapsed()) };
    }
  }

  const assembled: WorshipSyncService[] = [];
  for (const part of parts) {
    // The part hash is rechecked against the stored canonical BYTES, not
    // against a reserialization, so nothing that happened to the row between
    // staging and adoption can pass unnoticed.
    const canonicalText = String(part.services_canonical_json);
    if (sha256Hex(canonicalText) !== String(part.part_sha256)) {
      await cleanUpStage(tx, identity, {
        ...base,
        status: 409,
        code: "conflicting_part",
        durationMs: context.elapsed(),
      });
      return { status: 409, code: "conflicting_part", receipt: receiptFor(payload, bodySha256, keyId, 409, "conflicting_part", context.elapsed()) };
    }
    assembled.push(...(JSON.parse(canonicalText) as WorshipSyncService[]));
  }

  if (assembled.length > WORSHIP_SYNC_MAX_SNAPSHOT_SERVICES) {
    await cleanUpStage(tx, identity, {
      ...base,
      status: 400,
      code: "too_many_services",
      serviceCount: assembled.length,
      durationMs: context.elapsed(),
    });
    return { status: 400, code: "too_many_services", receipt: receiptFor(payload, bodySha256, keyId, 400, "too_many_services", context.elapsed()) };
  }
  const ids = new Set<string>();
  for (const service of assembled) {
    if (ids.has(service.id)) {
      // A duplicate service id is a 400 payload error that cannot be staged or
      // adopted, so the whole stage goes with it.
      await cleanUpStage(tx, identity, {
        ...base,
        status: 400,
        code: "duplicate_service_id",
        serviceCount: assembled.length,
        durationMs: context.elapsed(),
      });
      return { status: 400, code: "duplicate_service_id", receipt: receiptFor(payload, bodySha256, keyId, 400, "duplicate_service_id", context.elapsed()) };
    }
    ids.add(service.id);
  }
  if (sha256Hex(canonicalJson(assembled)) !== payload.fullSha256) {
    await cleanUpStage(tx, identity, {
      ...base,
      status: 409,
      code: "full_hash_mismatch",
      serviceCount: assembled.length,
      durationMs: context.elapsed(),
    });
    return { status: 409, code: "full_hash_mismatch", receipt: receiptFor(payload, bodySha256, keyId, 409, "full_hash_mismatch", context.elapsed()) };
  }

  const assignmentCount = assembled.reduce(
    (total, service) => total + service.assignments.length,
    0,
  );
  const unresolved = await unresolvedLabels(tx, payload.source, assembled);
  if (unresolved.length > 0) {
    // 202: recorded for the explicit Administrator queue, never adopted, and
    // the last-good projection is untouched.
    await recordUnresolved(tx, payload.source, payload.sourceSequence, dbNowMs, unresolved);
    await insertLedgerRow(tx, {
      ...base,
      status: 202,
      code: "unresolved_mappings",
      serviceCount: assembled.length,
      assignmentCount,
      unresolvedCount: unresolved.length,
      durationMs: context.elapsed(),
    });
    const receipt = receiptFor(payload, bodySha256, keyId, 202, "unresolved_mappings", context.elapsed());
    receipt.serviceCount = assembled.length;
    receipt.assignmentCount = assignmentCount;
    receipt.unresolvedCount = unresolved.length;
    return { status: 202, code: "unresolved_mappings", receipt };
  }

  // Atomic replace of the whole source-owned projection. Services absent from
  // the assembled snapshot disappear with the delete, and an empty snapshot
  // clears the projection outright.
  await tx.run(`DELETE FROM worship_firebase_sync_services WHERE source = ?`, [payload.source]);
  for (let index = 0; index < assembled.length; index += 1) {
    await insertService(
      tx,
      payload.source,
      assembled[index],
      index,
      payload.sourceSequence,
      dbNowMs,
    );
  }
  await tx.run(
    `DELETE FROM worship_firebase_sync_snapshot_parts
      WHERE source = ? AND source_sequence = ? AND snapshot_id = ?`,
    [payload.source, payload.sourceSequence, payload.snapshotId],
  );
  await updateAdoptedState(tx, payload.source, {
    sequence: payload.sourceSequence,
    mode: "snapshot_part",
    snapshotId: payload.snapshotId,
    fullSha256: payload.fullSha256,
    adoptedAtMs: dbNowMs,
    serviceCount: assembled.length,
  });
  if (context.onBeforeAdoptionCommit) await context.onBeforeAdoptionCommit(tx);
  await insertLedgerRow(tx, {
    ...base,
    status: 200,
    code: "snapshot_adopted",
    serviceCount: assembled.length,
    assignmentCount,
    durationMs: context.elapsed(),
  });
  const receipt = receiptFor(payload, bodySha256, keyId, 200, "snapshot_adopted", context.elapsed());
  receipt.adopted = true;
  receipt.serviceCount = assembled.length;
  receipt.assignmentCount = assignmentCount;
  return { status: 200, code: "snapshot_adopted", receipt };
}

// ---------------------------------------------------------------------------
// Projection, mapping, and state writes
// ---------------------------------------------------------------------------

async function insertService(
  tx: PartnerSql,
  source: string,
  service: WorshipSyncService,
  ordinal: number,
  sequence: number,
  adoptedAtMs: number,
): Promise<void> {
  await tx.run(
    `INSERT INTO worship_firebase_sync_services
       (source, service_id, service_date, service_time, service_label, worship_label,
        choir_song, source_updated_at, ordinal, adopted_sequence, adopted_at_ms)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      source,
      service.id,
      service.date,
      service.time,
      service.serviceLabel,
      service.worshipLabel,
      service.choirSong ?? null,
      service.sourceUpdatedAt,
      ordinal,
      sequence,
      adoptedAtMs,
    ],
  );
  for (let position = 0; position < service.assignments.length; position += 1) {
    const assignment = service.assignments[position];
    await tx.run(
      `INSERT INTO worship_firebase_sync_assignments
         (source, service_id, position, duty_label, member_label)
       VALUES (?, ?, ?, ?, ?)`,
      [source, service.id, position, assignment.dutyLabel, assignment.memberLabel],
    );
  }
}

async function projectionServiceCount(tx: PartnerSql, source: string): Promise<number> {
  const row = await tx.get<Row>(
    `SELECT COUNT(*)::INT AS total FROM worship_firebase_sync_services WHERE source = ?`,
    [source],
  );
  return Number(row?.total ?? 0);
}

async function nextOrdinal(tx: PartnerSql, source: string): Promise<number> {
  const row = await tx.get<Row>(
    `SELECT COALESCE(MAX(ordinal) + 1, 0)::INT AS next
       FROM worship_firebase_sync_services WHERE source = ?`,
    [source],
  );
  return Number(row?.next ?? 0);
}

async function updateAdoptedState(
  tx: PartnerSql,
  source: string,
  input: {
    sequence: number;
    mode: WorshipSyncMode;
    snapshotId: string | null;
    fullSha256: string | null;
    adoptedAtMs: number;
    serviceCount: number;
  },
): Promise<void> {
  await tx.run(
    `UPDATE worship_firebase_sync_state
        SET last_adopted_sequence = ?, last_adopted_mode = ?, last_snapshot_id = ?,
            last_full_sha256 = ?, last_adopted_at_ms = ?, service_count = ?,
            updated_at = CURRENT_TIMESTAMP
      WHERE source = ?`,
    [
      input.sequence,
      input.mode,
      input.snapshotId,
      input.fullSha256,
      input.adoptedAtMs,
      input.serviceCount,
      source,
    ],
  );
}

/**
 * The member labels in this payload that have no live explicit mapping.
 *
 * Nothing here creates a mapping, an account, a grant, or a department. The
 * lookup is a read; the only write is the reconciliation queue row.
 */
async function unresolvedLabels(
  tx: PartnerSql,
  source: string,
  services: readonly WorshipSyncService[],
): Promise<string[]> {
  const labels = new Set<string>();
  for (const service of services) {
    for (const assignment of service.assignments) labels.add(assignment.memberLabel);
  }
  if (labels.size === 0) return [];
  const unresolved: string[] = [];
  // One connection: these lookups are sequential on purpose, never a fan-out.
  for (const label of labels) {
    const row = await tx.get<Row>(
      `SELECT 1 AS present FROM worship_firebase_sync_member_mappings
        WHERE source = ? AND member_label = ? AND revoked_at IS NULL LIMIT 1`,
      [source, label],
    );
    if (!row) unresolved.push(label);
  }
  return unresolved;
}

async function recordUnresolved(
  tx: PartnerSql,
  source: string,
  sequence: number,
  dbNowMs: number,
  labels: readonly string[],
): Promise<void> {
  for (const label of labels) {
    await tx.run(
      `INSERT INTO worship_firebase_sync_unresolved_names
         (id, source, member_label, first_source_sequence, last_source_sequence,
          occurrence_count, first_seen_at_ms, last_seen_at_ms)
       VALUES (?, ?, ?, ?, ?, 1, ?, ?)
       ON CONFLICT (source, member_label) DO UPDATE
         SET last_source_sequence = GREATEST(
               worship_firebase_sync_unresolved_names.last_source_sequence,
               EXCLUDED.last_source_sequence),
             occurrence_count = worship_firebase_sync_unresolved_names.occurrence_count + 1,
             last_seen_at_ms = GREATEST(
               worship_firebase_sync_unresolved_names.last_seen_at_ms,
               EXCLUDED.last_seen_at_ms)`,
      [newId("wfu"), source, label, sequence, sequence, dbNowMs, dbNowMs],
    );
  }
}

// ---------------------------------------------------------------------------
// Outcome helpers
// ---------------------------------------------------------------------------

async function conflict(
  context: RunContext,
  base: Omit<LedgerInput, "status" | "code" | "durationMs">,
  code: string,
): Promise<WorshipSyncResult> {
  await insertLedgerRow(context.tx, {
    ...base,
    status: 409,
    code,
    durationMs: context.elapsed(),
  });
  return {
    status: 409,
    code,
    receipt: receiptFor(context.payload, context.bodySha256, context.keyId, 409, code, context.elapsed()),
  };
}

/**
 * A conflict that also destroys the stage under this sequence and leaves the
 * contract's tombstone behind, so every later part for the refused identity is
 * a 409 rather than a resurrection.
 */
async function conflictWithCleanup(
  context: RunContext,
  base: Omit<LedgerInput, "status" | "code" | "durationMs">,
  code: string,
): Promise<WorshipSyncResult> {
  await cleanUpStage(
    context.tx,
    { source: base.source, sourceSequence: base.sourceSequence },
    { ...base, status: 409, code, durationMs: context.elapsed() },
  );
  return {
    status: 409,
    code,
    receipt: receiptFor(context.payload, context.bodySha256, context.keyId, 409, code, context.elapsed()),
  };
}

function succeed(
  payload: WorshipSyncPayload,
  bodySha256: string,
  keyId: string,
  status: WorshipSyncStatus,
  code: string,
  durationMs: number,
  extra: { repeated?: boolean; adopted?: boolean; serviceCount?: number; assignmentCount?: number },
): WorshipSyncResult {
  const receipt = receiptFor(payload, bodySha256, keyId, status, code, durationMs);
  receipt.repeated = extra.repeated ?? false;
  receipt.adopted = extra.adopted ?? false;
  if (extra.serviceCount !== undefined) receipt.serviceCount = extra.serviceCount;
  if (extra.assignmentCount !== undefined) receipt.assignmentCount = extra.assignmentCount;
  return { status, code, receipt };
}

// ---------------------------------------------------------------------------
// Read side, for the Administrator status surface
// ---------------------------------------------------------------------------

export interface WorshipSyncStatusSnapshot {
  source: string;
  lastAdoptedSequence: number;
  lastAdoptedMode: WorshipSyncMode | null;
  lastSnapshotId: string | null;
  lastFullSha256: string | null;
  lastAdoptedAtMs: number | null;
  serviceCount: number;
  stagedPartCount: number;
  openUnresolvedCount: number;
  /** Section 8B: which side owns the schedule right now, and at what revision. */
  authoritativeSource: WorshipAuthoritativeSource;
  authorityRevision: number;
}

/** Privacy-safe: counts, hashes, identifiers, and timing only. */
export async function getWorshipFirebaseSyncStatus(
  source: string = WORSHIP_SYNC_SOURCE,
  db: PartnerSql = getPartnerDb(),
): Promise<WorshipSyncStatusSnapshot> {
  const state = await db.get<Row>(
    `SELECT last_adopted_sequence, last_adopted_mode, last_snapshot_id,
            last_full_sha256, last_adopted_at_ms, service_count
       FROM worship_firebase_sync_state WHERE source = ?`,
    [source],
  );
  const staged = await db.get<Row>(
    `SELECT COUNT(*)::INT AS total FROM worship_firebase_sync_snapshot_parts WHERE source = ?`,
    [source],
  );
  const unresolved = await db.get<Row>(
    `SELECT COUNT(*)::INT AS total FROM worship_firebase_sync_unresolved_names
      WHERE source = ? AND resolved_at IS NULL`,
    [source],
  );
  const authority = await db.get<Row>(
    `SELECT authoritative_source, authority_revision FROM worship_authority_state
      WHERE scope = ?`,
    [WORSHIP_AUTHORITY_SCOPE],
  );
  return {
    source,
    lastAdoptedSequence: Number(state?.last_adopted_sequence ?? -1),
    lastAdoptedMode: (state?.last_adopted_mode as WorshipSyncMode | null) ?? null,
    lastSnapshotId: state?.last_snapshot_id ? String(state.last_snapshot_id) : null,
    lastFullSha256: state?.last_full_sha256 ? String(state.last_full_sha256) : null,
    lastAdoptedAtMs: state?.last_adopted_at_ms === null || state?.last_adopted_at_ms === undefined
      ? null
      : Number(state.last_adopted_at_ms),
    serviceCount: Number(state?.service_count ?? 0),
    stagedPartCount: Number(staged?.total ?? 0),
    openUnresolvedCount: Number(unresolved?.total ?? 0),
    // Firebase until the authority row says otherwise, which is also the
    // answer when the row has not been seeded yet.
    authoritativeSource: (authority?.authoritative_source === undefined ||
      authority?.authoritative_source === null
      ? "firebase"
      : String(authority.authoritative_source)) as WorshipAuthoritativeSource,
    authorityRevision: Number(authority?.authority_revision ?? 0),
  };
}
