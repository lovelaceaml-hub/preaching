import { createHash } from "node:crypto";
import { newId } from "./crypto";
import { getPartnerDb } from "./db";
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

export type MutationReservation =
  | { kind: "execute"; id: string }
  | { kind: "completed"; response: unknown };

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
    const value = existing.response_json;
    const parsed = typeof value === "string" ? JSON.parse(value) : value;
    return {
      kind: "completed",
      response:
        parsed &&
        typeof parsed === "object" &&
        (parsed as { _encryptedMinistryReplay?: unknown })._encryptedMinistryReplay === 1
          ? decryptMinistryReplay(
            parsed as EncryptedMinistryReplay,
            `idempotency:${String(existing.id)}`,
          )
          : parsed,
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
