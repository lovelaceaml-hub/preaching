import {
  createHash,
  randomBytes,
  scrypt as nodeScrypt,
  timingSafeEqual,
} from "node:crypto";
import { after } from "next/server";
import { AUTH_POLICY, AUTH_RESPONSE_POLICY } from "./auth-policy";
import { newId, newOpaqueToken } from "./crypto";
import { getPartnerDb, type PartnerSql } from "./db";
import {
  publicOrigin,
  sendTransactionalEmail,
  transactionalEmailConfigured,
  type EmailDeliveryOutcome,
} from "./email-delivery";
import {
  accountEmailLookupHash,
  accountEmailLookupHashesEqual,
  decryptAccountEmail,
  decryptAccountEmailOrNull,
  encryptAccountEmail,
  maskAccountEmail,
  normalizeAccountEmail,
  pendingEmailContext,
  profileEmailContext,
} from "./email-identity";
import { createEnrollmentSession } from "./passkeys";
import { requiresPasskeySignIn } from "./privileged-accounts";
import { requireRecentAuthentication, requireRecentPasskey } from "./reauth";
import { createSession } from "./service";
import { administratorNotificationAddress } from "./support";
import { PartnerError, type PartnerActor } from "./types";

type Row = Record<string, unknown>;

export type EmailLinkPurpose = "sign_in" | "password_reset" | "account_recovery";
type TokenPurpose = EmailLinkPurpose | "email_verification";

const LINK_PURPOSES: readonly EmailLinkPurpose[] = [
  "sign_in",
  "password_reset",
  "account_recovery",
];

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

