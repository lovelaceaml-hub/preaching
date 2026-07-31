import { createHash } from "node:crypto";

/**
 * Stable contract between the worship planner and its Google Sheet.
 *
 * A role is bound by its database ID and immutable column key. Display headers
 * may be renamed without silently moving the role to a different column.
 * Patches are accepted only for the caller's explicitly owned columns and only
 * against the revision the caller read.
 */

export const WORSHIP_SHEET_CONTRACT_VERSION = "1.1.0";
export const WORSHIP_SHEET_REVISION_ALGORITHM = "sha256" as const;

export type WorshipSheetCell = string | number | boolean | null;

export interface WorshipSheetRoleMapping {
  roleId: string;
  sheetColumnKey: string;
  sheetHeader: string;
  /** Stable zero-based role-column order, independent of object/array ordering. */
  position: number;
}

export interface WorshipSheetColumn {
  key: string;
  header: string;
  kind: "system" | "role";
  roleId: string | null;
  position: number;
  patchable: boolean;
}

export interface WorshipSheetContract {
  version: typeof WORSHIP_SHEET_CONTRACT_VERSION;
  columns: readonly WorshipSheetColumn[];
}

export interface WorshipSheetRow {
  rowKey: string;
  values: Readonly<Record<string, WorshipSheetCell | undefined>>;
}

export interface WorshipSheetCellPatch {
  rowKey: string;
  columnKey: string;
  value: WorshipSheetCell;
}

export interface WorshipSheetOwnedPatch {
  baseRevision: string;
  changes: readonly WorshipSheetCellPatch[];
}

export type WorshipSheetPatchErrorCode =
  | "revision_conflict"
  | "invalid_revision"
  | "invalid_row_key"
  | "unknown_row"
  | "unknown_column"
  | "system_column"
  | "unowned_column"
  | "duplicate_cell"
  | "invalid_cell_value"
  | "formula_value";

export interface WorshipSheetPatchError {
  code: WorshipSheetPatchErrorCode;
  message: string;
  rowKey?: string;
  columnKey?: string;
}

export interface ValidateWorshipSheetOwnedPatchInput {
  contract: WorshipSheetContract;
  currentRevision: string;
  ownedColumnKeys: readonly string[];
  knownRowKeys?: readonly string[];
  patch: WorshipSheetOwnedPatch;
}

export interface WorshipSheetPatchValidationResult {
  valid: boolean;
  errors: WorshipSheetPatchError[];
  normalizedChanges: WorshipSheetCellPatch[];
}

const SYSTEM_COLUMNS: readonly WorshipSheetColumn[] = [
  {
    key: "service_id",
    header: "Service ID",
    kind: "system",
    roleId: null,
    position: 0,
    patchable: false,
  },
  {
    key: "service_date",
    header: "Service Date",
    kind: "system",
    roleId: null,
    position: 1,
    patchable: false,
  },
  {
    key: "service_slot",
    header: "Service Slot",
    kind: "system",
    roleId: null,
    position: 2,
    patchable: false,
  },
  {
    key: "service_name",
    header: "Service Name",
    kind: "system",
    roleId: null,
    position: 3,
    patchable: false,
  },
  {
    key: "local_start_time",
    header: "Local Start Time",
    kind: "system",
    roleId: null,
    position: 4,
    patchable: false,
  },
  {
    key: "timezone",
    header: "Timezone",
    kind: "system",
    roleId: null,
    position: 5,
    patchable: false,
  },
  {
    key: "service_state",
    header: "Service State",
    kind: "system",
    roleId: null,
    position: 6,
    patchable: false,
  },
  {
    key: "revision",
    header: "Revision",
    kind: "system",
    roleId: null,
    position: 7,
    patchable: false,
  },
] as const;

const ID_PATTERN = /^[a-z][a-z0-9_-]{1,127}$/;
const COLUMN_KEY_PATTERN = /^[a-z][a-z0-9_]{1,63}$/;
const REVISION_PATTERN = /^sha256:[a-f0-9]{64}$/;

function requireStableId(value: string, label: string): void {
  if (!ID_PATTERN.test(value)) {
    throw new Error(`${label} must be a stable lowercase identifier.`);
  }
}

function requireHeader(value: string): void {
  const trimmed = value.trim();
  if (
    trimmed.length < 1 ||
    trimmed.length > 80 ||
    /[\u0000-\u001f\u007f]/.test(trimmed)
  ) {
    throw new Error("sheetHeader must contain 1 to 80 safe characters.");
  }
}

function assertUnique(
  values: readonly string[],
  label: string
): void {
  if (new Set(values).size !== values.length) {
    throw new Error(`${label} values must be unique.`);
  }
}

/**
 * Builds columns in a deterministic order and rejects mappings that could
 * alias one role to another role's Sheet column.
 */
