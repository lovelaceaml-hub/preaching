import { createHash } from "node:crypto";

import {
  WORSHIP_SHEET_SYSTEM_COLUMNS,
  buildWorshipSheetContract,
  hashWorshipSheetRevision,
  validateWorshipSheetOwnedPatch,
  type WorshipSheetCell,
  type WorshipSheetContract,
  type WorshipSheetOwnedPatch,
  type WorshipSheetPatchValidationResult,
  type WorshipSheetRow,
} from "./sheet-contract";

export const WORSHIP_SHEET_MAX_ROWS = 2_000;
export const WORSHIP_SHEET_MAX_COLUMNS = 256;
export const WORSHIP_SHEET_MAX_METADATA_ROWS = 2_000;
export const WORSHIP_SHEET_MAX_PATCH_CELLS = 500;
export const WORSHIP_SHEET_MAX_CELL_CHARACTERS = 1_000;

const METADATA_SHEET_TITLE = "_LVZION_META";
const ROLE_METADATA_HEADERS = [
  "role_id",
  "department_id",
  "column_label",
  "display_name",
  "status",
  "updated_at",
] as const;
const STABLE_ID_PATTERN = /^[a-z][a-z0-9_-]{1,127}$/;
const COLUMN_LABEL_PATTERN = /^[A-Z]{1,3}$/;
const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const TIME_PATTERN = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

export interface SheetValueRangeLike {
  range: string;
  values: Array<Array<string | number | boolean>>;
}

export interface WorshipSheetSyncGateway {
  readRanges(ranges: readonly string[]): Promise<SheetValueRangeLike[]>;
  writeRanges(data: readonly SheetValueRangeLike[]): Promise<void>;
}

export type WorshipRoleMetadataStatus = "active" | "archived";

export interface WorshipRoleColumnMetadata {
  roleId: string;
  departmentId: string;
  columnLabel: string;
  columnKey: string;
  displayName: string;
  header: string;
  status: WorshipRoleMetadataStatus;
  updatedAt: string;
  metadataRowNumber: number;
}

export interface CanonicalWorshipSheetSnapshot {
  scheduleSheetTitle: string;
  headerRevision: string;
  revision: string;
  contract: WorshipSheetContract;
  headers: string[];
  roles: WorshipRoleColumnMetadata[];
  rows: WorshipSheetRow[];
  rawRows: Array<Array<string | number | boolean>>;
  rowNumberByKey: Map<string, number>;
  metadataRows: Array<Array<string | number | boolean>>;
  nextMetadataRowNumber: number;
  maxRows: number;
}

export type WorshipSheetSyncErrorCode =
  | "invalid_sheet"
  | "sheet_too_large"
  | "invalid_metadata"
  | "stale_revision"
  | "invalid_patch"
  | "invalid_draft"
  | "verification_failed"
  | "write_failed_rolled_back"
  | "write_failed_recovery_needed";

export class WorshipSheetSyncError extends Error {
  constructor(
    readonly code: WorshipSheetSyncErrorCode,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = "WorshipSheetSyncError";
  }
}

export interface ReadCanonicalWorshipSheetInput {
  gateway: WorshipSheetSyncGateway;
  scheduleSheetTitle: string;
  maxRows?: number;
}

export interface PreviewWorshipRoleColumnInput {
  roleId: string;
  departmentId: string;
  label: string;
}

export interface WorshipRoleColumnPreview {
  roleId: string;
  departmentId: string;
  label: string;
  columnLabel: string;
  columnKey: string;
  metadataRowNumber: number;
  expectedHeaderRevision: string;
}

export interface ApplyDepartmentOwnedPatchInput {
  gateway: WorshipSheetSyncGateway;
  scheduleSheetTitle: string;
  departmentId: string;
  patch: WorshipSheetOwnedPatch;
  maxRows?: number;
}

export interface VerifiedWorshipSheetWrite {
  verified: true;
  previousRevision: string;
  observedRevision: string;
  writtenRanges: string[];
}

export type StandardServiceSlot =
  | "tuesday"
  | "saturday_morning"
  | "saturday_afternoon"
  | "saturday_evening"
  | "special";

export interface StandardServiceRowDraft {
  serviceId: string;
  serviceDate: string;
  serviceSlot: StandardServiceSlot;
  serviceName: string;
  localStartTime: string;
  timezone: "America/Los_Angeles";
  serviceState: "draft";
  revision: string | number;
}

