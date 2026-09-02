import "server-only";

import {
  databaseNow,
  insertAudit,
  requireIdempotencyKey,
  requiredReason,
  runAdminMutation,
} from "./admin-accounts";
import {
  ADMIN_INVITATION_ROLES,
  ADMIN_INVITATION_ID_PATTERN,
  decodeAdminInvitationCursor,
  encodeAdminInvitationCursor,
  parseAdminInvitationStatusFilter,
  parseDirectoryLimit,
  parseExpectedRevision,
  type AdminInvitationDeliveryState,
  type AdminInvitationDirectoryResult,
  type AdminInvitationDto,
  type AdminInvitationMutationResult,
  type AdminInvitationRole,
  type AdminInvitationStatus,
} from "./admin-account-contracts";
import { ADMIN_ACCOUNT_ID_PATTERN } from "./admin-account-contracts";
import {
  acquireCanonicalAuthorityLocks,
  leadershipScopeKeysFromInvitation,
  revalidateCurrentSession,
  type PassedTransactionContext,
} from "./account-authority";
import { getPartnerDb, type PartnerSql } from "./db";
import {
  decryptInvitationContacts,
  deliverInvitation,
  maskEmail,
  maskPhone,
  normalizeInvitationContacts,
  type InvitationContacts,
} from "./invitation-delivery";
import {
  createInvitationRecord,
  DEFAULT_INVITE_HOURS,
  invitationPlacementFromInput,
} from "./service";
import { cleanMemberTitle } from "./titles";
import { PartnerError, type PartnerActor } from "./types";

type Row = Record<string, unknown>;

const INVITATION_COLUMNS = `i.id, i.role, i.inviter_user_id, i.age_group_id, i.group_id, i.unit_id,
       i.expires_at, i.created_at, i.accepted_at, i.accepted_by_user_id, i.revoked_at,
       i.intended_recipient_hash, i.recipient_label, i.recipient_title,
       i.grant_app_admin, i.grant_group_leader, i.grant_unit_leader,
       i.masked_email, i.masked_phone, i.delivery_status, i.delivery_error_code,
       i.delivery_attempted_at, i.delivered_at,
       ag.name AS age_group_name, g.name AS group_name, u.name AS unit_name`;

const INVITATION_FROM = `FROM partner_invitations i
       LEFT JOIN partner_age_groups ag ON ag.id = i.age_group_id
       LEFT JOIN partner_groups g ON g.id = i.group_id
       LEFT JOIN partner_units u ON u.id = i.unit_id`;

function invalid(message: string, status = 400): never {
  throw new PartnerError("invalid_request", message, status);
}

function requirePostgres(db: PartnerSql): void {
  if (db.dialect !== "postgres") {
    throw new PartnerError(
      "admin_invitations_unavailable",
      "Administrator invitation management requires the PostgreSQL foundation.",
      503,
    );
  }
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function truthy(value: unknown): boolean {
  return value === true || value === 1 || value === "1" || value === "true";
}

function timestampOrNull(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (value instanceof Date) return value.toISOString();
  const parsed = new Date(String(value));
  return Number.isNaN(parsed.getTime()) ? String(value) : parsed.toISOString();
}

function invitationId(value: unknown): string {
  if (typeof value !== "string" || !ADMIN_INVITATION_ID_PATTERN.test(value)) {
    throw new PartnerError("not_found", "The invitation was not found.", 404);
  }
  return value;
}

function optionalAccountId(value: unknown): string | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string" || !ADMIN_ACCOUNT_ID_PATTERN.test(value)) {
    invalid("The account filter is invalid.");
  }
  return value;
}

function deliveryState(value: unknown): AdminInvitationDeliveryState {
  const candidate = text(value);
  switch (candidate) {
    case "pending":
    case "sent":
    case "partially_sent":
    case "unavailable":
    case "failed":
    case "purged":
      return candidate;
    default:
      return "not_requested";
  }
}

function invitationRole(value: unknown): AdminInvitationRole {
  const role = ADMIN_INVITATION_ROLES.find((entry) => entry === value);
  if (!role) invalid("The invitation role is invalid.");
  return role;
}

function invitationStatus(row: Row, current: string): AdminInvitationStatus {
  if (row.accepted_at) return "accepted";
  if (row.revoked_at) return "revoked";
  if (row.accepted_by_user_id) return "setting_up";
  return timestampOrNull(row.expires_at)! <= current ? "expired" : "pending";
}

