import { newId } from "@/lib/partner/crypto";
import { getPartnerDb, type PartnerSql } from "@/lib/partner/db";
import type { PartnerActor } from "@/lib/partner/types";
import { WorshipGoogleSheetsGateway } from "../google-sheets";
import { generateStandardWorshipServiceDrafts } from "../service-calendar";
import {
  previewStandardWorshipServiceRows,
  readCanonicalWorshipSheet,
  writeStandardWorshipServiceRows,
  WorshipSheetSyncError,
  type CanonicalWorshipSheetSnapshot,
  type StandardServiceRowsPreview,
} from "../sheet-sync";
import { WorshipDataError } from "../types";
import {
  type Row,
  text,
  id,
  integer,
  dateOnly,
  slugify,
  stableKey,
  audit,
  requireAdmin,
  insertWorshipDepartmentRow,
  defaultGateway,
  insertWorshipDutyRoleRow,
  scheduleSheetTitle,
} from "./shared";

/**
 * Sheet-authored service IDs follow the Sheet contract's stable-ID rule
 * (sheet-contract.ts), not the app's internal prefix+hex shape above. The
 * canonical import validated row keys against ID_PATTERN until July 31, 2026,
 * which rejected every hand-authored ID (e.g. `svc_20260704_morning`) that the
 * Sheet reader itself had already accepted.
 */
export const SHEET_SERVICE_ID_PATTERN = /^[a-z][a-z0-9_-]{1,127}$/;

interface CanonicalSheetAssignmentImport {
  serviceId: string;
  dutyRoleId: string;
  rosterEntryId: string;
  position: number;
  departmentId: string;
}

interface CanonicalSheetServiceImport {
  id: string;
  serviceDate: string;
  serviceSlot:
    | "tuesday"
    | "saturday_morning"
    | "saturday_afternoon"
    | "saturday_evening"
    | "special";
  localStartTime: string;
  timezone: "America/Los_Angeles";
  state: "draft" | "published" | "changed" | "cancelled";
  revision: number;
  name: string;
}

interface CanonicalSheetDepartmentToCreate {
  id: string;
  name: string;
  slug: string;
  sortOrder: number;
}

interface CanonicalSheetRoleToCreate {
  roleId: string;
  departmentId: string;
  name: string;
  sheetColumnKey: string;
  sheetHeader: string;
}

interface CanonicalSheetImportPlan {
  revision: string;
  services: CanonicalSheetServiceImport[];
  assignments: CanonicalSheetAssignmentImport[];
  departmentIds: string[];
  departmentsToCreate: CanonicalSheetDepartmentToCreate[];
  rolesToCreate: CanonicalSheetRoleToCreate[];
  removedServiceIds: string[];
  errors: Array<{ code: string; rowKey?: string; message: string }>;
}

/**
 * Mirrors the `sheet_column_key` CHECK on `worship_duty_roles`. The Sheet
 * metadata's own stable-ID rule (sheet-sync.ts) is looser (it allows hyphens
 * and up to 127 characters), so a role_id that is well-formed by that rule
 * could still violate this table's stricter one. Checked before an insert is
 * attempted so a bad value becomes a plan error instead of a raw constraint
 * violation surfacing mid-transaction.
 */
const SHEET_COLUMN_KEY_PATTERN = /^[a-z][a-z0-9_]{1,63}$/;

/**
 * The Sheet's protected `_LVZION_META` tab never records a department's
 * display name, only a role's column_label and display_name. So a department
 * discovered only because an orphaned role points at it has no recoverable
 * name: whatever name it had lived solely in the Postgres row that is now
 * missing. This label makes that gap visible (and stays under the app's own
 * validators) rather than guessing at a name the import cannot actually know;
 * renaming it is one `updateWorshipDepartment` call away.
 */
function placeholderDepartmentName(departmentId: string): string {
  return `Imported department ${departmentId.slice(-12)}`;
}

const IMPORT_SERVICE_SLOTS = new Set([
  "tuesday",
  "saturday_morning",
  "saturday_afternoon",
  "saturday_evening",
  "special",
]);
const IMPORT_SERVICE_STATES = new Set([
  "draft",
  "published",
  "changed",
  "cancelled",
]);

function importedServiceName(
  slot: CanonicalSheetServiceImport["serviceSlot"],
): string {
  return {
    tuesday: "Tuesday Service",
    saturday_morning: "Saturday Morning Service",
    saturday_afternoon: "Saturday Afternoon Service",
    saturday_evening: "Saturday Evening Service",
    special: "Special Service",
  }[slot];
}

function normalizedRosterName(value: string): string {
  return value.trim().replace(/\s+/g, " ").toLocaleLowerCase("en-US");
}

