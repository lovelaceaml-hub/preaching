import "server-only";

import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { after } from "next/server";

import {
  assertPartnerOutboxEnqueueInput,
  deriveVersionedPartnerToken,
  type PartnerOutboxEnqueueInput,
  type PartnerOutboxEvent,
  type PartnerTokenPurpose,
} from "./account-contracts";
import { asPassedTransactionContext, type PassedTransactionContext } from "./account-authority";
import { getPartnerDb, type PartnerSql } from "./db";
import { publicOrigin, sendTransactionalEmailDetailed } from "./email-delivery";
import { PartnerError } from "./types";
import { bytea, nullableBytea } from "./bytea";

type Row = Record<string, unknown>;

const DEFAULT_BATCH_SIZE = 25;
const DEFAULT_TIME_BUDGET_MS = 60_000;

function keyFromEnv(name: string, fallbackName: string): Buffer {
  const encoded = process.env[name] ?? process.env[fallbackName];
  if (encoded) {
    const key = Buffer.from(encoded.trim(), "base64");
    if (key.length >= 32) return key;
  }
  if (process.env.NODE_ENV === "production") {
    throw new PartnerError("outbox_unavailable", "Email delivery is temporarily unavailable.", 503);
  }
  return Buffer.alloc(32, 29);
}

function outboxEncryptionKey(): Buffer {
  return keyFromEnv("PARTNER_OUTBOX_ENCRYPTION_KEY_V1", "PARTNER_EMAIL_ENCRYPTION_KEY_V1");
}

function tokenDerivationKey(): Buffer {
  return keyFromEnv("PARTNER_EMAIL_TOKEN_KEY_V1", "PARTNER_EMAIL_LOOKUP_KEY");
}

function now(): string {
  return new Date().toISOString();
}

