import { PGlite, type Transaction } from "@electric-sql/pglite";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { setPartnerDbForTests, type PartnerSql, type SqlRunResult } from "@/lib/partner/db";
import type { PartnerActor } from "@/lib/partner/types";

import {
  appointRoomCoordinator,
  cancelRoomReservation,
  createManagedRoomReservation,
  createRoomReservation,
  endRoomReservationEarly,
  getPublicRoomsProjection,
  getPublicRoomTvSnapshot,
  getRoomsCoordinatorLiveProjection,
  getRoomsManagementSnapshot,
  getRoomsSnapshot,
  listRoomCoordinators,
  approveLegacyRoomReservation,
} from "./service";
import {
  advanceRoomWaitlistForOpening,
  claimRoomWaitlistOffer,
  joinRoomWaitlist,
  listRoomWaitlist,
  passRoomWaitlistOffer,
  processRoomWaitlist,
  withdrawRoomWaitlist,
} from "./waitlist";
import { setRoomsPushSenderForTests } from "./notifications";
import { expireDueRoomRestorationHolds } from "./overrides";
import { RoomsDataError } from "./types";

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

const ids = {
  admin: "usr_rooms_admin",
  member: "usr_rooms_member",
  other: "usr_rooms_other",
  limited: "usr_rooms_limited",
  requester: "usr_rooms_requester",
  sessionAdmin: "ses_rooms_admin",
  sessionMember: "ses_rooms_member",
  sessionOther: "ses_rooms_other",
  sessionLimited: "ses_rooms_limited",
  sessionRequester: "ses_rooms_requester",
};

function actor(userId: string, displayName: string, sessionId: string, admin = false): PartnerActor {
  return {
    sessionId,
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
    isAppAdmin: admin,
    ageGroupIds: [],
    managedGroupIds: [],
    managedUnitIds: [],
    capabilities: {} as PartnerActor["capabilities"],
  };
}

const admin = actor(ids.admin, "Pastor Admin Person", ids.sessionAdmin, true);
const member = actor(ids.member, "Brother Anthony Smith", ids.sessionMember);
const other = actor(ids.other, "Sister Other Member", ids.sessionOther);
const limited = actor(ids.limited, "Limited Member", ids.sessionLimited);
const requester = actor(ids.requester, "Requesting Member", ids.sessionRequester);

const roomsFeatureEnvNames = [
  "STUDY_ROOMS_ENABLED",
  "ROOMS_MEMBER_BOOKING_ENABLED",
  "ROOMS_BOOKING_ENABLED",
  "STUDY_ROOMS_MEMBER_BOOKING_ENABLED",
  "ROOMS_PRIORITY_WORKFLOWS_ENABLED",
  "ROOMS_DAY_OF_ENHANCEMENTS_ENABLED",
] as const;
const originalRoomsFeatureEnv = Object.fromEntries(
  roomsFeatureEnvNames.map((name) => [name, process.env[name]]),
) as Record<(typeof roomsFeatureEnvNames)[number], string | undefined>;