async function buildCanonicalSheetImportPlan(
  db: PartnerSql,
  snapshot: CanonicalWorshipSheetSnapshot,
): Promise<CanonicalSheetImportPlan> {
  const errors: CanonicalSheetImportPlan["errors"] = [];
  const activeMappings = snapshot.roles.filter((role) => role.status === "active");
  const roleIds = activeMappings.map((role) => role.roleId);
  // Not filtered by archived_at: an archived role must still count as
  // "exists", so it keeps failing role_mapping_mismatch below exactly as
  // before instead of being mistaken for a role the import can create.
  const roles = roleIds.length
    ? await db.all<Row>(
        `SELECT id, department_id, positions_per_service, archived_at
           FROM worship_duty_roles
          WHERE id = ANY(?::TEXT[])`,
        [roleIds],
      )
    : [];
  const roleById = new Map(roles.map((role) => [String(role.id), role]));
  const rolesToCreate: CanonicalSheetRoleToCreate[] = [];
  for (const mapping of activeMappings) {
    const role = roleById.get(mapping.roleId);
    if (role) {
      if (role.archived_at || String(role.department_id) !== mapping.departmentId) {
        errors.push({
          code: "role_mapping_mismatch",
          message: `Role ${mapping.displayName} does not match the protected app metadata.`,
        });
      }
      continue;
    }
    // No Postgres row has ever existed for this role_id. Every field the
    // insert needs is already present and already validated by
    // parseRoleMetadata (role_id, department_id, the stable column mapping)
    // or read live off the Sheet header (the display name): the same
    // identity buildCanonicalSheetImportPlan already keys role matching on,
    // just extended to cover "not found yet" instead of only "found and
    // mismatched". Validate what the insert itself requires before trusting
    // it, so a malformed value becomes a plan error rather than a raw
    // constraint violation mid-transaction.
    let name: string;
    try {
      name = text(mapping.header, "Role name", 2, 80);
    } catch {
      errors.push({
        code: "role_create_invalid",
        message: `Role ${mapping.displayName} has too short a column header to create automatically.`,
      });
      continue;
    }
    if (!SHEET_COLUMN_KEY_PATTERN.test(mapping.columnKey)) {
      errors.push({
        code: "role_create_invalid",
        message: `Role ${mapping.displayName} has a stable ID that cannot become a Sheet column key.`,
      });
      continue;
    }
    try {
      stableKey(name, mapping.roleId);
    } catch {
      errors.push({
        code: "role_create_invalid",
        message: `Role ${mapping.displayName} has no letters or numbers to build a stable key from.`,
      });
      continue;
    }
    rolesToCreate.push({
      roleId: mapping.roleId,
      departmentId: mapping.departmentId,
      name,
      sheetColumnKey: mapping.columnKey,
      sheetHeader: name,
    });
    // Let every check below treat this role as already present, with the
    // same defaults createWorshipDutyRole uses when its own inputs are
    // unspecified (positionsPerService 1).
    roleById.set(mapping.roleId, {
      id: mapping.roleId,
      department_id: mapping.departmentId,
      positions_per_service: 1,
      archived_at: null,
    });
  }
  const departmentIds = [
    ...new Set(activeMappings.map((role) => role.departmentId)),
  ];
  // Every EXISTING role's department_id already satisfies a foreign key
  // against worship_departments, so only a role in rolesToCreate can name a
  // department with no Postgres row at all.
  const existingDepartments = departmentIds.length
    ? await db.all<Row>(
        `SELECT id FROM worship_departments WHERE id = ANY(?::TEXT[])`,
        [departmentIds],
      )
    : [];
  const existingDepartmentIds = new Set(
    existingDepartments.map((department) => String(department.id)),
  );
  const departmentsToCreate: CanonicalSheetDepartmentToCreate[] = departmentIds
    .filter((departmentId) => !existingDepartmentIds.has(departmentId))
    .map((departmentId) => {
      const name = placeholderDepartmentName(departmentId);
      return { id: departmentId, name, slug: slugify(name), sortOrder: 0 };
    });
  const rosterRows = departmentIds.length
    ? await db.all<Row>(
        `SELECT id, department_id, display_name
           FROM worship_roster_entries
          WHERE department_id = ANY(?::TEXT[])
            AND active = TRUE AND archived_at IS NULL`,
        [departmentIds],
      )
    : [];
  const rosterByName = new Map<string, Row[]>();
  for (const roster of rosterRows) {
    const key =
      `${String(roster.department_id)}:${normalizedRosterName(String(roster.display_name))}`;
    rosterByName.set(key, [...(rosterByName.get(key) ?? []), roster]);
  }

  const services: CanonicalSheetServiceImport[] = [];
  const assignments: CanonicalSheetAssignmentImport[] = [];
  for (const row of snapshot.rows) {
    const serviceDate = String(row.values.service_date ?? "").trim();
    const serviceSlot = String(row.values.service_slot ?? "").trim();
    const serviceName = String(row.values.service_name ?? "").trim();
    const localStartTime = String(row.values.local_start_time ?? "")
      .trim()
      .slice(0, 5);
    const timezone = String(row.values.timezone ?? "").trim();
    const state = String(row.values.service_state ?? "").trim();
    const revision = Number(row.values.revision);
    if (!SHEET_SERVICE_ID_PATTERN.test(row.rowKey)) {
      errors.push({
        code: "invalid_service_id",
        rowKey: row.rowKey,
        message: "A Sheet service ID is invalid.",
      });
      continue;
    }
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(serviceDate) ||
      !IMPORT_SERVICE_SLOTS.has(serviceSlot) ||
      serviceName.length < 2 ||
      serviceName.length > 120 ||
      !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(localStartTime) ||
      timezone !== "America/Los_Angeles" ||
      !IMPORT_SERVICE_STATES.has(state) ||
      !Number.isSafeInteger(revision) ||
      revision < 1
    ) {
      errors.push({
        code: "invalid_service_row",
        rowKey: row.rowKey,
        message: "The service date, slot, time, timezone, state, or revision is invalid.",
      });
      continue;
    }
    const typedSlot = serviceSlot as CanonicalSheetServiceImport["serviceSlot"];
    services.push({
      id: row.rowKey,
      serviceDate,
      serviceSlot: typedSlot,
      localStartTime,
      timezone: "America/Los_Angeles",
      state: state as CanonicalSheetServiceImport["state"],
      revision,
      name: serviceName || importedServiceName(typedSlot),
    });
    for (const mapping of activeMappings) {
      const role = roleById.get(mapping.roleId);
      if (!role) continue;
      const cell = String(row.values[mapping.columnKey] ?? "").trim();
      if (!cell) continue;
      if (state === "cancelled") {
        errors.push({
          code: "cancelled_service_assignments",
          rowKey: row.rowKey,
          message: "Cancelled services cannot contain assignments.",
        });
        continue;
      }
      const names = cell.split(/\s+\/\s+/).map((name) => name.trim()).filter(Boolean);
      if (names.length > Number(role.positions_per_service)) {
        errors.push({
          code: "role_capacity_exceeded",
          rowKey: row.rowKey,
          message: `${mapping.displayName} has more names than its configured positions.`,
        });
        continue;
      }
      names.forEach((name, index) => {
        const matches =
          rosterByName.get(
            `${mapping.departmentId}:${normalizedRosterName(name)}`,
          ) ?? [];
        if (matches.length !== 1) {
          errors.push({
            code: matches.length ? "ambiguous_roster_name" : "unknown_roster_name",
            rowKey: row.rowKey,
            message: matches.length
              ? `${name} matches more than one active roster member in ${mapping.displayName}.`
              : `${name} is not an active roster member for ${mapping.displayName}.`,
          });
          return;
        }
        assignments.push({
          serviceId: row.rowKey,
          dutyRoleId: mapping.roleId,
          rosterEntryId: String(matches[0].id),
          position: index + 1,
          departmentId: mapping.departmentId,
        });
      });
    }
  }

  const serviceIds = services.map((service) => service.id);
  const existingSheetServices = await db.all<Row>(
    `SELECT id
       FROM worship_services
      WHERE source = 'sheet' AND sheet_row_key IS NOT NULL`,
  );
  const importedServiceIdSet = new Set(serviceIds);
  const removedServiceIds = existingSheetServices
    .map((service) => String(service.id))
    .filter((serviceId) => !importedServiceIdSet.has(serviceId));
  const impactedServiceIds = [...serviceIds, ...removedServiceIds];
  if (impactedServiceIds.length) {
    const conflicts = await db.all<Row>(
      `SELECT assignment.id, assignment.service_id, assignment.state
         FROM worship_assignments assignment
        WHERE assignment.service_id = ANY(?::TEXT[])
          AND assignment.state IN ('draft', 'change_requested')`,
      [impactedServiceIds],
    );
    for (const conflict of conflicts) {
      errors.push({
        code: "unpublished_app_change",
        rowKey: String(conflict.service_id),
        message:
          "This service has an unpublished app edit or pending change request. Resolve it before importing the Sheet.",
      });
    }
  }
  if (serviceIds.length) {
    const dateSlotConflicts = await db.all<Row>(
      `SELECT id, service_date, service_slot
         FROM worship_services
        WHERE id <> ALL(?::TEXT[])
          AND (service_date::TEXT || ':' || service_slot) =
              ANY(?::TEXT[])`,
      [
        serviceIds,
        services.map(
          (service) => `${service.serviceDate}:${service.serviceSlot}`,
        ),
      ],
    );
    for (const conflict of dateSlotConflicts) {
      errors.push({
        code: "service_identity_conflict",
        rowKey: String(conflict.id),
        message:
          "The app already has a different service ID for this date and slot.",
      });
    }
  }
  return {
    revision: snapshot.revision,
    services,
    assignments,
    departmentIds,
    departmentsToCreate,
    rolesToCreate,
    removedServiceIds,
    errors,
  };
}

