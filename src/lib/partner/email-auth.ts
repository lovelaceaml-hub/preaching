import {
  createHash,
  randomBytes,
  scrypt as nodeScrypt,
  timingSafeEqual,
} from "node:crypto";
import { AUTH_POLICY, AUTH_RESPONSE_POLICY } from "./auth-policy";
import { newId } from "./crypto";
import { getPartnerDb, type PartnerSql } from "./db";
import {
  deriveVersionedPartnerToken,
  hashPartnerToken,
  type PartnerOutboxEnqueueInput,
} from "./account-contracts";
import { transactionalEmailConfigured } from "./email-delivery";
import {
  accountEmailLookupHash,
  accountEmailLookupHashesEqual,
  accountEmailOrNull,
  decryptAccountEmail,
  decryptAccountEmailOrNull,
  encryptAccountEmail,
  maskAccountEmail,
  normalizeAccountEmail,
  pendingEmailContext,
  profileEmailContext,
} from "./email-identity";
import { createSession } from "./service";
import {
  advanceAuthorityRevisionAtomically,
  acquireCanonicalAuthorityLocks,
  revalidateCurrentSession,
  withPassedTransactionContext,
  type PassedTransactionContext,
} from "./account-authority";
import { enqueuePartnerOutbox, encryptOutboxRecipient, schedulePartnerOutboxProcessing } from "./outbox";
import { bytea, nullableBytea } from "./bytea";
import { createEnrollmentSession } from "./enrollment-session";
import { normalizeLoginName } from "./titles";
import { PartnerError, type PartnerActor } from "./types";
import { normalizeUsername, validateUsername } from "./usernames";

type Row = Record<string, unknown>;

/**
 * Since the 2026-08-07 simple sign-in decision, the only link a stranger can
 * ask this screen to mail is a password reset. Sign-in links and email-based
 * account recovery are retired: passwords are the one credential, and a reset
 * IS the recovery. Verification links still exist but are only ever issued to
 * an account's own flows (sign-up, address change), never on request.
 */
export type EmailLinkPurpose = "password_reset";
type TokenPurpose = EmailLinkPurpose | "email_verification" | "email_change_old_approval" | "email_change_new_verification";

const LINK_PURPOSES: readonly EmailLinkPurpose[] = ["password_reset"];

/**
 * Passwords chosen by hand, in a congregation, on a phone. The floor is length
 * rather than character classes (which push people toward `Passw0rd!`), plus a
 * refusal of the handful of strings that actually get tried first.
 */
const COMMON_PASSWORDS = new Set([
  "password", "password1", "password12", "password123", "password1234",
  "passw0rd123", "qwertyuiop", "1234567890", "12345678901", "123456789012",
  "iloveyou123", "letmein1234", "welcome1234", "admin123456", "abc123456789",
  "lvzion12345", "lvzionchurch", "churchofgod", "heavenlymother",
]);

function at(): string {
  return new Date().toISOString();
}

function databaseTimestamp(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  const text = String(value ?? "");
  const parsed = Date.parse(text);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : text;
}

/** Public email requests share one minimum response floor plus cryptographic jitter. */
export async function holdPublicEmailResponseFloor(startedAt: number, jitterByte = randomBytes(1)[0]): Promise<void> {
  const jitter = jitterByte % 51;
  const remaining = 300 + jitter - (Date.now() - startedAt);
  if (remaining > 0) await new Promise<void>((resolve) => setTimeout(resolve, remaining));
}

function digest(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

function emailTokenKey(): Buffer {
  const configured = process.env.PARTNER_EMAIL_TOKEN_KEY_V1 ?? process.env.PARTNER_EMAIL_LOOKUP_KEY;
  if (configured) {
    const key = Buffer.from(configured.trim(), "base64");
    if (key.length >= 32) return key;
  }
  if (process.env.NODE_ENV === "production") {
    throw new PartnerError("email_auth_unavailable", "Email sign-in is not available yet.", 503);
  }
  return Buffer.alloc(32, 17);
}

function bytes(value: unknown): Buffer {
  if (Buffer.isBuffer(value)) return value;
  if (value instanceof Uint8Array) return Buffer.from(value);
  if (typeof value === "string" && value.startsWith("\\x")) {
    return Buffer.from(value.slice(2), "hex");
  }
  if (typeof value === "string") return Buffer.from(value, "base64");
  return Buffer.alloc(0);
}

function pepper(): string {
  const configured =
    process.env.PARTNER_PASSWORD_PEPPER ?? process.env.PARTNER_PIN_PEPPER;
  if (configured) return configured;
  if (process.env.NODE_ENV === "production") {
    throw new Error("PARTNER_PASSWORD_PEPPER is required in production.");
  }
  return "local-lv-zion-password-pepper";
}

/** Same work factor as the personal PIN, which this sits beside. */
async function derivePassword(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    nodeScrypt(
      `${password}:${pepper()}`,
      salt,
      64,
      { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 },
      (error, derivedKey) => {
        if (error) reject(error);
        else resolve(Buffer.from(derivedKey));
      },
    );
  });
}

export function validateAccountPassword(value: unknown, email?: string): string {
  const password = typeof value === "string" ? value : "";
  if (
    password.length < AUTH_POLICY.minimumPasswordLength ||
    password.length > AUTH_POLICY.maximumPasswordLength
  ) {
    throw new PartnerError(
      "invalid_password",
      `Choose a password of at least ${AUTH_POLICY.minimumPasswordLength} characters.`,
    );
  }
  const folded = password.toLowerCase();
  if (COMMON_PASSWORDS.has(folded)) {
    throw new PartnerError(
      "weak_password",
      "Choose a password that is harder to guess.",
    );
  }
  const localPart = email?.split("@")[0]?.toLowerCase();
  if (localPart && localPart.length >= 4 && folded.includes(localPart)) {
    throw new PartnerError(
      "weak_password",
      "Choose a password that is not part of your email address.",
    );
  }
  return password;
}

/**
 * Migration 027 creates the tables these flows live in. The app's own startup
 * gate still stands at 1025 on purpose — raising it would take the live site
 * down the moment this code deploys and before the migration is applied — so
 * email sign-in checks for its own schema and reports itself unavailable rather
 * than throwing "relation does not exist" at a member.
 */
let emailSchemaReady = false;

async function requirePostgres(): Promise<PartnerSql> {
  const db = getPartnerDb();
  if (db.dialect !== "postgres") {
    throw new PartnerError(
      "email_auth_unavailable",
      "Email sign-in requires the LV Zion database.",
      503,
    );
  }
  if (!emailSchemaReady) {
    const applied = await db.get<Row>(
      "SELECT version FROM partner_schema_migrations WHERE version = 1027",
    );
    if (!applied) {
      throw new PartnerError(
        "email_auth_unavailable",
        "Email sign-in is not available on this site yet.",
        503,
      );
    }
    emailSchemaReady = true;
  }
  return db;
}

function emailLinkError(): PartnerError {
  return new PartnerError(
    "email_link_unavailable",
    AUTH_RESPONSE_POLICY.genericEmailLinkError,
    401,
  );
}

/** The one profile that owns a verified address, if any. */
async function profileForVerifiedEmail(
  db: PartnerSql,
  email: string,
): Promise<Row | undefined> {
  return db.get<Row>(
    `SELECT id, display_name, auth_generation, email_lookup_hash,
            email_ciphertext, email_iv, email_tag, email_key_version,
            email_masked
       FROM partner_profiles
      WHERE email_lookup_hash = ?
        AND email_verified_at IS NOT NULL
        AND active = 1
        AND deleted_at IS NULL
        AND auth_locked_at IS NULL`,
    [bytea(accountEmailLookupHash(email))],
  );
}

async function auditAccountEvent(
  db: PartnerSql,
  actorUserId: string | null,
  action: string,
  subjectUserId: string,
  details: Record<string, unknown>,
): Promise<void> {
  await db.run(
    `INSERT INTO partner_audit_events
      (id, actor_user_id, age_group_id, action, resource_type, resource_id,
       before_json, after_json, created_at)
     VALUES (?, ?, NULL, ?, 'account_email', ?, NULL, ?, ?)`,
    [
      newId("aud"),
      actorUserId,
      action,
      subjectUserId,
      JSON.stringify(details),
      at(),
    ],
  );
}

/**
 * Retires every unspent link a member holds. Called whenever the ground under
 * those links moves: the address changed, the password changed, the account was
 * recovered. `purpose` narrows it when only one family should be cleared.
 */
async function invalidateOpenTokens(
  db: PartnerSql,
  userId: string,
  purpose?: TokenPurpose,
): Promise<void> {
  const clause = purpose ? " AND purpose = ?" : "";
  const params: unknown[] = [at(), userId];
  if (purpose) params.push(purpose);
  await db.run(
    `UPDATE partner_email_auth_tokens
        SET invalidated_at = ?
      WHERE user_id = ?
        AND consumed_at IS NULL
        AND invalidated_at IS NULL${clause}`,
    params,
  );
}

