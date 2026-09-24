import { createHash } from "node:crypto";
import { hashSecret, newId, newOpaqueToken, recipientHash } from "../crypto";
import { getPartnerDb, type PartnerSql } from "../db";
import { cleanMemberTitle, normalizeLoginName } from "../titles";
import {
  deliverInvitation,
  encryptInvitationContacts,
  maskEmail,
  maskPhone,
  normalizeInvitationContacts,
  type InvitationContacts,
} from "../invitation-delivery";
import {
  PARTNER_ROLES,
  PartnerError,
  type InvitationPlacement,
  type PartnerActor,
  type PartnerRole,
} from "../types";
import {
  advanceAuthorityRevisionAtomically,
  acquireCanonicalAuthorityLocks,
  assertHeldLeadershipScopeLocks,
  asPassedTransactionContext,
  ensureCanonicalAuthorityLocks,
  hasCanonicalAuthorityLocks,
  leadershipScopeKeysFromInvitation,
  transitionProfileAtomically,
  type PassedTransactionContext,
  withPassedTransactionContext,
} from "../account-authority";
import {
  type Row,
  now,
  truthy,
  cleanName,
  requiredId,
  createRestrictedEnrollment,
  audit,
  lockLeadershipScope,
  requireAgeGroup,
  getGroup,
  getUnit,
  compactNameWithinAgeGroup,
  lockOrganizationScopes,
  organizationAdvisoryKeys,
  syncLegacyMembershipRole,
} from "./shared";
import { activeActorForUser } from "./sessions";

export const DEFAULT_INVITE_HOURS = 72;

export function invitationPlacementFromInput(input: Row): InvitationPlacement {
  const role = input.role;
  if (!PARTNER_ROLES.includes(role as PartnerRole) || role === "app_admin") {
    throw new PartnerError("invalid_role", "Invitations may create group leaders, unit leaders, or members.");
  }
  return {
    role: role as PartnerRole,
    ageGroupId: requiredId(input.ageGroupId, "age group"),
    groupId: requiredId(input.groupId, "group"),
    unitId: input.unitId ? requiredId(input.unitId, "unit") : null,
  };
}

async function validateInviteAuthority(
  db: PartnerSql,
  actor: PartnerActor,
  placement: InvitationPlacement,
  replacementAppointmentId: string | null
) {
  const group = await getGroup(db, placement.groupId!);
  if (group.age_group_id !== placement.ageGroupId) throw new PartnerError("invalid_placement", "Group is outside the age group.");
  if (placement.unitId) {
    const unit = await getUnit(db, placement.unitId);
    if (unit.group_id !== placement.groupId) throw new PartnerError("invalid_placement", "Unit is outside the group.");
  }
  if (placement.role === "unit_leader" && !placement.unitId) {
    throw new PartnerError("invalid_placement", "A unit leader invitation needs a unit.");
  }
  if (actor.isAppAdmin) return;
  if (placement.role === "group_leader") throw new PartnerError("not_found", "Resource not found.", 404);
  if (actor.managedGroupIds.includes(placement.groupId!)) return;
  if (
    placement.role === "member" &&
    placement.unitId &&
    actor.managedUnitIds.includes(placement.unitId)
  ) return;
  if (replacementAppointmentId) throw new PartnerError("not_found", "Resource not found.", 404);
  throw new PartnerError("not_found", "Resource not found.", 404);
}

type InvitationReplacements = {
  primary: string | null;
  group: string | null;
  unit: string | null;
};

