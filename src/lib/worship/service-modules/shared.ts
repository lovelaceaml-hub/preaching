import { databaseDate as dateOnly, databaseBoolean as truthy, databaseTimestamp as iso } from "@/lib/db/row-values";
import { newId } from "@/lib/partner/crypto";
import { type PartnerSql } from "@/lib/partner/db";
import type { PartnerActor } from "@/lib/partner/types";
import { requireDepartmentCoordinator, requireWorshipAdmin } from "../authorization";
import { getWorshipCapabilities, recordWorshipAuditEvent } from "../db";
import { WorshipGoogleSheetsGateway, worshipSheetConfigFromEnv } from "../google-sheets";
import { WorshipDataError } from "../types";

export type Row = Record<string, unknown>;

const ID_PATTERN = /^[a-z]+_[a-f0-9]{32}$/;

export async function lockDepartmentScheduling(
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

export async function confirmedRoster(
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

export function text(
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

export function optionalText(
  value: unknown,
  field: string,
  max: number,
): string | null {
  if (value === null || value === undefined || value === "") return null;
  return text(value, field, 1, max);
}

export function id(value: unknown, field: string): string {
  if (typeof value !== "string" || !ID_PATTERN.test(value)) {
    throw new WorshipDataError("invalid_request", `Invalid ${field}.`);
  }
  return value;
}

export function integer(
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

export function slugify(value: string): string {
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

export function stableKey(value: string, suffix: string): string {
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

export async function requireAdmin(actor: PartnerActor, db: PartnerSql): Promise<void> {
  requireWorshipAdmin(await getWorshipCapabilities(actor.user.id, db));
}

export async function requireCoordinator(
  actor: PartnerActor,
  departmentId: string,
  db: PartnerSql,
): Promise<void> {
  requireDepartmentCoordinator(
    await getWorshipCapabilities(actor.user.id, db),
    departmentId,
  );
}

export async function activeDepartment(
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

export function mapRoster(row: Row) {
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
export async function insertWorshipDepartmentRow(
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

export function defaultGateway(): WorshipGoogleSheetsGateway {
  return new WorshipGoogleSheetsGateway(worshipSheetConfigFromEnv());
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
export async function insertWorshipDutyRoleRow(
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

/** One scheduling truth for single and bounded-weekly unavailable intervals. */
export function worshipUnavailabilityOverlapsServiceSql(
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

export function scheduleSheetTitle(): string {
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

export { dateOnly, truthy, iso };
