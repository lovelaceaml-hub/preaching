import "server-only";

import { AUTH_POLICY, AUTH_RESPONSE_POLICY } from "./auth-policy";
import {
  acquireCanonicalAuthorityLocks,
  revalidateCurrentSession,
  withPassedTransactionContext,
  type PassedTransactionContext,
} from "./account-authority";
import { deriveVersionedPartnerToken, hashPartnerToken } from "./account-contracts";
import { newId } from "./crypto";
import { getPartnerDb, type PartnerSql } from "./db";
import {
  accountEmailLookupHash,
  decryptAccountEmailOrNull,
  encryptAccountEmail,
  maskAccountEmail,
  normalizeAccountEmail,
  pendingEmailContext,
  profileEmailContext,
} from "./email-identity";
import { enqueuePartnerOutbox, encryptOutboxRecipient } from "./outbox";
import { PartnerError, type PartnerActor } from "./types";
import { normalizeLoginName } from "./titles";
import { validateUsername } from "./usernames";
import { bytea } from "./bytea";
import { validateNewAccountPassword } from "./password-policy-entry";
import {
  derivePasswordHash,
  verifyPasswordHash,
  writePasswordCredential,
} from "./password-credential";

type Row = Record<string, unknown>;

function at(): string {
  return new Date().toISOString();
}

function databaseTimestamp(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  const text = String(value ?? "");
  const parsed = Date.parse(text);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : text;
}

function tokenKey(): Buffer {
  const configured = process.env.PARTNER_EMAIL_TOKEN_KEY_V1 ?? process.env.PARTNER_EMAIL_LOOKUP_KEY;
  if (configured) {
    const value = Buffer.from(configured.trim(), "base64");
    if (value.length >= 32) return value;
  }
  if (process.env.NODE_ENV === "production") {
    throw new PartnerError("email_auth_unavailable", "Email sign-in is not available yet.", 503);
  }
  return Buffer.alloc(32, 17);
}

function requireSchemaVersion(db: PartnerSql): Promise<void> {
  if (db.dialect !== "postgres") {
    throw new PartnerError("email_auth_unavailable", "Email sign-in requires the LV Zion database.", 503);
  }
  return db.get<Row>("SELECT version FROM partner_schema_migrations WHERE version = 1027")
    .then((row) => {
      if (!row) throw new PartnerError("email_auth_unavailable", "Email sign-in is not available on this site yet.", 503);
    });
}

async function auditPasswordEvent(
  tx: PartnerSql,
  actorUserId: string | null,
  action: string,
  userId: string,
): Promise<void> {
  await tx.run(
    `INSERT INTO partner_audit_events
      (id, actor_user_id, age_group_id, action, resource_type, resource_id,
       before_json, after_json, created_at)
     VALUES (?, ?, NULL, ?, 'password_credential', ?, NULL, ?, ?)`,
    [newId("aud"), actorUserId, action, userId, JSON.stringify({ outcome: "success" }), at()],
  );
}

async function invalidateEmailTokens(tx: PartnerSql, userId: string): Promise<void> {
  if (tx.dialect !== "postgres") return;
  await tx.run(
    `UPDATE partner_email_auth_tokens
        SET invalidated_at = ?
      WHERE user_id = ? AND consumed_at IS NULL AND invalidated_at IS NULL`,
    [at(), userId],
  );
}

