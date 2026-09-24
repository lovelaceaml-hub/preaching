import { newId } from "@/lib/partner/crypto";
import { getPartnerDb, type PartnerSql } from "@/lib/partner/db";
import type { PartnerActor } from "@/lib/partner/types";
import { decryptWorshipPayload, encryptWorshipPayload } from "../crypto";
import { headerRevision, WorshipGoogleSheetsGateway, type SheetValueRange } from "../google-sheets";
import { getWorshipTimelineRange, lasVegasDate } from "../service-calendar";
import { readCanonicalWorshipSheet } from "../sheet-sync";
import {
  WorshipDataError,
  type WorshipAssignmentDefault,
  type WorshipAutoAssignStrategy,
} from "../types";
import {
  type Row,
  lockDepartmentScheduling,
  text,
  optionalText,
  id,
  integer,
  truthy,
  dateOnly,
  iso,
  slugify,
  audit,
  requireAdmin,
  requireCoordinator,
  activeDepartment,
  mapRoster,
  insertWorshipDepartmentRow,
  defaultGateway,
  insertWorshipDutyRoleRow,
  scheduleSheetTitle,
} from "./shared";

const AUTO_STRATEGIES = new Set<WorshipAutoAssignStrategy>([
  "balanced",
  "fixed",
  "cast_lots",
]);

export async function getWorshipDepartmentSettings(
  actor: PartnerActor,
  departmentId: string,
  db: PartnerSql = getPartnerDb(),
) {
  await requireCoordinator(actor, departmentId, db);
  const department = await activeDepartment(db, departmentId);
  const rules = await db.get<Row>(
    `SELECT * FROM worship_department_rules
      WHERE department_id = ? AND state = 'approved' AND superseded_at IS NULL`,
    [departmentId],
  );
  let instructions = "";
  if (
    rules?.encrypted_source_text &&
    rules.encryption_iv &&
    rules.encryption_auth_tag &&
    rules.encryption_key_version
  ) {
    const payload = decryptWorshipPayload(
      {
        ciphertext: Buffer.from(rules.encrypted_source_text as Uint8Array),
        iv: Buffer.from(rules.encryption_iv as Uint8Array),
        authTag: Buffer.from(rules.encryption_auth_tag as Uint8Array),
        keyVersion: Number(rules.encryption_key_version),
      },
      `department-rules:${String(rules.id)}`,
    );
    instructions = payload.details ?? "";
  }
  return {
    departmentId,
    defaultAssignmentMode: String(department.default_assignment_mode),
    autoAssignStrategy: String(department.auto_assign_strategy),
    instructions,
  };
}

