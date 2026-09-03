import "server-only";

import { createHash } from "node:crypto";
import { deriveVersionedPartnerToken, hashPartnerToken } from "./account-contracts";
import { asPassedTransactionContext, type PassedTransactionContext } from "./account-authority";
import type { PartnerSql } from "./db";
import {
  decryptAccountEmailOrNull,
  profileEmailContext,
} from "./email-identity";
import { enqueuePartnerOutbox, encryptOutboxRecipient } from "./outbox";
import { newId } from "./crypto";
import { PartnerError } from "./types";
import type {
  AdminAccountRecoveryQueueResult,
} from "./admin-account-contracts";
import { bytea } from "./bytea";

type Row = Record<string, unknown>;

function recoveryTokenHash(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

export type AdminRecoveryIssueInput = Readonly<{
  tx: PassedTransactionContext;
  actorUserId: string;
  targetUserId: string;
  reason: string;
  expiresAt: string;
}>;

export interface AdminRecoveryIssuanceBoundary {
  issue(input: AdminRecoveryIssueInput): Promise<AdminAccountRecoveryQueueResult>;
}

function tokenKey(): Buffer {
  const configured = process.env.PARTNER_EMAIL_TOKEN_KEY_V1 ?? process.env.PARTNER_EMAIL_LOOKUP_KEY;
  if (configured) {
    const value = Buffer.from(configured.trim(), "base64");
    if (value.length >= 32) return value;
  }
  if (process.env.NODE_ENV === "production") {
    throw new PartnerError("recovery_unavailable", "This recovery link is unavailable.", 503);
  }
  return Buffer.alloc(32, 41);
}

async function issuerAppointment(tx: PartnerSql, actorUserId: string, targetUserId: string): Promise<{
  scopedId: string | null;
  globalId: string | null;
}> {
  const global = await tx.get<Row>(
    `SELECT id
       FROM partner_global_role_appointments
      WHERE user_id = ? AND role = 'app_admin' AND ended_at IS NULL
      ORDER BY started_at DESC, id DESC
      LIMIT 1`,
    [actorUserId],
  );
  if (global?.id) return { scopedId: null, globalId: String(global.id) };
  const scoped = await tx.get<Row>(
    `SELECT appointment.id
       FROM partner_scoped_role_appointments appointment
       JOIN partner_roster_placements placement
         ON placement.user_id = ?
        AND placement.group_id = appointment.group_id
        AND placement.ended_at IS NULL
      WHERE appointment.user_id = ?
        AND appointment.role = 'group_leader'
        AND appointment.ended_at IS NULL
      ORDER BY appointment.started_at DESC, appointment.id DESC
      LIMIT 1`,
    [targetUserId, actorUserId],
  );
  if (scoped?.id) return { scopedId: String(scoped.id), globalId: null };
  throw new PartnerError("recovery_unavailable", "Recovery issuance is unavailable.", 503);
}

/**
 * Adapts the Administrator domain's passed transaction to durable recovery
 * issuance. No pool lookup, nested transaction, provider call, or plaintext
 * email/token persistence occurs here. The caller supplies the frozen expiry.
 */
export function createAdminRecoveryIssuanceBoundary(): AdminRecoveryIssuanceBoundary {
  return {
    issue: async (input: AdminRecoveryIssueInput): Promise<AdminAccountRecoveryQueueResult> => {
      const tx = asPassedTransactionContext(input.tx);
      const target = await tx.get<Row>(
      `SELECT id, email_ciphertext, email_iv, email_tag, email_key_version,
                email_verified_at, active, lifecycle_state, deleted_at
           FROM partner_profiles
          WHERE id = ?
          FOR UPDATE`,
        [input.targetUserId],
      );
      if (!target || Number(target.active) !== 1 || target.lifecycle_state !== "operational"
          || target.deleted_at !== null || !target.email_verified_at) {
        throw new PartnerError("recovery_unavailable", "Recovery issuance is unavailable.", 409);
      }
      const email = decryptAccountEmailOrNull(target, profileEmailContext(input.targetUserId));
      if (!email) throw new PartnerError("recovery_unavailable", "Recovery issuance is unavailable.", 409);
      const appointment = await issuerAppointment(tx, input.actorUserId, input.targetUserId);
      const requestId = newId("rcv");
      const token = deriveVersionedPartnerToken(tokenKey(), "account_recovery", requestId);
      const recipient = encryptOutboxRecipient(email, requestId);
      await tx.run(
        `INSERT INTO partner_recovery_tokens
          (id, token_hash, target_user_id, issued_by_user_id,
           issued_under_scoped_appointment_id, issued_under_global_appointment_id,
           reason, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          requestId,
          bytea(recoveryTokenHash(token)),
          input.targetUserId,
          input.actorUserId,
          appointment.scopedId,
          appointment.globalId,
          input.reason,
          input.expiresAt,
        ],
      );
      await enqueuePartnerOutbox(tx, {
        id: newId("out"),
        userId: input.targetUserId,
        event: "account_recovery",
        template: "account_recovery",
        recipientCiphertext: recipient.ciphertext,
        recipientIv: recipient.iv,
        recipientTag: recipient.tag,
        recipientKeyId: recipient.keyId,
        workflowReference: requestId,
        dedupeHash: hashPartnerToken(`account_recovery:${requestId}`),
        tokenReference: requestId,
        tokenHash: hashPartnerToken(token),
        tokenKeyId: "email-token-v1",
        tokenPurpose: "account_recovery",
        payload: { expiresAt: input.expiresAt },
      });
      return {
        queued: true,
        requestId,
        accountId: input.targetUserId,
        expiresAt: input.expiresAt,
        provider: "pending_auth_integration",
      };
    },
  };
}

export const adminRecoveryIssuanceBoundary = createAdminRecoveryIssuanceBoundary();
