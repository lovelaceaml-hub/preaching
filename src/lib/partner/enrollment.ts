import { createHash } from "node:crypto";
import { AUTH_POLICY } from "./auth-policy";
import { newId, newOpaqueToken } from "./crypto";
import { getPartnerDb, type PartnerSql } from "./db";
import { validateAccountPassword, writePasswordCredential } from "./email-auth";
import { requireRecoveryAuthority } from "./recovery-authority";
import { activateClaimedInvitation, createSession } from "./service";
import { PartnerError } from "./types";
import { validateUsername } from "./usernames";
import {
  activateClaimedWorshipInvitation,
  worshipEnrollmentForSetup,
} from "@/lib/worship/invitations";

type Row = Record<string, unknown>;

function at(): string {
  return new Date().toISOString();
}

function digest(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

/**
 * A short-lived setup session: prove a link (invitation, recovery, bootstrap),
 * get fifteen minutes to choose credentials. It is deliberately not a signed-in
 * session — the account works only once the credentials are set.
 */
export async function createEnrollmentSession(
  db: PartnerSql,
  userId: string,
  purpose: "invitation" | "recovery" | "bootstrap" | "email_recovery",
  invitationId: string | null = null,
  recoveryTokenId: string | null = null,
): Promise<{ token: string; expiresAt: string }> {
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
        tokenHash,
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
      [newId("enr"), tokenHash, userId, purpose, invitationId, createdAt, expiresAt],
    );
  }
  return { token, expiresAt };
}

async function enrollmentForSetup(db: PartnerSql, token: string): Promise<Row> {
  const recoveryColumn =
    db.dialect === "postgres" ? ", enrollment.recovery_token_id" : "";
  const enrollment = await db.get<Row>(
    `SELECT enrollment.id, enrollment.user_id, enrollment.purpose,
            enrollment.invitation_id${recoveryColumn}
       FROM partner_restricted_enrollment_sessions enrollment
       JOIN partner_profiles profile ON profile.id = enrollment.user_id
       LEFT JOIN partner_invitations invitation ON invitation.id = enrollment.invitation_id
      WHERE enrollment.token_hash = ?
        AND enrollment.consumed_at IS NULL
        AND enrollment.expires_at > ?
        AND (
          (
            enrollment.purpose = 'invitation'
            AND profile.active = 0
            AND invitation.accepted_by_user_id = enrollment.user_id
            AND invitation.accepted_at IS NULL
            AND invitation.revoked_at IS NULL
          )
          OR
          (enrollment.purpose <> 'invitation' AND profile.active = 1)
        )`,
    [digest(token), at()],
  );
  if (!enrollment && db.dialect === "postgres") {
    const worshipEnrollment = await worshipEnrollmentForSetup(db, token);
    if (worshipEnrollment) return worshipEnrollment;
  }
  if (!enrollment) {
    throw new PartnerError(
      "enrollment_unavailable",
      "This secure setup has expired. Ask your leader for a new link.",
      401,
    );
  }
  return enrollment;
}

/**
 * Finishes an invitation, recovery, or bootstrap by choosing a username (where
 * the flow creates the name) and a password. This replaced setPersonalPin in
 * the 2026-08-07 simple sign-in change: the password is the account's one
 * credential, so completing setup signs the person in with it directly — no
 * PIN, no required passkey step, for coordinators and administrators too.
 */
