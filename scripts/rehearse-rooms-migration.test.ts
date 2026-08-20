import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, describe, expect, it } from "vitest";

import {
  accountForEveryRow,
  exportChecksums,
  rawDocumentCount,
  reconciliationReport,
  runRehearsal,
} from "./rehearse-rooms-migration.mjs";
import { importAuditId, prepareImport, reconcileImport } from "./import-study-rooms-firebase.mjs";

const FIXTURE_PATH = join(__dirname, "fixtures", "rooms-firebase-rehearsal-export.json");

async function fixture() {
  return JSON.parse(await readFile(FIXTURE_PATH, "utf8"));
}

const cleanups: string[] = [];
afterAll(async () => {
  await Promise.all(cleanups.map((dir) => rm(dir, { recursive: true, force: true })));
});

const KEY_ENV = "LV_ZION_BACKUP_ENCRYPTION_KEY_V1";
const originalKey = process.env[KEY_ENV];
afterEach(() => {
  if (originalKey === undefined) delete process.env[KEY_ENV];
  else process.env[KEY_ENV] = originalKey;
});

function restExport() {
  return {
    documents: [{
      name: "projects/example/databases/(default)/documents/bookings/rest-rehearsal-doc",
      createTime: "2029-11-01T10:11:12.123456Z",
      updateTime: "2029-11-02T10:11:12.654321Z",
      fields: {
        date: { stringValue: "2030-01-01" },
        start: { stringValue: "20:00" },
        end: { stringValue: "21:00" },
        name: { stringValue: "Rest Fixture" },
        needs: { mapValue: { fields: { tv: { booleanValue: true } } } },
        assignments: { mapValue: { fields: { tv: { stringValue: "tv-3" } } } },
        purpose: { stringValue: "meeting" },
        status: { stringValue: "approved" },
      },
    }],
  };
}