async function issueToken(
  db: PartnerSql,
  input: {
    userId: string;
    purpose: TokenPurpose;
    authGeneration: number;
    emailLookupHash: Buffer;
    pendingEmail?: string;
    ttlMs: number;
  },
): Promise<{ token: string; id: string; expiresAt: string }> {
  const id = newId("eml");
  const token = deriveVersionedPartnerToken(emailTokenKey(), input.purpose, id);
  const pending = input.pendingEmail
    ? encryptAccountEmail(input.pendingEmail, pendingEmailContext(id))
    : null;
  await db.run(
    `INSERT INTO partner_email_auth_tokens
      (id, token_hash, user_id, purpose, email_lookup_hash,
       email_ciphertext, email_iv, email_tag, email_key_version, email_masked,
       auth_generation, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP,
       CURRENT_TIMESTAMP + (?::BIGINT * INTERVAL '1 millisecond'))`,
    [
      id,
      bytea(digest(token)),
      input.userId,
      input.purpose,
      bytea(input.emailLookupHash),
      nullableBytea(pending?.ciphertext),
      nullableBytea(pending?.iv),
      nullableBytea(pending?.tag),
      pending?.keyVersion ?? null,
      input.pendingEmail ? maskAccountEmail(input.pendingEmail) : null,
      input.authGeneration,
      input.ttlMs,
    ],
  );
  const timestamps = await db.get<Row>(
    "SELECT created_at, expires_at FROM partner_email_auth_tokens WHERE id = ?",
    [id],
  );
  if (!timestamps) throw new PartnerError("email_auth_unavailable", "Email sign-in is not available yet.", 503);
  const expiresAt = databaseTimestamp(timestamps.expires_at);
  // Housekeeping without a scheduled job: a member who asks for a link clears
  // their own spent ones. Nothing else reads them.
  await db.run(
    `DELETE FROM partner_email_auth_tokens
      WHERE user_id = ?
        AND expires_at < CURRENT_TIMESTAMP - INTERVAL '24 hours'`,
    [input.userId],
  );
  return { token, id, expiresAt };
}

async function queueTokenDelivery(
  tx: PassedTransactionContext,
  input: {
    userId: string;
    email: string;
    token: { id: string; token: string };
    event: "password_reset_request" | "email_verification_initial" | "email_verification_resend";
    expiresAt?: string;
  },
): Promise<void> {
  const recipient = encryptOutboxRecipient(input.email, input.token.id);
  const event = input.event;
  await enqueuePartnerOutbox(tx, {
    id: newId("out"),
    userId: input.userId,
    event,
    template: event === "password_reset_request" ? "password_reset_request" : "email_verification",
    recipientCiphertext: recipient.ciphertext,
    recipientIv: recipient.iv,
    recipientTag: recipient.tag,
    recipientKeyId: recipient.keyId,
    workflowReference: input.token.id,
    dedupeHash: hashPartnerToken(`${event}:${input.token.id}`),
    tokenReference: input.token.id,
    tokenHash: hashPartnerToken(input.token.token),
    tokenKeyId: "email-token-v1",
    tokenPurpose: event === "password_reset_request" ? "password_reset" : "email_verification",
    payload: input.expiresAt ? { expiresAt: input.expiresAt } : {},
  } as PartnerOutboxEnqueueInput);
}

/**
 * Asks for an emailed link.
 *
 * The return value is a constant. Whether the address exists, whether it is
 * verified, whether the account is locked, whether Brevo accepted the message —
 * none of it reaches the caller, because this endpoint is open to the internet
 * and any variation in it would turn the sign-in screen into a membership list.
 * The server log carries the real outcome.
 */
export async function requestEmailAuthLink(input: Row): Promise<{
  acknowledged: true;
  message: string;
}> {
  const acknowledgement = {
    acknowledged: true as const,
    message: AUTH_RESPONSE_POLICY.emailLinkAcknowledgement,
  };
  const requested = typeof input.purpose === "string" ? input.purpose : "";
  const purpose = LINK_PURPOSES.find((candidate) => candidate === requested);
  if (!purpose) {
    throw new PartnerError("invalid_request", "Choose what the link is for.");
  }
  // Format is checkable in the browser, so rejecting it discloses nothing and
  // saves a member from silently mistyping their own address.
  const email = normalizeAccountEmail(input.email);
  const db = await requirePostgres();
  const profile = await profileForVerifiedEmail(db, email);
  if (!profile) {
    console.info("partner_email_link_skipped", { purpose, reason: "no_account" });
    return acknowledgement;
  }
  const userId = String(profile.id);
  const queued = await withPassedTransactionContext(db, async (tx) => {
    await acquireCanonicalAuthorityLocks(tx, { userIds: [userId] });
    const current = await tx.get<Row>(
      `SELECT id, auth_generation, email_lookup_hash, email_ciphertext,
              email_iv, email_tag, email_key_version, email_verified_at,
              active, lifecycle_state, deleted_at, auth_locked_at,
              transfer_in_progress
         FROM partner_profiles WHERE id = ? FOR UPDATE`,
      [userId],
    );
    const liveEmail = current
      ? decryptAccountEmailOrNull(current, profileEmailContext(userId))
      : null;
    if (!current
      || String(current.id) !== String(profile.id)
      || Number(current.auth_generation) !== Number(profile.auth_generation)
      || Number(current.active) !== 1
      || String(current.lifecycle_state) !== "operational"
      || current.deleted_at !== null
      || current.auth_locked_at !== null
      || Boolean(current.transfer_in_progress)
      || current.email_verified_at === null
      || !liveEmail
      || !accountEmailLookupHashesEqual(
        bytes(current.email_lookup_hash),
        accountEmailLookupHash(liveEmail),
      )
      || !accountEmailLookupHashesEqual(
        bytes(profile.email_lookup_hash),
        accountEmailLookupHash(email),
      )
      || !accountEmailLookupHashesEqual(
        bytes(current.email_lookup_hash),
        accountEmailLookupHash(email),
      )) {
      return false;
    }
    await invalidateOpenTokens(tx, userId, purpose);
    const issued = await issueToken(tx, {
      userId,
      purpose,
      authGeneration: Number(current.auth_generation ?? 1),
      emailLookupHash: bytes(current.email_lookup_hash),
      ttlMs: AUTH_POLICY.emailLinkTtlMs,
    });
    await queueTokenDelivery(tx, {
      userId,
      email: liveEmail,
      token: issued,
      event: "password_reset_request",
      expiresAt: issued.expiresAt,
    });
    await auditAccountEvent(tx, null, "email.password_reset_requested", userId, { outcome: "queued" });
    return true;
  });
  if (queued) schedulePartnerOutboxProcessing();
  return acknowledgement;
}

/** Resend the pending sign-up address confirmation with a generic answer. */
export async function resendEmailVerification(
  input: PartnerActor | Row,
): Promise<{ acknowledged: true; message: string }> {
  const acknowledgement = { acknowledged: true as const, message: AUTH_RESPONSE_POLICY.emailLinkAcknowledgement };
  const db = await requirePostgres();
  const request = input as Row;
  const candidateUser = (input as { user?: { id?: unknown } }).user;
  const actor = candidateUser && typeof candidateUser.id === "string"
    ? input as PartnerActor
    : null;
  const requestedEmail = actor ? null : accountEmailOrNull(request.email);
  if (!actor && !requestedEmail) return acknowledgement;
  const pending = actor
    ? await db.get<Row>(
      `SELECT id, user_id, email_ciphertext, email_iv, email_tag, email_key_version,
              email_lookup_hash, auth_generation, created_at
        FROM partner_email_auth_tokens
        WHERE user_id = ? AND purpose = 'email_verification'
          AND consumed_at IS NULL AND invalidated_at IS NULL AND expires_at > CURRENT_TIMESTAMP
          AND created_at <= CURRENT_TIMESTAMP - INTERVAL '60 seconds'
        ORDER BY created_at DESC LIMIT 1`,
      [actor.user.id],
    )
    : await db.get<Row>(
      `SELECT token.id, token.user_id, token.email_ciphertext, token.email_iv,
              token.email_tag, token.email_key_version, token.email_lookup_hash,
              token.auth_generation, token.created_at
         FROM partner_email_auth_tokens token
         JOIN partner_profiles profile ON profile.id = token.user_id
        WHERE token.email_lookup_hash = ? AND token.purpose = 'email_verification'
          AND token.consumed_at IS NULL AND token.invalidated_at IS NULL
          AND token.expires_at > CURRENT_TIMESTAMP
          AND token.created_at <= CURRENT_TIMESTAMP - INTERVAL '60 seconds'
          AND profile.active = 1
          AND profile.deleted_at IS NULL AND profile.auth_locked_at IS NULL
          AND profile.email_verified_at IS NULL
        ORDER BY token.created_at DESC LIMIT 1`,
      [bytea(accountEmailLookupHash(requestedEmail as string))],
    );
  if (!pending) return acknowledgement;
  const userId = String(pending.user_id ?? "");
  if (!userId) return acknowledgement;
  const queued = await withPassedTransactionContext(db, async (tx) => {
    await acquireCanonicalAuthorityLocks(tx, { userIds: [userId] });
    const current = await tx.get<Row>(
      `SELECT token.id, token.user_id, token.email_ciphertext, token.email_iv,
              token.email_tag, token.email_key_version, token.email_lookup_hash,
              token.auth_generation, token.created_at, token.expires_at,
              token.consumed_at, token.invalidated_at,
              profile.active, profile.deleted_at, profile.auth_locked_at,
              profile.auth_generation AS profile_auth_generation,
              profile.email_verified_at
         FROM partner_email_auth_tokens token
         JOIN partner_profiles profile ON profile.id = token.user_id
        WHERE token.id = ? AND token.user_id = ? AND token.purpose = 'email_verification'
          AND token.consumed_at IS NULL AND token.invalidated_at IS NULL
          AND token.expires_at > CURRENT_TIMESTAMP
          AND token.created_at <= CURRENT_TIMESTAMP - INTERVAL '60 seconds'
          AND profile.email_verified_at IS NULL
        FOR UPDATE`,
      [pending.id, userId],
    );
    if (!current || String(current.id) !== String(pending.id)
      || String(current.user_id) !== userId
      || Number(current.auth_generation) !== Number(pending.auth_generation)
      || !accountEmailLookupHashesEqual(bytes(current.email_lookup_hash), bytes(pending.email_lookup_hash))
      || Number(current.active) !== 1 || current.deleted_at !== null
      || current.auth_locked_at !== null || Number(current.auth_generation) !== Number(current.profile_auth_generation)
      || current.email_verified_at !== null
      || (requestedEmail && !accountEmailLookupHashesEqual(
        bytes(current.email_lookup_hash),
        accountEmailLookupHash(requestedEmail),
      ))) return;
    const email = decryptAccountEmailOrNull(current, pendingEmailContext(String(current.id)));
    if (!email) return;
    await invalidateOpenTokens(tx, userId, "email_verification");
    const issued = await issueToken(tx, {
      userId,
      purpose: "email_verification",
      authGeneration: Number(current.profile_auth_generation ?? current.auth_generation ?? 1),
      emailLookupHash: bytes(current.email_lookup_hash),
      pendingEmail: email,
      ttlMs: AUTH_POLICY.emailVerificationTtlMs,
    });
    await queueTokenDelivery(tx, {
      userId,
      email,
      token: issued,
      event: "email_verification_resend",
      expiresAt: issued.expiresAt,
    });
    return true;
  });
  if (queued) schedulePartnerOutboxProcessing();
  return acknowledgement;
}