export interface PreviewedStandardServiceRow extends StandardServiceRowDraft {
  rowNumber: number;
  range: string;
  values: Array<string | number | boolean>;
}

export interface StandardServiceRowsPreview {
  expectedRevision: string;
  scheduleSheetTitle: string;
  rows: PreviewedStandardServiceRow[];
}

export interface PreviewStandardServiceRowsInput {
  snapshot: CanonicalWorshipSheetSnapshot;
  drafts: readonly StandardServiceRowDraft[];
}

export interface WriteStandardServiceRowsInput {
  gateway: WorshipSheetSyncGateway;
  preview: StandardServiceRowsPreview;
  maxRows?: number;
}

function fail(
  code: WorshipSheetSyncErrorCode,
  message: string,
  details?: unknown,
): never {
  throw new WorshipSheetSyncError(code, message, details);
}

function validateSheetTitle(title: string): string {
  const normalized = title.trim();
  if (
    normalized.length < 1 ||
    normalized.length > 100 ||
    /[\u0000-\u001f\u007f]/.test(normalized)
  ) {
    fail("invalid_sheet", "The schedule Sheet title is invalid.");
  }
  return normalized;
}

export function escapeWorshipSheetTitle(title: string): string {
  return `'${validateSheetTitle(title).replace(/'/g, "''")}'`;
}

function requireLimit(
  value: number | undefined,
  fallback: number,
  maximum: number,
  label: string,
): number {
  const result = value ?? fallback;
  if (!Number.isSafeInteger(result) || result < 1 || result > maximum) {
    fail("sheet_too_large", `${label} must be between 1 and ${maximum}.`);
  }
  return result;
}

function columnNumber(label: string): number {
  if (!COLUMN_LABEL_PATTERN.test(label)) {
    fail("invalid_metadata", `Sheet column "${label}" is invalid.`);
  }
  return label
    .split("")
    .reduce(
      (total, character) =>
        total * 26 + character.charCodeAt(0) - "A".charCodeAt(0) + 1,
      0,
    );
}

export function worshipColumnLabel(oneBasedIndex: number): string {
  if (
    !Number.isSafeInteger(oneBasedIndex) ||
    oneBasedIndex < 1 ||
    oneBasedIndex > WORSHIP_SHEET_MAX_COLUMNS
  ) {
    fail(
      "sheet_too_large",
      `Worship Sheet columns are limited to ${WORSHIP_SHEET_MAX_COLUMNS}.`,
    );
  }
  let index = oneBasedIndex;
  let label = "";
  while (index > 0) {
    index -= 1;
    label = String.fromCharCode(65 + (index % 26)) + label;
    index = Math.floor(index / 26);
  }
  return label;
}

function stableId(value: unknown, label: string): string {
  const normalized = String(value ?? "").trim();
  if (!STABLE_ID_PATTERN.test(normalized)) {
    fail("invalid_metadata", `${label} must be a stable lowercase identifier.`);
  }
  return normalized;
}

function safeText(
  value: unknown,
  label: string,
  minimum = 1,
  maximum = 80,
): string {
  const normalized = String(value ?? "").trim();
  if (
    normalized.length < minimum ||
    normalized.length > maximum ||
    /[\u0000-\u001f\u007f]/.test(normalized)
  ) {
    fail(
      "invalid_metadata",
      `${label} must contain ${minimum} to ${maximum} safe characters.`,
    );
  }
  return normalized;
}

function isFormulaLike(value: string): boolean {
  return /^[=+\-@\t\r]/.test(value);
}

export function assertSafeWorshipSheetCell(
  value: unknown,
  label = "Sheet cell",
): asserts value is WorshipSheetCell {
  if (
    value !== null &&
    typeof value !== "string" &&
    typeof value !== "number" &&
    typeof value !== "boolean"
  ) {
    fail("invalid_sheet", `${label} must contain a primitive value.`);
  }
  if (typeof value === "number" && !Number.isFinite(value)) {
    fail("invalid_sheet", `${label} must contain a finite number.`);
  }
  if (typeof value === "string") {
    if (value.length > WORSHIP_SHEET_MAX_CELL_CHARACTERS) {
      fail(
        "sheet_too_large",
        `${label} exceeds the ${WORSHIP_SHEET_MAX_CELL_CHARACTERS}-character limit.`,
      );
    }
    if (isFormulaLike(value)) {
      fail("invalid_sheet", `${label} cannot contain formula-like text.`);
    }
  }
}

