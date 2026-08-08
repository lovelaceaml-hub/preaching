import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { decodeBase64Key } from "./contact";
import { PartnerError } from "./types";

/**
 * The account email address: the identity behind magic-link sign-in, email +
 * password sign-in, password reset, and self-service account recovery.
 *
 * The address is never stored in plaintext. Two independent secrets protect it:
 *
 *   PARTNER_EMAIL_LOOKUP_KEY        keyed HMAC, so "which account owns this
 *                                   address?" can be answered by an indexed
 *                                   equality search without a readable column
 *   PARTNER_EMAIL_ENCRYPTION_KEY_V1 AES-256-GCM, so the address can still be
 *                                   mailed to, and shown back to its owner
 *
 * Both fail closed in production. A deployment that has not been given the keys
 * cannot sign anybody in by email — it does not quietly fall back to a weaker
 * scheme, and it does not write a row it could not read back.
 */

const DEVELOPMENT_LOOKUP_KEY = "local-lv-zion-account-email-lookup-key-0001";
const DEVELOPMENT_ENCRYPTION_KEY = Buffer.alloc(32, 11);
const LOOKUP_DOMAIN = "lv-zion-account-email:v1:";
const MAX_EMAIL_LENGTH = 254;
// Deliberately stricter than RFC 5322: one @, no spaces, no quoting, a dotted
// domain, and no leading/trailing dot in either half. Church members type
// ordinary addresses; anything exotic is far likelier to be a typo.
const EMAIL_PATTERN =
  /^[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+)*@(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,63}$/;

export interface EncryptedAccountEmail {
  ciphertext: Buffer;
  iv: Buffer;
  tag: Buffer;
  keyVersion: number;
}

export interface EncryptedAccountEmailRow {
  email_ciphertext?: unknown;
  email_iv?: unknown;
  email_tag?: unknown;
  email_key_version?: unknown;
}

function unavailable(): PartnerError {
  return new PartnerError(
    "email_auth_unavailable",
    "Email sign-in is not available yet. Sign in with your username and password, or ask a coordinator for help.",
    503,
  );
}

function lookupKey(): Buffer {
  const configured = process.env.PARTNER_EMAIL_LOOKUP_KEY;
  if (configured) {
    const key = Buffer.from(configured.trim(), "base64");
    if (key.length < 32) throw unavailable();
    return key;
  }
  if (process.env.NODE_ENV === "production") throw unavailable();
  return Buffer.from(DEVELOPMENT_LOOKUP_KEY, "utf8");
}

function encryptionKey(): Buffer {
  const configured = process.env.PARTNER_EMAIL_ENCRYPTION_KEY_V1;
  if (configured) {
    try {
      return decodeBase64Key(configured, 32, "Account email encryption key");
    } catch {
      throw unavailable();
    }
  }
  if (process.env.NODE_ENV === "production") throw unavailable();
  return DEVELOPMENT_ENCRYPTION_KEY;
}

/** True when this deployment can actually run the email sign-in flows. */
export function accountEmailConfigured(): boolean {
  try {
    lookupKey();
    encryptionKey();
    return true;
  } catch {
    return false;
  }
}

/**
 * Accepts what a member typed and returns the single canonical form used for
 * hashing, storage, and delivery. Case is folded because mail servers treat the
 * domain case-insensitively and every provider members actually use does the
 * same for the local part — two spellings must not become two accounts.
 */
export function normalizeAccountEmail(value: unknown): string {
  const raw = typeof value === "string" ? value.trim() : "";
  const email = raw.toLowerCase();
  if (!email || email.length > MAX_EMAIL_LENGTH || !EMAIL_PATTERN.test(email)) {
    throw new PartnerError("invalid_email", "Enter a valid email address.");
  }
  return email;
}

/** Normalizes without throwing — for rate-limit subjects on untrusted input. */
export function accountEmailOrNull(value: unknown): string | null {
  try {
    return normalizeAccountEmail(value);
  } catch {
    return null;
  }
}

/**
 * The per-address rate-limit bucket. Never the address itself: a bucket key is
 * derived from it inside the limiter, but the value also travels through
 * recordAuthOutcome, so it is a hash before it ever leaves the request.
 *
 * Returns "" when there is no address to bucket by. The limiter skips a
 * dimension with no value, so unparseable input falls back to the per-IP limit
 * instead of sharing one global bucket that any single typo could exhaust for
 * the whole congregation.
 */
export function accountEmailRateLimitSubject(value: unknown): string {
  const email = accountEmailOrNull(value);
  if (!email) return "";
  try {
    return accountEmailLookupHash(email).toString("hex");
  } catch {
    return "";
  }
}

