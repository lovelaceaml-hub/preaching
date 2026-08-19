import { PGlite, type Transaction } from "@electric-sql/pglite";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { setPartnerDbForTests, type PartnerSql, type SqlRunResult } from "@/lib/partner/db";
import type { PartnerActor } from "@/lib/partner/types";

import { assignUnit, unitIsOpenForWindow } from "./internals";
import {
  createRoomsManualHold,
  endRoomsManualHold,
  getRoomsConsoleMap,
  getRoomsConsoleQueues,
  getRoomsConsoleSummary,
  getRoomsManualHold,
  listRoomsConsoleMembers,
  listRoomsManualHolds,
  processRoomsWaitlistNow,
  resolveRoomsPushFailure,
  retryRoomsPushDelivery,
  revokeRoomsTransferAsCoordinator,
  updateRoomsConsoleReservation,
} from "./console";
import { getPublicRoomsProjection, getPublicRoomTvSnapshot, getRoomsSnapshot } from "./service";
import { recordRoomNotification, setRoomsPushSenderForTests } from "./notifications";
import { createManagedRoomReservation } from "./service";
import { findRoomOverrideAlternatives } from "./overrides";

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

/** Section 7's lock contract includes the new hold and delivery row locks. */
class RecordingSql implements PartnerSql {
  readonly dialect = "postgres" as const;

  constructor(
    private readonly inner: PartnerSql,
    readonly locks: string[],
  ) {}

  private note(query: string): void {
    if (!query.includes("FOR UPDATE")) return;
    if (query.includes("rooms_reservations")) this.locks.push("row-lock:reservation");
    else if (query.includes("rooms_resource_holds")) this.locks.push("row-lock:hold");
    else if (query.includes("rooms_notification_deliveries")) this.locks.push("row-lock:delivery");
    else if (query.includes("rooms_reservation_transfers")) this.locks.push("row-lock:transfer");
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
    if (query.includes("DELETE FROM rooms_reservation_allocations")) this.locks.push("allocation-delete");
    if (query.includes("UPDATE rooms_reservations")) this.locks.push("reservation-update");
    if (query.includes("INSERT INTO rooms_reservation_allocations")) this.locks.push("allocation-insert");
    return this.inner.run(query, params);
  }

  transaction<T>(work: (tx: PartnerSql) => Promise<T>): Promise<T> {
    return this.inner.transaction((tx) => work(new RecordingSql(tx, this.locks)));
  }
}

