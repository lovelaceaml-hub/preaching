import { newId } from "@/lib/partner/crypto";
import {
  getPartnerDb,
  type PartnerSql,
} from "@/lib/partner/db";

import {
  deriveWorshipCapabilities,
  requireDepartmentCoordinator,
  requirePublishedScheduleAccess,
} from "./authorization";
import { decryptWorshipPayload, encryptWorshipPayload } from "./crypto";
import { publicPersonName } from "@/lib/public-name";
import { getWorshipTimelineRange, lasVegasDate } from "./service-calendar";
import type {
  WorshipAppSnapshot,
  WorshipAuditEventInput,
  WorshipAuthorizationSnapshot,
  WorshipCapabilities,
  WorshipDepartment,
  WorshipDepartmentMembershipGrant,
  WorshipDutyRole,
  WorshipPublicService,
  WorshipPublishedService,
  WorshipRosterConfirmationStatus,
  WorshipScheduleAssignment,
  WorshipSensitivePayload,
} from "./types";
import { WorshipDataError } from "./types";

type Row = Record<string, unknown>;

const REQUIRED_WORSHIP_SCHEMA_VERSION = 1022;

function truthy(value: unknown): boolean {
  return value === true || value === 1 || value === "1";
}

function iso(value: unknown): string {
  return new Date(String(value)).toISOString();
}

function nullableIso(value: unknown): string | null {
  return value ? iso(value) : null;
}

function dateOnly(value: unknown): string {
  const text = String(value);
  return /^\d{4}-\d{2}-\d{2}$/.test(text)
    ? text
    : new Date(text).toISOString().slice(0, 10);
}

function timeOnly(value: unknown): string {
  return String(value).slice(0, 8);
}

function validDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  return new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
}

function mapMembership(row: Row): WorshipDepartmentMembershipGrant {
  return {
    id: String(row.id),
    departmentId: String(row.department_id),
    role: row.membership_role as "coordinator" | "member",
    rosterEntryId: row.roster_entry_id ? String(row.roster_entry_id) : null,
    startedAt: iso(row.started_at),
    endedAt: nullableIso(row.ended_at),
  };
}

function mapDepartment(row: Row): WorshipDepartment {
  return {
    id: String(row.id),
    name: String(row.name),
    slug: String(row.slug),
    sortOrder: Number(row.sort_order),
    defaultAssignmentMode: row.default_assignment_mode as "manual" | "auto",
    autoAssignStrategy: row.auto_assign_strategy as
      | "balanced"
      | "fixed"
      | "cast_lots",
    rosterRevision: Number(row.roster_revision),
    archivedAt: nullableIso(row.archived_at),
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  };
}

function mapDutyRole(row: Row): WorshipDutyRole {
  return {
    id: String(row.id),
    departmentId: String(row.department_id),
    name: String(row.name),
    stableKey: String(row.stable_key),
    sheetColumnKey: String(row.sheet_column_key),
    sheetHeader: String(row.sheet_header),
    positionsPerService: Number(row.positions_per_service),
    isPresider: truthy(row.is_presider),
    sortOrder: Number(row.sort_order),
    archivedAt: nullableIso(row.archived_at),
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  };
}

function mapService(row: Row): WorshipPublishedService {
  return {
    id: String(row.id),
    serviceDate: dateOnly(row.service_date),
    slot: row.service_slot as WorshipPublishedService["slot"],
    name: String(row.name),
    localStartTime: timeOnly(row.local_start_time),
    durationMinutes: Number(row.duration_minutes),
    timezone: String(row.timezone),
    state: row.state as WorshipPublishedService["state"],
    source: row.source as "sheet" | "generated",
    sheetRowKey: row.sheet_row_key ? String(row.sheet_row_key) : null,
    sheetRevision: row.sheet_revision ? String(row.sheet_revision) : null,
    version: Number(row.version),
    publishedAt: nullableIso(row.published_at),
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
    assignments: [],
  };
}

function mapScheduleAssignment(
  row: Row,
  userId: string,
): WorshipScheduleAssignment {
  return {
    id: String(row.id),
    serviceId: String(row.service_id),
    dutyRoleId: String(row.duty_role_id),
    rosterEntryId: String(row.roster_entry_id),
    position: Number(row.position),
    state: row.state as WorshipScheduleAssignment["state"],
    source: row.source as WorshipScheduleAssignment["source"],
    publishBatchId: row.publish_batch_id
      ? String(row.publish_batch_id)
      : null,
    acknowledgedAt: nullableIso(row.acknowledged_at),
    roleName: String(row.role_name),
    isPresider: truthy(row.is_presider),
    departmentId: String(row.department_id),
    departmentName: String(row.department_name),
    memberUserId: row.member_user_id ? String(row.member_user_id) : null,
    memberDisplayName: String(row.member_display_name),
    isOwnDuty: row.member_user_id === userId,
    changeRequestedByMember: truthy(row.member_change_requested),
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  };
}

