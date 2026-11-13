/**
 * Section 2 of the launch-completion plan loads the six department rosters into
 * production and then has to answer four questions that were deferred as
 * "Partial" while the rosters were empty:
 *
 *   1. does a roster CSV import produce the rows the app expects?
 *   2. does an invitation actually LINK an account to a roster entry?
 *   3. does a linked member then see their own published duty?
 *   4. does the member change-request round trip work end to end?
 *
 * Production cannot answer 2-4 by hand while public demo mode redirects every
 * member-facing page, so they are answered here instead: real migrations, a
 * real Postgres (PGlite), and the same service functions the HTTP routes call.
 *
 * The real roster CSVs live in the gitignored `data/sheet-connect/` folder
 * because they carry member names. When they are present this test validates
 * the actual files; when they are not it falls back to synthetic names, so the
 * repository never has to hold a name to keep its own tests honest.
 */
import { PGlite } from "@electric-sql/pglite";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  setPartnerDbForTests,
  type PartnerSql,
  type PartnerTransactionOptions,
  type SqlRunResult,
} from "@/lib/partner/db";
import type { PartnerActor } from "@/lib/partner/types";
import { actorFromSessionToken, createSession } from "@/lib/partner/service";

import { CRITICAL_TABLES, collectCriticalBackup } from "./backup";
import { confirmWorshipRoster, getWorshipSnapshot } from "./db";
import { getWorshipCoordinatorReadiness } from "./coordinator-readiness";
import { listWorshipUsageDaily, recordWorshipOpen } from "./administration";
import {
  createWorshipCalendarFeed,
  getWorshipMemberPreferences,
  revokeWorshipCalendarFeed,
  saveWorshipMemberPreferences,
  worshipCalendarExportForActor,
  worshipCalendarForToken,
} from "./member-settings";
import { enqueueDueWorshipReminders, processWorshipPushQueue } from "./push";
import {
  acceptWorshipInvitation,
  createWorshipInvitation,
} from "./invitations";
import {
  approveWorshipChangeRequest,
  claimWorshipChangeRequest,
  confirmWorshipAssignment,
  createWorshipUnavailability,
  importWorshipRosterCsv,
  listWorshipChangeRequests,
  listWorshipRoster,
  markWorshipAssignmentSeen,
  mergeWorshipRosterEntries,
  previewWorshipRosterMerge,
  previewWorshipRosterCsv,
  previewWorshipPublish,
  publishWorshipDepartment,
  requestWorshipUnavailabilityOverride,
  saveWorshipAssignmentDraft,
  submitWorshipChangeRequest,
} from "./service";
import type { WorshipGoogleSheetsGateway } from "./google-sheets";

const ADMIN_ID = "usr_1111111111111111111111111111aaaa";
const MEMBER_ID = "usr_2222222222222222222222222222bbbb";
const COORDINATOR_TWO_ID = "usr_2222222222222222222222222222cccc";
const WORSHIP_DEPARTMENT = "wdep_3333333333333333333333333333cccc";
const PRESIDER_ROLE = "wrol_4444444444444444444444444444dddd";
const SERMON_ROLE = "wrol_5555555555555555555555555555eeee";
const SERVICE_ID = "svc_20260808_morning";
const SHEET_CONNECT_DIR = join(process.cwd(), "data", "sheet-connect");

/**
 * The six departments the Sheet defines, in the order the generator emits
 * them. `expectRows` is null where the file's own row count is the only truth
 * we can assert — the synthetic fallback has its own count.
 */
const DEPARTMENT_FILES = [
  "roster-lobby.csv",
  "roster-media.csv",
  "roster-translation.csv",
  "roster-usher-brothers.csv",
  "roster-usher-sisters.csv",
  "roster-worship.csv",
];

let db: PGlite;

function pgQuery(query: string): string {
  let index = 0;
  return query.replace(/\?/g, () => `$${++index}`);
}

function adapter(target: PGlite | { query: PGlite["query"] }): PartnerSql {
  const sql: PartnerSql = {
    dialect: "postgres",
    async all<T extends Record<string, unknown>>(
      query: string,
      params: unknown[] = [],
    ): Promise<T[]> {
      const result = await target.query<T>(pgQuery(query), params);
      return result.rows;
    },
    async get<T extends Record<string, unknown>>(
      query: string,
      params: unknown[] = [],
    ): Promise<T | undefined> {
      return (await sql.all<T>(query, params))[0];
    },
    async run(query: string, params: unknown[] = []): Promise<SqlRunResult> {
      const result = await target.query(pgQuery(query), params);
      return { changes: result.affectedRows ?? 0 };
    },
    async transaction<T>(work: (tx: PartnerSql) => Promise<T>): Promise<T> {
      if (!(target instanceof PGlite)) return work(sql);
      return (await target.transaction(async (tx) =>
        work(adapter(tx as unknown as { query: PGlite["query"] })),
      )) as T;
    },
  };
  return sql;
}

function actorFor(userId: string): PartnerActor {
  return {
    sessionId: `ses_${userId}`,
    user: { id: userId } as PartnerActor["user"],
    memberships: [],
    modules: { worship: true, rooms: userId === ADMIN_ID },
    isAppAdmin: userId === ADMIN_ID,
    ageGroupIds: [],
    managedGroupIds: [],
    managedUnitIds: [],
    capabilities: {} as PartnerActor["capabilities"],
  };
}

/** Reads a real roster CSV, or a synthetic stand-in when the file is absent. */
async function rosterCsv(filename: string): Promise<{ csv: string; real: boolean }> {
  try {
    return { csv: await readFile(join(SHEET_CONNECT_DIR, filename), "utf8"), real: true };
  } catch {
    const stem = filename.replace(/^roster-|\.csv$/g, "");
    return {
      csv: `display_name\nTest ${stem} One\nTest ${stem} Two\n`,
      real: false,
    };
  }
}

function nameRowCount(csv: string): number {
  return csv
    .split(/\r?\n/)
    .slice(1)
    .filter((line) => line.trim().length > 0).length;
}

function mergeSheetGateway(state: { schedule: Array<Array<string | number | boolean>>; metadata: Array<Array<string | number | boolean>> }) {
  const columnNumber = (label: string) => label.split("").reduce(
    (total, character) => total * 26 + character.charCodeAt(0) - 64,
    0,
  );
  const exact = (range: string) => {
    const match = /!([A-Z]+)(\d+)(?::([A-Z]+)(\d+))?$/.exec(range);
    if (!match) return [];
    const startColumn = columnNumber(match[1]!);
    const startRow = Number(match[2]);
    const endColumn = match[3] ? columnNumber(match[3]) : startColumn;
    const endRow = match[4] ? Number(match[4]) : startRow;
    return Array.from({ length: endRow - startRow + 1 }, (_, offset) =>
      (state.schedule[startRow + offset - 1] ?? []).slice(startColumn - 1, endColumn),
    );
  };
  return {
    async readRanges(ranges: string[]) {
      if (ranges.length === 2 && ranges[0]?.includes("!A1:")) {
        return [
          { range: ranges[0]!, values: state.schedule },
          { range: ranges[1]!, values: state.metadata },
        ];
      }
      return ranges.map((range) => ({ range, values: exact(range) }));
    },
    async writeRanges(data: Array<{ range: string; values: Array<Array<string | number | boolean>> }>) {
      for (const entry of data) {
        const match = /!([A-Z]+)(\d+)/.exec(entry.range);
        if (!match) continue;
        const startColumn = columnNumber(match[1]!);
        const startRow = Number(match[2]);
        entry.values.forEach((row, rowOffset) => row.forEach((value, columnOffset) => {
          state.schedule[startRow + rowOffset - 1] ??= [];
          state.schedule[startRow + rowOffset - 1]![startColumn + columnOffset - 1] = value;
        }));
      }
    },
  } as unknown as WorshipGoogleSheetsGateway;
}

type SheetGatewayLike = {
  readRanges(ranges: string[]): Promise<Array<{
    range: string;
    values: Array<Array<string | number | boolean>>;
  }>>;
  writeRanges(data: Array<{
    range: string;
    values: Array<Array<string | number | boolean>>;
  }>): Promise<void>;
};

/**
 * Counts the transactions currently open on a database handle. Google Sheets
 * round trips must not happen inside one: a transaction holds the process-wide
 * database lock for its whole body under a hard deadline, so waiting on Google
 * from inside it spends that budget and can recycle the shared client.
 */
