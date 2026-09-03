import "server-only";

import {
  randomBytes,
  scrypt as nodeScrypt,
  timingSafeEqual,
} from "node:crypto";

import { PartnerError } from "./types";
import type { PassedTransactionContext } from "./account-authority";
import { bytea } from "./bytea";

type Row = Record<string, unknown>;

const PASSWORD_HASH_BYTES = 64;
const PASSWORD_SALT_BYTES = 16;

function passwordPepper(): string {
  const configured = process.env.PARTNER_PASSWORD_PEPPER ?? process.env.PARTNER_PIN_PEPPER;
  if (configured) return configured;
  if (process.env.NODE_ENV === "production") {
    throw new PartnerError(
      "password_unavailable",
      "Password sign-in is temporarily unavailable.",
      503,
    );
  }
  return "local-lv-zion-password-pepper";
}

function asBytes(value: unknown): Buffer {
  if (Buffer.isBuffer(value)) return value;
  if (value instanceof Uint8Array) return Buffer.from(value);
  if (typeof value === "string" && value.startsWith("\\x")) {
    return Buffer.from(value.slice(2), "hex");
  }
  if (typeof value === "string") return Buffer.from(value, "base64");
  return Buffer.alloc(0);
}

/**
 * Hash exactly the supplied string. No trim, case folding, or Unicode
 * normalization is allowed on this path.
 */
export async function derivePasswordHash(
  password: string,
  salt: Uint8Array,
): Promise<Buffer> {
  const pepper = passwordPepper();
  const saltBytes = Buffer.from(salt);
  if (saltBytes.length !== PASSWORD_SALT_BYTES) {
    throw new PartnerError("password_unavailable", "Password sign-in is temporarily unavailable.", 503);
  }
  return new Promise((resolve, reject) => {
    nodeScrypt(
      `${password}:${pepper}`,
      saltBytes,
      PASSWORD_HASH_BYTES,
      { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 },
      (error, derivedKey) => {
        if (error) reject(error);
        else resolve(Buffer.from(derivedKey));
      },
    );
  });
}

export interface StoredPasswordCredential {
  readonly userId: string;
  readonly passwordSalt: Buffer;
  readonly passwordHash: Buffer;
}

export function mapStoredPasswordCredential(row: Row): StoredPasswordCredential {
  const userId = String(row.user_id ?? "");
  const passwordSalt = asBytes(row.password_salt);
  const passwordHash = asBytes(row.password_hash);
  if (!userId || passwordSalt.length !== PASSWORD_SALT_BYTES || passwordHash.length !== PASSWORD_HASH_BYTES) {
    throw new PartnerError("password_unavailable", "Password sign-in is temporarily unavailable.", 503);
  }
  return { userId, passwordSalt, passwordHash };
}

export async function verifyPasswordHash(
  password: string,
  credential: StoredPasswordCredential | Row,
): Promise<boolean> {
  const mapped = "passwordSalt" in credential
    ? credential as StoredPasswordCredential
    : mapStoredPasswordCredential(credential as Row);
  const actual = await derivePasswordHash(password, mapped.passwordSalt);
  return actual.length === mapped.passwordHash.length && timingSafeEqual(actual, mapped.passwordHash);
}

/** This is the only writer for partner_password_credentials. */
export async function writePasswordCredential(
  tx: PassedTransactionContext,
  userId: string,
  password: string,
): Promise<void> {
  const salt = randomBytes(PASSWORD_SALT_BYTES);
  const hash = await derivePasswordHash(password, salt);
  const changedAt = new Date().toISOString();
  await tx.run(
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
