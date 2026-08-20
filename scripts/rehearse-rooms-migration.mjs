#!/usr/bin/env node

// Study Rooms migration rehearsal (Rooms unification Section 8 — REHEARSAL ONLY).
//
// Rehearses the freeze → export → import → reconciliation cutover flow against
// rehearsal copies: a fictional (or locally supplied) Firebase export file and
// a throwaway in-memory PostgreSQL built from the checked-in migrations. It
// never touches production, Supabase, Firebase, or the network.
//
// What one run proves, in order:
//   1. FREEZE     — the export carries its freeze instant (`frozenAt`), and
//                   eligibility is judged as of that instant.
//   2. CHECKSUMS  — every source document gets a stable sha256; the manifest
//                   hash is deterministic across independent loads.
//   3. BACKUP     — the raw export plus the detailed reconciliation report are
//                   sealed in the production AES-256-GCM backup envelope
//                   (src/lib/worship/backup-envelope.ts) and verified by
//                   decrypting them again. Member names exist ONLY inside the
//                   encrypted artifact; stdout carries counts alone.
//   4. ACCOUNTING — every source row is accounted for:
//                   input = eligible + ignored(status) + ignored(past), and
//                   eligible = inserted + unchanged. Owner linking splits into
//                   linked / unmatched (unclaimed history) / ambiguous.
//   5. IMPORT     — apply into the rehearsal database, then verify row-by-row
//                   (owner links, unclaimed rows, legacy bundles, audits).
//   6. IDEMPOTENCY— a second apply inserts nothing and changes nothing.
//   7. DRIFT      — a mutated source document is refused (changed_duplicate)
//                   without partial writes.
//   8. CONFLICT   — an export row colliding with an existing LV Zion
//                   allocation aborts (allocation_conflict) with no writes.
//   9. ROLLBACK   — the documented rollback (DELETE the imported reservations;
//                   allocations cascade; append-only audit evidence remains)
//                   restores the baseline, and a fresh import then succeeds —
//                   writing new audit evidence rather than colliding with the
//                   surviving first-run audit rows.
//  10. REPEAT     — the whole cycle runs twice on fresh databases and must end
//                   in identical imported state (checksum of firestore-id +
//                   content-hash pairs).
//
// Usage:
//   npm run rooms:migrate:rehearse
//   node scripts/rehearse-rooms-migration.mjs [--input <export.json>] [--out <dir>]
//
// A real (post-freeze) export may be rehearsed with --input; keep such a file
// OUTSIDE the repository and delete it afterwards. The committed default
// fixture is entirely fictional.

import { createHash, randomBytes } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";

import {
  StudyRoomsImportError,
  applyImportInTransaction,
  insertRecord,
  mapImportDatabaseError,
  normalizedDocuments,
  prepareImport,
  stableJson,
} from "./import-study-rooms-firebase.mjs";

const projectRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_INPUT = join(projectRoot, "scripts", "fixtures", "rooms-firebase-rehearsal-export.json");
const DEFAULT_OUT = join(projectRoot, ".rooms-migration-rehearsal");

const { encryptBackupPayload, decryptBackupEnvelope } = await import(
  join(projectRoot, "src/lib/worship/backup-envelope.ts")
);

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

// ——— Checksums ————————————————————————————————————————————————————————————

/**
 * Stable per-document and whole-export checksums for the freeze snapshot.
 * Runs over the importer's own normalization (`normalizedDocuments`), so every
 * supported export shape — bookings array, documents container, Firestore
 * REST, id→data map — checksums under its real Firestore document ID.
 */
export function exportChecksums(raw) {
  const documents = normalizedDocuments(raw)
    .map((document) => ({
      id: document.id,
      sha256: sha256(stableJson(document)),
    }))
    .sort((first, second) => first.id.localeCompare(second.id));
  const manifestSha256 = sha256(documents.map((entry) => `${entry.id}:${entry.sha256}`).join("\n"));
  return { count: documents.length, documents, manifestSha256 };
}

