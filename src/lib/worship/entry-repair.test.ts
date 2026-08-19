import { describe, expect, it } from "vitest";

import {
  buildEntryRepairPreview,
  entryRepairPlanChangeCount,
  normalizeEntryRepairName,
  parseEntryRepairResolutionMap,
  parseEntryRepairSource,
  readEntryRepairSource,
} from "./entry-repair";

function rawMapping(overrides: Partial<{
  cellKey: string;
  rawValue: string;
  normalizedValue: string;
  departmentName: string;
  roleName: string;
  roleKey: string;
}> = {}) {
  const rawValue = overrides.rawValue ?? "S.Elena";
  return {
    cellKey: overrides.cellKey ?? "2:R:1",
    sourceRowNumber: 2,
    sourceColumnLabel: "R",
    sourceColumnHeader: "Translation #1",
    rawValue,
    normalizedValue: overrides.normalizedValue ?? normalizeEntryRepairName(rawValue),
    serviceDate: "2026-08-01",
    serviceSlot: "saturday_morning" as const,
    serviceName: "Sabbath Day",
    departmentName: overrides.departmentName ?? "Translation",
    roleName: overrides.roleName ?? "Translation #1",
    roleKey: overrides.roleKey ?? "translation:translation_1",
    position: 1,
  };
}

const headers = [
  "",
  "2026 WORSHIP DUTY SCHEDULE Date May 2026 June 2026 July 2026 August 2026",
  "Service",
  "Worship",
  "WORSHIP Presider",
  "Sermon",
  "Prayer of Thanks",
  "Closing Prayer",
  "Choir Song",
  "USHER SISTERS Usher Door",
  "Usher Front",
  "Usher Back",
  "USHER BROTHERS Usher #1",
  "Usher #2",
  "Lobby Security",
  "LOBBY Lobby Desk #1",
  "Lobby Desk #2",
  "TRANSLATION Translation #1",
  "Translation #2",
  "MEDIA Media Booth #1",
  "Media Booth #2",
];

const categoryHeaders = [
  "",
  "2026 WORSHIP DUTY SCHEDULE",
  "",
  "",
  "WORSHIP",
  "",
  "",
  "",
  "",
  "USHER SISTERS",
  "",
  "",
  "USHER BROTHERS",
  "",
  "",
  "LOBBY",
  "",
  "TRANSLATION",
  "",
  "MEDIA",
  "",
];

const fieldHeaders = [
  "",
  "Date May 2026 June 2026 July 2026 August 2026",
  "Service",
  "Worship",
  "Presider",
  "Sermon",
  "Prayer of Thanks",
  "Closing Prayer",
  "Choir Song",
  "Usher Door",
  "Usher Front",
  "Usher Back",
  "Usher #1",
  "Usher #2",
  "Lobby Security",
  "Lobby Desk #1",
  "Lobby Desk #2",
  "Translation #1",
  "Translation #2",
  "Media Booth #1",
  "Media Booth #2",
];

function row(date: string, service: string, presider = ""): string[] {
  const values = Array.from({ length: headers.length }, () => "");
  values[1] = date;
  values[2] = service;
  values[3] = date.startsWith("Tue") ? "Third Day" : "Sabbath Day";
  values[4] = presider;
  return values;
}