function transactionDepthTracking(
  base: PartnerSql,
  depth: { value: number },
  hooks: { onTransactionError?: () => Promise<void> } = {},
): PartnerSql {
  const tracked: PartnerSql = {
    dialect: base.dialect,
    async all<T extends Record<string, unknown>>(
      query: string,
      params: unknown[] = [],
    ): Promise<T[]> {
      return base.all<T>(query, params);
    },
    async get<T extends Record<string, unknown>>(
      query: string,
      params: unknown[] = [],
    ): Promise<T | undefined> {
      return base.get<T>(query, params);
    },
    async run(query: string, params: unknown[] = []): Promise<SqlRunResult> {
      return base.run(query, params);
    },
    async transaction<T>(
      work: (tx: PartnerSql) => Promise<T>,
      options?: PartnerTransactionOptions,
    ): Promise<T> {
      depth.value += 1;
      try {
        return await base.transaction(work, options);
      } catch (error) {
        await hooks.onTransactionError?.();
        throw error;
      } finally {
        depth.value -= 1;
      }
    },
  };
  return tracked;
}

/** Records the transaction depth at every Sheet call, with an optional hook. */
function sheetCallWatcher(
  gateway: WorshipGoogleSheetsGateway,
  depth: { value: number },
  hooks: { beforeWrite?: () => Promise<void> } = {},
) {
  const base = gateway as unknown as SheetGatewayLike;
  const readDepths: number[] = [];
  const writeDepths: number[] = [];
  const watched: SheetGatewayLike = {
    async readRanges(ranges) {
      readDepths.push(depth.value);
      return base.readRanges(ranges);
    },
    async writeRanges(data) {
      writeDepths.push(depth.value);
      await hooks.beforeWrite?.();
      return base.writeRanges(data);
    },
  };
  return {
    gateway: watched as unknown as WorshipGoogleSheetsGateway,
    readDepths,
    writeDepths,
  };
}

/** One self-contained duplicate pair with a duty the Sheet also shows. */
async function seedMergeScenario(key: string, fill: string) {
  // Worship IDs are a prefix plus exactly 32 hex characters.
  const hex = (suffix: string) => `${fill}${suffix}`.repeat(16);
  const survivorId = `wros_${hex("1")}`;
  const duplicateId = `wros_${hex("2")}`;
  const roleId = `wrol_${hex("3")}`;
  const assignmentId = `wasg_${hex("4")}`;
  const serviceId = `service_${key}`;
  await db.query(
    `INSERT INTO worship_roster_entries
       (id, department_id, display_name, created_by_user_id)
     VALUES ($1, $3, 'Survivor Name', $4), ($2, $3, 'Duplicate Name', $4)`,
    [survivorId, duplicateId, WORSHIP_DEPARTMENT, ADMIN_ID],
  );
  await db.query(
    `INSERT INTO worship_duty_roles
       (id, department_id, name, stable_key, sheet_column_key, sheet_header,
        positions_per_service, sort_order, created_by_user_id)
     VALUES ($1, $2, $4, $5, $1, $4, 1, 92, $3)`,
    [roleId, WORSHIP_DEPARTMENT, ADMIN_ID, `Role ${key}`, `role_${key}`],
  );
  await db.query(
    `INSERT INTO worship_services
       (id, service_date, service_slot, name, local_start_time, timezone, state,
        source, sheet_row_key, created_by_user_id)
     VALUES ($1, DATE '2031-03-08', 'special', 'Merge Scenario', TIME '10:00',
             'America/Los_Angeles', 'draft', 'sheet', $1, $2)`,
    [serviceId, ADMIN_ID],
  );
  await db.query(
    `INSERT INTO worship_assignments
       (id, service_id, duty_role_id, roster_entry_id, position, state, source,
        created_by_user_id, updated_by_user_id)
     VALUES ($1, $2, $3, $4, 1, 'draft', 'manual', $5, $5)`,
    [assignmentId, serviceId, roleId, duplicateId, ADMIN_ID],
  );
  const state = {
    schedule: [
      ["Service ID", "Service Date", "Service Slot", "Service Name", "Local Start Time", "Timezone", "Service State", "Revision", `Role ${key}`],
      [serviceId, "2031-03-08", "special", "Merge Scenario", "10:00", "America/Los_Angeles", "draft", 1, "Duplicate Name"],
    ] as Array<Array<string | number | boolean>>,
    metadata: [
      ["role_id", "department_id", "column_label", "display_name", "status", "updated_at"],
      [roleId, WORSHIP_DEPARTMENT, "I", `Role ${key}`, "active", "2031-01-01T00:00:00.000Z"],
    ] as Array<Array<string | number | boolean>>,
  };
  return { survivorId, duplicateId, roleId, assignmentId, serviceId, state };
}

/** Runs `work` with the Sheet tab name the canonical reader expects. */
async function withScheduleTab<T>(work: () => Promise<T>): Promise<T> {
  const previousTab = process.env.WORSHIP_GOOGLE_SHEET_TAB;
  process.env.WORSHIP_GOOGLE_SHEET_TAB = "Schedule";
  try {
    return await work();
  } finally {
    if (previousTab === undefined) delete process.env.WORSHIP_GOOGLE_SHEET_TAB;
    else process.env.WORSHIP_GOOGLE_SHEET_TAB = previousTab;
  }
}

beforeAll(async () => {
  db = new PGlite();
  // The partner migrations build on the legacy Prime Time tables, exactly as
  // `scripts/check-partner-migrations.mjs` rehearses them.
  await db.exec(`
    CREATE TABLE clusters (
      id INTEGER PRIMARY KEY,
      region TEXT NOT NULL,
      name TEXT NOT NULL,
      cross_streets TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      sort INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE locations (
      id INTEGER PRIMARY KEY,
      cluster_id INTEGER NOT NULL REFERENCES clusters(id),
      name TEXT NOT NULL,
      chain TEXT NOT NULL DEFAULT '',
      type TEXT NOT NULL DEFAULT 'grocery',
      address TEXT NOT NULL,
      active BOOLEAN NOT NULL DEFAULT TRUE,
      traffic INTEGER NOT NULL DEFAULT 2
    );
    CREATE TABLE signups (
      id INTEGER PRIMARY KEY,
      date TEXT NOT NULL,
      slot TEXT NOT NULL,
      location_id INTEGER REFERENCES locations(id),
      member_name TEXT NOT NULL,
      grp TEXT NOT NULL,
      owner_token TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE UNIQUE INDEX uniq_signup_member ON signups(date, slot, member_name);
  `);
  const migrationDir = join(process.cwd(), "migrations", "partner");
  const filenames = (await readdir(migrationDir))
    .filter((name) => /^\d{3}_[a-z0-9_]+\.sql$/.test(name))
    .sort();
  for (const filename of filenames) {
    await db.exec(await readFile(join(migrationDir, filename), "utf8"));
  }

  await db.exec(`
    INSERT INTO partner_profiles (id, display_name, active, created_at, updated_at)
    VALUES
      ('${ADMIN_ID}', 'Section Two Admin', 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
      ('${MEMBER_ID}', 'Section Two Member', 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
      ('${COORDINATOR_TWO_ID}', 'Second Coordinator', 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);

    INSERT INTO partner_global_role_appointments
      (id, user_id, role, started_at, appointed_by_user_id, created_at)
    VALUES ('gra_test', '${ADMIN_ID}', 'app_admin', CURRENT_TIMESTAMP,
            '${ADMIN_ID}', CURRENT_TIMESTAMP);

    INSERT INTO partner_webauthn_credentials
      (id, user_id, credential_id, public_key, public_key_algorithm, sign_count,
       discoverable, backup_eligible, backup_state, created_at)
    VALUES ('pwc_test', '${ADMIN_ID}', 'cred-admin', 'key-admin', -7, 0,
            TRUE, FALSE, FALSE, CURRENT_TIMESTAMP);

    INSERT INTO worship_departments
      (id, name, slug, sort_order, created_by_user_id)
    VALUES ('${WORSHIP_DEPARTMENT}', 'Worship', 'worship', 0, '${ADMIN_ID}');

    INSERT INTO worship_department_memberships
      (id, department_id, user_id, membership_role, invited_by_user_id)
    VALUES ('wdpm_section_two_admin', '${WORSHIP_DEPARTMENT}', '${ADMIN_ID}',
            'coordinator', '${ADMIN_ID}'),
           ('wdpm_section_two_second', '${WORSHIP_DEPARTMENT}', '${COORDINATOR_TWO_ID}',
            'coordinator', '${ADMIN_ID}');

    INSERT INTO worship_duty_roles
      (id, department_id, name, stable_key, sheet_column_key, sheet_header,
       positions_per_service, is_presider, sort_order, created_by_user_id)
    VALUES
      ('${PRESIDER_ROLE}', '${WORSHIP_DEPARTMENT}', 'Presider',
       'presider_test', 'wrol_presider_test', 'Presider', 1, TRUE, 1, '${ADMIN_ID}'),
      ('${SERMON_ROLE}', '${WORSHIP_DEPARTMENT}', 'Sermon',
       'sermon_test', 'wrol_sermon_test', 'Sermon', 1, FALSE, 1, '${ADMIN_ID}');

    INSERT INTO worship_services
      (id, service_date, service_slot, name, local_start_time, timezone, state,
       source, created_by_user_id, published_at, published_by_user_id)
    VALUES ('${SERVICE_ID}', DATE '2026-08-08', 'saturday_morning', 'Sabbath Day',
            TIME '09:00', 'America/Los_Angeles', 'published', 'sheet',
            '${ADMIN_ID}', CURRENT_TIMESTAMP, '${ADMIN_ID}');
  `);

  setPartnerDbForTests(adapter(db));
}, 120_000);

