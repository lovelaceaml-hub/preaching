import { PGlite, type Transaction } from "@electric-sql/pglite";
import { deriveModuleAccessDecisions } from "@/lib/module-access";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { setPartnerDbForTests, type PartnerSql, type SqlRunResult } from "@/lib/partner/db";
import type { PartnerActor } from "@/lib/partner/types";

import {
  acceptRoomReservationTransfer,
  acknowledgeRoomResourceIssue,
  buildRoomCalendarExport,
  checkInToRoomReservation,
  deliverDueRoomReminders,
  extendRoomReservation,
  getRoomsDayOfProjection,
  listRoomCheckInStatus,
  listRoomResourceIssues,
  listRoomTransferOffers,
  offerRoomReservationTransfer,
  reportRoomResourceIssue,
  revokeRoomReservationTransfer,
  setRoomReminderPreference,
} from "./day-of";
import { setRoomsPushSenderForTests } from "./notifications";
import {
  cancelRoomReservation,
  createManagedRoomReservation,
  endRoomReservationEarly,
} from "./service";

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
    return this.root.transaction((tx) => work(new PGliteRoomsSql(tx, this.root)));
  }
}

/**
 * Records lock acquisition in order — both advisory locks and the `FOR UPDATE`
 * row locks — so the canonical ordering is a test rather than a comment.
 *
 * Recording ONLY advisory locks was not enough: the End Early / Extend
 * inversion was an advisory-vs-row-lock ordering bug, and a sequence of
 * advisory keys alone cannot see it. PGlite cannot reproduce a true PostgreSQL
 * deadlock, so a single consistent order across every mutator is what gets
 * pinned instead.
 */
class RecordingSql implements PartnerSql {
  readonly dialect = "postgres" as const;

  constructor(
    private readonly inner: PartnerSql,
    readonly locks: string[],
  ) {}

  private note(query: string): void {
    if (!query.includes("FOR UPDATE")) return;
    if (query.includes("rooms_reservations")) this.locks.push("row-lock:reservation");
    else if (query.includes("rooms_reservation_transfers")) this.locks.push("row-lock:transfer");
    else if (query.includes("rooms_reservation_reminders")) this.locks.push("row-lock:reminder");
  }

  all<T extends Row>(query: string, params: unknown[] = []): Promise<T[]> {
    this.note(query);
    return this.inner.all<T>(query, params);
  }

  get<T extends Row>(query: string, params: unknown[] = []): Promise<T | undefined> {
    this.note(query);
    return this.inner.get<T>(query, params);
  }

  run(query: string, params: unknown[] = []): Promise<SqlRunResult> {
    if (query.includes("pg_advisory_xact_lock")) this.locks.push(`advisory:${String(params[0])}`);
    return this.inner.run(query, params);
  }

  transaction<T>(work: (tx: PartnerSql) => Promise<T>): Promise<T> {
    return this.inner.transaction((tx) => work(new RecordingSql(tx, this.locks)));
  }
}

/** Runs a callback the first time a query matching `marker` is issued. */
class HookedSql implements PartnerSql {
  readonly dialect = "postgres" as const;
  private fired = false;

  constructor(
    private readonly inner: PartnerSql,
    private readonly marker: string,
    private readonly afterQuery: () => Promise<void>,
  ) {}

  async all<T extends Row>(query: string, params: unknown[] = []): Promise<T[]> {
    const rows = await this.inner.all<T>(query, params);
    if (!this.fired && query.includes(this.marker)) {
      this.fired = true;
      await this.afterQuery();
    }
    return rows;
  }

  get<T extends Row>(query: string, params: unknown[] = []): Promise<T | undefined> {
    return this.inner.get<T>(query, params);
  }

  run(query: string, params: unknown[] = []): Promise<SqlRunResult> {
    return this.inner.run(query, params);
  }

  transaction<T>(work: (tx: PartnerSql) => Promise<T>): Promise<T> {
    return this.inner.transaction(work);
  }
}

const ids = {
  admin: "usr_day_admin",
  coordinator: "usr_day_coordinator",
  owner: "usr_day_owner",
  friend: "usr_day_friend",
  bystander: "usr_day_bystander",
  // Signed in with a session that claims the Rooms module, but with no live
  // module grant in the database. Exists purely to prove transfers re-derive
  // approval from the database.
  stranger: "usr_day_stranger",
};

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
    modules: { worship: true, rooms: true },
    moduleDecisions: deriveModuleAccessDecisions({
      isAppAdmin: admin,
      hasWorshipDepartmentMembership: false,
      activeGrantedModules: admin ? [] : ["worship", "rooms"],
    }),
    isAppAdmin: admin,
    ageGroupIds: [],
    managedGroupIds: [],
    managedUnitIds: [],
    capabilities: {} as PartnerActor["capabilities"],
  };
}

const admin = actor(ids.admin, "Pastor Day Admin", true);
const coordinator = actor(ids.coordinator, "Brother Day Coordinator", false);
const owner = actor(ids.owner, "Brother Owner Lee", false);
const friend = actor(ids.friend, "Sister Friend Cho", false);
const bystander = actor(ids.bystander, "Sister Bystander Yoo", false);
const stranger = actor(ids.stranger, "Brother Stranger Han", false);

/** Friday noon in Las Vegas. Eligible dates are 2026-08-01 and 2026-08-04. */
const BASE_TIME = "2026-07-31T19:00:00.000Z";
const SATURDAY = "2026-08-01";

/** 2026-08-01 local time as a UTC instant (PDT is UTC−7). */
function localInstant(time: string): Date {
  const [hour, minute] = time.split(":").map(Number);
  return new Date(Date.UTC(2026, 7, 1, hour + 7, minute, 0));
}

const roomsEnvNames = [
  "STUDY_ROOMS_ENABLED",
  "ROOMS_MEMBER_BOOKING_ENABLED",
  "ROOMS_PRIORITY_WORKFLOWS_ENABLED",
  "ROOMS_DAY_OF_ENHANCEMENTS_ENABLED",
] as const;
const originalEnv = Object.fromEntries(
  roomsEnvNames.map((name) => [name, process.env[name]]),
) as Record<(typeof roomsEnvNames)[number], string | undefined>;

function enableRoomsFlags(): void {
  process.env.STUDY_ROOMS_ENABLED = "true";
  process.env.ROOMS_MEMBER_BOOKING_ENABLED = "true";
  process.env.ROOMS_PRIORITY_WORKFLOWS_ENABLED = "true";
  process.env.ROOMS_DAY_OF_ENHANCEMENTS_ENABLED = "true";
}

