import { createHash } from "node:crypto";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import type { AuthenticatorTransportFuture } from "@simplewebauthn/server";
import { AUTH_POLICY } from "./auth-policy";
import { newId, newOpaqueToken } from "./crypto";
import { getPartnerDb, type PartnerSql } from "./db";
import { activateClaimedInvitation, createSession } from "./service";
import { requireRecoveryAuthority } from "./recovery-authority";
import { PartnerError } from "./types";

type Row = Record<string, unknown>;

export interface WebAuthnRequestContext {
  origin: string;
  rpId: string;
}

interface VerifiedCredentialRecord {
  id: string;
  userId: string;
  credentialId: Uint8Array;
  publicKey: Uint8Array;
  publicKeyAlgorithm: number;
  signCount: number;
  transports: AuthenticatorTransportFuture[];
  discoverable: boolean;
  backupEligible: boolean;
  backupState: boolean;
  authenticatorAttachment: string | null;
  createdAt: string;
}

function at(): string {
  return new Date().toISOString();
}

function expiresIn(milliseconds: number): string {
  return new Date(Date.now() + milliseconds).toISOString();
}

function digest(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

function byteValue(value: unknown): Uint8Array {
  if (value instanceof Uint8Array) return value;
  if (typeof value === "string") {
    if (value.startsWith("\\x")) return Buffer.from(value.slice(2), "hex");
    return Buffer.from(value, "base64");
  }
  throw new PartnerError("invalid_credential", "The passkey could not be read.");
}

function transports(value: unknown): AuthenticatorTransportFuture[] {
  if (Array.isArray(value)) return value as AuthenticatorTransportFuture[];
  if (typeof value !== "string") return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed as AuthenticatorTransportFuture[] : [];
  } catch {
    return value
      .replace(/^\{|\}$/g, "")
      .split(",")
      .filter(Boolean) as AuthenticatorTransportFuture[];
  }
}

export async function persistVerifiedCredential(
  db: PartnerSql,
  credential: VerifiedCredentialRecord,
): Promise<void> {
  const booleanValue = (value: boolean) => db.dialect === "postgres" ? value : value ? 1 : 0;
  const transportValue = db.dialect === "postgres"
    ? `{${credential.transports
        .map((value) => `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`)
        .join(",")}}`
    : JSON.stringify(credential.transports);
  const transportPlaceholder = db.dialect === "postgres" ? "?::text[]" : "?";
  await db.run(
    `INSERT INTO partner_webauthn_credentials
      (id, user_id, credential_id, public_key, public_key_algorithm, sign_count, transports,
       discoverable, backup_eligible, backup_state, authenticator_attachment, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ${transportPlaceholder}, ?, ?, ?, ?, ?)`,
    [
      credential.id,
      credential.userId,
      Buffer.from(credential.credentialId),
      Buffer.from(credential.publicKey),
      credential.publicKeyAlgorithm,
      credential.signCount,
      transportValue,
      booleanValue(credential.discoverable),
      booleanValue(credential.backupEligible),
      booleanValue(credential.backupState),
      credential.authenticatorAttachment,
      credential.createdAt,
    ],
  );
}

export function webAuthnContext(requestOrigin: string): WebAuthnRequestContext {
  const configuredOrigin = process.env.PARTNER_WEBAUTHN_ORIGIN?.replace(/\/$/, "");
  const configuredRpId = process.env.PARTNER_WEBAUTHN_RP_ID;
  if (process.env.NODE_ENV === "production" && (!configuredOrigin || !configuredRpId)) {
    throw new Error("PARTNER_WEBAUTHN_ORIGIN and PARTNER_WEBAUTHN_RP_ID are required in production.");
  }
  const origin = configuredOrigin || requestOrigin.replace(/\/$/, "");
  return { origin, rpId: configuredRpId || new URL(origin).hostname };
}