function scope(id: unknown, name: unknown): { id: string; name: string | null } {
  return { id: text(id), name: name === null || name === undefined ? null : text(name) };
}

function mapInvitation(row: Row, current: string): AdminInvitationDto {
  const status = invitationStatus(row, current);
  return {
    id: text(row.id),
    status,
    role: invitationRole(row.role),
    placement: {
      ageGroup: scope(row.age_group_id, row.age_group_name),
      group: scope(row.group_id, row.group_name),
      unit: row.unit_id ? scope(row.unit_id, row.unit_name) : null,
    },
    grants: {
      appAdmin: truthy(row.grant_app_admin),
      groupLeader: truthy(row.grant_group_leader),
      unitLeader: truthy(row.grant_unit_leader),
    },
    recipientLabel: row.recipient_label ? text(row.recipient_label) : null,
    recipientTitle: cleanMemberTitle(row.recipient_title, false),
    recipientVerificationRequired: Boolean(row.intended_recipient_hash),
    maskedEmail: row.masked_email ? text(row.masked_email) : null,
    maskedPhone: row.masked_phone ? text(row.masked_phone) : null,
    delivery: {
      status: deliveryState(row.delivery_status),
      errorCode: row.delivery_error_code ? text(row.delivery_error_code) : null,
      attemptedAt: timestampOrNull(row.delivery_attempted_at),
      deliveredAt: timestampOrNull(row.delivered_at),
    },
    inviterAccountId: text(row.inviter_user_id),
    claimedByAccountId: row.accepted_by_user_id ? text(row.accepted_by_user_id) : null,
    createdAt: timestampOrNull(row.created_at) ?? "",
    expiresAt: timestampOrNull(row.expires_at) ?? "",
    acceptedAt: timestampOrNull(row.accepted_at),
    revokedAt: timestampOrNull(row.revoked_at),
    allowedActions: {
      replace: status === "pending" || status === "expired",
      cancel: status === "pending" || status === "setting_up",
    },
  };
}

function statusClause(status: AdminInvitationStatus | "all"): { clause: string; params: unknown[] } | null {
  switch (status) {
    case "all":
      return null;
    case "accepted":
      return { clause: "i.accepted_at IS NOT NULL", params: [] };
    case "revoked":
      return { clause: "i.accepted_at IS NULL AND i.revoked_at IS NOT NULL", params: [] };
    case "setting_up":
      return {
        clause: "i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.accepted_by_user_id IS NOT NULL",
        params: [],
      };
    case "expired":
      return {
        clause: `i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.accepted_by_user_id IS NULL
                 AND i.expires_at <= ?`,
        params: ["current"],
      };
    default:
      return {
        clause: `i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.accepted_by_user_id IS NULL
                 AND i.expires_at > ?`,
        params: ["current"],
      };
  }
}

export async function getAdminInvitation(idValue: unknown): Promise<AdminInvitationDto> {
  const id = invitationId(idValue);
  const db = getPartnerDb();
  requirePostgres(db);
  const current = await databaseNow(db);
  const row = await db.get<Row>(
    `SELECT ${INVITATION_COLUMNS} ${INVITATION_FROM} WHERE i.id = ?`,
    [id],
  );
  if (!row) throw new PartnerError("not_found", "The invitation was not found.", 404);
  return mapInvitation(row, current);
}

/**
 * Keyset directory over the invitation ledger. The data model records an
 * inviting account and, once claimed, a claiming account; there is no separate
 * invited-account column, so `accountId` matches either of those two roles.
 */
