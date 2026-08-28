import { PGlite } from "@electric-sql/pglite";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { PartnerActor } from "@/lib/partner/types";
import type { PartnerSql, SqlRunResult } from "@/lib/partner/db";

import { ingestWorshipBackupReceipt } from "./backup-receipts";
import { applyWorshipEntryRepair } from "./entry-repair";

let database: PGlite;
const testExpectedShape = { sourceCellCount: 2, unmatchedCount: 2 };

function pgQuery(query: string): string {
  let index = 0;
  return query.replace(/\?/g, () => `$${++index}`);
}

function adapter(target: PGlite): PartnerSql {
  const sql: PartnerSql = {
    dialect: "postgres",
    async all<T extends Record<string, unknown>>(query: string, params: unknown[] = []): Promise<T[]> {
      return (await target.query<T>(pgQuery(query), params)).rows;
    },
    async get<T extends Record<string, unknown>>(query: string, params: unknown[] = []): Promise<T | undefined> {
      return (await sql.all<T>(query, params))[0];
    },
    async run(query: string, params: unknown[] = []): Promise<SqlRunResult> {
      const result = await target.query(pgQuery(query), params);
      return { changes: result.affectedRows ?? 0 };
    },
    async transaction<T>(work: (tx: PartnerSql) => Promise<T>): Promise<T> {
      await target.exec("BEGIN");
      try {
        const result = await work(sql);
        await target.exec("COMMIT");
        return result;
      } catch (error) {
        await target.exec("ROLLBACK");
        throw error;
      }
    },
  };
  return sql;
}

const actor: PartnerActor = {
  sessionId: "session_entry_repair",
  user: {
    id: "usr_admin",
    displayName: "Admin",
    username: "admin",
    memberTitle: null,
    language: "en",
    active: true,
  },
  memberships: [],
  modules: { worship: true, rooms: false },
  isAppAdmin: true,
  ageGroupIds: [],
  managedGroupIds: [],
  managedUnitIds: [],
  capabilities: {} as PartnerActor["capabilities"],
};

const headers = [
  "",
  "2026 WORSHIP DUTY SCHEDULE Date May 2026 June 2026 July 2026 August 2026",
  "Service",
  "Worship",
  "WORSHIP Presider",
  "Sermon",
  "Prayer of Thanks",
  "Closing Prayer",
  "Choir Song",
  "USHER SISTERS Usher Door",
  "Usher Front",
  "Usher Back",
  "USHER BROTHERS Usher #1",
  "Usher #2",
  "Lobby Security",
  "LOBBY Lobby Desk #1",
  "Lobby Desk #2",
  "TRANSLATION Translation #1",
  "Translation #2",
  "MEDIA Media Booth #1",
  "Media Booth #2",
];

function sourceRow(): string[] {
  const row = Array.from({ length: headers.length }, () => "");
  row[1] = "Sat, Aug 01";
  row[2] = "Morning";
  row[3] = "Sabbath Day";
  row[4] = "B.Gio";
  row[5] = "S.Unknown";
  return row;
}

function gateway(options: { changeOnReadAt?: number } = {}) {
  let call = 0;
  return {
    async readRanges(ranges: readonly string[]) {
      call += 1;
        if (call % 2 === 1) {
          return [
            { range: ranges[0], values: [headers] },
            { range: ranges[1], values: [["Sat, Aug 01", "Morning"], ["Sat, Jul 25", "Morning"], ["Sat, Sep 05", "Morning"]] },
          ];
      }
      const values = sourceRow();
      if (options.changeOnReadAt && call >= options.changeOnReadAt) values[4] = "B.Other";
      return [{ range: ranges[0], values: [values] }];
    },
  };
}

async function addFreshReceipt(runId: string): Promise<void> {
  const now = Date.now();
  await ingestWorshipBackupReceipt(
    {
      format: "lv-zion-backup-receipt",
      version: 1,
      runId,
      source: "supabase-preaching",
      completedAt: new Date(now - 10 * 60_000).toISOString(),
      verifiedAt: new Date(now - 5 * 60_000).toISOString(),
      counts: { tables: 489, rows: 9015, skipped: 82 },
      encrypted: { bytes: 1024, sha256: "a".repeat(64) },
      offsite: { verified: true, encryptedFileCount: 110 },
    },
    { db: adapter(database) },
  );
}

