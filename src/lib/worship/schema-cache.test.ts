import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { PartnerSql, SqlRunResult } from "@/lib/partner/db";

import {
  getWorshipAuthorizationSnapshot,
  resetWorshipSchemaCacheForTests,
} from "./db";

type Row = Record<string, unknown>;

const USER_ID = "usr_11111111111111111111111111111111";

class SchemaProbeDb implements PartnerSql {
  readonly dialect = "postgres" as const;
  readonly queries: string[] = [];

  constructor(private migrationApplied: boolean) {}

  apply(): void {
    this.migrationApplied = true;
  }

  async all<T extends Row>(query: string): Promise<T[]> {
    this.queries.push(query);
    if (query.includes("FROM worship_department_memberships")) return [] as T[];
    throw new Error(`Unexpected all query: ${query}`);
  }

  async get<T extends Row>(query: string): Promise<T | undefined> {
    this.queries.push(query);
    if (query.includes("FROM partner_schema_migrations")) {
      return this.migrationApplied
        ? ({ version: 1022 } as unknown as T)
        : undefined;
    }
    if (query.includes("FROM partner_profiles profile")) {
      return { id: USER_ID, active: true, is_app_admin: false } as unknown as T;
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

  get probes(): number {
    return this.queries.filter((query) =>
      query.includes("FROM partner_schema_migrations"),
    ).length;
  }
}

describe("Worship schema probe caching", () => {
  beforeEach(() => {
    resetWorshipSchemaCacheForTests();
  });

  afterEach(() => {
    resetWorshipSchemaCacheForTests();
  });

  it("probes the migration once and then serves reads without it", async () => {
    const db = new SchemaProbeDb(true);

    await getWorshipAuthorizationSnapshot(USER_ID, db);
    await getWorshipAuthorizationSnapshot(USER_ID, db);
    await getWorshipAuthorizationSnapshot(USER_ID, db);

    expect(db.probes).toBe(1);
  });

  it("never caches a missing migration, so the module recovers by itself", async () => {
    const db = new SchemaProbeDb(false);

    await expect(getWorshipAuthorizationSnapshot(USER_ID, db)).rejects.toThrow(
      /migration 1022 is required/,
    );
    await expect(getWorshipAuthorizationSnapshot(USER_ID, db)).rejects.toThrow(
      /migration 1022 is required/,
    );
    expect(db.probes).toBe(2);

    db.apply();
    const snapshot = await getWorshipAuthorizationSnapshot(USER_ID, db);
    expect(snapshot.userId).toBe(USER_ID);
    expect(db.probes).toBe(3);
  });

  it("probes again after the test reset helper runs", async () => {
    const db = new SchemaProbeDb(true);

    await getWorshipAuthorizationSnapshot(USER_ID, db);
    resetWorshipSchemaCacheForTests();
    await getWorshipAuthorizationSnapshot(USER_ID, db);

    expect(db.probes).toBe(2);
  });
});