function assertReadableCell(
  value: unknown,
  label: string,
): asserts value is string | number | boolean {
  if (
    typeof value !== "string" &&
    typeof value !== "number" &&
    typeof value !== "boolean"
  ) {
    fail("invalid_sheet", `${label} contains an unsupported value.`);
  }
  if (typeof value === "number" && !Number.isFinite(value)) {
    fail("invalid_sheet", `${label} contains a non-finite number.`);
  }
  if (
    typeof value === "string" &&
    value.length > WORSHIP_SHEET_MAX_CELL_CHARACTERS
  ) {
    fail(
      "sheet_too_large",
      `${label} exceeds the ${WORSHIP_SHEET_MAX_CELL_CHARACTERS}-character limit.`,
    );
  }
}

function normalizedCell(
  value: string | number | boolean | undefined,
): WorshipSheetCell {
  return value === undefined || value === "" ? null : value;
}

function equivalentCell(
  actual: string | number | boolean | undefined,
  expected: WorshipSheetCell,
): boolean {
  const normalizedActual = normalizedCell(actual);
  const normalizedExpected = expected === "" ? null : expected;
  return (
    normalizedActual === normalizedExpected ||
    String(normalizedActual ?? "") === String(normalizedExpected ?? "")
  );
}

function equivalentRange(
  actual: Array<Array<string | number | boolean>> | undefined,
  expected: Array<Array<string | number | boolean>>,
): boolean {
  for (let rowIndex = 0; rowIndex < expected.length; rowIndex += 1) {
    const expectedRow = expected[rowIndex] ?? [];
    const actualRow = actual?.[rowIndex] ?? [];
    for (let columnIndex = 0; columnIndex < expectedRow.length; columnIndex += 1) {
      if (!equivalentCell(actualRow[columnIndex], expectedRow[columnIndex]!)) {
        return false;
      }
    }
    if (
      actualRow
        .slice(expectedRow.length)
        .some((value) => String(value ?? "") !== "")
    ) {
      return false;
    }
  }
  return (
    actual
      ?.slice(expected.length)
      .every((row) => row.every((value) => String(value ?? "") === "")) ?? true
  );
}

function semanticRevision(
  contractRevision: string,
  roles: readonly WorshipRoleColumnMetadata[],
): string {
  const metadata = roles
    .map((role) => ({
      roleId: role.roleId,
      departmentId: role.departmentId,
      columnLabel: role.columnLabel,
      status: role.status,
    }))
    .sort(
      (left, right) =>
        columnNumber(left.columnLabel) - columnNumber(right.columnLabel) ||
        left.roleId.localeCompare(right.roleId),
    );
  const digest = createHash("sha256")
    .update(JSON.stringify({ contractRevision, metadata }), "utf8")
    .digest("hex");
  return `sha256:${digest}`;
}

function validateSystemHeaders(headers: readonly string[]): void {
  for (const column of WORSHIP_SHEET_SYSTEM_COLUMNS) {
    if (headers[column.position]?.trim() !== column.header) {
      fail(
        "invalid_sheet",
        `System column ${worshipColumnLabel(column.position + 1)} must be "${column.header}".`,
      );
    }
  }
}