async function ensureWorshipSchema(db: PartnerSql): Promise<void> {
  if (db.dialect !== "postgres") {
    throw new Error(
      "Worship Duty requires the shared PostgreSQL database; local SQLite is not supported.",
    );
  }
  const migration = await db.get<Row>(
    "SELECT version FROM partner_schema_migrations WHERE version = ?",
    [REQUIRED_WORSHIP_SCHEMA_VERSION],
  );
  if (!migration) {
    throw new Error(
      `Worship Duty database migration ${REQUIRED_WORSHIP_SCHEMA_VERSION} is required.`,
    );
  }
}

export async function getWorshipAuthorizationSnapshot(
  userId: string,
  db: PartnerSql = getPartnerDb(),
): Promise<WorshipAuthorizationSnapshot> {
  await ensureWorshipSchema(db);
  const profile = await db.get<Row>(
    `SELECT profile.id, profile.active,
            EXISTS (
              SELECT 1 FROM partner_global_role_appointments global_role
               WHERE global_role.user_id = profile.id
                 AND global_role.role = 'app_admin'
                 AND global_role.started_at <= CURRENT_TIMESTAMP
                 AND global_role.ended_at IS NULL
            ) AS is_app_admin,
            EXISTS (
              SELECT 1 FROM partner_webauthn_credentials credential
               WHERE credential.user_id = profile.id
                 AND credential.revoked_at IS NULL
            ) AS has_active_passkey
       FROM partner_profiles profile
      WHERE profile.id = ?`,
    [userId],
  );
  if (!profile) {
    throw new WorshipDataError("account_not_found", "The LV Zion account was not found.", 404);
  }
  const memberships = await db.all<Row>(
    `SELECT id, department_id, membership_role, roster_entry_id,
            started_at, ended_at
       FROM worship_department_memberships
      WHERE user_id = ?
      ORDER BY started_at, id`,
    [userId],
  );
  return {
    userId,
    active: truthy(profile.active),
    isAppAdmin: truthy(profile.is_app_admin),
    hasActivePasskey: truthy(profile.has_active_passkey),
    lastAuthenticatedAt: null,
    memberships: memberships.map(mapMembership),
  };
}

export async function getWorshipCapabilities(
  userId: string,
  db: PartnerSql = getPartnerDb(),
  at = new Date().toISOString(),
): Promise<WorshipCapabilities> {
  return deriveWorshipCapabilities(
    await getWorshipAuthorizationSnapshot(userId, db),
    at,
  );
}

async function listDepartments(db: PartnerSql): Promise<WorshipDepartment[]> {
  return (
    await db.all<Row>(
      `SELECT * FROM worship_departments
        WHERE archived_at IS NULL
        ORDER BY sort_order, name, id`,
    )
  ).map(mapDepartment);
}

async function listDutyRoles(db: PartnerSql): Promise<WorshipDutyRole[]> {
  return (
    await db.all<Row>(
      `SELECT * FROM worship_duty_roles
        WHERE archived_at IS NULL
        ORDER BY department_id, sort_order, name, id`,
    )
  ).map(mapDutyRole);
}

async function listPublishedServices(
  db: PartnerSql,
  userId: string,
  fromDate: string,
  throughDate: string,
): Promise<WorshipPublishedService[]> {
  const services = (
    await db.all<Row>(
      `SELECT * FROM worship_services
        WHERE service_date >= ?::DATE
          AND service_date <= ?::DATE
          AND state IN ('published', 'changed')
        ORDER BY service_date, local_start_time, id`,
      [fromDate, throughDate],
    )
  ).map(mapService);
  if (services.length === 0) return [];

  const assignments = await db.all<Row>(
    `SELECT assignment.*, role.name AS role_name, role.is_presider,
            role.department_id,
            department.name AS department_name,
            roster.user_id AS member_user_id,
            roster.display_name AS member_display_name,
            EXISTS (
              SELECT 1 FROM worship_change_requests change_request
               WHERE change_request.assignment_id = assignment.id
                 AND change_request.state = 'pending'
            ) AS member_change_requested
       FROM worship_assignments assignment
       JOIN worship_duty_roles role ON role.id = assignment.duty_role_id
       JOIN worship_departments department ON department.id = role.department_id
       JOIN worship_roster_entries roster ON roster.id = assignment.roster_entry_id
       JOIN worship_services service ON service.id = assignment.service_id
      WHERE service.service_date >= ?::DATE
        AND service.service_date <= ?::DATE
        AND service.state IN ('published', 'changed')
        AND assignment.state IN ('published', 'change_requested')
      ORDER BY service.service_date, service.local_start_time,
               department.sort_order, role.sort_order, assignment.position`,
    [fromDate, throughDate],
  );
  const serviceById = new Map(services.map((service) => [service.id, service]));
  for (const row of assignments) {
    serviceById
      .get(String(row.service_id))
      ?.assignments.push(mapScheduleAssignment(row, userId));
  }
  return services;
}

