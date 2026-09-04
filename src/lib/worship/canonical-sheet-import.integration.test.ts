/**
 * The canonical Sheet import used to refuse outright the moment its protected
 * `_LVZION_META` tab named a role_id or department_id with no matching
 * Postgres row: buildCanonicalSheetImportPlan's `role_mapping_mismatch` check
 * did not distinguish "this role has never existed" from "this role exists
 * and points somewhere else." This suite proves the extended check now tells
 * those apart: creating the missing row in the first case, atomically with
 * the rest of the import, while still refusing loudly in the second, against
 * the real migrations on a real Postgres (PGlite) and through the same
 * functions the HTTP routes call.
 *
 * Every id, name, and department below is fictional.
 */
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  setPartnerDbForTests,
  type PartnerSql,
  type SqlRunResult,
} from "@/lib/partner/db";
import type { PartnerActor } from "@/lib/partner/types";

import {
  applyCanonicalWorshipSheetImport,
  previewCanonicalWorshipSheetImport,
} from "./service";
import { WorshipDataError } from "./types";
import type { WorshipGoogleSheetsGateway } from "./google-sheets";

const ADMIN_ID = "usr_9999999999999999999999999999aaaa";
const SEED_DEPARTMENT_ID = "wdep_11111111111111111111111111110001";
const OTHER_SEED_DEPARTMENT_ID = "wdep_22222222222222222222222222220002";

let db: PGlite;

/**
 * The pool is `max: 1`. This flag proves every create the import performs
 * stays inside the one transaction it opens: the root handle refuses any
 * query made while a transaction is open, so a helper that reached for a
 * second connection instead of using its `tx` would fail loudly here rather
 * than deadlocking in production.
 */
let inTransaction = false;

function pgQuery(query: string): string {
  let index = 0;
  return query.replace(/\?/g, () => `$${++index}`);
}

function adapter(target: PGlite | { query: PGlite["query"] }): PartnerSql {
  const isRoot = target instanceof PGlite;
  const sql: PartnerSql = {
    dialect: "postgres",
    async all<T extends Record<string, unknown>>(
      query: string,
      params: unknown[] = [],
    ): Promise<T[]> {
      if (isRoot && inTransaction) throw new Error("nested pool acquisition");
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
      if (isRoot && inTransaction) throw new Error("nested pool acquisition");
      const result = await target.query(pgQuery(query), params);
      return { changes: result.affectedRows ?? 0 };
    },
    async transaction<T>(work: (tx: PartnerSql) => Promise<T>): Promise<T> {
      if (!isRoot) return work(sql);
      if (inTransaction) throw new Error("nested pool acquisition");
      inTransaction = true;
      try {
        return (await target.transaction(async (tx) =>
          work(adapter(tx as unknown as { query: PGlite["query"] })),
        )) as T;
      } finally {
        inTransaction = false;
      }
    },
  };
  return sql;
}

function actorFor(userId: string): PartnerActor {
  return {
    sessionId: `ses_${userId}`,
    user: { id: userId } as PartnerActor["user"],
    memberships: [],
    modules: { worship: true, rooms: false },
    isAppAdmin: true,
    ageGroupIds: [],
    managedGroupIds: [],
    managedUnitIds: [],
    capabilities: {} as PartnerActor["capabilities"],
  };
}

type SheetState = {
  schedule: Array<Array<string | number | boolean>>;
  metadata: Array<Array<string | number | boolean>>;
};

type SheetGatewayLike = {
  readRanges(ranges: string[]): Promise<
    Array<{ range: string; values: Array<Array<string | number | boolean>> }>
  >;
  writeRanges(
    data: Array<{ range: string; values: Array<Array<string | number | boolean>> }>,
  ): Promise<void>;
};

/**
 * A fake Sheet gateway holding the two tabs the canonical reader expects in
 * memory. `readRanges` mirrors readCanonicalWorshipSheet's exact call shape
 * (schedule range, then metadata range) rather than parsing A1 addresses.
 * `writeRanges` throws: nothing in this suite should ever try to write to the
 * Sheet, since creating a role that already has a Sheet column must never
 * attempt to allocate it a second one.
 */