describe("Study Rooms migration rehearsal", () => {
  it("keeps the committed rehearsal fixture entirely fictional", async () => {
    const raw = await fixture();
    for (const booking of raw.bookings) {
      expect(booking.name.endsWith("Fixture")).toBe(true);
    }
    expect(raw.frozenAt).toBe("2029-12-01T00:00:00.000Z");
  });

  it("produces deterministic, order-independent export checksums", async () => {
    const raw = await fixture();
    const first = exportChecksums(raw);
    const shuffled = { ...raw, bookings: [...raw.bookings].reverse() };
    const second = exportChecksums(shuffled);
    expect(first.count).toBe(raw.bookings.length);
    expect(second.manifestSha256).toBe(first.manifestSha256);
    const reKeyed = {
      ...raw,
      bookings: raw.bookings.map((booking: Record<string, unknown>) => {
        const entries = Object.entries(booking).reverse();
        return Object.fromEntries(entries);
      }),
    };
    expect(exportChecksums(reKeyed).manifestSha256).toBe(first.manifestSha256);
  });

  it("closes the row accounting and rejects arithmetic that does not", async () => {
    const raw = await fixture();
    const frozenAt = new Date(raw.frozenAt);
    const plan = reconcileImport(prepareImport(raw, [], { now: frozenAt }));
    const accounting = accountForEveryRow(plan);
    expect(accounting.input).toBe(9);
    expect(accounting.eligible).toBe(7);
    expect(accounting.ignoredStatus).toBe(1);
    expect(accounting.ignoredPast).toBe(1);
    expect(accounting.eligible).toBe(accounting.toInsert + accounting.unchanged);
    const broken = { ...plan, stats: { ...plan.stats, input: plan.stats.input + 1 } };
    expect(() => accountForEveryRow(broken)).toThrow(/accounting/i);
  });

  it("accounts for every source document in the reconciliation report, including ignored rows", async () => {
    const raw = await fixture();
    const frozenAt = new Date(raw.frozenAt);
    const plan = reconcileImport(prepareImport(raw, [], { now: frozenAt }));
    type ReportRow = {
      firestoreId: string;
      disposition: string;
      legacyBundle?: boolean;
    };
    const report = reconciliationReport(plan, exportChecksums(raw)) as ReportRow[];
    expect(report).toHaveLength(raw.bookings.length);
    const byId = new Map(report.map((row) => [row.firestoreId, row]));
    expect(byId.get("fb-fixture-cancelled")?.disposition).toBe("ignored");
    expect(byId.get("fb-fixture-already-finished")?.disposition).toBe("ignored");
    expect(byId.get("fb-fixture-linked-room")?.disposition).toBe("insert");
    expect(byId.get("fb-fixture-legacy-bundle")?.legacyBundle).toBe(true);
  });

  it("gives each apply run distinct audit identity so a rollback re-import can append evidence", async () => {
    const raw = await fixture();
    const frozenAt = new Date(raw.frozenAt);
    const record = prepareImport(raw, [], { now: frozenAt }).records[0];
    const base = importAuditId(record, null);
    const runA = importAuditId(record, "nonce-a");
    const runB = importAuditId(record, "nonce-b");
    expect(base).toBe(record.auditId);
    expect(runA).not.toBe(base);
    expect(runA).not.toBe(runB);
    expect(importAuditId(record, "nonce-a")).toBe(runA);
    expect(runA).toMatch(/^rooms-audit-import-[a-f0-9]{32}$/);
  });

  it("counts documents independently of the importer for every container shape", async () => {
    const raw = await fixture();
    expect(rawDocumentCount(raw)).toBe(raw.bookings.length);
    expect(rawDocumentCount(raw.bookings)).toBe(raw.bookings.length);
    expect(rawDocumentCount(restExport())).toBe(1);
    expect(rawDocumentCount({ bookings: { "map-doc-a": {}, "map-doc-b": {} } })).toBe(2);
    expect(() => rawDocumentCount({ nothing: true })).toThrow(/bookings or documents/);
  });

  it("checksums Firestore REST exports under their real document IDs", () => {
    const checksums = exportChecksums(restExport());
    expect(checksums.count).toBe(1);
    expect(checksums.documents[0].id).toBe("rest-rehearsal-doc");
  });

  it("refuses an external export without the real backup encryption key", async () => {
    delete process.env[KEY_ENV];
    const outDir = await mkdtemp(join(tmpdir(), "rooms-rehearsal-"));
    cleanups.push(outDir);
    const inputPath = join(outDir, "external-export.json");
    await writeFile(inputPath, JSON.stringify(restExport()));
    await expect(runRehearsal({ input: inputPath, out: outDir, frozenAt: "2029-12-01T00:00:00.000Z" }))
      .rejects.toThrow(/LV_ZION_BACKUP_ENCRYPTION_KEY_V1/);
  });

  it("refuses to guess the freeze instant", async () => {
    process.env[KEY_ENV] = Buffer.alloc(32, 7).toString("base64");
    const outDir = await mkdtemp(join(tmpdir(), "rooms-rehearsal-"));
    cleanups.push(outDir);
    const inputPath = join(outDir, "external-export.json");
    await writeFile(inputPath, JSON.stringify(restExport()));
    await expect(runRehearsal({ input: inputPath, out: outDir }))
      .rejects.toThrow(/freeze instant/i);
  });

  it("rehearses a Firestore REST export end-to-end with an explicit key and freeze instant", async () => {
    process.env[KEY_ENV] = Buffer.alloc(32, 7).toString("base64");
    const outDir = await mkdtemp(join(tmpdir(), "rooms-rehearsal-"));
    cleanups.push(outDir);
    const inputPath = join(outDir, "external-export.json");
    await writeFile(inputPath, JSON.stringify(restExport()));
    const summary = await runRehearsal({
      input: inputPath,
      out: outDir,
      frozenAt: "2029-12-01T00:00:00.000Z",
    });
    expect(summary.accounting).toMatchObject({ input: 1, eligible: 1, toInsert: 1, unmatched: 1 });
    expect(summary.checksums.count).toBe(1);
    // The sealed snapshot preserves the normalized document under its real ID.
    const artifact = JSON.parse(await readFile(summary.envelopePath, "utf8"));
    expect(artifact.format).toBe("lv-zion-backup");
  }, 240_000);

  it("runs the complete rehearsal offline: idempotent, accounted, conflict-safe, rolled back, repeatable, encrypted", async () => {
    const outDir = await mkdtemp(join(tmpdir(), "rooms-rehearsal-"));
    cleanups.push(outDir);
    const lines: string[] = [];
    const summary = await runRehearsal({ out: outDir, log: (line: string) => lines.push(line) });
    expect(summary.accounting).toMatchObject({
      input: 9,
      eligible: 7,
      ignoredStatus: 1,
      ignoredPast: 1,
      toInsert: 7,
      unchanged: 0,
      linked: 4,
      unmatched: 2,
      ambiguous: 1,
    });
    expect(summary.legacyBundles).toBe(1);
    expect(summary.checksums.count).toBe(9);
    expect(summary.stateChecksum).toMatch(/^[a-f0-9]{64}$/);

    // Privacy: progress output and the summary carry counts only — never a
    // member (fixture) name. Names live only inside the encrypted envelope.
    for (const line of lines) {
      expect(line).not.toMatch(/Fixture/);
    }
    expect(JSON.stringify(summary)).not.toMatch(/Fixture/);

    // The written artifact is a sealed envelope: ciphertext only on disk.
    const artifact = await readFile(summary.envelopePath, "utf8");
    expect(artifact).not.toMatch(/Fixture/);
    expect(JSON.parse(artifact).format).toBe("lv-zion-backup");
  }, 120_000);
});
