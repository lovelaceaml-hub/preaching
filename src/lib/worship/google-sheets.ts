import { JWT } from "google-auth-library";

const SHEETS_SCOPE = "https://www.googleapis.com/auth/spreadsheets";
const SHEETS_API = "https://sheets.googleapis.com/v4/spreadsheets";
const METADATA_SHEET_TITLE = "_LVZION_META";
const MAX_RANGE_CHARACTERS = 250;
const MAX_WRITE_CELLS = 10_000;
const MAX_CELL_CHARACTERS = 1_000;

export interface WorshipSheetConfig {
  spreadsheetId: string;
  scheduleSheetTitle: string;
  serviceAccountEmail: string;
  privateKey: string;
}

export interface SheetValueRange {
  range: string;
  values: Array<Array<string | number | boolean>>;
}

export interface RoleColumnRequest {
  roleId: string;
  departmentId: string;
  label: string;
  expectedHeaderRevision: string;
}

interface TokenProvider {
  getAccessToken(): Promise<string>;
}

type FetchLike = typeof fetch;

function required(name: string, value: string | undefined): string {
  const normalized = value?.trim();
  if (!normalized) throw new Error(`${name} is required.`);
  return normalized;
}

function normalizePrivateKey(value: string): string {
  return value.includes("\\n") ? value.replace(/\\n/g, "\n") : value;
}

export function worshipSheetConfigFromEnv(): WorshipSheetConfig {
  const spreadsheetId = required(
    "WORSHIP_GOOGLE_SHEET_ID",
    process.env.WORSHIP_GOOGLE_SHEET_ID,
  );
  if (!/^[a-zA-Z0-9_-]{20,200}$/.test(spreadsheetId)) {
    throw new Error("WORSHIP_GOOGLE_SHEET_ID is invalid.");
  }
  const scheduleSheetTitle = required(
    "WORSHIP_GOOGLE_SHEET_TAB",
    process.env.WORSHIP_GOOGLE_SHEET_TAB,
  );
  if (scheduleSheetTitle.length > 100 || /[\u0000-\u001f]/.test(scheduleSheetTitle)) {
    throw new Error("WORSHIP_GOOGLE_SHEET_TAB is invalid.");
  }
  const serviceAccountEmail = required(
    "WORSHIP_GOOGLE_SERVICE_ACCOUNT_EMAIL",
    process.env.WORSHIP_GOOGLE_SERVICE_ACCOUNT_EMAIL,
  );
  if (!/^[^@\s]+@[^@\s]+\.iam\.gserviceaccount\.com$/.test(serviceAccountEmail)) {
    throw new Error("WORSHIP_GOOGLE_SERVICE_ACCOUNT_EMAIL is invalid.");
  }
  const privateKey = normalizePrivateKey(required(
    "WORSHIP_GOOGLE_PRIVATE_KEY",
    process.env.WORSHIP_GOOGLE_PRIVATE_KEY,
  ));
  if (!privateKey.includes("BEGIN PRIVATE KEY")) {
    throw new Error("WORSHIP_GOOGLE_PRIVATE_KEY is invalid.");
  }
  return {
    spreadsheetId,
    scheduleSheetTitle,
    serviceAccountEmail,
    privateKey,
  };
}

function a1Sheet(title: string): string {
  return `'${title.replace(/'/g, "''")}'`;
}

