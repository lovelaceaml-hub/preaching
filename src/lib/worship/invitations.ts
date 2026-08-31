import { createHash } from "node:crypto";

import { attachConfirmedAccessRequestEmail } from "@/lib/partner/access-request-identity";
import { AUTH_POLICY } from "@/lib/partner/auth-policy";
import { hashSecret, newId, newOpaqueToken } from "@/lib/partner/crypto";
import { getPartnerDb, type PartnerSql } from "@/lib/partner/db";
import { normalizeLoginName } from "@/lib/partner/titles";
import { PartnerError, type PartnerActor } from "@/lib/partner/types";
import {
  asPassedTransactionContext,
  ensureCanonicalAuthorityLocks,
  hasCanonicalAuthorityLocks,
  acquireCanonicalAuthorityLocks,
  revalidateCurrentSession,
  transitionProfileAtomically,
  type PassedTransactionContext,
  withPassedTransactionContext,
} from "@/lib/partner/account-authority";
import {
  discoverRelatedInvitationAuthority,
  type PartnerInvitationAuthorityDiscovery,
} from "@/lib/partner/service";

import { getWorshipCapabilities } from "./db";

type Row = Record<string, unknown>;

const MEMBER_TITLES = new Set([
  "pastor",
  "elder",
  "missionary",
  "deacon",
  "brother",
  "sister",
]);

function now(): string {
  return new Date().toISOString();
}

function cleanDisplayName(value: unknown): string {
  const name = typeof value === "string"
    ? value.trim().replace(/\s+/g, " ")
    : "";
  if (name.length < 2 || name.length > 120) {
    throw new PartnerError(
      "invalid_request",
      "Enter the member’s full name.",
    );
  }
  return name;
}

function cleanTitle(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  const title = String(value).trim().toLowerCase();
  if (!MEMBER_TITLES.has(title)) {
    throw new PartnerError("invalid_request", "Select a valid member title.");
  }
  return title;
}

function cleanDepartmentId(value: unknown): string {
  const id = typeof value === "string" ? value.trim() : "";
  if (!/^wdep_[a-f0-9]{32}$/.test(id)) {
    throw new PartnerError("not_found", "Department not found.", 404);
  }
  return id;
}

function cleanRosterEntryId(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  const id = String(value).trim();
  if (!/^wros_[a-f0-9]{32}$/.test(id)) {
    throw new PartnerError("not_found", "Roster member not found.", 404);
  }
  return id;
}

function roleValue(value: unknown): "coordinator" | "member" {
  if (value !== "coordinator" && value !== "member") {
    throw new PartnerError("invalid_request", "Select a valid Worship role.");
  }
  return value;
}

async function invitationAuthority(
  actor: PartnerActor,
  departmentId: string,
  role: "coordinator" | "member",
): Promise<void> {
  const capabilities = await getWorshipCapabilities(actor.user.id);
  if (capabilities.canManageOrganization) return;
  if (
    role === "member" &&
    capabilities.coordinatedDepartmentIds.includes(departmentId)
  ) {
    return;
  }
  throw new PartnerError("not_found", "Department not found.", 404);
}

async function auditInvitation(
  db: PartnerSql,
  actorUserId: string | null,
  departmentId: string,
  action: string,
  invitationId: string,
  facts: Record<string, unknown>,
): Promise<void> {
  await db.run(
    `INSERT INTO worship_audit_events (
       id, actor_user_id, department_id, action, resource_type, resource_id,
       before_json, after_json, reason, created_at
     )
     VALUES (?, ?, ?, ?, 'invitation', ?, NULL, ?, NULL, ?)`,
    [
      newId("wau"),
      actorUserId,
      departmentId,
      action,
      invitationId,
      JSON.stringify(facts),
      now(),
    ],
  );
}