export async function previewCanonicalWorshipSheetImport(
  actor: PartnerActor,
  options: {
    db?: PartnerSql;
    gateway?: WorshipGoogleSheetsGateway;
  } = {},
) {
  const db = options.db ?? getPartnerDb();
  await requireAdmin(actor, db);
  const snapshot = await readCanonicalWorshipSheet({
    gateway: options.gateway ?? defaultGateway(),
    scheduleSheetTitle: scheduleSheetTitle(),
  });
  const plan = await buildCanonicalSheetImportPlan(db, snapshot);
  return {
    expectedRevision: plan.revision,
    serviceCount: plan.services.length,
    assignmentCount: plan.assignments.length,
    departmentCount: plan.departmentIds.length,
    departmentsToCreateCount: plan.departmentsToCreate.length,
    rolesToCreateCount: plan.rolesToCreate.length,
    removedServiceCount: plan.removedServiceIds.length,
    errors: plan.errors,
    canApply: plan.errors.length === 0,
  };
}

export async function applyCanonicalWorshipSheetImport(
  actor: PartnerActor,
  input: Record<string, unknown>,
  options: {
    db?: PartnerSql;
    gateway?: WorshipGoogleSheetsGateway;
  } = {},
) {
  const db = options.db ?? getPartnerDb();
  await requireAdmin(actor, db);
  const expectedRevision = text(
    input.expectedRevision,
    "Expected Sheet revision",
    10,
    100,
  );
  const gateway = options.gateway ?? defaultGateway();
  const snapshot = await readCanonicalWorshipSheet({
    gateway,
    scheduleSheetTitle: scheduleSheetTitle(),
  });
  if (snapshot.revision !== expectedRevision) {
    throw new WorshipDataError(
      "sheet_revision_conflict",
      "The Sheet changed. Preview the import again before applying it.",
      409,
    );
  }
  const plan = await buildCanonicalSheetImportPlan(db, snapshot);
  if (plan.errors.length) {
    throw new WorshipDataError(
      "sheet_import_blocked",
      plan.errors[0].message,
      409,
    );
  }
  const verifiedSnapshot = await readCanonicalWorshipSheet({
    gateway,
    scheduleSheetTitle: scheduleSheetTitle(),
  });
  if (verifiedSnapshot.revision !== plan.revision) {
    throw new WorshipDataError(
      "sheet_revision_conflict",
      "The Sheet changed during preview. Preview the import again.",
      409,
    );
  }
  const now = new Date().toISOString();
  return db.transaction(async (tx) => {
    const lockedRevision = await tx.get<Row>(
      `SELECT count(*) AS count
         FROM worship_assignments
        WHERE service_id = ANY(?::TEXT[])
          AND state IN ('draft', 'change_requested')`,
      [[
        ...plan.services.map((service) => service.id),
        ...plan.removedServiceIds,
      ]],
    );
    if (Number(lockedRevision?.count ?? 0) > 0) {
      throw new WorshipDataError(
        "sheet_import_blocked",
        "An unpublished app edit appeared. Preview the import again.",
        409,
      );
    }
    // Departments before roles: worship_duty_roles.department_id is a foreign
    // key, and both must exist before the batch and assignment inserts below
    // reference them. Every id here comes from the Sheet's protected
    // metadata, already validated in buildCanonicalSheetImportPlan. This
    // never mutates an existing row, only inserts one that was missing.
    for (const department of plan.departmentsToCreate) {
      await insertWorshipDepartmentRow(tx, actor, {
        id: department.id,
        name: department.name,
        slug: department.slug,
        sortOrder: department.sortOrder,
        auditAfter: {
          name: department.name,
          slug: department.slug,
          sortOrder: department.sortOrder,
          defaultAssignmentMode: "manual",
          source: "canonical_sheet_import",
        },
      });
    }
    for (const role of plan.rolesToCreate) {
      await insertWorshipDutyRoleRow(tx, actor, {
        id: role.roleId,
        departmentId: role.departmentId,
        name: role.name,
        sheetColumnKey: role.sheetColumnKey,
        sheetHeader: role.sheetHeader,
        positionsPerService: 1,
        isPresider: false,
        sortOrder: 0,
        auditAfter: {
          name: role.name,
          sheetColumnKey: role.sheetColumnKey,
          positionsPerService: 1,
          isPresider: false,
          sortOrder: 0,
          source: "canonical_sheet_import",
        },
      });
    }
    for (const service of plan.services) {
      await tx.run(
        `INSERT INTO worship_services
          (id, service_date, service_slot, name, local_start_time,
           duration_minutes, timezone, state, source, sheet_row_key,
           sheet_revision, version, published_at, published_by_user_id,
           created_by_user_id, created_at, updated_at)
         VALUES (?, ?::DATE, ?, ?, ?::TIME, 120, ?, ?, 'sheet', ?, ?, ?,
                 ?::TIMESTAMPTZ, ?, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET
           service_date = EXCLUDED.service_date,
           service_slot = EXCLUDED.service_slot,
           name = EXCLUDED.name,
           local_start_time = EXCLUDED.local_start_time,
           timezone = EXCLUDED.timezone,
           state = EXCLUDED.state,
           source = 'sheet',
           sheet_row_key = EXCLUDED.sheet_row_key,
           sheet_revision = EXCLUDED.sheet_revision,
           version = GREATEST(worship_services.version + 1, EXCLUDED.version),
           published_at = CASE
             WHEN EXCLUDED.state IN ('published', 'changed')
               THEN COALESCE(worship_services.published_at, EXCLUDED.published_at)
             ELSE worship_services.published_at
           END,
           published_by_user_id = CASE
             WHEN EXCLUDED.state IN ('published', 'changed')
               THEN COALESCE(
                 worship_services.published_by_user_id,
                 EXCLUDED.published_by_user_id
               )
             ELSE worship_services.published_by_user_id
           END,
           updated_at = EXCLUDED.updated_at`,
        [
          service.id,
          service.serviceDate,
          service.serviceSlot,
          service.name,
          service.localStartTime,
          service.timezone,
          service.state,
          service.id,
          plan.revision,
          service.revision,
          service.state === "published" || service.state === "changed"
            ? now
            : null,
          service.state === "published" || service.state === "changed"
            ? actor.user.id
            : null,
          actor.user.id,
          now,
          now,
        ],
      );
    }
    if (plan.removedServiceIds.length) {
      await tx.run(
        `UPDATE worship_assignments
            SET state = 'cancelled', publish_batch_id = NULL,
                updated_by_user_id = ?, updated_at = ?
          WHERE service_id = ANY(?::TEXT[])
            AND state NOT IN ('cancelled', 'replaced')`,
        [actor.user.id, now, plan.removedServiceIds],
      );
      await tx.run(
        `UPDATE worship_services
            SET state = 'cancelled', sheet_row_key = NULL,
                sheet_revision = ?, version = version + 1, updated_at = ?
          WHERE id = ANY(?::TEXT[])`,
        [plan.revision, now, plan.removedServiceIds],
      );
    }
    const batchByDepartment = new Map<string, string>();
    for (const departmentId of plan.departmentIds) {
      const batchId = newId("wpub");
      batchByDepartment.set(departmentId, batchId);
      const departmentAssignments = plan.assignments.filter(
        (assignment) => assignment.departmentId === departmentId,
      );
      await tx.run(
        `INSERT INTO worship_publish_batches
          (id, department_id, state, expected_sheet_revision,
           observed_sheet_revision, write_manifest, requested_by_user_id,
           verified_by_user_id, requested_at, verified_at)
         VALUES (?, ?, 'verified', ?, ?, ?::JSONB, ?, ?, ?, ?)`,
        [
          batchId,
          departmentId,
          plan.revision,
          plan.revision,
          JSON.stringify({
            source: "canonical_sheet_import",
            serviceCount: plan.services.length,
            assignmentCount: departmentAssignments.length,
            observedRevision: plan.revision,
          }),
          actor.user.id,
          actor.user.id,
          now,
          now,
        ],
      );
    }
    for (const mapping of snapshot.roles.filter((role) => role.status === "active")) {
      const importedServiceIds = plan.services.map((service) => service.id);
      if (importedServiceIds.length) {
        await tx.run(
          `UPDATE worship_assignments
              SET state = 'cancelled', updated_by_user_id = ?, updated_at = ?
            WHERE service_id = ANY(?::TEXT[]) AND duty_role_id = ?
              AND state = 'published'`,
          [actor.user.id, now, importedServiceIds, mapping.roleId],
        );
      }
    }
    for (const assignment of plan.assignments) {
      const service = plan.services.find(
        (candidate) => candidate.id === assignment.serviceId,
      )!;
      const published =
        service.state === "published" || service.state === "changed";
      const batchId = batchByDepartment.get(assignment.departmentId)!;
      const existing = await tx.get<Row>(
        `SELECT id FROM worship_assignments
          WHERE service_id = ? AND duty_role_id = ? AND position = ?
            AND state = 'cancelled'
          ORDER BY updated_at DESC
          LIMIT 1
          FOR UPDATE`,
        [assignment.serviceId, assignment.dutyRoleId, assignment.position],
      );
      if (existing) {
        await tx.run(
          `UPDATE worship_assignments
              SET roster_entry_id = ?, state = ?, source = 'manual',
                  source_run_id = NULL, publish_batch_id = ?,
                  availability_override_confirmation_id = NULL,
                  availability_override_confirmed_at = NULL,
                  availability_override_confirmed_by_user_id = NULL,
                  double_duty_override_reason = NULL,
                  acknowledged_at = NULL, acknowledged_by_user_id = NULL,
                  updated_by_user_id = ?, updated_at = ?
            WHERE id = ?`,
          [
            assignment.rosterEntryId,
            published ? "published" : "draft",
            published ? batchId : null,
            actor.user.id,
            now,
            existing.id,
          ],
        );
      } else {
        await tx.run(
          `INSERT INTO worship_assignments
            (id, service_id, duty_role_id, roster_entry_id, position, state,
             source, publish_batch_id, created_by_user_id, updated_by_user_id,
             created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, 'manual', ?, ?, ?, ?, ?)`,
          [
            newId("wasn"),
            assignment.serviceId,
            assignment.dutyRoleId,
            assignment.rosterEntryId,
            assignment.position,
            published ? "published" : "draft",
            published ? batchId : null,
            actor.user.id,
            actor.user.id,
            now,
            now,
          ],
        );
      }
    }
    await audit(tx, {
      actorUserId: actor.user.id,
      action: "canonical_sheet_imported",
      resourceType: "sheet_import",
      resourceId: null,
      after: {
        sheetRevision: plan.revision,
        serviceCount: plan.services.length,
        assignmentCount: plan.assignments.length,
        departmentCount: plan.departmentIds.length,
        departmentsCreated: plan.departmentsToCreate.map((department) => department.id),
        rolesCreated: plan.rolesToCreate.map((role) => role.roleId),
        removedServiceIds: plan.removedServiceIds,
      },
    });
    return {
      imported: true,
      observedRevision: plan.revision,
      serviceCount: plan.services.length,
      assignmentCount: plan.assignments.length,
      departmentsCreatedCount: plan.departmentsToCreate.length,
      rolesCreatedCount: plan.rolesToCreate.length,
      removedServiceCount: plan.removedServiceIds.length,
    };
  });
}

