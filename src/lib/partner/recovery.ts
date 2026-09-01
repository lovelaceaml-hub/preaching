import { createHash } from "node:crypto";
import { AUTH_POLICY } from "./auth-policy";
import { newId } from "./crypto";
import { getPartnerDb } from "./db";
import { createEnrollmentSession } from "./enrollment-session";
import {
  acquireRecoveryAuthorityLocks,
  discoverRecoveryAuthority,
  revalidateRecoveryAuthority,
} from "./recovery-authority";
import {
  acquireCanonicalAuthorityLocks,
  revalidateCurrentSession,
  withPassedTransactionContext,
} from "./account-authority";
import { deriveVersionedPartnerToken, hashPartnerToken } from "./account-contracts";
import { decryptAccountEmailOrNull, profileEmailContext } from "./email-identity";
import { enqueuePartnerOutbox, encryptOutboxRecipient, schedulePartnerOutboxProcessing } from "./outbox";
import { PartnerError, type PartnerActor } from "./types";
import { bytea } from "./bytea";

type Row = Record<string, unknown>;

function at(): string {
  return new Date().toISOString();
}

function databaseTimestamp(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  const textValue = String(value ?? "");
  const parsed = Date.parse(textValue);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : textValue;
}

function tokenHash(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

function recoveryTokenKey(): Buffer {
  const encoded = process.env.PARTNER_EMAIL_TOKEN_KEY_V1 ?? process.env.PARTNER_EMAIL_LOOKUP_KEY;
  if (encoded) {
    const key = Buffer.from(encoded.trim(), "base64");
    if (key.length >= 32) return key;
  }
  if (process.env.NODE_ENV === "production") {
    throw new PartnerError("recovery_unavailable", "This recovery link is unavailable.", 503);
  }
  return Buffer.alloc(32, 41);
}

function text(value: unknown): string {
  return String(value ?? "");
}

function scopeKeys(row: Row | undefined): string[] {
  if (!row) return [];
  return [
    ["age_group_id", "age-group"],
    ["group_id", "group"],
    ["unit_id", "unit"],
  ]
    .filter(([column]) => text(row[column]))
    .map(([column, label]) => `partner-organization:${label}:${text(row[column])}`);
}

function leadershipKeys(rows: readonly Row[]): string[] {
  return rows
    .filter((row) => text(row.role) === "group_leader" && text(row.group_id))
    .map((row) => `partner-leadership-scope:group_leader:${text(row.group_id)}`);
}

async function recoveryIssueDiscovery(db: ReturnType<typeof getPartnerDb>, actorUserId: string, targetUserId: string) {
  const actorGlobal = await db.all<Row>(
    `SELECT id, user_id, role, started_at, ended_at
       FROM partner_global_role_appointments
      WHERE user_id = ? AND started_at <= CURRENT_TIMESTAMP AND ended_at IS NULL
      ORDER BY id`,
    [actorUserId],
  );
  const actorScoped = await db.all<Row>(
    `SELECT id, user_id, role, age_group_id, group_id, unit_id, started_at, ended_at
       FROM partner_scoped_role_appointments
      WHERE user_id = ? AND started_at <= CURRENT_TIMESTAMP AND ended_at IS NULL
      ORDER BY id`,
    [actorUserId],
  );
  const actorPlacement = await db.get<Row>(
    `SELECT id, user_id, age_group_id, group_id, unit_id, started_at, ended_at
       FROM partner_roster_placements
      WHERE user_id = ? AND started_at <= CURRENT_TIMESTAMP AND ended_at IS NULL
      ORDER BY id LIMIT 1`,
    [actorUserId],
  );
  const targetPlacement = await db.get<Row>(
    `SELECT id, user_id, age_group_id, group_id, unit_id, started_at, ended_at
       FROM partner_roster_placements
      WHERE user_id = ? AND started_at <= CURRENT_TIMESTAMP AND ended_at IS NULL
      ORDER BY id LIMIT 1`,
    [targetUserId],
  );
  return {
    actorGlobal,
    actorScoped,
    actorPlacement,
    targetPlacement,
    userIds: [actorUserId, targetUserId],
    domainAdvisoryKeys: [...scopeKeys(actorPlacement), ...scopeKeys(targetPlacement), ...actorScoped.flatMap(scopeKeys)],
    leadershipScopeKeys: leadershipKeys(actorScoped),
  };
}

function rowsMatch(left: readonly Row[], right: readonly Row[], fields: readonly string[]): boolean {
  return left.length === right.length && left.every((row, index) => fields.every((field) => text(row[field]) === text(right[index]?.[field])));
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
  const discovered = await recoveryIssueDiscovery(db, actor.user.id, targetUserId);
  const id = newId("rcv");
  const stableToken = deriveVersionedPartnerToken(recoveryTokenKey(), "account_recovery", id);
  const issued = await withPassedTransactionContext(db, async (tx) => {
    await acquireCanonicalAuthorityLocks(tx, {
      userIds: discovered.userIds,
      domainAdvisoryKeys: discovered.domainAdvisoryKeys,
      leadershipScopeKeys: discovered.leadershipScopeKeys,
      includeLifecycleEvent: true,
    });
    const session = await revalidateCurrentSession(tx, {
      sessionId: actor.sessionId,
      actorUserId: actor.user.id,
    });
    const actorGlobal = await tx.all<Row>(
      `SELECT id, user_id, role, started_at, ended_at
         FROM partner_global_role_appointments
        WHERE user_id = ? AND started_at <= CURRENT_TIMESTAMP AND ended_at IS NULL
        ORDER BY id FOR UPDATE`,
      [actor.user.id],
    );
    const actorScoped = await tx.all<Row>(
      `SELECT id, user_id, role, age_group_id, group_id, unit_id, started_at, ended_at
         FROM partner_scoped_role_appointments
        WHERE user_id = ? AND started_at <= CURRENT_TIMESTAMP AND ended_at IS NULL
        ORDER BY id FOR UPDATE`,
      [actor.user.id],
    );
    const targetPlacement = await tx.get<Row>(
      `SELECT id, user_id, age_group_id, group_id, unit_id, started_at, ended_at
         FROM partner_roster_placements
        WHERE user_id = ? AND started_at <= CURRENT_TIMESTAMP AND ended_at IS NULL
        ORDER BY id LIMIT 1 FOR UPDATE`,
      [targetUserId],
    );
    const actorPlacement = await tx.get<Row>(
      `SELECT id, user_id, age_group_id, group_id, unit_id, started_at, ended_at
         FROM partner_roster_placements
        WHERE user_id = ? AND started_at <= CURRENT_TIMESTAMP AND ended_at IS NULL
        ORDER BY id LIMIT 1 FOR UPDATE`,
      [actor.user.id],
    );
    if (!rowsMatch(actorGlobal, discovered.actorGlobal, ["id", "user_id", "role", "started_at", "ended_at"])
      || !rowsMatch(actorScoped, discovered.actorScoped, ["id", "user_id", "role", "age_group_id", "group_id", "unit_id", "started_at", "ended_at"])
      || !rowsMatch(actorPlacement ? [actorPlacement] : [], discovered.actorPlacement ? [discovered.actorPlacement] : [], ["id", "user_id", "age_group_id", "group_id", "unit_id", "started_at", "ended_at"])
      || !rowsMatch(targetPlacement ? [targetPlacement] : [], discovered.targetPlacement ? [discovered.targetPlacement] : [], ["id", "user_id", "age_group_id", "group_id", "unit_id", "started_at", "ended_at"])) {
      throw new PartnerError("not_found", "Resource not found.", 404);
    }
    const target = await tx.get<Row>(
      `SELECT id, email_ciphertext, email_iv, email_tag, email_key_version,
              email_lookup_hash, email_verified_at, active, lifecycle_state,
              deleted_at, auth_locked_at, transfer_in_progress
         FROM partner_profiles WHERE id = ? AND active = 1 FOR UPDATE`,
      [targetUserId],
    );
    const protectedGlobal = await tx.all<Row>(
      `SELECT id, user_id, role, started_at, ended_at
         FROM partner_global_role_appointments
        WHERE user_id = ? AND started_at <= CURRENT_TIMESTAMP AND ended_at IS NULL
        ORDER BY id FOR UPDATE`,
      [targetUserId],
    );
    const protectedScoped = await tx.all<Row>(
      `SELECT id, user_id, role, age_group_id, group_id, unit_id, started_at, ended_at
         FROM partner_scoped_role_appointments
        WHERE user_id = ? AND role = 'group_leader'
          AND started_at <= CURRENT_TIMESTAMP AND ended_at IS NULL
        ORDER BY id FOR UPDATE`,
      [targetUserId],
    );
    const hasAppAdmin = session.isAppAdmin && actorGlobal.some((role) => text(role.role) === "app_admin");
    const globalAuthority = hasAppAdmin
      ? actorGlobal.find((role) => text(role.role) === "app_admin")
      : undefined;
    const scopedAuthority = actorScoped.find(
      (role) => text(role.role) === "group_leader"
        && text(role.group_id) !== ""
        && text(role.group_id) === text(targetPlacement?.group_id),
    );
    const protectedTarget = protectedGlobal.length > 0 || protectedScoped.length > 0;
    if (!target || text(target.lifecycle_state) !== "operational" || target.deleted_at !== null
      || target.auth_locked_at !== null || Boolean(target.transfer_in_progress)
      || target.email_verified_at === null
      || (!hasAppAdmin && !scopedAuthority)
      || (protectedTarget && !hasAppAdmin)
      || (protectedTarget && actor.user.id === targetUserId)) {
      throw new PartnerError("not_found", "Resource not found.", 404);
    }
    const email = decryptAccountEmailOrNull(target, profileEmailContext(targetUserId));
    if (!email) throw new PartnerError("not_found", "Resource not found.", 404);
    await tx.run(
      `INSERT INTO partner_recovery_tokens
        (id, token_hash, target_user_id, issued_by_user_id,
         issued_under_scoped_appointment_id, issued_under_global_appointment_id,
         reason, created_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP,
         CURRENT_TIMESTAMP + (?::BIGINT * INTERVAL '1 millisecond'))`,
      [
        id,
        bytea(tokenHash(stableToken)),
        targetUserId,
        actor.user.id,
        globalAuthority ? null : scopedAuthority?.id ?? null,
        globalAuthority?.id ?? null,
        reason,
        AUTH_POLICY.recoveryTokenTtlMs,
      ],
    );
    const timestamps = await tx.get<Row>(
      "SELECT created_at, expires_at FROM partner_recovery_tokens WHERE id = ?",
      [id],
    );
    if (!timestamps) {
      throw new PartnerError("recovery_unavailable", "Recovery issuance is unavailable.", 503);
    }
    const createdAt = databaseTimestamp(timestamps.created_at);
    const expiresAt = databaseTimestamp(timestamps.expires_at);
    const recipient = encryptOutboxRecipient(email, id);
    await enqueuePartnerOutbox(tx, {
      id: newId("out"),
      userId: targetUserId,
      event: "account_recovery",
      template: "account_recovery",
      recipientCiphertext: recipient.ciphertext,
      recipientIv: recipient.iv,
      recipientTag: recipient.tag,
      recipientKeyId: recipient.keyId,
      workflowReference: id,
      dedupeHash: hashPartnerToken(`account_recovery:${id}`),
      tokenReference: id,
      tokenHash: bytea(hashPartnerToken(stableToken)),
      tokenKeyId: "email-token-v1",
      tokenPurpose: "account_recovery",
      payload: { expiresAt },
    });
    return { createdAt, expiresAt };
  });
  schedulePartnerOutboxProcessing();
  return { id, ...issued, expiresInMinutes: 15, queued: true as const };
}

export async function acceptRecoveryLink(token: string) {
  const db = getPartnerDb();
  if (db.dialect !== "postgres") {
    throw new PartnerError("recovery_unavailable", "This recovery link is unavailable.", 404);
  }
  const discovery = await discoverRecoveryAuthority(db, token);
  return withPassedTransactionContext(db, async (tx) => {
    await acquireRecoveryAuthorityLocks(tx, discovery);
    const recovery = await revalidateRecoveryAuthority(tx, discovery, token);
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
        WHERE id = ? AND token_hash = ? AND consumed_at IS NULL
          AND revoked_at IS NULL AND enrollment_completed_at IS NULL
          AND expires_at > CURRENT_TIMESTAMP`,
      [at(), recovery.id, bytea(tokenHash(token))],
    );
    if (used.changes !== 1) {
      throw new PartnerError("recovery_unavailable", "This recovery link is unavailable.", 404);
    }
    return { enrollment };
  });
}
