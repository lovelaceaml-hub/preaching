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
  await db.exec(await readFile(
    join(process.cwd(), "migrations/partner/040_rooms_priority_overrides.sql"),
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
      "SELECT version FROM partner_schema_migrations WHERE version IN (1039, 1040) ORDER BY version",
    );
    expect(migration.rows).toEqual([{ version: 1039 }, { version: 1040 }]);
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

  it("adds the priority-override tables with a server-only boundary", async () => {
    const tables = await db.query<{ tablename: string; relrowsecurity: boolean }>(`
      SELECT class.relname AS tablename, class.relrowsecurity
        FROM pg_class class
        JOIN pg_namespace namespace ON namespace.oid = class.relnamespace
       WHERE namespace.nspname = 'public'
         AND class.relkind = 'r'
         AND class.relname IN (
           'rooms_override_requests', 'rooms_override_decisions',
           'rooms_override_replacement_offers', 'rooms_restoration_holds',
           'rooms_override_appeals', 'rooms_priority_reclassifications',
           'rooms_override_suspensions', 'rooms_notifications',
           'rooms_notification_deliveries'
         )
       ORDER BY class.relname
    `);
    expect(tables.rows).toHaveLength(9);
    expect(tables.rows.every((row) => row.relrowsecurity)).toBe(true);
  });

  it("keeps override decisions and reclassifications append-only", async () => {
    await db.exec(reservation("rrsv_override_target", "13:00", "14:00"));
    await db.exec(`
      INSERT INTO rooms_override_requests
        (id, requester_user_id, submitted_by_user_id, target_reservation_id,
         target_reservation_version, target_priority_level, booking_date,
         starts_at, ends_at, resource_type, purpose, priority_level,
         effective_priority_level, operational_reason, slot_reason,
         alternatives_checked)
      VALUES (
        'rovr_test', 'usr_test', 'usr_test', 'rrsv_override_target', 1, 4,
        '2026-08-01', '2026-08-01 13:00-07', '2026-08-01 14:00-07',
        'room', 'contact', 1, 1,
        'A sufficiently long operational reason.',
        'A sufficiently long slot reason.', TRUE
      );
      INSERT INTO rooms_override_decisions
        (id, request_id, decided_by_user_id, outcome, resolution,
         target_reservation_id, target_version_before,
         requester_priority_level, target_priority_level, comparison_json)
      VALUES (
        'rovd_test', 'rovr_test', 'usr_test', 'approved', 'cancellation',
        'rrsv_override_target', 1, 1, 4, '{}'::JSONB
      );
      INSERT INTO rooms_priority_reclassifications
        (id, request_id, original_purpose, original_priority_level,
         corrected_purpose, corrected_priority_level, reason, corrected_by_user_id)
      VALUES (
        'rrcl_test', 'rovr_test', 'contact', 1, 'meeting', 3,
        'A sufficiently long correction reason.', 'usr_test'
      );
    `);
    await expect(db.exec("UPDATE rooms_override_decisions SET outcome = 'declined' WHERE id = 'rovd_test'"))
      .rejects.toThrow(/append-only/i);
    await expect(db.exec("DELETE FROM rooms_priority_reclassifications WHERE id = 'rrcl_test'"))
      .rejects.toThrow(/append-only/i);
    // The request itself is status-transition-only: evidence cannot be rewritten.
    await expect(db.exec("UPDATE rooms_override_requests SET slot_reason = 'rewritten evidence' WHERE id = 'rovr_test'"))
      .rejects.toThrow(/immutable/i);
    await expect(db.exec("DELETE FROM rooms_override_requests WHERE id = 'rovr_test'"))
      .rejects.toThrow(/permanent/i);
    // A status transition that is not on the whitelist is refused outright.
    await expect(db.exec("UPDATE rooms_override_requests SET status = 'withdrawn', decided_at = CURRENT_TIMESTAMP WHERE id = 'rovr_test'"))
      .resolves.toBeDefined();
    await expect(db.exec("UPDATE rooms_override_requests SET status = 'approved' WHERE id = 'rovr_test'"))
      .rejects.toThrow(/already decided/i);
    // Once terminal, every column is frozen — not just the status.
    await expect(db.exec("UPDATE rooms_override_requests SET effective_priority_level = 4 WHERE id = 'rovr_test'"))
      .rejects.toThrow(/already decided/i);
  });

  it("refuses to let permanent override evidence be truncated away", async () => {
    for (const table of [
      "rooms_override_requests",
      "rooms_override_decisions",
      "rooms_priority_reclassifications",
      "rooms_override_appeals",
      "rooms_restoration_holds",
      "rooms_override_replacement_offers",
      "rooms_override_suspensions",
      "rooms_notifications",
    ]) {
      await expect(db.exec(`TRUNCATE TABLE ${table} CASCADE`))
        .rejects.toThrow(/cannot be truncated/i);
    }
  });

  it("ties an offered decision to the replacement-offer resolution", async () => {
    await expect(db.exec(`
      INSERT INTO rooms_override_decisions
        (id, request_id, decided_by_user_id, outcome, resolution,
         target_reservation_id, target_version_before,
         requester_priority_level, target_priority_level, comparison_json)
      VALUES (
        'rovd_bad_offer', 'rovr_test', 'usr_test', 'offered', 'cancellation',
        'rrsv_override_target', 1, 1, 4, '{}'::JSONB
      );
    `)).rejects.toThrow(/check constraint/i);
  });

  it("keeps one active override suspension per member without blocking the next", async () => {
    await db.exec(`
      INSERT INTO rooms_override_suspensions
        (id, user_id, reason, starts_at, ends_at, created_by_user_id)
      VALUES (
        'rsus_first', 'usr_test', 'A suspension long enough to be accepted.',
        '2026-08-01 10:00-07', '2026-08-01 11:00-07', 'usr_test'
      );
    `);
    // A second live suspension is refused...
    await expect(db.exec(`
      INSERT INTO rooms_override_suspensions
        (id, user_id, reason, starts_at, ends_at, created_by_user_id)
      VALUES (
        'rsus_second', 'usr_test', 'A suspension long enough to be accepted.',
        '2026-08-01 12:00-07', '2026-08-01 13:00-07', 'usr_test'
      );
    `)).rejects.toThrow(/duplicate key|unique/i);
    // ...but once the first is closed out, the next one is allowed.
    await db.exec("UPDATE rooms_override_suspensions SET expired_at = ends_at WHERE id = 'rsus_first'");
    await expect(db.exec(`
      INSERT INTO rooms_override_suspensions
        (id, user_id, reason, starts_at, ends_at, created_by_user_id)
      VALUES (
        'rsus_second', 'usr_test', 'A suspension long enough to be accepted.',
        '2026-08-01 12:00-07', '2026-08-01 13:00-07', 'usr_test'
      );
    `)).resolves.toBeDefined();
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
