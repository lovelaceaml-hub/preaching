import { afterEach, describe, expect, it } from "vitest";

import {
  backupIntegrityHash,
  decryptBackupEnvelope,
  encryptBackupPayload,
  rehearseBackupRestore,
} from "./backup";

afterEach(() => {
  delete process.env.LV_ZION_BACKUP_ENCRYPTION_KEY_V1;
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
