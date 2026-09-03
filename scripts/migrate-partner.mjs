import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import postgres from "postgres";
import {
  applyPartnerMigrations,
  assertLocalPartnerMigrationEnvironment,
  buildPartnerMigrationManifest,
  formatPartnerMigrationError,
  loadPartnerMigrations,
  parsePartnerMigrationArgs,
  PartnerMigrationError,
  reconcilePartnerMigrations,
  serializePartnerMigrationManifest,
  validatePartnerConnectionRequest,
} from "./partner-migration-manifest.mjs";

const SCRIPT_PATH = fileURLToPath(import.meta.url);

function isMainModule() {
  return process.argv[1] && resolve(process.argv[1]) === SCRIPT_PATH;
}

function databaseRelationMissing(error) {
  return error?.code === "42P01";
}

async function readPartnerLedger(db) {
  let orderedRows;
  try {
    orderedRows = await db`
      SELECT filename, checksum_sha256
        FROM partner_ordered_migrations
       ORDER BY filename
    `;
  } catch (error) {
    throw new PartnerMigrationError("Partner ordered migration ledger could not be read.", "ledger_unreadable", {
      cause: error,
    });
  }

  let schemaRows = [];
  try {
    schemaRows = await db`
      SELECT version
        FROM partner_schema_migrations
       ORDER BY version
    `;
  } catch (error) {
    if (!databaseRelationMissing(error)) {
      throw new PartnerMigrationError("Partner schema migration ledger could not be read.", "ledger_unreadable", {
        cause: error,
      });
    }
  }
  return { orderedRows, schemaRows };
}

async function requireLegacyBoundary(db) {
  let legacyBoundary;
  try {
    [legacyBoundary] = await db`
      SELECT
        to_regclass('public.clusters')::text AS clusters,
        to_regclass('public.locations')::text AS locations,
        to_regclass('public.signups')::text AS signups
    `;
  } catch (error) {
    throw new PartnerMigrationError("Partner migration preflight could not inspect the legacy boundary.", "preflight_failed", {
      cause: error,
    });
  }
  if (!legacyBoundary?.clusters || !legacyBoundary.locations || !legacyBoundary.signups) {
    throw new PartnerMigrationError(
      "Prime Time legacy base tables are required. Run npm run migrate:legacy before Partner migrations.",
      "legacy_boundary_missing",
    );
  }
}

export function createPartnerDatabaseClient({
  databaseUrl,
  target = "isolated",
  authority = null,
  expectedManifestSha256 = null,
  manifestDigest,
  environment = process.env,
  connectionFactory = postgres,
} = {}) {
  validatePartnerConnectionRequest({
    databaseUrl,
    target,
    authority,
    expectedManifestSha256,
    manifestDigest,
    environment,
  });
  if (target === "production") {
    throw new PartnerMigrationError(
      "The repository runner never applies production migrations. Use the reviewed Section 9B Supabase Management API procedure.",
      "production_runner_disabled",
    );
  }
  try {
    return connectionFactory(databaseUrl, { max: 1, prepare: false });
  } catch (error) {
    throw new PartnerMigrationError("Partner migration database connection could not be created.", "connection_failed", {
      cause: error,
    });
  }
}

export async function applyPartnerDatabaseMigrations({
  db,
  migrations,
  manifest,
  logger = console,
} = {}) {
  const initialLedger = await readPartnerLedger(db);
  const reconciliation = reconcilePartnerMigrations({
    manifest,
    orderedRows: initialLedger.orderedRows,
    schemaRows: initialLedger.schemaRows,
  });
  if (reconciliation.isCurrent) {
    logger.log(`Partner Scheduling database is current through ${manifest.migrations.at(-1).filename}.`);
    return { ...reconciliation, appliedCount: 0, wrote: false };
  }

  const result = await applyPartnerMigrations({
    migrations,
    manifest,
    orderedRows: initialLedger.orderedRows,
    schemaRows: initialLedger.schemaRows,
    beginTransaction: (callback) => db.begin(callback),
    executeMigration: (transactionClient, migration) => transactionClient.unsafe(migration.transactionBody),
    recordLedger: (transactionClient, migration) => transactionClient`
      INSERT INTO partner_ordered_migrations (filename, checksum_sha256)
      VALUES (${migration.filename}, ${migration.checksum})
    `,
    onMigrationApplied: (entry) => logger.log(`Applied ${entry.filename}.`),
  });

  const finalLedger = await readPartnerLedger(db);
  const finalReconciliation = reconcilePartnerMigrations({
    manifest,
    orderedRows: finalLedger.orderedRows,
    schemaRows: finalLedger.schemaRows,
  });
  if (!finalReconciliation.isCurrent) {
    throw new PartnerMigrationError("Partner migration postflight found unapplied migrations.", "postflight_failed");
  }
  logger.log(`Partner Scheduling database is current through ${manifest.migrations.at(-1).filename}.`);
  return { ...result, ...finalReconciliation, appliedCount: result.appliedCount };
}

export async function main(argv = process.argv.slice(2), environment = process.env) {
  const options = parsePartnerMigrationArgs(argv);
  const migrations = await loadPartnerMigrations();
  const manifest = buildPartnerMigrationManifest(migrations);

  if (options.mode === "check") {
    assertLocalPartnerMigrationEnvironment(environment);
    console.log(`Validated ${migrations.length} ordered Partner Scheduling migrations.`);
    console.log(`Manifest SHA-256: ${manifest.digest}`);
    return { mode: options.mode, manifest };
  }
  if (options.mode === "manifest") {
    assertLocalPartnerMigrationEnvironment(environment);
    process.stdout.write(serializePartnerMigrationManifest(manifest));
    return { mode: options.mode, manifest };
  }
  if (options.mode === "rehearse") {
    assertLocalPartnerMigrationEnvironment(environment);
    const rehearsal = await import("./check-partner-migrations.mjs");
    return rehearsal.runRehearsal({ environment });
  }

  const db = createPartnerDatabaseClient({
    databaseUrl: environment.DATABASE_URL,
    target: options.target,
    authority: options.authority,
    expectedManifestSha256: options.expectedManifestSha256,
    manifestDigest: manifest.digest,
    environment,
  });
  let lockHeld = false;
  try {
    await requireLegacyBoundary(db);
    await db`SELECT pg_advisory_lock(hashtext('partner_ordered_migrations'))`;
    lockHeld = true;
    await db.begin(async (transactionClient) => transactionClient`
      CREATE TABLE IF NOT EXISTS partner_ordered_migrations (
        filename TEXT PRIMARY KEY,
        checksum_sha256 TEXT NOT NULL,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `);
    return await applyPartnerDatabaseMigrations({ db, migrations, manifest });
  } finally {
    try {
      if (lockHeld) await db`SELECT pg_advisory_unlock(hashtext('partner_ordered_migrations'))`;
    } finally {
      await db.end({ timeout: 5 });
    }
  }
}

if (isMainModule()) {
  main().catch((error) => {
    console.error(formatPartnerMigrationError(error));
    process.exitCode = 1;
  });
}
