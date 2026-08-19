import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { PartnerSql, SqlRunResult } from "@/lib/partner/db";

import { upcomingRoomDates } from "./policy";
import {
  getPublicRoomTvSnapshot,
  resetRoomsSchemaCacheForTests,
} from "./service";

type Row = Record<string, unknown>;

class SchemaProbeDb implements PartnerSql {
  readonly dialect = "postgres" as const;
  readonly queries: string[] = [];

  constructor(private migrationApplied: boolean) {}

  apply(): void {
    this.migrationApplied = true;
  }

  async all<T extends Row>(query: string): Promise<T[]> {
    this.queries.push(query);
    if (query.includes("FROM rooms_reservation_allocations")
      || query.includes("FROM rooms_resource_holds")) return [] as T[];
    throw new Error(`Unexpected all query: ${query}`);
  }

  async get<T extends Row>(query: string): Promise<T | undefined> {
    this.queries.push(query);
    if (query.includes("FROM partner_schema_migrations")) {
      return this.migrationApplied
        ? ({ version: 1043 } as unknown as T)
        : undefined;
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

const bookingDate = upcomingRoomDates()[0];

describe("Study Rooms schema probe caching", () => {
  beforeEach(() => {
    resetRoomsSchemaCacheForTests();
  });

  afterEach(() => {
    resetRoomsSchemaCacheForTests();
  });

  it("probes the migration once and then serves reads without it", async () => {
    const db = new SchemaProbeDb(true);

    await getPublicRoomTvSnapshot(bookingDate, db);
    await getPublicRoomTvSnapshot(bookingDate, db);
    await getPublicRoomTvSnapshot(bookingDate, db);

    expect(db.probes).toBe(1);
  });

  it("never caches a missing migration, so the module recovers by itself", async () => {
    const db = new SchemaProbeDb(false);

    await expect(getPublicRoomTvSnapshot(bookingDate, db)).rejects.toThrow(
      /migration 1043 is required/,
    );
    await expect(getPublicRoomTvSnapshot(bookingDate, db)).rejects.toThrow(
      /migration 1043 is required/,
    );
    expect(db.probes).toBe(2);

    db.apply();
    const snapshot = await getPublicRoomTvSnapshot(bookingDate, db);
    expect(snapshot.date).toBe(bookingDate);
    expect(db.probes).toBe(3);
  });

  it("probes again after the test reset helper runs", async () => {
    const db = new SchemaProbeDb(true);

    await getPublicRoomTvSnapshot(bookingDate, db);
    resetRoomsSchemaCacheForTests();
    await getPublicRoomTvSnapshot(bookingDate, db);

    expect(db.probes).toBe(2);
  });
});
