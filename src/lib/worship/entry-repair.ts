import { createHash } from "node:crypto";

import { newId } from "@/lib/partner/crypto";
import { getPartnerDb, type PartnerSql } from "@/lib/partner/db";
import type { PartnerActor } from "@/lib/partner/types";

import {
  getWorshipCapabilities,
  recordWorshipAuditEvent,
} from "./db";
import {
  WorshipGoogleSheetsGateway,
  worshipSheetConfigFromEnv,
  type SheetValueRange,
} from "./google-sheets";
import { requireWorshipAdmin } from "./authorization";
import {
  consumeFreshWorshipBackupReceipt,
  findFreshWorshipBackupReceipt,
} from "./backup-receipts";
import { WorshipDataError } from "./types";

export const ENTRY_REPAIR_SOURCE_TAB = "2026 Entry" as const;
export const ENTRY_REPAIR_MONTH = "2026-08" as const;
export const ENTRY_REPAIR_START_DATE = "2026-08-01" as const;
export const ENTRY_REPAIR_END_DATE_EXCLUSIVE = "2026-09-01" as const;
export const ENTRY_REPAIR_HEADER_RANGE = "'2026 Entry'!A1:U2" as const;
export const ENTRY_REPAIR_DATE_RANGE = "'2026 Entry'!B3:C2001" as const;
export const ENTRY_REPAIR_EXPECTED_SOURCE_CELL_COUNT = 248 as const;
export const ENTRY_REPAIR_EXPECTED_UNMATCHED_COUNT = 25 as const;

const MAX_SOURCE_ROWS = 2_000;
const MAX_SOURCE_COLUMNS = 21;
const REVISION_PATTERN = /^sha256:[a-f0-9]{64}$/;
const SAFE_REASON_MIN = 4;
const SAFE_REASON_MAX = 500;

export interface EntryRepairExpectedShape {
  sourceCellCount: number;
  unmatchedCount: number;
}

const LIVE_ENTRY_REPAIR_EXPECTED_SHAPE: EntryRepairExpectedShape = {
  sourceCellCount: ENTRY_REPAIR_EXPECTED_SOURCE_CELL_COUNT,
  unmatchedCount: ENTRY_REPAIR_EXPECTED_UNMATCHED_COUNT,
};

type CellValue = string | number | boolean;
type Row = Record<string, unknown>;

export interface EntryRepairReadGateway {
  readRanges(ranges: readonly string[]): Promise<SheetValueRange[]>;
}

export type EntryRepairDecision =
  | { decision: "assign"; rosterEntryId: string }
  | { decision: "leave_empty"; reason: string };

export type EntryRepairResolutionMap = Record<string, EntryRepairDecision>;

export interface EntryRepairRoleBinding {
  key: string;
  departmentName: string;
  roleName: string;
  sourceColumnHeader: string;
  sourceColumnIndex: number;
}

export interface EntryRepairRawMapping {
  cellKey: string;
  sourceRowNumber: number;
  sourceColumnLabel: string;
  sourceColumnHeader: string;
  rawValue: string;
  normalizedValue: string;
  serviceDate: string;
  serviceSlot: EntryRepairServiceSlot;
  serviceName: string;
  departmentName: string;
  roleName: string;
  roleKey: string;
  position: number;
}

export type EntryRepairServiceSlot =
  | "tuesday"
  | "saturday_morning"
  | "saturday_afternoon"
  | "saturday_evening";

export interface EntryRepairRawSource {
  sourceTab: typeof ENTRY_REPAIR_SOURCE_TAB;
  month: typeof ENTRY_REPAIR_MONTH;
  revision: string;
  headers: string[];
  mappings: EntryRepairRawMapping[];
  serviceKeys: string[];
  mediaCellCount: number;
  sourceRowCount: number;
  ignoredOutOfMonthRowCount: number;
}

export interface EntryRepairPreviewSnapshot {
  roles: Array<{
    id: string;
    departmentId: string;
    departmentName: string;
    name: string;
    positionsPerService: number;
  }>;
  roster: Array<{
    id: string;
    departmentId: string;
    displayName: string;
    active: boolean;
  }>;
  services: Array<{
    id: string;
    serviceDate: string;
    serviceSlot: string;
    name: string;
    state: string;
  }>;
  assignments: Array<{
    id: string;
    serviceId: string;
    dutyRoleId: string;
    position: number;
    rosterEntryId: string;
    displayName: string;
    state: string;
  }>;
  mediaAssignmentCount: number;
}

export interface EntryRepairRosterChoice {
  id: string;
  displayName: string;
}

export interface EntryRepairCurrentAssignment {
  id: string;
  rosterEntryId: string;
  displayName: string;
  state: string;
}

export interface EntryRepairMappingPreview extends EntryRepairRawMapping {
  status: "matched" | "unmatched";
  resolutionState: "not_needed" | "needs_resolution" | "resolved" | "leave_empty";
  departmentId: string | null;
  dutyRoleId: string | null;
  positionsPerService: number | null;
  rosterChoices: EntryRepairRosterChoice[];
  exactRosterEntryId: string | null;
  exactRosterDisplayName: string | null;
  currentAssignment: EntryRepairCurrentAssignment | null;
  proposedRosterEntryId: string | null;
  proposedDisplayName: string | null;
  proposedState: "published" | "empty" | null;
  resolution: EntryRepairDecision | null;
  blockingError: string | null;
}

export interface EntryRepairPreview {
  sourceTab: typeof ENTRY_REPAIR_SOURCE_TAB;
  month: typeof ENTRY_REPAIR_MONTH;
  expectedRevision: string;
  sourceRowCount: number;
  ignoredOutOfMonthRowCount: number;
  sourceCellCount: number;
  matchedCount: number;
  unmatchedCount: number;
  resolvedCount: number;
  leaveEmptyCount: number;
  departmentCount: number;
  serviceCount: number;
  mediaCellCount: number;
  mediaAssignmentCount: number;
  mediaEmpty: boolean;
  mappings: EntryRepairMappingPreview[];
  errors: Array<{ code: string; message: string; cellKey?: string }>;
  canApply: boolean;
  resolutions: EntryRepairResolutionMap;
}

export interface EntryRepairApplyResult {
  applied: true;
  noOp: boolean;
  observedRevision: string;
  changedAssignmentCount: number;
  insertedAssignmentCount: number;
  updatedAssignmentCount: number;
  clearedAssignmentCount: number;
  unchangedAssignmentCount: number;
  publishBatchCount: number;
}

interface SourceRowInfo {
  row: CellValue[];
  rowNumber: number;
  serviceDate: string;
  serviceSlot: EntryRepairServiceSlot;
  serviceName: string;
}

interface EntryRepairMetadata {
  roles: Array<{
    id: string;
    departmentId: string;
    departmentName: string;
    name: string;
    positionsPerService: number;
  }>;
  roster: Array<{
    id: string;
    departmentId: string;
    displayName: string;
    active: boolean;
  }>;
  departments: Set<string>;
}

interface EntryRepairServiceRow {
  id: string;
  serviceDate: string;
  serviceSlot: string;
  name: string;
  state: string;
}

