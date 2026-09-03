/**
 * Section 8B: Vercel-side Worship service authoring and the authority
 * transition ledger.
 *
 * Three rules shape every function in this file.
 *
 * 1. Firebase owns the schedule until a reviewed transition says otherwise.
 *    While `worship_authority_state.authoritative_source` is `firebase`, a
 *    service the bridge projected is refused for mutation with 409
 *    `bridge_owned`. The bridge is one-way, so a Vercel edit to a bridged row
 *    would simply be overwritten by the next snapshot and would look, to an
 *    Administrator, like a save that silently reverted.
 *
 * 2. Nothing is destroyed. A cancel sets a state, a rollback writes a NEW
 *    version carrying an older snapshot, and `worship_service_revisions` is
 *    append-only in the database. The version history is the audit trail, so
 *    it has to survive every operation that changes what a service says.
 *
 * 3. One transaction, one client. The Postgres pool is `max: 1`. Every
 *    function here takes or opens exactly one transaction and passes that
 *    handle down; no helper reaches for `getPartnerDb()` mid-transaction and
 *    nothing runs concurrent reads.
 *
 * The authority row is locked FOR UPDATE by every mutation, which serializes
 * authored writes behind one row. That is deliberate: the write counter it
 * carries is the fuse that decides whether an authority rollback is still
 * automatic, and a counter incremented outside the lock could be lost.
 */
import {
  withPassedTransactionContext,
  type PassedTransactionContext,
} from "@/lib/partner/account-authority";
import { newId } from "@/lib/partner/crypto";
import { getPartnerDb, type PartnerSql } from "@/lib/partner/db";
import {
  beginIdempotentMutationInTransaction,
  completeIdempotentMutationInTransaction,
} from "@/lib/partner/idempotency";
import { PartnerError, type PartnerActor } from "@/lib/partner/types";

import { requireWorshipAdmin } from "./authorization";
import { getWorshipCapabilities } from "./db";
import {
  WORSHIP_SYNC_SOURCE,
  getWorshipFirebaseSyncStatus,
  type WorshipSyncStatusSnapshot,
} from "./firebase-sync";
import { audit as recordServiceAuditEvent } from "./service";
import {
  WORSHIP_AUTHORITY_SCOPE,
  WorshipDataError,
  type WorshipAuthoritativeSource,
} from "./types";

type Row = Record<string, unknown>;

/**
 * How old the last adopted Firebase snapshot may be and still count as proof
 * that both sides agree. One hour by the DATABASE clock, never the receiver's.
 */
export const WORSHIP_AUTHORITY_MAX_EVIDENCE_AGE_MS = 3_600_000;

const SERVICE_SLOTS = new Set([
  "tuesday",
  "saturday_morning",
  "saturday_afternoon",
  "saturday_evening",
  "special",
]);

/** The extra-service slot. `uniq_worship_standard_service_slot` excludes it. */
export const WORSHIP_EXTRA_SERVICE_SLOT = "special";

const SERVICE_ID_PATTERN = /^[a-z]+_[a-f0-9]{32}$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const TIME_PATTERN = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;
const TIMEZONE_PATTERN = /^[A-Za-z][A-Za-z0-9_+-]*(\/[A-Za-z0-9_+-]+){0,2}$/;
const SHA256_PATTERN = /^[a-f0-9]{64}$/;
const LIST_LIMIT = 200;
const HISTORY_LIMIT = 200;
const TRANSITION_LIMIT = 20;

export type WorshipServiceSlotValue =
  | "tuesday"
  | "saturday_morning"
  | "saturday_afternoon"
  | "saturday_evening"
  | "special";

export interface WorshipAuthoredFields {
  serviceDate: string;
  serviceSlot: WorshipServiceSlotValue;
  name: string;
  localStartTime: string;
  durationMinutes: number;
  timezone: string;
  choirSong: string | null;
}

export interface WorshipAuthoredService extends WorshipAuthoredFields {
  id: string;
  state: string;
  source: string;
  version: number;
  publishedAt: string | null;
  bridgeOwned: boolean;
}

export interface WorshipServiceRevisionRecord {
  id: string;
  serviceId: string;
  version: number;
  action: string;
  fields: WorshipAuthoredFields & { state: string };
  actorUserId: string;
  reason: string | null;
  rolledBackFromVersion: number | null;
  createdAtMs: number;
}

export interface WorshipAuthorityStateSnapshot {
  scope: string;
  authoritativeSource: WorshipAuthoritativeSource;
  authorityRevision: number;
  transitionedAtMs: number | null;
  evidenceSequence: number | null;
  evidenceFullSha256: string | null;
  vercelWriteCount: number;
  firstVercelWriteAtMs: number | null;
}

export interface WorshipAuthorityTransitionRecord {
  id: string;
  action: string;
  fromSource: WorshipAuthoritativeSource;
  toSource: WorshipAuthoritativeSource;
  fromAuthorityRevision: number;
  toAuthorityRevision: number;
  succeeded: boolean;
  outcome: string;
  reason: string;
  actorUserId: string;
  evidenceSequence: number | null;
  evidenceFullSha256: string | null;
  evidenceAdoptedAtMs: number | null;
  evidenceServiceCount: number | null;
  stagedPartCount: number | null;
  unresolvedCount: number | null;
  vercelWriteCount: number;
  decidedAtMs: number;
}

export interface WorshipAuthoringOptions {
  db?: PartnerSql;
  /** Test seam. Production always reads the database clock. */
  databaseClockMs?: (tx: PartnerSql) => Promise<number>;
}

export interface WorshipAuthoringMutationResult<T> {
  body: T;
  status: number;
  replay: boolean;
}

// ---------------------------------------------------------------------------
// Input validation. Every message is safe to show an Administrator.
// ---------------------------------------------------------------------------

function invalid(message: string): never {
  throw new WorshipDataError("invalid_request", message, 400);
}

function boundedText(
  value: unknown,
  label: string,
  min: number,
  max: number,
): string {
  if (typeof value !== "string") invalid(`Provide ${label}.`);
  const trimmed = value.trim();
  if (trimmed.length < min || trimmed.length > max) {
    invalid(`${label} must be between ${min} and ${max} characters.`);
  }
  return trimmed;
}

function optionalBoundedText(
  value: unknown,
  label: string,
  max: number,
): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") invalid(`Provide ${label}.`);
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.length > max) {
    invalid(`${label} must be ${max} characters or fewer.`);
  }
  return trimmed;
}

function serviceIdInput(value: unknown): string {
  if (typeof value !== "string" || !SERVICE_ID_PATTERN.test(value)) {
    invalid("Choose a service.");
  }
  return value;
}

function integerInput(value: unknown, label: string, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
    invalid(`${label} must be a whole number between ${min} and ${max}.`);
  }
  return value;
}

function reasonInput(value: unknown): string {
  return boundedText(value, "a reason", 1, 500);
}

/**
 * The retry key is mandatory on every authored mutation, and its absence is a
 * distinct code so a client can tell "you forgot the header" from "that key
 * was already used for different data".
 */
function idempotencyKeyInput(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new WorshipDataError(
      "idempotency_key_required",
      "This change needs an Idempotency-Key header.",
      400,
    );
  }
  return value.trim();
}

function expectedRevisionInput(value: unknown, minimum: number): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < minimum) {
    invalid("Provide the revision you are editing.");
  }
  return value;
}

function revisionMismatch(expected: number, actual: number): never {
  throw new WorshipDataError(
    "revision_mismatch",
    `This service moved to revision ${actual} while you were editing revision ${expected}. Reload and try again.`,
    409,
  );
}