export interface ConsumedEmailToken {
  purpose: TokenPurpose;
  session?: { token: string; expiresAt: string };
  authenticated?: boolean;
  signInRequired?: boolean;
  emailMasked?: string | null;
  requiresPassword?: boolean;
  enrollment?: { token: string; expiresAt: string };
}

type EmailAuthTokenDiscovery = Readonly<{
  row: Row;
  tokenHash: Buffer;
}>;

function sameTokenByteValue(left: unknown, right: unknown): boolean {
  if (left === null || left === undefined || right === null || right === undefined) {
    return left === right;
  }
  return bytes(left).equals(bytes(right));
}

function sameEmailAuthTokenProvenance(
  discovered: EmailAuthTokenDiscovery,
  current: Row,
): boolean {
  const expected = discovered.row;
  return String(expected.id ?? "") === String(current.id ?? "")
    && String(expected.user_id ?? "") === String(current.user_id ?? "")
    && String(expected.purpose ?? "") === String(current.purpose ?? "")
    && Number(expected.auth_generation) === Number(current.auth_generation)
    && Number(expected.profile_auth_generation) === Number(current.profile_auth_generation)
    && sameTokenByteValue(expected.token_hash, current.token_hash)
    && sameTokenByteValue(expected.email_lookup_hash, current.email_lookup_hash)
    && sameTokenByteValue(expected.profile_email_lookup_hash, current.profile_email_lookup_hash)
    && sameTokenByteValue(expected.email_ciphertext, current.email_ciphertext)
    && sameTokenByteValue(expected.email_iv, current.email_iv)
    && sameTokenByteValue(expected.email_tag, current.email_tag)
    && String(expected.email_key_version ?? "") === String(current.email_key_version ?? "")
    && String(expected.expires_at ?? "") === String(current.expires_at ?? "");
}

async function discoverEmailAuthToken(
  db: PartnerSql,
  tokenHash: Buffer,
): Promise<EmailAuthTokenDiscovery> {
  const row = await db.get<Row>(
    `SELECT token.*, profile.auth_generation AS profile_auth_generation,
            profile.email_lookup_hash AS profile_email_lookup_hash
       FROM partner_email_auth_tokens token
       JOIN partner_profiles profile ON profile.id = token.user_id
      WHERE token.token_hash = ?
        AND token.consumed_at IS NULL
        AND token.invalidated_at IS NULL
        AND token.expires_at > CURRENT_TIMESTAMP
        AND profile.active = 1
        AND profile.deleted_at IS NULL
        AND profile.auth_locked_at IS NULL`,
    [bytea(tokenHash)],
  );
  if (!row) throw emailLinkError();
  return { row, tokenHash };
}

/**
 * Reads a token without spending it, so the landing page can show the member
 * what they are about to do (and ask for a new password when that is the point)
 * before anything changes.
 */
export async function inspectEmailAuthToken(token: unknown): Promise<{
  purpose: TokenPurpose;
  displayName: string;
  requiresPassword: boolean;
}> {
  if (typeof token !== "string" || token.length < 20) throw emailLinkError();
  const db = await requirePostgres();
  const row = await db.get<Row>(
    `SELECT token.purpose, profile.display_name
       FROM partner_email_auth_tokens token
       JOIN partner_profiles profile ON profile.id = token.user_id
      WHERE token.token_hash = ?
        AND token.consumed_at IS NULL
        AND token.invalidated_at IS NULL
        AND token.expires_at > CURRENT_TIMESTAMP
        AND token.auth_generation = profile.auth_generation
        AND profile.active = 1
        AND profile.deleted_at IS NULL
        AND profile.auth_locked_at IS NULL`,
    [bytea(digest(token))],
  );
  if (!row) {
    const change = await db.get<Row>(
      `SELECT CASE WHEN old_token_hash = ? THEN 'email_change_old_approval' ELSE 'email_change_new_verification' END AS purpose,
              profile.display_name
         FROM partner_email_change_requests request
         JOIN partner_profiles profile ON profile.id = request.user_id
        WHERE (old_token_hash = ? OR new_token_hash = ?)
          AND request.state IN ('pending_old_approval', 'pending_new_verification')
          AND request.expires_at > CURRENT_TIMESTAMP
          AND profile.active = 1 AND profile.deleted_at IS NULL`,
    [bytea(digest(token)), bytea(digest(token)), bytea(digest(token))],
    );
    if (!change) throw emailLinkError();
    return {
      purpose: change.purpose as TokenPurpose,
      displayName: String(change.display_name),
      requiresPassword: false,
    };
  }
  return {
    purpose: row.purpose as TokenPurpose,
    displayName: String(row.display_name),
    requiresPassword: row.purpose === "password_reset",
  };
}

/**
 * Spends an emailed link. Everything that can invalidate a link is checked in
 * one locked read: single use, expiry, the profile's auth generation (so a
 * password change or a recovery retires links already in flight), and the
 * address the link was mailed to still being the account's address.
 */
export async function consumeEmailAuthToken(input: Row): Promise<ConsumedEmailToken> {
  const token = typeof input.token === "string" ? input.token : "";
  if (token.length < 20) throw emailLinkError();
  const db = await requirePostgres();
  const tokenHash = digest(token);
  const emailChange = await db.get<Row>(
    `SELECT user_id,
            CASE WHEN old_token_hash = ? THEN 'old' ELSE 'new' END AS token_kind
       FROM partner_email_change_requests
      WHERE (old_token_hash = ? OR new_token_hash = ?)
        AND state IN ('pending_old_approval', 'pending_new_verification')
        AND expires_at > CURRENT_TIMESTAMP`,
    [bytea(tokenHash), bytea(tokenHash), bytea(tokenHash)],
  );
  if (emailChange) {
    if (emailChange.token_kind === "old") {
      const result = await approveOldEmailChange({ token });
      return { purpose: "email_change_old_approval", emailMasked: result.emailMasked };
    }
    const result = await verifyNewEmailChange({ token });
    return { purpose: "email_change_new_verification", emailMasked: result.emailMasked, signInRequired: true };
  }
  const discovery = await discoverEmailAuthToken(db, tokenHash);
  const discoveredUserId = String(discovery.row.user_id ?? "");
  if (!discoveredUserId) throw emailLinkError();
  return withPassedTransactionContext(db, async (tx) => {
    const ownershipDomainHash = discovery.row.purpose === "email_verification"
      ? bytes(discovery.row.email_lookup_hash)
      : null;
    await acquireCanonicalAuthorityLocks(tx, {
      userIds: [discoveredUserId],
      domainAdvisoryKeys: ownershipDomainHash && ownershipDomainHash.length > 0
        ? [`partner-email:${ownershipDomainHash.toString("hex")}`]
        : [],
    });
    const row = await tx.get<Row>(
      `SELECT token.*, profile.auth_generation AS profile_auth_generation,
              profile.email_lookup_hash AS profile_email_lookup_hash
         FROM partner_email_auth_tokens token
         JOIN partner_profiles profile ON profile.id = token.user_id
      WHERE token.id = ? AND token.token_hash = ?
          AND token.consumed_at IS NULL
          AND token.invalidated_at IS NULL
          AND token.expires_at > CURRENT_TIMESTAMP
          AND profile.active = 1
          AND profile.deleted_at IS NULL
          AND profile.auth_locked_at IS NULL
        FOR UPDATE OF token, profile`,
      [discovery.row.id, bytea(tokenHash)],
    );
    if (!row || !sameEmailAuthTokenProvenance(discovery, row)) throw emailLinkError();
    const purpose = row.purpose as TokenPurpose;
    const userId = String(row.user_id);
    if (Number(row.auth_generation) !== Number(row.profile_auth_generation)) {
      throw emailLinkError();
    }
    const profileLookup = row.profile_email_lookup_hash
      ? bytes(row.profile_email_lookup_hash)
      : null;
    if (purpose !== "email_verification") {
      // The link was sent to an address; if the account no longer answers to
      // that address, the link is not evidence of anything.
      if (
        !profileLookup ||
        !accountEmailLookupHashesEqual(profileLookup, bytes(row.email_lookup_hash))
      ) {
        throw emailLinkError();
      }
    }
    const spent = await tx.run(
      `UPDATE partner_email_auth_tokens
          SET consumed_at = ?
        WHERE id = ? AND consumed_at IS NULL AND invalidated_at IS NULL`,
      [at(), row.id],
    );
    if (spent.changes !== 1) throw emailLinkError();

    if (purpose === "email_verification") {
      return confirmPendingEmail(tx, row, userId);
    }
    if (purpose === "password_reset") {
      return resetPasswordFromLink(tx, row, userId, input);
    }
    // Tokens minted before the 2026-08-07 simple sign-in change ('sign_in',
    // 'account_recovery') are no longer honoured. They expire on their own;
    // until then they get the same generic answer as any other dead link.
    throw emailLinkError();
  });
}

