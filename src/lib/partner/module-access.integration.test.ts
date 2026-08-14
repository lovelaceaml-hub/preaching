import { PGlite, type Transaction } from "@electric-sql/pglite";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setPartnerDbForTests, type PartnerSql, type SqlRunResult } from "./db";
import {
  actorDto,
  actorFromSessionToken,
  createSession,
  listModuleGrants,
  resetAuthorizationTableCacheForTests,
  setModuleGrant,
} from "./service";
import { openSignup } from "./email-auth";

type QueryClient = Pick<PGlite, "query"> | Transaction;
type Row = Record<string, unknown>;

function numbered(query: string): string {
  let index = 0;
  return query.replace(/\?/g, () => `$${++index}`);
}

class PGlitePartnerSql implements PartnerSql {
  readonly dialect = "postgres" as const;

  constructor(
    private readonly client: QueryClient,
    private readonly root: PGlite,
  ) {}

  async all<T extends Row>(query: string, params: unknown[] = []): Promise<T[]> {
    return (await this.client.query<T>(numbered(query), params)).rows;
  }

  async get<T extends Row>(query: string, params: unknown[] = []): Promise<T | undefined> {
    return (await this.all<T>(query, params))[0];
  }

  async run(query: string, params: unknown[] = []): Promise<SqlRunResult> {
    const result = await this.client.query(numbered(query), params);
    return { changes: Number(result.affectedRows ?? 0) };
  }

  async transaction<T>(work: (tx: PartnerSql) => Promise<T>): Promise<T> {
    if (this.client !== this.root) throw new Error("Nested test transactions are unsupported.");
    return this.root.transaction((tx) => work(new PGlitePartnerSql(tx, this.root)));
  }
}

const ids = {
  admin: "usr_module_access_admin",
  worshipMember: "usr_module_access_worship_member",
  department: "wdep_module_access",
  roster: "wrost_module_access",
  membership: "wmem_module_access",
  adminRole: "gra_module_access_admin",
  grant: "grt_module_access_rooms",
  foreignGrant: "grt_module_access_foreign",
  futureGrant: "grt_module_access_future",
};