/**
 * Counts the export's documents WITHOUT the importer's normalization — a raw
 * structural walk of whichever container shape the file uses. This is the
 * independent side of the row-accounting cross-check: `exportChecksums` and
 * `prepareImport` both flow through `sourceDocuments`, so comparing those two
 * to each other could never fail.
 */
export function rawDocumentCount(raw) {
  if (Array.isArray(raw)) return raw.length;
  if (!raw || typeof raw !== "object") throw new Error("The export is not a JSON collection.");
  const container = raw.bookings ?? raw.documents;
  if (Array.isArray(container)) return container.length;
  if (container && typeof container === "object") return Object.keys(container).length;
  throw new Error("The export has no bookings or documents collection.");
}

// ——— Row accounting ————————————————————————————————————————————————————————

/**
 * Every source row must be accounted for. Throws when the arithmetic does not
 * close; returns the privacy-safe accounting summary when it does.
 */
export function accountForEveryRow(plan) {
  const accounting = {
    input: plan.stats.input,
    eligible: plan.counts.eligible,
    ignoredStatus: plan.stats.ignoredStatus,
    ignoredPast: plan.stats.ignoredPast,
    toInsert: plan.counts.toInsert,
    unchanged: plan.counts.unchanged,
    linked: plan.counts.linked,
    unmatched: plan.counts.unmatched,
    ambiguous: plan.counts.ambiguous,
  };
  if (accounting.input !== accounting.eligible + accounting.ignoredStatus + accounting.ignoredPast) {
    throw new Error("Row accounting failed: input ≠ eligible + ignored rows.");
  }
  if (accounting.eligible !== accounting.toInsert + accounting.unchanged) {
    throw new Error("Row accounting failed: eligible ≠ inserted + unchanged.");
  }
  if (accounting.eligible !== accounting.linked + accounting.unmatched + accounting.ambiguous) {
    throw new Error("Row accounting failed: owner linking does not cover every eligible row.");
  }
  return accounting;
}

/**
 * The detailed reconciliation report. It names people (display names from the
 * export), so it must ONLY ever leave this process inside the encrypted
 * backup envelope — never on stdout and never in a plaintext file.
 */
export function reconciliationReport(plan, checksums) {
  const dispositions = new Map(plan.records.map((record) => [record.legacyFirestoreId, {
    firestoreId: record.legacyFirestoreId,
    disposition: plan.toInsert.includes(record) ? "insert" : "unchanged",
    status: record.status,
    ownerMatch: record.ownerMatch,
    ownerUserId: record.ownerUserId,
    displayName: record.displayNameSnapshot,
    legacyBundle: record.requestedResourceTypes.length > 1,
    contentSha256: record.legacySourceSha256,
  }]));
  return checksums.documents.map((entry) => dispositions.get(entry.id) ?? {
    firestoreId: entry.id,
    disposition: "ignored",
    contentSha256: entry.sha256,
  });
}

// ——— Rehearsal database ————————————————————————————————————————————————————

/** postgres.js-shaped tagged template over PGlite, for insertRecord/loadState. */
export function createPgliteSql(db) {
  const sql = async (strings, ...values) => {
    let text = "";
    const params = [];
    strings.forEach((part, index) => {
      text += part;
      if (index < values.length) {
        params.push(values[index]);
        text += `$${params.length}`;
      }
    });
    const result = await db.query(text, params);
    return result.rows;
  };
  // postgres.js helpers used by insertRecord: represent arrays and JSON as
  // PostgreSQL literals so the untyped parameter coerces to the column type.
  sql.array = (value) => `{${value.map((item) => String(item)).join(",")}}`;
  sql.json = (value) => JSON.stringify(value);
  return sql;
}