export async function completeEnrollmentWithPassword(
  input: Row,
  enrollmentToken: string | undefined,
): Promise<{ session: { token: string; expiresAt: string } }> {
  if (!enrollmentToken) {
    throw new PartnerError("enrollment_required", "Secure setup is required.", 401);
  }
  const password = validateAccountPassword(input.password);
  if (input.confirmPassword !== password) {
    throw new PartnerError("password_mismatch", "The passwords do not match.");
  }
  const db = getPartnerDb();
  return db.transaction(async (tx) => {
    const enrollment = await enrollmentForSetup(tx, enrollmentToken);
    const userId = String(enrollment.user_id);
    const changedAt = at();
    if (
      enrollment.purpose === "invitation" ||
      enrollment.purpose === "worship_invitation" ||
      enrollment.purpose === "bootstrap"
    ) {
      const username = validateUsername(input.username);
      try {
        await tx.run(
          `UPDATE partner_profiles
              SET username = ?, username_normalized = ?, username_set_at = ?, updated_at = ?
            WHERE id = ?`,
          [username.username, username.normalized, changedAt, changedAt, userId],
        );
      } catch (error) {
        const message = error instanceof Error ? error.message.toLowerCase() : "";
        if (message.includes("unique") || message.includes("duplicate")) {
          throw new PartnerError(
            "username_taken",
            "That username is already in use. Choose another.",
            409,
          );
        }
        throw error;
      }
    }
    await writePasswordCredential(tx, userId, password);
    if (enrollment.purpose === "invitation" && enrollment.invitation_id) {
      await activateClaimedInvitation(tx, userId, String(enrollment.invitation_id));
    }
    if (
      enrollment.purpose === "worship_invitation" &&
      enrollment.worship_invitation_id
    ) {
      await activateClaimedWorshipInvitation(
        tx,
        userId,
        String(enrollment.worship_invitation_id),
      );
    }
    const recovering =
      enrollment.purpose === "recovery" || enrollment.purpose === "email_recovery";
    if (recovering) {
      if (tx.dialect === "postgres" && enrollment.recovery_token_id) {
        await requireRecoveryAuthority(tx, String(enrollment.recovery_token_id));
      }
      // A recovery is a statement that the old credentials may be in the wrong
      // hands: out go the sessions, the old passkey rows (kept data, revoked
      // authority), and every emailed link still in flight.
      await tx.run(
        "UPDATE partner_sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL",
        [changedAt, userId],
      );
      if (tx.dialect === "postgres") {
        await tx.run(
          `UPDATE partner_webauthn_credentials
              SET revoked_at = ?, revoked_by_user_id = ?, revocation_reason = ?
            WHERE user_id = ? AND revoked_at IS NULL`,
          [changedAt, userId, "Removed during account recovery", userId],
        );
        await tx.run(
          "UPDATE partner_profiles SET auth_generation = auth_generation + 1, updated_at = ? WHERE id = ?",
          [changedAt, userId],
        );
        await tx.run(
          `UPDATE partner_email_auth_tokens
              SET invalidated_at = ?
            WHERE user_id = ? AND consumed_at IS NULL AND invalidated_at IS NULL`,
          [changedAt, userId],
        );
        if (enrollment.recovery_token_id) {
          await tx.run(
            "UPDATE partner_recovery_tokens SET enrollment_completed_at = ? WHERE id = ?",
            [changedAt, enrollment.recovery_token_id],
          );
        }
      } else {
        await tx.run(
          "UPDATE partner_webauthn_credentials SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL",
          [changedAt, userId],
        );
      }
    }
    const consumed = enrollment.purpose === "worship_invitation"
      ? await tx.run(
        "UPDATE worship_enrollment_sessions SET consumed_at = ? WHERE id = ? AND consumed_at IS NULL",
        [changedAt, enrollment.id],
      )
      : await tx.run(
        "UPDATE partner_restricted_enrollment_sessions SET consumed_at = ? WHERE id = ? AND consumed_at IS NULL",
        [changedAt, enrollment.id],
      );
    if (consumed.changes !== 1) {
      throw new PartnerError(
        "enrollment_unavailable",
        "This secure setup has expired. Ask your leader for a new link.",
        401,
      );
    }
    const session = await createSession(tx, userId, "password");
    await tx.run(
      `INSERT INTO partner_audit_events
        (id, actor_user_id, age_group_id, action, resource_type, resource_id, before_json, after_json, created_at)
       VALUES (?, ?, NULL, ?, 'password_credential', ?, NULL, ?, ?)`,
      [
        newId("aud"),
        userId,
        recovering ? "password.recover" : "password.enroll",
        userId,
        JSON.stringify({ outcome: "success" }),
        changedAt,
      ],
    );
    return { session };
  });
}