export async function listWorshipInvitations(
  actor: PartnerActor,
  departmentIdValue: unknown,
): Promise<{ invitations: Row[] }> {
  const departmentId = cleanDepartmentId(departmentIdValue);
  await invitationAuthority(actor, departmentId, "member");
  const rows = await getPartnerDb().all<Row>(
    `SELECT invitation.id, invitation.department_id, invitation.roster_entry_id,
            invitation.membership_role, invitation.expires_at,
            invitation.accepted_at, invitation.revoked_at, invitation.created_at,
            roster.display_name AS roster_display_name
       FROM worship_invitations invitation
       LEFT JOIN worship_roster_entries roster
         ON roster.id = invitation.roster_entry_id
      WHERE invitation.department_id = ?
      ORDER BY invitation.created_at DESC
      LIMIT 100`,
    [departmentId],
  );
  return {
    invitations: rows.map((row) => ({
      id: String(row.id),
      departmentId: String(row.department_id),
      rosterEntryId: row.roster_entry_id ? String(row.roster_entry_id) : null,
      rosterDisplayName: row.roster_display_name
        ? String(row.roster_display_name)
        : null,
      role: String(row.membership_role),
      expiresAt: new Date(String(row.expires_at)).toISOString(),
      acceptedAt: row.accepted_at
        ? new Date(String(row.accepted_at)).toISOString()
        : null,
      revokedAt: row.revoked_at
        ? new Date(String(row.revoked_at)).toISOString()
        : null,
      createdAt: new Date(String(row.created_at)).toISOString(),
    })),
  };
}

