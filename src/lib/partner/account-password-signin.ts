import "server-only";

import { AUTH_RESPONSE_POLICY } from "./auth-policy";
import { acquireCanonicalAuthorityLocks, withPassedTransactionContext } from "./account-authority";
import { getPartnerDb, type PartnerSql } from "./db";
import { accountEmailLookupHash, accountEmailOrNull } from "./email-identity";
import { bytea } from "./bytea";
import { mapStoredPasswordCredential, verifyPasswordHash } from "./password-credential";
import { normalizeUsername } from "./usernames";
import { PartnerError } from "./types";

type Row = Record<string, unknown>;

function bytes(value: unknown): Buffer {
  if (Buffer.isBuffer(value)) return value;
  if (value instanceof Uint8Array) return Buffer.from(value);
  if (typeof value === "string" && value.startsWith("\\x")) return Buffer.from(value.slice(2), "hex");
  if (typeof value === "string") return Buffer.from(value, "base64");
  return Buffer.alloc(0);
}

function at(): string {
  return new Date().toISOString();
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

export async function signInWithPassword(input: Row): Promise<{ session: { token: string; expiresAt: string } }> {
  const db = getPartnerDb();
  await requireSchemaVersion(db);
  const supplied = typeof input.password === "string" ? input.password : "";
  const identifier = typeof input.identifier === "string" ? input.identifier.trim() : "";
  let candidate: Row | undefined;
  if (identifier.includes("@")) {
    const email = accountEmailOrNull(identifier);
    candidate = email
      ? await db.get<Row>(
        `SELECT id, auth_generation, email_lookup_hash FROM partner_profiles
          WHERE email_lookup_hash = ? AND email_verified_at IS NOT NULL
            AND active = 1 AND lifecycle_state = 'operational'
            AND deleted_at IS NULL AND auth_locked_at IS NULL`,
        [bytea(accountEmailLookupHash(email))],
      )
      : undefined;
  } else {
    const normalized = normalizeUsername(identifier);
    candidate = normalized
      ? await db.get<Row>(
        `SELECT id, auth_generation, username_normalized FROM partner_profiles
          WHERE username_normalized = ? AND active = 1
            AND lifecycle_state = 'operational'
            AND deleted_at IS NULL AND auth_locked_at IS NULL`,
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
  const fallback = Buffer.alloc(16, 7);
  const expected = credential ? mapStoredPasswordCredential(credential) : {
    userId: "unknown",
    passwordSalt: fallback,
    passwordHash: Buffer.alloc(64),
  };
  const matched = await verifyPasswordHash(supplied, expected);
  if (!matched || !candidate) {
    throw new PartnerError("invalid_credentials", AUTH_RESPONSE_POLICY.genericCredentialError, 401);
  }
  const userId = String(candidate.id);
  return withPassedTransactionContext(db, async (tx) => {
    await acquireCanonicalAuthorityLocks(tx, {
      userIds: [userId],
    });
    const current = await tx.get<Row>(
      `SELECT id, active, lifecycle_state, deleted_at, auth_locked_at,
              auth_generation, lifecycle_version, transfer_in_progress,
              username_normalized, email_lookup_hash, email_verified_at
         FROM partner_profiles WHERE id = ? FOR UPDATE`,
      [userId],
    );
    if (!current || Number(current.active) !== 1 || String(current.lifecycle_state) !== "operational"
      || current.deleted_at !== null || current.auth_locked_at !== null || Boolean(current.transfer_in_progress)) {
      throw new PartnerError("invalid_credentials", AUTH_RESPONSE_POLICY.genericCredentialError, 401);
    }
    const currentIdentifierStillMaps = identifier.includes("@")
      ? (() => {
          const email = accountEmailOrNull(identifier);
        return Boolean(email)
          && current.email_verified_at !== null
          && accountEmailLookupHash(email as string).equals(bytes(current.email_lookup_hash));
      })()
      : String(current.username_normalized ?? "") === normalizeUsername(identifier);
    if (Number(current.auth_generation) !== Number(candidate.auth_generation)
      || !currentIdentifierStillMaps
      || String(current.id) !== String(candidate.id)) {
      throw new PartnerError("invalid_credentials", AUTH_RESPONSE_POLICY.genericCredentialError, 401);
    }
    // The preflight lookup only protects the public timing envelope.  The
    // canonical account lock is the authority boundary: reload the credential
    // after it, compare its provenance, and verify the submitted password
    // against the locked row.  A reset that wins the same user lock therefore
    // cannot be bypassed by a stale preflight match.
    const lockedCredential = await tx.get<Row>(
      `SELECT user_id, password_salt, password_hash
         FROM partner_password_credentials
        WHERE user_id = ?
        FOR UPDATE`,
      [userId],
    );
    if (!lockedCredential || String(lockedCredential.user_id) !== userId) {
      throw new PartnerError("invalid_credentials", AUTH_RESPONSE_POLICY.genericCredentialError, 401);
    }
    const lockedMatched = await verifyPasswordHash(supplied, mapStoredPasswordCredential(lockedCredential));
    if (!lockedMatched) {
      throw new PartnerError("invalid_credentials", AUTH_RESPONSE_POLICY.genericCredentialError, 401);
    }
    await tx.run("UPDATE partner_password_credentials SET last_used_at = ? WHERE user_id = ?", [at(), userId]);
    const { createSession } = await import("./service");
    const session = await createSession(tx, userId, "password");
    return { session };
  });
}
