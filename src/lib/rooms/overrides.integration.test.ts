import { PGlite, type Transaction } from "@electric-sql/pglite";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { setPartnerDbForTests, type PartnerSql, type SqlRunResult } from "@/lib/partner/db";
import type { PartnerActor } from "@/lib/partner/types";

import { setRoomsPushSenderForTests } from "./notifications";
import {
  appealRoomOverrideDecision,
  claimRoomRestorationHold,
  decideRoomOverrideAppeal,
  decideRoomOverrideRequest,
  findRoomOverrideAlternatives,
  getRoomOverrideRecord,
  getRoomOverrideRecovery,
  liftRoomOverrideSuspension,
  listRoomOverrideQueue,
  listRoomRestorationHolds,
  reclassifyRoomOverridePriority,
  respondToRoomReplacementOffer,
  submitRoomOverrideRequest,
  suspendRoomOverridePrivileges,
} from "./overrides";
import { cancelRoomReservation, createManagedRoomReservation, createRoomReservation } from "./service";
import { joinRoomWaitlist, listRoomWaitlist } from "./waitlist";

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
  admin: "usr_ovr_admin",
  admin2: "usr_ovr_admin2",
  coordinator: "usr_ovr_coordinator",
  coordinator2: "usr_ovr_coordinator2",
  owner: "usr_ovr_owner",
  requester: "usr_ovr_requester",
  rival: "usr_ovr_rival",
  bystander: "usr_ovr_bystander",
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
    isAppAdmin: admin,
    ageGroupIds: [],
    managedGroupIds: [],
    managedUnitIds: [],
    capabilities: {} as PartnerActor["capabilities"],
  };
}

const admin = actor(ids.admin, "Pastor Admin Person", true);
const admin2 = actor(ids.admin2, "Pastor Second Admin", true);
const coordinator = actor(ids.coordinator, "Brother Coordinator Kim", false);
const coordinator2 = actor(ids.coordinator2, "Sister Coordinator Park", false);
const owner = actor(ids.owner, "Brother Owner Lee", false);
const requester = actor(ids.requester, "Sister Requesting Cho", false);
const rival = actor(ids.rival, "Brother Rival Han", false);
const bystander = actor(ids.bystander, "Sister Bystander Yoo", false);

const BASE_TIME = "2026-07-31T19:00:00.000Z";

const roomsEnvNames = [
  "STUDY_ROOMS_ENABLED",
  "ROOMS_MEMBER_BOOKING_ENABLED",
  "ROOMS_PRIORITY_WORKFLOWS_ENABLED",
  "ROOMS_PRIORITY_WORKFLOW_ENABLED",
  "ROOMS_PRIORITY_ENABLED",
  "STUDY_ROOMS_PRIORITY_WORKFLOWS_ENABLED",
] as const;
const originalEnv = Object.fromEntries(
  roomsEnvNames.map((name) => [name, process.env[name]]),
) as Record<(typeof roomsEnvNames)[number], string | undefined>;

function enableRoomsFlags(): void {
  process.env.STUDY_ROOMS_ENABLED = "true";
  process.env.ROOMS_MEMBER_BOOKING_ENABLED = "true";
  process.env.ROOMS_PRIORITY_WORKFLOWS_ENABLED = "true";
  delete process.env.ROOMS_PRIORITY_WORKFLOW_ENABLED;
  delete process.env.ROOMS_PRIORITY_ENABLED;
  delete process.env.STUDY_ROOMS_PRIORITY_WORKFLOWS_ENABLED;
}

const GOOD_REASON = "Scheduled study needs this exact room and time.";
const GOOD_SLOT_REASON = "The attendee can only meet during this window.";

const ALL_ROOMS = ["room-1", "room-2", "room-3", "room-4"];
const LARGE_BOARDS = ["wb-1", "wb-2", "wb-3"];