describe("2026 Entry repair source", () => {
  it("normalizes only presentation differences and keeps aliases unmatched", () => {
    expect(normalizeEntryRepairName("B.Davidson")).toBe("b davidson");
    expect(normalizeEntryRepairName("B. Davidson")).toBe("b davidson");
    expect(normalizeEntryRepairName("D. Chris K")).toBe("d chris k");
    expect(normalizeEntryRepairName("D. Chris K")).not.toBe(
      normalizeEntryRepairName("D. Chris Kane"),
    );
  });

  it("reads only the bounded August rows and hashes the relevant source", () => {
    const parsed = parseEntryRepairSource([
      headers,
      row("Sat, Jul 25", "Morning", "B.July"),
      row("Sat, Aug 01", "Morning", "B.Davidson"),
      row("Tue, Aug 04", "Evening", "D.Caleb"),
      row("Sat, Sep 05", "Morning", "B.September"),
    ]);

    expect(parsed.sourceTab).toBe("2026 Entry");
    expect(parsed.sourceRowCount).toBe(2);
    expect(parsed.ignoredOutOfMonthRowCount).toBe(2);
    expect(parsed.mappings).toHaveLength(2);
    expect(parsed.mappings[0]).toMatchObject({
      serviceDate: "2026-08-01",
      serviceSlot: "saturday_morning",
      sourceColumnLabel: "E",
      normalizedValue: "b davidson",
    });
    expect(parsed.revision).toMatch(/^sha256:[a-f0-9]{64}$/);
  });

  it("ignores a blank repeated month divider while keeping malformed data rows blocked", () => {
    const divider = Array.from({ length: headers.length }, () => "");
    divider[1] = "August 2026";
    const parsed = parseEntryRepairSource([
      headers,
      row("Sat, Aug 01", "Morning", "B.Davidson"),
      divider,
      row("Sat, Sep 05", "Morning", "B.September"),
    ]);

    expect(parsed.sourceRowCount).toBe(1);
    expect(parsed.mappings[0]).toMatchObject({ sourceRowNumber: 2, serviceDate: "2026-08-01" });

    for (const populatedIndex of [0, 2, 4]) {
      const malformedDivider = [...divider];
      malformedDivider[populatedIndex] = "B.Unknown";
      expect(() => parseEntryRepairSource([
        headers,
        row("Sat, Aug 01", "Morning", "B.Davidson"),
        malformedDivider,
      ])).toThrow("Source row 3 has an invalid date: August 2026.");
    }
  });

  it("uses a read-only gateway contract and never needs a Sheet write", async () => {
    let readCalls = 0;
    const source = await readEntryRepairSource({
      async readRanges(ranges) {
        readCalls += 1;
        if (readCalls === 1) {
          expect(ranges).toEqual(["'2026 Entry'!A1:U2", "'2026 Entry'!B3:C2001"]);
          return [
            { range: ranges[0], values: [categoryHeaders, fieldHeaders] },
            { range: ranges[1], values: [["Sat, Aug 01", "Morning"], ["Sat, Jul 25", "Morning"], ["Sat, Sep 05", "Morning"]] },
          ];
        }
        expect(ranges).toEqual(["'2026 Entry'!A3:U3"]);
        return [{ range: ranges[0], values: [row("Sat, Aug 01", "Morning", "B.Davidson")] }];
      },
    });
    expect(readCalls).toBe(2);
    expect(source.mappings).toHaveLength(1);
    expect(source.ignoredOutOfMonthRowCount).toBe(2);
    expect(source.mappings[0]).toMatchObject({ sourceRowNumber: 3, cellKey: "3:E:1" });
    expect(source.headers[4]).toBe("WORSHIP Presider");
  });

  it("blocks a source shape that is not the reviewed 248-cell, 25-unmatched snapshot", () => {
    const source = {
      sourceTab: "2026 Entry" as const,
      month: "2026-08" as const,
      revision: "sha256:" + "d".repeat(64),
      headers,
      mappings: Array.from({ length: 249 }, (_, index) => rawMapping({
        cellKey: `${index + 2}:R:1`,
        rawValue: "B.Unknown",
      })),
      serviceKeys: ["2026-08-01:saturday_morning"],
      mediaCellCount: 0,
      sourceRowCount: 1,
      ignoredOutOfMonthRowCount: 0,
    };
    const preview = buildEntryRepairPreview(source, {
      roles: [{ id: "wrole_translation_1", departmentId: "wdep_translation", departmentName: "Translation", name: "Translation #1", positionsPerService: 1 }],
      roster: [{ id: "wros_jason", departmentId: "wdep_translation", displayName: "B. Jason", active: true }],
      services: [{ id: "wsvc_aug_1", serviceDate: "2026-08-01", serviceSlot: "saturday_morning", name: "Sabbath Morning", state: "published" }],
      assignments: [],
      mediaAssignmentCount: 0,
    });
    expect(preview.errors.map((error) => error.code)).toEqual(expect.arrayContaining([
      "source_cell_count_changed",
      "unmatched_count_changed",
    ]));
    expect(preview.canApply).toBe(false);
  });

  it("requires a decision shape with a same-cell key and a reason for leave-empty", () => {
    expect(parseEntryRepairResolutionMap({
      "2:E:1": { decision: "assign", rosterEntryId: "wros_member_1" },
      "3:E:1": { decision: "leave_empty", reason: "No active same-department roster entry." },
    })).toEqual({
      "2:E:1": { decision: "assign", rosterEntryId: "wros_member_1" },
      "3:E:1": { decision: "leave_empty", reason: "No active same-department roster entry." },
    });
    expect(() => parseEntryRepairResolutionMap({
      "2:E:1": { decision: "leave_empty", reason: "no" },
    })).toThrow("reason");
  });

  it("does not treat an already-empty leave-empty cell as a change", () => {
    expect(entryRepairPlanChangeCount([
      { proposedState: "published", proposedRosterEntryId: "wros_1", currentAssignment: { id: "wasn_1", rosterEntryId: "wros_1", displayName: "B. One", state: "published" } },
      { proposedState: "published", proposedRosterEntryId: "wros_2", currentAssignment: null },
      { proposedState: "empty", proposedRosterEntryId: null, currentAssignment: null },
      { proposedState: "empty", proposedRosterEntryId: null, currentAssignment: { id: "wasn_2", rosterEntryId: "wros_3", displayName: "B. Three", state: "published" } },
    ])).toBe(2);
  });

  it("blocks Media when either the source or the August database is non-empty", () => {
    const source = {
      sourceTab: "2026 Entry" as const,
      month: "2026-08" as const,
      revision: "sha256:" + "a".repeat(64),
      headers,
      mappings: [rawMapping({ rawValue: "B.Jason", normalizedValue: "b jason" })],
      serviceKeys: ["2026-08-01:saturday_morning"],
      mediaCellCount: 0,
      sourceRowCount: 1,
      ignoredOutOfMonthRowCount: 0,
    };
    const preview = buildEntryRepairPreview(source, {
      roles: [{ id: "wrole_translation_1", departmentId: "wdep_translation", departmentName: "Translation", name: "Translation #1", positionsPerService: 1 }],
      roster: [{ id: "wros_jason", departmentId: "wdep_translation", displayName: "B. Jason", active: true }],
      services: [{ id: "wsvc_aug_1", serviceDate: "2026-08-01", serviceSlot: "saturday_morning", name: "Sabbath Morning", state: "published" }],
      assignments: [],
      mediaAssignmentCount: 1,
    });
    expect(preview.mediaEmpty).toBe(false);
    expect(preview.errors.some((error) => error.code === "media_database_not_empty")).toBe(true);
    expect(preview.canApply).toBe(false);
  });

  it("does not permit a cross-department explicit owner", () => {
    const source = {
      sourceTab: "2026 Entry" as const,
      month: "2026-08" as const,
      revision: "sha256:" + "b".repeat(64),
      headers,
      mappings: [rawMapping({ cellKey: "2:P:1", departmentName: "Lobby", roleName: "Lobby Desk #1", roleKey: "lobby:lobby_desk_1", rawValue: "S. Estefany" })],
      serviceKeys: ["2026-08-01:saturday_morning"],
      mediaCellCount: 0,
      sourceRowCount: 1,
      ignoredOutOfMonthRowCount: 0,
    };
    const preview = buildEntryRepairPreview(source, {
      roles: [{ id: "wrole_lobby_1", departmentId: "wdep_lobby", departmentName: "Lobby", name: "Lobby Desk #1", positionsPerService: 1 }],
      roster: [
        { id: "wros_estefany_sisters", departmentId: "wdep_sisters", displayName: "S. Estefany", active: true },
        { id: "wros_lupita", departmentId: "wdep_lobby", displayName: "S. Lupita", active: true },
      ],
      services: [{ id: "wsvc_aug_1", serviceDate: "2026-08-01", serviceSlot: "saturday_morning", name: "Sabbath Morning", state: "published" }],
      assignments: [],
      mediaAssignmentCount: 0,
    }, { "2:P:1": { decision: "assign", rosterEntryId: "wros_estefany_sisters" } });
    expect(preview.mappings[0]?.rosterChoices.map((choice) => choice.id)).toEqual(["wros_lupita"]);
    expect(preview.canApply).toBe(false);
    expect(preview.mappings[0]?.blockingError).toContain("active roster entry");
  });

  it("surfaces the current assignment and blocks a pending app edit", () => {
    const source = {
      sourceTab: "2026 Entry" as const,
      month: "2026-08" as const,
      revision: "sha256:" + "c".repeat(64),
      headers,
      mappings: [rawMapping({ rawValue: "B.Jason", normalizedValue: "b jason" })],
      serviceKeys: ["2026-08-01:saturday_morning"],
      mediaCellCount: 0,
      sourceRowCount: 1,
      ignoredOutOfMonthRowCount: 0,
    };
    const preview = buildEntryRepairPreview(source, {
      roles: [{ id: "wrole_translation_1", departmentId: "wdep_translation", departmentName: "Translation", name: "Translation #1", positionsPerService: 1 }],
      roster: [{ id: "wros_jason", departmentId: "wdep_translation", displayName: "B. Jason", active: true }],
      services: [{ id: "wsvc_aug_1", serviceDate: "2026-08-01", serviceSlot: "saturday_morning", name: "Sabbath Morning", state: "published" }],
      assignments: [{ id: "wasn_pending", serviceId: "wsvc_aug_1", dutyRoleId: "wrole_translation_1", position: 1, rosterEntryId: "wros_jason", displayName: "B. Jason", state: "draft" }],
      mediaAssignmentCount: 0,
    });
    expect(preview.mappings[0]?.currentAssignment?.id).toBe("wasn_pending");
    expect(preview.errors.some((error) => error.code === "unpublished_app_change")).toBe(true);
    expect(preview.canApply).toBe(false);
  });
});
