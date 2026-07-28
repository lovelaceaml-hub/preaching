import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import postgres from "postgres";

const projectRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const migrationDirectory = join(projectRoot, "migrations", "partner");
const checkOnly = process.argv.includes("--check");

const filenames = (await readdir(migrationDirectory))
  .filter((filename) => /^\d{3}_[a-z0-9_]+\.sql$/.test(filename))
  .sort();

if (filenames.length === 0) throw new Error("No Partner Scheduling migrations were found.");

const migrations = await Promise.all(
  filenames.map(async (filename, index) => {
    const expectedPrefix = String(index).padStart(3, "0");
    if (!filename.startsWith(`${expectedPrefix}_`)) {
      throw new Error(`Expected migration ${expectedPrefix}, found ${filename}.`);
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
      sqlText,
      transactionBody: transactionMatch[1],
      checksum: createHash("sha256").update(sqlText).digest("hex"),
    };
  }),
);

if (checkOnly) {
  console.log(`Validated ${migrations.length} ordered Partner Scheduling migrations.`);
  process.exit(0);
}

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("DATABASE_URL is required to apply migrations.");

const db = postgres(databaseUrl, { max: 1, prepare: false });

try {
  const [legacyBoundary] = await db`
    SELECT
      to_regclass('public.clusters')::text AS clusters,
      to_regclass('public.locations')::text AS locations,
      to_regclass('public.signups')::text AS signups`;
  if (!legacyBoundary?.clusters || !legacyBoundary.locations || !legacyBoundary.signups) {
    throw new Error(
      "Prime Time legacy base tables are required. Run npm run migrate:legacy before Partner migrations.",
    );
  }
  await db`SELECT pg_advisory_lock(hashtext('partner_ordered_migrations'))`;
  await db`
    CREATE TABLE IF NOT EXISTS partner_ordered_migrations (
      filename TEXT PRIMARY KEY,
      checksum_sha256 TEXT NOT NULL,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `;

  const applied = await db`SELECT filename, checksum_sha256 FROM partner_ordered_migrations ORDER BY filename`;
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
        INSERT INTO partner_ordered_migrations (filename, checksum_sha256)
        VALUES (${migration.filename}, ${migration.checksum})
      `;
    });
  }

  console.log(`Partner Scheduling database is current through ${migrations.at(-1).filename}.`);
} finally {
  try {
    await db`SELECT pg_advisory_unlock(hashtext('partner_ordered_migrations'))`;
  } finally {
    await db.end({ timeout: 5 });
  }
}