function restoreRoomsFeatureEnv() {
  for (const name of roomsFeatureEnvNames) {
    const value = originalRoomsFeatureEnv[name];
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
}

describe.sequential("Study Rooms PostgreSQL service", () => {
  let database: PGlite;
  let sql: PGliteRoomsSql;

  beforeAll(async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-07-31T19:00:00.000Z"));
    process.env.STUDY_ROOMS_ENABLED = "true";
    process.env.ROOMS_MEMBER_BOOKING_ENABLED = "true";
    process.env.ROOMS_PRIORITY_WORKFLOWS_ENABLED = "true";
    delete process.env.ROOMS_BOOKING_ENABLED;
    delete process.env.STUDY_ROOMS_MEMBER_BOOKING_ENABLED;
    process.env.ROOMS_ENCRYPTION_KEY_V1 = Buffer.alloc(32, 7).toString("base64");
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
      CREATE TABLE partner_webauthn_credentials (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES partner_profiles(id),
        revoked_at TIMESTAMPTZ
      );
      CREATE TABLE partner_sessions (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES partner_profiles(id),
        last_authenticated_at TIMESTAMPTZ,
        authentication_method TEXT,
        revoked_at TIMESTAMPTZ
      );
      -- The tables that say a person was actually placed in the congregation.
      -- Since open sign-up, the coordinator pickers filter on these, so a
      -- stranger who signs up cannot appear in a list a coordinator picks from.
      CREATE TABLE partner_memberships (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES partner_profiles(id),
        active INTEGER NOT NULL DEFAULT 1
      );
      CREATE TABLE partner_module_grants (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES partner_profiles(id),
        module TEXT NOT NULL,
        ended_at TIMESTAMPTZ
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
      INSERT INTO partner_profiles(id, display_name, member_title, created_at, updated_at)
      VALUES
        ('${ids.admin}', 'Pastor Admin Person', 'pastor', CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT),
        ('${ids.member}', 'Brother Anthony Smith', 'brother', CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT),
        ('${ids.other}', 'Sister Other Member', 'sister', CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT),
        ('${ids.limited}', 'Limited Member', NULL, CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT),
        ('${ids.requester}', 'Requesting Member', NULL, CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT);
      INSERT INTO partner_global_role_appointments(id, user_id, role, started_at)
      VALUES ('gra_rooms_admin', '${ids.admin}', 'app_admin', '2026-01-01T00:00:00Z');
      INSERT INTO partner_memberships(id, user_id)
      VALUES
        ('mem_rooms_member', '${ids.member}'),
        ('mem_rooms_other', '${ids.other}'),
        ('mem_rooms_limited', '${ids.limited}'),
        ('mem_rooms_requester', '${ids.requester}');
      INSERT INTO partner_module_grants(id, user_id, module)
      VALUES
        ('grant_rooms_member', '${ids.member}', 'rooms'),
        ('grant_rooms_other', '${ids.other}', 'rooms'),
        ('grant_rooms_requester', '${ids.requester}', 'rooms');
      INSERT INTO partner_webauthn_credentials(id, user_id)
      VALUES ('cred_rooms_admin', '${ids.admin}');
      INSERT INTO partner_sessions(id, user_id, last_authenticated_at, authentication_method)
      VALUES
        ('${ids.sessionAdmin}', '${ids.admin}', '2026-07-31T19:00:00Z', 'pin'),
        ('${ids.sessionMember}', '${ids.member}', '2026-07-31T19:00:00Z', 'passkey'),
        ('${ids.sessionOther}', '${ids.other}', '2026-07-31T19:00:00Z', 'passkey'),
        ('${ids.sessionLimited}', '${ids.limited}', '2026-07-31T19:00:00Z', 'passkey'),
        ('${ids.sessionRequester}', '${ids.requester}', '2026-07-31T19:00:00Z', 'passkey');
    `);
    await database.exec(await readFile(
      join(process.cwd(), "migrations/partner/026_study_rooms.sql"),
      "utf8",
    ));
    await database.exec(await readFile(
      join(process.cwd(), "migrations/partner/039_rooms_access_resource_foundations.sql"),
      "utf8",
    ));
    await database.exec(await readFile(
      join(process.cwd(), "migrations/partner/040_rooms_priority_overrides.sql"),
      "utf8",
    ));
    await database.exec(await readFile(
      join(process.cwd(), "migrations/partner/041_rooms_day_of_tools.sql"),
      "utf8",
    ));
    await database.exec(await readFile(
      join(process.cwd(), "migrations/partner/042_rooms_waitlist_push_live_updates.sql"),
      "utf8",
    ));
    await database.exec(await readFile(
      join(process.cwd(), "migrations/partner/043_rooms_coordinator_console.sql"),
      "utf8",
    ));
    sql = new PGliteRoomsSql(database, database);
    setPartnerDbForTests(sql);
  }, 30_000);

  afterAll(async () => {
    setPartnerDbForTests(null);
    vi.useRealTimers();
    restoreRoomsFeatureEnv();
    delete process.env.ROOMS_ENCRYPTION_KEY_V1;
    await database.close();
  });

  it("denies an actor without the Rooms module before reading the schedule", async () => {
    const excluded = { ...member, modules: { worship: false, rooms: false } };
    await expect(getRoomsSnapshot(excluded, "2026-08-01", sql))
      .rejects.toMatchObject({
        code: "account_not_included",
        status: 403,
      });
    await expect(createRoomReservation(excluded, {
      date: "2026-08-01",
      start: "10:00",
      end: "10:30",
      resourceType: "room",
      purpose: "meeting",
    }, sql)).rejects.toMatchObject({
      code: "account_not_included",
      status: 403,
    });
  });

  it("keeps member and coordinator new writes behind the exact release flags", async () => {
    const reservationCount = await sql.get<{ count: number }>(
      "SELECT COUNT(*)::INTEGER AS count FROM rooms_reservations",
    );
    const memberInput = {
      date: "2026-08-04",
      start: "21:00",
      end: "21:30",
      resourceType: "room",
      purpose: "meeting",
    };
    const coordinatorInput = {
      date: "2026-08-04",
      start: "21:30",
      end: "22:00",
      resourceType: "whiteboard",
      purpose: "meeting",
      displayName: "Brother Anthony Smith",
      ownerUserId: ids.member,
    };

    try {
      process.env.STUDY_ROOMS_ENABLED = "false";
      process.env.ROOMS_MEMBER_BOOKING_ENABLED = "true";
      await expect(createRoomReservation(member, memberInput, sql))
        .rejects.toMatchObject({ code: "not_found", status: 404 });
      await expect(createManagedRoomReservation(admin, coordinatorInput, sql))
        .rejects.toMatchObject({ code: "not_found", status: 404 });

      process.env.STUDY_ROOMS_ENABLED = "true";
      delete process.env.ROOMS_MEMBER_BOOKING_ENABLED;
      await expect(createRoomReservation(member, memberInput, sql))
        .rejects.toMatchObject({ code: "not_found", status: 404 });
      await expect(createManagedRoomReservation(admin, coordinatorInput, sql))
        .rejects.toMatchObject({ code: "not_found", status: 404 });

      process.env.ROOMS_MEMBER_BOOKING_ENABLED = "true";
      await expect(createRoomReservation(member, memberInput, sql))
        .resolves.toMatchObject({ status: "confirmed", assignment: { resourceType: "room" } });
      await expect(createManagedRoomReservation(admin, coordinatorInput, sql))
        .resolves.toMatchObject({ status: "confirmed", allocations: [{ type: "whiteboard" }] });

      const reservationCountAfter = await sql.get<{ count: number }>(
        "SELECT COUNT(*)::INTEGER AS count FROM rooms_reservations",
      );
      expect(Number(reservationCountAfter?.count)).toBe(Number(reservationCount?.count) + 2);
    } finally {
      process.env.STUDY_ROOMS_ENABLED = "true";
      process.env.ROOMS_MEMBER_BOOKING_ENABLED = "true";
      delete process.env.ROOMS_BOOKING_ENABLED;
      delete process.env.STUDY_ROOMS_MEMBER_BOOKING_ENABLED;
    }
  });

  it("uses account ownership across snapshots, rejects another member, and audits cancel/end early", async () => {
    const cancelled = await createRoomReservation(member, {
      date: "2026-08-01",
      start: "10:00",
      end: "11:00",
      resourceType: "room",
      purpose: "meeting",
      privateNote: "Forged manager note",
    }, sql);
    const ended = await createRoomReservation(member, {
      date: "2026-08-01",
      start: "11:00",
      end: "12:30",
      resourceType: "room",
      purpose: "group",
    }, sql);

    const snapshot = await getRoomsSnapshot(member, "2026-08-01", sql);
    expect(snapshot.myReservations.map((item) => item.id)).toEqual(
      expect.arrayContaining([cancelled.id, ended.id]),
    );
    expect(await sql.get(
      "SELECT reservation_id FROM rooms_private_notes WHERE reservation_id = ?",
      [cancelled.id],
    )).toBeUndefined();
    await expect(cancelRoomReservation(other, cancelled.id, {}, sql))
      .rejects.toMatchObject({ code: "forbidden" });

    await endRoomReservationEarly(member, ended.id, "12:00", {}, sql);
    await cancelRoomReservation(member, cancelled.id, {}, sql);
    const stored = await sql.all<{ action: string }>(
      "SELECT action FROM rooms_audit_events WHERE resource_id = ANY(?::TEXT[]) ORDER BY created_at, id",
      [[cancelled.id, ended.id]],
    );
    expect(stored.map((row) => row.action)).toEqual(expect.arrayContaining([
      "reservation_created",
      "reservation_ended_early",
      "reservation_cancelled",
    ]));
    const allocation = await sql.get<{ end_time: string; active: boolean }>(
      `SELECT to_char(allocation.ends_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS end_time,
              allocation.active
         FROM rooms_reservation_allocations allocation
        WHERE allocation.reservation_id = ?`,
      [ended.id],
    );
    expect(allocation?.end_time).toBe("12:00");
    expect(allocation?.active).toBe(true);
  });

  it("exposes only safe coordinator candidates to an administrator", async () => {
    // The passkey step-up this used to demand is gone (2026-08-07): an
    // administrator session is the authority. What must NOT change is the
    // shape of what comes back — the candidate list is a name and an id, never
    // a username or anything else that identifies a member more precisely.
    await expect(listRoomCoordinators(other, sql))
      .rejects.toMatchObject({ code: "forbidden" });
    const appointment = await appointRoomCoordinator(admin, {
      userId: ids.other,
      reason: "Help manage Study Rooms",
    }, sql);
    expect(appointment.userId).toBe(ids.other);
    const result = await listRoomCoordinators(admin, sql);
    expect(result.candidates.find((item) => item.id === ids.other)).toEqual({
      id: ids.other,
      displayName: "Sister Other Member",
      isActiveCoordinator: true,
    });
    expect(result.candidates[0]).not.toHaveProperty("username");

    // Open sign-up (2026-08-07) lets anyone create an active profile with a
    // display name they chose. This picker is where a Room Coordinator attaches
    // a reservation owner or appoints a coordinator, so an unplaced account
    // must not appear in it — otherwise "Pastor Kim" is a sign-up form away.
    await sql.run(
      `INSERT INTO partner_profiles(id, display_name, created_at, updated_at)
       VALUES (?, ?, CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT)`,
      ["usr_rooms_stranger", "Pastor Impostor"],
    );
    const afterSignup = await listRoomCoordinators(admin, sql);
    expect(afterSignup.candidates.map((item) => item.id))
      .not.toContain("usr_rooms_stranger");
  });

  it("approves a pending Firebase request that retains a source unit assignment", async () => {
    const reservationId = "rrsv_pending_imported_assignment";
    await sql.run(
      `INSERT INTO rooms_reservations
        (id, display_name_snapshot, booking_date, starts_at, ends_at, original_ends_at,
         requested_resource_types, purpose, status, source, legacy_firestore_id)
       VALUES (?, ?, '2026-08-01'::DATE, '2026-08-01T20:30:00Z'::TIMESTAMPTZ,
               '2026-08-01T21:00:00Z'::TIMESTAMPTZ, '2026-08-01T21:00:00Z'::TIMESTAMPTZ,
               ?::TEXT[], 'meeting', 'pending_legacy', 'firebase_import', ?)`,
      [reservationId, "Legacy Assigned Member", ["room"], "firebase-pending-assigned-1"],
    );
    await sql.run(
      `INSERT INTO rooms_reservation_allocations
        (id, reservation_id, resource_unit_id, resource_type, starts_at, ends_at)
       VALUES (?, ?, 'room-1', 'room', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP + INTERVAL '30 minutes')`,
      ["ralc_pending_imported_assignment", reservationId],
    );
    await sql.run(
      "UPDATE partner_sessions SET authentication_method = 'passkey' WHERE id = ?",
      [ids.sessionAdmin],
    );

    const approved = await approveLegacyRoomReservation(admin, reservationId, sql);

    expect(approved).toEqual({
      id: reservationId,
      status: "confirmed",
      allocations: [{ type: "room", unitId: "room-1" }],
    });
    const allocation = await sql.get<{ id: string; resource_unit_id: string; active: boolean }>(
      `SELECT id, resource_unit_id, active
         FROM rooms_reservation_allocations
        WHERE reservation_id = ? AND resource_type = 'room'`,
      [reservationId],
    );
    expect(allocation).toEqual({
      id: "ralc_pending_imported_assignment",
      resource_unit_id: "room-1",
      active: true,
    });
    const auditRow = await sql.get<{ before_json: { pendingAllocations: Array<{ unitId: string }> } }>(
      "SELECT before_json FROM rooms_audit_events WHERE resource_id = ? AND action = 'legacy_reservation_approved'",
      [reservationId],
    );
    expect(auditRow?.before_json.pendingAllocations).toEqual([{ type: "room", unitId: "room-1" }]);
  });

  it("keeps notes and management data out of the public room-only TV snapshot", async () => {
    const managed = await createManagedRoomReservation(admin, {
      date: "2026-08-01",
      start: "12:30",
      end: "13:30",
      resourceType: "room",
      purpose: "other",
      purposeDetails: "Private purpose details",
      privateNote: "Coordinator-only pastoral note",
      ownerUserId: ids.member,
    }, sql);
    const management = await getRoomsManagementSnapshot(admin, "2026-08-01", sql);
    expect(management.reservations.find((item) => item.id === managed.id)?.privateNote)
      .toBe("Coordinator-only pastoral note");
    expect(management.members.find((item) => item.id === ids.member)).toEqual({
      id: ids.member,
      displayName: "Brother Anthony Smith",
    });
    expect(management.members[0]).not.toHaveProperty("username");
    const coordinatorLive = await getRoomsCoordinatorLiveProjection(admin, "2026-08-01", sql);
    const liveReservation = coordinatorLive.reservations.find((item) => item.id === managed.id);
    expect(liveReservation).toMatchObject({
      displayName: "Brother Anthony Smith",
      purposeLabel: "Other",
      status: "confirmed",
    });
    expect(liveReservation).not.toHaveProperty("purpose");
    expect(JSON.stringify(coordinatorLive)).not.toMatch(/pastoral|Private purpose|privateNote|members|email|phone/i);
    const memberSnapshot = await getRoomsSnapshot(member, "2026-08-01", sql);
    expect(memberSnapshot.myReservations.some((item) => item.id === managed.id)).toBe(true);

    const tv = await getPublicRoomTvSnapshot("2026-08-01", sql);
    const item = tv.reservations.find((reservation) => reservation.start === "12:30");
    expect(item).toEqual({
      unitId: "room-1",
      start: "12:30",
      end: "13:30",
      status: "reserved",
      name: "Reserved",
      purpose: "Reserved",
    });
    expect(JSON.stringify(tv)).not.toMatch(/pastoral|Private purpose|ownerUserId|tv-\d/i);

    await createRoomReservation(member, {
      date: "2026-08-01",
      start: "14:00",
      end: "14:30",
      resourceType: "whiteboard",
      purpose: "meeting",
    }, sql);
    await createRoomReservation(member, {
      date: "2026-08-01",
      start: "14:30",
      end: "15:00",
      resourceType: "tv",
      purpose: "group",
    }, sql);
    await sql.run(
      `INSERT INTO rooms_schedule_blocks
        (id, booking_date, starts_at, ends_at, block_type, label)
       VALUES (?, '2026-08-01'::DATE, '2026-08-01T18:00:00-07',
               '2026-08-01T18:30:00-07', 'maintenance', 'Equipment check')`,
      ["rblk_public_projection"],
    );

    const projection = await getPublicRoomsProjection("2026-08-01", sql);
    expect(projection.units.find((unit) => unit.id === "wb-1")?.features).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ key: "whiteboard_size", label: "Large" }),
        expect.objectContaining({ key: "podium", label: "Matching podium" }),
      ]),
    );
    expect(projection.services).toEqual(expect.arrayContaining([
      { start: "15:00", end: "16:00", label: "Afternoon service" },
      { start: "20:00", end: "21:00", label: "Evening service" },
    ]));
    expect(projection.closures).toEqual([
      { start: "18:00", end: "18:30", label: "Unavailable" },
    ]);
    expect(projection.reservations.map((item) => item.allocation.resourceType))
      .toEqual(expect.arrayContaining(["room", "whiteboard", "tv"]));
    expect(JSON.stringify(projection)).not.toMatch(/Brother Anthony|Private purpose|pastoral|purposeDetails/i);
  });

  it("enforces the coordinator live projection's priority-or-day-of guard in the service", async () => {
    const originalPriority = process.env.ROOMS_PRIORITY_WORKFLOWS_ENABLED;
    const originalDayOf = process.env.ROOMS_DAY_OF_ENHANCEMENTS_ENABLED;
    try {
      delete process.env.ROOMS_PRIORITY_WORKFLOWS_ENABLED;
      delete process.env.ROOMS_DAY_OF_ENHANCEMENTS_ENABLED;
      await expect(getRoomsCoordinatorLiveProjection(admin, "2026-08-01", sql))
        .rejects.toMatchObject({ code: "not_found", status: 404 });

      process.env.ROOMS_PRIORITY_WORKFLOWS_ENABLED = "true";
      await expect(getRoomsCoordinatorLiveProjection(admin, "2026-08-01", sql)).resolves.toMatchObject({ date: "2026-08-01" });

      delete process.env.ROOMS_PRIORITY_WORKFLOWS_ENABLED;
      process.env.ROOMS_DAY_OF_ENHANCEMENTS_ENABLED = "true";
      await expect(getRoomsCoordinatorLiveProjection(admin, "2026-08-01", sql)).resolves.toMatchObject({ date: "2026-08-01" });
    } finally {
      if (originalPriority === undefined) delete process.env.ROOMS_PRIORITY_WORKFLOWS_ENABLED;
      else process.env.ROOMS_PRIORITY_WORKFLOWS_ENABLED = originalPriority;
      if (originalDayOf === undefined) delete process.env.ROOMS_DAY_OF_ENHANCEMENTS_ENABLED;
      else process.env.ROOMS_DAY_OF_ENHANCEMENTS_ENABLED = originalDayOf;
    }
  });

  it("allows unlimited bookings per member while preserving capacity", async () => {
    for (let index = 0; index < 4; index += 1) {
      await createRoomReservation(limited, {
        date: "2026-08-04",
        start: "10:00",
        end: "10:30",
        resourceType: "whiteboard",
        purpose: "meeting",
      }, sql);
    }
    await expect(createRoomReservation(limited, {
      date: "2026-08-04",
      start: "10:30",
      end: "11:00",
      resourceType: "whiteboard",
      purpose: "meeting",
    }, sql)).resolves.toMatchObject({ status: "confirmed", assignment: { resourceType: "whiteboard" } });
  });

  it("serializes simultaneous last-room requests so only one client wins", async () => {
    for (const bookingActor of [member, other, limited]) {
      await createRoomReservation(bookingActor, {
        date: "2026-08-01",
        start: "16:00",
        end: "17:00",
        resourceType: "room",
        purpose: "meeting",
      }, sql);
    }

    const attempts = await Promise.allSettled([
      createRoomReservation(requester, {
        date: "2026-08-01",
        start: "16:00",
        end: "17:00",
        resourceType: "room",
        purpose: "contact",
      }, sql),
      createRoomReservation(admin, {
        date: "2026-08-01",
        start: "16:00",
        end: "17:00",
        resourceType: "room",
        purpose: "group",
      }, sql),
    ]);

    expect(attempts.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    const rejected = attempts.find((result) => result.status === "rejected");
    expect(rejected).toMatchObject({
      status: "rejected",
      reason: { code: "no_continuous_availability", status: 409 },
    });
    const active = await sql.get<{ count: number }>(
      `SELECT COUNT(*)::INTEGER AS count
         FROM rooms_reservation_allocations
        WHERE resource_type = 'room' AND active
          AND starts_at < '2026-08-02T00:00:00Z'::timestamptz
          AND ends_at > '2026-08-01T23:00:00Z'::timestamptz`,
    );
    expect(Number(active?.count)).toBe(4);
  });

  it("returns the longest shorter ending when no unit is continuously open", async () => {
    for (let unit = 1; unit <= 4; unit += 1) {
      await createManagedRoomReservation(admin, {
        date: "2026-08-04",
        start: "11:00",
        end: "12:00",
        resourceType: "room",
        unitIds: { room: `room-${unit}` },
        displayName: `Managed hold ${unit}`,
        purpose: "blocked",
      }, sql);
    }
    try {
      await createRoomReservation(requester, {
        date: "2026-08-04",
        start: "10:00",
        end: "12:00",
        resourceType: "room",
        purpose: "meeting",
      }, sql);
      throw new Error("Expected continuous availability to fail.");
    } catch (error) {
      expect(error).toBeInstanceOf(RoomsDataError);
      expect(error).toMatchObject({
        code: "no_continuous_availability",
        status: 409,
        details: { suggestedEnd: "11:00" },
      });
    }
  });

  it("honors a preferred numbered unit and never silently substitutes it", async () => {
    const preferred = await createRoomReservation(requester, {
      date: "2026-08-04",
      start: "22:00",
      end: "22:30",
      resourceType: "room",
      preferredUnitId: "room-4",
      purpose: "meeting",
    }, sql);
    expect(preferred.assignment.unitId).toBe("room-4");
    await expect(createRoomReservation(member, {
      date: "2026-08-04",
      start: "22:00",
      end: "22:30",
      resourceType: "room",
      preferredUnitId: "room-4",
      purpose: "meeting",
    }, sql)).rejects.toMatchObject({
      code: "preferred_unit_unavailable",
      status: 409,
      details: { preferredUnitId: "room-4" },
    });
  });

  it("rejects coordinator closures before capacity assignment", async () => {
    await sql.run(
      `INSERT INTO rooms_schedule_blocks
        (id, booking_date, starts_at, ends_at, block_type, label)
       VALUES (?, '2026-08-04'::DATE, '2026-08-04T12:00:00-07',
               '2026-08-04T13:00:00-07', 'closure', 'Floor cleaning')`,
      ["rblk_service_test"],
    );
    await expect(createRoomReservation(requester, {
      date: "2026-08-04",
      start: "12:00",
      end: "12:30",
      resourceType: "room",
      purpose: "meeting",
    }, sql)).rejects.toMatchObject({ code: "schedule_blocked", status: 409 });
  });

  it("advances one priority/FIFO waitlist offer after a concurrent opening", async () => {
    const date = "2026-08-04";
    const start = "22:00";
    const end = "22:30";
    const holds = [];
    for (const [unit, label] of [["tv-1", "TV hold one"], ["tv-2", "TV hold two"], ["tv-3", "TV hold three"]] as const) {
      holds.push(await createManagedRoomReservation(admin, {
        date, start, end, resourceType: "tv", unitIds: { tv: unit },
        displayName: label, purpose: "blocked",
      }, sql));
    }
    const memberEntry = (await joinRoomWaitlist(member, {
      date, start, end, resourceType: "tv", purpose: "meeting",
    }, sql)).entry;
    const otherEntry = (await joinRoomWaitlist(other, {
      date, start, end, resourceType: "tv", purpose: "group",
    }, sql)).entry;
    const requesterEntry = (await joinRoomWaitlist(requester, {
      date, start, end, resourceType: "tv", purpose: "contact",
    }, sql)).entry;
    const before = await listRoomWaitlist(member, sql);
    expect(before.entries.find((entry) => entry.id === memberEntry.id)).toMatchObject({ priorityLevel: 3, status: "waiting" });

    await cancelRoomReservation(admin, holds[0]!.id, { manager: true }, sql);
    const memberAfter = await listRoomWaitlist(member, sql);
    const otherAfter = await listRoomWaitlist(other, sql);
    const requesterAfter = await listRoomWaitlist(requester, sql);
    expect(memberAfter.entries.find((entry) => entry.id === memberEntry.id)?.status).toBe("waiting");
    expect(otherAfter.entries.find((entry) => entry.id === otherEntry.id)?.status).toBe("waiting");
    expect(requesterAfter.entries.find((entry) => entry.id === requesterEntry.id)).toMatchObject({ status: "offered" });
    expect(requesterAfter.entries.find((entry) => entry.id === requesterEntry.id)?.offer).toMatchObject({ state: "pending", resourceType: "tv" });

    const offerId = requesterAfter.entries.find((entry) => entry.id === requesterEntry.id)?.offer?.id;
    expect(offerId).toBeTruthy();
    const claimed = await claimRoomWaitlistOffer(requester, offerId, sql);
    expect(claimed.reservationId).toMatch(/^rrsv_/);
    const claimedAgain = await listRoomWaitlist(requester, sql);
    expect(claimedAgain.entries.find((entry) => entry.id === requesterEntry.id)).toMatchObject({ status: "claimed", offer: null });

    // The next opening is still one exact capacity; only one pending offer is
    // permitted even when callers race.
    await cancelRoomReservation(admin, holds[1]!.id, { manager: true }, sql);
    await sql.transaction((tx) => advanceRoomWaitlistForOpening(tx, {
      date, start, end, resourceType: "tv",
    }));
    const pending = await sql.get<{ count: number }>(
      `SELECT COUNT(*)::INTEGER AS count
         FROM rooms_waitlist_offers
        WHERE booking_date = ?::DATE AND resource_type = ? AND state = 'pending'
          AND starts_at = ((?::DATE + ?::TIME) AT TIME ZONE 'America/Los_Angeles')
          AND ends_at = ((?::DATE + ?::TIME) AT TIME ZONE 'America/Los_Angeles')`,
      [date, "tv", date, start, date, end],
    );
    expect(Number(pending?.count)).toBe(1);
  });

  it("rejects a waitlist preference that is not an active unit of that resource", async () => {
    await expect(joinRoomWaitlist(member, {
      date: "2026-08-04",
      start: "22:00",
      end: "22:30",
      resourceType: "room",
      preferredUnitId: "does-not-exist",
      purpose: "meeting",
    }, sql)).rejects.toMatchObject({
      code: "invalid_request",
      status: 400,
    });
  });

  it("keeps restoration precedence until expiry, then advances the queued member", async () => {
    const date = "2026-08-04";
    const start = "21:00";
    const end = "21:30";
    const source = await createManagedRoomReservation(admin, {
      date, start, end, resourceType: "tv", unitIds: { tv: "tv-1" },
      displayName: "Restoration source", purpose: "blocked",
    }, sql);
    await cancelRoomReservation(admin, source.id, { manager: true }, sql);
    await sql.run(
      `INSERT INTO rooms_waitlist_entries
        (id, user_id, booking_date, starts_at, ends_at, resource_type, purpose, priority_level)
       VALUES (?, ?,
         ?::DATE, ((?::DATE + ?::TIME) AT TIME ZONE 'America/Los_Angeles'),
         ((?::DATE + ?::TIME) AT TIME ZONE 'America/Los_Angeles'), 'tv', 'contact', 1)`,
      ["rwl_restoration_precedence", ids.member, date, date, start, date, end],
    );
    await sql.run(
      `INSERT INTO rooms_restoration_holds
        (id, source_reservation_id, displaced_user_id, booking_date, starts_at, ends_at,
         resource_type, resource_unit_id, purpose, expires_at)
       VALUES (?, ?, ?, ?::DATE,
         ((?::DATE + ?::TIME) AT TIME ZONE 'America/Los_Angeles'),
         ((?::DATE + ?::TIME) AT TIME ZONE 'America/Los_Angeles'),
         'tv', 'tv-1', 'contact', ?::TIMESTAMPTZ)`,
      ["rhld_precedence", source.id, ids.other, date, date, start, date, end, "2026-08-04T14:00:00.000Z"],
    );
    const blocked = await sql.transaction((tx) => advanceRoomWaitlistForOpening(tx, {
      date, start, end, resourceType: "tv",
    }));
    expect(blocked).toBeNull();
    expect((await listRoomWaitlist(member, sql)).entries.find((entry) => entry.id === "rwl_restoration_precedence")?.status).toBe("waiting");

    const expired = await expireDueRoomRestorationHolds(sql, new Date("2026-08-04T14:01:00.000Z"));
    expect(expired.expired).toBe(1);
    expect((await listRoomWaitlist(member, sql)).entries.find((entry) => entry.id === "rwl_restoration_precedence")?.status).toBe("offered");
  });

  it("creates one pending offer when opening advancement calls race", async () => {
    const date = "2026-08-04";
    const start = "10:00";
    const end = "10:30";
    const holds = [];
    for (const unit of ["tv-1", "tv-2", "tv-3"] as const) {
      holds.push(await createManagedRoomReservation(admin, {
        date, start, end, resourceType: "tv", unitIds: { tv: unit },
        displayName: `Concurrent opening ${unit}`, purpose: "blocked",
      }, sql));
    }
    await joinRoomWaitlist(member, { date, start, end, resourceType: "tv", purpose: "meeting" }, sql);
    await sql.run(
      `UPDATE rooms_reservations
          SET status = 'cancelled', cancelled_at = CURRENT_TIMESTAMP,
              cancelled_by_user_id = ?
        WHERE id = ?`,
      [ids.admin, holds[0]!.id],
    );
    const attempts = await Promise.allSettled([
      sql.transaction((tx) => advanceRoomWaitlistForOpening(tx, {
        date, start, end, resourceType: "tv",
      })),
      sql.transaction((tx) => advanceRoomWaitlistForOpening(tx, {
        date, start, end, resourceType: "tv",
      })),
    ]);
    expect(attempts.filter((attempt) => attempt.status === "fulfilled")).toHaveLength(2);
    expect(attempts
      .filter((attempt): attempt is PromiseFulfilledResult<{ offerId: string; notificationIds: string[] } | null> => attempt.status === "fulfilled")
      .filter((attempt) => attempt.value !== null)).toHaveLength(1);
    const pending = await sql.get<{ count: number }>(
      `SELECT COUNT(*)::INTEGER AS count
         FROM rooms_waitlist_offers
        WHERE booking_date = ?::DATE AND resource_type = ? AND state = 'pending'
          AND starts_at = ((?::DATE + ?::TIME) AT TIME ZONE 'America/Los_Angeles')
          AND ends_at = ((?::DATE + ?::TIME) AT TIME ZONE 'America/Los_Angeles')`,
      [date, "tv", date, start, date, end],
    );
    expect(Number(pending?.count)).toBe(1);
  });

  it("retains two distinct releases while the first offer is pending", async () => {
    const date = "2026-08-04";
    const start = "10:30";
    const end = "11:00";
    const holds = [];
    for (const unit of ["tv-1", "tv-2", "tv-3"] as const) {
      holds.push(await createManagedRoomReservation(admin, {
        date, start, end, resourceType: "tv", unitIds: { tv: unit },
        displayName: `Two-release hold ${unit}`, purpose: "blocked",
      }, sql));
    }
    const first = (await joinRoomWaitlist(member, { date, start, end, resourceType: "tv", purpose: "meeting" }, sql)).entry;
    const second = (await joinRoomWaitlist(other, { date, start, end, resourceType: "tv", purpose: "group" }, sql)).entry;

    await cancelRoomReservation(admin, holds[0]!.id, { manager: true }, sql);
    await cancelRoomReservation(admin, holds[1]!.id, { manager: true }, sql);
    const firstView = await listRoomWaitlist(member, sql);
    const secondView = await listRoomWaitlist(other, sql);
    const firstOffer = firstView.entries.find((entry) => entry.id === first.id)?.offer?.id
      ?? secondView.entries.find((entry) => entry.id === second.id)?.offer?.id;
    expect(firstOffer).toBeTruthy();
    const firstOwner = firstView.entries.find((entry) => entry.offer?.id === firstOffer)?.id === first.id ? member : other;
    const claimed = await claimRoomWaitlistOffer(firstOwner, firstOffer, sql);
    expect(claimed.reservationId).toMatch(/^rrsv_/);

    const afterFirstClaim = await listRoomWaitlist(firstOwner === member ? other : member, sql);
    const nextEntry = afterFirstClaim.entries.find((entry) => entry.id === (firstOwner === member ? second.id : first.id));
    expect(nextEntry?.status).toBe("offered");
    expect(nextEntry?.offer?.state).toBe("pending");
    const pending = await sql.get<{ count: number }>(
      `SELECT COUNT(*)::INTEGER AS count
         FROM rooms_waitlist_offers
        WHERE booking_date = ?::DATE AND resource_type = ? AND state = 'pending'
          AND starts_at = ((?::DATE + ?::TIME) AT TIME ZONE 'America/Los_Angeles')
          AND ends_at = ((?::DATE + ?::TIME) AT TIME ZONE 'America/Los_Angeles')`,
      [date, "tv", date, start, date, end],
    );
    expect(Number(pending?.count)).toBe(1);
  });

  it("handles pass, withdrawal, expiry, and concurrent claims without duplicating a reservation", async () => {
    const date = "2026-08-04";
    const start = "18:00";
    const end = "18:30";
    const holds = [];
    for (const unit of ["wb-1", "wb-2", "wb-3", "wb-4", "wb-5"] as const) {
      holds.push(await createManagedRoomReservation(admin, {
        date, start, end, resourceType: "whiteboard", unitIds: { whiteboard: unit },
        displayName: `Waitlist hold ${unit}`, purpose: "blocked",
      }, sql));
    }
    vi.setSystemTime(new Date("2026-07-31T19:00:00.000Z"));
    const memberEntry = (await joinRoomWaitlist(member, { date, start, end, resourceType: "whiteboard", purpose: "meeting" }, sql)).entry;
    vi.setSystemTime(new Date("2026-07-31T18:59:00.000Z"));
    const otherEntry = (await joinRoomWaitlist(other, { date, start, end, resourceType: "whiteboard", purpose: "group" }, sql)).entry;
    vi.setSystemTime(new Date("2026-07-31T19:01:00.000Z"));
    const requesterEntry = (await joinRoomWaitlist(requester, { date, start, end, resourceType: "whiteboard", purpose: "study-member" }, sql)).entry;
    vi.setSystemTime(new Date("2026-07-31T19:00:00.000Z"));
    setRoomsPushSenderForTests(async () => { throw new Error("push down"); });

    // Release one board, pass its offer, and verify the entry returns to waiting.
    await cancelRoomReservation(admin, holds[0]!.id, { manager: true }, sql);
    let listed = await listRoomWaitlist(member, sql);
    const firstOffer = listed.entries.find((entry) => entry.id === memberEntry.id)?.offer?.id;
    expect(firstOffer).toBeTruthy();
    await passRoomWaitlistOffer(member, firstOffer, sql);
    expect((await listRoomWaitlist(member, sql)).entries.find((entry) => entry.id === memberEntry.id)?.status).toBe("waiting");

    // The next release lets the next FIFO member withdraw a live offer.
    await cancelRoomReservation(admin, holds[1]!.id, { manager: true }, sql);
    listed = await listRoomWaitlist(other, sql);
    const second = listed.entries.find((entry) => entry.id === otherEntry.id);
    const secondOffer = second?.offer?.id;
    expect(secondOffer).toBeTruthy();
    const failedPush = await sql.get<{ outcome: string }>(
      `SELECT delivery.outcome
         FROM rooms_notification_deliveries delivery
         JOIN rooms_notifications notification ON notification.id = delivery.notification_id
        WHERE delivery.channel = 'push' AND notification.waitlist_offer_id = ?`,
      [secondOffer],
    );
    expect(failedPush?.outcome).toBe("failed");
    await withdrawRoomWaitlist(other, otherEntry.id, sql);
    expect((await listRoomWaitlist(other, sql)).entries.find((entry) => entry.id === otherEntry.id)?.status).toBe("withdrawn");

    // Two claims race the same row; one commits the reservation and one sees a
    // resolved offer. The push failure above is post-commit and cannot alter it.
    await cancelRoomReservation(admin, holds[2]!.id, { manager: true }, sql);
    const otherOffer = (await listRoomWaitlist(requester, sql)).entries.find((entry) => entry.id === requesterEntry.id)?.offer?.id;
    expect(otherOffer).toBeTruthy();
    const claims = await Promise.allSettled([
      claimRoomWaitlistOffer(requester, otherOffer, sql),
      claimRoomWaitlistOffer(requester, otherOffer, sql),
    ]);
    expect(claims.filter((claim) => claim.status === "fulfilled")).toHaveLength(1);
    expect(claims.filter((claim) => claim.status === "rejected")).toHaveLength(1);

    // A separate opening expires through the cron sweep and advances the next
    // waiting member even though push delivery remains unavailable.
    const expiryStart = "21:30";
    const expiryEnd = "22:00";
    const expiryHolds = [];
    for (const unit of ["tv-1", "tv-2", "tv-3"] as const) {
      expiryHolds.push(await createManagedRoomReservation(admin, {
        date, start: expiryStart, end: expiryEnd, resourceType: "tv", unitIds: { tv: unit },
        displayName: `Expiry hold ${unit}`, purpose: "blocked",
      }, sql));
    }
    const expiryEntry = (await joinRoomWaitlist(requester, { date, start: expiryStart, end: expiryEnd, resourceType: "tv", purpose: "meeting" }, sql)).entry;
    await cancelRoomReservation(admin, expiryHolds[0]!.id, { manager: true }, sql);
    const expiringOffer = (await listRoomWaitlist(requester, sql)).entries.find((entry) => entry.id === expiryEntry.id)?.offer?.id;
    expect(expiringOffer).toBeTruthy();
    const expiryNow = new Date("2026-08-04T15:00:00.000Z");
    vi.setSystemTime(expiryNow);
    const expiryRace = await Promise.allSettled([
      claimRoomWaitlistOffer(requester, expiringOffer, sql),
      processRoomWaitlist(sql, { now: expiryNow }),
    ]);
    expect(expiryRace.filter((attempt) => attempt.status === "fulfilled")).toHaveLength(1);
    expect((await listRoomWaitlist(requester, sql)).entries.find((entry) => entry.id === expiryEntry.id)?.status).toBe("waiting");
    setRoomsPushSenderForTests(null);
  });
});