export async function listAdminInvitations(input: {
  status?: unknown;
  accountId?: unknown;
  cursor?: unknown;
  limit?: unknown;
} = {}): Promise<AdminInvitationDirectoryResult> {
  const db = getPartnerDb();
  requirePostgres(db);
  let status: AdminInvitationStatus | "all";
  let limit: number;
  try {
    status = parseAdminInvitationStatusFilter(input.status);
  } catch {
    return invalid("The invitation status filter is invalid.");
  }
  try {
    limit = parseDirectoryLimit(input.limit);
  } catch {
    return invalid("The invitation page size must be between 1 and 50.");
  }
  const cursor = input.cursor === undefined || input.cursor === null || input.cursor === ""
    ? null
    : decodeAdminInvitationCursor(input.cursor);
  if (input.cursor !== undefined && input.cursor !== null && input.cursor !== "" && !cursor) {
    invalid("The invitation cursor is invalid.");
  }
  const accountId = optionalAccountId(input.accountId);
  const current = await databaseNow(db);
  const where: string[] = [];
  const params: unknown[] = [];
  const filter = statusClause(status);
  if (filter) {
    where.push(`(${filter.clause})`);
    for (const value of filter.params) params.push(value === "current" ? current : value);
  }
  if (accountId) {
    where.push("(i.inviter_user_id = ? OR i.accepted_by_user_id = ?)");
    params.push(accountId, accountId);
  }
  if (cursor) {
    where.push("(i.created_at < ? OR (i.created_at = ? AND i.id < ?))");
    params.push(cursor.createdAt, cursor.createdAt, cursor.id);
  }
  const rows = await db.all<Row>(
    `SELECT ${INVITATION_COLUMNS} ${INVITATION_FROM}
      ${where.length > 0 ? `WHERE ${where.join(" AND ")}` : ""}
      ORDER BY i.created_at DESC, i.id DESC
      LIMIT ?`,
    [...params, limit + 1],
  );
  const hasNext = rows.length > limit;
  const page = hasNext ? rows.slice(0, limit) : rows;
  const last = page.at(-1);
  return {
    invitations: page.map((row) => mapInvitation(row, current)),
    nextCursor: hasNext && last
      ? encodeAdminInvitationCursor(text(last.created_at), text(last.id))
      : null,
    limit,
  };
}

/**
 * Delivery seam. Invitation delivery is deliberately excluded from the frozen
 * Partner outbox event union: it stays on the existing invitation delivery
 * ledger, and nothing here enqueues an authentication outbox event.
 */
export interface AdminInvitationDeliveryBoundary {
  deliver(input: Readonly<{
    invitationId: string;
    contacts: InvitationContacts;
    acceptPath: string;
  }>): Promise<{ status: string; errorCode: string | null }>;
}

const defaultDeliveryBoundary: AdminInvitationDeliveryBoundary = {
  deliver: ({ contacts, acceptPath }) => deliverInvitation(contacts, acceptPath),
};

let deliveryBoundary: AdminInvitationDeliveryBoundary = defaultDeliveryBoundary;

export function setAdminInvitationDeliveryBoundaryForTests(
  boundary: AdminInvitationDeliveryBoundary | null,
): void {
  deliveryBoundary = boundary ?? defaultDeliveryBoundary;
}

type PendingDelivery = {
  invitationId: string;
  contacts: InvitationContacts;
  acceptPath: string;
};

/**
 * Post-commit only. The ledger row and its `pending` delivery state are
 * written inside the business transaction; the provider is contacted, and the
 * ledger outcome recorded, only after that transaction has committed.
 */
async function dispatchDelivery(pending: PendingDelivery): Promise<void> {
  if (!pending.contacts.email && !pending.contacts.phone) return;
  const db = getPartnerDb();
  const delivery = await deliveryBoundary.deliver(pending);
  const attemptedAt = new Date().toISOString();
  const delivered = delivery.status === "sent" || delivery.status === "partially_sent";
  try {
    await db.run(
      `UPDATE partner_invitations
          SET delivery_status = ?, delivery_error_code = ?,
              delivery_attempted_at = ?, delivered_at = ?
        WHERE id = ? AND delivery_status <> 'purged'`,
      [
        delivery.status,
        delivery.errorCode,
        attemptedAt,
        delivered ? attemptedAt : null,
        pending.invitationId,
      ],
    );
  } catch {
    // The invitation already committed. A ledger status write failure must not
    // turn a completed mutation into a retry that would deliver twice.
    console.warn("partner_admin_invitation_delivery_status_write_failed", {
      invitationId: pending.invitationId,
      deliveryStatus: delivery.status,
    });
  }
}

/**
 * Canonical lock order for every invitation write: the sorted per-user
 * authority advisories, then the sorted organization and leadership scope
 * advisories, then the named invitation rows, then the profile rows and their
 * dependents. `createInvitationRecord` re-requests the same organization and
 * leadership advisories later in the transaction, which is a no-op because
 * this sequence already holds them, so no lock is ever taken out of order.
 */
