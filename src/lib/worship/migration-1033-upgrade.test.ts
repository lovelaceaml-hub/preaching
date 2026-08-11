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
    INSERT INTO partner_schema_migrations(version, applied_at)
    VALUES (1021, CURRENT_TIMESTAMP::TEXT);
  `);
  for (const filename of [
    "022_worship_duty.sql",
    "025_worship_release_integrity.sql",
  ]) {
    await db.exec(
      await readFile(join(process.cwd(), "migrations/partner", filename), "utf8"),
    );
  }
  await db.exec(`
    INSERT INTO partner_profiles(id, display_name, created_at, updated_at)
    VALUES
      ('usr_legacy', 'Legacy Member', CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT),
      ('usr_admin', 'Legacy Administrator', CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT),
      ('usr_spare', 'Legacy Spare', CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT);
    INSERT INTO worship_departments
      (id, name, slug, created_by_user_id)
    VALUES ('wdep_legacy', 'Legacy Worship', 'legacy-worship', 'usr_admin');
    INSERT INTO worship_roster_entries
      (id, department_id, user_id, display_name, created_by_user_id)
    VALUES
      ('wrost_legacy', 'wdep_legacy', 'usr_legacy', 'Legacy Member', 'usr_admin'),
      ('wrost_spare', 'wdep_legacy', 'usr_spare', 'Legacy Spare', 'usr_admin');
    INSERT INTO worship_duty_roles
      (id, department_id, name, stable_key, sheet_column_key, sheet_header,
       created_by_user_id)
    VALUES
      ('wrole_legacy', 'wdep_legacy', 'Legacy Duty', 'legacy_duty',
       'legacy_duty', 'Legacy Duty', 'usr_admin');
    INSERT INTO worship_services
      (id, service_date, service_slot, name, local_start_time, state, source,
       published_at, published_by_user_id, created_by_user_id)
    VALUES
      ('wsvc_legacy', '2026-08-15', 'saturday_morning', 'Legacy Service',
       '10:00', 'published', 'sheet', CURRENT_TIMESTAMP, 'usr_admin', 'usr_admin');
    INSERT INTO worship_publish_batches
      (id, department_id, service_id, state, expected_sheet_revision,
       observed_sheet_revision, requested_by_user_id, verified_by_user_id,
       verified_at)
    VALUES
      ('wpub_legacy', 'wdep_legacy', 'wsvc_legacy', 'verified',
       'legacy-revision', 'legacy-revision', 'usr_admin', 'usr_admin',
       CURRENT_TIMESTAMP);
    INSERT INTO worship_assignments
      (id, service_id, duty_role_id, roster_entry_id, state, source,
       publish_batch_id, acknowledged_at, acknowledged_by_user_id,
       created_by_user_id, updated_by_user_id)
    VALUES
      ('wasn_legacy', 'wsvc_legacy', 'wrole_legacy', 'wrost_legacy',
       'change_requested', 'manual', 'wpub_legacy', CURRENT_TIMESTAMP, 'usr_legacy',
       'usr_admin', 'usr_admin');
    INSERT INTO worship_assignments
      (id, service_id, duty_role_id, roster_entry_id, state, source,
       created_by_user_id, updated_by_user_id)
    VALUES
      ('wasn_replacement', 'wsvc_legacy', 'wrole_legacy', 'wrost_spare',
       'draft', 'manual', 'usr_admin', 'usr_admin');
    INSERT INTO worship_change_requests
      (id, assignment_id, requested_by_user_id, state, encrypted_payload,
       encryption_iv, encryption_auth_tag, encryption_key_version)
    VALUES
      ('wcrq_legacy', 'wasn_legacy', 'usr_legacy', 'pending',
       decode('00', 'hex'), decode('000000000000000000000000', 'hex'),
       decode('00000000000000000000000000000000', 'hex'), 1);
    INSERT INTO worship_change_requests
      (id, assignment_id, requested_by_user_id, state, encrypted_payload,
       encryption_iv, encryption_auth_tag, encryption_key_version,
       replacement_assignment_id, reviewed_by_user_id, reviewed_at)
    VALUES
      ('wcrq_approved', 'wasn_legacy', 'usr_legacy', 'approved',
       decode('00', 'hex'), decode('000000000000000000000000', 'hex'),
       decode('00000000000000000000000000000000', 'hex'), 1,
       'wasn_replacement', 'usr_admin', CURRENT_TIMESTAMP);
  `);
  await db.exec(
    await readFile(
      join(
        process.cwd(),
        "migrations/partner/033_worship_design_function.sql",
      ),
      "utf8",
    ),
  );
  await db.exec(
    await readFile(
      join(
        process.cwd(),
        "migrations/partner/036_worship_usage_privacy.sql",
      ),
      "utf8",
    ),
  );
}, 60_000);

afterAll(async () => {
  await db.close();
});

describe("Worship migration 1033 upgrade", () => {
  it("preserves legacy assignments, acknowledgement, and requests", async () => {
    const assignment = await db.query<{
      state: string;
      acknowledged_at: string | null;
      assignment_version: number;
      seen_at: string | null;
      confirmed_at: string | null;
    }>(`
      SELECT state, acknowledged_at, assignment_version, seen_at, confirmed_at
        FROM worship_assignments
       WHERE id = 'wasn_legacy'
    `);
    expect(assignment.rows[0]).toMatchObject({
      state: "change_requested",
      assignment_version: 1,
      seen_at: null,
      confirmed_at: null,
    });
    expect(assignment.rows[0]?.acknowledged_at).not.toBeNull();

    const request = await db.query<{
      state: string;
      workflow_state: string;
      category: string;
    }>(`
      SELECT state, workflow_state, category
        FROM worship_change_requests
       WHERE id = 'wcrq_legacy'
    `);
    expect(request.rows[0]).toEqual({
      state: "pending",
      workflow_state: "pending",
      category: "other",
    });
  });

  it("records the new schema version without changing the legacy version rows", async () => {
    const versions = await db.query<{ version: number }>(`
      SELECT version FROM partner_schema_migrations
       WHERE version IN (1021, 1022, 1025, 1033)
       ORDER BY version
    `);
    expect(versions.rows.map((row) => Number(row.version))).toEqual([
      1021,
      1022,
      1025,
      1033,
    ]);
  });

  it("backfills an old approval as prepared, not falsely resolved", async () => {
    const result = await db.query<{
      workflow_state: string;
      replacement_prepared_by_user_id: string | null;
      replacement_prepared_at: string | null;
      resolved_publish_batch_id: string | null;
    }>(`
      SELECT workflow_state, replacement_prepared_by_user_id,
             replacement_prepared_at, resolved_publish_batch_id
        FROM worship_change_requests WHERE id = 'wcrq_approved'
    `);
    expect(result.rows[0]).toMatchObject({
      workflow_state: "replacement_prepared",
      replacement_prepared_by_user_id: "usr_admin",
      resolved_publish_batch_id: null,
    });
    expect(result.rows[0]?.replacement_prepared_at).not.toBeNull();
  });

  it("resets versioned responses when the service timezone changes", async () => {
    await db.exec(`
      UPDATE worship_assignments
         SET seen_at = CURRENT_TIMESTAMP, seen_by_user_id = 'usr_legacy', seen_version = 1,
             confirmed_at = CURRENT_TIMESTAMP, confirmed_by_user_id = 'usr_legacy',
             confirmed_version = 1
       WHERE id = 'wasn_legacy';
      UPDATE worship_services SET timezone = 'America/Denver'
       WHERE id = 'wsvc_legacy';
    `);
    const result = await db.query<{
      assignment_version: number;
      seen_at: string | null;
      confirmed_at: string | null;
    }>(`SELECT assignment_version, seen_at, confirmed_at
          FROM worship_assignments WHERE id = 'wasn_legacy'`);
    expect(result.rows[0]).toEqual({
      assignment_version: 2,
      seen_at: null,
      confirmed_at: null,
    });
  });

  it("enforces same-member calendar replacement and scheduled usage retention", async () => {
    await db.exec(`
      INSERT INTO worship_calendar_feeds(id, user_id, token_hash)
      VALUES ('feed_old', 'usr_legacy', 'old_hash');
      UPDATE worship_calendar_feeds SET revoked_at = CURRENT_TIMESTAMP
       WHERE id = 'feed_old';
      INSERT INTO worship_calendar_feeds(id, user_id, token_hash)
      VALUES ('feed_new', 'usr_legacy', 'new_hash');
      UPDATE worship_calendar_feeds SET replaced_by_feed_id = 'feed_new'
       WHERE id = 'feed_old';
      INSERT INTO worship_usage_daily(usage_date, opens) VALUES (CURRENT_DATE, 1);
      ALTER TABLE worship_usage_daily DISABLE TRIGGER trg_worship_prune_usage_daily;
      INSERT INTO worship_usage_daily(usage_date, opens)
      VALUES (CURRENT_DATE - INTERVAL '2 years', 1);
      ALTER TABLE worship_usage_daily ENABLE TRIGGER trg_worship_prune_usage_daily;
      ALTER TABLE worship_usage_daily_visitors DISABLE TRIGGER trg_worship_prune_usage_daily_visitors;
      INSERT INTO worship_usage_daily_visitors(usage_date, visitor_token)
      VALUES ((CURRENT_TIMESTAMP AT TIME ZONE 'America/Los_Angeles')::DATE - INTERVAL '1 day', decode('aabb', 'hex'));
      ALTER TABLE worship_usage_daily_visitors ENABLE TRIGGER trg_worship_prune_usage_daily_visitors;
    `);
    const beforeScheduledRun = await db.query<{ count: number }>(
      "SELECT COUNT(*)::INTEGER AS count FROM worship_usage_daily",
    );
    expect(Number(beforeScheduledRun.rows[0]?.count)).toBe(2);
    const pruned = await db.query<{ count: number }>(
      "SELECT worship_prune_usage_daily_retention() AS count",
    );
    expect(Number(pruned.rows[0]?.count)).toBe(1);
    const usage = await db.query<{ usage_date: string }>(
      "SELECT usage_date::TEXT FROM worship_usage_daily ORDER BY usage_date",
    );
    expect(usage.rows).toHaveLength(1);
    const prunedVisitors = await db.query<{ count: number }>(
      "SELECT worship_prune_usage_daily_visitors() AS count",
    );
    expect(Number(prunedVisitors.rows[0]?.count)).toBe(1);
    const visitors = await db.query<{ count: number }>(
      "SELECT COUNT(*)::INTEGER AS count FROM worship_usage_daily_visitors",
    );
    expect(Number(visitors.rows[0]?.count)).toBe(0);

    await expect(db.exec(`
      UPDATE worship_calendar_feeds SET revoked_at = CURRENT_TIMESTAMP
       WHERE id = 'feed_new';
      INSERT INTO worship_calendar_feeds(id, user_id, token_hash)
      VALUES ('feed_admin', 'usr_admin', 'admin_hash');
      UPDATE worship_calendar_feeds SET replaced_by_feed_id = 'feed_admin'
       WHERE id = 'feed_new';
    `)).rejects.toThrow(/same member/i);
  });
});
