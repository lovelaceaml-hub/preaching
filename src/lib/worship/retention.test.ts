import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";

let database: PGlite;

beforeAll(async () => {
  database = new PGlite();
  const legacyMigrationDirectory = path.join(
    process.cwd(),
    "migrations",
    "legacy",
  );
  const legacyMigrations = (await readdir(legacyMigrationDirectory))
    .filter((filename) => /^\d{3}_[a-z0-9_]+\.sql$/.test(filename))
    .sort();
  for (const filename of legacyMigrations) {
    await database.exec(
      await readFile(path.join(legacyMigrationDirectory, filename), "utf8"),
    );
  }
  const migrationDirectory = path.join(
    process.cwd(),
    "migrations",
    "partner",
  );
  const migrations = (await readdir(migrationDirectory))
    .filter((filename) => /^\d{3}_[a-z0-9_]+\.sql$/.test(filename))
    .sort();
  for (const filename of migrations) {
    await database.exec(
      await readFile(path.join(migrationDirectory, filename), "utf8"),
    );
  }
}, 60_000);

afterAll(async () => {
  await database.close();
});

describe("LV Zion retention contracts", () => {
  it("replaces old identifiable Worship history with anonymous totals", async () => {
    await database.exec(`
      INSERT INTO partner_profiles (
        id, display_name, active, created_at, updated_at
      ) VALUES (
        'usr_retention', 'Retention Test', 1,
        '2024-01-01T00:00:00Z', '2024-01-01T00:00:00Z'
      );
      INSERT INTO worship_departments (
        id, name, slug, created_by_user_id, created_at, updated_at
      ) VALUES (
        'wdep_retention', 'Retention Team', 'retention-team',
        'usr_retention', '2024-01-01T00:00:00Z', '2024-01-01T00:00:00Z'
      );
      INSERT INTO worship_duty_roles (
        id, department_id, name, stable_key, sheet_column_key, sheet_header,
        is_presider, created_by_user_id, created_at, updated_at
      ) VALUES (
        'wrol_retention', 'wdep_retention', 'Presider', 'retention_presider',
        'retention_presider', 'Presider', TRUE, 'usr_retention',
        '2024-01-01T00:00:00Z', '2024-01-01T00:00:00Z'
      );
      INSERT INTO worship_roster_entries (
        id, department_id, user_id, display_name, created_by_user_id,
        created_at, updated_at
      ) VALUES (
        'wrst_retention', 'wdep_retention', 'usr_retention', 'Retention Test',
        'usr_retention', '2024-01-01T00:00:00Z', '2024-01-01T00:00:00Z'
      );
      INSERT INTO worship_services (
        id, service_date, service_slot, name, local_start_time, state, source,
        published_at, published_by_user_id, created_by_user_id,
        created_at, updated_at
      ) VALUES (
        'wsvc_retention', '2024-01-02', 'tuesday', 'Tuesday Service',
        '20:00', 'published', 'generated', '2024-01-01T00:00:00Z',
        'usr_retention', 'usr_retention', '2024-01-01T00:00:00Z',
        '2024-01-01T00:00:00Z'
      );
      INSERT INTO worship_publish_batches (
        id, department_id, service_id, state, expected_sheet_revision,
        observed_sheet_revision, requested_by_user_id, verified_by_user_id,
        requested_at, verified_at
      ) VALUES (
        'wpub_retention', 'wdep_retention', 'wsvc_retention', 'verified',
        'revision-1', 'revision-1', 'usr_retention', 'usr_retention',
        '2024-01-01T00:00:00Z', '2024-01-01T00:00:00Z'
      );
      INSERT INTO worship_assignments (
        id, service_id, duty_role_id, roster_entry_id, state, source,
        publish_batch_id,
        created_by_user_id, updated_by_user_id, created_at, updated_at
      ) VALUES (
        'wasn_retention', 'wsvc_retention', 'wrol_retention',
        'wrst_retention', 'published', 'manual', 'wpub_retention', 'usr_retention',
        'usr_retention', '2024-01-01T00:00:00Z', '2024-01-01T00:00:00Z'
      );
      INSERT INTO worship_song_plans (
        id, service_id, presider_assignment_id, state, suggestion_mode,
        visibility_mode, created_by_user_id, created_at, updated_at
      ) VALUES (
        'wspl_retention', 'wsvc_retention', 'wasn_retention', 'draft',
        'manual', 'worship_team', 'usr_retention',
        '2024-01-01T00:00:00Z', '2024-01-01T00:00:00Z'
      );
      INSERT INTO worship_song_plan_items (
        id, song_plan_id, position, song_key, song_title, selection_source,
        created_at
      ) VALUES (
        'wspi_retention', 'wspl_retention', 1, 'song-1', 'Test Song',
        'manual', '2024-01-01T00:00:00Z'
      );
      INSERT INTO worship_audit_events (
        id, actor_user_id, department_id, action, resource_type, resource_id,
        before_json, after_json, reason, created_at
      ) VALUES (
        'waud_retention', 'usr_retention', 'wdep_retention',
        'assignment.publish', 'assignment', 'wasn_retention',
        '{"member":"Retention Test"}', '{"member":"Retention Test"}',
        'Test reason', '2024-01-01T00:00:00Z'
      );
    `);

    const purge = await database.query<{ purged: number }>(`
      SELECT worship_purge_expired_history('2025-01-01') AS purged
    `);
    const result = await database.query<{
      services: number;
      aggregate_count: number;
      song_count: number;
      audit_identifiers: number;
    }>(`
      SELECT
        (SELECT COUNT(*)::INTEGER FROM worship_services
          WHERE id = 'wsvc_retention') AS services,
        (SELECT assignment_count FROM worship_assignment_aggregates
          WHERE department_id = 'wdep_retention'
            AND duty_role_id = 'wrol_retention'
            AND period_start = '2024-01-02') AS aggregate_count,
        (SELECT use_count FROM worship_song_usage_history
          WHERE service_date = '2024-01-02'
            AND song_key = 'song-1') AS song_count,
        (SELECT num_nonnulls(
          actor_user_id, resource_id, before_json, after_json, reason
        ) FROM worship_audit_events
          WHERE id = 'waud_retention') AS audit_identifiers
    `);

    expect(Number(purge.rows[0]?.purged)).toBe(1);
    expect(result.rows[0]).toEqual({
      services: 0,
      aggregate_count: 1,
      song_count: 1,
      audit_identifiers: 0,
    });
  }, 30_000);

  it("keeps twelve months of member history and rejects a shorter cutoff", async () => {
    await database.exec(`
      INSERT INTO worship_services (
        id, service_date, service_slot, name, local_start_time, state, source,
        published_at, published_by_user_id, created_by_user_id,
        created_at, updated_at
      ) VALUES
        (
          'wsvc_retention_7m', (CURRENT_DATE - INTERVAL '7 months')::DATE,
          'saturday_morning', 'Seven-month service', '10:00', 'published',
          'generated', CURRENT_TIMESTAMP - INTERVAL '7 months',
          'usr_retention', 'usr_retention',
          CURRENT_TIMESTAMP - INTERVAL '7 months',
          CURRENT_TIMESTAMP - INTERVAL '7 months'
        ),
        (
          'wsvc_retention_13m', (CURRENT_DATE - INTERVAL '13 months')::DATE,
          'saturday_afternoon', 'Thirteen-month service', '16:00', 'published',
          'generated', CURRENT_TIMESTAMP - INTERVAL '13 months',
          'usr_retention', 'usr_retention',
          CURRENT_TIMESTAMP - INTERVAL '13 months',
          CURRENT_TIMESTAMP - INTERVAL '13 months'
        );
      INSERT INTO worship_publish_batches (
        id, department_id, service_id, state, expected_sheet_revision,
        observed_sheet_revision, requested_by_user_id, verified_by_user_id,
        requested_at, verified_at
      ) VALUES
        (
          'wpub_retention_7m', 'wdep_retention', 'wsvc_retention_7m',
          'verified', 'revision-7m', 'revision-7m', 'usr_retention',
          'usr_retention', CURRENT_TIMESTAMP - INTERVAL '7 months',
          CURRENT_TIMESTAMP - INTERVAL '7 months'
        ),
        (
          'wpub_retention_13m', 'wdep_retention', 'wsvc_retention_13m',
          'verified', 'revision-13m', 'revision-13m', 'usr_retention',
          'usr_retention', CURRENT_TIMESTAMP - INTERVAL '13 months',
          CURRENT_TIMESTAMP - INTERVAL '13 months'
        );
      INSERT INTO worship_assignments (
        id, service_id, duty_role_id, roster_entry_id, state, source,
        publish_batch_id, created_by_user_id, updated_by_user_id,
        created_at, updated_at
      ) VALUES
        (
          'wasn_retention_7m', 'wsvc_retention_7m', 'wrol_retention',
          'wrst_retention', 'published', 'manual', 'wpub_retention_7m',
          'usr_retention', 'usr_retention',
          CURRENT_TIMESTAMP - INTERVAL '7 months',
          CURRENT_TIMESTAMP - INTERVAL '7 months'
        ),
        (
          'wasn_retention_13m', 'wsvc_retention_13m', 'wrol_retention',
          'wrst_retention', 'published', 'manual', 'wpub_retention_13m',
          'usr_retention', 'usr_retention',
          CURRENT_TIMESTAMP - INTERVAL '13 months',
          CURRENT_TIMESTAMP - INTERVAL '13 months'
        );
    `);

    await expect(
      database.query(`
        SELECT worship_purge_expired_history(
          (CURRENT_DATE - INTERVAL '7 months')::DATE
        )
      `),
    ).rejects.toThrow(/cannot be newer than one year/);

    const purge = await database.query<{ purged: number }>(`
      SELECT worship_purge_expired_history() AS purged
    `);
    const remaining = await database.query<{ seven_months: number; thirteen_months: number }>(`
      SELECT
        (SELECT COUNT(*)::INTEGER FROM worship_services
          WHERE id = 'wsvc_retention_7m') AS seven_months,
        (SELECT COUNT(*)::INTEGER FROM worship_services
          WHERE id = 'wsvc_retention_13m') AS thirteen_months
    `);

    expect(Number(purge.rows[0]?.purged)).toBe(1);
    expect(remaining.rows[0]).toEqual({
      seven_months: 1,
      thirteen_months: 0,
    });
  }, 30_000);

  it("requires the trusted worker phase before erasing a DNC contact", async () => {
    await database.exec(`
      INSERT INTO partner_age_groups (
        id, name, created_at, updated_at
      ) VALUES (
        'age_retention', 'Retention Age Group',
        CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT
      );
      INSERT INTO partner_ministry_contacts (
        id, owner_user_id, age_group_id, visibility, status,
        last_activity_at, encrypted_payload, encryption_iv,
        encryption_auth_tag, encryption_key_version, created_at, updated_at
      ) VALUES (
        'cnt_retention', 'usr_retention', 'age_retention', 'collaborators',
        'dnc', CURRENT_TIMESTAMP - INTERVAL '25 months',
        decode('01', 'hex'), decode(repeat('00', 12), 'hex'),
        decode(repeat('00', 16), 'hex'), 1,
        CURRENT_TIMESTAMP - INTERVAL '25 months',
        CURRENT_TIMESTAMP - INTERVAL '25 months'
      );
      SELECT partner_prepare_contact_retention_notices();
    `);
    const queued = await database.query<{
      state: string;
      retention_delete_after: string;
    }>(`
      SELECT job.state, contact.retention_delete_after
        FROM partner_contact_retention_jobs job
        JOIN partner_ministry_contacts contact ON contact.id = job.contact_id
       WHERE job.contact_id = 'cnt_retention'
    `);
    expect(queued.rows[0]?.state).toBe("queued");
    expect(queued.rows[0]?.retention_delete_after).toBeTruthy();

    await database.exec(`
      SELECT * FROM partner_claim_contact_retention_jobs(1);
      SELECT partner_mark_contact_retention_prepared(
        'cnt_retention',
        TRUE,
        decode(repeat('ab', 32), 'hex')
      );
      UPDATE partner_ministry_contacts
         SET retention_delete_after = CURRENT_TIMESTAMP - INTERVAL '1 minute'
       WHERE id = 'cnt_retention';
      UPDATE partner_contact_retention_jobs
         SET not_before = CURRENT_TIMESTAMP - INTERVAL '2 minutes',
             erase_after = CURRENT_TIMESTAMP - INTERVAL '1 minute'
       WHERE contact_id = 'cnt_retention';
    `);
    const finalized = await database.query<{ erased: number }>(`
      SELECT partner_finalize_contact_retention(1) AS erased
    `);
    const remaining = await database.query<{
      contacts: number;
      blocks: number;
    }>(`
      SELECT
        (SELECT COUNT(*)::INTEGER FROM partner_ministry_contacts
          WHERE id = 'cnt_retention') AS contacts,
        (SELECT COUNT(*)::INTEGER FROM partner_ministry_dnc_blocks
          WHERE keyed_phone_hash = decode(repeat('ab', 32), 'hex')) AS blocks
    `);

    expect(Number(finalized.rows[0]?.erased)).toBe(1);
    expect(remaining.rows[0]).toEqual({ contacts: 0, blocks: 1 });
  }, 30_000);

  it("records database thresholds without inventing Vercel usage", async () => {
    await database.exec(`
      INSERT INTO partner_memberships (
        id, user_id, role, active, started_at, created_by
      ) VALUES (
        'mem_retention_admin', 'usr_retention', 'app_admin', 1,
        CURRENT_TIMESTAMP::TEXT, 'usr_retention'
      );
    `);
    const recorded = await database.query<{ snapshot_id: number }>(`
      SELECT lv_zion_record_usage_snapshot(1, NULL, NULL, NULL, NULL) AS snapshot_id
    `);
    const snapshot = await database.query<{
      threshold_percent: number;
      function_invocations: number | null;
      bandwidth_bytes: number | null;
      notifications: number;
    }>(`
      SELECT
        usage.threshold_percent,
        usage.function_invocations,
        usage.bandwidth_bytes,
        (
          SELECT COUNT(*)::INTEGER
            FROM partner_notifications notification
           WHERE notification.notification_type = 'storage_threshold'
             AND notification.recipient_user_id = 'usr_retention'
        ) AS notifications
      FROM lv_zion_usage_snapshots usage
      WHERE usage.id = ${Number(recorded.rows[0]?.snapshot_id)}
    `);

    expect(snapshot.rows[0]).toEqual({
      threshold_percent: 85,
      function_invocations: null,
      bandwidth_bytes: null,
      notifications: 1,
    });
  }, 30_000);
});