export async function createInvitationRecord(
  db: PartnerSql,
  actor: PartnerActor,
  placement: InvitationPlacement,
  recipientLabel: string | null,
  recipientTitle: ReturnType<typeof cleanMemberTitle>,
  expiresInHours: number,
  replacements: InvitationReplacements,
  grants: { appAdmin: boolean; groupLeader: boolean; unitLeader: boolean },
  contacts: InvitationContacts,
) {
  await lockOrganizationScopes(db, [{
    ageGroupId: String(placement.ageGroupId),
    groupId: placement.groupId,
    unitId: placement.unitId,
  }]);
  await validateInviteAuthority(db, actor, placement, replacements.primary);
  if (expiresInHours < 1 || expiresInHours > DEFAULT_INVITE_HOURS) {
    throw new PartnerError("invalid_expiry", "Invitation expiry must be between 1 and 72 hours.");
  }
  const normalizedLabel = recipientLabel?.trim() || null;
  if (normalizedLabel && (normalizedLabel.length < 2 || normalizedLabel.length > 80)) {
    throw new PartnerError("invalid_recipient_label", "Recipient name must be between 2 and 80 characters.");
  }
  const scopedGrants = [
    ...(grants.groupLeader || placement.role === "group_leader"
      ? [{
        role: "group_leader" as const,
        replacementId: placement.role === "group_leader"
          ? replacements.primary
          : replacements.group,
      }]
      : []),
    ...(grants.unitLeader || placement.role === "unit_leader"
      ? [{
        role: "unit_leader" as const,
        replacementId: placement.role === "unit_leader"
          ? replacements.primary
          : replacements.unit,
      }]
      : []),
  ];
  for (const grant of scopedGrants) {
    const scopedPlacement: InvitationPlacement = {
      ...placement,
      role: grant.role,
      unitId: grant.role === "group_leader" ? null : placement.unitId,
    };
    await validateInviteAuthority(db, actor, scopedPlacement, grant.replacementId);
    await lockLeadershipScope(
      db,
      grant.role,
      String(placement.groupId),
      scopedPlacement.unitId,
    );
    const scopeColumn = grant.role === "group_leader" ? "group_id" : "unit_id";
    const scopeId = grant.role === "group_leader" ? placement.groupId : placement.unitId;
    if (grant.replacementId) {
      const replacement = await db.get<Row>(
        `SELECT id FROM partner_leader_appointments
          WHERE id = ? AND role = ? AND age_group_id = ? AND group_id = ?
            AND ${grant.role === "group_leader" ? "unit_id IS NULL" : "unit_id = ?"}
            AND ended_at IS NULL`,
        grant.role === "group_leader" ? [
          grant.replacementId,
          grant.role,
          placement.ageGroupId,
          placement.groupId,
        ] : [
          grant.replacementId,
          grant.role,
          placement.ageGroupId,
          placement.groupId,
          placement.unitId,
        ],
      );
      if (!replacement) {
        throw new PartnerError(
          "leadership_conflict",
          "This leadership assignment changed. Refresh the organization and create a new invitation.",
          409,
        );
      }
    } else {
      const active = await db.get<Row>(
        `SELECT id FROM partner_leader_appointments WHERE ${scopeColumn} = ? AND role = ? AND ended_at IS NULL`,
        [scopeId, grant.role],
      );
      if (active) throw new PartnerError("leader_exists", "Use leader replacement for an occupied leadership role.", 409);
    }
    const grantColumn = grant.role === "group_leader"
      ? "grant_group_leader"
      : "grant_unit_leader";
    const pending = await db.get<Row>(
      `SELECT id FROM partner_invitations
        WHERE (role = ? OR ${grantColumn} = TRUE) AND ${scopeColumn} = ?
          AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > ?`,
      [grant.role, scopeId, now()],
    );
    if (pending) {
      throw new PartnerError(
        "leader_invite_exists",
        "A current invitation already reserves this leadership assignment. Revoke or resend it first.",
        409,
      );
    }
  }
  const token = newOpaqueToken();
  const id = newId("inv");
  const createdAt = now();
  const expiresAt = new Date(Date.now() + expiresInHours * 60 * 60 * 1000).toISOString();
  const encryptedContacts = encryptInvitationContacts(contacts, id);
  const contactsPurgeAfter = contacts.email || contacts.phone
    ? new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString()
    : null;
  await db.run(
    `INSERT INTO partner_invitations
      (id, token_hash, intended_recipient_hash, recipient_label, recipient_title, inviter_user_id, role, age_group_id, group_id, unit_id,
       replacement_appointment_id, grant_app_admin, grant_group_leader, grant_unit_leader,
       group_replacement_appointment_id, unit_replacement_appointment_id,
       contact_ciphertext, contact_iv, contact_tag, contact_key_version,
       masked_email, masked_phone, delivery_status, contacts_purge_after,
       expires_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      hashSecret(token),
      null,
      normalizedLabel,
      recipientTitle,
      actor.user.id,
      placement.role,
      placement.ageGroupId,
      placement.groupId,
      placement.unitId,
      replacements.primary,
      grants.appAdmin ? 1 : 0,
      grants.groupLeader ? 1 : 0,
      grants.unitLeader ? 1 : 0,
      replacements.group,
      replacements.unit,
      encryptedContacts?.ciphertext ?? null,
      encryptedContacts?.iv ?? null,
      encryptedContacts?.tag ?? null,
      encryptedContacts?.keyVersion ?? null,
      maskEmail(contacts.email),
      maskPhone(contacts.phone),
      contacts.email || contacts.phone
        ? encryptedContacts
          ? "pending"
          : "unavailable"
        : "not_requested",
      contactsPurgeAfter,
      expiresAt,
      createdAt,
    ]
  );
  await audit(db, actor.user.id, placement.ageGroupId, "invitation.create", "invitation", id, null, {
    role: placement.role,
    groupId: placement.groupId,
    unitId: placement.unitId,
    expiresAt,
    replacementAppointmentId: replacements.primary,
    groupReplacementAppointmentId: replacements.group,
    unitReplacementAppointmentId: replacements.unit,
  });
  return {
    invitation: {
      id,
      role: placement.role,
      ageGroupId: placement.ageGroupId,
      groupId: placement.groupId,
      unitId: placement.unitId,
      expiresAt,
      status: "pending",
      recipientLabel: normalizedLabel,
      recipientTitle,
      grantAppAdmin: grants.appAdmin,
      grantGroupLeader: grants.groupLeader,
      grantUnitLeader: grants.unitLeader,
      maskedEmail: maskEmail(contacts.email),
      maskedPhone: maskPhone(contacts.phone),
      deliveryStatus: contacts.email || contacts.phone
        ? encryptedContacts
          ? "pending"
          : "unavailable"
        : "not_requested",
    },
    token,
    acceptPath: `/partner/join/${token}`,
  };
}

export async function createApprovedJoinInvitationRecord(
  db: PartnerSql,
  actor: PartnerActor,
  input: {
    ageGroupId: string;
    groupId: string;
    unitId: string | null;
    recipientLabel: string;
    recipientTitle: ReturnType<typeof cleanMemberTitle>;
  },
) {
  return createInvitationRecord(
    db,
    actor,
    {
      role: "member",
      ageGroupId: input.ageGroupId,
      groupId: input.groupId,
      unitId: input.unitId,
    },
    input.recipientLabel,
    input.recipientTitle,
    DEFAULT_INVITE_HOURS,
    { primary: null, group: null, unit: null },
    { appAdmin: false, groupLeader: false, unitLeader: false },
    { email: null, phone: null },
  );
}

export async function createInvitation(actor: PartnerActor, input: Row) {
  const placement = invitationPlacementFromInput(input);
  const grants = {
    appAdmin: input.grantAppAdmin === true,
    groupLeader: input.grantGroupLeader === true || placement.role === "group_leader",
    unitLeader: input.grantUnitLeader === true || placement.role === "unit_leader",
  };
  if (grants.appAdmin && !actor.isAppAdmin) {
    throw new PartnerError("not_found", "Resource not found.", 404);
  }
  if (
    !actor.isAppAdmin &&
    (
      (grants.groupLeader && placement.role !== "group_leader") ||
      (grants.unitLeader && placement.role !== "unit_leader")
    )
  ) {
    throw new PartnerError("not_found", "Resource not found.", 404);
  }
  if (grants.unitLeader && !placement.unitId) {
    throw new PartnerError("invalid_placement", "A unit leader invitation needs a unit.");
  }
  const contacts = normalizeInvitationContacts({
    email: input.email,
    phone: input.phone,
  });
  const recipientTitle = cleanMemberTitle(input.recipientTitle);
  const recipientLabel = typeof input.recipientLabel === "string" && input.recipientLabel.trim()
    ? input.recipientLabel
    : null;
  const db = getPartnerDb();
  const replacements: InvitationReplacements = {
    primary: input.replacementForAppointmentId
      ? requiredId(input.replacementForAppointmentId, "replacement appointment")
      : null,
    group: input.groupReplacementForAppointmentId
      ? requiredId(input.groupReplacementForAppointmentId, "group replacement appointment")
      : null,
    unit: input.unitReplacementForAppointmentId
      ? requiredId(input.unitReplacementForAppointmentId, "unit replacement appointment")
      : null,
  };
  if (!actor.isAppAdmin) {
    const replacementIds = [...new Set(
      Object.values(replacements).filter((value): value is string => Boolean(value)),
    )];
    for (const replacementId of replacementIds) {
      const appointment = await db.get<Row>(
        "SELECT * FROM partner_leader_appointments WHERE id = ? AND ended_at IS NULL",
        [replacementId],
      );
      if (
        !appointment
        || appointment.role !== "unit_leader"
        || !actor.managedGroupIds.includes(String(appointment.group_id))
      ) {
        throw new PartnerError("not_found", "Resource not found.", 404);
      }
    }
  }
  if (grants.groupLeader && placement.role !== "group_leader") {
    await validateInviteAuthority(
      db,
      actor,
      { ...placement, role: "group_leader", unitId: null },
      replacements.group,
    );
  }
  if (grants.unitLeader && placement.role !== "unit_leader") {
    await validateInviteAuthority(
      db,
      actor,
      { ...placement, role: "unit_leader" },
      replacements.unit,
    );
  }
  const result = await db.transaction((tx) => createInvitationRecord(
    tx,
    actor,
    placement,
    recipientLabel,
    recipientTitle,
    Number(input.expiresInHours ?? DEFAULT_INVITE_HOURS),
    replacements,
    grants,
    contacts,
  ));
  const delivery = await deliverInvitation(contacts, result.acceptPath);
  try {
    await db.run(
      `UPDATE partner_invitations
          SET delivery_status = ?, delivery_error_code = ?,
              delivery_attempted_at = ?, delivered_at = ?
        WHERE id = ?`,
      [
        delivery.status,
        delivery.errorCode,
        contacts.email || contacts.phone ? now() : null,
        delivery.status === "sent" || delivery.status === "partially_sent" ? now() : null,
        result.invitation.id,
      ],
    );
  } catch {
    // The invitation already committed. Returning it prevents a retry from creating
    // another invitation or sending the same delivery twice.
    console.warn("partner_invitation_delivery_status_write_failed", {
      invitationId: result.invitation.id,
      deliveryStatus: delivery.status,
    });
  }
  return {
    ...result,
    invitation: {
      ...result.invitation,
      deliveryStatus: delivery.status,
      deliveryFallback: delivery.status !== "sent",
    },
  };
}

export async function purgeExpiredInvitationContacts(): Promise<{ purged: number }> {
  const db = getPartnerDb();
  const purged = await db.run(
    `UPDATE partner_invitations
        SET contact_ciphertext = NULL, contact_iv = NULL, contact_tag = NULL,
            contact_key_version = NULL, masked_email = NULL, masked_phone = NULL,
            contacts_purge_after = NULL, delivery_status = 'purged'
      WHERE contacts_purge_after <= ?
        AND (contact_ciphertext IS NOT NULL OR masked_email IS NOT NULL OR masked_phone IS NOT NULL)`,
    [now()],
  );
  return { purged: purged.changes };
}

export async function listInvitations(actor: PartnerActor, ageGroupId?: string) {
  const db = getPartnerDb();
  await purgeExpiredInvitationContacts();
  if (ageGroupId) requireAgeGroup(actor, ageGroupId);
  const conditions: string[] = [];
  const params: unknown[] = [];
  if (ageGroupId) {
    conditions.push("i.age_group_id = ?");
    params.push(ageGroupId);
  }
  if (!actor.isAppAdmin) {
    const scopeParts: string[] = ["i.inviter_user_id = ?"];
    params.push(actor.user.id);
    if (actor.managedGroupIds.length > 0) {
      scopeParts.push(`i.group_id IN (${actor.managedGroupIds.map(() => "?").join(",")})`);
      params.push(...actor.managedGroupIds);
    }
    if (actor.managedUnitIds.length > 0) {
      scopeParts.push(`i.unit_id IN (${actor.managedUnitIds.map(() => "?").join(",")})`);
      params.push(...actor.managedUnitIds);
    }
    conditions.push(`(${scopeParts.join(" OR ")})`);
  }
  const rows = await db.all<Row>(
    `SELECT i.id, i.role, i.inviter_user_id, i.age_group_id, i.group_id, i.unit_id, i.expires_at, i.created_at,
            i.accepted_at, i.accepted_by_user_id, i.revoked_at, i.intended_recipient_hash,
            i.recipient_label, i.recipient_title, i.grant_app_admin,
            i.grant_group_leader, i.grant_unit_leader,
            i.masked_email, i.masked_phone, i.delivery_status,
            ag.name AS age_group_name, g.name AS group_name, u.name AS unit_name,
            p.display_name AS inviter_name
       FROM partner_invitations i
       JOIN partner_age_groups ag ON ag.id = i.age_group_id
       JOIN partner_groups g ON g.id = i.group_id
       LEFT JOIN partner_units u ON u.id = i.unit_id
       JOIN partner_profiles p ON p.id = i.inviter_user_id
      ${conditions.length ? `WHERE ${conditions.join(" AND ")}` : ""}
      ORDER BY i.created_at DESC LIMIT 200`,
    params
  );
  const current = now();
  const inviterNames = new Map<string, string>();
  for (const row of rows) {
    const key = `${row.age_group_id}:${row.inviter_user_id}`;
    if (!inviterNames.has(key)) {
      inviterNames.set(
        key,
        await compactNameWithinAgeGroup(
          db,
          String(row.inviter_user_id),
          String(row.age_group_id),
          row.inviter_name,
        ),
      );
    }
  }
  return {
    invitations: rows.map((row) => ({
      id: row.id,
      role: row.role,
      placement: {
        ageGroup: { id: row.age_group_id, name: row.age_group_name },
        group: { id: row.group_id, name: row.group_name },
        unit: row.unit_id ? { id: row.unit_id, name: row.unit_name } : null,
      },
      inviterDisplayName:
        inviterNames.get(`${row.age_group_id}:${row.inviter_user_id}`) ?? "Leader",
      recipientVerificationRequired: Boolean(row.intended_recipient_hash),
      recipientLabel: row.recipient_label ?? null,
      recipientTitle: cleanMemberTitle(row.recipient_title, false),
      globalRoles: truthy(row.grant_app_admin) ? ["app_admin"] : [],
      scopedRoles: [
        ...(truthy(row.grant_group_leader) ? ["group_leader"] : []),
        ...(truthy(row.grant_unit_leader) ? ["unit_leader"] : []),
      ],
      maskedEmail: row.masked_email ?? null,
      maskedPhone: row.masked_phone ?? null,
      deliveryStatus: row.delivery_status,
      expiresAt: row.expires_at,
      createdAt: row.created_at,
      status: row.accepted_at
        ? "accepted"
        : row.revoked_at
          ? "revoked"
          : row.accepted_by_user_id
            ? "setting_up"
          : String(row.expires_at) <= current
            ? "expired"
            : "pending",
    })),
  };
}

async function invitationPreviewRow(db: PartnerSql, tokenHash: string): Promise<Row | undefined> {
  return db.get<Row>(
    `SELECT i.*, ag.name AS age_group_name, g.name AS group_name, u.name AS unit_name,
            p.display_name AS inviter_name
       FROM partner_invitations i
       JOIN partner_age_groups ag ON ag.id = i.age_group_id AND ag.archived_at IS NULL
      JOIN partner_groups g ON g.id = i.group_id AND g.archived_at IS NULL
      LEFT JOIN partner_units u ON u.id = i.unit_id AND u.archived_at IS NULL
      JOIN partner_profiles p ON p.id = i.inviter_user_id AND p.active = 1
      WHERE i.token_hash = ? AND i.accepted_at IS NULL
        AND i.accepted_by_user_id IS NULL
        AND i.revoked_at IS NULL AND i.expires_at > ?`,
    [tokenHash, now()]
  );
}

async function claimedInvitationPreviewRow(
  db: PartnerSql,
  invitationTokenHash: string,
  enrollmentToken: string,
): Promise<Row | undefined> {
  return db.get<Row>(
    `SELECT i.*, ag.name AS age_group_name, g.name AS group_name, u.name AS unit_name,
            p.display_name AS inviter_name
       FROM partner_invitations i
       JOIN partner_restricted_enrollment_sessions enrollment
         ON enrollment.invitation_id = i.id
        AND enrollment.user_id = i.accepted_by_user_id
        AND enrollment.purpose = 'invitation'
       JOIN partner_age_groups ag ON ag.id = i.age_group_id AND ag.archived_at IS NULL
       JOIN partner_groups g ON g.id = i.group_id AND g.archived_at IS NULL
       LEFT JOIN partner_units u ON u.id = i.unit_id AND u.archived_at IS NULL
       JOIN partner_profiles p ON p.id = i.inviter_user_id AND p.active = 1
      WHERE i.token_hash = ?
        AND enrollment.token_hash = ?
        AND enrollment.consumed_at IS NULL
        AND enrollment.expires_at > ?
        AND i.accepted_at IS NULL
        AND i.accepted_by_user_id IS NOT NULL
        AND i.revoked_at IS NULL`,
    [
      invitationTokenHash,
      createHash("sha256").update(enrollmentToken, "utf8").digest(),
      now(),
    ],
  );
}

async function requireInvitationStillAuthorized(db: PartnerSql, invite: Row): Promise<void> {
  const inviter = await activeActorForUser(db, String(invite.inviter_user_id));
  if (!inviter) throw new PartnerError("not_found", "Invitation not found.", 404);
  await validateInviteAuthority(
    db,
    inviter,
    {
      role: invite.role as PartnerRole,
      ageGroupId: String(invite.age_group_id),
      groupId: String(invite.group_id),
      unitId: invite.unit_id ? String(invite.unit_id) : null,
    },
    invite.replacement_appointment_id ? String(invite.replacement_appointment_id) : null
  );
  if (truthy(invite.grant_app_admin) && !inviter.isAppAdmin) {
    throw new PartnerError("not_found", "Invitation not found.", 404);
  }
  if (truthy(invite.grant_group_leader) && invite.role !== "group_leader") {
    await validateInviteAuthority(
      db,
      inviter,
      {
        role: "group_leader",
        ageGroupId: String(invite.age_group_id),
        groupId: String(invite.group_id),
        unitId: null,
      },
      invite.group_replacement_appointment_id
        ? String(invite.group_replacement_appointment_id)
        : null,
    );
  }
  if (truthy(invite.grant_unit_leader) && invite.role !== "unit_leader") {
    await validateInviteAuthority(
      db,
      inviter,
      {
        role: "unit_leader",
        ageGroupId: String(invite.age_group_id),
        groupId: String(invite.group_id),
        unitId: invite.unit_id ? String(invite.unit_id) : null,
      },
      invite.unit_replacement_appointment_id
        ? String(invite.unit_replacement_appointment_id)
        : null,
    );
  }
}

const PARTNER_INVITATION_REFERENCE_FIELDS = [
  "id",
  "inviter_user_id",
  "role",
  "age_group_id",
  "group_id",
  "unit_id",
  "replacement_appointment_id",
  "grant_app_admin",
  "grant_group_leader",
  "grant_unit_leader",
  "group_replacement_appointment_id",
  "unit_replacement_appointment_id",
] as const;

function samePartnerInvitationReference(left: Row, right: Row): boolean {
  return PARTNER_INVITATION_REFERENCE_FIELDS.every((field) => {
    if (field.startsWith("grant_")) return truthy(left[field]) === truthy(right[field]);
    return String(left[field] ?? "") === String(right[field] ?? "");
  });
}

type PartnerReplacementRole = "group_leader" | "unit_leader";

type PartnerReplacementExpectation = Readonly<{
  sourceField: "replacement_appointment_id" | "group_replacement_appointment_id" | "unit_replacement_appointment_id";
  role: PartnerReplacementRole;
  ageGroupId: string;
  groupId: string;
  unitId: string | null;
}>;

export type PartnerInvitationReplacementSnapshot = Readonly<{
  appointmentId: string;
  membershipId: string;
  userId: string;
  role: string;
  ageGroupId: string;
  groupId: string;
  unitId: string | null;
  endedAt: unknown;
  sourceFields: readonly string[];
  expectations: readonly PartnerReplacementExpectation[];
}>;

export type PartnerInvitationAuthorityDiscovery = Readonly<{
  invitation: Row;
  replacementAppointments: readonly PartnerInvitationReplacementSnapshot[];
  userIds: readonly string[];
  leadershipScopeKeys: readonly string[];
  partnerInvitationIds: readonly string[];
  worshipInvitationIds: readonly string[];
  domainAdvisoryKeys: readonly string[];
}>;

type RevalidatedClaimedInvitation = Row & {
  readonly replacementAppointments: readonly PartnerInvitationReplacementSnapshot[];
  readonly transitionAuthority?: Readonly<{
    userIds: readonly string[];
    leadershipScopeKeys: readonly string[];
    domainAdvisoryKeys: readonly string[];
    partnerInvitationIds: readonly string[];
    worshipInvitationIds: readonly string[];
  }>;
};

function claimedInvitationUnavailable(): PartnerError {
  return new PartnerError(
    "enrollment_unavailable",
    "This invitation enrollment is no longer available.",
    409,
  );
}

function partnerReplacementExpectations(invitation: Row): PartnerReplacementExpectation[] {
  const ageGroupId = String(invitation.age_group_id ?? "");
  const groupId = String(invitation.group_id ?? "");
  const unitId = invitation.unit_id ? String(invitation.unit_id) : null;
  const primaryRole = invitation.role === "group_leader" || invitation.role === "unit_leader"
    ? invitation.role
    : null;
  const expectations: PartnerReplacementExpectation[] = [];
  const add = (
    sourceField: PartnerReplacementExpectation["sourceField"],
    value: unknown,
    role: PartnerReplacementRole | null,
    expectedUnitId: string | null,
  ) => {
    if (!value) return;
    if (!role) throw claimedInvitationUnavailable();
    expectations.push({
      sourceField,
      role,
      ageGroupId,
      groupId,
      unitId: expectedUnitId,
    });
  };
  add(
    "replacement_appointment_id",
    invitation.replacement_appointment_id,
    primaryRole,
    primaryRole === "unit_leader" ? unitId : null,
  );
  add(
    "group_replacement_appointment_id",
    invitation.group_replacement_appointment_id,
    "group_leader",
    null,
  );
  add(
    "unit_replacement_appointment_id",
    invitation.unit_replacement_appointment_id,
    "unit_leader",
    unitId,
  );
  return expectations;
}

function partnerReplacementScopeKeys(
  invitation: Row,
  expectations: readonly PartnerReplacementExpectation[],
): string[] {
  const keys = new Set(leadershipScopeKeysFromInvitation(invitation));
  for (const expectation of expectations) {
    const scopeId = expectation.role === "group_leader"
      ? expectation.groupId
      : expectation.unitId;
    if (scopeId) keys.add(`partner-leadership-scope:${expectation.role}:${scopeId}`);
  }
  return [...keys].sort();
}

function replacementSnapshotFromRow(
  row: Row,
  expectations: readonly PartnerReplacementExpectation[],
): PartnerInvitationReplacementSnapshot {
  return {
    appointmentId: String(row.id),
    membershipId: String(row.membership_id ?? ""),
    userId: String(row.user_id ?? ""),
    role: String(row.role ?? ""),
    ageGroupId: String(row.age_group_id ?? ""),
    groupId: String(row.group_id ?? ""),
    unitId: row.unit_id ? String(row.unit_id) : null,
    endedAt: row.ended_at,
    sourceFields: expectations.map((expectation) => expectation.sourceField),
    expectations,
  };
}

/**
 * Discover all principals and leadership scopes referenced by a claimed
 * invitation before the canonical row-lock sequence begins. Appointment rows
 * are deliberately read without a row lock here. The locked comparison is
 * performed by revalidateClaimedInvitation after every canonical lock phase.
 */
export async function discoverClaimedInvitationAuthority(
  tx: PassedTransactionContext,
  userId: string,
  invitationId: string,
): Promise<PartnerInvitationAuthorityDiscovery> {
  const context = asPassedTransactionContext(tx);
  const expirationPredicate = context.dialect === "postgres"
    ? "expires_at::TIMESTAMPTZ > CURRENT_TIMESTAMP"
    : "expires_at > CURRENT_TIMESTAMP";
  const invitation = await context.get<Row>(
    `SELECT id, inviter_user_id, role, age_group_id, group_id, unit_id,
            replacement_appointment_id, grant_app_admin, grant_group_leader,
            grant_unit_leader, group_replacement_appointment_id,
            unit_replacement_appointment_id
      FROM partner_invitations
      WHERE id = ? AND (accepted_by_user_id = ? OR accepted_by_user_id IS NULL) AND accepted_at IS NULL
        AND revoked_at IS NULL AND ${expirationPredicate}`,
    [invitationId, userId],
  );
  if (!invitation?.inviter_user_id) throw claimedInvitationUnavailable();

  const expectations = partnerReplacementExpectations(invitation);
  const ids = [...new Set(expectations.map((expectation) => String(
    invitation[expectation.sourceField],
  )))].sort();
  const replacementRows = ids.length === 0
    ? []
    : await context.all<Row>(
      `SELECT id, membership_id, user_id, role, age_group_id, group_id,
              unit_id, ended_at
         FROM partner_leader_appointments
        WHERE id IN (${ids.map(() => "?").join(", ")})
        ORDER BY id`,
      ids,
    );
  const rowsById = new Map(replacementRows.map((row) => [String(row.id), row]));
  const snapshots: PartnerInvitationReplacementSnapshot[] = [];
  for (const appointmentId of ids) {
    const row = rowsById.get(appointmentId);
    if (!row?.user_id) throw claimedInvitationUnavailable();
    const rowExpectations = expectations.filter((expectation) =>
      String(invitation[expectation.sourceField]) === appointmentId,
    );
    snapshots.push(replacementSnapshotFromRow(row, rowExpectations));
  }
  return {
    invitation,
    replacementAppointments: snapshots,
    userIds: [userId, String(invitation.inviter_user_id), ...snapshots.map((row) => row.userId)],
    leadershipScopeKeys: partnerReplacementScopeKeys(invitation, expectations),
    partnerInvitationIds: [String(invitation.id)],
    worshipInvitationIds: [],
    domainAdvisoryKeys: organizationAdvisoryKeys([{
      ageGroupId: String(invitation.age_group_id),
      groupId: String(invitation.group_id),
      unitId: invitation.unit_id ? String(invitation.unit_id) : null,
    }]),
  };
}

export async function discoverRelatedInvitationAuthority(
  tx: PassedTransactionContext,
  userId: string,
  initial: PartnerInvitationAuthorityDiscovery,
): Promise<PartnerInvitationAuthorityDiscovery> {
  const context = asPassedTransactionContext(tx);
  if (context.dialect !== "postgres") return initial;
  const partnerRows = await context.all<Row>(
    `SELECT invitation.id, invitation.inviter_user_id, invitation.role,
            invitation.age_group_id, invitation.group_id, invitation.unit_id,
            invitation.grant_group_leader, invitation.grant_unit_leader,
            invitation.replacement_appointment_id,
            invitation.group_replacement_appointment_id,
            invitation.unit_replacement_appointment_id
       FROM partner_restricted_enrollment_sessions enrollment
       JOIN partner_invitations invitation ON invitation.id = enrollment.invitation_id
      WHERE enrollment.user_id = ? AND enrollment.purpose = 'invitation'
        AND enrollment.consumed_at IS NULL
        AND enrollment.expires_at::TIMESTAMPTZ > CURRENT_TIMESTAMP
        AND invitation.accepted_by_user_id = ? AND invitation.accepted_at IS NULL
        AND invitation.revoked_at IS NULL
        AND invitation.expires_at::TIMESTAMPTZ > CURRENT_TIMESTAMP
      ORDER BY invitation.id`,
    [userId, userId],
  );
  const partnerCandidates = new Map<string, Row>(partnerRows.map((row) => [String(row.id), row] as const));
  if (String(initial.invitation.id ?? "")) {
    partnerCandidates.set(String(initial.invitation.id), initial.invitation);
  }
  const appointmentIds = new Set<string>();
  for (const invitation of partnerCandidates.values()) {
    for (const expectation of partnerReplacementExpectations(invitation)) {
      appointmentIds.add(String(invitation[expectation.sourceField]));
    }
  }
  const appointmentRows = appointmentIds.size === 0
    ? []
    : await context.all<Row>(
      `SELECT id, membership_id, user_id, role, age_group_id, group_id, unit_id, ended_at
         FROM partner_leader_appointments
        WHERE id IN (${[...appointmentIds].map(() => "?").join(", ")})
        ORDER BY id`,
      [...appointmentIds],
    );
  const appointmentById = new Map(appointmentRows.map((row) => [String(row.id), row]));
  const userIds = new Set<string>(initial.userIds.map(String));
  const leadershipScopeKeys = new Set<string>(initial.leadershipScopeKeys.map(String));
  const domainAdvisoryKeys = new Set<string>(initial.domainAdvisoryKeys.map(String));
  const partnerInvitationIds = new Set<string>(initial.partnerInvitationIds.map(String));
  const worshipInvitationIds = new Set<string>(initial.worshipInvitationIds.map(String));
  for (const invitation of partnerCandidates.values()) {
    partnerInvitationIds.add(String(invitation.id));
    userIds.add(String(invitation.inviter_user_id));
    const expectations = partnerReplacementExpectations(invitation);
    for (const key of partnerReplacementScopeKeys(invitation, expectations)) {
      leadershipScopeKeys.add(key);
    }
    for (const key of organizationAdvisoryKeys([{
      ageGroupId: String(invitation.age_group_id),
      groupId: String(invitation.group_id),
      unitId: invitation.unit_id ? String(invitation.unit_id) : null,
    }])) {
      domainAdvisoryKeys.add(key);
    }
    for (const expectation of expectations) {
      const appointmentId = String(invitation[expectation.sourceField]);
      const appointment = appointmentById.get(appointmentId);
      if (!appointment?.user_id) throw claimedInvitationUnavailable();
      userIds.add(String(appointment.user_id));
    }
  }
  const worshipRows = await context.all<Row>(
    `SELECT invitation.id, invitation.inviter_user_id, invitation.department_id,
            invitation.roster_entry_id
       FROM worship_enrollment_sessions enrollment
       JOIN worship_invitations invitation ON invitation.id = enrollment.invitation_id
      WHERE enrollment.user_id = ? AND enrollment.consumed_at IS NULL
        AND enrollment.expires_at > CURRENT_TIMESTAMP
        AND invitation.accepted_by_user_id = ? AND invitation.accepted_at IS NULL
        AND invitation.revoked_at IS NULL AND invitation.expires_at > CURRENT_TIMESTAMP
      ORDER BY invitation.id`,
    [userId, userId],
  );
  for (const invitation of worshipRows) {
    worshipInvitationIds.add(String(invitation.id));
    userIds.add(String(invitation.inviter_user_id));
    domainAdvisoryKeys.add(`worship-department:${String(invitation.department_id)}`);
    if (invitation.roster_entry_id) {
      domainAdvisoryKeys.add(`worship-roster:${String(invitation.roster_entry_id)}`);
    }
  }
  return {
    invitation: initial.invitation,
    replacementAppointments: initial.replacementAppointments,
    userIds: [...userIds].sort(),
    leadershipScopeKeys: [...leadershipScopeKeys].sort(),
    partnerInvitationIds: [...partnerInvitationIds].sort(),
    worshipInvitationIds: [...worshipInvitationIds].sort(),
    domainAdvisoryKeys: [...domainAdvisoryKeys].sort(),
  };
}

/** Discover every active claimed invitation authority set for a target. */
export async function discoverAllClaimedTransitionAuthority(
  tx: PassedTransactionContext,
  userId: string,
): Promise<PartnerInvitationAuthorityDiscovery> {
  return discoverRelatedInvitationAuthority(asPassedTransactionContext(tx), userId, {
    invitation: {},
    replacementAppointments: [],
    userIds: [userId],
    leadershipScopeKeys: [],
    partnerInvitationIds: [],
    worshipInvitationIds: [],
    domainAdvisoryKeys: [],
  });
}

async function revalidateReplacementAppointments(
  tx: PassedTransactionContext,
  discovery: PartnerInvitationAuthorityDiscovery,
  invitation: Row,
): Promise<readonly PartnerInvitationReplacementSnapshot[]> {
  if (discovery.replacementAppointments.length === 0) return [];
  const context = asPassedTransactionContext(tx);
  const ids = discovery.replacementAppointments.map((appointment) => appointment.appointmentId);
  const rows = await context.all<Row>(
    `SELECT id, membership_id, user_id, role, age_group_id, group_id,
            unit_id, ended_at
       FROM partner_leader_appointments
      WHERE id IN (${ids.map(() => "?").join(", ")})
      ORDER BY id
      FOR UPDATE`,
    ids,
  );
  const rowsById = new Map(rows.map((row) => [String(row.id), row]));
  const current: PartnerInvitationReplacementSnapshot[] = [];
  for (const expected of discovery.replacementAppointments) {
    const row = rowsById.get(expected.appointmentId);
    if (!row || String(row.user_id ?? "") !== expected.userId || row.ended_at !== null) {
      throw claimedInvitationUnavailable();
    }
    const matches = expected.expectations.every((expectation) =>
      String(row.role ?? "") === expectation.role
      && String(row.age_group_id ?? "") === expectation.ageGroupId
      && String(row.group_id ?? "") === expectation.groupId
      && (row.unit_id ? String(row.unit_id) : null) === expectation.unitId,
    );
    if (!matches) throw claimedInvitationUnavailable();
    current.push(replacementSnapshotFromRow(row, expected.expectations));
  }
  const currentReferenceFields = partnerReplacementExpectations(invitation)
    .map((expectation) => `${expectation.sourceField}:${String(invitation[expectation.sourceField])}`)
    .sort();
  const discoveredReferenceFields = partnerReplacementExpectations(discovery.invitation)
    .map((expectation) => `${expectation.sourceField}:${String(discovery.invitation[expectation.sourceField])}`)
    .sort();
  if (currentReferenceFields.join("|") !== discoveredReferenceFields.join("|")) {
    throw claimedInvitationUnavailable();
  }
  return current;
}

function replacementForScopedRole(
  invitation: RevalidatedClaimedInvitation,
  role: PartnerReplacementRole,
): PartnerInvitationReplacementSnapshot | undefined {
  const sourceField = invitation.role === role
    ? "replacement_appointment_id"
    : role === "group_leader"
      ? "group_replacement_appointment_id"
      : "unit_replacement_appointment_id";
  return invitation.replacementAppointments.find((appointment) =>
    appointment.sourceFields.includes(sourceField),
  );
}

async function invalidateFormerLeaders(
  tx: PassedTransactionContext,
  targetUserId: string,
  replacements: readonly PartnerInvitationReplacementSnapshot[],
  changedAt: string,
): Promise<void> {
  const formerLeaderIds = [...new Set(replacements.map((replacement) => replacement.userId))]
    .filter((userId) => userId && userId !== targetUserId)
    .sort();
  for (const formerLeaderId of formerLeaderIds) {
    if (tx.dialect === "postgres") {
      await advanceAuthorityRevisionAtomically(tx, formerLeaderId);
    } else {
      await tx.run(
        `UPDATE partner_profiles
            SET auth_generation = auth_generation + 1, updated_at = ?
          WHERE id = ?`,
        [changedAt, formerLeaderId],
      );
      await tx.run(
        `UPDATE partner_sessions
            SET revoked_at = COALESCE(revoked_at, ?),
                revocation_reason_code = COALESCE(revocation_reason_code, 'admin_revoked')
          WHERE user_id = ? AND revoked_at IS NULL`,
        [changedAt, formerLeaderId],
      );
    }
  }
}

/** Revalidate a claimed invitation after the canonical account locks are held. */
export async function revalidateClaimedInvitation(
  tx: PassedTransactionContext,
  userId: string,
  invitationId: string,
): Promise<RevalidatedClaimedInvitation> {
  const context = asPassedTransactionContext(tx);
  const discovery = await discoverClaimedInvitationAuthority(context, userId, invitationId);
  const related = await discoverRelatedInvitationAuthority(context, userId, discovery);
  if (!hasCanonicalAuthorityLocks(context)) {
    await acquireCanonicalAuthorityLocks(context, {
      userIds: related.userIds,
      leadershipScopeKeys: related.leadershipScopeKeys,
      domainAdvisoryKeys: related.domainAdvisoryKeys,
      partnerInvitationIds: related.partnerInvitationIds,
      worshipInvitationIds: related.worshipInvitationIds,
      needsAppAdminQuorum: true,
      includeLifecycleEvent: true,
      transitionWitness: { targetUserId: userId, actorUserId: userId },
    });
  } else {
    try {
      await ensureCanonicalAuthorityLocks(context, {
        userIds: related.userIds,
        leadershipScopeKeys: related.leadershipScopeKeys,
        domainAdvisoryKeys: related.domainAdvisoryKeys,
        partnerInvitationIds: related.partnerInvitationIds,
        worshipInvitationIds: related.worshipInvitationIds,
        needsAppAdminQuorum: true,
        includeLifecycleEvent: true,
        transitionWitness: { targetUserId: userId, actorUserId: userId },
      });
    } catch (error) {
      if (error instanceof PartnerError && error.code === "authority_lock_order_violation") {
        throw claimedInvitationUnavailable();
      }
      throw error;
    }
  }
  const expirationPredicate = context.dialect === "postgres"
    ? "expires_at::TIMESTAMPTZ > CURRENT_TIMESTAMP"
    : "expires_at > CURRENT_TIMESTAMP";
  const invite = await context.get<Row>(
    `SELECT * FROM partner_invitations
      WHERE id = ? AND accepted_by_user_id = ? AND accepted_at IS NULL
        AND revoked_at IS NULL AND ${expirationPredicate}
      FOR UPDATE`,
    [invitationId, userId],
  );
  if (!invite) {
    throw new PartnerError("enrollment_unavailable", "This invitation enrollment is no longer available.", 409);
  }
  if (!samePartnerInvitationReference(discovery.invitation, invite)) {
    throw claimedInvitationUnavailable();
  }
  const replacements = await revalidateReplacementAppointments(context, discovery, invite);
  await requireInvitationStillAuthorized(context, invite);
  Object.defineProperty(invite, "replacementAppointments", {
    configurable: false,
    enumerable: false,
    value: replacements,
    writable: false,
  });
  Object.defineProperty(invite, "transitionAuthority", {
    configurable: false,
    enumerable: false,
    value: related,
    writable: false,
  });
  return invite as RevalidatedClaimedInvitation;
}

export async function previewInvitation(token: string, enrollmentToken?: string) {
  if (token.length < 32 || token.length > 100) throw new PartnerError("not_found", "Invitation not found.", 404);
  const db = getPartnerDb();
  const invitationTokenHash = hashSecret(token);
  const row = await invitationPreviewRow(db, invitationTokenHash)
    ?? (enrollmentToken
      ? await claimedInvitationPreviewRow(db, invitationTokenHash, enrollmentToken)
      : undefined);
  if (!row || (row.unit_id && !row.unit_name)) throw new PartnerError("not_found", "Invitation not found.", 404);
  await requireInvitationStillAuthorized(db, row);
  const inviterName = await compactNameWithinAgeGroup(
    db,
    String(row.inviter_user_id),
    String(row.age_group_id),
    row.inviter_name,
  );
  return {
    invitation: {
      role: row.role,
      ageGroupName: row.age_group_name,
      groupName: row.group_name,
      unitName: row.unit_name ?? null,
      inviterName,
      inviterDisplayName: inviterName,
      recipientTitle: cleanMemberTitle(row.recipient_title, false),
      placement: {
        ageGroup: { id: row.age_group_id, name: row.age_group_name },
        group: { id: row.group_id, name: row.group_name },
        unit: row.unit_id ? { id: row.unit_id, name: row.unit_name } : null,
      },
      expiresAt: row.expires_at,
      recipientVerificationRequired: Boolean(row.intended_recipient_hash),
      setupInProgress: Boolean(row.accepted_by_user_id),
    },
  };
}

export async function acceptInvitation(token: string, input: Row) {
  const displayName = cleanName(input.displayName);
  const db = getPartnerDb();
  return withPassedTransactionContext(db, async (tx) => {
    const discoveredInvite = await invitationPreviewRow(tx, hashSecret(token));
    if (!discoveredInvite || (discoveredInvite.unit_id && !discoveredInvite.unit_name)) {
      throw new PartnerError("not_found", "Invitation not found.", 404);
    }
    await requireInvitationStillAuthorized(tx, discoveredInvite);
    if (discoveredInvite.intended_recipient_hash) {
      if (typeof input.intendedRecipient !== "string" || recipientHash(input.intendedRecipient) !== discoveredInvite.intended_recipient_hash) {
        throw new PartnerError("not_found", "Invitation not found.", 404);
      }
    }
    const userId = newId("usr");
    const discovery = await discoverClaimedInvitationAuthority(
      tx,
      userId,
      String(discoveredInvite.id),
    );
    const domainAdvisoryKeys = organizationAdvisoryKeys([
      {
        ageGroupId: String(discoveredInvite.age_group_id),
        groupId: String(discoveredInvite.group_id),
        unitId: discoveredInvite.unit_id ? String(discoveredInvite.unit_id) : null,
      },
    ]);
    await acquireCanonicalAuthorityLocks(tx, {
      userIds: discovery.userIds,
      leadershipScopeKeys: discovery.leadershipScopeKeys,
      domainAdvisoryKeys,
      partnerInvitationIds: [String(discoveredInvite.id)],
      needsAppAdminQuorum: true,
      includeLifecycleEvent: true,
    });
    const lockedInvite = await tx.get<Row>(
      `SELECT * FROM partner_invitations
        WHERE id = ? AND accepted_at IS NULL AND accepted_by_user_id IS NULL
          AND revoked_at IS NULL
        FOR UPDATE`,
      [discoveredInvite.id],
    );
    if (!lockedInvite || !samePartnerInvitationReference(discovery.invitation, lockedInvite)) {
      throw new PartnerError("not_found", "Invitation not found.", 404);
    }
    const invite = { ...discoveredInvite, ...lockedInvite };
    await requireInvitationStillAuthorized(tx, invite);
    const claimedAt = now();
    const identityHash = invite.intended_recipient_hash
      ? String(invite.intended_recipient_hash)
      : null;
    const identity = identityHash
      ? await tx.get<Row>("SELECT user_id FROM partner_identities WHERE recipient_hash = ? FOR UPDATE", [identityHash])
      : undefined;
    if (identity) {
      throw new PartnerError(
        "existing_account",
        "This person already has an account. Use sign-in, recovery, or the member-management workflow instead.",
        409,
      );
    }
    const membershipId = newId("mem");
    const appointmentId: string | null = null;
    await tx.run(
      `INSERT INTO partner_profiles
        (id, display_name, member_title, login_name_normalized, language, active, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'en', 0, ?, ?)`,
      [
        userId,
        displayName,
        cleanMemberTitle(invite.recipient_title),
        normalizeLoginName(displayName),
        claimedAt,
        claimedAt,
      ],
    );
    if (identityHash) {
      await tx.run(
        "INSERT INTO partner_identities(recipient_hash, user_id, created_at) VALUES (?, ?, ?)",
        [identityHash, userId, claimedAt],
      );
    }
    await tx.run(
      `INSERT INTO partner_memberships
        (id, user_id, role, age_group_id, group_id, unit_id, active, started_at, created_by)
       VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`,
      [membershipId, userId, invite.role, invite.age_group_id, invite.group_id, invite.unit_id, claimedAt, invite.inviter_user_id],
    );
    const claimed = await tx.run(
      `UPDATE partner_invitations SET accepted_by_user_id = ?
       WHERE id = ? AND accepted_at IS NULL AND accepted_by_user_id IS NULL
         AND revoked_at IS NULL`,
      [userId, invite.id],
    );
    if (claimed.changes !== 1) throw new PartnerError("not_found", "Invitation not found.", 404);
    await audit(tx, userId, String(invite.age_group_id), "invitation.claim", "invitation", String(invite.id), null, {
      membershipId,
      appointmentId,
      pendingPin: true,
    });
    const enrollment = await createRestrictedEnrollment(
      tx,
      userId,
      "invitation",
      String(invite.id),
    );
    return {
      enrollment,
      membership: {
        id: membershipId,
        role: invite.role,
        ageGroupId: invite.age_group_id,
        groupId: invite.group_id,
        unitId: invite.unit_id,
      },
      placement: {
        ageGroup: { id: invite.age_group_id, name: invite.age_group_name },
        group: { id: invite.group_id, name: invite.group_name },
        unit: invite.unit_id ? { id: invite.unit_id, name: invite.unit_name } : null,
      },
    };
  });
}

export async function activateClaimedInvitation(
  tx: PassedTransactionContext,
  userId: string,
  invitationId: string,
): Promise<void> {
  const context = asPassedTransactionContext(tx);
  const invite = await revalidateClaimedInvitation(context, userId, invitationId);
  const membership = await tx.get<Row>(
    tx.dialect === "postgres"
      ? "SELECT * FROM partner_memberships WHERE user_id = ? AND active = 0 ORDER BY started_at DESC, id DESC LIMIT 1 FOR UPDATE"
      : "SELECT * FROM partner_memberships WHERE user_id = ? AND active = 0 ORDER BY started_at DESC LIMIT 1",
    [userId],
  );
  if (!membership) {
    throw new PartnerError("enrollment_unavailable", "This invitation enrollment is no longer available.", 409);
  }

  const scopedRoles = [
    ...(truthy(invite.grant_group_leader) || invite.role === "group_leader"
      ? ["group_leader" as const]
      : []),
    ...(truthy(invite.grant_unit_leader) || invite.role === "unit_leader"
      ? ["unit_leader" as const]
      : []),
  ];
  const activeAppointments = new Map<PartnerReplacementRole, Row | undefined>();
  for (const scopedRole of scopedRoles) {
    if (scopedRole === "unit_leader" && !invite.unit_id) {
      throw new PartnerError(
        "leadership_conflict",
        "This unit leadership invitation no longer has a unit.",
        409,
      );
    }
    const replacement = replacementForScopedRole(invite, scopedRole);
    assertHeldLeadershipScopeLocks(tx, [
      `partner-leadership-scope:${scopedRole}:${scopedRole === "group_leader"
        ? String(invite.group_id)
        : String(invite.unit_id)}`,
    ]);
    const scopeColumn = scopedRole === "group_leader" ? "group_id" : "unit_id";
    const scopeId = scopedRole === "group_leader" ? invite.group_id : invite.unit_id;
    const activeAppointment = await tx.get<Row>(
      `SELECT id FROM partner_leader_appointments
        WHERE ${scopeColumn} = ? AND role = ? AND ended_at IS NULL
        ORDER BY id
        FOR UPDATE`,
      [scopeId, scopedRole],
    );
    if (
      activeAppointment
      && String(activeAppointment.id) !== String(replacement?.appointmentId ?? "")
    ) {
      throw new PartnerError(
        "leadership_conflict",
        "This leadership assignment changed. Ask the inviter for a new link.",
        409,
      );
    }
    activeAppointments.set(scopedRole, activeAppointment);
  }

  const activatedAt = now();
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
  const profileUpdate = lifecycleFoundationReady
    ? await (async () => {
      if (!profileBeforeActivation) {
        throw new PartnerError("enrollment_unavailable", "This invitation enrollment is no longer available.", 409);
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
        reason: "Accepted partner invitation",
        canonicalAuthority: {
          userIds: invite.transitionAuthority?.userIds ?? [
            userId,
            String(invite.inviter_user_id),
            ...invite.replacementAppointments.map((appointment) => appointment.userId),
          ],
          leadershipScopeKeys: invite.transitionAuthority?.leadershipScopeKeys
            ?? leadershipScopeKeysFromInvitation(invite),
          domainAdvisoryKeys: invite.transitionAuthority?.domainAdvisoryKeys
            ?? organizationAdvisoryKeys([{
              ageGroupId: String(invite.age_group_id),
              groupId: String(invite.group_id),
              unitId: invite.unit_id ? String(invite.unit_id) : null,
            }]),
          partnerInvitationIds: invite.transitionAuthority?.partnerInvitationIds ?? [invitationId],
          worshipInvitationIds: invite.transitionAuthority?.worshipInvitationIds ?? [],
          needsAppAdminQuorum: true,
          includeLifecycleEvent: true,
          transitionWitness: { targetUserId: userId, actorUserId: userId },
        },
        });
      return { changes: 1, ...transitioned };
    })()
    : await tx.run(
      "UPDATE partner_profiles SET active = 1, updated_at = ? WHERE id = ? AND active = 0",
      [activatedAt, userId],
    );
  if (profileUpdate.changes !== 1) {
    throw new PartnerError("enrollment_unavailable", "This invitation enrollment is no longer available.", 409);
  }
  if (lifecycleFoundationReady) {
    await invalidateFormerLeaders(
      tx,
      userId,
      invite.replacementAppointments,
      activatedAt,
    );
  }
  const activated = await tx.run(
    "UPDATE partner_memberships SET active = 1, ended_at = NULL WHERE id = ? AND active = 0",
    [membership.id],
  );
  if (activated.changes !== 1) {
    throw new PartnerError("enrollment_unavailable", "This invitation enrollment is no longer available.", 409);
  }

  let rosterPlacementId: string | null = null;
  if (tx.dialect === "postgres") {
    rosterPlacementId = newId("plc");
    await tx.run(
      `INSERT INTO partner_roster_placements
        (id, user_id, age_group_id, group_id, unit_id, started_at,
         created_by_user_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        rosterPlacementId,
        userId,
        invite.age_group_id,
        invite.group_id,
        invite.unit_id,
        activatedAt,
        invite.inviter_user_id,
        activatedAt,
        activatedAt,
      ],
    );
  }

  const appointmentIds: string[] = [];
  for (const scopedRole of scopedRoles) {
    const replacement = replacementForScopedRole(invite, scopedRole);
    const replacementAppointmentId = replacement?.appointmentId ?? null;
    const scopeColumn = scopedRole === "group_leader" ? "group_id" : "unit_id";
    const scopeId = scopedRole === "group_leader" ? invite.group_id : invite.unit_id;
    const activeAppointment = activeAppointments.get(scopedRole);
    if (
      activeAppointment &&
      String(activeAppointment.id) !== String(replacementAppointmentId ?? "")
    ) {
      throw new PartnerError(
        "leadership_conflict",
        "This leadership assignment changed. Ask the inviter for a new link.",
        409,
      );
    }
    await tx.run(
      `UPDATE partner_restricted_enrollment_sessions SET consumed_at = ?
        WHERE invitation_id IN (
          SELECT id FROM partner_invitations
           WHERE id <> ? AND role = ? AND ${scopeColumn} = ?
             AND accepted_at IS NULL AND revoked_at IS NULL
        ) AND consumed_at IS NULL`,
      [activatedAt, invitationId, scopedRole, scopeId],
    );
    await tx.run(
      `UPDATE partner_invitations SET revoked_at = ?
        WHERE id <> ? AND role = ? AND ${scopeColumn} = ?
          AND accepted_at IS NULL AND revoked_at IS NULL`,
      [activatedAt, invitationId, scopedRole, scopeId],
    );
    if (replacementAppointmentId) {
      const old = replacement;
      if (!old) {
        throw new PartnerError("leadership_conflict", "The leadership assignment changed. Ask the inviter for a new link.", 409);
      }
      await tx.run(
        "UPDATE partner_leader_appointments SET ended_at = ?, ended_by = ? WHERE id = ? AND ended_at IS NULL",
        [activatedAt, invite.inviter_user_id, old.appointmentId],
      );
      if (tx.dialect === "postgres") {
        await tx.run(
          `UPDATE partner_scoped_role_appointments
              SET ended_at = ?, ended_by_user_id = ?, ending_reason = 'Replaced after PIN setup'
            WHERE user_id = ? AND role = ? AND group_id = ?
              AND unit_id IS NOT DISTINCT FROM ? AND ended_at IS NULL`,
          [
            activatedAt,
            invite.inviter_user_id,
            old.userId,
            scopedRole,
            invite.group_id,
            scopedRole === "group_leader" ? null : invite.unit_id ?? null,
          ],
        );
      }
      await syncLegacyMembershipRole(tx, old.membershipId, old.userId);
    }
    if (tx.dialect === "postgres" && rosterPlacementId) {
      await tx.run(
        `INSERT INTO partner_scoped_role_appointments
          (id, user_id, roster_placement_id, role, age_group_id, group_id, unit_id,
           started_at, appointed_by_user_id, appointment_reason, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          newId("sra"),
          userId,
          rosterPlacementId,
          scopedRole,
          invite.age_group_id,
          invite.group_id,
          scopedRole === "unit_leader" ? invite.unit_id : null,
          activatedAt,
          invite.inviter_user_id,
          "Activated after PIN setup",
          activatedAt,
        ],
      );
    }
    const appointmentId = newId("apt");
    await tx.run(
      `INSERT INTO partner_leader_appointments
        (id, membership_id, user_id, role, age_group_id, group_id, unit_id, started_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        appointmentId,
        membership.id,
        userId,
        scopedRole,
        invite.age_group_id,
        invite.group_id,
        scopedRole === "unit_leader" ? invite.unit_id : null,
        activatedAt,
      ],
    );
    appointmentIds.push(appointmentId);
    if (replacementAppointmentId) {
      await tx.run(
        "UPDATE partner_leader_appointments SET replaced_by_id = ? WHERE id = ?",
        [appointmentId, replacementAppointmentId],
      );
    }
  }
  if (scopedRoles.length > 0) {
    await syncLegacyMembershipRole(tx, String(membership.id), userId);
  }
  if (tx.dialect === "postgres" && truthy(invite.grant_app_admin)) {
    await tx.run(
      `INSERT INTO partner_global_role_appointments
        (id, user_id, role, started_at, appointed_by_user_id, appointment_reason, created_at)
       VALUES (?, ?, 'app_admin', ?, ?, 'Activated from administrator invitation', ?)
       ON CONFLICT DO NOTHING`,
      [newId("gra"), userId, activatedAt, invite.inviter_user_id, activatedAt],
    );
  }
  const completed = await tx.run(
    `UPDATE partner_invitations SET accepted_at = ?
      WHERE id = ? AND accepted_by_user_id = ? AND accepted_at IS NULL
        AND revoked_at IS NULL`,
    [activatedAt, invitationId, userId],
  );
  if (completed.changes !== 1) {
    throw new PartnerError("enrollment_unavailable", "This invitation enrollment is no longer available.", 409);
  }
  await audit(
    tx,
    userId,
    String(invite.age_group_id),
    "invitation.activate",
    "invitation",
    invitationId,
    null,
    { membershipId: membership.id, rosterPlacementId, appointmentIds },
  );
}