/** Create the hash-only verification token and durable post-commit email. */
export async function issueSignupVerification(
  tx: PassedTransactionContext,
  userId: string,
  email: string,
  authGeneration = 1,
): Promise<{ token: string; id: string; expiresAt: string }> {
  const id = newId("eml");
  const token = deriveVersionedPartnerToken(tokenKey(), "email_verification", id);
  const pending = encryptAccountEmail(email, pendingEmailContext(id));
  await tx.run(
    `INSERT INTO partner_email_auth_tokens
      (id, token_hash, user_id, purpose, email_lookup_hash,
       email_ciphertext, email_iv, email_tag, email_key_version, email_masked,
       auth_generation, created_at, expires_at)
     VALUES (?, ?, ?, 'email_verification', ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP,
       CURRENT_TIMESTAMP + (?::BIGINT * INTERVAL '1 millisecond'))`,
    [
      id,
      bytea(hashPartnerToken(token)),
      userId,
      bytea(accountEmailLookupHash(email)),
      bytea(pending.ciphertext),
      bytea(pending.iv),
      bytea(pending.tag),
      pending.keyVersion,
      maskAccountEmail(email),
      authGeneration,
      AUTH_POLICY.emailVerificationTtlMs,
    ],
  );
  const timestamps = await tx.get<Row>(
    "SELECT created_at, expires_at FROM partner_email_auth_tokens WHERE id = ?",
    [id],
  );
  if (!timestamps) throw new PartnerError("email_auth_unavailable", "Email sign-in is not available yet.", 503);
  const expiresAt = databaseTimestamp(timestamps.expires_at);
  const recipient = encryptOutboxRecipient(email, id);
  await enqueuePartnerOutbox(tx, {
    id: newId("out"),
    userId,
    event: "email_verification_initial",
    template: "email_verification",
    recipientCiphertext: recipient.ciphertext,
    recipientIv: recipient.iv,
    recipientTag: recipient.tag,
    recipientKeyId: recipient.keyId,
    workflowReference: id,
    dedupeHash: hashPartnerToken(`email_verification_initial:${id}`),
    tokenReference: id,
    tokenHash: hashPartnerToken(token),
    tokenKeyId: "email-token-v1",
    tokenPurpose: "email_verification",
    payload: { expiresAt },
  });
  return { token, id, expiresAt };
}

async function queueAddressClaimNotice(tx: PassedTransactionContext, ownerId: string, email: string): Promise<void> {
  const profile = await tx.get<Row>(
    `SELECT email_ciphertext, email_iv, email_tag, email_key_version
       FROM partner_profiles WHERE id = ?`,
    [ownerId],
  );
  if (!profile) return;
  const recipient = encryptOutboxRecipient(
    decryptAccountEmailOrNull(profile, profileEmailContext(ownerId)) ?? email,
    ownerId,
  );
  await enqueuePartnerOutbox(tx, {
    id: newId("out"),
    userId: ownerId,
    event: "email_address_claim_notice",
    template: "email_address_claim_notice",
    recipientCiphertext: recipient.ciphertext,
    recipientIv: recipient.iv,
    recipientTag: recipient.tag,
    recipientKeyId: recipient.keyId,
    workflowReference: ownerId,
    dedupeHash: hashPartnerToken(`email_address_claim_notice:${ownerId}:${email}`),
    payload: {},
  });
}

export async function openSignup(input: Row): Promise<{
  session: { token: string; expiresAt: string };
  verification: { email: string; issued: { token: string; id: string; expiresAt: string } } | null;
  collidedEmail: string | null;
  userId: string;
}> {
  const db = getPartnerDb();
  await requireSchemaVersion(db);
  const email = normalizeAccountEmail(input.email);
  const username = validateUsername(input.username);
  const password = validateNewAccountPassword(input.password);
  if (input.confirmPassword !== password) throw new PartnerError("password_mismatch", "The passwords do not match.");
  const lookupHash = bytea(accountEmailLookupHash(email));
  const owner = await db.get<Row>("SELECT id FROM partner_profiles WHERE email_lookup_hash = ?", [lookupHash]);
  const activeClaim = owner ?? await db.get<Row>(
    `SELECT user_id AS id FROM partner_email_auth_tokens
      WHERE email_lookup_hash = ? AND purpose = 'email_verification'
        AND consumed_at IS NULL AND invalidated_at IS NULL AND expires_at > CURRENT_TIMESTAMP`,
    [lookupHash],
  );
  const usernameTaken = await db.get<Row>("SELECT id FROM partner_profiles WHERE username_normalized = ?", [username.normalized]);
  if (usernameTaken) throw new PartnerError("username_taken", AUTH_RESPONSE_POLICY.usernameTaken, 409);
  return withPassedTransactionContext(db, async (tx) => {
    const userId = newId("usr");
    const createdAt = at();
    try {
      await tx.run(
        `INSERT INTO partner_profiles
          (id, display_name, login_name_normalized, username, username_normalized,
           username_set_at, language, active, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 'en', 1, ?, ?)`,
        [userId, username.username, normalizeLoginName(username.username), username.username,
          username.normalized, createdAt, createdAt, createdAt],
      );
    } catch (error) {
      const message = error instanceof Error ? error.message.toLowerCase() : "";
      if (message.includes("unique") || message.includes("duplicate")) {
        throw new PartnerError("username_taken", AUTH_RESPONSE_POLICY.usernameTaken, 409);
      }
      throw error;
    }
    await writePasswordCredential(tx, userId, password);
    const issued = activeClaim
      ? null
      : await issueSignupVerification(tx, userId, email, 1);
    if (activeClaim && owner) await queueAddressClaimNotice(tx, String(owner.id), email);
    const { createSession } = await import("./service");
    const session = await createSession(tx, userId, "password");
    await auditPasswordEvent(tx, userId, "account.signed_up", userId);
    return {
      session,
      verification: issued ? { email, issued } : null,
      collidedEmail: activeClaim ? email : null,
      userId,
    };
  });
}