beforeAll(async () => {
  database = new PGlite();
  await database.exec(`
    CREATE TABLE partner_schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL);
    CREATE TABLE partner_profiles (
      id TEXT PRIMARY KEY,
      display_name TEXT NOT NULL,
      member_title TEXT,
      active BOOLEAN NOT NULL DEFAULT TRUE,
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
    INSERT INTO partner_schema_migrations(version, applied_at) VALUES (1022, CURRENT_TIMESTAMP::TEXT);
    INSERT INTO partner_profiles(id, display_name, active, created_at, updated_at)
      VALUES ('usr_admin', 'Admin', TRUE, CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT);
    INSERT INTO partner_global_role_appointments(id, user_id, role, started_at)
      VALUES ('wgra_admin', 'usr_admin', 'app_admin', CURRENT_TIMESTAMP);
  `);
  await database.exec(await readFile(join(process.cwd(), "migrations/partner/022_worship_duty.sql"), "utf8"));
  await database.exec(await readFile(join(process.cwd(), "migrations/partner/025_worship_release_integrity.sql"), "utf8"));
  await database.exec(await readFile(join(process.cwd(), "migrations/partner/042_worship_backup_receipts.sql"), "utf8"));
  await database.exec(`
    INSERT INTO worship_departments(id, name, slug, created_by_user_id)
      VALUES
        ('wdep_worship', 'Worship', 'worship', 'usr_admin'),
        ('wdep_media', 'Media', 'media', 'usr_admin');
    INSERT INTO worship_duty_roles
      (id, department_id, name, stable_key, sheet_column_key, sheet_header,
       positions_per_service, created_by_user_id)
      VALUES
      ('wrole_presider', 'wdep_worship', 'Presider', 'presider', 'presider', 'Presider', 1, 'usr_admin'),
      ('wrole_sermon', 'wdep_worship', 'Sermon', 'sermon', 'sermon', 'Sermon', 1, 'usr_admin'),
      ('wrole_media_1', 'wdep_media', 'Media Booth #1', 'media_booth_1', 'media_booth_1', 'Media Booth #1', 1, 'usr_admin');
    INSERT INTO worship_roster_entries
      (id, department_id, display_name, active, created_by_user_id, created_at, updated_at)
      VALUES
        ('wros_giomar', 'wdep_worship', 'B. Giomar', TRUE, 'usr_admin', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
        ('wros_old', 'wdep_worship', 'S. Old', TRUE, 'usr_admin', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
        ('wros_media', 'wdep_media', 'Media Operator', TRUE, 'usr_admin', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);
    INSERT INTO worship_services
      (id, service_date, service_slot, name, local_start_time, timezone, state,
       source, published_at, published_by_user_id, created_by_user_id, created_at, updated_at)
      VALUES ('wsvc_aug_01', '2026-08-01', 'saturday_morning', 'Sabbath Morning', '09:00',
              'America/Los_Angeles', 'published', 'sheet', CURRENT_TIMESTAMP, 'usr_admin',
              'usr_admin', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);
    INSERT INTO worship_publish_batches
      (id, department_id, state, expected_sheet_revision, observed_sheet_revision,
       write_manifest, requested_by_user_id, verified_by_user_id, requested_at, verified_at)
      VALUES ('wpub_seed', 'wdep_worship', 'verified', 'seed', 'seed', '{}',
              'usr_admin', 'usr_admin', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);
    INSERT INTO worship_publish_batches
      (id, department_id, state, expected_sheet_revision, observed_sheet_revision,
       write_manifest, requested_by_user_id, verified_by_user_id, requested_at, verified_at)
      VALUES ('wpub_media_seed', 'wdep_media', 'verified', 'seed', 'seed', '{}',
              'usr_admin', 'usr_admin', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);
    INSERT INTO worship_assignments
      (id, service_id, duty_role_id, roster_entry_id, position, state, source,
       publish_batch_id, created_by_user_id, updated_by_user_id, created_at, updated_at)
      VALUES ('wasn_seed', 'wsvc_aug_01', 'wrole_sermon', 'wros_old', 1, 'published', 'manual',
              'wpub_seed', 'usr_admin', 'usr_admin', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);
    INSERT INTO worship_assignments
      (id, service_id, duty_role_id, roster_entry_id, position, state, source,
       publish_batch_id, created_by_user_id, updated_by_user_id, created_at, updated_at)
      VALUES ('wasn_seed_same', 'wsvc_aug_01', 'wrole_presider', 'wros_giomar', 1, 'published', 'manual',
              'wpub_seed', 'usr_admin', 'usr_admin', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);
  `);
});