function parseRoleMetadata(
  metadataRows: Array<Array<string | number | boolean>>,
  headers: readonly string[],
): WorshipRoleColumnMetadata[] {
  const metadataHeader = metadataRows[0] ?? [];
  ROLE_METADATA_HEADERS.forEach((expected, index) => {
    if (String(metadataHeader[index] ?? "").trim() !== expected) {
      fail(
        "invalid_metadata",
        `Protected metadata column ${worshipColumnLabel(index + 1)} must be "${expected}".`,
      );
    }
  });

  const roles: WorshipRoleColumnMetadata[] = [];
  const roleIds = new Set<string>();
  const columns = new Set<string>();
  metadataRows.slice(1).forEach((row, index) => {
    if (row.every((value) => String(value ?? "").trim() === "")) return;
    row.forEach((cell, columnIndex) =>
      assertReadableCell(
        cell,
        `Metadata row ${index + 2}, column ${columnIndex + 1}`,
      ),
    );
    const roleId = stableId(row[0], "role_id");
    const departmentId = stableId(row[1], "department_id");
    const columnLabelValue = String(row[2] ?? "").trim().toUpperCase();
    const position = columnNumber(columnLabelValue);
    if (
      position <= WORSHIP_SHEET_SYSTEM_COLUMNS.length ||
      position > WORSHIP_SHEET_MAX_COLUMNS
    ) {
      fail(
        "invalid_metadata",
        `Role "${roleId}" points outside the bounded role-column area.`,
      );
    }
    const displayName = safeText(row[3], "display_name");
    const status = String(row[4] ?? "").trim();
    if (status !== "active" && status !== "archived") {
      fail(
        "invalid_metadata",
        `Role "${roleId}" has an unsupported metadata status.`,
      );
    }
    if (roleIds.has(roleId) || columns.has(columnLabelValue)) {
      fail(
        "invalid_metadata",
        "Protected role metadata contains a duplicate role or column mapping.",
      );
    }
    roleIds.add(roleId);
    columns.add(columnLabelValue);
    const header = String(headers[position - 1] ?? "").trim();
    if (!header) {
      fail(
        "invalid_metadata",
        `Role "${roleId}" points to a Sheet column without a header.`,
      );
    }
    roles.push({
      roleId,
      departmentId,
      columnLabel: columnLabelValue,
      // App patches use the stable role ID as their logical column key.
      // Physical A1 labels can move and are resolved only at the write edge.
      columnKey: roleId,
      displayName,
      // The live header is the display label. The stable metadata binding is
      // roleId + columnLabel, so a safe rename never changes role identity.
      header: safeText(header, "role header"),
      status,
      updatedAt: String(row[5] ?? "").trim(),
      metadataRowNumber: index + 2,
    });
  });

  const mappedColumns = new Set(roles.map((role) => role.columnLabel));
  headers
    .slice(WORSHIP_SHEET_SYSTEM_COLUMNS.length)
    .forEach((header, index) => {
      const column = worshipColumnLabel(
        WORSHIP_SHEET_SYSTEM_COLUMNS.length + index + 1,
      );
      if (header.trim() && !mappedColumns.has(column)) {
        fail(
          "invalid_metadata",
          `Role column ${column} is missing its protected stable mapping.`,
        );
      }
    });

  return roles.sort(
    (left, right) =>
      columnNumber(left.columnLabel) - columnNumber(right.columnLabel),
  );
}

function validateRawRows(
  rows: Array<Array<string | number | boolean>>,
  maximumRows: number,
): void {
  if (rows.length > maximumRows + 1) {
    fail(
      "sheet_too_large",
      `The schedule exceeds the ${maximumRows}-row synchronization limit.`,
    );
  }
  for (const [rowIndex, row] of rows.entries()) {
    if (row.length > WORSHIP_SHEET_MAX_COLUMNS) {
      fail(
        "sheet_too_large",
        `Schedule row ${rowIndex + 1} exceeds the ${WORSHIP_SHEET_MAX_COLUMNS}-column limit.`,
      );
    }
    row.forEach((cell, columnIndex) =>
      assertReadableCell(
        cell,
        `Schedule row ${rowIndex + 1}, column ${columnIndex + 1}`,
      ),
    );
  }
}