export async function setAccountPassword(actor: PartnerActor, input: Row): Promise<{ hasPassword: true }> {
  const db = getPartnerDb();
  await requireSchemaVersion(db);
  const password = validateNewAccountPassword(input.password);
  if (input.confirmPassword !== password) throw new PartnerError("password_mismatch", "The passwords do not match.");
  return withPassedTransactionContext(db, async (tx) => {
    await acquireCanonicalAuthorityLocks(tx, { userIds: [actor.user.id] });
    const current = await tx.get<Row>(
      `SELECT id, username, email_ciphertext, email_iv, email_tag, email_key_version,
              email_verified_at, active, lifecycle_state, deleted_at,
              auth_locked_at, transfer_in_progress, auth_generation, lifecycle_version
         FROM partner_profiles WHERE id = ? FOR UPDATE`,
      [actor.user.id],
    );
    if (!current || Number(current.active) !== 1 || String(current.lifecycle_state) !== "operational"
      || current.deleted_at !== null || current.auth_locked_at !== null || Boolean(current.transfer_in_progress)) {
      throw new PartnerError("session_revalidation_failed", "The current session is no longer valid.", 401);
    }
    // The canonical lock makes this witness deterministic. Always revalidate
    // the exact current session, including the missing or revoked-row case,
    // before any credential write can proceed.
    await revalidateCurrentSession(tx, {
      sessionId: actor.sessionId,
      actorUserId: actor.user.id,
      expectedAuthGeneration: Number(current.auth_generation),
      expectedLifecycleVersion: Number(current.lifecycle_version),
    });
    if (!current.username && !current.email_verified_at) {
      throw new PartnerError("identifier_required", "Add and confirm an email address first so this account has a sign-in name.", 409);
    }
    decryptAccountEmailOrNull(current, profileEmailContext(actor.user.id));
    const existing = await tx.get<Row>(
      `SELECT user_id, password_salt, password_hash
         FROM partner_password_credentials WHERE user_id = ? FOR UPDATE`,
      [actor.user.id],
    );
    if (existing) {
      const supplied = typeof input.currentPassword === "string" ? input.currentPassword : "";
      if (String(existing.user_id) !== actor.user.id || !await verifyPasswordHash(supplied, existing)) {
        throw new PartnerError("current_password_required", "Enter your current password to change it.", 403);
      }
    }
    await writePasswordCredential(tx, actor.user.id, password);
    await tx.run(
      `UPDATE partner_sessions SET revoked_at = ?
        WHERE user_id = ? AND id <> ? AND revoked_at IS NULL`,
      [at(), actor.user.id, actor.sessionId],
    );
    await invalidateEmailTokens(tx, actor.user.id);
    await auditPasswordEvent(tx, actor.user.id, "password.set", actor.user.id);
    return { hasPassword: true as const };
  });
}

export { derivePasswordHash, validateNewAccountPassword, verifyPasswordHash, writePasswordCredential };
export { signInWithPassword } from "./account-password-signin";
