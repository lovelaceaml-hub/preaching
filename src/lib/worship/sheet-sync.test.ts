import { describe, expect, it } from "vitest";

import {
  WORSHIP_SHEET_MAX_ROWS,
  WorshipSheetSyncError,
  applyDepartmentOwnedWorshipSheetPatch,
  previewStandardWorshipServiceRows,
  previewWorshipRoleColumn,
  readCanonicalWorshipSheet,
  writeStandardWorshipServiceRows,
  type SheetValueRangeLike,
  type WorshipSheetSyncGateway,
} from "./sheet-sync";

const SYSTEM_HEADERS = [
  "Service ID",
  "Service Date",
  "Service Slot",
  "Service Name",
  "Local Start Time",
  "Timezone",
  "Service State",
  "Revision",
];
const METADATA_HEADERS = [
  "role_id",
  "department_id",
  "column_label",
  "display_name",
  "status",
  "updated_at",
];

function fixture(options: {
  presiderHeader?: string;
  prayerStatus?: "active" | "archived";
} = {}) {
  return {
    schedule: [
      [...SYSTEM_HEADERS, options.presiderHeader ?? "Presider", "Prayer"],
      [
        "service_20260804_tuesday",
        "2026-08-04",
        "tuesday",
        "Tuesday Service",
        "20:00",
        "America/Los_Angeles",
        "draft",
        1,
        "Anthony",
        "Jordan",
      ],
    ] as Array<Array<string | number | boolean>>,
    metadata: [
      METADATA_HEADERS,
      [
        "role_presider",
        "dept_worship",
        "I",
        "Presider",
        "active",
        "2026-07-29T12:00:00.000Z",
      ],
      [
        "role_prayer",
        "dept_prayer",
        "J",
        "Prayer",
        options.prayerStatus ?? "active",
        "2026-07-29T12:00:00.000Z",
      ],
    ] as Array<Array<string | number | boolean>>,
  };
}

function columnIndex(
  label: string,
): number {
  return label
    .split("")
    .reduce(
      (total, character) =>
        total * 26 + character.charCodeAt(0) - "A".charCodeAt(0) + 1,
      0,
    );
}

function exactRange(
  state: ReturnType<typeof fixture>,
  range: string,
): Array<Array<string | number | boolean>> {
  const match = /!([A-Z]+)(\d+)(?::([A-Z]+)(\d+))?$/.exec(range);
  if (!match) return [];
  const startColumn = columnIndex(match[1]!);
  const startRow = Number(match[2]);
  const endColumn = match[3] ? columnIndex(match[3]) : startColumn;
  const endRow = match[4] ? Number(match[4]) : startRow;
  const values: Array<Array<string | number | boolean>> = [];
  for (let row = startRow; row <= endRow; row += 1) {
    values.push(
      (state.schedule[row - 1] ?? []).slice(startColumn - 1, endColumn),
    );
  }
  return values;
}

function createGateway(
  state: ReturnType<typeof fixture>,
  options: { failFirstVerification?: boolean } = {},
): WorshipSheetSyncGateway & { writes: SheetValueRangeLike[][] } {
  let verificationFailed = false;
  const writes: SheetValueRangeLike[][] = [];
  return {
    writes,
    async readRanges(ranges) {
      if (ranges.length === 2 && ranges[0]?.includes("!A1:")) {
        return [
          { range: ranges[0]!, values: state.schedule },
          { range: ranges[1]!, values: state.metadata },
        ];
      }
      if (
        options.failFirstVerification &&
        writes.length === 1 &&
        !verificationFailed
      ) {
        verificationFailed = true;
        return ranges.map((range) => ({
          range,
          values: [["unexpected"]],
        }));
      }
      return ranges.map((range) => {
        return {
          range,
          values: exactRange(state, range),
        };
      });
    },
    async writeRanges(data) {
      writes.push(data.map((entry) => ({
        range: entry.range,
        values: entry.values.map((row) => [...row]),
      })));
      for (const entry of data) {
        const match = /!([A-Z]+)(\d+)(?::([A-Z]+)(\d+))?$/.exec(entry.range);
        if (!match) continue;
        const startColumn = columnIndex(match[1]!);
        const startRow = Number(match[2]);
        entry.values.forEach((valueRow, rowOffset) => {
          const row = startRow - 1 + rowOffset;
          state.schedule[row] ??= [];
          valueRow.forEach((value, columnOffset) => {
            state.schedule[row]![startColumn - 1 + columnOffset] = value;
          });
        });
      }
    },
  };
}

async function snapshotFor(
  state: ReturnType<typeof fixture>,
  gateway = createGateway(state),
) {
  return readCanonicalWorshipSheet({
    gateway,
    scheduleSheetTitle: "2026 Entry",
  });
}

