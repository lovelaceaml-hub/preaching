#!/usr/bin/env node

// Offline restore rehearsal for the LV Zion encrypted backup envelope.
//
// This is the SETUP-GUIDE release gate: "Do not call the Worship pilot restored
// until a fresh envelope has been imported into a separate migrated database and
// its foreign keys plus representative accounts, departments, services,
// assignments, and encrypted accommodations have been checked."
//
// It builds a throwaway in-memory PostgreSQL (PGlite) from the checked-in
// migrations, restores a real downloaded envelope into it, and lets PostgreSQL
// itself validate every foreign key. It never touches production, never writes
// to Supabase, and never opens a network connection.
//
// Usage:
//   node scripts/rehearse-backup-restore.mjs <envelope.json.enc>
//   node scripts/rehearse-backup-restore.mjs --self-test
//
// The envelope is decrypted with LV_ZION_BACKUP_ENCRYPTION_KEY_V1 using the same
// production code path (src/lib/worship/backup-envelope.ts), so a wrong key, a
// tampered file, or a drifted format fails here rather than during a real
// recovery. Keep the downloaded envelope outside the repository and delete it
// when the rehearsal is done.

import { readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";

const projectRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const {
  CRITICAL_TABLES,
  decryptBackupEnvelope,
  encryptBackupPayload,
  rehearseBackupRestore,
} = await import(join(projectRoot, "src/lib/worship/backup-envelope.ts"));

// Named in the Setup Guide restore gate. Each one that carries rows in the
// envelope must survive the round trip with its identifying columns intact.
const REPRESENTATIVE_TABLES = [
  { table: "partner_profiles", label: "accounts", columns: ["id", "display_name"] },
  { table: "worship_departments", label: "departments", columns: ["id", "name"] },
  { table: "worship_services", label: "services", columns: ["id", "service_date"] },
  { table: "worship_assignments", label: "assignments", columns: ["id", "service_id"] },
  {
    table: "worship_accommodations",
    label: "encrypted accommodations",
    columns: ["id", "encrypted_payload"],
  },
  {
    table: "rooms_reservations",
    label: "Study Rooms reservations",
    columns: ["id", "booking_date", "starts_at", "ends_at"],
  },
  {
    table: "rooms_reservation_allocations",
    label: "Study Rooms numbered-unit allocations",
    columns: ["id", "reservation_id", "resource_unit_id"],
  },
  {
    table: "rooms_private_notes",
    label: "encrypted Study Rooms notes",
    columns: ["reservation_id", "encrypted_payload"],
  },
];

function fail(message) {
  throw new Error(message);
}

async function loadMigrations(directory, prefix = "") {
  const { readdir } = await import("node:fs/promises");
  const directoryPath = join(projectRoot, "migrations", directory);
  const filenames = (await readdir(directoryPath))
    .filter((filename) => /^\d{3}_[a-z0-9_]+\.sql$/.test(filename))
    .sort();
  return Promise.all(
    filenames.map(async (filename) => ({
      filename: `${prefix}${filename}`,
      sql: await readFile(join(directoryPath, filename), "utf8"),
    })),
  );
}

async function migratedDatabase() {
  const db = new PGlite();
  const legacy = await loadMigrations("legacy", "legacy/");
  const partner = await loadMigrations("partner");
  for (const migration of [...legacy, ...partner]) {
    try {
      await db.exec(migration.sql);
    } catch (error) {
      fail(`${migration.filename} failed: ${error instanceof Error ? error.message : error}`);
    }
  }
  return { db, migrationCount: partner.length, legacyCount: legacy.length };
}

// Restoring in CRITICAL_TABLES order would depend on that list happening to be
// in dependency order. Deferring every foreign key instead makes the order
// irrelevant AND turns COMMIT into a single, complete referential-integrity
// check over the whole restored dataset.
async function deferAllForeignKeys(db) {
  const constraints = await db.query(`
    SELECT connamespace::regnamespace::TEXT AS schema_name,
           conrelid::regclass::TEXT AS table_name,
           conname AS constraint_name
      FROM pg_constraint
     WHERE contype = 'f'
       AND connamespace = 'public'::regnamespace
  `);
  for (const row of constraints.rows) {
    await db.exec(
      `ALTER TABLE ${row.table_name} ALTER CONSTRAINT "${row.constraint_name}" DEFERRABLE INITIALLY DEFERRED`,
    );
  }
  return constraints.rows.length;
}

async function existingTables(db) {
  const result = await db.query(
    `
    SELECT table_name
      FROM information_schema.tables
     WHERE table_schema = 'public' AND table_name = ANY($1)
  `,
    [[...CRITICAL_TABLES]],
  );
  return new Set(result.rows.map((row) => row.table_name));
}

async function columnTypes(db, table) {
  const result = await db.query(
    `
    SELECT column_name, data_type, udt_name
      FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = $1
  `,
    [table],
  );
  return new Map(result.rows.map((row) => [row.column_name, row]));
}

function toParameter(value, column, table, columnName) {
  if (value === undefined || value === null) return null;
  if (value && typeof value === "object" && !Array.isArray(value) && "$binary" in value) {
    if (column?.udt_name !== "bytea") {
      fail(`${table}.${columnName} received binary data but is ${column?.udt_name ?? "unknown"}.`);
    }
    return Buffer.from(value.$binary, "base64");
  }
  const udt = column?.udt_name ?? "";
  if (udt === "json" || udt === "jsonb") return JSON.stringify(value);
  if (column?.data_type === "ARRAY") {
    if (!Array.isArray(value)) fail(`${table}.${columnName} must be an array.`);
    return value;
  }
  if (Array.isArray(value) || (value && typeof value === "object")) {
    // A structured value in a scalar column means the envelope no longer matches
    // the schema this rehearsal applied. Say so instead of coercing it.
    fail(`${table}.${columnName} holds a structured value but the column is ${udt || "scalar"}.`);
  }
  return value;
}

async function restore(db, payload, tables) {
  const present = [...tables];
  await db.exec("BEGIN");
  // A restore starts from an empty dataset, not on top of migration backfills.
  // Setting session_replication_role to replica bypasses statement-level truncate
  // triggers on permanent tables while CASCADE clears referencing tables.
  await db.exec("SET session_replication_role = replica");
  await db.exec(`TRUNCATE ${present.map((table) => `public.${table}`).join(", ")} CASCADE`);
  await db.exec("SET session_replication_role = DEFAULT");
  let inserted = 0;
  for (const [table, rows] of Object.entries(payload.tables)) {
    if (!tables.has(table)) {
      fail(`The envelope carries ${table}, which this schema does not define.`);
    }
    if (rows.length === 0) continue;
    const types = await columnTypes(db, table);
    for (const [index, row] of rows.entries()) {
      const names = Object.keys(row);
      for (const name of names) {
        if (!types.has(name)) {
          fail(`${table}[${index}] has column ${name}, which this schema does not define.`);
        }
      }
      const values = names.map((name) => toParameter(row[name], types.get(name), table, name));
      const placeholders = names.map((_, position) => `$${position + 1}`).join(", ");
      const columns = names.map((name) => `"${name}"`).join(", ");
      try {
        await db.query(
          `INSERT INTO public.${table} (${columns}) VALUES (${placeholders})`,
          values,
        );
      } catch (error) {
        fail(`${table}[${index}] failed to restore: ${error instanceof Error ? error.message : error}`);
      }
      inserted += 1;
    }
  }
  try {
    // Every deferred foreign key is checked here, across the whole dataset.
    await db.exec("COMMIT");
  } catch (error) {
    fail(
      `Restored data failed referential integrity at commit: ${error instanceof Error ? error.message : error}`,
    );
  }
  return inserted;
}

async function verifyCounts(db, payload) {
  for (const [table, rows] of Object.entries(payload.tables)) {
    const result = await db.query(`SELECT COUNT(*)::INTEGER AS count FROM public.${table}`);
    const restored = Number(result.rows[0]?.count);
    if (restored !== rows.length) {
      fail(`${table} restored ${restored} rows but the envelope holds ${rows.length}.`);
    }
  }
}

async function verifyRepresentativeRows(db, payload) {
  const lines = [];
  for (const entry of REPRESENTATIVE_TABLES) {
    const expected = payload.tables[entry.table]?.length ?? 0;
    if (expected === 0) {
      lines.push(`  - ${entry.label} (${entry.table}): 0 rows in this envelope, nothing to check`);
      continue;
    }
    const missing = await db.query(
      `SELECT COUNT(*)::INTEGER AS count FROM public.${entry.table}
        WHERE ${entry.columns.map((column) => `"${column}" IS NULL`).join(" OR ")}`,
    );
    if (Number(missing.rows[0]?.count) !== 0) {
      fail(`${entry.table} restored rows with an empty ${entry.columns.join(" or ")}.`);
    }
    const sample = await db.query(
      `SELECT "${entry.columns[0]}" AS key FROM public.${entry.table} ORDER BY 1 LIMIT 1`,
    );
    if (!sample.rows[0]) fail(`${entry.table} restored no readable representative row.`);
    lines.push(
      `  - ${entry.label} (${entry.table}): ${expected} rows, ${entry.columns.join(" + ")} present`,
    );
  }
  return lines;
}

async function verifySchemaVersion(db) {
  const result = await db.query(
    "SELECT MAX(version)::INTEGER AS version, COUNT(*)::INTEGER AS count FROM public.partner_schema_migrations",
  );
  return { version: result.rows[0]?.version ?? null, count: Number(result.rows[0]?.count ?? 0) };
}

function selfTestEnvelope() {
  const createdAt = new Date().toISOString();
  return encryptBackupPayload({
    format: "lv-zion-critical-data",
    version: 1,
    createdAt,
    databaseDialect: "postgres",
    tables: {
      clusters: [
        { id: 1, region: "Rehearsal region", name: "Rehearsal cluster", cross_streets: "", notes: "", sort: 0 },
      ],
      locations: [
        {
          id: 1,
          cluster_id: 1,
          name: "Rehearsal location",
          chain: "",
          type: "grocery",
          address: "Rehearsal address",
          active: true,
          traffic: 2,
        },
      ],
      partner_profiles: [
        {
          id: "self_test_partner_profiles_1",
          display_name: "Self Test Account 1",
          created_at: createdAt,
          updated_at: createdAt,
        },
        {
          id: "self_test_partner_profiles_2",
          display_name: "Self Test Account 2",
          created_at: createdAt,
          updated_at: createdAt,
        },
      ],
      worship_departments: [
        {
          id: "self_test_worship_departments_1",
          name: "Self Test Department 1",
          slug: "self-test-department-1",
          sort_order: 1,
          created_by_user_id: "self_test_partner_profiles_1",
          created_at: createdAt,
          updated_at: createdAt,
        },
        {
          id: "self_test_worship_departments_2",
          name: "Self Test Department 2",
          slug: "self-test-department-2",
          sort_order: 2,
          created_by_user_id: "self_test_partner_profiles_2",
          created_at: createdAt,
          updated_at: createdAt,
        },
      ],
      worship_duty_roles: [
        {
          id: "self_test_worship_duty_roles_1",
          department_id: "self_test_worship_departments_1",
          name: "Self Test Role 1",
          stable_key: "self_test_role_1",
          sheet_column_key: "self_test_role_1",
          sheet_header: "Self Test Role 1",
          created_by_user_id: "self_test_partner_profiles_1",
          created_at: createdAt,
          updated_at: createdAt,
        },
        {
          id: "self_test_worship_duty_roles_2",
          department_id: "self_test_worship_departments_2",
          name: "Self Test Role 2",
          stable_key: "self_test_role_2",
          sheet_column_key: "self_test_role_2",
          sheet_header: "Self Test Role 2",
          created_by_user_id: "self_test_partner_profiles_2",
          created_at: createdAt,
          updated_at: createdAt,
        },
      ],
      worship_roster_entries: [
        {
          id: "self_test_worship_roster_entries_1",
          department_id: "self_test_worship_departments_1",
          user_id: "self_test_partner_profiles_1",
          display_name: "Self Test Member 1",
          active: true,
          created_by_user_id: "self_test_partner_profiles_1",
          created_at: createdAt,
          updated_at: createdAt,
        },
        {
          id: "self_test_worship_roster_entries_2",
          department_id: "self_test_worship_departments_2",
          user_id: "self_test_partner_profiles_2",
          display_name: "Self Test Member 2",
          active: true,
          created_by_user_id: "self_test_partner_profiles_2",
          created_at: createdAt,
          updated_at: createdAt,
        },
      ],
      worship_services: [
        {
          id: "self_test_worship_services_1",
          service_date: "2026-09-01",
          service_slot: "saturday_morning",
          name: "Self Test Service 1",
          local_start_time: "10:00:00",
          duration_minutes: 120,
          timezone: "America/Los_Angeles",
          state: "draft",
          source: "generated",
          created_by_user_id: "self_test_partner_profiles_1",
          created_at: createdAt,
          updated_at: createdAt,
        },
        {
          id: "self_test_worship_services_2",
          service_date: "2026-09-02",
          service_slot: "saturday_morning",
          name: "Self Test Service 2",
          local_start_time: "14:00:00",
          duration_minutes: 120,
          timezone: "America/Los_Angeles",
          state: "draft",
          source: "generated",
          created_by_user_id: "self_test_partner_profiles_2",
          created_at: createdAt,
          updated_at: createdAt,
        },
      ],
      worship_assignments: [
        {
          id: "self_test_worship_assignments_1",
          service_id: "self_test_worship_services_1",
          duty_role_id: "self_test_worship_duty_roles_1",
          roster_entry_id: "self_test_worship_roster_entries_1",
          position: 1,
          state: "draft",
          source: "manual",
          created_by_user_id: "self_test_partner_profiles_1",
          updated_by_user_id: "self_test_partner_profiles_1",
          created_at: createdAt,
          updated_at: createdAt,
        },
        {
          id: "self_test_worship_assignments_2",
          service_id: "self_test_worship_services_2",
          duty_role_id: "self_test_worship_duty_roles_2",
          roster_entry_id: "self_test_worship_roster_entries_2",
          position: 1,
          state: "draft",
          source: "manual",
          created_by_user_id: "self_test_partner_profiles_2",
          updated_by_user_id: "self_test_partner_profiles_2",
          created_at: createdAt,
          updated_at: createdAt,
        },
      ],
      worship_accommodations: [
        {
          id: "self_test_worship_accommodations_1",
          subject_user_id: "self_test_partner_profiles_1",
          roster_entry_id: null,
          department_id: null,
          encrypted_payload: { $binary: Buffer.from("synthetic_worship_payload_1").toString("base64") },
          encryption_iv: { $binary: Buffer.alloc(12, 1).toString("base64") },
          encryption_auth_tag: { $binary: Buffer.alloc(16, 1).toString("base64") },
          encryption_key_version: 1,
          version: 1,
          updated_by_user_id: "self_test_partner_profiles_1",
          created_at: createdAt,
          updated_at: createdAt,
        },
        {
          id: "self_test_worship_accommodations_2",
          subject_user_id: "self_test_partner_profiles_2",
          roster_entry_id: null,
          department_id: null,
          encrypted_payload: { $binary: Buffer.from("synthetic_worship_payload_2").toString("base64") },
          encryption_iv: { $binary: Buffer.alloc(12, 2).toString("base64") },
          encryption_auth_tag: { $binary: Buffer.alloc(16, 2).toString("base64") },
          encryption_key_version: 1,
          version: 1,
          updated_by_user_id: "self_test_partner_profiles_2",
          created_at: createdAt,
          updated_at: createdAt,
        },
      ],
      rooms_resource_units: [
        {
          id: "room-1",
          resource_type: "room",
          unit_number: 1,
          label: "Study Room 1",
          sort_order: 1,
          active: true,
          created_at: createdAt,
          updated_at: createdAt,
        },
        {
          id: "room-2",
          resource_type: "room",
          unit_number: 2,
          label: "Study Room 2",
          sort_order: 2,
          active: true,
          created_at: createdAt,
          updated_at: createdAt,
        },
      ],
      rooms_reservations: [
        {
          id: "self_test_rooms_reservations_1",
          owner_user_id: "self_test_partner_profiles_1",
          display_name_snapshot: "Self Test User 1",
          booking_date: "2026-09-01",
          starts_at: "2026-09-01T17:00:00.000Z",
          ends_at: "2026-09-01T19:00:00.000Z",
          original_ends_at: "2026-09-01T19:00:00.000Z",
          requested_resource_types: ["room"],
          purpose: "study-member",
          status: "confirmed",
          source: "member",
          created_by_user_id: "self_test_partner_profiles_1",
          created_at: createdAt,
          updated_at: createdAt,
          version: 1,
        },
        {
          id: "self_test_rooms_reservations_2",
          owner_user_id: "self_test_partner_profiles_2",
          display_name_snapshot: "Self Test User 2",
          booking_date: "2026-09-02",
          starts_at: "2026-09-02T17:00:00.000Z",
          ends_at: "2026-09-02T19:00:00.000Z",
          original_ends_at: "2026-09-02T19:00:00.000Z",
          requested_resource_types: ["room"],
          purpose: "meeting",
          status: "confirmed",
          source: "member",
          created_by_user_id: "self_test_partner_profiles_2",
          created_at: createdAt,
          updated_at: createdAt,
          version: 1,
        },
      ],
      rooms_reservation_allocations: [
        {
          id: "self_test_rooms_reservation_allocations_1",
          reservation_id: "self_test_rooms_reservations_1",
          resource_unit_id: "room-1",
          resource_type: "room",
          starts_at: "2026-09-01T17:00:00.000Z",
          ends_at: "2026-09-01T19:00:00.000Z",
          active: true,
          created_at: createdAt,
          updated_at: createdAt,
        },
        {
          id: "self_test_rooms_reservation_allocations_2",
          reservation_id: "self_test_rooms_reservations_2",
          resource_unit_id: "room-2",
          resource_type: "room",
          starts_at: "2026-09-02T17:00:00.000Z",
          ends_at: "2026-09-02T19:00:00.000Z",
          active: true,
          created_at: createdAt,
          updated_at: createdAt,
        },
      ],
      rooms_private_notes: [
        {
          reservation_id: "self_test_rooms_reservations_1",
          encrypted_payload: { $binary: Buffer.from("synthetic_rooms_note_1").toString("base64") },
          encryption_iv: { $binary: Buffer.alloc(12, 10).toString("base64") },
          encryption_auth_tag: { $binary: Buffer.alloc(16, 10).toString("base64") },
          encryption_key_version: 1,
          updated_by_user_id: "self_test_partner_profiles_1",
          created_at: createdAt,
          updated_at: createdAt,
        },
        {
          reservation_id: "self_test_rooms_reservations_2",
          encrypted_payload: { $binary: Buffer.from("synthetic_rooms_note_2").toString("base64") },
          encryption_iv: { $binary: Buffer.alloc(12, 11).toString("base64") },
          encryption_auth_tag: { $binary: Buffer.alloc(16, 11).toString("base64") },
          encryption_key_version: 1,
          updated_by_user_id: "self_test_partner_profiles_2",
          created_at: createdAt,
          updated_at: createdAt,
        },
      ],
    },
  });
}

async function assertSelfTestRepresentativeCounts(db, payload) {
  for (const entry of REPRESENTATIVE_TABLES) {
    const seeded = payload.tables[entry.table]?.length ?? 0;
    if (seeded < 2) {
      fail(`Self-test requires at least 2 seeded rows for ${entry.table}, found ${seeded}.`);
    }
    const result = await db.query(`SELECT COUNT(*)::INTEGER AS count FROM public.${entry.table}`);
    const restored = Number(result.rows[0]?.count);
    if (restored !== seeded) {
      fail(`Self-test table ${entry.table} restored ${restored} rows, expected ${seeded}.`);
    }
  }
}

const argument = process.argv[2];
if (!argument) {
  console.error(
    "Usage: node scripts/rehearse-backup-restore.mjs <envelope.json.enc>\n" +
      "       node scripts/rehearse-backup-restore.mjs --self-test",
  );
  process.exit(2);
}

const selfTest = argument === "--self-test";
let envelope;
if (selfTest) {
  envelope = selfTestEnvelope();
  console.log("Self-test: rehearsing a synthetic envelope, not a production backup.\n");
} else {
  const envelopePath = resolve(argument);
  if (envelopePath.startsWith(resolve(projectRoot) + "/")) {
    fail("Keep the downloaded backup envelope outside the repository.");
  }
  envelope = JSON.parse(await readFile(envelopePath, "utf8"));
  console.log(`Envelope: ${envelopePath}\n`);
}

// Same validation the daily job runs before upload: format, key, AES-GCM tag,
// sha256 of the plaintext, table allowlist, and every restorable value.
const validated = rehearseBackupRestore(envelope);
const payload = decryptBackupEnvelope(envelope);
console.log(
  `Decrypted and validated: ${validated.tableCount} tables, ${validated.rowCount} rows, created ${payload.createdAt}.`,
);

const { db, migrationCount, legacyCount } = await migratedDatabase();
const schemaBefore = await verifySchemaVersion(db);
console.log(
  `Built an isolated database from ${legacyCount} legacy and ${migrationCount} Partner migrations (schema ${schemaBefore.version}).`,
);

const deferred = await deferAllForeignKeys(db);
const tables = await existingTables(db);
const inserted = await restore(db, payload, tables);
console.log(`Restored ${inserted} rows and committed with ${deferred} foreign keys checked.`);

await verifyCounts(db, payload);
if (selfTest) {
  await assertSelfTestRepresentativeCounts(db, payload);
}
const representative = await verifyRepresentativeRows(db, payload);
const schemaAfter = await verifySchemaVersion(db);
await db.close();

console.log("Row counts match the envelope for every restored table.");
console.log("Representative records:");
for (const line of representative) console.log(line);
console.log(
  schemaAfter.count === 0
    ? "Restored migration ledger: empty: this envelope carried no partner_schema_migrations rows."
    : `Restored migration ledger: schema ${schemaAfter.version}, ${schemaAfter.count} entries.`,
);
console.log(
  selfTest
    ? "\nSelf-test passed. Run the same command against a downloaded production envelope to close the restore gate."
    : "\nRestore rehearsal passed. Delete the downloaded envelope now that the check is complete.",
);
