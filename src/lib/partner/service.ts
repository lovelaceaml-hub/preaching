import { createHash } from "node:crypto";
import { addDays, isPreachingDay, isValidDate } from "@/lib/dates";
import { SLOT_KEYS } from "@/lib/constants";
import { hashSecret, newId, newOpaqueToken, recipientHash } from "./crypto";
import { getPartnerDb, type PartnerSql, type SqlRunResult } from "./db";
import { AUTH_POLICY, sessionLifetimeFor } from "./auth-policy";
import {
  canPublishAgeGroup,
  canRecordAvailability,
  canScheduleAgeGroup,
  derivePartnerCapabilities,
  scopeAllows,
  type AuthorizationSnapshot,
} from "./capabilities";
import { PARTNER_SOLVER_VERSION, solvePartnerSchedule } from "./solver";
import { cleanMemberTitle, normalizeLoginName } from "./titles";
import { validateUsername } from "./usernames";
import { compactMemberNames } from "./display-names";
import {
  isCompanionPilotAgeGroup,
  requireCompanionPilotAgeGroup,
} from "./companion-access";
import {
  COMPANION_SLOT_KEYS,
  COMPANION_WEEKDAYS,
  isCompanionScheduleDate,
  isCompanionSlot,
  isCompanionTimeRange,
} from "./schedule-policy";
import {
  deliverInvitation,
  encryptInvitationContacts,
  maskEmail,
  maskPhone,
  normalizeInvitationContacts,
  type InvitationContacts,
} from "./invitation-delivery";
import {
  AVAILABILITY_STATUSES,
  CONFIRMATION_STATUSES,
  PARTNER_ROLES,
  PartnerError,
  UNVERIFIED_MODULE_GRANT_ERROR,
  type AssignmentInput,
  type AvailabilityStatus,
  type ConfirmationStatus,
  type InvitationPlacement,
  type PartnerActor,
  type PartnerMembership,
  type PartnerProfile,
  type PartnerRole,
} from "./types";
import { PRIVATE_PILOT_SESSION_ID } from "./private-pilot";
import {
  advanceAuthorityRevisionAtomically,
  acquireCanonicalAuthorityLocks,
  assertLastAdminQuorum,
  assertHeldLeadershipScopeLocks,
  asPassedTransactionContext,
  ensureCanonicalAuthorityLocks,
  hasCanonicalAuthorityLocks,
  leadershipScopeKeysFromInvitation,
  revalidateCurrentSession,
  transitionProfileAtomically,
  type PassedTransactionContext,
  withPassedTransactionContext,
} from "./account-authority";
import {
  canActivateModuleCatalogEntry,
  DEFAULT_MODULE_CATALOG,
  deriveModuleAccessDecisions,
  APPROVED_MODULE_ICON_KEYS,
  deriveModuleAccess,
  isModuleCatalogKey,
  MODULE_CATALOG_KEYS,
  type ModuleCatalogEntry,
} from "../module-access";

type Row = Record<string, unknown>;

function mapLastAdminError(error: unknown): PartnerError | null {
  if (error instanceof PartnerError && (error.code === "last_admin" || error.code === "last_admin_protected")) {
    return new PartnerError("last_admin", "Keep another active Administrator before changing this account.", 409);
  }
  if (error instanceof Error && /another (?:authenticating|active) administrator/i.test(error.message)) {
    return new PartnerError("last_admin", "Keep another active Administrator before changing this account.", 409);
  }
  return null;
}

type ModuleGrantView = {
  id: string;
  startedAt: string;
  grantReason: string | null;
};

type ModuleDenialView = {
  id: string;
  startedAt: string;
  denialReason: string | null;
};

function moduleDenialView(row: Row): ModuleDenialView {
  return {
    id: String(row.id),
    startedAt: String(row.started_at),
    denialReason: row.denial_reason ? String(row.denial_reason) : null,
  };
}

async function requireModuleGrantsTable(db: PartnerSql): Promise<void> {
  const relation = db.dialect === "postgres"
    ? await db.get<Row>("SELECT to_regclass('public.partner_module_grants') AS relation_name")
    : await db.get<Row>(
      "SELECT name AS relation_name FROM sqlite_master WHERE type = 'table' AND name = 'partner_module_grants'",
    );
  if (!relation?.relation_name) {
    throw new PartnerError(
      "module_grants_unavailable",
      "Member access controls are not available on this deployment yet.",
      503,
    );
  }
}

async function requireModuleCatalogTable(db: PartnerSql): Promise<void> {
  if (db.dialect !== "postgres") {
    throw new PartnerError(
      "module_catalog_unavailable",
      "Module catalog administration requires PostgreSQL.",
      503,
    );
  }
  const relation = await db.get<Row>(
    "SELECT to_regclass('public.partner_module_catalog') AS relation_name",
  );
  if (!relation?.relation_name) {
    throw new PartnerError(
      "module_catalog_unavailable",
      "Module catalog is not available on this deployment yet.",
      503,
    );
  }
}

async function requireModuleDenialsTable(db: PartnerSql): Promise<void> {
  if (db.dialect !== "postgres") {
    throw new PartnerError(
      "module_denials_unavailable",
      "Module denial administration requires PostgreSQL.",
      503,
    );
  }
  const relation = await db.get<Row>(
    "SELECT to_regclass('public.partner_module_denials') AS relation_name",
  );
  if (!relation?.relation_name) {
    throw new PartnerError(
      "module_denials_unavailable",
      "Module access controls are not available on this deployment yet.",
      503,
    );
  }
}

function moduleGrantView(row: Row): ModuleGrantView {
  return {
    id: String(row.id),
    startedAt: String(row.started_at),
    grantReason: row.grant_reason ? String(row.grant_reason) : null,
  };
}

export const DEFAULT_INVITE_HOURS = 72;

function now(): string {
  return new Date().toISOString();
}

async function databaseNow(db: PartnerSql): Promise<string> {
  const row = await db.get<Row>("SELECT CURRENT_TIMESTAMP AS current_timestamp");
  const value = row?.current_timestamp;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "string" && value) return value;
  throw new PartnerError("database_time_unavailable", "The database clock is unavailable.", 503);
}

function truthy(value: unknown): boolean {
  return Number(value) === 1 || value === true;
}

function cleanName(value: unknown): string {
  const name = typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
  if (name.length < 2 || name.length > 80) throw new PartnerError("invalid_name", "Name must be 2–80 characters.");
  return name;
}

function requiredId(value: unknown, label: string): string {
  if (typeof value !== "string" || !/^[a-z]+_[a-f0-9]{32}$/.test(value)) {
    throw new PartnerError("invalid_request", `Invalid ${label}.`);
  }
  return value;
}

async function organizationWrite(
  operation: () => Promise<{ changes: number }>,
  type: "age_group" | "group" | "unit",
  name: string,
) {
  try {
    return await operation();
  } catch (error) {
    const message = error instanceof Error ? error.message.toLowerCase() : "";
    if (message.includes("unique") || message.includes("duplicate")) {
      const label = type === "age_group" ? "Age group" : type === "group" ? "Group" : "Unit";
      throw new PartnerError(
        "duplicate_name",
        `${label} ${name} already exists.`,
        409,
      );
    }
    throw error;
  }
}

function mapProfile(row: Row): PartnerProfile {
  const lifecycleState = row.lifecycle_state === "operational" ||
    row.lifecycle_state === "suspended" ||
    row.lifecycle_state === "deletion_review" ||
    row.lifecycle_state === "deactivated"
    ? row.lifecycle_state
    : "operational";
  return {
    id: String(row.id),
    displayName: String(row.display_name),
    username: row.username ? String(row.username) : null,
    memberTitle: cleanMemberTitle(row.member_title, false),
    language: row.language === "es" ? "es" : "en",
    active: truthy(row.active),
    lifecycleState,
    lifecycleVersion: Number.isFinite(Number(row.lifecycle_version))
      ? Number(row.lifecycle_version)
      : 1,
    accountRevision: Number.isFinite(Number(row.account_revision))
      ? Number(row.account_revision)
      : 1,
    authGeneration: Number.isFinite(Number(row.auth_generation))
      ? Number(row.auth_generation)
      : 1,
    transferInProgress: truthy(row.transfer_in_progress),
    transferRevision: Number.isFinite(Number(row.transfer_revision))
      ? Number(row.transfer_revision)
      : 1,
  };
}

function mapMembership(row: Row): PartnerMembership {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    role: row.role as PartnerRole,
    ageGroupId: row.age_group_id ? String(row.age_group_id) : null,
    groupId: row.group_id ? String(row.group_id) : null,
    unitId: row.unit_id ? String(row.unit_id) : null,
    active: truthy(row.active),
  };
}

export async function actorDto(actor: PartnerActor) {
  const primaryAgeGroupId = actor.memberships.find(
    (membership) => membership.active && membership.ageGroupId,
  )?.ageGroupId;
  const companionEnabled = isCompanionPilotAgeGroup(primaryAgeGroupId);
  const compactDisplayName = primaryAgeGroupId
    ? await compactNameWithinAgeGroup(
      getPartnerDb(),
      actor.user.id,
      primaryAgeGroupId,
      actor.user.displayName,
    )
    : actor.user.displayName.trim().split(/\s+/)[0] || actor.user.displayName;
  return {
    user: {
      ...actor.user,
      compactDisplayName,
    },
    memberships: actor.memberships.map((membership) => ({
      id: membership.id,
      role: membership.role,
      ageGroupId: membership.ageGroupId,
      groupId: membership.groupId,
      unitId: membership.unitId,
    })),
    globalRoles: actor.capabilities.activeGlobalRoles.map((role) => ({
      id: role.id,
      role: role.role,
      supervisingOverseerAppointmentId: role.supervisingOverseerAppointmentId,
    })),
    scopes: {
      isAppAdmin: actor.isAppAdmin,
      modules: actor.modules,
      moduleDecisions: Object.fromEntries(
        Object.entries(actor.moduleDecisions ?? {})
          .filter(([key, decision]) => actor.isAppAdmin || key === "worship" || key === "rooms" || decision.granted)
          .map(([key, decision]) => [key, {
            key,
            granted: decision.granted,
            canActivate: decision.canActivate,
            status: decision.status,
          }]),
      ),
      ageGroupIds: actor.ageGroupIds,
      managedGroupIds: actor.managedGroupIds,
      managedUnitIds: actor.managedUnitIds,
      companionEnabled,
      companionAgeGroupId: companionEnabled ? primaryAgeGroupId : null,
      privatePilotAutoAdmin: actor.sessionId === PRIVATE_PILOT_SESSION_ID,
      canPublishAgeGroupIds: actor.capabilities.publish.all
        ? ["*"]
        : actor.capabilities.publish.ageGroupIds,
      canScheduleAgeGroupIds: actor.capabilities.scheduleDrafts.all
        ? ["*"]
        : actor.capabilities.scheduleDrafts.ageGroupIds,
    },
  };
}

function legacyAuthorizationSnapshot(
  userId: string,
  memberships: PartnerMembership[],
): AuthorizationSnapshot {
  const active = memberships.filter((membership) => membership.active);
  const placementMembership = active.find((membership) => membership.ageGroupId && membership.groupId);
  return {
    userId,
    rosterPlacements: placementMembership
      ? [{
        id: `legacy-${placementMembership.id}`,
        userId,
        ageGroupId: placementMembership.ageGroupId as string,
        groupId: placementMembership.groupId as string,
        unitId: placementMembership.unitId,
        startedAt: "1970-01-01T00:00:00.000Z",
        endedAt: null,
      }]
      : [],
    scopedRoles: active.flatMap((membership) =>
      membership.role === "group_leader" || membership.role === "unit_leader"
        ? [{
          id: `legacy-role-${membership.id}`,
          userId,
          role: membership.role,
          ageGroupId: membership.ageGroupId as string,
          groupId: membership.groupId as string,
          unitId: membership.unitId,
          startedAt: "1970-01-01T00:00:00.000Z",
          endedAt: null,
        }]
        : []),
    globalRoles: active.flatMap((membership) =>
      membership.role === "app_admin"
        ? [{
          id: `legacy-global-${membership.id}`,
          userId,
          role: "app_admin" as const,
          supervisingOverseerAppointmentId: null,
          supervisionActive: true,
          startedAt: "1970-01-01T00:00:00.000Z",
          endedAt: null,
        }]
        : []),
  };
}

async function canonicalAuthorizationSnapshot(
  db: PartnerSql,
  userId: string,
): Promise<AuthorizationSnapshot> {
  const rosterPlacements = await db.all<Row>(
    `SELECT id, user_id, age_group_id, group_id, unit_id, started_at, ended_at
       FROM partner_roster_placements WHERE user_id = ?`,
    [userId],
  );
  const scopedRoles = await db.all<Row>(
    `SELECT id, user_id, role, age_group_id, group_id, unit_id, started_at, ended_at
       FROM partner_scoped_role_appointments WHERE user_id = ?`,
    [userId],
  );
  const globalRoles = await db.all<Row>(
    `SELECT appointment.id, appointment.user_id, appointment.role,
            appointment.supervising_overseer_appointment_id,
            appointment.started_at, appointment.ended_at,
            CASE
              WHEN appointment.role <> 'assistant_overseer' THEN TRUE
              WHEN supervisor.id IS NOT NULL AND supervisor.ended_at IS NULL THEN TRUE
              ELSE FALSE
            END AS supervision_active
       FROM partner_global_role_appointments appointment
       LEFT JOIN partner_global_role_appointments supervisor
         ON supervisor.id = appointment.supervising_overseer_appointment_id
      WHERE appointment.user_id = ?`,
    [userId],
  );
  return {
    userId,
    rosterPlacements: rosterPlacements.map((row) => ({
      id: String(row.id),
      userId: String(row.user_id),
      ageGroupId: String(row.age_group_id),
      groupId: String(row.group_id),
      unitId: row.unit_id ? String(row.unit_id) : null,
      startedAt: new Date(String(row.started_at)).toISOString(),
      endedAt: row.ended_at ? new Date(String(row.ended_at)).toISOString() : null,
    })),
    scopedRoles: scopedRoles.map((row) => ({
      id: String(row.id),
      userId: String(row.user_id),
      role: row.role as "group_leader" | "unit_leader",
      ageGroupId: String(row.age_group_id),
      groupId: String(row.group_id),
      unitId: row.unit_id ? String(row.unit_id) : null,
      startedAt: new Date(String(row.started_at)).toISOString(),
      endedAt: row.ended_at ? new Date(String(row.ended_at)).toISOString() : null,
    })),
    globalRoles: globalRoles.map((row) => ({
      id: String(row.id),
      userId: String(row.user_id),
      role: row.role as "app_admin" | "overseer" | "assistant_overseer",
      supervisingOverseerAppointmentId: row.supervising_overseer_appointment_id
        ? String(row.supervising_overseer_appointment_id)
        : null,
      supervisionActive: truthy(row.supervision_active),
      startedAt: new Date(String(row.started_at)).toISOString(),
      endedAt: row.ended_at ? new Date(String(row.ended_at)).toISOString() : null,
    })),
  };
}

/**
 * Values a caller has already read for this same user in this same call.
 * `actorFromSessionToken` needs the snapshot and the worship roles to decide
 * the session lifetime before it can build the actor; without this hand-off
 * the actor build repeats all five of those queries on every server render.
 * Only reused on the postgres path — sqlite derives its snapshot from the
 * memberships row instead.
 */
type PrecomputedActorAuthorization = {
  snapshot?: AuthorizationSnapshot;
  worshipRoles?: Array<"coordinator" | "member">;
};

async function buildActor(
  db: PartnerSql,
  profile: Row,
  sessionId: string,
  precomputed: PrecomputedActorAuthorization = {},
): Promise<PartnerActor | null> {
  const userId = String(profile.id);
  const memberships = (
    await db.all<Row>("SELECT * FROM partner_memberships WHERE user_id = ? AND active = 1", [userId])
  ).map(mapMembership);
  const snapshot = db.dialect === "postgres"
    ? precomputed.snapshot ?? await canonicalAuthorizationSnapshot(db, userId)
    : legacyAuthorizationSnapshot(userId, memberships);
  const capabilities = derivePartnerCapabilities(snapshot, now());
  const hasWorshipMembership =
    db.dialect === "postgres"
      ? (precomputed.worshipRoles ?? await activeWorshipDepartmentRoles(db, userId)).length > 0
      : false;
  const moduleCatalog = await activeModuleCatalog(db);
  const activeGrantedModules = await activeModuleGrants(db, userId);
  const activeDeniedModules = await activeModuleDenials(db, userId);
  const isAppAdmin = capabilities.canManageAllOrganization;
  // Open sign-up (2026-08-07): an account with no membership, no role, and no
  // worship row is still a signed-in account — returning null here used to
  // sign brand-new accounts straight back out. Its available apps are decided
  // by the derived module grants above.
  return {
    sessionId,
    sessionExpiresAt: profile.absolute_expires_at
      ? String(profile.absolute_expires_at)
      : profile.expires_at
        ? String(profile.expires_at)
        : undefined,
    sessionRenewedAt: profile.renewed_at
      ? String(profile.renewed_at)
      : profile.session_created_at
        ? String(profile.session_created_at)
        : undefined,
    user: mapProfile(profile),
    memberships,
    modules: deriveModuleAccess({
      isAppAdmin,
      hasWorshipDepartmentMembership: hasWorshipMembership,
      activeGrantedModules,
      activeDeniedModules,
      catalog: moduleCatalog ?? DEFAULT_MODULE_CATALOG,
    }),
    moduleDecisions: deriveModuleAccessDecisions({
      isAppAdmin,
      hasWorshipDepartmentMembership: hasWorshipMembership,
      activeGrantedModules,
      activeDeniedModules,
      catalog: moduleCatalog ?? DEFAULT_MODULE_CATALOG,
    }),
    isAppAdmin,
    ageGroupIds: capabilities.activeRosterPlacement
      ? [capabilities.activeRosterPlacement.ageGroupId]
      : [],
    managedGroupIds: [...capabilities.manageUnitsInGroupIds],
    managedUnitIds: [...capabilities.inviteIntoUnitIds],
    capabilities,
  };
}

/**
 * Both tables are optional on a deployment that has not run their migration
 * yet, so every actor build probes for them. Only a POSITIVE probe is cached:
 * a table cannot vanish, but a missing one appears the moment its migration
 * runs, and re-probing until then keeps that from needing a redeploy.
 */
let worshipMembershipsTableSeen = false;
let moduleCatalogTableSeen = false;
let moduleGrantsTableSeen = false;
let moduleDenialsTableSeen = false;

export function resetAuthorizationTableCacheForTests(): void {
  worshipMembershipsTableSeen = false;
  moduleCatalogTableSeen = false;
  moduleGrantsTableSeen = false;
  moduleDenialsTableSeen = false;
}

async function activeWorshipDepartmentRoles(
  db: PartnerSql,
  userId: string,
): Promise<Array<"coordinator" | "member">> {
  if (db.dialect !== "postgres") return [];
  if (!worshipMembershipsTableSeen) {
    const schema = await db.get<Row>(
      "SELECT to_regclass('public.worship_department_memberships') AS relation_name",
    );
    if (!schema?.relation_name) return [];
    worshipMembershipsTableSeen = true;
  }
  const rows = await db.all<Row>(
    `SELECT membership_role
       FROM worship_department_memberships
      WHERE user_id = ?
        AND started_at <= CURRENT_TIMESTAMP
        AND ended_at IS NULL`,
    [userId],
  );
  return rows.flatMap((row) =>
    row.membership_role === "coordinator" || row.membership_role === "member"
      ? [row.membership_role]
      : [],
  );
}

async function activeModuleGrants(
  db: PartnerSql,
  userId: string,
): Promise<string[]> {
  // Module catalog administration and denial history are PostgreSQL-only.
  // Legacy SQLite actors keep the seeded shipped-module compatibility policy
  // and never compare their text timestamps against PostgreSQL intervals.
  if (db.dialect !== "postgres") return [];
  if (!moduleGrantsTableSeen) {
    const schema = await db.get<Row>(
      "SELECT to_regclass('public.partner_module_grants') AS relation_name",
    );
    if (!schema?.relation_name) return [];
    moduleGrantsTableSeen = true;
  }
  const rows = await db.all<Row>(
    `SELECT module
       FROM partner_module_grants
      WHERE user_id = ?
        AND started_at <= CURRENT_TIMESTAMP
        AND ended_at IS NULL`,
    [userId],
  );
  return rows.flatMap((row) => typeof row.module === "string" ? [row.module] : []);
}

function mapModuleCatalogRow(row: Row): ModuleCatalogEntry {
  const key = String(row.module_key ?? row.key);
  const displayName = String(row.display_name ?? row.name ?? "");
  const status = row.status === "active" || row.status === "coming_soon" || row.status === "archived"
    ? row.status
    : "coming_soon";
  const accessPolicy = row.access_policy === "public" ? "public" : "private";
  return {
    key,
    moduleKey: key,
    name: displayName,
    displayName,
    description: String(row.description ?? ""),
    route: row.route === null || row.route === undefined ? null : String(row.route),
    internalRoute: row.route === null || row.route === undefined ? null : String(row.route),
    iconKey: row.icon_key === null || row.icon_key === undefined ? null : String(row.icon_key),
    status,
    accessPolicy,
    sortOrder: Number(row.sort_order ?? 0),
    createdAt: row.created_at ? String(row.created_at) : undefined,
    updatedAt: row.updated_at ? String(row.updated_at) : undefined,
    archivedAt: row.archived_at ? String(row.archived_at) : null,
    preArchiveStatus: row.pre_archive_status === "active" || row.pre_archive_status === "coming_soon"
      ? row.pre_archive_status
      : null,
  };
}

async function activeModuleCatalog(db: PartnerSql): Promise<ModuleCatalogEntry[] | null> {
  if (db.dialect !== "postgres") return null;
  if (!moduleCatalogTableSeen) {
    const schema = await db.get<Row>(
      "SELECT to_regclass('public.partner_module_catalog') AS relation_name",
    );
    if (!schema?.relation_name) return null;
    moduleCatalogTableSeen = true;
  }
  const rows = await db.all<Row>(
    `SELECT module_key, display_name, description, route, icon_key, status,
            access_policy, sort_order, created_at, updated_at, archived_at, pre_archive_status
       FROM partner_module_catalog
      ORDER BY sort_order, module_key`,
  );
  return rows.map(mapModuleCatalogRow);
}

/**
 * Member-home callers receive the live ordering and status when the catalog is
 * present. The seeded catalog keeps the pre-migration deployment readable,
 * while executable routes still come only from the source registry.
 */
export async function loadMemberHomeCatalog(): Promise<ModuleCatalogEntry[]> {
  const catalog = await activeModuleCatalog(getPartnerDb());
  return catalog ?? [...DEFAULT_MODULE_CATALOG];
}

async function moduleDenialsAvailable(db: PartnerSql): Promise<boolean> {
  if (db.dialect !== "postgres") return false;
  if (!moduleDenialsTableSeen) {
    const schema = await db.get<Row>(
      "SELECT to_regclass('public.partner_module_denials') AS relation_name",
    );
    if (!schema?.relation_name) return false;
    moduleDenialsTableSeen = true;
  }
  return true;
}

async function activeModuleDenials(db: PartnerSql, userId: string): Promise<string[]> {
  if (!await moduleDenialsAvailable(db)) return [];
  const rows = await db.all<Row>(
    `SELECT module
       FROM partner_module_denials
      WHERE user_id = ?
        AND started_at <= CURRENT_TIMESTAMP
        AND ended_at IS NULL`,
    [userId],
  );
  return rows.flatMap((row) => typeof row.module === "string" ? [row.module] : []);
}

export async function actorFromSessionToken(token: string | undefined): Promise<PartnerActor | null> {
  if (!token) return null;
  const db = getPartnerDb();
  const current = now();
  const session = db.dialect === "postgres"
    ? await db.get<Row>(
      `SELECT s.id AS session_id, s.expires_at, s.absolute_expires_at,
              s.renewed_at, s.last_seen_at,
              s.created_at AS session_created_at, p.*
         FROM partner_sessions s
         JOIN partner_profiles p ON p.id = s.user_id
        WHERE s.token_hash = ?
          AND s.revoked_at IS NULL
          AND s.expires_at::TIMESTAMPTZ > ?::TIMESTAMPTZ
          AND (s.absolute_expires_at IS NULL OR s.absolute_expires_at > ?::TIMESTAMPTZ)
          AND s.auth_generation = p.auth_generation
          AND s.profile_lifecycle_version = p.lifecycle_version
          AND p.active = 1
          AND p.lifecycle_state = 'operational'
          AND p.deleted_at IS NULL
          AND p.auth_locked_at IS NULL
          AND p.transfer_in_progress = FALSE`,
      [hashSecret(token), current, current],
    )
    : await db.get<Row>(
      `SELECT s.id AS session_id, s.expires_at, s.renewed_at,
              s.created_at AS session_created_at, p.*
         FROM partner_sessions s
         JOIN partner_profiles p ON p.id = s.user_id
        WHERE s.token_hash = ? AND s.revoked_at IS NULL AND s.expires_at > ? AND p.active = 1`,
      [hashSecret(token), current],
    );
  if (!session) return null;
  let precomputed: PrecomputedActorAuthorization = {};
  if (db.dialect === "postgres") {
    // `session.id` is the joined `p.*` profile id — the same value `buildActor`
    // would read as `profile.id` — so both reads below are handed straight on.
    const authorization = await canonicalAuthorizationSnapshot(
      db,
      String(session.id),
    );
    const worshipRoles = await activeWorshipDepartmentRoles(
      db,
      String(session.id),
    );
    precomputed = { snapshot: authorization, worshipRoles };
    const lifetime = sessionLifetimeFor(
      authorization.globalRoles
        .filter((role) => !role.endedAt)
        .map((role) => role.role),
      [
        ...authorization.scopedRoles
          .filter((role) => !role.endedAt)
          .map((role) => role.role),
        ...(worshipRoles.includes("coordinator")
          ? (["group_leader"] as const)
          : []),
      ],
    );
    const policyAbsoluteExpiry =
      Date.parse(String(session.session_created_at)) + lifetime.absoluteTtlMs;
    const policyIdleExpiry =
      Date.parse(String(session.last_seen_at ?? session.session_created_at)) +
      lifetime.idleTtlMs;
    if (
      !Number.isFinite(policyAbsoluteExpiry) ||
      !Number.isFinite(policyIdleExpiry) ||
      Math.min(policyAbsoluteExpiry, policyIdleExpiry) <= Date.now()
    ) {
      await db.run(
        "UPDATE partner_sessions SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL",
        [current, session.session_id],
      );
      return null;
    }
  }
  await db.run("UPDATE partner_sessions SET last_seen_at = ? WHERE id = ?", [current, session.session_id]);
  return buildActor(db, session, String(session.session_id), precomputed);
}

export async function activeActorForUser(
  db: PartnerSql,
  userId: string,
): Promise<PartnerActor | null> {
  const profile = db.dialect === "postgres"
    ? await db.get<Row>(
      `SELECT * FROM partner_profiles
        WHERE id = ? AND active = 1 AND lifecycle_state = 'operational'
          AND deleted_at IS NULL AND auth_locked_at IS NULL
          AND transfer_in_progress = FALSE`,
      [userId],
    )
    : await db.get<Row>("SELECT * FROM partner_profiles WHERE id = ? AND active = 1", [userId]);
  if (!profile) return null;
  return buildActor(db, profile, "");
}