export async function readCanonicalWorshipSheet(
  input: ReadCanonicalWorshipSheetInput,
): Promise<CanonicalWorshipSheetSnapshot> {
  const scheduleSheetTitle = validateSheetTitle(input.scheduleSheetTitle);
  const maxRows = requireLimit(
    input.maxRows,
    WORSHIP_SHEET_MAX_ROWS,
    WORSHIP_SHEET_MAX_ROWS,
    "maxRows",
  );
  const scheduleRange = `${escapeWorshipSheetTitle(scheduleSheetTitle)}!A1:${worshipColumnLabel(
    WORSHIP_SHEET_MAX_COLUMNS,
  )}${maxRows + 1}`;
  const metadataRange = `${escapeWorshipSheetTitle(
    METADATA_SHEET_TITLE,
  )}!A1:F${WORSHIP_SHEET_MAX_METADATA_ROWS + 1}`;
  const [scheduleResult, metadataResult] = await input.gateway.readRanges([
    scheduleRange,
    metadataRange,
  ]);
  const rawRows = scheduleResult?.values ?? [];
  const metadataRows = metadataResult?.values ?? [];
  if (!rawRows.length) {
    fail("invalid_sheet", "The schedule Sheet needs a header row.");
  }
  if (!metadataRows.length) {
    fail(
      "invalid_metadata",
      "The protected role metadata Sheet is missing or empty.",
    );
  }
  if (metadataRows.length > WORSHIP_SHEET_MAX_METADATA_ROWS + 1) {
    fail(
      "sheet_too_large",
      `Protected role metadata exceeds ${WORSHIP_SHEET_MAX_METADATA_ROWS} rows.`,
    );
  }
  validateRawRows(rawRows, maxRows);
  validateRawRows(metadataRows, WORSHIP_SHEET_MAX_METADATA_ROWS);

  const headers = (rawRows[0] ?? []).map((value) => String(value ?? "").trim());
  if (headers.length > WORSHIP_SHEET_MAX_COLUMNS) {
    fail(
      "sheet_too_large",
      `The schedule exceeds the ${WORSHIP_SHEET_MAX_COLUMNS}-column limit.`,
    );
  }
  validateSystemHeaders(headers);
  const roles = parseRoleMetadata(metadataRows, headers);
  const contract = buildWorshipSheetContract(
    roles.map((role, position) => ({
      roleId: role.roleId,
      sheetColumnKey: role.columnKey,
      sheetHeader: role.header,
      position,
    })),
  );

  const rows: WorshipSheetRow[] = [];
  const rowNumberByKey = new Map<string, number>();
  rawRows.slice(1).forEach((rawRow, index) => {
    if (rawRow.every((value) => String(value ?? "").trim() === "")) return;
    const rowNumber = index + 2;
    const rowKey = stableId(rawRow[0], `Service ID in row ${rowNumber}`);
    if (rowNumberByKey.has(rowKey)) {
      fail("invalid_sheet", `Service ID "${rowKey}" appears more than once.`);
    }
    const values: Record<string, WorshipSheetCell> = {};
    WORSHIP_SHEET_SYSTEM_COLUMNS.forEach((column) => {
      values[column.key] = normalizedCell(rawRow[column.position]);
    });
    roles.forEach((role) => {
      values[role.columnKey] = normalizedCell(
        rawRow[columnNumber(role.columnLabel) - 1],
      );
    });
    rows.push({ rowKey, values });
    rowNumberByKey.set(rowKey, rowNumber);
  });

  let contractRevision: string;
  try {
    contractRevision = hashWorshipSheetRevision(contract, rows);
  } catch (error) {
    fail(
      "invalid_sheet",
      error instanceof Error
        ? error.message
        : "The schedule could not be revisioned safely.",
    );
  }

  const nextMetadataIndex = metadataRows
    .slice(1)
    .findIndex((row) => row.every((value) => String(value ?? "").trim() === ""));
  const nextMetadataRowNumber =
    nextMetadataIndex >= 0 ? nextMetadataIndex + 2 : metadataRows.length + 1;
  if (nextMetadataRowNumber > WORSHIP_SHEET_MAX_METADATA_ROWS + 1) {
    fail(
      "sheet_too_large",
      "The protected role metadata Sheet has no bounded space remaining.",
    );
  }

  return {
    scheduleSheetTitle,
    // Keep this compatible with the gateway's existing role-column API while
    // retaining whitespace changes in the optimistic-lock token.
    headerRevision: Buffer.from(
      JSON.stringify((rawRows[0] ?? []).map((value) => String(value ?? ""))),
    ).toString("base64url"),
    revision: semanticRevision(contractRevision, roles),
    contract,
    headers,
    roles,
    rows,
    rawRows,
    rowNumberByKey,
    metadataRows,
    nextMetadataRowNumber,
    maxRows,
  };
}

export function previewWorshipRoleColumn(
  snapshot: CanonicalWorshipSheetSnapshot,
  input: PreviewWorshipRoleColumnInput,
): WorshipRoleColumnPreview {
  const roleId = stableId(input.roleId, "roleId");
  const departmentId = stableId(input.departmentId, "departmentId");
  const label = safeText(input.label, "Role label", 2, 80);
  if (snapshot.roles.some((role) => role.roleId === roleId)) {
    fail("invalid_metadata", "This role already has a stable Sheet column.");
  }
  if (
    snapshot.headers.some(
      (header) => header.trim().toLocaleLowerCase() === label.toLocaleLowerCase(),
    )
  ) {
    fail("invalid_metadata", "A Sheet column already uses this role name.");
  }
  const columnIndex = snapshot.headers.length + 1;
  const columnLabelValue = worshipColumnLabel(columnIndex);
  return {
    roleId,
    departmentId,
    label,
    columnLabel: columnLabelValue,
    columnKey: roleId,
    metadataRowNumber: snapshot.nextMetadataRowNumber,
    expectedHeaderRevision: snapshot.headerRevision,
  };
}