async function rosterConfirmationStatuses(
  db: PartnerSql,
  userId: string,
  departmentIds: readonly string[],
): Promise<WorshipRosterConfirmationStatus[]> {
  if (departmentIds.length === 0) return [];
  const rows = await db.all<Row>(
    `SELECT department.id AS department_id,
            department.roster_revision AS current_revision,
            confirmation.roster_revision AS confirmed_revision,
            confirmation.confirmed_at
       FROM worship_departments department
       LEFT JOIN worship_roster_confirmations confirmation
         ON confirmation.department_id = department.id
        AND confirmation.coordinator_user_id = ?
      WHERE department.id = ANY(?::TEXT[])
      ORDER BY department.sort_order, department.name`,
    [userId, departmentIds],
  );
  return rows.map((row) => {
    const currentRevision = Number(row.current_revision);
    const confirmedRevision =
      row.confirmed_revision === null || row.confirmed_revision === undefined
        ? null
        : Number(row.confirmed_revision);
    return {
      departmentId: String(row.department_id),
      currentRevision,
      confirmedRevision,
      confirmedAt: nullableIso(row.confirmed_at),
      isCurrent: confirmedRevision === currentRevision,
    };
  });
}

async function ownRosterEntries(
  db: PartnerSql,
  userId: string,
): Promise<WorshipAppSnapshot["ownRosterEntries"]> {
  const rows = await db.all<Row>(
    `SELECT membership.department_id, membership.roster_entry_id,
            department.name AS department_name, roster.display_name
       FROM worship_department_memberships membership
       JOIN worship_departments department
         ON department.id = membership.department_id
        AND department.archived_at IS NULL
       JOIN worship_roster_entries roster
         ON roster.id = membership.roster_entry_id
        AND roster.department_id = membership.department_id
        AND roster.active = TRUE
        AND roster.archived_at IS NULL
      WHERE membership.user_id = ?
        AND membership.ended_at IS NULL
        AND membership.roster_entry_id IS NOT NULL
      ORDER BY department.sort_order, department.name, roster.display_name`,
    [userId],
  );
  return rows.map((row) => ({
    departmentId: String(row.department_id),
    rosterEntryId: String(row.roster_entry_id),
    departmentName: String(row.department_name),
    displayName: String(row.display_name),
  }));
}

async function ownUnavailabilityOverrideOptions(
  db: PartnerSql,
  userId: string,
  today: string,
): Promise<WorshipAppSnapshot["unavailabilityOverrideOptions"]> {
  const rows = await db.all<Row>(
    `SELECT request.id AS request_id,
            department.id AS department_id,
            department.name AS department_name,
            roster.id AS roster_entry_id,
            service.id AS service_id, service.service_date,
            service.name AS service_name, service.local_start_time,
            role.id AS duty_role_id, role.name AS role_name,
            request.position, request.confirmed_at, role.sort_order
       FROM worship_unavailability_override_requests request
       JOIN worship_roster_entries roster
         ON roster.id = request.roster_entry_id
       JOIN worship_departments department
         ON department.id = roster.department_id
        AND department.archived_at IS NULL
       JOIN worship_duty_roles role
         ON role.id = request.duty_role_id
        AND role.department_id = roster.department_id
        AND role.archived_at IS NULL
       JOIN worship_services service
         ON service.id = request.service_id
        AND service.state <> 'cancelled'
      WHERE roster.user_id = ?
        AND roster.active = TRUE
        AND roster.archived_at IS NULL
        AND request.state IN ('pending', 'confirmed')
        AND service.service_date >= ?::DATE
        AND service.service_date <= ?::DATE + INTERVAL '400 days'
      ORDER BY service.service_date, service.local_start_time,
               department.name, role.sort_order, role.name
      LIMIT 250`,
    [userId, today, today],
  );
  return rows.map((row) => ({
    requestId: String(row.request_id),
    departmentId: String(row.department_id),
    departmentName: String(row.department_name),
    rosterEntryId: String(row.roster_entry_id),
    serviceId: String(row.service_id),
    serviceDate: dateOnly(row.service_date),
    serviceName: String(row.service_name),
    localStartTime: String(row.local_start_time).slice(0, 8),
    dutyRoleId: String(row.duty_role_id),
    roleName: String(row.role_name),
    position: Number(row.position),
    confirmedAt: nullableIso(row.confirmed_at),
  }));
}