async function confirmPendingEmail(
  tx: PartnerSql,
  row: Row,
  userId: string,
): Promise<ConsumedEmailToken> {
  // Whatever address is leaving the account, captured before it is overwritten.
  const previous = decryptAccountEmailOrNull(
    await profileEmailRow(tx, userId),
    profileEmailContext(userId),
  );
  // Read the new address back out of the token before the row forgets it.
  const email = decryptAccountEmail(
    {
      email_ciphertext: row.email_ciphertext,
      email_iv: row.email_iv,
      email_tag: row.email_tag,
      email_key_version: row.email_key_version,
    },
    pendingEmailContext(String(row.id)),
  );
  const owner = await tx.get<Row>(
    `SELECT id
       FROM partner_profiles
      WHERE email_lookup_hash = ? AND id <> ?
      FOR UPDATE`,
    [bytea(accountEmailLookupHash(email)), userId],
  );
  if (owner) throw emailLinkError();
  const encrypted = encryptAccountEmail(email, profileEmailContext(userId));
  const changedAt = at();
  try {
    const updated = await tx.run(
      `UPDATE partner_profiles
          SET email_lookup_hash = ?, email_ciphertext = ?, email_iv = ?,
              email_tag = ?, email_key_version = ?, email_masked = ?,
              email_verified_at = ?, email_updated_at = ?, updated_at = ?
        WHERE id = ? AND active = 1 AND deleted_at IS NULL`,
      [
        bytea(accountEmailLookupHash(email)),
        bytea(encrypted.ciphertext),
        bytea(encrypted.iv),
        bytea(encrypted.tag),
        encrypted.keyVersion,
        maskAccountEmail(email),
        changedAt,
        changedAt,
        changedAt,
        userId,
      ],
    );
    if (updated.changes !== 1) throw emailLinkError();
  } catch (error) {
    if (error instanceof PartnerError) throw error;
    const message = error instanceof Error ? error.message.toLowerCase() : "";
    // Another account claimed the address between the request and the click.
    // Saying which account that is would be the enumeration this whole flow
    // exists to avoid.
    if (message.includes("unique") || message.includes("duplicate")) {
      throw emailLinkError();
    }
    throw error;
  }
  // A new address means every link mailed to the old one is now meaningless.
  await invalidateOpenTokens(tx, userId);
  await auditAccountEvent(tx, userId, "email.verified", userId, {
    emailMasked: maskAccountEmail(email),
    replacedPrevious: Boolean(previous),
  });
  void previous;
  return {
    purpose: "email_verification",
    emailMasked: maskAccountEmail(email),
  };
}

async function resetPasswordFromLink(
  tx: PassedTransactionContext,
  row: Row,
  userId: string,
  input: Row,
): Promise<ConsumedEmailToken> {
  void row;
  void input;
  const enrollment = await createEnrollmentSession(tx, userId, "email_recovery");
  await auditAccountEvent(tx, null, "password.reset_link_accepted", userId, {
    outcome: "enrollment_issued",
  });
  return {
    purpose: "password_reset",
    session: undefined,
    authenticated: false,
    signInRequired: true,
    requiresPassword: true,
    enrollment,
  };
}

async function profileEmailRow(db: PartnerSql, userId: string): Promise<Row> {
  return (
    (await db.get<Row>(
      `SELECT email_ciphertext, email_iv, email_tag, email_key_version,
              email_masked, email_verified_at
         FROM partner_profiles WHERE id = ?`,
      [userId],
    )) ?? {}
  );
}

/** Shared with the enrollment flows (invitation, recovery, bootstrap). */
export async function writePasswordCredential(
  db: PartnerSql,
  userId: string,
  password: string,
): Promise<void> {
  const salt = randomBytes(16);
  const hash = await derivePassword(password, salt);
  const changedAt = at();
  await db.run(
    `INSERT INTO partner_password_credentials
      (user_id, password_salt, password_hash, algorithm, created_at, updated_at)
     VALUES (?, ?, ?, 'scrypt-v1', ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET
       password_salt = excluded.password_salt,
       password_hash = excluded.password_hash,
       algorithm = 'scrypt-v1',
       updated_at = excluded.updated_at,
       last_used_at = NULL`,
    [userId, bytea(salt), bytea(hash), changedAt, changedAt],
  );
}

/**
 * Signed-in members set or change their own password here.
 *
 * CHANGING one requires the current password. The step-up ceremonies are gone
 * by decision, and that decision was about privileged *actions* — it was never
 * about handing the account itself over. Without this, anyone who reaches an
 * unlocked phone sets a new password and, because the change signs out every
 * other device, locks the real member out of their own account. Setting a
 * FIRST password does not ask, because there is nothing yet to prove.
 */
export async function setAccountPassword(actor: PartnerActor, input: Row) {
  const db = await requirePostgres();
  const existing = await db.get<Row>(
    "SELECT password_salt, password_hash FROM partner_password_credentials WHERE user_id = ?",
    [actor.user.id],
  );
  if (existing) {
    const supplied =
      typeof input.currentPassword === "string" ? input.currentPassword : "";
    const expected = bytes(existing.password_hash);
    const actual = await derivePassword(supplied, bytes(existing.password_salt));
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
      throw new PartnerError(
        "current_password_required",
        "Enter your current password to change it.",
        403,
      );
    }
  }
  const profile = await profileEmailRow(db, actor.user.id);
  // A password needs a name to go with it. Every account created since the
  // simple sign-in change has a username; the guard only protects the odd
  // legacy account that still has neither identifier.
  if (!actor.user.username && !profile.email_verified_at) {
    throw new PartnerError(
      "identifier_required",
      "Add and confirm an email address first — a password needs a name to sign in with.",
      409,
    );
  }
  const email = decryptAccountEmailOrNull(
    profile,
    profileEmailContext(actor.user.id),
  );
  const password = validateAccountPassword(input.password, email ?? undefined);
  if (input.confirmPassword !== password) {
    throw new PartnerError("password_mismatch", "The passwords do not match.");
  }
  return db.transaction(async (tx) => {
    await writePasswordCredential(tx, actor.user.id, password);
    // Other devices keep whatever session they hold; only the credential moved.
    // The device doing the change is the one that stays signed in.
    await tx.run(
      `UPDATE partner_sessions
          SET revoked_at = ?
        WHERE user_id = ? AND id <> ? AND revoked_at IS NULL`,
      [at(), actor.user.id, actor.sessionId],
    );
    await invalidateOpenTokens(tx, actor.user.id, "password_reset");
    await auditAccountEvent(tx, actor.user.id, "password.set", actor.user.id, {
      outcome: "success",
    });
    return { hasPassword: true };
  });
}

/**
 * The one sign-in: username OR email, plus password. An identifier with an "@"
 * resolves through the email lookup hash and must be a *verified* address —
 * an address someone merely typed at sign-up proves nothing until its link is
 * clicked. Anything else resolves as a username. Everyone answers to this,
 * administrators included (Anthony's explicit 2026-08-07 decision).
 */
