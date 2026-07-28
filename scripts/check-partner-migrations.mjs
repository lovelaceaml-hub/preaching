import { readdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";

const projectRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const migrationDirectory = join(projectRoot, "migrations", "partner");
const legacyMigrationDirectory = join(projectRoot, "migrations", "legacy");
const filenames = (await readdir(migrationDirectory))
  .filter((filename) => /^\d{3}_[a-z0-9_]+\.sql$/.test(filename))
  .sort();
const migrations = await Promise.all(
  filenames.map(async (filename) => ({
    filename,
    sql: await readFile(join(migrationDirectory, filename), "utf8"),
  })),
);
const legacyMigrations = await Promise.all(
  (await readdir(legacyMigrationDirectory))
    .filter((filename) => /^\d{3}_[a-z0-9_]+\.sql$/.test(filename))
    .sort()
    .map(async (filename) => ({
      filename: `legacy/${filename}`,
      sql: await readFile(join(legacyMigrationDirectory, filename), "utf8"),
    })),
);

async function databaseWithLegacyData() {
  const db = new PGlite();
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
    CREATE UNIQUE INDEX uniq_signup_member
      ON signups(date, slot, member_name);
    INSERT INTO clusters(id, region, name)
    VALUES (1, 'Private test region', 'Migration rehearsal cluster');
    INSERT INTO locations(id, cluster_id, name, address)
    VALUES (1, 1, 'Migration rehearsal location', 'Private test address');
    INSERT INTO signups(id, date, slot, location_id, member_name, grp, owner_token)
    VALUES
      (1, '2026-07-27', '16:00', 1, 'Same Name', 'MYA', 'owner-one'),
      (2, '2026-07-27', '16:30', 1, 'Same Name', 'MYA', 'owner-two');
  `);
  return db;
}

async function applyMigrations(db, selectedMigrations = migrations) {
  for (const migration of selectedMigrations) {
    try {
      await db.exec(migration.sql);
    } catch (error) {
      throw new Error(`${migration.filename} failed: ${error instanceof Error ? error.message : error}`);
    }
  }
}

const clean = new PGlite();
await applyMigrations(clean, legacyMigrations);
await applyMigrations(clean);
const cleanTables = await clean.query(`
  SELECT COUNT(*)::INTEGER AS count
  FROM information_schema.tables
  WHERE table_schema = 'public' AND table_name LIKE 'partner_%'
`);
if (Number(cleanTables.rows[0]?.count) < 30) {
  throw new Error("Clean bootstrap did not create the complete Partner Scheduling schema.");
}
const legacySessionBoundary = await clean.query(`
  SELECT class.relname, class.relrowsecurity AS rls_enabled
    FROM pg_class class
    JOIN pg_namespace namespace ON namespace.oid = class.relnamespace
   WHERE namespace.nspname = 'public'
     AND class.relname IN (
       'legacy_ordered_migrations', 'clusters', 'locations', 'signups',
       'legacy_admin_sessions'
     )
`);
if (
  legacySessionBoundary.rows.length !== 5 ||
  legacySessionBoundary.rows.some((row) => row.rls_enabled !== true)
) {
  throw new Error("Legacy tables and migration ledger are not protected by row-level security.");
}
await clean.close();

const upgrade = await databaseWithLegacyData();
const currentProductionBoundary = 3;
await applyMigrations(upgrade, migrations.slice(0, currentProductionBoundary));
await upgrade.exec(`
  INSERT INTO partner_profiles(id, display_name, created_at, updated_at)
  VALUES ('usr_existing', 'Existing Administrator', CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT);
  INSERT INTO partner_memberships(id, user_id, role, active, started_at, created_by)
  VALUES ('mem_existing', 'usr_existing', 'app_admin', 1, CURRENT_TIMESTAMP::TEXT, 'usr_existing');
  INSERT INTO partner_sessions(id, token_hash, user_id, expires_at, created_at, last_seen_at)
  VALUES (
    'ses_existing',
    'not-a-real-secret',
    'usr_existing',
    (CURRENT_TIMESTAMP + INTERVAL '1 hour')::TEXT,
    CURRENT_TIMESTAMP::TEXT,
    CURRENT_TIMESTAMP::TEXT
  );
`);
await applyMigrations(upgrade, migrations.slice(currentProductionBoundary));
const preserved = await upgrade.query(`
  SELECT
    (SELECT display_name FROM partner_profiles WHERE id = 'usr_existing') AS display_name,
    (SELECT role FROM partner_memberships WHERE user_id = 'usr_existing') AS role,
    (SELECT COUNT(*)::INTEGER FROM clusters) AS cluster_count,
    (SELECT COUNT(*)::INTEGER FROM locations) AS location_count,
    (SELECT COUNT(*)::INTEGER FROM signups) AS signup_count
`);
if (
  preserved.rows[0]?.display_name !== "Existing Administrator" ||
  preserved.rows[0]?.role !== "app_admin" ||
  Number(preserved.rows[0]?.cluster_count) !== 1 ||
  Number(preserved.rows[0]?.location_count) !== 1 ||
  Number(preserved.rows[0]?.signup_count) !== 2
) {
  throw new Error("Upgrade rehearsal did not preserve existing Partner Scheduling and legacy data.");
}
await upgrade.exec(`
  INSERT INTO signups(id, date, slot, location_id, member_name, grp, owner_token)
  VALUES (3, '2026-07-27', '16:00', 1, 'Same Name', 'MYA', 'owner-three');
`);
await upgrade.close();

console.log(
  `Rehearsed ${legacyMigrations.length} legacy and ${migrations.length} Partner Scheduling migrations from an empty database, plus the documented production boundary through 002.`,
);