function authoredFieldsInput(
  input: Record<string, unknown>,
  base?: WorshipAuthoredFields,
): WorshipAuthoredFields {
  const serviceDate =
    input.serviceDate === undefined && base
      ? base.serviceDate
      : boundedText(input.serviceDate, "the service date", 10, 10);
  if (!DATE_PATTERN.test(serviceDate)) invalid("The service date must look like 2026-09-05.");
  if (Number.isNaN(Date.parse(`${serviceDate}T00:00:00.000Z`))) {
    invalid("The service date must be a real date.");
  }

  const rawSlot =
    input.serviceSlot === undefined && base
      ? base.serviceSlot
      : boundedText(input.serviceSlot, "the service slot", 1, 40);
  if (!SERVICE_SLOTS.has(rawSlot)) {
    invalid("Choose a supported service slot.");
  }

  const name =
    input.name === undefined && base ? base.name : boundedText(input.name, "the worship label", 2, 120);

  const localStartTime =
    input.localStartTime === undefined && base
      ? base.localStartTime
      : boundedText(input.localStartTime, "the start time", 5, 5);
  if (!TIME_PATTERN.test(localStartTime)) invalid("The start time must look like 09:00.");

  const durationMinutes =
    input.durationMinutes === undefined && base
      ? base.durationMinutes
      : integerInput(input.durationMinutes, "The duration", 15, 480);

  const timezone =
    input.timezone === undefined
      ? (base?.timezone ?? "America/Los_Angeles")
      : boundedText(input.timezone, "the timezone", 1, 64);
  if (!TIMEZONE_PATTERN.test(timezone)) invalid("Choose a supported timezone.");

  const choirSong =
    input.choirSong === undefined && base
      ? base.choirSong
      : optionalBoundedText(input.choirSong, "the choir song", 128);

  return {
    serviceDate,
    serviceSlot: rawSlot as WorshipServiceSlotValue,
    name,
    localStartTime,
    durationMinutes,
    timezone,
    choirSong,
  };
}

// ---------------------------------------------------------------------------
// Small database helpers. Each takes the handle it runs on.
// ---------------------------------------------------------------------------

async function defaultDatabaseClockMs(tx: PartnerSql): Promise<number> {
  const row = await tx.get<Row>(
    `SELECT (EXTRACT(EPOCH FROM clock_timestamp()) * 1000)::BIGINT AS now_ms`,
  );
  return Number(row?.now_ms ?? 0);
}

function dateOnly(value: unknown): string {
  const text = String(value);
  return DATE_PATTERN.test(text) ? text : new Date(text).toISOString().slice(0, 10);
}

function nullableIso(value: unknown): string | null {
  return value === null || value === undefined ? null : new Date(String(value)).toISOString();
}

function nullableNumber(value: unknown): number | null {
  return value === null || value === undefined ? null : Number(value);
}

const SERVICE_COLUMNS = `id, service_date::TEXT AS service_date, service_slot, name,
  to_char(local_start_time, 'HH24:MI') AS local_start_time, duration_minutes,
  timezone, state, source, version, choir_song, published_at`;

function serviceFromRow(row: Row, bridgeOwned: boolean): WorshipAuthoredService {
  return {
    id: String(row.id),
    serviceDate: dateOnly(row.service_date),
    serviceSlot: String(row.service_slot) as WorshipServiceSlotValue,
    name: String(row.name),
    localStartTime: String(row.local_start_time),
    durationMinutes: Number(row.duration_minutes),
    timezone: String(row.timezone),
    choirSong: row.choir_song === null || row.choir_song === undefined ? null : String(row.choir_song),
    state: String(row.state),
    source: String(row.source),
    version: Number(row.version),
    publishedAt: nullableIso(row.published_at),
    bridgeOwned,
  };
}

function authoredFieldsOf(service: WorshipAuthoredService): WorshipAuthoredFields {
  return {
    serviceDate: service.serviceDate,
    serviceSlot: service.serviceSlot,
    name: service.name,
    localStartTime: service.localStartTime,
    durationMinutes: service.durationMinutes,
    timezone: service.timezone,
    choirSong: service.choirSong,
  };
}

/**
 * The bridge projection is keyed by (source, service_id). A Vercel service id
 * is an app id and cannot collide with a Firebase one, but the check is made
 * across every source rather than only the current one: refusing more widely
 * is the fail-closed direction.
 */
/**
 * `uniq_worship_standard_service_slot` allows one service per date and slot for
 * every slot except `special`, which is how an extra service is represented.
 * Left unmapped, a second regular service for the same morning surfaced as an
 * opaque driver error rather than as the ordinary, expected refusal it is.
 *
 * The throw rolls the transaction back with everything it touched, including
 * the idempotency reservation, exactly as every other refusal here does.
 */
function isUniqueSlotViolation(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const code = (error as { code?: unknown }).code;
  if (code !== "23505") {
    // PGlite surfaces the SQLSTATE inconsistently across driver versions, so
    // the constraint name in the message is checked as well rather than
    // trusting one channel.
    const message = error instanceof Error ? error.message : String(error);
    if (!/duplicate key value violates unique constraint/i.test(message)) return false;
    return /uniq_worship_standard_service_slot/i.test(message);
  }
  const constraint = String((error as { constraint?: unknown }).constraint ?? "");
  const message = error instanceof Error ? error.message : String(error);
  return (
    constraint === "uniq_worship_standard_service_slot" ||
    /uniq_worship_standard_service_slot/i.test(message)
  );
}

async function isBridgeOwned(tx: PartnerSql, serviceId: string): Promise<boolean> {
  const row = await tx.get<Row>(
    `SELECT 1 AS present FROM worship_firebase_sync_services
      WHERE service_id = ? LIMIT 1`,
    [serviceId],
  );
  return row !== undefined;
}

async function lockAuthorityState(
  tx: PartnerSql,
): Promise<WorshipAuthorityStateSnapshot> {
  const row = await tx.get<Row>(
    `SELECT scope, authoritative_source, authority_revision, transitioned_at_ms,
            evidence_sequence, evidence_full_sha256, vercel_write_count,
            first_vercel_write_at_ms
       FROM worship_authority_state WHERE scope = ? FOR UPDATE`,
    [WORSHIP_AUTHORITY_SCOPE],
  );
  if (!row) {
    throw new WorshipDataError(
      "authority_state_missing",
      "The Worship authority record is not available.",
      503,
    );
  }
  return authorityFromRow(row);
}

function authorityFromRow(row: Row): WorshipAuthorityStateSnapshot {
  return {
    scope: String(row.scope),
    authoritativeSource: String(row.authoritative_source) as WorshipAuthoritativeSource,
    authorityRevision: Number(row.authority_revision),
    transitionedAtMs: nullableNumber(row.transitioned_at_ms),
    evidenceSequence: nullableNumber(row.evidence_sequence),
    evidenceFullSha256:
      row.evidence_full_sha256 === null || row.evidence_full_sha256 === undefined
        ? null
        : String(row.evidence_full_sha256),
    vercelWriteCount: Number(row.vercel_write_count),
    firstVercelWriteAtMs: nullableNumber(row.first_vercel_write_at_ms),
  };
}

/**
 * Every successful Vercel-authored mutation moves this counter, which counts
 * writes in the CURRENT authority epoch and is reset to zero by each accepted
 * transition. Once it is above zero an authority rollback stops being
 * automatic, which is the plan's rule read exactly: reversible only before any
 * SUBSEQUENT Vercel-authored write. A lifetime counter would read the rule too
 * broadly, letting one routine pre-cutover edit against a service the bridge
 * never owned freeze a rollback that has nothing to reconcile.
 */