export async function createWorshipInvitation(
  actor: PartnerActor,
  input: Record<string, unknown>,
): Promise<{
  invitation: {
    id: string;
    path: string;
    expiresAt: string;
    role: "coordinator" | "member";
  };
}> {
  const departmentId = cleanDepartmentId(input.departmentId);
  const role = roleValue(input.role);
  const rosterEntryId = cleanRosterEntryId(input.rosterEntryId);
  await invitationAuthority(actor, departmentId, role);
  const db = getPartnerDb();
  const token = newOpaqueToken();
  const createdAt = now();
  const expiresAt = new Date(
    Date.now() + 7 * 24 * 60 * 60 * 1000,
  ).toISOString();
  const invitationId = newId("win");

  await db.transaction(async (tx) => {
    const department = await tx.get<Row>(
      "SELECT id FROM worship_departments WHERE id = ? AND archived_at IS NULL",
      [departmentId],
    );
    if (!department) {
      throw new PartnerError("not_found", "Department not found.", 404);
    }
    if (rosterEntryId) {
      const roster = await tx.get<Row>(
        `SELECT id, user_id
           FROM worship_roster_entries
          WHERE id = ? AND department_id = ? AND active = TRUE`,
        [rosterEntryId, departmentId],
      );
      if (!roster || roster.user_id) {
        throw new PartnerError(
          "roster_member_unavailable",
          "That roster member already has an account or is unavailable.",
          409,
        );
      }
    }
    await tx.run(
      `INSERT INTO worship_invitations (
         id, token_hash, department_id, roster_entry_id, membership_role,
         inviter_user_id, expires_at, created_at
       )
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        invitationId,
        hashSecret(token),
        departmentId,
        rosterEntryId,
        role,
        actor.user.id,
        expiresAt,
        createdAt,
      ],
    );
    await auditInvitation(
      tx,
      actor.user.id,
      departmentId,
      "worship.invitation.created",
      invitationId,
      { role, rosterEntryId },
    );
  });
  return {
    invitation: {
      id: invitationId,
      // URL fragments are not sent in HTTP requests, keeping the bearer token
      // out of Vercel access logs. The join page immediately removes it from
      // browser history and sends it only in encrypted POST bodies.
      path: `/worship/join#${token}`,
      expiresAt,
      role,
    },
  };
}

async function invitationFromToken(
  db: PartnerSql,
  token: string,
  lock = false,
): Promise<Row> {
  if (!/^[A-Za-z0-9_-]{40,80}$/.test(token)) {
    throw new PartnerError(
      "invitation_unavailable",
      "This invitation is unavailable. Ask your coordinator for a new link.",
      404,
    );
  }
  // The row lock has to name `invitation` explicitly: PostgreSQL refuses a
  // bare FOR UPDATE on a query that LEFT JOINs the (nullable) roster entry.
  const row = await db.get<Row>(
    `SELECT invitation.*, department.name AS department_name,
            roster.display_name AS roster_display_name,
            roster.member_title AS roster_member_title,
            inviter.display_name AS inviter_display_name
       FROM worship_invitations invitation
       JOIN worship_departments department ON department.id = invitation.department_id
       JOIN partner_profiles inviter ON inviter.id = invitation.inviter_user_id
       LEFT JOIN worship_roster_entries roster
         ON roster.id = invitation.roster_entry_id
      WHERE invitation.token_hash = ?
        AND invitation.accepted_at IS NULL
        AND invitation.revoked_at IS NULL
        AND invitation.expires_at > CURRENT_TIMESTAMP
        AND department.archived_at IS NULL
      ${lock ? "FOR UPDATE OF invitation" : ""}`,
    [hashSecret(token)],
  );
  if (!row) {
    throw new PartnerError(
      "invitation_unavailable",
      "This invitation is unavailable. Ask your coordinator for a new link.",
      404,
    );
  }
  return row;
}

export async function previewWorshipInvitation(token: string): Promise<{
  invitation: {
    departmentName: string;
    rosterDisplayName: string | null;
    inviterName: string;
    role: "coordinator" | "member";
  };
}> {
  const invite = await invitationFromToken(getPartnerDb(), token);
  return {
    invitation: {
      departmentName: String(invite.department_name),
      rosterDisplayName: invite.roster_display_name
        ? String(invite.roster_display_name)
        : null,
      inviterName: String(invite.inviter_display_name)
        .trim()
        .split(/\s+/)[0]!,
      role: invite.membership_role as "coordinator" | "member",
    },
  };
}

async function attachWorshipMembership(
  tx: PartnerSql,
  invite: Row,
  userId: string,
): Promise<void> {
  const duplicate = await tx.get<Row>(
    `SELECT id FROM worship_department_memberships
      WHERE department_id = ? AND user_id = ? AND ended_at IS NULL`,
    [invite.department_id, userId],
  );
  if (duplicate) {
    throw new PartnerError(
      "already_joined",
      "This account already belongs to that department.",
      409,
    );
  }
  let rosterEntryId = invite.roster_entry_id
    ? String(invite.roster_entry_id)
    : null;
  if (rosterEntryId) {
    const linked = await tx.run(
      `UPDATE worship_roster_entries
          SET user_id = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ? AND department_id = ? AND active = TRUE
          AND (user_id IS NULL OR user_id = ?)`,
      [userId, rosterEntryId, invite.department_id, userId],
    );
    if (linked.changes !== 1) {
      throw new PartnerError(
        "roster_member_unavailable",
        "That roster member is no longer available.",
        409,
      );
    }
  } else {
    const existingRoster = await tx.get<Row>(
      `SELECT id FROM worship_roster_entries
        WHERE department_id = ? AND user_id = ? AND active = TRUE`,
      [invite.department_id, userId],
    );
    rosterEntryId = existingRoster?.id ? String(existingRoster.id) : null;
    if (!rosterEntryId) {
      const profile = await tx.get<Row>(
        "SELECT display_name, member_title FROM partner_profiles WHERE id = ?",
        [userId],
      );
      rosterEntryId = newId("wros");
      await tx.run(
        `INSERT INTO worship_roster_entries (
           id, department_id, user_id, display_name, member_title,
           created_by_user_id, created_at, updated_at
         )
         VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
        [
          rosterEntryId,
          invite.department_id,
          userId,
          profile?.display_name,
          profile?.member_title ?? null,
          invite.inviter_user_id,
        ],
      );
    }
  }
  // Roster inserts and user-link updates already invalidate confirmations
  // through trg_worship_bump_roster_revision.
  await tx.run(
    `INSERT INTO worship_department_memberships (
       id, department_id, user_id, roster_entry_id, membership_role,
       started_at, invited_by_user_id, created_at
     )
     VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP, ?, CURRENT_TIMESTAMP)`,
    [
      newId("wmem"),
      invite.department_id,
      userId,
      rosterEntryId,
      invite.membership_role,
      invite.inviter_user_id,
    ],
  );
  await tx.run(
    `UPDATE worship_invitations
        SET accepted_at = CURRENT_TIMESTAMP
      WHERE id = ? AND accepted_by_user_id = ?
        AND accepted_at IS NULL AND revoked_at IS NULL`,
    [invite.id, userId],
  );
  await auditInvitation(
    tx,
    userId,
    String(invite.department_id),
    "worship.invitation.accepted",
    String(invite.id),
    { role: invite.membership_role, rosterEntryId },
  );
}

export async function acceptWorshipInvitation(
  token: string,
  actor: PartnerActor | null,
  input: Record<string, unknown>,
): Promise<
  | { authenticated: true }
  | {
      authenticated: false;
      enrollment: { token: string; expiresAt: string };
    }
> {
  const db = getPartnerDb();
  // Set inside the transaction, used after it commits. Attaching the access
  // request's confirmed address is deliberately NOT part of the accept: see
  // attachConfirmedAccessRequestEmail for why a try/catch inside a PostgreSQL
  // transaction would not have contained a failure.
  let claimedAccessRequest: { invitationId: string; userId: string } | null = null;
  const result = await withPassedTransactionContext(db, async (tx) => {
    const discovered = await invitationFromToken(tx, token, false);
    const anonymousUserId = actor ? null : newId("usr");
    const targetUserId = actor?.user.id ?? anonymousUserId!;
    const domainAdvisoryKeys = [
      `worship-department:${String(discovered.department_id)}`,
      ...(discovered.roster_entry_id ? [`worship-roster:${String(discovered.roster_entry_id)}`] : []),
    ];
    await acquireCanonicalAuthorityLocks(tx, {
      userIds: [targetUserId, String(discovered.inviter_user_id)],
      domainAdvisoryKeys,
      worshipInvitationIds: [String(discovered.id)],
      needsAppAdminQuorum: true,
      includeLifecycleEvent: true,
    });
    if (actor) {
      await revalidateCurrentSession(tx, {
        sessionId: actor.sessionId,
        actorUserId: actor.user.id,
      });
    }
    const invite = await invitationFromToken(tx, token, true);
    if (!sameWorshipInvitationReference(discovered, invite)) {
      throw new PartnerError(
        "invitation_unavailable",
        "This invitation is unavailable. Ask your coordinator for a new link.",
        409,
      );
    }
    await revalidateWorshipInvitationAuthority(tx, invite);
    if (actor) {
      const claimed = await tx.run(
        `UPDATE worship_invitations
            SET accepted_by_user_id = ?
          WHERE id = ? AND accepted_by_user_id IS NULL
            AND accepted_at IS NULL AND revoked_at IS NULL`,
        [actor.user.id, invite.id],
      );
      if (claimed.changes !== 1) {
        throw new PartnerError(
          "invitation_unavailable",
          "This invitation is unavailable. Ask your coordinator for a new link.",
          409,
        );
      }
      invite.accepted_by_user_id = actor.user.id;
      await attachWorshipMembership(tx, invite, actor.user.id);
      return { authenticated: true as const };
    }

    const displayName = cleanDisplayName(
      invite.roster_display_name || input.displayName,
    );
    const userId = anonymousUserId!;
    const claimedAt = now();
    await tx.run(
      `INSERT INTO partner_profiles (
         id, display_name, member_title, login_name_normalized, language,
         active, created_at, updated_at
       )
       VALUES (?, ?, ?, ?, 'en', 0, ?, ?)`,
      [
        userId,
        displayName,
        cleanTitle(invite.roster_member_title || input.memberTitle),
        normalizeLoginName(displayName),
        claimedAt,
        claimedAt,
      ],
    );
    const claimed = await tx.run(
      `UPDATE worship_invitations
          SET accepted_by_user_id = ?
        WHERE id = ? AND accepted_by_user_id IS NULL
          AND accepted_at IS NULL AND revoked_at IS NULL`,
      [userId, invite.id],
    );
    if (claimed.changes !== 1) {
      throw new PartnerError(
        "invitation_unavailable",
        "This invitation is unavailable. Ask your coordinator for a new link.",
        409,
      );
    }
    // If this invitation came out of an approved access request, the address
    // that request confirmed becomes the new account's sign-in address — but
    // only once this transaction has safely committed.
    claimedAccessRequest = { invitationId: String(invite.id), userId };
    const enrollmentToken = newOpaqueToken();
    const expiresAt = new Date(
      Date.now() + AUTH_POLICY.restrictedEnrollmentSessionTtlMs,
    ).toISOString();
    await tx.run(
      `INSERT INTO worship_enrollment_sessions (
         id, token_hash, user_id, invitation_id, created_at, expires_at
       )
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        newId("wen"),
        createHash("sha256").update(enrollmentToken, "utf8").digest(),
        userId,
        invite.id,
        claimedAt,
        expiresAt,
      ],
    );
    await auditInvitation(
      tx,
      userId,
      String(invite.department_id),
      "worship.invitation.claimed",
      String(invite.id),
      { pendingSetup: true, role: invite.membership_role },
    );
    return {
      authenticated: false as const,
      enrollment: { token: enrollmentToken, expiresAt },
    };
  });
  if (claimedAccessRequest) {
    const claimed: { invitationId: string; userId: string } = claimedAccessRequest;
    await attachConfirmedAccessRequestEmail(db, claimed.invitationId, claimed.userId);
  }
  return result;
}