function organizationAdvisoryKeysFor(placement: {
  ageGroupId: unknown;
  groupId?: unknown;
  unitId?: unknown;
}): string[] {
  const keys = new Set<string>();
  if (placement.ageGroupId) keys.add(`partner-organization:age-group:${text(placement.ageGroupId)}`);
  if (placement.groupId) keys.add(`partner-organization:group:${text(placement.groupId)}`);
  if (placement.unitId) keys.add(`partner-organization:unit:${text(placement.unitId)}`);
  return [...keys].sort();
}

async function acquireInvitationAuthorityLocks(
  tx: PassedTransactionContext,
  actor: PartnerActor,
  options: Readonly<{
    userIds?: readonly (string | null)[];
    invitationIds?: readonly string[];
    organizationAdvisoryKeys: readonly string[];
    leadershipScopeKeys: readonly string[];
  }>,
): Promise<void> {
  await acquireCanonicalAuthorityLocks(tx, {
    userIds: [
      actor.user.id,
      ...(options.userIds ?? []).filter((value): value is string => Boolean(value)),
    ],
    organizationAdvisoryKeys: options.organizationAdvisoryKeys,
    leadershipScopeKeys: options.leadershipScopeKeys,
    partnerInvitationIds: options.invitationIds ?? [],
  });
  await revalidateCurrentSession(tx, {
    sessionId: actor.sessionId,
    actorUserId: actor.user.id,
    requireAppAdmin: true,
  });
}

/**
 * Discovery read for the lock plan. This takes no row lock, so it runs before
 * the canonical sequence; role, group, and unit never change on an invitation
 * row, and every decision is re-made from the `FOR UPDATE` read afterwards.
 */
async function invitationLockPlan(
  tx: PassedTransactionContext,
  id: string,
): Promise<Row> {
  const row = await tx.get<Row>(
    `SELECT id, role, age_group_id, group_id, unit_id, accepted_by_user_id,
            grant_group_leader, grant_unit_leader
       FROM partner_invitations WHERE id = ?`,
    [id],
  );
  if (!row) throw new PartnerError("not_found", "The invitation was not found.", 404);
  return row;
}

async function lockedInvitation(
  tx: PassedTransactionContext,
  id: string,
): Promise<Row> {
  const row = await tx.get<Row>(
    "SELECT * FROM partner_invitations WHERE id = ? FOR UPDATE",
    [id],
  );
  if (!row) throw new PartnerError("not_found", "The invitation was not found.", 404);
  return row;
}

async function readInvitation(tx: PassedTransactionContext, id: string): Promise<AdminInvitationDto> {
  const row = await tx.get<Row>(
    `SELECT ${INVITATION_COLUMNS} ${INVITATION_FROM} WHERE i.id = ?`,
    [id],
  );
  if (!row) throw new PartnerError("not_found", "The invitation was not found.", 404);
  return mapInvitation(row, await databaseNow(tx));
}

function requiredExpectedStatus(value: unknown): AdminInvitationStatus {
  try {
    const status = parseAdminInvitationStatusFilter(value);
    if (status === "all") throw new Error("invalid_status");
    return status;
  } catch {
    throw new PartnerError(
      "invalid_expected_status",
      "The expected invitation status is required for this change.",
      400,
    );
  }
}

/**
 * Lifecycle intersection. An account that is suspended, under deletion review,
 * deactivated, or deleted may not be invited or re-invited. There is no column
 * linking an invitation to a target account, so the administrator names the
 * account explicitly and it is validated and audited here.
 */
async function assertInvitableAccount(
  tx: PassedTransactionContext,
  targetAccountId: string,
  expectedAccountRevision: number,
): Promise<void> {
  const account = await tx.get<Row>(
    `SELECT id, active, lifecycle_state, account_revision
       FROM partner_profiles WHERE id = ? AND deleted_at IS NULL FOR UPDATE`,
    [targetAccountId],
  );
  if (!account) throw new PartnerError("not_found", "The account was not found.", 404);
  if (Number(account.account_revision ?? 1) !== expectedAccountRevision) {
    throw new PartnerError("stale_account", "The account changed. Refresh before trying again.", 409);
  }
  if (account.lifecycle_state !== "operational" || !truthy(account.active)) {
    throw new PartnerError(
      "account_not_operational",
      "Only an operational account can be invited or re-invited.",
      409,
    );
  }
}