afterAll(async () => {
  await database.close();
});

describe("August Entry repair apply", () => {
  it("writes a verified repair batch, records a clear in that batch, and is idempotent", async () => {
    const db = adapter(database);
    const input = {
      month: "2026-08",
      expectedRevision: "sha256:" + "0".repeat(64),
      resolutions: {
        "3:E:1": { decision: "assign", rosterEntryId: "wros_giomar" },
        "3:F:1": { decision: "leave_empty", reason: "No active same-department roster entry." },
      },
    };
    const previewGateway = gateway();
    const previewModule = await import("./entry-repair");
    const preview = await previewModule.previewWorshipEntryRepair(
      actor,
      { month: "2026-08", resolutions: input.resolutions },
      { db, gateway: previewGateway, expectedShape: testExpectedShape },
    );
    input.expectedRevision = preview.expectedRevision;
    expect(preview.canApply).toBe(true);
    expect(preview.mediaEmpty).toBe(true);

    await addFreshReceipt("run-entry-repair-1");
    const first = await applyWorshipEntryRepair(actor, input, { db, gateway: gateway(), expectedShape: testExpectedShape });
    expect(first).toMatchObject({ noOp: false, changedAssignmentCount: 1, insertedAssignmentCount: 0, clearedAssignmentCount: 1, publishBatchCount: 1 });

    const cleared = await db.get<{ state: string; publish_batch_id: string }>(
      "SELECT state, publish_batch_id FROM worship_assignments WHERE id = ?",
      ["wasn_seed"],
    );
    expect(cleared).toMatchObject({ state: "cancelled" });
    expect(cleared?.publish_batch_id).not.toBeNull();

    const second = await applyWorshipEntryRepair(actor, input, { db, gateway: gateway(), expectedShape: testExpectedShape });
    expect(second).toMatchObject({ noOp: true, changedAssignmentCount: 0, publishBatchCount: 0 });
    const counts = await db.get<{ assignments: string; batches: string }>(
      `SELECT
        (SELECT count(*) FROM worship_assignments WHERE service_id = 'wsvc_aug_01' AND state <> 'replaced') AS assignments,
        (SELECT count(*) FROM worship_publish_batches WHERE department_id = 'wdep_worship') AS batches`,
    );
    expect(Number(counts?.assignments)).toBe(2);
    expect(Number(counts?.batches)).toBe(2);

    const consumed = await db.get<{ consumed_at: string; consumed_by_audit_id: string }>(
      "SELECT consumed_at, consumed_by_audit_id FROM worship_backup_receipts WHERE run_id = ?",
      ["run-entry-repair-1"],
    );
    expect(consumed?.consumed_at).not.toBeNull();
    expect(consumed?.consumed_by_audit_id).not.toBeNull();
    const audit = await db.get<{ after_json: Record<string, unknown> }>(
      "SELECT after_json FROM worship_audit_events WHERE id = ?",
      [consumed?.consumed_by_audit_id],
    );
    expect(audit?.after_json).toEqual(expect.objectContaining({ backupReceiptRunId: "run-entry-repair-1" }));

    const batch = await db.get<{ write_manifest: Record<string, unknown> }>(
      "SELECT write_manifest FROM worship_publish_batches WHERE id <> 'wpub_seed' AND id <> 'wpub_media_seed' ORDER BY id LIMIT 1",
    );
    const manifest = batch?.write_manifest?.explicitResolutionManifest as Array<Record<string, unknown>> | undefined;
    expect(manifest).toEqual(expect.arrayContaining([
      expect.objectContaining({ cellKey: "3:E:1", decision: "assign", selectedRosterEntryId: "wros_giomar" }),
      expect.objectContaining({ cellKey: "3:F:1", decision: "leave_empty", leaveEmptyReason: "No active same-department roster entry." }),
    ]));
  });

  it("blocks a changing repair without a fresh receipt and leaves the database unchanged", async () => {
    const db = adapter(database);
    await db.run(
      "UPDATE worship_assignments SET roster_entry_id = ? WHERE id = ?",
      ["wros_old", "wasn_seed_same"],
    );
    const resolutions = {
      "3:E:1": { decision: "assign" as const, rosterEntryId: "wros_giomar" },
      "3:F:1": { decision: "leave_empty" as const, reason: "No active same-department roster entry." },
    };
    const preview = await (await import("./entry-repair")).previewWorshipEntryRepair(
      actor,
      { month: "2026-08", resolutions },
      { db, gateway: gateway(), expectedShape: testExpectedShape },
    );
    const before = await db.get<{ state: string; batches: string; audits: string }>(
      `SELECT
        (SELECT state FROM worship_assignments WHERE id = 'wasn_seed_same') AS state,
        (SELECT count(*) FROM worship_publish_batches) AS batches,
        (SELECT count(*) FROM worship_audit_events) AS audits`,
    );
    await expect(
      applyWorshipEntryRepair(
        actor,
        { month: "2026-08", expectedRevision: preview.expectedRevision, resolutions },
        { db, gateway: gateway(), expectedShape: testExpectedShape },
      ),
    ).rejects.toMatchObject({ code: "backup_receipt_required", status: 409 });
    const after = await db.get<{ state: string; batches: string; audits: string }>(
      `SELECT
        (SELECT state FROM worship_assignments WHERE id = 'wasn_seed_same') AS state,
        (SELECT count(*) FROM worship_publish_batches) AS batches,
        (SELECT count(*) FROM worship_audit_events) AS audits`,
    );
    expect(after).toEqual(before);
    await db.run(
      "UPDATE worship_assignments SET roster_entry_id = ? WHERE id = ?",
      ["wros_giomar", "wasn_seed_same"],
    );
  });

  it("rolls back batches, assignments, and audit when receipt consumption fails", async () => {
    const base = adapter(database);
    const failingConsumeDb: PartnerSql = {
      ...base,
      async transaction<T>(work: (tx: PartnerSql) => Promise<T>): Promise<T> {
        return base.transaction(async (baseTx) => {
          const tx: PartnerSql = {
            ...baseTx,
            async run(query, params = []) {
              if (query.includes("UPDATE worship_backup_receipts")) {
                throw new Error("synthetic receipt consume failure");
              }
              return baseTx.run(query, params);
            },
          };
          return work(tx);
        });
      },
    };
    await addFreshReceipt("run-entry-repair-rollback");
    await base.run(
      "UPDATE worship_assignments SET roster_entry_id = ? WHERE id = ?",
      ["wros_old", "wasn_seed_same"],
    );
    const resolutions = {
      "3:E:1": { decision: "assign" as const, rosterEntryId: "wros_giomar" },
      "3:F:1": { decision: "leave_empty" as const, reason: "No active same-department roster entry." },
    };
    const preview = await (await import("./entry-repair")).previewWorshipEntryRepair(
      actor,
      { month: "2026-08", resolutions },
      { db: base, gateway: gateway(), expectedShape: testExpectedShape },
    );
    const before = await base.get<{ roster_entry_id: string; batches: string; audits: string }>(
      `SELECT
        (SELECT roster_entry_id FROM worship_assignments WHERE id = 'wasn_seed_same') AS roster_entry_id,
        (SELECT count(*) FROM worship_publish_batches) AS batches,
        (SELECT count(*) FROM worship_audit_events) AS audits`,
    );
    await expect(
      applyWorshipEntryRepair(
        actor,
        { month: "2026-08", expectedRevision: preview.expectedRevision, resolutions },
        { db: failingConsumeDb, gateway: gateway(), expectedShape: testExpectedShape },
      ),
    ).rejects.toThrow("synthetic receipt consume failure");
    const after = await base.get<{ roster_entry_id: string; batches: string; audits: string; consumed_at: string | null }>(
      `SELECT
        (SELECT roster_entry_id FROM worship_assignments WHERE id = 'wasn_seed_same') AS roster_entry_id,
        (SELECT count(*) FROM worship_publish_batches) AS batches,
        (SELECT count(*) FROM worship_audit_events) AS audits,
        (SELECT consumed_at FROM worship_backup_receipts WHERE run_id = 'run-entry-repair-rollback') AS consumed_at`,
    );
    expect(after).toEqual({ ...before, consumed_at: null });
    await base.run(
      "UPDATE worship_assignments SET roster_entry_id = ? WHERE id = ?",
      ["wros_giomar", "wasn_seed_same"],
    );
  });

  it("blocks a Media assignment that appears after the department lock and before the Media check", async () => {
    const base = adapter(database);
    let injected = false;
    const mediaRaceDb: PartnerSql = {
      ...base,
      async transaction<T>(work: (tx: PartnerSql) => Promise<T>): Promise<T> {
        return base.transaction(async (baseTx) => {
          const tx: PartnerSql = {
            ...baseTx,
            async run(query, params = []) {
              const result = await baseTx.run(query, params);
              if (!injected && query.includes("hashtextextended") && params.some((value) => typeof value === "string" && value.startsWith("lv-zion-worship:"))) {
                injected = true;
                await baseTx.run(
              `INSERT INTO worship_assignments
                (id, service_id, duty_role_id, roster_entry_id, position, state, source,
                 publish_batch_id, created_by_user_id, updated_by_user_id, created_at, updated_at)
               VALUES (?, ?, ?, ?, 1, 'published', 'manual', ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
              ["wasn_media_race", "wsvc_aug_01", "wrole_media_1", "wros_media", "wpub_media_seed", "usr_admin", "usr_admin"],
                );
              }
              return result;
            },
          };
          return work(tx);
        });
      },
    };
    const resolutions = {
      "3:E:1": { decision: "assign" as const, rosterEntryId: "wros_giomar" },
      "3:F:1": { decision: "leave_empty" as const, reason: "No active same-department roster entry." },
    };
    const preview = await (await import("./entry-repair")).previewWorshipEntryRepair(
      actor,
      { month: "2026-08", resolutions },
      { db: base, gateway: gateway(), expectedShape: testExpectedShape },
    );
    const before = await base.get<{ count: string }>("SELECT count(*) AS count FROM worship_publish_batches");
    let error: unknown;
    try {
      await applyWorshipEntryRepair(
        actor,
        { month: "2026-08", expectedRevision: preview.expectedRevision, resolutions },
        { db: mediaRaceDb, gateway: gateway(), expectedShape: testExpectedShape },
      );
    } catch (reason) {
      error = reason;
    }
    expect(injected).toBe(true);
    expect(error).toMatchObject({ code: "sheet_import_blocked" });
    const after = await base.get<{ count: string }>("SELECT count(*) AS count FROM worship_publish_batches");
    expect(Number(after?.count)).toBe(Number(before?.count));
  });

  it("revalidates a source revision after database locks and before mutation", async () => {
    const db = adapter(database);
    const resolutions = {
      "3:E:1": { decision: "assign" as const, rosterEntryId: "wros_giomar" },
      "3:F:1": { decision: "leave_empty" as const, reason: "No active same-department roster entry." },
    };
    const preview = await (await import("./entry-repair")).previewWorshipEntryRepair(
      actor,
      { month: "2026-08", resolutions },
      { db, gateway: gateway(), expectedShape: testExpectedShape },
    );
    await expect(
      applyWorshipEntryRepair(
        actor,
        { month: "2026-08", expectedRevision: preview.expectedRevision, resolutions },
        { db, gateway: gateway({ changeOnReadAt: 6 }), expectedShape: testExpectedShape },
      ),
    ).rejects.toMatchObject({ code: "sheet_revision_conflict" });
  });
});