async function recordVercelWrite(tx: PartnerSql, nowMs: number): Promise<void> {
  await tx.run(
    `UPDATE worship_authority_state
        SET vercel_write_count = vercel_write_count + 1,
            first_vercel_write_at_ms = COALESCE(first_vercel_write_at_ms, ?),
            updated_at = CURRENT_TIMESTAMP
      WHERE scope = ?`,
    [nowMs, WORSHIP_AUTHORITY_SCOPE],
  );
}

async function writeRevision(
  tx: PartnerSql,
  input: {
    serviceId: string;
    version: number;
    action: "create" | "edit" | "publish" | "cancel" | "rollback";
    fields: WorshipAuthoredFields & { state: string };
    actorUserId: string;
    reason: string | null;
    rolledBackFromVersion: number | null;
    createdAtMs: number;
  },
): Promise<string> {
  const id = newId("wsr");
  await tx.run(
    `INSERT INTO worship_service_revisions
       (id, service_id, version, action, fields, actor_user_id, reason,
        rolled_back_from_version, created_at_ms)
     VALUES (?, ?, ?, ?, ?::JSONB, ?, ?, ?, ?)`,
    [
      id,
      input.serviceId,
      input.version,
      input.action,
      JSON.stringify(input.fields),
      input.actorUserId,
      input.reason,
      input.rolledBackFromVersion,
      input.createdAtMs,
    ],
  );
  return id;
}

/**
 * Section 8B writes the same worship_audit_events rows the rest of the Worship
 * service layer does, so it calls that module's own `audit` helper rather than
 * keeping a second copy of it. These records are not department-scoped: a
 * service and the schedule authority belong to the whole congregation, so the
 * department id is always null here.
 */
async function audit(
  tx: PartnerSql,
  input: {
    actorUserId: string;
    action: string;
    resourceType: string;
    resourceId: string;
    before?: unknown;
    after?: unknown;
    reason?: string | null;
  },
): Promise<void> {
  await recordServiceAuditEvent(tx, { ...input, departmentId: null });
}

async function loadService(
  tx: PartnerSql,
  serviceId: string,
  forUpdate: boolean,
): Promise<WorshipAuthoredService> {
  const row = await tx.get<Row>(
    `SELECT ${SERVICE_COLUMNS} FROM worship_services WHERE id = ?${forUpdate ? " FOR UPDATE" : ""}`,
    [serviceId],
  );
  if (!row) {
    throw new WorshipDataError("not_found", "That service could not be found.", 404);
  }
  return serviceFromRow(row, await isBridgeOwned(tx, serviceId));
}

/**
 * The bridge is one-way. While Firebase is authoritative, a projected service
 * belongs to it, and a Vercel write to that row would be silently reverted by
 * the next adopted snapshot.
 */
function requireVercelWritable(
  authority: WorshipAuthorityStateSnapshot,
  bridgeOwned: boolean,
): void {
  if (authority.authoritativeSource === "firebase" && bridgeOwned) {
    throw new WorshipDataError(
      "bridge_owned",
      "Firebase still owns this service. Complete the authority transition before editing it here.",
      409,
    );
  }
}

function requireNotCancelled(service: WorshipAuthoredService): void {
  if (service.state === "cancelled") {
    throw new WorshipDataError(
      "service_cancelled",
      "This service is cancelled. Create a new service instead.",
      409,
    );
  }
}

// ---------------------------------------------------------------------------
// The shared mutation envelope
// ---------------------------------------------------------------------------

interface MutationContext {
  tx: PassedTransactionContext;
  nowMs: number;
  authority: WorshipAuthorityStateSnapshot;
}

/**
 * One transaction per mutation: authorize, reserve the retry key, do the work,
 * store the response. A refusal thrown anywhere inside rolls the whole thing
 * back including the reservation, so a rejected attempt never burns a key.
 */
async function runAuthoredMutation<T>(
  actor: PartnerActor,
  options: WorshipAuthoringOptions,
  operation: string,
  idempotencyKeyValue: unknown,
  fingerprint: unknown,
  work: (context: MutationContext) => Promise<{ body: T; status: number }>,
): Promise<WorshipAuthoringMutationResult<T>> {
  const key = idempotencyKeyInput(idempotencyKeyValue);
  const db = options.db ?? getPartnerDb();
  const clock = options.databaseClockMs ?? defaultDatabaseClockMs;
  return withPassedTransactionContext(db, async (tx) => {
    requireWorshipAdmin(await getWorshipCapabilities(actor.user.id, tx));
    const reservation = await beginIdempotentMutationInTransaction(tx, {
      actorUserId: actor.user.id,
      operation,
      keyValue: key,
      fingerprint,
    });
    if (reservation.kind === "completed") {
      return {
        body: reservation.response as T,
        status: reservation.responseStatus,
        replay: true,
      };
    }
    const nowMs = await clock(tx);
    const authority = await lockAuthorityState(tx);
    const result = await work({ tx, nowMs, authority });
    await completeIdempotentMutationInTransaction(tx, reservation.id, result.body, {
      responseStatus: result.status,
    });
    return { body: result.body, status: result.status, replay: false };
  });
}

// ---------------------------------------------------------------------------
// Create
// ---------------------------------------------------------------------------

export interface WorshipAuthoredServiceResponse {
  service: WorshipAuthoredService;
  authority: WorshipAuthorityStateSnapshot;
}

