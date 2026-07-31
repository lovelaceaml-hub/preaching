import { describe, expect, it } from "vitest";

import type { PartnerSql, SqlRunResult } from "@/lib/partner/db";

import { listWorshipAccommodations } from "./db";
import { WorshipDataError } from "./types";

const ATTACKER = "usr_11111111111111111111111111111111";
const VICTIM = "usr_22222222222222222222222222222222";
const VICTIM_ROSTER_ENTRY = "wrst_33333333333333333333333333333333";
const ATTACKER_ROSTER_ENTRY = "wrst_44444444444444444444444444444444";
const DEPARTMENT = "wdep_55555555555555555555555555555555";

/**
 * Answers only the authorization lookups. Any accommodation row query is a
 * test failure by itself: reaching it means the caller passed the access
 * checks, and the point of these cases is that they must not.
 */
class AccommodationFakeDb implements PartnerSql {
  readonly dialect = "postgres" as const;
  readonly accommodationQueries: Array<{ query: string; params: unknown[] }> = [];

  constructor(
    private readonly rosterOwnerUserId: string | null = VICTIM,
    private readonly rosterEntryExists = true,
  ) {}

  async all<T extends Record<string, unknown>>(
    query: string,
    params: unknown[] = [],
  ): Promise<T[]> {
    if (query.includes("worship_department_memberships")) return [];
    if (query.includes("FROM worship_accommodations")) {
      this.accommodationQueries.push({ query, params });
      return [] as T[];
    }
    throw new Error(`Unexpected all query: ${query}`);
  }

  async get<T extends Record<string, unknown>>(
    query: string,
  ): Promise<T | undefined> {
    if (query.includes("partner_schema_migrations")) {
      return { version: 1025 } as unknown as T;
    }
    if (query.includes("FROM partner_profiles profile")) {
      return {
        id: ATTACKER,
        active: true,
        is_app_admin: false,
        has_active_passkey: true,
      } as unknown as T;
    }
    if (query.includes("FROM worship_roster_entries")) {
      if (!this.rosterEntryExists) return undefined;
      return {
        user_id: this.rosterOwnerUserId,
        department_id: DEPARTMENT,
      } as unknown as T;
    }
    throw new Error(`Unexpected get query: ${query}`);
  }

  async run(): Promise<SqlRunResult> {
    return { changes: 0 };
  }

  async transaction<T>(work: (tx: PartnerSql) => Promise<T>): Promise<T> {
    return work(this);
  }
}

describe("listWorshipAccommodations access boundaries", () => {
  it("refuses an own subject paired with another member's roster entry", async () => {
    const db = new AccommodationFakeDb(VICTIM);
    await expect(
      listWorshipAccommodations(
        {
          actorUserId: ATTACKER,
          subjectUserId: ATTACKER,
          rosterEntryId: VICTIM_ROSTER_ENTRY,
          departmentId: null,
        },
        db,
      ),
    ).rejects.toMatchObject({ code: "invalid_accommodation_scope" });
    // The row predicate matches subject OR roster entry, so the query itself
    // would have returned the victim's records. It must never run.
    expect(db.accommodationQueries).toHaveLength(0);
  });

  it("refuses an unclaimed roster entry paired with an own subject", async () => {
    const db = new AccommodationFakeDb(null);
    await expect(
      listWorshipAccommodations(
        {
          actorUserId: ATTACKER,
          subjectUserId: ATTACKER,
          rosterEntryId: VICTIM_ROSTER_ENTRY,
          departmentId: null,
        },
        db,
      ),
    ).rejects.toMatchObject({ code: "invalid_accommodation_scope" });
    expect(db.accommodationQueries).toHaveLength(0);
  });

  it("refuses a roster entry that does not exist", async () => {
    const db = new AccommodationFakeDb(VICTIM, false);
    await expect(
      listWorshipAccommodations(
        {
          actorUserId: ATTACKER,
          subjectUserId: ATTACKER,
          rosterEntryId: VICTIM_ROSTER_ENTRY,
          departmentId: null,
        },
        db,
      ),
    ).rejects.toBeInstanceOf(WorshipDataError);
    expect(db.accommodationQueries).toHaveLength(0);
  });

  it("refuses another member's records without department authority", async () => {
    const db = new AccommodationFakeDb(VICTIM);
    await expect(
      listWorshipAccommodations(
        {
          actorUserId: ATTACKER,
          subjectUserId: VICTIM,
          rosterEntryId: null,
          departmentId: null,
        },
        db,
      ),
    ).rejects.toMatchObject({ status: 403 });
    expect(db.accommodationQueries).toHaveLength(0);
  });

  it("still lets a member read their own records", async () => {
    const db = new AccommodationFakeDb(ATTACKER);
    const result = await listWorshipAccommodations(
      {
        actorUserId: ATTACKER,
        subjectUserId: ATTACKER,
        rosterEntryId: ATTACKER_ROSTER_ENTRY,
        departmentId: null,
      },
      db,
    );
    expect(result.accommodations).toEqual([]);
    expect(db.accommodationQueries).toHaveLength(1);
  });

  it("still lets a member read their own global records with no roster entry", async () => {
    const db = new AccommodationFakeDb(VICTIM);
    const result = await listWorshipAccommodations(
      {
        actorUserId: ATTACKER,
        subjectUserId: ATTACKER,
        rosterEntryId: null,
        departmentId: null,
      },
      db,
    );
    expect(result.accommodations).toEqual([]);
    expect(db.accommodationQueries).toHaveLength(1);
  });
});
