import { PGlite, type Transaction } from "@electric-sql/pglite";
import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  DELETE as deleteCatalogModule,
  GET as getCatalogModule,
  PATCH as patchCatalogModule,
} from "../../app/api/partner/admin/modules/[moduleKey]/route";
import {
  GET as getCatalogModules,
  PATCH as patchCatalogModules,
  POST as postCatalogModule,
} from "../../app/api/partner/admin/modules/route";
import { setPartnerDbForTests, type PartnerSql, type SqlRunResult } from "./db";
import {
  archiveModule,
  actorDto,
  actorFromSessionToken,
  createSession,
  listModuleGrants,
  resetAuthorizationTableCacheForTests,
  restoreModule,
  setModuleGrant,
  updateModuleCatalogEntry,
} from "./service";
import { openSignup } from "./account-password";
import { PARTNER_SESSION_COOKIE } from "./http";
import { assertNonProductionTestDatabase } from "./test-database-guard";
import { UNVERIFIED_MODULE_GRANT_ERROR } from "./types";

type QueryClient = Pick<PGlite, "query"> | Transaction;
type Row = Record<string, unknown>;

function routeRequest(
  pathname: string,
  sessionToken: string | undefined,
  method = "GET",
  body?: Row,
): NextRequest {
  const headers = new Headers();
  if (sessionToken) headers.set("cookie", `${PARTNER_SESSION_COOKIE}=${sessionToken}`);
  if (body !== undefined) headers.set("content-type", "application/json");
  return new NextRequest(`https://lvzion.example${pathname}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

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
  let database: PGlite | undefined;
  let sql: PGlitePartnerSql;

  beforeAll(async () => {
    assertNonProductionTestDatabase();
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
    await database?.close();
  });

  async function verifyUser(userId: string): Promise<void> {
    await sql.run(
      `UPDATE partner_profiles
          SET email_lookup_hash = ?, email_ciphertext = ?, email_iv = ?, email_tag = ?,
              email_key_version = 1, email_masked = ?, email_verified_at = CURRENT_TIMESTAMP
        WHERE id = ?`,
      [
        createHash("sha256").update(userId, "utf8").digest(),
        Buffer.from([1]),
        Buffer.alloc(12, 2),
        Buffer.alloc(16, 3),
        `${userId.slice(0, 4)}***@example.test`,
        userId,
      ],
    );
  }

  it("derives access from administrators, Worship membership, fresh signup, and grants", async () => {
    const adminSession = await createSession(sql, ids.admin);
    const admin = await actorFromSessionToken(adminSession.token);
    expect(admin?.modules).toEqual({ worship: true, rooms: true });
    const publicActor = await actorDto(admin!);
    expect(publicActor.scopes.modules).toEqual({ worship: true, rooms: true });
    expect(publicActor.scopes.moduleDecisions?.worship).toEqual({
      key: "worship",
      granted: true,
      canActivate: true,
      status: "active",
    });
    expect(publicActor.scopes.moduleDecisions?.worship).not.toHaveProperty("route");
    expect(publicActor.scopes.moduleDecisions?.worship).not.toHaveProperty("source");
    expect(publicActor.scopes.moduleDecisions?.worship).not.toHaveProperty("suppressedSources");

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

  it("rejects an unverified direct grant before changing grant or audit state", async () => {
    const fresh = await openSignup({
      email: "module-access-unverified@example.test",
      username: "module-access-unverified",
      password: "module access unverified password",
      confirmPassword: "module access unverified password",
    });
    const adminSession = await createSession(sql, ids.admin);
    const admin = await actorFromSessionToken(adminSession.token);
    if (!admin) throw new Error("Module access administrator session was not created.");

    await expect(setModuleGrant(admin, {
      userId: fresh.userId,
      module: "rooms",
      enabled: true,
      reason: "Reject an unverified module grant",
    })).rejects.toMatchObject({
      code: UNVERIFIED_MODULE_GRANT_ERROR.code,
      message: UNVERIFIED_MODULE_GRANT_ERROR.message,
      status: UNVERIFIED_MODULE_GRANT_ERROR.status,
    });
    expect(await sql.get<Row>(
      "SELECT id FROM partner_module_grants WHERE user_id = ? AND module = 'rooms' AND ended_at IS NULL",
      [fresh.userId],
    )).toBeUndefined();
    expect(await sql.get<Row>(
      "SELECT COUNT(*)::INTEGER AS count FROM partner_audit_events WHERE action = 'module_grant.grant' AND after_json::TEXT LIKE ?",
      [`%${fresh.userId}%`],
    )).toMatchObject({ count: 0 });
  }, 30_000);

  it("lists active accounts, changes direct grants, and audits both edges", async () => {
    const fresh = await openSignup({
      email: "module-grants-admin-panel@example.test",
      username: "module-grants-admin-panel",
      password: "module grants admin panel password",
      confirmPassword: "module grants admin panel password",
    });
    await verifyUser(fresh.userId);
    const adminSession = await createSession(sql, ids.admin);
    const admin = await actorFromSessionToken(adminSession.token);
    if (!admin) throw new Error("Module grants administrator session was not created.");

    const initialListing = await listModuleGrants(admin);
    expect(initialListing.viewerUserId).toBe(ids.admin);
    const freshListing = initialListing.members.find((member) => member.id === fresh.userId);
    expect(freshListing).toMatchObject({
      id: fresh.userId,
      displayName: expect.any(String),
      role: null,
      placementLabel: "No roster placement",
      isAppAdmin: false,
    });
    expect(Object.keys(freshListing?.grants ?? {}).sort()).toEqual(["preaching", "rooms", "worship"]);
    expect(Object.keys(freshListing?.denials ?? {}).sort()).toEqual(["preaching", "rooms", "worship"]);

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

  it("keeps Preaching unavailable until a later compile-time release", async () => {
    const fresh = await openSignup({
      email: "module-access-preaching@example.test",
      username: "module-access-preaching",
      password: "module access preaching password",
      confirmPassword: "module access preaching password",
    });
    const adminSession = await createSession(sql, ids.admin);
    const admin = await actorFromSessionToken(adminSession.token);
    if (!admin) throw new Error("Module access administrator session was not created.");

    await expect(setModuleGrant(admin, {
      userId: fresh.userId,
      module: "future_module",
      enabled: true,
      reason: "Reject an unregistered module grant",
    })).rejects.toMatchObject({ code: "module_not_found" });

    await expect(updateModuleCatalogEntry(admin, {
      key: "preaching",
      status: "active",
      route: "/partner",
    })).rejects.toMatchObject({ code: "module_route_unavailable" });
    await expect(setModuleGrant(admin, {
      userId: fresh.userId,
      module: "preaching",
      enabled: true,
      reason: "Preaching remains behind the compile-time release gate",
    })).rejects.toMatchObject({ code: "module_not_active" });
    expect((await actorFromSessionToken(fresh.session.token))?.moduleDecisions?.preaching)
      .toMatchObject({ granted: false, canActivate: false, status: "coming_soon" });
    expect((await actorDto((await actorFromSessionToken(fresh.session.token))!)).scopes.moduleDecisions)
      .not.toHaveProperty("preaching");

    await expect(archiveModule(admin, { key: "preaching" })).resolves.toMatchObject({
      status: "archived",
      preArchiveStatus: "coming_soon",
    });
    await expect(restoreModule(admin, { key: "preaching" })).resolves.toMatchObject({
      status: "coming_soon",
      preArchiveStatus: null,
      canActivate: false,
    });
  }, 30_000);

  it("wires catalog admin routes against the server test database", async () => {
    const adminSession = await createSession(sql, ids.admin);
    const memberSession = await createSession(sql, ids.worshipMember);
    const signedOutResponse = await getCatalogModules(routeRequest(
      "/api/partner/admin/modules",
      undefined,
    ));
    expect(signedOutResponse.status).toBe(401);
    await expect(signedOutResponse.json()).resolves.toMatchObject({
      error: { code: "unauthenticated" },
    });

    const memberRequests = [
      () => getCatalogModules(routeRequest("/api/partner/admin/modules", memberSession.token)),
      () => postCatalogModule(routeRequest("/api/partner/admin/modules", memberSession.token, "POST", {
        moduleKey: "member_forbidden",
        displayName: "Member Forbidden Module",
      })),
      () => patchCatalogModules(routeRequest("/api/partner/admin/modules", memberSession.token, "PATCH", {
        key: "rooms",
        displayName: "Member Forbidden Update",
      })),
      () => patchCatalogModules(routeRequest("/api/partner/admin/modules", memberSession.token, "PATCH", {
        action: "archive",
        key: "rooms",
      })),
      () => patchCatalogModules(routeRequest("/api/partner/admin/modules", memberSession.token, "PATCH", {
        action: "restore",
        key: "rooms",
      })),
      () => getCatalogModule(routeRequest("/api/partner/admin/modules/rooms", memberSession.token)),
      () => patchCatalogModule(routeRequest("/api/partner/admin/modules/rooms", memberSession.token, "PATCH", {
        displayName: "Member Forbidden Dynamic Update",
      })),
      () => deleteCatalogModule(routeRequest("/api/partner/admin/modules/rooms", memberSession.token, "DELETE")),
    ];
    for (const requestAsMember of memberRequests) {
      const response = await requestAsMember();
      expect(response.status).toBe(403);
      await expect(response.json()).resolves.toMatchObject({
        error: { code: "admin_required" },
      });
    }

    const createdResponse = await postCatalogModule(routeRequest(
      "/api/partner/admin/modules",
      adminSession.token,
      "POST",
      {
        moduleKey: "route_test",
        displayName: "Route Test Module",
        description: "A fictional route test module.",
        route: "/route-test",
        iconKey: "generic",
        status: "coming_soon",
        accessPolicy: "private",
        sortOrder: 900,
      },
    ));
    expect(createdResponse.status).toBe(201);
    await expect(createdResponse.json()).resolves.toMatchObject({
      key: "route_test",
      status: "coming_soon",
      canActivate: false,
    });

    const duplicateResponse = await postCatalogModule(routeRequest(
      "/api/partner/admin/modules",
      adminSession.token,
      "POST",
      {
        moduleKey: "route_test",
        displayName: "Duplicate Route Test Module",
        route: "/route-test-duplicate",
        status: "coming_soon",
        accessPolicy: "private",
      },
    ));
    expect(duplicateResponse.status).toBe(409);
    await expect(duplicateResponse.json()).resolves.toMatchObject({
      error: { code: "duplicate_module" },
    });

    const protocolRelativeResponse = await postCatalogModule(routeRequest(
      "/api/partner/admin/modules",
      adminSession.token,
      "POST",
      {
        moduleKey: "unsafe_route",
        displayName: "Unsafe Route Module",
        route: "//example.invalid/module",
        status: "coming_soon",
        accessPolicy: "private",
      },
    ));
    expect(protocolRelativeResponse.status).toBe(400);

    await expect(updateModuleCatalogEntry(
      (await actorFromSessionToken(adminSession.token))!,
      { key: "preaching", status: "active", route: "/wrong-preaching-route" },
    )).rejects.toMatchObject({ code: "module_route_unavailable" });

    const listedResponse = await getCatalogModules(routeRequest(
      "/api/partner/admin/modules",
      adminSession.token,
    ));
    expect(listedResponse.status).toBe(200);
    const listed = await listedResponse.json() as { modules: Row[] };
    expect(listed.modules.find((entry) => entry.key === "route_test")).toMatchObject({
      displayName: "Route Test Module",
      status: "coming_soon",
      canActivate: false,
    });

    const updatedResponse = await patchCatalogModules(routeRequest(
      "/api/partner/admin/modules",
      adminSession.token,
      "PATCH",
      { key: "route_test", displayName: "Updated Route Test Module" },
    ));
    expect(updatedResponse.status).toBe(200);
    await expect(updatedResponse.json()).resolves.toMatchObject({
      key: "route_test",
      displayName: "Updated Route Test Module",
      status: "coming_soon",
    });

    const archivedResponse = await patchCatalogModules(routeRequest(
      "/api/partner/admin/modules",
      adminSession.token,
      "PATCH",
      {
        action: "archive",
        key: "route_test",
        route: "/collateral-mutation",
        accessPolicy: "public",
        sortOrder: 0,
      },
    ));
    expect(archivedResponse.status).toBe(200);
    await expect(archivedResponse.json()).resolves.toMatchObject({
      key: "route_test",
      status: "archived",
      canActivate: false,
      route: "/route-test",
      accessPolicy: "private",
      sortOrder: 900,
    });

    const restoredResponse = await patchCatalogModules(routeRequest(
      "/api/partner/admin/modules",
      adminSession.token,
      "PATCH",
      { action: "restore", key: "route_test" },
    ));
    expect(restoredResponse.status).toBe(200);
    await expect(restoredResponse.json()).resolves.toMatchObject({
      key: "route_test",
      status: "coming_soon",
      preArchiveStatus: null,
      canActivate: false,
    });

    const encodedPath = "/api/partner/admin/modules/route%5Ftest";
    const dynamicSignedOutResponse = await getCatalogModule(routeRequest(encodedPath, undefined));
    expect(dynamicSignedOutResponse.status).toBe(401);

    const dynamicGetResponse = await getCatalogModule(routeRequest(encodedPath, adminSession.token));
    expect(dynamicGetResponse.status).toBe(200);
    await expect(dynamicGetResponse.json()).resolves.toMatchObject({
      key: "route_test",
      displayName: "Updated Route Test Module",
    });

    const malformedResponse = await getCatalogModule(routeRequest(
      "/api/partner/admin/modules/%E0%A4%A",
      adminSession.token,
    ));
    expect(malformedResponse.status).toBe(404);
    await expect(malformedResponse.json()).resolves.toMatchObject({
      error: { code: "module_not_found" },
    });

    const dynamicPatchResponse = await patchCatalogModule(routeRequest(
      encodedPath,
      adminSession.token,
      "PATCH",
      { key: "wrong_path_key", description: "Updated through the encoded path." },
    ));
    expect(dynamicPatchResponse.status).toBe(200);
    await expect(dynamicPatchResponse.json()).resolves.toMatchObject({
      key: "route_test",
      description: "Updated through the encoded path.",
    });

    const dynamicDeleteResponse = await deleteCatalogModule(routeRequest(
      encodedPath,
      adminSession.token,
      "DELETE",
    ));
    expect(dynamicDeleteResponse.status).toBe(200);
    await expect(dynamicDeleteResponse.json()).resolves.toMatchObject({
      key: "route_test",
      status: "archived",
      canActivate: false,
    });

    const secondCreatedResponse = await postCatalogModule(routeRequest(
      "/api/partner/admin/modules",
      adminSession.token,
      "POST",
      {
        moduleKey: "delete_test",
        displayName: "Delete Test Module",
        description: "Another fictional route test module.",
        route: "/delete-test",
        iconKey: "generic",
        status: "coming_soon",
        accessPolicy: "private",
        sortOrder: 901,
      },
    ));
    expect(secondCreatedResponse.status).toBe(201);
    const topDeleteResponse = await deleteCatalogModule(routeRequest(
      "/api/partner/admin/modules/delete_test",
      adminSession.token,
      "DELETE",
    ));
    expect(topDeleteResponse.status).toBe(200);
    await expect(topDeleteResponse.json()).resolves.toMatchObject({
      key: "delete_test",
      status: "archived",
      canActivate: false,
    });

    const finalResponse = await getCatalogModules(routeRequest(
      "/api/partner/admin/modules",
      adminSession.token,
    ));
    const finalCatalog = await finalResponse.json() as { modules: Row[] };
    expect(finalCatalog.modules.find((entry) => entry.key === "preaching")).toMatchObject({
      status: "coming_soon",
      canActivate: false,
    });
  }, 30_000);

  it("records explicit denials, suppresses every source, and restores history", async () => {
    const fresh = await openSignup({
      email: "module-access-denial@example.test",
      username: "module-access-denial",
      password: "module access denial password",
      confirmPassword: "module access denial password",
    });
    await verifyUser(fresh.userId);
    const adminSession = await createSession(sql, ids.admin);
    const admin = await actorFromSessionToken(adminSession.token);
    if (!admin) throw new Error("Module access administrator session was not created.");

    const granted = await setModuleGrant(admin, {
      userId: fresh.userId,
      module: "worship",
      enabled: true,
      reason: "Add Worship access for denial coverage",
    });
    expect(granted.grant).not.toBeNull();
    const denied = await setModuleGrant(admin, {
      userId: fresh.userId,
      module: "worship",
      enabled: false,
      reason: "Remove Worship access for denial coverage",
    });
    expect(denied).toMatchObject({
      enabled: false,
      changed: true,
      grant: null,
      denial: { denialReason: "Remove Worship access for denial coverage" },
      suppressedSources: ["direct_grant"],
    });
    const deniedActor = await actorFromSessionToken(fresh.session.token);
    expect(deniedActor?.modules.worship).toBe(false);
    expect(deniedActor?.moduleDecisions?.worship).toMatchObject({
      source: "explicit_denial",
      granted: false,
    });

    const restored = await setModuleGrant(admin, {
      userId: fresh.userId,
      module: "worship",
      enabled: true,
      reason: "Restore Worship access after denial coverage",
    });
    expect(restored).toMatchObject({ enabled: true, changed: true, denial: null });
    expect((await actorFromSessionToken(fresh.session.token))?.modules.worship).toBe(true);

    await setModuleGrant(admin, {
      userId: fresh.userId,
      module: "rooms",
      enabled: true,
      reason: "Add Rooms access before catalog archive",
    });

    const archived = await archiveModule(admin, { key: "rooms" });
    expect(archived).toMatchObject({ key: "rooms", status: "archived", canActivate: false });
    expect(await actorFromSessionToken(adminSession.token)).toMatchObject({
      modules: { rooms: false },
      moduleDecisions: {
        rooms: {
          granted: false,
          canActivate: false,
          status: "archived",
          source: "module_unavailable",
        },
      },
    });
    const archivedListing = await listModuleGrants(admin);
    expect(archivedListing.members.find((member) => member.id === fresh.userId)).toMatchObject({
      grants: { rooms: { grantReason: "Add Rooms access before catalog archive" } },
      denials: { rooms: null },
    });
    const revokedWhileArchived = await setModuleGrant(admin, {
      userId: fresh.userId,
      module: "rooms",
      enabled: false,
      reason: "Revoke Rooms access while catalog is archived",
    });
    expect(revokedWhileArchived).toMatchObject({
      module: "rooms",
      enabled: false,
      grant: null,
      denial: { denialReason: "Revoke Rooms access while catalog is archived" },
    });
    const restoredCatalog = await restoreModule(admin, { key: "rooms" });
    expect(restoredCatalog).toMatchObject({ key: "rooms", status: "active", canActivate: true });
    expect(await actorFromSessionToken(adminSession.token)).toMatchObject({
      modules: { rooms: true },
      moduleDecisions: {
        rooms: {
          granted: true,
          canActivate: true,
          status: "active",
          source: "administrator",
        },
      },
    });
    expect(await actorFromSessionToken(fresh.session.token)).toMatchObject({
      modules: { rooms: false },
      moduleDecisions: { rooms: { source: "explicit_denial", granted: false } },
    });
    expect(await sql.get<Row>(
      "SELECT COUNT(*)::INTEGER AS count FROM partner_module_catalog WHERE module_key = 'rooms'",
    )).toMatchObject({ count: 1 });

    const deniedAdministrator = await openSignup({
      email: "module-access-denied-admin@example.test",
      username: "module-access-denied-admin",
      password: "denied administrator password",
      confirmPassword: "denied administrator password",
    });
    await verifyUser(deniedAdministrator.userId);
    await sql.run(
      `INSERT INTO partner_global_role_appointments
        (id, user_id, role, started_at, appointed_by_user_id, appointment_reason)
       VALUES ('gra_denied_admin_coverage', ?, 'app_admin', CURRENT_TIMESTAMP, ?,
               'Explicit denial precedence coverage')`,
      [deniedAdministrator.userId, ids.admin],
    );
    const deniedAdministratorSession = await createSession(sql, deniedAdministrator.userId);
    await expect(setModuleGrant(admin, {
      userId: deniedAdministrator.userId,
      module: "rooms",
      enabled: false,
      reason: "Deny administrator Rooms access for precedence coverage",
    })).resolves.toMatchObject({ suppressedSources: ["administrator"] });
    await expect(actorFromSessionToken(deniedAdministratorSession.token)).resolves.toMatchObject({
      modules: { rooms: false },
      moduleDecisions: { rooms: { source: "explicit_denial", granted: false } },
    });
    await setModuleGrant(admin, {
      userId: deniedAdministrator.userId,
      module: "rooms",
      enabled: true,
      reason: "Restore administrator Rooms access after precedence coverage",
    });

    const deniedDepartmentMember = await openSignup({
      email: "module-access-denied-department@example.test",
      username: "denied-dept-member",
      password: "denied department member password",
      confirmPassword: "denied department member password",
    });
    await verifyUser(deniedDepartmentMember.userId);
    await sql.run(
      `INSERT INTO worship_roster_entries
        (id, department_id, user_id, display_name, created_by_user_id)
       VALUES ('wrost_denied_department', ?, ?, 'Denied Department Member', ?)`,
      [ids.department, deniedDepartmentMember.userId, ids.admin],
    );
    await sql.run(
      `INSERT INTO worship_department_memberships
        (id, department_id, user_id, roster_entry_id, membership_role, invited_by_user_id)
       VALUES ('wmem_denied_department', ?, ?, 'wrost_denied_department', 'member', ?)`,
      [ids.department, deniedDepartmentMember.userId, ids.admin],
    );
    await expect(setModuleGrant(admin, {
      userId: deniedDepartmentMember.userId,
      module: "worship",
      enabled: false,
      reason: "Deny department Worship access for precedence coverage",
    })).resolves.toMatchObject({ suppressedSources: ["worship_department_membership"] });
    await expect(actorFromSessionToken(deniedDepartmentMember.session.token)).resolves.toMatchObject({
      modules: { worship: false },
      moduleDecisions: { worship: { source: "explicit_denial", granted: false } },
    });
    await setModuleGrant(admin, {
      userId: deniedDepartmentMember.userId,
      module: "worship",
      enabled: true,
      reason: "Restore department Worship access after precedence coverage",
    });
  }, 30_000);

  it("keeps grant administration available during the catalog migration window", async () => {
    const fresh = await openSignup({
      email: "module-access-catalog-window@example.test",
      username: "module-access-catalog-window",
      password: "catalog migration window password",
      confirmPassword: "catalog migration window password",
    });
    await verifyUser(fresh.userId);
    const adminSession = await createSession(sql, ids.admin);
    const admin = await actorFromSessionToken(adminSession.token);
    if (!admin) throw new Error("Module migration-window administrator session was not created.");

    await database!.exec("DROP TABLE partner_module_denials; DROP TABLE partner_module_catalog");
    resetAuthorizationTableCacheForTests();

    const listing = await listModuleGrants(admin);
    expect(listing.modules.map((entry) => entry.key)).toEqual(["worship", "preaching", "rooms"]);
    expect(listing.members.find((member) => member.id === fresh.userId)).toMatchObject({
      grants: { worship: null, preaching: null, rooms: null },
      denials: { worship: null, preaching: null, rooms: null },
    });
    await expect(setModuleGrant(admin, {
      userId: fresh.userId,
      module: "rooms",
      enabled: true,
      reason: "Grant Rooms during catalog migration window",
    })).resolves.toMatchObject({ enabled: true, changed: true, denial: null });
    await expect(actorFromSessionToken(fresh.session.token)).resolves.toMatchObject({
      modules: { rooms: true },
    });
    await expect(setModuleGrant(admin, {
      userId: fresh.userId,
      module: "rooms",
      enabled: false,
      reason: "End Rooms during catalog migration window",
    })).resolves.toMatchObject({
      enabled: false,
      changed: true,
      denial: null,
      suppressedSources: ["direct_grant"],
    });
  }, 30_000);

  it("fails closed when the grants table has not been migrated", async () => {
    const fresh = await openSignup({
      email: "module-access-unmigrated@example.test",
      username: "module-access-unmigrated",
      password: "another fresh account password",
      confirmPassword: "another fresh account password",
    });
    await database!.exec("DROP TABLE partner_module_grants");
    // The existence probe caches a positive result for the life of the
    // process. A real unmigrated deployment starts without that table, so
    // clear the cache to model it, dropping a live table is a test-only move.
    resetAuthorizationTableCacheForTests();

    await expect(actorFromSessionToken(fresh.session.token)).resolves.toMatchObject({
      modules: { worship: false, rooms: false },
    });
  }, 30_000);
});