afterAll(async () => {
  setPartnerDbForTests(null);
  await db.close();
});

describe("Section 2 — roster import", () => {
  it("accepts every department roster file the Sheet generator produced", async () => {
    for (const filename of DEPARTMENT_FILES) {
      const { csv } = await rosterCsv(filename);
      const rows = nameRowCount(csv);
      if (rows === 0) {
        // Media has no members yet. The importer refuses a header-only file,
        // which is why that department is imported as zero rows, not as an
        // empty import.
        expect(previewWorshipRosterCsv(csv).valid).toBe(false);
        continue;
      }
      const preview = previewWorshipRosterCsv(csv);
      expect(preview.errors, `${filename} produced parse errors`).toEqual([]);
      expect(preview.valid, `${filename} was rejected`).toBe(true);
      expect(preview.rows).toHaveLength(rows);
      // The Sheet exports names only; titles and fixed order stay unset.
      expect(preview.rows.every((row) => row.memberTitle === null)).toBe(true);
      expect(preview.rows.every((row) => row.fixedOrder === null)).toBe(true);
    }
  });

  it("commits the import, writes one audit event, and bumps the roster revision", async () => {
    const { csv } = await rosterCsv("roster-worship.csv");
    const expected = nameRowCount(csv);

    const dryRun = await importWorshipRosterCsv(actorFor(ADMIN_ID), {
      departmentId: WORSHIP_DEPARTMENT,
      csv,
    });
    expect(dryRun.committed).toBe(false);
    const stillEmpty = await db.query<{ count: number }>(
      `SELECT COUNT(*)::INTEGER AS count FROM worship_roster_entries`,
    );
    expect(stillEmpty.rows[0]?.count).toBe(0);

    const committed = await importWorshipRosterCsv(actorFor(ADMIN_ID), {
      departmentId: WORSHIP_DEPARTMENT,
      csv,
      commit: true,
    });
    expect(committed.committed).toBe(true);
    expect("insertedCount" in committed && committed.insertedCount).toBe(expected);

    const roster = await listWorshipRoster(actorFor(ADMIN_ID), WORSHIP_DEPARTMENT);
    expect(roster).toHaveLength(expected);
    expect(roster.every((entry) => entry.active)).toBe(true);
    expect(roster.every((entry) => entry.userId === null)).toBe(true);

    const audits = await db.query<{ count: number }>(
      `SELECT COUNT(*)::INTEGER AS count FROM worship_audit_events
        WHERE action = 'roster_csv_imported' AND department_id = $1`,
      [WORSHIP_DEPARTMENT],
    );
    expect(audits.rows[0]?.count).toBe(1);

    // The database trigger invalidates any coordinator roster confirmation.
    const department = await db.query<{ roster_revision: number }>(
      `SELECT roster_revision FROM worship_departments WHERE id = $1`,
      [WORSHIP_DEPARTMENT],
    );
    expect(Number(department.rows[0]?.roster_revision)).toBe(1 + expected);
  });

  it("refuses to import the same roster twice", async () => {
    const { csv } = await rosterCsv("roster-worship.csv");
    await expect(
      importWorshipRosterCsv(actorFor(ADMIN_ID), {
        departmentId: WORSHIP_DEPARTMENT,
        csv,
        commit: true,
      }),
    ).rejects.toMatchObject({ code: "roster_conflict" });
  });
});

describe("Section 2 — member linkage and the change-request round trip", () => {
  let rosterEntryId = "";
  let spareEntryId = "";
  let assignmentId = "";

  it("links a signed-in account to an imported roster entry", async () => {
    const roster = await listWorshipRoster(actorFor(ADMIN_ID), WORSHIP_DEPARTMENT);
    rosterEntryId = roster[0]!.id;
    spareEntryId = roster[1]!.id;

    const { invitation } = await createWorshipInvitation(actorFor(ADMIN_ID), {
      departmentId: WORSHIP_DEPARTMENT,
      role: "member",
      rosterEntryId,
    });
    const token = invitation.path.split("#").pop()!;

    const memberSession = await createSession(adapter(db), MEMBER_ID, "password");
    const memberActor = await actorFromSessionToken(memberSession.token);
    if (!memberActor) throw new Error("Member session was not created.");
    const result = await acceptWorshipInvitation(token, memberActor, {});
    expect(result.authenticated).toBe(true);

    const linked = await db.query<{ user_id: string | null }>(
      `SELECT user_id FROM worship_roster_entries WHERE id = $1`,
      [rosterEntryId],
    );
    expect(linked.rows[0]?.user_id).toBe(MEMBER_ID);

    const membership = await db.query<{ roster_entry_id: string; membership_role: string }>(
      `SELECT roster_entry_id, membership_role
         FROM worship_department_memberships
        WHERE user_id = $1 AND ended_at IS NULL`,
      [MEMBER_ID],
    );
    expect(membership.rows[0]?.roster_entry_id).toBe(rosterEntryId);
    expect(membership.rows[0]?.membership_role).toBe("member");
  });

  it("shows the linked member their own published duty", async () => {
    const batch = "wpub_6666666666666666666666666666ffff";
    assignmentId = "wasg_7777777777777777777777777777aaaa";
    await db.query(
      `INSERT INTO worship_publish_batches
         (id, department_id, expected_sheet_revision, requested_by_user_id, state)
       VALUES ($1, $2, 'sha256:section-two-test', $3, 'verified')`,
      [batch, WORSHIP_DEPARTMENT, ADMIN_ID],
    );
    await db.query(
      `INSERT INTO worship_assignments
         (id, service_id, duty_role_id, roster_entry_id, position, state,
          publish_batch_id, created_by_user_id, updated_by_user_id)
       VALUES ($1, $2, $3, $4, 1, 'published', $5, $6, $6)`,
      [assignmentId, SERVICE_ID, PRESIDER_ROLE, rosterEntryId, batch, ADMIN_ID],
    );

    const snapshot = await getWorshipSnapshot(MEMBER_ID, {
      fromDate: "2026-08-01",
      throughDate: "2026-08-31",
    });
    const mine = snapshot.services
      .flatMap((service) => service.assignments)
      .filter((assignment) => assignment.isOwnDuty);
    expect(mine).toHaveLength(1);
    expect(mine[0]?.roleName).toBe("Presider");
  });

  it("carries a member change request through to an approved replacement", async () => {
    const seen = await markWorshipAssignmentSeen(
      actorFor(MEMBER_ID),
      assignmentId,
    );
    expect(seen.assignmentVersion).toBe(1);
    const confirmed = await confirmWorshipAssignment(
      actorFor(MEMBER_ID),
      assignmentId,
    );
    expect(confirmed.assignmentVersion).toBe(1);
    const response = await db.query<{
      seen_version: number;
      confirmed_version: number;
      acknowledged_at: string | null;
    }>(
      `SELECT seen_version, confirmed_version, acknowledged_at
         FROM worship_assignments WHERE id = $1`,
      [assignmentId],
    );
    expect(response.rows[0]).toMatchObject({
      seen_version: 1,
      confirmed_version: 1,
    });
    expect(response.rows[0]?.acknowledged_at).not.toBeNull();

    const request = await submitWorshipChangeRequest(
      actorFor(MEMBER_ID),
      assignmentId,
      { reason: "Travelling that Sabbath." },
    );
    const coordinatorAlert = await db.query<{ notification_type: string }>(
      `SELECT notification_type FROM worship_notifications
        WHERE recipient_user_id = $1
          AND dedupe_key = $2`,
      [ADMIN_ID, `department-change-request:${request.id}:${ADMIN_ID}`],
    );
    expect(coordinatorAlert.rows[0]?.notification_type).toBe("department_change_request");

    const pending = await listWorshipChangeRequests(
      actorFor(ADMIN_ID),
      WORSHIP_DEPARTMENT,
    );
    expect(
      pending.filter((entry) => entry.state === "pending").map((entry) => entry.id),
    ).toContain(request.id);

    const replacementId = "wasg_8888888888888888888888888888bbbb";
    await db.query(
      `INSERT INTO worship_assignments
         (id, service_id, duty_role_id, roster_entry_id, position, state,
          created_by_user_id, updated_by_user_id)
       VALUES ($1, $2, $3, $4, 1, 'draft', $5, $5)`,
      [replacementId, SERVICE_ID, PRESIDER_ROLE, spareEntryId, ADMIN_ID],
    );

    await approveWorshipChangeRequest(actorFor(ADMIN_ID), request.id, {
      replacementAssignmentId: replacementId,
      expectedRosterEntryId: spareEntryId,
    });

    const resolved = await db.query<{ state: string; replacement_assignment_id: string }>(
      `SELECT state, replacement_assignment_id
         FROM worship_change_requests WHERE id = $1`,
      [request.id],
    );
    expect(resolved.rows[0]?.state).toBe("approved");
    expect(resolved.rows[0]?.replacement_assignment_id).toBe(replacementId);
  });
});