export function buildWorshipSheetContract(
  roleMappings: readonly WorshipSheetRoleMapping[]
): WorshipSheetContract {
  const mappings = roleMappings.map((mapping) => ({ ...mapping }));
  for (const mapping of mappings) {
    requireStableId(mapping.roleId, "roleId");
    if (!COLUMN_KEY_PATTERN.test(mapping.sheetColumnKey)) {
      throw new Error(
        "sheetColumnKey must be a stable lowercase snake_case identifier."
      );
    }
    if (
      SYSTEM_COLUMNS.some((column) => column.key === mapping.sheetColumnKey)
    ) {
      throw new Error(
        `sheetColumnKey "${mapping.sheetColumnKey}" is reserved for the system.`
      );
    }
    requireHeader(mapping.sheetHeader);
    if (!Number.isSafeInteger(mapping.position) || mapping.position < 0) {
      throw new Error("position must be a non-negative safe integer.");
    }
  }
  assertUnique(
    mappings.map((mapping) => mapping.roleId),
    "roleId"
  );
  assertUnique(
    mappings.map((mapping) => mapping.sheetColumnKey),
    "sheetColumnKey"
  );
  assertUnique(
    mappings.map((mapping) => mapping.position.toString()),
    "position"
  );
  const orderedPositions = mappings
    .map((mapping) => mapping.position)
    .sort((left, right) => left - right);
  if (orderedPositions.some((position, index) => position !== index)) {
    throw new Error("position values must be contiguous and begin at zero.");
  }

  const roleColumns = mappings
    .sort(
      (left, right) =>
        left.position - right.position ||
        left.sheetColumnKey.localeCompare(right.sheetColumnKey)
    )
    .map<WorshipSheetColumn>((mapping) => ({
      key: mapping.sheetColumnKey,
      header: mapping.sheetHeader.trim(),
      kind: "role",
      roleId: mapping.roleId,
      position: SYSTEM_COLUMNS.length + mapping.position,
      patchable: true,
    }));

  return {
    version: WORSHIP_SHEET_CONTRACT_VERSION,
    columns: [...SYSTEM_COLUMNS, ...roleColumns],
  };
}

export function worshipSheetColumnForRole(
  contract: WorshipSheetContract,
  roleId: string
): WorshipSheetColumn | null {
  return (
    contract.columns.find(
      (column) => column.kind === "role" && column.roleId === roleId
    ) ?? null
  );
}

export function worshipRoleForSheetColumn(
  contract: WorshipSheetContract,
  columnKey: string
): string | null {
  return contract.columns.find((column) => column.key === columnKey)?.roleId ?? null;
}

function canonicalCell(value: WorshipSheetCell | undefined): WorshipSheetCell {
  if (value === undefined || value === null) return null;
  if (typeof value === "number" && Object.is(value, -0)) return 0;
  return value;
}

function canonicalRevisionPayload(
  contract: WorshipSheetContract,
  rows: readonly WorshipSheetRow[]
): string {
  const revisionColumns = contract.columns
    .filter((column) => column.key !== "revision")
    .slice()
    .sort(
      (left, right) =>
        left.position - right.position || left.key.localeCompare(right.key)
    );
  const canonicalRows = rows
    .map((row) => ({
      rowKey: row.rowKey,
      values: revisionColumns.map((column) => canonicalCell(row.values[column.key])),
    }))
    .sort((left, right) => left.rowKey.localeCompare(right.rowKey));
  return JSON.stringify({
    contract: {
      version: contract.version,
      columns: revisionColumns.map((column) => ({
        key: column.key,
        header: column.header,
        kind: column.kind,
        roleId: column.roleId,
        position: column.position,
      })),
    },
    rows: canonicalRows,
  });
}

/**
 * Hashes the role mapping and row values, independent of input row order or
 * JavaScript object-key order. The revision cell is excluded to avoid hashing
 * a hash of itself.
 */
export function hashWorshipSheetRevision(
  contract: WorshipSheetContract,
  rows: readonly WorshipSheetRow[]
): string {
  const rowKeys = rows.map((row) => row.rowKey);
  const knownColumns = new Set(contract.columns.map((column) => column.key));
  assertUnique(rowKeys, "rowKey");
  rowKeys.forEach((rowKey) => requireStableId(rowKey, "rowKey"));
  for (const row of rows) {
    for (const [columnKey, value] of Object.entries(row.values)) {
      if (!knownColumns.has(columnKey)) {
        throw new Error(
          `Sheet row "${row.rowKey}" contains unknown column "${columnKey}".`
        );
      }
      if (
        value !== undefined &&
        value !== null &&
        typeof value !== "string" &&
        typeof value !== "number" &&
        typeof value !== "boolean"
      ) {
        throw new Error("Sheet revision values must be primitive cells.");
      }
      if (typeof value === "number" && !Number.isFinite(value)) {
        throw new Error("Sheet revision numbers must be finite.");
      }
    }
  }
  const digest = createHash("sha256")
    .update(canonicalRevisionPayload(contract, rows), "utf8")
    .digest("hex");
  return `${WORSHIP_SHEET_REVISION_ALGORITHM}:${digest}`;
}

