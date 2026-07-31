import { createHash, randomBytes, scrypt as nodeScrypt, timingSafeEqual } from "node:crypto";
import { AUTH_RESPONSE_POLICY } from "./auth-policy";
import { newId } from "./crypto";
import { getPartnerDb, type PartnerSql } from "./db";
import { requireRecoveryAuthority } from "./recovery-authority";
import { activateClaimedInvitation, createSession } from "./service";
import { normalizeLoginName } from "./titles";
import { PartnerError, type PartnerActor } from "./types";
import { normalizeUsername, validateUsername } from "./usernames";
import {
  activateClaimedWorshipInvitation,
  worshipEnrollmentForPinSetup,
} from "@/lib/worship/invitations";

type Row = Record<string, unknown>;

const PIN_PATTERN = /^\d{6}$/;
const DISALLOWED_PINS = new Set(["000000", "111111", "123456", "222222", "333333", "444444", "555555", "654321", "666666", "777777", "888888", "999999"]);

function at(): string {
  return new Date().toISOString();
}

function digest(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

function bytes(value: unknown): Buffer {
  if (Buffer.isBuffer(value)) return value;
  if (value instanceof Uint8Array) return Buffer.from(value);
  if (typeof value === "string" && value.startsWith("\\x")) return Buffer.from(value.slice(2), "hex");
  if (typeof value === "string") return Buffer.from(value, "base64");
  return Buffer.alloc(0);
}

function pepper(): string {
  const configured = process.env.PARTNER_PIN_PEPPER;
  if (configured) return configured;
  if (process.env.NODE_ENV === "production") {
    throw new Error("PARTNER_PIN_PEPPER is required in production.");
  }
  return "local-preaching-partner-pin-pepper";
}

export function validatePersonalPin(value: unknown): string {
  const pin = typeof value === "string" ? value : "";
  if (!PIN_PATTERN.test(pin)) {
    throw new PartnerError("invalid_pin", "Choose a six-digit PIN.");
  }
  if (DISALLOWED_PINS.has(pin)) {
    throw new PartnerError("weak_pin", "Choose a PIN that is harder to guess.");
  }
  return pin;
}

async function derivePin(pin: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    nodeScrypt(`${pin}:${pepper()}`, salt, 64, {
      N: 32768,
      r: 8,
      p: 1,
      maxmem: 64 * 1024 * 1024,
    }, (error, derivedKey) => {
      if (error) reject(error);
      else resolve(Buffer.from(derivedKey));
    });
  });
}

async function enrollmentForPinSetup(db: PartnerSql, token: string): Promise<Row> {
  const recoveryColumn = db.dialect === "postgres" ? ", enrollment.recovery_token_id" : "";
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
    const worshipEnrollment = await worshipEnrollmentForPinSetup(db, token);
    if (worshipEnrollment) return worshipEnrollment;
  }
  if (!enrollment) {
    throw new PartnerError("enrollment_unavailable", "This secure setup has expired. Ask your leader for a new link.", 401);
  }
  return enrollment;
}

export async function pinStatus(actor: PartnerActor) {
  const credential = await getPartnerDb().get<Row>(
    "SELECT user_id FROM partner_pin_credentials WHERE user_id = ?",
    [actor.user.id],
  );
  return { hasPin: Boolean(credential) };
}