interface EntryRepairAssignmentRow {
  id: string;
  serviceId: string;
  dutyRoleId: string;
  position: number;
  rosterEntryId: string;
  displayName: string;
  state: string;
}

interface EntryRepairContext {
  source: EntryRepairRawSource;
  metadata: EntryRepairMetadata;
  services: EntryRepairServiceRow[];
  assignments: EntryRepairAssignmentRow[];
  mediaAssignmentCount: number;
  preview: EntryRepairPreview;
  mappings: EntryRepairMappingPreview[];
}

const ROLE_BINDINGS: readonly Omit<EntryRepairRoleBinding, "sourceColumnIndex">[] = [
  { key: "worship:presider", departmentName: "Worship", roleName: "Presider", sourceColumnHeader: "Presider" },
  { key: "worship:sermon", departmentName: "Worship", roleName: "Sermon", sourceColumnHeader: "Sermon" },
  { key: "worship:prayer_of_thanks", departmentName: "Worship", roleName: "Prayer of Thanks", sourceColumnHeader: "Prayer of Thanks" },
  { key: "worship:closing_prayer", departmentName: "Worship", roleName: "Closing Prayer", sourceColumnHeader: "Closing Prayer" },
  { key: "usher_sisters:usher_door", departmentName: "Usher Sisters", roleName: "Usher Door", sourceColumnHeader: "Usher Door" },
  { key: "usher_sisters:usher_front", departmentName: "Usher Sisters", roleName: "Usher Front", sourceColumnHeader: "Usher Front" },
  { key: "usher_sisters:usher_back", departmentName: "Usher Sisters", roleName: "Usher Back", sourceColumnHeader: "Usher Back" },
  { key: "usher_brothers:usher_1", departmentName: "Usher Brothers", roleName: "Usher #1", sourceColumnHeader: "Usher #1" },
  { key: "usher_brothers:usher_2", departmentName: "Usher Brothers", roleName: "Usher #2", sourceColumnHeader: "Usher #2" },
  { key: "usher_brothers:lobby_security", departmentName: "Usher Brothers", roleName: "Lobby Security", sourceColumnHeader: "Lobby Security" },
  { key: "lobby:lobby_desk_1", departmentName: "Lobby", roleName: "Lobby Desk #1", sourceColumnHeader: "Lobby Desk #1" },
  { key: "lobby:lobby_desk_2", departmentName: "Lobby", roleName: "Lobby Desk #2", sourceColumnHeader: "Lobby Desk #2" },
  { key: "translation:translation_1", departmentName: "Translation", roleName: "Translation #1", sourceColumnHeader: "Translation #1" },
  { key: "translation:translation_2", departmentName: "Translation", roleName: "Translation #2", sourceColumnHeader: "Translation #2" },
  { key: "media:media_booth_1", departmentName: "Media", roleName: "Media Booth #1", sourceColumnHeader: "Media Booth #1" },
  { key: "media:media_booth_2", departmentName: "Media", roleName: "Media Booth #2", sourceColumnHeader: "Media Booth #2" },
] as const;

function asText(value: unknown): string {
  return String(value ?? "").trim();
}

/**
 * The human grid uses a merged category banner on row 1 and the actual field
 * labels on row 2. Sheets API reads preserve those rows separately, while the
 * public CSV view folds them together. Keep the same stable, suffix-matchable
 * headers without writing to or otherwise normalizing the source tab.
 */
function combineEntryRepairHeaderRows(
  headerRows: readonly (readonly unknown[])[],
): string[] {
  if (headerRows.length < 2) return (headerRows[0] ?? []).map(asText);
  const categoryRow = headerRows[0] ?? [];
  const labelRow = headerRows[1] ?? [];
  const width = Math.max(categoryRow.length, labelRow.length);
  let category = "";
  return Array.from({ length: width }, (_, index) => {
    const categoryCell = asText(categoryRow[index]);
    if (categoryCell) category = categoryCell;
    const label = asText(labelRow[index]);
    if (!label) return category;
    return category ? `${category} ${label}`.trim() : label;
  });
}

function safeJson(value: unknown): string {
  return JSON.stringify(value, (_key, item) =>
    typeof item === "undefined" ? null : item,
  );
}

export function normalizeEntryRepairName(value: string): string {
  return value
    .replace(/\./g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^([A-Za-z])\s+(?=[A-Za-z])/, "$1 ")
    .toLocaleLowerCase("en-US");
}

function columnLabel(oneBasedIndex: number): string {
  let value = oneBasedIndex;
  let result = "";
  while (value > 0) {
    value -= 1;
    result = String.fromCharCode(65 + (value % 26)) + result;
    value = Math.floor(value / 26);
  }
  return result;
}

function validIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return date.toISOString().slice(0, 10) === value;
}