export async function createStandardWorshipServiceDrafts(
  actor: PartnerActor,
  input: Record<string, unknown>,
  db: PartnerSql = getPartnerDb(),
) {
  await requireAdmin(actor, db);
  const startDate = text(input.startDate, "Start date", 10, 10);
  const endDateExclusive = text(
    input.endDateExclusive,
    "End date",
    10,
    10,
  );
  const suppliedWindows = input.seasonalWindows !== undefined;
  if (suppliedWindows && !Array.isArray(input.seasonalWindows)) {
    throw new WorshipDataError(
      "invalid_request",
      "Seasonal windows must be a list.",
    );
  }
  const rawWindows = Array.isArray(input.seasonalWindows)
    ? input.seasonalWindows
    : null;
  let seasonalWindows = (rawWindows ?? []).map((value) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      throw new WorshipDataError(
        "invalid_request",
        "Seasonal windows are invalid.",
      );
    }
    const row = value as Record<string, unknown>;
    return {
      trumpetsDate: text(row.trumpetsDate, "Trumpets date", 10, 10),
      passoverDate: text(row.passoverDate, "Passover date", 10, 10),
    };
  });
  if (!suppliedWindows) {
    const storedWindows = await db.all<Row>(
      `SELECT trumpets_date, passover_date
         FROM worship_seasonal_windows
        ORDER BY trumpets_date, passover_date`,
    );
    seasonalWindows = storedWindows.map((row) => ({
      trumpetsDate: dateOnly(row.trumpets_date),
      passoverDate: dateOnly(row.passover_date),
    }));
  }
  let generatedDrafts;
  try {
    generatedDrafts = generateStandardWorshipServiceDrafts({
      range: { startDate, endDateExclusive },
      seasonalWindows,
    });
  } catch (error) {
    throw new WorshipDataError(
      "invalid_service_range",
      error instanceof Error ? error.message : "The service range is invalid.",
    );
  }
  if (
    input.specialServices !== undefined &&
    (!Array.isArray(input.specialServices) || input.specialServices.length > 20)
  ) {
    throw new WorshipDataError(
      "invalid_request",
      "Provide no more than 20 special-service drafts.",
    );
  }
  const specialDrafts = (Array.isArray(input.specialServices)
    ? input.specialServices
    : []
  ).map((value) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      throw new WorshipDataError(
        "invalid_request",
        "A special-service draft is invalid.",
      );
    }
    const row = value as Record<string, unknown>;
    const serviceDate = text(row.serviceDate, "Special-service date", 10, 10);
    const localStartTime = text(
      row.localStartTime,
      "Special-service time",
      5,
      5,
    );
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(serviceDate) ||
      !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(localStartTime)
    ) {
      throw new WorshipDataError(
        "invalid_request",
        "Special-service dates and times must use YYYY-MM-DD and 24-hour HH:MM.",
      );
    }
    return {
      serviceDate,
      slot: "special" as const,
      label: text(row.name, "Special-service name", 2, 120),
      localStartTime,
      timezone: "America/Los_Angeles" as const,
      timeProfile: "special" as const,
    };
  });
  const drafts = [
    ...generatedDrafts.map((draft) => ({
      serviceDate: draft.serviceDate,
      slot: draft.slot,
      label: draft.label,
      localStartTime: draft.localStartTime,
      timezone: draft.timezone,
      timeProfile: draft.timeProfile,
    })),
    ...specialDrafts,
  ];
  if (drafts.length > 160) {
    throw new WorshipDataError(
      "invalid_service_range",
      "Generate no more than 160 services at once.",
    );
  }
  return db.transaction(async (tx) => {
    const created: Array<Record<string, unknown>> = [];
    const skipped: Array<Record<string, unknown>> = [];
    if (suppliedWindows) {
      const now = new Date().toISOString();
      for (const window of seasonalWindows) {
        const existingWindow = await tx.get<Row>(
          `SELECT id FROM worship_seasonal_windows
            WHERE trumpets_date = ?::DATE
            FOR UPDATE`,
          [window.trumpetsDate],
        );
        if (existingWindow) {
          await tx.run(
            `UPDATE worship_seasonal_windows
                SET passover_date = ?::DATE, configured_by_user_id = ?,
                    updated_at = ?
              WHERE id = ?`,
            [
              window.passoverDate,
              actor.user.id,
              now,
              existingWindow.id,
            ],
          );
        } else {
          await tx.run(
            `INSERT INTO worship_seasonal_windows
              (id, trumpets_date, passover_date, configured_by_user_id,
               created_at, updated_at)
             VALUES (?, ?::DATE, ?::DATE, ?, ?, ?)`,
            [
              newId("wsea"),
              window.trumpetsDate,
              window.passoverDate,
              actor.user.id,
              now,
              now,
            ],
          );
        }
      }
    }
    for (const draft of drafts) {
      const existing = await tx.get<Row>(
        `SELECT id, state FROM worship_services
          WHERE service_date = ?::DATE AND service_slot = ?`,
        [draft.serviceDate, draft.slot],
      );
      if (existing) {
        skipped.push({
          serviceDate: draft.serviceDate,
          slot: draft.slot,
          reason: "already_exists",
        });
        continue;
      }
      const serviceId = newId("wsvc");
      const now = new Date().toISOString();
      await tx.run(
        `INSERT INTO worship_services
          (id, service_date, service_slot, name, local_start_time,
           duration_minutes, timezone, state, source, sheet_row_key,
           sheet_revision, version, created_by_user_id, created_at, updated_at)
         VALUES (?, ?::DATE, ?, ?, ?::TIME, 120, ?, 'draft', 'generated',
                 NULL, NULL, 1, ?, ?, ?)`,
        [
          serviceId,
          draft.serviceDate,
          draft.slot,
          draft.label,
          draft.localStartTime,
          draft.timezone,
          actor.user.id,
          now,
          now,
        ],
      );
      created.push({
        id: serviceId,
        serviceDate: draft.serviceDate,
        slot: draft.slot,
        name: draft.label,
        localStartTime: draft.localStartTime,
        timeProfile: draft.timeProfile,
        state: "draft",
      });
    }
    await audit(tx, {
      actorUserId: actor.user.id,
      action: "standard_service_drafts_created",
      resourceType: "service_batch",
      after: {
        range: { startDate, endDateExclusive },
        seasonalWindows,
        seasonalWindowsSaved: suppliedWindows,
        createdIds: created.map((service) => service.id),
        skippedCount: skipped.length,
      },
    });
    return { created, skipped };
  });
}

