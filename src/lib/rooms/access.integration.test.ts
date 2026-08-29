import { PGlite, type Transaction } from "@electric-sql/pglite";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { setPartnerDbForTests, type PartnerSql, type SqlRunResult } from "@/lib/partner/db";
import {
  UNVERIFIED_MODULE_GRANT_ERROR,
  type PartnerActor,
} from "@/lib/partner/types";

import {
  listRoomAccessRequests,
  requestRoomAccess,
  reviewRoomAccessRequest,
} from "./access";

type QueryClient = Pick<PGlite, "query"> | Transaction;
type Row = Record<string, unknown>;

function numbered(query: string): string {
  let index = 0;
  return query.replace(/\?/g, () => `$${++index}`);
}

class PGliteRoomsSql implements PartnerSql {
  readonly dialect = "postgres" as const;

  constructor(
    private readonly client: QueryClient,
    private readonly root: PGlite,
    private readonly queryLog: string[] = [],
  ) {}

  clearQueryLog(): void {
    this.queryLog.length = 0;
  }

  get recordedQueries(): readonly string[] {
    return this.queryLog;
  }

  async all<T extends Row>(query: string, params: unknown[] = []): Promise<T[]> {
    this.queryLog.push(query);
    return (await this.client.query<T>(numbered(query), params)).rows;
  }

  async get<T extends Row>(query: string, params: unknown[] = []): Promise<T | undefined> {
    return (await this.all<T>(query, params))[0];
  }

  async run(query: string, params: unknown[] = []): Promise<SqlRunResult> {
    this.queryLog.push(query);
    const result = await this.client.query(numbered(query), params);
    return { changes: Number(result.affectedRows ?? 0) };
  }

  async transaction<T>(work: (tx: PartnerSql) => Promise<T>): Promise<T> {
    if (this.client !== this.root) throw new Error("Nested test transactions are unsupported.");
    return this.root.transaction((tx) => work(new PGliteRoomsSql(tx, this.root, this.queryLog)));
  }
}

function actor(userId: string, displayName: string, admin = false): PartnerActor {
  return {
    sessionId: `ses_${userId}`,
    user: {
      id: userId,
      displayName,
      username: null,
      memberTitle: null,
      language: "en",
      active: true,
    },
    memberships: [],
    modules: { worship: false, rooms: admin },
    isAppAdmin: admin,
    ageGroupIds: [],
    managedGroupIds: [],
    managedUnitIds: [],
    capabilities: {} as PartnerActor["capabilities"],
  };
}