function parseSourceDate(value: string): string | null {
  const match = /^(Sun|Mon|Tue|Wed|Thu|Fri|Sat),\s*([A-Za-z]{3})\s+(\d{1,2})$/i.exec(value.trim());
  if (!match) return null;
  const months: Record<string, number> = {
    jan: 1,
    feb: 2,
    mar: 3,
    apr: 4,
    may: 5,
    jun: 6,
    jul: 7,
    aug: 8,
    sep: 9,
    oct: 10,
    nov: 11,
    dec: 12,
  };
  const month = months[match[2].toLocaleLowerCase("en-US")];
  const day = Number(match[3]);
  if (!month || !Number.isInteger(day)) return null;
  const date = `2026-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  if (!validIsoDate(date)) return null;
  const weekday = new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    weekday: "short",
  }).format(new Date(`${date}T00:00:00Z`));
  if (weekday.toLocaleLowerCase("en-US") !== match[1].toLocaleLowerCase("en-US")) {
    return null;
  }
  return date;
}

const MONTH_DIVIDER_PATTERN = /^(January|February|March|April|May|June|July|August|September|October|November|December)\s+2026$/i;

function isStandaloneMonthDividerRow(
  dateText: string,
  row: readonly unknown[],
): boolean {
  return Boolean(
    MONTH_DIVIDER_PATTERN.test(dateText.trim()) &&
      row.every((value, index) => index === 1 || !asText(value)),
  );
}

function parseSlot(dateText: string, serviceText: string): EntryRepairServiceSlot | null {
  const service = serviceText.toLocaleLowerCase("en-US");
  if (dateText.startsWith("Tue,")) return service === "evening" ? "tuesday" : null;
  if (!dateText.startsWith("Sat,")) return null;
  if (service === "morning") return "saturday_morning";
  if (service === "afternoon") return "saturday_afternoon";
  if (service === "evening") return "saturday_evening";
  return null;
}

function sourceColumnIndex(headers: readonly string[], expected: string): number {
  const matches = headers.flatMap((header, index) => {
    const normalized = header.trim().toLocaleLowerCase("en-US");
    const suffix = expected.toLocaleLowerCase("en-US");
    return index > 0 && (normalized === suffix || normalized.endsWith(` ${suffix}`))
      ? [index]
      : [];
  });
  if (matches.length !== 1) {
    throw new WorshipDataError(
      "sheet_import_blocked",
      `The ${ENTRY_REPAIR_SOURCE_TAB} tab must contain exactly one ${expected} column.`,
      409,
    );
  }
  return matches[0];
}

function revisionForSource(headers: readonly string[], rows: readonly SourceRowInfo[]): string {
  const digest = createHash("sha256")
    .update(
      safeJson({
        sourceTab: ENTRY_REPAIR_SOURCE_TAB,
        month: ENTRY_REPAIR_MONTH,
        headers,
        rows: rows.map((item) => ({
          rowNumber: item.rowNumber,
          row: item.row,
          serviceDate: item.serviceDate,
          serviceSlot: item.serviceSlot,
        })),
      }),
      "utf8",
    )
    .digest("hex");
  return `sha256:${digest}`;
}

export function parseEntryRepairSource(
  rawRows: readonly (readonly CellValue[])[],
): EntryRepairRawSource {
  if (!rawRows.length) {
    throw new WorshipDataError("sheet_import_blocked", "The 2026 Entry tab is empty.", 409);
  }
  if (rawRows.length > MAX_SOURCE_ROWS + 1) {
    throw new WorshipDataError("sheet_import_blocked", "The 2026 Entry tab exceeds the bounded row limit.", 409);
  }
  const headers = rawRows[0].map(asText);
  if (headers.length > MAX_SOURCE_COLUMNS) {
    throw new WorshipDataError("sheet_import_blocked", "The 2026 Entry tab exceeds the bounded column limit.", 409);
  }
  const bindings: EntryRepairRoleBinding[] = ROLE_BINDINGS.map((binding) => ({
    ...binding,
    sourceColumnIndex: sourceColumnIndex(headers, binding.sourceColumnHeader),
  }));
  const monthRows: SourceRowInfo[] = [];
  let ignoredOutOfMonthRowCount = 0;
  const errors: string[] = [];
  const serviceKeys = new Set<string>();

  for (const [index, rawRow] of rawRows.slice(1).entries()) {
    const rowNumber = index + 2;
    if (rawRow.length > MAX_SOURCE_COLUMNS) {
      throw new WorshipDataError("sheet_import_blocked", `Source row ${rowNumber} exceeds the bounded column limit.`, 409);
    }
    const row = rawRow.map((value) => value);
    const dateText = asText(row[1]);
    if (!dateText) continue;
    const serviceText = asText(row[2]);
    if (isStandaloneMonthDividerRow(dateText, row)) continue;
    const serviceDate = parseSourceDate(dateText);
    if (!serviceDate) {
      errors.push(`Source row ${rowNumber} has an invalid date: ${dateText}.`);
      continue;
    }
    if (serviceDate < ENTRY_REPAIR_START_DATE || serviceDate >= ENTRY_REPAIR_END_DATE_EXCLUSIVE) {
      ignoredOutOfMonthRowCount += 1;
      continue;
    }
    const serviceSlot = parseSlot(dateText, serviceText);
    if (!serviceSlot) {
      errors.push(`Source row ${rowNumber} has an unsupported August service slot: ${serviceText}.`);
      continue;
    }
    const serviceName = asText(row[3]);
    const serviceKey = `${serviceDate}:${serviceSlot}`;
    if (serviceKeys.has(serviceKey)) {
      errors.push(`The August source contains duplicate service ${serviceKey}.`);
    }
    serviceKeys.add(serviceKey);
    monthRows.push({ row, rowNumber, serviceDate, serviceSlot, serviceName });
  }

  if (errors.length) {
    throw new WorshipDataError("sheet_import_blocked", errors[0], 409);
  }

  const mappings: EntryRepairRawMapping[] = [];
  let mediaCellCount = 0;
  for (const sourceRow of monthRows) {
    for (const binding of bindings) {
      const rawValue = asText(sourceRow.row[binding.sourceColumnIndex]);
      if (!rawValue) continue;
      if (binding.departmentName === "Media") mediaCellCount += 1;
      const names = rawValue
        .split(/\s+\/\s+/)
        .map((name) => name.trim())
        .filter(Boolean);
      for (const [positionIndex, name] of names.entries()) {
        const cellKey = `${sourceRow.rowNumber}:${columnLabel(binding.sourceColumnIndex + 1)}:${positionIndex + 1}`;
        mappings.push({
          cellKey,
          sourceRowNumber: sourceRow.rowNumber,
          sourceColumnLabel: columnLabel(binding.sourceColumnIndex + 1),
          sourceColumnHeader: binding.sourceColumnHeader,
          rawValue: name,
          normalizedValue: normalizeEntryRepairName(name),
          serviceDate: sourceRow.serviceDate,
          serviceSlot: sourceRow.serviceSlot,
          serviceName: sourceRow.serviceName,
          departmentName: binding.departmentName,
          roleName: binding.roleName,
          roleKey: binding.key,
          position: positionIndex + 1,
        });
      }
      const capacity = binding.sourceColumnHeader === "Media Booth #1" || binding.sourceColumnHeader === "Media Booth #2" ? 1 : 1;
      if (names.length > capacity) {
        throw new WorshipDataError(
          "sheet_import_blocked",
          `${binding.sourceColumnHeader} has more names than its configured position capacity on source row ${sourceRow.rowNumber}.`,
          409,
        );
      }
    }
  }

  const revisionRows = monthRows.slice().sort((left, right) => left.rowNumber - right.rowNumber);
  return {
    sourceTab: ENTRY_REPAIR_SOURCE_TAB,
    month: ENTRY_REPAIR_MONTH,
    revision: revisionForSource(headers, revisionRows),
    headers,
    mappings,
    serviceKeys: [...serviceKeys].sort(),
    mediaCellCount,
    sourceRowCount: monthRows.length,
    ignoredOutOfMonthRowCount,
  };
}

function defaultEntryRepairGateway(): EntryRepairReadGateway {
  return new WorshipGoogleSheetsGateway(worshipSheetConfigFromEnv());
}

function contiguousRowSpans(rows: readonly number[]): Array<[number, number]> {
  const sorted = [...new Set(rows)].sort((left, right) => left - right);
  const spans: Array<[number, number]> = [];
  for (const rowNumber of sorted) {
    const previous = spans[spans.length - 1];
    if (previous && rowNumber === previous[1] + 1) previous[1] = rowNumber;
    else spans.push([rowNumber, rowNumber]);
  }
  return spans;
}

function rowNumberFromRange(range: string): number {
  const match = /!A(\d+):U\d+$/.exec(range);
  if (!match) throw new WorshipDataError("sheet_import_blocked", "The bounded 2026 Entry range is invalid.", 409);
  return Number(match[1]);
}

export async function readEntryRepairSource(gateway: EntryRepairReadGateway): Promise<EntryRepairRawSource> {
  const [headerResult, dateResult] = await gateway.readRanges([
    ENTRY_REPAIR_HEADER_RANGE,
    ENTRY_REPAIR_DATE_RANGE,
  ]);
  const headers = combineEntryRepairHeaderRows(headerResult?.values ?? []);
  const dateRows = dateResult?.values ?? [];
  const augustRows: number[] = [];
  let ignoredOutOfMonthRowCount = 0;
  for (const [index, row] of dateRows.entries()) {
    const dateText = asText(row[0]);
    if (!dateText) continue;
    const parsedDate = parseSourceDate(dateText);
    if (parsedDate !== null) {
      if (parsedDate < ENTRY_REPAIR_START_DATE || parsedDate >= ENTRY_REPAIR_END_DATE_EXCLUSIVE) {
        ignoredOutOfMonthRowCount += 1;
      } else {
        augustRows.push(index + 3);
      }
    } else if (dateText.toLocaleLowerCase("en-US").includes("aug")) {
      // Include malformed August-looking rows so the parser reports the exact source error.
      augustRows.push(index + 3);
    }
  }
  if (!augustRows.length) {
    throw new WorshipDataError("sheet_import_blocked", "The 2026 Entry tab has no bounded August rows.", 409);
  }
  const rowRanges = contiguousRowSpans(augustRows).map(
    ([start, end]) => `'${ENTRY_REPAIR_SOURCE_TAB}'!A${start}:U${end}`,
  );
  if (rowRanges.length > 48) {
    throw new WorshipDataError("sheet_import_blocked", "The August source is too fragmented for the bounded read limit.", 409);
  }
  const fullRows = await gateway.readRanges(rowRanges);
  const boundedRows: CellValue[][] = [headers as CellValue[]];
  const lastRow = Math.max(...augustRows);
  while (boundedRows.length < lastRow) boundedRows.push([]);
  for (const [index, range] of rowRanges.entries()) {
    const start = rowNumberFromRange(range);
    for (const [offset, row] of (fullRows[index]?.values ?? []).entries()) {
      boundedRows[start - 1 + offset] = row as CellValue[];
    }
  }
  return {
    ...parseEntryRepairSource(boundedRows),
    ignoredOutOfMonthRowCount,
  };
}

function parseMonth(input: Record<string, unknown>): void {
  if (input.month !== undefined && input.month !== ENTRY_REPAIR_MONTH) {
    throw new WorshipDataError("invalid_request", "Only August 2026 can be repaired by this flow.");
  }
}

function parseRevision(value: unknown): string {
  if (typeof value !== "string" || !REVISION_PATTERN.test(value)) {
    throw new WorshipDataError("invalid_request", "Expected a valid August source revision.");
  }
  return value;
}

function parseId(value: unknown, field: string): string {
  if (typeof value !== "string" || !/^[a-z][a-z0-9_-]{1,127}$/.test(value)) {
    throw new WorshipDataError("invalid_request", `${field} is invalid.`);
  }
  return value;
}

export function parseEntryRepairResolutionMap(value: unknown): EntryRepairResolutionMap {
  if (value === undefined || value === null) return {};
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new WorshipDataError("invalid_request", "Entry repair resolutions must be an object.");
  }
  const result: EntryRepairResolutionMap = {};
  for (const [cellKey, raw] of Object.entries(value)) {
    if (!/^\d+:[A-Z]{1,3}:\d+$/.test(cellKey)) {
      throw new WorshipDataError("invalid_request", "Entry repair resolution key is invalid.");
    }
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      throw new WorshipDataError("invalid_request", `Resolution for ${cellKey} is invalid.`);
    }
    const decision = (raw as Record<string, unknown>).decision;
    if (decision === "assign") {
      result[cellKey] = { decision, rosterEntryId: parseId((raw as Record<string, unknown>).rosterEntryId, "rosterEntryId") };
    } else if (decision === "leave_empty") {
      const reason = (raw as Record<string, unknown>).reason;
      if (typeof reason !== "string" || reason.trim().length < SAFE_REASON_MIN || reason.trim().length > SAFE_REASON_MAX) {
        throw new WorshipDataError("invalid_request", `A reason of ${SAFE_REASON_MIN} to ${SAFE_REASON_MAX} characters is required for ${cellKey}.`);
      }
      result[cellKey] = { decision, reason: reason.trim() };
    } else {
      throw new WorshipDataError("invalid_request", `Resolution for ${cellKey} must assign or leave the cell empty.`);
    }
  }
  return result;
}

async function loadMetadata(db: PartnerSql): Promise<EntryRepairMetadata> {
  const roles = await db.all<Row>(
    `SELECT role.id, role.department_id, department.name AS department_name,
            role.name, role.positions_per_service
       FROM worship_duty_roles role
       JOIN worship_departments department ON department.id = role.department_id
      WHERE role.archived_at IS NULL AND department.archived_at IS NULL
      ORDER BY department.name, role.sort_order, role.id`,
  );
  const roster = await db.all<Row>(
    `SELECT id, department_id, display_name, active
       FROM worship_roster_entries
      WHERE active = TRUE AND archived_at IS NULL
      ORDER BY department_id, display_name, id`,
  );
  return {
    roles: roles.map((row) => ({
      id: String(row.id),
      departmentId: String(row.department_id),
      departmentName: String(row.department_name),
      name: String(row.name),
      positionsPerService: Number(row.positions_per_service),
    })),
    roster: roster.map((row) => ({
      id: String(row.id),
      departmentId: String(row.department_id),
      displayName: String(row.display_name),
      active: row.active === true || row.active === 1 || row.active === "1",
    })),
    departments: new Set(roles.map((row) => String(row.department_name))),
  };
}

async function loadAugustServices(
  db: PartnerSql,
  options: { forUpdate?: boolean } = {},
): Promise<EntryRepairServiceRow[]> {
  const rows = await db.all<Row>(
    `SELECT id, service_date, service_slot, name, state
       FROM worship_services
      WHERE service_date >= ?::DATE AND service_date < ?::DATE
      ORDER BY service_date, local_start_time, id${options.forUpdate ? " FOR UPDATE" : ""}`,
    [ENTRY_REPAIR_START_DATE, ENTRY_REPAIR_END_DATE_EXCLUSIVE],
  );
  return rows.map((row) => ({
    id: String(row.id),
    serviceDate: new Date(String(row.service_date)).toISOString().slice(0, 10),
    serviceSlot: String(row.service_slot),
    name: String(row.name),
    state: String(row.state),
  }));
}

async function loadAugustAssignments(
  db: PartnerSql,
  options: { forUpdate?: boolean } = {},
): Promise<EntryRepairAssignmentRow[]> {
  const rows = await db.all<Row>(
    `SELECT assignment.id, assignment.service_id, assignment.duty_role_id,
            assignment.position, assignment.roster_entry_id, assignment.state,
            roster.display_name
       FROM worship_assignments assignment
       JOIN worship_services service ON service.id = assignment.service_id
       JOIN worship_roster_entries roster ON roster.id = assignment.roster_entry_id
      WHERE service.service_date >= ?::DATE AND service.service_date < ?::DATE
        AND assignment.state NOT IN ('cancelled', 'replaced')
      ORDER BY service.service_date, assignment.duty_role_id, assignment.position, assignment.id${options.forUpdate ? " FOR UPDATE OF assignment" : ""}`,
    [ENTRY_REPAIR_START_DATE, ENTRY_REPAIR_END_DATE_EXCLUSIVE],
  );
  return rows.map((row) => ({
    id: String(row.id),
    serviceId: String(row.service_id),
    dutyRoleId: String(row.duty_role_id),
    position: Number(row.position),
    rosterEntryId: String(row.roster_entry_id),
    displayName: String(row.display_name),
    state: String(row.state),
  }));
}

async function loadMediaAssignmentCount(
  db: PartnerSql,
  options: { forUpdate?: boolean } = {},
): Promise<number> {
  const rows = await db.all<Row>(
    `SELECT assignment.id
       FROM worship_assignments assignment
       JOIN worship_duty_roles role ON role.id = assignment.duty_role_id
       JOIN worship_departments department ON department.id = role.department_id
       JOIN worship_services service ON service.id = assignment.service_id
      WHERE department.name = 'Media'
        AND service.service_date >= ?::DATE AND service.service_date < ?::DATE
        AND assignment.state NOT IN ('cancelled', 'replaced')
      ORDER BY assignment.id${options.forUpdate ? " FOR UPDATE OF assignment" : ""}`,
    [ENTRY_REPAIR_START_DATE, ENTRY_REPAIR_END_DATE_EXCLUSIVE],
  );
  return rows.length;
}

function roleForMapping(
  metadata: EntryRepairMetadata,
  mapping: EntryRepairRawMapping,
): EntryRepairMetadata["roles"][number] | null {
  const matches = metadata.roles.filter(
    (role) =>
      role.departmentName.toLocaleLowerCase("en-US") === mapping.departmentName.toLocaleLowerCase("en-US") &&
      role.name.toLocaleLowerCase("en-US") === mapping.roleName.toLocaleLowerCase("en-US"),
  );
  return matches.length === 1 ? matches[0] : null;
}

function serviceForMapping(
  services: readonly EntryRepairServiceRow[],
  mapping: EntryRepairRawMapping,
): EntryRepairServiceRow | null {
  const matches = services.filter(
    (service) => service.serviceDate === mapping.serviceDate && service.serviceSlot === mapping.serviceSlot,
  );
  return matches.length === 1 ? matches[0] : null;
}

function assignmentForMapping(
  assignments: readonly EntryRepairAssignmentRow[],
  serviceId: string,
  dutyRoleId: string,
  position: number,
): EntryRepairAssignmentRow | null {
  const matches = assignments.filter(
    (assignment) =>
      assignment.serviceId === serviceId &&
      assignment.dutyRoleId === dutyRoleId &&
      assignment.position === position,
  );
  return matches.length === 1 ? matches[0] : null;
}

function assignmentsForMapping(
  assignments: readonly EntryRepairAssignmentRow[],
  serviceId: string,
  dutyRoleId: string,
  position: number,
): EntryRepairAssignmentRow[] {
  return assignments.filter(
    (assignment) =>
      assignment.serviceId === serviceId &&
      assignment.dutyRoleId === dutyRoleId &&
      assignment.position === position,
  );
}

function resolutionFor(
  resolutions: EntryRepairResolutionMap,
  cellKey: string,
): EntryRepairDecision | null {
  return resolutions[cellKey] ?? null;
}

function buildMappingPreview(
  source: EntryRepairRawSource,
  metadata: EntryRepairMetadata,
  services: readonly EntryRepairServiceRow[],
  assignments: readonly EntryRepairAssignmentRow[],
  resolutions: EntryRepairResolutionMap,
): EntryRepairMappingPreview[] {
  return source.mappings.map((mapping) => {
    const role = roleForMapping(metadata, mapping);
    const service = serviceForMapping(services, mapping);
    const current = role && service
      ? assignmentForMapping(assignments, service.id, role.id, mapping.position)
      : null;
    const choices = role
      ? metadata.roster
          .filter((entry) => entry.departmentId === role.departmentId && entry.active)
          .map((entry) => ({ id: entry.id, displayName: entry.displayName }))
      : [];
    const exactMatches = role
      ? choices.filter((entry) => normalizeEntryRepairName(entry.displayName) === mapping.normalizedValue)
      : [];
    const resolution = resolutionFor(resolutions, mapping.cellKey);
    let blockingError: string | null = null;
    if (!role) blockingError = `No unique active app role matches ${mapping.departmentName} / ${mapping.roleName}.`;
    else if (!service) blockingError = `No unique August service matches ${mapping.serviceDate} / ${mapping.serviceSlot}.`;
    else if (service.state === "cancelled") blockingError = "Cancelled services cannot receive assignments.";
    else if (service.state !== "published" && service.state !== "changed") blockingError = "The August service is not published yet.";
    else if (mapping.position > role.positionsPerService) blockingError = "The source cell exceeds the app role capacity.";
    else if (service && role && assignmentsForMapping(assignments, service.id, role.id, mapping.position).length > 1) blockingError = "Multiple active assignments occupy this August target slot.";

    let status: EntryRepairMappingPreview["status"] = "unmatched";
    let resolutionState: EntryRepairMappingPreview["resolutionState"] = "needs_resolution";
    let proposedRosterEntryId: string | null = null;
    let proposedDisplayName: string | null = null;
    let proposedState: EntryRepairMappingPreview["proposedState"] = null;
    if (!blockingError && exactMatches.length === 1) {
      status = "matched";
      resolutionState = "not_needed";
      proposedRosterEntryId = exactMatches[0].id;
      proposedDisplayName = exactMatches[0].displayName;
      proposedState = "published";
    } else if (!blockingError && resolution?.decision === "assign") {
      const target = choices.find((choice) => choice.id === resolution.rosterEntryId);
      if (!target) {
        blockingError = "The selected resolution is not an active roster entry in this department.";
      } else {
        resolutionState = "resolved";
        proposedRosterEntryId = target.id;
        proposedDisplayName = target.displayName;
        proposedState = "published";
      }
    } else if (!blockingError && resolution?.decision === "leave_empty") {
      resolutionState = "leave_empty";
      proposedState = "empty";
    }
    return {
      ...mapping,
      status,
      resolutionState,
      departmentId: role?.departmentId ?? null,
      dutyRoleId: role?.id ?? null,
      positionsPerService: role?.positionsPerService ?? null,
      rosterChoices: choices,
      exactRosterEntryId: exactMatches.length === 1 ? exactMatches[0].id : null,
      exactRosterDisplayName: exactMatches.length === 1 ? exactMatches[0].displayName : null,
      currentAssignment: current
        ? {
            id: current.id,
            rosterEntryId: current.rosterEntryId,
            displayName: current.displayName,
            state: current.state,
          }
        : null,
      proposedRosterEntryId,
      proposedDisplayName,
      proposedState,
      resolution,
      blockingError,
    };
  });
}

function previewFromMappings(
  source: EntryRepairRawSource,
  mappings: EntryRepairMappingPreview[],
  metadata: EntryRepairMetadata,
  services: readonly EntryRepairServiceRow[],
  mediaAssignmentCount: number,
  resolutions: EntryRepairResolutionMap,
  expectedShape: EntryRepairExpectedShape,
): EntryRepairPreview {
  const errors: EntryRepairPreview["errors"] = [];
  const missingDepartments = [...new Set(source.mappings.map((mapping) => mapping.departmentName))]
    .filter((name) => !metadata.departments.has(name));
  for (const department of missingDepartments) {
    errors.push({ code: "department_missing", message: `The active ${department} department is missing.` });
  }
  for (const mapping of mappings) {
    if (mapping.blockingError) errors.push({ code: "mapping_blocked", message: mapping.blockingError, cellKey: mapping.cellKey });
    if (mapping.currentAssignment?.state === "draft" || mapping.currentAssignment?.state === "change_requested") {
      errors.push({ code: "unpublished_app_change", message: "A draft or pending change request exists in this August target slot.", cellKey: mapping.cellKey });
    }
  }
  const mappingKeys = new Set(mappings.map((mapping) => mapping.cellKey));
  for (const cellKey of Object.keys(resolutions)) {
    const mapping = mappings.find((candidate) => candidate.cellKey === cellKey);
    if (!mappingKeys.has(cellKey)) {
      errors.push({ code: "unknown_resolution", message: "A submitted resolution does not belong to the current August source revision.", cellKey });
    } else if (mapping?.status === "matched") {
      errors.push({ code: "matched_resolution", message: "Exact matches cannot be overridden by an explicit resolution.", cellKey });
    }
  }
  const missingServices = source.serviceKeys.filter(
    (key) => !services.some((service) => `${service.serviceDate}:${service.serviceSlot}` === key),
  );
  for (const serviceKey of missingServices) {
    errors.push({ code: "service_missing", message: `The app has no August service for ${serviceKey}.` });
  }
  if (source.mediaCellCount > 0) {
    errors.push({ code: "media_source_not_empty", message: "Media source cells are not empty; the repair is blocked to preserve Media as empty." });
  }
  if (mediaAssignmentCount > 0) {
    errors.push({ code: "media_database_not_empty", message: "August contains existing Media assignments; the repair will not overwrite them." });
  }
  const unmatchedCount = mappings.filter((mapping) => mapping.status === "unmatched").length;
  const resolvedCount = mappings.filter((mapping) => mapping.resolutionState === "resolved").length;
  const leaveEmptyCount = mappings.filter((mapping) => mapping.resolutionState === "leave_empty").length;
  if (mappings.length !== expectedShape.sourceCellCount) {
    errors.push({
      code: "source_cell_count_changed",
      message: `The reviewed August source shape is ${expectedShape.sourceCellCount} cells; the current bounded source has ${mappings.length}. Preview the changed source before applying it.`,
    });
  }
  if (unmatchedCount !== expectedShape.unmatchedCount) {
    errors.push({
      code: "unmatched_count_changed",
      message: `The reviewed August source has ${expectedShape.unmatchedCount} unmatched cells; the current bounded source has ${unmatchedCount}. Preview the changed source before applying it.`,
    });
  }
  return {
    sourceTab: ENTRY_REPAIR_SOURCE_TAB,
    month: ENTRY_REPAIR_MONTH,
    expectedRevision: source.revision,
    sourceRowCount: source.sourceRowCount,
    ignoredOutOfMonthRowCount: source.ignoredOutOfMonthRowCount,
    sourceCellCount: mappings.length,
    matchedCount: mappings.filter((mapping) => mapping.status === "matched").length,
    unmatchedCount,
    resolvedCount,
    leaveEmptyCount,
    departmentCount: new Set(ROLE_BINDINGS.map((binding) => binding.departmentName)).size,
    serviceCount: source.serviceKeys.length,
    mediaCellCount: source.mediaCellCount,
    mediaAssignmentCount,
    mediaEmpty: source.mediaCellCount === 0 && mediaAssignmentCount === 0,
    mappings,
    errors,
    canApply:
      errors.length === 0 &&
      unmatchedCount === resolvedCount + leaveEmptyCount &&
      mappings.every((mapping) => mapping.blockingError === null),
    resolutions,
  };
}

export function buildEntryRepairPreview(
  source: EntryRepairRawSource,
  snapshot: EntryRepairPreviewSnapshot,
  resolutions: EntryRepairResolutionMap = {},
  expectedShape: EntryRepairExpectedShape = LIVE_ENTRY_REPAIR_EXPECTED_SHAPE,
): EntryRepairPreview {
  const metadata: EntryRepairMetadata = {
    roles: snapshot.roles,
    roster: snapshot.roster,
    departments: new Set(snapshot.roles.map((role) => role.departmentName)),
  };
  const mappings = buildMappingPreview(
    source,
    metadata,
    snapshot.services,
    snapshot.assignments,
    resolutions,
  );
  return previewFromMappings(
    source,
    mappings,
    metadata,
    snapshot.services,
    snapshot.mediaAssignmentCount,
    resolutions,
    expectedShape,
  );
}

async function buildContext(
  db: PartnerSql,
  gateway: EntryRepairReadGateway,
  resolutions: EntryRepairResolutionMap,
  expectedShape: EntryRepairExpectedShape,
): Promise<EntryRepairContext> {
  const source = await readEntryRepairSource(gateway);
  const metadata = await loadMetadata(db);
  const services = await loadAugustServices(db);
  const assignments = await loadAugustAssignments(db);
  const mediaAssignmentCount = await loadMediaAssignmentCount(db);
  const preview = buildEntryRepairPreview(
    source,
    {
      roles: metadata.roles,
      roster: metadata.roster,
      services,
      assignments,
      mediaAssignmentCount,
    },
    resolutions,
    expectedShape,
  );
  return {
    source,
    metadata,
    services,
    assignments,
    mediaAssignmentCount,
    mappings: preview.mappings,
    preview,
  };
}

export async function previewWorshipEntryRepair(
  actor: PartnerActor,
  input: Record<string, unknown> = {},
  options: { db?: PartnerSql; gateway?: EntryRepairReadGateway; expectedShape?: EntryRepairExpectedShape } = {},
): Promise<EntryRepairPreview> {
  const db = options.db ?? getPartnerDb();
  requireWorshipAdmin(await getWorshipCapabilities(actor.user.id, db));
  parseMonth(input);
  const resolutions = parseEntryRepairResolutionMap(input.resolutions);
  return (await buildContext(
    db,
    options.gateway ?? defaultEntryRepairGateway(),
    resolutions,
    options.expectedShape ?? LIVE_ENTRY_REPAIR_EXPECTED_SHAPE,
  )).preview;
}

function changedMappings(mappings: readonly EntryRepairMappingPreview[]): EntryRepairMappingPreview[] {
  return mappings.filter((mapping) => mappingNeedsChange(mapping, mapping.currentAssignment));
}

function mappingNeedsChange(
  mapping: Pick<EntryRepairMappingPreview, "proposedState" | "proposedRosterEntryId">,
  currentAssignment: Pick<EntryRepairCurrentAssignment, "rosterEntryId"> | null,
): boolean {
  if (!mapping.proposedState) return false;
  if (!currentAssignment) return mapping.proposedState !== "empty";
  if (mapping.proposedState === "empty") return true;
  return currentAssignment.rosterEntryId !== mapping.proposedRosterEntryId;
}

async function lockEntryRepairDepartment(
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

function reviewedResolutionManifest(mapping: EntryRepairMappingPreview) {
  return {
    cellKey: mapping.cellKey,
    sourceRowNumber: mapping.sourceRowNumber,
    sourceColumnLabel: mapping.sourceColumnLabel,
    sourceColumnHeader: mapping.sourceColumnHeader,
    serviceDate: mapping.serviceDate,
    serviceSlot: mapping.serviceSlot,
    departmentId: mapping.departmentId,
    dutyRoleId: mapping.dutyRoleId,
    position: mapping.position,
    decision: mapping.proposedState === "empty" ? "leave_empty" : "assign",
    resolution: mapping.resolution?.decision ?? "exact_match",
    selectedRosterEntryId: mapping.proposedRosterEntryId,
    leaveEmptyReason: mapping.resolution?.decision === "leave_empty" ? mapping.resolution.reason : null,
  };
}

async function applyContext(
  actor: PartnerActor,
  db: PartnerSql,
  context: EntryRepairContext,
  gateway: EntryRepairReadGateway,
): Promise<EntryRepairApplyResult> {
  if (!context.preview.canApply) {
    throw new WorshipDataError(
      "sheet_import_blocked",
      context.preview.errors[0]?.message ?? "The August entry repair is not ready to apply.",
      409,
    );
  }
  const targetMappings = context.mappings.filter((mapping) => mapping.proposedState !== null);

  return db.transaction(async (tx) => {
    const mediaDepartmentId = context.metadata.roles.find(
      (role) => role.departmentName === "Media",
    )?.departmentId;
    const schedulingDepartmentIds = [...new Set([
      ...targetMappings.map((mapping) => mapping.departmentId),
      mediaDepartmentId ?? null,
    ].filter((id): id is string => Boolean(id)))].sort();
    for (const departmentId of schedulingDepartmentIds) {
      await lockEntryRepairDepartment(tx, departmentId);
    }
    const targetServiceIds = [...new Set(targetMappings.map((mapping) =>
      context.services.find((service) => service.serviceDate === mapping.serviceDate && service.serviceSlot === mapping.serviceSlot)?.id,
    ).filter((id): id is string => Boolean(id)))];
    if (tx.dialect === "postgres") {
      for (const serviceId of targetServiceIds) {
        await tx.run(
          "SELECT pg_advisory_xact_lock(hashtext(?))",
          [`worship-service:${serviceId}`],
        );
      }
    }
    const lockedServices = await loadAugustServices(tx, { forUpdate: true });
    const lockedAssignments = await loadAugustAssignments(tx, { forUpdate: true });
    const lockedMediaAssignmentCount = await loadMediaAssignmentCount(tx, { forUpdate: true });
    if (lockedMediaAssignmentCount > 0) {
      throw new WorshipDataError("sheet_import_blocked", "August contains existing Media assignments; the repair will not overwrite them.", 409);
    }
    const targetRoleIds = [...new Set(targetMappings.map((mapping) => mapping.dutyRoleId).filter((id): id is string => Boolean(id)))];
    if (targetRoleIds.length) {
      const lockedRoles = await tx.all<Row>(
        `SELECT id, department_id, archived_at
           FROM worship_duty_roles
          WHERE id = ANY(?::TEXT[])
          FOR UPDATE`,
        [targetRoleIds],
      );
      if (lockedRoles.length !== targetRoleIds.length || lockedRoles.some((role) => role.archived_at !== null)) {
        throw new WorshipDataError("sheet_import_blocked", "A duty role changed during apply. Preview the repair again.", 409);
      }
    }
    for (const mapping of targetMappings) {
      const roleId = mapping.dutyRoleId;
      if (!roleId) continue;
      const service = lockedServices.find(
        (candidate) => candidate.serviceDate === mapping.serviceDate && candidate.serviceSlot === mapping.serviceSlot,
      );
      if (!service || (service.state !== "published" && service.state !== "changed")) {
        throw new WorshipDataError("sheet_import_blocked", "An August service changed during apply. Preview the repair again.", 409);
      }
      const current = service
        ? assignmentForMapping(lockedAssignments, service.id, roleId, mapping.position)
        : null;
      if (current?.state === "draft" || current?.state === "change_requested") {
        throw new WorshipDataError("sheet_import_blocked", "An unpublished app edit appeared in an August target slot. Preview the repair again.", 409);
      }
    }
    const liveChanges = targetMappings.filter((mapping) => {
      const service = lockedServices.find(
        (candidate) => candidate.serviceDate === mapping.serviceDate && candidate.serviceSlot === mapping.serviceSlot,
      );
      const current = service && mapping.dutyRoleId
        ? assignmentForMapping(lockedAssignments, service.id, mapping.dutyRoleId, mapping.position)
        : null;
      return mappingNeedsChange(mapping, current);
    });
    const explicitResolutionMappings = targetMappings.filter((mapping) => mapping.resolution !== null);
    if (!liveChanges.length) {
      const verifiedSource = await readEntryRepairSource(gateway);
      if (verifiedSource.revision !== context.source.revision) {
        throw new WorshipDataError("sheet_revision_conflict", "The 2026 Entry tab changed while the August repair was being locked. Preview the repair again before applying it.", 409);
      }
      return {
        applied: true,
        noOp: true,
        observedRevision: context.source.revision,
        changedAssignmentCount: 0,
        insertedAssignmentCount: 0,
        updatedAssignmentCount: 0,
        clearedAssignmentCount: 0,
        unchangedAssignmentCount: targetMappings.length,
        publishBatchCount: 0,
      };
    }
    const targetRosterIds = [...new Set(liveChanges.map((mapping) => mapping.proposedRosterEntryId).filter((id): id is string => Boolean(id)))];
    if (targetRosterIds.length) {
      const activeRoster = await tx.all<Row>(
        `SELECT id FROM worship_roster_entries
          WHERE id = ANY(?::TEXT[]) AND active = TRUE AND archived_at IS NULL
          FOR UPDATE`,
        [targetRosterIds],
      );
      if (activeRoster.length !== targetRosterIds.length) {
        throw new WorshipDataError("sheet_import_blocked", "A selected roster entry changed. Preview the repair again.", 409);
      }
    }
    const verifiedSource = await readEntryRepairSource(gateway);
    if (verifiedSource.revision !== context.source.revision) {
      throw new WorshipDataError("sheet_revision_conflict", "The 2026 Entry tab changed while the August repair was being locked. Preview the repair again before applying it.", 409);
    }
    const now = new Date().toISOString();
    const backupReceipt = await findFreshWorshipBackupReceipt(tx, {
      now: new Date(now),
    });
    const auditId = newId("waud");
    const batchByDepartment = new Map<string, string>();
    const changesByDepartment = new Map<string, EntryRepairMappingPreview[]>();
    for (const mapping of liveChanges) {
      if (!mapping.departmentId) continue;
      changesByDepartment.set(mapping.departmentId, [...(changesByDepartment.get(mapping.departmentId) ?? []), mapping]);
    }
    for (const [departmentId, departmentChanges] of changesByDepartment) {
      const batchId = newId("wpub");
      batchByDepartment.set(departmentId, batchId);
      const departmentManifest = departmentChanges.map(reviewedResolutionManifest);
      const departmentResolutionManifest = explicitResolutionMappings
        .filter((mapping) => mapping.departmentId === departmentId)
        .map(reviewedResolutionManifest);
      await tx.run(
        `INSERT INTO worship_publish_batches
          (id, department_id, state, expected_sheet_revision,
           observed_sheet_revision, write_manifest, requested_by_user_id,
           verified_by_user_id, requested_at, verified_at)
         VALUES (?, ?, 'verified', ?, ?, ?::JSONB, ?, ?, ?, ?)`,
        [
          batchId,
          departmentId,
          context.source.revision,
          context.source.revision,
          JSON.stringify({
            source: "entry_2026_august_repair",
            sourceTab: ENTRY_REPAIR_SOURCE_TAB,
            month: ENTRY_REPAIR_MONTH,
            changedAssignmentCount: departmentChanges.length,
            observedRevision: context.source.revision,
            reviewedResolutionManifest: departmentManifest,
            explicitResolutionManifest: departmentResolutionManifest,
          }),
          actor.user.id,
          actor.user.id,
          now,
          now,
        ],
      );
    }
    let insertedAssignmentCount = 0;
    let updatedAssignmentCount = 0;
    let clearedAssignmentCount = 0;
    for (const mapping of liveChanges) {
      if (!mapping.dutyRoleId || !mapping.departmentId) continue;
      const service = lockedServices.find(
        (candidate) => candidate.serviceDate === mapping.serviceDate && candidate.serviceSlot === mapping.serviceSlot,
      );
      if (!service) {
        throw new WorshipDataError("sheet_import_blocked", "An August service disappeared during apply. Preview the repair again.", 409);
      }
      const current = assignmentForMapping(lockedAssignments, service.id, mapping.dutyRoleId, mapping.position);
      if (mapping.proposedState === "empty") {
        if (current) {
          const batchId = batchByDepartment.get(mapping.departmentId);
          if (!batchId) {
            throw new WorshipDataError("sheet_import_blocked", "The August clear batch could not be prepared. Preview the repair again.", 409);
          }
          await tx.run(
            `UPDATE worship_assignments
                SET state = 'cancelled', publish_batch_id = ?,
                    updated_by_user_id = ?, updated_at = ?
              WHERE id = ?`,
            [batchId, actor.user.id, now, current.id],
          );
          clearedAssignmentCount += 1;
        }
        continue;
      }
      const batchId = batchByDepartment.get(mapping.departmentId);
      if (!batchId || !mapping.proposedRosterEntryId) continue;
      if (current) {
        await tx.run(
          `UPDATE worship_assignments
              SET roster_entry_id = ?, state = 'published', source = 'manual',
                  source_run_id = NULL, publish_batch_id = ?,
                  availability_override_confirmation_id = NULL,
                  availability_override_confirmed_at = NULL,
                  availability_override_confirmed_by_user_id = NULL,
                  double_duty_override_reason = NULL,
                  acknowledged_at = NULL, acknowledged_by_user_id = NULL,
                  updated_by_user_id = ?, updated_at = ?
            WHERE id = ?`,
          [mapping.proposedRosterEntryId, batchId, actor.user.id, now, current.id],
        );
        updatedAssignmentCount += 1;
      } else {
        await tx.run(
          `INSERT INTO worship_assignments
            (id, service_id, duty_role_id, roster_entry_id, position, state,
             source, publish_batch_id, created_by_user_id, updated_by_user_id,
             created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, 'published', 'manual', ?, ?, ?, ?, ?)`,
          [
            newId("wasn"),
            service.id,
            mapping.dutyRoleId,
            mapping.proposedRosterEntryId,
            mapping.position,
            batchId,
            actor.user.id,
            actor.user.id,
            now,
            now,
          ],
        );
        insertedAssignmentCount += 1;
      }
    }
    const changedAssignmentCount = insertedAssignmentCount + updatedAssignmentCount + clearedAssignmentCount;
    await recordWorshipAuditEvent(
      {
        id: auditId,
        actorUserId: actor.user.id,
        departmentId: null,
        action: "entry_sheet_repair_applied",
        resourceType: "sheet_import",
        resourceId: null,
        after: {
          sourceTab: ENTRY_REPAIR_SOURCE_TAB,
          month: ENTRY_REPAIR_MONTH,
          sourceRevision: context.source.revision,
          backupReceiptRunId: backupReceipt.runId,
          changedAssignmentCount,
          insertedAssignmentCount,
          updatedAssignmentCount,
          clearedAssignmentCount,
          publishBatchCount: batchByDepartment.size,
          reviewedResolutionManifest: liveChanges.map(reviewedResolutionManifest),
          explicitResolutionManifest: explicitResolutionMappings.map(reviewedResolutionManifest),
        },
        createdAt: now,
      },
      tx,
    );
    await consumeFreshWorshipBackupReceipt(tx, auditId, {
      now: new Date(now),
      runId: backupReceipt.runId,
    });
    return {
      applied: true,
      noOp: false,
      observedRevision: context.source.revision,
      changedAssignmentCount,
      insertedAssignmentCount,
      updatedAssignmentCount,
      clearedAssignmentCount,
      unchangedAssignmentCount: targetMappings.length - liveChanges.length,
      publishBatchCount: batchByDepartment.size,
    };
  });
}

export async function applyWorshipEntryRepair(
  actor: PartnerActor,
  input: Record<string, unknown>,
  options: { db?: PartnerSql; gateway?: EntryRepairReadGateway; expectedShape?: EntryRepairExpectedShape } = {},
): Promise<EntryRepairApplyResult> {
  const db = options.db ?? getPartnerDb();
  requireWorshipAdmin(await getWorshipCapabilities(actor.user.id, db));
  parseMonth(input);
  const expectedRevision = parseRevision(input.expectedRevision);
  const resolutions = parseEntryRepairResolutionMap(input.resolutions);
  const gateway = options.gateway ?? defaultEntryRepairGateway();
  const expectedShape = options.expectedShape ?? LIVE_ENTRY_REPAIR_EXPECTED_SHAPE;
  const context = await buildContext(db, gateway, resolutions, expectedShape);
  if (context.source.revision !== expectedRevision) {
    throw new WorshipDataError("sheet_revision_conflict", "The 2026 Entry tab changed. Preview the August repair again before applying it.", 409);
  }
  if (
    context.preview.sourceCellCount !== expectedShape.sourceCellCount ||
    context.preview.unmatchedCount !== expectedShape.unmatchedCount
  ) {
    throw new WorshipDataError("sheet_import_blocked", "The bounded August source no longer matches the reviewed 248-cell, 25-unmatched repair shape. Preview the current source again before applying it.", 409);
  }
  if (context.preview.unmatchedCount !== context.preview.resolvedCount + context.preview.leaveEmptyCount) {
    throw new WorshipDataError("sheet_import_blocked", "Every unmatched August cell needs an explicit decision before apply.", 409);
  }
  const verifiedSource = await readEntryRepairSource(gateway);
  if (verifiedSource.revision !== context.source.revision) {
    throw new WorshipDataError("sheet_revision_conflict", "The 2026 Entry tab changed during apply preparation. Preview the August repair again.", 409);
  }
  return applyContext(actor, db, context, gateway);
}

export const entryRepairRoleBindings = ROLE_BINDINGS;

export function entryRepairPlanChangeCount(
  mappings: readonly Pick<EntryRepairMappingPreview, "proposedState" | "proposedRosterEntryId" | "currentAssignment">[],
): number {
  return changedMappings(mappings as EntryRepairMappingPreview[]).length;
}
