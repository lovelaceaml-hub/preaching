import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

import {
  accountForEveryRow,
  exportChecksums,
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