describe("Section 4 — member delivery privacy and timing", () => {
  it("enables all three alert categories with the promised default timings", async () => {
    expect((await getWorshipMemberPreferences(actorFor(MEMBER_ID))).alertsEnabled).toBe(false);
    const saved = await saveWorshipMemberPreferences(actorFor(MEMBER_ID), {
      alertsEnabled: true,
    });
    expect(saved).toMatchObject({
      alertsEnabled: true,
      assignmentAlertsEnabled: true,
      timedRemindersEnabled: true,
      changeRequestUpdatesEnabled: true,
      reminderOffsetsMinutes: [1440, 120],
    });
  });

  it("replaces and revokes hashed calendar secrets without returning them later", async () => {
    const first = await createWorshipCalendarFeed(actorFor(MEMBER_ID));
    const firstToken = first.path.split("/").pop()!;
    expect(firstToken).toHaveLength(43);
    expect(await worshipCalendarForToken(firstToken)).toContain("BEGIN:VCALENDAR");

    const second = await createWorshipCalendarFeed(actorFor(MEMBER_ID));
    await expect(worshipCalendarForToken(firstToken)).rejects.toMatchObject({ code: "not_found" });
    expect(await worshipCalendarForToken(second.path.split("/").pop()!)).toContain("X-WR-CALNAME:LV Zion Worship Duty");
    expect(await worshipCalendarExportForActor(actorFor(MEMBER_ID))).not.toContain("token");

    await db.query(
      `INSERT INTO worship_organization_settings
        (id, calendar_enabled, updated_by_user_id)
       VALUES ('organization', FALSE, $1)
       ON CONFLICT(id) DO UPDATE SET calendar_enabled = FALSE,
         updated_by_user_id = EXCLUDED.updated_by_user_id`,
      [ADMIN_ID],
    );
    await expect(worshipCalendarForToken(second.path.split("/").pop()!)).rejects.toMatchObject({ code: "not_found" });
    await expect(worshipCalendarExportForActor(actorFor(MEMBER_ID))).rejects.toMatchObject({ code: "calendar_disabled" });
    await db.query(
      `UPDATE worship_organization_settings SET calendar_enabled = TRUE WHERE id = 'organization'`,
    );

    await revokeWorshipCalendarFeed(actorFor(MEMBER_ID));
    await expect(worshipCalendarForToken(second.path.split("/").pop()!)).rejects.toMatchObject({ code: "not_found" });
  });

  it("queues only the selected early reminder window and deduplicates retries", async () => {
    const sql = adapter(db);
    const roster = await sql.get<{ id: string }>(
      `SELECT id FROM worship_roster_entries WHERE user_id = ? LIMIT 1`,
      [MEMBER_ID],
    );
    const now = new Date("2030-08-10T16:00:00.000Z");
    await db.query(
      `INSERT INTO worship_services
        (id, service_date, service_slot, name, local_start_time, timezone, state,
         source, created_by_user_id, published_at, published_by_user_id)
       VALUES ('svc_20300810_reminder', DATE '2030-08-10', 'saturday_morning',
               'Reminder Service', TIME '11:00', 'America/Los_Angeles',
               'published', 'generated', $1, CURRENT_TIMESTAMP, $1)`,
      [ADMIN_ID],
    );
    await db.query(
      `INSERT INTO worship_assignments
        (id, service_id, duty_role_id, roster_entry_id, position, state,
         publish_batch_id, created_by_user_id, updated_by_user_id)
       VALUES ('wasg_20300810_reminder', 'svc_20300810_reminder', $1, $2, 1,
               'published', 'wpub_6666666666666666666666666666ffff', $3, $3)`,
      [SERMON_ROLE, roster!.id, ADMIN_ID],
    );
    await saveWorshipMemberPreferences(actorFor(MEMBER_ID), {
      alertsEnabled: true,
      assignmentAlertsEnabled: true,
      timedRemindersEnabled: true,
      changeRequestUpdatesEnabled: true,
      reminderOffsetsMinutes: [120],
      calendarAlarmOffsetsMinutes: [1440, 120],
    });
    const calendar = await worshipCalendarExportForActor(actorFor(MEMBER_ID));
    expect(calendar).toContain("SUMMARY:Reminder Service — Sermon");
    expect(calendar).toContain("TRIGGER:-P1D");
    expect(calendar).toContain("TRIGGER:-PT2H");
    expect(calendar).not.toContain("Section Two Member");
    expect(await enqueueDueWorshipReminders({ now, db: sql })).toBe(1);
    expect(await enqueueDueWorshipReminders({ now, db: sql })).toBe(0);
    const reminder = await sql.get<{ dedupe_key: string }>(
      `SELECT dedupe_key FROM worship_notifications
        WHERE assignment_id = 'wasg_20300810_reminder'`,
    );
    expect(reminder?.dedupe_key).toContain(":120");
  });

  it("saves bounded weekly unavailability and returns the still-active overlapping duty", async () => {
    const roster = await adapter(db).get<{ id: string }>(
      `SELECT id FROM worship_roster_entries WHERE user_id = ? LIMIT 1`,
      [MEMBER_ID],
    );
    const saved = await createWorshipUnavailability(actorFor(MEMBER_ID), {
      departmentId: WORSHIP_DEPARTMENT,
      rosterEntryId: roster!.id,
      startsAt: "2030-08-10T07:00:00.000Z",
      endsAt: "2030-08-11T06:59:00.000Z",
      allDay: true,
      recurrence: "weekly",
      recurrenceEndsOn: "2030-08-24",
    });
    expect(saved).toMatchObject({
      allDay: true,
      recurrence: "weekly",
      recurrenceEndsOn: "2030-08-24",
    });
    expect(saved.overlappingAssignments).toEqual([
      expect.objectContaining({
        assignmentId: "wasg_20300810_reminder",
        roleName: "Sermon",
      }),
    ]);

    await db.query(
      `INSERT INTO worship_services
        (id, service_date, service_slot, name, local_start_time, timezone, state,
         source, created_by_user_id, published_at, published_by_user_id)
       VALUES ('wsvc_9999999999999999999999999999eeee', DATE '2030-08-17', 'saturday_morning',
               'Weekly Service', TIME '11:00', 'America/Los_Angeles',
               'published', 'generated', $1, CURRENT_TIMESTAMP, $1)`,
      [ADMIN_ID],
    );
    const recurrenceOverride = await requestWorshipUnavailabilityOverride(
      actorFor(ADMIN_ID),
      {
        rosterEntryId: roster!.id,
        serviceId: "wsvc_9999999999999999999999999999eeee",
        dutyRoleId: SERMON_ROLE,
        position: 1,
      },
    );
    expect(recurrenceOverride.state).toBe("pending");
  });

  it("detects a partial overlap after a duty has already started", async () => {
    const roster = await adapter(db).get<{ id: string }>(
      `SELECT id FROM worship_roster_entries WHERE user_id = ? LIMIT 1`,
      [MEMBER_ID],
    );
    await db.query(
      `INSERT INTO worship_services
        (id, service_date, service_slot, name, local_start_time, duration_minutes,
         timezone, state, source, created_by_user_id, published_at, published_by_user_id)
       VALUES ('svc_20300818_partial', DATE '2030-08-18', 'special',
               'Long Service', TIME '09:00', 120, 'America/Los_Angeles',
               'published', 'generated', $1, CURRENT_TIMESTAMP, $1)`,
      [ADMIN_ID],
    );
    await db.query(
      `INSERT INTO worship_assignments
        (id, service_id, duty_role_id, roster_entry_id, position, state,
         publish_batch_id, created_by_user_id, updated_by_user_id)
       VALUES ('wasg_20300818_partial', 'svc_20300818_partial', $1, $2, 1,
               'published', 'wpub_6666666666666666666666666666ffff', $3, $3)`,
      [SERMON_ROLE, roster!.id, ADMIN_ID],
    );
    const saved = await createWorshipUnavailability(actorFor(MEMBER_ID), {
      departmentId: WORSHIP_DEPARTMENT,
      rosterEntryId: roster!.id,
      startsAt: "2030-08-18T17:00:00.000Z",
      endsAt: "2030-08-18T17:30:00.000Z",
      allDay: false,
      recurrence: "none",
    });
    expect(saved.overlappingAssignments).toEqual([
      expect.objectContaining({ assignmentId: "wasg_20300818_partial" }),
    ]);
  });

  // DST ends on Sunday 2030-11-03 in Las Vegas. The dates sit in the future on
  // purpose: the readiness test below reuses these services, and readiness
  // only lists services on or after today, so a past date makes it fail.
  it("keeps weekly Las Vegas wall-clock times stable across DST", async () => {
    const roster = await adapter(db).get<{ id: string }>(
      `SELECT id FROM worship_roster_entries WHERE user_id = ? LIMIT 1`,
      [MEMBER_ID],
    );
    await db.query(
      `INSERT INTO worship_services
        (id, service_date, service_slot, name, local_start_time, duration_minutes,
         timezone, state, source, created_by_user_id, published_at, published_by_user_id)
       VALUES
        ('wsvc_11111111111111111111111111111111', DATE '2030-11-03', 'special', 'DST 8:30', TIME '08:30', 30,
         'America/Los_Angeles', 'published', 'generated', $1, CURRENT_TIMESTAMP, $1),
        ('wsvc_22222222222222222222222222222222', DATE '2030-11-03', 'special', 'DST 9:30', TIME '09:30', 30,
         'America/Los_Angeles', 'published', 'generated', $1, CURRENT_TIMESTAMP, $1)`,
      [ADMIN_ID],
    );
    await db.query(
      `INSERT INTO worship_assignments
        (id, service_id, duty_role_id, roster_entry_id, position, state,
         publish_batch_id, created_by_user_id, updated_by_user_id)
       VALUES
        ('wasg_11111111111111111111111111111111', 'wsvc_11111111111111111111111111111111', $1, $2, 1, 'published',
         'wpub_6666666666666666666666666666ffff', $3, $3),
        ('wasg_22222222222222222222222222222222', 'wsvc_22222222222222222222222222222222', $1, $2, 1, 'published',
         'wpub_6666666666666666666666666666ffff', $3, $3)`,
      [SERMON_ROLE, roster!.id, ADMIN_ID],
    );
    const saved = await createWorshipUnavailability(actorFor(MEMBER_ID), {
      departmentId: WORSHIP_DEPARTMENT,
      rosterEntryId: roster!.id,
      startsAt: "2030-10-27T16:00:00.000Z",
      endsAt: "2030-10-27T17:00:00.000Z",
      allDay: false,
      recurrence: "weekly",
      recurrenceEndsOn: "2030-11-03",
    });
    expect(saved.overlappingAssignments.map((item) => item.assignmentId)).toEqual([
      "wasg_22222222222222222222222222222222",
    ]);
  });

  it("counts late-evening weekly recurrences from the Las Vegas date", async () => {
    const roster = await adapter(db).get<{ id: string }>(
      `SELECT id FROM worship_roster_entries WHERE user_id = ? LIMIT 1`,
      [MEMBER_ID],
    );
    await db.query(
      `INSERT INTO worship_services
        (id, service_date, service_slot, name, local_start_time, duration_minutes,
         timezone, state, source, created_by_user_id, published_at, published_by_user_id)
       VALUES ('wsvc_33333333333333333333333333333333', DATE '2030-11-03', 'special', 'DST Late',
               TIME '23:15', 15, 'America/Los_Angeles', 'published',
               'generated', $1, CURRENT_TIMESTAMP, $1)`,
      [ADMIN_ID],
    );
    await db.query(
      `INSERT INTO worship_assignments
        (id, service_id, duty_role_id, roster_entry_id, position, state,
         publish_batch_id, created_by_user_id, updated_by_user_id)
       VALUES ('wasg_33333333333333333333333333333333', 'wsvc_33333333333333333333333333333333', $1, $2, 1, 'published',
               'wpub_6666666666666666666666666666ffff', $3, $3)`,
      [SERMON_ROLE, roster!.id, ADMIN_ID],
    );
    const saved = await createWorshipUnavailability(actorFor(MEMBER_ID), {
      departmentId: WORSHIP_DEPARTMENT,
      rosterEntryId: roster!.id,
      startsAt: "2030-10-28T06:00:00.000Z",
      endsAt: "2030-10-28T06:30:00.000Z",
      allDay: false,
      recurrence: "weekly",
      recurrenceEndsOn: "2030-11-03",
    });
    expect(saved.overlappingAssignments.map((item) => item.assignmentId)).toContain(
      "wasg_33333333333333333333333333333333",
    );
  });

  it("does not reclaim a stale reminder after the member opts out", async () => {
    await saveWorshipMemberPreferences(actorFor(MEMBER_ID), {
      alertsEnabled: true,
      assignmentAlertsEnabled: true,
      timedRemindersEnabled: false,
      changeRequestUpdatesEnabled: true,
    });
    await db.query(`UPDATE worship_notifications SET push_state = 'sent'`);
    await db.query(
      `INSERT INTO worship_notifications
        (id, recipient_user_id, notification_type, dedupe_key, push_state,
         push_attempt_count, push_claimed_at, created_at)
       VALUES ('wntf_stale_optout', $1, 'duty_reminder', 'stale-optout-test',
               'sending', 1, CURRENT_TIMESTAMP - INTERVAL '1 hour',
               CURRENT_TIMESTAMP)`,
      [MEMBER_ID],
    );
    const result = await processWorshipPushQueue({
      now: new Date(),
      sender: async () => ({}),
      vapid: {
        publicKey: "B".repeat(65),
        privateKey: "C".repeat(43),
        subject: "mailto:test@example.com",
      },
    });
    expect(result.claimed).toBe(0);
  });

  it("shows readiness across managed departments and supports visible 24-hour claim takeover", async () => {
    const request = await submitWorshipChangeRequest(
      actorFor(MEMBER_ID),
      "wasg_11111111111111111111111111111111",
      { category: "schedule_conflict" },
    );
    const first = await claimWorshipChangeRequest(actorFor(ADMIN_ID), request.id);
    expect(Date.parse(first.claimExpiresAt) - Date.parse(first.claimedAt)).toBe(24 * 60 * 60_000);
    const takeover = await claimWorshipChangeRequest(
      actorFor(COORDINATOR_TWO_ID),
      request.id,
    );
    expect(takeover.claimedByUserId).toBe(COORDINATOR_TWO_ID);

    const readiness = await getWorshipCoordinatorReadiness(
      actorFor(COORDINATOR_TWO_ID),
    );
    expect(readiness.departments).toEqual([
      expect.objectContaining({
        departmentId: WORSHIP_DEPARTMENT,
        status: "requests_waiting",
      }),
    ]);
    const requests = await listWorshipChangeRequests(
      actorFor(ADMIN_ID),
      WORSHIP_DEPARTMENT,
    );
    expect(requests.find((item) => item.id === request.id)).toMatchObject({
      workflowState: "claimed",
      claimedByUserId: COORDINATOR_TWO_ID,
      claimExpired: false,
    });
  });

  it("auto assign fills only open positions and preserves an existing assignment", async () => {
    await db.query(
      `UPDATE worship_duty_roles SET positions_per_service = 2 WHERE id = $1`,
      [SERMON_ROLE],
    );
    const department = await adapter(db).get<{ roster_revision: number }>(
      `SELECT roster_revision FROM worship_departments WHERE id = ?`,
      [WORSHIP_DEPARTMENT],
    );
    await confirmWorshipRoster(
      ADMIN_ID,
      WORSHIP_DEPARTMENT,
      department!.roster_revision,
      adapter(db),
    );
    const before = await adapter(db).get<{ id: string; roster_entry_id: string }>(
      `SELECT id, roster_entry_id FROM worship_assignments
        WHERE service_id = ? AND duty_role_id = ? AND position = 1`,
      ["wsvc_11111111111111111111111111111111", SERMON_ROLE],
    );
    await db.query(
      `UPDATE worship_duty_roles SET archived_at = CURRENT_TIMESTAMP WHERE id = $1`,
      [PRESIDER_ROLE],
    );
    let saved: Awaited<ReturnType<typeof saveWorshipAssignmentDraft>>;
    try {
      saved = await saveWorshipAssignmentDraft(actorFor(ADMIN_ID), {
        departmentId: WORSHIP_DEPARTMENT,
        mode: "auto_balanced",
        serviceIds: ["wsvc_11111111111111111111111111111111"],
      });
    } finally {
      await db.query(
        `UPDATE worship_duty_roles SET archived_at = NULL WHERE id = $1`,
        [PRESIDER_ROLE],
      );
    }
    expect(saved.assignmentIds).toHaveLength(1);
    const after = await adapter(db).all<{
      id: string;
      roster_entry_id: string;
      position: number;
      state: string;
    }>(
      `SELECT id, roster_entry_id, position, state FROM worship_assignments
        WHERE service_id = ? AND duty_role_id = ?
          AND state NOT IN ('cancelled', 'replaced')
        ORDER BY position`,
      ["wsvc_11111111111111111111111111111111", SERMON_ROLE],
    );
    expect(after).toHaveLength(2);
    expect(after[0]).toMatchObject({
      id: before!.id,
      roster_entry_id: before!.roster_entry_id,
      position: 1,
    });
    expect(after[1]).toMatchObject({
      id: saved.assignmentIds[0],
      position: 2,
      state: "draft",
    });
    expect(after[1]?.roster_entry_id).not.toBe(before!.roster_entry_id);
  });

  it("rolls back Auto Assign when another coordinator fills a selected slot", async () => {
    const serviceId = "wsvc_44444444444444444444444444444444";
    await db.query(
      `INSERT INTO worship_services
        (id, service_date, service_slot, name, local_start_time, duration_minutes,
         timezone, state, source, created_by_user_id, version)
       VALUES ($1, DATE '2030-09-01', 'special', 'Auto race', TIME '10:00', 60,
               'America/Los_Angeles', 'draft', 'generated', $2, 1)`,
      [serviceId, ADMIN_ID],
    );
    await db.query(`UPDATE worship_duty_roles SET positions_per_service = 1 WHERE id = $1`, [SERMON_ROLE]);
    const department = await adapter(db).get<{ roster_revision: number }>(
      `SELECT roster_revision FROM worship_departments WHERE id = ?`,
      [WORSHIP_DEPARTMENT],
    );
    await confirmWorshipRoster(ADMIN_ID, WORSHIP_DEPARTMENT, department!.roster_revision, adapter(db));
    const competingRoster = await adapter(db).get<{ id: string }>(
      `SELECT id FROM worship_roster_entries
        WHERE department_id = ? AND active = TRUE AND archived_at IS NULL
        ORDER BY id LIMIT 1`,
      [WORSHIP_DEPARTMENT],
    );
    const base = adapter(db);
    let injected = false;
    const racingDb: PartnerSql = {
      ...base,
      async transaction<T>(work: (tx: PartnerSql) => Promise<T>): Promise<T> {
        if (!injected) {
          injected = true;
          await base.run(
            `INSERT INTO worship_assignments
              (id, service_id, duty_role_id, roster_entry_id, position, state,
               created_by_user_id, updated_by_user_id)
             VALUES (?, ?, ?, ?, 1, 'draft', ?, ?)`,
            [
              "wasg_44444444444444444444444444444444",
              serviceId,
              PRESIDER_ROLE,
              competingRoster!.id,
              COORDINATOR_TWO_ID,
              COORDINATOR_TWO_ID,
            ],
          );
        }
        return base.transaction(work);
      },
    };
    await expect(saveWorshipAssignmentDraft(actorFor(ADMIN_ID), {
      departmentId: WORSHIP_DEPARTMENT,
      mode: "auto_balanced",
      serviceIds: [serviceId],
    }, racingDb)).rejects.toMatchObject({ code: "assignment_conflict", status: 409 });
    const service = await adapter(db).get<{ state: string; version: number }>(
      `SELECT state, version FROM worship_services WHERE id = ?`,
      [serviceId],
    );
    expect(service).toEqual({ state: "draft", version: 1 });
    const autoAudits = await adapter(db).all<{ id: string }>(
      `SELECT id FROM worship_audit_events
        WHERE resource_type = 'assignment_draft' AND resource_id IS NOT NULL
          AND created_at >= CURRENT_TIMESTAMP - INTERVAL '1 minute'`,
    );
    expect(autoAudits).toHaveLength(1);
  });

  it("counts exact daily signed-in users without retaining member identifiers", async () => {
    const sql = adapter(db);
    const before = await sql.get<{
      opens: number;
      unique_signed_in_users: number;
    }>(
      `SELECT opens, unique_signed_in_users FROM worship_usage_daily
        WHERE usage_date = CURRENT_DATE`,
    );
    await recordWorshipOpen(actorFor(ADMIN_ID), {}, sql);
    await recordWorshipOpen(actorFor(ADMIN_ID), {}, sql);
    await recordWorshipOpen(actorFor(MEMBER_ID), {}, sql);
    const daily = await listWorshipUsageDaily(actorFor(ADMIN_ID), sql);
    expect(daily[0]).toMatchObject({
      opens: Number(before?.opens ?? 0) + 3,
      uniqueSignedInUsers: Number(before?.unique_signed_in_users ?? 0) + 2,
    });
    const visitorRows = await sql.all<Record<string, unknown>>(
      `SELECT usage_date, visitor_token FROM worship_usage_daily_visitors`,
    );
    expect(visitorRows).toHaveLength(2);
    expect(JSON.stringify(visitorRows)).not.toContain(ADMIN_ID);
    expect(JSON.stringify(visitorRows)).not.toContain(MEMBER_ID);
  });

  it("merges duplicate roster entries only after a verified canonical Sheet patch", async () => {
    const survivorId = "wros_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const duplicateId = "wros_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
    const roleId = "wrol_cccccccccccccccccccccccccccccccc";
    const serviceId = "service_merge_rehearsal";
    await db.query(`
      INSERT INTO worship_roster_entries
        (id, department_id, display_name, created_by_user_id)
      VALUES
        ($1, $3, 'Survivor Name', $4),
        ($2, $3, 'Duplicate Name', $4)
    `, [survivorId, duplicateId, WORSHIP_DEPARTMENT, ADMIN_ID]);
    await db.query(`
      INSERT INTO worship_duty_roles
        (id, department_id, name, stable_key, sheet_column_key, sheet_header,
         positions_per_service, sort_order, created_by_user_id)
      VALUES ($1, $2, 'Merge Role', 'merge_role', $1, 'Merge Role', 1, 90, $3)
    `, [roleId, WORSHIP_DEPARTMENT, ADMIN_ID]);
    await db.query(`
      INSERT INTO worship_services
        (id, service_date, service_slot, name, local_start_time, timezone, state,
         source, sheet_row_key, created_by_user_id)
      VALUES ($1, DATE '2030-10-05', 'special', 'Merge Rehearsal', TIME '10:00',
              'America/Los_Angeles', 'draft', 'sheet', $1, $2)
    `, [serviceId, ADMIN_ID]);
    await db.query(`
      INSERT INTO worship_assignments
        (id, service_id, duty_role_id, roster_entry_id, position, state, source,
         created_by_user_id, updated_by_user_id)
      VALUES ('wasg_dddddddddddddddddddddddddddddddd', $1, $2, $3, 1, 'draft',
              'manual', $4, $4)
    `, [serviceId, roleId, duplicateId, ADMIN_ID]);
    const state = {
      schedule: [
        ["Service ID", "Service Date", "Service Slot", "Service Name", "Local Start Time", "Timezone", "Service State", "Revision", "Merge Role"],
        [serviceId, "2030-10-05", "special", "Merge Rehearsal", "10:00", "America/Los_Angeles", "draft", 1, "Duplicate Name"],
      ],
      metadata: [
        ["role_id", "department_id", "column_label", "display_name", "status", "updated_at"],
        [roleId, WORSHIP_DEPARTMENT, "I", "Merge Role", "active", "2030-01-01T00:00:00.000Z"],
      ],
    };
    const gateway = mergeSheetGateway(state);
    const previousTab = process.env.WORSHIP_GOOGLE_SHEET_TAB;
    process.env.WORSHIP_GOOGLE_SHEET_TAB = "Schedule";
    try {
      const preview = await previewWorshipRosterMerge(actorFor(ADMIN_ID), {
        survivorId,
        duplicateId,
      }, { db: adapter(db), gateway });
      expect(preview).toMatchObject({
        survivor: { displayName: "Survivor Name" },
        duplicate: { displayName: "Duplicate Name" },
        sheetCells: [{ beforeValue: "Duplicate Name", afterValue: "Survivor Name" }],
      });
      await mergeWorshipRosterEntries(actorFor(ADMIN_ID), {
        survivorId,
        duplicateId,
        expectedRevision: preview.expectedRevision,
        previewToken: preview.previewToken,
        reason: "Confirmed duplicate roster entry",
      }, { db: adapter(db), gateway });
      expect(state.schedule[1]?.[8]).toBe("Survivor Name");
      const merged = await adapter(db).get<{ roster_entry_id: string }>(
        `SELECT roster_entry_id FROM worship_assignments WHERE id = ?`,
        ["wasg_dddddddddddddddddddddddddddddddd"],
      );
      expect(merged?.roster_entry_id).toBe(survivorId);
      const archived = await adapter(db).get<{ active: boolean; archived_at: Date | null }>(
        `SELECT active, archived_at FROM worship_roster_entries WHERE id = ?`,
        [duplicateId],
      );
      expect(archived?.active).toBe(false);
      expect(archived?.archived_at).not.toBeNull();
    } finally {
      if (previousTab === undefined) delete process.env.WORSHIP_GOOGLE_SHEET_TAB;
      else process.env.WORSHIP_GOOGLE_SHEET_TAB = previousTab;
    }
  });

  it("writes the merged cell to the Sheet with no transaction open", async () => {
    const scenario = await seedMergeScenario("merge_outside_tx", "e");
    const depth = { value: 0 };
    const tracked = transactionDepthTracking(adapter(db), depth);
    const watcher = sheetCallWatcher(mergeSheetGateway(scenario.state), depth);

    await withScheduleTab(async () => {
      const preview = await previewWorshipRosterMerge(actorFor(ADMIN_ID), {
        survivorId: scenario.survivorId,
        duplicateId: scenario.duplicateId,
      }, { db: tracked, gateway: watcher.gateway });
      await mergeWorshipRosterEntries(actorFor(ADMIN_ID), {
        survivorId: scenario.survivorId,
        duplicateId: scenario.duplicateId,
        expectedRevision: preview.expectedRevision,
        previewToken: preview.previewToken,
        reason: "Confirmed duplicate roster entry",
      }, { db: tracked, gateway: watcher.gateway });
    });

    expect(watcher.writeDepths.length).toBeGreaterThan(0);
    expect(watcher.writeDepths.every((seen) => seen === 0)).toBe(true);
    expect(watcher.readDepths.every((seen) => seen === 0)).toBe(true);
    expect(depth.value).toBe(0);
    expect(scenario.state.schedule[1]?.[8]).toBe("Survivor Name");
    const merged = await adapter(db).get<{ roster_entry_id: string }>(
      `SELECT roster_entry_id FROM worship_assignments WHERE id = ?`,
      [scenario.assignmentId],
    );
    expect(merged?.roster_entry_id).toBe(scenario.survivorId);
  });

  it("reverses the Sheet write when the database moves under it", async () => {
    const scenario = await seedMergeScenario("merge_compensated", "f");
    const depth = { value: 0 };
    const tracked = transactionDepthTracking(adapter(db), depth);
    let disturbed = false;
    const watcher = sheetCallWatcher(
      mergeSheetGateway(scenario.state),
      depth,
      {
        // Renaming the survivor between the manifest and the write changes the
        // preview token, so the second transaction refuses the merge — the case
        // the compensating reverse patch exists for.
        async beforeWrite() {
          if (disturbed) return;
          disturbed = true;
          await db.query(
            `UPDATE worship_roster_entries SET display_name = 'Renamed Survivor' WHERE id = $1`,
            [scenario.survivorId],
          );
        },
      },
    );

    await withScheduleTab(async () => {
      const preview = await previewWorshipRosterMerge(actorFor(ADMIN_ID), {
        survivorId: scenario.survivorId,
        duplicateId: scenario.duplicateId,
      }, { db: tracked, gateway: watcher.gateway });
      await expect(mergeWorshipRosterEntries(actorFor(ADMIN_ID), {
        survivorId: scenario.survivorId,
        duplicateId: scenario.duplicateId,
        expectedRevision: preview.expectedRevision,
        previewToken: preview.previewToken,
        reason: "Confirmed duplicate roster entry",
      }, { db: tracked, gateway: watcher.gateway })).rejects.toMatchObject({
        code: "merge_preview_stale",
      });
    });

    expect(disturbed).toBe(true);
    expect(watcher.writeDepths.every((seen) => seen === 0)).toBe(true);
    // The forward write went in and was then reversed, so the Sheet is back to
    // what it said before the merge started.
    expect(watcher.writeDepths.length).toBeGreaterThan(1);
    expect(scenario.state.schedule[1]?.[8]).toBe("Duplicate Name");
    const untouched = await adapter(db).get<{ roster_entry_id: string }>(
      `SELECT roster_entry_id FROM worship_assignments WHERE id = ?`,
      [scenario.assignmentId],
    );
    expect(untouched?.roster_entry_id).toBe(scenario.duplicateId);
    const stillActive = await adapter(db).get<{ active: boolean }>(
      `SELECT active FROM worship_roster_entries WHERE id = ?`,
      [scenario.duplicateId],
    );
    expect(stillActive?.active).toBe(true);
  });

  it("reverses the Sheet write even after the Sheet revision moves on", async () => {
    const scenario = await seedMergeScenario("merge_moved_on", "a");
    const depth = { value: 0 };
    let disturbed = false;
    let movedOn = false;
    const tracked = transactionDepthTracking(adapter(db), depth, {
      // The Sheet takes an unrelated edit while the merge is failing, so the
      // revision the forward write observed is no longer current. Reversing
      // against that stale revision would be refused outright.
      async onTransactionError() {
        if (movedOn) return;
        movedOn = true;
        scenario.state.schedule[1]![3] = "Merge Scenario Renamed";
      },
    });
    const watcher = sheetCallWatcher(
      mergeSheetGateway(scenario.state),
      depth,
      {
        async beforeWrite() {
          if (disturbed) return;
          disturbed = true;
          await db.query(
            `UPDATE worship_roster_entries SET display_name = 'Renamed Survivor' WHERE id = $1`,
            [scenario.survivorId],
          );
        },
      },
    );

    await withScheduleTab(async () => {
      const preview = await previewWorshipRosterMerge(actorFor(ADMIN_ID), {
        survivorId: scenario.survivorId,
        duplicateId: scenario.duplicateId,
      }, { db: tracked, gateway: watcher.gateway });
      await expect(mergeWorshipRosterEntries(actorFor(ADMIN_ID), {
        survivorId: scenario.survivorId,
        duplicateId: scenario.duplicateId,
        expectedRevision: preview.expectedRevision,
        previewToken: preview.previewToken,
        reason: "Confirmed duplicate roster entry",
      }, { db: tracked, gateway: watcher.gateway })).rejects.toMatchObject({
        code: "merge_preview_stale",
      });
    });

    expect(movedOn).toBe(true);
    // The reverse landed on the revision the Sheet actually has now, and the
    // unrelated edit that moved it survived.
    expect(scenario.state.schedule[1]?.[8]).toBe("Duplicate Name");
    expect(scenario.state.schedule[1]?.[3]).toBe("Merge Scenario Renamed");
    expect(watcher.writeDepths.every((seen) => seen === 0)).toBe(true);
  });

  it("refuses to reverse over a later edit to the cells it wrote", async () => {
    const scenario = await seedMergeScenario("merge_clobber_guard", "b");
    const depth = { value: 0 };
    let disturbed = false;
    let overwritten = false;
    const tracked = transactionDepthTracking(adapter(db), depth, {
      // Someone edits the very cell the merge wrote. Undoing our write would
      // destroy theirs, so compensation must stop and ask for a human.
      async onTransactionError() {
        if (overwritten) return;
        overwritten = true;
        scenario.state.schedule[1]![8] = "Someone Else Entirely";
      },
    });
    const watcher = sheetCallWatcher(
      mergeSheetGateway(scenario.state),
      depth,
      {
        async beforeWrite() {
          if (disturbed) return;
          disturbed = true;
          await db.query(
            `UPDATE worship_roster_entries SET display_name = 'Renamed Survivor' WHERE id = $1`,
            [scenario.survivorId],
          );
        },
      },
    );

    await withScheduleTab(async () => {
      const preview = await previewWorshipRosterMerge(actorFor(ADMIN_ID), {
        survivorId: scenario.survivorId,
        duplicateId: scenario.duplicateId,
      }, { db: tracked, gateway: watcher.gateway });
      await expect(mergeWorshipRosterEntries(actorFor(ADMIN_ID), {
        survivorId: scenario.survivorId,
        duplicateId: scenario.duplicateId,
        expectedRevision: preview.expectedRevision,
        previewToken: preview.previewToken,
        reason: "Confirmed duplicate roster entry",
      }, { db: tracked, gateway: watcher.gateway })).rejects.toMatchObject({
        code: "merge_sheet_recovery_required",
      });
    });

    expect(overwritten).toBe(true);
    expect(scenario.state.schedule[1]?.[8]).toBe("Someone Else Entirely");
  });
});

