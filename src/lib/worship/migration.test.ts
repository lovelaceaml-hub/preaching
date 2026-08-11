import { PGlite } from "@electric-sql/pglite";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PartnerSql, SqlRunResult } from "@/lib/partner/db";
import {
  getWorshipAuthorizationSnapshot,
  getWorshipSnapshot,
} from "./db";

let db: PGlite;

function pgQuery(query: string): string {
  let index = 0;
  return query.replace(/\?/g, () => `$${++index}`);
}

function worshipTestSql(): PartnerSql {
  return {
    dialect: "postgres",
    async all<T extends Record<string, unknown>>(
      query: string,
      params: unknown[] = [],
    ): Promise<T[]> {
      const result = await db.query<T>(pgQuery(query), params);
      return result.rows;
    },
    async get<T extends Record<string, unknown>>(
      query: string,
      params: unknown[] = [],
    ): Promise<T | undefined> {
      return (await this.all<T>(query, params))[0];
    },
    async run(query: string, params: unknown[] = []): Promise<SqlRunResult> {
      const result = await db.query(pgQuery(query), params);
      return { changes: result.affectedRows ?? 0 };
    },
    async transaction<T>(): Promise<T> {
      throw new Error("This read-only adapter does not open transactions.");
    },
  };
}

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
  const migration = await readFile(
    join(process.cwd(), "migrations/partner/022_worship_duty.sql"),
    "utf8",
  );
  await db.exec(migration);
  const integrityMigration = await readFile(
    join(
      process.cwd(),
      "migrations/partner/025_worship_release_integrity.sql",
    ),
    "utf8",
  );
  await db.exec(integrityMigration);
  const revisedDesignMigration = await readFile(
    join(
      process.cwd(),
      "migrations/partner/033_worship_design_function.sql",
    ),
    "utf8",
  );
  await db.exec(revisedDesignMigration);
  const memberDeliveryMigration = await readFile(
    join(
      process.cwd(),
      "migrations/partner/035_worship_member_delivery.sql",
    ),
    "utf8",
  );
  await db.exec(memberDeliveryMigration);
  const usagePrivacyMigration = await readFile(
    join(
      process.cwd(),
      "migrations/partner/036_worship_usage_privacy.sql",
    ),
    "utf8",
  );
  await db.exec(usagePrivacyMigration);
}, 60_000);

afterAll(async () => {
  await db.close();
});