const ids = {
  admin: "usr_console_admin",
  owner: "usr_console_owner",
  other: "usr_console_other",
  outsider: "usr_console_outsider",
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

async function expectExactHoldConflict(operation: Promise<unknown>, kind: string): Promise<void> {
  try {
    await operation;
    throw new Error(`Expected a ${kind} hold conflict.`);
  } catch (error) {
    if (error instanceof Error && error.message === `Expected a ${kind} hold conflict.`) throw error;
    expect(error).toMatchObject({ code: "hold_conflict" });
    const conflicts = (error as { details?: { conflicts?: Array<Record<string, unknown>> } }).details?.conflicts ?? [];
    const conflict = conflicts.find((item) => item.kind === kind);
    expect(conflict).toBeDefined();
    expect(Object.keys(conflict ?? {}).sort()).toEqual(["end", "kind", "start"]);
  }
}

const admin = actor(ids.admin, "Pastor Console Admin", true);
const owner = actor(ids.owner, "Brother Console Owner");
const outsider = actor(ids.outsider, "Unapproved Stranger");
const DATE = "2026-08-01";
const OTHER_DATE = "2026-08-04";

describe.sequential("Study Rooms coordinator operations console", () => {
  let database: PGlite;
  let sql: PGliteRoomsSql;

  beforeAll(async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-07-31T19:00:00.000Z"));
    process.env.STUDY_ROOMS_ENABLED = "true";
    process.env.ROOMS_MEMBER_BOOKING_ENABLED = "true";
    process.env.ROOMS_PRIORITY_WORKFLOWS_ENABLED = "true";
    process.env.ROOMS_DAY_OF_ENHANCEMENTS_ENABLED = "true";
    process.env.ROOMS_ENCRYPTION_KEY_V1 = Buffer.alloc(32, 11).toString("base64");
    database = new PGlite();
    await database.exec(`
      CREATE TABLE partner_schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL);
      CREATE TABLE partner_profiles (
        id TEXT PRIMARY KEY, display_name TEXT NOT NULL, member_title TEXT,
        active INTEGER NOT NULL DEFAULT 1, deleted_at TIMESTAMPTZ,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      );
      CREATE TABLE partner_global_role_appointments (
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES partner_profiles(id),
        role TEXT NOT NULL, started_at TIMESTAMPTZ NOT NULL, ended_at TIMESTAMPTZ
      );
      CREATE TABLE partner_module_grants (
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES partner_profiles(id),
        module TEXT NOT NULL, ended_at TIMESTAMPTZ
      );
      CREATE TABLE partner_memberships (
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES partner_profiles(id),
        active INTEGER NOT NULL DEFAULT 1
      );
      CREATE TABLE partner_scoped_role_appointments (
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES partner_profiles(id),
        ended_at TIMESTAMPTZ
      );
      CREATE TABLE worship_department_memberships (
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES partner_profiles(id),
        ended_at TIMESTAMPTZ
      );
      INSERT INTO partner_profiles(id, display_name, created_at, updated_at)
      VALUES
        ('${ids.admin}', 'Pastor Console Admin', CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT),
        ('${ids.owner}', 'Brother Console Owner', CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT),
        ('${ids.other}', 'Sister Console Other', CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT),
        ('${ids.outsider}', 'Unapproved Stranger', CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT);
      INSERT INTO partner_global_role_appointments(id, user_id, role, started_at)
      VALUES ('gra_console_admin', '${ids.admin}', 'app_admin', '2026-01-01T00:00:00Z');
      INSERT INTO partner_module_grants(id, user_id, module)
      VALUES ('grant_console_owner', '${ids.owner}', 'rooms'),
             ('grant_console_other', '${ids.other}', 'rooms');
      INSERT INTO partner_memberships(id, user_id)
      VALUES ('membership_console_owner', '${ids.owner}'),
             ('membership_console_other', '${ids.other}');
    `);
    for (const file of [
      "026_study_rooms.sql",
      "039_rooms_access_resource_foundations.sql",
      "040_rooms_priority_overrides.sql",
      "041_rooms_day_of_tools.sql",
      "042_rooms_waitlist_push_live_updates.sql",
      "043_rooms_coordinator_console.sql",
    ]) {
      await database.exec(await readFile(join(process.cwd(), "migrations/partner", file), "utf8"));
    }
    sql = new PGliteRoomsSql(database, database);
    setPartnerDbForTests(sql);
  }, 30_000);

  afterAll(async () => {
    setRoomsPushSenderForTests(null);
    setPartnerDbForTests(null);
    vi.useRealTimers();
    await database.close();
  });

  async function reservation(input: {
    date?: string;
    start: string;
    end: string;
    unitId?: string;
    ownerUserId?: string;
    purpose?: string;
    resourceType?: string;
  }) {
    const result = await createManagedRoomReservation(admin, {
      date: input.date ?? DATE,
      start: input.start,
      end: input.end,
      resourceType: input.resourceType ?? "room",
      purpose: input.purpose ?? "contact",
      ownerUserId: input.ownerUserId ?? ids.owner,
      preferredUnitId: input.unitId,
    }, sql);
    const row = await sql.get<Row>("SELECT version FROM rooms_reservations WHERE id = ?", [result.id]);
    return { id: result.id, version: Number(row?.version) };
  }

  it("manual hold blocks assignUnit, unitIsOpenForWindow, and override unitIsFree for that unit only, regardless of child flags", async () => {
    const hold = await createRoomsManualHold(admin, {
      resourceType: "room", unitId: "room-1", date: DATE,
      start: "10:00", end: "11:00", kind: "maintenance",
      label: "Room one maintenance", reason: "A planned maintenance window.",
    }, sql);
    const assignment = await assignUnit(sql, "room", DATE, "10:00", "11:00", "room-1");
    expect(assignment.unitId).toBeNull();
    await expect(unitIsOpenForWindow(sql, {
      resourceType: "room", unitId: "room-1", date: DATE,
      start: "10:00", end: "11:00", lockHeld: false,
    })).resolves.toBe(false);
    await expect(assignUnit(sql, "room", DATE, "10:00", "11:00", "room-2")).resolves.toMatchObject({ unitId: "room-2" });
    delete process.env.ROOMS_PRIORITY_WORKFLOWS_ENABLED;
    delete process.env.ROOMS_DAY_OF_ENHANCEMENTS_ENABLED;
    await expect(assignUnit(sql, "room", DATE, "10:00", "11:00", "room-1")).resolves.toMatchObject({ unitId: null });
    process.env.ROOMS_PRIORITY_WORKFLOWS_ENABLED = "true";
    process.env.ROOMS_DAY_OF_ENHANCEMENTS_ENABLED = "true";
    const target = await reservation({ date: DATE, start: "10:00", end: "11:00", unitId: "room-2" });
    const alternatives = await findRoomOverrideAlternatives(owner, { targetReservationId: target.id }, sql);
    expect(alternatives.equivalentUnits.some((unit) => unit.id === "room-1")).toBe(false);
    expect(hold.id).toMatch(/^rhld_/);
  });

  it("holds appear as generic Reserved occupancy in member, public, and TV projections with no label or reason, and the TV carries room holds only", async () => {
    const whiteboardHold = await createRoomsManualHold(admin, {
      resourceType: "whiteboard", unitId: "wb-1", date: DATE,
      start: "11:00", end: "11:30", kind: "safety", label: "Whiteboard label",
      reason: "Whiteboard reason stays private.",
    }, sql);
    const member = await getRoomsSnapshot(owner, DATE, sql);
    expect(member.holds).toEqual(expect.arrayContaining([
      { resourceType: "room", unitId: "room-1", start: "10:00", end: "11:00" },
    ]));
    expect(JSON.stringify(member)).not.toMatch(/maintenance|Whiteboard label|Whiteboard reason/);
    const publicProjection = await getPublicRoomsProjection(DATE, sql);
    const publicHold = publicProjection.reservations.find((item) => item.id === `hold_${whiteboardHold.id}`);
    expect(publicHold).toMatchObject({ displayName: "Reserved", purpose: "Reserved" });
    expect(JSON.stringify(publicHold)).not.toMatch(/Whiteboard label|Whiteboard reason/);
    const tv = await getPublicRoomTvSnapshot(DATE, sql);
    expect(tv.reservations.some((item) => item.unitId === "wb-1" || item.unitId.startsWith("tv-"))).toBe(false);
    expect(tv.reservations.some((item) => item.unitId === "room-1" && item.name === "Reserved")).toBe(true);
  });

  it("hold creation refuses an overlapping reservation, restoration hold, waitlist offer, manual hold, and inactive unit with no names in the conflict list", async () => {
    await reservation({ date: OTHER_DATE, start: "10:00", end: "11:00", unitId: "room-1" });
    await expectExactHoldConflict(createRoomsManualHold(admin, {
      resourceType: "room", unitId: "room-1", date: OTHER_DATE,
      start: "10:00", end: "11:00", kind: "safety", label: "Conflict test", reason: "A conflict test reason.",
    }, sql), "reservation");
    const source = await reservation({ date: OTHER_DATE, start: "11:00", end: "12:00", unitId: "room-2" });
    await sql.run(
      `INSERT INTO rooms_restoration_holds
        (id, source_reservation_id, displaced_user_id, booking_date, starts_at, ends_at,
         resource_type, resource_unit_id, purpose, expires_at)
       VALUES (?, ?, ?, ?::DATE, ((?::DATE + ?::TIME) AT TIME ZONE 'America/Los_Angeles'),
               ((?::DATE + ?::TIME) AT TIME ZONE 'America/Los_Angeles'), 'room', 'room-2',
               'contact', CURRENT_TIMESTAMP + INTERVAL '1 hour')`,
      ["rrest_console_conflict", source.id, ids.owner, OTHER_DATE, OTHER_DATE, "12:00", OTHER_DATE, "13:00"],
    );
    await expectExactHoldConflict(createRoomsManualHold(admin, {
      resourceType: "room", unitId: "room-2", date: OTHER_DATE,
      start: "12:00", end: "13:00", kind: "safety", label: "Restoration conflict", reason: "A restoration conflict reason.",
    }, sql), "restoration_hold");
    await sql.run(
      `INSERT INTO rooms_waitlist_entries
        (id, user_id, booking_date, starts_at, ends_at, resource_type,
         preferred_unit_id, purpose, priority_level)
       VALUES (?, ?, ?::DATE, ((?::DATE + ?::TIME) AT TIME ZONE 'America/Los_Angeles'),
               ((?::DATE + ?::TIME) AT TIME ZONE 'America/Los_Angeles'),
               'room', 'room-3', 'meeting', 2)`,
      ["rwl_console_conflict", ids.owner, OTHER_DATE, OTHER_DATE, "13:00", OTHER_DATE, "13:30"],
    );
    await sql.run(
      `INSERT INTO rooms_waitlist_offers
        (id, entry_id, booking_date, starts_at, ends_at, resource_type,
         offered_unit_id, offered_at, expires_at)
       VALUES (?, ?, ?::DATE, ((?::DATE + ?::TIME) AT TIME ZONE 'America/Los_Angeles'),
               ((?::DATE + ?::TIME) AT TIME ZONE 'America/Los_Angeles'),
               'room', 'room-3', CURRENT_TIMESTAMP,
               ((?::DATE + ?::TIME) AT TIME ZONE 'America/Los_Angeles') - INTERVAL '15 minutes')`,
      ["rwlo_console_conflict", "rwl_console_conflict", OTHER_DATE, OTHER_DATE, "13:00", OTHER_DATE, "13:30", OTHER_DATE, "13:00"],
    );
    await expectExactHoldConflict(createRoomsManualHold(admin, {
      resourceType: "room", unitId: "room-3", date: OTHER_DATE,
      start: "13:00", end: "13:30", kind: "safety", label: "Offer conflict", reason: "A waitlist offer conflict reason.",
    }, sql), "waitlist_offer");
    const existingHold = await createRoomsManualHold(admin, {
      resourceType: "room", unitId: "room-4", date: OTHER_DATE,
      start: "14:00", end: "14:30", kind: "maintenance", label: "Existing hold", reason: "An existing manual hold reason.",
    }, sql);
    await expectExactHoldConflict(createRoomsManualHold(admin, {
      resourceType: "room", unitId: "room-4", date: OTHER_DATE,
      start: "14:00", end: "14:30", kind: "safety", label: "Manual conflict", reason: "A manual hold conflict reason.",
    }, sql), "manual_hold");
    expect(existingHold.id).toMatch(/^rhld_/);
    await sql.run("UPDATE rooms_resource_units SET active = FALSE WHERE id = 'room-4'");
    await expectExactHoldConflict(createRoomsManualHold(admin, {
      resourceType: "room", unitId: "room-4", date: OTHER_DATE,
      start: "12:00", end: "13:00", kind: "safety", label: "Inactive conflict", reason: "An inactive conflict reason.",
    }, sql), "inactive_unit");
    await sql.run("UPDATE rooms_resource_units SET active = TRUE WHERE id = 'room-4'");
  });

  it("hold terms are immutable, ending is audited and idempotent, and ending releases the window to the waitlist", async () => {
    const hold = await createRoomsManualHold(admin, {
      resourceType: "tv", unitId: "tv-1", date: OTHER_DATE,
      start: "14:00", end: "15:00", kind: "coordinator_reserved", label: "TV hold", reason: "A TV hold reason.",
    }, sql);
    await expect(sql.run("UPDATE rooms_resource_holds SET label = 'Changed' WHERE id = ?", [hold.id]))
      .rejects.toThrow(/immutable/i);
    const ended = await endRoomsManualHold(admin, hold.id, { endingReason: "The window is clear now." }, sql);
    expect(ended.reason).toBe("A TV hold reason.");
    const auditBefore = await sql.get<Row>("SELECT COUNT(*)::INTEGER AS count FROM rooms_audit_events WHERE action = 'manual_hold_ended'", []);
    await endRoomsManualHold(admin, hold.id, { endingReason: "Repeated end request." }, sql);
    const auditAfter = await sql.get<Row>("SELECT COUNT(*)::INTEGER AS count FROM rooms_audit_events WHERE action = 'manual_hold_ended'", []);
    expect(Number(auditAfter?.count)).toBe(Number(auditBefore?.count));
    expect(Number((await sql.get<Row>("SELECT COUNT(*)::INTEGER AS count FROM rooms_waitlist_advancement_jobs WHERE resource_type = 'tv' AND booking_date = ?::DATE", [OTHER_DATE]))?.count)).toBeGreaterThan(0);
  });

  it("coordinator edit requires version and refuses started, pending-override, pending-transfer, legacy-bundle, legacy-hold, non-confirmed, and date changes except for the private note", async () => {
    const target = await reservation({ date: DATE, start: "10:00", end: "10:30", unitId: "room-4" });
    await expect(updateRoomsConsoleReservation(admin, target.id, { reason: "Change reason" }, sql))
      .rejects.toMatchObject({ code: "reservation_version_required" });
    await expect(updateRoomsConsoleReservation(admin, target.id, { version: target.version + 1, reason: "Stale version is refused.", end: "10:30" }, sql))
      .rejects.toMatchObject({ code: "reservation_version_conflict" });
    await expect(updateRoomsConsoleReservation(admin, target.id, { version: target.version, reason: "Change reason", date: DATE }, sql))
      .rejects.toMatchObject({ code: "date_not_editable" });
    vi.setSystemTime(new Date("2026-08-01T19:00:00.000Z"));
    await expect(updateRoomsConsoleReservation(admin, target.id, { version: target.version, reason: "Change reason", end: "17:00" }, sql))
      .rejects.toMatchObject({ code: "reservation_started" });
    await expect(updateRoomsConsoleReservation(admin, target.id, { version: target.version, reason: "Note only", privateNote: "started note" }, sql)).resolves.toMatchObject({ privateNote: "started note" });
    vi.setSystemTime(new Date("2026-07-31T19:00:00.000Z"));

    const noteOnly = async (item: { id: string; version: number }, note: string) => {
      await expect(updateRoomsConsoleReservation(admin, item.id, {
        version: item.version, reason: `${note} is documented.`, privateNote: note,
      }, sql)).resolves.toMatchObject({ privateNote: note });
    };
    const cancelled = await reservation({ date: OTHER_DATE, start: "10:00", end: "10:30" });
    await sql.run("UPDATE rooms_reservations SET status = 'cancelled', cancelled_at = CURRENT_TIMESTAMP, cancelled_by_user_id = ? WHERE id = ?", [ids.admin, cancelled.id]);
    await expect(updateRoomsConsoleReservation(admin, cancelled.id, {
      version: cancelled.version, reason: "Cancelled row must stay immutable.", end: "11:00",
    }, sql)).rejects.toMatchObject({ code: "reservation_not_editable" });
    await noteOnly(cancelled, "cancelled note");

    const overrideTarget = await reservation({ date: OTHER_DATE, start: "11:00", end: "11:30" });
    await sql.run(
      `INSERT INTO rooms_override_requests
        (id, requester_user_id, submitted_by_user_id, on_behalf_of,
         target_reservation_id, target_reservation_version, target_priority_level,
         booking_date, starts_at, ends_at, resource_type, purpose,
         priority_level, effective_priority_level, operational_reason,
         slot_reason, alternatives_checked)
       VALUES (?, ?, ?, FALSE, ?, ?, 1, ?::DATE,
               ((?::DATE + ?::TIME) AT TIME ZONE 'America/Los_Angeles'),
               ((?::DATE + ?::TIME) AT TIME ZONE 'America/Los_Angeles'),
               'room', 'contact', 1, 1,
               'Operational reason for the pending request.',
               'Slot reason for the pending request.', TRUE)`,
      ["rov_console_binding", ids.owner, ids.owner, overrideTarget.id, overrideTarget.version, OTHER_DATE, OTHER_DATE, "11:00", OTHER_DATE, "11:30"],
    );
    await expect(updateRoomsConsoleReservation(admin, overrideTarget.id, {
      version: overrideTarget.version, reason: "Pending override must be resolved first.", end: "12:00",
    }, sql)).rejects.toMatchObject({ code: "override_pending" });
    await noteOnly(overrideTarget, "override note");

    const transferTarget = await reservation({ date: OTHER_DATE, start: "12:00", end: "12:30" });
    await sql.run(
      `INSERT INTO rooms_reservation_transfers
        (id, reservation_id, offered_by_user_id, reservation_version_at_offer,
         booking_date, starts_at, ends_at)
       VALUES (?, ?, ?, ?, ?::DATE,
               ((?::DATE + ?::TIME) AT TIME ZONE 'America/Los_Angeles'),
               ((?::DATE + ?::TIME) AT TIME ZONE 'America/Los_Angeles'))`,
      ["rtrf_console_binding", transferTarget.id, ids.owner, transferTarget.version, OTHER_DATE, OTHER_DATE, "12:00", OTHER_DATE, "12:30"],
    );
    await expect(updateRoomsConsoleReservation(admin, transferTarget.id, {
      version: transferTarget.version, reason: "Pending transfer must be resolved first.", end: "13:00",
    }, sql)).rejects.toMatchObject({ code: "transfer_pending" });
    await noteOnly(transferTarget, "transfer note");

    const bundle = await reservation({ date: OTHER_DATE, start: "13:00", end: "13:30" });
    await sql.run("UPDATE rooms_reservations SET legacy_bundle = TRUE, source = 'firebase_import' WHERE id = ?", [bundle.id]);
    await sql.run("UPDATE rooms_reservations SET requested_resource_types = ARRAY['room', 'whiteboard'] WHERE id = ?", [bundle.id]);
    await sql.run(
      `INSERT INTO rooms_reservation_allocations
        (id, reservation_id, resource_unit_id, resource_type, starts_at, ends_at)
       VALUES (?, ?, 'wb-1', 'whiteboard',
               ((?::DATE + ?::TIME) AT TIME ZONE 'America/Los_Angeles'),
               ((?::DATE + ?::TIME) AT TIME ZONE 'America/Los_Angeles'))`,
      ["ralc_console_binding", bundle.id, OTHER_DATE, "13:00", OTHER_DATE, "13:30"],
    );
    await sql.run("UPDATE rooms_reservations SET legacy_bundle = TRUE WHERE id = ?", [bundle.id]);
    await expect(updateRoomsConsoleReservation(admin, bundle.id, {
      version: bundle.version, reason: "Legacy bundle must remain note-only.", end: "14:00",
    }, sql)).rejects.toMatchObject({ code: "legacy_bundle_read_only" });
    await noteOnly(bundle, "bundle note");

    const legacyHold = await reservation({ date: OTHER_DATE, start: "14:00", end: "14:30", purpose: "blocked" });
    await expect(updateRoomsConsoleReservation(admin, legacyHold.id, {
      version: legacyHold.version, reason: "Legacy hold must remain note-only.", end: "15:00",
    }, sql)).rejects.toMatchObject({ code: "legacy_hold_read_only" });
    await noteOnly(legacyHold, "legacy hold note");

    const nonConfirmed = await reservation({ date: OTHER_DATE, start: "15:00", end: "15:30" });
    await sql.run("UPDATE rooms_reservations SET status = 'pending_legacy' WHERE id = ?", [nonConfirmed.id]);
    await expect(updateRoomsConsoleReservation(admin, nonConfirmed.id, {
      version: nonConfirmed.version, reason: "Non-confirmed rows stay immutable.", end: "16:00",
    }, sql)).rejects.toMatchObject({ code: "reservation_not_editable" });
    await noteOnly(nonConfirmed, "non-confirmed note");
  });

  it("coordinator edit moves time and unit on the same day with a trigger-safe allocation replacement, bumps version, releases the old window to the waitlist, and never substitutes a named unit", async () => {
    await reservation({ date: DATE, start: "17:00", end: "17:30", unitId: "room-3" });
    const target = await reservation({ date: DATE, start: "17:00", end: "17:30", unitId: "room-2" });
    const result = await updateRoomsConsoleReservation(admin, target.id, {
      version: target.version, reason: "Move to the requested unit.",
      start: "18:00", end: "18:30", unitId: "room-3",
    }, sql);
    expect(result.start).toBe("18:00");
    expect(result.end).toBe("18:30");
    expect(result.allocations[0]?.unitId).toBe("room-3");
    expect(result.version).toBe(target.version + 1);
    const targetAllocation = await sql.get<Row>(
      `SELECT starts_at, ends_at FROM rooms_reservation_allocations
        WHERE reservation_id = ? AND active`,
      [target.id],
    );
    expect(String(targetAllocation?.starts_at)).toContain("18:00");
    expect(String(targetAllocation?.ends_at)).toContain("18:30");
    expect(Number((await sql.get<Row>(
      `SELECT COUNT(*)::INTEGER AS count FROM rooms_waitlist_advancement_jobs
        WHERE booking_date = ?::DATE AND resource_type = 'room'
          AND starts_at < ((?::DATE + ?::TIME) AT TIME ZONE 'America/Los_Angeles')
          AND ends_at > ((?::DATE + ?::TIME) AT TIME ZONE 'America/Los_Angeles')`,
      [DATE, DATE, "17:30", DATE, "17:00"],
    ))?.count)).toBeGreaterThan(0);
    await expect(updateRoomsConsoleReservation(admin, target.id, {
      version: result.version, reason: "Named unit must stay exact.", unitId: "room-2",
      start: "18:00", end: "18:30",
    }, sql)).resolves.toMatchObject({ allocations: [{ unitId: "room-2" }] });

    const busy = await reservation({ date: OTHER_DATE, start: "21:00", end: "22:00", unitId: "room-4" });
    const blockedTarget = await reservation({ date: OTHER_DATE, start: "19:00", end: "19:30", unitId: "room-1" });
    const beforeBlocked = await sql.get<Row>(
      `SELECT starts_at, ends_at FROM rooms_reservations WHERE id = ?`,
      [blockedTarget.id],
    );
    await expect(updateRoomsConsoleReservation(admin, blockedTarget.id, {
      version: blockedTarget.version, reason: "A named unit must remain exact.",
      start: "21:00", end: "22:30", unitId: "room-4",
    }, sql)).rejects.toMatchObject({ code: "unit_unavailable", details: { suggestedEnd: expect.any(String) } });
    const afterBlocked = await sql.get<Row>(
      `SELECT starts_at, ends_at FROM rooms_reservations WHERE id = ?`,
      [blockedTarget.id],
    );
    const blockedAllocation = await sql.get<Row>(
      `SELECT resource_unit_id, starts_at, ends_at FROM rooms_reservation_allocations
        WHERE reservation_id = ? AND active`,
      [blockedTarget.id],
    );
    expect(afterBlocked).toEqual(beforeBlocked);
    expect(blockedAllocation?.resource_unit_id).toBe("room-1");
    expect(String(blockedAllocation?.starts_at)).toContain("19:00");
    expect(String(blockedAllocation?.ends_at)).toContain("19:30");
    expect(busy.id).toMatch(/^rrsv_/);
  });

  it("time+unit edit, hold end, and push retry take locks in the documented order", async () => {
    const target = await reservation({ date: DATE, start: "19:00", end: "19:30", unitId: "room-2" });
    const editLocks: string[] = [];
    await updateRoomsConsoleReservation(admin, target.id, {
      version: target.version, reason: "Canonical edit order.", start: "19:30", end: "20:00", unitId: "room-3",
    }, new RecordingSql(sql, editLocks));
    expect(editLocks.slice(0, 4).map((entry) => entry.startsWith("advisory:") ? entry.split(":").slice(1).join(":") : entry)).toEqual([
      "rooms-reservation:" + target.id,
      "row-lock:reservation",
      "rooms-schedule:" + DATE,
      "rooms-capacity:" + DATE + ":room",
    ]);
    expect(editLocks.indexOf("allocation-delete")).toBeGreaterThanOrEqual(4);
    expect(editLocks.indexOf("reservation-update")).toBeGreaterThan(editLocks.indexOf("allocation-delete"));
    expect(editLocks.indexOf("allocation-insert")).toBeGreaterThan(editLocks.indexOf("reservation-update"));
    const hold = await createRoomsManualHold(admin, {
      resourceType: "tv", unitId: "tv-2", date: OTHER_DATE,
      start: "19:00", end: "19:30", kind: "maintenance", label: "Lock hold", reason: "A lock order hold.",
    }, sql);
    const endLocks: string[] = [];
    await endRoomsManualHold(admin, hold.id, { endingReason: "Lock order end." }, new RecordingSql(sql, endLocks));
    expect(endLocks.slice(0, 4).map((entry) => entry.startsWith("advisory:") ? entry.split(":").slice(1).join(":") : entry)).toEqual([
      "rooms-manual-hold:" + hold.id,
      "row-lock:hold",
      "rooms-schedule:" + OTHER_DATE,
      "rooms-capacity:" + OTHER_DATE + ":tv",
    ]);
    const notificationId = await recordRoomNotification(sql, { userId: ids.owner, kind: "transfer_revoked", body: {} });
    const retryLocks: string[] = [];
    setRoomsPushSenderForTests(async () => { throw Object.assign(new Error("test failure"), { code: "test_failure" }); });
    await retryRoomsPushDelivery(admin, notificationId, new RecordingSql(sql, retryLocks));
    expect(retryLocks.slice(0, 2).map((entry) => entry.startsWith("advisory:") ? entry.split(":").slice(1).join(":") : entry)).toEqual([
      "rooms-push-follow-up:" + notificationId,
      "row-lock:delivery",
    ]);
  });

  it("coordinator edit changes owner only to a Rooms-approved member and notifies both owners generically", async () => {
    const target = await reservation({ date: OTHER_DATE, start: "21:00", end: "21:30", unitId: "room-1" });
    const result = await updateRoomsConsoleReservation(admin, target.id, {
      version: target.version, reason: "Owner handoff is documented.", ownerUserId: ids.other,
    }, sql);
    expect(result.ownerUserId).toBe(ids.other);
    await expect(updateRoomsConsoleReservation(admin, target.id, {
      version: result.version, reason: "Unapproved owner is refused.", ownerUserId: ids.outsider,
    }, sql)).rejects.toMatchObject({ code: "member_not_approved" });
    await expect(updateRoomsConsoleReservation(admin, target.id, {
      version: result.version, reason: "An app admin without a Rooms grant is refused.", ownerUserId: ids.admin,
    }, sql)).rejects.toMatchObject({ code: "member_not_approved" });
    const notifications = await sql.all<Row>("SELECT user_id, body_json FROM rooms_notifications WHERE reservation_id = ? ORDER BY created_at", [target.id]);
    expect(notifications.map((row) => row.user_id)).toEqual(expect.arrayContaining([ids.owner, ids.other]));
    expect(JSON.stringify(notifications)).not.toMatch(/Console Owner|Console Other/);
  });

  it("private note upsert/clear is encrypted at rest and audits only hasPrivateNote", async () => {
    const target = await reservation({ date: OTHER_DATE, start: "21:00", end: "21:30", unitId: "room-2" });
    const updated = await updateRoomsConsoleReservation(admin, target.id, {
      version: target.version, reason: "Private note is needed.", privateNote: "Sensitive operational note",
    }, sql);
    expect(updated.privateNote).toBe("Sensitive operational note");
    const stored = await sql.get<Row>("SELECT encrypted_payload FROM rooms_private_notes WHERE reservation_id = ?", [target.id]);
    expect(Buffer.from(stored?.encrypted_payload as Uint8Array).toString("utf8")).not.toContain("Sensitive operational note");
    const auditRow = await sql.get<Row>("SELECT before_json, after_json FROM rooms_audit_events WHERE action = 'coordinator_reservation_edited' ORDER BY created_at DESC LIMIT 1");
    expect(JSON.stringify(auditRow)).not.toMatch(/Sensitive operational note/);
    await expect(updateRoomsConsoleReservation(admin, target.id, {
      version: updated.version, reason: "Private note is cleared.", privateNote: null,
    }, sql)).resolves.toMatchObject({ privateNote: null });
  });

  it("console map and queues carry no private note text, hold reasons, or details; manager-only reasons stay behind requireRoomManager; flag-off queues are unavailable; check-in state respects the 15-minute grace and same-day rule", async () => {
    vi.setSystemTime(new Date("2026-08-01T21:00:00.000Z"));
    const checkedIn = await reservation({ date: DATE, start: "10:00", end: "11:00" });
    const overdue = await reservation({ date: DATE, start: "12:00", end: "15:00", unitId: "room-2" });
    const pending = await reservation({ date: DATE, start: "14:00", end: "14:30", unitId: "room-3" });
    const futureDate = await reservation({ date: OTHER_DATE, start: "16:00", end: "16:30" });
    await sql.run(
      `INSERT INTO rooms_reservation_check_ins (id, reservation_id, member_user_id, booking_date)
       VALUES (?, ?, ?, ?::DATE)`,
      ["rchk_console_state", checkedIn.id, ids.owner, DATE],
    );
    await updateRoomsConsoleReservation(admin, checkedIn.id, {
      version: checkedIn.version, reason: "Selected-date privacy note.", privateNote: "Selected date private note",
    }, sql);
    const map = await getRoomsConsoleMap(admin, DATE, sql);
    const queues = await getRoomsConsoleQueues(admin, DATE, sql);
    const otherMap = await getRoomsConsoleMap(admin, OTHER_DATE, sql);
    expect(map.reservations.find((item) => item.id === checkedIn.id)?.checkInState).toBe("checked_in");
    expect(map.reservations.find((item) => item.id === overdue.id)?.checkInState).toBe("not_checked_in");
    expect(map.reservations.find((item) => item.id === pending.id)?.checkInState).toBe("pending");
    expect(otherMap.reservations.find((item) => item.id === futureDate.id)?.checkInState).toBeNull();
    expect(JSON.stringify(map)).not.toMatch(/Selected date private note|Sensitive operational note|Private purpose|A planned maintenance window/);
    expect(JSON.stringify(queues)).not.toMatch(/Selected date private note|A planned maintenance window/);
    await expect(getRoomsConsoleMap(owner, DATE, sql)).rejects.toMatchObject({ code: "forbidden" });
    await expect(getRoomsConsoleQueues(owner, DATE, sql)).rejects.toMatchObject({ code: "forbidden" });
    expect(queues.queues.pushFailures.available).toBe(true);
    delete process.env.ROOMS_PRIORITY_WORKFLOWS_ENABLED;
    delete process.env.ROOMS_DAY_OF_ENHANCEMENTS_ENABLED;
    await expect(getRoomsConsoleQueues(admin, DATE, sql)).rejects.toMatchObject({ code: "not_found" });
    process.env.ROOMS_PRIORITY_WORKFLOWS_ENABLED = "true";
    process.env.ROOMS_DAY_OF_ENHANCEMENTS_ENABLED = "true";
    await expect(getRoomsManualHold(admin, (await listRoomsManualHolds(admin, DATE, sql))[0].id, sql)).resolves.toBeDefined();
    vi.setSystemTime(new Date("2026-07-31T19:00:00.000Z"));
  });

  it("push failure queue lists failed, unavailable, and stale-queued deliveries; retry records follow-up and re-attempts once; a second retry within 60 seconds and any retry after resolution are refused; resolve hides the item and is one-time", async () => {
    const notificationId = await recordRoomNotification(sql, { userId: ids.owner, kind: "transfer_revoked", body: {} });
    const unavailableId = await recordRoomNotification(sql, { userId: ids.owner, kind: "transfer_revoked", body: {} });
    const staleQueuedId = await recordRoomNotification(sql, { userId: ids.owner, kind: "transfer_revoked", body: {} });
    const sentId = await recordRoomNotification(sql, { userId: ids.owner, kind: "transfer_revoked", body: {} });
    await sql.run("UPDATE rooms_notification_deliveries SET outcome = 'failed', failure_code = 'test_failure', attempted_at = CURRENT_TIMESTAMP WHERE notification_id = ? AND channel = 'push'", [notificationId]);
    await sql.run("UPDATE rooms_notification_deliveries SET outcome = 'unavailable', failure_code = 'provider_unavailable', attempted_at = CURRENT_TIMESTAMP WHERE notification_id = ? AND channel = 'push'", [unavailableId]);
    await sql.run("UPDATE rooms_notification_deliveries SET outcome = 'queued', attempted_at = CURRENT_TIMESTAMP - INTERVAL '11 minutes' WHERE notification_id = ? AND channel = 'push'", [staleQueuedId]);
    await sql.run("UPDATE rooms_notification_deliveries SET outcome = 'sent', attempted_at = CURRENT_TIMESTAMP WHERE notification_id = ? AND channel = 'push'", [sentId]);
    const failureQueue = await getRoomsConsoleQueues(admin, DATE, sql);
    const failureItems = failureQueue.queues.pushFailures.items;
    expect(failureItems.find((item) => item.notificationId === notificationId)?.outcome).toBe("failed");
    expect(failureItems.find((item) => item.notificationId === unavailableId)?.outcome).toBe("unavailable");
    expect(failureItems.find((item) => item.notificationId === staleQueuedId)?.outcome).toBe("queued");
    expect(failureItems.some((item) => item.notificationId === sentId)).toBe(false);
    setRoomsPushSenderForTests(async () => { throw Object.assign(new Error("still failed"), { code: "still_failed" }); });
    const retried = await retryRoomsPushDelivery(admin, notificationId, sql);
    expect(retried.retries).toBe(1);
    await expect(retryRoomsPushDelivery(admin, notificationId, sql)).rejects.toMatchObject({ code: "retry_too_soon" });
    await expect(retryRoomsPushDelivery(admin, sentId, sql)).rejects.toMatchObject({ code: "already_delivered" });
    await expect(resolveRoomsPushFailure(admin, notificationId, { reason: "Follow-up is complete." }, sql)).resolves.toEqual({ notificationId, resolved: true });
    await expect(retryRoomsPushDelivery(admin, notificationId, sql)).rejects.toMatchObject({ code: "already_resolved" });
    await expect(resolveRoomsPushFailure(admin, notificationId, { reason: "Second resolution." }, sql)).rejects.toMatchObject({ code: "already_resolved" });
  });

  it("summary is counts only, respects the day window, and dedupes last-minute changes per reservation", async () => {
    const beforeSummary = await getRoomsConsoleSummary(admin, 30, sql);
    const changedReservation = await reservation({ date: OTHER_DATE, start: "17:00", end: "17:30", unitId: "room-3" });
    await recordRoomNotification(sql, { userId: ids.owner, kind: "transfer_revoked", reservationId: changedReservation.id, lastMinute: true, body: {} });
    await recordRoomNotification(sql, { userId: ids.owner, kind: "transfer_revoked", reservationId: changedReservation.id, lastMinute: true, body: {} });
    const summary = await getRoomsConsoleSummary(admin, 30, sql);
    expect(summary.windowDays).toBe(30);
    expect(summary).not.toHaveProperty("names");
    expect(JSON.stringify(summary)).not.toMatch(/Console Owner|Sensitive/);
    expect(summary.queueAges).toHaveProperty("pushFailures");
    expect(summary.lastMinuteChanges - beforeSummary.lastMinuteChanges).toBe(1);
    expect(await getRoomsConsoleSummary(admin, 0, sql)).toMatchObject({ windowDays: 1 });
    expect(await getRoomsConsoleSummary(admin, 999, sql)).toMatchObject({ windowDays: 90 });
  });

  it("coordinator transfer revoke and waitlist process are audited and flag-gated", async () => {
    const target = await reservation({ date: DATE, start: "22:00", end: "22:30", unitId: "room-4" });
    const offerId = "rtrf_console_revoke";
    await sql.run(
      `INSERT INTO rooms_reservation_transfers
        (id, reservation_id, offered_by_user_id, reservation_version_at_offer,
         booking_date, starts_at, ends_at)
       VALUES (?, ?, ?, ?, ?::DATE, ((?::DATE + ?::TIME) AT TIME ZONE 'America/Los_Angeles'),
               ((?::DATE + ?::TIME) AT TIME ZONE 'America/Los_Angeles'))`,
      [offerId, target.id, ids.owner, target.version, DATE, DATE, "22:00", DATE, "22:30"],
    );
    await expect(revokeRoomsTransferAsCoordinator(admin, offerId, { reason: "Offer is revoked by operations." }, sql)).resolves.toEqual({ offerId, state: "revoked" });
    expect(Number((await sql.get<Row>(
      `SELECT COUNT(*)::INTEGER AS count FROM rooms_audit_events
        WHERE action = 'reservation_transfer_revoked_by_coordinator' AND resource_id = ?`,
      [offerId],
    ))?.count)).toBe(1);
    await expect(processRoomsWaitlistNow(admin, sql)).resolves.toEqual(expect.objectContaining({ expired: expect.any(Number), offered: expect.any(Number) }));
    expect(Number((await sql.get<Row>(
      `SELECT COUNT(*)::INTEGER AS count FROM rooms_audit_events
        WHERE action = 'waitlist_processed_by_coordinator'`,
      [],
    ))?.count)).toBeGreaterThanOrEqual(2);
    delete process.env.ROOMS_PRIORITY_WORKFLOWS_ENABLED;
    await expect(processRoomsWaitlistNow(admin, sql)).rejects.toMatchObject({ code: "not_found" });
    process.env.ROOMS_PRIORITY_WORKFLOWS_ENABLED = "true";
    const pendingTarget = await reservation({ date: DATE, start: "22:30", end: "23:00", unitId: "room-1" });
    const pendingOfferId = "rtrf_console_flag_off";
    await sql.run(
      `INSERT INTO rooms_reservation_transfers
        (id, reservation_id, offered_by_user_id, reservation_version_at_offer,
         booking_date, starts_at, ends_at)
       VALUES (?, ?, ?, ?, ?::DATE, ((?::DATE + ?::TIME) AT TIME ZONE 'America/Los_Angeles'),
               ((?::DATE + ?::TIME) AT TIME ZONE 'America/Los_Angeles'))`,
      [pendingOfferId, pendingTarget.id, ids.owner, pendingTarget.version, DATE, DATE, "22:30", DATE, "23:00"],
    );
    delete process.env.ROOMS_DAY_OF_ENHANCEMENTS_ENABLED;
    await expect(revokeRoomsTransferAsCoordinator(admin, pendingOfferId, { reason: "No longer needed." }, sql)).rejects.toMatchObject({ code: "not_found" });
    process.env.ROOMS_DAY_OF_ENHANCEMENTS_ENABLED = "true";
  });

  it("members directory is manager-only, Rooms-approved only, and id+name only", async () => {
    const members = await listRoomsConsoleMembers(admin, sql);
    expect(members).toEqual(expect.arrayContaining([
      { id: ids.owner, displayName: "Brother Console Owner" },
      { id: ids.other, displayName: "Sister Console Other" },
    ]));
    expect(members.some((member) => member.id === ids.admin)).toBe(false);
    expect(members.some((member) => member.id === ids.outsider)).toBe(false);
    expect(Object.keys(members[0] ?? {}).sort()).toEqual(["displayName", "id"]);
    await expect(listRoomsConsoleMembers(outsider, sql)).rejects.toMatchObject({ code: "forbidden" });
  });

  it("purpose and details edits validate like managed booking (other requires details; blocked is rejected)", async () => {
    const target = await reservation({ date: OTHER_DATE, start: "22:30", end: "23:00", unitId: "room-1" });
    await expect(updateRoomsConsoleReservation(admin, target.id, {
      version: target.version, reason: "Purpose validation is tested.", purpose: "other", details: "",
    }, sql)).rejects.toMatchObject({ code: "invalid_request" });
    await expect(updateRoomsConsoleReservation(admin, target.id, {
      version: target.version, reason: "Blocked purpose is not editable.", purpose: "blocked",
    }, sql)).rejects.toMatchObject({ code: "legacy_hold_read_only" });
    await expect(updateRoomsConsoleReservation(admin, target.id, {
      version: target.version, reason: "Other purpose has details.", purpose: "other", details: "A specific study purpose.",
    }, sql)).resolves.toMatchObject({ purpose: "other", hasDetails: true });
  });
});
