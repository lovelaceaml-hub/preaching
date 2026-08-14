import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { setPartnerDbForTests, type PartnerSql, type SqlRunResult } from "./db";
import {
  activeActorForUser,
  actorFromSessionToken,
  resetAuthorizationTableCacheForTests,
} from "./service";

/**
 * Two guarantees the actor build depends on, both invisible in behaviour and
 * both easy to lose in a refactor: one authorization read per sign-in check,
 * and an identical actor whether or not the caller handed those reads down.
 */

type Row = Record<string, unknown>;

const USER_ID = "usr_11111111111111111111111111111111";
const SESSION_ID = "ses_22222222222222222222222222222222";

const profileColumns: Row = {
  id: USER_ID,
  display_name: "Test Member",
  username: "testmember",
  member_title: "brother",
  language: "en",
  active: 1,
  auth_generation: 1,
};

class RecordingPartnerSql implements PartnerSql {
  readonly dialect = "postgres" as const;
  readonly queries: string[] = [];

  constructor(
    private readonly options: {
      worshipTable?: boolean;
      moduleGrantsTable?: boolean;
    } = {},
  ) {}

  private get worshipTable(): boolean {
    return this.options.worshipTable ?? true;
  }

  private get moduleGrantsTable(): boolean {
    return this.options.moduleGrantsTable ?? true;
  }

  async all<T extends Row>(query: string): Promise<T[]> {
    this.queries.push(query);
    if (query.includes("FROM partner_roster_placements")) return [] as T[];
    if (query.includes("FROM partner_scoped_role_appointments")) return [] as T[];
    if (query.includes("FROM partner_global_role_appointments")) {
      return [{
        id: "gra_33333333333333333333333333333333",
        user_id: USER_ID,
        role: "app_admin",
        supervising_overseer_appointment_id: null,
        started_at: "2026-01-01T00:00:00.000Z",
        ended_at: null,
        supervision_active: true,
      }] as unknown as T[];
    }
    if (query.includes("FROM worship_department_memberships")) {
      return [{ membership_role: "coordinator" }] as unknown as T[];
    }
    if (query.includes("FROM partner_memberships")) return [] as T[];
    if (query.includes("FROM partner_module_grants")) return [] as T[];
    throw new Error(`Unexpected all query: ${query}`);
  }

  async get<T extends Row>(query: string): Promise<T | undefined> {
    this.queries.push(query);
    if (query.includes("to_regclass('public.worship_department_memberships')")) {
      return (this.worshipTable
        ? { relation_name: "worship_department_memberships" }
        : { relation_name: null }) as unknown as T;
    }
    if (query.includes("to_regclass('public.partner_module_grants')")) {
      return (this.moduleGrantsTable
        ? { relation_name: "partner_module_grants" }
        : { relation_name: null }) as unknown as T;
    }
    if (query.includes("FROM partner_sessions s")) {
      return {
        ...profileColumns,
        session_id: SESSION_ID,
        expires_at: "2099-01-01T00:00:00.000Z",
        absolute_expires_at: "2099-01-01T00:00:00.000Z",
        renewed_at: "2026-08-14T00:00:00.000Z",
        last_seen_at: new Date().toISOString(),
        session_created_at: new Date().toISOString(),
      } as unknown as T;
    }
    if (query.includes("FROM partner_profiles WHERE id = ?")) {
      return { ...profileColumns } as unknown as T;
    }
    throw new Error(`Unexpected get query: ${query}`);
  }

  async run(query: string): Promise<SqlRunResult> {
    this.queries.push(query);
    return { changes: 1 };
  }

  async transaction<T>(work: (tx: PartnerSql) => Promise<T>): Promise<T> {
    return work(this);
  }

  count(fragment: string): number {
    return this.queries.filter((query) => query.includes(fragment)).length;
  }
}

const WORSHIP_PROBE = "to_regclass('public.worship_department_memberships')";
const GRANTS_PROBE = "to_regclass('public.partner_module_grants')";

function authorizationReadCounts(db: RecordingPartnerSql) {
  return {
    rosterPlacements: db.count("FROM partner_roster_placements"),
    scopedRoles: db.count("FROM partner_scoped_role_appointments"),
    globalRoles: db.count("FROM partner_global_role_appointments appointment"),
    worshipRoles: db.count("FROM worship_department_memberships"),
  };
}