async function generatedServiceRows(
  db: PartnerSql,
  serviceIdValues: unknown,
): Promise<Row[]> {
  if (
    !Array.isArray(serviceIdValues) ||
    serviceIdValues.length < 1 ||
    serviceIdValues.length > 160
  ) {
    throw new WorshipDataError(
      "invalid_request",
      "Select between 1 and 160 generated service drafts.",
    );
  }
  const serviceIds = serviceIdValues.map((value) => id(value, "service"));
  if (new Set(serviceIds).size !== serviceIds.length) {
    throw new WorshipDataError(
      "invalid_request",
      "A generated service draft was selected more than once.",
    );
  }
  const rows = await db.all<Row>(
    `SELECT * FROM worship_services
      WHERE id = ANY(?::TEXT[])
        AND state = 'draft'
        AND source = 'generated'
        AND sheet_row_key IS NULL`,
    [serviceIds],
  );
  if (rows.length !== serviceIds.length) {
    throw new WorshipDataError(
      "generated_service_unavailable",
      "One or more generated service drafts are no longer ready for Sheet review.",
      409,
    );
  }
  const byId = new Map(rows.map((row) => [String(row.id), row]));
  return serviceIds.map((serviceId) => byId.get(serviceId)!);
}

function serviceRowsPreview(
  snapshot: CanonicalWorshipSheetSnapshot,
  rows: readonly Row[],
): StandardServiceRowsPreview {
  return previewStandardWorshipServiceRows({
    snapshot,
    drafts: rows.map((row) => ({
      serviceId: String(row.id),
      serviceDate: dateOnly(row.service_date),
      serviceSlot: String(row.service_slot) as
        | "tuesday"
        | "saturday_morning"
        | "saturday_afternoon"
        | "saturday_evening"
        | "special",
      serviceName: String(row.name),
      localStartTime: String(row.local_start_time).slice(0, 5),
      timezone: "America/Los_Angeles" as const,
      serviceState: "draft" as const,
      revision: Number(row.version),
    })),
  });
}

