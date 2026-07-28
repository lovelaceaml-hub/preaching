import { createHash } from "node:crypto";
import { AUTH_POLICY } from "./auth-policy";
import { newId, newOpaqueToken } from "./crypto";
import { getPartnerDb } from "./db";
import { createEnrollmentSession } from "./passkeys";
import { requireRecoveryAuthority } from "./recovery-authority";
import { PartnerError, type PartnerActor } from "./types";

type Row = Record<string, unknown>;

function at(): string {
  return new Date().toISOString();
}

function tokenHash(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

export async function issueRecoveryLink(actor: PartnerActor, input: Row) {
  const targetUserId = typeof input.userId === "string" ? input.userId : "";
  const reason = typeof input.reason === "string" ? input.reason.trim().slice(0, 500) : "";
  if (!/^[a-z]+_[a-f0-9]{32}$/.test(targetUserId) || reason.length < 2) {
    throw new PartnerError("invalid_request", "Choose a member and record the recovery reason.");
  }
  const db = getPartnerDb();
  if (db.dialect !== "postgres") {
    throw new PartnerError("postgres_required", "Recovery links require the pilot Postgres database.", 503);
  }
  const target = await db.get<Row>(
    `SELECT profile.id, placement.group_id,
            EXISTS (
              SELECT 1 FROM partner_global_role_appointments global_role
              WHERE global_role.user_id = profile.id AND global_role.ended_at IS NULL
            ) OR EXISTS (
              SELECT 1 FROM partner_scoped_role_appointments scoped_role
              WHERE scoped_role.user_id = profile.id
                AND scoped_role.role = 'group_leader'
                AND scoped_role.ended_at IS NULL
            ) AS protected
       FROM partner_profiles profile
       LEFT JOIN partner_roster_placements placement
         ON placement.user_id = profile.id AND placement.ended_at IS NULL
      WHERE profile.id = ? AND profile.active = 1`,
    [targetUserId],
  );
  if (!target) throw new PartnerError("not_found", "Resource not found.", 404);
  const globalAuthority = actor.capabilities.activeGlobalRoles.find(
    (role) => role.role === "app_admin",
  );
  const scopedAuthority = actor.capabilities.activeScopedRoles.find(
    (role) => role.role === "group_leader" && role.groupId === target.group_id,
  );
  if (globalAuthority) {
    const session = await db.get<Row>(
      "SELECT last_authenticated_at FROM partner_sessions WHERE id = ? AND revoked_at IS NULL",
      [actor.sessionId],
    );
    const authenticatedAt = session?.last_authenticated_at
      ? new Date(String(session.last_authenticated_at)).getTime()
      : 0;
    if (Date.now() - authenticatedAt > AUTH_POLICY.recentStepUpTtlMs) {
      throw new PartnerError(
        "step_up_required",
        "Confirm your PIN or use Face ID/fingerprint again before recovering a protected account.",
        403,
      );
    }
  }
  if (
    (!globalAuthority && !scopedAuthority) ||
    (Boolean(target.protected) && !globalAuthority) ||
    (Boolean(target.protected) && actor.user.id === targetUserId)
  ) {
    throw new PartnerError("not_found", "Resource not found.", 404);
  }
  const token = newOpaqueToken();
  const id = newId("rcv");
  const expiresAt = new Date(Date.now() + AUTH_POLICY.recoveryTokenTtlMs).toISOString();
  await db.run(
    `INSERT INTO partner_recovery_tokens
      (id, token_hash, target_user_id, issued_by_user_id,
       issued_under_scoped_appointment_id, issued_under_global_appointment_id,
       reason, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      tokenHash(token),
      targetUserId,
      actor.user.id,
      globalAuthority ? null : scopedAuthority?.id ?? null,
      globalAuthority?.id ?? null,
      reason,
      expiresAt,
    ],
  );
  return {
    id,
    acceptPath: `/partner/recover/${token}`,
    expiresAt,
    expiresInMinutes: 15,
  };
}

export async function acceptRecoveryLink(token: string) {
  const db = getPartnerDb();
  if (db.dialect !== "postgres") {
    throw new PartnerError("recovery_unavailable", "This recovery link is unavailable.", 404);
  }
  return db.transaction(async (tx) => {
    const recovery = await tx.get<Row>(
      `SELECT * FROM partner_recovery_tokens
        WHERE token_hash = ? AND consumed_at IS NULL AND revoked_at IS NULL
          AND expires_at > ? FOR UPDATE`,
      [tokenHash(token), at()],
    );
    if (!recovery) {
      throw new PartnerError(
        "recovery_unavailable",
        "This recovery link is unavailable. Ask an authorized leader for a new link.",
        404,
      );
    }
    await requireRecoveryAuthority(tx, String(recovery.id));
    const enrollment = await createEnrollmentSession(
      tx,
      String(recovery.target_user_id),
      "recovery",
      null,
      String(recovery.id),
    );
    const used = await tx.run(
      `UPDATE partner_recovery_tokens
          SET consumed_at = ?
        WHERE id = ? AND consumed_at IS NULL AND revoked_at IS NULL`,
      [at(), recovery.id],
    );
    if (used.changes !== 1) {
      throw new PartnerError("recovery_unavailable", "This recovery link is unavailable.", 404);
    }
    return { enrollment };
  });
}