export async function worshipEnrollmentForSetup(
  db: PartnerSql,
  token: string,
): Promise<Row | undefined> {
  return db.get<Row>(
    `SELECT enrollment.id, enrollment.user_id,
            'worship_invitation' AS purpose,
            enrollment.invitation_id AS worship_invitation_id,
            invitation.membership_role AS worship_membership_role,
            invitation.inviter_user_id AS worship_inviter_user_id,
            invitation.department_id AS worship_department_id,
            invitation.roster_entry_id AS worship_roster_entry_id
       FROM worship_enrollment_sessions enrollment
       JOIN partner_profiles profile ON profile.id = enrollment.user_id
       JOIN worship_invitations invitation
         ON invitation.id = enrollment.invitation_id
      WHERE enrollment.token_hash = ?
        AND enrollment.consumed_at IS NULL
        AND enrollment.expires_at > CURRENT_TIMESTAMP
        AND profile.active = 0
        AND invitation.accepted_by_user_id = enrollment.user_id
        AND invitation.accepted_at IS NULL
        AND invitation.revoked_at IS NULL
        AND invitation.expires_at > CURRENT_TIMESTAMP`,
    [createHash("sha256").update(token, "utf8").digest()],
  );
}

const WORSHIP_INVITATION_REFERENCE_FIELDS = [
  "id",
  "inviter_user_id",
  "department_id",
  "membership_role",
  "roster_entry_id",
] as const;