describe("Worship Duty migration", () => {
  it("creates the complete server-only schema with safe trigger search paths", async () => {
    const tables = await db.query<{ count: number }>(`
      SELECT COUNT(*)::INTEGER AS count
        FROM information_schema.tables
       WHERE table_schema = 'public'
         AND table_name LIKE 'worship_%'
    `);
    expect(Number(tables.rows[0]?.count)).toBeGreaterThanOrEqual(20);

    const unprotected = await db.query<{ count: number }>(`
      SELECT COUNT(*)::INTEGER AS count
        FROM pg_class class
        JOIN pg_namespace namespace ON namespace.oid = class.relnamespace
       WHERE namespace.nspname = 'public'
         AND class.relname LIKE 'worship_%'
         AND class.relkind = 'r'
         AND NOT class.relrowsecurity
    `);
    expect(Number(unprotected.rows[0]?.count)).toBe(0);

    const unsafeFunctions = await db.query<{ count: number }>(`
      SELECT COUNT(*)::INTEGER AS count
        FROM pg_proc procedure
        JOIN pg_namespace namespace ON namespace.oid = procedure.pronamespace
       WHERE namespace.nspname = 'public'
         AND procedure.proname LIKE 'worship_%'
         AND NOT (
           COALESCE(procedure.proconfig, ARRAY[]::TEXT[])
           @> ARRAY['search_path=public, pg_temp']
         )
    `);
    expect(Number(unsafeFunctions.rows[0]?.count)).toBe(0);

    const publicFunctionGrants = await db.query<{ count: number }>(`
      SELECT COUNT(*)::INTEGER AS count
        FROM information_schema.routine_privileges
       WHERE specific_schema = 'public'
         AND routine_name LIKE 'worship_%'
         AND grantee = 'PUBLIC'
    `);
    expect(Number(publicFunctionGrants.rows[0]?.count)).toBe(0);

    const unindexedForeignKeys = await db.query<{
      table_name: string;
      constraint_name: string;
    }>(`
      SELECT child.relname AS table_name,
             constraint_row.conname AS constraint_name
        FROM pg_constraint constraint_row
        JOIN pg_class child ON child.oid = constraint_row.conrelid
        JOIN pg_namespace namespace ON namespace.oid = child.relnamespace
       WHERE constraint_row.contype = 'f'
         AND namespace.nspname = 'public'
         AND child.relname LIKE 'worship_%'
         AND NOT EXISTS (
           SELECT 1
             FROM pg_index index_row
            WHERE index_row.indrelid = constraint_row.conrelid
              AND index_row.indisvalid
              AND constraint_row.conkey <@ index_row.indkey::SMALLINT[]
         )
       ORDER BY child.relname, constraint_row.conname
    `);
    expect(unindexedForeignKeys.rows).toEqual([]);
  });

  it("invalidates roster confirmation by advancing the department revision", async () => {
    await db.exec(`
      INSERT INTO partner_profiles(id, display_name, created_at, updated_at)
      VALUES ('usr_admin', 'Test Administrator', CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT);
      INSERT INTO worship_departments
        (id, name, slug, created_by_user_id)
      VALUES ('wdep_test', 'Test Worship', 'test-worship', 'usr_admin');
      INSERT INTO worship_roster_entries
        (id, department_id, user_id, display_name, created_by_user_id)
      VALUES ('wrost_one', 'wdep_test', 'usr_admin', 'Test Member', 'usr_admin');
      INSERT INTO worship_department_memberships
        (id, department_id, user_id, roster_entry_id, membership_role,
         invited_by_user_id)
      VALUES
        ('wmem_test', 'wdep_test', 'usr_admin', 'wrost_one', 'member',
         'usr_admin');
    `);
    const revision = await db.query<{ roster_revision: number }>(
      "SELECT roster_revision FROM worship_departments WHERE id = 'wdep_test'",
    );
    expect(Number(revision.rows[0]?.roster_revision)).toBe(2);
  });

  it("recognizes a worship-only profile through the shared identity", async () => {
    const sql = worshipTestSql();
    const authorization = await getWorshipAuthorizationSnapshot(
      "usr_admin",
      sql,
    );
    expect(authorization.memberships).toHaveLength(1);
    expect(authorization.isAppAdmin).toBe(false);

    const snapshot = await getWorshipSnapshot("usr_admin", {
      db: sql,
      fromDate: "2026-08-01",
      throughDate: "2026-08-31",
    });
    expect(snapshot.capabilities.accountRole).toBe("member");
    expect(snapshot.departments.map((department) => department.id)).toContain(
      "wdep_test",
    );
  });

  it("locks only the accommodation row when its optional roster link is joined", async () => {
    await db.exec(`
      INSERT INTO worship_accommodations
        (id, roster_entry_id, department_id, encrypted_payload, encryption_iv,
         encryption_auth_tag, encryption_key_version, updated_by_user_id)
      VALUES
        ('wacc_lock_test', 'wrost_one', 'wdep_test', decode('00', 'hex'),
         decode('000000000000000000000000', 'hex'),
         decode('00000000000000000000000000000000', 'hex'), 1, 'usr_admin');
    `);
    const result = await db.query<{ id: string }>(`
      SELECT accommodation.id
        FROM worship_accommodations accommodation
        LEFT JOIN worship_roster_entries roster
          ON roster.id = accommodation.roster_entry_id
       WHERE accommodation.id = 'wacc_lock_test'
       FOR UPDATE OF accommodation
    `);
    expect(result.rows).toEqual([{ id: "wacc_lock_test" }]);
  });

  it("blocks unconfirmed unavailable assignments and incompatible double duty", async () => {
    await db.exec(`
      INSERT INTO worship_duty_roles
        (id, department_id, name, stable_key, sheet_column_key, sheet_header,
         created_by_user_id)
      VALUES
        ('wrole_one', 'wdep_test', 'First Duty', 'first_duty',
         'first_duty', 'First Duty', 'usr_admin'),
        ('wrole_two', 'wdep_test', 'Second Duty', 'second_duty',
         'second_duty', 'Second Duty', 'usr_admin');
      INSERT INTO worship_services
        (id, service_date, service_slot, name, local_start_time, state, source,
         published_at, published_by_user_id, created_by_user_id)
      VALUES
        ('wsvc_test', '2026-08-01', 'saturday_morning', 'Saturday Morning',
         '10:00', 'published', 'generated', CURRENT_TIMESTAMP, 'usr_admin', 'usr_admin');
      INSERT INTO worship_unavailability
        (id, roster_entry_id, department_id, starts_at, ends_at,
         created_by_user_id)
      VALUES
        ('wun_test', 'wrost_one', 'wdep_test',
         '2026-08-01T16:00:00Z', '2026-08-01T20:00:00Z', 'usr_admin');
      INSERT INTO worship_unavailability_override_confirmations
        (id, roster_entry_id, service_id, duty_role_id, position,
         confirmed_by_user_id)
      VALUES
        ('wuoc_one', 'wrost_one', 'wsvc_test', 'wrole_one', 1, 'usr_admin'),
        ('wuoc_two', 'wrost_one', 'wsvc_test', 'wrole_two', 1, 'usr_admin');
    `);

    await expect(db.exec(`
      INSERT INTO worship_assignments
        (id, service_id, duty_role_id, roster_entry_id, source,
         created_by_user_id, updated_by_user_id)
      VALUES
        ('wasn_blocked', 'wsvc_test', 'wrole_one', 'wrost_one', 'manual',
         'usr_admin', 'usr_admin');
    `)).rejects.toThrow(/member confirmation/i);

    await db.exec(`
      INSERT INTO worship_assignments
        (id, service_id, duty_role_id, roster_entry_id, source,
         availability_override_confirmation_id,
         created_by_user_id, updated_by_user_id)
      VALUES
        ('wasn_one', 'wsvc_test', 'wrole_one', 'wrost_one', 'manual',
         'wuoc_one', 'usr_admin', 'usr_admin');
    `);
    await expect(db.exec(`
      INSERT INTO worship_assignments
        (id, service_id, duty_role_id, roster_entry_id, source,
         availability_override_confirmation_id,
         created_by_user_id, updated_by_user_id)
      VALUES
        ('wasn_two', 'wsvc_test', 'wrole_two', 'wrost_one', 'manual',
         'wuoc_two', 'usr_admin', 'usr_admin');
    `)).rejects.toThrow(/Double duty/i);

    await db.exec(`
      INSERT INTO worship_assignments
        (id, service_id, duty_role_id, roster_entry_id, source,
         availability_override_confirmation_id, double_duty_override_reason,
         created_by_user_id, updated_by_user_id)
      VALUES
        ('wasn_two', 'wsvc_test', 'wrole_two', 'wrost_one', 'manual',
         'wuoc_two', 'Coordinator confirmed the compatible timing',
         'usr_admin', 'usr_admin');
      INSERT INTO worship_publish_batches
        (id, department_id, service_id, requested_by_user_id, state,
         expected_sheet_revision, observed_sheet_revision, verified_at)
      VALUES
        ('wpb_test', 'wdep_test', 'wsvc_test', 'usr_admin', 'verified',
         'revision-one', 'revision-two', CURRENT_TIMESTAMP);
      UPDATE worship_assignments
         SET state = 'published', publish_batch_id = 'wpb_test'
       WHERE id IN ('wasn_one', 'wasn_two');
    `);
    const published = await db.query<{ count: string }>(`
      SELECT count(*)::TEXT AS count
        FROM worship_assignments
       WHERE id IN ('wasn_one', 'wasn_two') AND state = 'published'
    `);
    expect(Number(published.rows[0]?.count)).toBe(2);
  });

  it("blocks the same linked account from simultaneous duties across departments", async () => {
    await db.exec(`
      INSERT INTO worship_departments
        (id, name, slug, created_by_user_id)
      VALUES ('wdep_second', 'Second Department', 'second-department', 'usr_admin');
      INSERT INTO worship_roster_entries
        (id, department_id, user_id, display_name, created_by_user_id)
      VALUES ('wrost_second', 'wdep_second', 'usr_admin', 'Same Account', 'usr_admin');
      INSERT INTO worship_duty_roles
        (id, department_id, name, stable_key, sheet_column_key, sheet_header,
         created_by_user_id)
      VALUES ('wrole_second', 'wdep_second', 'Other Duty', 'other_duty',
              'other_duty', 'Other Duty', 'usr_admin');
    `);

    await expect(db.exec(`
      INSERT INTO worship_assignments
        (id, service_id, duty_role_id, roster_entry_id, source,
         created_by_user_id, updated_by_user_id)
      VALUES
        ('wasn_cross_department', 'wsvc_test', 'wrole_second',
         'wrost_second', 'manual', 'usr_admin', 'usr_admin');
    `)).rejects.toThrow(/Double duty/i);
  });

  it("keeps audit history append-only", async () => {
    await db.exec(`
      INSERT INTO worship_audit_events
        (id, actor_user_id, action, resource_type, resource_id)
      VALUES ('waud_test', 'usr_admin', 'test_action', 'test_resource', 'test');
    `);
    await expect(
      db.exec("DELETE FROM worship_audit_events WHERE id = 'waud_test'"),
    ).rejects.toThrow(/append-only/i);
  });

  it("adds version-aware responses and resets them after a material service change", async () => {
    await db.exec(`
      UPDATE worship_assignments
         SET seen_at = CURRENT_TIMESTAMP,
             seen_by_user_id = 'usr_admin',
             seen_version = assignment_version,
             confirmed_at = CURRENT_TIMESTAMP,
             confirmed_by_user_id = 'usr_admin',
             confirmed_version = assignment_version
       WHERE id = 'wasn_one';
      UPDATE worship_services
         SET local_start_time = '10:15'
       WHERE id = 'wsvc_test';
    `);
    const response = await db.query<{
      assignment_version: number;
      seen_at: string | null;
      confirmed_at: string | null;
    }>(`
      SELECT assignment_version, seen_at, confirmed_at
        FROM worship_assignments
       WHERE id = 'wasn_one'
    `);
    expect(Number(response.rows[0]?.assignment_version)).toBe(2);
    expect(response.rows[0]?.seen_at).toBeNull();
    expect(response.rows[0]?.confirmed_at).toBeNull();
  });

  it("requires bounded weekly availability and exact 24-hour request claims", async () => {
    await expect(db.exec(`
      INSERT INTO worship_unavailability
        (id, roster_entry_id, department_id, starts_at, ends_at,
         recurrence, created_by_user_id)
      VALUES
        ('wun_unbounded', 'wrost_one', 'wdep_test',
         '2026-08-10T16:00:00Z', '2026-08-10T18:00:00Z',
         'weekly', 'usr_admin');
    `)).rejects.toThrow();

    await db.exec(`
      INSERT INTO worship_unavailability
        (id, roster_entry_id, department_id, starts_at, ends_at,
         recurrence, recurrence_ends_on, created_by_user_id)
      VALUES
        ('wun_bounded', 'wrost_one', 'wdep_test',
         '2026-08-10T16:00:00Z', '2026-08-10T18:00:00Z',
         'weekly', '2026-10-01', 'usr_admin');
      INSERT INTO worship_change_requests
        (id, assignment_id, requested_by_user_id, encrypted_payload,
         encryption_iv, encryption_auth_tag, encryption_key_version,
         workflow_state, claimed_by_user_id, claimed_at, claim_expires_at)
      VALUES
        ('wcr_claim', 'wasn_one', 'usr_admin', decode('00', 'hex'),
         decode('000000000000000000000000', 'hex'),
         decode('00000000000000000000000000000000', 'hex'), 1,
         'claimed', 'usr_admin', '2026-08-10T12:00:00Z',
         '2026-08-11T12:00:00Z');
    `);
    await expect(db.exec(`
      UPDATE worship_change_requests
         SET claim_expires_at = '2026-08-12T12:00:00Z'
       WHERE id = 'wcr_claim';
    `)).rejects.toThrow();
  });

  it("protects new settings, calendar, usage, and sensitive-access tables", async () => {
    const expected = [
      "worship_organization_settings",
      "worship_department_feature_settings",
      "worship_member_preferences",
      "worship_calendar_feeds",
      "worship_song_viewer_departments",
      "worship_usage_daily",
      "worship_sensitive_detail_access",
    ];
    const protectedTables = await db.query<{ relname: string }>(`
      SELECT class.relname
        FROM pg_class class
        JOIN pg_namespace namespace ON namespace.oid = class.relnamespace
       WHERE namespace.nspname = 'public'
         AND class.relname = ANY($1)
         AND class.relrowsecurity
       ORDER BY class.relname
    `, [expected]);
    expect(protectedTables.rows.map((row) => row.relname).sort()).toEqual(
      expected.sort(),
    );

    await db.exec(`
      INSERT INTO worship_sensitive_detail_access
        (id, department_id, detail_type, detail_id, accessed_by_user_id, purpose)
      VALUES
        ('wsda_test', 'wdep_test', 'unavailability', 'wun_bounded',
         'usr_admin', 'Prepare the department schedule');
    `);
    await expect(db.exec(`
      UPDATE worship_sensitive_detail_access
         SET purpose = 'Changed purpose'
       WHERE id = 'wsda_test';
    `)).rejects.toThrow(/append-only/i);
  });
});