function authorizationShape(actor: NonNullable<Awaited<ReturnType<typeof activeActorForUser>>>) {
  return {
    user: actor.user,
    memberships: actor.memberships,
    modules: actor.modules,
    isAppAdmin: actor.isAppAdmin,
    ageGroupIds: actor.ageGroupIds,
    managedGroupIds: actor.managedGroupIds,
    managedUnitIds: actor.managedUnitIds,
    capabilities: actor.capabilities,
  };
}

describe("actor authorization reads", () => {
  beforeEach(() => {
    resetAuthorizationTableCacheForTests();
  });

  afterEach(() => {
    setPartnerDbForTests(null);
    resetAuthorizationTableCacheForTests();
  });

  it("reads each authorization table once per session check", async () => {
    const db = new RecordingPartnerSql();
    setPartnerDbForTests(db);

    const actor = await actorFromSessionToken("token-value");

    expect(actor?.sessionId).toBe(SESSION_ID);
    // The session-lifetime decision and the actor build need the same reads;
    // the second consumer is handed the first one's result.
    expect(authorizationReadCounts(db)).toEqual({
      rosterPlacements: 1,
      scopedRoles: 1,
      globalRoles: 1,
      worshipRoles: 1,
    });
  });

  it("still reads authorization itself when nothing is handed down", async () => {
    const db = new RecordingPartnerSql();
    setPartnerDbForTests(db);

    const actor = await activeActorForUser(db, USER_ID);

    expect(actor?.sessionId).toBe("");
    expect(authorizationReadCounts(db)).toEqual({
      rosterPlacements: 1,
      scopedRoles: 1,
      globalRoles: 1,
      worshipRoles: 1,
    });
  });

  it("builds the same actor with and without the handed-down reads", async () => {
    const sessionDb = new RecordingPartnerSql();
    setPartnerDbForTests(sessionDb);
    const fromSession = await actorFromSessionToken("token-value");

    resetAuthorizationTableCacheForTests();
    const directDb = new RecordingPartnerSql();
    setPartnerDbForTests(directDb);
    const fromUser = await activeActorForUser(directDb, USER_ID);

    expect(fromSession).not.toBeNull();
    expect(fromUser).not.toBeNull();
    expect(authorizationShape(fromSession!)).toEqual(authorizationShape(fromUser!));
    expect(fromSession!.isAppAdmin).toBe(true);
    expect(fromSession!.modules).toEqual({ worship: true, rooms: true });
  });
});

describe("optional-table probe caching", () => {
  beforeEach(() => {
    resetAuthorizationTableCacheForTests();
  });

  afterEach(() => {
    setPartnerDbForTests(null);
    resetAuthorizationTableCacheForTests();
  });

  it("probes each optional table once, then keeps reading its rows", async () => {
    const db = new RecordingPartnerSql();
    setPartnerDbForTests(db);

    await actorFromSessionToken("token-value");
    await actorFromSessionToken("token-value");

    expect(db.count(WORSHIP_PROBE)).toBe(1);
    expect(db.count(GRANTS_PROBE)).toBe(1);
    // Only the existence check is cached — the rows are re-read every call.
    expect(db.count("FROM worship_department_memberships")).toBe(2);
    expect(db.count("FROM partner_module_grants")).toBe(2);
  });

  it("does not cache a missing table, so a later migration is picked up", async () => {
    const missing = new RecordingPartnerSql({
      worshipTable: false,
      moduleGrantsTable: false,
    });
    setPartnerDbForTests(missing);

    await actorFromSessionToken("token-value");
    await actorFromSessionToken("token-value");

    expect(missing.count(WORSHIP_PROBE)).toBe(2);
    expect(missing.count(GRANTS_PROBE)).toBe(2);
    expect(missing.count("FROM worship_department_memberships")).toBe(0);
    expect(missing.count("FROM partner_module_grants")).toBe(0);

    const applied = new RecordingPartnerSql();
    setPartnerDbForTests(applied);
    const actor = await actorFromSessionToken("token-value");

    expect(applied.count(WORSHIP_PROBE)).toBe(1);
    expect(actor?.modules.worship).toBe(true);
  });

  it("restores probing after the test reset helper runs", async () => {
    const db = new RecordingPartnerSql();
    setPartnerDbForTests(db);

    await actorFromSessionToken("token-value");
    resetAuthorizationTableCacheForTests();
    await actorFromSessionToken("token-value");

    expect(db.count(WORSHIP_PROBE)).toBe(2);
    expect(db.count(GRANTS_PROBE)).toBe(2);
  });
});