async function invitationForManagement(actor: PartnerActor, invitationId: string): Promise<Row> {
  const row = await getPartnerDb().get<Row>("SELECT * FROM partner_invitations WHERE id = ?", [invitationId]);
  if (!row) throw new PartnerError("not_found", "Resource not found.", 404);
  const allowed = actor.isAppAdmin ||
    (row.role === "unit_leader" && actor.managedGroupIds.includes(String(row.group_id))) ||
    (row.role === "member" && (
      row.inviter_user_id === actor.user.id ||
      actor.managedGroupIds.includes(String(row.group_id)) ||
      (row.unit_id && actor.managedUnitIds.includes(String(row.unit_id)))
    ));
  if (!allowed) throw new PartnerError("not_found", "Resource not found.", 404);
  return row;
}

export async function revokeInvitation(actor: PartnerActor, invitationIdValue: unknown) {
  const invitationId = requiredId(invitationIdValue, "invitation");
  const row = await invitationForManagement(actor, invitationId);
  if (row.accepted_at || row.revoked_at) throw new PartnerError("invite_not_pending", "Invitation is no longer pending.", 409);
  await getPartnerDb().transaction(async (tx) => {
    const revokedAt = now();
    const revoked = await tx.run(
      `UPDATE partner_invitations SET revoked_at = ?, revoked_by_user_id = ?
        WHERE id = ? AND accepted_at IS NULL AND revoked_at IS NULL`,
      [revokedAt, actor.user.id, invitationId],
    );
    if (revoked.changes !== 1) {
      throw new PartnerError("invite_not_pending", "Invitation is no longer pending.", 409);
    }
    await tx.run(
      `UPDATE partner_restricted_enrollment_sessions SET consumed_at = ?
        WHERE invitation_id = ? AND consumed_at IS NULL`,
      [revokedAt, invitationId],
    );
    await audit(tx, actor.user.id, String(row.age_group_id), "invitation.revoke", "invitation", invitationId);
  });
  return { id: invitationId, status: "revoked" };
}