function hash(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

export interface EncryptedOutboxRecipient {
  ciphertext: Buffer;
  iv: Buffer;
  tag: Buffer;
  keyId: string;
}

/** Encrypt the destination before the outbox row is created. */
export function encryptOutboxRecipient(recipient: string, context: string): EncryptedOutboxRecipient {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", outboxEncryptionKey(), iv);
  cipher.setAAD(Buffer.from(`lv-zion-outbox-recipient:v1:${context}`, "utf8"));
  const ciphertext = Buffer.concat([cipher.update(recipient), cipher.final()]);
  return { ciphertext, iv, tag: cipher.getAuthTag(), keyId: "outbox-email-v1" };
}

function decryptOutboxRecipient(row: Row): string {
  const ciphertext = toBuffer(row.recipient_ciphertext);
  const iv = toBuffer(row.recipient_iv);
  const tag = toBuffer(row.recipient_tag);
  const context = String(row.workflow_reference ?? "");
  if (!ciphertext.length || iv.length !== 12 || tag.length !== 16 || !context) {
    throw new PartnerError("outbox_material_missing", "Outbox delivery material is unavailable.", 500);
  }
  const decipher = createDecipheriv("aes-256-gcm", outboxEncryptionKey(), iv);
  decipher.setAAD(Buffer.from(`lv-zion-outbox-recipient:v1:${context}`, "utf8"));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
}

function toBuffer(value: unknown): Buffer {
  if (Buffer.isBuffer(value)) return value;
  if (value instanceof Uint8Array) return Buffer.from(value);
  if (typeof value === "string" && value.startsWith("\\x")) return Buffer.from(value.slice(2), "hex");
  if (typeof value === "string") return Buffer.from(value, "base64");
  return Buffer.alloc(0);
}

function jsonPayload(input: PartnerOutboxEnqueueInput): string {
  return JSON.stringify(input.payload ?? {});
}

/** Enqueue only inside a branded, passed transaction context. */
export async function enqueuePartnerOutbox(
  transaction: PassedTransactionContext,
  input: PartnerOutboxEnqueueInput,
): Promise<string> {
  const tx = asPassedTransactionContext(transaction);
  const checked = assertPartnerOutboxEnqueueInput(input);
  const id = checked.id ?? `out_${randomBytes(16).toString("hex")}`;
  const inserted = await tx.run(
    `INSERT INTO partner_outbox
      (id, user_id, dedupe_hash, event_type, template, state,
       recipient_ciphertext, recipient_iv, recipient_tag, recipient_key_id,
       workflow_reference, token_reference, token_hash, token_key_id, token_purpose,
       payload, attempts, available_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'queued', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?::jsonb, 0, CURRENT_TIMESTAMP, ?, ?)
     ON CONFLICT (user_id, dedupe_hash) DO NOTHING`,
    [
      id,
      checked.userId,
      bytea(checked.dedupeHash),
      checked.event,
      checked.template,
      bytea(checked.recipientCiphertext),
      bytea(checked.recipientIv),
      bytea(checked.recipientTag),
      checked.recipientKeyId,
      checked.workflowReference,
      checked.tokenReference ?? null,
      nullableBytea(checked.tokenHash),
      checked.tokenKeyId ?? null,
      checked.tokenPurpose ?? null,
      jsonPayload(checked),
      now(),
      now(),
    ],
  );
  if (inserted.changes > 0) return id;
  const existing = await tx.get<Row>(
    "SELECT id FROM partner_outbox WHERE user_id = ? AND dedupe_hash = ?",
    [checked.userId, bytea(checked.dedupeHash)],
  );
  if (!existing?.id) throw new PartnerError("outbox_enqueue_failed", "Email delivery could not be queued.", 503);
  return String(existing.id);
}

export const enqueueOutbox = enqueuePartnerOutbox;

function eventSubject(event: PartnerOutboxEvent): string {
  switch (event) {
    case "email_verification_initial":
    case "email_verification_resend": return "Confirm your LV Zion email address";
    case "password_reset_request": return "Reset your LV Zion password";
    case "password_reset_completed": return "Your LV Zion password was changed";
    case "email_change_old_approval": return "Approve your LV Zion email change";
    case "email_change_new_verification": return "Confirm your new LV Zion email address";
    case "email_change_completed_old_notice":
    case "email_change_completed_new_notice": return "Your LV Zion email address was changed";
    case "email_address_claim_notice": return "LV Zion email address notice";
    case "account_recovery": return "Recover your LV Zion account";
    case "account_lifecycle_notice": return "LV Zion account notice";
  }
}

function eventLink(event: PartnerOutboxEvent, token: string | null): string {
  const base = publicOrigin();
  if (event === "account_recovery") return `${base}/partner/recover#${token ?? ""}`;
  if (event === "email_change_old_approval") return `${base}/partner/email#${token ?? ""}`;
  if (event === "email_change_new_verification") return `${base}/partner/email#${token ?? ""}`;
  if (event === "password_reset_request") return `${base}/partner/recover#${token ?? ""}`;
  if (event === "email_verification_initial" || event === "email_verification_resend") {
    return `${base}/partner/email#${token ?? ""}`;
  }
  return base;
}

function messageFor(row: Row, recipient: string): { to: string; subject: string; text: string } {
  const event = String(row.event_type) as PartnerOutboxEvent;
  const tokenReference = row.token_reference ? String(row.token_reference) : null;
  let token: string | null = null;
  if (tokenReference) {
    const purpose = String(row.token_purpose) as PartnerTokenPurpose;
    token = deriveVersionedPartnerToken(tokenDerivationKey(), purpose, tokenReference);
  }
  const link = eventLink(event, token);
  const text = token
    ? `Use this LV Zion link to continue: ${link}\n\nThis link expires soon. If you did not request it, you can ignore this message.`
    : "This is a security notice from LV Zion. If you did not request it, contact your coordinator.";
  return { to: recipient, subject: eventSubject(event), text };
}

function safeErrorCode(status: number | null, outcome: string): string {
  if (status === 429) return "provider_rate_limited";
  if (status !== null && status >= 500) return "provider_server_error";
  if (status !== null && status >= 400) return "provider_rejected";
  if (outcome === "unconfigured") return "provider_unconfigured";
  if (outcome === "timeout") return "provider_timeout";
  if (outcome === "network_error") return "provider_network_error";
  return "provider_failed";
}

async function markSending(db: PartnerSql, claim: Row): Promise<Row | null> {
  return db.transaction(async (rawTx) => {
    const tx = rawTx;
    const row = await tx.get<Row>(
      "SELECT * FROM partner_outbox WHERE id = ? FOR UPDATE",
      [claim.id],
    );
    if (!row || String(row.state) !== "claimed") return null;
    const owner = String(claim.claim_owner);
    const claimHash = toBuffer(claim.claim_token_hash);
    if (String(row.claim_owner) !== owner || !timingSafeEqual(toBuffer(row.claim_token_hash), claimHash)) return null;
    await tx.run(
      `UPDATE partner_outbox SET state = 'sending', attempts = attempts + 1,
         sending_at = CURRENT_TIMESTAMP, last_attempt_at = CURRENT_TIMESTAMP
       WHERE id = ?`,
      [claim.id],
    );
    return { ...row, state: "sending", attempts: Number(row.attempts ?? 0) + 1 };
  });
}

async function completeSending(db: PartnerSql, row: Row, result: { outcome: string; status: number | null }): Promise<void> {
  const attempts = Number(row.attempts ?? 1);
  const outcome = result.outcome;
  const accepted = outcome === "sent" && result.status !== null && result.status >= 200 && result.status < 300;
  const retryable = outcome === "unconfigured" || result.status === 429 || (result.status !== null && result.status >= 500)
    || outcome === "timeout" || outcome === "network_error";
  await db.transaction(async (rawTx) => {
    const tx = rawTx;
    const current = await tx.get<Row>("SELECT state FROM partner_outbox WHERE id = ? FOR UPDATE", [row.id]);
    if (!current || String(current.state) !== "sending") return;
    if (accepted) {
      await tx.run(
        `UPDATE partner_outbox SET state = 'accepted', next_attempt_at = NULL,
           recipient_ciphertext = NULL, recipient_iv = NULL, recipient_tag = NULL,
           recipient_key_id = NULL, token_reference = NULL, token_hash = NULL,
           token_key_id = NULL, token_purpose = NULL, payload = '{}'::jsonb
         WHERE id = ?`,
        [row.id],
      );
    } else if (outcome === "timeout" || outcome === "network_error") {
      await tx.run(
        `UPDATE partner_outbox SET state = 'unknown', next_attempt_at = NULL,
           recipient_ciphertext = NULL, recipient_iv = NULL, recipient_tag = NULL,
           recipient_key_id = NULL, token_reference = NULL, token_hash = NULL,
           token_key_id = NULL, token_purpose = NULL, payload = '{}'::jsonb,
           last_error_code = ?, sanitized_error = ? WHERE id = ?`,
        [safeErrorCode(result.status, outcome), "Delivery status could not be confirmed.", row.id],
      );
    } else if (retryable && attempts < 5) {
      await tx.run(
        `UPDATE partner_outbox SET state = 'retry_wait',
           next_attempt_at = last_attempt_at + (CASE attempts WHEN 1 THEN INTERVAL '1 minute' WHEN 2 THEN INTERVAL '2 minutes' WHEN 3 THEN INTERVAL '5 minutes' WHEN 4 THEN INTERVAL '10 minutes' END),
           last_error_code = ?, sanitized_error = ?
         WHERE id = ?`,
        [safeErrorCode(result.status, outcome), "Delivery will be retried.", row.id],
      );
    } else if (retryable && attempts >= 5) {
      await tx.run(
        `UPDATE partner_outbox SET state = 'failed', next_attempt_at = NULL,
           recipient_ciphertext = NULL, recipient_iv = NULL, recipient_tag = NULL,
           recipient_key_id = NULL, token_reference = NULL, token_hash = NULL,
           token_key_id = NULL, token_purpose = NULL, payload = '{}'::jsonb,
           last_error_code = ?, sanitized_error = ? WHERE id = ?`,
        [safeErrorCode(result.status, outcome), "Delivery attempts were exhausted.", row.id],
      );
    } else {
      await tx.run(
        `UPDATE partner_outbox SET state = 'failed', next_attempt_at = NULL,
           recipient_ciphertext = NULL, recipient_iv = NULL, recipient_tag = NULL,
           recipient_key_id = NULL, token_reference = NULL, token_hash = NULL,
           token_key_id = NULL, token_purpose = NULL, payload = '{}'::jsonb,
           last_error_code = ?, sanitized_error = ? WHERE id = ?`,
        [safeErrorCode(result.status, outcome), "The provider rejected this message.", row.id],
      );
    }
  });
}

async function claimBatch(db: PartnerSql, owner: string, limit: number): Promise<Row[]> {
  return db.transaction(async (rawTx) => {
    const tx = rawTx;
    const claimed: Row[] = [];
    const expiredClaims = await tx.all<Row>(
      `SELECT * FROM partner_outbox
        WHERE state = 'claimed' AND claim_lease_until <= CURRENT_TIMESTAMP
        ORDER BY claim_lease_until, id LIMIT ? FOR UPDATE SKIP LOCKED`,
      [limit],
    );
    for (const row of expiredClaims) {
      const claimHash = hash(randomBytes(32).toString("base64url"));
      await tx.run(
        `UPDATE partner_outbox SET state = 'claimed', claim_owner = ?, claim_token_hash = ?,
           claim_lease_until = CURRENT_TIMESTAMP + INTERVAL '2 minutes', reclaim_count = reclaim_count + 1
         WHERE id = ? AND state = 'claimed' AND claim_lease_until <= CURRENT_TIMESTAMP`,
        [owner, bytea(claimHash), row.id],
      );
      claimed.push({ ...row, state: "claimed", claim_owner: owner, claim_token_hash: claimHash });
    }
    const remaining = Math.max(limit - claimed.length, 0);
    const rows = remaining === 0 ? [] : await tx.all<Row>(
      `SELECT * FROM partner_outbox
        WHERE (state = 'queued' AND available_at <= CURRENT_TIMESTAMP)
           OR (state = 'retry_wait' AND next_attempt_at <= CURRENT_TIMESTAMP)
        ORDER BY created_at, id LIMIT ? FOR UPDATE SKIP LOCKED`,
      [remaining],
    );
    for (const row of rows) {
      const claimToken = randomBytes(32);
      const claimHash = hash(claimToken.toString("base64url"));
      await tx.run(
        `UPDATE partner_outbox SET state = 'claimed', claim_owner = ?, claim_token_hash = ?,
           claim_lease_until = CURRENT_TIMESTAMP + INTERVAL '2 minutes', reclaimed_at = NULL
         WHERE id = ?`,
        [owner, bytea(claimHash), row.id],
      );
      claimed.push({ ...row, state: "claimed", claim_owner: owner, claim_token_hash: claimHash });
    }
    return claimed;
  });
}

export async function recoverStalePartnerOutboxRowsInTransaction(tx: PartnerSql): Promise<void> {
  await tx.run(
    `UPDATE partner_outbox SET state = 'unknown', last_error_code = 'stale_sending',
       sanitized_error = 'Delivery status could not be confirmed.'
     WHERE state = 'sending' AND sending_at <= CURRENT_TIMESTAMP - INTERVAL '10 minutes'`,
  );
}

async function recoverStaleRows(db: PartnerSql): Promise<void> {
  await db.transaction((rawTx) => recoverStalePartnerOutboxRowsInTransaction(rawTx));
}

export async function processPartnerOutboxBatch(options: {
  maxRows?: number;
  timeBudgetMs?: number;
} = {}): Promise<{ claimed: number; processed: number }> {
  const db = getPartnerDb();
  if (db.dialect !== "postgres") return { claimed: 0, processed: 0 };
  await recoverStaleRows(db);
  const owner = `worker_${randomBytes(12).toString("hex")}`;
  const rows = await claimBatch(db, owner, Math.min(Math.max(options.maxRows ?? DEFAULT_BATCH_SIZE, 1), DEFAULT_BATCH_SIZE));
  const deadline = Date.now() + Math.min(options.timeBudgetMs ?? DEFAULT_TIME_BUDGET_MS, DEFAULT_TIME_BUDGET_MS);
  let processed = 0;
  for (const claim of rows) {
    if (Date.now() >= deadline) break;
    const sending = await markSending(db, claim);
    if (!sending) continue;
    try {
      const recipient = decryptOutboxRecipient(sending);
      const message = messageFor(sending, recipient);
      const result = await sendTransactionalEmailDetailed(message);
      await completeSending(db, sending, result);
    } catch (error) {
      await completeSending(db, sending, { outcome: "network_error", status: null });
      console.warn("partner_outbox_delivery_failed", { event: String(sending.event_type), name: error instanceof Error ? error.name : "UnknownError" });
    }
    processed += 1;
  }
  return { claimed: rows.length, processed };
}

export const processPartnerOutbox = processPartnerOutboxBatch;
export const runPartnerOutboxProcessor = processPartnerOutboxBatch;

/** Best effort invocation for runtimes that support post-response work. */
export function schedulePartnerOutboxProcessing(): void {
  if (process.env.NODE_ENV === "test") return;
  try {
    after(() => processPartnerOutboxBatch({ maxRows: 25, timeBudgetMs: 60_000 }));
  } catch {
    // Cron is the durable fallback. Never call the provider before the route response commits.
    console.warn("partner_outbox_post_response_unavailable", { fallback: "cron" });
  }
}

export async function purgePartnerOutbox(maximumRows = 1000): Promise<number> {
  const db = getPartnerDb();
  if (db.dialect !== "postgres") return 0;
  const row = await db.get<Row>("SELECT partner_purge_terminal_outbox(?) AS purged", [maximumRows]);
  return Number(row?.purged ?? 0);
}