async function assertClaimingAccountOperational(tx: PassedTransactionContext, row: Row): Promise<void> {
  if (!row.accepted_by_user_id) return;
  const account = await tx.get<Row>(
    "SELECT active, lifecycle_state FROM partner_profiles WHERE id = ? AND deleted_at IS NULL",
    [text(row.accepted_by_user_id)],
  );
  if (!account || account.lifecycle_state !== "operational" || !truthy(account.active)) {
    throw new PartnerError(
      "account_not_operational",
      "Only an operational account can be invited or re-invited.",
      409,
    );
  }
}

function invitationGrants(input: Record<string, unknown>, role: AdminInvitationRole) {
  return {
    appAdmin: input.grantAppAdmin === true,
    groupLeader: input.grantGroupLeader === true || role === "group_leader",
    unitLeader: input.grantUnitLeader === true || role === "unit_leader",
  };
}

function expiryHours(value: unknown): number {
  if (value === undefined || value === null || value === "") return DEFAULT_INVITE_HOURS;
  const hours = typeof value === "number" ? value : Number(value);
  if (!Number.isSafeInteger(hours) || hours < 1 || hours > DEFAULT_INVITE_HOURS) {
    invalid("Invitation expiry must be between 1 and 72 hours.");
  }
  return hours;
}

function replacementsFrom(input: Record<string, unknown>) {
  const identifier = (value: unknown, label: string): string | null => {
    if (value === undefined || value === null || value === "") return null;
    if (typeof value !== "string" || !ADMIN_ACCOUNT_ID_PATTERN.test(value)) {
      invalid(`The ${label} appointment is invalid.`);
    }
    return value;
  };
  return {
    primary: identifier(input.replacementForAppointmentId, "replacement"),
    group: identifier(input.groupReplacementForAppointmentId, "group replacement"),
    unit: identifier(input.unitReplacementForAppointmentId, "unit replacement"),
  };
}

export async function createAdminInvitation(
  actor: PartnerActor,
  input: Record<string, unknown>,
  idempotencyValue: unknown,
): Promise<AdminInvitationMutationResult> {
  const key = requireIdempotencyKey(idempotencyValue);
  const reason = requiredReason(input.reason);
  const placement = invitationPlacementFromInput(input);
  const role = invitationRole(placement.role);
  const grants = invitationGrants(input, role);
  if (grants.unitLeader && !placement.unitId) {
    invalid("A unit leader invitation needs a unit.");
  }
  const contacts = normalizeInvitationContacts({ email: input.email, phone: input.phone });
  const recipientTitle = cleanMemberTitle(input.recipientTitle);
  const recipientLabel = typeof input.recipientLabel === "string" && input.recipientLabel.trim()
    ? input.recipientLabel
    : null;
  const hours = expiryHours(input.expiresInHours);
  const replacements = replacementsFrom(input);
  const targetAccountId = optionalAccountId(input.targetAccountId);
  let expectedAccountRevision = 0;
  if (targetAccountId) {
    try {
      expectedAccountRevision = parseExpectedRevision(input.expectedAccountRevision);
    } catch {
      throw new PartnerError(
        "invalid_revision",
        "A positive expected account revision is required when an account is named.",
        400,
      );
    }
  }
  let pending: PendingDelivery | null = null;
  const result = await runAdminMutation(
    actor,
    "POST:/api/partner/admin/invitations",
    key,
    {
      role,
      ageGroupId: placement.ageGroupId,
      groupId: placement.groupId,
      unitId: placement.unitId,
      grants,
      recipientLabel,
      recipientTitle,
      hours,
      replacements,
      targetAccountId,
      expectedAccountRevision,
      maskedEmail: maskEmail(contacts.email),
      maskedPhone: maskPhone(contacts.phone),
      reason,
    },
    async (tx) => {
      await acquireInvitationAuthorityLocks(tx, actor, {
        userIds: [targetAccountId],
        organizationAdvisoryKeys: organizationAdvisoryKeysFor(placement),
        leadershipScopeKeys: leadershipScopeKeysFromInvitation({
          role,
          group_id: placement.groupId,
          unit_id: placement.unitId,
          grant_group_leader: grants.groupLeader,
          grant_unit_leader: grants.unitLeader,
        }),
      });
      if (targetAccountId) await assertInvitableAccount(tx, targetAccountId, expectedAccountRevision);
      const created = await createInvitationRecord(
        tx,
        actor,
        placement,
        recipientLabel,
        recipientTitle,
        hours,
        replacements,
        grants,
        contacts,
      );
      await insertAudit(
        tx,
        actor.user.id,
        "admin.invitation.created",
        "invitation",
        created.invitation.id,
        { reason, targetAccountId, expectedAccountRevision: expectedAccountRevision || null },
        {
          reason,
          role,
          groupId: placement.groupId,
          unitId: placement.unitId,
          deliveryRequested: Boolean(contacts.email || contacts.phone),
        },
        text(placement.ageGroupId),
      );
      pending = {
        invitationId: created.invitation.id,
        contacts,
        acceptPath: created.acceptPath,
      };
      return { body: await readInvitation(tx, created.invitation.id), status: 201 };
    },
  );
  if (pending && !result.replay) await dispatchDelivery(pending);
  return result;
}

