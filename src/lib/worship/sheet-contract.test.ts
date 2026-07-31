import { describe, expect, it } from "vitest";

import {
  buildWorshipSheetContract,
  hashWorshipSheetRevision,
  validateWorshipSheetOwnedPatch,
  worshipRoleForSheetColumn,
  worshipSheetColumnForRole,
  type WorshipSheetRow,
} from "./sheet-contract";

const roleMappings = [
  {
    roleId: "wrole_presider",
    sheetColumnKey: "duty_presider",
    sheetHeader: "Presider",
    position: 0,
  },
  {
    roleId: "wrole_prayer",
    sheetColumnKey: "duty_prayer",
    sheetHeader: "Prayer",
    position: 1,
  },
] as const;

const rows: WorshipSheetRow[] = [
  {
    rowKey: "wrow_august_8_morning",
    values: {
      service_id: "wsvc_august_8_morning",
      service_date: "2026-08-08",
      service_slot: "saturday_morning",
      local_start_time: "09:00",
      timezone: "America/Los_Angeles",
      service_state: "draft",
      revision: "ignored-by-hash",
      duty_presider: "wmbr_anna",
      duty_prayer: "wmbr_ben",
    },
  },
  {
    rowKey: "wrow_august_4",
    values: {
      service_id: "wsvc_august_4",
      service_date: "2026-08-04",
      service_slot: "tuesday",
      local_start_time: "20:00",
      timezone: "America/Los_Angeles",
      service_state: "draft",
      duty_presider: "wmbr_cora",
      duty_prayer: null,
    },
  },
];

describe("worship Sheet contract", () => {
  it("maps stable role IDs to stable column keys in explicit position order", () => {
    const contract = buildWorshipSheetContract(roleMappings.slice().reverse());

    expect(worshipSheetColumnForRole(contract, "wrole_presider")).toMatchObject({
      key: "duty_presider",
      header: "Presider",
      kind: "role",
    });
    expect(worshipRoleForSheetColumn(contract, "duty_prayer"))
      .toBe("wrole_prayer");
    expect(contract.columns.slice(-2).map((column) => column.key)).toEqual([
      "duty_presider",
      "duty_prayer",
    ]);
  });

  it("rejects role mappings that could alias or move columns", () => {
    expect(() =>
      buildWorshipSheetContract([
        ...roleMappings,
        {
          roleId: "wrole_translation",
          sheetColumnKey: "duty_presider",
          sheetHeader: "Translation",
          position: 2,
        },
      ])
    ).toThrow("sheetColumnKey values must be unique");
    expect(() =>
      buildWorshipSheetContract([{
        roleId: "wrole_presider",
        sheetColumnKey: "service_date",
        sheetHeader: "Presider",
        position: 0,
      }])
    ).toThrow("reserved");
    expect(() =>
      buildWorshipSheetContract([{
        roleId: "wrole_presider",
        sheetColumnKey: "duty_presider",
        sheetHeader: "Presider",
        position: 1,
      }])
    ).toThrow("contiguous");
  });

  it("hashes the contract and rows independent of row or object-key order", () => {
    const contract = buildWorshipSheetContract(roleMappings);
    const first = hashWorshipSheetRevision(contract, rows);
    const reordered = hashWorshipSheetRevision(
      contract,
      rows.slice().reverse().map((row) => ({
        rowKey: row.rowKey,
        values: Object.fromEntries(Object.entries(row.values).reverse()),
      }))
    );
    const changed = hashWorshipSheetRevision(contract, [
      { ...rows[0], values: { ...rows[0].values, duty_prayer: "wmbr_cora" } },
      rows[1],
    ]);

    expect(first).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(reordered).toBe(first);
    expect(changed).not.toBe(first);
    expect(hashWorshipSheetRevision(
      buildWorshipSheetContract([
        { ...roleMappings[0], sheetHeader: "Presiding Elder" },
        roleMappings[1],
      ]),
      rows
    )).not.toBe(first);
  });

  it("does not recursively include the revision cell in its hash", () => {
    const contract = buildWorshipSheetContract(roleMappings);
    const first = hashWorshipSheetRevision(contract, rows);
    const withDifferentRevisionCell = rows.map((row) => ({
      ...row,
      values: { ...row.values, revision: "another-value" },
    }));
    expect(hashWorshipSheetRevision(contract, withDifferentRevisionCell))
      .toBe(first);
    expect(() =>
      hashWorshipSheetRevision(contract, [{
        ...rows[0],
        values: { ...rows[0].values, unknown_column: "not-contracted" },
      }])
    ).toThrow("unknown column");
  });

  it("accepts a current patch only for explicitly owned role columns", () => {
    const contract = buildWorshipSheetContract(roleMappings);
    const revision = hashWorshipSheetRevision(contract, rows);
    const result = validateWorshipSheetOwnedPatch({
      contract,
      currentRevision: revision,
      ownedColumnKeys: ["duty_prayer"],
      knownRowKeys: rows.map((row) => row.rowKey),
      patch: {
        baseRevision: revision,
        changes: [
          {
            rowKey: "wrow_august_8_morning",
            columnKey: "duty_prayer",
            value: "wmbr_cora",
          },
          {
            rowKey: "wrow_august_4",
            columnKey: "duty_prayer",
            value: "wmbr_ben",
          },
        ],
      },
    });

    expect(result.valid).toBe(true);
    expect(result.errors).toEqual([]);
    expect(result.normalizedChanges.map((change) => change.rowKey)).toEqual([
      "wrow_august_4",
      "wrow_august_8_morning",
    ]);
  });

  it("rejects stale, unowned, system, duplicate, and formula patches", () => {
    const contract = buildWorshipSheetContract(roleMappings);
    const revision = hashWorshipSheetRevision(contract, rows);
    const result = validateWorshipSheetOwnedPatch({
      contract,
      currentRevision: revision,
      ownedColumnKeys: ["duty_prayer"],
      knownRowKeys: rows.map((row) => row.rowKey),
      patch: {
        baseRevision: `sha256:${"0".repeat(64)}`,
        changes: [
          {
            rowKey: "wrow_august_4",
            columnKey: "duty_presider",
            value: "wmbr_anna",
          },
          {
            rowKey: "wrow_august_4",
            columnKey: "service_date",
            value: "2026-08-05",
          },
          {
            rowKey: "wrow_august_8_morning",
            columnKey: "duty_prayer",
            value: "=IMPORTDATA(\"https://example.test\")",
          },
          {
            rowKey: "wrow_august_8_morning",
            columnKey: "duty_prayer",
            value: "wmbr_ben",
          },
        ],
      },
    });

    expect(result.valid).toBe(false);
    expect(result.errors.map((error) => error.code)).toEqual(
      expect.arrayContaining([
        "revision_conflict",
        "unowned_column",
        "system_column",
        "formula_value",
        "duplicate_cell",
      ])
    );
  });
});
