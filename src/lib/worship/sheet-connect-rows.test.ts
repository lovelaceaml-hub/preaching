import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { SHEET_SERVICE_ID_PATTERN } from "./service";
import { readCanonicalWorshipSheet } from "./sheet-sync";

/**
 * Proves the rows `scripts/build-worship-sheet-rows.mjs` generates are accepted
 * by the app's own Sheet reader before anybody pastes them into the live Sheet.
 *
 * The generated file is gitignored (it carries member names), so this skips
 * when it has not been built.
 */
const ROWS_FILE = join(
  process.cwd(),
  "data",
  "sheet-connect",
  "schedule-rows.tsv",
);
const SCHEDULE_TAB = "LV Zion Schedule";

function generatedRows(): string[][] {
  return readFileSync(ROWS_FILE, "utf8")
    .split("\n")
    .filter((line) => line.trim())
    .map((line) => line.split("\t"));
}

/** Stands in for the live Sheet: the generated tab, plus the empty metadata
 *  tab the app creates for itself when the first duty role is added. */
function gatewayFor(rows: string[][]) {
  return {
    async readRanges(ranges: readonly string[]) {
      return ranges.map((range) => ({
        range,
        values: range.includes("_LVZION_META")
          ? [[
              "role_id",
              "department_id",
              "column_label",
              "display_name",
              "status",
              "updated_at",
            ]]
          : rows,
      }));
    },
    async writeRanges() {
      throw new Error("This test never writes.");
    },
  };
}

describe.skipIf(!existsSync(ROWS_FILE))("generated worship schedule rows", () => {
  it("is read by the app without a contract error", async () => {
    const rows = generatedRows();
    const snapshot = await readCanonicalWorshipSheet({
      gateway: gatewayFor(rows),
      scheduleSheetTitle: SCHEDULE_TAB,
    });

    expect(snapshot.rows).toHaveLength(rows.length - 1);
    expect(snapshot.roles).toEqual([]);
    expect(snapshot.revision).toMatch(/^sha256:[a-f0-9]{64}$/);
  });

  it("gives every service a unique ID and a complete system row", async () => {
    const snapshot = await readCanonicalWorshipSheet({
      gateway: gatewayFor(generatedRows()),
      scheduleSheetTitle: SCHEDULE_TAB,
    });

    const ids = snapshot.rows.map((row) => row.rowKey);
    expect(new Set(ids).size).toBe(ids.length);

    // The canonical import validates row keys with its own pattern; the July
    // 31 preview rejected all 134 rows because it used the app's internal
    // prefix+hex ID rule instead of the Sheet contract's. Guard both layers.
    for (const id of ids) {
      expect(id).toMatch(SHEET_SERVICE_ID_PATTERN);
    }

    for (const row of snapshot.rows) {
      expect(String(row.values.service_date)).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(String(row.values.local_start_time)).toMatch(
        /^(?:[01]\d|2[0-3]):[0-5]\d$/,
      );
      expect(row.values.timezone).toBe("America/Los_Angeles");
      expect([
        "tuesday",
        "saturday_morning",
        "saturday_afternoon",
        "saturday_evening",
        "special",
      ]).toContain(String(row.values.service_slot));
      expect(["draft", "published", "changed", "cancelled"]).toContain(
        String(row.values.service_state),
      );
      expect(String(row.values.service_name).trim().length).toBeGreaterThanOrEqual(2);
      expect(Number(row.values.revision)).toBeGreaterThanOrEqual(1);
    }
  });

  it("never repeats a date in a slot the database holds unique", async () => {
    const snapshot = await readCanonicalWorshipSheet({
      gateway: gatewayFor(generatedRows()),
      scheduleSheetTitle: SCHEDULE_TAB,
    });

    const standard = snapshot.rows
      .filter((row) => String(row.values.service_slot) !== "special")
      .map((row) => `${row.values.service_date}:${row.values.service_slot}`);
    expect(new Set(standard).size).toBe(standard.length);
  });
});
