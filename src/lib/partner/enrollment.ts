import { createHash } from "node:crypto";
import { AUTH_POLICY } from "./auth-policy";
import { newId, newOpaqueToken } from "./crypto";
import { getPartnerDb, type PartnerSql } from "./db";
import { validateAccountPassword, writePasswordCredential } from "./email-auth";
import {
  acquireCanonicalAuthorityLocks,
  advanceAuthorityRevisionAtomically,
  asPassedTransactionContext,
  leadershipScopeKeysFromInvitation,
  type PassedTransactionContext,
  withPassedTransactionContext,
} from "./account-authority";
import {
  activateClaimedInvitation,
  createSession,
  discoverClaimedInvitationAuthority,
  discoverRelatedInvitationAuthority,
  revalidateClaimedInvitation,
} from "./service";
import { PartnerError } from "./types";
import { validateUsername } from "./usernames";
import {
  activateClaimedWorshipInvitation,
  revalidateClaimedWorshipInvitation,
  worshipEnrollmentForSetup,
} from "@/lib/worship/invitations";

type Row = Record<string, unknown>;

export type EnrollmentSession = Readonly<{
  token: string;
  expiresAt: string;
}>;

export type EnrollmentCompletionResult =
  | Readonly<{
      purpose: "invitation" | "worship_invitation" | "bootstrap";
      session: EnrollmentSession;
      authenticated: true;
      signInRequired: false;
    }>
  | Readonly<{
      purpose: "recovery" | "email_recovery";
      session: null;
      authenticated: false;
      signInRequired: true;
    }>;

function at(): string {
  return new Date().toISOString();
}