function oldValueForChange(
  snapshot: CanonicalWorshipSheetSnapshot,
  rowKey: string,
  columnKey: string,
): WorshipSheetCell {
  const row = snapshot.rows.find((candidate) => candidate.rowKey === rowKey);
  return row?.values[columnKey] ?? null;
}

async function verifyExactCells(
  gateway: WorshipSheetSyncGateway,
  ranges: readonly SheetValueRangeLike[],
): Promise<boolean> {
  const observed = await gateway.readRanges(ranges.map((entry) => entry.range));
  if (observed.length !== ranges.length) return false;
  return ranges.every((expected, index) =>
    equivalentRange(observed[index]?.values, expected.values)
  );
}

async function rollbackRanges(
  gateway: WorshipSheetSyncGateway,
  rollback: readonly SheetValueRangeLike[],
  attempted: readonly SheetValueRangeLike[],
): Promise<boolean> {
  try {
    const observed = await gateway.readRanges(
      attempted.map((entry) => entry.range),
    );
    if (observed.length !== attempted.length) return false;
    const safeRollback = rollback.filter((_entry, index) =>
      equivalentRange(
        observed[index]?.values,
        attempted[index]?.values ?? [],
      )
    );
    if (safeRollback.length !== rollback.length) {
      if (safeRollback.length) await gateway.writeRanges(safeRollback);
      return false;
    }
    await gateway.writeRanges(safeRollback);
    return await verifyExactCells(gateway, safeRollback);
  } catch {
    return false;
  }
}

export async function applyDepartmentOwnedWorshipSheetPatch(
  input: ApplyDepartmentOwnedPatchInput,
): Promise<VerifiedWorshipSheetWrite & {
  validation: WorshipSheetPatchValidationResult;
}> {
  const departmentId = stableId(input.departmentId, "departmentId");
  if (
    input.patch.changes.length < 1 ||
    input.patch.changes.length > WORSHIP_SHEET_MAX_PATCH_CELLS
  ) {
    fail(
      "invalid_patch",
      `A publish must contain between 1 and ${WORSHIP_SHEET_MAX_PATCH_CELLS} cells.`,
    );
  }
  const snapshot = await readCanonicalWorshipSheet(input);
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
    patch: input.patch,
  });
  if (!validation.valid) {
    const revisionConflict = validation.errors.some(
      (error) => error.code === "revision_conflict",
    );
    fail(
      revisionConflict ? "stale_revision" : "invalid_patch",
      validation.errors[0]?.message ?? "The Sheet patch is invalid.",
      validation.errors,
    );
  }
  validation.normalizedChanges.forEach((change) =>
    assertSafeWorshipSheetCell(change.value, "Assignment value"),
  );

  const next: SheetValueRangeLike[] = [];
  const rollback: SheetValueRangeLike[] = [];
  for (const change of validation.normalizedChanges) {
    const rowNumber = snapshot.rowNumberByKey.get(change.rowKey);
    const role = snapshot.roles.find(
      (candidate) => candidate.columnKey === change.columnKey,
    );
    if (!rowNumber || !role) {
      fail("invalid_patch", "The validated Sheet patch lost its row mapping.");
    }
    const range = `${escapeWorshipSheetTitle(
      snapshot.scheduleSheetTitle,
    )}!${role.columnLabel}${rowNumber}`;
    next.push({ range, values: [[change.value ?? ""]] });
    rollback.push({
      range,
      values: [[oldValueForChange(snapshot, change.rowKey, change.columnKey) ?? ""]],
    });
  }

  try {
    await input.gateway.writeRanges(next);
    if (!(await verifyExactCells(input.gateway, next))) {
      throw new Error("The exact Sheet cells did not match the requested values.");
    }
  } catch (error) {
    const rolledBack = await rollbackRanges(input.gateway, rollback, next);
    fail(
      rolledBack
        ? "write_failed_rolled_back"
        : "write_failed_recovery_needed",
      rolledBack
        ? "The Sheet write was not verified and its previous cells were restored."
        : "The Sheet write was not verified and requires administrator reconciliation.",
      error instanceof Error ? error.name : "UnknownError",
    );
  }

  const verifiedSnapshot = await readCanonicalWorshipSheet(input);
  for (const change of validation.normalizedChanges) {
    const observed = verifiedSnapshot.rows.find(
      (row) => row.rowKey === change.rowKey,
    )?.values[change.columnKey];
    if (!equivalentCell(
      observed === null ? undefined : observed ?? undefined,
      change.value,
    )) {
      const rolledBack = await rollbackRanges(input.gateway, rollback, next);
      fail(
        rolledBack
          ? "write_failed_rolled_back"
          : "write_failed_recovery_needed",
        "The full Sheet reread did not match the requested department update.",
      );
    }
  }
  return {
    verified: true,
    previousRevision: snapshot.revision,
    observedRevision: verifiedSnapshot.revision,
    writtenRanges: next.map((entry) => entry.range),
    validation,
  };
}