export async function getWorshipDepartmentWorkspace(
  actor: PartnerActor,
  departmentId: string,
  options: {
    fromDate?: string;
    throughDate?: string;
    db?: PartnerSql;
  } = {},
) {
  const db = options.db ?? getPartnerDb();
  await requireCoordinator(actor, departmentId, db);
  const department = await activeDepartment(db, departmentId);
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
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(fromDate) ||
    !/^\d{4}-\d{2}-\d{2}$/.test(throughDate) ||
    Number.isNaN(Date.parse(`${fromDate}T00:00:00Z`)) ||
    Number.isNaN(Date.parse(`${throughDate}T00:00:00Z`)) ||
    fromDate > throughDate ||
    Date.parse(`${throughDate}T00:00:00Z`) -
      Date.parse(`${fromDate}T00:00:00Z`) >
      550 * 24 * 60 * 60_000
  ) {
    throw new WorshipDataError(
      "invalid_date_range",
      "Workspace dates must use YYYY-MM-DD.",
    );
  }
  // Read one at a time — see the concurrency note in src/lib/db/connection.ts.
  const roles = await db.all<Row>(
      `SELECT * FROM worship_duty_roles
        WHERE department_id = ? AND archived_at IS NULL
        ORDER BY sort_order, name, id`,
      [departmentId],
    );
    const roster = await db.all<Row>(
      `SELECT * FROM worship_roster_entries
        WHERE department_id = ? AND archived_at IS NULL
        ORDER BY fixed_order NULLS LAST, display_name, id`,
      [departmentId],
    );
    const services = await db.all<Row>(
      `SELECT * FROM worship_services
        WHERE service_date >= ?::DATE AND service_date <= ?::DATE
          AND state <> 'cancelled'
        ORDER BY service_date, local_start_time, id`,
      [fromDate, throughDate],
    );
    const assignments = await db.all<Row>(
      `SELECT assignment.*
         FROM worship_assignments assignment
         JOIN worship_duty_roles role ON role.id = assignment.duty_role_id
         JOIN worship_services service ON service.id = assignment.service_id
        WHERE role.department_id = ?
          AND service.service_date >= ?::DATE
          AND service.service_date <= ?::DATE
          AND assignment.state <> 'cancelled'
          AND NOT (
            assignment.state = 'change_requested'
            AND assignment.replaced_by_assignment_id IS NOT NULL
          )
        ORDER BY service.service_date, service.local_start_time,
                 role.sort_order, assignment.position`,
      [departmentId, fromDate, throughDate],
    );
    const publishBatches = await db.all<Row>(
      `SELECT id, state, expected_sheet_revision, observed_sheet_revision,
              requested_at, verified_at, error_code
         FROM worship_publish_batches
        WHERE department_id = ?
        ORDER BY requested_at DESC
        LIMIT 20`,
      [departmentId],
    );
    const confirmations = await db.get<Row>(
      `SELECT department.roster_revision,
              confirmation.roster_revision AS confirmed_revision,
              confirmation.confirmed_at
         FROM worship_departments department
         LEFT JOIN worship_roster_confirmations confirmation
           ON confirmation.department_id = department.id
          AND confirmation.coordinator_user_id = ?
        WHERE department.id = ?`,
      [actor.user.id, departmentId],
  );
  return {
    department: {
      id: String(department.id),
      name: String(department.name),
      defaultAssignmentMode: String(department.default_assignment_mode),
      autoAssignStrategy: String(department.auto_assign_strategy),
      rosterRevision: Number(department.roster_revision),
    },
    rosterConfirmation: {
      currentRevision: Number(confirmations?.roster_revision ?? 0),
      confirmedRevision:
        confirmations?.confirmed_revision === null ||
        confirmations?.confirmed_revision === undefined
          ? null
          : Number(confirmations.confirmed_revision),
      confirmedAt: confirmations?.confirmed_at
        ? iso(confirmations.confirmed_at)
        : null,
      isCurrent:
        Number(confirmations?.roster_revision ?? 0) ===
        Number(confirmations?.confirmed_revision ?? -1),
    },
    roles: roles.map((role) => ({
      id: String(role.id),
      name: String(role.name),
      isPresider: Boolean(role.is_presider),
      sheetColumnKey: String(role.sheet_column_key),
      positionsPerService: Number(role.positions_per_service),
      sortOrder: Number(role.sort_order),
    })),
    roster: roster.map(mapRoster),
    services: services.map((service) => ({
      id: String(service.id),
      serviceDate: dateOnly(service.service_date),
      slot: String(service.service_slot),
      name: String(service.name),
      localStartTime: String(service.local_start_time).slice(0, 8),
      state: String(service.state),
      sheetRowKey: service.sheet_row_key
        ? String(service.sheet_row_key)
        : null,
      sheetRevision: service.sheet_revision
        ? String(service.sheet_revision)
        : null,
      version: Number(service.version),
    })),
    assignments: assignments.map((assignment) => ({
      id: String(assignment.id),
      serviceId: String(assignment.service_id),
      dutyRoleId: String(assignment.duty_role_id),
      rosterEntryId: String(assignment.roster_entry_id),
      position: Number(assignment.position),
      state: String(assignment.state),
      source: String(assignment.source),
      acknowledgedAt: assignment.acknowledged_at
        ? iso(assignment.acknowledged_at)
        : null,
    })),
    publishBatches: publishBatches.map((batch) => ({
      id: String(batch.id),
      state: String(batch.state),
      expectedRevision: String(batch.expected_sheet_revision),
      observedRevision: batch.observed_sheet_revision
        ? String(batch.observed_sheet_revision)
        : null,
      requestedAt: iso(batch.requested_at),
      verifiedAt: batch.verified_at ? iso(batch.verified_at) : null,
      errorCode: batch.error_code ? String(batch.error_code) : null,
    })),
  };
}