function digest(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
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
    [accountEmailLookupHash(email)],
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
  const token = newOpaqueToken();
  const createdAt = at();
  const expiresAt = new Date(Date.now() + input.ttlMs).toISOString();
  const pending = input.pendingEmail
    ? encryptAccountEmail(input.pendingEmail, pendingEmailContext(id))
    : null;
  await db.run(
    `INSERT INTO partner_email_auth_tokens
      (id, token_hash, user_id, purpose, email_lookup_hash,
       email_ciphertext, email_iv, email_tag, email_key_version, email_masked,
       auth_generation, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      digest(token),
      input.userId,
      input.purpose,
      input.emailLookupHash,
      pending?.ciphertext ?? null,
      pending?.iv ?? null,
      pending?.tag ?? null,
      pending?.keyVersion ?? null,
      input.pendingEmail ? maskAccountEmail(input.pendingEmail) : null,
      input.authGeneration,
      createdAt,
      expiresAt,
    ],
  );
  // Housekeeping without a scheduled job: a member who asks for a link clears
  // their own spent ones. Nothing else reads them.
  await db.run(
    `DELETE FROM partner_email_auth_tokens
      WHERE user_id = ?
        AND expires_at < ?`,
    [input.userId, new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()],
  );
  return { token, id, expiresAt };
}

/**
 * The token rides in the URL *fragment*, not the path.
 *
 * A fragment is never sent to a server, so a link in an inbox cannot end up in
 * the hosting platform's request log, in a proxy log, or in a Referer header —
 * and the page reads it in the browser. `Referrer-Policy: no-referrer` and
 * `Cache-Control: private, no-store` already cover `/partner/:path*`
 * (next.config.ts); this closes the one channel they cannot.
 */
function linkUrl(token: string): string {
  return `${publicOrigin()}/partner/email#${encodeURIComponent(token)}`;
}

const LINK_MINUTES = Math.round(AUTH_POLICY.emailLinkTtlMs / 60_000);
const VERIFICATION_HOURS = Math.round(AUTH_POLICY.emailVerificationTtlMs / 3_600_000);

const MESSAGES: Record<TokenPurpose, (url: string) => { subject: string; text: string }> = {
  sign_in: (url) => ({
    subject: "Your LV Zion sign-in link",
    text: [
      "Open this link to sign in to LV Zion:",
      url,
      "",
      `The link works once and expires in ${LINK_MINUTES} minutes.`,
      "If you did not ask to sign in, you can ignore this message — nothing has changed.",
      "",
      "Administrators and Worship coordinators sign in with Face ID or a passkey instead.",
      "If you have lost yours, choose “I can’t sign in” on the sign-in screen.",
    ].join("\n"),
  }),
  password_reset: (url) => ({
    subject: "Set a new LV Zion password",
    text: [
      "Open this link to choose a new password for LV Zion:",
      url,
      "",
      `The link works once and expires in ${LINK_MINUTES} minutes.`,
      "If you did not ask for this, you can ignore this message — your password has not changed.",
    ].join("\n"),
  }),
  account_recovery: (url) => ({
    subject: "Recover your LV Zion account",
    text: [
      "Open this link to get back into your LV Zion account:",
      url,
      "",
      "You will set a new PIN and add Face ID, fingerprint, or a device passkey.",
      "Everything signed in elsewhere is signed out.",
      "",
      `The link works once and expires in ${LINK_MINUTES} minutes.`,
      "If you did not ask for this, tell a coordinator — someone has your address.",
    ].join("\n"),
  }),
  email_verification: (url) => ({
    subject: "Confirm your email address for LV Zion",
    text: [
      "Open this link to confirm this address for your LV Zion account:",
      url,
      "",
      "Once confirmed you can sign in with an emailed link or with a password.",
      `The link works once and expires in ${VERIFICATION_HOURS} hours.`,
      "If you did not ask for this, you can ignore this message.",
    ].join("\n"),
  }),
};

async function deliverLink(
  purpose: TokenPurpose,
  email: string,
  token: string,
): Promise<EmailDeliveryOutcome> {
  const message = MESSAGES[purpose](linkUrl(token));
  return sendTransactionalEmail({ to: email, ...message });
}

/**
 * Tells an address it is no longer the one on the account.
 *
 * The address that can recover an account is the account. Moving it silently is
 * how somebody riding a borrowed session takes an account permanently, so the
 * outgoing address always hears about it.
 */
async function noticeReplacedAddress(
  previous: string | null,
  by: "owner" | "administrator",
): Promise<void> {
  if (!previous) return;
  await sendTransactionalEmail({
    to: previous,
    subject: "The email address on your LV Zion account changed",
    text: [
      by === "administrator"
        ? "An administrator replaced the email address on an LV Zion account that used this address."
        : "The email address on the LV Zion account that used this address was changed.",
      "",
      "That address, not this one, can now sign in and recover the account.",
      "",
      "If you did not do this, tell the church administrator today.",
    ].join("\n"),
  });
}

/**
 * Tells the other administrators that a protected account changed hands.
 *
 * Self-service email recovery is what makes the backup administrator
 * lockout-proof, and an administrator can attach a recovery address to any
 * account. Both are real grants of power over an account that can read member
 * health and contact details, so neither happens quietly: every other
 * administrator with a support notification address hears about it.
 */
async function noticeOtherAdministrators(
  db: PartnerSql,
  subjectUserId: string,
  what: string,
): Promise<void> {
  const protectedTarget = await db.get<Row>(
    `SELECT EXISTS (
       SELECT 1 FROM partner_global_role_appointments
        WHERE user_id = ? AND ended_at IS NULL
     ) OR EXISTS (
       SELECT 1 FROM partner_scoped_role_appointments
        WHERE user_id = ? AND role = 'group_leader' AND ended_at IS NULL
     ) AS protected`,
    [subjectUserId, subjectUserId],
  );
  if (!protectedTarget?.protected) return;
  const subject = await db.get<Row>(
    "SELECT display_name FROM partner_profiles WHERE id = ?",
    [subjectUserId],
  );
  const rows = await db.all<Row>(
    `SELECT DISTINCT profile.id,
            profile.support_notification_email_ciphertext,
            profile.support_notification_email_iv,
            profile.support_notification_email_tag,
            profile.support_notification_email_key_version
       FROM partner_profiles profile
       JOIN partner_global_role_appointments role
         ON role.user_id = profile.id
        AND role.role = 'app_admin'
        AND role.ended_at IS NULL
      WHERE profile.active = 1
        AND profile.deleted_at IS NULL
        AND profile.id <> ?
        AND profile.support_notification_email_ciphertext IS NOT NULL`,
    [subjectUserId],
  );
  for (const row of rows) {
    const address = administratorNotificationAddress(row);
    if (!address) continue;
    await sendTransactionalEmail({
      to: address,
      subject: "LV Zion: a leadership account changed",
      text: [
        `${what} on the account for ${String(subject?.display_name ?? "a leader")}.`,
        "",
        "If this was not expected, review the account today at",
        `${publicOrigin()}/partner/manage`,
      ].join("\n"),
    });
  }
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
  await invalidateOpenTokens(db, userId, purpose);
  const issued = await issueToken(db, {
    userId,
    purpose,
    authGeneration: Number(profile.auth_generation ?? 1),
    emailLookupHash: bytes(profile.email_lookup_hash),
    ttlMs: AUTH_POLICY.emailLinkTtlMs,
  });
  // Delivery happens AFTER the response is sent. Waiting on Brevo here would
  // make the known-address branch hundreds of milliseconds slower than the
  // unknown-address branch, and a stopwatch would read out the membership list
  // that the identical response bodies above exist to hide.
  await deliverAfterResponding(db, purpose, email, issued, userId);
  return acknowledgement;
}

/**
 * Sends the link and records the outcome once the caller has already been
 * answered. Exported shape kept awaitable so tests can drive it inline: outside
 * a request `after()` is unavailable, and the work simply runs in place.
 */
async function deliverAfterResponding(
  db: PartnerSql,
  purpose: EmailLinkPurpose,
  email: string,
  issued: { token: string; id: string },
  userId: string,
): Promise<void> {
  // Started once. `after()` is handed the running promise rather than a
  // callback, so a runtime that refuses the hand-off cannot cause a second
  // send — the same promise is simply awaited inline instead.
  const pending = (async () => {
    try {
      const outcome = await deliverLink(purpose, email, issued.token);
      if (outcome !== "sent") {
        await db.run(
          "UPDATE partner_email_auth_tokens SET invalidated_at = ? WHERE id = ?",
          [at(), issued.id],
        );
      }
      console.info("partner_email_link_requested", { purpose, outcome });
      await auditAccountEvent(db, null, `email.${purpose}_requested`, userId, {
        outcome,
      });
    } catch {
      // The caller has already been answered, so a failure here must not become
      // an unhandled rejection. The unsent link simply expires.
      console.warn("partner_email_link_delivery_failed", { purpose });
    }
  })();
  try {
    after(pending);
  } catch {
    // Not inside a request (a test, a script): finish the same work inline.
    await pending;
  }
}

export interface ConsumedEmailToken {
  purpose: TokenPurpose;
  session?: { token: string; expiresAt: string };
  enrollment?: { token: string; expiresAt: string };
  emailMasked?: string | null;
  requiresPassword?: boolean;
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
        AND token.expires_at > ?::TIMESTAMPTZ
        AND token.auth_generation = profile.auth_generation
        AND profile.active = 1
        AND profile.deleted_at IS NULL
        AND profile.auth_locked_at IS NULL`,
    [digest(token), at()],
  );
  if (!row) throw emailLinkError();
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
  return db.transaction(async (tx) => {
    const row = await tx.get<Row>(
      `SELECT token.*, profile.auth_generation AS profile_auth_generation,
              profile.email_lookup_hash AS profile_email_lookup_hash
         FROM partner_email_auth_tokens token
         JOIN partner_profiles profile ON profile.id = token.user_id
        WHERE token.token_hash = ?
          AND token.consumed_at IS NULL
          AND token.invalidated_at IS NULL
          AND token.expires_at > ?::TIMESTAMPTZ
          AND profile.active = 1
          AND profile.deleted_at IS NULL
          AND profile.auth_locked_at IS NULL
        FOR UPDATE OF token`,
      [digest(token), at()],
    );
    if (!row) throw emailLinkError();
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
    if (purpose === "account_recovery") {
      return recoverAccountByEmail(tx, userId);
    }
    if (await requiresPasskeySignIn(tx, userId)) {
      throw new PartnerError(
        "passkey_required",
        AUTH_RESPONSE_POLICY.passkeyOnlyAccount,
        403,
      );
    }
    if (purpose === "password_reset") {
      return resetPasswordFromLink(tx, row, userId, input);
    }
    const session = await createSession(tx, userId, "email_link");
    await auditAccountEvent(tx, userId, "email.sign_in", userId, {
      outcome: "success",
    });
    return { purpose, session };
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
        accountEmailLookupHash(email),
        encrypted.ciphertext,
        encrypted.iv,
        encrypted.tag,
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
  if (previous && previous !== email) {
    await noticeReplacedAddress(previous, "owner");
    await noticeOtherAdministrators(
      tx,
      userId,
      "The email address that can recover the account was changed",
    );
  }
  return {
    purpose: "email_verification",
    emailMasked: maskAccountEmail(email),
  };
}

async function resetPasswordFromLink(
  tx: PartnerSql,
  row: Row,
  userId: string,
  input: Row,
): Promise<ConsumedEmailToken> {
  const email = decryptAccountEmailOrNull(
    await profileEmailRow(tx, userId),
    profileEmailContext(userId),
  );
  const password = validateAccountPassword(input.password, email ?? undefined);
  if (input.confirmPassword !== password) {
    throw new PartnerError("password_mismatch", "The passwords do not match.");
  }
  await writePasswordCredential(tx, userId, password);
  const changedAt = at();
  // A reset is a statement that the old credentials may be in the wrong hands.
  await tx.run(
    "UPDATE partner_sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL",
    [changedAt, userId],
  );
  await tx.run(
    `UPDATE partner_profiles
        SET auth_generation = auth_generation + 1, updated_at = ?
      WHERE id = ?`,
    [changedAt, userId],
  );
  await invalidateOpenTokens(tx, userId);
  await auditAccountEvent(tx, userId, "password.reset", userId, {
    outcome: "success",
  });
  const session = await createSession(tx, userId, "password");
  return { purpose: "password_reset", session };
}

/**
 * The lockout-proof path, and the reason Section 3 exists: an account whose
 * address is verified can always get back to a *setup* session by proving it
 * still holds that mailbox. It is deliberately not a signed-in session — it is
 * the same restricted enrollment the leader-issued recovery link produces, so
 * the member still has to set a PIN and add a passkey before the account works.
 *
 * It is recorded as its own enrollment purpose, 'email_recovery', rather than
 * borrowing 'recovery'. The authority behind a leader-issued link is the
 * leader's appointment, which requireRecoveryAuthority() re-checks at every
 * step; the authority behind this one is control of the verified address, which
 * the click proved. The schema keeps them apart so neither rule has to bend.
 */
async function recoverAccountByEmail(
  tx: PartnerSql,
  userId: string,
): Promise<ConsumedEmailToken> {
  const changedAt = at();
  await tx.run(
    "UPDATE partner_sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL",
    [changedAt, userId],
  );
  await tx.run(
    `UPDATE partner_profiles
        SET auth_generation = auth_generation + 1, updated_at = ?
      WHERE id = ?`,
    [changedAt, userId],
  );
  await invalidateOpenTokens(tx, userId);
  const enrollment = await createEnrollmentSession(tx, userId, "email_recovery");
  await auditAccountEvent(tx, userId, "account.recovered_by_email", userId, {
    outcome: "enrollment_issued",
  });
  await noticeOtherAdministrators(
    tx,
    userId,
    "The account was recovered by email, and a new PIN and passkey are being set",
  );
  return { purpose: "account_recovery", enrollment };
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

async function writePasswordCredential(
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
    [userId, salt, hash, changedAt, changedAt],
  );
}

/** Signed-in members set or change their own password here. */
export async function setAccountPassword(actor: PartnerActor, input: Row) {
  const db = await requirePostgres();
  await requireRecentAuthentication(actor, "changing your password");
  const profile = await profileEmailRow(db, actor.user.id);
  if (!profile.email_verified_at) {
    throw new PartnerError(
      "email_required",
      "Add and confirm your email address first — it is the name you sign in with.",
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

/** Email + password sign-in. */
export async function verifyAccountPassword(input: Row) {
  const db = await requirePostgres();
  const supplied = typeof input.password === "string" ? input.password : "";
  const email = (() => {
    try {
      return normalizeAccountEmail(input.email);
    } catch {
      return null;
    }
  })();
  const candidate = email ? await profileForVerifiedEmail(db, email) : undefined;
  const credential = candidate
    ? await db.get<Row>(
      "SELECT user_id, password_salt, password_hash FROM partner_password_credentials WHERE user_id = ?",
      [candidate.id],
    )
    : undefined;
  // Always spend the same scrypt work, so "no such address" and "wrong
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
  if (await requiresPasskeySignIn(db, userId)) {
    throw new PartnerError(
      "passkey_required",
      AUTH_RESPONSE_POLICY.passkeyOnlyAccount,
      403,
    );
  }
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
 * Starts a change of the member's own address. Nothing is written to the
 * profile here — the address only becomes real when the link in it is clicked.
 */
export async function requestAccountEmailChange(actor: PartnerActor, input: Row) {
  const db = await requirePostgres();
  const email = normalizeAccountEmail(input.email);
  // For an account that signs in with a passkey, the verified address is a way
  // back in. Changing it is therefore a sensitive change, not a preference.
  if (await requiresPasskeySignIn(db, actor.user.id)) {
    await requireRecentPasskey(actor, "changing the account email address");
  } else {
    await requireRecentAuthentication(actor, "changing your email address");
  }
  if (!transactionalEmailConfigured()) {
    throw new PartnerError(
      "email_delivery_unavailable",
      "Email is not configured for this site yet, so the confirmation link cannot be sent.",
      503,
    );
  }
  const profile = await db.get<Row>(
    "SELECT auth_generation FROM partner_profiles WHERE id = ? AND active = 1 AND deleted_at IS NULL",
    [actor.user.id],
  );
  if (!profile) throw new PartnerError("not_found", "Account not found.", 404);
  const lookupHash = accountEmailLookupHash(email);
  const owner = await db.get<Row>(
    "SELECT id FROM partner_profiles WHERE email_lookup_hash = ?",
    [lookupHash],
  );
  await invalidateOpenTokens(db, actor.user.id, "email_verification");
  if (owner && String(owner.id) !== actor.user.id) {
    // Taken by somebody else. The requester is told exactly what they would be
    // told if it were free; the real owner is told that it happened.
    await sendTransactionalEmail({
      to: email,
      subject: "Someone tried to add your address to LV Zion",
      text: [
        "Somebody asked to attach this address to a different LV Zion account.",
        "Nothing changed, and no link was sent to them.",
        "",
        "If this was you, sign in to the account that already uses this address.",
        "If it was not, you can ignore this message.",
      ].join("\n"),
    });
    console.info("partner_email_change_collision", { outcome: "notified_owner" });
    return { pending: true as const, emailMasked: maskAccountEmail(email) };
  }
  const issued = await issueToken(db, {
    userId: actor.user.id,
    purpose: "email_verification",
    authGeneration: Number(profile.auth_generation ?? 1),
    emailLookupHash: lookupHash,
    pendingEmail: email,
    ttlMs: AUTH_POLICY.emailVerificationTtlMs,
  });
  const outcome = await deliverLink("email_verification", email, issued.token);
  if (outcome !== "sent") {
    await db.run(
      "UPDATE partner_email_auth_tokens SET invalidated_at = ? WHERE id = ?",
      [at(), issued.id],
    );
    throw new PartnerError(
      "email_delivery_failed",
      "The confirmation email could not be sent. Try again in a moment.",
      502,
    );
  }
  await auditAccountEvent(
    db,
    actor.user.id,
    "email.change_requested",
    actor.user.id,
    { emailMasked: maskAccountEmail(email) },
  );
  return { pending: true as const, emailMasked: maskAccountEmail(email) };
}

/** Detaches the address, and with it password sign-in, which has no other name. */
export async function removeAccountEmail(actor: PartnerActor) {
  const db = await requirePostgres();
  await requireRecentAuthentication(actor, "removing your email address");
  // Captured before the columns are cleared: removing the address destroys the
  // account's own way back in, so the address that is losing it is told.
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
    await tx.run("DELETE FROM partner_password_credentials WHERE user_id = ?", [
      actor.user.id,
    ]);
    await invalidateOpenTokens(tx, actor.user.id);
    await auditAccountEvent(tx, actor.user.id, "email.removed", actor.user.id, {
      outcome: "success",
    });
    return { emailMasked: null, hasPassword: false };
  });
  await noticeReplacedAddress(previous, "owner");
  await noticeOtherAdministrators(
    db,
    actor.user.id,
    "The email address that could recover the account was removed",
  );
  return removed;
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
 * a real grant of power, so it costs a passkey step-up, it is audited by name,
 * and the previous address (if any) is told it lost the account.
 */
export async function setRecoveryEmailForAccount(actor: PartnerActor, input: Row) {
  const db = await requirePostgres();
  if (!actor.isAppAdmin) throw new PartnerError("not_found", "Resource not found.", 404);
  await requireRecentPasskey(actor, "setting an account recovery email");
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
    [lookupHash],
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
}
