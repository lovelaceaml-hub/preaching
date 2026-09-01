import "server-only";

import { createHash } from "node:crypto";
import { AUTH_POLICY } from "./auth-policy";
import { newId, newOpaqueToken } from "./crypto";
import type { PartnerSql } from "./db";
import { bytea } from "./bytea";
import { PartnerError } from "./types";

function at(): string {
  return new Date().toISOString();
}

function digest(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

/**
 * A short-lived setup session: prove a link (invitation, recovery, bootstrap),
 * get fifteen minutes to choose credentials. It is deliberately not a signed-in
 * session. The account works only once the credentials are set.
 */
export async function createEnrollmentSession(
  db: PartnerSql,
  userId: string,
  purpose: "invitation" | "recovery" | "bootstrap" | "email_recovery",
  invitationId: string | null = null,
  recoveryTokenId: string | null = null,
): Promise<{ token: string; expiresAt: string }> {
  if (db.dialect !== "postgres" && purpose === "email_recovery") {
    throw new PartnerError(
      "postgres_required",
      "Email recovery requires the pilot PostgreSQL database.",
      503,
    );
  }
  const token = newOpaqueToken();
  const createdAt = at();
  const expiresAt = new Date(
    Date.now() + AUTH_POLICY.restrictedEnrollmentSessionTtlMs,
  ).toISOString();
  const tokenHash = digest(token);
  if (db.dialect === "postgres") {
    await db.run(
      `INSERT INTO partner_restricted_enrollment_sessions
        (id, token_hash, user_id, purpose, invitation_id, recovery_token_id,
         created_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        newId("enr"),
        bytea(tokenHash),
        userId,
        purpose,
        invitationId,
        recoveryTokenId,
        createdAt,
        expiresAt,
      ],
    );
  } else {
    await db.run(
      `INSERT INTO partner_restricted_enrollment_sessions
        (id, token_hash, user_id, purpose, invitation_id, created_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [newId("enr"), bytea(tokenHash), userId, purpose, invitationId, createdAt, expiresAt],
    );
  }
  return { token, expiresAt };
}