export async function getWorshipSnapshot(
  userId: string,
  options: {
    fromDate?: string;
    throughDate?: string;
    db?: PartnerSql;
  } = {},
): Promise<WorshipAppSnapshot> {
  const db = options.db ?? getPartnerDb();
  const capabilities = await getWorshipCapabilities(userId, db);
  requirePublishedScheduleAccess(capabilities);
  const today = lasVegasDate(new Date());
  const defaultRange = getWorshipTimelineRange(today);
  const fromDate = options.fromDate ?? defaultRange.fromDate;
  const throughDate =
    options.throughDate ??
    (options.fromDate
      ? new Date(Date.parse(`${fromDate}T12:00:00Z`) + 400 * 24 * 60 * 60_000)
          .toISOString()
          .slice(0, 10)
      : defaultRange.throughDate);
  if (!validDate(fromDate) || !validDate(throughDate)) {
    throw new WorshipDataError(
      "invalid_date_range",
      "Schedule dates must use YYYY-MM-DD.",
    );
  }
  const rangeDays =
    (Date.parse(`${throughDate}T00:00:00Z`) -
      Date.parse(`${fromDate}T00:00:00Z`)) /
    (24 * 60 * 60_000);
  if (rangeDays < 0 || rangeDays > 550) {
    throw new WorshipDataError(
      "invalid_date_range",
      "Choose a schedule range of 18 months or less.",
    );
  }
  // Read one at a time. See the note on concurrent reads in
  // src/lib/db/connection.ts: this fan-out ran as Promise.all and hung the
  // Worship page for the full 300-second function limit on July 31, 2026.
  const departments = await listDepartments(db);
  const dutyRoles = await listDutyRoles(db);
  const services = await listPublishedServices(db, userId, fromDate, throughDate);
  const rosterConfirmations = await rosterConfirmationStatuses(
    db,
    userId,
    capabilities.coordinatedDepartmentIds,
  );
  const ownRoster = await ownRosterEntries(db, userId);
  const overrideOptions = await ownUnavailabilityOverrideOptions(
    db,
    userId,
    today,
  );
  return {
    capabilities,
    departments,
    dutyRoles,
    services,
    rosterConfirmations,
    ownRosterEntries: ownRoster,
    unavailabilityOverrideOptions: overrideOptions,
  };
}

/**
 * The deliberately narrow, temporary public view. It exposes only services
 * already published to the congregation, and the names on those published
 * duties are SHORTENED — "Anthony L.", never "Brother Anthony Lovelace".
 *
 * Both halves of that matter and both were wrong until Section 10. The page
 * this feeds is reachable by anyone once `LV_ZION_PUBLIC_DEMO` is off, it is not
 * behind sign-in, and it used to render `roster.display_name` verbatim — the
 * full legal-ish name of all 49 imported members, on a URL a search engine can
 * crawl. The Firebase demo page it replaces has always shortened names, so this
 * is what the congregation already sees, not a new reduction.
 *
 * It also stops handing the browser the rest of the row. `listPublishedServices`
 * returns the coordinator's view — account ids, roster entry ids, publish batch
 * ids, change-request state — and the public component is a client component, so
 * every one of those fields was being serialized into the page source for
 * anonymous visitors. Projecting to `WorshipPublicService` here means the extra
 * columns never leave the server.
 */
export async function getPublicWorshipSchedule(
  options: {
    fromDate?: string;
    throughDate?: string;
    db?: PartnerSql;
  } = {},
): Promise<WorshipPublicService[]> {
  const db = options.db ?? getPartnerDb();
  await ensureWorshipSchema(db);
  const defaultRange = getWorshipTimelineRange(lasVegasDate(new Date()));
  const fromDate = options.fromDate ?? defaultRange.fromDate;
  const throughDate =
    options.throughDate ??
    (options.fromDate
      ? new Date(Date.parse(`${fromDate}T12:00:00Z`) + 400 * 24 * 60 * 60_000)
          .toISOString()
          .slice(0, 10)
      : defaultRange.throughDate);
  if (!validDate(fromDate) || !validDate(throughDate)) {
    throw new WorshipDataError(
      "invalid_date_range",
      "Schedule dates must use YYYY-MM-DD.",
    );
  }
  const rangeDays =
    (Date.parse(`${throughDate}T00:00:00Z`) -
      Date.parse(`${fromDate}T00:00:00Z`)) /
    (24 * 60 * 60_000);
  if (rangeDays < 0 || rangeDays > 550) {
    throw new WorshipDataError(
      "invalid_date_range",
      "Choose a schedule range of 18 months or less.",
    );
  }
  return toPublicWorshipServices(
    await listPublishedServices(db, "", fromDate, throughDate),
  );
}

