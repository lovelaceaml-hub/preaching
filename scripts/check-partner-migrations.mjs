import { readdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";

const projectRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const migrationDirectory = join(projectRoot, "migrations", "partner");
const filenames = (await readdir(migrationDirectory))
  .filter((filename) => /^\d{3}_[a-z0-9_]+\.sql$/.test(filename))
  .sort();
const migrations = await Promise.all(
  filenames.map(async (filename) => ({
    filename,
    sql: await readFile(join(migrationDirectory, filename), "utf8"),
  })),
);

async function databaseWithLegacyLocations() {
  const db = new PGlite();
  await db.exec(`
    CREATE TABLE locations (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      address TEXT NOT NULL
    );
    INSERT INTO locations(id, name, address)
    VALUES (1, 'Migration rehearsal location', 'Private test address');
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

const clean = await databaseWithLegacyLocations();
await applyMigrations(clean);
const cleanTables = await clean.query(`
  SELECT COUNT(*)::INTEGER AS count
  FROM information_schema.tables
  WHERE table_schema = 'public' AND table_name LIKE 'partner_%'
`);
if (Number(cleanTables.rows[0]?.count) < 30) {
  throw new Error("Clean bootstrap did not create the complete Partner Scheduling schema.");
}
await clean.close();

const upgrade = await databaseWithLegacyLocations();
const currentProductionBoundary = 5;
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
  SELECT profile.display_name, membership.role
  FROM partner_profiles profile
  JOIN partner_memberships membership ON membership.user_id = profile.id
  WHERE profile.id = 'usr_existing'
`);
if (
  preserved.rows[0]?.display_name !== "Existing Administrator" ||
  preserved.rows[0]?.role !== "app_admin"
) {
  throw new Error("Upgrade rehearsal did not preserve existing Partner Scheduling data.");
}
await upgrade.close();

console.log(
  `Rehearsed ${migrations.length} Partner Scheduling migrations from a clean database and an existing schema through 004.`,
);