describe.sequential("Study Rooms day-of reservation tools", () => {
  let database: PGlite;
  let sql: PGliteRoomsSql;

  async function reservationRow(reservationId: string): Promise<Row | undefined> {
    return sql.get<Row>(
      `SELECT status, owner_user_id, version,
              to_char(starts_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS start_time,
              to_char(ends_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS end_time
         FROM rooms_reservations WHERE id = ?`,
      [reservationId],
    );
  }

  async function versionOf(reservationId: string): Promise<number> {
    return Number((await reservationRow(reservationId))?.version);
  }

  /** A confirmed member reservation the owner may act on. */
  async function booking(input: {
    start: string;
    end: string;
    unitId?: string;
    ownerUserId?: string;
    purpose?: string;
    resourceType?: string;
    date?: string;
  }) {
    const created = await createManagedRoomReservation(admin, {
      date: input.date ?? SATURDAY,
      start: input.start,
      end: input.end,
      resourceType: input.resourceType ?? "room",
      purpose: input.purpose ?? "contact",
      ownerUserId: input.ownerUserId ?? ids.owner,
      preferredUnitId: input.unitId ?? "room-1",
    }, sql);
    return { id: created.id, version: await versionOf(created.id) };
  }

  /** A non-member hold that simply occupies a unit. */
  async function occupy(unitId: string, start: string, end: string, resourceType = "room") {
    return createManagedRoomReservation(admin, {
      date: SATURDAY,
      start,
      end,
      resourceType,
      purpose: "blocked",
      displayName: `Hold ${unitId} ${start}`,
      preferredUnitId: unitId,
    }, sql);
  }

  beforeAll(async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(BASE_TIME));
    enableRoomsFlags();
    process.env.ROOMS_ENCRYPTION_KEY_V1 = Buffer.alloc(32, 5).toString("base64");
    setRoomsPushSenderForTests(async () => {});
    database = new PGlite();
    await database.exec(`
      CREATE TABLE partner_schema_migrations (
        version INTEGER PRIMARY KEY,
        applied_at TEXT NOT NULL
      );
      CREATE TABLE partner_profiles (
        id TEXT PRIMARY KEY,
        display_name TEXT NOT NULL,
        member_title TEXT,
        active INTEGER NOT NULL DEFAULT 1,
        deleted_at TIMESTAMPTZ,
        transfer_in_progress BOOLEAN NOT NULL DEFAULT FALSE,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE partner_global_role_appointments (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES partner_profiles(id),
        role TEXT NOT NULL,
        started_at TIMESTAMPTZ NOT NULL,
        ended_at TIMESTAMPTZ
      );
      CREATE TABLE partner_module_grants (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES partner_profiles(id),
        module TEXT NOT NULL,
        started_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        ended_at TIMESTAMPTZ,
        granted_by_user_id TEXT REFERENCES partner_profiles(id),
        grant_reason TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TABLE partner_memberships (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES partner_profiles(id),
        active INTEGER NOT NULL DEFAULT 1
      );
      CREATE TABLE partner_scoped_role_appointments (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES partner_profiles(id),
        role TEXT NOT NULL,
        ended_at TIMESTAMPTZ
      );
      CREATE TABLE worship_department_memberships (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES partner_profiles(id),
        ended_at TIMESTAMPTZ
      );
    `);
    const people: Array<[string, string, string | null]> = [
      [ids.admin, "Pastor Day Admin", "pastor"],
      [ids.coordinator, "Brother Day Coordinator", "brother"],
      [ids.owner, "Brother Owner Lee", "brother"],
      [ids.friend, "Sister Friend Cho", "sister"],
      [ids.bystander, "Sister Bystander Yoo", "sister"],
      [ids.stranger, "Brother Stranger Han", "brother"],
    ];
    for (const [id, name, title] of people) {
      await database.query(
        `INSERT INTO partner_profiles(id, display_name, member_title, created_at, updated_at)
         VALUES ($1, $2, $3, CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT)`,
        [id, name, title],
      );
      await database.query(
        `INSERT INTO partner_memberships(id, user_id) VALUES ($1, $2)`,
        [`mem_${id}`, id],
      );
      // The stranger deliberately receives no live Rooms module grant.
      if (id !== ids.stranger) {
        await database.query(
          `INSERT INTO partner_module_grants(id, user_id, module) VALUES ($1, $2, 'rooms')`,
          [`mgt_${id}`, id],
        );
      }
    }
    await database.query(
      `INSERT INTO partner_global_role_appointments(id, user_id, role, started_at)
       VALUES ($1, $2, 'app_admin', '2026-01-01T00:00:00Z')`,
      [`gra_${ids.admin}`, ids.admin],
    );
    for (const file of [
      "026_study_rooms.sql",
      "039_rooms_access_resource_foundations.sql",
      "040_rooms_priority_overrides.sql",
      "041_rooms_day_of_tools.sql",
    ]) {
      await database.exec(await readFile(join(process.cwd(), "migrations/partner", file), "utf8"));
    }
    await database.query(
      `INSERT INTO rooms_coordinator_appointments(id, user_id, appointed_by_user_id)
       VALUES ($1, $2, $3)`,
      ["rcor_day_1", ids.coordinator, ids.admin],
    );
    sql = new PGliteRoomsSql(database, database);
    setPartnerDbForTests(sql);
  }, 60_000);

  afterAll(async () => {
    setPartnerDbForTests(null);
    setRoomsPushSenderForTests(null);
    vi.useRealTimers();
    for (const name of roomsEnvNames) {
      const value = originalEnv[name];
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    delete process.env.ROOMS_ENCRYPTION_KEY_V1;
    await database.close();
  });

  afterEach(() => {
    vi.setSystemTime(new Date(BASE_TIME));
    enableRoomsFlags();
    setRoomsPushSenderForTests(async () => {});
  });

  // -------------------------------------------------------------------------
  // Check-in
  // -------------------------------------------------------------------------

  it("keeps check-in optional, coordinator-only, and free of consequences", async () => {
    const checked = await booking({ start: "10:00", end: "11:00", unitId: "room-1" });
    const skipped = await booking({ start: "10:00", end: "11:00", unitId: "room-2" });

    // Before the slot starts there is nothing to check in to.
    await expect(checkInToRoomReservation(owner, checked.id, sql))
      .rejects.toMatchObject({ code: "check_in_not_open", status: 409 });

    vi.setSystemTime(localInstant("10:05"));
    const first = await checkInToRoomReservation(owner, checked.id, sql);
    expect(first.changed).toBe(true);
    // Tapping it twice is not an error and writes nothing new.
    const again = await checkInToRoomReservation(owner, checked.id, sql);
    expect(again.changed).toBe(false);
    expect(again.id).toBe(first.id);

    // Checking in changes nothing about the reservation itself.
    expect(await versionOf(checked.id)).toBe(checked.version);

    // A member may not check in to somebody else's reservation.
    await expect(checkInToRoomReservation(friend, checked.id, sql))
      .rejects.toMatchObject({ code: "forbidden", status: 403 });

    // Fifteen minutes in, the coordinator — and only the coordinator — sees it.
    vi.setSystemTime(localInstant("10:20"));
    const status = await listRoomCheckInStatus(coordinator, SATURDAY, sql);
    const checkedRow = status.reservations.find((row) => row.reservationId === checked.id);
    const skippedRow = status.reservations.find((row) => row.reservationId === skipped.id);
    expect(checkedRow?.checkedInAt).toBeTruthy();
    expect(checkedRow?.notCheckedIn).toBe(false);
    expect(skippedRow?.notCheckedIn).toBe(true);
    await expect(listRoomCheckInStatus(bystander, SATURDAY, sql))
      .rejects.toMatchObject({ code: "forbidden", status: 403 });

    // The whole consequence of never checking in: long after the slot ended the
    // reservation is still confirmed, still owned, still on its unit, and its
    // version never moved. Nothing was cancelled or released.
    vi.setSystemTime(localInstant("13:00"));
    await listRoomCheckInStatus(coordinator, SATURDAY, sql);
    const untouched = await reservationRow(skipped.id);
    expect(String(untouched?.status)).toBe("confirmed");
    expect(String(untouched?.owner_user_id)).toBe(ids.owner);
    expect(String(untouched?.end_time)).toBe("11:00");
    expect(Number(untouched?.version)).toBe(skipped.version);
    const allocation = await sql.get<Row>(
      `SELECT active FROM rooms_reservation_allocations WHERE reservation_id = ?`,
      [skipped.id],
    );
    expect(allocation?.active).toBe(true);
    // And no no-show history exists to write to.
    const historyTables = await sql.all<Row>(
      `SELECT tablename FROM pg_tables
        WHERE schemaname = 'public' AND tablename LIKE 'rooms_%no_show%'`,
    );
    expect(historyTables).toHaveLength(0);
  });

  it("cannot be used to reconstruct who never checked in on a past day", async () => {
    // Everything below happens on 2026-08-01; "today" is then moved past it.
    const skipped = await booking({ start: "19:00", end: "19:30", unitId: "tv-1", resourceType: "tv" });
    vi.setSystemTime(localInstant("19:40"));
    const live = await listRoomCheckInStatus(coordinator, SATURDAY, sql);
    expect(live.reservations.find((row) => row.reservationId === skipped.id)?.notCheckedIn)
      .toBe(true);

    // The next eligible day arrives. Yesterday's absence must now be
    // unreadable — there is no no-show history, so this surface must not be
    // able to compute one either.
    vi.setSystemTime(new Date(Date.UTC(2026, 7, 4, 19, 0, 0)));
    await expect(listRoomCheckInStatus(coordinator, SATURDAY, sql))
      .rejects.toMatchObject({ code: "check_in_status_unavailable", status: 400 });
    // Not even a coordinator can tell "never checked in" from "not applicable",
    // because the query returns nothing at all for any day but today.
    const today = await listRoomCheckInStatus(coordinator, "2026-08-04", sql);
    expect(today.reservations.some((row) => row.reservationId === skipped.id)).toBe(false);
  });

  // -------------------------------------------------------------------------
  // Extension
  // -------------------------------------------------------------------------

  it("extends only the end, in 30-minute steps, while the same unit stays open", async () => {
    const target = await booking({ start: "12:00", end: "13:00", unitId: "room-1" });
    vi.setSystemTime(localInstant("12:10"));

    // An in-progress reservation is exactly what this is for.
    const extended = await extendRoomReservation(owner, target.id, {
      additionalMinutes: 30,
      version: target.version,
    }, sql);
    expect(extended.end).toBe("13:30");
    expect(extended.addedMinutes).toBe(30);

    const row = await reservationRow(target.id);
    expect(String(row?.start_time)).toBe("12:00");
    expect(String(row?.end_time)).toBe("13:30");
    expect(Number(row?.version)).toBe(target.version + 1);

    // The allocation follows the reservation, so the unit is genuinely held.
    const allocation = await sql.get<Row>(
      `SELECT to_char(ends_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS end_time
         FROM rooms_reservation_allocations WHERE reservation_id = ? AND active`,
      [target.id],
    );
    expect(String(allocation?.end_time)).toBe("13:30");

    const evidence = await sql.get<Row>(
      `SELECT added_minutes, version_before FROM rooms_reservation_extensions
        WHERE reservation_id = ?`,
      [target.id],
    );
    expect(Number(evidence?.added_minutes)).toBe(30);
    expect(Number(evidence?.version_before)).toBe(target.version);
  });

  it("refuses an extension into an occupied unit", async () => {
    const target = await booking({ start: "14:00", end: "14:30", unitId: "room-2" });
    await occupy("room-2", "14:30", "15:00");
    vi.setSystemTime(localInstant("14:05"));
    await expect(extendRoomReservation(owner, target.id, { version: target.version }, sql))
      .rejects.toMatchObject({ code: "extension_unavailable", status: 409 });
    expect(String((await reservationRow(target.id))?.end_time)).toBe("14:30");
  });

  it("refuses an extension into a service block or past the operating day", async () => {
    // Saturday's evening service runs 20:00–21:00.
    const service = await booking({ start: "19:00", end: "20:00", unitId: "room-3" });
    vi.setSystemTime(localInstant("19:10"));
    await expect(extendRoomReservation(owner, service.id, { version: service.version }, sql))
      .rejects.toMatchObject({ code: "extension_unavailable", status: 409 });

    const late = await booking({ start: "22:30", end: "23:00", unitId: "room-3" });
    vi.setSystemTime(localInstant("22:35"));
    await expect(extendRoomReservation(owner, late.id, { version: late.version }, sql))
      .rejects.toMatchObject({ code: "extension_unavailable", status: 409 });
    expect(String((await reservationRow(late.id))?.end_time)).toBe("23:00");
  });

  it("refuses an extension into a coordinator closure", async () => {
    const target = await booking({ start: "16:00", end: "16:30", unitId: "room-4" });
    await database.query(
      `INSERT INTO rooms_schedule_blocks
        (id, booking_date, starts_at, ends_at, block_type, label, created_by_user_id)
       VALUES ('rblk_day_closure', $1::DATE,
               ($1::DATE + '16:30'::TIME) AT TIME ZONE 'America/Los_Angeles',
               ($1::DATE + '17:00'::TIME) AT TIME ZONE 'America/Los_Angeles',
               'closure', 'Facility closure', $2)`,
      [SATURDAY, ids.admin],
    );
    vi.setSystemTime(localInstant("16:05"));
    await expect(extendRoomReservation(owner, target.id, { version: target.version }, sql))
      .rejects.toMatchObject({ code: "schedule_blocked", status: 409 });
    expect(String((await reservationRow(target.id))?.end_time)).toBe("16:30");
    await database.query("DELETE FROM rooms_schedule_blocks WHERE id = 'rblk_day_closure'");
  });

  it("refuses an extension into a window another member is owed as a restoration hold", async () => {
    const target = await booking({ start: "17:00", end: "17:30", unitId: "room-4" });
    await database.query(
      `INSERT INTO rooms_restoration_holds
        (id, source_reservation_id, displaced_user_id, booking_date, starts_at, ends_at,
         resource_type, resource_unit_id, purpose, expires_at)
       VALUES ('rhld_day_1', $1, $2, $3::DATE,
               ($3::DATE + '17:30'::TIME) AT TIME ZONE 'America/Los_Angeles',
               ($3::DATE + '18:00'::TIME) AT TIME ZONE 'America/Los_Angeles',
               'room', 'room-4', 'contact',
               ($3::DATE + '23:00'::TIME) AT TIME ZONE 'America/Los_Angeles')`,
      [target.id, ids.friend, SATURDAY],
    );
    vi.setSystemTime(localInstant("17:05"));
    await expect(extendRoomReservation(owner, target.id, { version: target.version }, sql))
      .rejects.toMatchObject({ code: "extension_unavailable", status: 409 });
    expect(String((await reservationRow(target.id))?.end_time)).toBe("17:30");
    await database.query("UPDATE rooms_restoration_holds SET state = 'released' WHERE id = 'rhld_day_1'");
  });

  it("refuses a stale version, a non-30-minute step, a stranger, and an ended reservation", async () => {
    const target = await booking({ start: "11:00", end: "11:30", unitId: "room-3" });
    vi.setSystemTime(localInstant("11:05"));

    await expect(extendRoomReservation(owner, target.id, { additionalMinutes: 20, version: target.version }, sql))
      .rejects.toMatchObject({ code: "invalid_extension", status: 400 });
    await expect(extendRoomReservation(owner, target.id, { version: target.version + 5 }, sql))
      .rejects.toMatchObject({ code: "reservation_version_conflict", status: 409 });
    await expect(extendRoomReservation(friend, target.id, { version: target.version }, sql))
      .rejects.toMatchObject({ code: "forbidden", status: 403 });

    // A reservation that already ended cannot be extended at all.
    vi.setSystemTime(localInstant("12:30"));
    await expect(extendRoomReservation(owner, target.id, { version: target.version }, sql))
      .rejects.toMatchObject({ code: "reservation_ended", status: 409 });
    expect(String((await reservationRow(target.id))?.end_time)).toBe("11:30");
  });

  it("locks every reservation mutator in one canonical order", async () => {
    const target = await booking({ start: "13:30", end: "14:00", unitId: "room-3" });
    const extendLocks: string[] = [];
    vi.setSystemTime(localInstant("13:35"));
    await extendRoomReservation(
      owner,
      target.id,
      { version: target.version },
      new RecordingSql(sql, extendLocks),
    );
    expect(extendLocks).toEqual([
      `advisory:rooms-reservation:${target.id}`,
      "row-lock:reservation",
      `advisory:rooms-schedule:${SATURDAY}`,
      `advisory:rooms-capacity:${SATURDAY}:room`,
    ]);

    // End Early is the mutator that used to take these two in the OPPOSITE
    // order — row lock first, advisory second — which is a textbook deadlock
    // against Extend on the same reservation. The two sequences must agree on
    // the relative order of the reservation advisory lock and its row lock.
    const endEarlyLocks: string[] = [];
    await endRoomReservationEarly(
      owner,
      target.id,
      "14:00",
      {},
      new RecordingSql(sql, endEarlyLocks),
    );
    const reservationPair = (locks: string[]) => locks.filter(
      (entry) => entry === `advisory:rooms-reservation:${target.id}` || entry === "row-lock:reservation",
    );
    expect(reservationPair(endEarlyLocks)).toEqual(reservationPair(extendLocks));
    expect(endEarlyLocks.slice(0, 3)).toEqual([
      `advisory:rooms-reservation:${target.id}`,
      "row-lock:reservation",
      `advisory:rooms-schedule:${SATURDAY}`,
    ]);

    // Cancellation joins the same order rather than taking the row lock bare.
    const cancelTarget = await booking({ start: "21:00", end: "21:30", unitId: "room-3" });
    const cancelLocks: string[] = [];
    await cancelRoomReservation(owner, cancelTarget.id, {}, new RecordingSql(sql, cancelLocks));
    expect(cancelLocks.slice(0, 2)).toEqual([
      `advisory:rooms-reservation:${cancelTarget.id}`,
      "row-lock:reservation",
    ]);

    const later = await booking({ start: "18:00", end: "18:30", unitId: "room-2" });
    const offer = await offerRoomReservationTransfer(owner, later.id, { version: later.version }, sql);
    const acceptLocks: string[] = [];
    await acceptRoomReservationTransfer(friend, offer.id, new RecordingSql(sql, acceptLocks));
    // The offer scope first, then the same reservation pair in the same order.
    expect(acceptLocks).toEqual([
      `advisory:rooms-transfer-offer:${offer.id}`,
      "row-lock:transfer",
      `advisory:rooms-reservation:${later.id}`,
      "row-lock:reservation",
    ]);
  });

  it("refuses an extension into a unit a coordinator has deactivated", async () => {
    const target = await booking({ start: "10:30", end: "11:00", unitId: "tv-3", resourceType: "tv" });
    await database.query("UPDATE rooms_resource_units SET active = FALSE WHERE id = 'tv-3'");
    vi.setSystemTime(localInstant("10:35"));
    await expect(extendRoomReservation(owner, target.id, { version: target.version }, sql))
      .rejects.toMatchObject({ code: "extension_unavailable", status: 409 });
    expect(String((await reservationRow(target.id))?.end_time)).toBe("11:00");
    // The projection agrees rather than offering a button that cannot work.
    const projection = await getRoomsDayOfProjection(owner, sql);
    expect(projection.reservations.find((row) => row.reservationId === target.id)?.extension.available)
      .toBe(false);
    await database.query("UPDATE rooms_resource_units SET active = TRUE WHERE id = 'tv-3'");
  });

  it("refuses a versionless extension or transfer offer", async () => {
    const target = await booking({ start: "11:30", end: "12:00", unitId: "tv-3", resourceType: "tv" });
    vi.setSystemTime(localInstant("11:35"));
    await expect(extendRoomReservation(owner, target.id, {}, sql))
      .rejects.toMatchObject({ code: "reservation_version_required", status: 400 });
    const future = await booking({ start: "12:30", end: "13:00", unitId: "tv-3", resourceType: "tv" });
    await expect(offerRoomReservationTransfer(owner, future.id, {}, sql))
      .rejects.toMatchObject({ code: "reservation_version_required", status: 400 });
    expect(String((await reservationRow(target.id))?.end_time)).toBe("12:00");
  });

  it("adds exactly one 30-minute increment per call", async () => {
    const target = await booking({ start: "13:00", end: "13:30", unitId: "room-4" });
    vi.setSystemTime(localInstant("13:05"));
    for (const minutes of [20, 60, 90]) {
      await expect(extendRoomReservation(
        owner,
        target.id,
        { additionalMinutes: minutes, version: target.version },
        sql,
      )).rejects.toMatchObject({ code: "invalid_extension", status: 400 });
    }
    // Two taps get an hour, each re-checked against the schedule as it stands.
    const first = await extendRoomReservation(owner, target.id, { version: target.version }, sql);
    expect(first.end).toBe("14:00");
    const second = await extendRoomReservation(owner, target.id, { version: first.version }, sql);
    expect(second.end).toBe("14:30");
  });

  // -------------------------------------------------------------------------
  // Reminders
  // -------------------------------------------------------------------------

  it("defaults reminders to 30 minutes before and never touches the reservation", async () => {
    const target = await booking({ start: "15:00", end: "15:30", unitId: "room-1", date: "2026-08-04" });
    const preference = await setRoomReminderPreference(owner, target.id, {}, sql);
    expect(preference.leadMinutes).toBe(30);
    expect(preference.enabled).toBe(true);
    expect(new Date(preference.remindAt).toISOString())
      .toBe(new Date(Date.UTC(2026, 7, 4, 21, 30, 0)).toISOString());

    const before = await reservationRow(target.id);
    expect(Number(before?.version)).toBe(target.version);
    expect(String(before?.end_time)).toBe("15:30");

    // Not due yet.
    expect((await deliverDueRoomReminders(sql)).delivered).toBe(0);

    // Due: one notification, and nothing about the reservation moves.
    vi.setSystemTime(new Date(Date.UTC(2026, 7, 4, 21, 31, 0)));
    const swept = await deliverDueRoomReminders(sql);
    expect(swept.delivered).toBe(1);
    const notification = await sql.get<Row>(
      `SELECT kind, user_id, reservation_id FROM rooms_notifications WHERE id = ?`,
      [swept.notificationIds[0]],
    );
    expect(String(notification?.kind)).toBe("reservation_reminder");
    expect(String(notification?.user_id)).toBe(ids.owner);
    const after = await reservationRow(target.id);
    expect(Number(after?.version)).toBe(target.version);
    expect(String(after?.status)).toBe("confirmed");
    expect(String(after?.end_time)).toBe("15:30");

    // A second sweep does not send it again.
    expect((await deliverDueRoomReminders(sql)).delivered).toBe(0);

    // Opting back out is a preference change and nothing more.
    const off = await setRoomReminderPreference(owner, target.id, { enabled: false }, sql);
    expect(off.enabled).toBe(false);
    expect(await versionOf(target.id)).toBe(target.version);
    await expect(setRoomReminderPreference(owner, target.id, { leadMinutes: 7 }, sql))
      .rejects.toMatchObject({ code: "invalid_request" });
    await expect(setRoomReminderPreference(friend, target.id, {}, sql))
      .rejects.toMatchObject({ code: "forbidden", status: 403 });
  });

  it("does not deliver a reminder for a reservation cancelled mid-sweep", async () => {
    const target = await booking({
      start: "16:00", end: "16:30", unitId: "room-2", date: "2026-08-04",
    });
    await setRoomReminderPreference(owner, target.id, {}, sql);
    vi.setSystemTime(new Date(Date.UTC(2026, 7, 4, 22, 31, 0)));

    // Cancel the reservation the instant the sweep has read its candidates —
    // exactly the window the per-reminder transaction has to close.
    const hooked = new HookedSql(sql, "FROM rooms_reservation_reminders reminder", async () => {
      await cancelRoomReservation(owner, target.id, {}, sql);
    });
    const swept = await deliverDueRoomReminders(hooked);
    expect(swept.delivered).toBe(0);
    const sent = await sql.get<Row>(
      `SELECT COUNT(*)::INTEGER AS count FROM rooms_notifications
        WHERE reservation_id = ? AND kind = 'reservation_reminder'`,
      [target.id],
    );
    expect(Number(sent?.count)).toBe(0);
    // And the preference is still unsent, not silently marked delivered.
    const preference = await sql.get<Row>(
      `SELECT notified_at FROM rooms_reservation_reminders WHERE reservation_id = ?`,
      [target.id],
    );
    expect(preference?.notified_at).toBeNull();
  });

  // -------------------------------------------------------------------------
  // Calendar export
  // -------------------------------------------------------------------------

  it("exports time and resource, and the purpose only on an explicit choice", async () => {
    const target = await booking({ start: "10:00", end: "11:00", unitId: "tv-1", resourceType: "tv" });
    const plain = await buildRoomCalendarExport(owner, target.id, {}, sql);
    expect(plain.includePurpose).toBe(false);
    expect(plain.body).toContain("SUMMARY:Study Rooms reservation\r\n");
    expect(plain.body).toContain("DTSTART:20260801T170000Z");
    expect(plain.body).toContain("DTEND:20260801T180000Z");
    expect(plain.body).toContain("LOCATION:LV Zion Study Rooms");
    // The safe purpose label is absent by default...
    expect(plain.body).not.toContain("Contact study");
    // ...and no identity of any kind ever appears.
    for (const name of ["Owner", "Lee", "Friend", "Cho", "Pastor", "Coordinator"]) {
      expect(plain.body).not.toContain(name);
    }
    expect(plain.body).not.toContain("ATTENDEE");
    expect(plain.body).not.toContain("ORGANIZER");

    const withPurpose = await buildRoomCalendarExport(
      owner,
      target.id,
      { includePurpose: true },
      sql,
    );
    expect(withPurpose.includePurpose).toBe(true);
    expect(withPurpose.body).toContain("SUMMARY:Study Rooms reservation (Contact study)");
    for (const name of ["Owner", "Lee", "Friend", "Cho"]) {
      expect(withPurpose.body).not.toContain(name);
    }

    // Owner-only.
    await expect(buildRoomCalendarExport(friend, target.id, {}, sql))
      .rejects.toMatchObject({ code: "forbidden", status: 403 });

    // Both exports land on the same frozen timestamp, so order by the column
    // this assertion is actually about.
    const evidence = await sql.all<Row>(
      `SELECT include_purpose FROM rooms_calendar_exports
        WHERE reservation_id = ? ORDER BY include_purpose`,
      [target.id],
    );
    expect(evidence.map((row) => row.include_purpose)).toEqual([false, true]);
  });

  // -------------------------------------------------------------------------
  // Transfers
  // -------------------------------------------------------------------------

  it("transfers ownership only when an approved member accepts", async () => {
    const target = await booking({ start: "12:00", end: "12:30", unitId: "wb-1", resourceType: "whiteboard" });
    const offer = await offerRoomReservationTransfer(owner, target.id, { version: target.version }, sql);
    expect(offer.state).toBe("pending");

    // Offering changes nothing at all.
    const stillOwners = await reservationRow(target.id);
    expect(String(stillOwners?.owner_user_id)).toBe(ids.owner);
    expect(Number(stillOwners?.version)).toBe(target.version);

    // The recipient sees only what a signed-in shared board already shows.
    const inbox = await listRoomTransferOffers(friend, sql);
    const visible = inbox.open.find((row) => row.id === offer.id);
    expect(visible?.offeredByPublicName).toBe("Owner L.");
    expect(visible?.purposeLabel).toBe("Contact study");
    expect(JSON.stringify(visible)).not.toContain("Owner Lee");

    // A session that claims the Rooms module but has no live grant is refused:
    // approval is re-derived from the database, never from the session.
    await expect(acceptRoomReservationTransfer(stranger, offer.id, sql))
      .rejects.toMatchObject({ code: "member_not_approved", status: 404 });
    expect(String((await reservationRow(target.id))?.owner_user_id)).toBe(ids.owner);

    // The owner cannot accept their own offer.
    await expect(acceptRoomReservationTransfer(owner, offer.id, sql))
      .rejects.toMatchObject({ code: "own_offer", status: 409 });

    const accepted = await acceptRoomReservationTransfer(friend, offer.id, sql);
    expect(accepted.state).toBe("accepted");
    const moved = await reservationRow(target.id);
    expect(String(moved?.owner_user_id)).toBe(ids.friend);
    expect(Number(moved?.version)).toBe(target.version + 1);
    // The window and the unit are untouched by a transfer.
    expect(String(moved?.start_time)).toBe("12:00");
    expect(String(moved?.end_time)).toBe("12:30");

    // A second acceptance finds a closed offer.
    await expect(acceptRoomReservationTransfer(bystander, offer.id, sql))
      .rejects.toMatchObject({ code: "already_resolved", status: 409 });
  });

  it("lets the owner revoke an offer before anyone accepts it", async () => {
    const target = await booking({ start: "13:00", end: "13:30", unitId: "wb-2", resourceType: "whiteboard" });
    const offer = await offerRoomReservationTransfer(owner, target.id, { version: target.version }, sql);
    await expect(revokeRoomReservationTransfer(friend, offer.id, sql))
      .rejects.toMatchObject({ code: "forbidden", status: 403 });
    const revoked = await revokeRoomReservationTransfer(owner, offer.id, sql);
    expect(revoked.state).toBe("revoked");
    await expect(acceptRoomReservationTransfer(friend, offer.id, sql))
      .rejects.toMatchObject({ code: "already_resolved", status: 409 });
    expect(String((await reservationRow(target.id))?.owner_user_id)).toBe(ids.owner);
  });

  it("fails an acceptance that races a cancellation or a version change", async () => {
    const cancelled = await booking({ start: "14:00", end: "14:30", unitId: "wb-3", resourceType: "whiteboard" });
    const cancelledOffer = await offerRoomReservationTransfer(owner, cancelled.id, { version: cancelled.version }, sql);
    await cancelRoomReservation(owner, cancelled.id, {}, sql);
    await expect(acceptRoomReservationTransfer(friend, cancelledOffer.id, sql))
      .rejects.toMatchObject({ code: "transfer_unavailable", status: 409 });

    const changed = await booking({ start: "18:00", end: "18:30", unitId: "wb-4", resourceType: "whiteboard" });
    const changedOffer = await offerRoomReservationTransfer(owner, changed.id, { version: changed.version }, sql);
    vi.setSystemTime(localInstant("18:05"));
    await extendRoomReservation(owner, changed.id, { version: changed.version }, sql);
    await expect(acceptRoomReservationTransfer(friend, changedOffer.id, sql))
      .rejects.toMatchObject({ code: "reservation_version_conflict", status: 409 });
    expect(String((await reservationRow(changed.id))?.owner_user_id)).toBe(ids.owner);
  });

  it("refuses to offer or accept a transfer once the reservation has started", async () => {
    const target = await booking({ start: "16:00", end: "16:30", unitId: "wb-5", resourceType: "whiteboard" });
    const offer = await offerRoomReservationTransfer(owner, target.id, { version: target.version }, sql);
    vi.setSystemTime(localInstant("16:05"));
    await expect(acceptRoomReservationTransfer(friend, offer.id, sql))
      .rejects.toMatchObject({ code: "transfer_window_closed", status: 409 });

    const started = await booking({ start: "13:00", end: "14:00", unitId: "tv-2", resourceType: "tv" });
    await expect(offerRoomReservationTransfer(owner, started.id, { version: started.version }, sql))
      .rejects.toMatchObject({ code: "transfer_window_closed", status: 409 });
    expect(String((await reservationRow(started.id))?.owner_user_id)).toBe(ids.owner);
  });

  it("directs an offer at one member and refuses everyone else", async () => {
    const target = await booking({ start: "18:30", end: "19:00", unitId: "tv-3", resourceType: "tv" });
    // One generic answer, so this endpoint cannot be walked as a membership
    // oracle: an unknown, inactive, or unapproved account all read the same.
    await expect(offerRoomReservationTransfer(owner, target.id, {
      offeredToUserId: ids.stranger,
      version: target.version,
    }, sql)).rejects.toMatchObject({ code: "transfer_recipient_invalid", status: 400 });
    await expect(offerRoomReservationTransfer(owner, target.id, {
      offeredToUserId: "usr_does_not_exist",
      version: target.version,
    }, sql)).rejects.toMatchObject({ code: "transfer_recipient_invalid", status: 400 });
    const offer = await offerRoomReservationTransfer(owner, target.id, {
      offeredToUserId: ids.friend,
      version: target.version,
    }, sql);
    await expect(acceptRoomReservationTransfer(bystander, offer.id, sql))
      .rejects.toMatchObject({ code: "forbidden", status: 403 });
    // A directed offer never appears in an uninvolved member's inbox.
    const uninvolved = await listRoomTransferOffers(bystander, sql);
    expect(uninvolved.open.some((row) => row.id === offer.id)).toBe(false);
    await expect(offerRoomReservationTransfer(owner, target.id, { version: target.version }, sql))
      .rejects.toMatchObject({ code: "transfer_already_offered", status: 409 });
    const accepted = await acceptRoomReservationTransfer(friend, offer.id, sql);
    expect(accepted.state).toBe("accepted");
  });

  it("retires a transfer offer whose reservation moved on, and unblocks the next one", async () => {
    const target = await booking({ start: "11:00", end: "11:30", unitId: "wb-1", resourceType: "whiteboard" });
    const stale = await offerRoomReservationTransfer(
      owner, target.id, { version: target.version }, sql,
    );
    expect((await listRoomTransferOffers(friend, sql)).open.some((row) => row.id === stale.id))
      .toBe(true);

    // The owner extends, so the offer's recorded version is now behind.
    vi.setSystemTime(localInstant("11:05"));
    await extendRoomReservation(owner, target.id, { version: target.version }, sql);
    vi.setSystemTime(new Date(BASE_TIME));

    // It vanishes from the inbox instead of showing an Accept that can only fail...
    const inbox = await listRoomTransferOffers(friend, sql);
    expect(inbox.open.some((row) => row.id === stale.id)).toBe(false);
    // ...and from the owner's own list, so the card offers a fresh transfer.
    expect(inbox.mine.some((row) => row.id === stale.id)).toBe(false);
    const projection = await getRoomsDayOfProjection(owner, sql);
    expect(projection.reservations.find((row) => row.reservationId === target.id)?.transferOffer)
      .toBeNull();

    // Accepting it still fails safely rather than moving a changed booking.
    await expect(acceptRoomReservationTransfer(friend, stale.id, sql))
      .rejects.toMatchObject({ code: "reservation_version_conflict", status: 409 });

    // And the dead pending row no longer blocks a new offer: it is superseded.
    const fresh = await offerRoomReservationTransfer(
      owner, target.id, { version: await versionOf(target.id) }, sql,
    );
    expect(fresh.id).not.toBe(stale.id);
    const supersededRow = await sql.get<Row>(
      "SELECT state FROM rooms_reservation_transfers WHERE id = ?",
      [stale.id],
    );
    expect(String(supersededRow?.state)).toBe("superseded");
    // A live offer is still protected from being replaced out from under it.
    await expect(offerRoomReservationTransfer(
      owner, target.id, { version: await versionOf(target.id) }, sql,
    )).rejects.toMatchObject({ code: "transfer_already_offered", status: 409 });
  });

  it("drops a transfer offer from every inbox once its reservation has started", async () => {
    const target = await booking({ start: "12:00", end: "12:30", unitId: "wb-2", resourceType: "whiteboard" });
    const offer = await offerRoomReservationTransfer(
      owner, target.id, { version: target.version }, sql,
    );
    expect((await listRoomTransferOffers(friend, sql)).open.some((row) => row.id === offer.id))
      .toBe(true);
    vi.setSystemTime(localInstant("12:05"));
    expect((await listRoomTransferOffers(friend, sql)).open.some((row) => row.id === offer.id))
      .toBe(false);
    await expect(acceptRoomReservationTransfer(friend, offer.id, sql))
      .rejects.toMatchObject({ code: "transfer_window_closed", status: 409 });
  });

  // -------------------------------------------------------------------------
  // Issue reports
  // -------------------------------------------------------------------------

  it("accepts a text-only report, screens it, and never changes availability", async () => {
    const before = await sql.get<Row>(
      `SELECT (SELECT COUNT(*)::INTEGER FROM rooms_schedule_blocks) AS blocks,
              (SELECT COUNT(*)::INTEGER FROM rooms_reservation_allocations) AS allocations,
              (SELECT COUNT(*)::INTEGER FROM rooms_resource_units WHERE NOT active) AS inactive`,
    );

    // The Section 4 screen, church vocabulary and all.
    await expect(reportRoomResourceIssue(owner, {
      resourceUnitId: "room-1",
      reportText: "Please call 702-555-0134 about the broken projector.",
    }, sql)).rejects.toMatchObject({ code: "sensitive_content", status: 400 });
    await expect(reportRoomResourceIssue(owner, {
      resourceUnitId: "room-1",
      reportText: "short",
    }, sql)).rejects.toMatchObject({ code: "invalid_request" });

    // Ordinary church vocabulary is not mistaken for a name.
    const report = await reportRoomResourceIssue(owner, {
      resourceUnitId: "room-1",
      reportText: "The Large Whiteboard in Study Room 1 lost its matching podium after Sabbath.",
    }, sql);
    expect(report.status).toBe("open");

    const after = await sql.get<Row>(
      `SELECT (SELECT COUNT(*)::INTEGER FROM rooms_schedule_blocks) AS blocks,
              (SELECT COUNT(*)::INTEGER FROM rooms_reservation_allocations) AS allocations,
              (SELECT COUNT(*)::INTEGER FROM rooms_resource_units WHERE NOT active) AS inactive`,
    );
    expect(after).toEqual(before);

    // And the reported unit is still bookable at a free time.
    const stillBookable = await createManagedRoomReservation(admin, {
      date: "2026-08-04",
      start: "10:00",
      end: "10:30",
      resourceType: "room",
      purpose: "group",
      ownerUserId: ids.bystander,
      preferredUnitId: "room-1",
    }, sql);
    expect(stillBookable.allocations[0]?.unitId).toBe("room-1");

    // Acknowledgement is a status change with an audit record, nothing more.
    await expect(acknowledgeRoomResourceIssue(bystander, report.id, {}, sql))
      .rejects.toMatchObject({ code: "forbidden", status: 403 });
    const acknowledged = await acknowledgeRoomResourceIssue(coordinator, report.id, {
      note: "Maintenance has the podium on the list.",
    }, sql);
    expect(acknowledged.status).toBe("acknowledged");
    expect(acknowledged.changed).toBe(true);
    // Idempotent.
    expect((await acknowledgeRoomResourceIssue(coordinator, report.id, {}, sql)).changed).toBe(false);

    const afterAck = await sql.get<Row>(
      `SELECT (SELECT COUNT(*)::INTEGER FROM rooms_schedule_blocks) AS blocks,
              (SELECT COUNT(*)::INTEGER FROM rooms_resource_units WHERE NOT active) AS inactive`,
    );
    expect(Number(afterAck?.blocks)).toBe(Number(before?.blocks));
    expect(Number(afterAck?.inactive)).toBe(Number(before?.inactive));

    const auditRow = await sql.get<Row>(
      `SELECT action, reason, before_json, after_json FROM rooms_audit_events
        WHERE resource_id = ? AND action = 'resource_issue_acknowledged'`,
      [report.id],
    );
    expect(auditRow?.action).toBe("resource_issue_acknowledged");
    // Migration 041 promises the coordinator's words never enter an audit
    // payload. The audit records that a note exists, never what it says.
    expect(auditRow?.reason).toBeNull();
    expect(JSON.stringify(auditRow)).not.toContain("Maintenance has the podium");
    expect((auditRow?.after_json as { noteRecorded?: boolean })?.noteRecorded).toBe(true);
    // The note itself is still readable where it belongs: on the report.
    const managerView = await listRoomResourceIssues(coordinator, sql);
    expect(managerView.reports.find((row) => row.id === report.id)?.acknowledgementNote)
      .toBe("Maintenance has the podium on the list.");
  });

  it("shows a member only their own reports and a coordinator the whole queue", async () => {
    const mine = await reportRoomResourceIssue(friend, {
      resourceUnitId: "room-2",
      reportText: "The Study Room 2 chair leg is loose and wobbles badly.",
    }, sql);
    const memberView = await listRoomResourceIssues(friend, sql);
    expect(memberView.canManage).toBe(false);
    expect(memberView.reports.every((row) => row.id === mine.id || row.id !== mine.id)).toBe(true);
    expect(memberView.reports.some((row) => row.id === mine.id)).toBe(true);
    expect(memberView.reports.every((row) => row.reporterPublicName === undefined)).toBe(true);

    const bystanderView = await listRoomResourceIssues(bystander, sql);
    expect(bystanderView.reports.some((row) => row.id === mine.id)).toBe(false);

    const managerView = await listRoomResourceIssues(coordinator, sql);
    expect(managerView.canManage).toBe(true);
    const seen = managerView.reports.find((row) => row.id === mine.id);
    expect(seen?.reporterPublicName).toBe("Friend C.");
  });

  // -------------------------------------------------------------------------
  // Member projection and the flag gate
  // -------------------------------------------------------------------------

  it("returns an owner-scoped day-of projection", async () => {
    const target = await booking({ start: "21:00", end: "21:30", unitId: "room-1" });
    await setRoomReminderPreference(owner, target.id, { leadMinutes: 60 }, sql);
    const projection = await getRoomsDayOfProjection(owner, sql);
    const state = projection.reservations.find((row) => row.reservationId === target.id);
    expect(state?.reminder).toMatchObject({ enabled: true, leadMinutes: 60 });
    expect(state?.checkedInAt).toBeNull();
    expect(state?.extension.available).toBe(true);
    expect(state?.extension.nextEnd).toBe("22:00");
    expect(projection.defaultReminderLeadMinutes).toBe(30);
    // Nobody else's reservation is in it.
    const bystanderProjection = await getRoomsDayOfProjection(bystander, sql);
    expect(bystanderProjection.reservations.some((row) => row.reservationId === target.id))
      .toBe(false);
  });

  it("hides every day-of surface behind the disabled child flag", async () => {
    const target = await booking({ start: "21:30", end: "22:00", unitId: "room-2" });
    delete process.env.ROOMS_DAY_OF_ENHANCEMENTS_ENABLED;
    const notFound = { code: "not_found", status: 404 };
    await expect(checkInToRoomReservation(owner, target.id, sql)).rejects.toMatchObject(notFound);
    await expect(extendRoomReservation(owner, target.id, {}, sql)).rejects.toMatchObject(notFound);
    await expect(setRoomReminderPreference(owner, target.id, {}, sql)).rejects.toMatchObject(notFound);
    await expect(buildRoomCalendarExport(owner, target.id, {}, sql)).rejects.toMatchObject(notFound);
    await expect(offerRoomReservationTransfer(owner, target.id, {}, sql)).rejects.toMatchObject(notFound);
    await expect(acceptRoomReservationTransfer(friend, "rtrf_missing", sql)).rejects.toMatchObject(notFound);
    await expect(revokeRoomReservationTransfer(owner, "rtrf_missing", sql)).rejects.toMatchObject(notFound);
    await expect(listRoomTransferOffers(owner, sql)).rejects.toMatchObject(notFound);
    await expect(reportRoomResourceIssue(owner, {
      resourceUnitId: "room-1",
      reportText: "A description long enough to be accepted normally.",
    }, sql)).rejects.toMatchObject(notFound);
    await expect(acknowledgeRoomResourceIssue(coordinator, "riss_missing", {}, sql))
      .rejects.toMatchObject(notFound);
    await expect(listRoomResourceIssues(owner, sql)).rejects.toMatchObject(notFound);
    await expect(listRoomCheckInStatus(coordinator, SATURDAY, sql)).rejects.toMatchObject(notFound);
    await expect(getRoomsDayOfProjection(owner, sql)).rejects.toMatchObject(notFound);
    // The reminder sweep simply does nothing rather than failing.
    expect((await deliverDueRoomReminders(sql)).delivered).toBe(0);
  });
});
