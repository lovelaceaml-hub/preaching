import { createHash } from "node:crypto";

import { newId } from "@/lib/partner/crypto";
import { getPartnerDb, type PartnerSql } from "@/lib/partner/db";
import type { PartnerActor } from "@/lib/partner/types";

import {
  createWorshipAssignmentDraft,
  type WorshipAssignmentMode,
} from "./assignment-engine";
import {
  requireDepartmentCoordinator,
  requireWorshipAdmin,
} from "./authorization";
import { decryptWorshipPayload, encryptWorshipPayload } from "./crypto";
import {
  getWorshipCapabilities,
  recordWorshipAuditEvent,
} from "./db";
import {
  headerRevision,
  WorshipGoogleSheetsGateway,
  worshipSheetConfigFromEnv,
  type SheetValueRange,
} from "./google-sheets";
import {
  generateStandardWorshipServiceDrafts,
  getWorshipTimelineRange,
  lasVegasDate,
} from "./service-calendar";
import {
  validateWorshipSheetOwnedPatch,
  type WorshipSheetCellPatch,
} from "./sheet-contract";
import {
  applyDepartmentOwnedWorshipSheetPatch,
  previewStandardWorshipServiceRows,
  readCanonicalWorshipSheet,
  writeStandardWorshipServiceRows,
  WorshipSheetSyncError,
  type CanonicalWorshipSheetSnapshot,
  type StandardServiceRowsPreview,
} from "./sheet-sync";
import {
  WorshipDataError,
  type WorshipAssignmentDefault,
  type WorshipAutoAssignStrategy,
  type WorshipChangeRequestCategory,
} from "./types";
import worshipSongCatalog from "./song-catalog.json";
import { incrementWorshipUsage } from "./administration";

export {
  applyWorshipEntryRepair,
  previewWorshipEntryRepair,
} from "./entry-repair";

type Row = Record<string, unknown>;

const ID_PATTERN = /^[a-z]+_[a-f0-9]{32}$/;
/**
 * Sheet-authored service IDs follow the Sheet contract's stable-ID rule
 * (sheet-contract.ts), not the app's internal prefix+hex shape above. The
 * canonical import validated row keys against ID_PATTERN until July 31, 2026,
 * which rejected every hand-authored ID (e.g. `svc_20260704_morning`) that the
 * Sheet reader itself had already accepted.
 */
export const SHEET_SERVICE_ID_PATTERN = /^[a-z][a-z0-9_-]{1,127}$/;
const MEMBER_TITLES = new Set([
  "pastor",
  "elder",
  "missionary",
  "deacon",
  "brother",
  "sister",
]);
const ASSIGNMENT_MODES = new Set<WorshipAssignmentMode>([
  "manual",
  "auto_balanced",
  "auto_fixed",
  "auto_cast_lots",
]);
const AUTO_STRATEGIES = new Set<WorshipAutoAssignStrategy>([
  "balanced",
  "fixed",
  "cast_lots",
]);
const SONG_MODES = new Set(["manual", "rules", "ai"]);
const MAX_CSV_BYTES = 64 * 1024;
const MAX_CSV_ROWS = 500;

async function lockDepartmentScheduling(
  db: PartnerSql,
  departmentId: string,
): Promise<void> {
  if (db.dialect === "postgres") {
    await db.run(
      "SELECT pg_advisory_xact_lock(hashtextextended(?, 0))",
      [`lv-zion-worship:${departmentId}`],
    );
  }
}

function text(
  value: unknown,
  field: string,
  min: number,
  max: number,
): string {
  if (typeof value !== "string") {
    throw new WorshipDataError("invalid_request", `${field} is required.`);
  }
  const normalized = value.trim();
  if (
    normalized.length < min ||
    normalized.length > max ||
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(normalized)
  ) {
    throw new WorshipDataError(
      "invalid_request",
      `${field} must contain ${min} to ${max} safe characters.`,
    );
  }
  return normalized;
}

function optionalText(
  value: unknown,
  field: string,
  max: number,
): string | null {
  if (value === null || value === undefined || value === "") return null;
  return text(value, field, 1, max);
}

function id(value: unknown, field: string): string {
  if (typeof value !== "string" || !ID_PATTERN.test(value)) {
    throw new WorshipDataError("invalid_request", `Invalid ${field}.`);
  }
  return value;
}

function integer(
  value: unknown,
  field: string,
  minimum: number,
  maximum: number,
): number {
  const parsed = Number(value);
  if (
    !Number.isSafeInteger(parsed) ||
    parsed < minimum ||
    parsed > maximum
  ) {
    throw new WorshipDataError(
      "invalid_request",
      `${field} must be between ${minimum} and ${maximum}.`,
    );
  }
  return parsed;
}

function truthy(value: unknown): boolean {
  return value === true || value === 1 || value === "1";
}

function dateOnly(value: unknown): string {
  const stringValue = String(value);
  return /^\d{4}-\d{2}-\d{2}$/.test(stringValue)
    ? stringValue
    : new Date(stringValue).toISOString().slice(0, 10);
}

function iso(value: unknown): string {
  return new Date(String(value)).toISOString();
}

function slugify(value: string): string {
  const slug = value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 70);
  if (!slug) {
    throw new WorshipDataError(
      "invalid_request",
      "The name must contain letters or numbers.",
    );
  }
  return slug;
}

function stableKey(value: string, suffix: string): string {
  const base = slugify(value).replace(/-/g, "_").slice(0, 44);
  return `${base}_${suffix.replace(/[^a-z0-9]/g, "").slice(-12)}`;
}

/**
 * Exported for Section 8B's authoring module, which writes the same
 * worship_audit_events rows for service creation, edits, publication,
 * cancellation, rollback, and authority moves. The name, the parameter shape,
 * and every existing call site inside this file are unchanged; only the
 * `export` keyword is new.
 */
export function audit(
  db: PartnerSql,
  input: {
    actorUserId: string;
    departmentId?: string | null;
    action: string;
    resourceType: string;
    resourceId?: string | null;
    before?: unknown;
    after?: unknown;
    reason?: string | null;
  },
): Promise<void> {
  return recordWorshipAuditEvent(
    {
      id: newId("waud"),
      createdAt: new Date().toISOString(),
      ...input,
    },
    db,
  );
}

async function requireAdmin(actor: PartnerActor, db: PartnerSql): Promise<void> {
  requireWorshipAdmin(await getWorshipCapabilities(actor.user.id, db));
}

async function requireCoordinator(
  actor: PartnerActor,
  departmentId: string,
  db: PartnerSql,
): Promise<void> {
  requireDepartmentCoordinator(
    await getWorshipCapabilities(actor.user.id, db),
    departmentId,
  );
}

async function activeDepartment(
  db: PartnerSql,
  departmentId: string,
  lock = false,
): Promise<Row> {
  const row = await db.get<Row>(
    `SELECT * FROM worship_departments
      WHERE id = ? AND archived_at IS NULL${lock ? " FOR UPDATE" : ""}`,
    [departmentId],
  );
  if (!row) {
    throw new WorshipDataError(
      "department_not_found",
      "The worship department was not found.",
      404,
    );
  }
  return row;
}

function mapRoster(row: Row) {
  return {
    id: String(row.id),
    departmentId: String(row.department_id),
    userId: row.user_id ? String(row.user_id) : null,
    displayName: String(row.display_name),
    memberTitle: row.member_title ? String(row.member_title) : null,
    fixedOrder:
      row.fixed_order === null || row.fixed_order === undefined
        ? null
        : Number(row.fixed_order),
    active: truthy(row.active),
    archivedAt: row.archived_at ? iso(row.archived_at) : null,
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  };
}

export async function listWorshipRoster(
  actor: PartnerActor,
  departmentId: string,
  options: { includeArchived?: boolean; db?: PartnerSql } = {},
) {
  const db = options.db ?? getPartnerDb();
  await requireCoordinator(actor, departmentId, db);
  await activeDepartment(db, departmentId);
  const rows = await db.all<Row>(
    `SELECT * FROM worship_roster_entries
      WHERE department_id = ?
        ${options.includeArchived ? "" : "AND archived_at IS NULL"}
      ORDER BY active DESC, fixed_order NULLS LAST, display_name, id`,
    [departmentId],
  );
  return rows.map(mapRoster);
}

export async function createWorshipRosterEntry(
  actor: PartnerActor,
  input: Record<string, unknown>,
  db: PartnerSql = getPartnerDb(),
) {
  const departmentId = id(input.departmentId, "department");
  await requireCoordinator(actor, departmentId, db);
  const displayName = text(input.displayName, "Display name", 2, 120);
  const userId =
    input.userId === null || input.userId === undefined || input.userId === ""
      ? null
      : id(input.userId, "account");
  const memberTitle =
    input.memberTitle === null ||
    input.memberTitle === undefined ||
    input.memberTitle === ""
      ? null
      : text(input.memberTitle, "Member title", 2, 20).toLowerCase();
  if (memberTitle && !MEMBER_TITLES.has(memberTitle)) {
    throw new WorshipDataError("invalid_request", "Invalid member title.");
  }
  const fixedOrder =
    input.fixedOrder === null ||
    input.fixedOrder === undefined ||
    input.fixedOrder === ""
      ? null
      : integer(input.fixedOrder, "Fixed order", 0, 10_000);

  return db.transaction(async (tx) => {
    await activeDepartment(tx, departmentId, true);
    if (userId) {
      const profile = await tx.get<Row>(
        "SELECT id FROM partner_profiles WHERE id = ? AND active = TRUE",
        [userId],
      );
      if (!profile) {
        throw new WorshipDataError(
          "account_not_found",
          "The selected LV Zion account is not active.",
          404,
        );
      }
    }
    const rosterId = newId("wros");
    const now = new Date().toISOString();
    await tx.run(
      `INSERT INTO worship_roster_entries
        (id, department_id, user_id, display_name, member_title, fixed_order,
         active, created_by_user_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, TRUE, ?, ?, ?)`,
      [
        rosterId,
        departmentId,
        userId,
        displayName,
        memberTitle,
        fixedOrder,
        actor.user.id,
        now,
        now,
      ],
    );
    await audit(tx, {
      actorUserId: actor.user.id,
      departmentId,
      action: "roster_entry_created",
      resourceType: "roster_entry",
      resourceId: rosterId,
      after: { displayName, userId, memberTitle, fixedOrder },
    });
    return {
      id: rosterId,
      departmentId,
      userId,
      displayName,
      memberTitle,
      fixedOrder,
      active: true,
      archivedAt: null,
      createdAt: now,
      updatedAt: now,
    };
  });
}

export async function updateWorshipRosterEntry(
  actor: PartnerActor,
  rosterEntryId: string,
  input: Record<string, unknown>,
  db: PartnerSql = getPartnerDb(),
) {
  id(rosterEntryId, "roster member");
  const existing = await db.get<Row>(
    "SELECT * FROM worship_roster_entries WHERE id = ?",
    [rosterEntryId],
  );
  if (!existing) {
    throw new WorshipDataError(
      "roster_entry_not_found",
      "The roster member was not found.",
      404,
    );
  }
  const departmentId = String(existing.department_id);
  await requireCoordinator(actor, departmentId, db);
  if (existing.archived_at) {
    throw new WorshipDataError(
      "roster_entry_archived",
      "Restore this roster member before editing.",
      409,
    );
  }
  const displayName =
    input.displayName === undefined
      ? String(existing.display_name)
      : text(input.displayName, "Display name", 2, 120);
  const memberTitle =
    input.memberTitle === undefined
      ? existing.member_title
        ? String(existing.member_title)
        : null
      : input.memberTitle === null || input.memberTitle === ""
        ? null
        : text(input.memberTitle, "Member title", 2, 20).toLowerCase();
  if (memberTitle && !MEMBER_TITLES.has(memberTitle)) {
    throw new WorshipDataError("invalid_request", "Invalid member title.");
  }
  const fixedOrder =
    input.fixedOrder === undefined
      ? existing.fixed_order === null
        ? null
        : Number(existing.fixed_order)
      : input.fixedOrder === null || input.fixedOrder === ""
        ? null
        : integer(input.fixedOrder, "Fixed order", 0, 10_000);
  const now = new Date().toISOString();
  await db.transaction(async (tx) => {
    await lockDepartmentScheduling(tx, departmentId);
    await tx.run(
      `UPDATE worship_roster_entries
          SET display_name = ?, member_title = ?, fixed_order = ?, updated_at = ?
        WHERE id = ?`,
      [displayName, memberTitle, fixedOrder, now, rosterEntryId],
    );
    await audit(tx, {
      actorUserId: actor.user.id,
      departmentId,
      action: "roster_entry_updated",
      resourceType: "roster_entry",
      resourceId: rosterEntryId,
      before: mapRoster(existing),
      after: { displayName, memberTitle, fixedOrder },
    });
  });
  return {
    ...mapRoster(existing),
    displayName,
    memberTitle,
    fixedOrder,
    updatedAt: now,
  };
}

export async function archiveWorshipRosterEntry(
  actor: PartnerActor,
  rosterEntryId: string,
  db: PartnerSql = getPartnerDb(),
) {
  id(rosterEntryId, "roster member");
  const existing = await db.get<Row>(
    "SELECT * FROM worship_roster_entries WHERE id = ?",
    [rosterEntryId],
  );
  if (!existing) {
    throw new WorshipDataError(
      "roster_entry_not_found",
      "The roster member was not found.",
      404,
    );
  }
  const departmentId = String(existing.department_id);
  await requireCoordinator(actor, departmentId, db);
  if (existing.archived_at) return mapRoster(existing);
  const now = new Date().toISOString();
  await db.transaction(async (tx) => {
    await tx.run(
      `UPDATE worship_roster_entries
          SET active = FALSE, archived_at = ?, archived_by_user_id = ?,
              updated_at = ?
        WHERE id = ?`,
      [now, actor.user.id, now, rosterEntryId],
    );
    await tx.run(
      `UPDATE worship_department_memberships
          SET ended_at = ?, ended_by_user_id = ?,
              ending_reason = 'Roster entry archived'
        WHERE roster_entry_id = ? AND ended_at IS NULL`,
      [now, actor.user.id, rosterEntryId],
    );
    await audit(tx, {
      actorUserId: actor.user.id,
      departmentId,
      action: "roster_entry_archived",
      resourceType: "roster_entry",
      resourceId: rosterEntryId,
      before: mapRoster(existing),
      after: { active: false, archivedAt: now },
    });
  });
  return { ...mapRoster(existing), active: false, archivedAt: now, updatedAt: now };
}

export interface RosterCsvRow {
  row: number;
  displayName: string;
  memberTitle: string | null;
  fixedOrder: number | null;
}

export interface RosterCsvPreview {
  valid: boolean;
  rows: RosterCsvRow[];
  errors: Array<{ row: number; message: string }>;
}

function parseCsvRecords(csv: string): string[][] {
  const records: string[][] = [];
  let record: string[] = [];
  let field = "";
  let quoted = false;
  for (let index = 0; index < csv.length; index += 1) {
    const character = csv[index];
    if (quoted) {
      if (character === '"' && csv[index + 1] === '"') {
        field += '"';
        index += 1;
      } else if (character === '"') {
        quoted = false;
      } else {
        field += character;
      }
    } else if (character === '"') {
      quoted = true;
    } else if (character === ",") {
      record.push(field);
      field = "";
    } else if (character === "\n") {
      record.push(field);
      records.push(record);
      record = [];
      field = "";
    } else if (character !== "\r") {
      field += character;
    }
  }
  if (quoted) {
    throw new WorshipDataError(
      "invalid_csv",
      "The CSV contains an unfinished quoted value.",
    );
  }
  record.push(field);
  if (record.some((value) => value.trim()) || records.length === 0) {
    records.push(record);
  }
  return records;
}

export function previewWorshipRosterCsv(csvValue: unknown): RosterCsvPreview {
  if (
    typeof csvValue !== "string" ||
    Buffer.byteLength(csvValue, "utf8") > MAX_CSV_BYTES
  ) {
    throw new WorshipDataError(
      "invalid_csv",
      "Upload a CSV smaller than 64 KB.",
      413,
    );
  }
  const records = parseCsvRecords(csvValue);
  if (records.length < 2) {
    return {
      valid: false,
      rows: [],
      errors: [{ row: 1, message: "Include a header and at least one member." }],
    };
  }
  if (records.length - 1 > MAX_CSV_ROWS) {
    throw new WorshipDataError(
      "invalid_csv",
      `A roster CSV may contain at most ${MAX_CSV_ROWS} members.`,
    );
  }
  const headers = records[0].map((value) =>
    value.trim().toLowerCase().replace(/[\s-]+/g, "_"),
  );
  const nameIndex = headers.findIndex((header) =>
    ["display_name", "name", "member"].includes(header),
  );
  const titleIndex = headers.indexOf("member_title");
  const fixedIndex = headers.indexOf("fixed_order");
  if (nameIndex < 0) {
    return {
      valid: false,
      rows: [],
      errors: [{ row: 1, message: 'Add a "display_name" column.' }],
    };
  }
  const rows: RosterCsvRow[] = [];
  const errors: RosterCsvPreview["errors"] = [];
  const names = new Set<string>();
  records.slice(1).forEach((record, index) => {
    const rowNumber = index + 2;
    if (!record.some((value) => value.trim())) return;
    const displayName = record[nameIndex]?.trim() ?? "";
    const memberTitle = record[titleIndex]?.trim().toLowerCase() || null;
    const fixedText = record[fixedIndex]?.trim() ?? "";
    const fixedOrder = fixedText === "" ? null : Number(fixedText);
    if (displayName.length < 2 || displayName.length > 120) {
      errors.push({
        row: rowNumber,
        message: "Display name must contain 2 to 120 characters.",
      });
    } else if (names.has(displayName.toLowerCase())) {
      errors.push({ row: rowNumber, message: "Duplicate name in this CSV." });
    } else {
      names.add(displayName.toLowerCase());
    }
    if (memberTitle && !MEMBER_TITLES.has(memberTitle)) {
      errors.push({ row: rowNumber, message: "Member title is not supported." });
    }
    if (
      fixedOrder !== null &&
      (!Number.isSafeInteger(fixedOrder) || fixedOrder < 0 || fixedOrder > 10_000)
    ) {
      errors.push({ row: rowNumber, message: "Fixed order must be 0 to 10000." });
    }
    rows.push({ row: rowNumber, displayName, memberTitle, fixedOrder });
  });
  if (rows.length === 0) {
    errors.push({ row: 2, message: "No roster members were found." });
  }
  return { valid: errors.length === 0, rows, errors };
}

export async function importWorshipRosterCsv(
  actor: PartnerActor,
  input: Record<string, unknown>,
  db: PartnerSql = getPartnerDb(),
) {
  const departmentId = id(input.departmentId, "department");
  await requireCoordinator(actor, departmentId, db);
  const preview = previewWorshipRosterCsv(input.csv);
  if (input.commit !== true) return { committed: false, preview };
  if (!preview.valid) {
    throw new WorshipDataError(
      "invalid_csv",
      "Correct the CSV errors before importing.",
    );
  }
  return db.transaction(async (tx) => {
    await activeDepartment(tx, departmentId, true);
    const existing = await tx.all<Row>(
      `SELECT lower(display_name) AS normalized_name
         FROM worship_roster_entries
        WHERE department_id = ? AND archived_at IS NULL`,
      [departmentId],
    );
    const existingNames = new Set(
      existing.map((row) => String(row.normalized_name)),
    );
    const conflict = preview.rows.find((row) =>
      existingNames.has(row.displayName.toLowerCase()),
    );
    if (conflict) {
      throw new WorshipDataError(
        "roster_conflict",
        `Row ${conflict.row} already exists in this roster.`,
        409,
      );
    }
    const now = new Date().toISOString();
    const inserted: string[] = [];
    for (const row of preview.rows) {
      const rosterId = newId("wros");
      inserted.push(rosterId);
      await tx.run(
        `INSERT INTO worship_roster_entries
          (id, department_id, display_name, member_title, fixed_order, active,
           created_by_user_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, TRUE, ?, ?, ?)`,
        [
          rosterId,
          departmentId,
          row.displayName,
          row.memberTitle,
          row.fixedOrder,
          actor.user.id,
          now,
          now,
        ],
      );
    }
    await audit(tx, {
      actorUserId: actor.user.id,
      departmentId,
      action: "roster_csv_imported",
      resourceType: "department_roster",
      resourceId: departmentId,
      after: { insertedIds: inserted, count: inserted.length },
    });
    return {
      committed: true,
      insertedCount: inserted.length,
      insertedIds: inserted,
    };
  });
}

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

