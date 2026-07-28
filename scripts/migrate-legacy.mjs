import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import postgres from "postgres";

const projectRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const migrationDirectory = join(projectRoot, "migrations", "legacy");
const checkOnly = process.argv.includes("--check");
const filenames = (await readdir(migrationDirectory))
  .filter((filename) => /^\d{3}_[a-z0-9_]+\.sql$/.test(filename))
  .sort();

if (filenames.length === 0) throw new Error("No legacy migrations were found.");

const migrations = await Promise.all(
  filenames.map(async (filename, index) => {
    const expectedPrefix = String(index).padStart(3, "0");
    if (!filename.startsWith(`${expectedPrefix}_`)) {
      throw new Error(`Expected legacy migration ${expectedPrefix}, found ${filename}.`);
    }
    const sqlText = await readFile(join(migrationDirectory, filename), "utf8");
    const transactionMatch = sqlText.match(
      /^\s*(?:--[^\n]*\n\s*)*BEGIN;\s*([\s\S]*?)\s*COMMIT;\s*$/,
    );
    if (!transactionMatch) {
      throw new Error(`${filename} must have one outer BEGIN/COMMIT transaction.`);
    }
    return {
      filename,
      transactionBody: transactionMatch[1],
      checksum: createHash("sha256").update(sqlText).digest("hex"),
    };
  }),
);

if (checkOnly) {
  console.log(`Validated ${migrations.length} ordered legacy migration.`);
  process.exit(0);
}

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("DATABASE_URL is required to apply migrations.");
const db = postgres(databaseUrl, { max: 1, prepare: false });

try {
  await db`SELECT pg_advisory_lock(hashtext('legacy_ordered_migrations'))`;
  await db.begin(async (tx) => {
    await tx`
      CREATE TABLE IF NOT EXISTS legacy_ordered_migrations (
        filename TEXT PRIMARY KEY,
        checksum_sha256 TEXT NOT NULL,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `;
    await tx`ALTER TABLE legacy_ordered_migrations ENABLE ROW LEVEL SECURITY`;
    await tx`REVOKE ALL ON TABLE legacy_ordered_migrations FROM PUBLIC`;
    await tx.unsafe(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
          REVOKE ALL ON TABLE legacy_ordered_migrations FROM anon;
        END IF;
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
          REVOKE ALL ON TABLE legacy_ordered_migrations FROM authenticated;
        END IF;
      END;
      $$;
    `);
  });
  const applied = await db`
    SELECT filename, checksum_sha256 FROM legacy_ordered_migrations ORDER BY filename`;
  const appliedByName = new Map(applied.map((row) => [row.filename, row.checksum_sha256]));
  for (const migration of migrations) {
    const existingChecksum = appliedByName.get(migration.filename);
    if (existingChecksum && existingChecksum !== migration.checksum) {
      throw new Error(`Checksum mismatch for already-applied migration ${migration.filename}.`);
    }
    if (existingChecksum) continue;
    console.log(`Applying ${migration.filename}...`);
    await db.begin(async (tx) => {
      await tx.unsafe(migration.transactionBody);
      await tx`
        INSERT INTO legacy_ordered_migrations (filename, checksum_sha256)
        VALUES (${migration.filename}, ${migration.checksum})
      `;
    });
  }
  console.log(`Legacy database is current through ${migrations.at(-1).filename}.`);
} finally {
  try {
    await db`SELECT pg_advisory_unlock(hashtext('legacy_ordered_migrations'))`;
  } finally {
    await db.end({ timeout: 5 });
  }
}