export function columnLabel(oneBasedIndex: number): string {
  if (!Number.isInteger(oneBasedIndex) || oneBasedIndex < 1 || oneBasedIndex > 18_278) {
    throw new Error("Sheet column index is out of range.");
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

export function headerRevision(headers: readonly unknown[]): string {
  return Buffer.from(JSON.stringify(headers.map((value) => String(value ?? ""))))
    .toString("base64url");
}

class GoogleServiceAccountTokenProvider implements TokenProvider {
  private readonly client: JWT;

  constructor(config: WorshipSheetConfig) {
    this.client = new JWT({
      email: config.serviceAccountEmail,
      key: config.privateKey,
      scopes: [SHEETS_SCOPE],
    });
  }

  async getAccessToken(): Promise<string> {
    const response = await this.client.getAccessToken();
    if (!response.token) throw new Error("Google did not return an access token.");
    return response.token;
  }
}

export class WorshipGoogleSheetsGateway {
  private readonly tokenProvider: TokenProvider;

  constructor(
    private readonly config: WorshipSheetConfig,
    private readonly fetchImpl: FetchLike = fetch,
    tokenProvider?: TokenProvider,
  ) {
    this.tokenProvider = tokenProvider ?? new GoogleServiceAccountTokenProvider(config);
  }

  async readRanges(ranges: readonly string[]): Promise<SheetValueRange[]> {
    if (ranges.length < 1 || ranges.length > 50) {
      throw new Error("Between one and 50 Sheet ranges are required.");
    }
    for (const range of ranges) validateReadRange(range);
    const query = new URLSearchParams({
      majorDimension: "ROWS",
      valueRenderOption: "FORMATTED_VALUE",
    });
    for (const range of ranges) query.append("ranges", range);
    const payload = await this.request<{ valueRanges?: SheetValueRange[] }>(
      `${SHEETS_API}/${encodeURIComponent(this.config.spreadsheetId)}/values:batchGet?${query}`,
    );
    return payload.valueRanges ?? [];
  }

  async writeRanges(data: readonly SheetValueRange[]): Promise<void> {
    if (data.length < 1 || data.length > 100) {
      throw new Error("Between one and 100 Sheet updates are required.");
    }
    let requestedCells = 0;
    for (const update of data) {
      validateExplicitWriteRange(update.range);
      if (!Array.isArray(update.values) || update.values.length < 1) {
        throw new Error("Every Sheet update must include at least one value row.");
      }
      for (const row of update.values) {
        if (!Array.isArray(row) || row.length < 1 || row.length > 256) {
          throw new Error("Every Sheet value row must contain 1 to 256 cells.");
        }
        requestedCells += row.length;
        for (const value of row) validateWriteValue(value);
      }
    }
    if (requestedCells > MAX_WRITE_CELLS) {
      throw new Error(`A Sheet write is limited to ${MAX_WRITE_CELLS} cells.`);
    }
    const result = await this.request<{ totalUpdatedCells?: number }>(
      `${SHEETS_API}/${encodeURIComponent(this.config.spreadsheetId)}/values:batchUpdate`,
      {
        method: "POST",
        body: JSON.stringify({
          valueInputOption: "RAW",
          includeValuesInResponse: false,
          data,
        }),
      },
    );
    if (
      typeof result.totalUpdatedCells === "number" &&
      result.totalUpdatedCells < requestedCells
    ) {
      throw new Error("Google reported a partial Sheet update.");
    }
  }

  async ensureMetadataSheet(): Promise<number> {
    const spreadsheet = await this.request<{
      sheets?: Array<{ properties?: { sheetId?: number; title?: string } }>;
    }>(
      `${SHEETS_API}/${encodeURIComponent(this.config.spreadsheetId)}?fields=sheets.properties(sheetId,title)`,
    );
    const existing = spreadsheet.sheets?.find(
      (sheet) => sheet.properties?.title === METADATA_SHEET_TITLE,
    );
    if (typeof existing?.properties?.sheetId === "number") {
      return existing.properties.sheetId;
    }

    const created = await this.request<{
      replies?: Array<{ addSheet?: { properties?: { sheetId?: number } } }>;
    }>(
      `${SHEETS_API}/${encodeURIComponent(this.config.spreadsheetId)}:batchUpdate`,
      {
        method: "POST",
        body: JSON.stringify({
          requests: [
            {
              addSheet: {
                properties: {
                  title: METADATA_SHEET_TITLE,
                  hidden: true,
                  gridProperties: { rowCount: 2_001, columnCount: 6 },
                },
              },
            },
          ],
        }),
      },
    );
    const sheetId = created.replies?.[0]?.addSheet?.properties?.sheetId;
    if (typeof sheetId !== "number") {
      throw new Error("Google created the metadata sheet without returning its ID.");
    }
    await this.request(
      `${SHEETS_API}/${encodeURIComponent(this.config.spreadsheetId)}:batchUpdate`,
      {
        method: "POST",
        body: JSON.stringify({
          requests: [
            {
              addProtectedRange: {
                protectedRange: {
                  range: { sheetId },
                  description: "LV Zion app metadata. Managed by the server.",
                  warningOnly: false,
                  editors: { users: [this.config.serviceAccountEmail] },
                },
              },
            },
          ],
        }),
      },
    );
    await this.writeRanges([
      {
        range: `${a1Sheet(METADATA_SHEET_TITLE)}!A1:F1`,
        values: [[
          "role_id",
          "department_id",
          "column_label",
          "display_name",
          "status",
          "updated_at",
        ]],
      },
    ]);
    return sheetId;
  }

  async createRoleColumn(input: RoleColumnRequest): Promise<{ column: string }> {
    validateStableId("roleId", input.roleId);
    validateStableId("departmentId", input.departmentId);
    const label = input.label.trim();
    if (
      label.length < 2 ||
      label.length > 80 ||
      /[\u0000-\u001f\u007f]/.test(label) ||
      /^[=+\-@]/.test(label)
    ) {
      throw new Error("Role label must be between 2 and 80 safe characters.");
    }

    await this.ensureMetadataSheet();
    const headerRange = `${a1Sheet(this.config.scheduleSheetTitle)}!1:1`;
    const metadataRange = `${a1Sheet(METADATA_SHEET_TITLE)}!A2:F2000`;
    const [headerResult, metadataResult] = await this.readRanges([
      headerRange,
      metadataRange,
    ]);
    const headers = headerResult?.values?.[0] ?? [];
    if (headerRevision(headers) !== input.expectedHeaderRevision) {
      throw new Error("The Sheet columns changed. Refresh before creating this role.");
    }
    const existingRows = metadataResult?.values ?? [];
    if (headers.length >= 256) {
      throw new Error("The Worship Sheet has reached its bounded column limit.");
    }
    if (existingRows.length >= 2_000) {
      throw new Error("The role metadata Sheet has reached its bounded row limit.");
    }
    if (existingRows.some((row) => String(row[0]) === input.roleId)) {
      throw new Error("This role already has a Sheet column.");
    }
    if (headers.some((header) => String(header).trim().toLowerCase() === label.toLowerCase())) {
      throw new Error("A Sheet column already uses this role name.");
    }
    const column = columnLabel(headers.length + 1);
    const blankMetadataIndex = existingRows.findIndex((row) =>
      row.every((value) => String(value ?? "").trim() === "")
    );
    const metadataRow =
      blankMetadataIndex >= 0 ? blankMetadataIndex + 2 : existingRows.length + 2;
    const updatedAt = new Date().toISOString();
    await this.writeRanges([
      {
        range: `${a1Sheet(this.config.scheduleSheetTitle)}!${column}1`,
        values: [[label]],
      },
      {
        range: `${a1Sheet(METADATA_SHEET_TITLE)}!A${metadataRow}:F${metadataRow}`,
        values: [[
          input.roleId,
          input.departmentId,
          column,
          label,
          "active",
          updatedAt,
        ]],
      },
    ]);
    const [verifiedHeader, verifiedMetadata] = await this.readRanges([
      `${a1Sheet(this.config.scheduleSheetTitle)}!${column}1`,
      `${a1Sheet(METADATA_SHEET_TITLE)}!A${metadataRow}:F${metadataRow}`,
    ]);
    if (
      String(verifiedHeader?.values?.[0]?.[0] ?? "") !== label ||
      String(verifiedMetadata?.values?.[0]?.[0] ?? "") !== input.roleId ||
      String(verifiedMetadata?.values?.[0]?.[1] ?? "") !== input.departmentId ||
      String(verifiedMetadata?.values?.[0]?.[2] ?? "") !== column ||
      String(verifiedMetadata?.values?.[0]?.[4] ?? "") !== "active"
    ) {
      let rolledBack = false;
      try {
        const rollback = [
          {
            range: `${a1Sheet(this.config.scheduleSheetTitle)}!${column}1`,
            values: [[""]],
          },
          {
            range: `${a1Sheet(METADATA_SHEET_TITLE)}!A${metadataRow}:F${metadataRow}`,
            values: [["", "", "", "", "", ""]],
          },
        ];
        await this.writeRanges(rollback);
        const [emptyHeader, emptyMetadata] = await this.readRanges(
          rollback.map((entry) => entry.range),
        );
        rolledBack =
          String(emptyHeader?.values?.[0]?.[0] ?? "") === "" &&
          (emptyMetadata?.values?.[0] ?? []).every(
            (value) => String(value ?? "") === "",
          );
      } catch {
        rolledBack = false;
      }
      throw new Error(
        rolledBack
          ? "The role column could not be verified and was restored."
          : "The role column could not be verified and needs administrator reconciliation.",
      );
    }
    return { column };
  }

  private async request<T = unknown>(
    url: string,
    init: RequestInit = {},
  ): Promise<T> {
    const token = await this.tokenProvider.getAccessToken();
    const response = await this.fetchImpl(url, {
      ...init,
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        ...init.headers,
      },
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) {
      throw new Error(`Google Sheets request failed with HTTP ${response.status}.`);
    }
    if (response.status === 204) return undefined as T;
    return response.json() as Promise<T>;
  }
}

function validateStableId(label: string, value: string): void {
  if (!/^[a-z][a-z0-9_]{2,79}$/i.test(value)) {
    throw new Error(`${label} is invalid.`);
  }
}

function validateReadRange(range: string): void {
  if (
    typeof range !== "string" ||
    range.length < 1 ||
    range.length > MAX_RANGE_CHARACTERS ||
    /[\u0000-\u001f\u007f]/.test(range)
  ) {
    throw new Error("The requested Sheet range is invalid.");
  }
}

function validateExplicitWriteRange(range: string): void {
  validateReadRange(range);
  // Writes must name explicit cells or rectangles. Entire rows/columns and
  // linked spreadsheet expressions are never accepted by this gateway.
  if (
    !/^(?:'(?:(?:'')|[^']){1,100}'|[^'!\[\]]{1,100})![A-Z]{1,3}[1-9]\d*(?::[A-Z]{1,3}[1-9]\d*)?$/.test(
      range,
    )
  ) {
    throw new Error("Sheet writes require one bounded explicit A1 range.");
  }
}

function validateWriteValue(value: unknown): void {
  if (
    typeof value !== "string" &&
    typeof value !== "number" &&
    typeof value !== "boolean"
  ) {
    throw new Error("Sheet writes accept only primitive cell values.");
  }
  if (typeof value === "number" && !Number.isFinite(value)) {
    throw new Error("Sheet writes accept only finite numbers.");
  }
  if (typeof value === "string") {
    if (value.length > MAX_CELL_CHARACTERS) {
      throw new Error(
        `Sheet cell text is limited to ${MAX_CELL_CHARACTERS} characters.`,
      );
    }
    if (/^[=+\-@\t\r]/.test(value)) {
      throw new Error("Formula-like Sheet values are not allowed.");
    }
  }
}