export async function replaceAdminInvitation(
  actor: PartnerActor,
  idValue: unknown,
  input: Record<string, unknown>,
  idempotencyValue: unknown,
): Promise<AdminInvitationMutationResult> {
  const id = invitationId(idValue);
  const key = requireIdempotencyKey(idempotencyValue);
  const reason = requiredReason(input.reason);
  const expectedStatus = requiredExpectedStatus(input.expectedStatus);
  const overrideContacts = input.email !== undefined || input.phone !== undefined
    ? normalizeInvitationContacts({ email: input.email, phone: input.phone })
    : null;
  let pending: PendingDelivery | null = null;
  const result = await runAdminMutation(
    actor,
    "POST:/api/partner/admin/invitations/[invitationId]/replace",
    key,
    {
      invitationId: id,
      expectedStatus,
      reason,
      maskedEmail: overrideContacts ? maskEmail(overrideContacts.email) : null,
      maskedPhone: overrideContacts ? maskPhone(overrideContacts.phone) : null,
    },
    async (tx) => {
      const plan = await invitationLockPlan(tx, id);
      await acquireInvitationAuthorityLocks(tx, actor, {
        userIds: [plan.accepted_by_user_id ? text(plan.accepted_by_user_id) : null],
        invitationIds: [id],
        organizationAdvisoryKeys: organizationAdvisoryKeysFor({
          ageGroupId: plan.age_group_id,
          groupId: plan.group_id,
          unitId: plan.unit_id,
        }),
        leadershipScopeKeys: leadershipScopeKeysFromInvitation(plan),
      });
      const row = await lockedInvitation(tx, id);
      const current = await databaseNow(tx);
      const status = invitationStatus(row, current);
      if (status !== expectedStatus) {
        throw new PartnerError(
          "stale_invitation",
          "The invitation changed. Refresh before trying again.",
          409,
        );
      }
      if (status !== "pending" && status !== "expired") {
        throw new PartnerError("invitation_not_replaceable", "The invitation can no longer be replaced.", 409);
      }
      await assertClaimingAccountOperational(tx, row);
      const revoked = await tx.run(
        `UPDATE partner_invitations SET revoked_at = ?, revoked_by_user_id = ?
          WHERE id = ? AND accepted_at IS NULL AND revoked_at IS NULL`,
        [current, actor.user.id, id],
      );
      if (revoked.changes !== 1) {
        throw new PartnerError(
          "stale_invitation",
          "The invitation changed. Refresh before trying again.",
          409,
        );
      }
      await tx.run(
        `UPDATE partner_restricted_enrollment_sessions SET consumed_at = ?
          WHERE invitation_id = ? AND consumed_at IS NULL`,
        [current, id],
      );
      const contacts = overrideContacts ?? storedContacts(row, id);
      const created = await createInvitationRecord(
        tx,
        actor,
        {
          role: text(row.role) as AdminInvitationRole,
          ageGroupId: text(row.age_group_id),
          groupId: text(row.group_id),
          unitId: row.unit_id ? text(row.unit_id) : null,
        },
        row.recipient_label ? text(row.recipient_label) : null,
        cleanMemberTitle(input.recipientTitle ?? row.recipient_title),
        DEFAULT_INVITE_HOURS,
        {
          primary: row.replacement_appointment_id ? text(row.replacement_appointment_id) : null,
          group: row.group_replacement_appointment_id
            ? text(row.group_replacement_appointment_id)
            : null,
          unit: row.unit_replacement_appointment_id
            ? text(row.unit_replacement_appointment_id)
            : null,
        },
        {
          appAdmin: truthy(row.grant_app_admin),
          groupLeader: truthy(row.grant_group_leader) || row.role === "group_leader",
          unitLeader: truthy(row.grant_unit_leader) || row.role === "unit_leader",
        },
        contacts,
      );
      await insertAudit(
        tx,
        actor.user.id,
        "admin.invitation.replaced",
        "invitation",
        id,
        { reason, expectedStatus },
        {
          reason,
          replacementInvitationId: created.invitation.id,
          deliveryRequested: Boolean(contacts.email || contacts.phone),
        },
        text(row.age_group_id),
      );
      pending = {
        invitationId: created.invitation.id,
        contacts,
        acceptPath: created.acceptPath,
      };
      return {
        body: {
          supersededInvitationId: id,
          invitation: await readInvitation(tx, created.invitation.id),
        },
        status: 201,
      };
    },
  );
  if (pending && !result.replay) await dispatchDelivery(pending);
  return result;
}