describe("publishing a department schedule", () => {
  const PUBLISH_DEPARTMENT = "wdep_ab12ab12ab12ab12ab12ab12ab12ab12";
  const PUBLISH_ROLE = "wrol_ab34ab34ab34ab34ab34ab34ab34ab34";
  const PUBLISH_ENTRY = "wros_ab56ab56ab56ab56ab56ab56ab56ab56";
  const PUBLISH_ASSIGNMENT = "wasg_ab78ab78ab78ab78ab78ab78ab78ab78";
  const PUBLISH_SERVICE = "service_publish_lane";

  it("reads the Sheet back for verification with no transaction open", async () => {
    await db.query(
      `INSERT INTO worship_departments
         (id, name, slug, sort_order, created_by_user_id)
       VALUES ($1, 'Publish Lane', 'publish-lane', 9, $2)`,
      [PUBLISH_DEPARTMENT, ADMIN_ID],
    );
    await db.query(
      `INSERT INTO worship_department_memberships
         (id, department_id, user_id, membership_role, invited_by_user_id)
       VALUES ('wdpm_publish_lane', $1, $2, 'coordinator', $2)`,
      [PUBLISH_DEPARTMENT, ADMIN_ID],
    );
    await db.query(
      `INSERT INTO worship_duty_roles
         (id, department_id, name, stable_key, sheet_column_key, sheet_header,
          positions_per_service, sort_order, created_by_user_id)
       VALUES ($1, $2, 'Publish Role', 'publish_role', $1, 'Publish Role', 1, 93, $3)`,
      [PUBLISH_ROLE, PUBLISH_DEPARTMENT, ADMIN_ID],
    );
    await db.query(
      `INSERT INTO worship_roster_entries
         (id, department_id, display_name, created_by_user_id)
       VALUES ($1, $2, 'Publish Member', $3)`,
      [PUBLISH_ENTRY, PUBLISH_DEPARTMENT, ADMIN_ID],
    );
    await db.query(
      `INSERT INTO worship_services
         (id, service_date, service_slot, name, local_start_time, timezone, state,
          source, sheet_row_key, created_by_user_id)
       VALUES ($1, DATE '2031-05-10', 'special', 'Publish Lane', TIME '10:00',
               'America/Los_Angeles', 'draft', 'sheet', $1, $2)`,
      [PUBLISH_SERVICE, ADMIN_ID],
    );
    await db.query(
      `INSERT INTO worship_assignments
         (id, service_id, duty_role_id, roster_entry_id, position, state, source,
          created_by_user_id, updated_by_user_id)
       VALUES ($1, $2, $3, $4, 1, 'draft', 'manual', $5, $5)`,
      [PUBLISH_ASSIGNMENT, PUBLISH_SERVICE, PUBLISH_ROLE, PUBLISH_ENTRY, ADMIN_ID],
    );
    // Last: seeding the roster bumps the department's roster revision, and a
    // confirmation only counts at the revision it was made against.
    await db.query(
      `INSERT INTO worship_roster_confirmations
         (department_id, coordinator_user_id, roster_revision, confirmed_at)
       SELECT id, $2, roster_revision, CURRENT_TIMESTAMP
         FROM worship_departments WHERE id = $1`,
      [PUBLISH_DEPARTMENT, ADMIN_ID],
    );

    const state = {
      schedule: [
        ["Service ID", "Service Date", "Service Slot", "Service Name", "Local Start Time", "Timezone", "Service State", "Revision", "Publish Role"],
        [PUBLISH_SERVICE, "2031-05-10", "special", "Publish Lane", "10:00", "America/Los_Angeles", "draft", 1, ""],
      ] as Array<Array<string | number | boolean>>,
      metadata: [
        ["role_id", "department_id", "column_label", "display_name", "status", "updated_at"],
        [PUBLISH_ROLE, PUBLISH_DEPARTMENT, "I", "Publish Role", "active", "2031-01-01T00:00:00.000Z"],
      ] as Array<Array<string | number | boolean>>,
    };
    const depth = { value: 0 };
    const tracked = transactionDepthTracking(adapter(db), depth);
    const watcher = sheetCallWatcher(mergeSheetGateway(state), depth);

    await withScheduleTab(async () => {
      const preview = await previewWorshipPublish(
        actorFor(ADMIN_ID),
        PUBLISH_DEPARTMENT,
        { db: tracked, gateway: watcher.gateway },
      );
      await publishWorshipDepartment(actorFor(ADMIN_ID), {
        departmentId: PUBLISH_DEPARTMENT,
        expectedRevision: preview.expectedRevision,
        previewToken: preview.previewToken,
        warningAcknowledged: true,
      }, { db: tracked, gateway: watcher.gateway });
    });

    // Every Sheet round trip, including the read-back that verifies the write,
    // happened with no transaction holding the database lock.
    expect(watcher.readDepths.length).toBeGreaterThan(0);
    expect(watcher.readDepths.every((seen) => seen === 0)).toBe(true);
    expect(watcher.writeDepths.every((seen) => seen === 0)).toBe(true);
    expect(depth.value).toBe(0);
    expect(state.schedule[1]?.[8]).toBe("Publish Member");
    const published = await adapter(db).get<{ state: string }>(
      `SELECT state FROM worship_assignments WHERE id = ?`,
      [PUBLISH_ASSIGNMENT],
    );
    expect(published?.state).toBe("published");
  });
});