function sheetGateway(state: SheetState): WorshipGoogleSheetsGateway {
  const gateway: SheetGatewayLike = {
    async readRanges(ranges) {
      if (ranges.length === 2 && ranges[0]?.includes("!A1:")) {
        return [
          { range: ranges[0]!, values: state.schedule },
          { range: ranges[1]!, values: state.metadata },
        ];
      }
      return ranges.map((range) => ({ range, values: [] }));
    },
    async writeRanges() {
      throw new Error(
        "The canonical Sheet import must never write to the Sheet while creating a department or role.",
      );
    },
  };
  return gateway as unknown as WorshipGoogleSheetsGateway;
}

const SYSTEM_HEADER = [
  "Service ID",
  "Service Date",
  "Service Slot",
  "Service Name",
  "Local Start Time",
  "Timezone",
  "Service State",
  "Revision",
];

/** One role column (at Sheet column I), one service row, no assignment cell. */
function sheetState(input: {
  roleId: string;
  departmentId: string;
  roleHeader: string;
  serviceId: string;
  serviceDate: string;
}): SheetState {
  return {
    schedule: [
      [...SYSTEM_HEADER, input.roleHeader],
      [
        input.serviceId,
        input.serviceDate,
        "special",
        "Test Service",
        "10:00",
        "America/Los_Angeles",
        "draft",
        1,
        "",
      ],
    ],
    metadata: [
      ["role_id", "department_id", "column_label", "display_name", "status", "updated_at"],
      [
        input.roleId,
        input.departmentId,
        "I",
        input.roleHeader,
        "active",
        "2031-01-01T00:00:00.000Z",
      ],
    ],
  };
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

async function departmentRow(departmentId: string): Promise<Record<string, unknown> | undefined> {
  const rows = await db.query<Record<string, unknown>>(
    "SELECT * FROM worship_departments WHERE id = $1",
    [departmentId],
  );
  return rows.rows[0];
}

async function roleRow(roleId: string): Promise<Record<string, unknown> | undefined> {
  const rows = await db.query<Record<string, unknown>>(
    "SELECT * FROM worship_duty_roles WHERE id = $1",
    [roleId],
  );
  return rows.rows[0];
}

async function auditActions(resourceId: string): Promise<string[]> {
  const rows = await db.query<{ action: string }>(
    "SELECT action FROM worship_audit_events WHERE resource_id = $1 ORDER BY created_at",
    [resourceId],
  );
  return rows.rows.map((row) => row.action);
}

async function importSheet(state: SheetState) {
  const gateway = sheetGateway(state);
  return withScheduleTab(async () => {
    const preview = await previewCanonicalWorshipSheetImport(actorFor(ADMIN_ID), { gateway });
    const result = await applyCanonicalWorshipSheetImport(
      actorFor(ADMIN_ID),
      { expectedRevision: preview.expectedRevision },
      { gateway },
    );
    return { preview, result };
  });
}

beforeAll(async () => {
  db = new PGlite();
  const legacyPath = join(process.cwd(), "migrations", "legacy");
  for (const filename of (await readdir(legacyPath))
    .filter((name) => /^\d{3}_[a-z0-9_]+\.sql$/.test(name))
    .sort()) {
    await db.exec(await readFile(join(legacyPath, filename), "utf8"));
  }
  await db.exec(`
    DO $$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role; END IF;
    END
    $$;
  `);
  const partnerPath = join(process.cwd(), "migrations", "partner");
  for (const filename of (await readdir(partnerPath))
    .filter((name) => /^\d{3}_[a-z0-9_]+\.sql$/.test(name))
    .sort()) {
    await db.exec(await readFile(join(partnerPath, filename), "utf8"));
  }

  await db.exec(`
    INSERT INTO partner_profiles (id, display_name, active, created_at, updated_at)
    VALUES ('${ADMIN_ID}', 'Canonical Import Admin', 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);

    INSERT INTO partner_global_role_appointments
      (id, user_id, role, started_at, appointed_by_user_id, created_at)
    VALUES ('gra_canonical_import_test', '${ADMIN_ID}', 'app_admin', CURRENT_TIMESTAMP,
            '${ADMIN_ID}', CURRENT_TIMESTAMP);

    INSERT INTO worship_departments
      (id, name, slug, sort_order, created_by_user_id)
    VALUES
      ('${SEED_DEPARTMENT_ID}', 'Worship', 'worship', 0, '${ADMIN_ID}'),
      ('${OTHER_SEED_DEPARTMENT_ID}', 'Lobby', 'lobby', 1, '${ADMIN_ID}');
  `);

  setPartnerDbForTests(adapter(db));
}, 300_000);

afterAll(async () => {
  setPartnerDbForTests(null);
  await db.close();
});

describe("canonical Sheet import: creating a duty role that has never had a Postgres row", () => {
  it("creates the role and completes the import, where it used to fail with a mapping mismatch", async () => {
    const roleId = "wrol_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
    const state = sheetState({
      roleId,
      departmentId: SEED_DEPARTMENT_ID,
      roleHeader: "Usher Front",
      serviceId: "svc_new_role",
      serviceDate: "2026-09-13",
    });
    const { preview, result } = await importSheet(state);

    expect(preview.canApply).toBe(true);
    expect(preview.rolesToCreateCount).toBe(1);
    expect(preview.departmentsToCreateCount).toBe(0);
    expect(preview.errors).toEqual([]);
    expect(result.imported).toBe(true);
    expect(result.rolesCreatedCount).toBe(1);
    expect(result.departmentsCreatedCount).toBe(0);
    expect(result.serviceCount).toBe(1);

    const role = await roleRow(roleId);
    expect(role).toBeTruthy();
    expect(role!.department_id).toBe(SEED_DEPARTMENT_ID);
    expect(role!.name).toBe("Usher Front");
    expect(role!.sheet_column_key).toBe(roleId);
    expect(role!.sheet_header).toBe("Usher Front");
    expect(Number(role!.positions_per_service)).toBe(1);
    expect(role!.is_presider).toBe(false);
    expect(role!.archived_at).toBeNull();

    // Reused the existing createWorshipDutyRole audit action and shape, not a
    // parallel one invented for this path.
    expect(await auditActions(roleId)).toEqual(["duty_role_created"]);

    const service = await db.query<{ id: string }>(
      "SELECT id FROM worship_services WHERE id = $1",
      ["svc_new_role"],
    );
    expect(service.rows).toHaveLength(1);
  });
});

describe("canonical Sheet import: creating a department that has never had a Postgres row", () => {
  it("creates the department (with its role) and completes the import", async () => {
    const departmentId = "wdep_cccccccccccccccccccccccccccccccc";
    const roleId = "wrol_dddddddddddddddddddddddddddddddd";
    const state = sheetState({
      roleId,
      departmentId,
      roleHeader: "Usher Back",
      serviceId: "svc_new_department",
      serviceDate: "2026-09-20",
    });
    const { preview, result } = await importSheet(state);

    expect(preview.canApply).toBe(true);
    expect(preview.departmentsToCreateCount).toBe(1);
    expect(preview.rolesToCreateCount).toBe(1);
    expect(result.imported).toBe(true);
    expect(result.departmentsCreatedCount).toBe(1);

    const department = await departmentRow(departmentId);
    expect(department).toBeTruthy();
    // The Sheet's protected metadata never records a department's display
    // name, only a role's, so the created row gets a clearly-flagged
    // placeholder an administrator must rename, not a guess.
    expect(String(department!.name)).toMatch(/^Imported department /);
    expect(department!.archived_at).toBeNull();
    expect(await auditActions(departmentId)).toEqual(["department_created"]);

    const role = await roleRow(roleId);
    expect(role).toBeTruthy();
    expect(role!.department_id).toBe(departmentId);
  });
});

describe("canonical Sheet import: reusing an existing role and department", () => {
  it("never duplicates a role or department when the import runs twice", async () => {
    const departmentId = "wdep_eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee";
    const roleId = "wrol_ffffffffffffffffffffffffffffffff";
    const first = sheetState({
      roleId,
      departmentId,
      roleHeader: "Media Booth",
      serviceId: "svc_idempotent_one",
      serviceDate: "2026-09-27",
    });
    const firstRun = await importSheet(first);
    expect(firstRun.result.departmentsCreatedCount).toBe(1);
    expect(firstRun.result.rolesCreatedCount).toBe(1);

    const second = sheetState({
      roleId,
      departmentId,
      roleHeader: "Media Booth",
      serviceId: "svc_idempotent_two",
      serviceDate: "2026-10-04",
    });
    const secondRun = await importSheet(second);
    expect(secondRun.preview.canApply).toBe(true);
    expect(secondRun.preview.departmentsToCreateCount).toBe(0);
    expect(secondRun.preview.rolesToCreateCount).toBe(0);
    expect(secondRun.result.imported).toBe(true);
    expect(secondRun.result.departmentsCreatedCount).toBe(0);
    expect(secondRun.result.rolesCreatedCount).toBe(0);

    const departmentCount = await db.query<{ count: string }>(
      "SELECT count(*)::TEXT AS count FROM worship_departments WHERE id = $1",
      [departmentId],
    );
    expect(departmentCount.rows[0]?.count).toBe("1");
    const roleCount = await db.query<{ count: string }>(
      "SELECT count(*)::TEXT AS count FROM worship_duty_roles WHERE id = $1",
      [roleId],
    );
    expect(roleCount.rows[0]?.count).toBe("1");
    // Only the first run's create produced an audit row for either.
    expect(await auditActions(departmentId)).toEqual(["department_created"]);
    expect(await auditActions(roleId)).toEqual(["duty_role_created"]);

    const services = await db.query<{ id: string }>(
      "SELECT id FROM worship_services WHERE id = ANY($1::TEXT[])",
      [["svc_idempotent_one", "svc_idempotent_two"]],
    );
    expect(services.rows).toHaveLength(2);
  });
});

describe("canonical Sheet import: a genuine conflict still fails exactly as before", () => {
  it("refuses a role_id already bound to a different department", async () => {
    const roleId = "wrol_11111111111111111111111111111111";
    await db.query(
      `INSERT INTO worship_duty_roles
         (id, department_id, name, stable_key, sheet_column_key, sheet_header,
          positions_per_service, sort_order, created_by_user_id)
       VALUES ($1, $2, 'Lobby Desk', 'lobby_desk_conflict', $1, 'Lobby Desk', 1, 0, $3)`,
      [roleId, SEED_DEPARTMENT_ID, ADMIN_ID],
    );

    const state = sheetState({
      roleId,
      // The Sheet metadata now claims a different, also-real department for
      // the exact same role_id: the mismatch the check must still catch.
      departmentId: OTHER_SEED_DEPARTMENT_ID,
      roleHeader: "Lobby Desk",
      serviceId: "svc_conflict",
      serviceDate: "2026-10-11",
    });
    const gateway = sheetGateway(state);

    await withScheduleTab(async () => {
      const preview = await previewCanonicalWorshipSheetImport(actorFor(ADMIN_ID), { gateway });
      expect(preview.canApply).toBe(false);
      expect(preview.errors).toEqual([
        {
          code: "role_mapping_mismatch",
          message: "Role Lobby Desk does not match the protected app metadata.",
        },
      ]);

      let caught: unknown;
      try {
        await applyCanonicalWorshipSheetImport(
          actorFor(ADMIN_ID),
          { expectedRevision: preview.expectedRevision },
          { gateway },
        );
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(WorshipDataError);
      const dataError = caught as WorshipDataError;
      expect(dataError.code).toBe("sheet_import_blocked");
      expect(dataError.message).toBe(
        "Role Lobby Desk does not match the protected app metadata.",
      );
    });

    // Nothing about the pre-existing role moved.
    const role = await roleRow(roleId);
    expect(role!.department_id).toBe(SEED_DEPARTMENT_ID);
    // No department was created for the mismatched claim either.
    expect(await departmentRow(OTHER_SEED_DEPARTMENT_ID)).toMatchObject({
      id: OTHER_SEED_DEPARTMENT_ID,
      name: "Lobby",
    });
  });
});
