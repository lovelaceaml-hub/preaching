import { createHash } from "node:crypto";
import { newId } from "./crypto";
import { getPartnerDb } from "./db";
import {
  asPassedTransactionContext,
  type PassedTransactionContext,
} from "./account-authority";
import { PartnerError } from "./types";
import {
  decryptMinistryReplay,
  encryptMinistryReplay,
  type EncryptedMinistryReplay,
} from "./ministry-crypto";

type Row = Record<string, unknown>;

function keyHash(key: string): Buffer {
  return createHash("sha256").update(key, "utf8").digest();
}

function canonicalFingerprintValue(value: unknown): string {
  if (value === null) return "null";
  if (typeof value === "string") return JSON.stringify(value);
  if (typeof value === "number" || typeof value === "boolean") return JSON.stringify(value);
  if (value instanceof Uint8Array) return JSON.stringify(Buffer.from(value).toString("base64"));
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalFingerprintValue(item)).join(",")}]`;
  }
  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .sort(([left], [right]) => left.localeCompare(right));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonicalFingerprintValue(item)}`).join(",")}}`;
  }
  throw new TypeError("The idempotency fingerprint contains an unsupported value.");
}

export function requestFingerprintHash(value: unknown): Buffer {
  if (value instanceof Uint8Array) {
    if (value.byteLength !== 32) {
      throw new PartnerError("invalid_request_fingerprint", "The request fingerprint must be 32 bytes.");
    }
    return Buffer.from(value);
  }
  const serialized = canonicalFingerprintValue(value);
  return createHash("sha256").update(serialized, "utf8").digest();
}

function sameBytes(left: unknown, right: Buffer): boolean {
  return left instanceof Uint8Array && Buffer.from(left).equals(right);
}

function parseStoredResponse(value: unknown, id: string): unknown {
  const parsed = typeof value === "string" ? JSON.parse(value) : value;
  return parsed &&
    typeof parsed === "object" &&
    (parsed as { _encryptedMinistryReplay?: unknown })._encryptedMinistryReplay === 1
    ? decryptMinistryReplay(
      parsed as EncryptedMinistryReplay,
      `idempotency:${id}`,
    )
    : parsed;
}

export type MutationReservation =
  | { kind: "execute"; id: string }
  | { kind: "completed"; response: unknown; responseStatus: number };

export type TransactionMutationInput = Readonly<{
  actorUserId: string;
  operation: string;
  keyValue: string;
  fingerprint: unknown;
}>;

function transactionMutationArgs(
  inputOrActor: TransactionMutationInput | string,
  operation?: string,
  keyValue?: string,
  fingerprint?: unknown,
): TransactionMutationInput {
  if (typeof inputOrActor === "object") return inputOrActor;
  if (!operation || !keyValue || fingerprint === undefined) {
    throw new PartnerError("invalid_request_fingerprint", "The transaction idempotency input is incomplete.");
  }
  return { actorUserId: inputOrActor, operation, keyValue, fingerprint };
}

/**
 * Reserve a mutation using only the transaction callback client. The branded
 * check runs before any SQL so a pool cannot be acquired through this helper.
 */
export async function beginIdempotentMutationInTransaction(
  tx: PassedTransactionContext,
  input: TransactionMutationInput,
): Promise<MutationReservation>;
export async function beginIdempotentMutationInTransaction(
  tx: PassedTransactionContext,
  actorUserId: string,
  operation: string,
  keyValue: string,
  fingerprint: unknown,
): Promise<MutationReservation>;
export async function beginIdempotentMutationInTransaction(
  tx: PassedTransactionContext,
  inputOrActor: TransactionMutationInput | string,
  operation?: string,
  keyValue?: string,
  fingerprint?: unknown,
): Promise<MutationReservation> {
  const context = asPassedTransactionContext(tx);
  if (context.dialect !== "postgres") {
    throw new PartnerError(
      "idempotency_unavailable",
      "Transaction idempotency requires the PostgreSQL foundation.",
      503,
    );
  }
  const input = transactionMutationArgs(inputOrActor, operation, keyValue, fingerprint);
  const key = input.keyValue.trim();
  if (key.length < 8 || key.length > 200 || !/^[A-Za-z0-9._:-]+$/.test(key)) {
    throw new PartnerError("invalid_idempotency_key", "The retry key is invalid.");
  }
  const actorUserId = input.actorUserId.trim();
  const operationName = input.operation.trim();
  if (!actorUserId || !operationName) {
    throw new PartnerError("invalid_request", "The transaction idempotency input is incomplete.");
  }
  const fingerprintHash = requestFingerprintHash(input.fingerprint);
  const id = newId("mut");
  const createdAt = new Date().toISOString();
  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  await context.run(
    `DELETE FROM partner_mutation_requests
      WHERE expires_at <= ? AND state IN ('completed', 'failed')`,
    [createdAt],
  );
  const inserted = await context.run(
    `INSERT INTO partner_mutation_requests
      (id, actor_user_id, operation, idempotency_key_hash, request_fingerprint_hash,
       state, created_at, updated_at, expires_at)
     VALUES (?, ?, ?, ?, ?, 'processing', ?, ?, ?)
     ON CONFLICT(actor_user_id, operation, idempotency_key_hash) DO NOTHING`,
    [id, actorUserId, operationName, keyHash(key), fingerprintHash, createdAt, createdAt, expiresAt],
  );
  if (inserted.changes === 1) return { kind: "execute", id };
  const existing = await context.get<Row>(
    `SELECT id, state, response_json, response_status, request_fingerprint_hash, expires_at
       FROM partner_mutation_requests
      WHERE actor_user_id = ? AND operation = ? AND idempotency_key_hash = ?`,
    [actorUserId, operationName, keyHash(key)],
  );
  if (!existing) throw new PartnerError("mutation_retry", "Retry the change.", 409);
  if (!sameBytes(existing.request_fingerprint_hash, fingerprintHash)) {
    throw new PartnerError(
      "idempotency_conflict",
      "That retry key was already used for different request data.",
      409,
    );
  }
  if (existing.state === "completed") {
    return {
      kind: "completed",
      response: parseStoredResponse(existing.response_json, String(existing.id)),
      responseStatus: Number(existing.response_status ?? 200),
    };
  }
  if (existing.state === "failed") {
    const reclaimed = await context.run(
      `UPDATE partner_mutation_requests
          SET state = 'processing', error_code = NULL, response_json = NULL,
              response_status = NULL, updated_at = ?
        WHERE id = ? AND state = 'failed'`,
      [createdAt, existing.id],
    );
    if (reclaimed.changes === 1) return { kind: "execute", id: String(existing.id) };
  }
  throw new PartnerError(
    "mutation_in_progress",
    "That change is already being processed. Wait a moment, then retry.",
    409,
  );
}

export const beginTransactionIdempotentMutation = beginIdempotentMutationInTransaction;
export const beginIdempotentMutationTx = beginIdempotentMutationInTransaction;

function serializeSafeResponse(response: unknown): string {
  let serialized: string;
  try {
    serialized = JSON.stringify(response);
  } catch {
    throw new PartnerError("invalid_mutation_response", "The mutation response cannot be stored.");
  }
  if (serialized === undefined || serialized.length > 65536) {
    throw new PartnerError("invalid_mutation_response", "The mutation response cannot be stored.");
  }
  return serialized;
}

export async function completeIdempotentMutationInTransaction(
  tx: PassedTransactionContext,
  id: string,
  response: unknown,
  options: { encryptResponse?: boolean; responseStatus?: number } = {},
): Promise<void> {
  const context = asPassedTransactionContext(tx);
  const responseStatus = options.responseStatus ?? 200;
  if (!Number.isInteger(responseStatus) || responseStatus < 100 || responseStatus > 599) {
    throw new PartnerError("invalid_mutation_response", "The mutation response status is invalid.");
  }
  const storedResponse = options.encryptResponse
    ? encryptMinistryReplay(response, `idempotency:${id}`)
    : response;
  const completed = await context.run(
    `UPDATE partner_mutation_requests
        SET state = 'completed', response_json = ?, response_status = ?, updated_at = ?
      WHERE id = ? AND state = 'processing'`,
    [serializeSafeResponse(storedResponse), responseStatus, new Date().toISOString(), id],
  );
  if (completed.changes !== 1) {
    throw new Error("Mutation completion reservation was unavailable.");
  }
}

export const completeTransactionIdempotentMutation = completeIdempotentMutationInTransaction;
export const completeIdempotentMutationTx = completeIdempotentMutationInTransaction;

export async function failIdempotentMutationInTransaction(
  tx: PassedTransactionContext,
  id: string,
  code: string,
): Promise<void> {
  const context = asPassedTransactionContext(tx);
  const failed = await context.run(
    `UPDATE partner_mutation_requests
        SET state = 'failed', error_code = ?, updated_at = ?
      WHERE id = ? AND state = 'processing'`,
    [code.slice(0, 80), new Date().toISOString(), id],
  );
  if (failed.changes !== 1) {
    throw new Error("Mutation failure reservation was unavailable.");
  }
}

export const failTransactionIdempotentMutation = failIdempotentMutationInTransaction;
export const failIdempotentMutationTx = failIdempotentMutationInTransaction;

export async function beginIdempotentMutation(
  actorUserId: string,
  operation: string,
  keyValue: string,
): Promise<MutationReservation> {
  const key = keyValue.trim();
  if (key.length < 8 || key.length > 200 || !/^[A-Za-z0-9._:-]+$/.test(key)) {
    throw new PartnerError("invalid_idempotency_key", "The retry key is invalid.");
  }
  const db = getPartnerDb();
  const id = newId("mut");
  const createdAt = new Date().toISOString();
  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  await db.run(
    `DELETE FROM partner_mutation_requests
      WHERE expires_at <= ? AND state IN ('completed', 'failed')`,
    [createdAt],
  );
  const inserted = await db.run(
    `INSERT INTO partner_mutation_requests
      (id, actor_user_id, operation, idempotency_key_hash, state,
       created_at, updated_at, expires_at)
     VALUES (?, ?, ?, ?, 'processing', ?, ?, ?)
     ON CONFLICT(actor_user_id, operation, idempotency_key_hash) DO NOTHING`,
    [id, actorUserId, operation, keyHash(key), createdAt, createdAt, expiresAt],
  );
  if (inserted.changes === 1) return { kind: "execute", id };
  const existing = await db.get<Row>(
    `SELECT id, state, response_json, expires_at
       FROM partner_mutation_requests
      WHERE actor_user_id = ? AND operation = ? AND idempotency_key_hash = ?`,
    [actorUserId, operation, keyHash(key)],
  );
  if (!existing) throw new PartnerError("mutation_retry", "Retry the change.", 409);
  if (existing.state === "completed") {
    return {
      kind: "completed",
      response: parseStoredResponse(existing.response_json, String(existing.id)),
      responseStatus: Number(existing.response_status ?? 200),
    };
  }
  if (existing.state === "failed") {
    const reclaimed = await db.run(
      `UPDATE partner_mutation_requests
          SET state = 'processing', error_code = NULL, updated_at = ?
        WHERE id = ? AND state = 'failed'`,
      [createdAt, existing.id],
    );
    if (reclaimed.changes === 1) {
      return { kind: "execute", id: String(existing.id) };
    }
  }
  if (
    existing.state === "processing"
    && existing.expires_at
    && new Date(String(existing.expires_at)).getTime() <= Date.now()
  ) {
    throw new PartnerError(
      "mutation_status_unknown",
      "This older change may already have finished. Refresh and confirm the saved result before starting it again.",
      409,
    );
  }
  throw new PartnerError(
    "mutation_in_progress",
    "That change is already being processed. Wait a moment, then retry.",
    409,
  );
}

export async function completeIdempotentMutation(
  id: string,
  response: unknown,
  options: { encryptResponse?: boolean } = {},
): Promise<void> {
  const storedResponse = options.encryptResponse
    ? encryptMinistryReplay(response, `idempotency:${id}`)
    : response;
  const completed = await getPartnerDb().run(
    `UPDATE partner_mutation_requests
        SET state = 'completed', response_json = ?, updated_at = ?
      WHERE id = ? AND state = 'processing'`,
    [JSON.stringify(storedResponse), new Date().toISOString(), id],
  );
  if (completed.changes !== 1) {
    throw new Error("Mutation completion reservation was unavailable.");
  }
}

export async function failIdempotentMutation(id: string, code: string): Promise<void> {
  const failed = await getPartnerDb().run(
    `UPDATE partner_mutation_requests
        SET state = 'failed', error_code = ?, updated_at = ?
      WHERE id = ? AND state = 'processing'`,
    [code.slice(0, 80), new Date().toISOString(), id],
  );
  if (failed.changes !== 1) {
    throw new Error("Mutation failure reservation was unavailable.");
  }
}