/**
 * The public projection, exported so it can be tested without a database.
 *
 * It builds each object field by field rather than spreading and deleting: a
 * spread would silently carry any column a future migration adds to the
 * coordinator's view straight out to anonymous visitors, and nothing would fail.
 */
export function toPublicWorshipServices(
  services: WorshipPublishedService[],
): WorshipPublicService[] {
  return services.map((service) => ({
    id: service.id,
    serviceDate: service.serviceDate,
    localStartTime: service.localStartTime,
    name: service.name,
    slot: service.slot,
    assignments: service.assignments.map((assignment) => ({
      id: assignment.id,
      roleName: assignment.roleName,
      memberDisplayName: publicPersonName(assignment.memberDisplayName, "Assigned"),
    })),
  }));
}

export async function recordWorshipAuditEvent(
  input: WorshipAuditEventInput,
  db: PartnerSql = getPartnerDb(),
): Promise<void> {
  await ensureWorshipSchema(db);
  await db.run(
    `INSERT INTO worship_audit_events
      (id, actor_user_id, department_id, action, resource_type, resource_id,
       before_json, after_json, reason, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?::JSONB, ?::JSONB, ?, ?)`,
    [
      input.id,
      input.actorUserId,
      input.departmentId ?? null,
      input.action,
      input.resourceType,
      input.resourceId ?? null,
      input.before === undefined ? null : JSON.stringify(input.before),
      input.after === undefined ? null : JSON.stringify(input.after),
      input.reason ?? null,
      input.createdAt,
    ],
  );
}

export async function confirmWorshipRoster(
  actorUserId: string,
  departmentId: string,
  expectedRevision: number,
  db: PartnerSql = getPartnerDb(),
): Promise<WorshipRosterConfirmationStatus> {
  const capabilities = await getWorshipCapabilities(actorUserId, db);
  requireDepartmentCoordinator(capabilities, departmentId);
  return db.transaction(async (tx) => {
    const department = await tx.get<Row>(
      `SELECT roster_revision FROM worship_departments
        WHERE id = ? AND archived_at IS NULL
        FOR UPDATE`,
      [departmentId],
    );
    if (!department) {
      throw new WorshipDataError(
        "department_not_found",
        "The worship department was not found.",
        404,
      );
    }
    const currentRevision = Number(department.roster_revision);
    if (currentRevision !== expectedRevision) {
      throw new WorshipDataError(
        "roster_changed",
        "The roster changed. Review it again before assigning duties.",
        409,
      );
    }
    const confirmedAt = new Date().toISOString();
    await tx.run(
      `INSERT INTO worship_roster_confirmations
        (department_id, coordinator_user_id, roster_revision, confirmed_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT (department_id, coordinator_user_id)
       DO UPDATE SET roster_revision = EXCLUDED.roster_revision,
                     confirmed_at = EXCLUDED.confirmed_at`,
      [departmentId, actorUserId, currentRevision, confirmedAt],
    );
    await recordWorshipAuditEvent(
      {
        id: newId("waud"),
        actorUserId,
        departmentId,
        action: "roster_confirmed",
        resourceType: "department_roster",
        resourceId: departmentId,
        after: { rosterRevision: currentRevision },
        createdAt: confirmedAt,
      },
      tx,
    );
    return {
      departmentId,
      currentRevision,
      confirmedRevision: currentRevision,
      confirmedAt,
      isCurrent: true,
    };
  });
}