function digest(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

/**
 * A short-lived setup session: prove a link (invitation, recovery, bootstrap),
 * get fifteen minutes to choose credentials. It is deliberately not a signed-in
 * session. The account works only once the credentials are set.
 */
export async function createEnrollmentSession(
  db: PartnerSql,
  userId: string,
  purpose: "invitation" | "recovery" | "bootstrap" | "email_recovery",
  invitationId: string | null = null,
  recoveryTokenId: string | null = null,
): Promise<{ token: string; expiresAt: string }> {
  if (db.dialect !== "postgres" && purpose === "email_recovery") {
    throw new PartnerError(
      "postgres_required",
      "Email recovery requires the pilot PostgreSQL database.",
      503,
    );
  }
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
  const recoveryColumn = db.dialect === "postgres"
    ? ", enrollment.recovery_token_id, recovery.issued_by_user_id AS recovery_issuer_user_id"
    : "";
  const recoveryJoin = db.dialect === "postgres"
    ? "LEFT JOIN partner_recovery_tokens recovery ON recovery.id = enrollment.recovery_token_id"
    : "";
  const enrollment = await db.get<Row>(
    `SELECT enrollment.id, enrollment.user_id, enrollment.purpose,
            enrollment.invitation_id,
            invitation.inviter_user_id AS invitation_issuer_user_id,
            invitation.role AS invitation_role,
            invitation.age_group_id AS invitation_age_group_id,
            invitation.group_id AS invitation_group_id,
            invitation.unit_id AS invitation_unit_id,
            invitation.replacement_appointment_id AS invitation_replacement_appointment_id,
            invitation.grant_app_admin AS invitation_grant_app_admin,
            invitation.grant_group_leader AS invitation_grant_group_leader,
            invitation.grant_unit_leader AS invitation_grant_unit_leader,
            invitation.group_replacement_appointment_id AS invitation_group_replacement_appointment_id,
            invitation.unit_replacement_appointment_id AS invitation_unit_replacement_appointment_id${recoveryColumn}
       FROM partner_restricted_enrollment_sessions enrollment
       JOIN partner_profiles profile ON profile.id = enrollment.user_id
       LEFT JOIN partner_invitations invitation ON invitation.id = enrollment.invitation_id
       ${recoveryJoin}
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

function enrollmentUnavailable(): PartnerError {
  return new PartnerError(
    "enrollment_unavailable",
    "This secure setup has expired. Ask your leader for a new link.",
    401,
  );
}

function enrollmentAuthorityUserIds(enrollment: Row): string[] {
  const userId = String(enrollment.user_id);
  const authorityIds = [userId];
  for (const value of [
    enrollment.invitation_issuer_user_id,
    enrollment.worship_inviter_user_id,
    enrollment.recovery_issuer_user_id,
  ]) {
    if (value) authorityIds.push(String(value));
  }
  return authorityIds;
}

function enrollmentLeadershipScopeKeys(enrollment: Row): string[] {
  if (enrollment.purpose !== "invitation") return [];
  return leadershipScopeKeysFromInvitation({
    role: enrollment.invitation_role,
    group_id: enrollment.invitation_group_id,
    unit_id: enrollment.invitation_unit_id,
    grant_group_leader: enrollment.invitation_grant_group_leader,
    grant_unit_leader: enrollment.invitation_grant_unit_leader,
  });
}

function enrollmentDomainAdvisoryKeys(enrollment: Row): string[] {
  if (enrollment.purpose === "invitation") {
    const keys = new Set<string>();
    if (enrollment.invitation_age_group_id) {
      keys.add(`partner-organization:age-group:${String(enrollment.invitation_age_group_id)}`);
    }
    if (enrollment.invitation_group_id) {
      keys.add(`partner-organization:group:${String(enrollment.invitation_group_id)}`);
    }
    if (enrollment.invitation_unit_id) {
      keys.add(`partner-organization:unit:${String(enrollment.invitation_unit_id)}`);
    }
    return [...keys].sort();
  }
  if (enrollment.purpose === "worship_invitation") {
    return [
      `worship-department:${String(enrollment.worship_department_id ?? "")}`,
      ...(enrollment.worship_roster_entry_id
        ? [`worship-roster:${String(enrollment.worship_roster_entry_id)}`]
        : []),
    ].filter(Boolean).sort();
  }
  return [];
}

const ENROLLMENT_REFERENCE_FIELDS = [
  "id",
  "user_id",
  "purpose",
  "invitation_id",
  "invitation_issuer_user_id",
  "invitation_role",
  "invitation_age_group_id",
  "invitation_group_id",
  "invitation_unit_id",
  "invitation_replacement_appointment_id",
  "invitation_grant_app_admin",
  "invitation_grant_group_leader",
  "invitation_grant_unit_leader",
  "invitation_group_replacement_appointment_id",
  "invitation_unit_replacement_appointment_id",
  "worship_invitation_id",
  "worship_inviter_user_id",
  "worship_department_id",
  "worship_membership_role",
  "worship_roster_entry_id",
  "recovery_token_id",
  "recovery_issuer_user_id",
] as const;

function referenceValue(field: string, value: unknown): string {
  if (field.includes("grant_")) return value === true || value === 1 || value === "1" || value === "true"
    ? "true"
    : "false";
  return String(value ?? "");
}

async function revalidateRecoveryAuthorityUnderLocks(
  tx: PassedTransactionContext,
  recoveryTokenId: string,
  targetUserId: string,
  expectedIssuerUserId: string,
): Promise<void> {
  const recovery = await tx.get<Row>(
    `SELECT id, target_user_id, issued_by_user_id,
            issued_under_scoped_appointment_id,
            issued_under_global_appointment_id
       FROM partner_recovery_tokens
      WHERE id = ? AND target_user_id = ?
        AND revoked_at IS NULL AND enrollment_completed_at IS NULL`,
    [recoveryTokenId, targetUserId],
  );
  if (!recovery) throw enrollmentUnavailable();

  const issuerUserId = String(recovery.issued_by_user_id ?? "");
  if (!issuerUserId || issuerUserId !== expectedIssuerUserId) {
    throw enrollmentUnavailable();
  }
  const target = await tx.get<Row>(
    `SELECT id, active, deleted_at, auth_locked_at, transfer_in_progress
       FROM partner_profiles WHERE id = ? FOR UPDATE`,
    [targetUserId],
  );
  const issuer = await tx.get<Row>(
    `SELECT id, active, deleted_at, auth_locked_at, transfer_in_progress
       FROM partner_profiles WHERE id = ? FOR UPDATE`,
    [issuerUserId],
  );
  if (
    !target || !issuer || Number(target.active) !== 1 || Number(issuer.active) !== 1
    || target.deleted_at !== null || issuer.deleted_at !== null
    || target.auth_locked_at !== null || issuer.auth_locked_at !== null
    || Boolean(target.transfer_in_progress) || Boolean(issuer.transfer_in_progress)
  ) {
    throw enrollmentUnavailable();
  }

  const protectedTarget = await tx.get<Row>(
    `SELECT (
       EXISTS (
         SELECT 1 FROM partner_global_role_appointments
          WHERE user_id = ? AND ended_at IS NULL
       ) OR EXISTS (
         SELECT 1 FROM partner_scoped_role_appointments
          WHERE user_id = ? AND role = 'group_leader' AND ended_at IS NULL
       )
    ) AS protected`,
    [targetUserId, targetUserId],
  );
  if (recovery.issued_under_global_appointment_id) {
    const authority = await tx.get<Row>(
      `SELECT id FROM partner_global_role_appointments
        WHERE id = ? AND user_id = ? AND role = 'app_admin' AND ended_at IS NULL`,
      [recovery.issued_under_global_appointment_id, issuerUserId],
    );
    if (!authority || (Boolean(protectedTarget?.protected) && targetUserId === issuerUserId)) {
      throw enrollmentUnavailable();
    }
    return;
  }

  const authority = await tx.get<Row>(
    `SELECT id, group_id FROM partner_scoped_role_appointments
      WHERE id = ? AND user_id = ?
        AND role = 'group_leader' AND ended_at IS NULL`,
    [recovery.issued_under_scoped_appointment_id, issuerUserId],
  );
  const placement = await tx.get<Row>(
    `SELECT group_id FROM partner_roster_placements
      WHERE user_id = ? AND ended_at IS NULL`,
    [targetUserId],
  );
  if (
    !authority || !placement || authority.group_id !== placement.group_id
    || Boolean(protectedTarget?.protected)
  ) {
    throw enrollmentUnavailable();
  }
}

async function revalidateEnrollmentUnderLocks(
  tx: PassedTransactionContext,
  enrollmentToken: string,
  initial: Row,
): Promise<Row> {
  const enrollment = await enrollmentForSetup(tx, enrollmentToken);
  if (!ENROLLMENT_REFERENCE_FIELDS.every((field) =>
    referenceValue(field, enrollment[field]) === referenceValue(field, initial[field]),
  )) {
    throw enrollmentUnavailable();
  }
  if (tx.dialect !== "postgres") return enrollment;

  const userId = String(enrollment.user_id);
  const profile = await tx.get<Row>(
    `SELECT id, active, deleted_at, auth_locked_at, transfer_in_progress
       FROM partner_profiles WHERE id = ? FOR UPDATE`,
    [userId],
  );
  const expectedActive = enrollment.purpose === "invitation"
    || enrollment.purpose === "worship_invitation" ? 0 : 1;
  if (
    !profile || Number(profile.active) !== expectedActive
    || profile.deleted_at !== null || profile.auth_locked_at !== null
    || Boolean(profile.transfer_in_progress)
  ) {
    throw enrollmentUnavailable();
  }

  if (enrollment.purpose === "invitation" && enrollment.invitation_id) {
    await revalidateClaimedInvitation(tx, userId, String(enrollment.invitation_id));
  } else if (
    enrollment.purpose === "worship_invitation"
    && enrollment.worship_invitation_id
  ) {
    const invitation = await revalidateClaimedWorshipInvitation(
      tx,
      userId,
      String(enrollment.worship_invitation_id),
    );
    if (String(invitation.inviter_user_id) !== String(initial.worship_inviter_user_id)) {
      throw enrollmentUnavailable();
    }
  } else if (
    (enrollment.purpose === "recovery" || enrollment.purpose === "email_recovery")
    && enrollment.recovery_token_id
  ) {
    await revalidateRecoveryAuthorityUnderLocks(
      tx,
      String(enrollment.recovery_token_id),
      userId,
      String(enrollment.recovery_issuer_user_id ?? ""),
    );
  } else if (enrollment.purpose === "bootstrap") {
    const credential = await tx.get<Row>(
      `SELECT user_id FROM partner_pin_credentials WHERE user_id = ?
       UNION ALL
       SELECT user_id FROM partner_password_credentials WHERE user_id = ?`,
      [userId, userId],
    );
    if (credential) throw enrollmentUnavailable();
  }
  return enrollment;
}

/**
 * Resolve and lock one enrollment before any account mutation. The first
 * lookup only discovers the target user; every later check runs with the
 * complete canonical authority sequence already held.
 */
export async function prepareEnrollmentForPassword(
  tx: PassedTransactionContext,
  enrollmentToken: string,
): Promise<Row> {
  const context = asPassedTransactionContext(tx);
  const initialEnrollment = await enrollmentForSetup(context, enrollmentToken);
  const userId = String(initialEnrollment.user_id);
  const invitationDiscovery = initialEnrollment.purpose === "invitation"
    && initialEnrollment.invitation_id
    ? await discoverClaimedInvitationAuthority(
      context,
      userId,
      String(initialEnrollment.invitation_id),
    )
    : null;
  const transitionAuthority = context.dialect === "postgres"
    ? initialEnrollment.purpose === "invitation" && invitationDiscovery
      ? await discoverRelatedInvitationAuthority(context, userId, invitationDiscovery)
      : initialEnrollment.purpose === "worship_invitation" && initialEnrollment.worship_invitation_id
        ? await discoverRelatedInvitationAuthority(context, userId, {
          invitation: {},
          replacementAppointments: [],
          userIds: [userId, String(initialEnrollment.worship_inviter_user_id ?? "")],
          leadershipScopeKeys: [],
          partnerInvitationIds: [],
          worshipInvitationIds: [String(initialEnrollment.worship_invitation_id)],
          domainAdvisoryKeys: enrollmentDomainAdvisoryKeys(initialEnrollment),
        })
        : null
    : null;
  const canonicalUserIds = transitionAuthority
    ? [...enrollmentAuthorityUserIds(initialEnrollment), ...transitionAuthority.userIds]
    : [
      ...enrollmentAuthorityUserIds(initialEnrollment),
      ...(invitationDiscovery?.userIds ?? []),
    ];
  const canonicalLeadershipScopeKeys = transitionAuthority
    ? [...enrollmentLeadershipScopeKeys(initialEnrollment), ...transitionAuthority.leadershipScopeKeys]
    : [
      ...enrollmentLeadershipScopeKeys(initialEnrollment),
      ...(invitationDiscovery?.leadershipScopeKeys ?? []),
    ];
  const canonicalDomainAdvisoryKeys = transitionAuthority
    ? [...enrollmentDomainAdvisoryKeys(initialEnrollment), ...transitionAuthority.domainAdvisoryKeys]
    : enrollmentDomainAdvisoryKeys(initialEnrollment);
  await acquireCanonicalAuthorityLocks(context, {
    userIds: canonicalUserIds,
    leadershipScopeKeys: canonicalLeadershipScopeKeys,
    domainAdvisoryKeys: canonicalDomainAdvisoryKeys,
    partnerInvitationIds: transitionAuthority?.partnerInvitationIds
      ?? (initialEnrollment.purpose === "invitation" && initialEnrollment.invitation_id
        ? [String(initialEnrollment.invitation_id)]
        : []),
    worshipInvitationIds: transitionAuthority?.worshipInvitationIds
      ?? (initialEnrollment.purpose === "worship_invitation" && initialEnrollment.worship_invitation_id
        ? [String(initialEnrollment.worship_invitation_id)]
        : []),
    needsAppAdminQuorum: true,
    includeLifecycleEvent: true,
    ...(transitionAuthority
      ? {
        transitionWitness: {
          targetUserId: userId,
          actorUserId: userId,
          userIds: canonicalUserIds,
          domainAdvisoryKeys: transitionAuthority.domainAdvisoryKeys,
          leadershipScopeKeys: transitionAuthority.leadershipScopeKeys,
          partnerInvitationIds: transitionAuthority.partnerInvitationIds,
          worshipInvitationIds: transitionAuthority.worshipInvitationIds,
        },
      }
      : {}),
  });
  const enrollment = await revalidateEnrollmentUnderLocks(
    context,
    enrollmentToken,
    initialEnrollment,
  );
  if (String(enrollment.user_id) !== userId) throw enrollmentUnavailable();
  return enrollment;
}

/**
 * Finishes an invitation, recovery, or bootstrap by choosing a username (where
 * the flow creates the name) and a password. This replaced setPersonalPin in
 * the 2026-08-07 simple sign-in change: the password is the account's one
 * credential, so completing setup signs the person in with it directly. No
 * PIN, no required passkey step, for coordinators and administrators too.
 */
export async function completeEnrollmentWithPassword(
  input: Row,
  enrollmentToken: string | undefined,
): Promise<EnrollmentCompletionResult> {
  if (!enrollmentToken) {
    throw new PartnerError("enrollment_required", "Secure setup is required.", 401);
  }
  const password = validateAccountPassword(input.password);
  if (input.confirmPassword !== password) {
    throw new PartnerError("password_mismatch", "The passwords do not match.");
  }
  const db = getPartnerDb();
  return withPassedTransactionContext(db, async (tx) => {
    const enrollment = await prepareEnrollmentForPassword(tx, enrollmentToken);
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
      // A recovery is a statement that the old credentials may be in the wrong
      // hands: out go the sessions, the old passkey rows (kept data, revoked
      // authority), and every emailed link still in flight.
      if (tx.dialect === "postgres") {
        await tx.run(
          `UPDATE partner_webauthn_credentials
              SET revoked_at = ?, revoked_by_user_id = ?, revocation_reason = ?
            WHERE user_id = ? AND revoked_at IS NULL`,
          [changedAt, userId, "Removed during account recovery", userId],
        );
        await advanceAuthorityRevisionAtomically(tx, userId);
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
          "UPDATE partner_sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL",
          [changedAt, userId],
        );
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
    if (recovering) {
      return {
        purpose: enrollment.purpose as "recovery" | "email_recovery",
        session: null,
        authenticated: false,
        signInRequired: true,
      };
    }
    const session = await createSession(tx, userId, "password");
    return {
      purpose: enrollment.purpose as "invitation" | "worship_invitation" | "bootstrap",
      session,
      authenticated: true,
      signInRequired: false,
    };
  });
}