describe("critical backup against real Postgres", () => {
  it("resolves the present/missing split with the query the app actually runs", async () => {
    // A database holding only two of the critical tables, so the existence
    // query has to name exactly those two out of all 98 candidates — the
    // Postgres branch running against Postgres, not a pattern-matching fake.
    const sparse = new PGlite();
    await sparse.exec(`
      CREATE TABLE partner_profiles (id TEXT PRIMARY KEY, display_name TEXT NOT NULL);
      CREATE TABLE worship_departments (id TEXT PRIMARY KEY, name TEXT NOT NULL);
      CREATE TABLE not_a_critical_table (id TEXT PRIMARY KEY);
      INSERT INTO partner_profiles (id, display_name) VALUES ('usr_sparse', 'Sparse');
    `);
    try {
      const payload = await collectCriticalBackup(adapter(sparse));

      expect(Object.keys(payload.tables).sort()).toEqual([
        "partner_profiles",
        "worship_departments",
      ]);
      expect(payload.tables.partner_profiles).toEqual([
        { id: "usr_sparse", display_name: "Sparse" },
      ]);
      expect(payload.tables.worship_departments).toEqual([]);
    } finally {
      await sparse.close();
    }
  });

  it("names every critical table the migrated schema has", async () => {
    const payload = await collectCriticalBackup(adapter(db));
    const observed = await db.query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables
        WHERE table_schema = 'public' AND table_name = ANY($1::TEXT[])`,
      [[...CRITICAL_TABLES]],
    );

    expect(Object.keys(payload.tables).sort()).toEqual(
      observed.rows.map((row) => row.table_name).sort(),
    );
    expect(Object.keys(payload.tables).length).toBeGreaterThan(0);
  });
});
