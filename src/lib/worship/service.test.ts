import { describe, expect, it } from "vitest";

import type { PartnerSql, SqlRunResult } from "@/lib/partner/db";
import type { PartnerActor } from "@/lib/partner/types";

import { headerRevision, type WorshipGoogleSheetsGateway } from "./google-sheets";
import {
  approveWorshipChangeRequest,
  createWorshipDepartment,
  declineWorshipChangeRequest,
  previewWorshipDutyRoleColumn,
  previewWorshipRosterCsv,
  publishPreviewToken,
  rankWorshipSongSuggestions,
  saveWorshipSongPlan,
} from "./service";

class WorshipServiceFakeDb implements PartnerSql {
  readonly dialect = "postgres" as const;
  readonly runs: Array<{ query: string; params: unknown[] }> = [];

  constructor(private readonly isAdmin = true) {}

  async all<T extends Record<string, unknown>>(
    query: string,
  ): Promise<T[]> {
    if (query.includes("worship_department_memberships")) return [];
    throw new Error(`Unexpected all query: ${query}`);
  }

  async get<T extends Record<string, unknown>>(
    query: string,
  ): Promise<T | undefined> {
    if (query.includes("partner_schema_migrations")) {
      return { version: 1022 } as unknown as T;
    }
    if (query.includes("FROM partner_profiles profile")) {
      return {
        id: "usr_11111111111111111111111111111111",
        active: true,
        is_app_admin: this.isAdmin,
        has_active_passkey: true,
      } as unknown as T;
    }
    if (query.includes("FROM worship_departments")) {
      return {
        id: "wdep_22222222222222222222222222222222",
        name: "Presider",
        archived_at: null,
      } as unknown as T;
    }
    throw new Error(`Unexpected get query: ${query}`);
  }

  async run(query: string, params: unknown[] = []): Promise<SqlRunResult> {
    this.runs.push({ query, params });
    return { changes: 1 };
  }

  async transaction<T>(work: (tx: PartnerSql) => Promise<T>): Promise<T> {
    return work(this);
  }
}

class WorshipChangeRequestFakeDb extends WorshipServiceFakeDb {
  constructor(private readonly replacementSaved: boolean) {
    super(true);
  }

  override async get<T extends Record<string, unknown>>(
    query: string,
  ): Promise<T | undefined> {
    if (query.includes("FROM worship_change_requests change_request")) {
      return {
        id: "wcrq_33333333333333333333333333333333",
        state: "pending",
        department_id: "wdep_22222222222222222222222222222222",
        assignment_id: "wasn_44444444444444444444444444444444",
        original_service_id: "wsvc_66666666666666666666666666666666",
        original_duty_role_id: "wrol_77777777777777777777777777777777",
        original_position: 1,
      } as unknown as T;
    }
    if (query.includes("FROM worship_change_requests request")) {
      return {
        id: "wcrq_33333333333333333333333333333333",
        state: "pending",
        department_id: "wdep_22222222222222222222222222222222",
        assignment_id: "wasn_44444444444444444444444444444444",
        replaced_by_assignment_id: null,
      } as unknown as T;
    }
    if (
      query.includes("FROM worship_assignments WHERE id = ? FOR UPDATE")
    ) {
      return this.replacementSaved
        ? ({
            id: "wasn_55555555555555555555555555555555",
            state: "draft",
            service_id: "wsvc_66666666666666666666666666666666",
            duty_role_id: "wrol_77777777777777777777777777777777",
            roster_entry_id: "wros_88888888888888888888888888888888",
            position: 1,
          } as unknown as T)
        : undefined;
    }
    return super.get<T>(query);
  }
}

class WorshipSongPlanFakeDb extends WorshipServiceFakeDb {
  override async get<T extends Record<string, unknown>>(
    query: string,
  ): Promise<T | undefined> {
    if (query.includes("FROM worship_song_plans WHERE service_id")) {
      return {
        id: "wsng_33333333333333333333333333333333",
        service_id: "wsvc_66666666666666666666666666666666",
        presider_assignment_id: "wasn_44444444444444444444444444444444",
        state: "draft",
        suggestion_mode: "manual",
        version: 2,
      } as unknown as T;
    }
    if (
      query.includes("FROM worship_assignments assignment") &&
      query.includes("role.is_presider = TRUE")
    ) {
      return {
        user_id: "usr_11111111111111111111111111111111",
        department_id: "wdep_22222222222222222222222222222222",
        is_presider: true,
      } as unknown as T;
    }
    if (query.includes("SELECT version, state FROM worship_song_plans")) {
      return { version: 2, state: "draft" } as unknown as T;
    }
    return super.get<T>(query);
  }
}