export async function resendInvitation(
  actor: PartnerActor,
  invitationIdValue: unknown,
  input: Row = {},
) {
  const invitationId = requiredId(invitationIdValue, "invitation");
  const row = await invitationForManagement(actor, invitationId);
  if (row.accepted_at || row.revoked_at) throw new PartnerError("invite_not_pending", "Invitation is no longer pending.", 409);
  const recipientTitle = cleanMemberTitle(input.recipientTitle ?? row.recipient_title);
  return getPartnerDb().transaction(async (tx) => {
    const revokedAt = now();
    const revoked = await tx.run(
      `UPDATE partner_invitations SET revoked_at = ?, revoked_by_user_id = ?
        WHERE id = ? AND accepted_at IS NULL AND revoked_at IS NULL`,
      [revokedAt, actor.user.id, invitationId],
    );
    if (revoked.changes !== 1) {
      throw new PartnerError("invite_not_pending", "Invitation is no longer pending.", 409);
    }
    await tx.run(
      `UPDATE partner_restricted_enrollment_sessions SET consumed_at = ?
        WHERE invitation_id = ? AND consumed_at IS NULL`,
      [revokedAt, invitationId],
    );
    const result = await createInvitationRecord(
      tx,
      actor,
      {
        role: row.role as PartnerRole,
        ageGroupId: String(row.age_group_id),
        groupId: String(row.group_id),
        unitId: row.unit_id ? String(row.unit_id) : null,
      },
      row.recipient_label ? String(row.recipient_label) : null,
      recipientTitle,
      DEFAULT_INVITE_HOURS,
      {
        primary: row.replacement_appointment_id ? String(row.replacement_appointment_id) : null,
        group: row.group_replacement_appointment_id
          ? String(row.group_replacement_appointment_id)
          : null,
        unit: row.unit_replacement_appointment_id
          ? String(row.unit_replacement_appointment_id)
          : null,
      },
      {
        appAdmin: truthy(row.grant_app_admin),
        groupLeader: truthy(row.grant_group_leader) || row.role === "group_leader",
        unitLeader: truthy(row.grant_unit_leader) || row.role === "unit_leader",
      },
      { email: null, phone: null },
    );
    await audit(tx, actor.user.id, String(row.age_group_id), "invitation.resend", "invitation", invitationId, null, {
      replacementInvitationId: result.invitation.id,
    });
    return result;
  });
}