export async function buildRehearsalDatabase() {
  const db = new PGlite();
  // The Partner migrations assume the legacy preaching tables exist first —
  // same minimal seed the migration rehearsal (check-partner-migrations) uses.
  await db.exec(`
    CREATE TABLE clusters (
      id INTEGER PRIMARY KEY,
      region TEXT NOT NULL,
      name TEXT NOT NULL,
      cross_streets TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      sort INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE locations (
      id INTEGER PRIMARY KEY,
      cluster_id INTEGER NOT NULL REFERENCES clusters(id),
      name TEXT NOT NULL,
      chain TEXT NOT NULL DEFAULT '',
      type TEXT NOT NULL DEFAULT 'grocery',
      address TEXT NOT NULL,
      active BOOLEAN NOT NULL DEFAULT TRUE,
      traffic INTEGER NOT NULL DEFAULT 2
    );
    CREATE TABLE signups (
      id INTEGER PRIMARY KEY,
      date TEXT NOT NULL,
      slot TEXT NOT NULL,
      location_id INTEGER REFERENCES locations(id),
      member_name TEXT NOT NULL,
      grp TEXT NOT NULL,
      owner_token TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);
  const migrationDirectory = join(projectRoot, "migrations", "partner");
  const { readdir } = await import("node:fs/promises");
  const filenames = (await readdir(migrationDirectory))
    .filter((filename) => /^\d{3}_[a-z0-9_]+\.sql$/.test(filename))
    .sort();
  for (const filename of filenames) {
    const migration = await readFile(join(migrationDirectory, filename), "utf8");
    try {
      await db.exec(migration);
    } catch (error) {
      throw new Error(`${filename} failed: ${error instanceof Error ? error.message : error}`);
    }
  }
  return db;
}

/** Fictional active profiles: one clean link, one ambiguous pair. */
export async function seedRehearsalProfiles(db) {
  await db.exec(`
    INSERT INTO partner_profiles (id, display_name, active, created_at, updated_at)
    VALUES
      ('profile-grace-fixture', 'Grace Fixture', 1, '2029-01-01T00:00:00Z', '2029-01-01T00:00:00Z'),
      ('profile-jordan-a', 'Jordan Fixture', 1, '2029-01-01T00:00:00Z', '2029-01-01T00:00:00Z'),
      ('profile-jordan-b', 'JORDAN   FIXTURE', 1, '2029-01-01T00:00:00Z', '2029-01-01T00:00:00Z');
  `);
}

async function applyPlan(sql, raw, now) {
  // Same transaction body as production --apply (advisory lock, plan against
  // in-transaction state, insert) and the same database error mapping.
  const runNonce = randomBytes(8).toString("hex");
  await sql`BEGIN`;
  try {
    const plan = await applyImportInTransaction(sql, raw, now, runNonce);
    await sql`COMMIT`;
    return plan;
  } catch (error) {
    await sql`ROLLBACK`;
    throw mapImportDatabaseError(error);
  }
}

async function tableCounts(sql) {
  const [reservations] = await sql`SELECT count(*)::int AS count FROM rooms_reservations WHERE source = 'firebase_import'`;
  const [allocations] = await sql`
    SELECT count(*)::int AS count FROM rooms_reservation_allocations
     WHERE reservation_id IN (SELECT id FROM rooms_reservations WHERE source = 'firebase_import')
  `;
  const [audits] = await sql`SELECT count(*)::int AS count FROM rooms_audit_events WHERE action = 'rooms.firebase_import'`;
  return { reservations: reservations.count, allocations: allocations.count, audits: audits.count };
}

async function importedStateChecksum(sql) {
  const rows = await sql`
    SELECT legacy_firestore_id, legacy_source_sha256, status,
           COALESCE(owner_user_id, '') AS owner_user_id
      FROM rooms_reservations
     WHERE source = 'firebase_import'
     ORDER BY legacy_firestore_id
  `;
  return sha256(rows.map((row) => (
    `${row.legacy_firestore_id}:${row.legacy_source_sha256}:${row.status}:${row.owner_user_id}`
  )).join("\n"));
}

function expectImportError(code) {
  return (error) => {
    if (error instanceof StudyRoomsImportError && error.code === code) return true;
    throw error;
  };
}

// ——— One full rehearsal cycle ———————————————————————————————————————————————

async function rehearsalCycle(raw, frozenAt, log) {
  const results = {};
  const db = await buildRehearsalDatabase();
  try {
    const sql = createPgliteSql(db);
    await seedRehearsalProfiles(db);

    // 4–5: plan, account for every row, apply, verify in-database.
    const plan = await applyPlan(sql, raw, frozenAt);
    results.accounting = accountForEveryRow(plan);
    results.plan = plan;
    const afterFirst = await tableCounts(sql);
    if (afterFirst.reservations !== plan.counts.toInsert) {
      throw new Error("Applied reservation count does not match the plan.");
    }
    if (afterFirst.audits !== plan.counts.toInsert) {
      throw new Error("Every imported reservation must write exactly one audit row.");
    }
    const [linkedRows] = await sql`
      SELECT count(*)::int AS count FROM rooms_reservations
       WHERE source = 'firebase_import' AND owner_user_id IS NOT NULL
    `;
    if (linkedRows.count !== plan.counts.linked) {
      throw new Error("Linked owner rows in the database do not match the plan.");
    }
    const [unclaimedRows] = await sql`
      SELECT count(*)::int AS count FROM rooms_reservations
       WHERE source = 'firebase_import' AND owner_user_id IS NULL
    `;
    if (unclaimedRows.count !== plan.counts.unmatched + plan.counts.ambiguous) {
      throw new Error("Unclaimed-history rows do not match unmatched + ambiguous owners.");
    }
    const [bundles] = await sql`
      SELECT count(*)::int AS count FROM rooms_reservations
       WHERE source = 'firebase_import' AND legacy_bundle AND cardinality(requested_resource_types) > 1
    `;
    results.legacyBundles = bundles.count;
    log(`Applied: ${afterFirst.reservations} reservations, ${afterFirst.allocations} allocations, ${afterFirst.audits} audits.`);

    // 6: idempotency — the second apply inserts nothing.
    const second = await applyPlan(sql, raw, frozenAt);
    if (second.counts.toInsert !== 0 || second.counts.unchanged !== plan.counts.eligible) {
      throw new Error("Idempotency failed: a repeated apply must insert nothing.");
    }
    const afterSecond = await tableCounts(sql);
    if (afterSecond.reservations !== afterFirst.reservations || afterSecond.audits !== afterFirst.audits) {
      throw new Error("Idempotency failed: the repeated apply changed the database.");
    }
    log("Idempotency: repeat apply inserted 0 and changed nothing.");

    // 7: drift — a mutated already-imported document must be refused whole.
    // Mutates the normalized form so this scenario runs for every supported
    // export shape, not only the fixture's bookings array.
    const drifted = structuredClone(normalizedDocuments(raw));
    const driftTarget = drifted.find((document) => document.data.status === "approved");
    driftTarget.data.end = driftTarget.data.end === "23:00" ? "22:30" : "23:00";
    let driftRefused = false;
    try {
      await applyPlan(sql, drifted, frozenAt);
    } catch (error) {
      driftRefused = expectImportError("changed_duplicate")(error);
    }
    if (!driftRefused) throw new Error("Drift detection failed: a changed source document was accepted.");
    const afterDrift = await tableCounts(sql);
    if (afterDrift.reservations !== afterFirst.reservations) {
      throw new Error("Drift detection failed: partial writes occurred.");
    }
    log("Drift: a changed already-imported document was refused with no writes.");

    // 9: rollback — documented DELETE restores baseline; audits remain; a
    // fresh import succeeds afterwards and writes new audit evidence.
    await sql`DELETE FROM rooms_reservations WHERE source = 'firebase_import'`;
    const afterRollback = await tableCounts(sql);
    if (afterRollback.reservations !== 0 || afterRollback.allocations !== 0) {
      throw new Error("Rollback failed: imported reservations or allocations survived the delete.");
    }
    if (afterRollback.audits !== afterFirst.audits) {
      throw new Error("Rollback altered append-only audit evidence.");
    }
    const redo = await applyPlan(sql, raw, frozenAt);
    if (redo.counts.toInsert !== plan.counts.toInsert) {
      throw new Error("Re-import after rollback did not restore the imported rows.");
    }
    const afterRedo = await tableCounts(sql);
    if (afterRedo.audits !== afterFirst.audits * 2) {
      throw new Error("Re-import after rollback must append fresh audit evidence.");
    }
    log("Rollback: delete restored baseline (audit evidence retained); re-import succeeded.");

    results.stateChecksum = await importedStateChecksum(sql);
    return results;
  } finally {
    await db.close();
  }
}

async function conflictCycle(raw, frozenAt, log) {
  // 8: an export row that collides with an existing LV Zion allocation must
  // abort the whole import with no writes. The collision is derived from the
  // export itself — the first confirmed reservation with a unit assignment —
  // so this scenario holds for any input, not only the committed fixture.
  const prepared = prepareImport(raw, [], { now: frozenAt });
  const target = prepared.records.find((record) => (
    record.status === "confirmed" && Object.values(record.assignments).some(Boolean)
  ));
  if (!target) {
    throw new Error("Conflict rehearsal impossible: the export has no confirmed reservation with a unit assignment.");
  }
  const [resourceType, unitId] = Object.entries(target.assignments).find(([, unit]) => unit);
  const db = await buildRehearsalDatabase();
  try {
    const sql = createPgliteSql(db);
    await seedRehearsalProfiles(db);
    await sql`
      INSERT INTO rooms_reservations (
        id, owner_user_id, display_name_snapshot, booking_date, starts_at, ends_at,
        original_ends_at, requested_resource_types, purpose, status, source, created_at, updated_at
      ) VALUES (
        'rehearsal-existing-lvzion', 'profile-grace-fixture', 'Existing Rehearsal',
        ${target.bookingDate}, ${target.startsAt}, ${target.endsAt},
        ${target.endsAt}, ${sql.array([resourceType])}, 'meeting', 'confirmed', 'member',
        CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
      )
    `;
    await sql`
      INSERT INTO rooms_reservation_allocations (
        id, reservation_id, resource_unit_id, resource_type, starts_at, ends_at
      ) VALUES (
        'rehearsal-existing-allocation', 'rehearsal-existing-lvzion', ${unitId}, ${resourceType},
        ${target.startsAt}, ${target.endsAt}
      )
    `;
    let refused = false;
    try {
      await applyPlan(createPgliteSql(db), raw, frozenAt);
    } catch (error) {
      refused = expectImportError("allocation_conflict")(error);
    }
    if (!refused) throw new Error("Conflict detection failed: an overlapping unit was accepted.");
    const counts = await tableCounts(sql);
    if (counts.reservations !== 0) throw new Error("Conflict detection failed: partial writes occurred.");
    log("Conflict: an overlapping existing allocation aborted the import with no writes.");

    // 8b: the DATABASE backstop. Bypass the in-memory reconciliation and
    // insert the same overlapping allocation directly: the per-unit EXCLUDE
    // constraints from migration 026 must refuse it, and the production
    // error mapping must classify it as database_conflict. This is the layer
    // that protects a pending_legacy collision in production, which the
    // in-memory check deliberately does not cover.
    const conflicting = {
      ...structuredClone(target),
      id: "rehearsal-backstop-reservation",
      legacyFirestoreId: "fb-rehearsal-db-backstop",
      ownerUserId: null,
      endedEarlyByUserId: null,
      assignments: { [resourceType]: unitId },
    };
    await sql`BEGIN`;
    let backstopRaw = null;
    try {
      await insertRecord(sql, conflicting, "db-backstop-nonce");
    } catch (error) {
      backstopRaw = error;
    } finally {
      await sql`ROLLBACK`;
    }
    // Assert the RAW SQLSTATE, not only the mapped code: 23P01 is the
    // exclusion-constraint violation, so this cannot pass on a mere unique
    // collision (23505) or an unrelated database error.
    if (backstopRaw?.code !== "23P01") {
      throw new Error(
        `Database backstop failed: expected the EXCLUDE constraint (23P01), got ${backstopRaw?.code ?? "no error"}.`,
      );
    }
    if (mapImportDatabaseError(backstopRaw).code !== "database_conflict") {
      throw new Error("Database backstop failed: the production error mapping did not classify the overlap.");
    }
    const afterBackstop = await tableCounts(sql);
    if (afterBackstop.reservations !== 0) {
      throw new Error("Database backstop failed: partial writes survived the rollback.");
    }
    log("Conflict backstop: the database EXCLUDE constraint refused a bypassed overlap (database_conflict).");
  } finally {
    await db.close();
  }
}

// ——— Orchestration ————————————————————————————————————————————————————————

export async function runRehearsal(options = {}) {
  const log = options.log ?? (() => {});
  const inputPath = resolve(options.input ?? DEFAULT_INPUT);
  const usingCommittedFixture = inputPath === resolve(DEFAULT_INPUT);

  // A real export contains member names and purposes. Refuse to seal such an
  // artifact under the repo-derivable development fallback key: the operator
  // must supply the real 32-byte LV_ZION_BACKUP_ENCRYPTION_KEY_V1.
  if (!usingCommittedFixture && !process.env.LV_ZION_BACKUP_ENCRYPTION_KEY_V1) {
    throw new Error(
      "Refusing to rehearse an external export without LV_ZION_BACKUP_ENCRYPTION_KEY_V1: "
      + "the development fallback key is derivable from the repository and must never "
      + "seal real member data.",
    );
  }

  const raw = JSON.parse(await readFile(inputPath, "utf8"));

  // The freeze instant must be explicit — from the export itself or from
  // --frozen-at. Falling back to "now" would silently drop reservations that
  // were active at the real freeze but finished before the rehearsal ran.
  const frozenAtRaw = raw.frozenAt ?? options.frozenAt;
  if (!frozenAtRaw) {
    throw new Error(
      "An explicit freeze instant is required: put frozenAt in the export file "
      + "or pass --frozen-at <ISO timestamp>.",
    );
  }
  const frozenAt = new Date(frozenAtRaw);
  if (Number.isNaN(frozenAt.getTime())) throw new Error("The freeze instant is not a valid timestamp.");
  log(`Freeze instant: ${frozenAt.toISOString()} (eligibility judged as of the freeze).`);

  // 2: checksums — deterministic across independent loads of the same file.
  const checksums = exportChecksums(raw);
  const reloaded = exportChecksums(JSON.parse(await readFile(inputPath, "utf8")));
  if (checksums.manifestSha256 !== reloaded.manifestSha256) {
    throw new Error("Checksum manifest is not deterministic across loads.");
  }
  log(`Export checksums: ${checksums.count} documents, manifest ${checksums.manifestSha256.slice(0, 16)}….`);

  // 10: the full cycle twice, on fresh databases, must converge.
  const first = await rehearsalCycle(raw, frozenAt, log);

  // Independent cross-check: a raw structural walk of the export container —
  // deliberately NOT the importer's normalization path — must agree with the
  // importer's accounting on how many source documents exist.
  const independentCount = rawDocumentCount(raw);
  if (independentCount !== first.accounting.input || independentCount !== checksums.count) {
    throw new Error(
      `Row accounting failed: the export contains ${independentCount} documents `
      + `but the importer accounted for ${first.accounting.input} `
      + `and the checksum manifest covers ${checksums.count}.`,
    );
  }

  const second = await rehearsalCycle(raw, frozenAt, () => {});
  if (first.stateChecksum !== second.stateChecksum) {
    throw new Error("Repeatability failed: two full cycles produced different imported state.");
  }
  log(`Repeatability: two full cycles converged on state ${first.stateChecksum.slice(0, 16)}….`);

  await conflictCycle(raw, frozenAt, log);

  // 3: encrypted backup of the freeze snapshot + detailed report; then verify
  // by decrypting. Names live only inside the ciphertext.
  const report = reconciliationReport(first.plan, checksums);
  const payload = {
    format: "lv-zion-critical-data",
    version: 1,
    createdAt: frozenAt.toISOString(),
    databaseDialect: "postgres",
    tables: {
      // The importer's normalized {id, data} form, so every supported export
      // shape (bookings array, documents container, REST, map) is preserved
      // in full inside the sealed freeze snapshot.
      firebase_export_documents: normalizedDocuments(raw),
      firebase_export_checksums: checksums.documents,
      reconciliation_report: report,
    },
  };
  const envelope = encryptBackupPayload(payload);
  const outDir = resolve(options.out ?? DEFAULT_OUT);
  await mkdir(outDir, { recursive: true });
  const envelopePath = join(outDir, `rooms-migration-rehearsal-${frozenAt.toISOString().slice(0, 10)}.json.enc`);
  await writeFile(envelopePath, JSON.stringify(envelope));
  const restored = decryptBackupEnvelope(JSON.parse(await readFile(envelopePath, "utf8")));
  if (restored.tables.reconciliation_report.length !== report.length) {
    throw new Error("Encrypted backup verification failed: the report did not survive the round trip.");
  }
  log(`Encrypted backup written and verified: ${envelopePath}`);

  return {
    accounting: first.accounting,
    checksums: { count: checksums.count, manifestSha256: checksums.manifestSha256 },
    legacyBundles: first.legacyBundles,
    stateChecksum: first.stateChecksum,
    envelopePath,
  };
}

function parseArguments(argv) {
  const options = {};
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--input") options.input = argv[++index];
    else if (argument === "--out") options.out = argv[++index];
    else if (argument === "--frozen-at") options.frozenAt = argv[++index];
    else if (argument === "--help") options.help = true;
    else throw new Error(`Unsupported option: ${argument}`);
  }
  return options;
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const options = parseArguments(process.argv.slice(2));
  if (options.help) {
    console.log("Usage: node scripts/rehearse-rooms-migration.mjs [--input <export.json>] [--out <dir>] [--frozen-at <ISO>]");
    console.log("Offline rehearsal only. Counts are printed; names stay inside the encrypted artifact.");
    console.log("External input requires LV_ZION_BACKUP_ENCRYPTION_KEY_V1 and an explicit freeze instant.");
    process.exit(0);
  }
  try {
    const summary = await runRehearsal({ ...options, log: (line) => console.log(line) });
    const a = summary.accounting;
    console.log("Study Rooms migration rehearsal PASSED.");
    console.log(`Input: ${a.input}; eligible: ${a.eligible}; ignored status: ${a.ignoredStatus}; ignored past: ${a.ignoredPast}.`);
    console.log(`Inserted: ${a.toInsert}; unchanged: ${a.unchanged}; legacy bundles: ${summary.legacyBundles}.`);
    console.log(`Owners linked: ${a.linked}; unclaimed (unmatched): ${a.unmatched}; unclaimed (ambiguous): ${a.ambiguous}.`);
  } catch (error) {
    console.error(`Study Rooms migration rehearsal FAILED: ${error?.message ?? error}`);
    process.exitCode = 1;
  }
}