function validateServiceDraft(
  draft: StandardServiceRowDraft,
): StandardServiceRowDraft {
  const serviceId = stableId(draft.serviceId, "serviceId");
  if (!ISO_DATE_PATTERN.test(draft.serviceDate)) {
    fail("invalid_draft", "Service date must use YYYY-MM-DD.");
  }
  const parsedDate = new Date(`${draft.serviceDate}T00:00:00Z`);
  if (
    Number.isNaN(parsedDate.valueOf()) ||
    parsedDate.toISOString().slice(0, 10) !== draft.serviceDate
  ) {
    fail("invalid_draft", "Service date is not a real calendar date.");
  }
  if (
    ![
      "tuesday",
      "saturday_morning",
      "saturday_afternoon",
      "saturday_evening",
      "special",
    ].includes(draft.serviceSlot)
  ) {
    fail("invalid_draft", "Service slot is invalid.");
  }
  if (!TIME_PATTERN.test(draft.localStartTime)) {
    fail("invalid_draft", "Local start time must use 24-hour HH:MM.");
  }
  const serviceName = safeText(draft.serviceName, "service name", 2, 120);
  if (draft.timezone !== "America/Los_Angeles") {
    fail("invalid_draft", "Worship services must use America/Los_Angeles.");
  }
  if (draft.serviceState !== "draft") {
    fail("invalid_draft", "Generated service rows must remain drafts.");
  }
  if (
    (typeof draft.revision !== "string" &&
      typeof draft.revision !== "number") ||
    String(draft.revision).trim().length < 1
  ) {
    fail("invalid_draft", "Service row revision is required.");
  }
  const normalized = {
    ...draft,
    serviceId,
    serviceName,
  };
  [
    normalized.serviceId,
    normalized.serviceDate,
    normalized.serviceSlot,
    normalized.serviceName,
    normalized.localStartTime,
    normalized.timezone,
    normalized.serviceState,
    normalized.revision,
  ].forEach((value) => assertSafeWorshipSheetCell(value, "Service draft value"));
  return normalized;
}

export function previewStandardWorshipServiceRows(
  input: PreviewStandardServiceRowsInput,
): StandardServiceRowsPreview {
  if (
    input.drafts.length < 1 ||
    input.drafts.length > WORSHIP_SHEET_MAX_PATCH_CELLS
  ) {
    fail(
      "invalid_draft",
      `A service preview must contain between 1 and ${WORSHIP_SHEET_MAX_PATCH_CELLS} rows.`,
    );
  }
  const drafts = input.drafts.map(validateServiceDraft);
  const ids = drafts.map((draft) => draft.serviceId);
  if (new Set(ids).size !== ids.length) {
    fail("invalid_draft", "A service preview cannot repeat a service ID.");
  }
  const serviceSlots = drafts.map(
    (draft) => `${draft.serviceDate}\u0000${draft.serviceSlot}`,
  );
  if (new Set(serviceSlots).size !== serviceSlots.length) {
    fail("invalid_draft", "A service preview cannot repeat a date and slot.");
  }
  const existingSlots = new Set(
    input.snapshot.rows.map(
      (row) =>
        `${String(row.values.service_date ?? "")}\u0000${String(
          row.values.service_slot ?? "",
        )}`,
    ),
  );
  drafts.forEach((draft) => {
    if (input.snapshot.rowNumberByKey.has(draft.serviceId)) {
      fail(
        "invalid_draft",
        `Service "${draft.serviceId}" already exists in the Sheet.`,
      );
    }
    if (existingSlots.has(`${draft.serviceDate}\u0000${draft.serviceSlot}`)) {
      fail(
        "invalid_draft",
        `A ${draft.serviceSlot} service already exists on ${draft.serviceDate}.`,
      );
    }
  });

  const availableRows: number[] = [];
  for (let rowNumber = 2; rowNumber <= input.snapshot.maxRows + 1; rowNumber += 1) {
    const row = input.snapshot.rawRows[rowNumber - 1] ?? [];
    if (row.every((value) => String(value ?? "").trim() === "")) {
      availableRows.push(rowNumber);
      if (availableRows.length === drafts.length) break;
    }
  }
  if (availableRows.length !== drafts.length) {
    fail(
      "sheet_too_large",
      "The bounded schedule range does not have enough empty service rows.",
    );
  }
  return {
    expectedRevision: input.snapshot.revision,
    scheduleSheetTitle: input.snapshot.scheduleSheetTitle,
    rows: drafts.map((draft, index) => {
      const rowNumber = availableRows[index]!;
      return {
        ...draft,
        rowNumber,
        range: `${escapeWorshipSheetTitle(
          input.snapshot.scheduleSheetTitle,
        )}!A${rowNumber}:H${rowNumber}`,
        values: [
          draft.serviceId,
          draft.serviceDate,
          draft.serviceSlot,
          draft.serviceName,
          draft.localStartTime,
          draft.timezone,
          draft.serviceState,
          draft.revision,
        ],
      };
    }),
  };
}