export async function setPersonalPin(input: Row, actor: PartnerActor | null, enrollmentToken?: string) {
  const pin = validatePersonalPin(input.pin);
  if (input.confirmPin !== pin) {
    throw new PartnerError("pin_mismatch", "The PINs do not match.");
  }
  const db = getPartnerDb();
  return db.transaction(async (tx) => {
    const enrollment = actor
      ? null
      : enrollmentToken
        ? await enrollmentForPinSetup(tx, enrollmentToken)
        : null;
    if (!actor && !enrollment) {
      throw new PartnerError("enrollment_required", "Secure setup is required.", 401);
    }
    const userId = actor?.user.id ?? String(enrollment?.user_id);
    if (
      enrollment?.purpose === "invitation" ||
      enrollment?.purpose === "worship_invitation" ||
      enrollment?.purpose === "bootstrap"
    ) {
      const username = validateUsername(input.username);
      try {
        await tx.run(
          `UPDATE partner_profiles
              SET username = ?, username_normalized = ?, username_set_at = ?, updated_at = ?
            WHERE id = ?`,
          [username.username, username.normalized, at(), at(), userId],
        );
      } catch (error) {
        const message = error instanceof Error ? error.message.toLowerCase() : "";
        if (message.includes("unique") || message.includes("duplicate")) {
          throw new PartnerError("username_taken", "That username is already in use. Choose another.", 409);
        }
        throw error;
      }
    }
    const salt = randomBytes(16);
    const pinHash = await derivePin(pin, salt);
    const changedAt = at();
    await tx.run(
      `INSERT INTO partner_pin_credentials
        (user_id, pin_salt, pin_hash, algorithm, created_at, updated_at)
       VALUES (?, ?, ?, 'scrypt-v1', ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET
         pin_salt = excluded.pin_salt,
         pin_hash = excluded.pin_hash,
         algorithm = 'scrypt-v1',
         updated_at = excluded.updated_at,
         last_used_at = NULL`,
      [userId, salt, pinHash, changedAt, changedAt],
    );

    if (enrollment?.purpose === "invitation" && enrollment.invitation_id) {
      await activateClaimedInvitation(tx, userId, String(enrollment.invitation_id));
    }
    if (
      enrollment?.purpose === "worship_invitation" &&
      enrollment.worship_invitation_id
    ) {
      await activateClaimedWorshipInvitation(
        tx,
        userId,
        String(enrollment.worship_invitation_id),
      );
    }
    if (enrollment?.purpose === "recovery") {
      if (tx.dialect === "postgres" && enrollment.recovery_token_id) {
        await requireRecoveryAuthority(tx, String(enrollment.recovery_token_id));
      }
      await tx.run(
        "UPDATE partner_sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL",
        [changedAt, userId],
      );
      if (tx.dialect === "postgres") {
        await tx.run(
          `UPDATE partner_webauthn_credentials
              SET revoked_at = ?, revoked_by_user_id = ?, revocation_reason = ?
            WHERE user_id = ? AND revoked_at IS NULL`,
          [changedAt, userId, "Removed during PIN recovery", userId],
        );
      } else {
        await tx.run(
          "UPDATE partner_webauthn_credentials SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL",
          [changedAt, userId],
        );
      }
      if (tx.dialect === "postgres") {
        await tx.run(
          "UPDATE partner_profiles SET auth_generation = auth_generation + 1, updated_at = ? WHERE id = ?",
          [changedAt, userId],
        );
        if (enrollment.recovery_token_id) {
          await tx.run(
            "UPDATE partner_recovery_tokens SET enrollment_completed_at = ? WHERE id = ?",
            [changedAt, enrollment.recovery_token_id],
          );
        }
      }
    }
    if (enrollment) {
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
        throw new PartnerError("enrollment_unavailable", "This secure setup has expired. Ask your leader for a new link.", 401);
      }
    }
    const session = await createSession(tx, userId, "pin");
    await tx.run(
      `INSERT INTO partner_audit_events
        (id, actor_user_id, age_group_id, action, resource_type, resource_id, before_json, after_json, created_at)
       VALUES (?, ?, NULL, ?, 'pin_credential', ?, NULL, ?, ?)`,
      [
        newId("aud"),
        userId,
        enrollment?.purpose === "recovery" ? "pin.recover" : "pin.set",
        userId,
        JSON.stringify({ outcome: "success" }),
        changedAt,
      ],
    );
    return {
      session,
      hasPin: true,
      requiresPasskey: enrollment?.membership_role === "coordinator",
    };
  });
}