function storedContacts(row: Row, id: string): InvitationContacts {
  if (!row.contact_ciphertext || !row.contact_iv || !row.contact_tag || !row.contact_key_version) {
    return { email: null, phone: null };
  }
  try {
    return decryptInvitationContacts(
      {
        ciphertext: Buffer.from(row.contact_ciphertext as Uint8Array),
        iv: Buffer.from(row.contact_iv as Uint8Array),
        tag: Buffer.from(row.contact_tag as Uint8Array),
        keyVersion: Number(row.contact_key_version),
      },
      id,
    );
  } catch {
    // A missing or rotated key must not block the replacement. The new
    // invitation is issued without delivery and the administrator shares the
    // link through the existing accept flow.
    return { email: null, phone: null };
  }
}

export async function cancelAdminInvitation(
  actor: PartnerActor,
  idValue: unknown,
  input: Record<string, unknown>,
  idempotencyValue: unknown,
): Promise<AdminInvitationMutationResult> {
  const id = invitationId(idValue);
  const key = requireIdempotencyKey(idempotencyValue);
  const reason = requiredReason(input.reason);
  const expectedStatus = requiredExpectedStatus(input.expectedStatus);
  return runAdminMutation(
    actor,
    "POST:/api/partner/admin/invitations/[invitationId]/cancel",
    key,
    { invitationId: id, expectedStatus, reason },
    async (tx) => {
      const plan = await invitationLockPlan(tx, id);
      await acquireInvitationAuthorityLocks(tx, actor, {
        userIds: [plan.accepted_by_user_id ? text(plan.accepted_by_user_id) : null],
        invitationIds: [id],
        organizationAdvisoryKeys: organizationAdvisoryKeysFor({
          ageGroupId: plan.age_group_id,
          groupId: plan.group_id,
          unitId: plan.unit_id,
        }),
        leadershipScopeKeys: leadershipScopeKeysFromInvitation(plan),
      });
      const row = await lockedInvitation(tx, id);
      const current = await databaseNow(tx);
      const status = invitationStatus(row, current);
      if (status !== expectedStatus) {
        throw new PartnerError(
          "stale_invitation",
          "The invitation changed. Refresh before trying again.",
          409,
        );
      }
      if (status !== "pending" && status !== "setting_up") {
        throw new PartnerError("invitation_not_pending", "The invitation is no longer pending.", 409);
      }
      const revoked = await tx.run(
        `UPDATE partner_invitations
            SET revoked_at = ?, revoked_by_user_id = ?,
                contact_ciphertext = NULL, contact_iv = NULL, contact_tag = NULL,
                contact_key_version = NULL, masked_email = NULL, masked_phone = NULL,
                contacts_purge_after = NULL, delivery_status = 'purged',
                delivery_error_code = NULL
          WHERE id = ? AND accepted_at IS NULL AND revoked_at IS NULL`,
        [current, actor.user.id, id],
      );
      if (revoked.changes !== 1) {
        throw new PartnerError(
          "stale_invitation",
          "The invitation changed. Refresh before trying again.",
          409,
        );
      }
      await tx.run(
        `UPDATE partner_restricted_enrollment_sessions SET consumed_at = ?
          WHERE invitation_id = ? AND consumed_at IS NULL`,
        [current, id],
      );
      await insertAudit(
        tx,
        actor.user.id,
        "admin.invitation.cancelled",
        "invitation",
        id,
        { reason, expectedStatus },
        { reason, contactMaterialPurged: true },
        text(row.age_group_id),
      );
      return { body: await readInvitation(tx, id), status: 200 };
    },
  );
}