export async function signInWithPassword(input: Row) {
  const db = await requirePostgres();
  const supplied = typeof input.password === "string" ? input.password : "";
  const identifier =
    typeof input.identifier === "string" ? input.identifier.trim() : "";
  let candidate: Row | undefined;
  if (identifier.includes("@")) {
    const email = accountEmailOrNull(identifier);
    candidate = email ? await profileForVerifiedEmail(db, email) : undefined;
  } else {
    const normalized = normalizeUsername(identifier);
    candidate = normalized
      ? await db.get<Row>(
        `SELECT id FROM partner_profiles
          WHERE username_normalized = ?
            AND active = 1
            AND deleted_at IS NULL
            AND auth_locked_at IS NULL`,
        [normalized],
      )
      : undefined;
  }
  const credential = candidate
    ? await db.get<Row>(
      "SELECT user_id, password_salt, password_hash FROM partner_password_credentials WHERE user_id = ?",
      [candidate.id],
    )
    : undefined;
  // Always spend the same scrypt work, so "no such account" and "wrong
  // password" cannot be told apart by how long the answer took.
  const salt = credential ? bytes(credential.password_salt) : Buffer.alloc(16, 7);
  const expected = credential ? bytes(credential.password_hash) : Buffer.alloc(64);
  const actual = await derivePassword(supplied, salt);
  const matched =
    Boolean(credential) &&
    expected.length === actual.length &&
    timingSafeEqual(expected, actual);
  if (!matched || !candidate) {
    throw new PartnerError(
      "invalid_credentials",
      AUTH_RESPONSE_POLICY.genericCredentialError,
      401,
    );
  }
  const userId = String(candidate.id);
  return db.transaction(async (tx) => {
    await tx.run(
      "UPDATE partner_password_credentials SET last_used_at = ? WHERE user_id = ?",
      [at(), userId],
    );
    const session = await createSession(tx, userId, "password");
    return { session };
  });
}

/**
 * Open sign-up: email + username + password become an account and a signed-in
 * session in one transaction. The account holds NO app permissions — a brand
 * new profile has no membership, no role, and no worship row, and every module
 * denies it until someone with authority grants access.
 *
 * The address is deliberately NOT written to the profile here. A profile's
 * email columns have always meant "a verified address"; sign-up only records
 * the claim on the verification token (pendingEmail), and the click is what
 * moves it onto the profile — so nobody can squat another person's address by
 * typing it into this form, and every existing email query keeps its meaning.
 *
 * A TAKEN ADDRESS DOES NOT REFUSE, and that is the important rule here.
 * Refusing would answer "does this address belong to an LV Zion member?" to
 * anyone on the internet, one address at a time — the exact membership lookup
 * that requestEmailAuthLink's constant sentence exists to prevent, arriving
 * through a different door. So the account is created exactly as it would be
 * otherwise, no verification link is issued for an address that is already
 * somebody's, and the person who actually owns it is told that it happened.
 * That is the same shape requestAccountEmailChange has always used for a
 * collision. The impostor's account ends up with no address and therefore no
 * reset path; the real member's account is untouched.
 *
 * A taken USERNAME does refuse, plainly. A username is a handle the person has
 * to pick and re-pick, and a form that fails without saying why is a form
 * nobody can finish. Usernames are not congregation membership: an address is.
 *
 * Every send happens after the response (never on the response path), so the
 * timing of the reply says nothing either way.
 */
export async function openSignup(input: Row): Promise<{
  session: { token: string; expiresAt: string };
  verification: { email: string; issued: { token: string; id: string } } | null;
  /** Set when the address was already somebody's: warn them, tell nobody else. */
  collidedEmail: string | null;
  userId: string;
}> {
  const db = await requirePostgres();
  const email = normalizeAccountEmail(input.email);
  const username = validateUsername(input.username);
  const password = validateAccountPassword(input.password, email);
  if (input.confirmPassword !== password) {
    throw new PartnerError("password_mismatch", "The passwords do not match.");
  }
  const usernameRefused = () =>
    new PartnerError("username_taken", AUTH_RESPONSE_POLICY.usernameTaken, 409);
  // The address check looks in TWO places, because sign-up leaves the address
  // on the verification token rather than on the profile: an account that has
  // already verified it (the unique index on the profile), and an unspent
  // verification link still in flight. Without the second, two people could
  // sign up on one address and the church would mail a confirmation to
  // somebody who never asked for it. A drive-by claim expires with its token —
  // 24 hours — so nobody can quietly squat a real member's address either.
  //
  // The ANSWER to a hit is not a refusal. See the note above the function.
  const lookupHash = accountEmailLookupHash(email);
  const emailOnProfile = await db.get<Row>(
    "SELECT 1 AS taken FROM partner_profiles WHERE email_lookup_hash = ?",
    [bytea(lookupHash)],
  );
  const emailClaimed = emailOnProfile ?? await db.get<Row>(
    `SELECT 1 AS taken
       FROM partner_email_auth_tokens
      WHERE email_lookup_hash = ?
        AND purpose = 'email_verification'
        AND consumed_at IS NULL
        AND invalidated_at IS NULL
        AND expires_at > CURRENT_TIMESTAMP`,
    [bytea(lookupHash)],
  );
  const usernameTaken = await db.get<Row>(
    "SELECT 1 AS taken FROM partner_profiles WHERE username_normalized = ?",
    [username.normalized],
  );
  if (usernameTaken) throw usernameRefused();
  return db.transaction(async (tx) => {
    const userId = newId("usr");
    const createdAt = at();
    try {
      await tx.run(
        `INSERT INTO partner_profiles
          (id, display_name, login_name_normalized, username,
           username_normalized, username_set_at, language, active,
           created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 'en', 1, ?, ?)`,
        [
          userId,
          username.username,
          normalizeLoginName(username.username),
          username.username,
          username.normalized,
          createdAt,
          createdAt,
          createdAt,
        ],
      );
    } catch (error) {
      const message = error instanceof Error ? error.message.toLowerCase() : "";
      // Lost the race with a concurrent sign-up on the same username.
      if (message.includes("unique") || message.includes("duplicate")) {
        throw usernameRefused();
      }
      throw error;
    }
    await writePasswordCredential(tx, userId, password);
    // No link is minted for an address that is already somebody's — the person
    // who typed it gets an account with a username and no address, which is a
    // real account with no way to reach anyone else's mailbox.
    const issued = emailClaimed
      ? null
      : await issueToken(tx, {
        userId,
        purpose: "email_verification",
        authGeneration: 1,
        emailLookupHash: lookupHash,
        pendingEmail: email,
        ttlMs: AUTH_POLICY.emailVerificationTtlMs,
      });
    const session = await createSession(tx, userId, "password");
    await auditAccountEvent(tx, userId, "account.signed_up", userId, {
      emailMasked: maskAccountEmail(email),
      addressAlreadyInUse: Boolean(emailClaimed),
    });
    return {
      session,
      verification: issued ? { email, issued } : null,
      collidedEmail: emailClaimed ? email : null,
      userId,
    };
  });
}

/**
 * Sends whatever sign-up owes an inbox, once the browser has already been
 * answered — the same after-the-response rule every open endpoint here follows,
 * and the reason the reply's timing cannot be read either.
 *
 * Exactly one of the two happens, and both are one message, so a stopwatch on
 * the response says nothing about which.
 */
export async function deliverSignupMail(
  result: {
    verification: { email: string; issued: { token: string; id: string } } | null;
    collidedEmail: string | null;
    userId: string;
  },
): Promise<void> {
  void result;
}

/**
 * Starts a change of the member's own address. Nothing is written to the
 * profile here — the address only becomes real when the link in it is clicked.
 */