function sameWorshipInvitationReference(left: Row, right: Row): boolean {
  return WORSHIP_INVITATION_REFERENCE_FIELDS.every((field) =>
    String(left[field] ?? "") === String(right[field] ?? ""),
  );
}

async function revalidateWorshipInvitationAuthority(
  tx: PassedTransactionContext,
  invite: Row,
): Promise<void> {
  const inviterUserId = String(invite.inviter_user_id ?? "");
  const departmentId = String(invite.department_id ?? "");
  if (!inviterUserId || !departmentId) {
    throw new PartnerError(
      "enrollment_unavailable",
      "This Worship invitation enrollment is no longer available.",
      409,
    );
  }
  const inviter = await tx.get<Row>(
    `SELECT id, active
       FROM partner_profiles
      WHERE id = ? AND active = 1`,
    [inviterUserId],
  );
  const appAdmin = await tx.get<Row>(
    `SELECT id
       FROM partner_global_role_appointments
      WHERE user_id = ? AND role = 'app_admin'
        AND started_at <= CURRENT_TIMESTAMP AND ended_at IS NULL`,
    [inviterUserId],
  );
  const coordinator = await tx.get<Row>(
    `SELECT id
       FROM worship_department_memberships
      WHERE user_id = ? AND department_id = ?
        AND membership_role = 'coordinator'
        AND started_at <= CURRENT_TIMESTAMP AND ended_at IS NULL
      ORDER BY id
      LIMIT 1`,
    [inviterUserId, departmentId],
  );
  if (!inviter || (!appAdmin && !coordinator)) {
    throw new PartnerError(
      "enrollment_unavailable",
      "This Worship invitation enrollment is no longer available.",
      409,
    );
  }
}