/**
 * The literal INSERT and audit row behind department creation, factored out
 * so the canonical Sheet import can create a department inside its own
 * already-open transaction using the department id already committed in the
 * Sheet's protected metadata, rather than the fresh id this function's public
 * caller mints for an admin-authored create. Takes `tx` directly rather than
 * opening its own transaction: `PartnerSql`'s transaction handle has no
 * `.begin` of its own (postgres.js gives a transaction-scoped `sql` only
 * `.savepoint`), so nesting a second `db.transaction()` call inside one that
 * is already open fails outright rather than deadlocking or savepointing.
 * `ON CONFLICT (id) DO NOTHING` is a no-op for the public path's fresh
 * `newId()` value; it only matters for a concurrent Sheet import racing to
 * create the same missing department, where it lets the loser skip its own
 * audit row for a department it did not actually create.
 */
async function insertWorshipDepartmentRow(
  tx: PartnerSql,
  actor: PartnerActor,
  input: {
    id: string;
    name: string;
    slug: string;
    sortOrder: number;
    auditAfter?: Record<string, unknown>;
  },
) {
  const now = new Date().toISOString();
  const inserted = await tx.run(
    `INSERT INTO worship_departments
      (id, name, slug, sort_order, default_assignment_mode,
       auto_assign_strategy, roster_revision, created_by_user_id,
       created_at, updated_at)
     VALUES (?, ?, ?, ?, 'manual', 'balanced', 1, ?, ?, ?)
     ON CONFLICT (id) DO NOTHING`,
    [input.id, input.name, input.slug, input.sortOrder, actor.user.id, now, now],
  );
  if (inserted.changes > 0) {
    await audit(tx, {
      actorUserId: actor.user.id,
      departmentId: input.id,
      action: "department_created",
      resourceType: "department",
      resourceId: input.id,
      after: input.auditAfter ?? {
        name: input.name,
        slug: input.slug,
        sortOrder: input.sortOrder,
        defaultAssignmentMode: "manual",
      },
    });
  }
  return {
    id: input.id,
    name: input.name,
    slug: input.slug,
    sortOrder: input.sortOrder,
    archivedAt: null,
  };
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

function defaultGateway(): WorshipGoogleSheetsGateway {
  return new WorshipGoogleSheetsGateway(worshipSheetConfigFromEnv());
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

/**
 * The literal INSERT and audit row behind duty-role creation, factored out so
 * the canonical Sheet import can create a role inside its own already-open
 * transaction using the role_id, department_id, and Sheet column already
 * committed in the Sheet's protected metadata, never a fresh
 * `gateway.createRoleColumn` allocation, which this import scenario cannot
 * use: that call refuses outright ("This role already has a Sheet column")
 * whenever `role_id` is already present in `_LVZION_META`, which by
 * definition it always is for a role the import can see at all. Takes `tx`
 * directly rather than opening its own transaction, for the same reason
 * `insertWorshipDepartmentRow` does. `ON CONFLICT (id) DO NOTHING` is a no-op
 * for the public path's fresh `newId()` value; it only matters for a
 * concurrent Sheet import racing to create the same missing role.
 */
async function insertWorshipDutyRoleRow(
  tx: PartnerSql,
  actor: PartnerActor,
  input: {
    id: string;
    departmentId: string;
    name: string;
    sheetColumnKey: string;
    sheetHeader: string;
    positionsPerService: number;
    isPresider: boolean;
    sortOrder: number;
    auditAfter?: Record<string, unknown>;
  },
) {
  const now = new Date().toISOString();
  const inserted = await tx.run(
    `INSERT INTO worship_duty_roles
      (id, department_id, name, stable_key, sheet_column_key, sheet_header,
       positions_per_service, is_presider, sort_order, created_by_user_id,
       created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (id) DO NOTHING`,
    [
      input.id,
      input.departmentId,
      input.name,
      stableKey(input.name, input.id),
      input.sheetColumnKey,
      input.sheetHeader,
      input.positionsPerService,
      input.isPresider,
      input.sortOrder,
      actor.user.id,
      now,
      now,
    ],
  );
  if (inserted.changes > 0) {
    await audit(tx, {
      actorUserId: actor.user.id,
      departmentId: input.departmentId,
      action: "duty_role_created",
      resourceType: "duty_role",
      resourceId: input.id,
      after: input.auditAfter ?? {
        name: input.name,
        sheetColumnKey: input.sheetColumnKey,
        positionsPerService: input.positionsPerService,
        isPresider: input.isPresider,
        sortOrder: input.sortOrder,
      },
    });
  }
  return {
    id: input.id,
    departmentId: input.departmentId,
    name: input.name,
    sheetColumnKey: input.sheetColumnKey,
    positionsPerService: input.positionsPerService,
    isPresider: input.isPresider,
    sortOrder: input.sortOrder,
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

async function confirmedRoster(
  db: PartnerSql,
  actorUserId: string,
  departmentId: string,
): Promise<{ revision: number; confirmedAt: string }> {
  const row = await db.get<Row>(
    `SELECT department.roster_revision, confirmation.confirmed_at
       FROM worship_departments department
       JOIN worship_roster_confirmations confirmation
         ON confirmation.department_id = department.id
        AND confirmation.coordinator_user_id = ?
        AND confirmation.roster_revision = department.roster_revision
      WHERE department.id = ? AND department.archived_at IS NULL`,
    [actorUserId, departmentId],
  );
  if (!row) {
    throw new WorshipDataError(
      "roster_confirmation_required",
      "Confirm the current roster before assigning anyone.",
      409,
    );
  }
  return {
    revision: Number(row.roster_revision),
    confirmedAt: iso(row.confirmed_at),
  };
}

function boundedIso(value: unknown, field: string): string {
  const parsed = new Date(String(value));
  if (Number.isNaN(parsed.getTime())) {
    throw new WorshipDataError("invalid_request", `${field} is invalid.`);
  }
  return parsed.toISOString();
}

/** One scheduling truth for single and bounded-weekly unavailable intervals. */
function worshipUnavailabilityOverlapsServiceSql(
  unavailableAlias = "unavailable",
  serviceAlias = "service",
): string {
  const serviceStart = `((${serviceAlias}.service_date::TEXT || ' ' ||
    ${serviceAlias}.local_start_time::TEXT)::TIMESTAMP AT TIME ZONE ${serviceAlias}.timezone)`;
  // Recurrence is a Las Vegas wall-clock promise, not a fixed 168-hour UTC
  // interval. Converting to local time before adding weeks preserves 9:00 as
  // 9:00 across both daylight-saving boundaries.
  const occurrenceStart = `((${unavailableAlias}.starts_at AT TIME ZONE 'America/Los_Angeles') + occurrence.week * INTERVAL '7 days') AT TIME ZONE 'America/Los_Angeles'`;
  const occurrenceEnd = `((${unavailableAlias}.ends_at AT TIME ZONE 'America/Los_Angeles') + occurrence.week * INTERVAL '7 days') AT TIME ZONE 'America/Los_Angeles'`;
  return `EXISTS (
    SELECT 1
      FROM generate_series(
        0,
        CASE WHEN ${unavailableAlias}.recurrence = 'weekly'
          THEN FLOOR((${unavailableAlias}.recurrence_ends_on - (${unavailableAlias}.starts_at AT TIME ZONE 'America/Los_Angeles')::DATE) / 7.0)::INTEGER
          ELSE 0 END
      ) AS occurrence(week)
     WHERE ${occurrenceStart} < ${serviceStart} + ${serviceAlias}.duration_minutes * INTERVAL '1 minute'
       AND ${occurrenceEnd} > ${serviceStart}
  )`;
}

export async function listWorshipUnavailability(
  actor: PartnerActor,
  departmentId: string,
  db: PartnerSql = getPartnerDb(),
) {
  id(departmentId, "department");
  const capabilities = await getWorshipCapabilities(actor.user.id, db);
  const canViewDepartment =
    capabilities.canManageOrganization ||
    capabilities.coordinatedDepartmentIds.includes(departmentId);
  if (
    !canViewDepartment &&
    !capabilities.departmentIds.includes(departmentId)
  ) {
    throw new WorshipDataError(
      "forbidden",
      "This department is outside your account.",
      403,
    );
  }
  const rows = await db.all<Row>(
    `SELECT unavailable.*, roster.display_name, roster.user_id
       FROM worship_unavailability unavailable
       JOIN worship_roster_entries roster
         ON roster.id = unavailable.roster_entry_id
      WHERE unavailable.department_id = ?
        AND unavailable.revoked_at IS NULL
        AND (? = TRUE OR roster.user_id = ?)
      ORDER BY unavailable.starts_at, unavailable.id
      LIMIT 500`,
    [departmentId, canViewDepartment, actor.user.id],
  );
  return rows.map((row) => {
    const payload = row.encrypted_payload
      ? decryptWorshipPayload(
          {
            ciphertext: Buffer.from(row.encrypted_payload as Uint8Array),
            iv: Buffer.from(row.encryption_iv as Uint8Array),
            authTag: Buffer.from(row.encryption_auth_tag as Uint8Array),
            keyVersion: Number(row.encryption_key_version),
          },
          `unavailability:${String(row.id)}`,
        )
      : {};
    return {
      id: String(row.id),
      rosterEntryId: String(row.roster_entry_id),
      memberDisplayName: String(row.display_name),
      startsAt: iso(row.starts_at),
      endsAt: iso(row.ends_at),
      allDay: Boolean(row.all_day),
      recurrence: String(row.recurrence ?? "none"),
      recurrenceEndsOn: row.recurrence_ends_on
        ? String(row.recurrence_ends_on).slice(0, 10)
        : null,
      source: String(row.source),
      note: typeof payload.note === "string" ? payload.note : null,
      createdAt: iso(row.created_at),
    };
  });
}

export async function revealWorshipSensitiveDetail(
  actor: PartnerActor,
  input: Record<string, unknown>,
  db: PartnerSql = getPartnerDb(),
) {
  const detailType = text(input.detailType, "Detail type", 2, 40);
  if (!["accommodation", "unavailability", "change_request"].includes(detailType)) {
    throw new WorshipDataError(
      "invalid_request",
      "This scheduling detail type cannot be revealed.",
      400,
    );
  }
  const detailId = id(input.detailId, "scheduling detail");
  const purpose = text(input.purpose, "Access purpose", 2, 200);

  return db.transaction(async (tx) => {
    let row: Row | undefined;
    let context = "";
    if (detailType === "accommodation") {
      row = await tx.get<Row>(
        `SELECT accommodation.*, COALESCE(
                  accommodation.department_id,
                  roster.department_id
                ) AS authorization_department_id
           FROM worship_accommodations accommodation
           LEFT JOIN worship_roster_entries roster
             ON roster.id = accommodation.roster_entry_id
          WHERE accommodation.id = ? AND accommodation.archived_at IS NULL
          FOR UPDATE OF accommodation`,
        [detailId],
      );
      if (row) {
        context = `accommodation:${detailId}:v${Number(row.version)}`;
      }
    } else if (detailType === "unavailability") {
      row = await tx.get<Row>(
        `SELECT unavailable.*,
                unavailable.department_id AS authorization_department_id
           FROM worship_unavailability unavailable
          WHERE unavailable.id = ? AND unavailable.revoked_at IS NULL
          FOR UPDATE`,
        [detailId],
      );
      context = `unavailability:${detailId}`;
    } else {
      row = await tx.get<Row>(
        `SELECT request.*,
                role.department_id AS authorization_department_id
           FROM worship_change_requests request
           JOIN worship_assignments assignment
             ON assignment.id = request.assignment_id
           JOIN worship_duty_roles role ON role.id = assignment.duty_role_id
          WHERE request.id = ?
          FOR UPDATE`,
        [detailId],
      );
      context = row?.private_note_payload
        ? `change-request-private:${detailId}`
        : `change-request:${detailId}`;
    }
    if (!row || !row.authorization_department_id) {
      throw new WorshipDataError(
        "sensitive_detail_not_found",
        "The scheduling detail was not found.",
        404,
      );
    }
    const departmentId = String(row.authorization_department_id);
    await requireCoordinator(actor, departmentId, tx);

    const usePrivateNote = detailType === "change_request" && row.private_note_payload;
    const payloadColumn = usePrivateNote ? "private_note_payload" : "encrypted_payload";
    const ivColumn = usePrivateNote ? "private_note_iv" : "encryption_iv";
    const authTagColumn = usePrivateNote
      ? "private_note_auth_tag"
      : "encryption_auth_tag";
    const keyVersionColumn = usePrivateNote
      ? "private_note_key_version"
      : "encryption_key_version";
    const encryptedPayload = row[payloadColumn];
    const payload = encryptedPayload
      ? decryptWorshipPayload(
          {
            ciphertext: Buffer.from(encryptedPayload as Uint8Array),
            iv: Buffer.from(row[ivColumn] as Uint8Array),
            authTag: Buffer.from(row[authTagColumn] as Uint8Array),
            keyVersion: Number(row[keyVersionColumn]),
          },
          context,
        )
      : {};
    const accessId = newId("wsda");
    await tx.run(
      `INSERT INTO worship_sensitive_detail_access
        (id, department_id, detail_type, detail_id, accessed_by_user_id,
         purpose, accessed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        accessId,
        departmentId,
        detailType,
        detailId,
        actor.user.id,
        purpose,
        new Date().toISOString(),
      ],
    );
    return {
      detailType,
      detailId,
      payload,
      accessRecorded: true,
    };
  });
}

export async function createWorshipUnavailability(
  actor: PartnerActor,
  input: Record<string, unknown>,
  db: PartnerSql = getPartnerDb(),
) {
  const availabilitySetting = await db.get<Row>(
    `SELECT availability_enabled FROM worship_organization_settings WHERE id = 'organization'`,
  );
  if (availabilitySetting && !Boolean(availabilitySetting.availability_enabled)) {
    throw new WorshipDataError(
      "availability_disabled",
      "Worship availability is not enabled for the organization.",
      409,
    );
  }
  const departmentId = id(input.departmentId, "department");
  const rosterEntryId = id(input.rosterEntryId, "roster member");
  const startsAt = boundedIso(input.startsAt, "Start time");
  const endsAt = boundedIso(input.endsAt, "End time");
  const allDay = input.allDay === true;
  const recurrence = input.recurrence === "weekly" ? "weekly" : "none";
  const recurrenceEndsOn = recurrence === "weekly"
    ? String(input.recurrenceEndsOn ?? "").trim()
    : null;
  const recurrenceStartsOn = lasVegasDate(new Date(startsAt));
  const latestRecurrenceEnd = new Date(
    Date.parse(`${recurrenceStartsOn}T12:00:00Z`) + 366 * 86_400_000,
  ).toISOString().slice(0, 10);
  if (
    recurrence === "weekly" &&
    (!/^\d{4}-\d{2}-\d{2}$/.test(recurrenceEndsOn ?? "") ||
      Number.isNaN(Date.parse(`${recurrenceEndsOn}T12:00:00Z`)) ||
      (recurrenceEndsOn ?? "") < recurrenceStartsOn ||
      (recurrenceEndsOn ?? "") > latestRecurrenceEnd)
  ) {
    throw new WorshipDataError(
      "invalid_recurrence",
      "Weekly unavailability needs an end date within one year.",
      400,
    );
  }
  const duration = new Date(endsAt).getTime() - new Date(startsAt).getTime();
  if (duration <= 0 || duration > 366 * 24 * 60 * 60 * 1000) {
    throw new WorshipDataError(
      "invalid_request",
      "Unavailability must end after it starts and cover no more than one year.",
    );
  }
  const roster = await db.get<Row>(
    `SELECT id, department_id, user_id
       FROM worship_roster_entries
      WHERE id = ? AND department_id = ? AND active = TRUE
        AND archived_at IS NULL`,
    [rosterEntryId, departmentId],
  );
  if (!roster) {
    throw new WorshipDataError(
      "roster_member_not_found",
      "The active roster member was not found.",
      404,
    );
  }
  const isMember = String(roster.user_id ?? "") === actor.user.id;
  if (!isMember) await requireCoordinator(actor, departmentId, db);
  const note = optionalText(input.note, "Note", 500);
  const unavailableId = newId("wuna");
  const encrypted = note
    ? encryptWorshipPayload({ note }, `unavailability:${unavailableId}`)
    : null;
  const now = new Date().toISOString();
  await db.transaction(async (tx) => {
    await lockDepartmentScheduling(tx, departmentId);
    await tx.run(
      `INSERT INTO worship_unavailability
        (id, roster_entry_id, department_id, starts_at, ends_at, source,
         encrypted_payload, encryption_iv, encryption_auth_tag,
         encryption_key_version, created_by_user_id, created_at,
         all_day, recurrence, recurrence_ends_on)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        unavailableId,
        rosterEntryId,
        departmentId,
        startsAt,
        endsAt,
        isMember ? "member" : "coordinator",
        encrypted?.ciphertext ?? null,
        encrypted?.iv ?? null,
        encrypted?.authTag ?? null,
        encrypted?.keyVersion ?? null,
        actor.user.id,
        now,
        allDay,
        recurrence,
        recurrenceEndsOn,
      ],
    );
    await audit(tx, {
      actorUserId: actor.user.id,
      departmentId,
      action: "unavailability_created",
      resourceType: "unavailability",
      resourceId: unavailableId,
      after: {
        rosterEntryId,
        startsAt,
        endsAt,
        allDay,
        recurrence,
        recurrenceEndsOn,
        source: isMember ? "member" : "coordinator",
      },
    });
  });
  const overlaps = await db.all<Row>(
    `SELECT DISTINCT assignment.id AS assignment_id, assignment.state AS assignment_state,
            service.id AS service_id,
            service.service_date, service.name AS service_name,
            service.local_start_time, role.name AS role_name
       FROM worship_unavailability unavailable
       JOIN worship_services service
         ON ${worshipUnavailabilityOverlapsServiceSql()}
       JOIN worship_assignments assignment ON assignment.service_id = service.id
       JOIN worship_duty_roles role ON role.id = assignment.duty_role_id
      WHERE unavailable.id = ?
        AND assignment.roster_entry_id = ?
        AND assignment.state IN ('published', 'change_requested')
        AND service.state IN ('published', 'changed')
      ORDER BY service.service_date, service.local_start_time, assignment.id`,
    [unavailableId, rosterEntryId],
  );
  return {
    id: unavailableId,
    rosterEntryId,
    startsAt,
    endsAt,
    allDay,
    recurrence,
    recurrenceEndsOn,
    overlappingAssignments: overlaps.map((row) => ({
      assignmentId: String(row.assignment_id),
      serviceId: String(row.service_id),
      serviceDate: String(row.service_date).slice(0, 10),
      serviceName: String(row.service_name),
      localStartTime: String(row.local_start_time).slice(0, 5),
      roleName: String(row.role_name),
      changeRequestPending: String(row.assignment_state) === "change_requested",
    })),
  };
}

export async function revokeWorshipUnavailability(
  actor: PartnerActor,
  unavailableId: string,
  db: PartnerSql = getPartnerDb(),
) {
  id(unavailableId, "unavailability");
  return db.transaction(async (tx) => {
    const row = await tx.get<Row>(
      `SELECT unavailable.*, roster.user_id
         FROM worship_unavailability unavailable
         JOIN worship_roster_entries roster
           ON roster.id = unavailable.roster_entry_id
        WHERE unavailable.id = ? AND unavailable.revoked_at IS NULL
        FOR UPDATE`,
      [unavailableId],
    );
    if (!row) {
      throw new WorshipDataError(
        "unavailability_not_found",
        "The unavailability record was not found.",
        404,
      );
    }
    if (String(row.user_id ?? "") !== actor.user.id) {
      await requireCoordinator(actor, String(row.department_id), tx);
    }
    const now = new Date().toISOString();
    await lockDepartmentScheduling(tx, String(row.department_id));
    await tx.run(
      `UPDATE worship_unavailability
          SET revoked_at = ?, revoked_by_user_id = ?
        WHERE id = ?`,
      [now, actor.user.id, unavailableId],
    );
    await audit(tx, {
      actorUserId: actor.user.id,
      departmentId: String(row.department_id),
      action: "unavailability_revoked",
      resourceType: "unavailability",
      resourceId: unavailableId,
    });
    return { id: unavailableId, revokedAt: now };
  });
}

export async function confirmWorshipUnavailabilityOverride(
  actor: PartnerActor,
  input: Record<string, unknown>,
  db: PartnerSql = getPartnerDb(),
) {
  const requestId = id(input.requestId, "unavailable-duty request");
  return db.transaction(async (tx) => {
    const match = await tx.get<Row>(
      `SELECT request.*, roster.department_id, roster.user_id,
              role.positions_per_service
         FROM worship_unavailability_override_requests request
         JOIN worship_roster_entries roster
           ON roster.id = request.roster_entry_id
         JOIN worship_duty_roles role
           ON role.id = request.duty_role_id
          AND role.department_id = roster.department_id
         JOIN worship_services service
           ON service.id = request.service_id
          AND service.state <> 'cancelled'
        WHERE request.id = ?
          AND request.state IN ('pending', 'confirmed')
          AND roster.active = TRUE
          AND roster.archived_at IS NULL
          AND roster.user_id = ?
          AND EXISTS (
            SELECT 1 FROM worship_unavailability unavailable
             WHERE unavailable.roster_entry_id = roster.id
               AND unavailable.revoked_at IS NULL
               AND ${worshipUnavailabilityOverlapsServiceSql()}
          )
        FOR UPDATE OF request, roster`,
      [requestId, actor.user.id],
    );
    if (
      !match ||
      Number(match.position) > Number(match.positions_per_service)
    ) {
      throw new WorshipDataError(
        "override_not_available",
        "This requested unavailable duty cannot be confirmed for your account.",
        403,
      );
    }
    if (
      String(match.state) === "confirmed" &&
      match.confirmation_id &&
      match.confirmed_at
    ) {
      return {
        id: String(match.confirmation_id),
        requestId,
        confirmedAt: iso(match.confirmed_at),
      };
    }
    const rosterEntryId = String(match.roster_entry_id);
    const serviceId = String(match.service_id);
    const dutyRoleId = String(match.duty_role_id);
    const position = Number(match.position);
    await lockDepartmentScheduling(tx, String(match.department_id));
    const existing = await tx.get<Row>(
      `SELECT id, confirmed_at
         FROM worship_unavailability_override_confirmations
        WHERE roster_entry_id = ? AND service_id = ?
          AND duty_role_id = ? AND position = ? AND revoked_at IS NULL
        FOR UPDATE`,
      [rosterEntryId, serviceId, dutyRoleId, position],
    );
    if (existing) {
      await tx.run(
        `UPDATE worship_unavailability_override_requests
            SET state = 'confirmed', confirmation_id = ?,
                confirmed_at = ?, closed_at = ?
          WHERE id = ?`,
        [
          existing.id,
          existing.confirmed_at,
          existing.confirmed_at,
          requestId,
        ],
      );
      return {
        id: String(existing.id),
        requestId,
        confirmedAt: iso(existing.confirmed_at),
      };
    }
    const confirmationId = newId("wuoc");
    const now = new Date().toISOString();
    await tx.run(
      `INSERT INTO worship_unavailability_override_confirmations
        (id, roster_entry_id, service_id, duty_role_id, position,
         confirmed_by_user_id, confirmed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        confirmationId,
        rosterEntryId,
        serviceId,
        dutyRoleId,
        position,
        actor.user.id,
        now,
      ],
    );
    await tx.run(
      `UPDATE worship_unavailability_override_requests
          SET state = 'confirmed', confirmation_id = ?,
              confirmed_at = ?, closed_at = ?
        WHERE id = ? AND state = 'pending'`,
      [confirmationId, now, now, requestId],
    );
    await audit(tx, {
      actorUserId: actor.user.id,
      departmentId: String(match.department_id),
      action: "unavailability_override_confirmed",
      resourceType: "unavailability_override_confirmation",
      resourceId: confirmationId,
      after: { requestId, rosterEntryId, serviceId, dutyRoleId, position },
    });
    return { id: confirmationId, requestId, confirmedAt: now };
  });
}

export async function requestWorshipUnavailabilityOverride(
  actor: PartnerActor,
  input: Record<string, unknown>,
  db: PartnerSql = getPartnerDb(),
) {
  const rosterEntryId = id(input.rosterEntryId, "roster member");
  const serviceId = id(input.serviceId, "service");
  const dutyRoleId = id(input.dutyRoleId, "duty role");
  const position = integer(input.position ?? 1, "Position", 1, 20);
  return db.transaction(async (tx) => {
    const match = await tx.get<Row>(
      `SELECT roster.department_id, roster.user_id,
              role.positions_per_service
         FROM worship_roster_entries roster
         JOIN worship_duty_roles role
           ON role.id = ? AND role.department_id = roster.department_id
          AND role.archived_at IS NULL
         JOIN worship_services service
           ON service.id = ? AND service.state <> 'cancelled'
        WHERE roster.id = ? AND roster.active = TRUE
          AND roster.archived_at IS NULL
          AND EXISTS (
            SELECT 1 FROM worship_unavailability unavailable
             WHERE unavailable.roster_entry_id = roster.id
               AND unavailable.revoked_at IS NULL
               AND ${worshipUnavailabilityOverlapsServiceSql()}
          )
        FOR UPDATE OF roster`,
      [dutyRoleId, serviceId, rosterEntryId],
    );
    if (!match || position > Number(match.positions_per_service)) {
      throw new WorshipDataError(
        "override_not_available",
        "This member is not unavailable for that exact duty.",
        409,
      );
    }
    const departmentId = String(match.department_id);
    await requireCoordinator(actor, departmentId, tx);
    await lockDepartmentScheduling(tx, departmentId);
    const existing = await tx.get<Row>(
      `SELECT id, requested_at
         FROM worship_unavailability_override_requests
        WHERE roster_entry_id = ? AND service_id = ?
          AND duty_role_id = ? AND position = ? AND state = 'pending'
        FOR UPDATE`,
      [rosterEntryId, serviceId, dutyRoleId, position],
    );
    if (existing) {
      return {
        id: String(existing.id),
        requestedAt: iso(existing.requested_at),
        state: "pending" as const,
      };
    }
    const requestId = newId("wuor");
    const now = new Date().toISOString();
    await tx.run(
      `INSERT INTO worship_unavailability_override_requests
        (id, roster_entry_id, service_id, duty_role_id, position,
         requested_by_user_id, requested_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        requestId,
        rosterEntryId,
        serviceId,
        dutyRoleId,
        position,
        actor.user.id,
        now,
      ],
    );
    if (match.user_id) {
      await tx.run(
        `INSERT INTO worship_notifications
          (id, recipient_user_id, notification_type, service_id,
           actor_user_id, dedupe_key, push_state, push_not_before, created_at)
         VALUES (?, ?, 'availability_exception_requested', ?, ?, ?, 'queued', ?, ?)
         ON CONFLICT (recipient_user_id, dedupe_key) DO NOTHING`,
        [
          newId("wntf"),
          match.user_id,
          serviceId,
          actor.user.id,
          `availability-exception:${requestId}`,
          now,
          now,
        ],
      );
    }
    await audit(tx, {
      actorUserId: actor.user.id,
      departmentId,
      action: "unavailability_override_requested",
      resourceType: "unavailability_override_request",
      resourceId: requestId,
      after: { rosterEntryId, serviceId, dutyRoleId, position },
    });
    return { id: requestId, requestedAt: now, state: "pending" as const };
  });
}

interface AssignmentDraftInput {
  serviceId: string;
  dutyRoleId: string;
  rosterEntryId: string;
  position: number;
  source: string;
  availabilityOverrideConfirmationId: string | null;
  doubleDutyOverrideReason: string | null;
  replacesAssignmentId: string | null;
}

function manualAssignmentInput(value: unknown): AssignmentDraftInput {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new WorshipDataError("invalid_request", "Assignment is invalid.");
  }
  const row = value as Record<string, unknown>;
  const overrideConfirmationId =
    row.unavailabilityOverrideConfirmationId === undefined ||
    row.unavailabilityOverrideConfirmationId === null ||
    row.unavailabilityOverrideConfirmationId === ""
      ? null
      : id(
          row.unavailabilityOverrideConfirmationId,
          "availability override confirmation",
        );
  return {
    serviceId: id(row.serviceId, "service"),
    dutyRoleId: id(row.dutyRoleId, "duty role"),
    rosterEntryId: id(row.rosterEntryId, "roster member"),
    position:
      row.position === undefined
        ? 1
        : integer(row.position, "Position", 1, 20),
    source: "manual",
    availabilityOverrideConfirmationId: overrideConfirmationId,
    doubleDutyOverrideReason: optionalText(
      row.doubleDutyOverrideReason,
      "Double-duty reason",
      500,
    ),
    replacesAssignmentId:
      row.replacesAssignmentId === undefined ||
      row.replacesAssignmentId === null ||
      row.replacesAssignmentId === ""
        ? null
        : id(row.replacesAssignmentId, "assignment being replaced"),
  };
}

async function validateManualAssignmentConstraints(
  db: PartnerSql,
  departmentId: string,
  assignments: AssignmentDraftInput[],
): Promise<void> {
  const slotKeys = new Set<string>();
  for (const assignment of assignments) {
    const slotKey = `${assignment.serviceId}|${assignment.dutyRoleId}|${assignment.position}`;
    if (slotKeys.has(slotKey)) {
      throw new WorshipDataError(
        "duplicate_assignment_slot",
        "A duty slot appears more than once in this draft.",
        409,
      );
    }
    slotKeys.add(slotKey);
  }

  const serviceIds = [...new Set(assignments.map((row) => row.serviceId))];
  const rosterIds = [...new Set(assignments.map((row) => row.rosterEntryId))];
  const rosterIdentityRows = await db.all<Row>(
    `SELECT id, user_id
       FROM worship_roster_entries
      WHERE id = ANY(?::TEXT[])
      FOR UPDATE`,
    [rosterIds],
  );
  const userIds = [
    ...new Set(
      rosterIdentityRows
        .filter((row) => row.user_id)
        .map((row) => String(row.user_id)),
    ),
  ];
  const userIdByRosterId = new Map(
    rosterIdentityRows.map((row) => [
      String(row.id),
      row.user_id ? String(row.user_id) : null,
    ]),
  );
  const unavailableRows = await db.all<Row>(
    `SELECT DISTINCT unavailable.roster_entry_id, service.id AS service_id
           FROM worship_unavailability unavailable
           JOIN worship_services service
             ON service.id = ANY(?::TEXT[])
            AND unavailable.starts_at <
              ((service.service_date::TEXT || ' ' ||
                service.local_start_time::TEXT)::TIMESTAMP
                AT TIME ZONE service.timezone)
              + service.duration_minutes * INTERVAL '1 minute'
            AND unavailable.ends_at >
              ((service.service_date::TEXT || ' ' ||
                service.local_start_time::TEXT)::TIMESTAMP
                AT TIME ZONE service.timezone)
          WHERE unavailable.roster_entry_id = ANY(?::TEXT[])
            AND unavailable.department_id = ?
            AND unavailable.revoked_at IS NULL`,
    [serviceIds, rosterIds, departmentId],
  );
  const confirmationRows = await db.all<Row>(
    `SELECT id, roster_entry_id, service_id, duty_role_id, position
           FROM worship_unavailability_override_confirmations
          WHERE roster_entry_id = ANY(?::TEXT[])
            AND service_id = ANY(?::TEXT[])
            AND revoked_at IS NULL
          FOR UPDATE`,
    [rosterIds, serviceIds],
  );
  const compatibleRows = await db.all<Row>(
    `SELECT pair.first_role_id, pair.second_role_id
           FROM worship_compatible_role_pairs pair
           JOIN worship_duty_roles first_role
             ON first_role.id = pair.first_role_id
          WHERE first_role.department_id = ?`,
    [departmentId],
  );
  const existingRows = await db.all<Row>(
    `SELECT assignment.id, assignment.service_id,
                assignment.duty_role_id, assignment.roster_entry_id,
                assignment.position, assignment.state,
                assignment.double_duty_override_reason,
                roster.user_id
           FROM worship_assignments assignment
           JOIN worship_roster_entries roster
             ON roster.id = assignment.roster_entry_id
          WHERE assignment.service_id = ANY(?::TEXT[])
            AND assignment.state NOT IN ('replaced', 'cancelled')
            AND (
              assignment.roster_entry_id = ANY(?::TEXT[])
              OR (
                cardinality(?::TEXT[]) > 0
                AND roster.user_id = ANY(?::TEXT[])
              )
            )
          ORDER BY assignment.id
          FOR UPDATE`,
    [serviceIds, rosterIds, userIds, userIds],
  );

  const unavailable = new Set(
    unavailableRows.map(
      (row) => `${String(row.roster_entry_id)}|${String(row.service_id)}`,
    ),
  );
  const confirmationByTuple = new Map(
    confirmationRows.map((row) => [
      `${String(row.roster_entry_id)}|${String(row.service_id)}|${String(row.duty_role_id)}|${Number(row.position)}`,
      String(row.id),
    ]),
  );
  const confirmationById = new Map(
    confirmationRows.map((row) => [
      String(row.id),
      `${String(row.roster_entry_id)}|${String(row.service_id)}|${String(row.duty_role_id)}|${Number(row.position)}`,
    ]),
  );
  const compatible = new Set(
    compatibleRows.map((row) => {
      const first = String(row.first_role_id);
      const second = String(row.second_role_id);
      return first < second ? `${first}|${second}` : `${second}|${first}`;
    }),
  );
  let scheduled = existingRows.map((row) => ({
    id: String(row.id),
    serviceId: String(row.service_id),
    dutyRoleId: String(row.duty_role_id),
    rosterEntryId: String(row.roster_entry_id),
    identityKey: row.user_id
      ? `user:${String(row.user_id)}`
      : `roster:${String(row.roster_entry_id)}`,
    position: Number(row.position),
    doubleDutyOverrideReason: row.double_duty_override_reason
      ? String(row.double_duty_override_reason)
      : null,
  }));

  for (const assignment of assignments) {
    const confirmationTuple =
      `${assignment.rosterEntryId}|${assignment.serviceId}|` +
      `${assignment.dutyRoleId}|${assignment.position}`;
    if (unavailable.has(`${assignment.rosterEntryId}|${assignment.serviceId}`)) {
      const explicitConfirmation = assignment.availabilityOverrideConfirmationId;
      const matchingConfirmation = explicitConfirmation
        ? confirmationById.get(explicitConfirmation) === confirmationTuple
          ? explicitConfirmation
          : null
        : confirmationByTuple.get(confirmationTuple) ?? null;
      if (!matchingConfirmation) {
        throw new WorshipDataError(
          "unavailability_confirmation_required",
          "This member is unavailable. They must confirm this exact duty exception before it can be saved.",
          409,
        );
      }
      assignment.availabilityOverrideConfirmationId = matchingConfirmation;
    } else {
      assignment.availabilityOverrideConfirmationId = null;
    }

    scheduled = scheduled.filter(
      (existing) =>
        existing.id !== assignment.replacesAssignmentId &&
        !(
          existing.serviceId === assignment.serviceId &&
          existing.dutyRoleId === assignment.dutyRoleId &&
          existing.position === assignment.position
        ),
    );
    const sameServiceDuties = scheduled.filter(
      (existing) =>
        existing.serviceId === assignment.serviceId &&
        existing.identityKey ===
          (userIdByRosterId.get(assignment.rosterEntryId)
            ? `user:${userIdByRosterId.get(assignment.rosterEntryId)}`
            : `roster:${assignment.rosterEntryId}`),
    );
    for (const existing of sameServiceDuties) {
      const first =
        existing.dutyRoleId < assignment.dutyRoleId
          ? existing.dutyRoleId
          : assignment.dutyRoleId;
      const second =
        existing.dutyRoleId < assignment.dutyRoleId
          ? assignment.dutyRoleId
          : existing.dutyRoleId;
      if (
        first !== second &&
        compatible.has(`${first}|${second}`)
      ) {
        continue;
      }
      if (
        !assignment.doubleDutyOverrideReason &&
        !existing.doubleDutyOverrideReason
      ) {
        throw new WorshipDataError(
          "double_duty_blocked",
          "This member already has a duty in the same service. Choose a compatible role pair or record an override reason.",
          409,
        );
      }
    }
    scheduled.push({
      id: `draft:${confirmationTuple}`,
      serviceId: assignment.serviceId,
      dutyRoleId: assignment.dutyRoleId,
      rosterEntryId: assignment.rosterEntryId,
      identityKey: userIdByRosterId.get(assignment.rosterEntryId)
        ? `user:${userIdByRosterId.get(assignment.rosterEntryId)}`
        : `roster:${assignment.rosterEntryId}`,
      position: assignment.position,
      doubleDutyOverrideReason: assignment.doubleDutyOverrideReason,
    });
  }
}

async function autoAssignmentInputs(
  db: PartnerSql,
  departmentId: string,
  mode: WorshipAssignmentMode,
  serviceIds: string[],
  seed: string | undefined,
  confirmation: { revision: number; confirmedAt: string },
): Promise<{ assignments: AssignmentDraftInput[]; audit: unknown }> {
  const services = await db.all<Row>(
    `SELECT id, service_date, local_start_time
       FROM worship_services
      WHERE id = ANY(?::TEXT[]) AND state <> 'cancelled'
      ORDER BY service_date, local_start_time, id`,
    [serviceIds],
  );
  if (services.length !== serviceIds.length) {
    throw new WorshipDataError(
      "service_not_found",
      "One or more services were not found.",
      404,
    );
  }
  const roles = await db.all<Row>(
    `SELECT id, name, positions_per_service
       FROM worship_duty_roles
      WHERE department_id = ? AND archived_at IS NULL
      ORDER BY sort_order, name, id`,
    [departmentId],
  );
  if (!roles.length) {
    throw new WorshipDataError(
      "no_duty_roles",
      "Add at least one duty role before auto assigning.",
      409,
    );
  }
  const occupiedAssignments = await db.all<Row>(
    `SELECT assignment.service_id, assignment.duty_role_id,
            assignment.roster_entry_id, assignment.position
       FROM worship_assignments assignment
       JOIN worship_duty_roles role ON role.id = assignment.duty_role_id
      WHERE role.department_id = ?
        AND assignment.service_id = ANY(?::TEXT[])
        AND assignment.state NOT IN ('replaced', 'cancelled')`,
    [departmentId, serviceIds],
  );
  const occupiedSlots = new Set(occupiedAssignments.map((assignment) =>
    `${String(assignment.service_id)}|${String(assignment.duty_role_id)}|${Number(assignment.position)}`,
  ));
  const openPositionsByServiceRole = new Map<string, number[]>();
  for (const service of services) {
    for (const role of roles) {
      const key = `${String(service.id)}|${String(role.id)}`;
      openPositionsByServiceRole.set(
        key,
        Array.from({ length: Number(role.positions_per_service) }, (_, index) => index + 1)
          .filter((position) => !occupiedSlots.has(`${key}|${position}`)),
      );
    }
  }
  const members = await db.all<Row>(
    `SELECT roster.id, roster.user_id, roster.display_name, roster.active,
            roster.fixed_order,
            count(assignment.id) FILTER (
              WHERE assignment.state NOT IN ('replaced', 'cancelled')
            ) AS total_assignments,
            max(service.service_date) FILTER (
              WHERE assignment.state NOT IN ('replaced', 'cancelled')
            ) AS last_assigned_date
       FROM worship_roster_entries roster
       LEFT JOIN worship_assignments assignment
         ON assignment.roster_entry_id = roster.id
       LEFT JOIN worship_services service ON service.id = assignment.service_id
      WHERE roster.department_id = ? AND roster.archived_at IS NULL
      GROUP BY roster.id
      ORDER BY roster.fixed_order NULLS LAST, roster.display_name, roster.id`,
    [departmentId],
  );
  if (!members.length) {
    throw new WorshipDataError(
      "empty_roster",
      "Add roster members before auto assigning.",
      409,
    );
  }
  const memberUserIds = members
    .filter((member) => member.user_id)
    .map((member) => String(member.user_id));
  // Read one at a time — see the concurrency note in src/lib/db/connection.ts.
  const unavailability = await db.all<Row>(
    `SELECT unavailable.roster_entry_id, service.id AS service_id,
            service.service_date
       FROM worship_unavailability unavailable
       JOIN worship_services service
         ON ${worshipUnavailabilityOverlapsServiceSql()}
      WHERE unavailable.department_id = ?
        AND unavailable.revoked_at IS NULL
        AND service.id = ANY(?::TEXT[])`,
    [departmentId, serviceIds],
  );
  const crossDepartmentAssignments = memberUserIds.length
    ? await db.all<Row>(
        `SELECT roster.user_id, assignment.service_id,
                service.service_date
           FROM worship_assignments assignment
           JOIN worship_roster_entries roster
             ON roster.id = assignment.roster_entry_id
           JOIN worship_duty_roles role
             ON role.id = assignment.duty_role_id
           JOIN worship_services service
             ON service.id = assignment.service_id
          WHERE assignment.service_id = ANY(?::TEXT[])
            AND assignment.state NOT IN ('replaced', 'cancelled')
            AND role.department_id <> ?
            AND roster.user_id = ANY(?::TEXT[])`,
        [serviceIds, departmentId, memberUserIds],
      )
    : ([] as Row[]);
  const accommodationRows = await db.all<Row>(
    `SELECT accommodation.*
       FROM worship_accommodations accommodation
      WHERE accommodation.archived_at IS NULL
        AND (
          accommodation.roster_entry_id = ANY(?::TEXT[])
          OR (
            cardinality(?::TEXT[]) > 0
            AND accommodation.subject_user_id = ANY(?::TEXT[])
            AND (
              accommodation.department_id IS NULL
              OR accommodation.department_id = ?
            )
          )
        )`,
    [
      members.map((member) => String(member.id)),
      memberUserIds,
      memberUserIds,
      departmentId,
    ],
  );
  const memberIdsByUserId = new Map<string, string[]>();
  for (const member of members) {
    if (!member.user_id) continue;
    const userId = String(member.user_id);
    memberIdsByUserId.set(userId, [
      ...(memberIdsByUserId.get(userId) ?? []),
      String(member.id),
    ]);
  }
  const blockedRolesByMemberId = new Map<string, Set<string>>();
  for (const row of accommodationRows) {
    const payload = decryptWorshipPayload(
      {
        ciphertext: Buffer.from(row.encrypted_payload as Uint8Array),
        iv: Buffer.from(row.encryption_iv as Uint8Array),
        authTag: Buffer.from(row.encryption_auth_tag as Uint8Array),
        keyVersion: Number(row.encryption_key_version),
      },
      `accommodation:${String(row.id)}:v${Number(row.version)}`,
    );
    const targetMemberIds = row.roster_entry_id
      ? [String(row.roster_entry_id)]
      : memberIdsByUserId.get(String(row.subject_user_id)) ?? [];
    for (const memberId of targetMemberIds) {
      const blocked = blockedRolesByMemberId.get(memberId) ?? new Set<string>();
      for (const limitation of payload.limitations ?? []) {
        const match = /^role:([^:]+):blocked$/.exec(limitation);
        if (match) blocked.add(match[1]);
      }
      blockedRolesByMemberId.set(memberId, blocked);
    }
  }
  const compatible = await db.all<Row>(
    `SELECT pair.first_role_id, pair.second_role_id
       FROM worship_compatible_role_pairs pair
       JOIN worship_duty_roles first_role ON first_role.id = pair.first_role_id
      WHERE first_role.department_id = ?`,
    [departmentId],
  );
  const fixedRosterByRole = Object.fromEntries(
    roles.map((role) => [
      String(role.id),
      members.map((member) => String(member.id)),
    ]),
  );
  const engineDraft = createWorshipAssignmentDraft({
    services: services.map((service) => ({
      id: String(service.id),
      date: dateOnly(service.service_date),
      startTime: String(service.local_start_time).slice(0, 8),
      requiredRoles: roles.flatMap((role) =>
        (openPositionsByServiceRole.get(`${String(service.id)}|${String(role.id)}`) ?? [])
          .map(() => ({
            id: String(role.id),
            label: String(role.name),
          })),
      ),
    })),
    members: members.map((member) => ({
      id: String(member.id),
      userId: member.user_id ? String(member.user_id) : null,
      displayName: String(member.display_name),
      active: truthy(member.active),
      totalAssignmentCount: Number(member.total_assignments ?? 0),
      lastAssignedDate: member.last_assigned_date
        ? dateOnly(member.last_assigned_date)
        : null,
      blockedRoleIds: [
        ...(blockedRolesByMemberId.get(String(member.id)) ?? new Set<string>()),
      ],
    })),
    mode,
    existingAssignments: occupiedAssignments.map((assignment) => ({
      serviceId: String(assignment.service_id),
      roleId: String(assignment.duty_role_id),
      memberId: String(assignment.roster_entry_id),
    })),
    fixedRosterByRole,
    seed,
    unavailability: [
      ...unavailability.map((row) => ({
        memberId: String(row.roster_entry_id),
        serviceId: String(row.service_id),
        date: dateOnly(row.service_date),
      })),
      ...crossDepartmentAssignments.flatMap((row) =>
        (memberIdsByUserId.get(String(row.user_id)) ?? []).map((memberId) => ({
          memberId,
          serviceId: String(row.service_id),
          date: dateOnly(row.service_date),
        })),
      ),
    ],
    compatibleRolePairs: compatible.map((row) => ({
      firstRoleId: String(row.first_role_id),
      secondRoleId: String(row.second_role_id),
    })),
    rosterConfirmation: {
      departmentId,
      currentRevision: confirmation.revision,
      confirmedRevision: confirmation.revision,
      confirmedAt: confirmation.confirmedAt,
      isCurrent: true,
    },
    snapshotRevision: `roster:${confirmation.revision}`,
    generatedAt: new Date().toISOString(),
  });
  return {
    assignments: engineDraft.assignments.map((assignment) => {
      const key = `${assignment.serviceId}|${assignment.roleId}`;
      const position = openPositionsByServiceRole.get(key)?.shift();
      if (!position) {
        throw new WorshipDataError(
          "assignment_conflict",
          "An open duty changed while the automatic draft was being prepared.",
          409,
        );
      }
      return {
        serviceId: assignment.serviceId,
        dutyRoleId: assignment.roleId,
        rosterEntryId: assignment.memberId,
        position,
        source: assignment.source,
        availabilityOverrideConfirmationId: null,
        doubleDutyOverrideReason: assignment.doubleDutyReason?.trim() || null,
        replacesAssignmentId: null,
      };
    }),
    audit: engineDraft.audit,
  };
}

export async function saveWorshipAssignmentDraft(
  actor: PartnerActor,
  input: Record<string, unknown>,
  db: PartnerSql = getPartnerDb(),
) {
  const departmentId = id(input.departmentId, "department");
  await requireCoordinator(actor, departmentId, db);
  const confirmation = await confirmedRoster(db, actor.user.id, departmentId);
  const mode = (input.mode ?? "manual") as WorshipAssignmentMode;
  if (!ASSIGNMENT_MODES.has(mode)) {
    throw new WorshipDataError(
      "invalid_request",
      "Choose a supported assignment mode.",
    );
  }
  let assignments: AssignmentDraftInput[];
  let engineAudit: unknown = null;
  if (mode === "manual") {
    if (!Array.isArray(input.assignments) || input.assignments.length > 500) {
      throw new WorshipDataError(
        "invalid_request",
        "Provide no more than 500 assignments.",
      );
    }
    assignments = input.assignments.map(manualAssignmentInput);
  } else {
    if (!Array.isArray(input.serviceIds) || input.serviceIds.length > 160) {
      throw new WorshipDataError(
        "invalid_request",
        "Choose no more than 160 services.",
      );
    }
    const serviceIds = [...new Set(input.serviceIds.map((value) => id(value, "service")))];
    const seed =
      mode === "auto_cast_lots"
        ? text(input.seed, "Cast Lots seed", 1, 200)
        : undefined;
    const generated = await autoAssignmentInputs(
      db,
      departmentId,
      mode,
      serviceIds,
      seed,
      confirmation,
    );
    assignments = generated.assignments;
    engineAudit = generated.audit;
  }
  if (!assignments.length) {
    throw new WorshipDataError(
      "empty_assignment_draft",
      "The draft did not contain any assignments.",
    );
  }
  const serviceIds = [...new Set(assignments.map((row) => row.serviceId))];
  const roleIds = [...new Set(assignments.map((row) => row.dutyRoleId))];
  const rosterIds = [...new Set(assignments.map((row) => row.rosterEntryId))];
  // Read one at a time — see the concurrency note in src/lib/db/connection.ts.
  const roles = await db.all<Row>(
    `SELECT id FROM worship_duty_roles
      WHERE id = ANY(?::TEXT[]) AND department_id = ? AND archived_at IS NULL`,
    [roleIds, departmentId],
  );
  const roster = await db.all<Row>(
    `SELECT id FROM worship_roster_entries
      WHERE id = ANY(?::TEXT[]) AND department_id = ?
        AND active = TRUE AND archived_at IS NULL`,
    [rosterIds, departmentId],
  );
  const services = await db.all<Row>(
    `SELECT id FROM worship_services
      WHERE id = ANY(?::TEXT[]) AND state <> 'cancelled'`,
    [serviceIds],
  );
  if (
    roles.length !== roleIds.length ||
    roster.length !== rosterIds.length ||
    services.length !== serviceIds.length
  ) {
    throw new WorshipDataError(
      "assignment_scope_mismatch",
      "Every assignment must use an active role and roster member in this department.",
      403,
    );
  }
  const sourceRunId = mode === "manual" ? null : newId("wrun");
  return db.transaction(async (tx) => {
    await lockDepartmentScheduling(tx, departmentId);
    await activeDepartment(tx, departmentId, true);
    await confirmedRoster(tx, actor.user.id, departmentId);
    await validateManualAssignmentConstraints(
      tx,
      departmentId,
      assignments,
    );
    const now = new Date().toISOString();
    const savedIds: string[] = [];
    for (const assignment of assignments) {
      let existing: Row | undefined;
      if (assignment.replacesAssignmentId) {
        const original = await tx.get<Row>(
          `SELECT assignment.id, assignment.service_id,
                  assignment.duty_role_id, assignment.position,
                  assignment.state, role.department_id
             FROM worship_assignments assignment
             JOIN worship_duty_roles role ON role.id = assignment.duty_role_id
            WHERE assignment.id = ? FOR UPDATE`,
          [assignment.replacesAssignmentId],
        );
        if (
          !original ||
          String(original.state) !== "change_requested" ||
          String(original.department_id) !== departmentId ||
          String(original.service_id) !== assignment.serviceId ||
          String(original.duty_role_id) !== assignment.dutyRoleId ||
          Number(original.position) !== assignment.position
        ) {
          throw new WorshipDataError(
            "invalid_replacement",
            "The replacement must match the requested service, role, and position.",
            409,
          );
        }
        const pendingRequest = await tx.get<Row>(
          `SELECT id FROM worship_change_requests
            WHERE assignment_id = ? AND state = 'pending'`,
          [assignment.replacesAssignmentId],
        );
        if (!pendingRequest) {
          throw new WorshipDataError(
            "invalid_replacement",
            "The original assignment has no pending change request.",
            409,
          );
        }
        const savedReplacement = await tx.get<Row>(
          `SELECT id, state FROM worship_assignments
            WHERE service_id = ? AND duty_role_id = ? AND position = ?
              AND state = 'draft'
            FOR UPDATE`,
          [
            assignment.serviceId,
            assignment.dutyRoleId,
            assignment.position,
          ],
        );
        existing = savedReplacement;
      } else {
        existing = await tx.get<Row>(
          `SELECT assignment.id, assignment.state, assignment.roster_entry_id
             FROM worship_assignments assignment
             JOIN worship_duty_roles role ON role.id = assignment.duty_role_id
            WHERE assignment.service_id = ?
              AND assignment.duty_role_id = ?
              AND assignment.position = ?
              AND assignment.state NOT IN ('replaced', 'cancelled', 'change_requested')
              AND role.department_id = ?
            FOR UPDATE`,
          [
            assignment.serviceId,
            assignment.dutyRoleId,
            assignment.position,
            departmentId,
          ],
        );
      }
      if (mode !== "manual" && existing) {
        throw new WorshipDataError(
          "assignment_conflict",
          "A selected duty was filled while the automatic draft was being prepared. Review the service checklist and try again.",
          409,
        );
      }
      const publishedAssignmentId =
        existing && String(existing.state) === "published"
          ? String(existing.id)
          : null;
      const assignmentId =
        publishedAssignmentId || !existing
          ? newId("wasn")
          : String(existing.id);
      savedIds.push(assignmentId);
      if (publishedAssignmentId) {
        await tx.run(
          `UPDATE worship_assignments
              SET state = 'change_requested', updated_by_user_id = ?,
                  updated_at = ?
            WHERE id = ?`,
          [actor.user.id, now, publishedAssignmentId],
        );
      }
      if (existing && !publishedAssignmentId) {
        await tx.run(
          `UPDATE worship_assignments
              SET roster_entry_id = ?, state = 'draft', source = ?,
                  source_run_id = ?, publish_batch_id = NULL,
                  availability_override_confirmation_id = ?,
                  double_duty_override_reason = ?, acknowledged_at = NULL,
                  acknowledged_by_user_id = NULL, updated_by_user_id = ?,
                  updated_at = ?
            WHERE id = ?`,
          [
            assignment.rosterEntryId,
            assignment.source,
            sourceRunId,
            assignment.availabilityOverrideConfirmationId,
            assignment.doubleDutyOverrideReason,
            actor.user.id,
            now,
            assignmentId,
          ],
        );
      } else {
        await tx.run(
          `INSERT INTO worship_assignments
            (id, service_id, duty_role_id, roster_entry_id, position, state,
             source, source_run_id, availability_override_confirmed_at,
             availability_override_confirmed_by_user_id,
             availability_override_confirmation_id,
             double_duty_override_reason, created_by_user_id,
             updated_by_user_id, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, 'draft', ?, ?, NULL, NULL, ?, ?, ?, ?, ?, ?)`,
          [
            assignmentId,
            assignment.serviceId,
            assignment.dutyRoleId,
            assignment.rosterEntryId,
            assignment.position,
            assignment.source,
            sourceRunId,
            assignment.availabilityOverrideConfirmationId,
            assignment.doubleDutyOverrideReason,
            actor.user.id,
            actor.user.id,
            now,
            now,
          ],
        );
      }
      if (publishedAssignmentId) {
        await tx.run(
          `UPDATE worship_assignments
              SET replaced_by_assignment_id = ?, updated_by_user_id = ?,
                  updated_at = ?
            WHERE id = ?`,
          [assignmentId, actor.user.id, now, publishedAssignmentId],
        );
      }
      if (assignment.replacesAssignmentId) {
        await tx.run(
          `UPDATE worship_assignments
              SET replaced_by_assignment_id = ?, updated_by_user_id = ?,
                  updated_at = ?
            WHERE id = ? AND state = 'change_requested'`,
          [
            assignmentId,
            actor.user.id,
            now,
            assignment.replacesAssignmentId,
          ],
        );
      }
    }
    await tx.run(
      `UPDATE worship_services
          SET state = CASE WHEN state = 'published' THEN 'changed' ELSE state END,
              version = version + 1, updated_at = ?
        WHERE id = ANY(?::TEXT[])`,
      [now, serviceIds],
    );
    await audit(tx, {
      actorUserId: actor.user.id,
      departmentId,
      action: mode === "manual" ? "assignment_draft_saved" : "auto_assignment_draft_saved",
      resourceType: "assignment_draft",
      resourceId: sourceRunId,
      after: {
        mode,
        assignmentIds: savedIds,
        rosterRevision: confirmation.revision,
        engineAudit,
      },
    });
    return {
      mode,
      sourceRunId,
      assignmentIds: savedIds,
      state: "draft",
      published: false,
      rosterRevision: confirmation.revision,
      reviewRequired: mode !== "manual",
      engineAudit,
    };
  });
}

function scheduleSheetTitle(): string {
  const title = process.env.WORSHIP_GOOGLE_SHEET_TAB?.trim();
  if (!title) {
    throw new WorshipDataError(
      "sheet_not_configured",
      "The worship Google Sheet is not configured.",
      503,
    );
  }
  return title;
}

function sheetTitle(): string {
  const title = scheduleSheetTitle();
  return `'${title.replace(/'/g, "''")}'`;
}

async function publishManifest(
  db: PartnerSql,
  departmentId: string,
  snapshot: CanonicalWorshipSheetSnapshot,
) {
  const pending = await db.all<Row>(
    `SELECT assignment.id, assignment.service_id, assignment.state
       FROM worship_assignments assignment
       JOIN worship_duty_roles role ON role.id = assignment.duty_role_id
      WHERE role.department_id = ?
        AND (
          assignment.state = 'draft'
          OR (
            assignment.state = 'cancelled'
            AND assignment.publish_batch_id IS NULL
          )
        )
      ORDER BY assignment.updated_at, assignment.id`,
    [departmentId],
  );
  if (!pending.length) {
    throw new WorshipDataError(
      "nothing_to_publish",
      "There are no unpublished assignments in this department.",
      409,
    );
  }
  const unresolved = await db.get<Row>(
    `SELECT change_request.id
       FROM worship_change_requests change_request
       JOIN worship_assignments assignment
         ON assignment.id = change_request.assignment_id
       JOIN worship_duty_roles role ON role.id = assignment.duty_role_id
      WHERE role.department_id = ?
        AND change_request.state = 'pending'
      LIMIT 1`,
    [departmentId],
  );
  if (unresolved) {
    throw new WorshipDataError(
      "pending_change_request",
      "Save and approve or decline pending duty changes before publishing.",
      409,
    );
  }
  const serviceIds = [
    ...new Set(pending.map((assignment) => String(assignment.service_id))),
  ];
  const roles = await db.all<Row>(
    `SELECT id, sheet_column_key, positions_per_service
       FROM worship_duty_roles
      WHERE department_id = ? AND archived_at IS NULL
      ORDER BY sort_order, name, id`,
    [departmentId],
  );
  const services = await db.all<Row>(
    `SELECT id, sheet_row_key, service_date, name, local_start_time
       FROM worship_services
      WHERE id = ANY(?::TEXT[])`,
    [serviceIds],
  );
  const assignments = await db.all<Row>(
    `SELECT assignment.id, assignment.service_id, assignment.duty_role_id,
            assignment.roster_entry_id, assignment.position,
            assignment.state, roster.id AS roster_entry_id,
            roster.display_name, roster.user_id
       FROM worship_assignments assignment
       JOIN worship_duty_roles role ON role.id = assignment.duty_role_id
       JOIN worship_roster_entries roster ON roster.id = assignment.roster_entry_id
      WHERE role.department_id = ?
        AND assignment.service_id = ANY(?::TEXT[])
        AND (
          assignment.state IN ('draft', 'published', 'change_requested')
          OR (
            assignment.state = 'cancelled'
            AND assignment.publish_batch_id IS NULL
          )
        )
        AND NOT (
          assignment.state = 'change_requested'
          AND assignment.replaced_by_assignment_id IS NOT NULL
        )
      ORDER BY assignment.service_id, role.sort_order, assignment.position`,
    [departmentId, serviceIds],
  );
  const grouped = new Map<
    string,
    { rowKey: string; columnKey: string; names: string[]; assignmentIds: string[] }
  >();
  const serviceById = new Map(
    services.map((service) => [String(service.id), service]),
  );
  for (const serviceId of serviceIds) {
    const service = serviceById.get(serviceId);
    const rowKey = service?.sheet_row_key
      ? String(service.sheet_row_key)
      : "";
    if (!rowKey || !snapshot.rowNumberByKey.has(rowKey)) {
      throw new WorshipDataError(
        "sheet_service_missing",
        "A service draft is not yet linked to a row in the master Sheet.",
        409,
      );
    }
    for (const role of roles) {
      const dutyRoleId = String(role.id);
      const columnKey = String(role.sheet_column_key);
      const matching = assignments.filter(
        (assignment) =>
          String(assignment.service_id) === serviceId &&
          String(assignment.duty_role_id) === dutyRoleId &&
          String(assignment.state) !== "cancelled",
      );
      grouped.set(`${rowKey}|${columnKey}`, {
        rowKey,
        columnKey,
        names: matching.map((assignment) => String(assignment.display_name)),
        assignmentIds: matching.map((assignment) => String(assignment.id)),
      });
    }
  }
  const changes: WorshipSheetCellPatch[] = [...grouped.values()].map((entry) => ({
    rowKey: entry.rowKey,
    columnKey: entry.columnKey,
    value: entry.names.join(" / "),
  }));
  const activeAssignments = assignments.filter(
    (assignment) => String(assignment.state) !== "cancelled",
  );
  const requiredSlotCount = roles.reduce(
    (total, role) => total + Number(role.positions_per_service ?? 1),
    0,
  );
  const gapCount = serviceIds.reduce((total, serviceId) =>
    total + Math.max(
      0,
      requiredSlotCount - activeAssignments.filter(
        (assignment) => String(assignment.service_id) === serviceId,
      ).length,
    ), 0);
  const unlinkedAssignees = [...new Map(
    activeAssignments
      .filter((assignment) => !assignment.user_id)
      .map((assignment) => [String(assignment.roster_entry_id), {
        rosterEntryId: String(assignment.roster_entry_id),
        displayName: String(assignment.display_name),
      }]),
  ).values()];
  const unlinkedCount = unlinkedAssignees.length;
  return {
    assignments,
    expectedAssignmentFacts: assignments.map((assignment) => ({
      id: String(assignment.id),
      serviceId: String(assignment.service_id),
      dutyRoleId: String(assignment.duty_role_id),
      rosterEntryId: String(assignment.roster_entry_id),
      position: Number(assignment.position),
      state: String(assignment.state),
    })),
    changes,
    previewFacts: [
      ...assignments.map((assignment) => ({
        id: String(assignment.id),
        serviceId: String(assignment.service_id),
        dutyRoleId: String(assignment.duty_role_id),
        rosterEntryId: String(assignment.roster_entry_id),
        position: Number(assignment.position),
        state: String(assignment.state),
      })),
      ...changes.map((change) => ({ ...change })),
    ],
    assignmentIds: pending.map((row) => String(row.id)),
    draftAssignmentIds: pending
      .filter((row) => String(row.state) === "draft")
      .map((row) => String(row.id)),
    cancelledAssignmentIds: pending
      .filter((row) => String(row.state) === "cancelled")
      .map((row) => String(row.id)),
    serviceIds,
    affectedServices: services
      .map((service) => ({
        id: String(service.id),
        serviceDate: dateOnly(service.service_date),
        name: String(service.name),
        localStartTime: String(service.local_start_time),
      }))
      .sort((left, right) => left.serviceDate.localeCompare(right.serviceDate)),
    gapCount,
    unlinkedCount,
    unlinkedAssignees,
  };
}

export async function previewWorshipPublish(
  actor: PartnerActor,
  departmentId: string,
  options: {
    db?: PartnerSql;
    gateway?: WorshipGoogleSheetsGateway;
  } = {},
) {
  const db = options.db ?? getPartnerDb();
  await requireCoordinator(actor, departmentId, db);
  await confirmedRoster(db, actor.user.id, departmentId);
  const snapshot = await readCanonicalWorshipSheet({
    gateway: options.gateway ?? defaultGateway(),
    scheduleSheetTitle: scheduleSheetTitle(),
  });
  const manifest = await publishManifest(db, departmentId, snapshot);
  const ownedColumnKeys = snapshot.roles
    .filter(
      (role) =>
        role.departmentId === departmentId && role.status === "active",
    )
    .map((role) => role.columnKey);
  const validation = validateWorshipSheetOwnedPatch({
    contract: snapshot.contract,
    currentRevision: snapshot.revision,
    ownedColumnKeys,
    knownRowKeys: [...snapshot.rowNumberByKey.keys()],
    patch: { baseRevision: snapshot.revision, changes: manifest.changes },
  });
  if (!validation.valid) {
    throw new WorshipDataError(
      "invalid_publish_patch",
      validation.errors[0]?.message ?? "The Sheet update is invalid.",
      409,
    );
  }
  return {
    departmentId,
    expectedRevision: snapshot.revision,
    assignmentCount: manifest.assignmentIds.length,
    serviceCount: manifest.serviceIds.length,
    affectedServices: manifest.affectedServices,
    gapCount: manifest.gapCount,
    unlinkedCount: manifest.unlinkedCount,
    unlinkedAssignees: manifest.unlinkedAssignees,
    warningsRequireAcknowledgement: manifest.gapCount > 0 || manifest.unlinkedCount > 0,
    changes: validation.normalizedChanges,
    previewToken: publishPreviewToken(
      departmentId,
      snapshot.revision,
      manifest.previewFacts,
    ),
  };
}

export async function publishWorshipDepartment(
  actor: PartnerActor,
  input: Record<string, unknown>,
  options: {
    db?: PartnerSql;
    gateway?: WorshipGoogleSheetsGateway;
  } = {},
) {
  const db = options.db ?? getPartnerDb();
  const departmentId = id(input.departmentId, "department");
  const expectedRevision = text(
    input.expectedRevision,
    "Expected Sheet revision",
    10,
    100,
  );
  const reviewedPreviewToken = text(
    input.previewToken,
    "Reviewed publish preview",
    20,
    200,
  );
  await requireCoordinator(actor, departmentId, db);
  await confirmedRoster(db, actor.user.id, departmentId);
  const gateway = options.gateway ?? defaultGateway();
  const snapshot = await readCanonicalWorshipSheet({
    gateway,
    scheduleSheetTitle: scheduleSheetTitle(),
  });
  if (snapshot.revision !== expectedRevision) {
    throw new WorshipDataError(
      "sheet_revision_conflict",
      "The Sheet changed. Refresh this draft before publishing.",
      409,
    );
  }
  const manifest = await publishManifest(db, departmentId, snapshot);
  if (
    (manifest.gapCount > 0 || manifest.unlinkedCount > 0) &&
    input.warningAcknowledged !== true
  ) {
    throw new WorshipDataError(
      "publish_warning_not_acknowledged",
      "Review and acknowledge the open duties and unlinked roster names before publishing.",
      409,
    );
  }
  const ownedColumnKeys = snapshot.roles
    .filter(
      (role) =>
        role.departmentId === departmentId && role.status === "active",
    )
    .map((role) => role.columnKey);
  const validation = validateWorshipSheetOwnedPatch({
    contract: snapshot.contract,
    currentRevision: snapshot.revision,
    ownedColumnKeys,
    knownRowKeys: [...snapshot.rowNumberByKey.keys()],
    patch: { baseRevision: expectedRevision, changes: manifest.changes },
  });
  if (!validation.valid) {
    throw new WorshipDataError(
      "invalid_publish_patch",
      validation.errors[0]?.message ?? "The Sheet update is invalid.",
      409,
    );
  }
  const currentPreviewToken = publishPreviewToken(
    departmentId,
    expectedRevision,
    manifest.previewFacts,
  );
  if (currentPreviewToken !== reviewedPreviewToken) {
    throw new WorshipDataError(
      "publish_preview_stale",
      "An assignment changed after review. Refresh the publish preview.",
      409,
    );
  }
  const batchId = newId("wpub");
  const requestedAt = new Date().toISOString();
  await db.transaction(async (tx) => {
    await confirmedRoster(tx, actor.user.id, departmentId);
    await tx.run(
      `INSERT INTO worship_publish_batches
        (id, department_id, state, expected_sheet_revision, write_manifest,
         requested_by_user_id, requested_at)
       VALUES (?, ?, 'writing', ?, ?::JSONB, ?, ?)`,
      [
        batchId,
        departmentId,
        expectedRevision,
        JSON.stringify({
          previewToken: reviewedPreviewToken,
          assignmentIds: manifest.assignmentIds,
          serviceIds: manifest.serviceIds,
          changes: validation.normalizedChanges,
        }),
        actor.user.id,
        requestedAt,
      ],
    );
  });
  let verifiedWrite:
    | Awaited<ReturnType<typeof applyDepartmentOwnedWorshipSheetPatch>>
    | undefined;
  try {
    const appliedWrite = await applyDepartmentOwnedWorshipSheetPatch({
      gateway,
      scheduleSheetTitle: scheduleSheetTitle(),
      departmentId,
      patch: {
        baseRevision: expectedRevision,
        changes: validation.normalizedChanges,
      },
    });
    verifiedWrite = appliedWrite;
    // Read back outside the transaction. This is a Google Sheets HTTP round
    // trip, and the verification transaction holds the process-wide database
    // lock for its whole body under a hard deadline — spending that budget
    // waiting on Google would recycle the shared client for every other request
    // on the instance.
    //
    // Be honest about what that costs. This snapshot can be up to a full
    // transaction deadline stale by the time the transaction below commits,
    // because `lockDepartmentScheduling` may wait out a concurrent publisher on
    // the same department, and nothing reconciles a verified batch's
    // `observed_sheet_revision` afterwards. The consequence is bounded rather
    // than eliminated: any Sheet writer that landed in that window had to
    // validate its own `baseRevision` against a Sheet state that already
    // included our applied write, or `sheet-sync` would have refused it as
    // `stale_revision`. So a stale read-back can record an outdated observed
    // revision on the batch, but it cannot let an unverified write pass as
    // verified.
    const finalSheetSnapshot = await readCanonicalWorshipSheet({
      gateway,
      scheduleSheetTitle: scheduleSheetTitle(),
    });
    const verifiedAt = new Date().toISOString();
    await db.transaction(async (tx) => {
      await lockDepartmentScheduling(tx, departmentId);
      await confirmedRoster(tx, actor.user.id, departmentId);
      const finalSheetMatches =
        finalSheetSnapshot.revision === appliedWrite.observedRevision &&
        validation.normalizedChanges.every((change) => {
          const observed = finalSheetSnapshot.rows.find(
            (row) => row.rowKey === change.rowKey,
          )?.values[change.columnKey];
          return String(observed ?? "") === String(change.value ?? "");
        });
      if (!finalSheetMatches) {
        throw new WorshipDataError(
          "sheet_revision_conflict",
          "The Sheet changed while publishing. Refresh before trying again.",
          409,
        );
      }
      const lockedAssignments = await tx.all<Row>(
        `SELECT assignment.id, assignment.service_id,
                assignment.duty_role_id, assignment.roster_entry_id,
                assignment.position, assignment.state
           FROM worship_assignments assignment
           JOIN worship_duty_roles role ON role.id = assignment.duty_role_id
          WHERE role.department_id = ?
            AND assignment.service_id = ANY(?::TEXT[])
            AND (
              assignment.state IN ('draft', 'published', 'change_requested')
              OR (
                assignment.state = 'cancelled'
                AND assignment.publish_batch_id IS NULL
              )
            )
            AND NOT (
              assignment.state = 'change_requested'
              AND assignment.replaced_by_assignment_id IS NOT NULL
            )
          ORDER BY assignment.id
          FOR UPDATE`,
        [departmentId, manifest.serviceIds],
      );
      const lockedFacts = lockedAssignments.map((assignment) => ({
        id: String(assignment.id),
        serviceId: String(assignment.service_id),
        dutyRoleId: String(assignment.duty_role_id),
        rosterEntryId: String(assignment.roster_entry_id),
        position: Number(assignment.position),
        state: String(assignment.state),
      })).sort((left, right) => left.id.localeCompare(right.id));
      const expectedFacts = [...manifest.expectedAssignmentFacts]
        .sort((left, right) => left.id.localeCompare(right.id));
      if (JSON.stringify(lockedFacts) !== JSON.stringify(expectedFacts)) {
        throw new WorshipDataError(
          "publish_manifest_conflict",
          "An assignment changed while publishing. Reconcile the Sheet before trying again.",
          409,
        );
      }
      const batch = await tx.get<Row>(
        `SELECT state FROM worship_publish_batches WHERE id = ? FOR UPDATE`,
        [batchId],
      );
      if (!batch || String(batch.state) !== "writing") {
        throw new WorshipDataError(
          "publish_batch_conflict",
          "This publish attempt is no longer active.",
          409,
        );
      }
      await tx.run(
        `UPDATE worship_publish_batches
            SET state = 'verified', observed_sheet_revision = ?,
                verified_by_user_id = ?, verified_at = ?,
                write_manifest = ?::JSONB
          WHERE id = ?`,
        [
          appliedWrite.observedRevision,
          actor.user.id,
          verifiedAt,
          JSON.stringify({
            assignmentCount: manifest.assignmentIds.length,
            serviceCount: manifest.serviceIds.length,
            changedCellCount: validation.normalizedChanges.length,
            previewToken: reviewedPreviewToken,
            expectedRevision,
            observedRevision: appliedWrite.observedRevision,
          }),
          batchId,
        ],
      );
      await tx.run(
        `UPDATE worship_assignments
            SET state = 'published', publish_batch_id = ?,
                updated_by_user_id = ?, updated_at = ?
          WHERE id = ANY(?::TEXT[]) AND state = 'draft'`,
        [batchId, actor.user.id, verifiedAt, manifest.draftAssignmentIds],
      );
      const replacementTargets = [
        ...manifest.draftAssignmentIds,
        ...manifest.cancelledAssignmentIds,
      ];
      await tx.run(
        `UPDATE worship_assignments original
            SET state = 'replaced', publish_batch_id = ?,
                updated_by_user_id = ?, updated_at = ?
          WHERE original.state = 'change_requested'
            AND original.replaced_by_assignment_id = ANY(?::TEXT[])`,
        [batchId, actor.user.id, verifiedAt, replacementTargets],
      );
      await tx.run(
        `UPDATE worship_song_plans plan
            SET presider_assignment_id = original.replaced_by_assignment_id,
                version = version + 1, updated_at = ?
           FROM worship_assignments original
          WHERE plan.presider_assignment_id = original.id
            AND original.state = 'replaced'
            AND original.replaced_by_assignment_id = ANY(?::TEXT[])`,
        [verifiedAt, manifest.draftAssignmentIds],
      );
      await tx.run(
        `INSERT INTO worship_notifications
          (id, recipient_user_id, notification_type, service_id,
           assignment_id, actor_user_id, dedupe_key, push_state,
           push_not_before, created_at)
         SELECT
           'wntf_' || md5(assignment.id || ':' || ?),
           roster.user_id,
           'assignment_published',
           assignment.service_id,
           assignment.id,
           ?,
           'assignment-published:' || assignment.id || ':' || ?,
           'queued',
           ?,
           ?
         FROM worship_assignments assignment
         JOIN worship_roster_entries roster
           ON roster.id = assignment.roster_entry_id
        WHERE assignment.id = ANY(?::TEXT[])
          AND roster.user_id IS NOT NULL
        ON CONFLICT (recipient_user_id, dedupe_key) DO NOTHING`,
        [
          batchId,
          actor.user.id,
          batchId,
          verifiedAt,
          verifiedAt,
          manifest.draftAssignmentIds,
        ],
      );
      await tx.run(
        `INSERT INTO worship_notifications
          (id, recipient_user_id, notification_type, service_id,
           assignment_id, actor_user_id, dedupe_key, push_state,
           push_not_before, created_at)
         SELECT
           'wntf_' || md5(assignment.id || ':cancelled:' || ?),
           roster.user_id,
           'assignment_changed',
           assignment.service_id,
           assignment.id,
           ?,
           'assignment-cancelled:' || assignment.id || ':' || ?,
           'queued',
           ?,
           ?
         FROM worship_assignments assignment
         JOIN worship_roster_entries roster
           ON roster.id = assignment.roster_entry_id
        WHERE assignment.id = ANY(?::TEXT[])
          AND assignment.state = 'cancelled'
          AND roster.user_id IS NOT NULL
        ON CONFLICT (recipient_user_id, dedupe_key) DO NOTHING`,
        [
          batchId,
          actor.user.id,
          batchId,
          verifiedAt,
          verifiedAt,
          manifest.cancelledAssignmentIds,
        ],
      );
      await tx.run(
        `UPDATE worship_assignments
            SET publish_batch_id = ?, updated_by_user_id = ?, updated_at = ?
          WHERE id = ANY(?::TEXT[]) AND state = 'cancelled'`,
        [
          batchId,
          actor.user.id,
          verifiedAt,
          manifest.cancelledAssignmentIds,
        ],
      );
      await tx.run(
        `UPDATE worship_services
            SET state = 'published', sheet_revision = ?,
                published_at = ?, published_by_user_id = ?, updated_at = ?
          WHERE id = ANY(?::TEXT[])`,
        [
          appliedWrite.observedRevision,
          verifiedAt,
          actor.user.id,
          verifiedAt,
          manifest.serviceIds,
        ],
      );
      const resolvedRequests = manifest.draftAssignmentIds.length
        ? await tx.all<Row>(
            `UPDATE worship_change_requests request
                SET workflow_state = 'resolved', resolved_publish_batch_id = ?,
                    member_visible_reason = 'replacement_published',
                    reviewed_at = COALESCE(request.reviewed_at, ?)
              WHERE request.workflow_state = 'replacement_prepared'
                AND request.replacement_assignment_id = ANY(?::TEXT[])
              RETURNING request.id, request.assignment_id,
                        request.requested_by_user_id`,
            [batchId, verifiedAt, manifest.draftAssignmentIds],
          )
        : [];
      for (const request of resolvedRequests) {
        await tx.run(
          `INSERT INTO worship_notifications
            (id, recipient_user_id, notification_type, assignment_id,
             actor_user_id, dedupe_key, push_state, push_not_before, created_at)
           VALUES (?, ?, 'change_request_update', ?, ?, ?, 'queued', ?, ?)
           ON CONFLICT(recipient_user_id, dedupe_key) DO NOTHING`,
          [
            newId("wntf"),
            request.requested_by_user_id,
            request.assignment_id,
            actor.user.id,
            `change-request-resolved:${String(request.id)}:${batchId}`,
            verifiedAt,
            verifiedAt,
          ],
        );
      }
      await audit(tx, {
        actorUserId: actor.user.id,
        departmentId,
        action: "department_schedule_published",
        resourceType: "publish_batch",
        resourceId: batchId,
        after: {
          assignmentIds: manifest.assignmentIds,
          serviceIds: manifest.serviceIds,
          expectedRevision,
          observedRevision: appliedWrite.observedRevision,
          resolvedChangeRequestIds: resolvedRequests.map((request) => String(request.id)),
        },
      });
    });
    return {
      batchId,
      state: "verified",
      publishedAssignmentCount: manifest.assignmentIds.length,
      observedRevision: appliedWrite.observedRevision,
    };
  } catch (error) {
    let compensationVerified = false;
    if (verifiedWrite) {
      const reverseChanges = validation.normalizedChanges.map((change) => ({
        rowKey: change.rowKey,
        columnKey: change.columnKey,
        value:
          snapshot.rows.find((row) => row.rowKey === change.rowKey)?.values[
            change.columnKey
          ] ?? "",
      }));
      try {
        await applyDepartmentOwnedWorshipSheetPatch({
          gateway,
          scheduleSheetTitle: scheduleSheetTitle(),
          departmentId,
          patch: {
            baseRevision: verifiedWrite.observedRevision,
            changes: reverseChanges,
          },
        });
        compensationVerified = true;
      } catch {
        compensationVerified = false;
      }
    }
    const rollbackVerified =
      compensationVerified ||
      error instanceof WorshipSheetSyncError &&
      error.code === "write_failed_rolled_back";
    const stale =
      error instanceof WorshipSheetSyncError &&
      error.code === "stale_revision";
    await db.run(
      `UPDATE worship_publish_batches
          SET state = 'failed', error_code = ?, error_detail = ?
        WHERE id = ?`,
      [
        rollbackVerified
          ? verifiedWrite
            ? "post_write_failed_rolled_back"
            : "write_failed_rolled_back"
          : "write_failed_recovery_needed",
        error instanceof Error ? error.name.slice(0, 1000) : "UnknownError",
        batchId,
      ],
    );
    if (stale) {
      throw new WorshipDataError(
        "sheet_revision_conflict",
        "The Sheet changed. Refresh this draft before publishing.",
        409,
      );
    }
    throw new WorshipDataError(
      rollbackVerified
        ? "sheet_publish_failed"
        : "sheet_publish_recovery_needed",
      rollbackVerified
        ? "Publishing failed and the Sheet was restored. Refresh and try again."
        : "Publishing could not be verified. An administrator must compare the app and Sheet.",
      503,
    );
  }
}

export async function cancelWorshipAssignment(
  actor: PartnerActor,
  assignmentId: string,
  db: PartnerSql = getPartnerDb(),
) {
  id(assignmentId, "assignment");
  return db.transaction(async (tx) => {
    const assignment = await tx.get<Row>(
      `SELECT assignment.*, role.department_id, role.is_presider
         FROM worship_assignments assignment
         JOIN worship_duty_roles role ON role.id = assignment.duty_role_id
        WHERE assignment.id = ? FOR UPDATE`,
      [assignmentId],
    );
    if (
      !assignment ||
      ["cancelled", "replaced", "change_requested"].includes(
        String(assignment.state),
      )
    ) {
      throw new WorshipDataError(
        "assignment_not_found",
        "The editable assignment was not found.",
        404,
      );
    }
    const departmentId = String(assignment.department_id);
    await requireCoordinator(actor, departmentId, tx);
    await lockDepartmentScheduling(tx, departmentId);
    if (Boolean(assignment.is_presider)) {
      const songPlan = await tx.get<Row>(
        "SELECT id FROM worship_song_plans WHERE presider_assignment_id = ?",
        [assignmentId],
      );
      if (songPlan) {
        throw new WorshipDataError(
          "presider_replacement_required",
          "This Presider owns the song plan. Save the replacement through the change workflow so the plan stays connected.",
          409,
        );
      }
    }
    const now = new Date().toISOString();
    let cancellationId = assignmentId;
    if (String(assignment.state) === "published") {
      cancellationId = newId("wasn");
      await tx.run(
        `INSERT INTO worship_assignments
          (id, service_id, duty_role_id, roster_entry_id, position, state,
           source, source_run_id, publish_batch_id,
           availability_override_confirmation_id,
           availability_override_confirmed_at,
           availability_override_confirmed_by_user_id,
           double_duty_override_reason, created_by_user_id,
           updated_by_user_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'cancelled', ?, ?, NULL, NULL, NULL, NULL,
                 ?, ?, ?, ?, ?)`,
        [
          cancellationId,
          assignment.service_id,
          assignment.duty_role_id,
          assignment.roster_entry_id,
          assignment.position,
          assignment.source,
          assignment.source_run_id,
          assignment.double_duty_override_reason,
          actor.user.id,
          actor.user.id,
          now,
          now,
        ],
      );
      await tx.run(
        `UPDATE worship_assignments
            SET state = 'change_requested', replaced_by_assignment_id = ?,
                updated_by_user_id = ?, updated_at = ?
          WHERE id = ?`,
        [cancellationId, actor.user.id, now, assignmentId],
      );
    } else {
      await tx.run(
        `UPDATE worship_assignments
            SET state = 'cancelled', publish_batch_id = NULL,
                updated_by_user_id = ?, updated_at = ?
          WHERE id = ?`,
        [actor.user.id, now, assignmentId],
      );
    }
    await tx.run(
      `UPDATE worship_services
          SET state = CASE WHEN state = 'published' THEN 'changed' ELSE state END,
              version = version + 1, updated_at = ?
        WHERE id = ?`,
      [now, assignment.service_id],
    );
    await audit(tx, {
      actorUserId: actor.user.id,
      departmentId,
      action: "assignment_cancelled",
      resourceType: "assignment",
      resourceId: assignmentId,
      before: {
        state: assignment.state,
        rosterEntryId: assignment.roster_entry_id,
      },
      after: {
        state: "cancelled",
        cancellationId,
        requiresRepublish: true,
      },
    });
    return {
      id: cancellationId,
      state: "cancelled",
      requiresRepublish: true,
    };
  });
}

async function ownActiveWorshipAssignment(
  tx: PartnerSql,
  actor: PartnerActor,
  assignmentId: string,
): Promise<Row> {
  const assignment = await tx.get<Row>(
    `SELECT assignment.*, roster.user_id, role.department_id
       FROM worship_assignments assignment
       JOIN worship_roster_entries roster ON roster.id = assignment.roster_entry_id
       JOIN worship_duty_roles role ON role.id = assignment.duty_role_id
      WHERE assignment.id = ? FOR UPDATE`,
    [assignmentId],
  );
  if (
    !assignment ||
    !["published", "change_requested"].includes(String(assignment.state))
  ) {
    throw new WorshipDataError(
      "assignment_not_found",
      "The active published assignment was not found.",
      404,
    );
  }
  if (String(assignment.user_id ?? "") !== actor.user.id) {
    throw new WorshipDataError(
      "forbidden",
      "Only the assigned member can respond to this duty.",
      403,
    );
  }
  return assignment;
}

export async function markWorshipAssignmentSeen(
  actor: PartnerActor,
  assignmentId: string,
  db: PartnerSql = getPartnerDb(),
) {
  id(assignmentId, "assignment");
  return db.transaction(async (tx) => {
    const assignment = await ownActiveWorshipAssignment(
      tx,
      actor,
      assignmentId,
    );
    const assignmentVersion = Number(assignment.assignment_version ?? 1);
    if (
      assignment.seen_at &&
      Number(assignment.seen_version) === assignmentVersion
    ) {
      return {
        id: assignmentId,
        seenAt: iso(assignment.seen_at),
        assignmentVersion,
      };
    }
    const now = new Date().toISOString();
    await tx.run(
      `UPDATE worship_assignments
          SET seen_at = ?, seen_by_user_id = ?, seen_version = ?, updated_at = ?
        WHERE id = ?`,
      [now, actor.user.id, assignmentVersion, now, assignmentId],
    );
    await audit(tx, {
      actorUserId: actor.user.id,
      departmentId: String(assignment.department_id),
      action: "assignment_seen",
      resourceType: "assignment",
      resourceId: assignmentId,
      after: { seenAt: now, assignmentVersion },
    });
    return { id: assignmentId, seenAt: now, assignmentVersion };
  });
}

export async function confirmWorshipAssignment(
  actor: PartnerActor,
  assignmentId: string,
  db: PartnerSql = getPartnerDb(),
) {
  id(assignmentId, "assignment");
  return db.transaction(async (tx) => {
    const assignment = await ownActiveWorshipAssignment(
      tx,
      actor,
      assignmentId,
    );
    const assignmentVersion = Number(assignment.assignment_version ?? 1);
    const now = new Date().toISOString();
    await tx.run(
      `UPDATE worship_assignments
          SET seen_at = COALESCE(seen_at, ?),
              seen_by_user_id = COALESCE(seen_by_user_id, ?),
              seen_version = ?, confirmed_at = ?, confirmed_by_user_id = ?,
              confirmed_version = ?, acknowledged_at = ?,
              acknowledged_by_user_id = ?, updated_at = ?
        WHERE id = ?`,
      [
        now,
        actor.user.id,
        assignmentVersion,
        now,
        actor.user.id,
        assignmentVersion,
        now,
        actor.user.id,
        now,
        assignmentId,
      ],
    );
    await audit(tx, {
      actorUserId: actor.user.id,
      departmentId: String(assignment.department_id),
      action: "assignment_confirmed",
      resourceType: "assignment",
      resourceId: assignmentId,
      after: { confirmedAt: now, assignmentVersion },
    });
    await incrementWorshipUsage(tx, "confirmations");
    return {
      id: assignmentId,
      confirmedAt: now,
      acknowledgedAt: now,
      assignmentVersion,
    };
  });
}

/** Compatibility for the current UI while it transitions to Can serve. */
export function acknowledgeWorshipAssignment(
  actor: PartnerActor,
  assignmentId: string,
  db: PartnerSql = getPartnerDb(),
) {
  return confirmWorshipAssignment(actor, assignmentId, db);
}

export async function submitWorshipChangeRequest(
  actor: PartnerActor,
  assignmentId: string,
  input: Record<string, unknown>,
  db: PartnerSql = getPartnerDb(),
) {
  id(assignmentId, "assignment");
  const category = String(input.category ?? "other") as WorshipChangeRequestCategory;
  if (!["unavailable", "schedule_conflict", "emergency", "other"].includes(category)) {
    throw new WorshipDataError("invalid_request", "Choose a change-request category.", 400);
  }
  // `reason` is the compatibility input used by the current member screen.
  // The redesigned screen sends `privateNote`; neither is returned in lists.
  const privateNote = optionalText(
    input.privateNote ?? input.reason,
    "Private note",
    2_000,
  );
  return db.transaction(async (tx) => {
    const assignment = await tx.get<Row>(
      `SELECT assignment.*, roster.user_id, role.department_id
         FROM worship_assignments assignment
         JOIN worship_roster_entries roster ON roster.id = assignment.roster_entry_id
         JOIN worship_duty_roles role ON role.id = assignment.duty_role_id
        WHERE assignment.id = ? FOR UPDATE`,
      [assignmentId],
    );
    if (!assignment || String(assignment.state) !== "published") {
      throw new WorshipDataError(
        "assignment_not_found",
        "The published assignment was not found.",
        404,
      );
    }
    if (String(assignment.user_id ?? "") !== actor.user.id) {
      throw new WorshipDataError(
        "forbidden",
        "Only the assigned member can request this change.",
        403,
      );
    }
    const pending = await tx.get<Row>(
      `SELECT id FROM worship_change_requests
        WHERE assignment_id = ? AND state = 'pending'`,
      [assignmentId],
    );
    if (pending) {
      throw new WorshipDataError(
        "change_request_exists",
        "A change request is already pending for this assignment.",
        409,
      );
    }
    const requestId = newId("wcrq");
    const now = new Date().toISOString();
    const encrypted = encryptWorshipPayload(
      { category },
      `change-request:${requestId}`,
    );
    const encryptedPrivateNote = privateNote
      ? encryptWorshipPayload(
          { privateNote },
          `change-request-private:${requestId}`,
        )
      : null;
    await tx.run(
      `INSERT INTO worship_change_requests
        (id, assignment_id, requested_by_user_id, state, category, workflow_state,
         encrypted_payload,
         encryption_iv, encryption_auth_tag, encryption_key_version,
         private_note_payload, private_note_iv, private_note_auth_tag,
         private_note_key_version,
         requested_at)
       VALUES (?, ?, ?, 'pending', ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        requestId,
        assignmentId,
        actor.user.id,
        category,
        encrypted.ciphertext,
        encrypted.iv,
        encrypted.authTag,
        encrypted.keyVersion,
        encryptedPrivateNote?.ciphertext ?? null,
        encryptedPrivateNote?.iv ?? null,
        encryptedPrivateNote?.authTag ?? null,
        encryptedPrivateNote?.keyVersion ?? null,
        now,
      ],
    );
    await tx.run(
      "UPDATE worship_assignments SET state = 'change_requested', updated_at = ? WHERE id = ?",
      [now, assignmentId],
    );
    await tx.run(
      `INSERT INTO worship_notifications
        (id, recipient_user_id, notification_type, service_id, assignment_id,
         actor_user_id, dedupe_key, push_state, push_not_before, created_at)
       SELECT 'wntf_' || md5(membership.user_id || ':' || ?),
              membership.user_id, 'department_change_request',
              assignment.service_id, ?, ?,
              'department-change-request:' || ? || ':' || membership.user_id,
              'queued', ?, ?
         FROM worship_department_memberships membership
         JOIN worship_assignments assignment ON assignment.id = ?
        WHERE membership.department_id = ?
          AND membership.membership_role = 'coordinator'
          AND membership.ended_at IS NULL
       ON CONFLICT(recipient_user_id, dedupe_key) DO NOTHING`,
      [requestId, assignmentId, actor.user.id, requestId, now, now, assignmentId, assignment.department_id],
    );
    await audit(tx, {
      actorUserId: actor.user.id,
      departmentId: String(assignment.department_id),
      action: "assignment_change_requested",
      resourceType: "change_request",
      resourceId: requestId,
      after: { assignmentId, category, privateNoteProvided: privateNote !== null },
    });
    await incrementWorshipUsage(tx, "change_requests");
    return { id: requestId, assignmentId, state: "pending", requestedAt: now };
  });
}

export async function approveWorshipChangeRequest(
  actor: PartnerActor,
  requestId: string,
  input: Record<string, unknown>,
  db: PartnerSql = getPartnerDb(),
) {
  id(requestId, "change request");
  const replacementAssignmentId = id(
    input.replacementAssignmentId,
    "replacement assignment",
  );
  const expectedRosterEntryId = id(
    input.expectedRosterEntryId,
    "expected replacement member",
  );
  return db.transaction(async (tx) => {
    const request = await tx.get<Row>(
      `SELECT change_request.*, role.department_id,
              assignment.service_id AS original_service_id,
              assignment.duty_role_id AS original_duty_role_id,
              assignment.position AS original_position
         FROM worship_change_requests change_request
         JOIN worship_assignments assignment
           ON assignment.id = change_request.assignment_id
         JOIN worship_duty_roles role ON role.id = assignment.duty_role_id
        WHERE change_request.id = ? FOR UPDATE`,
      [requestId],
    );
    if (!request || String(request.state) !== "pending") {
      throw new WorshipDataError(
        "change_request_not_found",
        "The pending change request was not found.",
        404,
      );
    }
    const departmentId = String(request.department_id);
    await requireCoordinator(actor, departmentId, tx);
    await lockDepartmentScheduling(tx, departmentId);
    const replacement = await tx.get<Row>(
      `SELECT id, service_id, duty_role_id, roster_entry_id, position, state
         FROM worship_assignments WHERE id = ? FOR UPDATE`,
      [replacementAssignmentId],
    );
    if (
      !replacement ||
      String(replacement.id) === String(request.assignment_id) ||
      String(replacement.service_id) !== String(request.original_service_id) ||
      String(replacement.duty_role_id) !== String(request.original_duty_role_id) ||
      Number(replacement.position) !== Number(request.original_position) ||
      String(replacement.roster_entry_id) !== expectedRosterEntryId ||
      ["replaced", "cancelled"].includes(String(replacement.state))
    ) {
      throw new WorshipDataError(
        "replacement_required",
        "The replacement draft changed after it was selected. Review the member and try again.",
        409,
      );
    }
    const now = new Date().toISOString();
    await tx.run(
      `UPDATE worship_change_requests
          SET state = 'approved', workflow_state = 'replacement_prepared',
              replacement_assignment_id = ?,
              replacement_prepared_by_user_id = ?, replacement_prepared_at = ?,
              member_visible_reason = 'replacement_being_arranged',
              reviewed_by_user_id = ?, reviewed_at = ?
        WHERE id = ?`,
      [
        replacementAssignmentId,
        actor.user.id,
        now,
        actor.user.id,
        now,
        requestId,
      ],
    );
    await tx.run(
      `UPDATE worship_assignments
          SET replaced_by_assignment_id = ?, updated_by_user_id = ?,
              updated_at = ?
        WHERE id = ? AND state = 'change_requested'`,
      [
        replacementAssignmentId,
        actor.user.id,
        now,
        String(request.assignment_id),
      ],
    );
    await tx.run(
      `UPDATE worship_services
          SET state = 'changed', version = version + 1, updated_at = ?
        WHERE id = (
          SELECT service_id FROM worship_assignments WHERE id = ?
        )`,
      [now, replacementAssignmentId],
    );
    await tx.run(
      `INSERT INTO worship_notifications
        (id, recipient_user_id, notification_type, service_id, assignment_id,
         actor_user_id, dedupe_key, push_state, push_not_before, created_at)
       VALUES (?, ?, 'change_request_update', ?, ?, ?, ?, 'queued', ?, ?)
       ON CONFLICT(recipient_user_id, dedupe_key) DO NOTHING`,
      [
        newId("wntf"),
        request.requested_by_user_id,
        request.original_service_id,
        request.assignment_id,
        actor.user.id,
        `change-request-prepared:${requestId}`,
        now,
        now,
      ],
    );
    await audit(tx, {
      actorUserId: actor.user.id,
      departmentId,
      action: "assignment_change_approved",
      resourceType: "change_request",
      resourceId: requestId,
      after: {
        assignmentId: request.assignment_id,
        replacementAssignmentId,
        requiresRepublish: true,
      },
    });
    return {
      id: requestId,
      state: "approved",
      replacementAssignmentId,
      requiresRepublish: true,
    };
  });
}

export async function listWorshipChangeRequests(
  actor: PartnerActor,
  departmentId: string,
  db: PartnerSql = getPartnerDb(),
) {
  id(departmentId, "department");
  await requireCoordinator(actor, departmentId, db);
  const rows = await db.all<Row>(
    `SELECT request.*, assignment.service_id, assignment.duty_role_id,
            assignment.position, service.service_date, service.local_start_time,
            role.name AS role_name, roster.display_name AS member_display_name
       FROM worship_change_requests request
       JOIN worship_assignments assignment ON assignment.id = request.assignment_id
       JOIN worship_duty_roles role ON role.id = assignment.duty_role_id
       JOIN worship_services service ON service.id = assignment.service_id
       JOIN worship_roster_entries roster ON roster.id = assignment.roster_entry_id
      WHERE role.department_id = ?
      ORDER BY CASE WHEN request.state = 'pending' THEN 0 ELSE 1 END,
               request.requested_at DESC
      LIMIT 250`,
    [departmentId],
  );
  return rows.map((row) => ({
    id: String(row.id),
    assignmentId: String(row.assignment_id),
    replacementAssignmentId: row.replacement_assignment_id
      ? String(row.replacement_assignment_id)
      : null,
    state: String(row.state),
    category: String(row.category ?? "other"),
    reason: String(row.category ?? "other").replaceAll("_", " "),
    privateNoteAvailable: Boolean(row.private_note_payload),
    workflowState: String(row.workflow_state ?? row.state),
    claimedByUserId: row.claimed_by_user_id ? String(row.claimed_by_user_id) : null,
    claimedAt: row.claimed_at ? iso(row.claimed_at) : null,
    claimExpiresAt: row.claim_expires_at ? iso(row.claim_expires_at) : null,
    claimExpired: row.claim_expires_at
      ? new Date(String(row.claim_expires_at)).getTime() <= Date.now()
      : false,
    replacementPreparedAt: row.replacement_prepared_at
      ? iso(row.replacement_prepared_at)
      : null,
    memberDisplayName: String(row.member_display_name),
    serviceId: String(row.service_id),
    serviceDate: dateOnly(row.service_date),
    localStartTime: String(row.local_start_time),
    dutyRoleId: String(row.duty_role_id),
    roleName: String(row.role_name),
    position: Number(row.position),
    requestedAt: iso(row.requested_at),
    reviewedAt: row.reviewed_at ? iso(row.reviewed_at) : null,
  }));
}

export async function claimWorshipChangeRequest(
  actor: PartnerActor,
  requestId: string,
  db: PartnerSql = getPartnerDb(),
) {
  id(requestId, "change request");
  return db.transaction(async (tx) => {
    const request = await tx.get<Row>(
      `SELECT request.*, role.department_id
         FROM worship_change_requests request
         JOIN worship_assignments assignment ON assignment.id = request.assignment_id
         JOIN worship_duty_roles role ON role.id = assignment.duty_role_id
        WHERE request.id = ? FOR UPDATE`,
      [requestId],
    );
    if (!request || !["pending", "claimed"].includes(String(request.workflow_state))) {
      throw new WorshipDataError("change_request_not_claimable", "This request no longer needs a claim.", 409);
    }
    const departmentId = String(request.department_id);
    await requireCoordinator(actor, departmentId, tx);
    const now = new Date();
    const claimedAt = now.toISOString();
    const claimExpiresAt = new Date(now.getTime() + 24 * 60 * 60_000).toISOString();
    const priorOwner = request.claimed_by_user_id ? String(request.claimed_by_user_id) : null;
    await tx.run(
      `UPDATE worship_change_requests
          SET workflow_state = 'claimed', claimed_by_user_id = ?,
              claimed_at = ?, claim_expires_at = ?
        WHERE id = ?`,
      [actor.user.id, claimedAt, claimExpiresAt, requestId],
    );
    await audit(tx, {
      actorUserId: actor.user.id,
      departmentId,
      action: priorOwner && priorOwner !== actor.user.id
        ? "change_request_claim_taken_over"
        : "change_request_claimed",
      resourceType: "change_request",
      resourceId: requestId,
      before: { claimedByUserId: priorOwner },
      after: { claimedByUserId: actor.user.id, claimExpiresAt },
    });
    return { id: requestId, claimedByUserId: actor.user.id, claimedAt, claimExpiresAt };
  });
}

export async function declineWorshipChangeRequest(
  actor: PartnerActor,
  requestId: string,
  input: Record<string, unknown> = {},
  db: PartnerSql = getPartnerDb(),
) {
  id(requestId, "change request");
  const memberVisibleNote = optionalText(
    input.memberVisibleNote,
    "Member-visible note",
    500,
  );
  const memberVisibleReason = String(input.memberVisibleReason ?? "request_not_approved");
  if (!["request_not_approved", "please_contact_coordinator"].includes(memberVisibleReason)) {
    throw new WorshipDataError("invalid_request", "Choose a valid member-visible decline reason.", 400);
  }
  return db.transaction(async (tx) => {
    const request = await tx.get<Row>(
      `SELECT request.*, role.department_id,
              assignment.replaced_by_assignment_id
         FROM worship_change_requests request
         JOIN worship_assignments assignment ON assignment.id = request.assignment_id
         JOIN worship_duty_roles role ON role.id = assignment.duty_role_id
        WHERE request.id = ? FOR UPDATE`,
      [requestId],
    );
    if (!request || String(request.state) !== "pending") {
      throw new WorshipDataError(
        "change_request_not_found",
        "The pending change request was not found.",
        404,
      );
    }
    const departmentId = String(request.department_id);
    await requireCoordinator(actor, departmentId, tx);
    const now = new Date().toISOString();
    await tx.run(
      `UPDATE worship_change_requests
          SET state = 'declined', workflow_state = 'declined',
              member_visible_reason = ?,
              member_visible_note = ?,
              reviewed_by_user_id = ?, reviewed_at = ?
        WHERE id = ?`,
      [memberVisibleReason, memberVisibleNote, actor.user.id, now, requestId],
    );
    await tx.run(
      `UPDATE worship_assignments
          SET state = 'published', replaced_by_assignment_id = NULL,
              updated_by_user_id = ?, updated_at = ?
        WHERE id = ? AND state = 'change_requested'`,
      [actor.user.id, now, request.assignment_id],
    );
    if (request.replaced_by_assignment_id) {
      await tx.run(
        `UPDATE worship_assignments
            SET state = 'cancelled', updated_by_user_id = ?, updated_at = ?
          WHERE id = ? AND state = 'draft'`,
        [
          actor.user.id,
          now,
          request.replaced_by_assignment_id,
        ],
      );
    }
    await tx.run(
      `INSERT INTO worship_notifications
        (id, recipient_user_id, notification_type, assignment_id,
         actor_user_id, dedupe_key, push_state, push_not_before, created_at)
       VALUES (?, ?, 'change_request_update', ?, ?, ?, 'queued', ?, ?)
       ON CONFLICT(recipient_user_id, dedupe_key) DO NOTHING`,
      [
        newId("wntf"),
        request.requested_by_user_id,
        request.assignment_id,
        actor.user.id,
        `change-request-declined:${requestId}`,
        now,
        now,
      ],
    );
    await audit(tx, {
      actorUserId: actor.user.id,
      departmentId,
      action: "assignment_change_declined",
      resourceType: "change_request",
      resourceId: requestId,
      after: {
        assignmentId: request.assignment_id,
        state: "declined",
        memberVisibleReason,
        memberVisibleNoteProvided: memberVisibleNote !== null,
      },
    });
    return { id: requestId, state: "declined" };
  });
}

export async function cancelWorshipChangeRequest(
  actor: PartnerActor,
  requestId: string,
  db: PartnerSql = getPartnerDb(),
) {
  id(requestId, "change request");
  return db.transaction(async (tx) => {
    const request = await tx.get<Row>(
      `SELECT request.*, roster.user_id, role.department_id,
              assignment.replaced_by_assignment_id
         FROM worship_change_requests request
         JOIN worship_assignments assignment ON assignment.id = request.assignment_id
         JOIN worship_roster_entries roster ON roster.id = assignment.roster_entry_id
         JOIN worship_duty_roles role ON role.id = assignment.duty_role_id
        WHERE request.id = ? FOR UPDATE`,
      [requestId],
    );
    if (
      !request ||
      String(request.state) !== "pending" ||
      String(request.requested_by_user_id) !== actor.user.id ||
      String(request.user_id ?? "") !== actor.user.id
    ) {
      throw new WorshipDataError(
        "change_request_not_found",
        "The pending change request was not found.",
        404,
      );
    }
    const now = new Date().toISOString();
    await tx.run(
      `UPDATE worship_change_requests
          SET state = 'cancelled', workflow_state = 'cancelled',
              member_visible_reason = 'request_cancelled', reviewed_at = ?
        WHERE id = ?`,
      [now, requestId],
    );
    await tx.run(
      `UPDATE worship_assignments
          SET state = 'published', replaced_by_assignment_id = NULL,
              updated_by_user_id = ?, updated_at = ?
        WHERE id = ? AND state = 'change_requested'`,
      [actor.user.id, now, request.assignment_id],
    );
    if (request.replaced_by_assignment_id) {
      await tx.run(
        `UPDATE worship_assignments
            SET state = 'cancelled', updated_by_user_id = ?, updated_at = ?
          WHERE id = ? AND state = 'draft'`,
        [
          actor.user.id,
          now,
          request.replaced_by_assignment_id,
        ],
      );
    }
    await audit(tx, {
      actorUserId: actor.user.id,
      departmentId: String(request.department_id),
      action: "assignment_change_cancelled",
      resourceType: "change_request",
      resourceId: requestId,
      after: { assignmentId: request.assignment_id, state: "cancelled" },
    });
    return { id: requestId, state: "cancelled" };
  });
}

interface SongItemInput {
  songKey: string;
  songTitle: string;
  selectionSource: "manual" | "rules" | "ai";
}

export function rankWorshipSongSuggestions(
  usage: readonly {
    songKey: string;
    useCount: number;
    lastUsed: string | null;
  }[],
  count: number,
) {
  const usageByKey = new Map(
    usage.map((row) => [
      row.songKey,
      { count: row.useCount, lastUsed: row.lastUsed },
    ]),
  );
  return worshipSongCatalog
    .map((song) => ({
      song,
      usage: usageByKey.get(song.id) ?? {
        count: 0,
        lastUsed: null,
      },
    }))
    .sort(
      (left, right) =>
        left.usage.count - right.usage.count ||
        String(left.usage.lastUsed ?? "").localeCompare(
          String(right.usage.lastUsed ?? ""),
        ) ||
        left.song.number.localeCompare(right.song.number),
    )
    .slice(0, count)
    .map(({ song, usage: songUsage }) => ({
      songKey: song.id,
      songTitle: `${song.number} · ${song.title}`,
      category: song.category,
      reason:
        songUsage.count === 0
          ? "Not used in retained song history"
          : `Used ${songUsage.count} time${songUsage.count === 1 ? "" : "s"}; last ${songUsage.lastUsed}`,
    }));
}

export async function suggestWorshipSongs(
  actor: PartnerActor,
  serviceId: string,
  input: Record<string, unknown>,
  db: PartnerSql = getPartnerDb(),
) {
  id(serviceId, "service");
  const requestedMode = input.mode === "ai" ? "ai" : "rules";
  const count = integer(input.count ?? 5, "Suggestion count", 1, 10);
  const assignment = await db.get<Row>(
    `SELECT roster.user_id, role.department_id
       FROM worship_assignments assignment
       JOIN worship_roster_entries roster
         ON roster.id = assignment.roster_entry_id
       JOIN worship_duty_roles role
         ON role.id = assignment.duty_role_id
      WHERE assignment.service_id = ?
        AND assignment.state NOT IN ('replaced', 'cancelled')
        AND role.is_presider = TRUE
      ORDER BY CASE WHEN assignment.state = 'published' THEN 0 ELSE 1 END,
               assignment.updated_at DESC
      LIMIT 1`,
    [serviceId],
  );
  if (!assignment) {
    throw new WorshipDataError(
      "presider_assignment_required",
      "Assign a Presider before requesting song suggestions.",
      409,
    );
  }
  const capabilities = await getWorshipCapabilities(actor.user.id, db);
  const isPresider = String(assignment.user_id ?? "") === actor.user.id;
  if (
    !isPresider &&
    !capabilities.canManageOrganization &&
    !capabilities.coordinatedDepartmentIds.includes(
      String(assignment.department_id),
    )
  ) {
    throw new WorshipDataError(
      "forbidden",
      "Only the assigned Presider or a Worship coordinator can request suggestions.",
      403,
    );
  }
  const usage = await db.all<Row>(
    `SELECT song_key, SUM(use_count)::INTEGER AS use_count,
            MAX(service_date) AS last_used
       FROM (
         SELECT song_key, use_count, service_date
           FROM worship_song_usage_history
         UNION ALL
         SELECT item.song_key, 1 AS use_count, service.service_date
           FROM worship_song_plan_items item
           JOIN worship_song_plans plan ON plan.id = item.song_plan_id
           JOIN worship_services service ON service.id = plan.service_id
          WHERE plan.service_id <> ?
       ) history
      GROUP BY song_key`,
    [serviceId],
  );
  const ranked = rankWorshipSongSuggestions(
    usage.map((row) => ({
      songKey: String(row.song_key),
      useCount: Number(row.use_count ?? 0),
      lastUsed: row.last_used ? dateOnly(row.last_used) : null,
    })),
    count,
  );
  return {
    requestedMode,
    modeUsed: "rules" as const,
    available: requestedMode === "rules",
    message:
      requestedMode === "ai"
        ? "AI assistance is not configured. Rule-based suggestions are shown instead."
        : "Suggestions favor songs used least often in retained history.",
    anonymizedConstraintFields: [] as string[],
    suggestions: ranked,
  };
}

function songItems(value: unknown): SongItemInput[] {
  if (!Array.isArray(value) || value.length > 20) {
    throw new WorshipDataError(
      "invalid_song_plan",
      "A song plan may contain up to 20 songs.",
    );
  }
  return value.map((item) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new WorshipDataError("invalid_song_plan", "Song entry is invalid.");
    }
    const row = item as Record<string, unknown>;
    const source = (row.selectionSource ?? "manual") as
      | "manual"
      | "rules"
      | "ai";
    if (!SONG_MODES.has(source)) {
      throw new WorshipDataError(
        "invalid_song_plan",
        "Song selection source is invalid.",
      );
    }
    return {
      songKey: text(row.songKey, "Song key", 1, 120),
      songTitle: text(row.songTitle, "Song title", 1, 200),
      selectionSource: source,
    };
  });
}

async function songAuthority(
  actor: PartnerActor,
  serviceId: string,
  presiderAssignmentId: string | null,
  correctionReason: string | null,
  db: PartnerSql,
): Promise<{ assisted: boolean; departmentId: string | null }> {
  const capabilities = await getWorshipCapabilities(actor.user.id, db);
  const assignment = presiderAssignmentId
    ? await db.get<Row>(
        `SELECT roster.user_id, role.department_id, role.is_presider
           FROM worship_assignments assignment
           JOIN worship_roster_entries roster ON roster.id = assignment.roster_entry_id
           JOIN worship_duty_roles role ON role.id = assignment.duty_role_id
          WHERE assignment.id = ? AND assignment.service_id = ?
            AND assignment.state NOT IN ('replaced', 'cancelled')
            AND role.is_presider = TRUE`,
        [presiderAssignmentId, serviceId],
      )
    : undefined;
  if (
    assignment?.user_id &&
    String(assignment.user_id) === actor.user.id
  ) {
    return {
      assisted: false,
      departmentId: String(assignment.department_id),
    };
  }
  const departmentId = assignment?.department_id
    ? String(assignment.department_id)
    : null;
  if (
    capabilities.canManageOrganization ||
    (departmentId &&
      capabilities.coordinatedDepartmentIds.includes(departmentId))
  ) {
    if (!correctionReason) {
      throw new WorshipDataError(
        "correction_reason_required",
        "Enter why you are assisting or correcting this song plan.",
      );
    }
    requireDepartmentCoordinator(
      capabilities,
      departmentId ?? capabilities.coordinatedDepartmentIds[0] ?? "",
    );
    return { assisted: true, departmentId };
  }
  throw new WorshipDataError(
    "forbidden",
    "Only the assigned Presider or an authorized coordinator can edit this song plan.",
    403,
  );
}

function mapSongPlan(plan: Row, items: Row[], visibility: Row[]) {
  return {
    id: String(plan.id),
    serviceId: String(plan.service_id),
    presiderAssignmentId: plan.presider_assignment_id
      ? String(plan.presider_assignment_id)
      : null,
    state: String(plan.state),
    suggestionMode: String(plan.suggestion_mode),
    visibilityMode: String(plan.visibility_mode),
    version: Number(plan.version),
    finalizedAt: plan.finalized_at ? iso(plan.finalized_at) : null,
    items: items.map((item) => ({
      id: String(item.id),
      position: Number(item.position),
      songKey: String(item.song_key),
      songTitle: String(item.song_title),
      selectionSource: String(item.selection_source),
    })),
    visibility: visibility.map((grant) => ({
      id: String(grant.id),
      subjectType: String(grant.subject_type),
      subjectId:
        grant.department_id ??
        grant.duty_role_id ??
        grant.user_id ??
        null,
    })),
    updatedAt: iso(plan.updated_at),
  };
}

export async function getWorshipSongPlan(
  actor: PartnerActor,
  serviceId: string,
  db: PartnerSql = getPartnerDb(),
) {
  id(serviceId, "service");
  const capabilities = await getWorshipCapabilities(actor.user.id, db);
  const plan = await db.get<Row>(
    "SELECT * FROM worship_song_plans WHERE service_id = ?",
    [serviceId],
  );
  if (!plan) return null;
  const presider = plan.presider_assignment_id
    ? await db.get<Row>(
          `SELECT assignment.id, role.department_id
             FROM worship_assignments assignment
             JOIN worship_roster_entries roster
               ON roster.id = assignment.roster_entry_id
             JOIN worship_duty_roles role
               ON role.id = assignment.duty_role_id
            WHERE assignment.id = ? AND roster.user_id = ?
              AND assignment.state NOT IN ('replaced', 'cancelled')
              AND role.is_presider = TRUE`,
          [plan.presider_assignment_id, actor.user.id],
        )
    : false;
  const presiderDepartment = plan.presider_assignment_id
    ? await db.get<Row>(
        `SELECT role.department_id
           FROM worship_assignments assignment
           JOIN worship_duty_roles role ON role.id = assignment.duty_role_id
          WHERE assignment.id = ? AND role.is_presider = TRUE`,
        [plan.presider_assignment_id],
      )
    : undefined;
  const isPresider = Boolean(presider);
  let allowed =
    capabilities.canManageOrganization ||
    Boolean(
      presiderDepartment?.department_id &&
      capabilities.departmentIds.includes(
        String(presiderDepartment.department_id),
      ),
    ) ||
    isPresider;
  if (String(plan.visibility_mode) === "custom" && !isPresider) {
    const visibility = await db.get<Row>(
      `SELECT grant.id
         FROM worship_song_plan_visibility grant
        WHERE grant.song_plan_id = ?
          AND (
            (grant.subject_type = 'user' AND grant.user_id = ?)
            OR
            (grant.subject_type = 'department'
              AND grant.department_id = ANY(?::TEXT[]))
            OR
            (grant.subject_type = 'duty_role' AND EXISTS (
              SELECT 1
                FROM worship_assignments assignment
                JOIN worship_roster_entries roster
                  ON roster.id = assignment.roster_entry_id
               WHERE assignment.service_id = ?
                 AND assignment.duty_role_id = grant.duty_role_id
                 AND roster.user_id = ?
                 AND assignment.state NOT IN ('cancelled', 'replaced')
            ))
          )
        LIMIT 1`,
      [
        plan.id,
        actor.user.id,
        capabilities.departmentIds,
        serviceId,
        actor.user.id,
      ],
    );
    allowed =
      capabilities.canManageOrganization ||
      Boolean(
        presiderDepartment?.department_id &&
        capabilities.coordinatedDepartmentIds.includes(
          String(presiderDepartment.department_id),
        ),
      ) ||
      Boolean(visibility);
  }
  if (!allowed) {
    throw new WorshipDataError(
      "forbidden",
      "This song plan is not shared with your account.",
      403,
    );
  }
  // Read one at a time — see the concurrency note in src/lib/db/connection.ts.
  const items = await db.all<Row>(
    "SELECT * FROM worship_song_plan_items WHERE song_plan_id = ? ORDER BY position",
    [plan.id],
  );
  const visibility = await db.all<Row>(
    "SELECT * FROM worship_song_plan_visibility WHERE song_plan_id = ? ORDER BY subject_type, id",
    [plan.id],
  );
  return mapSongPlan(plan, items, visibility);
}

export async function saveWorshipSongPlan(
  actor: PartnerActor,
  serviceId: string,
  input: Record<string, unknown>,
  db: PartnerSql = getPartnerDb(),
) {
  id(serviceId, "service");
  const items = songItems(input.items);
  const suggestionMode = (input.suggestionMode ?? "manual") as
    | "manual"
    | "rules"
    | "ai";
  if (!SONG_MODES.has(suggestionMode)) {
    throw new WorshipDataError(
      "invalid_song_plan",
      "Song suggestion mode is invalid.",
    );
  }
  const existing = await db.get<Row>(
    "SELECT * FROM worship_song_plans WHERE service_id = ?",
    [serviceId],
  );
  const presiderAssignmentId = existing?.presider_assignment_id
    ? String(existing.presider_assignment_id)
    : id(input.presiderAssignmentId, "Presider assignment");
  const correctionReason = optionalText(
    input.correctionReason,
    "Correction reason",
    500,
  );
  const authority = await songAuthority(
    actor,
    serviceId,
    presiderAssignmentId,
    correctionReason,
    db,
  );
  const expectedVersion = input.expectedVersion;
  if (
    existing &&
    (!Number.isSafeInteger(Number(expectedVersion)) ||
      Number(expectedVersion) !== Number(existing.version))
  ) {
    throw new WorshipDataError(
      "song_plan_version_conflict",
      "This song plan changed. Reopen the latest version before saving.",
      409,
    );
  }
  if (existing && String(existing.state) === "finalized") {
    throw new WorshipDataError(
      "song_plan_finalized",
      "Reopen the finalized plan before editing it.",
      409,
    );
  }
  const planId = existing ? String(existing.id) : newId("wsng");
  const version = existing ? Number(existing.version) + 1 : 1;
  const now = new Date().toISOString();
  await db.transaction(async (tx) => {
    if (existing) {
      const locked = await tx.get<Row>(
        "SELECT version, state FROM worship_song_plans WHERE id = ? FOR UPDATE",
        [planId],
      );
      if (
        !locked ||
        Number(locked.version) !== Number(existing.version) ||
        String(locked.state) === "finalized"
      ) {
        throw new WorshipDataError(
          "song_plan_version_conflict",
          "This song plan changed. Reopen the latest version before saving.",
          409,
        );
      }
      await tx.run(
        `UPDATE worship_song_plans
            SET suggestion_mode = ?, version = ?,
                last_assisted_by_user_id = ?,
                assistance_reason = ?, updated_at = ?
          WHERE id = ? AND version = ?`,
        [
          suggestionMode,
          version,
          authority.assisted ? actor.user.id : null,
          authority.assisted ? correctionReason : null,
          now,
          planId,
          Number(existing.version),
        ],
      );
      await tx.run(
        "DELETE FROM worship_song_plan_items WHERE song_plan_id = ?",
        [planId],
      );
    } else {
      await tx.run(
        `INSERT INTO worship_song_plans
          (id, service_id, presider_assignment_id, state, suggestion_mode,
           visibility_mode, version, last_assisted_by_user_id,
           assistance_reason, created_by_user_id, created_at, updated_at)
         VALUES (?, ?, ?, 'draft', ?, 'worship_team', 1, ?, ?, ?, ?, ?)`,
        [
          planId,
          serviceId,
          presiderAssignmentId,
          suggestionMode,
          authority.assisted ? actor.user.id : null,
          authority.assisted ? correctionReason : null,
          actor.user.id,
          now,
          now,
        ],
      );
    }
    for (let index = 0; index < items.length; index += 1) {
      const item = items[index];
      await tx.run(
        `INSERT INTO worship_song_plan_items
          (id, song_plan_id, position, song_key, song_title, selection_source,
           created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          newId("wsni"),
          planId,
          index + 1,
          item.songKey,
          item.songTitle,
          item.selectionSource,
          now,
        ],
      );
    }
    await audit(tx, {
      actorUserId: actor.user.id,
      departmentId: authority.departmentId,
      action: existing ? "song_plan_saved" : "song_plan_created",
      resourceType: "song_plan",
      resourceId: planId,
      after: {
        serviceId,
        version,
        suggestionMode,
        songCount: items.length,
        assisted: authority.assisted,
      },
      reason: authority.assisted ? correctionReason : null,
    });
  });
  return {
    id: planId,
    serviceId,
    state: "draft",
    version,
    suggestionMode,
    items,
  };
}

async function setWorshipSongPlanState(
  actor: PartnerActor,
  serviceId: string,
  input: Record<string, unknown>,
  state: "draft" | "finalized",
  db: PartnerSql,
) {
  id(serviceId, "service");
  const plan = await db.get<Row>(
    "SELECT * FROM worship_song_plans WHERE service_id = ?",
    [serviceId],
  );
  if (!plan) {
    throw new WorshipDataError(
      "song_plan_not_found",
      "The song plan was not found.",
      404,
    );
  }
  if (String(plan.state) === state) {
    return {
      id: String(plan.id),
      serviceId,
      state,
      version: Number(plan.version),
    };
  }
  const expectedVersion = integer(input.expectedVersion, "Version", 1, 1_000_000);
  if (expectedVersion !== Number(plan.version)) {
    throw new WorshipDataError(
      "song_plan_version_conflict",
      "This song plan changed. Reopen the latest version.",
      409,
    );
  }
  const correctionReason = optionalText(
    input.correctionReason,
    "Correction reason",
    500,
  );
  const authority = await songAuthority(
    actor,
    serviceId,
    plan.presider_assignment_id
      ? String(plan.presider_assignment_id)
      : null,
    correctionReason,
    db,
  );
  const version = expectedVersion + 1;
  const now = new Date().toISOString();
  await db.transaction(async (tx) => {
    const locked = await tx.get<Row>(
      "SELECT version, state FROM worship_song_plans WHERE id = ? FOR UPDATE",
      [plan.id],
    );
    if (!locked || Number(locked.version) !== expectedVersion) {
      throw new WorshipDataError(
        "song_plan_version_conflict",
        "This song plan changed. Reopen the latest version.",
        409,
      );
    }
    await tx.run(
      `UPDATE worship_song_plans
          SET state = ?, version = ?,
              finalized_by_user_id = ?,
              finalized_at = ?,
              last_assisted_by_user_id = ?,
              assistance_reason = ?, updated_at = ?
        WHERE id = ? AND version = ?`,
      [
        state,
        version,
        state === "finalized" ? actor.user.id : null,
        state === "finalized" ? now : null,
        authority.assisted ? actor.user.id : null,
        authority.assisted ? correctionReason : null,
        now,
        plan.id,
        expectedVersion,
      ],
    );
    await audit(tx, {
      actorUserId: actor.user.id,
      departmentId: authority.departmentId,
      action:
        state === "finalized" ? "song_plan_finalized" : "song_plan_reopened",
      resourceType: "song_plan",
      resourceId: String(plan.id),
      before: { state: plan.state, version: expectedVersion },
      after: { state, version, assisted: authority.assisted },
      reason: authority.assisted ? correctionReason : null,
    });
  });
  return { id: String(plan.id), serviceId, state, version };
}

export function finalizeWorshipSongPlan(
  actor: PartnerActor,
  serviceId: string,
  input: Record<string, unknown>,
  db: PartnerSql = getPartnerDb(),
) {
  return setWorshipSongPlanState(actor, serviceId, input, "finalized", db);
}

export function reopenWorshipSongPlan(
  actor: PartnerActor,
  serviceId: string,
  input: Record<string, unknown>,
  db: PartnerSql = getPartnerDb(),
) {
  return setWorshipSongPlanState(actor, serviceId, input, "draft", db);
}

export async function setWorshipSongPlanVisibility(
  actor: PartnerActor,
  serviceId: string,
  input: Record<string, unknown>,
  db: PartnerSql = getPartnerDb(),
) {
  id(serviceId, "service");
  await requireAdmin(actor, db);
  const plan = await db.get<Row>(
    "SELECT * FROM worship_song_plans WHERE service_id = ?",
    [serviceId],
  );
  if (!plan) {
    throw new WorshipDataError(
      "song_plan_not_found",
      "The song plan was not found.",
      404,
    );
  }
  const visibilityMode = input.visibilityMode;
  if (!["worship_team", "custom"].includes(String(visibilityMode))) {
    throw new WorshipDataError(
      "invalid_request",
      "Song-plan visibility is invalid.",
    );
  }
  const grants = Array.isArray(input.grants) ? input.grants : [];
  if (grants.length > 100) {
    throw new WorshipDataError(
      "invalid_request",
      "A song plan may have at most 100 visibility grants.",
    );
  }
  const normalized = grants.map((grant) => {
    if (!grant || typeof grant !== "object" || Array.isArray(grant)) {
      throw new WorshipDataError(
        "invalid_request",
        "Song-plan visibility grant is invalid.",
      );
    }
    const row = grant as Record<string, unknown>;
    const subjectType = String(row.subjectType);
    if (!["department", "duty_role", "user"].includes(subjectType)) {
      throw new WorshipDataError(
        "invalid_request",
        "Song-plan visibility subject is invalid.",
      );
    }
    return { subjectType, subjectId: id(row.subjectId, "visibility subject") };
  });
  const unique = new Set(
    normalized.map((grant) => `${grant.subjectType}:${grant.subjectId}`),
  );
  if (unique.size !== normalized.length) {
    throw new WorshipDataError(
      "invalid_request",
      "Remove duplicate song-plan visibility grants.",
    );
  }
  const now = new Date().toISOString();
  await db.transaction(async (tx) => {
    await tx.run(
      "DELETE FROM worship_song_plan_visibility WHERE song_plan_id = ?",
      [plan.id],
    );
    for (const grant of normalized) {
      await tx.run(
        `INSERT INTO worship_song_plan_visibility
          (id, song_plan_id, subject_type, department_id, duty_role_id,
           user_id, granted_by_user_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          newId("wvis"),
          plan.id,
          grant.subjectType,
          grant.subjectType === "department" ? grant.subjectId : null,
          grant.subjectType === "duty_role" ? grant.subjectId : null,
          grant.subjectType === "user" ? grant.subjectId : null,
          actor.user.id,
          now,
        ],
      );
    }
    await tx.run(
      `UPDATE worship_song_plans
          SET visibility_mode = ?, version = version + 1, updated_at = ?
        WHERE id = ?`,
      [visibilityMode, now, plan.id],
    );
    await audit(tx, {
      actorUserId: actor.user.id,
      action: "song_plan_visibility_updated",
      resourceType: "song_plan",
      resourceId: String(plan.id),
      after: { visibilityMode, grants: normalized },
    });
  });
  return {
    id: String(plan.id),
    visibilityMode,
    grants: normalized,
    version: Number(plan.version) + 1,
  };
}

async function rosterMergeManifest(
  db: PartnerSql,
  survivorId: string,
  duplicateId: string,
  snapshot: CanonicalWorshipSheetSnapshot,
  /**
   * The Las Vegas date that separates past duties from future ones. It feeds
   * the preview token, so a caller that computes the manifest more than once
   * must pass the same value both times: a merge running across Las Vegas
   * midnight would otherwise reclassify a same-day duty between the two and
   * fail its own revalidation.
   */
  referenceDate: string = lasVegasDate(new Date()),
) {
  const entries = await db.all<Row>(
    `SELECT id, department_id, display_name, user_id, active, archived_at
       FROM worship_roster_entries
      WHERE id = ANY(?::TEXT[])
      ORDER BY id`,
    [[survivorId, duplicateId]],
  );
  const survivor = entries.find((entry) => String(entry.id) === survivorId);
  const duplicate = entries.find((entry) => String(entry.id) === duplicateId);
  if (!survivor || !duplicate || survivorId === duplicateId) {
    throw new WorshipDataError("merge_entries_not_found", "Choose two different roster entries.", 404);
  }
  if (
    String(survivor.department_id) !== String(duplicate.department_id) ||
    !truthy(survivor.active) || !truthy(duplicate.active) ||
    survivor.archived_at || duplicate.archived_at
  ) {
    throw new WorshipDataError(
      "merge_scope_mismatch",
      "Roster entries must be active and belong to the same department.",
      409,
    );
  }
  if (
    survivor.user_id && duplicate.user_id &&
    String(survivor.user_id) !== String(duplicate.user_id)
  ) {
    throw new WorshipDataError(
      "merge_account_conflict",
      "These entries are linked to different accounts and cannot be merged.",
      409,
    );
  }
  const departmentId = String(survivor.department_id);
  const assignmentRows = await db.all<Row>(
    `SELECT assignment.id, assignment.roster_entry_id, assignment.service_id,
            assignment.duty_role_id, assignment.position, assignment.state,
            service.service_date, service.name AS service_name,
            service.sheet_row_key, role.sheet_column_key,
            roster.display_name
       FROM worship_assignments assignment
       JOIN worship_services service ON service.id = assignment.service_id
       JOIN worship_duty_roles role ON role.id = assignment.duty_role_id
       JOIN worship_roster_entries roster ON roster.id = assignment.roster_entry_id
      WHERE role.department_id = ?
        AND (
          assignment.roster_entry_id = ANY(?::TEXT[])
          OR (assignment.service_id, assignment.duty_role_id) IN (
            SELECT affected.service_id, affected.duty_role_id
              FROM worship_assignments affected
             WHERE affected.roster_entry_id = ?
               AND affected.state NOT IN ('replaced', 'cancelled')
          )
        )
      ORDER BY service.service_date, service.local_start_time,
               role.sort_order, assignment.position, assignment.id`,
    [departmentId, [survivorId, duplicateId], duplicateId],
  );
  const affectedKeys = new Set(
    assignmentRows
      .filter((row) => String(row.roster_entry_id) === duplicateId &&
        !["replaced", "cancelled"].includes(String(row.state)))
      .map((row) => `${String(row.service_id)}|${String(row.duty_role_id)}`),
  );
  const sheetCells = [...affectedKeys].flatMap((key) => {
    const rows = assignmentRows.filter((row) =>
      `${String(row.service_id)}|${String(row.duty_role_id)}` === key &&
      !["replaced", "cancelled"].includes(String(row.state)),
    );
    const first = rows[0];
    const rowKey = first?.sheet_row_key ? String(first.sheet_row_key) : "";
    const columnKey = first?.sheet_column_key ? String(first.sheet_column_key) : "";
    if (!rowKey || !columnKey || !snapshot.rowNumberByKey.has(rowKey)) return [];
    const sheetValue = snapshot.rows.find((row) => row.rowKey === rowKey)
      ?.values[columnKey];
    const beforeValue = sheetValue === null || sheetValue === undefined
      ? ""
      : String(sheetValue);
    const databaseValue = rows.map((row) => String(row.display_name)).join(" / ");
    if (beforeValue !== databaseValue) {
      throw new WorshipDataError(
        "merge_sheet_db_mismatch",
        "The Sheet and app assignments differ. Reconcile them before merging roster entries.",
        409,
      );
    }
    return [{
      serviceId: String(first.service_id),
      serviceDate: dateOnly(first.service_date),
      serviceName: String(first.service_name),
      rowKey,
      columnKey,
      beforeValue,
      afterValue: rows.map((row) =>
        String(row.roster_entry_id) === duplicateId
          ? String(survivor.display_name)
          : String(row.display_name),
      ).join(" / "),
    }];
  });
  const history = (entryId: string) => assignmentRows.filter((row) =>
    String(row.roster_entry_id) === entryId,
  );
  const facts = {
    departmentId,
    survivor: {
      id: survivorId,
      displayName: String(survivor.display_name),
      accountLinked: Boolean(survivor.user_id),
      assignmentCount: history(survivorId).length,
      pastAssignmentCount: history(survivorId).filter((row) =>
        dateOnly(row.service_date) < referenceDate,
      ).length,
    },
    duplicate: {
      id: duplicateId,
      displayName: String(duplicate.display_name),
      accountLinked: Boolean(duplicate.user_id),
      assignmentCount: history(duplicateId).length,
      pastAssignmentCount: history(duplicateId).filter((row) =>
        dateOnly(row.service_date) < referenceDate,
      ).length,
    },
    sheetCells,
  };
  return {
    ...facts,
    previewToken: createHash("sha256")
      .update(JSON.stringify({ revision: snapshot.revision, ...facts }))
      .digest("base64url"),
    expectedRevision: snapshot.revision,
    survivorRow: survivor,
    duplicateRow: duplicate,
  };
}

export async function previewWorshipRosterMerge(
  actor: PartnerActor,
  input: Record<string, unknown>,
  options: { db?: PartnerSql; gateway?: WorshipGoogleSheetsGateway } = {},
) {
  const db = options.db ?? getPartnerDb();
  await requireAdmin(actor, db);
  const survivorId = id(input.survivorId, "survivor roster entry");
  const duplicateId = id(input.duplicateId, "duplicate roster entry");
  const snapshot = await readCanonicalWorshipSheet({
    gateway: options.gateway ?? defaultGateway(),
    scheduleSheetTitle: scheduleSheetTitle(),
  });
  const manifest = await rosterMergeManifest(db, survivorId, duplicateId, snapshot);
  return {
    departmentId: manifest.departmentId,
    survivor: manifest.survivor,
    duplicate: manifest.duplicate,
    sheetCells: manifest.sheetCells,
    previewToken: manifest.previewToken,
    expectedRevision: manifest.expectedRevision,
  };
}

/**
 * Takes the row locks the merge needs. Both transactions do this: the first to
 * build a manifest nothing can change under it, the second to hold the rows
 * while it revalidates and mutates them.
 */
async function lockMergeRosterEntries(
  tx: PartnerSql,
  survivorId: string,
  duplicateId: string,
): Promise<void> {
  if (tx.dialect !== "postgres") return;
  await tx.all<Row>(
    `SELECT id FROM worship_roster_entries
      WHERE id = ANY(?::TEXT[]) ORDER BY id FOR UPDATE`,
    [[survivorId, duplicateId]],
  );
}

/**
 * The two states that make a merge impossible. Checked in both transactions:
 * the locks the first one took are released at its commit, so the second has to
 * ask again rather than trust what it saw before the Sheet was written.
 */
async function assertMergeIsStillPossible(
  tx: PartnerSql,
  survivorId: string,
  duplicateId: string,
): Promise<void> {
  const conflict = await tx.get<Row>(
    `SELECT loser.id
       FROM worship_assignments loser
       JOIN worship_assignments survivor
         ON survivor.roster_entry_id = ?
        AND survivor.service_id = loser.service_id
       LEFT JOIN worship_compatible_role_pairs pair
         ON (pair.first_role_id = loser.duty_role_id AND pair.second_role_id = survivor.duty_role_id)
         OR (pair.second_role_id = loser.duty_role_id AND pair.first_role_id = survivor.duty_role_id)
      WHERE loser.roster_entry_id = ?
        AND loser.state NOT IN ('replaced', 'cancelled')
        AND survivor.state NOT IN ('replaced', 'cancelled')
        AND pair.first_role_id IS NULL
      LIMIT 1`,
    [survivorId, duplicateId],
  );
  if (conflict) {
    throw new WorshipDataError(
      "merge_assignment_conflict",
      "The entries have incompatible duties in the same service. Resolve those duties before merging.",
      409,
    );
  }
  const accommodationConflict = await tx.get<Row>(
    `SELECT department_id FROM worship_accommodations
      WHERE roster_entry_id = ANY(?::TEXT[]) AND archived_at IS NULL
      GROUP BY department_id HAVING COUNT(*) > 1 LIMIT 1`,
    [[survivorId, duplicateId]],
  );
  if (accommodationConflict) {
    throw new WorshipDataError(
      "merge_accommodation_conflict",
      "Both entries have active scheduling accommodations. Consolidate them before merging.",
      409,
    );
  }
}

/**
 * Two transactions with the Google Sheets write between them, never inside one.
 * The Sheet patch is several HTTP round trips and each has its own timeout, so
 * holding the process-wide database lock across it would spend a transaction
 * deadline on work the database is not doing — and a trip mid-transaction tears
 * the shared client down for every other request on the instance.
 *
 * The cost of committing in between is that the `FOR UPDATE` locks release
 * while the Sheet is written, so the second transaction retakes them and
 * revalidates everything the first one checked — the same preview token against
 * the same pre-write snapshot, and both conflict checks. A mismatch there means
 * the database moved under the write, which raises `merge_preview_stale` and
 * lands on the compensating reverse patch below.
 */
export async function mergeWorshipRosterEntries(
  actor: PartnerActor,
  input: Record<string, unknown>,
  options: { db?: PartnerSql; gateway?: WorshipGoogleSheetsGateway } = {},
) {
  const db = options.db ?? getPartnerDb();
  await requireAdmin(actor, db);
  const survivorId = id(input.survivorId, "survivor roster entry");
  const duplicateId = id(input.duplicateId, "duplicate roster entry");
  const expectedRevision = text(input.expectedRevision, "expected Sheet revision", 10, 200);
  const previewToken = text(input.previewToken, "merge preview", 20, 200);
  const reason = text(input.reason, "merge reason", 4, 500);
  const gateway = options.gateway ?? defaultGateway();
  const snapshot = await readCanonicalWorshipSheet({ gateway, scheduleSheetTitle: scheduleSheetTitle() });
  if (snapshot.revision !== expectedRevision) {
    throw new WorshipDataError("sheet_revision_conflict", "The Sheet changed. Preview the merge again.", 409);
  }
  // Pinned once for both manifest computations: see `rosterMergeManifest`.
  const referenceDate = lasVegasDate(new Date());
  let appliedRevision: string | null = null;
  let reverseChanges: WorshipSheetCellPatch[] = [];
  let forwardChanges: WorshipSheetCellPatch[] = [];
  let mergeDepartmentId: string | null = null;
  try {
    const prepared = await db.transaction(async (tx) => {
      await lockMergeRosterEntries(tx, survivorId, duplicateId);
      const manifest = await rosterMergeManifest(
        tx,
        survivorId,
        duplicateId,
        snapshot,
        referenceDate,
      );
      mergeDepartmentId = manifest.departmentId;
      if (manifest.previewToken !== previewToken) {
        throw new WorshipDataError("merge_preview_stale", "Roster or assignments changed. Preview the merge again.", 409);
      }
      await assertMergeIsStillPossible(tx, survivorId, duplicateId);
      // Set before this transaction commits, so any failure from here on —
      // including one raised by the Sheet write itself — finds what the catch
      // block needs to reverse it.
      reverseChanges = manifest.sheetCells.map((cell) => ({
        rowKey: cell.rowKey,
        columnKey: cell.columnKey,
        value: cell.beforeValue,
      }));
      forwardChanges = manifest.sheetCells.map((cell) => ({
        rowKey: cell.rowKey,
        columnKey: cell.columnKey,
        value: cell.afterValue,
      }));
      return {
        departmentId: manifest.departmentId,
        changes: forwardChanges,
      };
    });

    if (prepared.changes.length) {
      const write = await applyDepartmentOwnedWorshipSheetPatch({
        gateway,
        scheduleSheetTitle: scheduleSheetTitle(),
        departmentId: prepared.departmentId,
        patch: { baseRevision: expectedRevision, changes: prepared.changes },
      });
      appliedRevision = write.observedRevision;
    } else {
      appliedRevision = expectedRevision;
    }

    return await db.transaction(async (tx) => {
      await lockMergeRosterEntries(tx, survivorId, duplicateId);
      const manifest = await rosterMergeManifest(
        tx,
        survivorId,
        duplicateId,
        snapshot,
        referenceDate,
      );
      if (manifest.previewToken !== previewToken) {
        throw new WorshipDataError("merge_preview_stale", "Roster or assignments changed. Preview the merge again.", 409);
      }
      await assertMergeIsStillPossible(tx, survivorId, duplicateId);
      const linkedUserId = manifest.survivorRow.user_id ?? manifest.duplicateRow.user_id ?? null;
      const now = new Date().toISOString();
      await tx.run(
        `UPDATE worship_roster_entries
            SET user_id = NULL, active = FALSE, archived_at = ?, archived_by_user_id = ?, updated_at = ?
          WHERE id = ?`,
        [now, actor.user.id, now, duplicateId],
      );
      await tx.run(
        `UPDATE worship_roster_entries SET user_id = ?, updated_at = ? WHERE id = ?`,
        [linkedUserId, now, survivorId],
      );
      for (const table of [
        "worship_department_memberships",
        "worship_accommodations",
        "worship_unavailability",
        "worship_invitations",
        "worship_unavailability_override_confirmations",
        "worship_unavailability_override_requests",
        "worship_assignments",
      ]) {
        await tx.run(`UPDATE ${table} SET roster_entry_id = ? WHERE roster_entry_id = ?`, [survivorId, duplicateId]);
      }
      await audit(tx, {
        actorUserId: actor.user.id,
        departmentId: manifest.departmentId,
        action: "roster_entries_merged",
        resourceType: "roster_entry",
        resourceId: survivorId,
        before: { survivorId, duplicateId },
        after: { survivorId, archivedDuplicateId: duplicateId, observedSheetRevision: appliedRevision },
        reason,
      });
      return {
        survivorId,
        archivedDuplicateId: duplicateId,
        observedRevision: appliedRevision,
        mergedAt: now,
      };
    });
  } catch (error) {
    if (appliedRevision && appliedRevision !== expectedRevision && reverseChanges.length && mergeDepartmentId) {
      try {
        // Re-read before reversing, outside any transaction — this is already
        // the failure path. `appliedRevision` can be out of date by the time we
        // get here: the transaction that failed may have queued behind other
        // work for a whole transaction deadline first, and a patch whose
        // `baseRevision` has been overtaken is refused outright, which would
        // turn a recoverable merge into a manual reconciliation.
        const current = await readCanonicalWorshipSheet({
          gateway,
          scheduleSheetTitle: scheduleSheetTitle(),
        });
        // Reverse only if every target cell still holds exactly what this merge
        // wrote. Anything else is a later legitimate edit, and undoing our
        // write on top of it would destroy someone else's.
        const stillOurs = forwardChanges.every((change) => {
          const observed = current.rows.find((row) => row.rowKey === change.rowKey)
            ?.values[change.columnKey];
          return String(observed ?? "") === String(change.value ?? "");
        });
        if (!stillOurs) {
          throw new Error("A later edit sits on the cells this merge wrote.");
        }
        await applyDepartmentOwnedWorshipSheetPatch({
          gateway,
          scheduleSheetTitle: scheduleSheetTitle(),
          departmentId: mergeDepartmentId,
          patch: { baseRevision: current.revision, changes: reverseChanges },
        });
      } catch {
        throw new WorshipDataError(
          "merge_sheet_recovery_required",
          "The roster merge stopped after the Sheet changed. An administrator must compare the Sheet and app before continuing.",
          500,
        );
      }
    }
    throw error;
  }
}

export function publishPreviewToken(
  departmentId: string,
  expectedRevision: string,
  reviewedFacts: readonly unknown[],
): string {
  const canonicalFacts = reviewedFacts
    .map((fact) => JSON.stringify(fact))
    .sort();
  return createHash("sha256")
    .update(
      JSON.stringify({
        departmentId,
        expectedRevision,
        reviewedFacts: canonicalFacts,
      }),
    )
    .digest("base64url");
}