describe.sequential("Study Rooms access requests", () => {
  let database: PGlite;
  let sql: PGliteRoomsSql;
  const admin = actor("usr_rooms_access_admin", "Pastor Rooms Admin", true);
  const requester = actor("usr_rooms_access_requester", "Brother Requester");
  const unverifiedRequester = actor("usr_rooms_access_unverified", "Sister Pending");

  beforeAll(async () => {
    database = new PGlite();
    await database.exec(`
      CREATE TABLE partner_schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL);
      CREATE TABLE partner_profiles (
        id TEXT PRIMARY KEY, display_name TEXT NOT NULL, member_title TEXT,
        email_verified_at TIMESTAMPTZ,
        active INTEGER NOT NULL DEFAULT 1, deleted_at TIMESTAMPTZ,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      );
      CREATE TABLE partner_global_role_appointments (
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES partner_profiles(id),
        role TEXT NOT NULL, started_at TIMESTAMPTZ NOT NULL, ended_at TIMESTAMPTZ
      );
      CREATE TABLE partner_module_grants (
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES partner_profiles(id),
        module TEXT NOT NULL, started_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        ended_at TIMESTAMPTZ, granted_by_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
        grant_reason TEXT, ended_by_user_id TEXT, ending_reason TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE UNIQUE INDEX uniq_access_test_grant ON partner_module_grants(user_id, module) WHERE ended_at IS NULL;
      INSERT INTO partner_profiles(id, display_name, email_verified_at, active, deleted_at, created_at, updated_at)
      VALUES
        ('${admin.user.id}', '${admin.user.displayName}', CURRENT_TIMESTAMP,
         1, NULL, CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT),
        ('${requester.user.id}', '${requester.user.displayName}', CURRENT_TIMESTAMP,
         1, NULL, CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT),
        ('${unverifiedRequester.user.id}', '${unverifiedRequester.user.displayName}', NULL,
         1, NULL, CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT);
      INSERT INTO partner_global_role_appointments(id, user_id, role, started_at)
      VALUES ('gra_rooms_access_admin', '${admin.user.id}', 'app_admin', CURRENT_TIMESTAMP);
    `);
    await database.exec(await readFile(join(process.cwd(), "migrations/partner/026_study_rooms.sql"), "utf8"));
    await database.exec(await readFile(join(process.cwd(), "migrations/partner/039_rooms_access_resource_foundations.sql"), "utf8"));
    await database.exec(await readFile(join(process.cwd(), "migrations/partner/040_rooms_priority_overrides.sql"), "utf8"));
    await database.exec(await readFile(join(process.cwd(), "migrations/partner/041_rooms_day_of_tools.sql"), "utf8"));
    await database.exec(await readFile(join(process.cwd(), "migrations/partner/043_module_catalog.sql"), "utf8"));
    sql = new PGliteRoomsSql(database, database);
    setPartnerDbForTests(sql);
  }, 30_000);

  afterAll(async () => {
    setPartnerDbForTests(null);
    await database.close();
  });

  it("creates one pending request, keeps the queue private, and audits it", async () => {
    const first = await requestRoomAccess(requester, { reason: "I need to book a study room." }, sql);
    const replay = await requestRoomAccess(requester, { reason: "A second tap." }, sql);
    expect(first.changed).toBe(true);
    expect(replay.changed).toBe(false);
    expect(replay.request.id).toBe(first.request.id);

    const queue = await listRoomAccessRequests(admin, sql);
    expect(queue.requests).toHaveLength(1);
    expect(queue.requests[0]).toMatchObject({
      requesterUserId: requester.user.id,
      requesterDisplayName: requester.user.displayName,
      status: "pending",
    });
    expect(queue.requests[0]).not.toHaveProperty("username");
    expect(await sql.get<Row>(
      "SELECT action, resource_type FROM rooms_audit_events WHERE resource_id = ?",
      [first.request.id],
    )).toMatchObject({ action: "access_request_created", resource_type: "access_request" });
  });

  it("prevents self-review and grants Rooms only after an administrator approves", async () => {
    const pending = await requestRoomAccess(requester, {}, sql);
    await expect(reviewRoomAccessRequest(
      requester,
      pending.request.id,
      { decision: "approve", reason: "I approve myself." },
      sql,
    )).rejects.toMatchObject({ code: "forbidden" });

    sql.clearQueryLog();
    const result = await reviewRoomAccessRequest(
      admin,
      pending.request.id,
      { decision: "approve", reason: "Rooms access approved for the congregation." },
      sql,
    );
    const profileLockIndex = sql.recordedQueries.findIndex((query) =>
      /FROM partner_profiles[\s\S]*FOR UPDATE/u.test(query));
    const catalogLockIndex = sql.recordedQueries.findIndex((query) =>
      /FROM partner_module_catalog[\s\S]*FOR UPDATE/u.test(query));
    expect(profileLockIndex).toBeGreaterThanOrEqual(0);
    expect(catalogLockIndex).toBeGreaterThan(profileLockIndex);
    expect(result.request).toMatchObject({ status: "approved", requesterUserId: requester.user.id });
    expect(await sql.get<Row>(
      `SELECT module, granted_by_user_id FROM partner_module_grants
        WHERE user_id = ? AND module = 'rooms' AND ended_at IS NULL`,
      [requester.user.id],
    )).toMatchObject({ module: "rooms", granted_by_user_id: admin.user.id });
    const actions = await sql.all<{ action: string }>(
      "SELECT action FROM rooms_audit_events WHERE resource_id IN (?, ?) ORDER BY created_at, id",
      [pending.request.id, result.grantId],
    );
    expect(actions.map((row) => row.action)).toEqual(expect.arrayContaining([
      "access_request_approved",
      "module_grant_created_from_access_request",
    ]));
  });

  it("keeps an unverified approval pending without a grant or approval audit", async () => {
    const pending = await requestRoomAccess(
      unverifiedRequester,
      { reason: "I need the read-only room schedule." },
      sql,
    );
    await expect(reviewRoomAccessRequest(
      admin,
      pending.request.id,
      { decision: "approve", reason: "Do not grant before verification." },
      sql,
    )).rejects.toMatchObject({
      code: UNVERIFIED_MODULE_GRANT_ERROR.code,
      message: UNVERIFIED_MODULE_GRANT_ERROR.message,
      status: UNVERIFIED_MODULE_GRANT_ERROR.status,
    });
    expect(await sql.get<Row>(
      `SELECT id FROM partner_module_grants
        WHERE user_id = ? AND module = 'rooms' AND ended_at IS NULL`,
      [unverifiedRequester.user.id],
    )).toBeUndefined();
    expect(await sql.get<Row>(
      "SELECT status FROM rooms_access_requests WHERE id = ?",
      [pending.request.id],
    )).toMatchObject({ status: "pending" });
    expect(await sql.all<Row>(
      "SELECT action FROM rooms_audit_events WHERE resource_id = ? ORDER BY created_at, id",
      [pending.request.id],
    )).toEqual([{ action: "access_request_created" }]);
  });

  it("keeps approval pending when the Rooms catalog is not active and registry-matched", async () => {
    const cases = [
      { label: "archived", update: "UPDATE partner_module_catalog SET status = 'archived', archived_at = CURRENT_TIMESTAMP, pre_archive_status = 'active' WHERE module_key = 'rooms'" },
      { label: "coming-soon", update: "UPDATE partner_module_catalog SET status = 'coming_soon', archived_at = NULL, pre_archive_status = NULL WHERE module_key = 'rooms'" },
      { label: "public", update: "UPDATE partner_module_catalog SET status = 'active', archived_at = NULL, pre_archive_status = NULL, access_policy = 'public' WHERE module_key = 'rooms'" },
      { label: "route-mismatch", update: "UPDATE partner_module_catalog SET status = 'active', archived_at = NULL, pre_archive_status = NULL, access_policy = 'private', route = '/not-rooms' WHERE module_key = 'rooms'" },
      { label: "missing", update: "TRUNCATE partner_module_catalog" },
    ];

    try {
      for (const [index, testCase] of cases.entries()) {
        const requesterId = `usr_rooms_catalog_${index}`;
        const requesterActor = actor(requesterId, `Catalog Requester ${index}`);
        await sql.run(
          `INSERT INTO partner_profiles
            (id, display_name, email_verified_at, active, deleted_at, created_at, updated_at)
           VALUES (?, ?, CURRENT_TIMESTAMP, 1, NULL, CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT)`,
          [requesterId, requesterActor.user.displayName],
        );
        await sql.run(cases[index].update);
        const pending = await requestRoomAccess(requesterActor, { reason: `Catalog ${testCase.label}` }, sql);
        await expect(reviewRoomAccessRequest(
          admin,
          pending.request.id,
          { decision: "approve", reason: `Reject ${testCase.label} catalog state.` },
          sql,
        )).rejects.toMatchObject({ code: "module_not_active", status: 409 });
        expect(await sql.get<Row>(
          "SELECT status FROM rooms_access_requests WHERE id = ?",
          [pending.request.id],
        )).toMatchObject({ status: "pending" });
        expect(await sql.get<Row>(
          `SELECT id FROM partner_module_grants
            WHERE user_id = ? AND module = 'rooms' AND ended_at IS NULL`,
          [requesterId],
        )).toBeUndefined();
        expect(await sql.all<Row>(
          "SELECT action FROM rooms_audit_events WHERE resource_id = ? ORDER BY created_at, id",
          [pending.request.id],
        )).toEqual([{ action: "access_request_created" }]);
      }
    } finally {
      await sql.run(
        `INSERT INTO partner_module_catalog
          (module_key, display_name, description, route, icon_key, status, access_policy, sort_order)
         VALUES ('rooms', 'Study Rooms', 'View and manage the Study Rooms schedule.', '/rooms', 'rooms', 'active', 'private', 30)
         ON CONFLICT (module_key) DO UPDATE SET
           display_name = EXCLUDED.display_name,
           description = EXCLUDED.description,
           route = EXCLUDED.route,
           icon_key = EXCLUDED.icon_key,
           status = EXCLUDED.status,
           access_policy = EXCLUDED.access_policy,
           sort_order = EXCLUDED.sort_order,
           archived_at = NULL,
           pre_archive_status = NULL`,
      );
    }
  });
});