export async function createWorshipAuthoredService(
  actor: PartnerActor,
  input: Record<string, unknown>,
  idempotencyKeyValue: unknown,
  options: WorshipAuthoringOptions = {},
): Promise<WorshipAuthoringMutationResult<WorshipAuthoredServiceResponse>> {
  // A service that does not exist yet has no version, so the only coherent
  // expectation a caller can present is zero. Requiring it keeps the contract
  // uniform across every mutation instead of carving out an exception.
  const expectedRevision = expectedRevisionInput(input.expectedRevision, 0);
  if (expectedRevision !== 0) revisionMismatch(expectedRevision, 0);
  const fields = authoredFieldsInput(input);
  const reason = optionalBoundedText(input.reason, "a reason", 500);
  return runAuthoredMutation(
    actor,
    options,
    "worship_service_create",
    idempotencyKeyValue,
    { ...fields, reason },
    async ({ tx, nowMs, authority }) => {
      const id = newId("wsvc");
      try {
        await tx.run(
          `INSERT INTO worship_services
             (id, service_date, service_slot, name, local_start_time, duration_minutes,
              timezone, state, source, version, choir_song, created_by_user_id,
              created_at, updated_at)
           VALUES (?, ?::DATE, ?, ?, ?::TIME, ?, ?, 'draft', 'generated', 1, ?, ?,
                   CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
          [
            id,
            fields.serviceDate,
            fields.serviceSlot,
            fields.name,
            fields.localStartTime,
            fields.durationMinutes,
            fields.timezone,
            fields.choirSong,
            actor.user.id,
          ],
        );
      } catch (error) {
        if (!isUniqueSlotViolation(error)) throw error;
        throw new WorshipDataError(
          "service_slot_taken",
          "That date already has a service in this slot. Edit the existing one, or add an extra service instead.",
          409,
        );
      }
      const service = await loadService(tx, id, false);
      await writeRevision(tx, {
        serviceId: id,
        version: 1,
        action: "create",
        fields: { ...authoredFieldsOf(service), state: service.state },
        actorUserId: actor.user.id,
        reason,
        rolledBackFromVersion: null,
        createdAtMs: nowMs,
      });
      await audit(tx, {
        actorUserId: actor.user.id,
        action: "worship_service_created",
        resourceType: "worship_service",
        resourceId: id,
        after: { ...authoredFieldsOf(service), state: service.state, version: 1 },
        reason,
      });
      await recordVercelWrite(tx, nowMs);
      return {
        body: {
          service,
          authority: {
            ...authority,
            vercelWriteCount: authority.vercelWriteCount + 1,
            firstVercelWriteAtMs: authority.firstVercelWriteAtMs ?? nowMs,
          },
        },
        status: 201,
      };
    },
  );
}

// ---------------------------------------------------------------------------
// Edit
// ---------------------------------------------------------------------------

export async function editWorshipAuthoredService(
  actor: PartnerActor,
  serviceIdValue: unknown,
  input: Record<string, unknown>,
  idempotencyKeyValue: unknown,
  options: WorshipAuthoringOptions = {},
): Promise<WorshipAuthoringMutationResult<WorshipAuthoredServiceResponse>> {
  const serviceId = serviceIdInput(serviceIdValue);
  const expectedRevision = expectedRevisionInput(input.expectedRevision, 1);
  const reason = optionalBoundedText(input.reason, "a reason", 500);
  return runAuthoredMutation(
    actor,
    options,
    "worship_service_edit",
    idempotencyKeyValue,
    {
      serviceId,
      expectedRevision,
      reason,
      serviceDate: input.serviceDate ?? null,
      serviceSlot: input.serviceSlot ?? null,
      name: input.name ?? null,
      localStartTime: input.localStartTime ?? null,
      durationMinutes: input.durationMinutes ?? null,
      timezone: input.timezone ?? null,
      choirSong: input.choirSong ?? null,
    },
    async ({ tx, nowMs, authority }) => {
      const current = await loadService(tx, serviceId, true);
      requireVercelWritable(authority, current.bridgeOwned);
      requireNotCancelled(current);
      if (current.version !== expectedRevision) {
        revisionMismatch(expectedRevision, current.version);
      }
      const fields = authoredFieldsInput(input, authoredFieldsOf(current));
      // A published service that changes says so; a draft stays a draft.
      const nextState = current.state === "published" ? "changed" : current.state;
      const nextVersion = current.version + 1;
      await tx.run(
        `UPDATE worship_services
            SET service_date = ?::DATE, service_slot = ?, name = ?,
                local_start_time = ?::TIME, duration_minutes = ?, timezone = ?,
                choir_song = ?, state = ?, version = ?, updated_at = CURRENT_TIMESTAMP
          WHERE id = ? AND version = ?`,
        [
          fields.serviceDate,
          fields.serviceSlot,
          fields.name,
          fields.localStartTime,
          fields.durationMinutes,
          fields.timezone,
          fields.choirSong,
          nextState,
          nextVersion,
          serviceId,
          current.version,
        ],
      );
      const service = await loadService(tx, serviceId, false);
      await writeRevision(tx, {
        serviceId,
        version: nextVersion,
        action: "edit",
        fields: { ...authoredFieldsOf(service), state: service.state },
        actorUserId: actor.user.id,
        reason,
        rolledBackFromVersion: null,
        createdAtMs: nowMs,
      });
      await audit(tx, {
        actorUserId: actor.user.id,
        action: "worship_service_edited",
        resourceType: "worship_service",
        resourceId: serviceId,
        before: { ...authoredFieldsOf(current), state: current.state, version: current.version },
        after: { ...authoredFieldsOf(service), state: service.state, version: nextVersion },
        reason,
      });
      await recordVercelWrite(tx, nowMs);
      return {
        body: {
          service,
          authority: {
            ...authority,
            vercelWriteCount: authority.vercelWriteCount + 1,
            firstVercelWriteAtMs: authority.firstVercelWriteAtMs ?? nowMs,
          },
        },
        status: 200,
      };
    },
  );
}

// ---------------------------------------------------------------------------
// Publish
// ---------------------------------------------------------------------------

export async function publishWorshipAuthoredService(
  actor: PartnerActor,
  serviceIdValue: unknown,
  input: Record<string, unknown>,
  idempotencyKeyValue: unknown,
  options: WorshipAuthoringOptions = {},
): Promise<WorshipAuthoringMutationResult<WorshipAuthoredServiceResponse>> {
  const serviceId = serviceIdInput(serviceIdValue);
  const expectedRevision = expectedRevisionInput(input.expectedRevision, 1);
  const reason = optionalBoundedText(input.reason, "a reason", 500);
  return runAuthoredMutation(
    actor,
    options,
    "worship_service_publish",
    idempotencyKeyValue,
    { serviceId, expectedRevision, reason },
    async ({ tx, nowMs, authority }) => {
      const current = await loadService(tx, serviceId, true);
      requireVercelWritable(authority, current.bridgeOwned);
      requireNotCancelled(current);
      if (current.version !== expectedRevision) {
        revisionMismatch(expectedRevision, current.version);
      }
      // Publishing something already published, with nothing edited since, is
      // a no-op rather than a new version. Without this a client that retried
      // a publish under a fresh key, or an Administrator who pressed the
      // button twice, walked the version forward and wrote a revision and an
      // audit row describing a change that did not happen, which is exactly
      // the noise the history exists to keep out.
      const lastPublished = await tx.get<Row>(
        `SELECT MAX(version) AS version FROM worship_service_revisions
          WHERE service_id = ? AND action = 'publish'`,
        [serviceId],
      );
      if (
        current.state === "published" &&
        lastPublished?.version !== null &&
        lastPublished?.version !== undefined &&
        Number(lastPublished.version) === current.version
      ) {
        return { body: { service: current, authority }, status: 200 };
      }
      const nextVersion = current.version + 1;
      await tx.run(
        `UPDATE worship_services
            SET state = 'published', published_at = CURRENT_TIMESTAMP,
                published_by_user_id = ?, version = ?, updated_at = CURRENT_TIMESTAMP
          WHERE id = ? AND version = ?`,
        [actor.user.id, nextVersion, serviceId, current.version],
      );
      const service = await loadService(tx, serviceId, false);
      await writeRevision(tx, {
        serviceId,
        version: nextVersion,
        action: "publish",
        fields: { ...authoredFieldsOf(service), state: service.state },
        actorUserId: actor.user.id,
        reason,
        rolledBackFromVersion: null,
        createdAtMs: nowMs,
      });
      await audit(tx, {
        actorUserId: actor.user.id,
        action: "worship_service_published",
        resourceType: "worship_service",
        resourceId: serviceId,
        before: { state: current.state, version: current.version },
        after: { state: service.state, version: nextVersion },
        reason,
      });
      await recordVercelWrite(tx, nowMs);
      return {
        body: {
          service,
          authority: {
            ...authority,
            vercelWriteCount: authority.vercelWriteCount + 1,
            firstVercelWriteAtMs: authority.firstVercelWriteAtMs ?? nowMs,
          },
        },
        status: 200,
      };
    },
  );
}

// ---------------------------------------------------------------------------
// Cancel
// ---------------------------------------------------------------------------

export async function cancelWorshipAuthoredService(
  actor: PartnerActor,
  serviceIdValue: unknown,
  input: Record<string, unknown>,
  idempotencyKeyValue: unknown,
  options: WorshipAuthoringOptions = {},
): Promise<WorshipAuthoringMutationResult<WorshipAuthoredServiceResponse>> {
  const serviceId = serviceIdInput(serviceIdValue);
  const expectedRevision = expectedRevisionInput(input.expectedRevision, 1);
  const reason = reasonInput(input.reason);
  return runAuthoredMutation(
    actor,
    options,
    "worship_service_cancel",
    idempotencyKeyValue,
    { serviceId, expectedRevision, reason },
    async ({ tx, nowMs, authority }) => {
      const current = await loadService(tx, serviceId, true);
      requireVercelWritable(authority, current.bridgeOwned);
      requireNotCancelled(current);
      if (current.version !== expectedRevision) {
        revisionMismatch(expectedRevision, current.version);
      }
      const nextVersion = current.version + 1;
      // The row survives. Cancellation is a state, so the schedule keeps its
      // history and a member who saw the service can still be told it is off.
      await tx.run(
        `UPDATE worship_services
            SET state = 'cancelled', version = ?, updated_at = CURRENT_TIMESTAMP
          WHERE id = ? AND version = ?`,
        [nextVersion, serviceId, current.version],
      );
      const service = await loadService(tx, serviceId, false);
      await writeRevision(tx, {
        serviceId,
        version: nextVersion,
        action: "cancel",
        fields: { ...authoredFieldsOf(service), state: service.state },
        actorUserId: actor.user.id,
        reason,
        rolledBackFromVersion: null,
        createdAtMs: nowMs,
      });
      await audit(tx, {
        actorUserId: actor.user.id,
        action: "worship_service_cancelled",
        resourceType: "worship_service",
        resourceId: serviceId,
        before: { state: current.state, version: current.version },
        after: { state: service.state, version: nextVersion },
        reason,
      });
      await recordVercelWrite(tx, nowMs);
      return {
        body: {
          service,
          authority: {
            ...authority,
            vercelWriteCount: authority.vercelWriteCount + 1,
            firstVercelWriteAtMs: authority.firstVercelWriteAtMs ?? nowMs,
          },
        },
        status: 200,
      };
    },
  );
}

// ---------------------------------------------------------------------------
// Rollback to a prior revision
// ---------------------------------------------------------------------------

export async function rollbackWorshipAuthoredService(
  actor: PartnerActor,
  serviceIdValue: unknown,
  input: Record<string, unknown>,
  idempotencyKeyValue: unknown,
  options: WorshipAuthoringOptions = {},
): Promise<WorshipAuthoringMutationResult<WorshipAuthoredServiceResponse>> {
  const serviceId = serviceIdInput(serviceIdValue);
  const expectedRevision = expectedRevisionInput(input.expectedRevision, 1);
  const targetRevision = expectedRevisionInput(input.targetRevision, 1);
  const reason = reasonInput(input.reason);
  return runAuthoredMutation(
    actor,
    options,
    "worship_service_rollback",
    idempotencyKeyValue,
    { serviceId, expectedRevision, targetRevision, reason },
    async ({ tx, nowMs, authority }) => {
      const current = await loadService(tx, serviceId, true);
      requireVercelWritable(authority, current.bridgeOwned);
      if (current.version !== expectedRevision) {
        revisionMismatch(expectedRevision, current.version);
      }
      if (targetRevision >= current.version) {
        throw new WorshipDataError(
          "invalid_rollback_target",
          "Choose a revision earlier than the current one.",
          400,
        );
      }
      const snapshot = await tx.get<Row>(
        `SELECT fields FROM worship_service_revisions
          WHERE service_id = ? AND version = ?`,
        [serviceId, targetRevision],
      );
      if (!snapshot) {
        throw new WorshipDataError(
          "revision_not_found",
          "That revision is not in this service's history.",
          404,
        );
      }
      const raw = (
        typeof snapshot.fields === "string" ? JSON.parse(snapshot.fields) : snapshot.fields
      ) as Record<string, unknown>;
      // The snapshot is re-validated rather than trusted: it was written by an
      // older version of this module and is being turned back into a live row.
      const fields = authoredFieldsInput(raw, authoredFieldsOf(current));
      const nextVersion = current.version + 1;
      // A rollback restores the AUTHORED fields only. Lifecycle state is left
      // alone on purpose: restoring it would silently un-cancel a cancelled
      // service or re-publish one an Administrator had taken back, neither of
      // which is what "roll back the schedule text" means.
      await tx.run(
        `UPDATE worship_services
            SET service_date = ?::DATE, service_slot = ?, name = ?,
                local_start_time = ?::TIME, duration_minutes = ?, timezone = ?,
                choir_song = ?, version = ?, updated_at = CURRENT_TIMESTAMP
          WHERE id = ? AND version = ?`,
        [
          fields.serviceDate,
          fields.serviceSlot,
          fields.name,
          fields.localStartTime,
          fields.durationMinutes,
          fields.timezone,
          fields.choirSong,
          nextVersion,
          serviceId,
          current.version,
        ],
      );
      const service = await loadService(tx, serviceId, false);
      await writeRevision(tx, {
        serviceId,
        version: nextVersion,
        action: "rollback",
        fields: { ...authoredFieldsOf(service), state: service.state },
        actorUserId: actor.user.id,
        reason,
        rolledBackFromVersion: targetRevision,
        createdAtMs: nowMs,
      });
      await audit(tx, {
        actorUserId: actor.user.id,
        action: "worship_service_rolled_back",
        resourceType: "worship_service",
        resourceId: serviceId,
        before: { ...authoredFieldsOf(current), version: current.version },
        after: {
          ...authoredFieldsOf(service),
          version: nextVersion,
          rolledBackFromVersion: targetRevision,
        },
        reason,
      });
      await recordVercelWrite(tx, nowMs);
      return {
        body: {
          service,
          authority: {
            ...authority,
            vercelWriteCount: authority.vercelWriteCount + 1,
            firstVercelWriteAtMs: authority.firstVercelWriteAtMs ?? nowMs,
          },
        },
        status: 200,
      };
    },
  );
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

export interface WorshipBridgeService {
  serviceId: string;
  serviceDate: string;
  serviceTime: string;
  serviceLabel: string;
  worshipLabel: string;
  choirSong: string | null;
  adoptedSequence: number;
  adoptedAtMs: number;
}

export interface WorshipAuthoredServiceListing {
  authority: WorshipAuthorityStateSnapshot;
  services: WorshipAuthoredService[];
  bridgeServices: WorshipBridgeService[];
}

/**
 * Privacy: neither list carries a member label. The bridge's assignment names
 * live in worship_firebase_sync_assignments, which is deliberately not joined
 * here, and worship_assignments is not read either.
 */
export async function listWorshipAuthoredServices(
  actor: PartnerActor,
  options: WorshipAuthoringOptions = {},
): Promise<WorshipAuthoredServiceListing> {
  const db = options.db ?? getPartnerDb();
  return db.transaction(async (tx) => {
    requireWorshipAdmin(await getWorshipCapabilities(actor.user.id, tx));
    const authorityRow = await tx.get<Row>(
      `SELECT scope, authoritative_source, authority_revision, transitioned_at_ms,
              evidence_sequence, evidence_full_sha256, vercel_write_count,
              first_vercel_write_at_ms
         FROM worship_authority_state WHERE scope = ?`,
      [WORSHIP_AUTHORITY_SCOPE],
    );
    if (!authorityRow) {
      throw new WorshipDataError(
        "authority_state_missing",
        "The Worship authority record is not available.",
        503,
      );
    }
    const bridgeIdRows = await tx.all<Row>(
      `SELECT DISTINCT service_id FROM worship_firebase_sync_services`,
    );
    const bridgeIds = new Set(bridgeIdRows.map((row) => String(row.service_id)));
    const serviceRows = await tx.all<Row>(
      `SELECT ${SERVICE_COLUMNS} FROM worship_services
        ORDER BY service_date DESC, local_start_time DESC, id
        LIMIT ${LIST_LIMIT}`,
    );
    const bridgeRows = await tx.all<Row>(
      `SELECT service_id, service_date::TEXT AS service_date, service_time,
              service_label, worship_label, choir_song, adopted_sequence, adopted_at_ms
         FROM worship_firebase_sync_services
        WHERE source = ?
        ORDER BY ordinal
        LIMIT ${LIST_LIMIT}`,
      [WORSHIP_SYNC_SOURCE],
    );
    return {
      authority: authorityFromRow(authorityRow),
      services: serviceRows.map((row) => serviceFromRow(row, bridgeIds.has(String(row.id)))),
      bridgeServices: bridgeRows.map((row) => ({
        serviceId: String(row.service_id),
        serviceDate: dateOnly(row.service_date),
        serviceTime: String(row.service_time),
        serviceLabel: String(row.service_label),
        worshipLabel: String(row.worship_label),
        choirSong:
          row.choir_song === null || row.choir_song === undefined ? null : String(row.choir_song),
        adoptedSequence: Number(row.adopted_sequence),
        adoptedAtMs: Number(row.adopted_at_ms),
      })),
    };
  });
}

export interface WorshipAuthoredAuditEntry {
  id: string;
  action: string;
  actorUserId: string | null;
  reason: string | null;
  createdAt: string;
}

export interface WorshipAuthoredServiceDetail {
  service: WorshipAuthoredService;
  authority: WorshipAuthorityStateSnapshot;
  history: WorshipServiceRevisionRecord[];
  auditEvents: WorshipAuthoredAuditEntry[];
}

export async function getWorshipAuthoredService(
  actor: PartnerActor,
  serviceIdValue: unknown,
  options: WorshipAuthoringOptions = {},
): Promise<WorshipAuthoredServiceDetail> {
  const serviceId = serviceIdInput(serviceIdValue);
  const db = options.db ?? getPartnerDb();
  return db.transaction(async (tx) => {
    requireWorshipAdmin(await getWorshipCapabilities(actor.user.id, tx));
    const authorityRow = await tx.get<Row>(
      `SELECT scope, authoritative_source, authority_revision, transitioned_at_ms,
              evidence_sequence, evidence_full_sha256, vercel_write_count,
              first_vercel_write_at_ms
         FROM worship_authority_state WHERE scope = ?`,
      [WORSHIP_AUTHORITY_SCOPE],
    );
    if (!authorityRow) {
      throw new WorshipDataError(
        "authority_state_missing",
        "The Worship authority record is not available.",
        503,
      );
    }
    const service = await loadService(tx, serviceId, false);
    const revisionRows = await tx.all<Row>(
      `SELECT id, service_id, version, action, fields, actor_user_id, reason,
              rolled_back_from_version, created_at_ms
         FROM worship_service_revisions
        WHERE service_id = ?
        ORDER BY version DESC
        LIMIT ${HISTORY_LIMIT}`,
      [serviceId],
    );
    const auditRows = await tx.all<Row>(
      `SELECT id, action, actor_user_id, reason, created_at
         FROM worship_audit_events
        WHERE resource_type = 'worship_service' AND resource_id = ?
        ORDER BY created_at DESC, id
        LIMIT ${HISTORY_LIMIT}`,
      [serviceId],
    );
    return {
      service,
      authority: authorityFromRow(authorityRow),
      history: revisionRows.map((row) => ({
        id: String(row.id),
        serviceId: String(row.service_id),
        version: Number(row.version),
        action: String(row.action),
        fields: (typeof row.fields === "string"
          ? JSON.parse(row.fields)
          : row.fields) as WorshipAuthoredFields & { state: string },
        actorUserId: String(row.actor_user_id),
        reason: row.reason === null || row.reason === undefined ? null : String(row.reason),
        rolledBackFromVersion: nullableNumber(row.rolled_back_from_version),
        createdAtMs: Number(row.created_at_ms),
      })),
      auditEvents: auditRows.map((row) => ({
        id: String(row.id),
        action: String(row.action),
        actorUserId:
          row.actor_user_id === null || row.actor_user_id === undefined
            ? null
            : String(row.actor_user_id),
        reason: row.reason === null || row.reason === undefined ? null : String(row.reason),
        createdAt: new Date(String(row.created_at)).toISOString(),
      })),
    };
  });
}

export interface WorshipAuthorityStatus {
  authority: WorshipAuthorityStateSnapshot;
  sync: WorshipSyncStatusSnapshot;
  maxEvidenceAgeMs: number;
  databaseNowMs: number;
  evidenceAgeMs: number | null;
  transitions: WorshipAuthorityTransitionRecord[];
}

export async function getWorshipAuthorityStatus(
  actor: PartnerActor,
  options: WorshipAuthoringOptions = {},
): Promise<WorshipAuthorityStatus> {
  const db = options.db ?? getPartnerDb();
  const clock = options.databaseClockMs ?? defaultDatabaseClockMs;
  return db.transaction(async (tx) => {
    requireWorshipAdmin(await getWorshipCapabilities(actor.user.id, tx));
    const authorityRow = await tx.get<Row>(
      `SELECT scope, authoritative_source, authority_revision, transitioned_at_ms,
              evidence_sequence, evidence_full_sha256, vercel_write_count,
              first_vercel_write_at_ms
         FROM worship_authority_state WHERE scope = ?`,
      [WORSHIP_AUTHORITY_SCOPE],
    );
    if (!authorityRow) {
      throw new WorshipDataError(
        "authority_state_missing",
        "The Worship authority record is not available.",
        503,
      );
    }
    const sync = await getWorshipFirebaseSyncStatus(WORSHIP_SYNC_SOURCE, tx);
    const nowMs = await clock(tx);
    const transitionRows = await tx.all<Row>(
      `SELECT id, action, from_source, to_source, from_authority_revision,
              to_authority_revision, succeeded, outcome, reason, actor_user_id,
              evidence_sequence, evidence_full_sha256, evidence_adopted_at_ms,
              evidence_service_count, staged_part_count, unresolved_count,
              vercel_write_count, decided_at_ms
         FROM worship_authority_transitions
        WHERE scope = ?
        ORDER BY decided_at_ms DESC, id DESC
        LIMIT ${TRANSITION_LIMIT}`,
      [WORSHIP_AUTHORITY_SCOPE],
    );
    return {
      authority: authorityFromRow(authorityRow),
      sync,
      maxEvidenceAgeMs: WORSHIP_AUTHORITY_MAX_EVIDENCE_AGE_MS,
      databaseNowMs: nowMs,
      evidenceAgeMs: sync.lastAdoptedAtMs === null ? null : nowMs - sync.lastAdoptedAtMs,
      transitions: transitionRows.map(transitionFromRow),
    };
  });
}

function transitionFromRow(row: Row): WorshipAuthorityTransitionRecord {
  return {
    id: String(row.id),
    action: String(row.action),
    fromSource: String(row.from_source) as WorshipAuthoritativeSource,
    toSource: String(row.to_source) as WorshipAuthoritativeSource,
    fromAuthorityRevision: Number(row.from_authority_revision),
    toAuthorityRevision: Number(row.to_authority_revision),
    succeeded: row.succeeded === true || row.succeeded === 1 || row.succeeded === "1",
    outcome: String(row.outcome),
    reason: String(row.reason),
    actorUserId: String(row.actor_user_id),
    evidenceSequence: nullableNumber(row.evidence_sequence),
    evidenceFullSha256:
      row.evidence_full_sha256 === null || row.evidence_full_sha256 === undefined
        ? null
        : String(row.evidence_full_sha256),
    evidenceAdoptedAtMs: nullableNumber(row.evidence_adopted_at_ms),
    evidenceServiceCount: nullableNumber(row.evidence_service_count),
    stagedPartCount: nullableNumber(row.staged_part_count),
    unresolvedCount: nullableNumber(row.unresolved_count),
    vercelWriteCount: Number(row.vercel_write_count),
    decidedAtMs: Number(row.decided_at_ms),
  };
}

// ---------------------------------------------------------------------------
// The authority transition
// ---------------------------------------------------------------------------

export interface WorshipAuthorityTransitionResult {
  authority: WorshipAuthorityStateSnapshot;
  transition: WorshipAuthorityTransitionRecord;
}

interface TransitionLedgerInput {
  action: "transition_to_vercel" | "rollback_to_firebase";
  fromSource: WorshipAuthoritativeSource;
  toSource: WorshipAuthoritativeSource;
  fromAuthorityRevision: number;
  toAuthorityRevision: number;
  succeeded: boolean;
  outcome: string;
  reason: string;
  actorUserId: string;
  evidenceSequence: number | null;
  evidenceFullSha256: string | null;
  evidenceAdoptedAtMs: number | null;
  evidenceServiceCount: number | null;
  stagedPartCount: number | null;
  unresolvedCount: number | null;
  vercelWriteCount: number;
  decidedAtMs: number;
}

async function appendTransition(
  tx: PartnerSql,
  input: TransitionLedgerInput,
): Promise<WorshipAuthorityTransitionRecord> {
  const id = newId("wat");
  await tx.run(
    `INSERT INTO worship_authority_transitions
       (id, scope, action, from_source, to_source, from_authority_revision,
        to_authority_revision, succeeded, outcome, reason, actor_user_id,
        evidence_sequence, evidence_full_sha256, evidence_adopted_at_ms,
        evidence_service_count, staged_part_count, unresolved_count,
        vercel_write_count, decided_at_ms)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      WORSHIP_AUTHORITY_SCOPE,
      input.action,
      input.fromSource,
      input.toSource,
      input.fromAuthorityRevision,
      input.toAuthorityRevision,
      input.succeeded,
      input.outcome,
      input.reason,
      input.actorUserId,
      input.evidenceSequence,
      input.evidenceFullSha256,
      input.evidenceAdoptedAtMs,
      input.evidenceServiceCount,
      input.stagedPartCount,
      input.unresolvedCount,
      input.vercelWriteCount,
      input.decidedAtMs,
    ],
  );
  return {
    id,
    action: input.action,
    fromSource: input.fromSource,
    toSource: input.toSource,
    fromAuthorityRevision: input.fromAuthorityRevision,
    toAuthorityRevision: input.toAuthorityRevision,
    succeeded: input.succeeded,
    outcome: input.outcome,
    reason: input.reason,
    actorUserId: input.actorUserId,
    evidenceSequence: input.evidenceSequence,
    evidenceFullSha256: input.evidenceFullSha256,
    evidenceAdoptedAtMs: input.evidenceAdoptedAtMs,
    evidenceServiceCount: input.evidenceServiceCount,
    stagedPartCount: input.stagedPartCount,
    unresolvedCount: input.unresolvedCount,
    vercelWriteCount: input.vercelWriteCount,
    decidedAtMs: input.decidedAtMs,
  };
}

const REFUSAL_MESSAGES: Readonly<Record<string, string>> = {
  parity_evidence_stale:
    "The last adopted Firebase snapshot is older than the freshness window. Run a final sync, then transition.",
  parity_evidence_mismatch:
    "The parity evidence you presented does not match the last adopted snapshot. Reload the status and try again.",
  staged_parts_open:
    "A multipart snapshot is still staged. Let it finish or expire before transitioning.",
  unresolved_names_open:
    "Unresolved member names are still queued. Resolve them before transitioning.",
  authority_revision_mismatch:
    "The authority record moved while you were reviewing it. Reload the status and try again.",
  authority_already_vercel: "Vercel is already the schedule authority.",
  authority_already_firebase: "Firebase is already the schedule authority.",
  authority_frozen_reconcile_required:
    "A Vercel-authored change has already landed, so an automatic rollback is no longer safe. Reconcile the two sides instead.",
};

function refusalMessage(code: string): string {
  return REFUSAL_MESSAGES[code] ?? "The authority change was refused.";
}

/**
 * Move the schedule authority from Firebase to Vercel.
 *
 * The transition is granted only against CURRENT parity evidence that the
 * caller has actually seen: the sequence and full hash it presents must equal
 * the locked sync-state row, nothing may be mid-flight, and the adoption must
 * be recent by the database clock. Both the acceptance and every refusal are
 * appended to the ledger inside this transaction, which is why a refusal is
 * evaluated and returned rather than thrown out of it.
 */
export async function transitionWorshipAuthority(
  actor: PartnerActor,
  input: Record<string, unknown>,
  options: WorshipAuthoringOptions & { maxEvidenceAgeMs?: number } = {},
): Promise<WorshipAuthorityTransitionResult> {
  const reason = reasonInput(input.reason);
  const expectedAuthorityRevision = expectedRevisionInput(input.expectedAuthorityRevision, 0);
  const expectedLastAdoptedSequence = integerInput(
    input.expectedLastAdoptedSequence,
    "The expected last adopted sequence",
    -1,
    9007199254740991,
  );
  const expectedFullSha256 = boundedText(input.expectedFullSha256, "the snapshot hash", 64, 64);
  if (!SHA256_PATTERN.test(expectedFullSha256)) {
    invalid("The snapshot hash must be 64 lowercase hexadecimal characters.");
  }
  const maxAgeMs = options.maxEvidenceAgeMs ?? WORSHIP_AUTHORITY_MAX_EVIDENCE_AGE_MS;
  const db = options.db ?? getPartnerDb();
  const clock = options.databaseClockMs ?? defaultDatabaseClockMs;

  const outcome = await db.transaction(async (tx) => {
    requireWorshipAdmin(await getWorshipCapabilities(actor.user.id, tx));
    const nowMs = await clock(tx);
    const authority = await lockAuthorityState(tx);
    // The sync-state row is locked too, so an adoption cannot land between the
    // parity check and the authority flip.
    const syncRow = await tx.get<Row>(
      `SELECT last_adopted_sequence, last_full_sha256, last_adopted_at_ms, service_count
         FROM worship_firebase_sync_state WHERE source = ? FOR UPDATE`,
      [WORSHIP_SYNC_SOURCE],
    );
    const lastAdoptedSequence = Number(syncRow?.last_adopted_sequence ?? -1);
    const lastFullSha256 =
      syncRow?.last_full_sha256 === null || syncRow?.last_full_sha256 === undefined
        ? null
        : String(syncRow.last_full_sha256);
    const lastAdoptedAtMs = nullableNumber(syncRow?.last_adopted_at_ms);
    const evidenceServiceCount = Number(syncRow?.service_count ?? 0);
    const stagedRow = await tx.get<Row>(
      `SELECT COUNT(*)::INT AS total FROM worship_firebase_sync_snapshot_parts WHERE source = ?`,
      [WORSHIP_SYNC_SOURCE],
    );
    const stagedPartCount = Number(stagedRow?.total ?? 0);
    const unresolvedRow = await tx.get<Row>(
      `SELECT COUNT(*)::INT AS total FROM worship_firebase_sync_unresolved_names
        WHERE source = ? AND resolved_at IS NULL`,
      [WORSHIP_SYNC_SOURCE],
    );
    const unresolvedCount = Number(unresolvedRow?.total ?? 0);

    const evidence = {
      evidenceSequence: lastAdoptedSequence,
      evidenceFullSha256: lastFullSha256,
      evidenceAdoptedAtMs: lastAdoptedAtMs,
      evidenceServiceCount,
      stagedPartCount,
      unresolvedCount,
    };
    const base = {
      action: "transition_to_vercel" as const,
      reason,
      actorUserId: actor.user.id,
      vercelWriteCount: authority.vercelWriteCount,
      decidedAtMs: nowMs,
      ...evidence,
    };

    const refuse = async (code: string) =>
      ({
        refused: code,
        transition: await appendTransition(tx, {
          ...base,
          fromSource: authority.authoritativeSource,
          toSource: authority.authoritativeSource,
          fromAuthorityRevision: authority.authorityRevision,
          toAuthorityRevision: authority.authorityRevision,
          succeeded: false,
          outcome: code,
        }),
        authority,
      });

    if (authority.authorityRevision !== expectedAuthorityRevision) {
      return refuse("authority_revision_mismatch");
    }
    if (authority.authoritativeSource === "vercel") {
      return refuse("authority_already_vercel");
    }
    if (stagedPartCount > 0) return refuse("staged_parts_open");
    if (unresolvedCount > 0) return refuse("unresolved_names_open");
    if (
      lastAdoptedSequence !== expectedLastAdoptedSequence ||
      lastFullSha256 === null ||
      lastFullSha256 !== expectedFullSha256
    ) {
      return refuse("parity_evidence_mismatch");
    }
    if (lastAdoptedAtMs === null || nowMs - lastAdoptedAtMs > maxAgeMs) {
      return refuse("parity_evidence_stale");
    }

    const nextRevision = authority.authorityRevision + 1;
    // The move starts a new authority epoch, so the write fuse starts over.
    // `transitioned_at_ms` is the epoch start, and the ledger row appended
    // just below keeps the outgoing epoch's count as evidence.
    await tx.run(
      `UPDATE worship_authority_state
          SET authoritative_source = 'vercel', authority_revision = ?,
              transitioned_at_ms = ?, evidence_sequence = ?, evidence_full_sha256 = ?,
              vercel_write_count = 0, first_vercel_write_at_ms = NULL,
              updated_at = CURRENT_TIMESTAMP
        WHERE scope = ? AND authority_revision = ?`,
      [
        nextRevision,
        nowMs,
        lastAdoptedSequence,
        lastFullSha256,
        WORSHIP_AUTHORITY_SCOPE,
        authority.authorityRevision,
      ],
    );
    const transition = await appendTransition(tx, {
      ...base,
      fromSource: "firebase",
      toSource: "vercel",
      fromAuthorityRevision: authority.authorityRevision,
      toAuthorityRevision: nextRevision,
      succeeded: true,
      outcome: "transitioned",
    });
    await audit(tx, {
      actorUserId: actor.user.id,
      action: "worship_authority_transitioned",
      resourceType: "worship_authority",
      resourceId: WORSHIP_AUTHORITY_SCOPE,
      before: { authoritativeSource: "firebase", authorityRevision: authority.authorityRevision },
      after: {
        authoritativeSource: "vercel",
        authorityRevision: nextRevision,
        evidenceSequence: lastAdoptedSequence,
        evidenceFullSha256: lastFullSha256,
      },
      reason,
    });
    return {
      refused: null,
      transition,
      authority: {
        ...authority,
        authoritativeSource: "vercel" as WorshipAuthoritativeSource,
        authorityRevision: nextRevision,
        transitionedAtMs: nowMs,
        evidenceSequence: lastAdoptedSequence,
        evidenceFullSha256: lastFullSha256,
        vercelWriteCount: 0,
        firstVercelWriteAtMs: null,
      },
    };
  });

  if (outcome.refused) {
    throw new WorshipDataError(outcome.refused, refusalMessage(outcome.refused), 409);
  }
  return { authority: outcome.authority, transition: outcome.transition };
}

/**
 * Move the schedule authority back to Firebase.
 *
 * Permitted only while no Vercel-authored write has landed SINCE the
 * transition. After one has, the two sides genuinely disagree and reverting
 * would discard the newer of them, so the answer is a freeze and a
 * reconciliation rather than a rollback. Writes made before the transition do
 * not count: the bridge was authoritative then, and its next snapshot already
 * carried the agreed picture.
 */
export async function rollbackWorshipAuthority(
  actor: PartnerActor,
  input: Record<string, unknown>,
  options: WorshipAuthoringOptions = {},
): Promise<WorshipAuthorityTransitionResult> {
  const reason = reasonInput(input.reason);
  const expectedAuthorityRevision = expectedRevisionInput(input.expectedAuthorityRevision, 0);
  const db = options.db ?? getPartnerDb();
  const clock = options.databaseClockMs ?? defaultDatabaseClockMs;

  const outcome = await db.transaction(async (tx) => {
    requireWorshipAdmin(await getWorshipCapabilities(actor.user.id, tx));
    const nowMs = await clock(tx);
    const authority = await lockAuthorityState(tx);
    const base = {
      action: "rollback_to_firebase" as const,
      reason,
      actorUserId: actor.user.id,
      evidenceSequence: authority.evidenceSequence,
      evidenceFullSha256: authority.evidenceFullSha256,
      evidenceAdoptedAtMs: null,
      evidenceServiceCount: null,
      stagedPartCount: null,
      unresolvedCount: null,
      vercelWriteCount: authority.vercelWriteCount,
      decidedAtMs: nowMs,
    };
    const refuse = async (code: string) =>
      ({
        refused: code,
        transition: await appendTransition(tx, {
          ...base,
          fromSource: authority.authoritativeSource,
          toSource: authority.authoritativeSource,
          fromAuthorityRevision: authority.authorityRevision,
          toAuthorityRevision: authority.authorityRevision,
          succeeded: false,
          outcome: code,
        }),
        authority,
      });

    if (authority.authorityRevision !== expectedAuthorityRevision) {
      return refuse("authority_revision_mismatch");
    }
    if (authority.authoritativeSource === "firebase") {
      return refuse("authority_already_firebase");
    }
    // Epoch-scoped: this counts only the writes made since the transition to
    // Vercel, so an edit made while Firebase was still authoritative does not
    // freeze the rollback. One write under the CURRENT authority does, because
    // reverting would then discard a change only this side has seen.
    if (authority.vercelWriteCount > 0) {
      return refuse("authority_frozen_reconcile_required");
    }

    const nextRevision = authority.authorityRevision + 1;
    await tx.run(
      `UPDATE worship_authority_state
          SET authoritative_source = 'firebase', authority_revision = ?,
              transitioned_at_ms = ?, vercel_write_count = 0,
              first_vercel_write_at_ms = NULL, updated_at = CURRENT_TIMESTAMP
        WHERE scope = ? AND authority_revision = ?`,
      [nextRevision, nowMs, WORSHIP_AUTHORITY_SCOPE, authority.authorityRevision],
    );
    const transition = await appendTransition(tx, {
      ...base,
      fromSource: "vercel",
      toSource: "firebase",
      fromAuthorityRevision: authority.authorityRevision,
      toAuthorityRevision: nextRevision,
      succeeded: true,
      outcome: "rolled_back",
    });
    await audit(tx, {
      actorUserId: actor.user.id,
      action: "worship_authority_rolled_back",
      resourceType: "worship_authority",
      resourceId: WORSHIP_AUTHORITY_SCOPE,
      before: { authoritativeSource: "vercel", authorityRevision: authority.authorityRevision },
      after: { authoritativeSource: "firebase", authorityRevision: nextRevision },
      reason,
    });
    return {
      refused: null,
      transition,
      authority: {
        ...authority,
        authoritativeSource: "firebase" as WorshipAuthoritativeSource,
        authorityRevision: nextRevision,
        transitionedAtMs: nowMs,
        vercelWriteCount: 0,
        firstVercelWriteAtMs: null,
      },
    };
  });

  if (outcome.refused) {
    throw new WorshipDataError(outcome.refused, refusalMessage(outcome.refused), 409);
  }
  return { authority: outcome.authority, transition: outcome.transition };
}

/** Re-exported so route handlers do not have to import the partner module. */
export { PartnerError };