export async function previewGeneratedWorshipServiceSheetRows(
  actor: PartnerActor,
  input: Record<string, unknown>,
  options: {
    db?: PartnerSql;
    gateway?: WorshipGoogleSheetsGateway;
  } = {},
) {
  const db = options.db ?? getPartnerDb();
  await requireAdmin(actor, db);
  const rows = await generatedServiceRows(db, input.serviceIds);
  const gateway = options.gateway ?? defaultGateway();
  const snapshot = await readCanonicalWorshipSheet({
    gateway,
    scheduleSheetTitle: scheduleSheetTitle(),
  });
  const preview = serviceRowsPreview(snapshot, rows);
  return {
    expectedRevision: preview.expectedRevision,
    rows: preview.rows.map((row) => ({
      serviceId: row.serviceId,
      serviceDate: row.serviceDate,
      serviceSlot: row.serviceSlot,
      serviceName: row.serviceName,
      localStartTime: row.localStartTime,
      version: Number(row.revision),
      sheetRow: row.rowNumber,
    })),
  };
}

export async function writeGeneratedWorshipServiceSheetRows(
  actor: PartnerActor,
  input: Record<string, unknown>,
  options: {
    db?: PartnerSql;
    gateway?: WorshipGoogleSheetsGateway;
  } = {},
) {
  const db = options.db ?? getPartnerDb();
  await requireAdmin(actor, db);
  const expectedRevision = text(
    input.expectedRevision,
    "Expected Sheet revision",
    1,
    10_000,
  );
  const rows = await generatedServiceRows(db, input.serviceIds);
  if (!Array.isArray(input.reviewedVersions)) {
    throw new WorshipDataError(
      "invalid_request",
      "Reviewed service versions are required.",
    );
  }
  const reviewed = new Map(
    input.reviewedVersions.map((value) => {
      if (!value || typeof value !== "object" || Array.isArray(value)) {
        throw new WorshipDataError(
          "invalid_request",
          "A reviewed service version is invalid.",
        );
      }
      const entry = value as Record<string, unknown>;
      return [
        id(entry.serviceId, "reviewed service"),
        integer(entry.version, "Reviewed version", 1, 1_000_000),
      ] as const;
    }),
  );
  if (
    reviewed.size !== rows.length ||
    rows.some((row) => reviewed.get(String(row.id)) !== Number(row.version))
  ) {
    throw new WorshipDataError(
      "service_version_conflict",
      "A generated service changed after review. Refresh before writing it to the Sheet.",
      409,
    );
  }
  const gateway = options.gateway ?? defaultGateway();
  const snapshot = await readCanonicalWorshipSheet({
    gateway,
    scheduleSheetTitle: scheduleSheetTitle(),
  });
  if (snapshot.revision !== expectedRevision) {
    throw new WorshipDataError(
      "sheet_revision_conflict",
      "The Sheet changed after review. Refresh before writing these services.",
      409,
    );
  }
  const preview = serviceRowsPreview(snapshot, rows);
  let written;
  try {
    written = await writeStandardWorshipServiceRows({ gateway, preview });
  } catch (error) {
    if (error instanceof WorshipSheetSyncError) {
      throw new WorshipDataError(error.code, error.message, 409);
    }
    throw error;
  }
  const rowByServiceId = new Map(
    preview.rows.map((row) => [row.serviceId, row.rowNumber]),
  );
  try {
    await db.transaction(async (tx) => {
      for (const row of rows) {
        const changed = await tx.run(
          `UPDATE worship_services
              SET sheet_row_key = ?, sheet_revision = ?, updated_at = CURRENT_TIMESTAMP
            WHERE id = ? AND version = ? AND sheet_row_key IS NULL`,
          [
            String(row.id),
            written.observedRevision,
            row.id,
            row.version,
          ],
        );
        if (changed.changes !== 1) {
          throw new Error("generated_service_version_changed");
        }
      }
      await audit(tx, {
        actorUserId: actor.user.id,
        action: "generated_service_rows_written",
        resourceType: "service_batch",
        after: {
          serviceIds: rows.map((row) => row.id),
          sheetRows: rows.map((row) => ({
            serviceId: row.id,
            row: rowByServiceId.get(String(row.id)),
          })),
          previousRevision: written.previousRevision,
          observedRevision: written.observedRevision,
        },
      });
    });
  } catch {
    throw new WorshipDataError(
      "service_sheet_recovery_needed",
      "The services were verified in the Sheet but the app needs administrator reconciliation.",
      503,
    );
  }
  return {
    written: true,
    serviceIds: rows.map((row) => String(row.id)),
    observedRevision: written.observedRevision,
  };
}