/** Re-read a claimed Worship invitation after all referenced authority locks. */
type RevalidatedWorshipInvitation = Row & {
  readonly transitionAuthority?: PartnerInvitationAuthorityDiscovery;
};

export async function revalidateClaimedWorshipInvitation(
  tx: PassedTransactionContext,
  userId: string,
  invitationId: string,
): Promise<RevalidatedWorshipInvitation> {
  const context = asPassedTransactionContext(tx);
  const discovered = await context.get<Row>(
    `SELECT id, inviter_user_id, department_id, membership_role, roster_entry_id
       FROM worship_invitations
      WHERE id = ? AND accepted_by_user_id = ?
        AND accepted_at IS NULL AND revoked_at IS NULL
        AND expires_at > CURRENT_TIMESTAMP`,
    [invitationId, userId],
  );
  if (!discovered?.inviter_user_id) {
    throw new PartnerError(
      "enrollment_unavailable",
      "This Worship invitation enrollment is no longer available.",
      409,
    );
  }
  const related = await discoverRelatedInvitationAuthority(context, userId, {
    invitation: {},
    replacementAppointments: [],
    userIds: [userId, String(discovered.inviter_user_id)],
    leadershipScopeKeys: [],
    partnerInvitationIds: [],
    worshipInvitationIds: [invitationId],
    domainAdvisoryKeys: [
      `worship-department:${String(discovered.department_id)}`,
      ...(discovered.roster_entry_id ? [`worship-roster:${String(discovered.roster_entry_id)}`] : []),
    ],
  });
  const requiredUsers = related.userIds;
  const domainAdvisoryKeys = related.domainAdvisoryKeys;
  if (!hasCanonicalAuthorityLocks(context)) {
    await acquireCanonicalAuthorityLocks(context, {
      userIds: requiredUsers,
      leadershipScopeKeys: related.leadershipScopeKeys,
      domainAdvisoryKeys,
      partnerInvitationIds: related.partnerInvitationIds,
      worshipInvitationIds: related.worshipInvitationIds,
      needsAppAdminQuorum: true,
      includeLifecycleEvent: true,
      transitionWitness: { targetUserId: userId, actorUserId: userId },
    });
  } else {
    await ensureCanonicalAuthorityLocks(context, {
      userIds: requiredUsers,
      leadershipScopeKeys: related.leadershipScopeKeys,
      domainAdvisoryKeys,
      partnerInvitationIds: related.partnerInvitationIds,
      worshipInvitationIds: related.worshipInvitationIds,
      needsAppAdminQuorum: true,
      includeLifecycleEvent: true,
    });
  }
  const invite = await context.get<Row>(
    `SELECT * FROM worship_invitations
      WHERE id = ? AND accepted_by_user_id = ?
        AND accepted_at IS NULL AND revoked_at IS NULL
        AND expires_at > CURRENT_TIMESTAMP
      FOR UPDATE`,
    [invitationId, userId],
  );
  if (!invite) {
    throw new PartnerError(
      "enrollment_unavailable",
      "This Worship invitation enrollment is no longer available.",
      409,
    );
  }
  if (!sameWorshipInvitationReference(discovered, invite)) {
    throw new PartnerError(
      "enrollment_unavailable",
      "This Worship invitation enrollment is no longer available.",
      409,
    );
  }
  await revalidateWorshipInvitationAuthority(context, invite);
  Object.defineProperty(invite, "transitionAuthority", {
    configurable: false,
    enumerable: false,
    value: related,
    writable: false,
  });
  return invite as RevalidatedWorshipInvitation;
}

