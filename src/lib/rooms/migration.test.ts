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
  await db.exec(await readFile(
    join(process.cwd(), "migrations/partner/041_rooms_day_of_tools.sql"),
    "utf8",
  ));
  await db.exec(await readFile(
    join(process.cwd(), "migrations/partner/042_rooms_waitlist_push_live_updates.sql"),
    "utf8",
  ));
  await db.exec(await readFile(
    join(process.cwd(), "migrations/partner/043_rooms_coordinator_console.sql"),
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
      "SELECT version FROM partner_schema_migrations WHERE version IN (1039, 1040, 1041, 1042, 1043) ORDER BY version",
    );
    expect(migration.rows).toEqual([
      { version: 1039 }, { version: 1040 }, { version: 1041 },
      { version: 1042 }, { version: 1043 },
    ]);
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

  it("pins the schedule-lock search path without changing trigger behavior", async () => {
    const functionConfig = await db.query<{ proconfig: string[] | null }>(`
      SELECT proconfig
        FROM pg_proc
       WHERE oid = 'public.rooms_schedule_block_lock()'::regprocedure
    `);
    expect(functionConfig.rows[0]?.proconfig ?? []).toContain('search_path=""');

    await db.exec(`
      INSERT INTO rooms_schedule_blocks
        (id, booking_date, starts_at, ends_at, block_type, label)
      VALUES
        ('rblk_search_path_regression', '2026-08-01',
         '2026-08-01 10:00:00-07', '2026-08-01 11:00:00-07',
         'maintenance', 'Search path regression')
    `);
    const block = await db.query<{ id: string }>(
      `SELECT id FROM rooms_schedule_blocks WHERE id = 'rblk_search_path_regression'`,
    );
    expect(block.rows).toEqual([{ id: "rblk_search_path_regression" }]);
  });

  it("pins every new 042 trigger helper to an empty search path", async () => {
    const functions = await db.query<{ oid: string; proconfig: string[] | null }>(`
      SELECT oid::regprocedure::TEXT AS oid, proconfig
        FROM pg_proc
       WHERE oid IN (
         'public.rooms_waitlist_entry_guard()'::regprocedure,
         'public.rooms_waitlist_offer_guard()'::regprocedure,
         'public.rooms_push_subscription_guard()'::regprocedure,
         'public.rooms_waitlist_advancement_job_guard()'::regprocedure,
         'public.rooms_reject_waitlist_truncate()'::regprocedure
       )
       ORDER BY oid::regprocedure::TEXT
    `);
    expect(functions.rows).toHaveLength(5);
    for (const fn of functions.rows) {
      expect(fn.proconfig ?? [], fn.oid).toContain('search_path=""');
    }
  });

  it("keeps waitlist and Rooms push tables server-only with immutable evidence guards", async () => {
    const tables = await db.query<{ tablename: string; relrowsecurity: boolean }>(`
      SELECT class.relname AS tablename, class.relrowsecurity
        FROM pg_class class
        JOIN pg_namespace namespace ON namespace.oid = class.relnamespace
       WHERE namespace.nspname = 'public' AND class.relkind = 'r'
         AND class.relname IN ('rooms_waitlist_entries', 'rooms_waitlist_offers', 'rooms_waitlist_advancement_jobs', 'rooms_push_subscriptions')
       ORDER BY class.relname
    `);
    expect(tables.rows).toEqual([
      { tablename: "rooms_push_subscriptions", relrowsecurity: true },
      { tablename: "rooms_waitlist_advancement_jobs", relrowsecurity: true },
      { tablename: "rooms_waitlist_entries", relrowsecurity: true },
      { tablename: "rooms_waitlist_offers", relrowsecurity: true },
    ]);
    const browserGrants = await db.query<{ count: number }>(`
      SELECT COUNT(*)::INTEGER AS count
        FROM information_schema.role_table_grants
       WHERE table_name IN ('rooms_waitlist_entries', 'rooms_waitlist_offers', 'rooms_waitlist_advancement_jobs', 'rooms_push_subscriptions')
         AND grantee IN ('anon', 'authenticated')
    `);
    expect(Number(browserGrants.rows[0]?.count)).toBe(0);

    await db.exec(`
      INSERT INTO rooms_waitlist_entries
        (id, user_id, booking_date, starts_at, ends_at, resource_type, purpose, priority_level)
      VALUES ('rwl_guard', 'usr_test', '2026-08-01', '2026-08-01 10:00-07', '2026-08-01 10:30-07', 'room', 'meeting', 3);
    `);
    await expect(db.exec("UPDATE rooms_waitlist_entries SET purpose = 'contact' WHERE id = 'rwl_guard'"))
      .rejects.toThrow(/immutable/i);
    await db.exec("UPDATE rooms_waitlist_entries SET status = 'offered' WHERE id = 'rwl_guard'");
    await db.exec("UPDATE rooms_waitlist_entries SET status = 'waiting' WHERE id = 'rwl_guard'");
    await db.exec(`
      INSERT INTO rooms_waitlist_offers
        (id, entry_id, booking_date, starts_at, ends_at, resource_type,
         offered_unit_id, offered_at, expires_at)
      VALUES ('rwlo_guard', 'rwl_guard', '2026-08-01', '2026-08-01 10:00-07', '2026-08-01 10:30-07',
              'room', 'room-1', CURRENT_TIMESTAMP,
              (('2026-08-01'::DATE + '10:00'::TIME) AT TIME ZONE 'America/Los_Angeles') - INTERVAL '15 minutes');
    `);
    await expect(db.exec("UPDATE rooms_waitlist_offers SET resource_type = 'tv' WHERE id = 'rwlo_guard'"))
      .rejects.toThrow(/immutable/i);
    await db.exec("UPDATE rooms_waitlist_offers SET state = 'passed', responded_at = CURRENT_TIMESTAMP WHERE id = 'rwlo_guard'");
    await expect(db.exec("UPDATE rooms_waitlist_offers SET state = 'pending' WHERE id = 'rwlo_guard'"))
      .rejects.toThrow(/already resolved|status transition/i);
    await expect(db.exec("TRUNCATE TABLE rooms_waitlist_entries CASCADE"))
      .rejects.toThrow(/cannot be truncated/i);
    await expect(db.exec("TRUNCATE TABLE rooms_push_subscriptions CASCADE"))
      .rejects.toThrow(/cannot be truncated|cannot be truncated/i);
    await db.exec(`
      INSERT INTO rooms_waitlist_advancement_jobs
        (id, booking_date, starts_at, ends_at, resource_type)
      VALUES ('rwlj_guard', '2026-08-01', '2026-08-01 10:00-07', '2026-08-01 10:30-07', 'room');
    `);
    await expect(db.exec("UPDATE rooms_waitlist_advancement_jobs SET booking_date = '2026-08-02' WHERE id = 'rwlj_guard'"))
      .rejects.toThrow(/immutable/i);
    await db.exec("UPDATE rooms_waitlist_advancement_jobs SET state = 'completed', completed_at = CURRENT_TIMESTAMP WHERE id = 'rwlj_guard'");
    await expect(db.exec("UPDATE rooms_waitlist_advancement_jobs SET state = 'pending' WHERE id = 'rwlj_guard'"))
      .rejects.toThrow(/status transition|completed/i);
    await expect(db.exec("TRUNCATE TABLE rooms_waitlist_advancement_jobs CASCADE"))
      .rejects.toThrow(/cannot be truncated/i);

    await expect(db.exec(`
      INSERT INTO rooms_notifications(id, user_id, kind)
      VALUES ('rntf_waitlist_offer', 'usr_test', 'waitlist_offer'),
             ('rntf_waitlist_claimed', 'usr_test', 'waitlist_claimed');
    `)).resolves.toBeDefined();
    await expect(db.exec(`
      INSERT INTO rooms_notifications(id, user_id, kind)
      VALUES ('rntf_invalid_kind', 'usr_test', 'private_note');
    `)).rejects.toThrow(/kind|check/i);

    const notificationKinds = [
      "override_submitted", "override_approved", "override_declined",
      "override_displaced", "override_moved", "override_shortened",
      "replacement_offered", "priority_reclassified", "restoration_offered",
      "appeal_decided", "reservation_reminder", "reservation_extended",
      "transfer_offered", "transfer_accepted", "transfer_revoked",
      "issue_acknowledged", "waitlist_offer", "waitlist_claimed",
      "waitlist_passed", "waitlist_expired", "coordinator_reservation_edited",
    ];
    for (const [index, kind] of notificationKinds.entries()) {
      await expect(db.exec(
        `INSERT INTO rooms_notifications(id, user_id, kind)
         VALUES ('rntf_whitelist_${index}', 'usr_test', '${kind}')`,
      )).resolves.toBeDefined();
    }
    await db.exec("INSERT INTO rooms_notifications(id, user_id, kind) VALUES ('rntf_followup_check', 'usr_test', 'transfer_revoked')");
    await expect(db.exec(`
      INSERT INTO rooms_push_follow_ups(id, notification_id, action, actor_user_id)
      VALUES ('rpfu_missing_reason', 'rntf_followup_check', 'resolved', 'usr_test')
    `)).rejects.toThrow(/reason|check/i);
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

  it("adds the day-of tables with a server-only boundary", async () => {
    const tables = await db.query<{ tablename: string; relrowsecurity: boolean }>(`
      SELECT class.relname AS tablename, class.relrowsecurity
        FROM pg_class class
        JOIN pg_namespace namespace ON namespace.oid = class.relnamespace
       WHERE namespace.nspname = 'public'
         AND class.relkind = 'r'
         AND class.relname IN (
           'rooms_reservation_check_ins', 'rooms_reservation_extensions',
           'rooms_reservation_reminders', 'rooms_calendar_exports',
           'rooms_reservation_transfers', 'rooms_resource_issue_reports'
         )
       ORDER BY class.relname
    `);
    expect(tables.rows).toHaveLength(6);
    expect(tables.rows.every((row) => row.relrowsecurity)).toBe(true);
    // Section 5 widens the notification whitelist rather than replacing it.
    await expect(db.exec(`
      INSERT INTO rooms_notifications(id, user_id, kind)
      VALUES ('rntf_day_reminder', 'usr_test', 'reservation_reminder'),
             ('rntf_day_transfer', 'usr_test', 'transfer_accepted'),
             ('rntf_day_override', 'usr_test', 'override_displaced');
    `)).resolves.toBeDefined();
    await expect(db.exec(`
      INSERT INTO rooms_notifications(id, user_id, kind)
      VALUES ('rntf_day_bogus', 'usr_test', 'not_a_kind');
    `)).rejects.toThrow(/check constraint/i);
  });

  it("keeps check-ins, extensions, and calendar exports append-only", async () => {
    await db.exec(`
      INSERT INTO rooms_reservation_check_ins
        (id, reservation_id, member_user_id, booking_date)
      VALUES ('rchk_test', 'rrsv_override_target', 'usr_test', '2026-08-01');
      INSERT INTO rooms_reservation_extensions
        (id, reservation_id, extended_by_user_id, resource_unit_id, resource_type,
         booking_date, previous_ends_at, new_ends_at, added_minutes, version_before)
      VALUES ('rext_test', 'rrsv_override_target', 'usr_test', 'room-1', 'room',
              '2026-08-01', '2026-08-01 14:00-07', '2026-08-01 14:30-07', 30, 1);
      INSERT INTO rooms_calendar_exports(id, reservation_id, user_id, include_purpose)
      VALUES ('rcal_test', 'rrsv_override_target', 'usr_test', FALSE);
    `);
    for (const statement of [
      "UPDATE rooms_reservation_check_ins SET member_user_id = 'usr_test' WHERE id = 'rchk_test'",
      "DELETE FROM rooms_reservation_check_ins WHERE id = 'rchk_test'",
      "UPDATE rooms_reservation_extensions SET added_minutes = 60 WHERE id = 'rext_test'",
      "UPDATE rooms_calendar_exports SET include_purpose = TRUE WHERE id = 'rcal_test'",
    ]) {
      await expect(db.exec(statement)).rejects.toThrow(/append-only/i);
    }
    // Extensions are 30-minute increments at the database boundary too.
    await expect(db.exec(`
      INSERT INTO rooms_reservation_extensions
        (id, reservation_id, extended_by_user_id, resource_unit_id, resource_type,
         booking_date, previous_ends_at, new_ends_at, added_minutes, version_before)
      VALUES ('rext_bad', 'rrsv_override_target', 'usr_test', 'room-1', 'room',
              '2026-08-01', '2026-08-01 14:00-07', '2026-08-01 14:20-07', 20, 1);
    `)).rejects.toThrow(/check constraint/i);
  });

  it("freezes a resolved transfer offer and an acknowledged issue report", async () => {
    await db.exec(`
      INSERT INTO rooms_reservation_transfers
        (id, reservation_id, offered_by_user_id, reservation_version_at_offer,
         booking_date, starts_at, ends_at)
      VALUES ('rtrf_test', 'rrsv_override_target', 'usr_test', 1,
              '2026-08-01', '2026-08-01 13:00-07', '2026-08-01 14:00-07');
      INSERT INTO rooms_resource_issue_reports
        (id, resource_unit_id, resource_type, reported_by_user_id, report_text)
      VALUES ('riss_test', 'room-1', 'room', 'usr_test',
              'The projector cable is missing from this room.');
    `);
    await expect(db.exec("UPDATE rooms_reservation_transfers SET starts_at = '2026-08-01 12:00-07' WHERE id = 'rtrf_test'"))
      .rejects.toThrow(/immutable/i);
    await expect(db.exec("DELETE FROM rooms_reservation_transfers WHERE id = 'rtrf_test'"))
      .rejects.toThrow(/permanent/i);
    await expect(db.exec("UPDATE rooms_reservation_transfers SET state = 'revoked', responded_at = CURRENT_TIMESTAMP, responded_by_user_id = 'usr_test' WHERE id = 'rtrf_test'"))
      .resolves.toBeDefined();
    await expect(db.exec("UPDATE rooms_reservation_transfers SET state = 'accepted' WHERE id = 'rtrf_test'"))
      .rejects.toThrow(/already resolved/i);

    await expect(db.exec("UPDATE rooms_resource_issue_reports SET report_text = 'rewritten' WHERE id = 'riss_test'"))
      .rejects.toThrow(/immutable/i);
    await expect(db.exec("UPDATE rooms_resource_issue_reports SET status = 'acknowledged', acknowledged_by_user_id = 'usr_test', acknowledged_at = CURRENT_TIMESTAMP WHERE id = 'riss_test'"))
      .resolves.toBeDefined();
    await expect(db.exec("UPDATE rooms_resource_issue_reports SET status = 'open' WHERE id = 'riss_test'"))
      .rejects.toThrow(/already acknowledged/i);
    await expect(db.exec("DELETE FROM rooms_resource_issue_reports WHERE id = 'riss_test'"))
      .rejects.toThrow(/permanent/i);
  });

  it("lets only the named member accept a directed transfer offer", async () => {
    await db.exec(`
      INSERT INTO partner_profiles(id, display_name, created_at, updated_at)
      VALUES ('usr_named', 'Named Member', CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT),
             ('usr_other', 'Other Member', CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT);
      INSERT INTO rooms_reservation_transfers
        (id, reservation_id, offered_by_user_id, offered_to_user_id,
         reservation_version_at_offer, booking_date, starts_at, ends_at)
      VALUES ('rtrf_directed', 'rrsv_override_target', 'usr_test', 'usr_named', 1,
              '2026-08-01', '2026-08-01 13:00-07', '2026-08-01 14:00-07');
    `);
    // Somebody other than the named recipient cannot land the acceptance, even
    // by writing the row directly.
    await expect(db.exec(`
      UPDATE rooms_reservation_transfers
         SET state = 'accepted', accepted_by_user_id = 'usr_other',
             responded_at = CURRENT_TIMESTAMP, responded_by_user_id = 'usr_other'
       WHERE id = 'rtrf_directed'
    `)).rejects.toThrow(/directed at another member/i);
    await expect(db.exec(`
      UPDATE rooms_reservation_transfers
         SET state = 'accepted', accepted_by_user_id = 'usr_named',
             responded_at = CURRENT_TIMESTAMP, responded_by_user_id = 'usr_named'
       WHERE id = 'rtrf_directed'
    `)).resolves.toBeDefined();
  });

  it("ties an extension to a real numbered unit", async () => {
    await expect(db.exec(`
      INSERT INTO rooms_reservation_extensions
        (id, reservation_id, extended_by_user_id, resource_unit_id, resource_type,
         booking_date, previous_ends_at, new_ends_at, added_minutes, version_before)
      VALUES ('rext_ghost', 'rrsv_override_target', 'usr_test', 'room-99', 'room',
              '2026-08-01', '2026-08-01 14:00-07', '2026-08-01 14:30-07', 30, 1);
    `)).rejects.toThrow(/foreign key/i);
  });

  it("refuses to let day-of evidence be truncated away", async () => {
    for (const table of [
      "rooms_reservation_check_ins",
      "rooms_reservation_extensions",
      "rooms_reservation_reminders",
      "rooms_calendar_exports",
      "rooms_reservation_transfers",
      "rooms_resource_issue_reports",
    ]) {
      await expect(db.exec(`TRUNCATE TABLE ${table} CASCADE`))
        .rejects.toThrow(/cannot be truncated/i);
    }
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

  it("adds the coordinator console tables with a server-only boundary", async () => {
    const tables = await db.query<{ tablename: string; relrowsecurity: boolean }>(`
      SELECT class.relname AS tablename, class.relrowsecurity
        FROM pg_class class
        JOIN pg_namespace namespace ON namespace.oid = class.relnamespace
       WHERE namespace.nspname = 'public' AND class.relkind = 'r'
         AND class.relname IN ('rooms_resource_holds', 'rooms_push_follow_ups')
       ORDER BY class.relname
    `);
    expect(tables.rows).toEqual([
      { tablename: "rooms_push_follow_ups", relrowsecurity: true },
      { tablename: "rooms_resource_holds", relrowsecurity: true },
    ]);
    const browserGrants = await db.query<{ count: number }>(`
      SELECT COUNT(*)::INTEGER AS count
        FROM information_schema.role_table_grants
       WHERE table_name IN ('rooms_resource_holds', 'rooms_push_follow_ups')
         AND grantee IN ('anon', 'authenticated')
    `);
    expect(Number(browserGrants.rows[0]?.count)).toBe(0);
  });

  it("keeps manual hold terms immutable, ending one-way, and push follow-ups append-only with one resolution per notification", async () => {
    await db.exec(`
      INSERT INTO rooms_resource_holds
        (id, resource_type, resource_unit_id, booking_date, starts_at, ends_at,
         hold_kind, label, reason, created_by_user_id)
      VALUES ('rhld_guard', 'room', 'room-1', '2026-08-01',
              '2026-08-01 15:00-07', '2026-08-01 16:00-07',
              'maintenance', 'Maintenance', 'A long enough hold reason.', 'usr_test');
      INSERT INTO rooms_notifications(id, user_id, kind)
      VALUES ('rntf_follow_guard', 'usr_test', 'coordinator_reservation_edited');
      INSERT INTO rooms_push_follow_ups(id, notification_id, action, actor_user_id)
      VALUES ('rpfu_retry_guard', 'rntf_follow_guard', 'retried', 'usr_test');
    `);
    await expect(db.exec("UPDATE rooms_resource_holds SET label = 'Changed' WHERE id = 'rhld_guard'"))
      .rejects.toThrow(/immutable/i);
    await expect(db.exec("UPDATE rooms_resource_holds SET active = FALSE, ended_at = CURRENT_TIMESTAMP, ended_by_user_id = 'usr_test', ending_reason = 'No longer needed' WHERE id = 'rhld_guard'"))
      .resolves.toBeDefined();
    await expect(db.exec("UPDATE rooms_resource_holds SET active = TRUE WHERE id = 'rhld_guard'"))
      .rejects.toThrow(/one-way|ended|only/i);
    await expect(db.exec("UPDATE rooms_push_follow_ups SET action = 'resolved' WHERE id = 'rpfu_retry_guard'"))
      .rejects.toThrow(/append-only/i);
    await db.exec("INSERT INTO rooms_push_follow_ups(id, notification_id, action, reason, actor_user_id) VALUES ('rpfu_resolve_guard', 'rntf_follow_guard', 'resolved', 'Resolved after review', 'usr_test')");
    await expect(db.exec("INSERT INTO rooms_push_follow_ups(id, notification_id, action, reason, actor_user_id) VALUES ('rpfu_resolve_guard_2', 'rntf_follow_guard', 'resolved', 'Second resolution', 'usr_test')"))
      .rejects.toThrow(/duplicate|unique/i);
  });

  it("refuses to truncate console evidence", async () => {
    for (const table of ["rooms_resource_holds", "rooms_push_follow_ups"]) {
      await expect(db.exec(`TRUNCATE TABLE ${table} CASCADE`))
        .rejects.toThrow(/cannot be truncated/i);
    }
  });

  it("pins every new 043 helper to an empty search path", async () => {
    const functions = await db.query<{ oid: string; proconfig: string[] | null }>(`
      SELECT oid::regprocedure::TEXT AS oid, proconfig
        FROM pg_proc
       WHERE oid IN (
         'public.rooms_resource_hold_lock()'::regprocedure,
         'public.rooms_resource_hold_guard()'::regprocedure,
         'public.rooms_push_follow_up_guard()'::regprocedure,
         'public.rooms_reject_console_truncate()'::regprocedure
       )
       ORDER BY oid::regprocedure::TEXT
    `);
    expect(functions.rows).toHaveLength(4);
    for (const fn of functions.rows) {
      expect(fn.proconfig ?? [], fn.oid).toContain('search_path=""');
    }
  });
});
