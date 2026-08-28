import { PGlite } from "@electric-sql/pglite";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { PartnerSql, SqlRunResult } from "@/lib/partner/db";

import { POST as ingestReceiptPost } from "@/app/api/internal/worship-backup-receipts/route";

import {
  consumeFreshWorshipBackupReceipt,
  getLatestWorshipBackupReceiptStatus,
  ingestWorshipBackupReceipt,
  parseWorshipBackupReceipt,
  validateWorshipBackupReceipt,
  WORSHIP_BACKUP_RECEIPT_SECRET_ENV,
} from "./backup-receipts";

let database: PGlite;

function pgQuery(query: string): string {
  let index = 0;
  return query.replace(/\?/g, () => `$${++index}`);
}

function adapter(target: PGlite): PartnerSql {
  const sql: PartnerSql = {
    dialect: "postgres",
    async all<T extends Record<string, unknown>>(
      query: string,
      params: unknown[] = [],
    ): Promise<T[]> {
      return (await target.query<T>(pgQuery(query), params)).rows;
    },
    async get<T extends Record<string, unknown>>(
      query: string,
      params: unknown[] = [],
    ): Promise<T | undefined> {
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

const NOW = new Date("2026-08-27T18:30:00.000Z");

function receipt(
  overrides: Partial<{
    runId: string;
    completedAt: string;
    verifiedAt: string;
    encryptedSha256: string;
  }> = {},
) {
  return {
    format: "lv-zion-backup-receipt",
    version: 1,
    runId: overrides.runId ?? "run-20260827-00000001",
    source: "supabase-preaching",
    completedAt: overrides.completedAt ?? "2026-08-27T18:00:00.000Z",
    verifiedAt: overrides.verifiedAt ?? "2026-08-27T18:05:00.000Z",
    counts: { tables: 489, rows: 9015, skipped: 82 },
    encrypted: {
      bytes: 1024,
      sha256: overrides.encryptedSha256 ?? "a".repeat(64),
    },
    offsite: { verified: true, encryptedFileCount: 110 },
  };
}

beforeAll(async () => {
  database = new PGlite();
  await database.exec(`
    CREATE TABLE partner_schema_migrations (
      version INTEGER PRIMARY KEY,
      applied_at TEXT NOT NULL
    );
    CREATE TABLE worship_audit_events (id TEXT PRIMARY KEY);
    INSERT INTO partner_schema_migrations(version, applied_at)
    VALUES (1042, CURRENT_TIMESTAMP::TEXT);
  `);
  await database.exec(
    await readFile(
      join(process.cwd(), "migrations/partner/042_worship_backup_receipts.sql"),
      "utf8",
    ),
  );
});

afterAll(async () => {
  await database.close();
});

describe("worship backup receipt validation", () => {
  it("accepts the closed Section 1 receipt shape", () => {
    const value = receipt();
    expect(validateWorshipBackupReceipt(value)).toBe(true);
    expect(parseWorshipBackupReceipt(value)).toEqual(value);
  });

  it("rejects extra keys and malformed nested values", () => {
    const cases = [
      { ...receipt(), unexpected: true },
      { ...receipt(), counts: { tables: 1, rows: 2, skipped: 3, members: 4 } },
      { ...receipt(), encrypted: { bytes: 0, sha256: "a".repeat(64) } },
      { ...receipt(), offsite: { verified: false, encryptedFileCount: 110 } },
      { ...receipt(), completedAt: "not-a-timestamp" },
      { ...receipt(), completedAt: "2026-02-30T18:00:00.000Z" },
      { ...receipt(), completedAt: "2026-08-27T18:10:00.000Z" },
      { ...receipt(), verifiedAt: "2026-08-27T18:05:00.000123Z" },
      { ...receipt(), encrypted: { bytes: 1024, sha256: "A".repeat(64) } },
    ];

    for (const value of cases) {
      expect(() => parseWorshipBackupReceipt(value)).toThrow();
    }
  });

  it("rejects a receipt that is not from the Preaching database", () => {
    expect(() => parseWorshipBackupReceipt({ ...receipt(), source: "other" })).toThrow(
      "invalid top-level shape",
    );
  });

  it("rejects an unauthenticated HTTP ingestion request before reading its body", async () => {
    const previous = process.env[WORSHIP_BACKUP_RECEIPT_SECRET_ENV];
    delete process.env[WORSHIP_BACKUP_RECEIPT_SECRET_ENV];
    try {
      const response = await ingestReceiptPost(
        new NextRequest("https://lvzion.example.test/api/internal/worship-backup-receipts", {
          method: "POST",
          headers: { authorization: "Bearer wrong" },
          body: "not-json",
        }),
      );
      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({
        error: { code: "unauthorized", message: "Unauthorized." },
      });
    } finally {
      if (previous === undefined) delete process.env[WORSHIP_BACKUP_RECEIPT_SECRET_ENV];
      else process.env[WORSHIP_BACKUP_RECEIPT_SECRET_ENV] = previous;
    }
  });
});

describe("worship backup receipt store", () => {
  it("accepts one receipt and treats an identical replay as a duplicate", async () => {
    const db = adapter(database);
    const value = receipt();
    const first = await ingestWorshipBackupReceipt(value, { db });
    const second = await ingestWorshipBackupReceipt(value, { db });

    expect(first.duplicate).toBe(false);
    expect(second.duplicate).toBe(true);
    expect(second.receipt.runId).toBe(value.runId);
    const count = await db.get<{ count: string }>(
      "SELECT count(*) AS count FROM worship_backup_receipts",
    );
    expect(Number(count?.count)).toBe(1);
  });

  it("rejects a conflicting replay without changing the original row", async () => {
    const db = adapter(database);
    await expect(
      ingestWorshipBackupReceipt(
        receipt({ encryptedSha256: "b".repeat(64) }),
        { db },
      ),
    ).rejects.toMatchObject({ code: "backup_receipt_conflict", status: 409 });
    const stored = await db.get<{ encrypted_sha256: string }>(
      "SELECT encrypted_sha256 FROM worship_backup_receipts WHERE run_id = ?",
      ["run-20260827-00000001"],
    );
    expect(stored?.encrypted_sha256).toBe("a".repeat(64));
  });

  it("reports fresh, stale, and consumed status without private backup data", async () => {
    const db = adapter(database);
    const before = await getLatestWorshipBackupReceiptStatus({ db, now: NOW });
    expect(before.latest).toMatchObject({
      state: "fresh",
      availableForEntryRepair: true,
      counts: { tables: 489, rows: 9015, skipped: 82 },
      encrypted: { bytes: 1024, sha256: "a".repeat(64) },
      offsite: { verified: true, encryptedFileCount: 110 },
    });
    expect(JSON.stringify(before)).not.toContain("path");
    expect(JSON.stringify(before)).not.toContain("members");

    const stale = await getLatestWorshipBackupReceiptStatus({
      db,
      now: new Date("2026-08-27T18:40:01.000Z"),
    });
    expect(stale.latest?.state).toBe("stale");
    expect(stale.latest?.availableForEntryRepair).toBe(false);

    await db.run("INSERT INTO worship_audit_events(id) VALUES (?)", ["waud_receipt_test"]);
    const consumed = await db.transaction((tx) =>
      consumeFreshWorshipBackupReceipt(tx, "waud_receipt_test", { now: NOW }),
    );
    expect(consumed).toMatchObject({
      runId: "run-20260827-00000001",
      consumedByAuditId: "waud_receipt_test",
    });
    const after = await getLatestWorshipBackupReceiptStatus({ db, now: NOW });
    expect(after.latest).toMatchObject({
      state: "consumed",
      availableForEntryRepair: false,
      consumedAt: NOW.toISOString(),
    });
  });

  it("fails closed when no fresh unconsumed receipt exists", async () => {
    const db = adapter(database);
    await expect(
      db.transaction((tx) =>
        consumeFreshWorshipBackupReceipt(
          tx,
          "waud_receipt_missing",
          { now: new Date("2026-08-27T19:00:01.000Z") },
        ),
      ),
    ).rejects.toMatchObject({ code: "backup_receipt_required", status: 409 });
  });
});