const adminActor = {
  sessionId: "ses_test",
  user: {
    id: "usr_11111111111111111111111111111111",
    displayName: "Admin",
    username: "admin",
    memberTitle: null,
    language: "en",
    active: true,
  },
  modules: { worship: true, rooms: true },
} as PartnerActor;

describe("worship roster CSV", () => {
  it("normalizes supported headers and quoted names", () => {
    expect(
      previewWorshipRosterCsv(
        'display_name,member_title,fixed_order\n"Brother Jones, Jr.",brother,2\nSister Lee,sister,1',
      ),
    ).toEqual({
      valid: true,
      errors: [],
      rows: [
        {
          row: 2,
          displayName: "Brother Jones, Jr.",
          memberTitle: "brother",
          fixedOrder: 2,
        },
        {
          row: 3,
          displayName: "Sister Lee",
          memberTitle: "sister",
          fixedOrder: 1,
        },
      ],
    });
  });

  it("previews row-level errors without committing partial data", () => {
    const preview = previewWorshipRosterCsv(
      "name,member_title,fixed_order\nA,king,-1\nSister Lee,sister,3\nsister lee,sister,4",
    );
    expect(preview.valid).toBe(false);
    expect(preview.rows).toHaveLength(3);
    expect(preview.errors).toEqual(
      expect.arrayContaining([
        { row: 2, message: "Display name must contain 2 to 120 characters." },
        { row: 2, message: "Member title is not supported." },
        { row: 2, message: "Fixed order must be 0 to 10000." },
        { row: 4, message: "Duplicate name in this CSV." },
      ]),
    );
  });

  it("rejects oversized imports before parsing them", () => {
    expect(() =>
      previewWorshipRosterCsv(`display_name\n${"A".repeat(65 * 1024)}`),
    ).toThrow(/smaller than 64 KB/i);
  });
});

describe("worship publish preview token", () => {
  it("is deterministic even when assignment order changes", () => {
    const left = publishPreviewToken(
      "wdep_11111111111111111111111111111111",
      "sha256:abc",
      [
        "wasn_22222222222222222222222222222222",
        "wasn_33333333333333333333333333333333",
      ],
    );
    const right = publishPreviewToken(
      "wdep_11111111111111111111111111111111",
      "sha256:abc",
      [
        "wasn_33333333333333333333333333333333",
        "wasn_22222222222222222222222222222222",
      ],
    );
    expect(left).toBe(right);
  });

  it("changes when a reviewed assignment fact changes", () => {
    const original = publishPreviewToken("wdep_test", "revision-one", [
      {
        id: "wasn_test",
        rosterEntryId: "wrost_first",
        state: "draft",
      },
    ]);
    const changed = publishPreviewToken("wdep_test", "revision-one", [
      {
        id: "wasn_test",
        rosterEntryId: "wrost_second",
        state: "draft",
      },
    ]);

    expect(changed).not.toBe(original);
  });
});

describe("worship rule-based song suggestions", () => {
  it("uses the real catalog and moves frequently used songs behind unused songs", () => {
    const suggestions = rankWorshipSongSuggestions(
      [{ songKey: "001", useCount: 5, lastUsed: "2026-07-01" }],
      3,
    );

    expect(suggestions).toHaveLength(3);
    expect(suggestions[0]).toMatchObject({
      songKey: "002",
      songTitle: "002 · Blessings on the Sabbath",
      reason: "Not used in retained song history",
    });
    expect(suggestions.map((song) => song.songKey)).not.toContain("001");
  });

  it("updates an existing Presider plan with a parameter for every SQL placeholder", async () => {
    const db = new WorshipSongPlanFakeDb();
    await saveWorshipSongPlan(
      adminActor,
      "wsvc_66666666666666666666666666666666",
      {
        expectedVersion: 2,
        suggestionMode: "rules",
        items: [
          {
            songKey: "002",
            songTitle: "002 · Blessings on the Sabbath",
            selectionSource: "rules",
          },
        ],
      },
      db,
    );

    for (const run of db.runs) {
      expect(run.query.match(/\?/g)?.length ?? 0).toBe(run.params.length);
    }
    expect(
      db.runs.find((run) =>
        run.query.includes("UPDATE worship_song_plans"),
      )?.query,
    ).toContain("assistance_reason = ?");
  });
});