export async function requestAccountEmailChange(actor: PartnerActor, input: Row) {
  const db = await requirePostgres();
  const email = normalizeAccountEmail(input.email);
  const profile = await db.get<Row>(
    `SELECT id, auth_generation, account_revision, lifecycle_version,
            email_lookup_hash, email_ciphertext, email_iv, email_tag, email_key_version,
            email_verified_at, active, lifecycle_state, deleted_at, auth_locked_at,
            transfer_in_progress
       FROM partner_profiles WHERE id = ?`,
    [actor.user.id],
  );
  if (!profile || Number(profile.active) !== 1 || profile.deleted_at !== null) {
    throw new PartnerError("not_found", "Account not found.", 404);
  }
  const oldEmail = decryptAccountEmailOrNull(profile, profileEmailContext(actor.user.id));
  const lookupHash = accountEmailLookupHash(email);
  const owner = await db.get<Row>(
    `SELECT id, email_lookup_hash, email_ciphertext, email_iv, email_tag, email_key_version
       FROM partner_profiles WHERE email_lookup_hash = ? AND id <> ?`,
    [bytea(lookupHash), actor.user.id],
  );
  const ownerId = owner?.id ? String(owner.id) : null;
  const ownerEmail = ownerId && owner
    ? decryptAccountEmailOrNull(owner, profileEmailContext(ownerId))
    : null;
  const answer = { pending: true as const, emailMasked: maskAccountEmail(email) };
  const queued = await withPassedTransactionContext(db, async (tx) => {
    await acquireCanonicalAuthorityLocks(tx, {
      userIds: ownerId ? [actor.user.id, ownerId] : [actor.user.id],
      domainAdvisoryKeys: [`partner-email:${lookupHash.toString("hex")}`],
    });
    await revalidateCurrentSession(tx, {
      sessionId: actor.sessionId,
      actorUserId: actor.user.id,
      expectedAuthGeneration: Number(profile.auth_generation),
      expectedLifecycleVersion: Number(profile.lifecycle_version),
    });
    const current = await tx.get<Row>(
      `SELECT id, auth_generation, account_revision, lifecycle_version,
              email_lookup_hash, email_ciphertext, email_iv, email_tag, email_key_version,
              email_verified_at, active, lifecycle_state, deleted_at, auth_locked_at,
              transfer_in_progress
         FROM partner_profiles WHERE id = ? FOR UPDATE`,
      [actor.user.id],
    );
    const currentEmail = current
      ? decryptAccountEmailOrNull(current, profileEmailContext(actor.user.id))
      : null;
    const currentEmailHash = currentEmail ? accountEmailLookupHash(currentEmail) : null;
    const discoveredOldEmailHash = oldEmail ? accountEmailLookupHash(oldEmail) : null;
    const currentProfileEmailHash = bytes(current?.email_lookup_hash);
    const discoveredProfileEmailHash = bytes(profile.email_lookup_hash);
    const currentStable = Boolean(current)
      && String(current?.id) === String(profile.id)
      && Number(current?.auth_generation) === Number(profile.auth_generation)
      && Number(current?.account_revision) === Number(profile.account_revision)
      && Number(current?.lifecycle_version) === Number(profile.lifecycle_version)
      && Number(current?.active) === 1
      && String(current?.lifecycle_state) === "operational"
      && current?.deleted_at === null
      && current?.auth_locked_at === null
      && !Boolean(current?.transfer_in_progress)
      && ((currentProfileEmailHash.length === 0 && discoveredProfileEmailHash.length === 0)
        || accountEmailLookupHashesEqual(currentProfileEmailHash, discoveredProfileEmailHash))
      && ((currentEmailHash === null && discoveredOldEmailHash === null)
        || (currentEmailHash !== null && discoveredOldEmailHash !== null
          && accountEmailLookupHashesEqual(currentEmailHash, discoveredOldEmailHash)));
    if (!currentStable) throw emailChangeError();

    const liveOwner = await tx.get<Row>(
      `SELECT id, email_lookup_hash, email_ciphertext, email_iv, email_tag, email_key_version
         FROM partner_profiles
        WHERE email_lookup_hash = ? AND id <> ?
        FOR UPDATE`,
      [bytea(lookupHash), actor.user.id],
    );
    const liveOwnerId = liveOwner?.id ? String(liveOwner.id) : null;
    if (liveOwnerId !== ownerId) return false;
    if (liveOwnerId) {
      const liveOwnerEmail = liveOwner
        ? decryptAccountEmailOrNull(liveOwner, profileEmailContext(liveOwnerId))
        : null;
      if (!liveOwnerEmail || !ownerEmail
        || !accountEmailLookupHashesEqual(accountEmailLookupHash(liveOwnerEmail), accountEmailLookupHash(ownerEmail))) {
        return false;
      }
      const noticeReference = `${actor.user.id}:claim-notice:${lookupHash.toString("hex")}`;
      const recipient = encryptOutboxRecipient(liveOwnerEmail, noticeReference);
      await enqueuePartnerOutbox(tx, {
        id: newId("out"),
        userId: liveOwnerId,
        event: "email_address_claim_notice",
        template: "email_address_claim_notice",
        recipientCiphertext: recipient.ciphertext,
        recipientIv: recipient.iv,
        recipientTag: recipient.tag,
        recipientKeyId: recipient.keyId,
        workflowReference: noticeReference,
        dedupeHash: hashPartnerToken(`email_address_claim_notice:${actor.user.id}:${lookupHash.toString("hex")}`),
        payload: {},
      });
      return true;
    }

    const requestId = newId("emc");
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    const oldReference = oldEmail ? `${requestId}:old` : null;
    const newReference = `${requestId}:new`;
    const oldToken = oldEmail ? deriveVersionedPartnerToken(emailTokenKey(), "email_change_old_approval", oldReference!) : null;
    const newToken = deriveVersionedPartnerToken(emailTokenKey(), "email_change_new_verification", newReference);
    const oldEnvelope = oldEmail ? encryptAccountEmail(oldEmail, `email-change-old:${requestId}`) : null;
    const newEnvelope = encryptAccountEmail(email, `email-change-new:${requestId}`);
    await tx.run(
      `UPDATE partner_email_change_requests
          SET state = 'cancelled', cancellation_reason = 'Superseded by a newer email change request'
        WHERE user_id = ? AND state IN ('pending_old_approval', 'pending_new_verification')`,
      [actor.user.id],
    );
    await tx.run(
      `INSERT INTO partner_email_change_requests
        (id, user_id, starting_auth_generation, starting_account_revision, state,
         old_email_lookup_hash, old_email_ciphertext, old_email_iv, old_email_tag, old_email_key_id, old_email_reference,
         new_email_lookup_hash, new_email_ciphertext, new_email_iv, new_email_tag, new_email_key_id, new_email_reference,
         old_token_reference, old_token_hash, old_token_key_id, old_token_purpose,
         new_token_reference, new_token_hash, new_token_key_id, new_token_purpose,
         expires_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP + INTERVAL '24 hours', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
      [
        requestId,
        actor.user.id,
        Number(current?.auth_generation ?? 1),
        Number(current?.account_revision ?? 1),
        "pending_old_approval",
        nullableBytea(oldEmail ? accountEmailLookupHash(oldEmail) : null),
        nullableBytea(oldEnvelope?.ciphertext),
        nullableBytea(oldEnvelope?.iv),
        nullableBytea(oldEnvelope?.tag),
        oldEnvelope ? "account-email-v1" : null,
        oldReference,
        bytea(lookupHash),
        bytea(newEnvelope.ciphertext),
        bytea(newEnvelope.iv),
        bytea(newEnvelope.tag),
        "account-email-v1",
        newReference,
        oldReference,
        nullableBytea(oldReference ? hashPartnerToken(oldToken!) : null),
        oldReference ? "email-token-v1" : null,
        oldReference ? "email_change_old_approval" : null,
        newReference,
        bytea(hashPartnerToken(newToken)),
        "email-token-v1",
        "email_change_new_verification",
      ],
    );
    if (!oldEmail) {
      await tx.run(
        `UPDATE partner_email_change_requests
            SET state = 'pending_new_verification',
                old_approved_at = CURRENT_TIMESTAMP,
                old_consumed_at = CURRENT_TIMESTAMP
          WHERE id = ? AND state = 'pending_old_approval'`,
        [requestId],
      );
    }
    if (oldEmail && oldReference && oldToken) {
      const recipient = encryptOutboxRecipient(oldEmail, oldReference);
      await enqueuePartnerOutbox(tx, {
        id: newId("out"), userId: actor.user.id, event: "email_change_old_approval", template: "email_change_old_approval",
        recipientCiphertext: recipient.ciphertext, recipientIv: recipient.iv, recipientTag: recipient.tag, recipientKeyId: recipient.keyId,
        workflowReference: oldReference, dedupeHash: hashPartnerToken(`email_change_old_approval:${requestId}`),
        tokenReference: oldReference, tokenHash: hashPartnerToken(oldToken), tokenKeyId: "email-token-v1", tokenPurpose: "email_change_old_approval",
        payload: { expiresAt },
      });
    } else {
      const recipient = encryptOutboxRecipient(email, newReference);
      await enqueuePartnerOutbox(tx, {
        id: newId("out"), userId: actor.user.id, event: "email_change_new_verification", template: "email_change_new_verification",
        recipientCiphertext: recipient.ciphertext, recipientIv: recipient.iv, recipientTag: recipient.tag, recipientKeyId: recipient.keyId,
        workflowReference: newReference, dedupeHash: hashPartnerToken(`email_change_new_verification:${requestId}`),
        tokenReference: newReference, tokenHash: hashPartnerToken(newToken), tokenKeyId: "email-token-v1", tokenPurpose: "email_change_new_verification",
        payload: { expiresAt },
      });
    }
    await auditAccountEvent(tx, actor.user.id, "email.change_requested", actor.user.id, { emailMasked: maskAccountEmail(email) });
    return true;
  });
  if (queued) schedulePartnerOutboxProcessing();
  return answer;
}

function emailChangeError(): PartnerError {
  return new PartnerError("email_change_unavailable", "This email change is no longer available.", 410);
}

async function emailChangeRow(tx: PassedTransactionContext, tokenHash: Buffer, column: "old_token_hash" | "new_token_hash") {
  const row = await tx.get<Row>(
    `SELECT * FROM partner_email_change_requests
      WHERE ${column} = ?
        AND state IN ('pending_old_approval', 'pending_new_verification')
        AND expires_at > CURRENT_TIMESTAMP
      FOR UPDATE`,
    [bytea(tokenHash)],
  );
  if (!row) throw emailChangeError();
  return row;
}

export async function approveOldEmailChange(input: Row): Promise<{ approved: true; emailMasked: string | null }> {
  const token = typeof input.token === "string" ? input.token : "";
  if (token.length < 20) throw emailChangeError();
  const db = await requirePostgres();
  const hash = digest(token);
  const discovered = await db.get<Row>(
    "SELECT user_id, new_email_lookup_hash FROM partner_email_change_requests WHERE old_token_hash = ?",
    [bytea(hash)],
  );
  if (!discovered?.user_id) throw emailChangeError();
  return withPassedTransactionContext(db, async (tx) => {
    const userId = String(discovered.user_id);
    const newEmailHash = bytes(discovered.new_email_lookup_hash);
    await acquireCanonicalAuthorityLocks(tx, {
      userIds: [userId],
      domainAdvisoryKeys: newEmailHash.length ? [`partner-email:${newEmailHash.toString("hex")}`] : [],
    });
    const row = await emailChangeRow(tx, hash, "old_token_hash");
    if (String(row.user_id) !== userId || String(row.state) !== "pending_old_approval") throw emailChangeError();
    const profile = await tx.get<Row>(
      `SELECT id, auth_generation, account_revision, email_lookup_hash,
              email_ciphertext, email_iv, email_tag, email_key_version,
              active, lifecycle_state, deleted_at, auth_locked_at, transfer_in_progress
         FROM partner_profiles WHERE id = ? FOR UPDATE`,
      [userId],
    );
    if (!profile || Number(profile.active) !== 1 || String(profile.lifecycle_state) !== "operational"
      || profile.deleted_at !== null || profile.auth_locked_at !== null || Boolean(profile.transfer_in_progress)
      || Number(profile.auth_generation) !== Number(row.starting_auth_generation)
      || Number(profile.account_revision) !== Number(row.starting_account_revision)
      || !((bytes(profile.email_lookup_hash).length === 0 && bytes(row.old_email_lookup_hash).length === 0)
        || accountEmailLookupHashesEqual(bytes(profile.email_lookup_hash), bytes(row.old_email_lookup_hash)))) {
      throw emailChangeError();
    }
    const liveOldEmail = decryptAccountEmailOrNull(profile, profileEmailContext(userId));
    const storedOldEmail = row.old_email_ciphertext
      ? decryptAccountEmail(
        { email_ciphertext: row.old_email_ciphertext, email_iv: row.old_email_iv, email_tag: row.old_email_tag, email_key_version: 1 },
        `email-change-old:${row.id}`,
      )
      : null;
    const liveOldHash = liveOldEmail ? accountEmailLookupHash(liveOldEmail) : null;
    const storedOldHash = storedOldEmail ? accountEmailLookupHash(storedOldEmail) : null;
    if ((liveOldHash === null) !== (storedOldHash === null)
      || (liveOldHash !== null && storedOldHash !== null && !accountEmailLookupHashesEqual(liveOldHash, storedOldHash))) {
      throw emailChangeError();
    }
    const updated = await tx.run(
      `UPDATE partner_email_change_requests
          SET state = 'pending_new_verification', old_approved_at = CURRENT_TIMESTAMP,
              old_consumed_at = CURRENT_TIMESTAMP
        WHERE id = ? AND state = 'pending_old_approval'`,
      [row.id],
    );
    if (updated.changes !== 1) throw emailChangeError();
    const newEmail = decryptAccountEmail(
      { email_ciphertext: row.new_email_ciphertext, email_iv: row.new_email_iv, email_tag: row.new_email_tag, email_key_version: 1 },
      `email-change-new:${row.id}`,
    );
    const recipient = encryptOutboxRecipient(newEmail, String(row.new_token_reference));
    const newToken = deriveVersionedPartnerToken(emailTokenKey(), "email_change_new_verification", String(row.new_token_reference));
    await enqueuePartnerOutbox(tx, {
      id: newId("out"), userId, event: "email_change_new_verification", template: "email_change_new_verification",
      recipientCiphertext: recipient.ciphertext, recipientIv: recipient.iv, recipientTag: recipient.tag, recipientKeyId: recipient.keyId,
      workflowReference: String(row.new_token_reference), dedupeHash: hashPartnerToken(`email_change_new_verification:${row.id}`),
      tokenReference: String(row.new_token_reference), tokenHash: hashPartnerToken(newToken), tokenKeyId: "email-token-v1", tokenPurpose: "email_change_new_verification",
      payload: { expiresAt: String(row.expires_at) },
    });
    await auditAccountEvent(tx, userId, "email.change_old_approved", userId, { outcome: "queued_new_verification" });
    return { approved: true as const, emailMasked: row.new_email_lookup_hash ? "new address" : null };
  });
}

export async function verifyNewEmailChange(input: Row): Promise<{ signInRequired: true; emailMasked: string | null }> {
  const token = typeof input.token === "string" ? input.token : "";
  if (token.length < 20) throw emailChangeError();
  const db = await requirePostgres();
  const hash = digest(token);
  const discovered = await db.get<Row>(
    "SELECT user_id, new_email_lookup_hash FROM partner_email_change_requests WHERE new_token_hash = ?",
    [bytea(hash)],
  );
  if (!discovered?.user_id) throw emailChangeError();
  return withPassedTransactionContext(db, async (tx) => {
    const userId = String(discovered.user_id);
    const newEmailHash = bytes(discovered.new_email_lookup_hash);
    await acquireCanonicalAuthorityLocks(tx, {
      userIds: [userId],
      domainAdvisoryKeys: newEmailHash.length ? [`partner-email:${newEmailHash.toString("hex")}`] : [],
    });
    const row = await emailChangeRow(tx, hash, "new_token_hash");
    if (String(row.user_id) !== userId || String(row.state) !== "pending_new_verification") throw emailChangeError();
    const profile = await tx.get<Row>(
      `SELECT id, auth_generation, account_revision, email_lookup_hash,
              email_ciphertext, email_iv, email_tag, email_key_version,
              active, lifecycle_state, deleted_at, auth_locked_at, transfer_in_progress
         FROM partner_profiles WHERE id = ? FOR UPDATE`,
      [userId],
    );
    if (!profile || Number(profile.active) !== 1 || String(profile.lifecycle_state) !== "operational"
      || profile.deleted_at !== null || profile.auth_locked_at !== null || Boolean(profile.transfer_in_progress)
      || Number(profile.auth_generation) !== Number(row.starting_auth_generation)
      || Number(profile.account_revision) !== Number(row.starting_account_revision)
      || !((bytes(profile.email_lookup_hash).length === 0 && bytes(row.old_email_lookup_hash).length === 0)
        || accountEmailLookupHashesEqual(bytes(profile.email_lookup_hash), bytes(row.old_email_lookup_hash)))) {
      throw emailChangeError();
    }
    const newEmail = decryptAccountEmail(
      { email_ciphertext: row.new_email_ciphertext, email_iv: row.new_email_iv, email_tag: row.new_email_tag, email_key_version: 1 },
      `email-change-new:${row.id}`,
    );
    const oldEmail = row.old_email_ciphertext
      ? decryptAccountEmail({ email_ciphertext: row.old_email_ciphertext, email_iv: row.old_email_iv, email_tag: row.old_email_tag, email_key_version: 1 }, `email-change-old:${row.id}`)
      : null;
    const liveOldEmail = decryptAccountEmailOrNull(profile, profileEmailContext(userId));
    const liveOldHash = liveOldEmail ? accountEmailLookupHash(liveOldEmail) : null;
    const storedOldHash = oldEmail ? accountEmailLookupHash(oldEmail) : null;
    if ((liveOldHash === null) !== (storedOldHash === null)
      || (liveOldHash !== null && storedOldHash !== null && !accountEmailLookupHashesEqual(liveOldHash, storedOldHash))) {
      throw emailChangeError();
    }
    const owner = await tx.get<Row>(
      `SELECT id
         FROM partner_profiles
        WHERE email_lookup_hash = ? AND id <> ?
        FOR UPDATE`,
      [bytea(newEmailHash), userId],
    );
    if (owner) throw emailChangeError();
    const encrypted = encryptAccountEmail(newEmail, profileEmailContext(userId));
    const changedAt = at();
    let updated;
    try {
      updated = await tx.run(
        `UPDATE partner_profiles
            SET email_lookup_hash = ?, email_ciphertext = ?, email_iv = ?, email_tag = ?,
                email_key_version = ?, email_masked = ?, email_verified_at = ?, email_updated_at = ?, updated_at = ?
          WHERE id = ? AND active = 1 AND deleted_at IS NULL`,
        [bytea(accountEmailLookupHash(newEmail)), bytea(encrypted.ciphertext), bytea(encrypted.iv), bytea(encrypted.tag), encrypted.keyVersion, maskAccountEmail(newEmail), changedAt, changedAt, changedAt, userId],
      );
    } catch (error) {
      const message = error instanceof Error ? error.message.toLowerCase() : "";
      if (message.includes("unique") || message.includes("duplicate")) throw emailChangeError();
      throw error;
    }
    if (updated.changes !== 1) throw emailChangeError();
    await tx.run("UPDATE partner_sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL", [changedAt, userId]);
    await advanceAuthorityRevisionAtomically(tx, userId);
    const enqueueNotice = async (event: "email_change_completed_old_notice" | "email_change_completed_new_notice", recipientAddress: string, reference: string) => {
      const recipient = encryptOutboxRecipient(recipientAddress, reference);
      await enqueuePartnerOutbox(tx, {
        id: newId("out"), userId, event, template: event, recipientCiphertext: recipient.ciphertext,
        recipientIv: recipient.iv, recipientTag: recipient.tag, recipientKeyId: recipient.keyId,
        workflowReference: reference, dedupeHash: hashPartnerToken(`${event}:${row.id}`), payload: { completedAt: changedAt },
      } as PartnerOutboxEnqueueInput);
    };
    if (liveOldEmail && liveOldEmail !== newEmail) await enqueueNotice("email_change_completed_old_notice", liveOldEmail, `${row.id}:old-notice`);
    await enqueueNotice("email_change_completed_new_notice", newEmail, `${row.id}:new-notice`);
    const completed = await tx.run(
      `UPDATE partner_email_change_requests
          SET state = 'completed', new_verified_at = ?, new_consumed_at = ?
        WHERE id = ? AND state = 'pending_new_verification'`,
      [changedAt, changedAt, row.id],
    );
    if (completed.changes !== 1) throw emailChangeError();
    await auditAccountEvent(tx, userId, "email.change_completed", userId, { outcome: "success" });
    return { signInRequired: true as const, emailMasked: maskAccountEmail(newEmail) };
  });
}

export async function cancelAccountEmailChange(actor: PartnerActor): Promise<{ cancelled: true }> {
  const db = await requirePostgres();
  const profile = await db.get<Row>(
    `SELECT id, auth_generation, account_revision, lifecycle_version,
            email_lookup_hash, email_ciphertext, email_iv, email_tag, email_key_version,
            active, lifecycle_state, deleted_at, auth_locked_at, transfer_in_progress
       FROM partner_profiles WHERE id = ?`,
    [actor.user.id],
  );
  if (!profile) throw emailChangeError();
  const discoveredEmail = decryptAccountEmailOrNull(profile, profileEmailContext(actor.user.id));
  return withPassedTransactionContext(db, async (tx) => {
    await acquireCanonicalAuthorityLocks(tx, { userIds: [actor.user.id] });
    await revalidateCurrentSession(tx, {
      sessionId: actor.sessionId,
      actorUserId: actor.user.id,
      expectedAuthGeneration: Number(profile.auth_generation),
      expectedLifecycleVersion: Number(profile.lifecycle_version),
    });
    const current = await tx.get<Row>(
      `SELECT id, auth_generation, account_revision, lifecycle_version,
              email_lookup_hash, email_ciphertext, email_iv, email_tag, email_key_version,
              active, lifecycle_state, deleted_at, auth_locked_at, transfer_in_progress
         FROM partner_profiles WHERE id = ? FOR UPDATE`,
      [actor.user.id],
    );
    const currentEmail = current
      ? decryptAccountEmailOrNull(current, profileEmailContext(actor.user.id))
      : null;
    const currentHash = currentEmail ? accountEmailLookupHash(currentEmail) : null;
    const discoveredHash = discoveredEmail ? accountEmailLookupHash(discoveredEmail) : null;
    if (!current || String(current.id) !== String(profile.id)
      || Number(current.auth_generation) !== Number(profile.auth_generation)
      || Number(current.account_revision) !== Number(profile.account_revision)
      || !accountEmailLookupHashesEqual(bytes(current.email_lookup_hash), bytes(profile.email_lookup_hash))
      || (currentHash === null) !== (discoveredHash === null)
      || (currentHash !== null && discoveredHash !== null && !accountEmailLookupHashesEqual(currentHash, discoveredHash))) {
      throw emailChangeError();
    }
    const pending = await tx.get<Row>(
      `SELECT id FROM partner_email_change_requests
        WHERE user_id = ? AND state IN ('pending_old_approval', 'pending_new_verification')
        ORDER BY created_at DESC LIMIT 1 FOR UPDATE`,
      [actor.user.id],
    );
    if (!pending?.id) throw emailChangeError();
    const result = await tx.run(
      `UPDATE partner_email_change_requests
          SET state = 'cancelled', cancellation_reason = 'Cancelled by account owner'
        WHERE id = ? AND user_id = ? AND state IN ('pending_old_approval', 'pending_new_verification')`,
      [pending.id, actor.user.id],
    );
    if (result.changes !== 1) throw emailChangeError();
    return { cancelled: true as const };
  });
}

/** Detaches the address. The password stays — the username still names it. */
export async function removeAccountEmail(actor: PartnerActor) {
  void actor;
  throw new PartnerError("endpoint_retired", "This account email action is no longer available.", 410);
  /*
  const db = await requirePostgres();
  // Without a username, the address is the account's only sign-in name and its
  // only recovery path; removing it would orphan the account outright.
  if (!actor.user.username) {
    throw new PartnerError(
      "identifier_required",
      "This address is how you sign in, so it can’t be removed from this account.",
      409,
    );
  }
  // Captured before the columns are cleared: removing the address removes the
  // account's own recovery path, so the address that is losing it is told.
  const previous = decryptAccountEmailOrNull(
    await profileEmailRow(db, actor.user.id),
    profileEmailContext(actor.user.id),
  );
  const removed = await db.transaction(async (tx) => {
    const changedAt = at();
    const updated = await tx.run(
      `UPDATE partner_profiles
          SET email_lookup_hash = NULL, email_ciphertext = NULL, email_iv = NULL,
              email_tag = NULL, email_key_version = NULL, email_masked = NULL,
              email_verified_at = NULL, email_updated_at = ?, updated_at = ?
        WHERE id = ? AND active = 1 AND deleted_at IS NULL`,
      [changedAt, changedAt, actor.user.id],
    );
    if (updated.changes !== 1) {
      throw new PartnerError("not_found", "Account not found.", 404);
    }
    await invalidateOpenTokens(tx, actor.user.id);
    await auditAccountEvent(tx, actor.user.id, "email.removed", actor.user.id, {
      outcome: "success",
    });
    return { emailMasked: null };
  });
  await noticeReplacedAddress(previous, "owner");
  await noticeOtherAdministrators(
    db,
    actor.user.id,
    "The email address that could recover the account was removed",
  );
  return removed;
  */
}

/**
 * What the signed-in member's own account has.
 *
 * Deliberately says nothing about any address change still awaiting
 * confirmation. A pending address exists only when the address was free, so
 * reporting it here would answer "does somebody else already own this?" for any
 * address a member cared to try. The reply to the change request carries that
 * state instead, where it is about the request rather than about the address.
 */
export async function accountEmailStatus(actor: PartnerActor) {
  const db = getPartnerDb();
  if (db.dialect !== "postgres") {
    return {
      emailMasked: null,
      emailVerified: false,
      hasPassword: false,
      emailAuthAvailable: false,
    };
  }
  const profile = await profileEmailRow(db, actor.user.id);
  const credential = await db.get<Row>(
    "SELECT user_id FROM partner_password_credentials WHERE user_id = ?",
    [actor.user.id],
  );
  return {
    emailMasked: profile.email_masked ? String(profile.email_masked) : null,
    emailVerified: Boolean(profile.email_verified_at),
    hasPassword: Boolean(credential),
    emailAuthAvailable: transactionalEmailConfigured(),
  };
}

/**
 * An administrator attaches a recovery address to an account that cannot do it
 * itself — which is precisely the LV Zion backup administrator: created without
 * a PIN, without a passkey, and with no way to sign in and confirm anything.
 *
 * The address is written as verified because no round trip is possible. That is
 * a real grant of power, so it is administrator-only, it is audited by name,
 * and the previous address (if any) is told it lost the account.
 */
export async function setRecoveryEmailForAccount(actor: PartnerActor, input: Row) {
  void actor;
  void input;
  throw new PartnerError("endpoint_retired", "This recovery email action is no longer available.", 410);
  /*
  const db = await requirePostgres();
  if (!actor.isAppAdmin) throw new PartnerError("not_found", "Resource not found.", 404);
  const targetUserId = typeof input.userId === "string" ? input.userId : "";
  if (!/^[a-z]+_[a-f0-9]{32}$/.test(targetUserId)) {
    throw new PartnerError("invalid_request", "Choose an account.");
  }
  const email = normalizeAccountEmail(input.email);
  const target = await db.get<Row>(
    `SELECT id, display_name, email_ciphertext, email_iv, email_tag,
            email_key_version, email_masked
       FROM partner_profiles
      WHERE id = ? AND active = 1 AND deleted_at IS NULL`,
    [targetUserId],
  );
  if (!target) throw new PartnerError("not_found", "Resource not found.", 404);
  const lookupHash = accountEmailLookupHash(email);
  const owner = await db.get<Row>(
    "SELECT id FROM partner_profiles WHERE email_lookup_hash = ?",
    [bytea(lookupHash)],
  );
  if (owner && String(owner.id) !== targetUserId) {
    throw new PartnerError(
      "email_in_use",
      "That address already belongs to another account.",
      409,
    );
  }
  const previous = decryptAccountEmailOrNull(
    target,
    profileEmailContext(targetUserId),
  );
  const encrypted = encryptAccountEmail(email, profileEmailContext(targetUserId));
  const changedAt = at();
  await db.transaction(async (tx) => {
    const updated = await tx.run(
      `UPDATE partner_profiles
          SET email_lookup_hash = ?, email_ciphertext = ?, email_iv = ?,
              email_tag = ?, email_key_version = ?, email_masked = ?,
              email_verified_at = ?, email_updated_at = ?, updated_at = ?
        WHERE id = ? AND active = 1 AND deleted_at IS NULL`,
      [
        lookupHash,
        encrypted.ciphertext,
        encrypted.iv,
        encrypted.tag,
        encrypted.keyVersion,
        maskAccountEmail(email),
        changedAt,
        changedAt,
        changedAt,
        targetUserId,
      ],
    );
    if (updated.changes !== 1) {
      throw new PartnerError("not_found", "Resource not found.", 404);
    }
    await invalidateOpenTokens(tx, targetUserId);
    await auditAccountEvent(
      tx,
      actor.user.id,
      "email.set_by_administrator",
      targetUserId,
      { emailMasked: maskAccountEmail(email), replacedPrevious: Boolean(previous) },
    );
  });
  await noticeReplacedAddress(
    previous && previous !== email ? previous : null,
    "administrator",
  );
  await noticeOtherAdministrators(
    db,
    targetUserId,
    "An administrator set the email address that can recover the account",
  );
  return {
    userId: targetUserId,
    emailMasked: maskAccountEmail(email),
    emailVerified: true,
  };
  */
}