function sameRow(
  actual: Array<string | number | boolean> | undefined,
  expected: readonly (string | number | boolean)[],
): boolean {
  return expected.every((value, index) =>
    equivalentCell(actual?.[index], value),
  );
}

export async function writeStandardWorshipServiceRows(
  input: WriteStandardServiceRowsInput,
): Promise<VerifiedWorshipSheetWrite> {
  const snapshot = await readCanonicalWorshipSheet({
    gateway: input.gateway,
    scheduleSheetTitle: input.preview.scheduleSheetTitle,
    maxRows: input.maxRows,
  });
  if (snapshot.revision !== input.preview.expectedRevision) {
    fail(
      "stale_revision",
      "The Sheet changed after the service-row preview. Refresh and review again.",
    );
  }
  const recomputed = previewStandardWorshipServiceRows({
    snapshot,
    drafts: input.preview.rows,
  });
  if (
    recomputed.rows.length !== input.preview.rows.length ||
    recomputed.rows.some(
      (row, index) =>
        row.rowNumber !== input.preview.rows[index]?.rowNumber ||
        row.range !== input.preview.rows[index]?.range ||
        !sameRow(input.preview.rows[index]?.values, row.values),
    )
  ) {
    fail(
      "invalid_draft",
      "The service-row preview no longer matches the bounded empty rows.",
    );
  }
  const next: SheetValueRangeLike[] = recomputed.rows.map((row) => ({
    range: row.range,
    values: [row.values],
  }));
  const rollback: SheetValueRangeLike[] = recomputed.rows.map((row) => ({
    range: row.range,
    values: [["", "", "", "", "", "", "", ""]],
  }));
  try {
    await input.gateway.writeRanges(next);
    const observed = await input.gateway.readRanges(
      next.map((entry) => entry.range),
    );
    if (
      observed.length !== next.length ||
      next.some(
        (entry, index) =>
          !sameRow(observed[index]?.values?.[0], entry.values[0] ?? []),
      )
    ) {
      throw new Error("The exact service rows did not match the preview.");
    }
  } catch (error) {
    const rolledBack = await rollbackRanges(input.gateway, rollback, next);
    fail(
      rolledBack
        ? "write_failed_rolled_back"
        : "write_failed_recovery_needed",
      rolledBack
        ? "The service-row write was not verified and was restored."
        : "The service-row write was not verified and needs administrator reconciliation.",
      error instanceof Error ? error.name : "UnknownError",
    );
  }
  const verifiedSnapshot = await readCanonicalWorshipSheet({
    gateway: input.gateway,
    scheduleSheetTitle: input.preview.scheduleSheetTitle,
    maxRows: input.maxRows,
  });
  for (const row of recomputed.rows) {
    const observed = verifiedSnapshot.rows.find(
      (candidate) => candidate.rowKey === row.serviceId,
    );
    if (!observed) {
      const rolledBack = await rollbackRanges(input.gateway, rollback, next);
      fail(
        rolledBack
          ? "write_failed_rolled_back"
          : "write_failed_recovery_needed",
        "The full Sheet reread did not contain every generated service row.",
      );
    }
  }
  return {
    verified: true,
    previousRevision: snapshot.revision,
    observedRevision: verifiedSnapshot.revision,
    writtenRanges: next.map((entry) => entry.range),
  };
}