function patchError(
  code: WorshipSheetPatchErrorCode,
  message: string,
  change?: Partial<WorshipSheetCellPatch>
): WorshipSheetPatchError {
  return {
    code,
    message,
    ...(change?.rowKey ? { rowKey: change.rowKey } : {}),
    ...(change?.columnKey ? { columnKey: change.columnKey } : {}),
  };
}

function validCell(value: unknown): value is WorshipSheetCell {
  return (
    value === null ||
    typeof value === "string" ||
    typeof value === "boolean" ||
    (typeof value === "number" && Number.isFinite(value))
  );
}

function looksLikeFormula(value: WorshipSheetCell): boolean {
  return typeof value === "string" && /^[=+\-@\t\r]/.test(value);
}

/**
 * Optimistic-lock and column-ownership gate for Sheet patches. Callers should
 * apply only `normalizedChanges` after `valid` is true.
 */
export function validateWorshipSheetOwnedPatch(
  input: ValidateWorshipSheetOwnedPatchInput
): WorshipSheetPatchValidationResult {
  const errors: WorshipSheetPatchError[] = [];
  const columnByKey = new Map(
    input.contract.columns.map((column) => [column.key, column])
  );
  const owned = new Set(input.ownedColumnKeys);
  const knownRows = input.knownRowKeys
    ? new Set(input.knownRowKeys)
    : null;

  if (!REVISION_PATTERN.test(input.currentRevision)) {
    errors.push(
      patchError(
        "invalid_revision",
        "The current Sheet revision is not a supported SHA-256 revision."
      )
    );
  }
  if (!REVISION_PATTERN.test(input.patch.baseRevision)) {
    errors.push(
      patchError(
        "invalid_revision",
        "The patch base revision is not a supported SHA-256 revision."
      )
    );
  } else if (input.patch.baseRevision !== input.currentRevision) {
    errors.push(
      patchError(
        "revision_conflict",
        "The Sheet changed after this patch was prepared. Refresh and try again."
      )
    );
  }

  for (const columnKey of owned) {
    const column = columnByKey.get(columnKey);
    if (!column || !column.patchable) {
      errors.push(
        patchError(
          column ? "system_column" : "unknown_column",
          column
            ? `System column "${columnKey}" cannot be owned by a patch writer.`
            : `Owned column "${columnKey}" is not in the Sheet contract.`,
          { columnKey }
        )
      );
    }
  }

  const seenCells = new Set<string>();
  const normalizedChanges = input.patch.changes
    .map((change) => ({ ...change }))
    .sort(
      (left, right) =>
        left.rowKey.localeCompare(right.rowKey) ||
        left.columnKey.localeCompare(right.columnKey)
    );

  for (const change of normalizedChanges) {
    const cellKey = `${change.rowKey}\u0000${change.columnKey}`;
    if (!ID_PATTERN.test(change.rowKey)) {
      errors.push(
        patchError(
          "invalid_row_key",
          "Patch rowKey must be a stable lowercase identifier.",
          change
        )
      );
    } else if (knownRows && !knownRows.has(change.rowKey)) {
      errors.push(
        patchError("unknown_row", "Patch references an unknown Sheet row.", change)
      );
    }
    if (seenCells.has(cellKey)) {
      errors.push(
        patchError(
          "duplicate_cell",
          "A Sheet cell may appear only once in a patch.",
          change
        )
      );
    }
    seenCells.add(cellKey);

    const column = columnByKey.get(change.columnKey);
    if (!column) {
      errors.push(
        patchError("unknown_column", "Patch references an unknown column.", change)
      );
    } else if (!column.patchable) {
      errors.push(
        patchError("system_column", "System columns cannot be patched.", change)
      );
    } else if (!owned.has(change.columnKey)) {
      errors.push(
        patchError(
          "unowned_column",
          "Patch writer does not own this role column.",
          change
        )
      );
    }

    if (!validCell(change.value)) {
      errors.push(
        patchError(
          "invalid_cell_value",
          "Sheet cells must be finite primitive values or null.",
          change
        )
      );
    } else if (looksLikeFormula(change.value)) {
      errors.push(
        patchError(
          "formula_value",
          "Formula-like text is not allowed in an owned-column patch.",
          change
        )
      );
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    normalizedChanges,
  };
}

export const WORSHIP_SHEET_SYSTEM_COLUMNS = SYSTEM_COLUMNS;
