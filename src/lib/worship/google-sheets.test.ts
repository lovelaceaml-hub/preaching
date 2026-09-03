// test-only: the service account and private key below are fictional fixtures, not credentials.
import { describe, expect, it, vi } from "vitest";

import {
  columnLabel,
  headerRevision,
  WorshipGoogleSheetsGateway,
  type WorshipSheetConfig,
} from "./google-sheets";

const config: WorshipSheetConfig = {
  spreadsheetId: "spreadsheet_12345678901234567890",
  scheduleSheetTitle: "2026 Entry",
  serviceAccountEmail: "lv-zion@example.iam.gserviceaccount.com",
  privateKey: "-----BEGIN PRIVATE KEY-----\ntest\n-----END PRIVATE KEY-----",
};

const tokenProvider = {
  getAccessToken: vi.fn(async () => "safe-test-token"),
};

describe("Google Sheet contract", () => {
  it("converts one-based column indexes to A1 labels", () => {
    expect(columnLabel(1)).toBe("A");
    expect(columnLabel(26)).toBe("Z");
    expect(columnLabel(27)).toBe("AA");
    expect(columnLabel(703)).toBe("AAA");
  });

  it("produces a deterministic header revision", () => {
    expect(headerRevision(["Date", "Service", "Presider"]))
      .toBe(headerRevision(["Date", "Service", "Presider"]));
    expect(headerRevision(["Date", "Service", "Presider"]))
      .not.toBe(headerRevision(["Date", "Service", "Prayer"]));
  });

  it("reads several ranges in one authenticated request", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      valueRanges: [
        { range: "'2026 Entry'!1:1", values: [["Date", "Service"]] },
      ],
    }), { status: 200 }));
    const gateway = new WorshipGoogleSheetsGateway(
      config,
      fetchMock as typeof fetch,
      tokenProvider,
    );
    const result = await gateway.readRanges(["'2026 Entry'!1:1"]);

    expect(result[0]?.values[0]).toEqual(["Date", "Service"]);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain("values:batchGet");
    expect(String(new Headers(init.headers).get("Authorization"))).toBe(
      "Bearer safe-test-token",
    );
  });

  it("refuses to create a role from a stale header", async () => {
    const responses = [
      new Response(JSON.stringify({
        sheets: [{ properties: { title: "_LVZION_META", sheetId: 77 } }],
      }), { status: 200 }),
      new Response(JSON.stringify({
        valueRanges: [
          { range: "'2026 Entry'!1:1", values: [["Date", "Presider"]] },
          { range: "'_LVZION_META'!A2:F2000", values: [] },
        ],
      }), { status: 200 }),
    ];
    const fetchMock = vi.fn(async () => responses.shift()!);
    const gateway = new WorshipGoogleSheetsGateway(
      config,
      fetchMock as typeof fetch,
      tokenProvider,
    );

    await expect(gateway.createRoleColumn({
      roleId: "role_prayer",
      departmentId: "dept_worship",
      label: "Prayer",
      expectedHeaderRevision: headerRevision(["Date"]),
    })).rejects.toThrow("Sheet columns changed");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("writes only explicit ranges with RAW values", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      totalUpdatedCells: 1,
    }), { status: 200 }));
    const gateway = new WorshipGoogleSheetsGateway(
      config,
      fetchMock as typeof fetch,
      tokenProvider,
    );

    await gateway.writeRanges([{
      range: "'2026 Entry'!H2",
      values: [["Anthony"]],
    }]);

    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toMatchObject({
      valueInputOption: "RAW",
      includeValuesInResponse: false,
      data: [{
        range: "'2026 Entry'!H2",
        values: [["Anthony"]],
      }],
    });
  });

  it("rejects formulas and non-explicit write ranges before Google is called", async () => {
    const fetchMock = vi.fn();
    const gateway = new WorshipGoogleSheetsGateway(
      config,
      fetchMock as typeof fetch,
      tokenProvider,
    );

    await expect(gateway.writeRanges([{
      range: "'2026 Entry'!H2",
      values: [["=IMPORTDATA(\"https://example.com\")"]],
    }])).rejects.toThrow("Formula-like");
    await expect(gateway.writeRanges([{
      range: "'2026 Entry'!H:H",
      values: [["Anthony"]],
    }])).rejects.toThrow("explicit A1");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