export async function saveWorshipDepartmentSettings(
  actor: PartnerActor,
  input: Record<string, unknown>,
  db: PartnerSql = getPartnerDb(),
) {
  const departmentId = id(input.departmentId, "department");
  await requireCoordinator(actor, departmentId, db);
  const defaultAssignmentMode = input.defaultAssignmentMode as
    | WorshipAssignmentDefault
    | undefined;
  if (!["manual", "auto"].includes(defaultAssignmentMode ?? "")) {
    throw new WorshipDataError(
      "invalid_request",
      "Default assignment mode must be manual or auto.",
    );
  }
  const autoAssignStrategy = input.autoAssignStrategy as
    | WorshipAutoAssignStrategy
    | undefined;
  if (!autoAssignStrategy || !AUTO_STRATEGIES.has(autoAssignStrategy)) {
    throw new WorshipDataError(
      "invalid_request",
      "Choose a supported automatic assignment strategy.",
    );
  }
  const instructions = optionalText(input.instructions, "Instructions", 8_000) ?? "";
  return db.transaction(async (tx) => {
    const before = await activeDepartment(tx, departmentId, true);
    const now = new Date().toISOString();
    const ruleId = newId("wrul");
    const encrypted = encryptWorshipPayload(
      { details: instructions },
      `department-rules:${ruleId}`,
    );
    await tx.run(
      `UPDATE worship_departments
          SET default_assignment_mode = ?, auto_assign_strategy = ?, updated_at = ?
        WHERE id = ?`,
      [defaultAssignmentMode, autoAssignStrategy, now, departmentId],
    );
    await tx.run(
      `UPDATE worship_department_rules
          SET state = 'superseded', superseded_at = ?
        WHERE department_id = ? AND state = 'approved' AND superseded_at IS NULL`,
      [now, departmentId],
    );
    await tx.run(
      `INSERT INTO worship_department_rules
        (id, department_id, state, structured_rules, encrypted_source_text,
         encryption_iv, encryption_auth_tag, encryption_key_version,
         ai_generated, created_by_user_id, approved_by_user_id, created_at,
         approved_at)
       VALUES (?, ?, 'approved', ?::JSONB, ?, ?, ?, ?, FALSE, ?, ?, ?, ?)`,
      [
        ruleId,
        departmentId,
        JSON.stringify({ defaultAssignmentMode, autoAssignStrategy }),
        encrypted.ciphertext,
        encrypted.iv,
        encrypted.authTag,
        encrypted.keyVersion,
        actor.user.id,
        actor.user.id,
        now,
        now,
      ],
    );
    await audit(tx, {
      actorUserId: actor.user.id,
      departmentId,
      action: "department_settings_updated",
      resourceType: "department",
      resourceId: departmentId,
      before: {
        defaultAssignmentMode: before.default_assignment_mode,
        autoAssignStrategy: before.auto_assign_strategy,
      },
      after: {
        defaultAssignmentMode,
        autoAssignStrategy,
        instructionsChanged: true,
      },
    });
    return {
      departmentId,
      defaultAssignmentMode,
      autoAssignStrategy,
      instructions,
    };
  });
}

function googleResourceUrl(value: unknown): string {
  const url = text(value, "Google resource link", 10, 1_000);
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new WorshipDataError(
      "invalid_resource_link",
      "Enter a valid Google Docs, Sheets, or Drive link.",
    );
  }
  if (
    parsed.protocol !== "https:" ||
    !["docs.google.com", "drive.google.com"].includes(parsed.hostname)
  ) {
    throw new WorshipDataError(
      "invalid_resource_link",
      "Only Google Docs, Sheets, and Drive links are allowed.",
    );
  }
  return parsed.toString();
}

export async function listWorshipResourceLinks(
  actor: PartnerActor,
  departmentId: string,
  db: PartnerSql = getPartnerDb(),
) {
  id(departmentId, "department");
  await requireCoordinator(actor, departmentId, db);
  const rows = await db.all<Row>(
    `SELECT id, resource_type, label, url, created_at
       FROM worship_resource_links
      WHERE department_id = ? AND archived_at IS NULL
      ORDER BY label, id`,
    [departmentId],
  );
  return rows.map((row) => ({
    id: String(row.id),
    resourceType: String(row.resource_type),
    label: String(row.label),
    url: String(row.url),
    createdAt: iso(row.created_at),
  }));
}

