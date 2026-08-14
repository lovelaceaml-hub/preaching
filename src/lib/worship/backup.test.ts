import { afterEach, describe, expect, it } from "vitest";

import { DATABASE_TRANSACTION_DEADLINE_MS } from "@/lib/db/connection";
import type {
  PartnerSql,
  PartnerTransactionOptions,
  SqlRunResult,
} from "@/lib/partner/db";

import {
  BACKUP_TRANSACTION_DEADLINE_MS,
  backupIntegrityHash,
  collectCriticalBackup,
  decryptBackupEnvelope,
  encryptBackupPayload,
  rehearseBackupRestore,
} from "./backup";

afterEach(() => {
  delete process.env.LV_ZION_BACKUP_ENCRYPTION_KEY_V1;
});

/**
 * Records every statement and the options each transaction asked for, so the
 * snapshot's round-trip count and its deadline are both assertable without a
 * real database.
 */
function recordingDb(
  present: readonly string[],
  rows: Record<string, Record<string, unknown>[]> = {},
) {
  const queries: string[] = [];
  const transactionOptions: Array<PartnerTransactionOptions | undefined> = [];
  const sql: PartnerSql = {
    dialect: "postgres",
    async all<T extends Record<string, unknown>>(
      query: string,
      params: unknown[] = [],
    ): Promise<T[]> {
      queries.push(query.replace(/\s+/g, " ").trim());
      if (query.includes("to_regclass")) {
        const candidates = (params[0] ?? []) as string[];
        return candidates
          .filter((name) => present.includes(name))
          .map((name) => ({ name })) as unknown as T[];
      }
      const table = /SELECT \* FROM (\w+)/.exec(query)?.[1] ?? "";
      return (rows[table] ?? []) as unknown as T[];
    },
    async get<T extends Record<string, unknown>>(
      query: string,
      params: unknown[] = [],
    ): Promise<T | undefined> {
      return (await sql.all<T>(query, params))[0];
    },
    async run(query: string): Promise<SqlRunResult> {
      queries.push(query.replace(/\s+/g, " ").trim());
      return { changes: 0 };
    },
    async transaction<T>(
      work: (tx: PartnerSql) => Promise<T>,
      options?: PartnerTransactionOptions,
    ): Promise<T> {
      transactionOptions.push(options);
      return work(sql);
    },
  };
  return { sql, queries, transactionOptions };
}

describe("critical backup snapshot", () => {
  it("takes one snapshot transaction under the backup deadline", async () => {
    const fake = recordingDb(["partner_profiles", "worship_departments"], {
      partner_profiles: [{ id: "usr_1", display_name: "One" }],
      worship_departments: [],
    });

    const payload = await collectCriticalBackup(fake.sql);

    expect(fake.transactionOptions).toEqual([
      { deadlineMs: BACKUP_TRANSACTION_DEADLINE_MS },
    ]);
    expect(BACKUP_TRANSACTION_DEADLINE_MS).toBeGreaterThan(
      DATABASE_TRANSACTION_DEADLINE_MS,
    );
    // Both backup entry points declare `maxDuration = 120`. What follows this
    // transaction — encrypt, two untimed Drive token fetches, a 20s upload and
    // a 15s-plus-deletes prune — is roughly 45s of declared budget, so the
    // snapshot has to leave at least that much of the route behind it.
    expect(BACKUP_TRANSACTION_DEADLINE_MS).toBeLessThanOrEqual(120_000 - 45_000);
    expect(payload.tables).toEqual({
      partner_profiles: [{ id: "usr_1", display_name: "One" }],
      worship_departments: [],
    });
  });

  it("resolves which tables exist in one query instead of one per table", async () => {
    const fake = recordingDb(["partner_profiles", "worship_departments"]);

    await collectCriticalBackup(fake.sql);

    expect(fake.queries.filter((query) => query.includes("to_regclass")))
      .toHaveLength(1);
    expect(fake.queries.filter((query) => query.startsWith("SELECT * FROM")))
      .toHaveLength(2);
    // Isolation level, existence, and one SELECT per present table. Nothing else.
    expect(fake.queries).toHaveLength(4);
  });

  it("skips a critical table this database does not have", async () => {
    const fake = recordingDb(["partner_profiles"], {
      partner_profiles: [{ id: "usr_1" }],
    });

    const payload = await collectCriticalBackup(fake.sql);

    expect(Object.keys(payload.tables)).toEqual(["partner_profiles"]);
    expect(payload.databaseDialect).toBe("postgres");
  });
});

describe("encrypted LV Zion backups", () => {
  it("round-trips encrypted records without plaintext in the envelope", () => {
    process.env.LV_ZION_BACKUP_ENCRYPTION_KEY_V1 = Buffer.alloc(32, 9).toString("base64");
    const payload = {
      format: "lv-zion-critical-data" as const,
      version: 1 as const,
      createdAt: "2026-07-29T12:00:00.000Z",
      databaseDialect: "postgres" as const,
      tables: {
        worship_accommodations: [{
          id: "acc_1",
          encrypted_payload: { $binary: "c2VjcmV0" },
        }],
      },
    };
    const envelope = encryptBackupPayload(payload);

    expect(JSON.stringify(envelope)).not.toContain("worship_accommodations");
    expect(decryptBackupEnvelope(envelope)).toEqual(payload);
    expect(rehearseBackupRestore(envelope)).toEqual({
      tableCount: 1,
      rowCount: 1,
    });
    expect(backupIntegrityHash(envelope)).toMatch(/^[a-f0-9]{64}$/);
    expect(backupIntegrityHash(envelope)).toBe(backupIntegrityHash(envelope));
  });

  it("fails closed when ciphertext is changed", () => {
    process.env.LV_ZION_BACKUP_ENCRYPTION_KEY_V1 = Buffer.alloc(32, 7).toString("base64");
    const envelope = encryptBackupPayload({
      format: "lv-zion-critical-data",
      version: 1,
      createdAt: "2026-07-29T12:00:00.000Z",
      databaseDialect: "postgres",
      tables: {},
    });
    envelope.ciphertext = `${envelope.ciphertext.slice(0, -2)}AA`;

    expect(() => decryptBackupEnvelope(envelope)).toThrow();
  });

  it("rejects a decrypted payload that cannot be safely restored", () => {
    process.env.LV_ZION_BACKUP_ENCRYPTION_KEY_V1 = Buffer.alloc(32, 4).toString("base64");
    const envelope = encryptBackupPayload({
      format: "lv-zion-critical-data",
      version: 1,
      createdAt: "2026-07-29T12:00:00.000Z",
      databaseDialect: "postgres",
      tables: {
        unexpected_table: [{ id: "secret" }],
      },
    } as never);

    expect(() => rehearseBackupRestore(envelope)).toThrow(
      "unexpected table",
    );
  });
});
