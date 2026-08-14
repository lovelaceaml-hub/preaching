import { PGlite } from "@electric-sql/pglite";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

let db: PGlite;

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`
    CREATE TABLE partner_schema_migrations (
      version INTEGER PRIMARY KEY,
      applied_at TEXT NOT NULL
    );
    CREATE TABLE partner_profiles (
      id TEXT PRIMARY KEY,
      display_name TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    INSERT INTO partner_profiles(id, display_name, created_at, updated_at)
    VALUES ('usr_test', 'Test Member', CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT);
  `);
  await db.exec(await readFile(
    join(process.cwd(), "migrations/partner/026_study_rooms.sql"),
    "utf8",
  ));
  await db.exec(await readFile(
    join(process.cwd(), "migrations/partner/039_rooms_access_resource_foundations.sql"),
    "utf8",
  ));
}, 30_000);

afterAll(async () => db.close());

function reservation(id: string, start: string, end: string, status = "confirmed") {
  return `
    INSERT INTO rooms_reservations
      (id, owner_user_id, display_name_snapshot, booking_date,
       starts_at, ends_at, original_ends_at, requested_resource_types,
       purpose, status, source, created_by_user_id)
    VALUES (
      '${id}', 'usr_test', 'Test Member', '2026-08-01',
      '2026-08-01 ${start}-07', '2026-08-01 ${end}-07',
      '2026-08-01 ${end}-07', ARRAY['room'], 'meeting',
      '${status}', 'member', 'usr_test'
    );
  `;
}

function allocation(id: string, reservationId: string, unitId: string) {
  return `
    INSERT INTO rooms_reservation_allocations
      (id, reservation_id, resource_unit_id, resource_type, starts_at, ends_at)
    VALUES (
      '${id}', '${reservationId}', '${unitId}', 'room',
      CURRENT_TIMESTAMP, CURRENT_TIMESTAMP + INTERVAL '30 minutes'
    );
  `;
}