/**
 * The bucket sign-up counts against: the MAILBOX, not the address as typed.
 *
 * `victim+1@gmail.com` … `victim+30@gmail.com` are thirty different addresses
 * and thirty different lookup hashes, but one inbox. Bucketing on the address
 * would let each variant buy its own allowance and turn the open sign-up form
 * into a mail-bomb pointed at one member, sent from the church's own verified
 * sender. Sub-addressing is stripped, and so are dots in the local part for the
 * providers that ignore them, so all thirty land in one bucket.
 *
 * This canonical form is used ONLY for rate limiting. `normalizeAccountEmail`
 * is deliberately left alone: it decides the stored lookup hash, and changing
 * how that is derived would orphan every address already on an account.
 */
export function signupRateLimitSubject(value: unknown): string {
  const email = accountEmailOrNull(value);
  if (!email) return "";
  const atIndex = email.lastIndexOf("@");
  const domain = email.slice(atIndex + 1);
  let local = email.slice(0, atIndex);
  const plus = local.indexOf("+");
  if (plus > 0) local = local.slice(0, plus);
  // Gmail and its hosted domains ignore dots entirely; treating them as
  // distinct would reopen the same hole one character narrower.
  if (["gmail.com", "googlemail.com"].includes(domain)) {
    local = local.replaceAll(".", "");
  }
  if (!local) return "";
  try {
    return accountEmailLookupHash(`${local}@${domain}`).toString("hex");
  } catch {
    return "";
  }
}

/**
 * The per-account bucket for the one sign-in form, where the identifier may be
 * a username or an email address. Either way the value that leaves this module
 * is a keyed hash — pin_verify used to pass the plaintext username through the
 * rate-limit layer, and that shape is exactly what this replaces. A separate
 * HMAC domain keeps username subjects from ever colliding with address ones.
 */
export function signInIdentifierRateLimitSubject(value: unknown): string {
  const identifier = typeof value === "string" ? value.trim() : "";
  if (!identifier) return "";
  if (identifier.includes("@")) return accountEmailRateLimitSubject(identifier);
  try {
    return createHmac("sha256", lookupKey())
      .update(`lv-zion-username-subject:v1:${identifier.toLowerCase()}`, "utf8")
      .digest("hex");
  } catch {
    return "";
  }
}

export function accountEmailLookupHash(email: string): Buffer {
  return createHmac("sha256", lookupKey())
    .update(`${LOOKUP_DOMAIN}${email}`, "utf8")
    .digest();
}

export function accountEmailLookupHashesEqual(
  left: Uint8Array,
  right: Uint8Array,
): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === 32 && b.length === 32 && timingSafeEqual(a, b);
}

function associatedData(context: string): Buffer {
  const normalized = context.trim();
  if (!normalized || normalized.length > 200) {
    throw new Error("Account email encryption context is required.");
  }
  return Buffer.from(`lv-zion-account-email:v1:${normalized}`, "utf8");
}

export function encryptAccountEmail(
  email: string,
  context: string,
): EncryptedAccountEmail {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv, {
    authTagLength: 16,
  });
  cipher.setAAD(associatedData(context));
  const ciphertext = Buffer.concat([
    cipher.update(email, "utf8"),
    cipher.final(),
  ]);
  return { ciphertext, iv, tag: cipher.getAuthTag(), keyVersion: 1 };
}

function toBuffer(value: unknown): Buffer {
  if (Buffer.isBuffer(value)) return value;
  if (value instanceof Uint8Array) return Buffer.from(value);
  if (typeof value === "string" && value.startsWith("\\x")) {
    return Buffer.from(value.slice(2), "hex");
  }
  if (typeof value === "string") return Buffer.from(value, "base64");
  throw unavailable();
}

export function decryptAccountEmail(
  row: EncryptedAccountEmailRow,
  context: string,
): string {
  if (Number(row.email_key_version) !== 1 || !row.email_ciphertext) {
    throw unavailable();
  }
  const decipher = createDecipheriv(
    "aes-256-gcm",
    encryptionKey(),
    toBuffer(row.email_iv),
    { authTagLength: 16 },
  );
  decipher.setAAD(associatedData(context));
  decipher.setAuthTag(toBuffer(row.email_tag));
  return Buffer.concat([
    decipher.update(toBuffer(row.email_ciphertext)),
    decipher.final(),
  ]).toString("utf8");
}

/** Decrypts if possible; returns null instead of throwing on a bad envelope. */
export function decryptAccountEmailOrNull(
  row: EncryptedAccountEmailRow,
  context: string,
): string | null {
  try {
    return decryptAccountEmail(row, context);
  } catch {
    return null;
  }
}

/** What the owner sees back: enough to recognize, not enough to disclose. */
export function maskAccountEmail(email: string): string {
  const [local, domain] = email.split("@");
  const head = local.slice(0, 1);
  return `${head}${"•".repeat(Math.max(3, Math.min(local.length - 1, 6)))}@${domain}`;
}

/** The AES context for the copy stored on a profile row. */
export function profileEmailContext(userId: string): string {
  return `profile:${userId}`;
}

/** The AES context for a pending, not-yet-verified address on a token row. */
export function pendingEmailContext(tokenId: string): string {
  return `pending:${tokenId}`;
}