export async function createWorshipResourceLink(
  actor: PartnerActor,
  departmentId: string,
  input: Record<string, unknown>,
  db: PartnerSql = getPartnerDb(),
) {
  id(departmentId, "department");
  await requireCoordinator(actor, departmentId, db);
  const label = text(input.label, "Link label", 2, 100);
  const url = googleResourceUrl(input.url);
  const resourceType =
    input.resourceType === "google_doc" || input.resourceType === "google_sheet"
      ? input.resourceType
      : url.includes("/spreadsheets/")
        ? "google_sheet"
        : "google_doc";
  const resourceId = newId("wres");
  const now = new Date().toISOString();
  await db.transaction(async (tx) => {
    await tx.run(
      `INSERT INTO worship_resource_links
        (id, department_id, resource_type, label, url,
         created_by_user_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [resourceId, departmentId, resourceType, label, url, actor.user.id, now],
    );
    await audit(tx, {
      actorUserId: actor.user.id,
      departmentId,
      action: "resource_link_created",
      resourceType: "resource_link",
      resourceId,
      after: { label, resourceType },
    });
  });
  return { id: resourceId, departmentId, resourceType, label, url };
}

export async function archiveWorshipResourceLink(
  actor: PartnerActor,
  resourceId: string,
  db: PartnerSql = getPartnerDb(),
) {
  id(resourceId, "resource link");
  return db.transaction(async (tx) => {
    const row = await tx.get<Row>(
      `SELECT * FROM worship_resource_links
        WHERE id = ? AND archived_at IS NULL FOR UPDATE`,
      [resourceId],
    );
    if (!row) {
      throw new WorshipDataError(
        "resource_link_not_found",
        "The department link was not found.",
        404,
      );
    }
    const departmentId = String(row.department_id);
    await requireCoordinator(actor, departmentId, tx);
    const now = new Date().toISOString();
    await tx.run(
      `UPDATE worship_resource_links
          SET archived_at = ?, archived_by_user_id = ?
        WHERE id = ?`,
      [now, actor.user.id, resourceId],
    );
    await audit(tx, {
      actorUserId: actor.user.id,
      departmentId,
      action: "resource_link_archived",
      resourceType: "resource_link",
      resourceId,
      before: { label: row.label },
    });
    return { id: resourceId, archivedAt: now };
  });
}

export async function listWorshipCompatibleRolePairs(
  actor: PartnerActor,
  departmentId: string,
  db: PartnerSql = getPartnerDb(),
) {
  id(departmentId, "department");
  await requireCoordinator(actor, departmentId, db);
  return (
    await db.all<Row>(
      `SELECT pair.first_role_id, pair.second_role_id
         FROM worship_compatible_role_pairs pair
         JOIN worship_duty_roles first_role ON first_role.id = pair.first_role_id
         JOIN worship_duty_roles second_role ON second_role.id = pair.second_role_id
        WHERE first_role.department_id = ? AND second_role.department_id = ?
        ORDER BY pair.first_role_id, pair.second_role_id`,
      [departmentId, departmentId],
    )
  ).map((row) => ({
    firstRoleId: String(row.first_role_id),
    secondRoleId: String(row.second_role_id),
  }));
}

export async function replaceWorshipCompatibleRolePairs(
  actor: PartnerActor,
  departmentId: string,
  input: Record<string, unknown>,
  db: PartnerSql = getPartnerDb(),
) {
  id(departmentId, "department");
  await requireCoordinator(actor, departmentId, db);
  if (!Array.isArray(input.pairs) || input.pairs.length > 100) {
    throw new WorshipDataError(
      "invalid_request",
      "Provide no more than 100 compatible role pairs.",
    );
  }
  const pairs = input.pairs.map((value) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      throw new WorshipDataError("invalid_request", "Role pair is invalid.");
    }
    const pair = value as Record<string, unknown>;
    const first = id(pair.firstRoleId, "first duty role");
    const second = id(pair.secondRoleId, "second duty role");
    if (first === second) {
      throw new WorshipDataError(
        "invalid_request",
        "A duty role cannot be paired with itself.",
      );
    }
    return first < second
      ? { firstRoleId: first, secondRoleId: second }
      : { firstRoleId: second, secondRoleId: first };
  });
  const uniquePairs = [
    ...new Map(
      pairs.map((pair) => [
        `${pair.firstRoleId}:${pair.secondRoleId}`,
        pair,
      ]),
    ).values(),
  ];
  const roleIds = [
    ...new Set(
      uniquePairs.flatMap((pair) => [
        pair.firstRoleId,
        pair.secondRoleId,
      ]),
    ),
  ];
  const roles = roleIds.length
    ? await db.all<Row>(
        `SELECT id FROM worship_duty_roles
          WHERE id = ANY(?::TEXT[]) AND department_id = ?
            AND archived_at IS NULL`,
        [roleIds, departmentId],
      )
    : [];
  if (roles.length !== roleIds.length) {
    throw new WorshipDataError(
      "invalid_request",
      "Every compatible role must be active in this department.",
    );
  }
  const now = new Date().toISOString();
  await db.transaction(async (tx) => {
    await lockDepartmentScheduling(tx, departmentId);
    await tx.run(
      `DELETE FROM worship_compatible_role_pairs pair
        USING worship_duty_roles role
        WHERE role.id = pair.first_role_id AND role.department_id = ?`,
      [departmentId],
    );
    for (const pair of uniquePairs) {
      await tx.run(
        `INSERT INTO worship_compatible_role_pairs
          (first_role_id, second_role_id, configured_by_user_id, created_at)
         VALUES (?, ?, ?, ?)`,
        [pair.firstRoleId, pair.secondRoleId, actor.user.id, now],
      );
    }
    await audit(tx, {
      actorUserId: actor.user.id,
      departmentId,
      action: "compatible_role_pairs_replaced",
      resourceType: "department",
      resourceId: departmentId,
      after: { pairCount: uniquePairs.length },
    });
  });
  return { departmentId, pairs: uniquePairs };
}

export async function createWorshipDepartment(
  actor: PartnerActor,
  input: Record<string, unknown>,
  db: PartnerSql = getPartnerDb(),
) {
  await requireAdmin(actor, db);
  const name = text(input.name, "Department name", 2, 80);
  const slug =
    input.slug === undefined ? slugify(name) : slugify(text(input.slug, "Slug", 2, 80));
  const sortOrder =
    input.sortOrder === undefined
      ? 0
      : integer(input.sortOrder, "Sort order", -10_000, 10_000);
  const departmentId = newId("wdep");
  return db.transaction((tx) =>
    insertWorshipDepartmentRow(tx, actor, { id: departmentId, name, slug, sortOrder }),
  );
}

export async function updateWorshipDepartment(
  actor: PartnerActor,
  departmentId: string,
  input: Record<string, unknown>,
  db: PartnerSql = getPartnerDb(),
) {
  id(departmentId, "department");
  await requireAdmin(actor, db);
  const existing = await activeDepartment(db, departmentId);
  const name =
    input.name === undefined
      ? String(existing.name)
      : text(input.name, "Department name", 2, 80);
  const slug =
    input.slug === undefined
      ? String(existing.slug)
      : slugify(text(input.slug, "Slug", 2, 80));
  const sortOrder =
    input.sortOrder === undefined
      ? Number(existing.sort_order)
      : integer(input.sortOrder, "Sort order", -10_000, 10_000);
  const now = new Date().toISOString();
  await db.transaction(async (tx) => {
    await tx.run(
      `UPDATE worship_departments
          SET name = ?, slug = ?, sort_order = ?, updated_at = ?
        WHERE id = ?`,
      [name, slug, sortOrder, now, departmentId],
    );
    await audit(tx, {
      actorUserId: actor.user.id,
      departmentId,
      action: "department_updated",
      resourceType: "department",
      resourceId: departmentId,
      before: {
        name: existing.name,
        slug: existing.slug,
        sortOrder: existing.sort_order,
      },
      after: { name, slug, sortOrder },
    });
  });
  return { id: departmentId, name, slug, sortOrder, updatedAt: now };
}

export async function archiveWorshipDepartment(
  actor: PartnerActor,
  departmentId: string,
  db: PartnerSql = getPartnerDb(),
) {
  id(departmentId, "department");
  await requireAdmin(actor, db);
  const existing = await activeDepartment(db, departmentId);
  const now = new Date().toISOString();
  await db.transaction(async (tx) => {
    await tx.run(
      `UPDATE worship_departments
          SET archived_at = ?, archived_by_user_id = ?, updated_at = ?
        WHERE id = ?`,
      [now, actor.user.id, now, departmentId],
    );
    await tx.run(
      `UPDATE worship_department_memberships
          SET ended_at = ?, ended_by_user_id = ?,
              ending_reason = 'Department archived'
        WHERE department_id = ? AND ended_at IS NULL`,
      [now, actor.user.id, departmentId],
    );
    await audit(tx, {
      actorUserId: actor.user.id,
      departmentId,
      action: "department_archived",
      resourceType: "department",
      resourceId: departmentId,
      before: { archivedAt: null, name: existing.name },
      after: { archivedAt: now },
    });
  });
  return { id: departmentId, archivedAt: now };
}

export async function deleteUnusedWorshipDepartment(
  actor: PartnerActor,
  departmentId: string,
  db: PartnerSql = getPartnerDb(),
) {
  id(departmentId, "department");
  await requireAdmin(actor, db);
  return db.transaction(async (tx) => {
    const existing = await tx.get<Row>(
      "SELECT * FROM worship_departments WHERE id = ? FOR UPDATE",
      [departmentId],
    );
    if (!existing) {
      throw new WorshipDataError(
        "department_not_found",
        "The worship department was not found.",
        404,
      );
    }
    const usage = await tx.get<Row>(
      `SELECT
        (SELECT count(*) FROM worship_duty_roles WHERE department_id = ?) +
        (SELECT count(*) FROM worship_roster_entries WHERE department_id = ?) +
        (SELECT count(*) FROM worship_department_memberships WHERE department_id = ?) +
        (SELECT count(*) FROM worship_publish_batches WHERE department_id = ?) AS count`,
      [departmentId, departmentId, departmentId, departmentId],
    );
    if (Number(usage?.count ?? 0) > 0) {
      throw new WorshipDataError(
        "department_used",
        "This department has history and must be archived instead.",
        409,
      );
    }
    await audit(tx, {
      actorUserId: actor.user.id,
      departmentId: null,
      action: "unused_department_deleted",
      resourceType: "department",
      resourceId: departmentId,
      before: { name: existing.name, slug: existing.slug },
    });
    await tx.run("DELETE FROM worship_departments WHERE id = ?", [departmentId]);
    return { id: departmentId, deleted: true };
  });
}

export async function previewWorshipDutyRoleColumn(
  actor: PartnerActor,
  departmentId: string,
  options: {
    db?: PartnerSql;
    gateway?: WorshipGoogleSheetsGateway;
  } = {},
) {
  const db = options.db ?? getPartnerDb();
  await requireAdmin(actor, db);
  await activeDepartment(db, departmentId);
  const gateway = options.gateway ?? defaultGateway();
  const [header] = await gateway.readRanges([`${sheetTitle()}!1:1`]);
  const headers = header?.values?.[0] ?? [];
  return {
    departmentId,
    expectedHeaderRevision: headerRevision(headers),
    nextColumnNumber: headers.length + 1,
    currentHeaders: headers.map(String),
  };
}

export async function createWorshipDutyRole(
  actor: PartnerActor,
  input: Record<string, unknown>,
  options: {
    db?: PartnerSql;
    gateway?: WorshipGoogleSheetsGateway;
  } = {},
) {
  const db = options.db ?? getPartnerDb();
  await requireAdmin(actor, db);
  const departmentId = id(input.departmentId, "department");
  await activeDepartment(db, departmentId);
  const name = text(input.name, "Role name", 2, 80);
  const expectedHeaderRevision = text(
    input.expectedHeaderRevision,
    "Sheet revision",
    1,
    10_000,
  );
  const positionsPerService =
    input.positionsPerService === undefined
      ? 1
      : integer(input.positionsPerService, "Positions per service", 1, 20);
  const isPresider = truthy(input.isPresider);
  const sortOrder =
    input.sortOrder === undefined
      ? 0
      : integer(input.sortOrder, "Sort order", -10_000, 10_000);
  const roleId = newId("wrol");
  const gateway = options.gateway ?? defaultGateway();
  let column: string;
  try {
    ({ column } = await gateway.createRoleColumn({
      roleId,
      departmentId,
      label: name,
      expectedHeaderRevision,
    }));
  } catch (error) {
    throw new WorshipDataError(
      "sheet_role_create_failed",
      error instanceof Error
        ? error.message
        : "The role column could not be created.",
      409,
    );
  }
  const sheetColumnKey = roleId;
  let record: Awaited<ReturnType<typeof insertWorshipDutyRoleRow>>;
  try {
    record = await db.transaction((tx) =>
      insertWorshipDutyRoleRow(tx, actor, {
        id: roleId,
        departmentId,
        name,
        sheetColumnKey,
        sheetHeader: name,
        positionsPerService,
        isPresider,
        sortOrder,
      }),
    );
  } catch {
    throw new WorshipDataError(
      "role_metadata_save_failed",
      "The Sheet column was created, but its app record needs administrator recovery.",
      503,
    );
  }
  return { ...record, sheetColumnLabel: column };
}

export async function updateWorshipDutyRole(
  actor: PartnerActor,
  roleId: string,
  input: Record<string, unknown>,
  options: {
    db?: PartnerSql;
    gateway?: WorshipGoogleSheetsGateway;
  } = {},
) {
  const db = options.db ?? getPartnerDb();
  id(roleId, "duty role");
  await requireAdmin(actor, db);
  const existing = await db.get<Row>(
    "SELECT * FROM worship_duty_roles WHERE id = ? AND archived_at IS NULL",
    [roleId],
  );
  if (!existing) {
    throw new WorshipDataError(
      "duty_role_not_found",
      "The duty role was not found.",
      404,
    );
  }
  const name =
    input.name === undefined
      ? String(existing.name)
      : text(input.name, "Role name", 2, 80);
  const positionsPerService =
    input.positionsPerService === undefined
      ? Number(existing.positions_per_service)
      : integer(input.positionsPerService, "Positions per service", 1, 20);
  const isPresider =
    input.isPresider === undefined
      ? truthy(existing.is_presider)
      : truthy(input.isPresider);
  const sortOrder =
    input.sortOrder === undefined
      ? Number(existing.sort_order)
      : integer(input.sortOrder, "Sort order", -10_000, 10_000);
  const now = new Date().toISOString();
  const renamed = name !== String(existing.name);
  let rollbackRanges: SheetValueRange[] = [];
  if (renamed) {
    const expectedHeaderRevision = text(
      input.expectedHeaderRevision,
      "Expected Sheet revision",
      1,
      10_000,
    );
    const gateway = options.gateway ?? defaultGateway();
    const snapshot = await readCanonicalWorshipSheet({
      gateway,
      scheduleSheetTitle: scheduleSheetTitle(),
    });
    if (snapshot.headerRevision !== expectedHeaderRevision) {
      throw new WorshipDataError(
        "sheet_revision_conflict",
        "The Sheet columns changed. Refresh before renaming this role.",
        409,
      );
    }
    const roleMapping = snapshot.roles.find((role) => role.roleId === roleId);
    if (!roleMapping) {
      throw new WorshipDataError(
        "sheet_role_mapping_missing",
        "The role metadata is missing from the Sheet.",
        409,
      );
    }
    const column = roleMapping.columnLabel;
    const metadataRow = roleMapping.metadataRowNumber;
    const metadataValues = snapshot.metadataRows[metadataRow - 1] ?? [];
    rollbackRanges = [
      {
        range: `${sheetTitle()}!${column}1`,
        values: [[String(existing.sheet_header)]],
      },
      {
        range: `'_LVZION_META'!D${metadataRow}:F${metadataRow}`,
        values: [[
          String(metadataValues[3] ?? existing.sheet_header),
          String(metadataValues[4] ?? "active"),
          String(metadataValues[5] ?? ""),
        ]],
      },
    ];
    await gateway.writeRanges([
      { range: `${sheetTitle()}!${column}1`, values: [[name]] },
      {
        range: `'_LVZION_META'!D${metadataRow}:F${metadataRow}`,
        values: [[name, "active", now]],
      },
    ]);
    const [verifiedHeader, verifiedMetadata] = await gateway.readRanges([
      `${sheetTitle()}!${column}1`,
      `'_LVZION_META'!D${metadataRow}:F${metadataRow}`,
    ]);
    if (
      String(verifiedHeader?.values?.[0]?.[0] ?? "") !== name ||
      String(verifiedMetadata?.values?.[0]?.[0] ?? "") !== name
    ) {
      try {
        await gateway.writeRanges(rollbackRanges);
      } catch {
        // A verified database rename never occurs when Sheet verification fails.
      }
      throw new WorshipDataError(
        "sheet_role_rename_failed",
        "The Sheet could not verify the new role name.",
        503,
      );
    }
  }
  try {
    await db.transaction(async (tx) => {
      await tx.run(
        `UPDATE worship_duty_roles
            SET name = ?, sheet_header = ?, positions_per_service = ?,
                is_presider = ?, sort_order = ?, updated_at = ?
          WHERE id = ?`,
        [name, name, positionsPerService, isPresider, sortOrder, now, roleId],
      );
      await audit(tx, {
        actorUserId: actor.user.id,
        departmentId: String(existing.department_id),
        action: "duty_role_updated",
        resourceType: "duty_role",
        resourceId: roleId,
        before: {
          name: existing.name,
          positionsPerService: existing.positions_per_service,
          isPresider: truthy(existing.is_presider),
          sortOrder: existing.sort_order,
        },
        after: { name, positionsPerService, isPresider, sortOrder },
      });
    });
  } catch (error) {
    if (rollbackRanges.length) {
      try {
        await (options.gateway ?? defaultGateway()).writeRanges(rollbackRanges);
      } catch {
        throw new WorshipDataError(
          "role_rename_recovery_needed",
          "The role name changed in the Sheet but not the app. An administrator must reconcile it.",
          503,
        );
      }
    }
    throw error;
  }
  return {
    id: roleId,
    name,
    positionsPerService,
    isPresider,
    sortOrder,
    updatedAt: now,
  };
}

export async function archiveWorshipDutyRole(
  actor: PartnerActor,
  roleId: string,
  input: Record<string, unknown> = {},
  options: {
    db?: PartnerSql;
    gateway?: WorshipGoogleSheetsGateway;
  } = {},
) {
  const db = options.db ?? getPartnerDb();
  id(roleId, "duty role");
  await requireAdmin(actor, db);
  const existing = await db.get<Row>(
    "SELECT * FROM worship_duty_roles WHERE id = ?",
    [roleId],
  );
  if (!existing) {
    throw new WorshipDataError(
      "duty_role_not_found",
      "The duty role was not found.",
      404,
    );
  }
  if (existing.archived_at) {
    return { id: roleId, archivedAt: iso(existing.archived_at) };
  }
  const now = new Date().toISOString();
  const expectedRevision = text(
    input.expectedSheetRevision,
    "Expected Sheet revision",
    1,
    10_000,
  );
  const gateway = options.gateway ?? defaultGateway();
  const snapshot = await readCanonicalWorshipSheet({
    gateway,
    scheduleSheetTitle: scheduleSheetTitle(),
  });
  if (snapshot.revision !== expectedRevision) {
    throw new WorshipDataError(
      "sheet_revision_conflict",
      "The Sheet changed. Refresh before archiving this role.",
      409,
    );
  }
  const mapping = snapshot.roles.find((role) => role.roleId === roleId);
  if (!mapping) {
    throw new WorshipDataError(
      "sheet_role_mapping_missing",
      "The role metadata is missing from the Sheet.",
      409,
    );
  }
  const metadataRange =
    `'_LVZION_META'!D${mapping.metadataRowNumber}:F${mapping.metadataRowNumber}`;
  const previousMetadata =
    snapshot.metadataRows[mapping.metadataRowNumber - 1] ?? [];
  const rollback: SheetValueRange = {
    range: metadataRange,
    values: [[
      String(previousMetadata[3] ?? existing.sheet_header),
      String(previousMetadata[4] ?? "active"),
      String(previousMetadata[5] ?? ""),
    ]],
  };
  await gateway.writeRanges([{
    range: metadataRange,
    values: [[String(existing.sheet_header), "archived", now]],
  }]);
  const [verified] = await gateway.readRanges([metadataRange]);
  if (String(verified?.values?.[0]?.[1] ?? "") !== "archived") {
    await gateway.writeRanges([rollback]).catch(() => undefined);
    throw new WorshipDataError(
      "sheet_role_archive_failed",
      "The Sheet could not verify the archived role.",
      503,
    );
  }
  try {
    await db.transaction(async (tx) => {
      await tx.run(
        `UPDATE worship_duty_roles
            SET archived_at = ?, archived_by_user_id = ?, updated_at = ?
          WHERE id = ?`,
        [now, actor.user.id, now, roleId],
      );
      await audit(tx, {
        actorUserId: actor.user.id,
        departmentId: String(existing.department_id),
        action: "duty_role_archived",
        resourceType: "duty_role",
        resourceId: roleId,
        before: { archivedAt: null, sheetStatus: "active" },
        after: { archivedAt: now, sheetStatus: "archived" },
      });
    });
  } catch {
    try {
      await gateway.writeRanges([rollback]);
    } catch {
      throw new WorshipDataError(
        "role_archive_recovery_needed",
        "The role was archived in the Sheet but not the app. An administrator must reconcile it.",
        503,
      );
    }
    throw new WorshipDataError(
      "role_archive_save_failed",
      "The role archive was not saved.",
      503,
    );
  }
  return { id: roleId, archivedAt: now };
}

export async function deleteUnusedWorshipDutyRole(
  actor: PartnerActor,
  roleId: string,
  input: Record<string, unknown>,
  options: {
    db?: PartnerSql;
    gateway?: WorshipGoogleSheetsGateway;
  } = {},
) {
  const db = options.db ?? getPartnerDb();
  id(roleId, "duty role");
  await requireAdmin(actor, db);
  const existing = await db.get<Row>(
    "SELECT * FROM worship_duty_roles WHERE id = ?",
    [roleId],
  );
  if (!existing) {
    throw new WorshipDataError(
      "duty_role_not_found",
      "The duty role was not found.",
      404,
    );
  }
  const usageQuery = `SELECT
        (SELECT count(*) FROM worship_assignments WHERE duty_role_id = ?) +
        (SELECT count(*) FROM worship_compatible_role_pairs
          WHERE first_role_id = ? OR second_role_id = ?) +
        (SELECT count(*) FROM worship_song_plan_visibility WHERE duty_role_id = ?)
        AS count`;
  const usage = await db.get<Row>(usageQuery, [
    roleId,
    roleId,
    roleId,
    roleId,
  ]);
  if (Number(usage?.count ?? 0) > 0) {
    throw new WorshipDataError(
      "duty_role_used",
      "This duty role has history and must be archived instead.",
      409,
    );
  }
  const expectedRevision = text(
    input.expectedSheetRevision,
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
      "The Sheet changed. Refresh before permanently deleting this role.",
      409,
    );
  }
  const mapping = snapshot.roles.find((role) => role.roleId === roleId);
  if (!mapping) {
    throw new WorshipDataError(
      "sheet_role_mapping_missing",
      "The role metadata is missing from the Sheet.",
      409,
    );
  }
  if (
    snapshot.rows.some(
      (row) => String(row.values[mapping.columnKey] ?? "").trim() !== "",
    )
  ) {
    throw new WorshipDataError(
      "duty_role_used",
      "This Sheet column contains schedule history and must be archived instead.",
      409,
    );
  }
  const headerRange = `${sheetTitle()}!${mapping.columnLabel}1`;
  const metadataRange =
    `'_LVZION_META'!A${mapping.metadataRowNumber}:F${mapping.metadataRowNumber}`;
  const previousMetadata =
    snapshot.metadataRows[mapping.metadataRowNumber - 1] ?? [];
  const rollbackRanges: SheetValueRange[] = [
    { range: headerRange, values: [[mapping.header]] },
    {
      range: metadataRange,
      values: [[
        ...Array.from(
          { length: 6 },
          (_value, index) => String(previousMetadata[index] ?? ""),
        ),
      ]],
    },
  ];
  await gateway.writeRanges([
    { range: headerRange, values: [[""]] },
    { range: metadataRange, values: [["", "", "", "", "", ""]] },
  ]);
  const [headerCheck, metadataCheck] = await gateway.readRanges([
    headerRange,
    metadataRange,
  ]);
  if (
    String(headerCheck?.values?.[0]?.[0] ?? "") !== "" ||
    (metadataCheck?.values?.[0] ?? []).some(
      (value) => String(value ?? "") !== "",
    )
  ) {
    await gateway.writeRanges(rollbackRanges).catch(() => undefined);
    throw new WorshipDataError(
      "sheet_role_delete_failed",
      "The unused Sheet role column could not be cleared.",
      503,
    );
  }
  try {
    return await db.transaction(async (tx) => {
      const locked = await tx.get<Row>(
        "SELECT * FROM worship_duty_roles WHERE id = ? FOR UPDATE",
        [roleId],
      );
      const currentUsage = await tx.get<Row>(usageQuery, [
        roleId,
        roleId,
        roleId,
        roleId,
      ]);
      if (!locked || Number(currentUsage?.count ?? 0) > 0) {
        throw new WorshipDataError(
          "duty_role_used",
          "This duty role gained history and must be archived instead.",
          409,
        );
      }
      await audit(tx, {
        actorUserId: actor.user.id,
        departmentId: String(existing.department_id),
        action: "unused_duty_role_deleted",
        resourceType: "duty_role",
        resourceId: roleId,
        before: {
          name: existing.name,
          sheetColumnKey: existing.sheet_column_key,
        },
      });
      await tx.run("DELETE FROM worship_duty_roles WHERE id = ?", [roleId]);
      return { id: roleId, deleted: true, sheetColumnCleared: true };
    });
  } catch (error) {
    await gateway.writeRanges(rollbackRanges).catch(() => undefined);
    throw error;
  }
}

function sheetTitle(): string {
  const title = scheduleSheetTitle();
  return `'${title.replace(/'/g, "''")}'`;
}