export async function verifyPersonalPin(input: Row) {
  const login = typeof input.username === "string"
    ? input.username
    : typeof input.displayName === "string"
      ? input.displayName
      : "";
  const normalizedUsername = normalizeUsername(login);
  const normalizedName = normalizeLoginName(login);
  const suppliedPin = typeof input.pin === "string" ? input.pin : "";
  if (!normalizedUsername || !PIN_PATTERN.test(suppliedPin)) {
    throw new PartnerError("invalid_credentials", AUTH_RESPONSE_POLICY.genericCredentialError, 401);
  }
  const db = getPartnerDb();
  const candidates = await db.all<Row>(
    `SELECT profile.id, profile.username, credential.pin_salt, credential.pin_hash
       FROM partner_profiles profile
       JOIN partner_pin_credentials credential ON credential.user_id = profile.id
      WHERE profile.active = 1
        AND (
          profile.username_normalized = ?
          OR (
            profile.username_normalized IS NULL
            AND profile.login_name_normalized = ?
          )
        )`,
    [normalizedUsername, normalizedName],
  );
  const dummySalt = Buffer.alloc(16, 7);
  const rows = candidates.length ? candidates : [{ id: null, pin_salt: dummySalt, pin_hash: Buffer.alloc(64) }];
  const checks = await Promise.all(rows.map(async (candidate) => {
    const expected = bytes(candidate.pin_hash);
    const actual = await derivePin(suppliedPin, bytes(candidate.pin_salt));
    return expected.length === actual.length && timingSafeEqual(expected, actual);
  }));
  const index = checks.findIndex(Boolean);
  const match = index >= 0 ? rows[index] : null;
  if (!match?.id) {
    throw new PartnerError("invalid_credentials", AUTH_RESPONSE_POLICY.genericCredentialError, 401);
  }
  const privileged = db.dialect === "postgres"
    ? await db.get<Row>(
      `SELECT (
         EXISTS (
           SELECT 1 FROM partner_global_role_appointments appointment
            WHERE appointment.user_id = ?
              AND appointment.role = 'app_admin'
              AND appointment.ended_at IS NULL
         )
         OR EXISTS (
           SELECT 1 FROM partner_memberships membership
            WHERE membership.user_id = ?
              AND membership.role = 'app_admin'
              AND membership.active = 1
         )
         OR EXISTS (
           SELECT 1 FROM worship_department_memberships membership
            WHERE membership.user_id = ?
              AND membership.membership_role = 'coordinator'
              AND membership.ended_at IS NULL
         )
       ) AS required`,
      [match.id, match.id, match.id],
    )
    : await db.get<Row>(
      `SELECT EXISTS (
         SELECT 1 FROM partner_memberships membership
          WHERE membership.user_id = ?
            AND membership.role = 'app_admin'
            AND membership.active = 1
       ) AS required`,
      [match.id],
    );
  if (
    privileged?.required === true ||
    privileged?.required === 1 ||
    privileged?.required === "1"
  ) {
    throw new PartnerError(
      "passkey_required",
      "Administrators and Worship coordinators sign in with Face ID, fingerprint, or a device passkey.",
      403,
    );
  }
  return db.transaction(async (tx) => {
    const usedAt = at();
    await tx.run(
      "UPDATE partner_pin_credentials SET last_used_at = ? WHERE user_id = ?",
      [usedAt, match.id],
    );
    const session = await createSession(tx, String(match.id), "pin");
    return { session, needsUsername: !match.username };
  });
}

export async function setUsername(actor: PartnerActor, value: unknown) {
  const username = validateUsername(value);
  const db = getPartnerDb();
  try {
    const changed = await db.run(
      `UPDATE partner_profiles
          SET username = ?, username_normalized = ?, username_set_at = ?, updated_at = ?
        WHERE id = ? AND active = 1`,
      [username.username, username.normalized, at(), at(), actor.user.id],
    );
    if (changed.changes !== 1) throw new PartnerError("not_found", "Account not found.", 404);
    return { username: username.username };
  } catch (error) {
    if (error instanceof PartnerError) throw error;
    const message = error instanceof Error ? error.message.toLowerCase() : "";
    if (message.includes("unique") || message.includes("duplicate")) {
      throw new PartnerError("username_taken", "That username is already in use. Choose another.", 409);
    }
    throw error;
  }
}