describe.sequential("Study Rooms migration", () => {
  it("seeds all units and protects every Rooms table from browser roles", async () => {
    const units = await db.query<{ resource_type: string; count: number }>(`
      SELECT resource_type, COUNT(*)::INTEGER AS count
        FROM rooms_resource_units GROUP BY resource_type ORDER BY resource_type
    `);
    expect(units.rows).toEqual([
      { resource_type: "room", count: 4 },
      { resource_type: "tv", count: 3 },
      { resource_type: "whiteboard", count: 5 },
    ]);
    const unprotected = await db.query<{ count: number }>(`
      SELECT COUNT(*)::INTEGER AS count
        FROM pg_class class
        JOIN pg_namespace namespace ON namespace.oid = class.relnamespace
       WHERE namespace.nspname = 'public'
         AND class.relname LIKE 'rooms_%'
         AND class.relkind = 'r'
         AND NOT class.relrowsecurity
    `);
    expect(Number(unprotected.rows[0]?.count)).toBe(0);
    const traits = await db.query<{ resource_unit_id: string; feature_key: string; feature_value: string }>(`
      SELECT resource_unit_id, feature_key, feature_value
        FROM rooms_resource_feature_tags
       ORDER BY resource_unit_id, feature_key
    `);
    expect(traits.rows).toEqual(expect.arrayContaining([
      { resource_unit_id: "wb-1", feature_key: "podium", feature_value: "matching" },
      { resource_unit_id: "wb-1", feature_key: "whiteboard_size", feature_value: "large" },
      { resource_unit_id: "wb-4", feature_key: "whiteboard_size", feature_value: "vertical" },
    ]));
    const migration = await db.query<{ version: number }>(
      "SELECT version FROM partner_schema_migrations WHERE version = 1039",
    );
    expect(migration.rows).toEqual([{ version: 1039 }]);
  });

  it("enforces exact half-open unit ranges in PostgreSQL", async () => {
    await db.exec(reservation("rrsv_one", "10:00", "11:00"));
    await db.exec(allocation("ralc_one", "rrsv_one", "room-1"));
    await db.exec(reservation("rrsv_overlap", "10:30", "11:30"));
    await expect(db.exec(allocation("ralc_overlap", "rrsv_overlap", "room-1")))
      .rejects.toThrow(/conflicting key value|exclusion/i);

    await db.exec(reservation("rrsv_adjacent", "11:00", "11:30"));
    await expect(db.exec(allocation("ralc_adjacent", "rrsv_adjacent", "room-1")))
      .resolves.toBeDefined();

    await db.exec(reservation("rrsv_other_unit", "10:30", "11:00"));
    await expect(db.exec(allocation("ralc_other", "rrsv_other_unit", "room-2")))
      .resolves.toBeDefined();
  });

  it("installs the per-day schedule lock for direct closure writes", async () => {
    const trigger = await db.query<{ tgname: string }>(`
      SELECT tgname
        FROM pg_trigger
       WHERE tgrelid = 'rooms_schedule_blocks'::regclass
         AND tgname = 'rooms_schedule_blocks_lock'
         AND NOT tgisinternal
    `);
    expect(trigger.rows).toEqual([{ tgname: "rooms_schedule_blocks_lock" }]);
  });

  it("releases the excluded range on cancellation and preserves append-only audit", async () => {
    await db.exec(`
      UPDATE rooms_reservations
         SET status = 'cancelled', cancelled_at = CURRENT_TIMESTAMP,
             cancelled_by_user_id = 'usr_test'
       WHERE id = 'rrsv_one';
    `);
    await db.exec(reservation("rrsv_replacement", "10:00", "11:00"));
    await expect(db.exec(allocation("ralc_replacement", "rrsv_replacement", "room-1")))
      .resolves.toBeDefined();

    await db.exec(`
      INSERT INTO rooms_audit_events(id, actor_user_id, action, resource_type)
      VALUES ('raud_test', 'usr_test', 'test_action', 'reservation');
    `);
    await expect(db.exec("DELETE FROM rooms_audit_events WHERE id = 'raud_test'"))
      .rejects.toThrow(/append-only/i);
  });

  it("rejects duplicate requested resource types", async () => {
    await expect(db.exec(`
      INSERT INTO rooms_reservations
        (id, display_name_snapshot, booking_date, starts_at, ends_at,
         original_ends_at, requested_resource_types, purpose, status, source)
      VALUES (
        'rrsv_duplicate_types', 'Test Member', '2026-08-01',
        '2026-08-01 10:00-07', '2026-08-01 10:30-07',
        '2026-08-01 10:30-07', ARRAY['room','room'],
        'meeting', 'confirmed', 'firebase_import'
      );
    `)).rejects.toThrow(/check constraint/i);
  });

  it("keeps explicitly marked legacy bundles readable but rejects new bundles", async () => {
    await expect(db.exec(`
      INSERT INTO rooms_reservations
        (id, display_name_snapshot, booking_date, starts_at, ends_at,
         original_ends_at, requested_resource_types, purpose, status, source)
      VALUES (
        'rrsv_new_bundle', 'Test Member', '2026-08-01',
        '2026-08-01 12:00-07', '2026-08-01 12:30-07',
        '2026-08-01 12:30-07', ARRAY['room','tv'], 'meeting', 'confirmed', 'member'
      );
    `)).rejects.toThrow(/check constraint/i);
    await expect(db.exec(`
      INSERT INTO rooms_reservations
        (id, display_name_snapshot, booking_date, starts_at, ends_at,
         original_ends_at, requested_resource_types, legacy_bundle,
         purpose, status, source)
      VALUES (
        'rrsv_legacy_bundle', 'Legacy Member', '2026-08-01',
        '2026-08-01 12:00-07', '2026-08-01 12:30-07',
        '2026-08-01 12:30-07', ARRAY['room','tv'], TRUE,
        'meeting', 'confirmed', 'firebase_import'
      );
    `)).resolves.toBeDefined();
    await expect(db.exec(`
      INSERT INTO rooms_reservations
        (id, display_name_snapshot, booking_date, starts_at, ends_at,
         original_ends_at, requested_resource_types, legacy_bundle,
         purpose, status, source)
      VALUES (
        'rrsv_spoofed_bundle', 'Test Member', '2026-08-01',
        '2026-08-01 12:00-07', '2026-08-01 12:30-07',
        '2026-08-01 12:30-07', ARRAY['room','tv'], TRUE,
        'meeting', 'confirmed', 'member'
      );
    `)).rejects.toThrow(/check constraint/i);
  });
});
