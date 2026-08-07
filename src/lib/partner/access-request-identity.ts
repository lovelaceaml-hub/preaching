import type { PartnerSql } from "./db";
import {
  decryptAccountEmail,
  encryptAccountEmail,
  maskAccountEmail,
} from "./email-identity";
import { decryptMinistryPayload } from "./ministry-crypto";

/**
 * The pieces of an access request that BOTH the request service and the
 * invitation-accept path need.
 *
 * They live here rather than in access-requests.ts for one reason: that module
 * calls into the worship invitation service, and the invitation service calls
 * back here when a new account is created. Keeping the shared half in a leaf
 * module means neither of those two imports the other.
 */

type Row = Record<string, unknown>;

/** AAD for the name + note envelope (ministry key). */
export function accessRequestPayloadContext(id: string): string {
  return `access-request:${id}`;
}

/** AAD for the address envelope (account-email key). */
export function accessRequestEmailContext(id: string): string {
  return `access-request-email:${id}`;
}

export function readAccessRequestPayload(row: Row): { name: string; note: string } {
  try {
    const payload = decryptMinistryPayload(
      {
        ciphertext: Buffer.from(row.encrypted_payload as Uint8Array),
        iv: Buffer.from(row.encryption_iv as Uint8Array),
        authTag: Buffer.from(row.encryption_auth_tag as Uint8Array),
        keyVersion: Number(row.encryption_key_version),
      },
      accessRequestPayloadContext(String(row.id)),
    );
    return {
      name: String(payload.name ?? ""),
      note: String(payload.notes ?? ""),
    };
  } catch {
    // A row this deployment cannot read is still a row a coordinator should see
    // and be able to decline, so it degrades rather than breaking the queue.
    return { name: "", note: "" };
  }
}

export function readAccessRequestAddress(row: Row): string | null {
  try {
    return decryptAccountEmail(
      {
        email_ciphertext: row.email_ciphertext,
        email_iv: row.email_iv,
        email_tag: row.email_tag,
        email_key_version: row.email_key_version,
      },
      accessRequestEmailContext(String(row.id)),
    );
  } catch {
    return null;
  }
}

/**
 * Migration 028 creates the table this reads. The app's startup gate does not
 * require it, so between a deploy and the migration the table is simply absent —
 * and reaching for it then would be `42P01`, which is why this checks first.
 */
let accessRequestTableReady = false;

async function accessRequestTableExists(db: PartnerSql): Promise<boolean> {
  if (accessRequestTableReady) return true;
  const applied = await db.get<Row>(
    "SELECT version FROM partner_schema_migrations WHERE version = 1028",
  );
  accessRequestTableReady = Boolean(applied);
  return accessRequestTableReady;
}

/**
 * Carries a confirmed address onto the account an approved invitation just
 * created, so the person can sign in by email the very first time.
 *
 * This is the one place an address becomes `verified` without the member
 * clicking a link from inside the app — and it is sound, because the chain that
 * got here IS the proof: they clicked our confirmation link at that address,
 * and the invitation was then mailed to that same address and nowhere else.
 *
 * **It runs AFTER the invitation-accept transaction has committed, never
 * inside it, and that placement is the whole safety argument.** A `try/catch`
 * around a failing statement inside a PostgreSQL transaction buys nothing: the
 * transaction is already aborted, and every statement after it fails with
 * `25P02`. Sitting inside the accept, a missing table or a lost race on the
 * unique address index would have taken down the join itself — including joins
 * that have nothing to do with an access request. Out here, the worst case is
 * an account with no address on it, which the member fixes at /partner/me.
 *
 * It opens its own transaction so its two writes still stand or fall together.
 */
export async function attachConfirmedAccessRequestEmail(
  db: PartnerSql,
  invitationId: string,
  userId: string,
): Promise<void> {
  try {
    if (db.dialect !== "postgres") return;
    if (!(await accessRequestTableExists(db))) return;
    const row = await db.get<Row>(
      `SELECT * FROM partner_access_requests
        WHERE invitation_id = ?
          AND status = 'approved'
          AND email_confirmed_at IS NOT NULL
          AND completed_at IS NULL`,
      [invitationId],
    );
    if (!row) return;
    const address = readAccessRequestAddress(row);
    if (!address) return;
    // One address, one account. If some other profile has claimed it since
    // approval, this account simply starts without an address — but the request
    // is still closed out below, so nothing retries forever.
    const taken = await db.get<Row>(
      "SELECT id FROM partner_profiles WHERE email_lookup_hash = ? AND id <> ?",
      [row.email_lookup_hash, userId],
    );
    const envelope = taken
      ? null
      : encryptAccountEmail(address, `profile:${userId}`);
    const now = new Date().toISOString();
    await db.transaction(async (tx) => {
      if (envelope) {
        await tx.run(
          `UPDATE partner_profiles
              SET email_lookup_hash = ?, email_ciphertext = ?, email_iv = ?,
                  email_tag = ?, email_key_version = ?, email_masked = ?,
                  email_verified_at = ?, email_updated_at = ?, updated_at = ?
            WHERE id = ? AND email_lookup_hash IS NULL`,
          [
            row.email_lookup_hash,
            envelope.ciphertext,
            envelope.iv,
            envelope.tag,
            envelope.keyVersion,
            maskAccountEmail(address),
            now,
            now,
            now,
            userId,
          ],
        );
      }
      await tx.run(
        `UPDATE partner_access_requests
            SET completed_at = ?, updated_at = ?
          WHERE id = ? AND completed_at IS NULL`,
        [now, now, row.id],
      );
    });
  } catch {
    // Never the reason somebody cannot join.
    console.warn("partner_access_request_email_not_attached");
  }
}