describe("canonical Worship Google Sheet synchronization", () => {
  it("blocks stale revisions before writing", async () => {
    const state = fixture();
    const gateway = createGateway(state);

    await expect(applyDepartmentOwnedWorshipSheetPatch({
      gateway,
      scheduleSheetTitle: "2026 Entry",
      departmentId: "dept_worship",
      patch: {
        baseRevision: `sha256:${"0".repeat(64)}`,
        changes: [{
          rowKey: "service_20260804_tuesday",
          columnKey: "role_presider",
          value: "New Presider",
        }],
      },
    })).rejects.toMatchObject({ code: "stale_revision" });
    expect(gateway.writes).toHaveLength(0);
  });

  it("derives ownership from protected metadata and blocks cross-department cells", async () => {
    const state = fixture();
    const gateway = createGateway(state);
    const snapshot = await snapshotFor(state, gateway);

    await expect(applyDepartmentOwnedWorshipSheetPatch({
      gateway,
      scheduleSheetTitle: "2026 Entry",
      departmentId: "dept_worship",
      patch: {
        baseRevision: snapshot.revision,
        changes: [{
          rowKey: "service_20260804_tuesday",
          columnKey: "role_prayer",
          value: "Unowned Change",
        }],
      },
    })).rejects.toMatchObject({
      code: "invalid_patch",
      details: expect.arrayContaining([
        expect.objectContaining({ code: "unowned_column" }),
      ]),
    });
    expect(gateway.writes).toHaveLength(0);
  });

  it("restores previous cells when exact post-write verification is partial", async () => {
    const state = fixture();
    const gateway = createGateway(state, { failFirstVerification: true });
    const snapshot = await snapshotFor(state, gateway);

    await expect(applyDepartmentOwnedWorshipSheetPatch({
      gateway,
      scheduleSheetTitle: "2026 Entry",
      departmentId: "dept_worship",
      patch: {
        baseRevision: snapshot.revision,
        changes: [{
          rowKey: "service_20260804_tuesday",
          columnKey: "role_presider",
          value: "New Presider",
        }],
      },
    })).rejects.toMatchObject({ code: "write_failed_rolled_back" });
    expect(gateway.writes).toHaveLength(2);
    expect(state.schedule[1]?.[8]).toBe("Anthony");
  });

  it("retains a stable role mapping when its display header is renamed", async () => {
    const state = fixture({ presiderHeader: "Leading Presider" });
    const snapshot = await snapshotFor(state);

    expect(snapshot.roles[0]).toMatchObject({
      roleId: "role_presider",
      columnLabel: "I",
      columnKey: "role_presider",
      header: "Leading Presider",
      displayName: "Presider",
    });
    expect(
      snapshot.contract.columns.find((column) => column.roleId === "role_presider"),
    ).toMatchObject({ key: "role_presider", header: "Leading Presider" });
  });

  it("keeps archived role metadata but excludes it from department writes", async () => {
    const state = fixture({ prayerStatus: "archived" });
    const gateway = createGateway(state);
    const snapshot = await snapshotFor(state, gateway);

    expect(snapshot.roles.find((role) => role.roleId === "role_prayer"))
      .toMatchObject({ columnLabel: "J", status: "archived" });
    await expect(applyDepartmentOwnedWorshipSheetPatch({
      gateway,
      scheduleSheetTitle: "2026 Entry",
      departmentId: "dept_prayer",
      patch: {
        baseRevision: snapshot.revision,
        changes: [{
          rowKey: "service_20260804_tuesday",
          columnKey: "role_prayer",
          value: "Archived Change",
        }],
      },
    })).rejects.toMatchObject({
      code: "invalid_patch",
      details: expect.arrayContaining([
        expect.objectContaining({ code: "unowned_column" }),
      ]),
    });
    expect(gateway.writes).toHaveLength(0);
  });

  it("rejects a mocked Google response beyond the requested row cap", async () => {
    const state = fixture();
    state.schedule.push([], [], []);
    const gateway = createGateway(state);

    await expect(readCanonicalWorshipSheet({
      gateway,
      scheduleSheetTitle: "2026 Entry",
      maxRows: 2,
    })).rejects.toMatchObject({
      code: "sheet_too_large",
    });
  });

  it("previews a role column without a write and previews bounded service rows", async () => {
    const state = fixture();
    const gateway = createGateway(state);
    const snapshot = await snapshotFor(state, gateway);
    const role = previewWorshipRoleColumn(snapshot, {
      roleId: "role_reader",
      departmentId: "dept_worship",
      label: "Reader",
    });
    const services = previewStandardWorshipServiceRows({
      snapshot,
      drafts: [{
        serviceId: "service_20260808_morning",
        serviceDate: "2026-08-08",
        serviceSlot: "saturday_morning",
        serviceName: "Saturday Morning Service",
        localStartTime: "09:00",
        timezone: "America/Los_Angeles",
        serviceState: "draft",
        revision: 1,
      }],
    });

    expect(role).toMatchObject({
      columnLabel: "K",
      metadataRowNumber: 4,
      expectedHeaderRevision: snapshot.headerRevision,
    });
    expect(services.rows[0]).toMatchObject({
      rowNumber: 3,
      range: "'2026 Entry'!A3:H3",
    });
    expect(gateway.writes).toHaveLength(0);
  });

  it("writes an admin-reviewed standard-service preview to explicit system cells", async () => {
    const state = fixture();
    const gateway = createGateway(state);
    const snapshot = await snapshotFor(state, gateway);
    const preview = previewStandardWorshipServiceRows({
      snapshot,
      drafts: [{
        serviceId: "service_20260808_morning",
        serviceDate: "2026-08-08",
        serviceSlot: "saturday_morning",
        serviceName: "Saturday Morning Service",
        localStartTime: "09:00",
        timezone: "America/Los_Angeles",
        serviceState: "draft",
        revision: 1,
      }],
    });

    const result = await writeStandardWorshipServiceRows({
      gateway,
      preview,
    });

    expect(result).toMatchObject({
      verified: true,
      previousRevision: snapshot.revision,
      writtenRanges: ["'2026 Entry'!A3:H3"],
    });
    expect(state.schedule[2]).toEqual([
      "service_20260808_morning",
      "2026-08-08",
      "saturday_morning",
      "Saturday Morning Service",
      "09:00",
      "America/Los_Angeles",
      "draft",
      1,
    ]);
  });

  it("keeps the production row cap explicit", () => {
    expect(WORSHIP_SHEET_MAX_ROWS).toBe(2_000);
    expect(WorshipSheetSyncError).toBeTypeOf("function");
  });
});