export async function activateClaimedWorshipInvitation(
  tx: PassedTransactionContext,
  userId: string,
  invitationId: string,
): Promise<void> {
  const context = asPassedTransactionContext(tx);
  const invite = await revalidateClaimedWorshipInvitation(context, userId, invitationId);
  const lifecycleFoundationReady = tx.dialect === "postgres" && Boolean(await tx.get<Row>(
    `SELECT 1 AS present
       FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'partner_profiles'
        AND column_name = 'lifecycle_state'`,
  ));
  const profileBeforeActivation = lifecycleFoundationReady
    ? await tx.get<Row>(
      `SELECT lifecycle_state, lifecycle_version, account_revision, auth_generation
         FROM partner_profiles WHERE id = ? FOR UPDATE`,
      [userId],
    )
    : undefined;
  const activated = lifecycleFoundationReady
    ? await (async () => {
      if (!profileBeforeActivation) {
        throw new PartnerError(
          "enrollment_unavailable",
          "This Worship invitation enrollment is no longer available.",
          409,
        );
      }
      const transitioned = await transitionProfileAtomically(tx, {
        userId,
        fromState: String(profileBeforeActivation.lifecycle_state),
        toState: "operational",
        expectedLifecycleVersion: Number(profileBeforeActivation.lifecycle_version),
        expectedAccountRevision: Number(profileBeforeActivation.account_revision),
        expectedAuthGeneration: Number(profileBeforeActivation.auth_generation),
        active: true,
        actorUserId: userId,
        sessionId: null,
        eventType: "reactivated",
        reasonCode: "lifecycle_transition",
        reason: "Accepted Worship invitation",
        canonicalAuthority: {
          userIds: invite.transitionAuthority?.userIds ?? [userId, String(invite.inviter_user_id)],
          leadershipScopeKeys: invite.transitionAuthority?.leadershipScopeKeys ?? [],
          domainAdvisoryKeys: invite.transitionAuthority?.domainAdvisoryKeys ?? [
            `worship-department:${String(invite.department_id)}`,
            ...(invite.roster_entry_id
              ? [`worship-roster:${String(invite.roster_entry_id)}`]
              : []),
          ],
          partnerInvitationIds: invite.transitionAuthority?.partnerInvitationIds ?? [],
          worshipInvitationIds: invite.transitionAuthority?.worshipInvitationIds ?? [invitationId],
          needsAppAdminQuorum: true,
          includeLifecycleEvent: true,
          transitionWitness: { targetUserId: userId, actorUserId: userId },
        },
      });
      return { changes: 1, ...transitioned };
    })()
    : await tx.run(
      "UPDATE partner_profiles SET active = 1, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND active = 0",
      [userId],
    );
  if (activated.changes !== 1) {
    throw new PartnerError(
      "enrollment_unavailable",
      "This Worship invitation enrollment is no longer available.",
      409,
    );
  }
  await attachWorshipMembership(tx, invite, userId);
}

export async function revokeWorshipInvitation(
  actor: PartnerActor,
  invitationIdValue: unknown,
): Promise<{ revoked: true }> {
  const invitationId = typeof invitationIdValue === "string"
    ? invitationIdValue.trim()
    : "";
  if (!/^win_[a-f0-9]{32}$/.test(invitationId)) {
    throw new PartnerError("not_found", "Invitation not found.", 404);
  }
  const db = getPartnerDb();
  const invite = await db.get<Row>(
    "SELECT department_id, membership_role FROM worship_invitations WHERE id = ?",
    [invitationId],
  );
  if (!invite) throw new PartnerError("not_found", "Invitation not found.", 404);
  await invitationAuthority(
    actor,
    String(invite.department_id),
    invite.membership_role as "coordinator" | "member",
  );
  const revoked = await db.run(
    `UPDATE worship_invitations
        SET revoked_at = ?, revoked_by_user_id = ?
      WHERE id = ? AND accepted_at IS NULL AND revoked_at IS NULL`,
    [now(), actor.user.id, invitationId],
  );
  if (revoked.changes !== 1) {
    throw new PartnerError("invitation_unavailable", "Invitation unavailable.", 409);
  }
  await auditInvitation(
    db,
    actor.user.id,
    String(invite.department_id),
    "worship.invitation.revoked",
    invitationId,
    {},
  );
  return { revoked: true };
}