describe.sequential("module access integration", () => {
  let database: PGlite;
  let sql: PGlitePartnerSql;

  beforeAll(async () => {
    database = new PGlite();
    await database.exec(`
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
        address TEXT NOT NULL DEFAULT '',
        active BOOLEAN NOT NULL DEFAULT TRUE,
        traffic INTEGER NOT NULL DEFAULT 2
      );
      INSERT INTO clusters(id, region, name) VALUES (1, 'West', 'Module access test');
      INSERT INTO locations(id, cluster_id, name, address)
      VALUES (1, 1, 'Module access test place', '100 Test Street');
    `);
    const directory = path.join(process.cwd(), "migrations", "partner");
    const files = (await readdir(directory))
      .filter((file) => /^\d{3}_[a-z0-9_]+\.sql$/.test(file))
      .sort();
    for (const file of files) {
      await database.exec(await readFile(path.join(directory, file), "utf8"));
    }
    await database.exec(`
      INSERT INTO partner_profiles(id, display_name, created_at, updated_at)
      VALUES
        ('${ids.admin}', 'Module Access Administrator', CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT),
        ('${ids.worshipMember}', 'Worship Department Member', CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT);

      INSERT INTO partner_global_role_appointments
        (id, user_id, role, started_at, appointed_by_user_id, appointment_reason)
      VALUES
        ('${ids.adminRole}', '${ids.admin}', 'app_admin', CURRENT_TIMESTAMP,
         '${ids.admin}', 'Module access integration administrator');

      INSERT INTO worship_departments
        (id, name, slug, created_by_user_id)
      VALUES ('${ids.department}', 'Module Access Worship', 'module-access-worship', '${ids.admin}');
      INSERT INTO worship_roster_entries
        (id, department_id, user_id, display_name, created_by_user_id)
      VALUES ('${ids.roster}', '${ids.department}', '${ids.worshipMember}',
              'Worship Department Member', '${ids.admin}');
      INSERT INTO worship_department_memberships
        (id, department_id, user_id, roster_entry_id, membership_role, invited_by_user_id)
      VALUES ('${ids.membership}', '${ids.department}', '${ids.worshipMember}',
              '${ids.roster}', 'member', '${ids.admin}');
    `);
    sql = new PGlitePartnerSql(database, database);
    setPartnerDbForTests(sql);
  }, 30_000);

  afterAll(async () => {
    setPartnerDbForTests(null);
    await database.close();
  });

  it("derives access from administrators, Worship membership, fresh signup, and grants", async () => {
    const adminSession = await createSession(sql, ids.admin);
    const admin = await actorFromSessionToken(adminSession.token);
    expect(admin?.modules).toEqual({ worship: true, rooms: true });
    expect((await actorDto(admin!)).scopes.modules).toEqual({ worship: true, rooms: true });

    const worshipMemberSession = await createSession(sql, ids.worshipMember);
    const worshipMember = await actorFromSessionToken(worshipMemberSession.token);
    expect(worshipMember?.modules).toEqual({ worship: true, rooms: false });

    const fresh = await openSignup({
      email: "module-access-fresh@example.test",
      username: "module-access-fresh",
      password: "a fresh account password",
      confirmPassword: "a fresh account password",
    });
    expect((await actorFromSessionToken(fresh.session.token))?.modules).toEqual({
      worship: false,
      rooms: false,
    });

    await sql.run(
      `INSERT INTO partner_module_grants
        (id, user_id, module, granted_by_user_id, grant_reason)
       VALUES (?, ?, 'rooms', ?, 'Rooms access integration grant')`,
      [ids.grant, fresh.userId, ids.admin],
    );
    expect((await actorFromSessionToken(fresh.session.token))?.modules).toEqual({
      worship: false,
      rooms: true,
    });
    expect((await actorFromSessionToken(worshipMemberSession.token))?.modules).toEqual({
      worship: true,
      rooms: false,
    });

    await sql.run(
      `UPDATE partner_module_grants
          SET ended_at = CURRENT_TIMESTAMP,
              ended_by_user_id = ?,
              ending_reason = 'Ended for integration coverage'
        WHERE id = ?`,
      [ids.admin, ids.grant],
    );
    expect((await actorFromSessionToken(fresh.session.token))?.modules).toEqual({
      worship: false,
      rooms: false,
    });

    await sql.run(
      `INSERT INTO partner_module_grants
        (id, user_id, module, started_at, granted_by_user_id, grant_reason)
       VALUES (?, ?, 'worship', CURRENT_TIMESTAMP + INTERVAL '1 hour', ?, 'Future grant integration test')`,
      [ids.futureGrant, fresh.userId, ids.admin],
    );
    await expect(actorFromSessionToken(fresh.session.token)).resolves.toMatchObject({
      modules: { worship: false, rooms: false },
    });

    await sql.run(
      `INSERT INTO partner_module_grants
        (id, user_id, module, granted_by_user_id, grant_reason)
       VALUES (?, ?, 'rooms', ?, 'Different-user grant integration test')`,
      [ids.foreignGrant, fresh.userId, ids.admin],
    );
    await expect(actorFromSessionToken(worshipMemberSession.token)).resolves.toMatchObject({
      modules: { worship: true, rooms: false },
    });
  }, 30_000);

  it("lists active accounts, changes direct grants, and audits both edges", async () => {
    const fresh = await openSignup({
      email: "module-grants-admin-panel@example.test",
      username: "module-grants-admin-panel",
      password: "module grants admin panel password",
      confirmPassword: "module grants admin panel password",
    });
    const adminSession = await createSession(sql, ids.admin);
    const admin = await actorFromSessionToken(adminSession.token);
    if (!admin) throw new Error("Module grants administrator session was not created.");

    await expect(listModuleGrants(admin)).resolves.toMatchObject({
      viewerUserId: ids.admin,
      members: expect.arrayContaining([
        expect.objectContaining({
          id: fresh.userId,
          displayName: expect.any(String),
          role: null,
          placementLabel: "No roster placement",
          isAppAdmin: false,
          grants: { worship: null, rooms: null },
        }),
      ]),
    });

    const granted = await setModuleGrant(admin, {
      userId: fresh.userId,
      module: "rooms",
      enabled: true,
      reason: "Added for the Study Rooms panel test",
    });
    expect(granted).toMatchObject({
      userId: fresh.userId,
      module: "rooms",
      enabled: true,
      changed: true,
      grant: { grantReason: "Added for the Study Rooms panel test" },
    });
    const activeGrant = await sql.get<Row>(
      "SELECT id, granted_by_user_id, ended_at FROM partner_module_grants WHERE user_id = ? AND module = 'rooms' AND ended_at IS NULL",
      [fresh.userId],
    );
    expect(activeGrant).toMatchObject({ granted_by_user_id: ids.admin, ended_at: null });
    expect(await sql.get<Row>(
      "SELECT action, resource_type, resource_id, after_json FROM partner_audit_events WHERE resource_id = ?",
      [activeGrant?.id],
    )).toMatchObject({ action: "module_grant.grant", resource_type: "module_grant", resource_id: activeGrant?.id });

    const ended = await setModuleGrant(admin, {
      userId: fresh.userId,
      module: "rooms",
      enabled: false,
      reason: "Removed after the Study Rooms panel test",
    });
    expect(ended).toMatchObject({ userId: fresh.userId, module: "rooms", enabled: false, changed: true, grant: null });
    expect(await sql.all<Row>(
      "SELECT action, resource_id FROM partner_audit_events WHERE resource_id = ? ORDER BY created_at",
      [activeGrant?.id],
    )).toEqual([
      expect.objectContaining({ action: "module_grant.grant", resource_id: activeGrant?.id }),
      expect.objectContaining({ action: "module_grant.end", resource_id: activeGrant?.id }),
    ]);
  }, 30_000);

  it("fails closed when the grants table has not been migrated", async () => {
    const fresh = await openSignup({
      email: "module-access-unmigrated@example.test",
      username: "module-access-unmigrated",
      password: "another fresh account password",
      confirmPassword: "another fresh account password",
    });
    await database.exec("DROP TABLE partner_module_grants");
    // The existence probe caches a positive result for the life of the
    // process. A real unmigrated deployment starts without that table, so
    // clear the cache to model it — dropping a live table is a test-only move.
    resetAuthorizationTableCacheForTests();

    await expect(actorFromSessionToken(fresh.session.token)).resolves.toMatchObject({
      modules: { worship: false, rooms: false },
    });
  }, 30_000);
});