export async function saveWorshipAccommodation(
  input: {
    id?: string;
    actorUserId: string;
    departmentId: string | null;
    subjectUserId: string | null;
    rosterEntryId: string | null;
    authorizationDepartmentId?: string | null;
    payload: WorshipSensitivePayload;
  },
  db: PartnerSql = getPartnerDb(),
): Promise<{ id: string; version: number }> {
  const capabilities = await getWorshipCapabilities(input.actorUserId, db);
  const editingOwnGlobal =
    input.departmentId === null &&
    input.subjectUserId === input.actorUserId;
  const editingOtherGlobal = input.departmentId === null && !editingOwnGlobal;
  if (
    (editingOwnGlobal && input.rosterEntryId !== null) ||
    (!editingOwnGlobal &&
      input.departmentId !== null &&
      input.subjectUserId === null &&
      input.rosterEntryId === null)
  ) {
    throw new WorshipDataError(
      "invalid_accommodation_scope",
      "Choose the member this accommodation belongs to.",
    );
  }
  if (!editingOwnGlobal && !editingOtherGlobal) {
    if (!input.departmentId) {
      throw new WorshipDataError(
        "invalid_accommodation_scope",
        "Choose the department for this accommodation.",
      );
    }
    requireDepartmentCoordinator(capabilities, input.departmentId);
  } else if (editingOtherGlobal && !capabilities.canManageOrganization) {
    if (!input.authorizationDepartmentId) {
      throw new WorshipDataError(
        "forbidden",
        "Choose the coordinated department that authorizes this global accommodation.",
        403,
      );
    }
    requireDepartmentCoordinator(
      capabilities,
      input.authorizationDepartmentId,
    );
  }

  return db.transaction(async (tx) => {
    if (editingOtherGlobal) {
      if (!input.subjectUserId || input.rosterEntryId) {
        throw new WorshipDataError(
          "invalid_accommodation_scope",
          "Choose the member this global accommodation belongs to.",
        );
      }
      if (!capabilities.canManageOrganization) {
        const member = await tx.get<Row>(
          `SELECT id FROM worship_department_memberships
            WHERE department_id = ? AND user_id = ? AND ended_at IS NULL`,
          [input.authorizationDepartmentId, input.subjectUserId],
        );
        if (!member) {
          throw new WorshipDataError(
            "forbidden",
            "That member does not belong to the coordinated department.",
            403,
          );
        }
      }
    }
    if (input.departmentId) {
      const target = input.rosterEntryId
        ? await tx.get<Row>(
          `SELECT id, user_id FROM worship_roster_entries
            WHERE id = ? AND department_id = ? AND active = TRUE`,
          [input.rosterEntryId, input.departmentId],
        )
        : input.subjectUserId
          ? await tx.get<Row>(
            `SELECT id FROM worship_department_memberships
              WHERE department_id = ? AND user_id = ? AND ended_at IS NULL`,
            [input.departmentId, input.subjectUserId],
          )
          : undefined;
      if (
        !target ||
        (
          input.rosterEntryId &&
          input.subjectUserId &&
          String(target.user_id ?? "") !== input.subjectUserId
        )
      ) {
        throw new WorshipDataError(
          "forbidden",
          "That member does not belong to this department roster.",
          403,
        );
      }
    }
    const id = input.id ?? newId("wacc");
    const existing = input.id
      ? await tx.get<Row>(
          `SELECT version, subject_user_id, roster_entry_id, department_id
             FROM worship_accommodations WHERE id = ? FOR UPDATE`,
          [input.id],
        )
      : undefined;
    if (input.id && !existing) {
      throw new WorshipDataError(
        "accommodation_not_found",
        "The accommodation was not found.",
        404,
      );
    }
    if (
      existing &&
      (
        (editingOwnGlobal &&
          (existing.department_id !== null ||
            existing.subject_user_id !== input.actorUserId)) ||
        (!editingOwnGlobal &&
          (
            existing.department_id !== input.departmentId ||
            (
              editingOtherGlobal &&
              existing.subject_user_id !== input.subjectUserId
            )
          ))
      )
    ) {
      throw new WorshipDataError(
        "forbidden",
        "This accommodation belongs to a different member or department.",
        403,
      );
    }
    const version = Number(existing?.version ?? 0) + 1;
    const encrypted = encryptWorshipPayload(
      input.payload,
      `accommodation:${id}:v${version}`,
    );
    const changedAt = new Date().toISOString();
    if (existing) {
      await tx.run(
        `UPDATE worship_accommodations
            SET subject_user_id = ?, roster_entry_id = ?, department_id = ?,
                encrypted_payload = ?, encryption_iv = ?,
                encryption_auth_tag = ?, encryption_key_version = ?,
                version = ?, updated_by_user_id = ?, updated_at = ?,
                archived_at = NULL
          WHERE id = ?`,
        [
          input.subjectUserId,
          input.rosterEntryId,
          input.departmentId,
          encrypted.ciphertext,
          encrypted.iv,
          encrypted.authTag,
          encrypted.keyVersion,
          version,
          input.actorUserId,
          changedAt,
          id,
        ],
      );
    } else {
      await tx.run(
        `INSERT INTO worship_accommodations
          (id, subject_user_id, roster_entry_id, department_id,
           encrypted_payload, encryption_iv, encryption_auth_tag,
           encryption_key_version, version, updated_by_user_id,
           created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          input.subjectUserId,
          input.rosterEntryId,
          input.departmentId,
          encrypted.ciphertext,
          encrypted.iv,
          encrypted.authTag,
          encrypted.keyVersion,
          version,
          input.actorUserId,
          changedAt,
          changedAt,
        ],
      );
    }
    await recordWorshipAuditEvent(
      {
        id: newId("waud"),
        actorUserId: input.actorUserId,
        departmentId: input.departmentId,
        action: existing ? "accommodation_updated" : "accommodation_created",
        resourceType: "accommodation",
        resourceId: id,
        after: {
          version,
          subjectUserId: input.subjectUserId,
          rosterEntryId: input.rosterEntryId,
        },
        createdAt: changedAt,
      },
      tx,
    );
    return { id, version };
  });
}

export async function listWorshipAccommodations(
  input: {
    actorUserId: string;
    subjectUserId?: string | null;
    rosterEntryId?: string | null;
    departmentId?: string | null;
    authorizationDepartmentId?: string | null;
  },
  db: PartnerSql = getPartnerDb(),
): Promise<{
  accommodations: Array<{
    id: string;
    subjectUserId: string | null;
    rosterEntryId: string | null;
    departmentId: string | null;
    payload: WorshipSensitivePayload;
    version: number;
    updatedAt: string;
  }>;
}> {
  const subjectUserId = input.subjectUserId ?? null;
  const rosterEntryId = input.rosterEntryId ?? null;
  if (!subjectUserId && !rosterEntryId) {
    throw new WorshipDataError(
      "invalid_accommodation_scope",
      "Choose the member whose accommodations you need.",
    );
  }
  const capabilities = await getWorshipCapabilities(input.actorUserId, db);
  // Resolve the roster entry from stored data before deciding anything. The row
  // predicate below matches subject_user_id OR roster_entry_id, so a caller
  // allowed to name one identifier could otherwise pair it with a second
  // identifier belonging to somebody else and read that member's records too.
  let rosterOwnerUserId: string | null = null;
  if (rosterEntryId) {
    const entry = await db.get<Row>(
      "SELECT user_id FROM worship_roster_entries WHERE id = ?",
      [rosterEntryId],
    );
    if (!entry) {
      throw new WorshipDataError(
        "forbidden",
        "That member does not belong to the coordinated department.",
        403,
      );
    }
    rosterOwnerUserId = entry.user_id ? String(entry.user_id) : null;
  }
  if (subjectUserId && rosterEntryId && rosterOwnerUserId !== subjectUserId) {
    throw new WorshipDataError(
      "invalid_accommodation_scope",
      "Ask for one member at a time.",
    );
  }
  const own =
    subjectUserId === input.actorUserId &&
    (!rosterEntryId || rosterOwnerUserId === input.actorUserId);
  let authorizedDepartmentFilter = input.departmentId ?? null;
  let includeGlobalWithAuthorizedDepartment = false;
  if (!own && !capabilities.canManageOrganization) {
    const authorityDepartment =
      input.departmentId ?? input.authorizationDepartmentId;
    if (!authorityDepartment) {
      throw new WorshipDataError("forbidden", "Department access is required.", 403);
    }
    requireDepartmentCoordinator(capabilities, authorityDepartment);
    const target = rosterEntryId
      ? await db.get<Row>(
        `SELECT id FROM worship_roster_entries
          WHERE id = ? AND department_id = ? AND active = TRUE`,
        [rosterEntryId, authorityDepartment],
      )
      : await db.get<Row>(
        `SELECT id FROM worship_department_memberships
          WHERE user_id = ? AND department_id = ? AND ended_at IS NULL`,
        [subjectUserId, authorityDepartment],
      );
    if (!target) {
      throw new WorshipDataError(
        "forbidden",
        "That member does not belong to the coordinated department.",
        403,
      );
    }
    // Department authority permits the member's global constraints and that
    // department's notes, but never another department's private notes.
    authorizedDepartmentFilter = authorityDepartment;
    includeGlobalWithAuthorizedDepartment = true;
  }
  const rows = await db.all<Row>(
    `SELECT *
       FROM worship_accommodations
      WHERE archived_at IS NULL
        AND (
          (?::TEXT IS NOT NULL AND subject_user_id = ?)
          OR (?::TEXT IS NOT NULL AND roster_entry_id = ?)
        )
        AND (
          ?::TEXT IS NULL
          OR department_id = ?
          OR (?::BOOLEAN = TRUE AND department_id IS NULL)
        )
      ORDER BY department_id NULLS FIRST, updated_at DESC, id`,
    [
      subjectUserId,
      subjectUserId,
      rosterEntryId,
      rosterEntryId,
      authorizedDepartmentFilter,
      authorizedDepartmentFilter,
      includeGlobalWithAuthorizedDepartment,
    ],
  );
  return {
    accommodations: rows.map((row) => ({
      id: String(row.id),
      subjectUserId: row.subject_user_id
        ? String(row.subject_user_id)
        : null,
      rosterEntryId: row.roster_entry_id
        ? String(row.roster_entry_id)
        : null,
      departmentId: row.department_id ? String(row.department_id) : null,
      payload: decryptWorshipPayload(
        {
          ciphertext: Buffer.from(row.encrypted_payload as Uint8Array),
          iv: Buffer.from(row.encryption_iv as Uint8Array),
          authTag: Buffer.from(row.encryption_auth_tag as Uint8Array),
          keyVersion: Number(row.encryption_key_version),
        },
        `accommodation:${String(row.id)}:v${Number(row.version)}`,
      ),
      version: Number(row.version),
      updatedAt: iso(row.updated_at),
    })),
  };
}

export async function archiveWorshipAccommodation(
  input: {
    id: string;
    actorUserId: string;
    authorizationDepartmentId?: string | null;
  },
  db: PartnerSql = getPartnerDb(),
): Promise<{ id: string; archived: true }> {
  const capabilities = await getWorshipCapabilities(input.actorUserId, db);
  return db.transaction(async (tx) => {
    const existing = await tx.get<Row>(
      `SELECT id, subject_user_id, roster_entry_id, department_id, version
         FROM worship_accommodations
        WHERE id = ? AND archived_at IS NULL
        FOR UPDATE`,
      [input.id],
    );
    if (!existing) {
      throw new WorshipDataError(
        "accommodation_not_found",
        "The accommodation was not found.",
        404,
      );
    }
    const ownGlobal =
      existing.department_id === null &&
      String(existing.subject_user_id ?? "") === input.actorUserId;
    let auditDepartmentId = existing.department_id
      ? String(existing.department_id)
      : null;
    if (!ownGlobal && !capabilities.canManageOrganization) {
      const authorityDepartment = existing.department_id
        ? String(existing.department_id)
        : input.authorizationDepartmentId;
      if (!authorityDepartment) {
        throw new WorshipDataError(
          "forbidden",
          "Department access is required.",
          403,
        );
      }
      requireDepartmentCoordinator(capabilities, authorityDepartment);
      const belongs = existing.roster_entry_id
        ? await tx.get<Row>(
          `SELECT id FROM worship_roster_entries
            WHERE id = ? AND department_id = ? AND active = TRUE`,
          [existing.roster_entry_id, authorityDepartment],
        )
        : await tx.get<Row>(
          `SELECT id FROM worship_department_memberships
            WHERE user_id = ? AND department_id = ? AND ended_at IS NULL`,
          [existing.subject_user_id, authorityDepartment],
        );
      if (!belongs) {
        throw new WorshipDataError(
          "forbidden",
          "That member does not belong to the coordinated department.",
          403,
        );
      }
      auditDepartmentId = authorityDepartment;
    }
    const archivedAt = new Date().toISOString();
    await tx.run(
      `UPDATE worship_accommodations
          SET archived_at = ?, updated_by_user_id = ?, updated_at = ?
        WHERE id = ?`,
      [archivedAt, input.actorUserId, archivedAt, input.id],
    );
    await recordWorshipAuditEvent(
      {
        id: newId("waud"),
        actorUserId: input.actorUserId,
        departmentId: auditDepartmentId,
        action: "accommodation_archived",
        resourceType: "accommodation",
        resourceId: input.id,
        before: {
          version: Number(existing.version),
          subjectUserId: existing.subject_user_id,
          rosterEntryId: existing.roster_entry_id,
        },
        after: { archivedAt },
        createdAt: archivedAt,
      },
      tx,
    );
    return { id: input.id, archived: true };
  });
}

export interface WorshipRepository {
  authorizationForUser(userId: string): Promise<WorshipAuthorizationSnapshot>;
  capabilitiesForUser(userId: string): Promise<WorshipCapabilities>;
  snapshotForUser(
    userId: string,
    options?: { fromDate?: string; throughDate?: string },
  ): Promise<WorshipAppSnapshot>;
  confirmRoster(
    actorUserId: string,
    departmentId: string,
    expectedRevision: number,
  ): Promise<WorshipRosterConfirmationStatus>;
  saveAccommodation(
    input: Parameters<typeof saveWorshipAccommodation>[0],
  ): Promise<{ id: string; version: number }>;
}

export function createWorshipRepository(
  db: PartnerSql = getPartnerDb(),
): WorshipRepository {
  return {
    authorizationForUser: (userId) =>
      getWorshipAuthorizationSnapshot(userId, db),
    capabilitiesForUser: (userId) =>
      getWorshipCapabilities(userId, db),
    snapshotForUser: (userId, options) =>
      getWorshipSnapshot(userId, { ...options, db }),
    confirmRoster: (actorUserId, departmentId, expectedRevision) =>
      confirmWorshipRoster(actorUserId, departmentId, expectedRevision, db),
    saveAccommodation: (input) => saveWorshipAccommodation(input, db),
  };
}