describe("worship service authorization and gateway seams", () => {
  it("creates an administrator-owned department with manual assignment default", async () => {
    const db = new WorshipServiceFakeDb();
    const result = await createWorshipDepartment(
      adminActor,
      { name: "Audio and Video", sortOrder: 4 },
      db,
    );
    expect(result).toMatchObject({
      name: "Audio and Video",
      slug: "audio-and-video",
      sortOrder: 4,
    });
    expect(db.runs[0]?.query).toContain("default_assignment_mode");
    expect(db.runs[0]?.query).toContain("'manual'");
    expect(db.runs.some((run) => run.query.includes("worship_audit_events"))).toBe(
      true,
    );
  });

  it("blocks a non-administrator before mutating organization structure", async () => {
    const db = new WorshipServiceFakeDb(false);
    await expect(
      createWorshipDepartment(adminActor, { name: "Audio and Video" }, db),
    ).rejects.toMatchObject({ code: "forbidden", status: 403 });
    expect(db.runs).toHaveLength(0);
  });

  it("previews the live Sheet header revision through an injectable gateway", async () => {
    const db = new WorshipServiceFakeDb();
    const headers = ["Service ID", "Service Date", "Service Slot"];
    const previousSheetTab = process.env.WORSHIP_GOOGLE_SHEET_TAB;
    process.env.WORSHIP_GOOGLE_SHEET_TAB = "Schedule";
    const gateway = {
      readRanges: async () => [{ range: "Schedule!1:1", values: [headers] }],
    } as unknown as WorshipGoogleSheetsGateway;
    try {
      await expect(
        previewWorshipDutyRoleColumn(
          adminActor,
          "wdep_22222222222222222222222222222222",
          { db, gateway },
        ),
      ).resolves.toEqual({
        departmentId: "wdep_22222222222222222222222222222222",
        expectedHeaderRevision: headerRevision(headers),
        nextColumnNumber: 4,
        currentHeaders: headers,
      });
    } finally {
      if (previousSheetTab === undefined) {
        delete process.env.WORSHIP_GOOGLE_SHEET_TAB;
      } else {
        process.env.WORSHIP_GOOGLE_SHEET_TAB = previousSheetTab;
      }
    }
  });

  it("approves a change only after its replacement assignment is saved", async () => {
    const missing = new WorshipChangeRequestFakeDb(false);
    await expect(
      approveWorshipChangeRequest(
        adminActor,
        "wcrq_33333333333333333333333333333333",
        {
          replacementAssignmentId:
            "wasn_55555555555555555555555555555555",
          expectedRosterEntryId: "wros_88888888888888888888888888888888",
        },
        missing,
      ),
    ).rejects.toMatchObject({ code: "replacement_required", status: 409 });
    expect(
      missing.runs.some((run) =>
        run.query.includes("UPDATE worship_change_requests"),
      ),
    ).toBe(false);

    const saved = new WorshipChangeRequestFakeDb(true);
    await expect(
      approveWorshipChangeRequest(
        adminActor,
        "wcrq_33333333333333333333333333333333",
        {
          replacementAssignmentId:
            "wasn_55555555555555555555555555555555",
          expectedRosterEntryId: "wros_88888888888888888888888888888888",
        },
        saved,
      ),
    ).resolves.toMatchObject({
      state: "approved",
      replacementAssignmentId: "wasn_55555555555555555555555555555555",
      requiresRepublish: true,
    });
    expect(
      saved.runs.some((run) =>
        run.query.includes("UPDATE worship_change_requests"),
      ),
    ).toBe(true);
  });

  it("rejects approval when another coordinator changed the replacement member", async () => {
    const db = new WorshipChangeRequestFakeDb(true);
    await expect(
      approveWorshipChangeRequest(
        adminActor,
        "wcrq_33333333333333333333333333333333",
        {
          replacementAssignmentId: "wasn_55555555555555555555555555555555",
          expectedRosterEntryId: "wros_99999999999999999999999999999999",
        },
        db,
      ),
    ).rejects.toMatchObject({ code: "replacement_required", status: 409 });
    expect(db.runs.some((run) => run.query.includes("UPDATE worship_change_requests"))).toBe(false);
  });

  it("saves a preset decline reason with an optional member-visible note", async () => {
    const db = new WorshipChangeRequestFakeDb(true);
    await declineWorshipChangeRequest(
      adminActor,
      "wcrq_33333333333333333333333333333333",
      { memberVisibleNote: "Please contact us if your circumstances change." },
      db,
    );
    const update = db.runs.find((run) =>
      run.query.includes("UPDATE worship_change_requests"),
    );
    expect(update?.query).toContain("member_visible_reason = ?");
    expect(update?.params).toContain("request_not_approved");
    expect(update?.params).toContain(
      "Please contact us if your circumstances change.",
    );
  });
});