export async function createSession(
  db: PartnerSql,
  userId: string,
  authenticationMethod = "passkey",
  credentialId: string | null = null,
): Promise<{ token: string; expiresAt: string }> {
  const token = newOpaqueToken();
  const createdAt = now();
  if (db.dialect === "postgres") {
    const profile = await db.get<Row>(
      `SELECT auth_generation, lifecycle_version, active, lifecycle_state,
              deleted_at, auth_locked_at, transfer_in_progress
         FROM partner_profiles
        WHERE id = ? AND active = 1 AND lifecycle_state = 'operational'
          AND deleted_at IS NULL AND auth_locked_at IS NULL
          AND transfer_in_progress = FALSE`,
      [userId],
    );
    if (!profile) {
      throw new PartnerError("account_unavailable", "The account is not available for sign-in.", 401);
    }
    const authorization = await canonicalAuthorizationSnapshot(db, userId);
    const worshipRoles = await activeWorshipDepartmentRoles(db, userId);
    const lifetime = sessionLifetimeFor(
      authorization.globalRoles
        .filter((role) => !role.endedAt)
        .map((role) => role.role),
      [
        ...authorization.scopedRoles
          .filter((role) => !role.endedAt)
          .map((role) => role.role),
        ...(worshipRoles.includes("coordinator")
          ? (["group_leader"] as const)
          : []),
      ],
    );
    const absoluteExpiresAt = new Date(Date.parse(createdAt) + lifetime.absoluteTtlMs).toISOString();
    const idleExpiresAt = new Date(
      Math.min(
        Date.parse(createdAt) + lifetime.idleTtlMs,
        Date.parse(absoluteExpiresAt),
      ),
    ).toISOString();
    await db.run(
      `INSERT INTO partner_sessions
       (id, token_hash, user_id, expires_at, created_at, last_seen_at,
         profile_lifecycle_version, auth_generation,
         authentication_method, idle_expires_at, absolute_expires_at, last_authenticated_at,
         credential_id, renewed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        newId("ses"),
        hashSecret(token),
        userId,
        idleExpiresAt,
        createdAt,
        createdAt,
        Number(profile.lifecycle_version),
        Number(profile?.auth_generation ?? 1),
        authenticationMethod,
        idleExpiresAt,
        absoluteExpiresAt,
        createdAt,
        credentialId,
        createdAt,
      ],
    );
    return { token, expiresAt: idleExpiresAt };
  } else {
    const expiresAt = new Date(Date.parse(createdAt) + 400 * 24 * 60 * 60 * 1000).toISOString();
    await db.run(
      `INSERT INTO partner_sessions(id, token_hash, user_id, expires_at, created_at, last_seen_at, renewed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [newId("ses"), hashSecret(token), userId, expiresAt, createdAt, createdAt, createdAt],
    );
    return { token, expiresAt };
  }
}

export async function renewSessionIfNeeded(
  actor: PartnerActor,
  token: string,
): Promise<string | null> {
  const db = getPartnerDb();
  if (db.dialect !== "postgres") return null;
  const session = await db.get<Row>(
    `SELECT expires_at, absolute_expires_at, created_at
       FROM partner_sessions
      WHERE id = ? AND token_hash = ? AND revoked_at IS NULL`,
    [actor.sessionId, hashSecret(token)],
  );
  if (
    !session?.expires_at ||
    !session.absolute_expires_at ||
    !session.created_at
  ) return null;
  const authorization = await canonicalAuthorizationSnapshot(db, actor.user.id);
  const worshipRoles = await activeWorshipDepartmentRoles(db, actor.user.id);
  const lifetime = sessionLifetimeFor(
    authorization.globalRoles
      .filter((role) => !role.endedAt)
      .map((role) => role.role),
    [
      ...authorization.scopedRoles
        .filter((role) => !role.endedAt)
        .map((role) => role.role),
      ...(worshipRoles.includes("coordinator")
        ? (["group_leader"] as const)
        : []),
    ],
  );
  const currentExpiry = Date.parse(String(session.expires_at));
  const storedAbsoluteExpiry = Date.parse(String(session.absolute_expires_at));
  const policyAbsoluteExpiry =
    Date.parse(String(session.created_at)) + lifetime.absoluteTtlMs;
  const absoluteExpiry = Math.min(storedAbsoluteExpiry, policyAbsoluteExpiry);
  const renewWhenRemainingMs = Math.max(60 * 60 * 1000, lifetime.idleTtlMs / 4);
  if (
    !Number.isFinite(currentExpiry) ||
    !Number.isFinite(absoluteExpiry) ||
    !Number.isFinite(policyAbsoluteExpiry)
  ) return null;
  if (absoluteExpiry <= Date.now()) {
    await db.run(
      "UPDATE partner_sessions SET revoked_at = ? WHERE id = ? AND token_hash = ? AND revoked_at IS NULL",
      [now(), actor.sessionId, hashSecret(token)],
    );
    return null;
  }
  const tightenedExpiry = Math.min(
    currentExpiry,
    Date.now() + lifetime.idleTtlMs,
    absoluteExpiry,
  );
  const policyWasTightened =
    tightenedExpiry < currentExpiry ||
    policyAbsoluteExpiry < storedAbsoluteExpiry;
  if (
    !policyWasTightened &&
    currentExpiry - Date.now() > renewWhenRemainingMs
  ) return null;
  const renewed = now();
  const nextExpiryMs = Math.min(
    policyWasTightened
      ? tightenedExpiry
      : Date.parse(renewed) + lifetime.idleTtlMs,
    absoluteExpiry,
  );
  const expiresAt = new Date(nextExpiryMs).toISOString();
  await db.run(
    `UPDATE partner_sessions
        SET expires_at = ?, idle_expires_at = ?, absolute_expires_at = ?,
            renewed_at = ?
      WHERE id = ? AND token_hash = ? AND revoked_at IS NULL`,
    [
      expiresAt,
      expiresAt,
      new Date(absoluteExpiry).toISOString(),
      renewed,
      actor.sessionId,
      hashSecret(token),
    ],
  );
  return expiresAt;
}

async function createRestrictedEnrollment(
  db: PartnerSql,
  userId: string,
  purpose: "invitation" | "bootstrap",
  invitationId: string | null,
): Promise<{ token: string; expiresAt: string }> {
  const token = newOpaqueToken();
  const createdAt = now();
  const expiresAt = new Date(
    Date.now() + AUTH_POLICY.restrictedEnrollmentSessionTtlMs,
  ).toISOString();
  await db.run(
    `INSERT INTO partner_restricted_enrollment_sessions
      (id, token_hash, user_id, purpose, invitation_id, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      newId("enr"),
      createHash("sha256").update(token, "utf8").digest(),
      userId,
      purpose,
      invitationId,
      createdAt,
      expiresAt,
    ],
  );
  return { token, expiresAt };
}

async function audit(
  db: PartnerSql,
  actorUserId: string | null,
  ageGroupId: string | null,
  action: string,
  resourceType: string,
  resourceId: string | null,
  before: unknown = null,
  after: unknown = null
) {
  await db.run(
    `INSERT INTO partner_audit_events
      (id, actor_user_id, age_group_id, action, resource_type, resource_id, before_json, after_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      newId("aud"),
      actorUserId,
      ageGroupId,
      action,
      resourceType,
      resourceId,
      before === null ? null : JSON.stringify(before),
      after === null ? null : JSON.stringify(after),
      now(),
    ]
  );
}


async function lockUserAuthority(tx: PartnerSql, userId: string): Promise<void> {
  if (tx.dialect === "postgres") {
    await tx.run(
      "SELECT pg_advisory_xact_lock(hashtext(?))",
      [`partner-user-authority:${userId}`],
    );
  }
}

async function lockUsersAuthority(tx: PartnerSql, userIds: readonly string[]): Promise<void> {
  for (const userId of [...new Set(userIds)].sort()) {
    await lockUserAuthority(tx, userId);
  }
}

async function lockPlanningWeek(tx: PartnerSql, planningWeekId: string): Promise<void> {
  if (tx.dialect === "postgres") {
    await tx.run(
      "SELECT pg_advisory_xact_lock(hashtext(?))",
      [`partner-planning-week:${planningWeekId}`],
    );
  }
}

async function lockLeadershipScope(
  tx: PartnerSql,
  role: "group_leader" | "unit_leader",
  groupId: string,
  unitId: string | null,
): Promise<void> {
  if (tx.dialect === "postgres") {
    await tx.run(
      "SELECT pg_advisory_xact_lock(hashtext(?))",
      [`partner-leadership-scope:${role}:${role === "group_leader" ? groupId : unitId}`],
    );
  }
}

export async function bootstrapAdmin(displayNameValue: unknown): Promise<{
  enrollment: { token: string; expiresAt: string };
}> {
  const displayName = cleanName(displayNameValue);
  const db = getPartnerDb();
  const result = await db.transaction(async (tx) => {
    if (tx.dialect === "postgres") {
      await tx.run("SELECT pg_advisory_xact_lock(?)", [728014520191]);
    }
    let admin = await tx.get<Row>(
      `SELECT p.* FROM partner_profiles p
       JOIN partner_memberships m ON m.user_id = p.id
       WHERE m.role = 'app_admin' AND m.active = 1 AND p.active = 1
       ORDER BY m.started_at LIMIT 1`
    );
    if (!admin) {
      const createdAt = now();
      const userId = newId("usr");
      await tx.run(
        `INSERT INTO partner_profiles
          (id, display_name, login_name_normalized, language, active, created_at, updated_at)
         VALUES (?, ?, ?, 'en', 1, ?, ?)`,
        [userId, displayName, normalizeLoginName(displayName), createdAt, createdAt]
      );
      await tx.run(
        `INSERT INTO partner_memberships
          (id, user_id, role, active, started_at, created_by)
         VALUES (?, ?, 'app_admin', 1, ?, ?)`,
        [newId("mem"), userId, createdAt, userId]
      );
      if (tx.dialect === "postgres") {
        await tx.run(
          `INSERT INTO partner_global_role_appointments
            (id, user_id, role, started_at, appointed_by_user_id, appointment_reason, created_at)
           VALUES (?, ?, 'app_admin', ?, ?, 'Initial administrator setup', ?)`,
          [newId("gra"), userId, createdAt, userId, createdAt],
        );
      }
      await audit(tx, userId, null, "admin.bootstrap", "profile", userId, null, { displayName });
      admin = await tx.get<Row>("SELECT * FROM partner_profiles WHERE id = ?", [userId]);
    }
    if (!admin) throw new PartnerError("bootstrap_failed", "Could not create the administrator.", 500);
    // The bootstrap door is open only while the first administrator holds NO
    // credential at all. Legacy PIN rows count: the existing administrator has
    // one and no password yet, and the door must not swing open for the whole
    // stretch until they set a password via "Forgot password".
    const credential = await tx.get<Row>(
      `SELECT user_id FROM partner_pin_credentials WHERE user_id = ?
       UNION ALL
       SELECT user_id FROM partner_password_credentials WHERE user_id = ?`,
      [admin.id, admin.id],
    );
    if (credential) {
      throw new PartnerError(
        "already_bootstrapped",
        "This administrator is already set up. Sign in with your username and password.",
        409,
      );
    }
    return {
      enrollment: await createRestrictedEnrollment(
        tx,
        String(admin.id),
        "bootstrap",
        null,
      ),
    };
  });
  return result;
}

export async function revokeSession(sessionId: string): Promise<void> {
  await getPartnerDb().run("UPDATE partner_sessions SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL", [now(), sessionId]);
}

export async function revokeSessionToken(token: string | undefined): Promise<void> {
  if (!token) return;
  await getPartnerDb().run(
    "UPDATE partner_sessions SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL",
    [now(), hashSecret(token)],
  );
}

/** A signed-in member without a username picks one; lived in pin-auth before it. */
export async function setUsername(actor: PartnerActor, value: unknown) {
  const username = validateUsername(value);
  const db = getPartnerDb();
  try {
    const changed = await db.run(
      `UPDATE partner_profiles
          SET username = ?, username_normalized = ?, username_set_at = ?, updated_at = ?
        WHERE id = ? AND active = 1`,
      [username.username, username.normalized, now(), now(), actor.user.id],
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

function canSeeAgeGroup(actor: PartnerActor, ageGroupId: string): boolean {
  return scopeAllows(actor.capabilities.viewPublished, ageGroupId);
}

function requireAgeGroup(actor: PartnerActor, ageGroupId: string): void {
  if (!canSeeAgeGroup(actor, ageGroupId)) throw new PartnerError("not_found", "Resource not found.", 404);
}

function canSchedule(actor: PartnerActor, ageGroupId: string): boolean {
  return canScheduleAgeGroup(actor.capabilities, ageGroupId);
}

function requireSchedule(actor: PartnerActor, ageGroupId: string): void {
  if (!canSchedule(actor, ageGroupId)) throw new PartnerError("not_found", "Resource not found.", 404);
}

function requirePublish(actor: PartnerActor, ageGroupId: string): void {
  if (!canPublishAgeGroup(actor.capabilities, ageGroupId)) {
    throw new PartnerError("not_found", "Resource not found.", 404);
  }
}

function requireAdmin(actor: PartnerActor): void {
  if (!actor.isAppAdmin) throw new PartnerError("not_found", "Resource not found.", 404);
}

async function getGroup(db: PartnerSql, groupId: string, includeArchived = false): Promise<Row> {
  const row = await db.get<Row>(
    `SELECT * FROM partner_groups WHERE id = ? AND deleted_at IS NULL${includeArchived ? "" : " AND archived_at IS NULL"}`,
    [groupId]
  );
  if (!row) throw new PartnerError("not_found", "Resource not found.", 404);
  return row;
}

async function getUnit(db: PartnerSql, unitId: string, includeArchived = false): Promise<Row> {
  const row = await db.get<Row>(
    `SELECT * FROM partner_units WHERE id = ? AND deleted_at IS NULL${includeArchived ? "" : " AND archived_at IS NULL"}`,
    [unitId]
  );
  if (!row) throw new PartnerError("not_found", "Resource not found.", 404);
  return row;
}

async function compactNameWithinAgeGroup(
  db: PartnerSql,
  userId: string,
  ageGroupId: string,
  fallback: unknown,
): Promise<string> {
  const profiles = await db.all<Row>(
    `SELECT DISTINCT profile.id, profile.display_name
       FROM partner_memberships membership
       JOIN partner_profiles profile ON profile.id = membership.user_id
      WHERE membership.age_group_id = ?
        AND membership.active = 1 AND profile.active = 1`,
    [ageGroupId],
  );
  const compact = compactMemberNames(profiles.map((profile) => ({
    id: String(profile.id),
    displayName: String(profile.display_name),
  }))).get(userId);
  if (compact) return compact;
  return String(fallback ?? "Leader").trim().split(/\s+/)[0] || "Leader";
}

async function lockOrganizationScopes(
  db: PartnerSql,
  scopes: Array<{ ageGroupId: string; groupId?: string | null; unitId?: string | null }>,
): Promise<void> {
  if (db.dialect !== "postgres") return;
  const keys = organizationAdvisoryKeys(scopes);
  for (const key of keys) {
    await db.run(
      "SELECT pg_advisory_xact_lock(hashtext(?))",
      [key],
    );
  }
}

function organizationAdvisoryKeys(
  scopes: Array<{ ageGroupId: string; groupId?: string | null; unitId?: string | null }>,
): string[] {
  const keys = new Set<string>();
  for (const scope of scopes) {
    keys.add(`age-group:${scope.ageGroupId}`);
    if (scope.groupId) keys.add(`group:${scope.groupId}`);
    if (scope.unitId) keys.add(`unit:${scope.unitId}`);
  }
  return [...keys].sort().map((key) => `partner-organization:${key}`);
}

async function syncLegacyMembershipRole(
  db: PartnerSql,
  membershipId: string,
  userId: string,
): Promise<void> {
  const active = await db.all<Row>(
    `SELECT role
       FROM partner_leader_appointments
      WHERE user_id = ? AND ended_at IS NULL`,
    [userId],
  );
  const role = active.some((appointment) => appointment.role === "group_leader")
    ? "group_leader"
    : active.some((appointment) => appointment.role === "unit_leader")
      ? "unit_leader"
      : "member";
  await db.run(
    "UPDATE partner_memberships SET role = ? WHERE id = ? AND active = 1 AND role <> 'app_admin'",
    [role, membershipId],
  );
}

export async function getOrganization(actor: PartnerActor, ageGroupId?: string, includeArchived = false) {
  const db = getPartnerDb();
  const ids = ageGroupId ? [ageGroupId] : actor.isAppAdmin ? [] : actor.ageGroupIds;
  if (ageGroupId) requireAgeGroup(actor, ageGroupId);
  if (!actor.isAppAdmin && ids.length === 0) return { ageGroups: [] };
  const archiveClause = includeArchived && (actor.isAppAdmin || actor.managedGroupIds.length > 0) ? "" : " AND archived_at IS NULL";
  const where = ageGroupId
    ? "WHERE id = ?"
    : actor.isAppAdmin
      ? "WHERE 1 = 1"
      : `WHERE id IN (${ids.map(() => "?").join(",")})`;
  const ageGroups = await db.all<Row>(
    `SELECT id, name, sort_order, archived_at FROM partner_age_groups ${where} AND deleted_at IS NULL${archiveClause} ORDER BY sort_order, name`,
    ageGroupId ? [ageGroupId] : ids
  );
  const result: Row[] = [];
  const leaderIdentityRows: Row[] = [];
  for (const ageGroup of ageGroups) {
    const canSeePrivateStructure = actor.isAppAdmin || canSchedule(actor, String(ageGroup.id));
    const groups = await db.all<Row>(
      `SELECT id, name, sort_order, archived_at FROM partner_groups
       WHERE age_group_id = ? AND deleted_at IS NULL${archiveClause} ORDER BY sort_order, name`,
      [ageGroup.id]
    );
    const groupDtos: Row[] = [];
    for (const group of groups) {
      const units = canSeePrivateStructure
        ? await db.all<Row>(
          `SELECT id, name, sort_order, archived_at FROM partner_units
           WHERE group_id = ? AND deleted_at IS NULL${archiveClause} ORDER BY sort_order, name`,
          [group.id],
        )
        : [];
      const leader = canSeePrivateStructure
        ? await db.get<Row>(
          `SELECT a.id AS appointment_id, p.id, p.display_name, p.member_title
             FROM partner_leader_appointments a
           JOIN partner_profiles p ON p.id = a.user_id
           WHERE a.group_id = ? AND a.role = 'group_leader' AND a.ended_at IS NULL`,
          [group.id],
        )
        : undefined;
      if (leader) leaderIdentityRows.push(leader);
      const unitDtos: Row[] = [];
      for (const unit of units) {
        const unitLeader = await db.get<Row>(
          `SELECT a.id AS appointment_id, p.id, p.display_name, p.member_title
             FROM partner_leader_appointments a
             JOIN partner_profiles p ON p.id = a.user_id
            WHERE a.unit_id = ? AND a.role = 'unit_leader' AND a.ended_at IS NULL`,
          [unit.id],
        );
        if (unitLeader) leaderIdentityRows.push(unitLeader);
        unitDtos.push({
          id: unit.id,
          name: unit.name,
          sortOrder: unit.sort_order,
          archived: Boolean(unit.archived_at),
          leader: unitLeader
            ? {
              id: unitLeader.id,
              displayName: unitLeader.display_name,
              title: cleanMemberTitle(unitLeader.member_title, false),
              appointmentId: unitLeader.appointment_id,
            }
            : null,
        });
      }
      groupDtos.push({
        id: group.id,
        name: group.name,
        sortOrder: group.sort_order,
        archived: Boolean(group.archived_at),
        ...(canSeePrivateStructure
          ? {
            leader: leader ? {
              id: leader.id,
              displayName: leader.display_name,
              title: cleanMemberTitle(leader.member_title, false),
              appointmentId: leader.appointment_id,
            } : null,
            units: unitDtos,
          }
          : {}),
      });
    }
    result.push({
      id: ageGroup.id,
      name: ageGroup.name,
      sortOrder: ageGroup.sort_order,
      archived: Boolean(ageGroup.archived_at),
      groups: groupDtos,
    });
  }
  const uniqueLeaderIdentities = [...new Map(
    leaderIdentityRows.map((leader) => [String(leader.id), leader]),
  ).values()];
  const compactLeaderNames = compactMemberNames(uniqueLeaderIdentities.map((leader) => ({
    id: String(leader.id),
    displayName: String(leader.display_name),
  })));
  for (const ageGroupDto of result) {
    for (const groupDto of (ageGroupDto.groups as Row[]) ?? []) {
      const groupLeader = groupDto.leader as Row | null | undefined;
      if (groupLeader) {
        groupLeader.displayName =
          compactLeaderNames.get(String(groupLeader.id)) ?? groupLeader.displayName;
      }
      for (const unitDto of (groupDto.units as Row[]) ?? []) {
        const unitLeader = unitDto.leader as Row | null | undefined;
        if (unitLeader) {
          unitLeader.displayName =
            compactLeaderNames.get(String(unitLeader.id)) ?? unitLeader.displayName;
        }
      }
    }
  }
  return { ageGroups: result };
}

export async function createOrganization(
  actor: PartnerActor,
  input: { type?: unknown; name?: unknown; ageGroupId?: unknown; groupId?: unknown; sortOrder?: unknown }
) {
  const db = getPartnerDb();
  const type = input.type;
  const name = cleanName(input.name);
  const sortOrder = Number.isInteger(input.sortOrder) ? Number(input.sortOrder) : 0;
  const createdAt = now();
  if (type === "age_group") {
    requireAdmin(actor);
    const id = newId("age");
    await organizationWrite(() => db.run(
      `INSERT INTO partner_age_groups(id, name, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`,
      [id, name, sortOrder, createdAt, createdAt]
    ), "age_group", name);
    await audit(db, actor.user.id, id, "organization.create", "age_group", id, null, { name, sortOrder });
    return { id, type, name, sortOrder };
  }
  if (type === "group") {
    requireAdmin(actor);
    const ageGroupId = requiredId(input.ageGroupId, "age group");
    return db.transaction(async (tx) => {
      await lockOrganizationScopes(tx, [{ ageGroupId }]);
      const parent = await tx.get<Row>("SELECT id FROM partner_age_groups WHERE id = ? AND archived_at IS NULL", [ageGroupId]);
      if (!parent) throw new PartnerError("not_found", "Resource not found.", 404);
      const id = newId("grp");
      await organizationWrite(() => tx.run(
        `INSERT INTO partner_groups(id, age_group_id, name, sort_order, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [id, ageGroupId, name, sortOrder, createdAt, createdAt]
      ), "group", name);
      await audit(tx, actor.user.id, ageGroupId, "organization.create", "group", id, null, { name, sortOrder });
      return { id, type, ageGroupId, name, sortOrder };
    });
  }
  if (type === "unit") {
    const groupId = requiredId(input.groupId, "group");
    const group = await getGroup(db, groupId);
    if (!actor.isAppAdmin && !actor.managedGroupIds.includes(groupId)) {
      throw new PartnerError("not_found", "Resource not found.", 404);
    }
    return db.transaction(async (tx) => {
      const ageGroupId = String(group.age_group_id);
      await lockOrganizationScopes(tx, [{ ageGroupId, groupId }]);
      await getGroup(tx, groupId);
      const id = newId("unt");
      await organizationWrite(() => tx.run(
        `INSERT INTO partner_units(id, age_group_id, group_id, name, sort_order, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [id, ageGroupId, groupId, name, sortOrder, createdAt, createdAt]
      ), "unit", name);
      await audit(tx, actor.user.id, ageGroupId, "organization.create", "unit", id, null, {
        name,
        sortOrder,
        groupId,
      });
      return { id, type, ageGroupId, groupId, name, sortOrder };
    });
  }
  throw new PartnerError("invalid_request", "Unknown organization type.");
}

export async function createOrganizationBulk(actor: PartnerActor, input: Row) {
  const type = String(input.type ?? "");
  const db = getPartnerDb();
  const createdAt = now();

  if (type === "group") {
    requireAdmin(actor);
    const ageGroupId = requiredId(input.ageGroupId, "age group");
    const groups = Array.isArray(input.groups) ? input.groups : [];
    if (groups.length < 1 || groups.length > 25) {
      throw new PartnerError("invalid_count", "Create between 1 and 25 groups at a time.");
    }
    const normalized = groups.map((raw) => {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
        throw new PartnerError("invalid_request", "Each group needs a name.");
      }
      const record = raw as Row;
      const units = Array.isArray(record.units) ? record.units : [];
      if (units.length > 52) {
        throw new PartnerError("invalid_count", "Create no more than 52 units in one group.");
      }
      return {
        name: cleanName(record.name),
        units: units.map((unit) => cleanName(unit)),
      };
    });
    return db.transaction(async (tx) => {
      await lockOrganizationScopes(tx, [{ ageGroupId }]);
      const parent = await tx.get<Row>(
        "SELECT id FROM partner_age_groups WHERE id = ? AND archived_at IS NULL AND deleted_at IS NULL",
        [ageGroupId],
      );
      if (!parent) throw new PartnerError("not_found", "Resource not found.", 404);
      const existing = await tx.get<Row>(
        "SELECT COALESCE(MAX(sort_order), -1) AS max_sort FROM partner_groups WHERE age_group_id = ?",
        [ageGroupId],
      );
      const start = Number(existing?.max_sort ?? -1) + 1;
      const createdGroups = [];
      for (const [groupIndex, group] of normalized.entries()) {
        const groupId = newId("grp");
        try {
          await tx.run(
            `INSERT INTO partner_groups
              (id, age_group_id, name, sort_order, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?)`,
            [groupId, ageGroupId, group.name, start + groupIndex, createdAt, createdAt],
          );
        } catch (error) {
          const message = error instanceof Error ? error.message.toLowerCase() : "";
          if (message.includes("unique") || message.includes("duplicate")) {
            throw new PartnerError("duplicate_name", `Group ${group.name} already exists.`, 409);
          }
          throw error;
        }
        const createdUnits = [];
        for (const [unitIndex, unitName] of group.units.entries()) {
          const unitId = newId("unt");
          await tx.run(
            `INSERT INTO partner_units
              (id, age_group_id, group_id, name, sort_order, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [unitId, ageGroupId, groupId, unitName, unitIndex, createdAt, createdAt],
          );
          createdUnits.push({ id: unitId, name: unitName });
        }
        createdGroups.push({ id: groupId, name: group.name, units: createdUnits });
      }
      await audit(tx, actor.user.id, ageGroupId, "organization.create_bulk", "group", null, null, {
        groups: createdGroups.map((group) => ({
          id: group.id,
          unitIds: group.units.map((unit) => unit.id),
        })),
      });
      return { type, ageGroupId, groups: createdGroups };
    });
  }

  if (type === "unit") {
    const groupId = requiredId(input.groupId, "group");
    const names = Array.isArray(input.names) ? input.names.map(cleanName) : [];
    if (names.length < 1 || names.length > 52) {
      throw new PartnerError("invalid_count", "Create between 1 and 52 units at a time.");
    }
    const group = await getGroup(db, groupId);
    if (!actor.isAppAdmin && !actor.managedGroupIds.includes(groupId)) {
      throw new PartnerError("not_found", "Resource not found.", 404);
    }
    return db.transaction(async (tx) => {
      const ageGroupId = String(group.age_group_id);
      await lockOrganizationScopes(tx, [{ ageGroupId, groupId }]);
      await getGroup(tx, groupId);
      const existing = await tx.get<Row>(
        "SELECT COALESCE(MAX(sort_order), -1) AS max_sort FROM partner_units WHERE group_id = ?",
        [groupId],
      );
      const start = Number(existing?.max_sort ?? -1) + 1;
      const units = [];
      for (const [index, name] of names.entries()) {
        const id = newId("unt");
        try {
          await tx.run(
            `INSERT INTO partner_units
              (id, age_group_id, group_id, name, sort_order, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [id, ageGroupId, groupId, name, start + index, createdAt, createdAt],
          );
        } catch (error) {
          const message = error instanceof Error ? error.message.toLowerCase() : "";
          if (message.includes("unique") || message.includes("duplicate")) {
            throw new PartnerError("duplicate_name", `Unit ${name} already exists.`, 409);
          }
          throw error;
        }
        units.push({ id, name });
      }
      await audit(tx, actor.user.id, ageGroupId, "organization.create_bulk", "unit", null, null, {
        groupId,
        unitIds: units.map((unit) => unit.id),
      });
      return { type, ageGroupId, groupId, units };
    });
  }
  throw new PartnerError("invalid_request", "Bulk creation supports groups or units.");
}

export async function updateOrganization(
  actor: PartnerActor,
  input: { type?: unknown; id?: unknown; name?: unknown; sortOrder?: unknown }
) {
  const db = getPartnerDb();
  const id = requiredId(input.id, "organization id");
  const type = input.type;
  const table = type === "age_group" ? "partner_age_groups" : type === "group" ? "partner_groups" : type === "unit" ? "partner_units" : null;
  if (!table) throw new PartnerError("invalid_request", "Unknown organization type.");
  const existing = await db.get<Row>(`SELECT * FROM ${table} WHERE id = ?`, [id]);
  if (!existing) throw new PartnerError("not_found", "Resource not found.", 404);
  if (type !== "unit") requireAdmin(actor);
  if (type === "unit" && !actor.isAppAdmin && !actor.managedGroupIds.includes(String(existing.group_id))) {
    throw new PartnerError("not_found", "Resource not found.", 404);
  }
  const name = input.name === undefined ? String(existing.name) : cleanName(input.name);
  const sortOrder = input.sortOrder === undefined ? Number(existing.sort_order) : Number(input.sortOrder);
  if (!Number.isInteger(sortOrder)) throw new PartnerError("invalid_request", "Sort order must be a whole number.");
  await organizationWrite(
    () => db.run(
      `UPDATE ${table} SET name = ?, sort_order = ?, updated_at = ? WHERE id = ?`,
      [name, sortOrder, now(), id],
    ),
    type as "age_group" | "group" | "unit",
    name,
  );
  const ageGroupId = type === "age_group" ? id : String(existing.age_group_id);
  await audit(db, actor.user.id, ageGroupId, "organization.update", String(type), id, {
    name: existing.name,
    sortOrder: existing.sort_order,
  }, { name, sortOrder });
  return { id, type, name, sortOrder };
}

type OrganizationKind = "age_group" | "group" | "unit";
type ArchiveBlockerKind = "people" | "leaders" | "invitations";

function organizationTable(type: OrganizationKind): string {
  return type === "age_group"
    ? "partner_age_groups"
    : type === "group"
      ? "partner_groups"
      : "partner_units";
}

async function organizationDeleteImpact(
  db: PartnerSql,
  actor: PartnerActor,
  input: Row,
) {
  const type = String(input.type ?? "") as OrganizationKind;
  if (!["age_group", "group", "unit"].includes(type)) {
    throw new PartnerError("invalid_request", "Choose an age group, group, or unit.");
  }
  const id = requiredId(input.id, "organization id");
  const table = organizationTable(type);
  const row = await db.get<Row>(
    `SELECT * FROM ${table} WHERE id = ? AND deleted_at IS NULL`,
    [id],
  );
  if (!row) throw new PartnerError("not_found", "Resource not found.", 404);
  const groupId = type === "unit" ? String(row.group_id) : type === "group" ? id : null;
  if (!actor.isAppAdmin && (type !== "unit" || !groupId || !actor.managedGroupIds.includes(groupId))) {
    throw new PartnerError("not_found", "Resource not found.", 404);
  }
  const scopeColumn = type === "age_group"
    ? "age_group_id"
    : type === "group"
      ? "group_id"
      : "unit_id";
  const auditReference = `%${id}%`;
  const [people, leaders, invitations, assignments, audits, descendants] = await Promise.all([
    db.get<Row>(`SELECT COUNT(*) AS count FROM partner_memberships WHERE ${scopeColumn} = ?`, [id]),
    db.get<Row>(`SELECT COUNT(*) AS count FROM partner_leader_appointments WHERE ${scopeColumn} = ?`, [id]),
    db.get<Row>(`SELECT COUNT(*) AS count FROM partner_invitations WHERE ${scopeColumn} = ?`, [id]),
    db.get<Row>(
      `SELECT COUNT(DISTINCT assignment.id) AS count
         FROM partner_assignments assignment
         JOIN partner_assignment_members member ON member.assignment_id = assignment.id
        WHERE member.${type === "unit" ? "unit_id_snapshot" : "group_id_snapshot"} = ?`,
      [type === "age_group" ? "__age_group_uses_assignment_column_below__" : id],
    ).catch(() => ({ count: 0 })),
    db.get<Row>(
      `SELECT COUNT(*) AS count
         FROM partner_audit_events
        WHERE (
          resource_id = ? OR age_group_id = ?
          OR CAST(before_json AS TEXT) LIKE ?
          OR CAST(after_json AS TEXT) LIKE ?
        )
          AND action NOT IN ('organization.create', 'organization.create_bulk')`,
      [
        id,
        type === "age_group" ? id : "__not_age_group__",
        auditReference,
        auditReference,
      ],
    ),
    type === "age_group"
      ? db.get<Row>(
        `SELECT
           (SELECT COUNT(*) FROM partner_groups WHERE age_group_id = ? AND deleted_at IS NULL) +
           (SELECT COUNT(*) FROM partner_units WHERE age_group_id = ? AND deleted_at IS NULL) AS count`,
        [id, id],
      )
      : type === "group"
        ? db.get<Row>("SELECT COUNT(*) AS count FROM partner_units WHERE group_id = ? AND deleted_at IS NULL", [id])
        : Promise.resolve({ count: 0 }),
  ]);
  const impact = {
    people: Number(people?.count ?? 0),
    leaders: Number(leaders?.count ?? 0),
    invitations: Number(invitations?.count ?? 0),
    assignments: type === "age_group"
      ? Number((await db.get<Row>("SELECT COUNT(*) AS count FROM partner_assignments WHERE age_group_id = ?", [id]))?.count ?? 0)
      : Number(assignments?.count ?? 0),
    audits: Number(audits?.count ?? 0),
    descendants: Number(descendants?.count ?? 0),
  };
  const historyFree = impact.people === 0 &&
    impact.leaders === 0 &&
    impact.invitations === 0 &&
    impact.assignments === 0 &&
    impact.audits === 0 &&
    impact.descendants === 0;
  return {
    id,
    type,
    name: String(row.name),
    impact,
    requiresTypedName: actor.isAppAdmin,
    canDelete: actor.isAppAdmin || historyFree,
    warning: actor.isAppAdmin
      ? "Permanent deletion removes active descendants and accounts. Schedule and audit history becomes anonymous."
      : historyFree
        ? "This unused record has no history and can be permanently deleted."
        : "Only unused, history-free records can be deleted by a group leader.",
  };
}

export async function previewOrganizationDelete(actor: PartnerActor, input: Row) {
  return organizationDeleteImpact(getPartnerDb(), actor, input);
}

export async function deleteOrganization(actor: PartnerActor, input: Row): Promise<never> {
  void actor;
  void input;
  throw new PartnerError(
    "permanent_deletion_retired",
    "Permanent deletion is retired. Use the Administrator account workflow for a non-destructive review.",
    410,
  );
}

async function memberDeleteImpact(db: PartnerSql, actor: PartnerActor, input: Row) {
  const membershipId = requiredId(input.membershipId, "membership");
  const member = await db.get<Row>(
    `SELECT membership.*, profile.display_name, profile.deleted_at
       FROM partner_memberships membership
       JOIN partner_profiles profile ON profile.id = membership.user_id
      WHERE membership.id = ? AND profile.deleted_at IS NULL`,
    [membershipId],
  );
  if (!member) throw new PartnerError("not_found", "Resource not found.", 404);
  const ordinaryInGroup = actor.managedGroupIds.includes(String(member.group_id)) &&
    member.role !== "group_leader";
  const ordinaryInUnit = actor.managedUnitIds.includes(String(member.unit_id)) &&
    member.role === "member";
  if (!actor.isAppAdmin && !ordinaryInGroup && !ordinaryInUnit) {
    throw new PartnerError("not_found", "Resource not found.", 404);
  }
  const membershipHistory = await db.all<Row>(
    "SELECT id FROM partner_memberships WHERE user_id = ?",
    [member.user_id],
  );
  const auditResourceIds = [
    String(member.user_id),
    ...membershipHistory.map((membership) => String(membership.id)),
  ];
  const auditJsonConditions = auditResourceIds.flatMap(() => [
    "CAST(before_json AS TEXT) LIKE ?",
    "CAST(after_json AS TEXT) LIKE ?",
  ]);
  const auditJsonParams = auditResourceIds.flatMap((resourceId) => [
    `%${resourceId}%`,
    `%${resourceId}%`,
  ]);
  const [assignments, audits, globalRoles, scopedRoles] = await Promise.all([
    db.get<Row>("SELECT COUNT(*) AS count FROM partner_assignment_members WHERE user_id = ?", [member.user_id]),
    db.get<Row>(
      `SELECT COUNT(*) AS count
         FROM partner_audit_events
        WHERE (
          actor_user_id = ?
          OR resource_id IN (${auditResourceIds.map(() => "?").join(",")})
          OR ${auditJsonConditions.join(" OR ")}
        )
          AND action NOT IN (
            'invitation.claim', 'invitation.activate', 'pin.set', 'password.enroll'
          )`,
      [member.user_id, ...auditResourceIds, ...auditJsonParams],
    ),
    db.dialect === "postgres"
      ? db.get<Row>("SELECT COUNT(*) AS count FROM partner_global_role_appointments WHERE user_id = ? AND ended_at IS NULL", [member.user_id])
      : Promise.resolve({ count: member.role === "app_admin" ? 1 : 0 }),
    db.dialect === "postgres"
      ? db.get<Row>("SELECT COUNT(*) AS count FROM partner_scoped_role_appointments WHERE user_id = ? AND ended_at IS NULL", [member.user_id])
      : db.get<Row>("SELECT COUNT(*) AS count FROM partner_leader_appointments WHERE user_id = ? AND ended_at IS NULL", [member.user_id]),
  ]);
  const impact = {
    assignments: Number(assignments?.count ?? 0),
    audits: Number(audits?.count ?? 0),
    globalRoles: Number(globalRoles?.count ?? 0),
    scopedRoles: Number(scopedRoles?.count ?? 0),
  };
  const historyFree = impact.assignments === 0 && impact.audits === 0 &&
    impact.globalRoles === 0 && impact.scopedRoles === 0;
  let lastAdmin = false;
  if (db.dialect === "postgres" && impact.globalRoles > 0) {
    const admin = await db.get<Row>(
      "SELECT id FROM partner_global_role_appointments WHERE user_id = ? AND role = 'app_admin' AND ended_at IS NULL",
      [member.user_id],
    );
    if (admin) {
      const count = await db.get<Row>(
        "SELECT COUNT(*) AS count FROM partner_global_role_appointments WHERE role = 'app_admin' AND ended_at IS NULL",
      );
      lastAdmin = Number(count?.count ?? 0) <= 1;
    }
  }
  return {
    membershipId,
    userId: String(member.user_id),
    name: String(member.display_name),
    impact,
    requiresTypedName: actor.isAppAdmin,
    canDelete: !lastAdmin && (actor.isAppAdmin || historyFree),
    warning: lastAdmin
      ? "Appoint another administrator before deleting the last administrator."
      : actor.isAppAdmin
        ? "This permanently removes credentials, contact settings, placements, and active roles. History becomes anonymous."
        : historyFree
          ? "This account has no schedule or audit history and can be permanently deleted."
          : "Only history-free ordinary members can be deleted within your scope.",
  };
}

export async function previewMemberDelete(actor: PartnerActor, input: Row) {
  return memberDeleteImpact(getPartnerDb(), actor, input);
}

export async function deleteMember(actor: PartnerActor, input: Row): Promise<never> {
  void actor;
  void input;
  throw new PartnerError(
    "permanent_deletion_retired",
    "Permanent deletion is retired. Use the Administrator account workflow for a non-destructive review.",
    410,
  );
}

async function organizationArchivePreview(
  db: PartnerSql,
  actor: PartnerActor,
  input: { type?: unknown; id?: unknown },
) {
  const id = requiredId(input.id, "organization id");
  const type = input.type;
  const table = type === "age_group" ? "partner_age_groups" : type === "group" ? "partner_groups" : type === "unit" ? "partner_units" : null;
  if (!table) throw new PartnerError("invalid_request", "Unknown organization type.");
  const row = await db.get<Row>(`SELECT * FROM ${table} WHERE id = ?`, [id]);
  if (!row) throw new PartnerError("not_found", "Resource not found.", 404);
  if (type !== "unit") requireAdmin(actor);
  if (type === "unit" && !actor.isAppAdmin && !actor.managedGroupIds.includes(String(row.group_id))) {
    throw new PartnerError("not_found", "Resource not found.", 404);
  }
  const ageGroupId = type === "age_group" ? id : String(row.age_group_id);
  const scopeColumn = type === "age_group"
    ? "age_group_id"
    : type === "group"
      ? "group_id"
      : "unit_id";
  const blockerQueries: Array<{
    kind: ArchiveBlockerKind;
    query: string;
    message: string;
    action: "review_people" | "edit_leader" | "review_invitations";
  }> = [
    {
      kind: "people",
      query: `SELECT COUNT(*) AS count FROM partner_memberships WHERE ${scopeColumn} = ? AND active = 1`,
      message: "Move or deactivate the active people placed here.",
      action: "review_people",
    },
    {
      kind: "leaders",
      query: `SELECT COUNT(*) AS count FROM partner_leader_appointments WHERE ${scopeColumn} = ? AND ended_at IS NULL`,
      message: "End or replace active leadership assignments first.",
      action: "edit_leader",
    },
    {
      kind: "invitations",
      query: `SELECT COUNT(*) AS count FROM partner_invitations
        WHERE ${scopeColumn} = ? AND accepted_at IS NULL AND revoked_at IS NULL
          AND (accepted_by_user_id IS NOT NULL OR expires_at > ?)`,
      message: "Revoke or complete pending invitations first.",
      action: "review_invitations",
    },
  ];
  const blockers = [];
  for (const blocker of blockerQueries) {
    const params = blocker.kind === "invitations" ? [id, now()] : [id];
    const result = await db.get<Row>(blocker.query, params);
    const count = Number(result?.count ?? 0);
    if (count > 0) {
      blockers.push({
        kind: blocker.kind,
        count,
        message: blocker.message,
        action: blocker.action,
      });
    }
  }
  const emptyDescendants: Array<{ type: "group" | "unit"; id: string; name: string }> = [];
  if (type === "age_group") {
    const groups = await db.all<Row>(
      "SELECT id, name FROM partner_groups WHERE age_group_id = ? AND archived_at IS NULL",
      [id],
    );
    for (const group of groups) {
      const units = await db.all<Row>(
        "SELECT id, name FROM partner_units WHERE group_id = ? AND archived_at IS NULL",
        [group.id],
      );
      for (const unit of units) {
        emptyDescendants.push({ type: "unit", id: String(unit.id), name: String(unit.name) });
      }
      emptyDescendants.push({ type: "group", id: String(group.id), name: String(group.name) });
    }
  } else if (type === "group") {
    const units = await db.all<Row>(
      "SELECT id, name FROM partner_units WHERE group_id = ? AND archived_at IS NULL",
      [id],
    );
    emptyDescendants.push(...units.map((unit) => ({
      type: "unit" as const,
      id: String(unit.id),
      name: String(unit.name),
    })));
  }
  return {
    id,
    type: type as OrganizationKind,
    name: String(row.name),
    ageGroupId,
    canArchive: blockers.length === 0,
    emptyDescendants,
    blockers,
  };
}

export async function previewOrganizationArchive(
  actor: PartnerActor,
  input: { type?: unknown; id?: unknown },
) {
  return organizationArchivePreview(getPartnerDb(), actor, input);
}

export async function setOrganizationArchived(
  actor: PartnerActor,
  input: { type?: unknown; id?: unknown },
  archived: boolean,
) {
  const db = getPartnerDb();
  if (archived) {
    return db.transaction(async (tx) => {
      const id = requiredId(input.id, "organization id");
      const type = input.type;
      const targetTable = type === "age_group"
        ? "partner_age_groups"
        : type === "group"
          ? "partner_groups"
          : type === "unit"
            ? "partner_units"
            : null;
      if (!targetTable) throw new PartnerError("invalid_request", "Unknown organization type.");
      const target = await tx.get<Row>(`SELECT * FROM ${targetTable} WHERE id = ?`, [id]);
      if (!target) throw new PartnerError("not_found", "Resource not found.", 404);
      await lockOrganizationScopes(tx, [{
        ageGroupId: type === "age_group" ? id : String(target.age_group_id),
        groupId: type === "group" ? id : type === "unit" ? String(target.group_id) : null,
        unitId: type === "unit" ? id : null,
      }]);
      const preview = await organizationArchivePreview(tx, actor, input);
      if (!preview.canArchive) {
        throw new PartnerError(
          "archive_blocked",
          "Review the people, leaders, or invitations shown before archiving.",
          409,
        );
      }
      const archivedAt = now();
      if (preview.type === "age_group") {
        await tx.run(
          "UPDATE partner_units SET archived_at = ?, updated_at = ? WHERE age_group_id = ? AND archived_at IS NULL",
          [archivedAt, archivedAt, preview.id],
        );
        await tx.run(
          "UPDATE partner_groups SET archived_at = ?, updated_at = ? WHERE age_group_id = ? AND archived_at IS NULL",
          [archivedAt, archivedAt, preview.id],
        );
      } else if (preview.type === "group") {
        await tx.run(
          "UPDATE partner_units SET archived_at = ?, updated_at = ? WHERE group_id = ? AND archived_at IS NULL",
          [archivedAt, archivedAt, preview.id],
        );
      }
      const table = preview.type === "age_group"
        ? "partner_age_groups"
        : preview.type === "group"
          ? "partner_groups"
          : "partner_units";
      const changed = await tx.run(
        `UPDATE ${table} SET archived_at = ?, updated_at = ? WHERE id = ? AND archived_at IS NULL`,
        [archivedAt, archivedAt, preview.id],
      );
      if (changed.changes !== 1) {
        throw new PartnerError("stale_organization", "This record changed. Refresh and try again.", 409);
      }
      await audit(
        tx,
        actor.user.id,
        preview.ageGroupId,
        "organization.archive",
        preview.type,
        preview.id,
        null,
        { emptyDescendants: preview.emptyDescendants },
      );
      return {
        ...preview,
        archived: true,
      };
    });
  }
  return db.transaction(async (tx) => {
    const id = requiredId(input.id, "organization id");
    const type = input.type;
    const table = type === "age_group"
      ? "partner_age_groups"
      : type === "group"
        ? "partner_groups"
        : type === "unit"
          ? "partner_units"
          : null;
    if (!table) throw new PartnerError("invalid_request", "Unknown organization type.");
    const row = await tx.get<Row>(`SELECT * FROM ${table} WHERE id = ?`, [id]);
    if (!row) throw new PartnerError("not_found", "Resource not found.", 404);
    if (type !== "unit") requireAdmin(actor);
    if (type === "unit" && !actor.isAppAdmin && !actor.managedGroupIds.includes(String(row.group_id))) {
      throw new PartnerError("not_found", "Resource not found.", 404);
    }
    await lockOrganizationScopes(tx, [{
      ageGroupId: type === "age_group" ? id : String(row.age_group_id),
      groupId: type === "group" ? id : type === "unit" ? String(row.group_id) : null,
      unitId: type === "unit" ? id : null,
    }]);
    const lockedRow = await tx.get<Row>(`SELECT * FROM ${table} WHERE id = ?`, [id]);
    if (!lockedRow) throw new PartnerError("not_found", "Resource not found.", 404);
    if (type === "group") {
      const parent = await tx.get<Row>("SELECT id FROM partner_age_groups WHERE id = ? AND archived_at IS NULL", [lockedRow.age_group_id]);
      if (!parent) throw new PartnerError("restore_blocked", "Restore the parent age group first.", 409);
    }
    if (type === "unit") {
      const parent = await tx.get<Row>("SELECT id FROM partner_groups WHERE id = ? AND archived_at IS NULL", [lockedRow.group_id]);
      if (!parent) throw new PartnerError("restore_blocked", "Restore the parent group first.", 409);
    }
    const restoredAt = now();
    const changed = await tx.run(
      `UPDATE ${table} SET archived_at = NULL, updated_at = ? WHERE id = ? AND archived_at IS NOT NULL`,
      [restoredAt, id],
    );
    if (changed.changes !== 1) {
      throw new PartnerError("stale_organization", "This record changed. Refresh and try again.", 409);
    }
    const ageGroupId = type === "age_group" ? id : String(lockedRow.age_group_id);
    await audit(tx, actor.user.id, ageGroupId, "organization.restore", String(type), id);
    return { id, type, archived: false };
  });
}

export async function getMembers(
  actor: PartnerActor,
  filters: {
    ageGroupId: string;
    groupId?: string;
    unitId?: string;
    includeInactive?: boolean;
    fullIdentity?: boolean;
  }
) {
  requireAgeGroup(actor, filters.ageGroupId);
  const db = getPartnerDb();
  const leaderPlanning = canSchedule(actor, filters.ageGroupId);
  const canManagePeople = leaderPlanning || actor.managedUnitIds.length > 0;
  const managesRequestedIdentityScope = actor.isAppAdmin ||
    Boolean(filters.groupId && actor.managedGroupIds.includes(filters.groupId)) ||
    Boolean(filters.unitId && actor.managedUnitIds.includes(filters.unitId));
  if (filters.fullIdentity && !managesRequestedIdentityScope) {
    throw new PartnerError("not_found", "Resource not found.", 404);
  }
  const params: unknown[] = [filters.ageGroupId];
  let where = "m.age_group_id = ? AND m.active = 1 AND p.active = 1";
  if (filters.includeInactive && canManagePeople) {
    if (actor.isAppAdmin) {
      where = "m.age_group_id = ?";
    } else {
      const manageableScopes: string[] = [];
      if (actor.managedGroupIds.length > 0) {
        manageableScopes.push(
          `(m.group_id IN (${actor.managedGroupIds.map(() => "?").join(",")})
            AND m.role IN ('member', 'unit_leader'))`,
        );
        params.push(...actor.managedGroupIds);
      }
      if (actor.managedUnitIds.length > 0) {
        manageableScopes.push(
          `(m.unit_id IN (${actor.managedUnitIds.map(() => "?").join(",")})
            AND m.role = 'member')`,
        );
        params.push(...actor.managedUnitIds);
      }
      if (manageableScopes.length > 0) {
        where = `m.age_group_id = ?
          AND ((m.active = 1 AND p.active = 1)
            OR (m.active = 0 AND (${manageableScopes.join(" OR ")})))`;
      }
    }
  }
  if (filters.groupId) {
    where += " AND m.group_id = ?";
    params.push(filters.groupId);
  }
  if (filters.unitId && canManagePeople) {
    where += " AND m.unit_id = ?";
    params.push(filters.unitId);
  }
  const rows = await db.all<Row>(
    `SELECT m.id AS membership_id, m.user_id, m.role, m.age_group_id, m.group_id, m.unit_id, m.active,
            p.display_name, p.member_title, p.language, g.name AS group_name, u.name AS unit_name
       FROM partner_memberships m
       JOIN partner_profiles p ON p.id = m.user_id
       JOIN partner_groups g ON g.id = m.group_id
       LEFT JOIN partner_units u ON u.id = m.unit_id
      WHERE ${where}
      ORDER BY g.sort_order, u.sort_order,
        CASE p.member_title
          WHEN 'pastor' THEN 0
          WHEN 'elder' THEN 1
          WHEN 'missionary' THEN 2
          WHEN 'deacon' THEN 3
          WHEN 'brother' THEN 4
          WHEN 'sister' THEN 4
          ELSE 99
        END,
        p.display_name`,
    params
  );
  const compactNames = compactMemberNames(rows.map((row) => ({
    id: String(row.user_id),
    displayName: String(row.display_name),
  })));
  const mayManageRow = (row: Row) => actor.isAppAdmin ||
    (
      actor.managedGroupIds.includes(String(row.group_id)) &&
      (row.role === "member" || row.role === "unit_leader")
    ) ||
    (
      row.role === "member" &&
      row.unit_id &&
      actor.managedUnitIds.includes(String(row.unit_id))
    );
  const manageableUserIds = [...new Set(
    rows.filter(mayManageRow).map((row) => String(row.user_id)),
  )];
  const globalRoleRows = db.dialect === "postgres" && manageableUserIds.length > 0
    ? await db.all<Row>(
      `SELECT user_id, role FROM partner_global_role_appointments
        WHERE user_id IN (${manageableUserIds.map(() => "?").join(",")}) AND ended_at IS NULL`,
      manageableUserIds,
    )
    : [];
  const scopedRoleRows = db.dialect === "postgres" && manageableUserIds.length > 0
    ? await db.all<Row>(
      `SELECT user_id, role, age_group_id, group_id, unit_id
         FROM partner_scoped_role_appointments
        WHERE user_id IN (${manageableUserIds.map(() => "?").join(",")}) AND ended_at IS NULL`,
      manageableUserIds,
    )
    : [];
  const maySeeFullIdentity = Boolean(filters.fullIdentity && managesRequestedIdentityScope);
  return {
    members: rows.map((row) => ({
      id: row.user_id,
      displayName: maySeeFullIdentity
        ? row.display_name
        : compactNames.get(String(row.user_id)) ?? row.display_name,
      title: cleanMemberTitle(row.member_title, false),
      status: truthy(row.active) ? "active" : "inactive",
      group: { id: row.group_id, name: row.group_name },
      ...(mayManageRow(row)
        ? {
          membershipId: row.membership_id,
          role: row.role,
          placement: {
            ageGroupId: row.age_group_id,
            groupId: row.group_id,
            unitId: row.unit_id ?? null,
          },
          globalRoles: globalRoleRows
            .filter((role) => role.user_id === row.user_id)
            .map((role) => role.role),
          scopedRoles: scopedRoleRows
            .filter((role) => role.user_id === row.user_id)
            .map((role) => ({
              role: role.role,
              ageGroupId: role.age_group_id,
              groupId: role.group_id,
              unitId: role.unit_id ?? null,
            })),
          unit: row.unit_id ? { id: row.unit_id, name: row.unit_name } : null,
          language: row.language,
        }
        : {}),
    })),
  };
}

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

export async function replaceLeader(actor: PartnerActor, input: Row) {
  const appointmentId = requiredId(input.appointmentId, "appointment");
  const db = getPartnerDb();
  const appointment = await db.get<Row>(
    "SELECT * FROM partner_leader_appointments WHERE id = ? AND ended_at IS NULL",
    [appointmentId]
  );
  if (!appointment) throw new PartnerError("not_found", "Resource not found.", 404);
  if (appointment.role === "group_leader") requireAdmin(actor);
  if (
    appointment.role === "unit_leader" &&
    !actor.isAppAdmin &&
    !actor.managedGroupIds.includes(String(appointment.group_id))
  ) throw new PartnerError("not_found", "Resource not found.", 404);
  return db.transaction((tx) => createInvitationRecord(
    tx,
    actor,
    {
      role: appointment.role as PartnerRole,
      ageGroupId: String(appointment.age_group_id),
      groupId: String(appointment.group_id),
      unitId: appointment.unit_id ? String(appointment.unit_id) : null,
    },
    typeof input.recipientLabel === "string" ? input.recipientLabel : null,
    cleanMemberTitle(input.recipientTitle),
    Number(input.expiresInHours ?? DEFAULT_INVITE_HOURS),
    {
      primary: appointmentId,
      group: null,
      unit: null,
    },
    {
      appAdmin: false,
      groupLeader: appointment.role === "group_leader",
      unitLeader: appointment.role === "unit_leader",
    },
    normalizeInvitationContacts({ email: input.email, phone: input.phone }),
  ));
}

export async function listGlobalRoles(actor: PartnerActor) {
  requireAdmin(actor);
  const rows = await getPartnerDb().all<Row>(
    `SELECT appointment.id, appointment.user_id, appointment.role,
            appointment.supervising_overseer_appointment_id,
            appointment.started_at, profile.display_name,
            supervisor_profile.display_name AS supervisor_name
       FROM partner_global_role_appointments appointment
       JOIN partner_profiles profile ON profile.id = appointment.user_id
       LEFT JOIN partner_global_role_appointments supervisor
         ON supervisor.id = appointment.supervising_overseer_appointment_id
       LEFT JOIN partner_profiles supervisor_profile
         ON supervisor_profile.id = supervisor.user_id
      WHERE appointment.ended_at IS NULL
      ORDER BY appointment.role, profile.display_name`,
  );
  return {
    appointments: rows.map((row) => ({
      id: row.id,
      userId: row.user_id,
      displayName: row.display_name,
      role: row.role,
      supervisorAppointmentId: row.supervising_overseer_appointment_id ?? null,
      supervisorName: row.supervisor_name ?? null,
      startedAt: row.started_at,
    })),
  };
}

export async function listModuleGrants(actor: PartnerActor) {
  requireAdmin(actor);
  const db = getPartnerDb();
  await requireModuleGrantsTable(db);
  const catalog = await activeModuleCatalog(db) ?? [...DEFAULT_MODULE_CATALOG];
  const denialsAvailable = await moduleDenialsAvailable(db);

  const emailColumns = db.dialect === "postgres"
    ? "p.email_masked, p.email_verified_at,"
    : "NULL AS email_masked,";
  const appAdminExpression = db.dialect === "postgres"
    ? `EXISTS (
          SELECT 1 FROM partner_global_role_appointments app_role
           WHERE app_role.user_id = p.id
             AND app_role.role = 'app_admin'
             AND app_role.ended_at IS NULL
        )`
    : "m.role = 'app_admin'";
  const profiles = await db.all<Row>(
    `SELECT p.id, p.display_name, ${emailColumns}
            m.role, m.age_group_id, m.group_id, m.unit_id,
            g.name AS group_name, u.name AS unit_name,
            ${appAdminExpression} AS is_app_admin
       FROM partner_profiles p
       LEFT JOIN partner_memberships m
         ON m.user_id = p.id AND m.active = 1
       LEFT JOIN partner_groups g ON g.id = m.group_id
       LEFT JOIN partner_units u ON u.id = m.unit_id
      WHERE p.active = 1 AND p.deleted_at IS NULL
      ORDER BY p.display_name, p.id`,
  );
  const grants = await db.all<Row>(
    `SELECT id, user_id, module, started_at, grant_reason
      FROM partner_module_grants
      WHERE started_at <= CURRENT_TIMESTAMP AND ended_at IS NULL
      ORDER BY started_at, id`,
  );
  const denials = denialsAvailable
    ? await db.all<Row>(
      `SELECT id, user_id, module, started_at, denial_reason
         FROM partner_module_denials
        WHERE started_at <= CURRENT_TIMESTAMP AND ended_at IS NULL
        ORDER BY started_at, id`,
    )
    : [];
  const catalogByKey = new Map(catalog.map((entry) => [entry.key, entry]));
  const emptyGrantSlots = (): Record<string, ModuleGrantView | null> => {
    const slots: Record<string, ModuleGrantView | null> = {};
    for (const entry of catalog) slots[entry.key] = null;
    return slots;
  };
  const grantsByUser = new Map<string, Record<string, ModuleGrantView | null>>();
  const denialsByUser = new Map<string, Record<string, ModuleDenialView | null>>();
  for (const grant of grants) {
    const userId = String(grant.user_id);
    const moduleName = grant.module;
    if (!isModuleCatalogKey(moduleName)) continue;
    if (!catalogByKey.has(moduleName)) continue;
    const current = grantsByUser.get(userId) ?? emptyGrantSlots();
    current[moduleName] = moduleGrantView(grant);
    grantsByUser.set(userId, current);
  }
  for (const denial of denials) {
    const userId = String(denial.user_id);
    const moduleName = denial.module;
    if (!isModuleCatalogKey(moduleName) || !catalogByKey.has(moduleName)) continue;
    const current = denialsByUser.get(userId) ?? {};
    current[moduleName] = moduleDenialView(denial);
    denialsByUser.set(userId, current);
  }

  return {
    viewerUserId: actor.user.id,
    members: profiles.map((profile) => {
      const isAppAdmin = truthy(profile.is_app_admin);
      const role = isAppAdmin ? "app_admin" : profile.role ? String(profile.role) : null;
      const groupName = profile.group_name ? String(profile.group_name) : null;
      const unitName = profile.unit_name ? String(profile.unit_name) : null;
      const access = grantsByUser.get(String(profile.id)) ?? emptyGrantSlots();
      const denial = denialsByUser.get(String(profile.id)) ?? {};
      return {
        id: String(profile.id),
        displayName: String(profile.display_name),
        role,
        placementLabel: groupName
          ? `${groupName}${unitName ? ` · ${unitName}` : ""}`
          : "No roster placement",
        isAppAdmin,
        emailMasked: profile.email_masked ? String(profile.email_masked) : null,
        // The legacy SQLite schema predates open email registration and has no
        // email columns. Those accounts are compatibility-verified.
        emailVerified: db.dialect === "sqlite" || Boolean(profile.email_verified_at),
        grants: access,
        denials: Object.fromEntries(
          catalog.map((entry) => [entry.key, denial[entry.key] ?? null]),
        ),
      };
    }),
    modules: catalog.map((entry) => ({
      ...entry,
      canActivate: canActivateModuleCatalogEntry(entry),
    })),
  };
}

async function setLegacyModuleGrantDuringCatalogMigration(
  db: PartnerSql,
  actor: PartnerActor,
  input: { userId: string; moduleName: string; enabled: boolean; reason: string },
) {
  if (input.moduleName !== "worship" && input.moduleName !== "rooms") {
    throw new PartnerError("module_not_found", "That module is not available before the catalog migration.", 404);
  }
  return db.transaction(async (tx) => {
    await lockUserAuthority(tx, input.userId);
    // Legacy SQLite has no email verification column, so verified-only enforcement is PostgreSQL.
    const profile = await tx.get<Row>(
      tx.dialect === "postgres"
        ? `SELECT id, email_verified_at FROM partner_profiles
            WHERE id = ? AND active = 1 AND deleted_at IS NULL FOR UPDATE`
        : `SELECT id FROM partner_profiles
            WHERE id = ? AND active = 1 AND deleted_at IS NULL`,
      [input.userId],
    );
    if (!profile) throw new PartnerError("not_found", "Resource not found.", 404);
    if (input.enabled && tx.dialect === "postgres" && !profile.email_verified_at) {
      throw new PartnerError(
        UNVERIFIED_MODULE_GRANT_ERROR.code,
        UNVERIFIED_MODULE_GRANT_ERROR.message,
        UNVERIFIED_MODULE_GRANT_ERROR.status,
      );
    }
    const current = await tx.get<Row>(
      `SELECT id, user_id, module, started_at, grant_reason
         FROM partner_module_grants
        WHERE user_id = ? AND module = ?
          AND started_at <= CURRENT_TIMESTAMP AND ended_at IS NULL${tx.dialect === "postgres" ? " FOR UPDATE" : ""}`,
      [input.userId, input.moduleName],
    );
    if (input.enabled && current) {
      return {
        userId: input.userId,
        module: input.moduleName,
        enabled: true,
        changed: false,
        grant: moduleGrantView(current),
        denial: null,
        suppressedSources: [],
      };
    }
    if (!input.enabled && !current) {
      return {
        userId: input.userId,
        module: input.moduleName,
        enabled: false,
        changed: false,
        grant: null,
        denial: null,
        suppressedSources: [],
      };
    }
    const authorityTime = await databaseNow(tx);
    if (input.enabled) {
      const grantId = newId("mgt");
      await tx.run(
        `INSERT INTO partner_module_grants
          (id, user_id, module, started_at, granted_by_user_id, grant_reason, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [grantId, input.userId, input.moduleName, authorityTime, actor.user.id, input.reason, authorityTime],
      );
      await audit(tx, actor.user.id, null, "module_grant.grant", "module_grant", grantId, null, {
        userId: input.userId,
        module: input.moduleName,
        startedAt: authorityTime,
        reason: input.reason,
        migrationCompatibility: true,
      });
      return {
        userId: input.userId,
        module: input.moduleName,
        enabled: true,
        changed: true,
        grant: { id: grantId, startedAt: authorityTime, grantReason: input.reason },
        denial: null,
        suppressedSources: [],
      };
    }
    const ended = await tx.run(
      `UPDATE partner_module_grants
          SET ended_at = ?, ended_by_user_id = ?, ending_reason = ?
        WHERE id = ? AND ended_at IS NULL`,
      [authorityTime, actor.user.id, input.reason, current?.id],
    );
    if (ended.changes !== 1) {
      throw new PartnerError("stale_module_grant", "This access changed. Refresh and try again.", 409);
    }
    await audit(tx, actor.user.id, null, "module_grant.end", "module_grant", String(current?.id), {
      userId: input.userId,
      module: input.moduleName,
      startedAt: current?.started_at,
      reason: current?.grant_reason ?? null,
    }, {
      userId: input.userId,
      module: input.moduleName,
      endedAt: authorityTime,
      reason: input.reason,
      migrationCompatibility: true,
    });
    return {
      userId: input.userId,
      module: input.moduleName,
      enabled: false,
      changed: true,
      grant: null,
      denial: null,
      suppressedSources: ["direct_grant"],
    };
  });
}

export async function setModuleGrant(actor: PartnerActor, input: Row) {
  requireAdmin(actor);
  const userId = requiredId(input.userId, "person");
  const moduleName = typeof input.module === "string" ? input.module : "";
  const enabled = input.enabled;
  const reason = typeof input.reason === "string" ? input.reason.trim().slice(0, 500) : "";
  if (!isModuleCatalogKey(moduleName) || typeof enabled !== "boolean" || reason.length < 2) {
    throw new PartnerError(
      "invalid_request",
      "Choose a catalog module and record why the access is changing.",
    );
  }

  const db = getPartnerDb();
  await requireModuleGrantsTable(db);
  const catalog = await activeModuleCatalog(db);
  if (!catalog) {
    return setLegacyModuleGrantDuringCatalogMigration(db, actor, {
      userId,
      moduleName,
      enabled,
      reason,
    });
  }
  await requireModuleDenialsTable(db);
  return db.transaction(async (tx) => {
    await lockUserAuthority(tx, userId);
    // Legacy SQLite has no email verification column, so verified-only enforcement is PostgreSQL.
    const profile = await tx.get<Row>(
      tx.dialect === "postgres"
        ? `SELECT id, email_verified_at FROM partner_profiles
            WHERE id = ? AND active = 1 AND deleted_at IS NULL FOR UPDATE`
        : `SELECT id FROM partner_profiles
            WHERE id = ? AND active = 1 AND deleted_at IS NULL`,
      [userId],
    );
    if (!profile) throw new PartnerError("not_found", "Resource not found.", 404);
    const catalogRow = await tx.get<Row>(
      `SELECT module_key, display_name, description, route, icon_key, status,
              access_policy, sort_order, created_at, updated_at, archived_at, pre_archive_status
         FROM partner_module_catalog
        WHERE module_key = ?${tx.dialect === "postgres" ? " FOR UPDATE" : ""}`,
      [moduleName],
    );
    if (!catalogRow) {
      throw new PartnerError("module_not_found", "That module is not in the catalog.", 404);
    }
    const catalogEntry = mapModuleCatalogRow(catalogRow);
    if (enabled && !canActivateModuleCatalogEntry(catalogEntry)) {
      throw new PartnerError(
        "module_not_active",
        "That module is not available for private access.",
        409,
      );
    }
    if (enabled && tx.dialect === "postgres" && !profile.email_verified_at) {
      throw new PartnerError(
        UNVERIFIED_MODULE_GRANT_ERROR.code,
        UNVERIFIED_MODULE_GRANT_ERROR.message,
        UNVERIFIED_MODULE_GRANT_ERROR.status,
      );
    }
    const authorityTime = await databaseNow(tx);

    const current = await tx.get<Row>(
      `SELECT id, user_id, module, started_at, grant_reason
         FROM partner_module_grants
         WHERE user_id = ? AND module = ?
           AND started_at <= CURRENT_TIMESTAMP AND ended_at IS NULL${tx.dialect === "postgres" ? " FOR UPDATE" : ""}`,
      [userId, moduleName],
    );
    const currentDenial = await tx.get<Row>(
      `SELECT id, user_id, module, started_at, denial_reason
         FROM partner_module_denials
        WHERE user_id = ? AND module = ?
          AND started_at <= CURRENT_TIMESTAMP AND ended_at IS NULL${tx.dialect === "postgres" ? " FOR UPDATE" : ""}`,
      [userId, moduleName],
    );

    if (enabled) {
      let changed = false;
      let grant = current ? moduleGrantView(current) : null;
      if (!current) {
        const grantId = newId("mgt");
        const startedAt = authorityTime;
        await tx.run(
          `INSERT INTO partner_module_grants
            (id, user_id, module, started_at, granted_by_user_id, grant_reason, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [grantId, userId, moduleName, startedAt, actor.user.id, reason, startedAt],
        );
        grant = { id: grantId, startedAt, grantReason: reason };
        changed = true;
        await audit(tx, actor.user.id, null, "module_grant.grant", "module_grant", grantId, null, {
          userId,
          module: moduleName,
          startedAt,
          reason,
        });
      }
      if (currentDenial) {
        const endedAt = authorityTime;
        const cleared = await tx.run(
          `UPDATE partner_module_denials
              SET ended_at = ?, ended_by_user_id = ?, ending_reason = ?, updated_at = ?
            WHERE id = ? AND ended_at IS NULL`,
          [endedAt, actor.user.id, reason, endedAt, currentDenial.id],
        );
        if (cleared.changes !== 1) {
          throw new PartnerError("stale_module_denial", "This access changed. Refresh and try again.", 409);
        }
        changed = true;
        await audit(
          tx,
          actor.user.id,
          null,
          "module_denial.clear",
          "module_denial",
          String(currentDenial.id),
          { userId, module: moduleName, denialReason: currentDenial.denial_reason ?? null },
          { userId, module: moduleName, endedAt, reason },
        );
      }
      return {
        userId,
        module: moduleName,
        enabled: true,
        changed,
        grant,
        denial: null,
        suppressedSources: [],
      };
    }

    const appAdminSource = await tx.get<Row>(
      `SELECT 1 AS present
         FROM partner_global_role_appointments
        WHERE user_id = ? AND role = 'app_admin'
          AND started_at <= CURRENT_TIMESTAMP AND ended_at IS NULL
        LIMIT 1`,
      [userId],
    );
    const worshipMembershipSource = moduleName === "worship"
      ? await tx.get<Row>(
        `SELECT 1 AS present
           FROM worship_department_memberships
          WHERE user_id = ?
            AND started_at <= CURRENT_TIMESTAMP AND ended_at IS NULL
          LIMIT 1`,
        [userId],
      )
      : undefined;
    const suppressedSources: string[] = [];
    if (appAdminSource) suppressedSources.push("administrator");
    if (current) suppressedSources.push("direct_grant");
    if (worshipMembershipSource) suppressedSources.push("worship_department_membership");

    let changed = false;
    const endedAt = authorityTime;
    if (current) {
      const ended = await tx.run(
        `UPDATE partner_module_grants
            SET ended_at = ?, ended_by_user_id = ?, ending_reason = ?
          WHERE id = ? AND ended_at IS NULL`,
        [endedAt, actor.user.id, reason, current.id],
      );
      if (ended.changes !== 1) {
        throw new PartnerError("stale_module_grant", "This access changed. Refresh and try again.", 409);
      }
      changed = true;
      await audit(tx, actor.user.id, null, "module_grant.end", "module_grant", String(current.id), {
        userId,
        module: moduleName,
        startedAt: current.started_at,
        reason: current.grant_reason ?? null,
      }, {
        userId,
        module: moduleName,
        endedAt,
        reason,
      });
    }

    let denial: ModuleDenialView;
    if (currentDenial) {
      const updated = await tx.run(
        `UPDATE partner_module_denials
            SET denied_by_user_id = ?, denial_reason = ?, updated_at = ?
          WHERE id = ? AND ended_at IS NULL`,
        [actor.user.id, reason, endedAt, currentDenial.id],
      );
      if (updated.changes !== 1) {
        throw new PartnerError("stale_module_denial", "This access changed. Refresh and try again.", 409);
      }
      denial = {
        id: String(currentDenial.id),
        startedAt: String(currentDenial.started_at),
        denialReason: reason,
      };
      changed = true;
      await audit(
        tx,
        actor.user.id,
        null,
        "module_denial.update",
        "module_denial",
        String(currentDenial.id),
        { userId, module: moduleName, denialReason: currentDenial.denial_reason ?? null },
        { userId, module: moduleName, denialReason: reason },
      );
    } else {
      const denialId = newId("mdn");
      await tx.run(
        `INSERT INTO partner_module_denials
          (id, user_id, module, started_at, denied_by_user_id, denial_reason, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [denialId, userId, moduleName, endedAt, actor.user.id, reason, endedAt, endedAt],
      );
      denial = { id: denialId, startedAt: endedAt, denialReason: reason };
      changed = true;
      await audit(tx, actor.user.id, null, "module_denial.create", "module_denial", denialId, null, {
        userId,
        module: moduleName,
        startedAt: endedAt,
        reason,
      });
    }
    return {
      userId,
      module: moduleName,
      enabled: false,
      changed,
      grant: null,
      denial,
      suppressedSources,
    };
  });
}

function moduleCatalogKey(value: unknown): string {
  if (typeof value !== "string" || !/^[a-z][a-z0-9_]{1,63}$/.test(value)) {
    throw new PartnerError("invalid_request", "Module key must use lowercase letters, numbers, and underscores.");
  }
  return value;
}

function moduleCatalogText(value: unknown, label: string, minimum: number, maximum: number): string {
  if (typeof value !== "string") {
    throw new PartnerError("invalid_request", `${label} is required.`);
  }
  const text = value.trim();
  if (text.length < minimum || text.length > maximum) {
    throw new PartnerError("invalid_request", `${label} must be between ${minimum} and ${maximum} characters.`);
  }
  return text;
}

function moduleCatalogIconKey(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const iconKey = moduleCatalogText(value, "Module icon key", 1, 80);
  if (!(APPROVED_MODULE_ICON_KEYS as readonly string[]).includes(iconKey)) {
    throw new PartnerError("invalid_request", "Choose an approved module icon.");
  }
  return iconKey;
}

function moduleCatalogRoute(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (
    typeof value !== "string" ||
    value.length > 200 ||
    !/^\/(?!\/)[A-Za-z0-9_./-]*$/.test(value)
  ) {
    throw new PartnerError("invalid_request", "Module route must be a local path.");
  }
  return value;
}

function moduleCatalogStatus(value: unknown, fallback: "active" | "coming_soon" | "archived" = "coming_soon") {
  if (value === undefined) return fallback;
  if (value !== "active" && value !== "coming_soon" && value !== "archived") {
    throw new PartnerError("invalid_request", "Choose active, coming soon, or archived for the module status.");
  }
  return value;
}

function moduleCatalogAccessPolicy(value: unknown, fallback: "private" | "public" = "private") {
  if (value === undefined) return fallback;
  if (value !== "private" && value !== "public") {
    throw new PartnerError("invalid_request", "Choose private or public for the module access policy.");
  }
  return value;
}

function moduleCatalogSortOrder(value: unknown, fallback = 0): number {
  if (value === undefined) return fallback;
  const sortOrder = typeof value === "number" ? value : Number(value);
  if (!Number.isInteger(sortOrder) || sortOrder < 0 || sortOrder > 100_000) {
    throw new PartnerError("invalid_request", "Module order must be a whole number from 0 to 100000.");
  }
  return sortOrder;
}

function moduleCatalogResponse(entry: ModuleCatalogEntry) {
  return { ...entry, canActivate: canActivateModuleCatalogEntry(entry) };
}

export async function listModuleCatalog(actor: PartnerActor) {
  requireAdmin(actor);
  const db = getPartnerDb();
  await requireModuleCatalogTable(db);
  const rows = await db.all<Row>(
    `SELECT module_key, display_name, description, route, icon_key, status,
            access_policy, sort_order, created_at, updated_at, archived_at, pre_archive_status
       FROM partner_module_catalog
      ORDER BY sort_order, module_key`,
  );
  return {
    viewerUserId: actor.user.id,
    modules: rows.map(mapModuleCatalogRow).map(moduleCatalogResponse),
  };
}

export async function createModuleCatalogEntry(actor: PartnerActor, input: Row) {
  requireAdmin(actor);
  const key = moduleCatalogKey(input.moduleKey ?? input.key);
  const displayName = moduleCatalogText(input.displayName ?? input.name, "Module name", 2, 120);
  const description = moduleCatalogText(input.description ?? "", "Module description", 0, 500);
  const route = moduleCatalogRoute(input.route ?? input.internalRoute);
  const iconKey = moduleCatalogIconKey(input.iconKey);
  const status = moduleCatalogStatus(input.status);
  const accessPolicy = moduleCatalogAccessPolicy(input.accessPolicy);
  const sortOrder = moduleCatalogSortOrder(input.sortOrder ?? input.order);
  const proposed = {
    key,
    displayName,
    description,
    route,
    iconKey,
    status,
    accessPolicy,
    sortOrder,
  };
  if (
    status === "active" &&
    (MODULE_CATALOG_KEYS as readonly string[]).includes(key) &&
    !canActivateModuleCatalogEntry(proposed)
  ) {
    throw new PartnerError(
      "module_route_unavailable",
      "An active module must use its exact registered private route.",
      409,
    );
  }
  const db = getPartnerDb();
  await requireModuleCatalogTable(db);
  return db.transaction(async (tx) => {
    const existing = await tx.get<Row>(
      `SELECT module_key FROM partner_module_catalog
        WHERE module_key = ?${tx.dialect === "postgres" ? " FOR UPDATE" : ""}`,
      [key],
    );
    if (existing) throw new PartnerError("duplicate_module", "That module key already exists.", 409);
    const createdAt = now();
    try {
      await tx.run(
        `INSERT INTO partner_module_catalog
          (module_key, display_name, description, route, icon_key, status,
           access_policy, sort_order, created_at, updated_at, archived_at, pre_archive_status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          key,
          displayName,
          description,
          route,
          iconKey,
          status,
          accessPolicy,
          sortOrder,
          createdAt,
          createdAt,
          status === "archived" ? createdAt : null,
          status === "archived" ? "coming_soon" : null,
        ],
      );
    } catch (error) {
      const code = typeof error === "object" && error !== null && "code" in error
        ? String((error as { code?: unknown }).code)
        : "";
      const constraint = typeof error === "object" && error !== null && "constraint" in error
        ? String((error as { constraint?: unknown }).constraint)
        : "";
      if (code === "23505" || constraint === "partner_module_catalog_pkey") {
        throw new PartnerError("duplicate_module", "That module key already exists.", 409);
      }
      throw error;
    }
    await audit(tx, actor.user.id, null, "module_catalog.create", "module_catalog", key, null, {
      key,
      status,
      route,
    });
    const row = await tx.get<Row>(
      `SELECT module_key, display_name, description, route, icon_key, status,
              access_policy, sort_order, created_at, updated_at, archived_at, pre_archive_status
         FROM partner_module_catalog WHERE module_key = ?`,
      [key],
    );
    if (!row) throw new PartnerError("internal_error", "The module could not be read after creation.", 500);
    return moduleCatalogResponse(mapModuleCatalogRow(row));
  });
}

export async function updateModuleCatalogEntry(
  actor: PartnerActor,
  input: Row,
  options: { restoreArchivedState?: boolean } = {},
) {
  requireAdmin(actor);
  if (
    typeof input.key === "string" &&
    typeof input.moduleKey === "string" &&
    input.key !== input.moduleKey
  ) {
    throw new PartnerError("immutable_module_key", "Module keys cannot be changed.", 409);
  }
  const key = moduleCatalogKey(input.key ?? input.moduleKey);
  const db = getPartnerDb();
  await requireModuleCatalogTable(db);
  return db.transaction(async (tx) => {
    const currentRow = await tx.get<Row>(
      `SELECT module_key, display_name, description, route, icon_key, status,
              access_policy, sort_order, created_at, updated_at, archived_at, pre_archive_status
         FROM partner_module_catalog
        WHERE module_key = ?${tx.dialect === "postgres" ? " FOR UPDATE" : ""}`,
      [key],
    );
    if (!currentRow) throw new PartnerError("module_not_found", "That module is not in the catalog.", 404);
    const current = mapModuleCatalogRow(currentRow);
    const has = (name: string) => Object.prototype.hasOwnProperty.call(input, name);
    const nextDisplayName = has("displayName") || has("name")
      ? moduleCatalogText(input.displayName ?? input.name, "Module name", 2, 120)
      : current.displayName;
    const nextDescription = has("description")
      ? moduleCatalogText(input.description, "Module description", 0, 500)
      : current.description;
    const nextRoute = has("route") || has("internalRoute")
      ? moduleCatalogRoute(input.route ?? input.internalRoute)
      : current.route;
    const nextIconKey = has("iconKey")
      ? moduleCatalogIconKey(input.iconKey)
      : current.iconKey;
    const nextStatus = options.restoreArchivedState
      ? current.status === "archived"
        ? current.preArchiveStatus ?? "coming_soon"
        : current.status
      : has("status")
        ? moduleCatalogStatus(input.status, current.status)
        : current.status;
    const nextAccessPolicy = has("accessPolicy")
      ? moduleCatalogAccessPolicy(input.accessPolicy, current.accessPolicy)
      : current.accessPolicy;
    const nextSortOrder = has("sortOrder") || has("order")
      ? moduleCatalogSortOrder(input.sortOrder ?? input.order, current.sortOrder)
      : current.sortOrder;
    const isProtectedBuiltInModule = (MODULE_CATALOG_KEYS as readonly string[]).includes(key);
    if (nextStatus === "active" && isProtectedBuiltInModule && !canActivateModuleCatalogEntry({
      ...current,
      route: nextRoute,
      status: nextStatus,
      accessPolicy: nextAccessPolicy,
    })) {
      throw new PartnerError(
        "module_route_unavailable",
        "An active module must use its exact registered private route.",
        409,
      );
    }
    const updatedAt = now();
    const nextPreArchiveStatus = nextStatus === "archived"
      ? current.status === "archived"
        ? current.preArchiveStatus ?? "coming_soon"
        : current.status
      : null;
    await tx.run(
      `UPDATE partner_module_catalog
          SET display_name = ?, description = ?, route = ?, icon_key = ?, status = ?,
              access_policy = ?, sort_order = ?, updated_at = ?, archived_at = ?,
              pre_archive_status = ?
        WHERE module_key = ?`,
      [
        nextDisplayName,
        nextDescription,
        nextRoute,
        nextIconKey,
        nextStatus,
        nextAccessPolicy,
        nextSortOrder,
        updatedAt,
        nextStatus === "archived" ? (current.archivedAt ?? updatedAt) : null,
        nextPreArchiveStatus,
        key,
      ],
    );
    await audit(tx, actor.user.id, null, "module_catalog.update", "module_catalog", key, {
      status: current.status,
      route: current.route,
    }, {
      status: nextStatus,
      route: nextRoute,
    });
    const row = await tx.get<Row>(
      `SELECT module_key, display_name, description, route, icon_key, status,
              access_policy, sort_order, created_at, updated_at, archived_at, pre_archive_status
         FROM partner_module_catalog WHERE module_key = ?`,
      [key],
    );
    if (!row) throw new PartnerError("internal_error", "The module could not be read after update.", 500);
    return moduleCatalogResponse(mapModuleCatalogRow(row));
  });
}

export async function archiveModule(actor: PartnerActor, input: Row) {
  return updateModuleCatalogEntry(actor, {
    key: input.key ?? input.moduleKey,
    status: "archived",
  });
}

export async function restoreModule(actor: PartnerActor, input: Row) {
  return updateModuleCatalogEntry(actor, {
    key: input.key ?? input.moduleKey,
  }, { restoreArchivedState: true });
}

export async function appointGlobalRole(actor: PartnerActor, input: Row) {
  requireAdmin(actor);
  const userId = requiredId(input.userId, "person");
  const role = String(input.role ?? "");
  const reason = typeof input.reason === "string" ? input.reason.trim().slice(0, 500) : "";
  const supervisorAppointmentId = input.supervisorAppointmentId
    ? requiredId(input.supervisorAppointmentId, "overseer appointment")
    : null;
  if (
    !["app_admin", "overseer", "assistant_overseer"].includes(role) ||
    reason.length < 2 ||
    (role === "assistant_overseer" && !supervisorAppointmentId) ||
    (role !== "assistant_overseer" && supervisorAppointmentId)
  ) {
    throw new PartnerError("invalid_request", "Choose a global role and record the appointment reason.");
  }
  const db = getPartnerDb();
  if (db.dialect !== "postgres") {
    throw new PartnerError("postgres_required", "Global appointments require the pilot database.", 503);
  }
  const discoveredProfile = await db.get<Row>(
    `SELECT id, display_name, active, lifecycle_state, lifecycle_version,
            account_revision, auth_generation, deleted_at, auth_locked_at,
            transfer_in_progress
       FROM partner_profiles WHERE id = ?`,
    [userId],
  );
  if (!discoveredProfile) throw new PartnerError("not_found", "Resource not found.", 404);
  const discoveredSupervisor = supervisorAppointmentId
    ? await db.get<Row>(
      `SELECT id, user_id, role, supervising_overseer_appointment_id,
              started_at, ended_at
         FROM partner_global_role_appointments WHERE id = ?`,
      [supervisorAppointmentId],
    )
    : undefined;
  const affectedUserIds = [actor.user.id, userId, String(discoveredSupervisor?.user_id ?? "")];
  return withPassedTransactionContext(db, async (tx) => {
    await acquireCanonicalAuthorityLocks(tx, {
      userIds: affectedUserIds,
      needsAppAdminQuorum: true,
    });
    const actorAuthority = await revalidateCurrentSession(tx, {
      sessionId: actor.sessionId,
      actorUserId: actor.user.id,
      requireAppAdmin: true,
    });
    const profile = await tx.get<Row>(
      `SELECT id, display_name, active, lifecycle_state, lifecycle_version,
              account_revision, auth_generation, deleted_at, auth_locked_at,
              transfer_in_progress
         FROM partner_profiles WHERE id = ? FOR UPDATE`,
      [userId],
    );
    if (!profile || String(profile.display_name) !== String(discoveredProfile.display_name)
      || Number(profile.active) !== 1 || String(profile.lifecycle_state) !== "operational"
      || profile.deleted_at !== null || profile.auth_locked_at !== null
      || Boolean(profile.transfer_in_progress)
      || Number(profile.lifecycle_version) !== Number(discoveredProfile.lifecycle_version)
      || Number(profile.account_revision) !== Number(discoveredProfile.account_revision)
      || Number(profile.auth_generation) !== Number(discoveredProfile.auth_generation)) {
      throw new PartnerError("stale_profile", "This account changed. Refresh before appointing a role.", 409);
    }
    if (supervisorAppointmentId) {
      const supervisor = await tx.get<Row>(
        `SELECT id, user_id, role, supervising_overseer_appointment_id,
                started_at, ended_at
           FROM partner_global_role_appointments WHERE id = ? FOR UPDATE`,
        [supervisorAppointmentId],
      );
      if (!supervisor || !discoveredSupervisor
        || String(supervisor.user_id) !== String(discoveredSupervisor.user_id)
        || String(supervisor.role) !== String(discoveredSupervisor.role)
        || String(supervisor.started_at) !== String(discoveredSupervisor.started_at)
        || supervisor.ended_at !== discoveredSupervisor.ended_at
        || supervisor.role !== "overseer" || supervisor.ended_at !== null) {
        throw new PartnerError("invalid_supervisor", "Choose an active overseer.");
      }
    }
    if (!actorAuthority.isAppAdmin) {
      throw new PartnerError("admin_required", "Administrator access is required.", 403);
    }
    const id = newId("gra");
    const startedAt = now();
    try {
      await tx.run(
        `INSERT INTO partner_global_role_appointments
          (id, user_id, role, supervising_overseer_appointment_id, started_at,
           appointed_by_user_id, appointment_reason)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [id, userId, role, supervisorAppointmentId, startedAt, actor.user.id, reason],
      );
    } catch {
      throw new PartnerError("appointment_conflict", "This person already has that active role.", 409);
    }
    await audit(tx, actor.user.id, null, "global_role.appoint", "global_role", id, null, {
      userId,
      role,
      supervisorAppointmentId,
      reason,
    });
    return { id, userId, displayName: profile.display_name, role, supervisorAppointmentId, startedAt };
  });
}

export async function endGlobalRole(
  actor: PartnerActor,
  appointmentIdValue: unknown,
  input: Row,
) {
  requireAdmin(actor);
  const appointmentId = requiredId(appointmentIdValue, "global appointment");
  const reason = typeof input.reason === "string" ? input.reason.trim().slice(0, 500) : "";
  if (reason.length < 2) throw new PartnerError("reason_required", "Record why the appointment is ending.");
  const db = getPartnerDb();
  if (db.dialect !== "postgres") {
    throw new PartnerError("postgres_required", "Global appointments require the pilot database.", 503);
  }
  const discovered = await db.get<Row>(
    `SELECT id, user_id, role, supervising_overseer_appointment_id,
            started_at, ended_at
       FROM partner_global_role_appointments WHERE id = ?`,
    [appointmentId],
  );
  if (!discovered || discovered.ended_at !== null) {
    throw new PartnerError("not_found", "Resource not found.", 404);
  }
  return withPassedTransactionContext(db, async (tx) => {
    await acquireCanonicalAuthorityLocks(tx, {
      userIds: [actor.user.id, String(discovered.user_id)],
      needsAppAdminQuorum: true,
    });
    const actorAuthority = await revalidateCurrentSession(tx, {
      sessionId: actor.sessionId,
      actorUserId: actor.user.id,
      requireAppAdmin: true,
    });
    if (!actorAuthority.isAppAdmin) {
      throw new PartnerError("admin_required", "Administrator access is required.", 403);
    }
    const appointment = await tx.get<Row>(
      `SELECT id, user_id, role, supervising_overseer_appointment_id,
              started_at, ended_at
         FROM partner_global_role_appointments WHERE id = ?
           AND ended_at IS NULL FOR UPDATE`,
      [appointmentId],
    );
    if (!appointment || String(appointment.user_id) !== String(discovered.user_id)
      || String(appointment.role) !== String(discovered.role)
      || String(appointment.supervising_overseer_appointment_id ?? "")
        !== String(discovered.supervising_overseer_appointment_id ?? "")
      || String(appointment.started_at) !== String(discovered.started_at)
      || appointment.ended_at !== discovered.ended_at) {
      throw new PartnerError("stale_appointment", "This appointment already changed.", 409);
    }
    if (appointment.role === "app_admin") {
      try {
        await assertLastAdminQuorum(tx, { removingUserId: String(appointment.user_id) });
      } catch (error) {
        const mapped = mapLastAdminError(error);
        if (mapped) throw mapped;
        throw error;
      }
    }
    const endedAt = now();
    let ended: SqlRunResult;
    try {
      ended = await tx.run(
        `UPDATE partner_global_role_appointments
            SET ended_at = ?, ended_by_user_id = ?, ending_reason = ?
          WHERE id = ? AND ended_at IS NULL`,
        [endedAt, actor.user.id, reason, appointmentId],
      );
    } catch (error) {
      const mapped = mapLastAdminError(error);
      if (mapped) throw mapped;
      throw error;
    }
    if (ended.changes !== 1) throw new PartnerError("stale_appointment", "This appointment already changed.", 409);
    await audit(tx, actor.user.id, null, "global_role.end", "global_role", appointmentId, null, {
      reason,
    });
    return { id: appointmentId, endedAt };
  });
}

export async function appointGroupLeader(actor: PartnerActor, input: Row) {
  requireAdmin(actor);
  const groupId = requiredId(input.groupId, "group");
  const userId = requiredId(input.memberId, "member");
  const replaceCurrent = input.replaceCurrent === true;
  const db = getPartnerDb();
  const group = await getGroup(db, groupId);

  return db.transaction(async (tx) => {
    await lockOrganizationScopes(tx, [{
      ageGroupId: String(group.age_group_id),
      groupId,
    }]);
    const lockedGroup = await getGroup(tx, groupId);
    await lockUserAuthority(tx, userId);
    await lockLeadershipScope(tx, "group_leader", groupId, null);
    const lockedMembership = await tx.get<Row>(
      `SELECT * FROM partner_memberships
        WHERE user_id = ? AND group_id = ? AND age_group_id = ? AND active = 1
        FOR UPDATE`,
      [userId, groupId, lockedGroup.age_group_id],
    );
    if (!lockedMembership || lockedMembership.role === "app_admin") {
      throw new PartnerError("not_found", "Resource not found.", 404);
    }
    const current = await tx.get<Row>(
      `SELECT * FROM partner_leader_appointments
        WHERE group_id = ? AND role = 'group_leader' AND ended_at IS NULL`,
      [groupId]
    );
    if (current?.user_id === userId) return { id: current.id, userId, groupId, unchanged: true };
    if (current && !replaceCurrent) throw new PartnerError("leader_exists", "Confirm that you want to replace the current group leader.", 409);

    const startedAt = now();
    if (current) {
      await tx.run("UPDATE partner_leader_appointments SET ended_at = ?, ended_by = ? WHERE id = ? AND ended_at IS NULL", [startedAt, actor.user.id, current.id]);
      if (tx.dialect === "postgres") {
        await tx.run(
          `UPDATE partner_scoped_role_appointments
              SET ended_at = ?, ended_by_user_id = ?, ending_reason = 'Direct leader replacement'
            WHERE user_id = ? AND role = 'group_leader' AND group_id = ? AND ended_at IS NULL`,
          [startedAt, actor.user.id, current.user_id, groupId],
        );
      }
      await syncLegacyMembershipRole(tx, String(current.membership_id), String(current.user_id));
    }
    const appointmentId = newId("apt");
    await tx.run(
      `INSERT INTO partner_leader_appointments
        (id, membership_id, user_id, role, age_group_id, group_id, unit_id, started_at)
       VALUES (?, ?, ?, 'group_leader', ?, ?, NULL, ?)`,
      [appointmentId, lockedMembership.id, userId, lockedGroup.age_group_id, groupId, startedAt]
    );
    await syncLegacyMembershipRole(tx, String(lockedMembership.id), userId);
    if (tx.dialect === "postgres") {
      const placement = await tx.get<Row>(
        "SELECT id FROM partner_roster_placements WHERE user_id = ? AND ended_at IS NULL",
        [userId],
      );
      if (!placement) throw new PartnerError("invalid_placement", "The member does not have an active roster placement.", 409);
      await tx.run(
        `INSERT INTO partner_scoped_role_appointments
          (id, user_id, roster_placement_id, role, age_group_id, group_id, unit_id,
           started_at, appointed_by_user_id, appointment_reason)
         VALUES (?, ?, ?, 'group_leader', ?, ?, NULL, ?, ?, 'Direct group leader appointment')`,
        [
          newId("sra"),
          userId,
          placement.id,
          lockedGroup.age_group_id,
          groupId,
          startedAt,
          actor.user.id,
        ],
      );
    }
    if (current) await tx.run("UPDATE partner_leader_appointments SET replaced_by_id = ? WHERE id = ?", [appointmentId, current.id]);
    await audit(tx, actor.user.id, String(lockedGroup.age_group_id), current ? "leader.replace_direct" : "leader.appoint", "leader_appointment", appointmentId, current ? { appointmentId: current.id, userId: current.user_id } : null, { userId, groupId });
    return { id: appointmentId, userId, groupId, replacedAppointmentId: current?.id ?? null };
  });
}

export async function appointUnitLeader(actor: PartnerActor, input: Row) {
  const unitId = requiredId(input.unitId, "unit");
  const userId = requiredId(input.memberId, "member");
  const replaceCurrent = input.replaceCurrent === true;
  const db = getPartnerDb();
  const unit = await getUnit(db, unitId);
  const groupId = String(unit.group_id);
  if (!actor.isAppAdmin && !actor.managedGroupIds.includes(groupId)) {
    throw new PartnerError("not_found", "Resource not found.", 404);
  }
  return db.transaction(async (tx) => {
    await lockOrganizationScopes(tx, [{
      ageGroupId: String(unit.age_group_id),
      groupId,
      unitId,
    }]);
    const lockedUnit = await getUnit(tx, unitId);
    const lockedGroup = await getGroup(tx, groupId);
    if (
      String(lockedUnit.group_id) !== groupId ||
      String(lockedUnit.age_group_id) !== String(lockedGroup.age_group_id)
    ) {
      throw new PartnerError("invalid_placement", "Unit is outside the group.");
    }
    await lockUserAuthority(tx, userId);
    await lockLeadershipScope(tx, "unit_leader", groupId, unitId);
    const lockedMembership = await tx.get<Row>(
      `SELECT * FROM partner_memberships
        WHERE user_id = ? AND group_id = ? AND unit_id = ? AND age_group_id = ? AND active = 1
        FOR UPDATE`,
      [userId, groupId, unitId, lockedUnit.age_group_id],
    );
    if (!lockedMembership || lockedMembership.role === "app_admin") {
      throw new PartnerError("not_found", "Resource not found.", 404);
    }
    const current = await tx.get<Row>(
      `SELECT * FROM partner_leader_appointments
        WHERE unit_id = ? AND role = 'unit_leader' AND ended_at IS NULL`,
      [unitId],
    );
    if (current?.user_id === userId) {
      return { id: current.id, userId, groupId, unitId, unchanged: true };
    }
    if (current && !replaceCurrent) {
      throw new PartnerError("leader_exists", "Confirm that you want to replace the current unit leader.", 409);
    }
    const startedAt = now();
    if (current) {
      await tx.run(
        "UPDATE partner_leader_appointments SET ended_at = ?, ended_by = ? WHERE id = ? AND ended_at IS NULL",
        [startedAt, actor.user.id, current.id],
      );
      if (tx.dialect === "postgres") {
        await tx.run(
          `UPDATE partner_scoped_role_appointments
              SET ended_at = ?, ended_by_user_id = ?, ending_reason = 'Direct leader replacement'
            WHERE user_id = ? AND role = 'unit_leader' AND unit_id = ? AND ended_at IS NULL`,
          [startedAt, actor.user.id, current.user_id, unitId],
        );
      }
      await syncLegacyMembershipRole(tx, String(current.membership_id), String(current.user_id));
    }
    const appointmentId = newId("apt");
    await tx.run(
      `INSERT INTO partner_leader_appointments
        (id, membership_id, user_id, role, age_group_id, group_id, unit_id, started_at)
       VALUES (?, ?, ?, 'unit_leader', ?, ?, ?, ?)`,
      [appointmentId, lockedMembership.id, userId, lockedUnit.age_group_id, groupId, unitId, startedAt],
    );
    await syncLegacyMembershipRole(tx, String(lockedMembership.id), userId);
    if (tx.dialect === "postgres") {
      const placement = await tx.get<Row>(
        "SELECT id FROM partner_roster_placements WHERE user_id = ? AND ended_at IS NULL",
        [userId],
      );
      if (!placement) {
        throw new PartnerError("invalid_placement", "The member does not have an active roster placement.", 409);
      }
      await tx.run(
        `INSERT INTO partner_scoped_role_appointments
          (id, user_id, roster_placement_id, role, age_group_id, group_id, unit_id,
           started_at, appointed_by_user_id, appointment_reason)
         VALUES (?, ?, ?, 'unit_leader', ?, ?, ?, ?, ?, 'Direct unit leader appointment')`,
        [
          newId("sra"),
          userId,
          placement.id,
          lockedUnit.age_group_id,
          groupId,
          unitId,
          startedAt,
          actor.user.id,
        ],
      );
    }
    if (current) {
      await tx.run(
        "UPDATE partner_leader_appointments SET replaced_by_id = ? WHERE id = ?",
        [appointmentId, current.id],
      );
    }
    await audit(
      tx,
      actor.user.id,
      String(lockedUnit.age_group_id),
      current ? "leader.replace_direct" : "leader.appoint",
      "leader_appointment",
      appointmentId,
      current ? { appointmentId: current.id, userId: current.user_id } : null,
      { userId, groupId, unitId },
    );
    return {
      id: appointmentId,
      userId,
      groupId,
      unitId,
      replacedAppointmentId: current?.id ?? null,
    };
  });
}

export async function endLeaderAppointment(actor: PartnerActor, appointmentIdValue: unknown) {
  const appointmentId = requiredId(appointmentIdValue, "appointment");
  const db = getPartnerDb();
  if (db.dialect !== "postgres") {
    throw new PartnerError("postgres_required", "Leader appointments require the pilot database.", 503);
  }
  const discovered = await db.get<Row>(
    `SELECT id, membership_id, user_id, role, age_group_id, group_id, unit_id,
            started_at, ended_at
       FROM partner_leader_appointments WHERE id = ?`,
    [appointmentId],
  );
  if (!discovered || discovered.ended_at !== null) throw new PartnerError("not_found", "Resource not found.", 404);
  const endedAt = now();
  const domainAdvisoryKeys = organizationAdvisoryKeys([{
    ageGroupId: String(discovered.age_group_id),
    groupId: String(discovered.group_id),
    unitId: discovered.unit_id ? String(discovered.unit_id) : null,
  }]);
  const leadershipScopeKeys = [
    `partner-leadership-scope:${String(discovered.role)}:${String(discovered.role) === "group_leader"
      ? String(discovered.group_id)
      : String(discovered.unit_id)}`,
  ];
  return withPassedTransactionContext(db, async (tx) => {
    await acquireCanonicalAuthorityLocks(tx, {
      userIds: [actor.user.id, String(discovered.user_id)],
      domainAdvisoryKeys,
      leadershipScopeKeys,
    });
    const actorAuthority = await revalidateCurrentSession(tx, {
      sessionId: actor.sessionId,
      actorUserId: actor.user.id,
    });
    const appointment = await tx.get<Row>(
      `SELECT id, membership_id, user_id, role, age_group_id, group_id, unit_id,
              started_at, ended_at
         FROM partner_leader_appointments
        WHERE id = ? AND ended_at IS NULL FOR UPDATE`,
      [appointmentId],
    );
    if (!appointment
      || String(appointment.membership_id) !== String(discovered.membership_id)
      || String(appointment.user_id) !== String(discovered.user_id)
      || String(appointment.role) !== String(discovered.role)
      || String(appointment.age_group_id) !== String(discovered.age_group_id)
      || String(appointment.group_id) !== String(discovered.group_id)
      || String(appointment.unit_id ?? "") !== String(discovered.unit_id ?? "")
      || String(appointment.started_at) !== String(discovered.started_at)
      || appointment.ended_at !== discovered.ended_at) {
      throw new PartnerError("stale_appointment", "This appointment already changed.", 409);
    }
    if (appointment.role === "group_leader" && !actorAuthority.isAppAdmin) {
      throw new PartnerError("not_found", "Resource not found.", 404);
    }
    if (appointment.role === "unit_leader" && !actorAuthority.isAppAdmin) {
      const managingRole = await tx.get<Row>(
        `SELECT id FROM partner_scoped_role_appointments
          WHERE user_id = ? AND role = 'group_leader' AND group_id = ?
            AND started_at <= CURRENT_TIMESTAMP AND ended_at IS NULL
          ORDER BY id LIMIT 1`,
        [actor.user.id, appointment.group_id],
      );
      if (!managingRole) throw new PartnerError("not_found", "Resource not found.", 404);
    }
    const ended = await tx.run(
      "UPDATE partner_leader_appointments SET ended_at = ?, ended_by = ? WHERE id = ? AND ended_at IS NULL",
      [endedAt, actor.user.id, appointmentId]
    );
    if (ended.changes !== 1) throw new PartnerError("stale_appointment", "This appointment already changed.", 409);
    await tx.run(
      `UPDATE partner_scoped_role_appointments
          SET ended_at = ?, ended_by_user_id = ?, ending_reason = 'Leader appointment ended'
        WHERE user_id = ? AND role = ? AND group_id = ?
          AND unit_id IS NOT DISTINCT FROM ? AND ended_at IS NULL`,
      [
        endedAt,
        actor.user.id,
        appointment.user_id,
        appointment.role,
        appointment.group_id,
        appointment.unit_id ?? null,
      ],
    );
    await syncLegacyMembershipRole(
      tx,
      String(appointment.membership_id),
      String(appointment.user_id),
    );
    await audit(tx, actor.user.id, String(appointment.age_group_id), "leader.end", "leader_appointment", appointmentId);
    return { id: appointmentId, endedAt };
  });
}

async function membershipForManagement(actor: PartnerActor, membershipId: string): Promise<Row> {
  const db = getPartnerDb();
  const row = db.dialect === "postgres"
    ? await db.get<Row>(
      `SELECT m.*, p.display_name, p.member_title,
              EXISTS (
                SELECT 1 FROM partner_global_role_appointments global_role
                 WHERE global_role.user_id = m.user_id AND global_role.ended_at IS NULL
              ) AS has_global_role,
              EXISTS (
                SELECT 1 FROM partner_scoped_role_appointments scoped_role
                 WHERE scoped_role.user_id = m.user_id AND scoped_role.ended_at IS NULL
              ) AS has_scoped_role
         FROM partner_memberships m
         JOIN partner_profiles p ON p.id = m.user_id
        WHERE m.id = ?`,
      [membershipId],
    )
    : await db.get<Row>(
      `SELECT m.*, p.display_name, p.member_title, 0 AS has_global_role, 0 AS has_scoped_role
         FROM partner_memberships m
         JOIN partner_profiles p ON p.id = m.user_id
        WHERE m.id = ?`,
      [membershipId],
    );
  if (!row) throw new PartnerError("not_found", "Resource not found.", 404);
  const hasGlobalRole = truthy(row.has_global_role);
  const allowed = actor.isAppAdmin ||
    (!hasGlobalRole &&
      actor.managedGroupIds.includes(String(row.group_id)) &&
      (row.role === "member" || row.role === "unit_leader")) ||
    (!hasGlobalRole &&
      row.role === "member" &&
      row.unit_id &&
      actor.managedUnitIds.includes(String(row.unit_id)));
  if (!allowed || row.role === "app_admin") throw new PartnerError("not_found", "Resource not found.", 404);
  return row;
}

export async function updateMemberProfile(
  actor: PartnerActor,
  membershipIdValue: unknown,
  input: Row,
) {
  const membershipId = requiredId(membershipIdValue, "membership");
  const current = await membershipForManagement(actor, membershipId);
  const displayName = cleanName(input.displayName);
  const memberTitle = cleanMemberTitle(input.title);
  const db = getPartnerDb();
  await db.transaction(async (tx) => {
    const updatedAt = now();
    const changed = await tx.run(
      `UPDATE partner_profiles
          SET display_name = ?, member_title = ?, login_name_normalized = ?, updated_at = ?
        WHERE id = ?`,
      [
        displayName,
        memberTitle,
        normalizeLoginName(displayName),
        updatedAt,
        current.user_id,
      ],
    );
    if (changed.changes !== 1) {
      throw new PartnerError("stale_member", "This member changed. Refresh and try again.", 409);
    }
    await audit(
      tx,
      actor.user.id,
      String(current.age_group_id),
      "member.update",
      "profile",
      String(current.user_id),
      {
        displayName: current.display_name,
        title: cleanMemberTitle(current.member_title, false),
      },
      { displayName, title: memberTitle },
    );
  });
  return {
    id: current.user_id,
    membershipId,
    displayName,
    title: memberTitle,
  };
}

export async function moveMembership(actor: PartnerActor, membershipIdValue: unknown, input: Row) {
  const membershipId = requiredId(membershipIdValue, "membership");
  const current = await membershipForManagement(actor, membershipId);
  const ageGroupId = requiredId(input.ageGroupId, "age group");
  const groupId = requiredId(input.groupId, "group");
  const unitId = input.unitId ? requiredId(input.unitId, "unit") : null;
  const db = getPartnerDb();
  const group = await getGroup(db, groupId);
  if (group.age_group_id !== ageGroupId) throw new PartnerError("invalid_placement", "Group is outside the age group.");
  if (unitId) {
    const unit = await getUnit(db, unitId);
    if (unit.group_id !== groupId) throw new PartnerError("invalid_placement", "Unit is outside the group.");
  }
  const crossGroup = current.group_id !== groupId || current.age_group_id !== ageGroupId;
  const sameUnitManager =
    current.role === "member" &&
    current.unit_id &&
    actor.managedUnitIds.includes(String(current.unit_id)) &&
    !crossGroup &&
    unitId === current.unit_id;
  if (
    !actor.isAppAdmin &&
    (crossGroup || (!actor.managedGroupIds.includes(groupId) && !sameUnitManager))
  ) {
    throw new PartnerError("not_found", "Resource not found.", 404);
  }
  const future = await db.all<Row>(
    `SELECT DISTINCT a.id, a.date FROM partner_assignments a
     JOIN partner_assignment_members am ON am.assignment_id = a.id
     WHERE am.user_id = ? AND am.active = 1 AND a.status <> 'cancelled' AND a.date >= ?`,
    [current.user_id, now().slice(0, 10)]
  );
  const appointments = await db.all<Row>(
    "SELECT id, role, group_id, unit_id FROM partner_leader_appointments WHERE membership_id = ? AND ended_at IS NULL",
    [membershipId]
  );
  const leadershipFitsDestination = appointments.every((appointment) =>
    appointment.role === "group_leader"
      ? String(appointment.group_id) === groupId
      : String(appointment.unit_id) === String(unitId),
  );
  const impact = { futureAssignments: future.length, activeLeadership: appointments.length > 0, crossGroup, rolePreserving: leadershipFitsDestination };
  if (input.preview === true) return { preview: true, impact };
  if (appointments.length > 0 && (!actor.isAppAdmin || !leadershipFitsDestination)) {
    throw new PartnerError("move_blocked", "Choose a placement that remains inside the leader’s current scope, or change the leadership appointment first.", 409);
  }
  if (current.age_group_id !== ageGroupId && future.length > 0) {
    throw new PartnerError("move_blocked", "Resolve future assignments before moving to another age group.", 409);
  }
  await db.transaction(async (tx) => {
    await lockOrganizationScopes(tx, [
      {
        ageGroupId: String(current.age_group_id),
        groupId: String(current.group_id),
        unitId: current.unit_id ? String(current.unit_id) : null,
      },
      { ageGroupId, groupId, unitId },
    ]);
    await lockUserAuthority(tx, String(current.user_id));
    const destinationGroup = await getGroup(tx, groupId);
    if (String(destinationGroup.age_group_id) !== ageGroupId) {
      throw new PartnerError("invalid_placement", "Group is outside the age group.");
    }
    if (unitId) {
      const destinationUnit = await getUnit(tx, unitId);
      if (String(destinationUnit.group_id) !== groupId) {
        throw new PartnerError("invalid_placement", "Unit is outside the group.");
      }
    }
    const lockedCurrent = await tx.get<Row>(
      tx.dialect === "postgres"
        ? "SELECT * FROM partner_memberships WHERE id = ? AND active = 1 FOR UPDATE"
        : "SELECT * FROM partner_memberships WHERE id = ? AND active = 1",
      [membershipId],
    );
    if (!lockedCurrent) throw new PartnerError("not_found", "Resource not found.", 404);
    if (lockedCurrent.age_group_id !== ageGroupId) {
      const lockedFuture = await tx.get<Row>(
        `SELECT a.id FROM partner_assignments a
          JOIN partner_assignment_members am ON am.assignment_id = a.id
         WHERE am.user_id = ? AND am.active = 1
           AND a.status <> 'cancelled' AND a.date >= ?
         LIMIT 1`,
        [lockedCurrent.user_id, now().slice(0, 10)],
      );
      if (lockedFuture) {
        throw new PartnerError("move_blocked", "Resolve future assignments before moving to another age group.", 409);
      }
    }
    if (tx.dialect === "postgres") {
      const activeScopedRoles = await tx.all<Row>(
        `SELECT id, role, group_id, unit_id FROM partner_scoped_role_appointments
          WHERE user_id = ? AND ended_at IS NULL
          FOR UPDATE`,
        [lockedCurrent.user_id],
      );
      const scopedRolesFit = activeScopedRoles.every((role) =>
        role.role === "group_leader"
          ? String(role.group_id) === groupId
          : String(role.unit_id) === String(unitId),
      );
      if (activeScopedRoles.length > 0 && (!actor.isAppAdmin || !scopedRolesFit)) {
        throw new PartnerError("move_blocked", "Choose a placement inside the current leadership scope, or change the leadership appointment first.", 409);
      }
    }
    const activeLegacyAppointment = await tx.get<Row>(
      tx.dialect === "postgres"
        ? `SELECT id FROM partner_leader_appointments
            WHERE membership_id = ? AND ended_at IS NULL FOR UPDATE`
        : `SELECT id FROM partner_leader_appointments
            WHERE membership_id = ? AND ended_at IS NULL`,
      [membershipId],
    );
    if (activeLegacyAppointment && (!actor.isAppAdmin || !leadershipFitsDestination)) {
      throw new PartnerError("move_blocked", "Replace or end this leader appointment first.", 409);
    }
    const moved = await tx.run(
      "UPDATE partner_memberships SET age_group_id = ?, group_id = ?, unit_id = ? WHERE id = ? AND active = 1",
      [ageGroupId, groupId, unitId, membershipId],
    );
    if (moved.changes !== 1) {
      throw new PartnerError("stale_membership", "This membership changed. Refresh before moving it.", 409);
    }
    if (tx.dialect === "postgres") {
      const newPlacementId = newId("plc");
      await tx.run(
        `UPDATE partner_roster_placements
            SET ended_at = ?, ended_by_user_id = ?, ending_reason = 'Placement changed',
                updated_at = ?
          WHERE user_id = ? AND ended_at IS NULL`,
        [now(), actor.user.id, now(), lockedCurrent.user_id],
      );
      await tx.run(
        `INSERT INTO partner_roster_placements
          (id, user_id, age_group_id, group_id, unit_id, started_at, created_by_user_id)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [newPlacementId, lockedCurrent.user_id, ageGroupId, groupId, unitId, now(), actor.user.id],
      );
      await tx.run(
        `UPDATE partner_scoped_role_appointments
            SET roster_placement_id = ?
          WHERE user_id = ? AND ended_at IS NULL`,
        [newPlacementId, lockedCurrent.user_id],
      );
    }
    if (lockedCurrent.age_group_id === ageGroupId) {
      await tx.run(
        `UPDATE partner_assignment_members
         SET group_id_snapshot = ?, unit_id_snapshot = ?
         WHERE user_id = ? AND active = 1 AND assignment_id IN
           (SELECT id FROM partner_assignments WHERE date >= ? AND status <> 'cancelled')`,
        [groupId, unitId, lockedCurrent.user_id, now().slice(0, 10)],
      );
    }
    await audit(tx, actor.user.id, ageGroupId, "membership.move", "membership", membershipId, {
      ageGroupId: lockedCurrent.age_group_id,
      groupId: lockedCurrent.group_id,
      unitId: lockedCurrent.unit_id,
    }, { ageGroupId, groupId, unitId, impact });
  });
  return { id: membershipId, ageGroupId, groupId, unitId, impact };
}

export async function setMembershipActive(
  actor: PartnerActor,
  membershipIdValue: unknown,
  active: boolean,
  reason?: unknown,
  placementInput: Row = {},
) {
  const membershipId = requiredId(membershipIdValue, "membership");
  const current = await membershipForManagement(actor, membershipId);
  const ageGroupId = active && placementInput.ageGroupId
    ? requiredId(placementInput.ageGroupId, "age group")
    : String(current.age_group_id);
  const groupId = active && placementInput.groupId
    ? requiredId(placementInput.groupId, "group")
    : String(current.group_id);
  const unitId = active && placementInput.unitId
    ? requiredId(placementInput.unitId, "unit")
    : active && "unitId" in placementInput
      ? null
      : current.unit_id
        ? String(current.unit_id)
        : null;
  const crossGroup = String(current.age_group_id) !== ageGroupId || String(current.group_id) !== groupId;
  const sameUnitManager =
    current.role === "member" &&
    current.unit_id &&
    actor.managedUnitIds.includes(String(current.unit_id)) &&
    !crossGroup &&
    unitId === String(current.unit_id);
  if (
    active &&
    !actor.isAppAdmin &&
    (crossGroup || (!actor.managedGroupIds.includes(groupId) && !sameUnitManager))
  ) {
    throw new PartnerError("not_found", "Resource not found.", 404);
  }
  const db = getPartnerDb();
  const changedAt = now();
  await withPassedTransactionContext(db, async (tx) => {
    const organizationKeys = organizationAdvisoryKeys([
      {
        ageGroupId: String(current.age_group_id),
        groupId: String(current.group_id),
        unitId: current.unit_id ? String(current.unit_id) : null,
      },
      { ageGroupId, groupId, unitId },
    ]);
    const invitationAuthority = await discoverAllClaimedTransitionAuthority(
      tx,
      String(current.user_id),
    );
    const canonicalUserIds = [actor.user.id, ...invitationAuthority.userIds];
    const canonicalDomainKeys = [
      ...organizationKeys,
      ...invitationAuthority.domainAdvisoryKeys,
    ];
    if (tx.dialect === "postgres") {
      await acquireCanonicalAuthorityLocks(tx, {
        userIds: canonicalUserIds,
        leadershipScopeKeys: invitationAuthority.leadershipScopeKeys,
        needsAppAdminQuorum: true,
        domainAdvisoryKeys: canonicalDomainKeys,
        partnerInvitationIds: invitationAuthority.partnerInvitationIds,
        worshipInvitationIds: invitationAuthority.worshipInvitationIds,
        includeLifecycleEvent: true,
        transitionWitness: {
          targetUserId: String(current.user_id),
          actorUserId: actor.user.id,
          userIds: canonicalUserIds,
          domainAdvisoryKeys: invitationAuthority.domainAdvisoryKeys,
          leadershipScopeKeys: invitationAuthority.leadershipScopeKeys,
          partnerInvitationIds: invitationAuthority.partnerInvitationIds,
          worshipInvitationIds: invitationAuthority.worshipInvitationIds,
        },
      });
      await revalidateCurrentSession(tx, {
        sessionId: actor.sessionId,
        actorUserId: actor.user.id,
        requireAppAdmin: true,
      });
    }
    if (tx.dialect !== "postgres") {
      await lockOrganizationScopes(tx, [
        {
          ageGroupId: String(current.age_group_id),
          groupId: String(current.group_id),
          unitId: current.unit_id ? String(current.unit_id) : null,
        },
        { ageGroupId, groupId, unitId },
      ]);
    }
    if (active) {
      const destinationGroup = await tx.get<Row>(
        `SELECT groups.id
           FROM partner_groups groups
           JOIN partner_age_groups age_group ON age_group.id = groups.age_group_id
          WHERE groups.id = ? AND groups.age_group_id = ?
            AND groups.archived_at IS NULL AND age_group.archived_at IS NULL`,
        [groupId, ageGroupId],
      );
      if (!destinationGroup) {
        throw new PartnerError(
          "restore_blocked",
          "Restore the destination age group and group before restoring this person.",
          409,
        );
      }
      if (unitId) {
        const destinationUnit = await tx.get<Row>(
          `SELECT id FROM partner_units
            WHERE id = ? AND group_id = ? AND age_group_id = ? AND archived_at IS NULL`,
          [unitId, groupId, ageGroupId],
        );
        if (!destinationUnit) {
          throw new PartnerError(
            "restore_blocked",
            "Restore the destination unit before restoring this person.",
            409,
          );
        }
      }
    }
    if (tx.dialect !== "postgres") await lockUserAuthority(tx, String(current.user_id));
    const lockedMembership = await tx.get<Row>(
      tx.dialect === "postgres"
        ? "SELECT * FROM partner_memberships WHERE id = ? FOR UPDATE"
        : "SELECT * FROM partner_memberships WHERE id = ?",
      [membershipId],
    );
    if (!lockedMembership) throw new PartnerError("not_found", "Resource not found.", 404);
    if (active && Boolean(lockedMembership.active)) {
      throw new PartnerError(
        "stale_membership",
        "This account is already active. Refresh before updating it.",
        409,
      );
    }
    if (!active && tx.dialect === "postgres") {
      const globalRoles = await tx.all<Row>(
        `SELECT id, role FROM partner_global_role_appointments
          WHERE user_id = ? AND ended_at IS NULL FOR UPDATE`,
        [current.user_id],
      );
      const scopedRoles = await tx.all<Row>(
        `SELECT id, role FROM partner_scoped_role_appointments
          WHERE user_id = ? AND ended_at IS NULL FOR UPDATE`,
        [current.user_id],
      );
      if (globalRoles.length || scopedRoles.length) {
        throw new PartnerError(
          "protected_role",
          "End this person’s active leadership or global appointment before deactivating the account.",
          409,
        );
      }
    }
    const profileBeforeMembership = tx.dialect === "postgres"
      ? await tx.get<Row>(
        `SELECT lifecycle_state, lifecycle_version, account_revision, auth_generation
           FROM partner_profiles WHERE id = ? FOR UPDATE`,
        [current.user_id],
      )
      : undefined;
    const membershipUpdate = active
      ? await tx.run(
        `UPDATE partner_memberships
            SET active = 1, ended_at = NULL, age_group_id = ?, group_id = ?, unit_id = ?
          WHERE id = ? AND active = 0`,
        [ageGroupId, groupId, unitId, membershipId],
      )
      : await tx.run(
        "UPDATE partner_memberships SET active = 0, ended_at = ? WHERE id = ?",
        [changedAt, membershipId],
      );
    if (membershipUpdate.changes !== 1) {
      throw new PartnerError("stale_membership", "This membership changed. Refresh before updating it.", 409);
    }
    const profileUpdate = tx.dialect === "postgres"
      ? await (async () => {
        if (!profileBeforeMembership) {
          throw new PartnerError("not_found", "Resource not found.", 404);
        }
        const transitioned = await transitionProfileAtomically(tx, {
          userId: String(current.user_id),
          fromState: String(profileBeforeMembership.lifecycle_state),
          toState: active ? "operational" : "suspended",
          expectedLifecycleVersion: Number(profileBeforeMembership.lifecycle_version),
          expectedAccountRevision: Number(profileBeforeMembership.account_revision),
          expectedAuthGeneration: Number(profileBeforeMembership.auth_generation),
          active,
          actorUserId: actor.user.id,
          sessionId: actor.sessionId,
          eventType: active ? "reactivated" : "suspended",
          reasonCode: active ? "lifecycle_transition" : "account_suspended",
          reason: typeof reason === "string" && reason.trim().length >= 2
            ? reason.trim().slice(0, 500)
            : active ? "Membership restored" : "Membership deactivated",
          canonicalAuthority: {
            userIds: canonicalUserIds,
            leadershipScopeKeys: invitationAuthority.leadershipScopeKeys,
            domainAdvisoryKeys: canonicalDomainKeys,
            partnerInvitationIds: invitationAuthority.partnerInvitationIds,
            worshipInvitationIds: invitationAuthority.worshipInvitationIds,
            needsAppAdminQuorum: true,
            includeLifecycleEvent: true,
            transitionWitness: {
              targetUserId: String(current.user_id),
              actorUserId: actor.user.id,
              userIds: canonicalUserIds,
              domainAdvisoryKeys: invitationAuthority.domainAdvisoryKeys,
              leadershipScopeKeys: invitationAuthority.leadershipScopeKeys,
              partnerInvitationIds: invitationAuthority.partnerInvitationIds,
              worshipInvitationIds: invitationAuthority.worshipInvitationIds,
            },
          },
        });
        return { changes: 1, ...transitioned };
      })()
      : await tx.run("UPDATE partner_profiles SET active = ?, updated_at = ? WHERE id = ?", [
        active ? 1 : 0,
        changedAt,
        current.user_id,
      ]);
    if (profileUpdate.changes !== 1) {
      throw new PartnerError("not_found", "Resource not found.", 404);
    }
    if (!active) {
      if (tx.dialect !== "postgres") {
        await tx.run("UPDATE partner_sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL", [
          changedAt,
          current.user_id,
        ]);
      }
      await tx.run(
        `UPDATE partner_leader_appointments SET ended_at = ?, ended_by = ?
         WHERE membership_id = ? AND ended_at IS NULL`,
        [changedAt, actor.user.id, membershipId]
      );
      if (tx.dialect === "postgres") {
        await tx.run(
          `UPDATE partner_roster_placements
              SET ended_at = ?, ended_by_user_id = ?, ending_reason = ?, updated_at = ?
            WHERE user_id = ? AND ended_at IS NULL`,
          [
            changedAt,
            actor.user.id,
            typeof reason === "string" ? reason.slice(0, 300) : "Membership deactivated",
            changedAt,
            current.user_id,
          ],
        );
      }
      const assignments = await tx.all<Row>(
        `SELECT DISTINCT a.id FROM partner_assignments a
         JOIN partner_assignment_members am ON am.assignment_id = a.id
         WHERE am.user_id = ? AND am.active = 1 AND a.status <> 'cancelled' AND a.date >= ?`,
        [current.user_id, changedAt.slice(0, 10)]
      );
      await tx.run(
        `UPDATE partner_assignment_members SET active = 0, ended_at = ?
         WHERE user_id = ? AND active = 1 AND assignment_id IN
           (SELECT id FROM partner_assignments WHERE date >= ? AND status <> 'cancelled')`,
        [changedAt, current.user_id, changedAt.slice(0, 10)]
      );
      for (const assignment of assignments) {
        await tx.run(
          "UPDATE partner_assignments SET status = 'changed', version = version + 1, updated_at = ? WHERE id = ?",
          [changedAt, assignment.id]
        );
      }
    } else if (tx.dialect === "postgres") {
      const placement = await tx.get<Row>(
        "SELECT id FROM partner_roster_placements WHERE user_id = ? AND ended_at IS NULL",
        [current.user_id],
      );
      if (!placement) {
        await tx.run(
          `INSERT INTO partner_roster_placements
            (id, user_id, age_group_id, group_id, unit_id, started_at, created_by_user_id)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [
            newId("plc"),
            current.user_id,
            ageGroupId,
            groupId,
            unitId,
            changedAt,
            actor.user.id,
          ],
        );
      }
    }
    await audit(tx, actor.user.id, active ? ageGroupId : String(lockedMembership.age_group_id), active ? "membership.restore" : "membership.deactivate", "membership", membershipId, null, {
      reason: typeof reason === "string" ? reason.slice(0, 300) : null,
      ...(active ? { ageGroupId, groupId, unitId } : {}),
    });
  });
  return { id: membershipId, active };
}

function assertDateAndSlot(
  date: unknown,
  slot: unknown,
  ageGroupId: string,
): { date: string; slot: string } {
  if (isCompanionPilotAgeGroup(ageGroupId)) {
    if (typeof date !== "string" || !isCompanionScheduleDate(date)) {
      throw new PartnerError("invalid_date", "Choose a valid preaching date.");
    }
    if (typeof slot !== "string" || !isCompanionSlot(slot)) {
      throw new PartnerError(
        "invalid_slot",
        "Time must be a 30-minute preaching slot from 6:00 AM through 9:30 PM.",
      );
    }
    return { date, slot };
  }
  if (typeof date !== "string" || !isValidDate(date) || !isPreachingDay(date)) {
    throw new PartnerError("invalid_date", "Date must be a Monday–Thursday preaching date.");
  }
  if (typeof slot !== "string" || !SLOT_KEYS.includes(slot)) {
    throw new PartnerError("invalid_slot", "Time must be a valid 30-minute Prime Time slot.");
  }
  return { date, slot };
}

export async function setAvailability(actor: PartnerActor, input: Row) {
  if (!AVAILABILITY_STATUSES.includes(input.status as AvailabilityStatus)) {
    throw new PartnerError("invalid_status", "Unknown availability status.");
  }
  let membership = actor.memberships.find((m) => m.userId === actor.user.id && m.role !== "app_admin");
  let targetUserId = actor.user.id;
  if (input.memberId && input.memberId !== actor.user.id) {
    targetUserId = requiredId(input.memberId, "member");
    const target = await getPartnerDb().get<Row>(
      "SELECT * FROM partner_memberships WHERE user_id = ? AND active = 1",
      [targetUserId]
    );
    if (!target) throw new PartnerError("not_found", "Resource not found.", 404);
    const allowed =
      (canSchedule(actor, String(target.age_group_id)) && Boolean(input.recordedReason)) ||
      (target.unit_id && actor.managedUnitIds.includes(String(target.unit_id)) && Boolean(input.recordedReason));
    if (!allowed) throw new PartnerError("not_found", "Resource not found.", 404);
    membership = mapMembership(target);
  }
  if (!membership?.ageGroupId) throw new PartnerError("not_allowed", "No member scope is available.", 403);
  const { date, slot } = assertDateAndSlot(
    input.date,
    input.slot,
    membership.ageGroupId,
  );
  const note = typeof input.note === "string" ? input.note.trim().slice(0, 500) || null : null;
  const recordedReason = typeof input.recordedReason === "string" ? input.recordedReason.trim().slice(0, 300) || null : null;
  const db = getPartnerDb();
  const id = newId("avl");
  const updatedAt = now();
  await db.run(
    `INSERT INTO partner_availability
      (id, user_id, age_group_id, date, slot, status, private_note, recorded_by_user_id, recorded_reason, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id, date, slot) DO UPDATE SET
       status = excluded.status,
       private_note = excluded.private_note,
       recorded_by_user_id = excluded.recorded_by_user_id,
       recorded_reason = excluded.recorded_reason,
       updated_at = excluded.updated_at`,
    [id, targetUserId, membership.ageGroupId, date, slot, input.status, note, actor.user.id, recordedReason, updatedAt]
  );
  await audit(db, actor.user.id, membership.ageGroupId, "availability.set", "availability", targetUserId, null, {
    date,
    slot,
    status: input.status,
    recordedForAnother: targetUserId !== actor.user.id,
  });
  return { memberId: targetUserId, date, slot, status: input.status, updatedAt };
}

export async function confirmWeeklyAvailability(actor: PartnerActor, input: Row) {
  const weekStart = typeof input.weekStart === "string" ? input.weekStart : "";
  if (!isValidDate(weekStart) || mondayOf(weekStart) !== weekStart) {
    throw new PartnerError("invalid_week", "Availability week must start on a Monday.");
  }
  const targetUserId = input.memberId
    ? requiredId(input.memberId, "member")
    : actor.user.id;
  const rawSlots = Array.isArray(input.slots) ? input.slots : [];
  const saveAsTemplate = input.saveAsTemplate !== false;
  const requestedWeeklyConfirmation = input.requiresWeeklyConfirmation === true;
  const normalized = rawSlots.map((entry) => {
    const row = entry && typeof entry === "object" ? entry as Row : {};
    return {
      weekday: Number(row.weekday),
      slot: String(row.slot ?? ""),
      status: row.status as AvailabilityStatus,
    };
  });
  const db = getPartnerDb();
  const membership = await db.get<Row>(
    `SELECT * FROM partner_memberships
      WHERE user_id = ? AND active = 1 AND age_group_id IS NOT NULL`,
    [targetUserId],
  );
  if (!membership) throw new PartnerError("not_found", "Resource not found.", 404);
  const ageGroupId = String(membership.age_group_id);
  const companionMode = isCompanionPilotAgeGroup(ageGroupId);
  const availabilityWeekdays = companionMode ? COMPANION_WEEKDAYS : [1, 2, 3, 4];
  const availabilitySlots = companionMode ? COMPANION_SLOT_KEYS : SLOT_KEYS;
  const requiresWeeklyConfirmation =
    companionMode && requestedWeeklyConfirmation;
  const expectedKeys = new Set<string>();
  for (const weekday of availabilityWeekdays) {
    for (const slot of availabilitySlots) {
      expectedKeys.add(`${weekday}:${slot}`);
    }
  }
  if (
    normalized.length !== expectedKeys.size ||
    normalized.some((entry) =>
      !expectedKeys.delete(`${entry.weekday}:${entry.slot}`) ||
      !["available", "unavailable", "unsure"].includes(entry.status))
  ) {
    throw new PartnerError(
      "invalid_availability",
      companionMode
        ? "Confirm every daily half-hour from 6:00 AM to 10:00 PM."
        : "Confirm every Monday–Thursday half-hour from 4:00 PM to 8:00 PM.",
    );
  }
  if (!canRecordAvailability(actor.capabilities, targetUserId, ageGroupId)) {
    throw new PartnerError("not_found", "Resource not found.", 404);
  }
  const delegated = targetUserId !== actor.user.id;
  const recordedMethod = delegated
    ? String(input.recordedMethod ?? "verbal")
    : "self_service";
  const recordedReason = delegated
    ? String(input.recordedReason ?? "").trim().slice(0, 500)
    : null;
  if (
    !["self_service", "verbal", "phone", "in_person", "admin_correction"].includes(recordedMethod) ||
    (delegated && (!recordedReason || recordedReason.length < 2))
  ) {
    throw new PartnerError(
      "reason_required",
      "Record how and why availability was entered for another member.",
    );
  }

  if (db.dialect === "sqlite") {
    await db.transaction(async (tx) => {
      for (const entry of normalized) {
        const date = addDays(weekStart, entry.weekday - 1);
        await tx.run(
          `INSERT INTO partner_availability
            (id, user_id, age_group_id, date, slot, status, recorded_by_user_id,
             recorded_reason, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(user_id, date, slot) DO UPDATE SET
             status = excluded.status,
             recorded_by_user_id = excluded.recorded_by_user_id,
             recorded_reason = excluded.recorded_reason,
             updated_at = excluded.updated_at`,
          [
            newId("avl"),
            targetUserId,
            ageGroupId,
            date,
            entry.slot,
            entry.status,
            actor.user.id,
            recordedReason,
            now(),
          ],
        );
      }
      await tx.run(
        `INSERT INTO partner_availability_preferences
          (user_id, requires_weekly_confirmation, updated_by_user_id, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           requires_weekly_confirmation = excluded.requires_weekly_confirmation,
           updated_by_user_id = excluded.updated_by_user_id,
           updated_at = excluded.updated_at`,
        [
          targetUserId,
          requiresWeeklyConfirmation ? 1 : 0,
          actor.user.id,
          now(),
        ],
      );
    });
    return {
      memberId: targetUserId,
      weekStart,
      confirmed: true,
      requiresWeeklyConfirmation,
    };
  }

  return db.transaction(async (tx) => {
    await tx.get<Row>(
      "SELECT pg_advisory_xact_lock(hashtext(?))",
      [`availability:${targetUserId}:${weekStart}`],
    );
    const beforeRows = await tx.all<Row>(
      `SELECT weekday, slot::TEXT, status
         FROM partner_availability_templates
        WHERE user_id = ? ORDER BY weekday, slot`,
      [targetUserId],
    );
    const priorRevision = await tx.get<Row>(
      `SELECT COALESCE(MAX(version), 0) AS version
         FROM partner_availability_template_revisions WHERE user_id = ?`,
      [targetUserId],
    );
    const templateVersion = Number(priorRevision?.version ?? 0) + 1;
    const templateRevisionId = newId("avr");
    const afterState = normalized.map((entry) => ({
      weekday: entry.weekday,
      slot: entry.slot,
      status: entry.status,
    }));
    await tx.run(
      `INSERT INTO partner_availability_template_revisions
        (id, user_id, age_group_id, version, actor_user_id, recorded_method,
         recorded_reason, before_state, after_state)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?::JSONB, ?::JSONB)`,
      [
        templateRevisionId,
        targetUserId,
        ageGroupId,
        templateVersion,
        actor.user.id,
        recordedMethod,
        recordedReason,
        JSON.stringify(beforeRows),
        JSON.stringify(afterState),
      ],
    );
    if (saveAsTemplate) {
      for (const entry of normalized) {
        await tx.run(
          `INSERT INTO partner_availability_templates
            (id, user_id, age_group_id, revision_id, revision_version, weekday, slot, status)
           VALUES (?, ?, ?, ?, ?, ?, ?::TIME, ?)
           ON CONFLICT(user_id, weekday, slot) DO UPDATE SET
             age_group_id = excluded.age_group_id,
             revision_id = excluded.revision_id,
             revision_version = excluded.revision_version,
             status = excluded.status,
             updated_at = CURRENT_TIMESTAMP`,
          [
            newId("avt"),
            targetUserId,
            ageGroupId,
            templateRevisionId,
            templateVersion,
            entry.weekday,
            entry.slot,
            entry.status,
          ],
        );
      }
    }
    await tx.run(
      `INSERT INTO partner_availability_template_confirmations
        (id, user_id, age_group_id, week_start, template_revision_id,
         template_revision_version, actor_user_id, recorded_method, before_state, after_state)
       VALUES (?, ?, ?, ?::DATE, ?, ?, ?, ?, '{}'::JSONB, ?::JSONB)
       ON CONFLICT(user_id, week_start) DO UPDATE SET
         template_revision_id = excluded.template_revision_id,
         template_revision_version = excluded.template_revision_version,
         actor_user_id = excluded.actor_user_id,
         recorded_method = excluded.recorded_method,
         before_state = partner_availability_template_confirmations.after_state,
         after_state = excluded.after_state,
         confirmed_at = CURRENT_TIMESTAMP`,
      [
        newId("avc"),
        targetUserId,
        ageGroupId,
        weekStart,
        templateRevisionId,
        templateVersion,
        actor.user.id,
        recordedMethod,
        JSON.stringify(afterState),
      ],
    );
    await tx.run(
      `INSERT INTO partner_availability_preferences
        (user_id, requires_weekly_confirmation, updated_by_user_id, updated_at)
       VALUES (?, ?, ?, CURRENT_TIMESTAMP)
       ON CONFLICT(user_id) DO UPDATE SET
         requires_weekly_confirmation = excluded.requires_weekly_confirmation,
         updated_by_user_id = excluded.updated_by_user_id,
         updated_at = CURRENT_TIMESTAMP`,
      [
        targetUserId,
        requiresWeeklyConfirmation,
        actor.user.id,
      ],
    );

    let weekRevision = await tx.get<Row>(
      `SELECT * FROM partner_availability_week_revisions
        WHERE user_id = ? AND week_start = ?::DATE FOR UPDATE`,
      [targetUserId, weekStart],
    );
    if (!weekRevision) {
      const revisionId = newId("wvr");
      await tx.run(
        `INSERT INTO partner_availability_week_revisions
          (id, user_id, age_group_id, week_start, version, updated_by_user_id)
         VALUES (?, ?, ?, ?::DATE, 1, ?)`,
        [revisionId, targetUserId, ageGroupId, weekStart, actor.user.id],
      );
      weekRevision = { id: revisionId, version: 1 };
    } else {
      const version = Number(weekRevision.version) + 1;
      await tx.run(
        `UPDATE partner_availability_week_revisions
            SET version = ?, updated_by_user_id = ?, updated_at = CURRENT_TIMESTAMP
          WHERE id = ?`,
        [version, actor.user.id, weekRevision.id],
      );
      weekRevision.version = version;
    }

    const scopedAppointment = actor.capabilities.activeScopedRoles.find(
      (role) => role.ageGroupId === ageGroupId,
    );
    const globalAppointment = actor.capabilities.activeGlobalRoles.find((role) =>
      ["app_admin", "overseer", "assistant_overseer"].includes(role.role));
    for (const entry of normalized) {
      const date = addDays(weekStart, entry.weekday - 1);
      const previous = await tx.get<Row>(
        "SELECT status FROM partner_availability WHERE user_id = ? AND date = ? AND slot = ?",
        [targetUserId, date, entry.slot],
      );
      await tx.run(
        `INSERT INTO partner_availability_history
          (id, revision_id, revision_version, target_user_id, age_group_id, date, slot,
           previous_status, new_status, actor_user_id, delegated, recorded_method,
           recorded_reason, scoped_appointment_id, global_appointment_id)
         VALUES (?, ?, ?, ?, ?, ?::DATE, ?::TIME, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          newId("avh"),
          weekRevision.id,
          weekRevision.version,
          targetUserId,
          ageGroupId,
          date,
          entry.slot,
          previous?.status ?? null,
          entry.status,
          actor.user.id,
          delegated,
          recordedMethod,
          recordedReason,
          delegated ? scopedAppointment?.id ?? null : null,
          delegated && !scopedAppointment ? globalAppointment?.id ?? null : null,
        ],
      );
      await tx.run(
        `INSERT INTO partner_availability
          (id, user_id, age_group_id, date, slot, status, recorded_by_user_id,
           recorded_reason, updated_at, week_revision_id, revision_version, recorded_method_v2)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id, date, slot) DO UPDATE SET
           status = excluded.status,
           recorded_by_user_id = excluded.recorded_by_user_id,
           recorded_reason = excluded.recorded_reason,
           updated_at = excluded.updated_at,
           week_revision_id = excluded.week_revision_id,
           revision_version = excluded.revision_version,
           recorded_method_v2 = excluded.recorded_method_v2`,
        [
          newId("avl"),
          targetUserId,
          ageGroupId,
          date,
          entry.slot,
          entry.status,
          actor.user.id,
          recordedReason,
          now(),
          weekRevision.id,
          weekRevision.version,
          recordedMethod,
        ],
      );
    }
    await audit(
      tx,
      actor.user.id,
      ageGroupId,
      "availability.week.confirm",
      "availability",
      targetUserId,
      beforeRows,
      {
        weekStart,
        templateVersion,
        templateUpdated: saveAsTemplate,
        requiresWeeklyConfirmation,
        delegated,
        recordedMethod,
      },
    );
    return {
      memberId: targetUserId,
      weekStart,
      confirmed: true,
      templateVersion,
      templateUpdated: saveAsTemplate,
      requiresWeeklyConfirmation,
    };
  });
}

export async function getAvailabilityTemplate(
  actor: PartnerActor,
  weekStartValue: unknown,
) {
  const weekStart = typeof weekStartValue === "string" ? weekStartValue : "";
  if (!isValidDate(weekStart) || mondayOf(weekStart) !== weekStart) {
    throw new PartnerError("invalid_week", "Availability week must start on a Monday.");
  }
  const placement = actor.capabilities.activeRosterPlacement;
  if (!placement) throw new PartnerError("not_found", "Resource not found.", 404);
  const companionMode = isCompanionPilotAgeGroup(placement.ageGroupId);
  const availabilityWeekdays = companionMode ? COMPANION_WEEKDAYS : [1, 2, 3, 4];
  const availabilitySlots = companionMode ? COMPANION_SLOT_KEYS : SLOT_KEYS;
  const db = getPartnerDb();
  const defaultSlots = availabilityWeekdays.flatMap((weekday) =>
    availabilitySlots.map((slot) => ({
      weekday,
      slot,
      status: "unavailable",
    })),
  );
  if (db.dialect !== "postgres") {
    const preference = await db.get<Row>(
      "SELECT requires_weekly_confirmation FROM partner_availability_preferences WHERE user_id = ?",
      [actor.user.id],
    );
    return {
      weekStart,
      confirmed: false,
      templateVersion: 0,
      requiresWeeklyConfirmation:
        companionMode && truthy(preference?.requires_weekly_confirmation),
      slots: defaultSlots,
    };
  }
  const [rows, confirmation, preference] = await Promise.all([
    db.all<Row>(
      `SELECT weekday, slot::TEXT, status, revision_version
         FROM partner_availability_templates
        WHERE user_id = ?
        ORDER BY weekday, slot`,
      [actor.user.id],
    ),
    db.get<Row>(
      `SELECT template_revision_version
         FROM partner_availability_template_confirmations
        WHERE user_id = ? AND week_start = ?::DATE`,
      [actor.user.id, weekStart],
    ),
    db.get<Row>(
      `SELECT requires_weekly_confirmation
         FROM partner_availability_preferences
        WHERE user_id = ?`,
      [actor.user.id],
    ),
  ]);
  const requiresWeeklyConfirmation =
    companionMode && truthy(preference?.requires_weekly_confirmation);
  const scopedRows = rows.filter((row) =>
    availabilityWeekdays.includes(Number(row.weekday) as never) &&
    availabilitySlots.includes(String(row.slot).slice(0, 5)),
  );
  return {
    weekStart,
    confirmed: scopedRows.length > 0 && (!requiresWeeklyConfirmation || Boolean(confirmation)),
    templateVersion: Number(scopedRows[0]?.revision_version ?? 0),
    requiresWeeklyConfirmation,
    slots: scopedRows.length
      ? scopedRows.map((row) => ({
        weekday: Number(row.weekday),
        slot: String(row.slot).slice(0, 5),
        status: row.status,
      }))
      : defaultSlots,
  };
}

function mondayOf(date: string): string {
  const parsed = new Date(`${date}T12:00:00Z`);
  const day = parsed.getUTCDay();
  const offset = day === 0 ? -6 : 1 - day;
  parsed.setUTCDate(parsed.getUTCDate() + offset);
  return parsed.toISOString().slice(0, 10);
}

function isoWeekday(date: string): number {
  const day = new Date(`${date}T12:00:00Z`).getUTCDay();
  return day === 0 ? 7 : day;
}

export async function createPlanningWeek(actor: PartnerActor, input: Row) {
  const ageGroupId = requiredId(input.ageGroupId, "age group");
  const weekStart = typeof input.weekStart === "string" ? input.weekStart : "";
  requireSchedule(actor, ageGroupId);
  if (!isValidDate(weekStart) || mondayOf(weekStart) !== weekStart) {
    throw new PartnerError("invalid_week", "Planning week must start on a Monday.");
  }
  const db = getPartnerDb();
  let row = await db.get<Row>(
    "SELECT * FROM partner_planning_weeks WHERE age_group_id = ? AND week_start = ?",
    [ageGroupId, weekStart]
  );
  if (!row) {
    const id = newId("wek");
    const createdAt = now();
    await db.run(
      `INSERT INTO partner_planning_weeks
        (id, age_group_id, week_start, state, revision, created_at, updated_at)
       VALUES (?, ?, ?, 'open', 1, ?, ?) ON CONFLICT(age_group_id, week_start) DO NOTHING`,
      [id, ageGroupId, weekStart, createdAt, createdAt]
    );
    row = await db.get<Row>(
      "SELECT * FROM partner_planning_weeks WHERE age_group_id = ? AND week_start = ?",
      [ageGroupId, weekStart]
    );
    if (row?.id === id) await audit(db, actor.user.id, ageGroupId, "planning_week.create", "planning_week", id);
  }
  if (!row) throw new PartnerError("create_failed", "Could not create the planning week.", 500);
  return { planningWeek: planningWeekDto(row) };
}

function durationMinutes(startTime: string, endTime: string): number {
  const [startHour, startMinute] = startTime.split(":").map(Number);
  const [endHour, endMinute] = endTime.split(":").map(Number);
  return (endHour * 60 + endMinute) - (startHour * 60 + startMinute);
}

function losAngelesLocalToUtc(date: string, hour: number, minute = 0): string {
  const guess = Date.UTC(
    Number(date.slice(0, 4)),
    Number(date.slice(5, 7)) - 1,
    Number(date.slice(8, 10)),
    hour,
    minute,
  );
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(guess));
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  const represented = Date.UTC(
    Number(values.year),
    Number(values.month) - 1,
    Number(values.day),
    Number(values.hour),
    Number(values.minute),
  );
  return new Date(guess - (represented - guess)).toISOString();
}

async function queueReminderJob(
  db: PartnerSql,
  input: {
    userId: string;
    jobType: "publication" | "confirmation" | "assignment_change";
    assignmentMemberId: string;
    confirmationStage?: "publication" | "day_of";
    confirmationVersion?: number;
    scheduledFor: string;
    idempotencyKey: string;
  },
): Promise<boolean> {
  if (db.dialect !== "postgres") return false;
  const preference = await db.get<Row>(
    `SELECT preference.id
       FROM partner_contact_preferences preference
       JOIN partner_phone_identities identity ON identity.id = preference.phone_identity_id
      WHERE identity.user_id = ? AND identity.replaced_at IS NULL
        AND preference.reminder_consent_granted_at IS NOT NULL
        AND preference.reminder_consent_withdrawn_at IS NULL`,
    [input.userId],
  );
  if (!preference) return false;
  const result = await db.run(
    `INSERT INTO partner_reminder_jobs
      (id, user_id, job_type, assignment_member_id, confirmation_stage,
       confirmation_version, contact_preference_id, scheduled_for, idempotency_key)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(idempotency_key) DO NOTHING`,
    [
      newId("rem"),
      input.userId,
      input.jobType,
      input.assignmentMemberId,
      input.confirmationStage ?? null,
      input.confirmationVersion ?? null,
      preference.id,
      input.scheduledFor,
      input.idempotencyKey,
    ],
  );
  return result.changes === 1;
}

export async function generateSuggestions(actor: PartnerActor, input: Row) {
  const planningWeekId = requiredId(input.planningWeekId, "planning week");
  const db = getPartnerDb();
  const week = await db.get<Row>(
    "SELECT * FROM partner_planning_weeks WHERE id = ?",
    [planningWeekId],
  );
  if (!week) throw new PartnerError("not_found", "Resource not found.", 404);
  const ageGroupId = String(week.age_group_id);
  requireSchedule(actor, ageGroupId);
  if (week.state === "closed") {
    throw new PartnerError("week_closed", "This planning week is closed.", 409);
  }

  const memberRows = db.dialect === "postgres"
    ? await db.all<Row>(
      `SELECT placement.id AS placement_id, placement.user_id, placement.age_group_id,
              placement.group_id, placement.unit_id, profile.display_name,
              (
                SELECT COUNT(*)
                FROM partner_assignment_members recent_member
                JOIN partner_assignments recent_assignment
                  ON recent_assignment.id = recent_member.assignment_id
                WHERE recent_member.user_id = placement.user_id
                  AND recent_member.active = 1
                  AND recent_assignment.status <> 'cancelled'
                  AND recent_assignment.date::DATE >= (?::DATE - INTERVAL '28 days')
                  AND recent_assignment.date::DATE < ?::DATE
              ) AS recent_assignment_count
         FROM partner_roster_placements placement
         JOIN partner_profiles profile ON profile.id = placement.user_id
        WHERE placement.age_group_id = ? AND placement.ended_at IS NULL AND profile.active = 1
        ORDER BY profile.display_name, profile.id`,
      [week.week_start, week.week_start, ageGroupId],
    )
    : await db.all<Row>(
      `SELECT membership.id AS placement_id, membership.user_id, membership.age_group_id,
              membership.group_id, membership.unit_id, profile.display_name
         FROM partner_memberships membership
         JOIN partner_profiles profile ON profile.id = membership.user_id
        WHERE membership.age_group_id = ? AND membership.active = 1 AND profile.active = 1
        ORDER BY profile.display_name, profile.id`,
      [ageGroupId],
    );
  const locations = await db.all<Row>(
    `SELECT location.id, cluster.region
       FROM locations location
       JOIN clusters cluster ON cluster.id = location.cluster_id
      WHERE location.active = TRUE
      ORDER BY location.id`,
  );
  const defaultLocationIds = locations.map((location) => String(location.id));
  if (defaultLocationIds.length === 0) {
    throw new PartnerError("locations_required", "Approve at least one location before generating suggestions.", 409);
  }
  const favorites = db.dialect === "postgres"
    ? await db.all<Row>(
      `SELECT user_id, location_id
         FROM partner_member_location_favorites
        WHERE removed_at IS NULL`,
    )
    : [];
  const favoriteRegions = db.dialect === "postgres"
    ? await db.all<Row>(
      `SELECT user_id, region
         FROM partner_member_region_favorites
        WHERE removed_at IS NULL`,
    )
    : [];
  const locationIdsByRegion = new Map<string, string[]>();
  for (const location of locations) {
    const ids = locationIdsByRegion.get(String(location.region)) ?? [];
    ids.push(String(location.id));
    locationIdsByRegion.set(String(location.region), ids);
  }
  const favoritesByUser = new Map<string, string[]>();
  for (const favorite of favorites) {
    const values = favoritesByUser.get(String(favorite.user_id)) ?? [];
    values.push(String(favorite.location_id));
    favoritesByUser.set(String(favorite.user_id), values);
  }
  for (const favorite of favoriteRegions) {
    const values = favoritesByUser.get(String(favorite.user_id)) ?? [];
    values.push(...(locationIdsByRegion.get(String(favorite.region)) ?? []));
    favoritesByUser.set(String(favorite.user_id), [...new Set(values)]);
  }
  const availabilityRows = await db.all<Row>(
    `SELECT user_id, date, slot, status
       FROM partner_availability
      WHERE age_group_id = ? AND date >= ? AND date <= ?`,
    [ageGroupId, String(week.week_start), addDays(String(week.week_start), 6)],
  );
  const availabilityRevisionRows = db.dialect === "postgres"
    ? await db.all<Row>(
      `SELECT user_id, version
         FROM partner_availability_week_revisions
        WHERE age_group_id = ? AND week_start = ?::DATE`,
      [ageGroupId, week.week_start],
    )
    : [];
  const capturedAvailabilityRevisions = new Map(
    availabilityRevisionRows.map((revision) => [
      String(revision.user_id),
      Number(revision.version),
    ]),
  );
  const lockedRows = await db.all<Row>(
    `SELECT assignment.id, assignment.date, assignment.start_time, assignment.end_time,
            assignment.location_id, member.user_id
       FROM partner_assignments assignment
       JOIN partner_assignment_members member
         ON member.assignment_id = assignment.id AND member.active = 1
      WHERE assignment.planning_week_id = ?
        AND assignment.status IN ('published', 'changed')
      ORDER BY assignment.id, member.seat_number`,
    [planningWeekId],
  );
  const lockedById = new Map<string, Row[]>();
  for (const row of lockedRows) {
    const values = lockedById.get(String(row.id)) ?? [];
    values.push(row);
    lockedById.set(String(row.id), values);
  }
  const castingLots = input.mode === "casting_lots";
  const lotSeed = castingLots ? newOpaqueToken() : "";
  const aliasByUserId = new Map(
    memberRows.map((member) => {
      const userId = String(member.user_id);
      return [
        userId,
        castingLots
          ? `lot_${createHash("sha256").update(`${lotSeed}:${userId}`).digest("hex")}`
          : userId,
      ];
    }),
  );
  const userIdByAlias = new Map(
    [...aliasByUserId.entries()].map(([userId, alias]) => [alias, userId]),
  );
  const alias = (userId: unknown) =>
    aliasByUserId.get(String(userId)) ?? String(userId);
  const restore = (userId: string) =>
    userIdByAlias.get(userId) ?? userId;
  const normalizedInput = {
    members: memberRows.map((member) => ({
      id: alias(member.user_id),
      displayName: String(member.display_name),
      ageGroupId: String(member.age_group_id),
      groupId: String(member.group_id),
      unitId: member.unit_id ? String(member.unit_id) : "",
      preferredLocationIds: favoritesByUser.get(String(member.user_id)) ?? [],
      recentAssignmentCount: Number(member.recent_assignment_count ?? 0),
    })),
    availability: availabilityRows.map((entry) => ({
      memberId: alias(entry.user_id),
      date: String(entry.date).slice(0, 10),
      startTime: String(entry.slot).slice(0, 5),
      status: String(entry.status) as "available" | "unavailable" | "unsure" | "unknown",
      // Favorites influence the solver's recommendation score; they never
      // remove an otherwise approved location from matching eligibility.
      locationIds: defaultLocationIds,
    })),
    lockedAssignments: [...lockedById.entries()].map(([id, rows]) => ({
      id,
      date: String(rows[0].date).slice(0, 10),
      startTime: String(rows[0].start_time).slice(0, 5),
      endTime: String(rows[0].end_time).slice(0, 5),
      locationId: String(rows[0].location_id),
      memberIds: rows.map((row) => alias(row.user_id)),
    })),
    includeCrossGroup: true,
    allowBridgeHandoffs: false,
    minimumContinuousMinutes: 60 as const,
    allowedAgeGroupIds: [ageGroupId] as [string],
    snapshotVersion: `${planningWeekId}:${week.revision}`,
  };
  const rawSolved = solvePartnerSchedule(normalizedInput);
  const solved = {
    ...rawSolved,
    assignments: rawSolved.assignments.map((assignment) => ({
      ...assignment,
      memberIds: assignment.memberIds.map(restore),
    })),
    bridgeBundles: rawSolved.bridgeBundles.map((bundle) => ({
      ...bundle,
      bridgeMemberId: restore(bundle.bridgeMemberId),
    })),
    unsureAlternatives: rawSolved.unsureAlternatives.map((alternative) => ({
      ...alternative,
      memberIds: alternative.memberIds.map(restore),
    })),
    gaps: rawSolved.gaps.map((gap) => ({
      ...gap,
      memberId: restore(gap.memberId),
    })),
  };
  const assignments = solved.assignments.filter(
    (assignment) =>
      assignment.source === "suggested" &&
      assignment.bridgeBundleId === null &&
      durationMinutes(assignment.startTime, assignment.endTime) >= 60,
  );

  if (db.dialect === "sqlite") {
    return {
      run: { id: solved.metadata.runId, version: 1, planningWeekRevision: Number(week.revision) },
      suggestions: assignments,
      gaps: solved.gaps,
      conflicts: solved.conflicts,
      mode: castingLots ? "casting_lots" : "recommended",
    };
  }

  const scopedAuthority = actor.capabilities.activeScopedRoles.find(
    (role) => role.ageGroupId === ageGroupId,
  );
  const globalAuthority = actor.capabilities.activeGlobalRoles.find((role) =>
    role.role === "overseer" || role.role === "assistant_overseer");
  if (!scopedAuthority && !globalAuthority) {
    throw new PartnerError("not_found", "Resource not found.", 404);
  }
  const inputSnapshot = JSON.stringify(normalizedInput);
  const runId = newId("run");
  const generatedAt = now();
  const persistedSuggestions: Array<Row> = [];
  await db.transaction(async (tx) => {
    await tx.run(
      `INSERT INTO partner_suggestion_runs
        (id, actor_user_id, scoped_appointment_id, global_appointment_id,
         planning_week_id, run_kind, age_group_id, include_other_groups,
         objective_key, objective, algorithm_id, algorithm_version, rules_version,
         run_version, expected_planning_week_revision, input_snapshot,
         input_snapshot_hash, status, created_at, started_at, completed_at, expires_at)
       VALUES (?, ?, ?, ?, ?, 'weekly', ?, TRUE, ?, ?::JSONB,
         ?, ?, 1, 1, ?, ?::JSONB, ?, 'completed',
         ?, ?, ?, ?)`,
      [
        runId,
        actor.user.id,
        scopedAuthority?.id ?? null,
        globalAuthority?.id ?? null,
        planningWeekId,
        ageGroupId,
        castingLots ? "casting-lots-v1" : "launch-v1",
        JSON.stringify({
          ...solved.metadata.objective,
          mode: castingLots ? "casting_lots" : "recommended",
        }),
        castingLots
          ? "availability-safe-casting-lots"
          : "deterministic-partner-solver",
        PARTNER_SOLVER_VERSION,
        Number(week.revision),
        inputSnapshot,
        createHash("sha256").update(inputSnapshot, "utf8").digest(),
        generatedAt,
        generatedAt,
        generatedAt,
        new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
      ],
    );
    for (const [index, assignment] of assignments.entries()) {
      const itemId = newId("sug");
      const evidence = {
        assignment,
        explanation: assignment.explanation,
      };
      await tx.run(
        `INSERT INTO partner_suggestion_items
          (id, suggestion_run_id, suggestion_kind, member_ids, rank, objective_score,
           score_components, explanation_codes, expected_run_version,
           expected_planning_week_revision, expected_assignment_versions)
         VALUES (?, ?, ?, ?, ?, ?, ?::JSONB, ?, 1, ?, '{}'::JSONB)`,
        [
          itemId,
          runId,
          assignment.kind === "triple" ? "trio" : "pair",
          assignment.memberIds,
          index + 1,
          assignment.memberIds.length * durationMinutes(assignment.startTime, assignment.endTime),
          JSON.stringify(evidence),
          assignment.explanation.warnings,
          Number(week.revision),
        ],
      );
      persistedSuggestions.push({
        ...assignment,
        id: itemId,
        rank: index + 1,
        status: "proposed",
      });
      const firstGroupId = memberRows.find(
        (member) => String(member.user_id) === assignment.memberIds[0],
      )?.group_id;
      for (const [seatIndex, userId] of assignment.memberIds.entries()) {
        const member = memberRows.find((candidate) => String(candidate.user_id) === userId);
        const revision = await tx.get<Row>(
          `SELECT version FROM partner_availability_week_revisions
            WHERE user_id = ? AND week_start = ?::DATE`,
          [userId, week.week_start],
        );
        const capturedRevision = capturedAvailabilityRevisions.get(userId);
        if (
          !member ||
          !revision ||
          capturedRevision === undefined ||
          Number(revision.version) !== capturedRevision
        ) {
          throw new PartnerError(
            "stale_availability",
            "Availability changed while suggestions were generated. Generate a fresh draft.",
            409,
          );
        }
        await tx.run(
          `INSERT INTO partner_suggestion_item_members
            (id, suggestion_item_id, seat_number, user_id, roster_placement_id,
             group_id_snapshot, unit_id_snapshot, tier, availability_revision_version)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            newId("sgm"),
            itemId,
            seatIndex + 1,
            userId,
            member.placement_id,
            member.group_id,
            member.unit_id,
            member.group_id === firstGroupId ? "same_group" : "other_group",
            capturedRevision,
          ],
        );
      }
    }
  });
  return {
    run: { id: runId, version: 1, planningWeekRevision: Number(week.revision) },
    suggestions: persistedSuggestions,
    gaps: solved.gaps,
    conflicts: solved.conflicts,
    mode: castingLots ? "casting_lots" : "recommended",
  };
}

export async function reviewSuggestion(
  actor: PartnerActor,
  suggestionIdValue: unknown,
  input: Row,
) {
  const suggestionId = requiredId(suggestionIdValue, "suggestion");
  const action = String(input.action ?? "");
  if (!["approve", "reject", "lock", "unlock", "apply"].includes(action)) {
    throw new PartnerError("invalid_action", "Choose approve, reject, lock, unlock, or apply.");
  }
  const expectedRunVersion = Number(input.expectedRunVersion);
  const expectedLockVersion = Number(input.expectedLockVersion);
  const expectedPlanningWeekRevision = Number(input.expectedPlanningWeekRevision);
  if (
    !Number.isInteger(expectedRunVersion) ||
    !Number.isInteger(expectedLockVersion) ||
    !Number.isInteger(expectedPlanningWeekRevision)
  ) {
    throw new PartnerError(
      "invalid_version",
      "Refresh the suggestions before making this change.",
      409,
    );
  }
  const reason = typeof input.reason === "string"
    ? input.reason.trim().slice(0, 500)
    : null;
  if (action === "reject" && (!reason || reason.length < 2)) {
    throw new PartnerError("reason_required", "Record a short reason for this decision.");
  }

  const db = getPartnerDb();
  if (db.dialect !== "postgres") {
    throw new PartnerError(
      "postgres_required",
      "Reviewed suggestions require the pilot Postgres database.",
      503,
    );
  }
  return db.transaction(async (tx) => {
    const preflight = await tx.get<Row>(
      `SELECT run.planning_week_id
         FROM partner_suggestion_items item
         JOIN partner_suggestion_runs run ON run.id = item.suggestion_run_id
        WHERE item.id = ?`,
      [suggestionId],
    );
    if (!preflight) throw new PartnerError("not_found", "Resource not found.", 404);
    await lockPlanningWeek(tx, String(preflight.planning_week_id));
    const item = await tx.get<Row>(
      `SELECT item.*, run.planning_week_id, run.age_group_id, run.run_version,
              week.revision AS planning_week_revision, week.week_start
         FROM partner_suggestion_items item
         JOIN partner_suggestion_runs run ON run.id = item.suggestion_run_id
         JOIN partner_planning_weeks week ON week.id = run.planning_week_id
        WHERE item.id = ? FOR UPDATE`,
      [suggestionId],
    );
    if (!item) throw new PartnerError("not_found", "Resource not found.", 404);
    if (String(item.planning_week_id) !== String(preflight.planning_week_id)) {
      throw new PartnerError("stale_suggestion", "This suggestion changed. Refresh before continuing.", 409);
    }
    const lockedWeek = await tx.get<Row>(
      "SELECT revision FROM partner_planning_weeks WHERE id = ? FOR UPDATE",
      [item.planning_week_id],
    );
    const ageGroupId = String(item.age_group_id);
    requireSchedule(actor, ageGroupId);
    if (
      Number(item.run_version) !== expectedRunVersion ||
      Number(item.lock_version) !== expectedLockVersion ||
      Number(item.planning_week_revision) !== expectedPlanningWeekRevision ||
      Number(lockedWeek?.revision) !== expectedPlanningWeekRevision
    ) {
      throw new PartnerError(
        "stale_suggestion",
        "This suggestion or planning week changed. Refresh before continuing.",
        409,
      );
    }
    const scopedAuthority = actor.capabilities.activeScopedRoles.find(
      (role) => role.ageGroupId === ageGroupId,
    );
    const globalAuthority = actor.capabilities.activeGlobalRoles.find((role) =>
      role.role === "overseer" || role.role === "assistant_overseer");
    if (!scopedAuthority && !globalAuthority) {
      throw new PartnerError("not_found", "Resource not found.", 404);
    }
    const resultingStatus = action === "approve"
      ? "approved"
      : action === "reject"
        ? "rejected"
        : action === "lock"
          ? "locked"
          : action === "unlock"
            ? "approved"
            : "applied";
    let appliedAssignmentId: string | null = null;
    if (action === "apply") {
      const memberRevisions = await tx.all<Row>(
        `SELECT item_member.user_id,
                item_member.availability_revision_version AS expected_version,
                week_revision.version AS current_version
           FROM partner_suggestion_item_members item_member
           LEFT JOIN partner_availability_week_revisions week_revision
             ON week_revision.user_id = item_member.user_id
            AND week_revision.week_start = ?::DATE
          WHERE item_member.suggestion_item_id = ?`,
        [item.week_start, suggestionId],
      );
      if (
        memberRevisions.length < 2 ||
        memberRevisions.some(
          (revision) =>
            revision.current_version === null ||
            Number(revision.current_version) !== Number(revision.expected_version),
        )
      ) {
        throw new PartnerError(
          "stale_availability",
          "A suggested member changed availability. Generate a fresh draft.",
          409,
        );
      }
      const scoreComponents = typeof item.score_components === "string"
        ? JSON.parse(item.score_components)
        : item.score_components as Row;
      const assignment = (scoreComponents as Row)?.assignment as Row | undefined;
      if (!assignment) {
        throw new PartnerError("invalid_suggestion", "Suggestion evidence is incomplete.", 409);
      }
      const memberIds = Array.isArray(assignment.memberIds)
        ? assignment.memberIds.map(String)
        : [];
      if (memberIds.length < 2 || memberIds.length > 3) {
        throw new PartnerError("invalid_suggestion", "Suggestion members are invalid.", 409);
      }
      await lockUsersAuthority(tx, memberIds);
      const startTime = String(assignment.startTime);
      const endTime = String(assignment.endTime);
      if (durationMinutes(startTime, endTime) < 60) {
        throw new PartnerError("invalid_suggestion", "Suggestions must share at least one continuous hour.", 409);
      }
      const locationId = Number(assignment.locationId);
      if (!Number.isInteger(locationId)) {
        throw new PartnerError("invalid_suggestion", "Suggestion location is invalid.", 409);
      }
      const overlapPlaceholders = memberIds.map(() => "?").join(",");
      const overlap = await tx.get<Row>(
        `SELECT assignment.id
           FROM partner_assignments assignment
           JOIN partner_assignment_members member
             ON member.assignment_id = assignment.id AND member.active = 1
          WHERE member.user_id IN (${overlapPlaceholders})
            AND assignment.date = ?
            AND assignment.status <> 'cancelled'
            AND assignment.start_time < ?
            AND assignment.end_time > ?
          LIMIT 1`,
        [...memberIds, assignment.date, endTime, startTime],
      );
      if (overlap) {
        throw new PartnerError(
          "assignment_conflict",
          "A suggested member already has an overlapping assignment.",
          409,
        );
      }
      appliedAssignmentId = newId("asn");
      const createdAt = now();
      await tx.run(
        `INSERT INTO partner_assignments
          (id, planning_week_id, age_group_id, date, start_time, end_time, location_id,
           status, exception_reason, version, created_by_user_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'draft', ?, 1, ?, ?, ?)`,
        [
          appliedAssignmentId,
          item.planning_week_id,
          ageGroupId,
          assignment.date,
          startTime,
          endTime,
          locationId,
          memberIds.length === 3
            ? "Three-person team prevents an available member from being unmatched."
            : null,
          actor.user.id,
          createdAt,
          createdAt,
        ],
      );
      for (const [index, userId] of memberIds.entries()) {
        const placement = await tx.get<Row>(
          `SELECT group_id, unit_id
             FROM partner_roster_placements
            WHERE user_id = ? AND ended_at IS NULL AND age_group_id = ?`,
          [userId, ageGroupId],
        );
        if (!placement) {
          throw new PartnerError("stale_suggestion", "A suggested member changed groups.", 409);
        }
        await tx.run(
          `INSERT INTO partner_assignment_members
            (id, assignment_id, user_id, seat_number, group_id_snapshot,
             unit_id_snapshot, active, created_at)
           VALUES (?, ?, ?, ?, ?, ?, 1, ?)`,
          [
            newId("set"),
            appliedAssignmentId,
            userId,
            index + 1,
            placement.group_id,
            placement.unit_id,
            createdAt,
          ],
        );
      }
    }

    await tx.run(
      `INSERT INTO partner_suggestion_item_actions
        (id, suggestion_item_id, actor_user_id, scoped_appointment_id,
         global_appointment_id, action, expected_run_version,
         expected_item_lock_version, expected_planning_week_revision,
         expected_assignment_versions, resulting_status, applied_assignment_id, reason)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '{}'::JSONB, ?, ?, ?)`,
      [
        newId("sga"),
        suggestionId,
        actor.user.id,
        scopedAuthority?.id ?? null,
        globalAuthority?.id ?? null,
        action,
        expectedRunVersion,
        expectedLockVersion,
        expectedPlanningWeekRevision,
        resultingStatus,
        appliedAssignmentId,
        reason,
      ],
    );
    if (appliedAssignmentId) {
      const advancedWeek = await tx.run(
        `UPDATE partner_planning_weeks
            SET revision = revision + 1, updated_at = ?
          WHERE id = ? AND revision = ?`,
        [now(), item.planning_week_id, expectedPlanningWeekRevision],
      );
      if (advancedWeek.changes !== 1) {
        throw new PartnerError(
          "stale_suggestion",
          "This planning week changed. Refresh before applying the draft.",
          409,
        );
      }
    }
    return {
      id: suggestionId,
      status: resultingStatus,
      lockVersion: expectedLockVersion + 1,
      appliedAssignmentId,
      planningWeekRevision: expectedPlanningWeekRevision + (appliedAssignmentId ? 1 : 0),
    };
  });
}

export async function getLocationPreferences(actor: PartnerActor) {
  const db = getPartnerDb();
  if (db.dialect !== "postgres") {
    return { favoriteLocationIds: [], favoriteRegions: [], requests: [] };
  }
  const [favorites, favoriteRegions, requests] = await Promise.all([
    db.all<Row>(
      `SELECT location_id
         FROM partner_member_location_favorites
        WHERE user_id = ? AND removed_at IS NULL
        ORDER BY created_at`,
      [actor.user.id],
    ),
    db.all<Row>(
      `SELECT region
         FROM partner_member_region_favorites
        WHERE user_id = ? AND removed_at IS NULL
        ORDER BY created_at`,
      [actor.user.id],
    ),
    db.all<Row>(
      `SELECT id, requested_location_id, requested_location_label, request_reason,
              requested_address, status, approved_location_id, review_reason,
              created_at, reviewed_at
         FROM partner_location_requests
        WHERE requested_by_user_id = ?
        ORDER BY created_at DESC`,
      [actor.user.id],
    ),
  ]);
  return {
    favoriteLocationIds: favorites.map((row) => Number(row.location_id)),
    favoriteRegions: favoriteRegions.map((row) => String(row.region)),
    requests: requests.map((row) => ({
      id: row.id,
      requestedLocationId: row.requested_location_id,
      requestedLocationLabel: row.requested_location_label,
      requestedAddress: row.requested_address,
      reason: row.request_reason,
      status: row.status,
      approvedLocationId: row.approved_location_id,
      reviewReason: row.review_reason,
      createdAt: row.created_at,
      reviewedAt: row.reviewed_at,
    })),
  };
}

export async function listLocationRequests(
  actor: PartnerActor,
  ageGroupIdValue: unknown,
) {
  const ageGroupId = requiredId(ageGroupIdValue, "age group");
  if (!actor.isAppAdmin) requireSchedule(actor, ageGroupId);
  const db = getPartnerDb();
  if (db.dialect !== "postgres") return { requests: [] };
  const rows = await db.all<Row>(
    `SELECT request.id, request.requested_location_id,
            request.requested_location_label, request.requested_address,
            request.request_reason, request.status, request.approved_location_id,
            request.review_reason, request.created_at, request.reviewed_at,
            profile.id AS requester_id, profile.display_name AS requester_name
       FROM partner_location_requests request
       JOIN partner_profiles profile ON profile.id = request.requested_by_user_id
      WHERE request.age_group_id = ?
      ORDER BY
        CASE WHEN request.status = 'pending' THEN 0 ELSE 1 END,
        request.created_at DESC
      LIMIT 200`,
    [ageGroupId],
  );
  const requesterNames = compactMemberNames([
    ...new Map(rows.map((row) => [
      String(row.requester_id),
      { id: String(row.requester_id), displayName: String(row.requester_name) },
    ])).values(),
  ]);
  return {
    requests: rows.map((row) => ({
      id: row.id,
      requesterName: requesterNames.get(String(row.requester_id)) ?? row.requester_name,
      requestedLocationId: row.requested_location_id,
      requestedLocationLabel: row.requested_location_label,
      requestedAddress: row.requested_address,
      reason: row.request_reason,
      status: row.status,
      approvedLocationId: row.approved_location_id,
      reviewReason: row.review_reason,
      createdAt: row.created_at,
      reviewedAt: row.reviewed_at,
    })),
  };
}

export async function setLocationFavorite(actor: PartnerActor, input: Row) {
  const region = typeof input.region === "string"
    ? input.region.trim().replace(/\s+/g, " ").slice(0, 100)
    : "";
  const favorite = input.favorite !== false;
  const db = getPartnerDb();
  if (region) {
    if (region.length < 2) throw new PartnerError("invalid_region", "Choose a valid region.");
    if (db.dialect !== "postgres") return { region, favorite };
    const exists = await db.get<Row>("SELECT id FROM clusters WHERE region = ? LIMIT 1", [region]);
    if (!exists) throw new PartnerError("invalid_region", "Choose a directory region.");
    if (favorite) {
      await db.run(
        `INSERT INTO partner_member_region_favorites (id, user_id, region)
         VALUES (?, ?, ?)
         ON CONFLICT(user_id, region) WHERE removed_at IS NULL DO NOTHING`,
        [newId("frg"), actor.user.id, region],
      );
    } else {
      await db.run(
        `UPDATE partner_member_region_favorites
            SET removed_at = ?, removed_by_user_id = ?
          WHERE user_id = ? AND region = ? AND removed_at IS NULL`,
        [now(), actor.user.id, actor.user.id, region],
      );
    }
    return { region, favorite };
  }
  const locationId = Number(input.locationId);
  if (!Number.isInteger(locationId)) {
    throw new PartnerError("invalid_location", "Choose a valid location.");
  }
  if (db.dialect !== "postgres") return { locationId, favorite };
  const location = await db.get<Row>(
    "SELECT id FROM locations WHERE id = ? AND active = TRUE",
    [locationId],
  );
  if (!location) throw new PartnerError("invalid_location", "Choose an active location.");
  if (favorite) {
    await db.run(
      `INSERT INTO partner_member_location_favorites
        (id, user_id, location_id)
       VALUES (?, ?, ?)
       ON CONFLICT(user_id, location_id) WHERE removed_at IS NULL DO NOTHING`,
      [newId("fav"), actor.user.id, locationId],
    );
  } else {
    await db.run(
      `UPDATE partner_member_location_favorites
          SET removed_at = ?, removed_by_user_id = ?
        WHERE user_id = ? AND location_id = ? AND removed_at IS NULL`,
      [now(), actor.user.id, actor.user.id, locationId],
    );
  }
  return { locationId, favorite };
}

export async function requestLocation(actor: PartnerActor, input: Row) {
  const placement = actor.capabilities.activeRosterPlacement;
  if (!placement) throw new PartnerError("not_found", "Resource not found.", 404);
  const requestedLocationId = input.locationId === undefined || input.locationId === null
    ? null
    : Number(input.locationId);
  const requestedLocationLabel = typeof input.label === "string"
    ? input.label.trim().replace(/\s+/g, " ").slice(0, 160)
    : null;
  const requestedAddress = typeof input.address === "string"
    ? input.address.trim().replace(/\s+/g, " ").slice(0, 200)
    : null;
  const reason = typeof input.reason === "string"
    ? input.reason.trim().slice(0, 500)
    : "";
  if (
    (requestedLocationId === null && (
      !requestedLocationLabel ||
      requestedLocationLabel.length < 2 ||
      !requestedAddress ||
      requestedAddress.length < 4
    )) ||
    reason.length < 2
  ) {
    throw new PartnerError("invalid_request", "Describe the requested place and why it would help.");
  }
  const db = getPartnerDb();
  if (db.dialect !== "postgres") {
    return { id: newId("lrq"), status: "pending" };
  }
  const id = newId("lrq");
  await db.run(
    `INSERT INTO partner_location_requests
      (id, requested_by_user_id, age_group_id, requested_location_id,
       requested_location_label, requested_address, request_reason)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      actor.user.id,
      placement.ageGroupId,
      requestedLocationId,
      requestedLocationLabel,
      requestedAddress,
      reason,
    ],
  );
  await audit(
    db,
    actor.user.id,
    placement.ageGroupId,
    "location.request",
    "location_request",
    id,
    null,
    { requestedLocationId, requestedLocationLabel, requestedAddress, reason },
  );
  return { id, status: "pending" };
}

export async function reviewLocationRequest(
  actor: PartnerActor,
  requestIdValue: unknown,
  input: Row,
) {
  const requestId = requiredId(requestIdValue, "location request");
  const status = String(input.status ?? "");
  if (!["approved", "declined"].includes(status)) {
    throw new PartnerError("invalid_status", "Choose approved or declined.");
  }
  const reason = typeof input.reason === "string" ? input.reason.trim().slice(0, 500) : "";
  let approvedLocationId = status === "approved" && input.approvedLocationId !== undefined
    ? Number(input.approvedLocationId)
    : null;
  const approvedClusterId = Number(input.approvedClusterId);
  const traffic = Math.max(1, Math.min(4, Number(input.traffic ?? 2)));
  const approvedType = input.approvedType === "university-campus"
    ? "university-campus"
    : input.approvedType === "strip"
      ? "strip"
      : "shopping-center";
  if (
    reason.length < 2 ||
    (
      status === "approved" &&
      !Number.isInteger(approvedLocationId) &&
      !Number.isInteger(approvedClusterId)
    )
  ) {
    throw new PartnerError("invalid_request", "Choose the approved location and record the decision.");
  }
  const db = getPartnerDb();
  return db.transaction(async (tx) => {
    const request = await tx.get<Row>(
      `SELECT * FROM partner_location_requests
        WHERE id = ? AND status = 'pending' FOR UPDATE`,
      [requestId],
    );
    if (!request) throw new PartnerError("not_found", "Resource not found.", 404);
    if (!actor.isAppAdmin) requireSchedule(actor, String(request.age_group_id));
    if (
      status === "approved" &&
      !Number.isInteger(approvedLocationId) &&
      (!request.requested_location_label || !request.requested_address)
    ) {
      throw new PartnerError("invalid_request", "This request does not include enough detail to create a place.");
    }
    if (status === "approved" && !Number.isInteger(approvedLocationId)) {
      const cluster = await tx.get<Row>("SELECT id FROM clusters WHERE id = ?", [approvedClusterId]);
      if (!cluster) throw new PartnerError("invalid_cluster", "Choose a valid region or cluster.");
      const created = await tx.get<Row>(
        `INSERT INTO locations
          (cluster_id, name, chain, type, address, active, traffic)
         VALUES (?, ?, '', ?, ?, TRUE, ?)
         RETURNING id`,
        [
          approvedClusterId,
          request.requested_location_label,
          approvedType,
          request.requested_address,
          traffic,
        ],
      );
      approvedLocationId = Number(created?.id);
    }
    const reviewed = await tx.run(
      `UPDATE partner_location_requests
          SET status = ?, reviewed_by_user_id = ?, reviewed_at = ?, review_reason = ?,
              approved_location_id = ?, updated_at = ?
        WHERE id = ? AND status = 'pending'`,
      [
        status,
        actor.user.id,
        now(),
        reason,
        approvedLocationId,
        now(),
        requestId,
      ],
    );
    if (reviewed.changes !== 1) {
      throw new PartnerError("stale_request", "This place request was already reviewed.", 409);
    }
    return { id: requestId, status, approvedLocationId };
  });
}

export async function changeAssignmentLocation(
  actor: PartnerActor,
  assignmentIdValue: unknown,
  input: Row,
) {
  const assignmentId = requiredId(assignmentIdValue, "assignment");
  const expectedVersion = Number(input.version);
  const nextLocationId = Number(input.locationId);
  const reason = typeof input.reason === "string" ? input.reason.trim().slice(0, 500) : "";
  const capacityOverrideReason = typeof input.capacityOverrideReason === "string"
    ? input.capacityOverrideReason.trim().slice(0, 500)
    : "";
  if (!Number.isInteger(expectedVersion) || !Number.isInteger(nextLocationId) || reason.length < 2) {
    throw new PartnerError("invalid_request", "Choose a location, current version, and short reason.");
  }
  const db = getPartnerDb();
  return db.transaction(async (tx) => {
    const assignment = await tx.get<Row>(
      "SELECT * FROM partner_assignments WHERE id = ?",
      [assignmentId],
    );
    if (!assignment || assignment.status === "cancelled") {
      throw new PartnerError("not_found", "Resource not found.", 404);
    }
    if (Number(assignment.version) !== expectedVersion) {
      throw new PartnerError("stale_version", "This assignment changed. Refresh and try again.", 409);
    }
    const assigned = await tx.get<Row>(
      `SELECT id FROM partner_assignment_members
        WHERE assignment_id = ? AND user_id = ? AND active = 1`,
      [assignmentId, actor.user.id],
    );
    if (!assigned || !assignment.published_at) {
      requireSchedule(actor, String(assignment.age_group_id));
    }
    const location = await tx.get<Row>(
      "SELECT id, traffic FROM locations WHERE id = ? AND active = TRUE",
      [nextLocationId],
    );
    if (!location) throw new PartnerError("invalid_location", "Choose an active location.");
    const overlapping = await tx.get<Row>(
      `SELECT COUNT(*) AS count
         FROM partner_assignments
        WHERE id <> ?
          AND location_id = ?
          AND date = ?
          AND status <> 'cancelled'
          AND start_time < ?
          AND end_time > ?`,
      [
        assignmentId,
        nextLocationId,
        assignment.date,
        assignment.end_time,
        assignment.start_time,
      ],
    );
    const capacity = Math.max(1, Math.min(4, Number(location.traffic ?? 2)));
    const projectedTeams = Number(overlapping?.count ?? 0) + 1;
    if (projectedTeams > capacity && capacityOverrideReason.length < 2) {
      throw new PartnerError(
        "capacity_warning",
        `This place is expected to support ${capacity} team${capacity === 1 ? "" : "s"} at that time. Confirm an override reason to continue.`,
        409,
      );
    }
    const changedAt = now();
    const changed = await tx.run(
      tx.dialect === "postgres"
        ? `UPDATE partner_assignments
              SET location_id = ?, version = version + 1,
                  location_change_version = location_change_version + 1,
                  status = CASE WHEN published_at IS NULL THEN 'draft' ELSE 'changed' END,
                  updated_at = ?
            WHERE id = ? AND version = ?`
        : `UPDATE partner_assignments
              SET location_id = ?, version = version + 1,
                  status = CASE WHEN published_at IS NULL THEN 'draft' ELSE 'changed' END,
                  updated_at = ?
            WHERE id = ? AND version = ?`,
      [nextLocationId, changedAt, assignmentId, expectedVersion],
    );
    if (changed.changes !== 1) {
      throw new PartnerError("stale_version", "This assignment changed. Refresh and try again.", 409);
    }
    const seats = await tx.all<Row>(
      "SELECT * FROM partner_assignment_members WHERE assignment_id = ? AND active = 1",
      [assignmentId],
    );
    const confirmationsReset = Boolean(assignment.published_at);
    if (confirmationsReset) {
      await tx.run(
        `UPDATE partner_assignment_members
            SET confirmation_status = 'awaiting',
                confirmation_note = NULL,
                confirmation_version = confirmation_version + 1,
                responded_at = NULL,
                recorded_by_user_id = NULL,
                recorded_method = NULL
          WHERE assignment_id = ? AND active = 1`,
        [assignmentId],
      );
    }
    if (tx.dialect === "postgres") {
      const changeVersion = Number(assignment.location_change_version ?? 0) + 1;
      await tx.run(
        `INSERT INTO partner_assignment_location_changes
          (id, assignment_id, change_version, previous_location_id, next_location_id,
           actor_user_id, reason, confirmation_reset_version)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          newId("loc"),
          assignmentId,
          changeVersion,
          assignment.location_id,
          nextLocationId,
          actor.user.id,
          reason,
          changeVersion,
        ],
      );
      if (projectedTeams > capacity) {
        await tx.run(
          `INSERT INTO partner_location_capacity_warning_overrides
            (id, location_id, date, start_time, end_time, override_kind,
             reason, recorded_by_user_id)
           VALUES (?, ?, ?::DATE, ?::TIME, ?::TIME, 'suppress_warning', ?, ?)
           ON CONFLICT (location_id, date, start_time, end_time)
             WHERE revoked_at IS NULL
           DO UPDATE SET reason = EXCLUDED.reason,
                         recorded_by_user_id = EXCLUDED.recorded_by_user_id,
                         created_at = CURRENT_TIMESTAMP`,
          [
            newId("lco"),
            nextLocationId,
            assignment.date,
            assignment.start_time,
            assignment.end_time,
            capacityOverrideReason,
            actor.user.id,
          ],
        );
      }
      for (const seat of confirmationsReset ? seats : []) {
        await tx.run(
          `UPDATE partner_assignment_member_confirmations
              SET superseded_at = ?
            WHERE assignment_member_id = ? AND superseded_at IS NULL`,
          [changedAt, seat.id],
        );
        for (const stage of ["publication", "day_of"]) {
          const latest = await tx.get<Row>(
            `SELECT COALESCE(MAX(version), 0) AS version
               FROM partner_assignment_member_confirmations
              WHERE assignment_member_id = ? AND stage = ?`,
            [seat.id, stage],
          );
          await tx.run(
            `INSERT INTO partner_assignment_member_confirmations
              (id, assignment_member_id, stage, version, status, recorded_by_user_id)
             VALUES (?, ?, ?, ?, 'awaiting', ?)`,
            [
              newId("cnf"),
              seat.id,
              stage,
              Number(latest?.version ?? 0) + 1,
              actor.user.id,
            ],
          );
        }
        await queueReminderJob(tx, {
          userId: String(seat.user_id),
          jobType: "assignment_change",
          assignmentMemberId: String(seat.id),
          scheduledFor: changedAt,
          idempotencyKey: `assignment-change:${seat.id}:${changeVersion}`,
        });
      }
    }
    await audit(
      tx,
      actor.user.id,
      String(assignment.age_group_id),
      "assignment.location.change",
      "assignment",
      assignmentId,
      { locationId: assignment.location_id, version: expectedVersion },
      {
        locationId: nextLocationId,
        version: expectedVersion + 1,
        reason,
        confirmationsReset,
        capacityOverrideReason: capacityOverrideReason || null,
      },
    );
    return {
      id: assignmentId,
      locationId: nextLocationId,
      version: expectedVersion + 1,
      confirmationsReset,
      capacityWarningOverridden: projectedTeams > capacity,
    };
  });
}

function planningWeekDto(row: Row) {
  return {
    id: row.id,
    ageGroupId: row.age_group_id,
    weekStart: row.week_start,
    state: row.state,
    revision: row.revision,
    publishedRevision: row.published_revision ?? null,
    publishedAt: row.published_at ?? null,
  };
}

function assertAssignmentTime(
  date: string,
  startTime: string,
  endTime: string,
  weekStart: string,
  ageGroupId: string,
) {
  if (isCompanionPilotAgeGroup(ageGroupId)) {
    if (!isCompanionScheduleDate(date) || mondayOf(date) !== weekStart) {
      throw new PartnerError("invalid_date", "Assignment date must be inside this Monday–Sunday planning week.");
    }
    if (!isCompanionTimeRange(startTime, endTime)) {
      throw new PartnerError(
        "invalid_time",
        "Assignment time must use 30-minute boundaries between 6:00 AM and 10:00 PM.",
      );
    }
    return;
  }
  if (!isValidDate(date) || !isPreachingDay(date) || mondayOf(date) !== weekStart) {
    throw new PartnerError(
      "invalid_date",
      "Assignment date must be Monday–Thursday in this planning week.",
    );
  }
  const timePattern = /^([01]\d|2[0-3]):[0-5]\d$/;
  if (
    !timePattern.test(startTime) ||
    !timePattern.test(endTime) ||
    startTime < "16:00" ||
    endTime > "20:00" ||
    startTime >= endTime
  ) {
    throw new PartnerError(
      "invalid_time",
      "Assignment time must be a valid range between 4:00 PM and 8:00 PM.",
    );
  }
  const minutes = (value: string) =>
    Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
  if (minutes(startTime) % 30 !== 0 || minutes(endTime) % 30 !== 0) {
    throw new PartnerError(
      "invalid_time",
      "Assignment times must use 30-minute boundaries.",
    );
  }
}

function slotsForRange(startTime: string, endTime: string): string[] {
  const values: string[] = [];
  let cursor = Number(startTime.slice(0, 2)) * 60 + Number(startTime.slice(3));
  const end = Number(endTime.slice(0, 2)) * 60 + Number(endTime.slice(3));
  while (cursor < end) {
    values.push(`${String(Math.floor(cursor / 60)).padStart(2, "0")}:${String(cursor % 60).padStart(2, "0")}`);
    cursor += 30;
  }
  return values;
}

async function validateAssignment(
  db: PartnerSql,
  actor: PartnerActor,
  input: AssignmentInput,
  excludeAssignmentId?: string,
  options: { memberOriginated?: boolean; manualPartnerId?: string | null } = {},
) {
  const week = await db.get<Row>("SELECT * FROM partner_planning_weeks WHERE id = ?", [input.planningWeekId]);
  if (!week) throw new PartnerError("not_found", "Resource not found.", 404);
  const ageGroupId = String(week.age_group_id);
  if (options.memberOriginated) requireAgeGroup(actor, ageGroupId);
  else requireSchedule(actor, ageGroupId);
  if (week.state === "closed") throw new PartnerError("week_closed", "This planning week is closed.", 409);
  assertAssignmentTime(
    input.date,
    input.startTime,
    input.endTime,
    String(week.week_start),
    ageGroupId,
  );
  const memberIds = [...new Set(input.memberIds)];
  if (options.memberOriginated) {
    if (!memberIds.includes(actor.user.id)) {
      throw new PartnerError("member_required", "Your self-scheduled assignment must include you.", 403);
    }
    if (memberIds.length < 1 || memberIds.length > 2) {
      throw new PartnerError("invalid_team", "Choose yourself and, optionally, one preaching partner.");
    }
    if (input.locationId === null) {
      throw new PartnerError("location_required", "Choose your current or requested preaching location.");
    }
  } else if (memberIds.length < 2) {
    throw new PartnerError("needs_partner", "An assignment needs at least two people.");
  }
  if (memberIds.length > 2 && !input.exceptionReason?.trim()) {
    throw new PartnerError("exception_reason_required", "A group of three or more needs a recorded reason.");
  }
  if (input.locationId !== null) {
    const location = await db.get<Row>("SELECT id FROM locations WHERE id = ? AND active = TRUE", [input.locationId]);
    if (!location) throw new PartnerError("invalid_location", "Choose an active preaching location.");
  }
  const memberships: Row[] = [];
  const crossAgeMemberIds = new Set<string>();
  for (const userId of memberIds) {
    const allowCrossAge = options.memberOriginated && options.manualPartnerId === userId;
    const membership = await db.get<Row>(
      `SELECT m.* FROM partner_memberships m JOIN partner_profiles p ON p.id = m.user_id
       WHERE m.user_id = ?${allowCrossAge ? "" : " AND m.age_group_id = ?"}
         AND m.active = 1 AND p.active = 1`,
      allowCrossAge ? [userId] : [userId, ageGroupId],
    );
    if (!membership) throw new PartnerError("member_out_of_scope", "Every assigned member must be active in the same age group.", 409);
    if (String(membership.age_group_id) !== ageGroupId) crossAgeMemberIds.add(userId);
    memberships.push(membership);
  }
  const placeholders = memberIds.map(() => "?").join(",");
  const overlap = await db.get<Row>(
    `SELECT a.id FROM partner_assignments a
     JOIN partner_assignment_members am ON am.assignment_id = a.id AND am.active = 1
     WHERE am.user_id IN (${placeholders}) AND a.date = ? AND a.status <> 'cancelled'
       AND a.start_time < ? AND a.end_time > ?${excludeAssignmentId ? " AND a.id <> ?" : ""}
     LIMIT 1`,
    [...memberIds, input.date, input.endTime, input.startTime, ...(excludeAssignmentId ? [excludeAssignmentId] : [])]
  );
  if (overlap) throw new PartnerError("assignment_conflict", "A selected member is already assigned during this time.", 409);
  const slots = slotsForRange(input.startTime, input.endTime);
  const warnings: Array<{ memberId: string; code: string }> = [];
  const weekStart = mondayOf(input.date);
  const weekday = Math.floor(
    (Date.parse(`${input.date}T12:00:00Z`) - Date.parse(`${weekStart}T12:00:00Z`)) /
      86_400_000,
  ) + 1;
  for (const userId of memberIds) {
    const rows = await db.all<Row>(
      `SELECT slot, status FROM partner_availability
        WHERE user_id = ? AND date = ?
          AND slot IN (${slots.map(() => "?").join(",")})`,
      [userId, input.date, ...slots],
    );
    const [templateRows, preference, confirmation] =
      db.dialect === "postgres"
        ? await Promise.all([
          db.all<Row>(
            `SELECT slot::TEXT, status FROM partner_availability_templates
              WHERE user_id = ? AND age_group_id = ? AND weekday = ?
                AND slot IN (${slots.map(() => "?::TIME").join(",")})`,
            [userId, ageGroupId, weekday, ...slots],
          ),
          db.get<Row>(
            `SELECT requires_weekly_confirmation
               FROM partner_availability_preferences
              WHERE user_id = ?`,
            [userId],
          ),
          db.get<Row>(
            `SELECT user_id FROM partner_availability_template_confirmations
              WHERE user_id = ? AND age_group_id = ? AND week_start = ?::DATE`,
            [userId, ageGroupId, weekStart],
          ),
        ])
        : [[], undefined, undefined] as [Row[], Row | undefined, Row | undefined];
    const statuses = new Map(rows.map((row) => [String(row.slot), String(row.status)]));
    if (!truthy(preference?.requires_weekly_confirmation) || confirmation) {
      for (const row of templateRows) {
        const slot = String(row.slot).slice(0, 5);
        if (!statuses.has(slot)) statuses.set(slot, String(row.status));
      }
    }
    if (slots.some((slot) => statuses.get(slot) === "unavailable")) {
      throw new PartnerError("member_unavailable", "A selected member marked this time unavailable.", 409);
    }
    if (
      options.memberOriginated &&
      !crossAgeMemberIds.has(userId) &&
      slots.some((slot) => statuses.get(slot) !== "available")
    ) {
      throw new PartnerError(
        "availability_not_confirmed",
        "Everyone selected must have confirmed Available for the full time.",
        409,
      );
    }
    if (slots.some((slot) => statuses.get(slot) === "unsure")) warnings.push({ memberId: userId, code: "unsure_availability" });
    if (slots.some((slot) => !statuses.has(slot) || statuses.get(slot) === "unknown")) {
      warnings.push({ memberId: userId, code: "unknown_availability" });
    }
  }
  if (new Set(memberships.map((membership) => membership.group_id)).size > 1) {
    warnings.push({ memberId: "", code: "cross_group_pair" });
  }
  if (crossAgeMemberIds.size > 0) {
    warnings.push({ memberId: "", code: "manual_cross_age_partner" });
  }
  return { week, ageGroupId, memberIds, memberships, warnings };
}

async function queuePartnerNotification(
  db: PartnerSql,
  input: {
    recipientUserId: string;
    notificationType:
      | "member_assignment_created"
      | "member_assignment_changed"
      | "member_assignment_cancelled"
      | "partner_invited"
      | "partner_joined"
      | "leader_reviewed";
    resourceType: "assignment" | "partner_invite" | "join_application";
    resourceId: string;
    dedupeKey: string;
  },
) {
  await db.run(
    `INSERT INTO partner_notifications
      (id, recipient_user_id, notification_type, resource_type, resource_id,
       dedupe_key, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(recipient_user_id, dedupe_key) DO NOTHING`,
    [
      newId("ntf"),
      input.recipientUserId,
      input.notificationType,
      input.resourceType,
      input.resourceId,
      input.dedupeKey,
      now(),
    ],
  );
}

async function ensurePlanningWeek(
  db: PartnerSql,
  ageGroupId: string,
  weekStart: string,
  actorUserId: string,
) {
  let week = await db.get<Row>(
    "SELECT * FROM partner_planning_weeks WHERE age_group_id = ? AND week_start = ?",
    [ageGroupId, weekStart],
  );
  if (week) return week;
  const createdAt = now();
  const id = newId("wek");
  await db.run(
    `INSERT INTO partner_planning_weeks
      (id, age_group_id, week_start, state, revision, created_at, updated_at)
     VALUES (?, ?, ?, 'open', 1, ?, ?)
     ON CONFLICT(age_group_id, week_start) DO NOTHING`,
    [id, ageGroupId, weekStart, createdAt, createdAt],
  );
  week = await db.get<Row>(
    "SELECT * FROM partner_planning_weeks WHERE age_group_id = ? AND week_start = ?",
    [ageGroupId, weekStart],
  );
  if (!week) {
    throw new PartnerError("create_failed", "Could not open the scheduling week.", 500);
  }
  if (String(week.id) === id) {
    await audit(db, actorUserId, ageGroupId, "planning_week.create", "planning_week", id);
  }
  return week;
}

async function assignmentLeaderIds(
  db: PartnerSql,
  membership: Row,
): Promise<string[]> {
  const rows = await db.all<Row>(
    `SELECT DISTINCT user_id
       FROM partner_leader_appointments
      WHERE ended_at IS NULL
        AND age_group_id = ?
        AND (
          (role = 'group_leader' AND group_id = ?)
          OR
          (role = 'unit_leader' AND unit_id = ?)
        )`,
    [membership.age_group_id, membership.group_id, membership.unit_id],
  );
  return rows.map((row) => String(row.user_id));
}

export async function createSelfAssignment(actor: PartnerActor, raw: Row) {
  const ageGroupId = requiredId(raw.ageGroupId, "age group");
  requireCompanionPilotAgeGroup(ageGroupId);
  const db = getPartnerDb();
  const membership = await db.get<Row>(
    `SELECT * FROM partner_memberships
      WHERE user_id = ? AND age_group_id = ? AND active = 1`,
    [actor.user.id, ageGroupId],
  );
  if (!membership) throw new PartnerError("not_found", "Resource not found.", 404);
  const date = String(raw.date ?? "");
  if (!isCompanionScheduleDate(date)) {
    throw new PartnerError("invalid_date", "Choose a valid preaching date.");
  }
  const partnerId =
    typeof raw.partnerId === "string" && raw.partnerId.trim()
      ? raw.partnerId.trim()
      : null;
  const partnerUsername =
    typeof raw.partnerUsername === "string" ? raw.partnerUsername.trim() : "";
  if (partnerId && partnerUsername) {
    throw new PartnerError("invalid_partner", "Choose an age-group partner or enter one outside username, not both.");
  }
  let manualPartnerId: string | null = null;
  if (partnerUsername) {
    if (!/^[A-Za-z0-9._-]{3,30}$/.test(partnerUsername)) {
      throw new PartnerError("invalid_partner", "Enter the member’s exact username.");
    }
    const profile = await db.get<Row>(
      `SELECT id FROM partner_profiles
        WHERE username_normalized = ? AND active = 1`,
      [normalizeLoginName(partnerUsername)],
    );
    if (!profile || String(profile.id) === actor.user.id) {
      throw new PartnerError("partner_not_found", "No other active member matched that exact username.", 404);
    }
    manualPartnerId = String(profile.id);
  }
  const selectedPartnerId = partnerId ?? manualPartnerId;
  const input: AssignmentInput = {
    planningWeekId: "",
    date,
    startTime: String(raw.startTime ?? ""),
    endTime: String(raw.endTime ?? ""),
    locationId:
      raw.locationId === null || raw.locationId === undefined
        ? null
        : Number(raw.locationId),
    memberIds: [actor.user.id, ...(selectedPartnerId ? [selectedPartnerId] : [])],
    exceptionReason: null,
  };
  return db.transaction(async (tx) => {
    const week = await ensurePlanningWeek(tx, ageGroupId, mondayOf(date), actor.user.id);
    input.planningWeekId = String(week.id);
    await lockPlanningWeek(tx, input.planningWeekId);
    await lockUsersAuthority(tx, input.memberIds);
    const checked = await validateAssignment(
      tx,
      actor,
      input,
      undefined,
      { memberOriginated: true, manualPartnerId },
    );
    const assignmentId = newId("asn");
    const createdAt = now();
    await tx.run(
      `INSERT INTO partner_assignments
        (id, planning_week_id, age_group_id, date, start_time, end_time, location_id,
         status, origin, leader_review_status, exception_reason, version,
         created_by_user_id, published_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'published', 'member', 'pending', NULL, 1, ?, ?, ?, ?)`,
      [
        assignmentId,
        input.planningWeekId,
        ageGroupId,
        input.date,
        input.startTime,
        input.endTime,
        input.locationId,
        actor.user.id,
        createdAt,
        createdAt,
        createdAt,
      ],
    );
    for (let index = 0; index < checked.memberships.length; index += 1) {
      const seatMembership = checked.memberships[index];
      await tx.run(
        `INSERT INTO partner_assignment_members
          (id, assignment_id, user_id, seat_number, group_id_snapshot,
           unit_id_snapshot, active, confirmation_status, confirmation_version,
           created_at)
         VALUES (?, ?, ?, ?, ?, ?, 1, 'awaiting', 1, ?)`,
        [
          newId("set"),
          assignmentId,
          seatMembership.user_id,
          index + 1,
          seatMembership.group_id,
          seatMembership.unit_id,
          createdAt,
        ],
      );
    }
    await tx.run(
      "UPDATE partner_planning_weeks SET revision = revision + 1, updated_at = ? WHERE id = ?",
      [createdAt, input.planningWeekId],
    );
    const leaderIds = await assignmentLeaderIds(tx, membership);
    for (const leaderId of leaderIds) {
      await queuePartnerNotification(tx, {
        recipientUserId: leaderId,
        notificationType: "member_assignment_created",
        resourceType: "assignment",
        resourceId: assignmentId,
        dedupeKey: `member-assignment-created:${assignmentId}:1`,
      });
    }
    if (selectedPartnerId) {
      await queuePartnerNotification(tx, {
        recipientUserId: selectedPartnerId,
        notificationType: "partner_invited",
        resourceType: "assignment",
        resourceId: assignmentId,
        dedupeKey: `partner-invited:${assignmentId}:${selectedPartnerId}:1`,
      });
    }
    await audit(
      tx,
      actor.user.id,
      ageGroupId,
      "assignment.self_create",
      "assignment",
      assignmentId,
      null,
      {
        date: input.date,
        startTime: input.startTime,
        endTime: input.endTime,
        locationId: input.locationId,
        memberIds: checked.memberIds,
        leaderReviewStatus: "pending",
      },
    );
    return {
      assignment: {
        id: assignmentId,
        status: "published",
        origin: "member",
        leaderReviewStatus: "pending",
        version: 1,
        ...input,
      },
      planningWeekRevision: Number(week.revision) + 1,
      notifiedLeaderCount: leaderIds.length,
    };
  });
}

export async function reviewSelfAssignment(
  actor: PartnerActor,
  assignmentIdValue: unknown,
  raw: Row,
) {
  const assignmentId = requiredId(assignmentIdValue, "assignment");
  const status = String(raw.status ?? "");
  if (status !== "confirmed" && status !== "changes_requested") {
    throw new PartnerError("invalid_review", "Choose Confirm schedule or Request changes.");
  }
  const version = Number(raw.version);
  if (!Number.isInteger(version) || version < 1) {
    throw new PartnerError("invalid_version", "Current assignment version is required.");
  }
  const db = getPartnerDb();
  return db.transaction(async (tx) => {
    const assignment = await tx.get<Row>(
      "SELECT * FROM partner_assignments WHERE id = ?",
      [assignmentId],
    );
    if (!assignment || assignment.origin !== "member") {
      throw new PartnerError("not_found", "Resource not found.", 404);
    }
    const ageGroupId = String(assignment.age_group_id);
    requireCompanionPilotAgeGroup(ageGroupId);
    requireSchedule(actor, ageGroupId);
    if (Number(assignment.version) !== version) {
      throw new PartnerError(
        "stale_version",
        "This assignment changed. Review it and try again.",
        409,
      );
    }
    if (assignment.status === "cancelled") {
      throw new PartnerError("assignment_cancelled", "This assignment was cancelled.", 409);
    }
    const reviewedAt = now();
    const changed = await tx.run(
      `UPDATE partner_assignments
          SET leader_review_status = ?, leader_reviewed_at = ?,
              leader_reviewed_by_user_id = ?, version = version + 1,
              updated_at = ?
        WHERE id = ? AND version = ?`,
      [status, reviewedAt, actor.user.id, reviewedAt, assignmentId, version],
    );
    if (changed.changes !== 1) {
      throw new PartnerError(
        "stale_version",
        "This assignment changed. Review it and try again.",
        409,
      );
    }
    const seats = await tx.all<Row>(
      "SELECT user_id FROM partner_assignment_members WHERE assignment_id = ? AND active = 1",
      [assignmentId],
    );
    for (const seat of seats) {
      await queuePartnerNotification(tx, {
        recipientUserId: String(seat.user_id),
        notificationType: "leader_reviewed",
        resourceType: "assignment",
        resourceId: assignmentId,
        dedupeKey: `leader-reviewed:${assignmentId}:${version + 1}:${status}`,
      });
    }
    await audit(
      tx,
      actor.user.id,
      ageGroupId,
      "assignment.leader_review",
      "assignment",
      assignmentId,
      { status: assignment.leader_review_status, version },
      { status, version: version + 1 },
    );
    return { assignmentId, status, version: version + 1 };
  });
}

export async function cancelAssignment(
  actor: PartnerActor,
  assignmentIdValue: unknown,
  raw: Row,
) {
  const assignmentId = requiredId(assignmentIdValue, "assignment");
  const version = Number(raw.version);
  if (!Number.isInteger(version) || version < 1) {
    throw new PartnerError("invalid_version", "Current assignment version is required.");
  }
  const db = getPartnerDb();
  return db.transaction(async (tx) => {
    const assignment = await tx.get<Row>(
      "SELECT * FROM partner_assignments WHERE id = ?",
      [assignmentId],
    );
    if (!assignment) throw new PartnerError("not_found", "Resource not found.", 404);
    const ageGroupId = String(assignment.age_group_id);
    const leader = canSchedule(actor, ageGroupId);
    const memberOwner =
      assignment.origin === "member" &&
      String(assignment.created_by_user_id) === actor.user.id;
    if (!leader && !memberOwner) {
      throw new PartnerError("not_found", "Resource not found.", 404);
    }
    if (Number(assignment.version) !== version) {
      throw new PartnerError(
        "stale_version",
        "This assignment changed. Review it and try again.",
        409,
      );
    }
    if (assignment.status === "cancelled") {
      return { assignmentId, status: "cancelled", version, idempotent: true };
    }
    const cancelledAt = now();
    const changed = await tx.run(
      `UPDATE partner_assignments
          SET status = 'cancelled', leader_review_status = 'cancelled',
              cancelled_at = ?, version = version + 1, updated_at = ?
        WHERE id = ? AND version = ?`,
      [cancelledAt, cancelledAt, assignmentId, version],
    );
    if (changed.changes !== 1) {
      throw new PartnerError(
        "stale_version",
        "This assignment changed. Review it and try again.",
        409,
      );
    }
    const seats = await tx.all<Row>(
      "SELECT user_id FROM partner_assignment_members WHERE assignment_id = ? AND active = 1",
      [assignmentId],
    );
    for (const seat of seats) {
      if (String(seat.user_id) === actor.user.id) continue;
      await queuePartnerNotification(tx, {
        recipientUserId: String(seat.user_id),
        notificationType: "member_assignment_cancelled",
        resourceType: "assignment",
        resourceId: assignmentId,
        dedupeKey: `member-assignment-cancelled:${assignmentId}:${version + 1}`,
      });
    }
    const ownerMembership = await tx.get<Row>(
      "SELECT * FROM partner_memberships WHERE user_id = ? AND active = 1",
      [assignment.created_by_user_id],
    );
    if (ownerMembership) {
      for (const leaderId of await assignmentLeaderIds(tx, ownerMembership)) {
        if (leaderId === actor.user.id) continue;
        await queuePartnerNotification(tx, {
          recipientUserId: leaderId,
          notificationType: "member_assignment_cancelled",
          resourceType: "assignment",
          resourceId: assignmentId,
          dedupeKey: `member-assignment-cancelled:${assignmentId}:${version + 1}`,
        });
      }
    }
    await audit(
      tx,
      actor.user.id,
      ageGroupId,
      "assignment.cancel",
      "assignment",
      assignmentId,
      { status: assignment.status, version },
      { status: "cancelled", version: version + 1 },
    );
    return {
      assignmentId,
      status: "cancelled",
      version: version + 1,
      idempotent: false,
    };
  });
}

export async function createAssignment(actor: PartnerActor, raw: Row) {
  const input: AssignmentInput = {
    planningWeekId: requiredId(raw.planningWeekId, "planning week"),
    date: String(raw.date ?? ""),
    startTime: String(raw.startTime ?? ""),
    endTime: String(raw.endTime ?? ""),
    locationId: raw.locationId === null || raw.locationId === undefined ? null : Number(raw.locationId),
    memberIds: Array.isArray(raw.memberIds) ? raw.memberIds.map(String) : [],
    exceptionReason: typeof raw.exceptionReason === "string" ? raw.exceptionReason.trim().slice(0, 500) : null,
  };
  const db = getPartnerDb();
  return db.transaction(async (tx) => {
    await lockPlanningWeek(tx, input.planningWeekId);
    await lockUsersAuthority(tx, input.memberIds);
    const checked = await validateAssignment(tx, actor, input);
    const id = newId("asn");
    const createdAt = now();
    await tx.run(
      `INSERT INTO partner_assignments
        (id, planning_week_id, age_group_id, date, start_time, end_time, location_id, status,
         exception_reason, version, created_by_user_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'draft', ?, 1, ?, ?, ?)`,
      [
        id,
        input.planningWeekId,
        checked.ageGroupId,
        input.date,
        input.startTime,
        input.endTime,
        input.locationId,
        input.exceptionReason,
        actor.user.id,
        createdAt,
        createdAt,
      ]
    );
    for (let index = 0; index < checked.memberships.length; index += 1) {
      const membership = checked.memberships[index];
      await tx.run(
        `INSERT INTO partner_assignment_members
          (id, assignment_id, user_id, seat_number, group_id_snapshot, unit_id_snapshot, active, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 1, ?)`,
        [newId("set"), id, membership.user_id, index + 1, membership.group_id, membership.unit_id, createdAt]
      );
    }
    await tx.run(
      "UPDATE partner_planning_weeks SET revision = revision + 1, updated_at = ? WHERE id = ?",
      [createdAt, input.planningWeekId]
    );
    await audit(tx, actor.user.id, checked.ageGroupId, "assignment.create", "assignment", id, null, {
      date: input.date,
      startTime: input.startTime,
      endTime: input.endTime,
      locationId: input.locationId,
      memberIds: checked.memberIds,
    });
    return {
      assignment: { id, status: "draft", version: 1, ...input, memberIds: checked.memberIds },
      planningWeekRevision: Number(checked.week.revision) + 1,
      warnings: checked.warnings,
    };
  });
}

export async function updateAssignment(actor: PartnerActor, assignmentIdValue: unknown, raw: Row) {
  const assignmentId = requiredId(assignmentIdValue, "assignment");
  const version = Number(raw.version);
  if (!Number.isInteger(version) || version < 1) throw new PartnerError("invalid_version", "Current assignment version is required.");
  const db = getPartnerDb();
  return db.transaction(async (tx) => {
    const current = await tx.get<Row>("SELECT * FROM partner_assignments WHERE id = ?", [assignmentId]);
    if (!current) throw new PartnerError("not_found", "Resource not found.", 404);
    requireSchedule(actor, String(current.age_group_id));
    if (Number(current.version) !== version) throw new PartnerError("stale_version", "This assignment changed. Review it and try again.", 409);
    const activeSeats = await tx.all<Row>(
      "SELECT user_id FROM partner_assignment_members WHERE assignment_id = ? AND active = 1 ORDER BY seat_number",
      [assignmentId]
    );
    const input: AssignmentInput = {
      planningWeekId: String(current.planning_week_id),
      date: raw.date === undefined ? String(current.date) : String(raw.date),
      startTime: raw.startTime === undefined ? String(current.start_time) : String(raw.startTime),
      endTime: raw.endTime === undefined ? String(current.end_time) : String(raw.endTime),
      locationId: raw.locationId === undefined ? (current.location_id === null ? null : Number(current.location_id)) : raw.locationId === null ? null : Number(raw.locationId),
      memberIds: Array.isArray(raw.memberIds) ? raw.memberIds.map(String) : activeSeats.map((seat) => String(seat.user_id)),
      exceptionReason: raw.exceptionReason === undefined ? (current.exception_reason ? String(current.exception_reason) : null) : typeof raw.exceptionReason === "string" ? raw.exceptionReason.trim().slice(0, 500) : null,
    };
    await lockPlanningWeek(tx, input.planningWeekId);
    await lockUsersAuthority(tx, [
      ...activeSeats.map((seat) => String(seat.user_id)),
      ...input.memberIds,
    ]);
    const checked = await validateAssignment(tx, actor, input, assignmentId);
    const updatedAt = now();
    const changed = await tx.run(
      `UPDATE partner_assignments SET date = ?, start_time = ?, end_time = ?, location_id = ?,
       exception_reason = ?, status = 'changed', version = version + 1, updated_at = ?
       WHERE id = ? AND version = ?`,
      [input.date, input.startTime, input.endTime, input.locationId, input.exceptionReason, updatedAt, assignmentId, version]
    );
    if (changed.changes !== 1) throw new PartnerError("stale_version", "This assignment changed. Review it and try again.", 409);
    await tx.run(
      "UPDATE partner_assignment_members SET active = 0, ended_at = ? WHERE assignment_id = ? AND active = 1",
      [updatedAt, assignmentId]
    );
    for (let index = 0; index < checked.memberships.length; index += 1) {
      const membership = checked.memberships[index];
      await tx.run(
        `INSERT INTO partner_assignment_members
          (id, assignment_id, user_id, seat_number, group_id_snapshot, unit_id_snapshot, active, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 1, ?)`,
        [newId("set"), assignmentId, membership.user_id, index + 1, membership.group_id, membership.unit_id, updatedAt]
      );
    }
    await tx.run("UPDATE partner_planning_weeks SET revision = revision + 1, updated_at = ? WHERE id = ?", [
      updatedAt,
      input.planningWeekId,
    ]);
    await audit(tx, actor.user.id, checked.ageGroupId, "assignment.update", "assignment", assignmentId, {
      version,
      memberIds: activeSeats.map((seat) => seat.user_id),
    }, { version: version + 1, ...input });
    return {
      assignment: { id: assignmentId, status: "changed", version: version + 1, ...input },
      planningWeekRevision: Number(checked.week.revision) + 1,
      warnings: checked.warnings,
    };
  });
}

export async function publishPlanningWeek(actor: PartnerActor, planningWeekIdValue: unknown, raw: Row) {
  const planningWeekId = requiredId(planningWeekIdValue, "planning week");
  const revision = Number(raw.revision);
  if (!Number.isInteger(revision) || revision < 1) throw new PartnerError("invalid_revision", "Current week revision is required.");
  const db = getPartnerDb();
  return db.transaction(async (tx) => {
    await lockPlanningWeek(tx, planningWeekId);
    const week = await tx.get<Row>("SELECT * FROM partner_planning_weeks WHERE id = ?", [planningWeekId]);
    if (!week) throw new PartnerError("not_found", "Resource not found.", 404);
    requirePublish(actor, String(week.age_group_id));
    if (Number(week.published_revision) === revision) {
      const existingCount = await tx.get<Row>(
        "SELECT COUNT(*) AS count FROM partner_assignments WHERE planning_week_id = ? AND status = 'published'",
        [planningWeekId]
      );
      return { published: Number(existingCount?.count ?? 0), revision, idempotent: true, notifications: { sent: 0, unavailable: true } };
    }
    if (Number(week.revision) !== revision) throw new PartnerError("stale_revision", "The week changed. Review it before publishing.", 409);
    const assignments = await tx.all<Row>(
      "SELECT * FROM partner_assignments WHERE planning_week_id = ? AND status IN ('draft','changed')",
      [planningWeekId]
    );
    if (assignments.length === 0) throw new PartnerError("nothing_to_publish", "This week has no new or changed assignments to publish.", 409);
    for (const assignment of assignments) {
      const seats = await tx.get<Row>(
        "SELECT COUNT(*) AS count FROM partner_assignment_members WHERE assignment_id = ? AND active = 1",
        [assignment.id]
      );
      if (Number(seats?.count ?? 0) < 2 || assignment.location_id === null) {
        throw new PartnerError("publish_blocked", "Every assignment needs two people and a location before publishing.", 409);
      }
      if (Number(seats?.count ?? 0) > 2 && !assignment.exception_reason) {
        throw new PartnerError("publish_blocked", "Every group of three or more needs a reason.", 409);
      }
      if (tx.dialect === "postgres") {
        const locationCapacity = await tx.get<Row>(
          `SELECT location.name, GREATEST(1, LEAST(4, location.traffic)) AS capacity,
                  (
                    SELECT COUNT(*)
                    FROM partner_assignments overlapping
                    WHERE overlapping.location_id = assignment.location_id
                      AND overlapping.date = assignment.date
                      AND overlapping.status <> 'cancelled'
                      AND overlapping.start_time < assignment.end_time
                      AND overlapping.end_time > assignment.start_time
                  ) AS teams,
                  EXISTS (
                    SELECT 1
                    FROM partner_location_capacity_warning_overrides capacity_override
                    WHERE capacity_override.location_id = assignment.location_id
                      AND capacity_override.date = assignment.date::DATE
                      AND capacity_override.start_time <= assignment.start_time::TIME
                      AND capacity_override.end_time >= assignment.end_time::TIME
                      AND capacity_override.revoked_at IS NULL
                  ) AS overridden
             FROM partner_assignments assignment
             JOIN locations location ON location.id = assignment.location_id
            WHERE assignment.id = ?`,
          [assignment.id],
        );
        if (
          Number(locationCapacity?.teams ?? 0) > Number(locationCapacity?.capacity ?? 1) &&
          !truthy(locationCapacity?.overridden)
        ) {
          throw new PartnerError(
            "capacity_warning",
            `${String(locationCapacity?.name ?? "This location")} exceeds its traffic-based team guidance. Open the draft location, deliberately confirm it with a reason, then publish again.`,
            409,
          );
        }
      }
    }
    const publishedAt = now();
    const affectedIds = assignments.map((assignment) => String(assignment.id));
    const placeholders = affectedIds.map(() => "?").join(",");
    let queuedNotifications = 0;
    await tx.run(`UPDATE partner_assignments SET status = 'published', published_at = ?, updated_at = ? WHERE id IN (${placeholders})`, [publishedAt, publishedAt, ...affectedIds]);
    await tx.run(`UPDATE partner_assignment_members SET confirmation_status = 'awaiting', confirmation_version = confirmation_version + 1 WHERE active = 1 AND assignment_id IN (${placeholders})`, affectedIds);
    if (tx.dialect === "postgres") {
      const assignmentMembers = await tx.all<Row>(
        `SELECT id, user_id, assignment_id
           FROM partner_assignment_members
          WHERE active = 1 AND assignment_id IN (${placeholders})`,
        affectedIds,
      );
      for (const member of assignmentMembers) {
        await tx.run(
          `UPDATE partner_assignment_member_confirmations
              SET superseded_at = ?
            WHERE assignment_member_id = ? AND superseded_at IS NULL`,
          [publishedAt, member.id],
        );
        const publicationVersion = await tx.get<Row>(
          `SELECT COALESCE(MAX(version), 0) AS version
             FROM partner_assignment_member_confirmations
            WHERE assignment_member_id = ? AND stage = 'publication'`,
          [member.id],
        );
        const dayOfVersion = await tx.get<Row>(
          `SELECT COALESCE(MAX(version), 0) AS version
             FROM partner_assignment_member_confirmations
            WHERE assignment_member_id = ? AND stage = 'day_of'`,
          [member.id],
        );
        await tx.run(
          `INSERT INTO partner_assignment_member_confirmations
            (id, assignment_member_id, stage, version, status)
           VALUES (?, ?, 'publication', ?, 'awaiting'),
                  (?, ?, 'day_of', ?, 'not_requested')`,
          [
            newId("cnf"),
            member.id,
            Number(publicationVersion?.version ?? 0) + 1,
            newId("cnf"),
            member.id,
            Number(dayOfVersion?.version ?? 0) + 1,
          ],
        );
        const memberAssignment = assignments.find(
          (assignment) => String(assignment.id) === String(member.assignment_id),
        );
        if (await queueReminderJob(tx, {
          userId: String(member.user_id),
          jobType: "publication",
          assignmentMemberId: String(member.id),
          confirmationStage: "publication",
          confirmationVersion: Number(publicationVersion?.version ?? 0) + 1,
          scheduledFor: publishedAt,
          idempotencyKey: `publication:${member.id}:${Number(publicationVersion?.version ?? 0) + 1}`,
        })) queuedNotifications += 1;
        if (memberAssignment && await queueReminderJob(tx, {
          userId: String(member.user_id),
          jobType: "confirmation",
          assignmentMemberId: String(member.id),
          confirmationStage: "day_of",
          confirmationVersion: Number(dayOfVersion?.version ?? 0) + 1,
          scheduledFor: losAngelesLocalToUtc(String(memberAssignment.date).slice(0, 10), 10),
          idempotencyKey: `day-of:${member.id}:${Number(dayOfVersion?.version ?? 0) + 1}`,
        })) queuedNotifications += 1;
      }
    }
    await tx.run(
      `UPDATE partner_planning_weeks SET state = 'published', published_revision = ?, published_at = ?,
       published_by_user_id = ?, updated_at = ? WHERE id = ? AND revision = ?`,
      [revision, publishedAt, actor.user.id, publishedAt, planningWeekId, revision]
    );
    await audit(tx, actor.user.id, String(week.age_group_id), "planning_week.publish", "planning_week", planningWeekId, null, {
      revision,
      assignments: assignments.length,
    });
    return { published: assignments.length, revision, idempotent: false, notifications: { queued: queuedNotifications } };
  });
}

export async function confirmAssignment(actor: PartnerActor, assignmentIdValue: unknown, raw: Row) {
  const assignmentId = requiredId(assignmentIdValue, "assignment");
  const stage = raw.stage === "day_of" ? "day_of" : "publication";
  const expectedAssignmentVersion = Number(raw.assignmentVersion);
  const expectedConfirmationVersion = Number(raw.confirmationVersion);
  if (!CONFIRMATION_STATUSES.includes(raw.status as ConfirmationStatus) || !["confirmed", "plans_changed"].includes(String(raw.status))) {
    throw new PartnerError("invalid_status", "Confirmation must be confirmed or plans changed.");
  }
  if (!Number.isInteger(expectedAssignmentVersion) || !Number.isInteger(expectedConfirmationVersion)) {
    throw new PartnerError("invalid_version", "Refresh the assignment before confirming it.");
  }
  const db = getPartnerDb();
  if (raw.memberId && raw.memberId !== actor.user.id) {
    throw new PartnerError(
      "not_found",
      "Each assigned partner must submit their own confirmation.",
      404,
    );
  }
  const memberId = actor.user.id;
  const respondedAt = now();
  await db.transaction(async (tx) => {
    const assignment = await tx.get<Row>(
      tx.dialect === "postgres"
        ? `SELECT * FROM partner_assignments
            WHERE id = ? AND published_at IS NOT NULL
              AND status IN ('published','changed') FOR UPDATE`
        : `SELECT * FROM partner_assignments
            WHERE id = ? AND published_at IS NOT NULL
              AND status IN ('published','changed')`,
      [assignmentId],
    );
    if (!assignment) throw new PartnerError("not_found", "Resource not found.", 404);
    if (Number(assignment.version) !== expectedAssignmentVersion) {
      throw new PartnerError("stale_version", "This assignment changed. Refresh it before confirming.", 409);
    }
    const losAngelesDate = new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Los_Angeles",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
    if (stage === "day_of" && String(assignment.date).slice(0, 10) !== losAngelesDate) {
      throw new PartnerError(
        "wrong_confirmation_stage",
        "Day-of confirmation opens on the preaching day.",
        409,
      );
    }
    const seat = await tx.get<Row>(
      tx.dialect === "postgres"
        ? "SELECT * FROM partner_assignment_members WHERE assignment_id = ? AND user_id = ? AND active = 1 FOR UPDATE"
        : "SELECT * FROM partner_assignment_members WHERE assignment_id = ? AND user_id = ? AND active = 1",
      [assignmentId, memberId],
    );
    if (!seat) throw new PartnerError("not_found", "Resource not found.", 404);
    if (Number(seat.confirmation_version) !== expectedConfirmationVersion) {
      throw new PartnerError("stale_version", "This confirmation request changed. Refresh it before responding.", 409);
    }
    if (tx.dialect === "postgres") {
      const latest = await tx.get<Row>(
        `SELECT COALESCE(MAX(version), 0) AS version
           FROM partner_assignment_member_confirmations
          WHERE assignment_member_id = ? AND stage = ?`,
        [seat.id, stage],
      );
      await tx.run(
        `UPDATE partner_assignment_member_confirmations
            SET superseded_at = ?
          WHERE assignment_member_id = ? AND stage = ? AND superseded_at IS NULL`,
        [respondedAt, seat.id, stage],
      );
      await tx.run(
        `INSERT INTO partner_assignment_member_confirmations
          (id, assignment_member_id, stage, version, status, note, responded_at,
           recorded_by_user_id, recorded_method)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          newId("cnf"),
          seat.id,
          stage,
          Number(latest?.version ?? 0) + 1,
          raw.status,
          typeof raw.note === "string" ? raw.note.trim().slice(0, 500) || null : null,
          respondedAt,
          actor.user.id,
          "self_service",
        ],
      );
    }
    const updated = await tx.run(
      `UPDATE partner_assignment_members SET confirmation_status = ?, confirmation_note = ?,
       confirmation_version = confirmation_version + 1, responded_at = ?, recorded_by_user_id = ?, recorded_method = ?
       WHERE id = ? AND active = 1 AND confirmation_version = ?`,
      [
        raw.status,
        typeof raw.note === "string" ? raw.note.trim().slice(0, 500) || null : null,
        respondedAt,
        actor.user.id,
        "self_service",
        seat.id,
        expectedConfirmationVersion,
      ]
    );
    if (updated.changes !== 1) {
      throw new PartnerError("stale_version", "This confirmation request changed. Refresh it before responding.", 409);
    }
    if (raw.status === "plans_changed") {
      await tx.run(
        "UPDATE partner_assignments SET status = 'changed', version = version + 1, updated_at = ? WHERE id = ?",
        [respondedAt, assignmentId]
      );
    }
    await audit(tx, actor.user.id, String(assignment.age_group_id), "assignment.confirmation", "assignment", assignmentId, {
      status: seat.confirmation_status,
    }, { status: raw.status, stage, memberId, recordedMethod: "self_service" });
  });
  return { assignmentId, memberId, stage, status: raw.status, respondedAt };
}

export async function getCalendar(actor: PartnerActor, filters: { ageGroupId: string; from: string; to: string }) {
  requireAgeGroup(actor, filters.ageGroupId);
  if (!isValidDate(filters.from) || !isValidDate(filters.to) || filters.from > filters.to) {
    throw new PartnerError("invalid_range", "Provide a valid calendar date range.");
  }
  const leader = canSchedule(actor, filters.ageGroupId);
  const db = getPartnerDb();
  const visibleProfiles = await db.all<Row>(
    `SELECT DISTINCT p.id, p.display_name
       FROM partner_memberships m
       JOIN partner_profiles p ON p.id = m.user_id
      WHERE m.age_group_id = ? AND m.active = 1 AND p.active = 1`,
    [filters.ageGroupId],
  );
  const compactNames = compactMemberNames(visibleProfiles.map((profile) => ({
    id: String(profile.id),
    displayName: String(profile.display_name),
  })));
  const statuses = leader ? ["draft", "published", "changed"] : ["published", "changed"];
  const publicationBoundary = leader ? "" : " AND a.published_at IS NOT NULL";
  const assignments = await db.all<Row>(
    `SELECT a.*, l.name AS location_name, l.address AS location_address
     FROM partner_assignments a LEFT JOIN locations l ON l.id = a.location_id
     WHERE (
       a.age_group_id = ?
       OR EXISTS (
         SELECT 1 FROM partner_assignment_members actor_seat
          WHERE actor_seat.assignment_id = a.id
            AND actor_seat.user_id = ? AND actor_seat.active = 1
       )
     )
       AND a.date >= ? AND a.date <= ?
       AND a.status IN (${statuses.map(() => "?").join(",")})${publicationBoundary}
     ORDER BY a.date, a.start_time, a.id`,
    [filters.ageGroupId, actor.user.id, filters.from, filters.to, ...statuses]
  );
  const result = [];
  for (const assignment of assignments) {
    const seatRows = await db.all<Row>(
      `SELECT am.user_id, am.seat_number, am.group_id_snapshot, am.unit_id_snapshot,
              am.id AS assignment_member_id, am.confirmation_status, am.confirmation_version,
              p.display_name, p.member_title, g.name AS group_name, u.name AS unit_name
       FROM partner_assignment_members am
       JOIN partner_profiles p ON p.id = am.user_id
       JOIN partner_groups g ON g.id = am.group_id_snapshot
       LEFT JOIN partner_units u ON u.id = am.unit_id_snapshot
       WHERE am.assignment_id = ? AND am.active = 1 ORDER BY am.seat_number`,
      [assignment.id]
    );
    const seats = await Promise.all(seatRows.map(async (seat) => {
      if (db.dialect !== "postgres") return seat;
      const stages = await db.all<Row>(
        `SELECT stage, status
           FROM partner_assignment_member_confirmations
          WHERE assignment_member_id = ? AND superseded_at IS NULL`,
        [seat.assignment_member_id],
      );
      return {
        ...seat,
        publication_confirmation_status: stages.find((entry) => entry.stage === "publication")?.status ?? "awaiting",
        day_of_confirmation_status: stages.find((entry) => entry.stage === "day_of")?.status ?? "not_requested",
      };
    }));
    const actorIsAssigned = seats.some((seat) => seat.user_id === actor.user.id);
    result.push({
      id: assignment.id,
      planningWeekId: assignment.planning_week_id,
      date: assignment.date,
      startTime: assignment.start_time,
      endTime: assignment.end_time,
      status: assignment.status,
      version: assignment.version,
      origin: assignment.origin ?? "leader",
      leaderReviewStatus: assignment.leader_review_status ?? "confirmed",
      createdByUserId: assignment.created_by_user_id,
      location: assignment.location_id
        ? { id: assignment.location_id, name: assignment.location_name, address: assignment.location_address }
        : null,
      members: seats.map((seat) => ({
        id: seat.user_id,
        displayName: compactNames.get(String(seat.user_id)) ?? seat.display_name,
        title: cleanMemberTitle(seat.member_title, false),
        group: { id: seat.group_id_snapshot, name: seat.group_name },
        ...(leader ? {
          unit: seat.unit_id_snapshot ? { id: seat.unit_id_snapshot, name: seat.unit_name } : null,
        } : {}),
        ...(leader || actorIsAssigned ? {
          confirmationStatus: seat.confirmation_status,
          confirmationVersion: seat.confirmation_version,
          publicationConfirmationStatus: seat.publication_confirmation_status ?? seat.confirmation_status,
          dayOfConfirmationStatus: seat.day_of_confirmation_status ?? "not_requested",
        } : {}),
      })),
      ...(leader ? { exceptionReason: assignment.exception_reason ?? null } : {}),
    });
  }
  const rows = await db.all<Row>(
    `SELECT user_id, date, slot, status, updated_at FROM partner_availability
     WHERE age_group_id = ? AND date >= ? AND date <= ?
     ORDER BY date, slot, user_id`,
    [filters.ageGroupId, filters.from, filters.to],
  );
  const companionMode = isCompanionPilotAgeGroup(filters.ageGroupId);
  const allowedWeekdays = companionMode ? COMPANION_WEEKDAYS : [1, 2, 3, 4];
  const allowedSlots = companionMode ? COMPANION_SLOT_KEYS : SLOT_KEYS;
  const effectiveRows = rows.filter((row) => {
    const date = String(row.date).slice(0, 10);
    const slot = String(row.slot).slice(0, 5);
    return (
      allowedWeekdays.includes(isoWeekday(date) as never) &&
      allowedSlots.includes(slot)
    );
  });
  if (db.dialect === "postgres") {
    const weekStart = mondayOf(filters.from);
    const [templates, confirmations] = await Promise.all([
      db.all<Row>(
        `SELECT template.user_id, template.weekday, template.slot::TEXT,
                template.status, template.updated_at,
                COALESCE(preference.requires_weekly_confirmation, FALSE)
                  AS requires_weekly_confirmation
           FROM partner_availability_templates template
           LEFT JOIN partner_availability_preferences preference
             ON preference.user_id = template.user_id
          WHERE template.age_group_id = ?
          ORDER BY template.user_id, template.weekday, template.slot`,
        [filters.ageGroupId],
      ),
      db.all<Row>(
        `SELECT user_id
           FROM partner_availability_template_confirmations
          WHERE age_group_id = ? AND week_start = ?::DATE`,
        [filters.ageGroupId, weekStart],
      ),
    ]);
    const confirmedUsers = new Set(confirmations.map((row) => String(row.user_id)));
    const actualKeys = new Set(
      effectiveRows.map((row) =>
        `${String(row.user_id)}:${String(row.date).slice(0, 10)}:${String(row.slot).slice(0, 5)}`,
      ),
    );
    for (const template of templates) {
      const weekday = Number(template.weekday);
      const slot = String(template.slot).slice(0, 5);
      if (
        !allowedWeekdays.includes(weekday as never) ||
        !allowedSlots.includes(slot)
      ) {
        continue;
      }
      const userId = String(template.user_id);
      if (
        truthy(template.requires_weekly_confirmation) &&
        !confirmedUsers.has(userId)
      ) {
        continue;
      }
      const date = addDays(weekStart, weekday - 1);
      const key = `${userId}:${date}:${slot}`;
      if (
        date < filters.from ||
        date > filters.to ||
        actualKeys.has(key)
      ) {
        continue;
      }
      effectiveRows.push({
        user_id: userId,
        date,
        slot,
        status: template.status,
        updated_at: template.updated_at,
      });
    }
  }
  const availability = effectiveRows
    .filter((row) =>
      leader ||
      row.status === "available" ||
      row.status === "unsure",
    )
    .map((row) => ({
      memberId: row.user_id,
      date: String(row.date).slice(0, 10),
      slot: String(row.slot).slice(0, 5),
      status: row.status,
      updatedAt: row.updated_at,
    }));
  const notifications = isCompanionPilotAgeGroup(filters.ageGroupId)
    ? await db.all<Row>(
      `SELECT id, notification_type, resource_type, resource_id, created_at, read_at
         FROM partner_notifications
        WHERE recipient_user_id = ?
        ORDER BY created_at DESC
        LIMIT 25`,
      [actor.user.id],
    )
    : [];
  return {
    assignments: result,
    availability,
    notifications: notifications.map((notification) => ({
      id: notification.id,
      type: notification.notification_type,
      resourceType: notification.resource_type,
      resourceId: notification.resource_id,
      createdAt: notification.created_at,
      read: Boolean(notification.read_at),
    })),
  };
}

export async function markNotificationsRead(actor: PartnerActor, raw: Row) {
  requireCompanionPilotAgeGroup(
    actor.capabilities.activeRosterPlacement?.ageGroupId ??
      actor.memberships.find((membership) => membership.active)?.ageGroupId,
  );
  const ids = Array.isArray(raw.ids)
    ? [...new Set(raw.ids.map(String).filter(Boolean))].slice(0, 25)
    : [];
  if (!ids.length) return { updated: 0 };
  const placeholders = ids.map(() => "?").join(",");
  const result = await getPartnerDb().run(
    `UPDATE partner_notifications
        SET read_at = COALESCE(read_at, ?)
      WHERE recipient_user_id = ? AND id IN (${placeholders})`,
    [now(), actor.user.id, ...ids],
  );
  return { updated: result.changes };
}

export async function getAudit(actor: PartnerActor, ageGroupId: string | undefined, limitValue: number) {
  const db = getPartnerDb();
  const limit = Math.max(1, Math.min(200, Number.isInteger(limitValue) ? limitValue : 50));
  if (!actor.isAppAdmin) {
    if (!ageGroupId) throw new PartnerError("invalid_request", "Age group is required.");
    requireSchedule(actor, ageGroupId);
  } else if (ageGroupId) {
    requireAgeGroup(actor, ageGroupId);
  }
  const rows = await db.all<Row>(
    `SELECT e.id, e.actor_user_id, e.age_group_id, e.action, e.resource_type, e.resource_id, e.created_at,
            p.display_name AS actor_name
       FROM partner_audit_events e LEFT JOIN partner_profiles p ON p.id = e.actor_user_id
      ${ageGroupId ? "WHERE e.age_group_id = ?" : ""}
      ORDER BY e.created_at DESC LIMIT ?`,
    ageGroupId ? [ageGroupId, limit] : [limit]
  );
  const actorNames = compactMemberNames(rows
    .filter((row) => row.actor_user_id && row.actor_name)
    .map((row) => ({
      id: String(row.actor_user_id),
      displayName: String(row.actor_name),
    })));
  return {
    events: rows.map((row) => ({
      id: row.id,
      actor: row.actor_user_id
        ? {
          id: row.actor_user_id,
          displayName: actorNames.get(String(row.actor_user_id)) ?? row.actor_name,
        }
        : null,
      ageGroupId: row.age_group_id ?? null,
      action: row.action,
      resourceType: row.resource_type,
      resourceId: row.resource_id ?? null,
      createdAt: row.created_at,
    })),
  };
}
