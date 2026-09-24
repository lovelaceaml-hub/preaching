import { newId } from "@/lib/partner/crypto";
import { getPartnerDb, type PartnerSql } from "@/lib/partner/db";
import type { PartnerActor } from "@/lib/partner/types";
import { WorshipDataError } from "../types";
import {
  type Row,
  lockDepartmentScheduling,
  text,
  id,
  integer,
  audit,
  requireCoordinator,
  activeDepartment,
  mapRoster,
} from "./shared";

const MEMBER_TITLES = new Set([
  "pastor",
  "elder",
  "missionary",
  "deacon",
  "brother",
  "sister",
]);
const MAX_CSV_BYTES = 64 * 1024;
const MAX_CSV_ROWS = 500;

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