export async function createEnrollmentSession(
  db: PartnerSql,
  userId: string,
  purpose: "invitation" | "recovery" | "bootstrap" | "email_recovery",
  invitationId: string | null = null,
  recoveryTokenId: string | null = null,
): Promise<{ token: string; expiresAt: string }> {
  const token = newOpaqueToken();
  const createdAt = at();
  const expiresAt = expiresIn(AUTH_POLICY.restrictedEnrollmentSessionTtlMs);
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

async function enrollmentForToken(db: PartnerSql, token: string): Promise<Row> {
  const row = await db.get<Row>(
    `SELECT enrollment.*, profile.display_name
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
  if (!row) {
    throw new PartnerError(
      "enrollment_unavailable",
      "This secure setup has expired. Ask the leader who invited you for a new link.",
      401,
    );
  }
  return row;
}

export async function registrationOptions(
  enrollmentToken: string | undefined,
  context: WebAuthnRequestContext,
) {
  if (!enrollmentToken) throw new PartnerError("enrollment_required", "Secure setup is required.", 401);
  const db = getPartnerDb();
  const enrollment = await enrollmentForToken(db, enrollmentToken);
  const existing = await db.all<Row>(
    "SELECT credential_id, transports FROM partner_webauthn_credentials WHERE user_id = ? AND revoked_at IS NULL",
    [enrollment.user_id],
  );
  const options = await generateRegistrationOptions({
    rpName: "LV Zion",
    rpID: context.rpId,
    userID: new Uint8Array(digest(String(enrollment.user_id))),
    userName: String(enrollment.user_id),
    userDisplayName: String(enrollment.display_name),
    attestationType: "none",
    timeout: AUTH_POLICY.webauthnChallengeTtlMs,
    authenticatorSelection: {
      residentKey: "required",
      userVerification: "required",
    },
    preferredAuthenticatorType: "localDevice",
    excludeCredentials: existing.map((credential) => ({
      id: Buffer.from(byteValue(credential.credential_id)).toString("base64url"),
      transports: transports(credential.transports),
    })),
  });
  await db.run(
    `INSERT INTO partner_webauthn_challenges
      (id, challenge_hash, ceremony, user_id, expected_origin, rp_id, registration_context, created_at, expires_at)
     VALUES (?, ?, 'registration', ?, ?, ?, ?, ?, ?)`,
    [
      newId("chl"),
      digest(options.challenge),
      enrollment.user_id,
      context.origin,
      context.rpId,
      enrollment.purpose,
      at(),
      expiresIn(AUTH_POLICY.webauthnChallengeTtlMs),
    ],
  );
  return options;
}

export async function verifyRegistration(
  enrollmentToken: string | undefined,
  challengeValue: unknown,
  responseValue: unknown,
  context: WebAuthnRequestContext,
) {
  if (!enrollmentToken) throw new PartnerError("enrollment_required", "Secure setup is required.", 401);
  if (typeof challengeValue !== "string" || !responseValue || typeof responseValue !== "object") {
    throw new PartnerError("invalid_credential", "The passkey response is incomplete.");
  }
  const db = getPartnerDb();
  return db.transaction(async (tx) => {
    const enrollment = await enrollmentForToken(tx, enrollmentToken);
    const challenge = await tx.get<Row>(
      `SELECT * FROM partner_webauthn_challenges
        WHERE challenge_hash = ? AND ceremony = 'registration' AND user_id = ?
          AND consumed_at IS NULL AND expires_at > ?`,
      [digest(challengeValue), enrollment.user_id, at()],
    );
    if (
      !challenge ||
      challenge.expected_origin !== context.origin ||
      challenge.rp_id !== context.rpId
    ) {
      throw new PartnerError("invalid_credential", "The passkey setup expired. Please try again.", 401);
    }

    let verification;
    try {
      verification = await verifyRegistrationResponse({
        response: responseValue as RegistrationResponseJSON,
        expectedChallenge: challengeValue,
        expectedOrigin: String(challenge.expected_origin),
        expectedRPID: String(challenge.rp_id),
        requireUserVerification: true,
      });
    } catch {
      throw new PartnerError("invalid_credential", "The passkey could not be verified.", 401);
    }
    if (!verification.verified) {
      throw new PartnerError("invalid_credential", "The passkey could not be verified.", 401);
    }
    if (enrollment.purpose === "recovery" && enrollment.recovery_token_id) {
      await requireRecoveryAuthority(tx, String(enrollment.recovery_token_id));
    }

    const info = verification.registrationInfo;
    const credentialRowId = newId("cred");
    const credentialId = Buffer.from(info.credential.id, "base64url");
    await persistVerifiedCredential(tx, {
      id: credentialRowId,
      userId: String(enrollment.user_id),
      credentialId,
      publicKey: info.credential.publicKey,
      publicKeyAlgorithm: Number(
        (responseValue as RegistrationResponseJSON).response.publicKeyAlgorithm ?? -7,
      ),
      signCount: info.credential.counter,
      transports: info.credential.transports ?? [],
      discoverable: true,
      backupEligible: info.credentialDeviceType === "multiDevice",
      backupState: info.credentialBackedUp,
      authenticatorAttachment:
        (responseValue as RegistrationResponseJSON).authenticatorAttachment ?? null,
      createdAt: at(),
    });
    if (enrollment.purpose === "invitation" && enrollment.invitation_id) {
      await activateClaimedInvitation(
        tx,
        String(enrollment.user_id),
        String(enrollment.invitation_id),
      );
    }
    const consumedChallenge = await tx.run(
      "UPDATE partner_webauthn_challenges SET consumed_at = ? WHERE id = ? AND consumed_at IS NULL",
      [at(), challenge.id],
    );
    if (consumedChallenge.changes !== 1) {
      throw new PartnerError("invalid_credential", "The passkey setup expired. Please try again.", 401);
    }
    const consumedEnrollment = await tx.run(
      "UPDATE partner_restricted_enrollment_sessions SET consumed_at = ? WHERE id = ? AND consumed_at IS NULL",
      [at(), enrollment.id],
    );
    if (consumedEnrollment.changes !== 1) {
      throw new PartnerError("invalid_credential", "The passkey setup expired. Please try again.", 401);
    }
    if (
      tx.dialect === "postgres" &&
      (enrollment.purpose === "recovery" || enrollment.purpose === "email_recovery")
    ) {
      await tx.run(
        `UPDATE partner_webauthn_credentials
            SET revoked_at = ?, revoked_by_user_id = ?, revocation_reason = ?
          WHERE user_id = ? AND id <> ? AND revoked_at IS NULL`,
        [
          at(),
          enrollment.user_id,
          enrollment.purpose === "recovery"
            ? "Replaced during leader-assisted recovery"
            : "Replaced during email account recovery",
          enrollment.user_id,
          credentialRowId,
        ],
      );
      // Only a leader-issued recovery has a token to close out.
      if (enrollment.recovery_token_id) {
        await tx.run(
          `UPDATE partner_recovery_tokens
              SET enrollment_completed_at = ?
            WHERE id = ?`,
          [at(), enrollment.recovery_token_id],
        );
      }
    }
    const session = await createSession(tx, String(enrollment.user_id), "passkey");
    return { session };
  });
}

export async function authenticationOptions(context: WebAuthnRequestContext) {
  const db = getPartnerDb();
  const options = await generateAuthenticationOptions({
    rpID: context.rpId,
    timeout: AUTH_POLICY.webauthnChallengeTtlMs,
    userVerification: "required",
  });
  await db.run(
    `INSERT INTO partner_webauthn_challenges
      (id, challenge_hash, ceremony, expected_origin, rp_id, created_at, expires_at)
     VALUES (?, ?, 'authentication', ?, ?, ?, ?)`,
    [
      newId("chl"),
      digest(options.challenge),
      context.origin,
      context.rpId,
      at(),
      expiresIn(AUTH_POLICY.webauthnChallengeTtlMs),
    ],
  );
  return options;
}

export async function verifyAuthentication(
  challengeValue: unknown,
  responseValue: unknown,
  context: WebAuthnRequestContext,
) {
  if (
    typeof challengeValue !== "string" ||
    !responseValue ||
    typeof responseValue !== "object" ||
    typeof (responseValue as { id?: unknown }).id !== "string"
  ) {
    throw new PartnerError("invalid_credential", "The passkey response is incomplete.");
  }
  const credentialId = Buffer.from((responseValue as { id: string }).id, "base64url");
  const db = getPartnerDb();
  return db.transaction(async (tx) => {
    const challenge = await tx.get<Row>(
      `SELECT * FROM partner_webauthn_challenges
        WHERE challenge_hash = ? AND ceremony = 'authentication'
          AND consumed_at IS NULL AND expires_at > ?`,
      [digest(challengeValue), at()],
    );
    const credential = await tx.get<Row>(
      `SELECT credential.*, profile.active
         FROM partner_webauthn_credentials credential
         JOIN partner_profiles profile ON profile.id = credential.user_id
        WHERE credential.credential_id = ? AND credential.revoked_at IS NULL AND profile.active = 1`,
      [credentialId],
    );
    if (
      !challenge ||
      !credential ||
      challenge.expected_origin !== context.origin ||
      challenge.rp_id !== context.rpId
    ) {
      throw new PartnerError("invalid_credential", "We could not verify that sign-in.", 401);
    }
    let verification;
    try {
      verification = await verifyAuthenticationResponse({
        response: responseValue as AuthenticationResponseJSON,
        expectedChallenge: challengeValue,
        expectedOrigin: String(challenge.expected_origin),
        expectedRPID: String(challenge.rp_id),
        credential: {
          id: (responseValue as AuthenticationResponseJSON).id,
          publicKey: new Uint8Array(byteValue(credential.public_key)),
          counter: Number(credential.sign_count),
          transports: transports(credential.transports),
        },
        requireUserVerification: true,
      });
    } catch {
      throw new PartnerError("invalid_credential", "We could not verify that sign-in.", 401);
    }
    if (!verification.verified) {
      throw new PartnerError("invalid_credential", "We could not verify that sign-in.", 401);
    }
    await tx.run(
      "UPDATE partner_webauthn_credentials SET sign_count = ?, last_used_at = ? WHERE id = ?",
      [verification.authenticationInfo.newCounter, at(), credential.id],
    );
    const consumedChallenge = await tx.run(
      "UPDATE partner_webauthn_challenges SET consumed_at = ? WHERE id = ? AND consumed_at IS NULL",
      [at(), challenge.id],
    );
    if (consumedChallenge.changes !== 1) {
      throw new PartnerError("invalid_credential", "We could not verify that sign-in.", 401);
    }
    const session = await createSession(tx, String(credential.user_id), "passkey", String(credential.id));
    return { session };
  });
}