describe.sequential("Study Rooms priority override engine", () => {
  let database: PGlite;
  let sql: PGliteRoomsSql;

  async function versionOf(reservationId: string): Promise<number> {
    const row = await sql.get<Row>(
      "SELECT version FROM rooms_reservations WHERE id = ?",
      [reservationId],
    );
    return Number(row?.version);
  }

  async function unitOf(reservationId: string): Promise<string | null> {
    const row = await sql.get<Row>(
      `SELECT resource_unit_id FROM rooms_reservation_allocations
        WHERE reservation_id = ? AND active`,
      [reservationId],
    );
    return row ? String(row.resource_unit_id) : null;
  }

  async function windowOf(reservationId: string) {
    return sql.get<Row>(
      `SELECT status,
              to_char(starts_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS start_time,
              to_char(ends_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS end_time
         FROM rooms_reservations WHERE id = ?`,
      [reservationId],
    );
  }

  /** A confirmed member reservation someone else may contest. */
  async function contested(input: {
    date: string;
    start: string;
    end: string;
    resourceType?: string;
    purpose?: string;
    ownerUserId?: string;
    preferredUnitId?: string;
    purposeDetails?: string;
  }) {
    const created = await createManagedRoomReservation(admin, {
      date: input.date,
      start: input.start,
      end: input.end,
      resourceType: input.resourceType ?? "room",
      purpose: input.purpose ?? "group",
      purposeDetails: input.purposeDetails,
      ownerUserId: input.ownerUserId ?? ids.owner,
      preferredUnitId: input.preferredUnitId,
    }, sql);
    return { id: created.id, version: await versionOf(created.id) };
  }

  /**
   * Occupy every equivalent unit except the contested one. The engine refuses a
   * shortening or a cancellation whenever an equivalent unit is still free, so a
   * test about those resolutions has to take the easy answers off the table
   * first — exactly as reality would.
   */
  async function occupyOthers(
    date: string,
    start: string,
    end: string,
    units: readonly string[],
    keep: string,
    resourceType = "room",
  ) {
    for (const unitId of units) {
      if (unitId === keep) continue;
      await createManagedRoomReservation(admin, {
        date,
        start,
        end,
        resourceType,
        purpose: "blocked",
        displayName: `Hold ${unitId}`,
        preferredUnitId: unitId,
      }, sql);
    }
  }

  async function submitFor(
    submitter: PartnerActor,
    targetId: string,
    targetVersion: number,
    extra: Record<string, unknown> = {},
  ) {
    return submitRoomOverrideRequest(submitter, {
      targetReservationId: targetId,
      targetReservationVersion: targetVersion,
      purpose: "contact",
      operationalReason: GOOD_REASON,
      slotReason: GOOD_SLOT_REASON,
      alternativesChecked: true,
      ...extra,
    }, sql);
  }

  beforeAll(async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(BASE_TIME));
    enableRoomsFlags();
    process.env.ROOMS_ENCRYPTION_KEY_V1 = Buffer.alloc(32, 7).toString("base64");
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
      [ids.admin, "Pastor Admin Person", "pastor"],
      [ids.admin2, "Pastor Second Admin", "pastor"],
      [ids.coordinator, "Brother Coordinator Kim", "brother"],
      [ids.coordinator2, "Sister Coordinator Park", "sister"],
      [ids.owner, "Brother Owner Lee", "brother"],
      [ids.requester, "Sister Requesting Cho", "sister"],
      [ids.rival, "Brother Rival Han", "brother"],
      [ids.bystander, "Sister Bystander Yoo", "sister"],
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
      await database.query(
        `INSERT INTO partner_module_grants(id, user_id, module) VALUES ($1, $2, 'rooms')`,
        [`mgt_${id}`, id],
      );
    }
    for (const adminId of [ids.admin, ids.admin2]) {
      await database.query(
        `INSERT INTO partner_global_role_appointments(id, user_id, role, started_at)
         VALUES ($1, $2, 'app_admin', '2026-01-01T00:00:00Z')`,
        [`gra_${adminId}`, adminId],
      );
    }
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
    for (const [id, userId] of [
      ["rcor_ovr_1", ids.coordinator],
      ["rcor_ovr_2", ids.coordinator2],
    ] as const) {
      await database.query(
        `INSERT INTO rooms_coordinator_appointments(id, user_id, appointed_by_user_id)
         VALUES ($1, $2, $3)`,
        [id, userId, ids.admin],
      );
    }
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

  it("derives priority on the server and refuses to displace non-member rows", async () => {
    const hold = await createManagedRoomReservation(admin, {
      date: "2026-08-01",
      start: "10:00",
      end: "10:30",
      resourceType: "room",
      purpose: "blocked",
      displayName: "Maintenance hold",
      preferredUnitId: "room-1",
    }, sql);
    await expect(submitFor(requester, hold.id, await versionOf(hold.id)))
      .rejects.toMatchObject({ code: "target_not_displaceable", status: 409 });

    const target = await contested({
      date: "2026-08-01",
      start: "10:30",
      end: "11:00",
      purpose: "meeting",
      preferredUnitId: "room-1",
    });
    const request = await submitFor(requester, target.id, target.version);
    // Contact is 1, Meeting is 3 — both derived from the purpose, never sent.
    expect(request.priorityLevel).toBe(1);
    expect(request.targetPriorityLevel).toBe(3);
    expect(request.requesterUserId).toBe(ids.requester);

    const record = await getRoomOverrideRecord(coordinator, request.id, sql);
    expect(record.request.priorityLevel).toBe(1);
  });

  it("shows equivalent units and nearby times before the override form", async () => {
    const target = await contested({
      date: "2026-08-01",
      start: "11:00",
      end: "12:00",
      resourceType: "whiteboard",
      preferredUnitId: "wb-1",
    });
    const alternatives = await findRoomOverrideAlternatives(requester, {
      targetReservationId: target.id,
    }, sql);
    expect(alternatives.target.unitId).toBe("wb-1");
    expect(alternatives.target.displaceable).toBe(true);
    // wb-1 is Large with a matching podium; only the other Large boards match.
    expect(alternatives.equivalentUnits.map((unit) => unit.id).sort())
      .toEqual(["wb-2", "wb-3"]);
    expect(alternatives.nearbyTimes.length).toBeGreaterThan(0);
  });

  it("approves a higher-priority request with an equivalent same-time move", async () => {
    const target = await contested({
      date: "2026-08-01",
      start: "12:00",
      end: "13:00",
      resourceType: "whiteboard",
      preferredUnitId: "wb-1",
    });
    const request = await submitFor(requester, target.id, target.version);
    const decision = await decideRoomOverrideRequest(coordinator, request.id, {
      outcome: "approve",
      resolution: "equivalent_move",
    }, sql);

    expect(decision.outcome).toBe("approved");
    expect(decision.resolution).toBe("equivalent_move");
    // The displaced member keeps their time, on an equivalent board.
    expect(["wb-2", "wb-3"]).toContain(await unitOf(target.id));
    expect(await unitOf(decision.createdReservationId!)).toBe("wb-1");
    expect(String((await windowOf(target.id))?.status)).toBe("confirmed");
  });

  it("refuses a shortening while an equivalent unit is still free", async () => {
    const target = await contested({
      date: "2026-08-01",
      start: "13:00",
      end: "14:00",
      preferredUnitId: "room-1",
    });
    const request = await submitFor(requester, target.id, target.version, {
      requestedStart: "13:30",
      requestedEnd: "14:00",
    });
    // Rooms 2-4 are open, so nobody has to lose any of their booking.
    for (const resolution of ["shortening", "cancellation", "replacement_offer"]) {
      await expect(decideRoomOverrideRequest(coordinator, request.id, {
        outcome: "approve",
        resolution,
        replacementUnitId: "room-2",
        replacementStart: "13:00",
        replacementEnd: "14:00",
      }, sql)).rejects.toMatchObject({ code: "equivalent_move_available", status: 409 });
    }
    expect(String((await windowOf(target.id))?.status)).toBe("confirmed");
  });

  it("refuses a cancellation when a useful shortening would do", async () => {
    await occupyOthers("2026-08-01", "16:00", "17:00", ALL_ROOMS, "room-1");
    const target = await contested({
      date: "2026-08-01",
      start: "16:00",
      end: "17:00",
      preferredUnitId: "room-1",
    });
    const request = await submitFor(requester, target.id, target.version, {
      requestedStart: "16:30",
      requestedEnd: "17:00",
    });
    await expect(decideRoomOverrideRequest(coordinator, request.id, {
      outcome: "approve",
      resolution: "cancellation",
    }, sql)).rejects.toMatchObject({
      code: "shortening_sufficient",
      status: 409,
      details: { shortenTo: "16:30" },
    });

    // The shortening itself is allowed, and gives up only the requested window.
    const decision = await decideRoomOverrideRequest(coordinator, request.id, {
      outcome: "approve",
      resolution: "shortening",
    }, sql);
    expect(decision.resolution).toBe("shortening");
    expect(decision.winnerStart).toBe("16:30");
    const kept = await windowOf(target.id);
    expect(String(kept?.end_time)).toBe("16:30");
    expect(String(kept?.status)).toBe("confirmed");
    expect(await unitOf(decision.createdReservationId!)).toBe("room-1");
  });

  it("allows a cancellation when neither a move nor a shortening can help", async () => {
    await occupyOthers("2026-08-01", "17:00", "17:30", ALL_ROOMS, "room-1");
    const target = await contested({
      date: "2026-08-01",
      start: "17:00",
      end: "17:30",
      preferredUnitId: "room-1",
    });
    // The requester needs the whole slot, so shortening leaves nothing usable.
    const request = await submitFor(requester, target.id, target.version);
    const decision = await decideRoomOverrideRequest(coordinator, request.id, {
      outcome: "approve",
      resolution: "cancellation",
      note: "Higher priority contact study confirmed.",
    }, sql);

    expect(String((await windowOf(target.id))?.status)).toBe("cancelled");
    expect(await unitOf(decision.createdReservationId!)).toBe("room-1");
    const winner = await sql.get<Row>(
      "SELECT owner_user_id, purpose FROM rooms_reservations WHERE id = ?",
      [decision.createdReservationId!],
    );
    expect(String(winner?.owner_user_id)).toBe(ids.requester);
    expect(String(winner?.purpose)).toBe("contact");
  });

  it("requires an exceptional need in writing before displacing equal priority", async () => {
    await occupyOthers("2026-08-01", "18:00", "18:30", ALL_ROOMS, "room-1");
    const target = await contested({
      date: "2026-08-01",
      start: "18:00",
      end: "18:30",
      purpose: "meeting",
      preferredUnitId: "room-1",
    });
    const request = await submitFor(requester, target.id, target.version, {
      purpose: "meeting",
    });
    await expect(decideRoomOverrideRequest(coordinator, request.id, {
      outcome: "approve",
      resolution: "cancellation",
    }, sql)).rejects.toMatchObject({ code: "exceptional_need_required", status: 400 });

    const decision = await decideRoomOverrideRequest(coordinator, request.id, {
      outcome: "approve",
      resolution: "cancellation",
      exceptionalNeed: true,
      exceptionalJustification: "The visiting minister is only available in this hour.",
    }, sql);
    const stored = await sql.get<Row>(
      `SELECT equal_priority, exceptional_need, exceptional_justification
         FROM rooms_override_decisions WHERE id = ?`,
      [decision.decisionId],
    );
    expect(stored?.equal_priority).toBe(true);
    expect(stored?.exceptional_need).toBe(true);
    expect(String(stored?.exceptional_justification)).toContain("visiting minister");
  });

  it("never lets a lower-priority request displace, but allows a decline", async () => {
    const target = await contested({
      date: "2026-08-01",
      start: "18:30",
      end: "19:00",
      purpose: "contact",
      preferredUnitId: "room-1",
    });
    const request = await submitFor(requester, target.id, target.version, {
      purpose: "group",
    });
    await expect(decideRoomOverrideRequest(coordinator, request.id, {
      outcome: "approve",
      resolution: "cancellation",
    }, sql)).rejects.toMatchObject({
      code: "lower_priority_cannot_displace",
      status: 409,
    });

    const declined = await decideRoomOverrideRequest(coordinator, request.id, {
      outcome: "decline",
      note: "Contact study outranks a group study.",
    }, sql);
    expect(declined.outcome).toBe("declined");
    expect(String((await windowOf(target.id))?.status)).toBe("confirmed");
  });

  it("compares every live competing request and defers to the higher priority", async () => {
    await occupyOthers("2026-08-01", "19:00", "19:30", ALL_ROOMS, "room-1");
    const target = await contested({
      date: "2026-08-01",
      start: "19:00",
      end: "19:30",
      preferredUnitId: "room-1",
    });
    const strong = await submitFor(requester, target.id, target.version, {
      purpose: "contact",
    });
    const weak = await submitFor(rival, target.id, target.version, {
      purpose: "meeting",
    });

    await expect(decideRoomOverrideRequest(coordinator, weak.id, {
      outcome: "approve",
      resolution: "cancellation",
    }, sql)).rejects.toMatchObject({
      code: "higher_priority_request_pending",
      status: 409,
      details: { requestId: strong.id },
    });

    const decision = await decideRoomOverrideRequest(coordinator, strong.id, {
      outcome: "approve",
      resolution: "cancellation",
    }, sql);
    expect(decision.comparedRequestIds).toContain(weak.id);
    const stored = await sql.get<Row>(
      "SELECT comparison_json FROM rooms_override_decisions WHERE id = ?",
      [decision.decisionId],
    );
    const comparison = stored?.comparison_json as { competing: Array<{ requestId: string }> };
    expect(comparison.competing.map((item) => item.requestId)).toContain(weak.id);
  });

  it("forbids every coordinator who would benefit from the outcome", async () => {
    const target = await contested({
      date: "2026-08-01",
      start: "21:00",
      end: "21:30",
      ownerUserId: ids.coordinator2,
      preferredUnitId: "room-1",
    });
    // The coordinator asking for the slot cannot also grant it.
    const own = await submitFor(coordinator, target.id, target.version);
    await expect(decideRoomOverrideRequest(coordinator, own.id, {
      outcome: "approve",
      resolution: "cancellation",
    }, sql)).rejects.toMatchObject({
      code: "self_review_forbidden",
      status: 403,
      details: { benefit: "requester" },
    });
    // Neither can the coordinator whose own reservation would be displaced.
    await expect(decideRoomOverrideRequest(coordinator2, own.id, {
      outcome: "approve",
      resolution: "cancellation",
    }, sql)).rejects.toMatchObject({
      code: "self_review_forbidden",
      status: 403,
      details: { benefit: "displaced_owner" },
    });
    // ...and that same owner cannot quietly reclassify the request instead.
    await expect(reclassifyRoomOverridePriority(coordinator2, own.id, {
      correctedPurpose: "other",
      reason: "Trying to weaken a request against my own booking.",
    }, sql)).rejects.toMatchObject({
      code: "self_review_forbidden",
      status: 403,
      details: { benefit: "displaced_owner" },
    });
    // A coordinator who filed on another member's behalf is equally conflicted.
    const onBehalf = await submitRoomOverrideRequest(coordinator, {
      targetReservationId: target.id,
      targetReservationVersion: target.version,
      requestedForUserId: ids.requester,
      purpose: "contact",
      operationalReason: GOOD_REASON,
      slotReason: GOOD_SLOT_REASON,
      alternativesChecked: true,
    }, sql);
    expect(onBehalf.onBehalfOf).toBe(true);
    await expect(decideRoomOverrideRequest(coordinator, onBehalf.id, {
      outcome: "approve",
      resolution: "cancellation",
    }, sql)).rejects.toMatchObject({
      code: "self_review_forbidden",
      details: { benefit: "submitter" },
    });
    expect(String((await windowOf(target.id))?.status)).toBe("confirmed");
  });

  it("stops a coordinator who is waiting on the same capacity from deciding", async () => {
    const target = await contested({
      date: "2026-08-01",
      start: "22:00",
      end: "22:30",
      preferredUnitId: "room-4",
    });
    // The coordinator wants this slot too, through their own live request.
    await submitFor(coordinator, target.id, target.version);
    const competitor = await submitFor(rival, target.id, target.version, {
      purpose: "new-member",
    });

    await expect(decideRoomOverrideRequest(coordinator, competitor.id, {
      outcome: "approve",
      resolution: "cancellation",
    }, sql)).rejects.toMatchObject({
      code: "self_review_forbidden",
      status: 403,
      details: { benefit: "competing_requester" },
    });
    // A coordinator with nothing at stake may still decide it.
    await expect(decideRoomOverrideRequest(coordinator2, competitor.id, {
      outcome: "decline",
      note: "Withdrawn after discussion.",
    }, sql)).resolves.toMatchObject({ outcome: "declined" });
  });

  it("refuses to displace a reservation that changed after the request", async () => {
    const target = await contested({
      date: "2026-08-01",
      start: "22:30",
      end: "23:00",
      preferredUnitId: "room-1",
    });
    const request = await submitFor(requester, target.id, target.version);
    // The owner ends early, so the captured version is now stale.
    await sql.run(
      `UPDATE rooms_reservations
          SET ends_at = ((booking_date + '22:45'::TIME) AT TIME ZONE 'America/Los_Angeles'),
              version = version + 1
        WHERE id = ?`,
      [target.id],
    );

    await expect(decideRoomOverrideRequest(coordinator, request.id, {
      outcome: "approve",
      resolution: "cancellation",
    }, sql)).rejects.toMatchObject({
      code: "reservation_version_conflict",
      status: 409,
    });
    expect(String((await windowOf(target.id))?.status)).toBe("confirmed");
    const created = await sql.get<Row>(
      "SELECT COUNT(*)::INTEGER AS count FROM rooms_override_decisions WHERE request_id = ?",
      [request.id],
    );
    expect(Number(created?.count)).toBe(0);
  });

  it("lets exactly one of two concurrent decisions take the same capacity", async () => {
    await occupyOthers("2026-08-04", "16:00", "16:30", ALL_ROOMS, "room-1");
    const target = await contested({
      date: "2026-08-04",
      start: "16:00",
      end: "16:30",
      preferredUnitId: "room-1",
    });
    const first = await submitFor(requester, target.id, target.version);
    const second = await submitFor(rival, target.id, target.version);

    const attempts = await Promise.allSettled([
      decideRoomOverrideRequest(coordinator, first.id, {
        outcome: "approve",
        resolution: "cancellation",
      }, sql),
      decideRoomOverrideRequest(coordinator2, second.id, {
        outcome: "approve",
        resolution: "cancellation",
      }, sql),
    ]);

    expect(attempts.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    const active = await sql.get<Row>(
      `SELECT COUNT(*)::INTEGER AS count
         FROM rooms_reservation_allocations allocation
        WHERE allocation.active AND allocation.resource_unit_id = 'room-1'
          AND allocation.starts_at < '2026-08-04T23:30:00Z'::TIMESTAMPTZ
          AND allocation.ends_at > '2026-08-04T23:00:00Z'::TIMESTAMPTZ`,
    );
    expect(Number(active?.count)).toBe(1);
  });

  it("closes the override window once the reservation has started", async () => {
    await occupyOthers("2026-08-04", "18:30", "19:00", ALL_ROOMS, "room-1");
    const target = await contested({
      date: "2026-08-04",
      start: "18:30",
      end: "19:00",
      preferredUnitId: "room-1",
    });
    const request = await submitFor(requester, target.id, target.version);

    // 18:30 in Las Vegas is exactly the start of the slot.
    vi.setSystemTime(new Date("2026-08-05T01:30:00.000Z"));
    await expect(decideRoomOverrideRequest(coordinator, request.id, {
      outcome: "approve",
      resolution: "cancellation",
    }, sql)).rejects.toMatchObject({ code: "override_window_closed", status: 409 });
    expect(String((await windowOf(target.id))?.status)).toBe("confirmed");

    // Declining a stale request afterwards is housekeeping and stays allowed.
    await expect(decideRoomOverrideRequest(coordinator, request.id, {
      outcome: "decline",
      note: "The slot has already begun.",
    }, sql)).resolves.toMatchObject({ outcome: "declined" });
  });

  it("marks a last-minute decision and records a push failure without rolling back", async () => {
    await occupyOthers("2026-08-04", "17:00", "17:30", ALL_ROOMS, "room-1");
    const target = await contested({
      date: "2026-08-04",
      start: "17:00",
      end: "17:30",
      preferredUnitId: "room-1",
    });
    const request = await submitFor(requester, target.id, target.version);
    // One hour before the slot: inside the window, but not yet started.
    vi.setSystemTime(new Date("2026-08-04T23:00:00.000Z"));
    setRoomsPushSenderForTests(async () => {
      throw Object.assign(new Error("subscription gone"), { code: "gone" });
    });

    const decision = await decideRoomOverrideRequest(coordinator, request.id, {
      outcome: "approve",
      resolution: "cancellation",
    }, sql);

    expect(decision.lastMinute).toBe(true);
    // The override is permanent even though every push failed.
    expect(String((await windowOf(target.id))?.status)).toBe("cancelled");
    const deliveries = await sql.all<Row>(
      `SELECT delivery.outcome, delivery.failure_code, delivery.channel
         FROM rooms_notification_deliveries delivery
         JOIN rooms_notifications notification ON notification.id = delivery.notification_id
        WHERE notification.decision_id = ?
        ORDER BY delivery.channel`,
      [decision.decisionId],
    );
    expect(deliveries.filter((row) => row.channel === "push")
      .every((row) => row.outcome === "failed" && row.failure_code === "gone")).toBe(true);
    expect(deliveries.some((row) => row.channel === "in_app" && row.outcome === "recorded")).toBe(true);

    const queue = await listRoomOverrideQueue(coordinator, sql);
    expect(queue.pushFailures.some((failure) => failure.outcome === "failed")).toBe(true);
  });

  it("tells the displaced member the category and abbreviated name, never the reasons", async () => {
    await occupyOthers("2026-08-04", "18:00", "18:30", ALL_ROOMS, "room-1");
    const target = await contested({
      date: "2026-08-04",
      start: "18:00",
      end: "18:30",
      preferredUnitId: "room-1",
    });
    const request = await submitFor(requester, target.id, target.version, {
      operationalReason: "The contact can only study before the evening service.",
      slotReason: "This is the only quiet room free before that service.",
    });
    const decision = await decideRoomOverrideRequest(coordinator, request.id, {
      outcome: "approve",
      resolution: "cancellation",
    }, sql);

    const notice = await sql.get<Row>(
      `SELECT priority_category, requester_public_name, body_json
         FROM rooms_notifications
        WHERE user_id = ? AND decision_id = ?`,
      [ids.owner, decision.decisionId],
    );
    expect(String(notice?.priority_category)).toBe("Contact study");
    expect(String(notice?.requester_public_name)).toBe("Requesting C.");
    expect(JSON.stringify(notice)).not.toMatch(/evening service|quiet room/i);

    // Audit evidence carries ids and categories, never the free text.
    const auditRows = await sql.all<Row>(
      `SELECT before_json, after_json, reason FROM rooms_audit_events
        WHERE resource_id = ? ORDER BY created_at, id`,
      [request.id],
    );
    expect(auditRows.length).toBeGreaterThan(0);
    expect(JSON.stringify(auditRows)).not.toMatch(/evening service|quiet room/i);
  });

  it("holds the returned slot for the displaced member alone, then releases it", async () => {
    await occupyOthers("2026-08-04", "19:00", "19:30", ALL_ROOMS, "room-1");
    const target = await contested({
      date: "2026-08-04",
      start: "19:00",
      end: "19:30",
      preferredUnitId: "room-1",
      purposeDetails: "Weekly group study",
    });
    const request = await submitFor(requester, target.id, target.version);
    const decision = await decideRoomOverrideRequest(coordinator, request.id, {
      outcome: "approve",
      resolution: "cancellation",
    }, sql);

    await cancelRoomReservation(requester, decision.createdReservationId!, {}, sql);

    const holds = await listRoomRestorationHolds(owner, sql);
    const hold = holds.holds.find((item) => item.start === "19:00");
    expect(hold).toMatchObject({ state: "open", unitId: "room-1", purpose: "group" });

    // Nobody else may take the slot the displaced member was told to come back
    // for, even though the reservation on it is gone.
    await expect(createRoomReservation(bystander, {
      date: "2026-08-04",
      start: "19:00",
      end: "19:30",
      resourceType: "room",
      purpose: "group",
    }, sql)).rejects.toMatchObject({ code: "no_continuous_availability", status: 409 });

    const claimed = await claimRoomRestorationHold(owner, hold!.id, sql);
    expect(claimed).toMatchObject({ state: "claimed", unitId: "room-1", start: "19:00" });
    const restored = await sql.get<Row>(
      "SELECT owner_user_id, purpose FROM rooms_reservations WHERE id = ?",
      [claimed.reservationId],
    );
    expect(String(restored?.owner_user_id)).toBe(ids.owner);
    expect(String(restored?.purpose)).toBe("group");
  });

  it("expires a restoration hold after fifteen minutes and frees the slot", async () => {
    await occupyOthers("2026-08-04", "21:30", "22:00", ALL_ROOMS, "room-1");
    const target = await contested({
      date: "2026-08-04",
      start: "21:30",
      end: "22:00",
      preferredUnitId: "room-1",
    });
    const request = await submitFor(requester, target.id, target.version);
    const decision = await decideRoomOverrideRequest(coordinator, request.id, {
      outcome: "approve",
      resolution: "cancellation",
    }, sql);
    await cancelRoomReservation(requester, decision.createdReservationId!, {}, sql);

    const holds = await listRoomRestorationHolds(owner, sql);
    const hold = holds.holds.find((item) => item.start === "21:30" && item.state === "open");
    expect(hold).toBeDefined();
    await joinRoomWaitlist(bystander, {
      date: "2026-08-04",
      start: "21:30",
      end: "22:00",
      resourceType: "room",
      purpose: "meeting",
    }, sql);

    vi.setSystemTime(new Date(Date.now() + 16 * 60 * 1000));
    await expect(claimRoomRestorationHold(owner, hold!.id, sql))
      .rejects.toMatchObject({ code: "restoration_expired", status: 409 });
    const after = await sql.get<Row>(
      "SELECT state FROM rooms_restoration_holds WHERE id = ?",
      [hold!.id],
    );
    expect(String(after?.state)).toBe("expired");
    // The late claim path expires the hold and advances the ordinary queue in
    // this same locked transaction; a cron race reaches the same state.
    expect((await listRoomWaitlist(bystander, sql)).entries[0]).toMatchObject({ status: "offered", offer: { state: "pending" } });
  });

  it("offers recovery with equivalent resources, nearby times, and the original purpose", async () => {
    const recovery = await getRoomOverrideRecovery(owner, sql);
    expect(recovery.displacements.length).toBeGreaterThan(0);
    const first = recovery.displacements[0];
    expect(first.prefill.purpose).toBeDefined();
    expect(first.prefill.purposeLabel).toBeTruthy();
    expect(Array.isArray(first.nearbyTimes)).toBe(true);
    expect(recovery.displacements.some((item) => item.nearbyTimes.length > 0)).toBe(true);
    expect(JSON.stringify(recovery)).not.toMatch(/operationalReason|slotReason/);
  });

  it("keeps both classifications when a coordinator corrects a priority", async () => {
    const target = await contested({
      date: "2026-08-04",
      start: "21:00",
      end: "21:30",
      preferredUnitId: "room-1",
    });
    const request = await submitFor(requester, target.id, target.version, {
      purpose: "contact",
    });
    const corrected = await reclassifyRoomOverridePriority(coordinator, request.id, {
      correctedPurpose: "meeting",
      reason: "This was filed as a contact study but it is a department meeting.",
    }, sql);

    expect(corrected.originalPriorityLevel).toBe(1);
    expect(corrected.effectivePriorityLevel).toBe(3);
    const record = await getRoomOverrideRecord(coordinator, request.id, sql);
    // The original classification is preserved alongside the correction.
    expect(record.request.priorityLevel).toBe(1);
    expect(record.request.effectivePriorityLevel).toBe(3);
    expect(record.reclassifications).toHaveLength(1);
    expect(record.reclassifications[0]).toMatchObject({
      originalPurpose: "contact",
      originalPriorityLevel: 1,
      correctedPurpose: "meeting",
      correctedPriorityLevel: 3,
    });
    const notice = await sql.get<Row>(
      `SELECT kind FROM rooms_notifications
        WHERE user_id = ? AND request_id = ? AND kind = 'priority_reclassified'`,
      [ids.requester, request.id],
    );
    expect(notice).toBeDefined();
  });

  it("allows one appeal only, needs new information, and reverses when it is safe", async () => {
    await occupyOthers("2026-08-04", "22:00", "22:30", ALL_ROOMS, "room-1");
    const target = await contested({
      date: "2026-08-04",
      start: "22:00",
      end: "22:30",
      preferredUnitId: "room-1",
    });
    const request = await submitFor(requester, target.id, target.version);
    const decision = await decideRoomOverrideRequest(coordinator, request.id, {
      outcome: "approve",
      resolution: "cancellation",
    }, sql);

    await expect(appealRoomOverrideDecision(owner, request.id, {
      newInformation: "too short",
    }, sql)).rejects.toMatchObject({ code: "invalid_request" });

    const appeal = await appealRoomOverrideDecision(owner, request.id, {
      newInformation: "The contact study was moved to another day entirely.",
    }, sql);
    await expect(appealRoomOverrideDecision(owner, request.id, {
      newInformation: "Another completely separate new fact arrived today.",
    }, sql)).rejects.toMatchObject({ code: "appeal_already_filed", status: 409 });

    // A disinterested administrator may reverse, because the slot is still free.
    await expect(decideRoomOverrideAppeal(admin, appeal.id, { outcome: "reverse" }, sql))
      .resolves.toMatchObject({ status: "reversed" });
    const restoredTarget = await windowOf(target.id);
    expect(String(restoredTarget?.status)).toBe("confirmed");
    expect(String(restoredTarget?.start_time)).toBe("22:00");
    expect(String(restoredTarget?.end_time)).toBe("22:30");
    expect(await unitOf(target.id)).toBe("room-1");
    expect(String((await windowOf(decision.createdReservationId!))?.status)).toBe("cancelled");
  });

  it("stops an administrator from deciding an appeal they filed themselves", async () => {
    const target = await contested({
      date: "2026-08-01",
      start: "11:00",
      end: "11:30",
      purpose: "contact",
      preferredUnitId: "room-3",
    });
    // The administrator wants the slot personally and is outranked.
    const request = await submitFor(admin2, target.id, target.version, {
      purpose: "group",
    });
    await decideRoomOverrideRequest(coordinator, request.id, {
      outcome: "decline",
      note: "Contact study outranks this request.",
    }, sql);
    const appeal = await appealRoomOverrideDecision(admin2, request.id, {
      newInformation: "The group study now has a genuine scheduling conflict.",
    }, sql);

    await expect(decideRoomOverrideAppeal(admin2, appeal.id, { outcome: "reverse" }, sql))
      .rejects.toMatchObject({
        code: "self_review_forbidden",
        status: 403,
        details: { benefit: "requester" },
      });
    // A disinterested administrator may decide it.
    const decided = await decideRoomOverrideAppeal(admin, appeal.id, {
      outcome: "reverse",
      note: "A declined request needs a fresh coordinator decision.",
    }, sql);
    expect(decided.status).toBe("reversal_blocked");
    expect(decided.blockedCode).toBe("decline_requires_new_decision");
  });

  it("stops the protected reservation's own owner from deciding the appeal", async () => {
    const target = await contested({
      date: "2026-08-01",
      start: "19:30",
      end: "20:00",
      purpose: "contact",
      ownerUserId: ids.admin2,
      preferredUnitId: "room-4",
    });
    const request = await submitFor(requester, target.id, target.version, {
      purpose: "group",
    });
    // A declined decision records no displaced owner, so the protected owner has
    // to be resolved from the reservation itself.
    await decideRoomOverrideRequest(coordinator, request.id, {
      outcome: "decline",
      note: "Outranked by the existing contact study.",
    }, sql);
    const appeal = await appealRoomOverrideDecision(requester, request.id, {
      newInformation: "The contact study on that slot has since been cancelled.",
    }, sql);

    await expect(decideRoomOverrideAppeal(admin2, appeal.id, { outcome: "uphold" }, sql))
      .rejects.toMatchObject({
        code: "self_review_forbidden",
        status: 403,
        details: { benefit: "target_owner" },
      });
    await expect(decideRoomOverrideAppeal(admin, appeal.id, { outcome: "uphold" }, sql))
      .resolves.toMatchObject({ status: "upheld" });
  });

  it("records a reversal as blocked when the original slot is no longer free", async () => {
    await occupyOthers("2026-08-01", "14:00", "14:30", ALL_ROOMS, "room-2");
    const target = await contested({
      date: "2026-08-01",
      start: "14:00",
      end: "14:30",
      preferredUnitId: "room-2",
    });
    const request = await submitFor(requester, target.id, target.version);
    const decision = await decideRoomOverrideRequest(coordinator, request.id, {
      outcome: "approve",
      resolution: "cancellation",
    }, sql);
    const appeal = await appealRoomOverrideDecision(owner, request.id, {
      newInformation: "The displaced group study still needs this exact room.",
    }, sql);

    // Somebody else takes the freed unit before the appeal is heard, so the
    // reversal can no longer be applied without a conflict.
    await sql.run(
      `UPDATE rooms_reservations SET status = 'cancelled', cancelled_at = CURRENT_TIMESTAMP,
              cancelled_by_user_id = ?, version = version + 1
        WHERE id = ?`,
      [ids.admin, decision.createdReservationId!],
    );
    await createManagedRoomReservation(admin, {
      date: "2026-08-01",
      start: "14:00",
      end: "14:30",
      resourceType: "room",
      purpose: "blocked",
      displayName: "Later hold",
      preferredUnitId: "room-2",
    }, sql);

    const outcome = await decideRoomOverrideAppeal(admin, appeal.id, {
      outcome: "reverse",
      note: "Reversal is no longer conflict-safe.",
    }, sql);
    expect(outcome.status).toBe("reversal_blocked");
    expect(String((await windowOf(target.id))?.status)).toBe("cancelled");
  });

  it("moves nobody until the owner accepts a non-equivalent replacement", async () => {
    await occupyOthers("2026-08-04", "10:00", "10:30", LARGE_BOARDS, "wb-1", "whiteboard");
    const target = await contested({
      date: "2026-08-04",
      start: "10:00",
      end: "10:30",
      resourceType: "whiteboard",
      preferredUnitId: "wb-1",
    });
    const request = await submitFor(requester, target.id, target.version);

    // A replacement must at least be the same kind of resource.
    await expect(decideRoomOverrideRequest(coordinator, request.id, {
      outcome: "approve",
      resolution: "replacement_offer",
      replacementUnitId: "room-2",
      replacementStart: "11:00",
      replacementEnd: "11:30",
    }, sql)).rejects.toMatchObject({ code: "replacement_type_mismatch", status: 409 });

    const offered = await decideRoomOverrideRequest(coordinator, request.id, {
      outcome: "approve",
      resolution: "replacement_offer",
      replacementUnitId: "wb-4",
      replacementStart: "11:00",
      replacementEnd: "11:30",
    }, sql);

    expect(offered.outcome).toBe("offered");
    expect(await unitOf(target.id)).toBe("wb-1");

    // Refusal ends the offer but never vetoes a later audited resolution.
    await respondToRoomReplacementOffer(owner, offered.offerId!, { response: "refuse" }, sql);
    const reopened = await sql.get<Row>(
      "SELECT status FROM rooms_override_requests WHERE id = ?",
      [request.id],
    );
    expect(String(reopened?.status)).toBe("pending");

    // A 30-minute booking wanted in full cannot be usefully shortened.
    await expect(decideRoomOverrideRequest(coordinator, request.id, {
      outcome: "approve",
      resolution: "shortening",
    }, sql)).rejects.toMatchObject({ code: "shortening_not_useful", status: 409 });

    const cancelled = await decideRoomOverrideRequest(coordinator, request.id, {
      outcome: "approve",
      resolution: "cancellation",
    }, sql);
    expect(cancelled.outcome).toBe("approved");
  });

  it("retires an outstanding offer when the request is resolved another way", async () => {
    await occupyOthers("2026-08-04", "15:00", "15:30", LARGE_BOARDS, "wb-1", "whiteboard");
    const target = await contested({
      date: "2026-08-04",
      start: "15:00",
      end: "15:30",
      resourceType: "whiteboard",
      preferredUnitId: "wb-1",
    });
    const request = await submitFor(requester, target.id, target.version);
    const offered = await decideRoomOverrideRequest(coordinator, request.id, {
      outcome: "approve",
      resolution: "replacement_offer",
      replacementUnitId: "wb-4",
      replacementStart: "16:00",
      replacementEnd: "16:30",
    }, sql);

    await decideRoomOverrideRequest(coordinator, request.id, {
      outcome: "decline",
      note: "Resolved between the two members directly.",
    }, sql);

    const offer = await sql.get<Row>(
      "SELECT state FROM rooms_override_replacement_offers WHERE id = ?",
      [offered.offerId!],
    );
    expect(String(offer?.state)).toBe("superseded");
    // A late acceptance cannot revive a request that is already decided.
    await expect(respondToRoomReplacementOffer(owner, offered.offerId!, {
      response: "accept",
    }, sql)).rejects.toMatchObject({ code: "already_resolved", status: 409 });
    expect(await unitOf(target.id)).toBe("wb-1");
  });

  it("serializes a coordinator decision against a concurrent offer answer", async () => {
    await occupyOthers("2026-08-04", "12:00", "12:30", LARGE_BOARDS, "wb-1", "whiteboard");
    const target = await contested({
      date: "2026-08-04",
      start: "12:00",
      end: "12:30",
      resourceType: "whiteboard",
      preferredUnitId: "wb-1",
    });
    const request = await submitFor(requester, target.id, target.version);
    const offered = await decideRoomOverrideRequest(coordinator, request.id, {
      outcome: "approve",
      resolution: "replacement_offer",
      replacementUnitId: "wb-4",
      replacementStart: "13:00",
      replacementEnd: "13:30",
    }, sql);

    // The coordinator retires the offer while the owner is accepting it. Both
    // paths take the request lock first, so one simply waits for the other
    // instead of deadlocking, and exactly one of them wins.
    const attempts = await Promise.allSettled([
      respondToRoomReplacementOffer(owner, offered.offerId!, { response: "accept" }, sql),
      decideRoomOverrideRequest(coordinator, request.id, {
        outcome: "decline",
        note: "Settled between the members directly.",
      }, sql),
    ]);
    expect(attempts.filter((result) => result.status === "fulfilled").length)
      .toBeGreaterThanOrEqual(1);
    for (const attempt of attempts) {
      if (attempt.status === "rejected") {
        // A refusal is an honest conflict, never a deadlock surfaced as a 500.
        expect(String((attempt.reason as { code?: string }).code ?? ""))
          .toMatch(/already_resolved|already_decided/);
      }
    }
    const finalStatus = await sql.get<Row>(
      "SELECT status FROM rooms_override_requests WHERE id = ?",
      [request.id],
    );
    expect(["approved", "declined"]).toContain(String(finalStatus?.status));
  });

  it("tells a shortened member what they kept, not only what they lost", async () => {
    await occupyOthers("2026-08-04", "12:30", "13:30", ALL_ROOMS, "room-2");
    const target = await contested({
      date: "2026-08-04",
      start: "12:30",
      end: "13:30",
      preferredUnitId: "room-2",
    });
    const request = await submitFor(requester, target.id, target.version, {
      requestedStart: "13:00",
      requestedEnd: "13:30",
    });
    const decision = await decideRoomOverrideRequest(coordinator, request.id, {
      outcome: "approve",
      resolution: "shortening",
    }, sql);

    const notice = await sql.get<Row>(
      `SELECT body_json FROM rooms_notifications
        WHERE user_id = ? AND decision_id = ?`,
      [ids.owner, decision.decisionId],
    );
    const body = notice?.body_json as Record<string, unknown>;
    expect(body.resolution).toBe("shortening");
    expect(body.retainedStart).toBe("12:30");
    expect(body.retainedEnd).toBe("13:00");
    // Still no reasons or names in a member-facing body.
    expect(JSON.stringify(body)).not.toMatch(/reason|Requesting|Cho/i);
  });

  it("applies an accepted replacement in one transaction and reverses it whole", async () => {
    await occupyOthers("2026-08-01", "13:00", "13:30", LARGE_BOARDS, "wb-1", "whiteboard");
    const target = await contested({
      date: "2026-08-01",
      start: "13:00",
      end: "13:30",
      resourceType: "whiteboard",
      preferredUnitId: "wb-1",
    });
    const request = await submitFor(requester, target.id, target.version);
    const offered = await decideRoomOverrideRequest(coordinator, request.id, {
      outcome: "approve",
      resolution: "replacement_offer",
      replacementUnitId: "wb-4",
      replacementStart: "14:00",
      replacementEnd: "14:30",
    }, sql);

    const accepted = await respondToRoomReplacementOffer(
      owner,
      offered.offerId!,
      { response: "accept" },
      sql,
    );
    expect(accepted.state).toBe("accepted");
    expect(await unitOf(target.id)).toBe("wb-4");
    expect(String((await windowOf(target.id))?.start_time)).toBe("14:00");
    expect(await unitOf(accepted.createdReservationId!)).toBe("wb-1");

    // Reversing must put back the start, the end AND the unit — the acceptance
    // moved all three.
    const appeal = await appealRoomOverrideDecision(owner, request.id, {
      newInformation: "The replacement board turned out to be unusable that day.",
    }, sql);
    const reversed = await decideRoomOverrideAppeal(admin, appeal.id, {
      outcome: "reverse",
      note: "Restoring the original booking in full.",
    }, sql);
    expect(reversed.status).toBe("reversed");
    const restored = await windowOf(target.id);
    expect(String(restored?.status)).toBe("confirmed");
    expect(String(restored?.start_time)).toBe("13:00");
    expect(String(restored?.end_time)).toBe("13:30");
    expect(await unitOf(target.id)).toBe("wb-1");
  });

  it("lets administrators alone suspend override privileges, leaving booking alone", async () => {
    await expect(suspendRoomOverridePrivileges(coordinator, {
      userId: ids.rival,
      reason: "Repeated override requests with no operational need.",
      endsAt: "2026-08-31T00:00:00Z",
    }, sql)).rejects.toMatchObject({ code: "forbidden", status: 403 });

    const suspension = await suspendRoomOverridePrivileges(admin, {
      userId: ids.rival,
      reason: "Repeated override requests with no operational need.",
      endsAt: "2026-08-31T00:00:00Z",
    }, sql);

    const target = await contested({
      date: "2026-08-04",
      start: "14:00",
      end: "14:30",
      preferredUnitId: "room-1",
    });
    await expect(submitFor(rival, target.id, target.version))
      .rejects.toMatchObject({ code: "override_privileges_suspended", status: 403 });

    // Ordinary booking is untouched by a suspension.
    await expect(createRoomReservation(rival, {
      date: "2026-08-04",
      start: "14:00",
      end: "14:30",
      resourceType: "room",
      purpose: "group",
    }, sql)).resolves.toMatchObject({ status: "confirmed" });

    await liftRoomOverrideSuspension(admin, suspension.id, { reason: "Reviewed" }, sql);
    await expect(submitFor(rival, target.id, target.version))
      .resolves.toMatchObject({ priorityLevel: 1 });
  });

  it("lets a lapsed suspension end by itself and never blocks the next one", async () => {
    const first = await suspendRoomOverridePrivileges(admin, {
      userId: ids.bystander,
      reason: "A short suspension that is left to run its own course.",
      endsAt: "2026-07-31T20:00:00Z",
    }, sql);

    // Once its window passes the member is free again...
    vi.setSystemTime(new Date("2026-07-31T21:00:00.000Z"));
    const target = await contested({
      date: "2026-08-01",
      start: "12:00",
      end: "12:30",
      preferredUnitId: "room-2",
    });
    await expect(submitFor(bystander, target.id, target.version))
      .resolves.toMatchObject({ priorityLevel: 1 });

    // ...and a fresh suspension is still possible, which a lifted_at-only test
    // would have blocked forever.
    const second = await suspendRoomOverridePrivileges(admin, {
      userId: ids.bystander,
      reason: "A second suspension after the first one simply ran out.",
      endsAt: "2026-08-31T00:00:00Z",
    }, sql);
    expect(second.id).not.toBe(first.id);
    const closed = await sql.get<Row>(
      "SELECT expired_at FROM rooms_override_suspensions WHERE id = ?",
      [first.id],
    );
    expect(closed?.expired_at).toBeTruthy();
    await liftRoomOverrideSuspension(admin, second.id, { reason: "Reviewed" }, sql);
  });

  it("rejects a reason that carries a phone number, an email, or a contact name", async () => {
    const target = await contested({
      date: "2026-08-04",
      start: "15:00",
      end: "15:30",
      preferredUnitId: "room-1",
    });
    for (const operationalReason of [
      "Please call the contact on 702-555-0134 before the study.",
      "Send the details to contact.person@example.com beforehand.",
      "Brother Anthony asked for this exact room again.",
      "The study with Grace Nakamura needs this room.",
    ]) {
      await expect(submitFor(requester, target.id, target.version, { operationalReason }))
        .rejects.toMatchObject({ code: "sensitive_content", status: 400 });
    }
    const stored = await sql.get<Row>(
      "SELECT COUNT(*)::INTEGER AS count FROM rooms_override_requests WHERE target_reservation_id = ?",
      [target.id],
    );
    expect(Number(stored?.count)).toBe(0);
  });

  it("requires the alternatives confirmation and a Rooms-approved member on behalf", async () => {
    const target = await contested({
      date: "2026-08-04",
      start: "22:30",
      end: "23:00",
      preferredUnitId: "room-1",
    });
    await expect(submitRoomOverrideRequest(requester, {
      targetReservationId: target.id,
      targetReservationVersion: target.version,
      purpose: "contact",
      operationalReason: GOOD_REASON,
      slotReason: GOOD_SLOT_REASON,
      alternativesChecked: false,
    }, sql)).rejects.toMatchObject({ code: "alternatives_not_confirmed" });

    // An ordinary member may not file for somebody else.
    await expect(submitRoomOverrideRequest(bystander, {
      targetReservationId: target.id,
      targetReservationVersion: target.version,
      requestedForUserId: ids.requester,
      purpose: "contact",
      operationalReason: GOOD_REASON,
      slotReason: GOOD_SLOT_REASON,
      alternativesChecked: true,
    }, sql)).rejects.toMatchObject({ code: "forbidden", status: 403 });

    // A requested window has to sit inside the reservation being contested.
    await expect(submitFor(requester, target.id, target.version, {
      requestedStart: "22:00",
      requestedEnd: "23:00",
    })).rejects.toMatchObject({ code: "invalid_request" });
  });

  it("hides every priority endpoint while the child flag is off", async () => {
    const target = await contested({
      date: "2026-08-04",
      start: "11:30",
      end: "12:00",
      preferredUnitId: "room-2",
    });
    const request = await submitFor(requester, target.id, target.version);

    // Near-miss variable names must do nothing at all.
    delete process.env.ROOMS_PRIORITY_WORKFLOWS_ENABLED;
    process.env.ROOMS_PRIORITY_WORKFLOW_ENABLED = "true";
    process.env.ROOMS_PRIORITY_ENABLED = "true";
    process.env.STUDY_ROOMS_PRIORITY_WORKFLOWS_ENABLED = "true";
    try {
      for (const call of [
        () => submitFor(requester, target.id, target.version),
        () => findRoomOverrideAlternatives(requester, { targetReservationId: target.id }, sql),
        () => decideRoomOverrideRequest(coordinator, request.id, {
          outcome: "decline",
        }, sql),
        () => reclassifyRoomOverridePriority(coordinator, request.id, {
          correctedPurpose: "meeting",
          reason: "A reason long enough to be accepted normally.",
        }, sql),
        () => appealRoomOverrideDecision(owner, request.id, {
          newInformation: "A new fact long enough to be accepted normally.",
        }, sql),
        () => listRoomOverrideQueue(coordinator, sql),
        () => listRoomRestorationHolds(owner, sql),
        () => getRoomOverrideRecovery(owner, sql),
        () => suspendRoomOverridePrivileges(admin, {
          userId: ids.rival,
          reason: "A reason long enough to be accepted normally.",
          endsAt: "2026-08-31T00:00:00Z",
        }, sql),
      ]) {
        await expect(call()).rejects.toMatchObject({ code: "not_found", status: 404 });
      }

      // The release switch outranks an enabled child flag.
      process.env.ROOMS_PRIORITY_WORKFLOWS_ENABLED = "true";
      process.env.STUDY_ROOMS_ENABLED = "false";
      await expect(listRoomOverrideQueue(coordinator, sql))
        .rejects.toMatchObject({ code: "not_found", status: 404 });
    } finally {
      enableRoomsFlags();
    }
  });

  it("keeps the permanent record append-only", async () => {
    const decision = await sql.get<Row>(
      "SELECT id FROM rooms_override_decisions ORDER BY created_at LIMIT 1",
    );
    await expect(sql.run(
      "UPDATE rooms_override_decisions SET decision_note = 'rewritten' WHERE id = ?",
      [String(decision?.id)],
    )).rejects.toThrow(/append-only/i);
    await expect(sql.run(
      "DELETE FROM rooms_override_decisions WHERE id = ?",
      [String(decision?.id)],
    )).rejects.toThrow(/append-only/i);

    const request = await sql.get<Row>(
      "SELECT id FROM rooms_override_requests WHERE status = 'pending' ORDER BY submitted_at LIMIT 1",
    );
    await expect(sql.run(
      "UPDATE rooms_override_requests SET operational_reason = 'rewritten evidence here' WHERE id = ?",
      [String(request?.id)],
    )).rejects.toThrow(/immutable/i);
    await expect(sql.run(
      "DELETE FROM rooms_override_requests WHERE id = ?",
      [String(request?.id)],
    )).rejects.toThrow(/permanent/i);

    // A decided request is frozen outright, not merely status-locked.
    const decided = await sql.get<Row>(
      "SELECT id FROM rooms_override_requests WHERE status = 'declined' LIMIT 1",
    );
    await expect(sql.run(
      "UPDATE rooms_override_requests SET effective_priority_level = 4 WHERE id = ?",
      [String(decided?.id)],
    )).rejects.toThrow(/already decided/i);
  });
});
