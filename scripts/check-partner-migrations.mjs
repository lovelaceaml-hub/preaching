import { readdir, readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import {
  applyPartnerMigrations,
  assertLocalPartnerMigrationEnvironment,
  buildPartnerMigrationManifest,
  formatPartnerMigrationError,
  loadPartnerMigrations,
  reconcilePartnerMigrations,
} from "./partner-migration-manifest.mjs";

const SCRIPT_PATH = fileURLToPath(import.meta.url);
const projectRoot = join(dirname(SCRIPT_PATH), "..");
const legacyMigrationDirectory = join(projectRoot, "migrations", "legacy");

function isMainModule() {
  return process.argv[1] && resolve(process.argv[1]) === SCRIPT_PATH;
}

async function loadLegacyMigrations() {
  let filenames;
  try {
    filenames = (await readdir(legacyMigrationDirectory))
      .filter((filename) => /^\d{3}_[a-z0-9_]+\.sql$/.test(filename))
      .sort();
  } catch {
    throw new Error("Legacy migration directory could not be read.");
  }
  return Promise.all(
    filenames.map(async (filename) => ({
      filename: `legacy/${filename}`,
      sql: await readFile(join(legacyMigrationDirectory, filename), "utf8"),
    })),
  );
}

export async function databaseWithLegacyData({ pgliteFactory = () => new PGlite() } = {}) {
  const db = pgliteFactory();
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

async function applyLegacyMigrations(db, selectedMigrations) {
  for (const migration of selectedMigrations) {
    try {
      await db.exec(migration.sql);
    } catch {
      throw new Error(`${migration.filename} failed during rehearsal.`);
    }
  }
}

async function ensurePartnerLedger(db) {
  await db.exec(`
    CREATE TABLE IF NOT EXISTS partner_ordered_migrations (
      filename TEXT PRIMARY KEY,
      checksum_sha256 TEXT NOT NULL,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);
}

async function readPartnerRehearsalLedger(db) {
  const orderedRows = (await db.query(`
    SELECT filename, checksum_sha256
      FROM partner_ordered_migrations
     ORDER BY filename
  `)).rows;
  let schemaRows = [];
  try {
    schemaRows = (await db.query(`
      SELECT version
        FROM partner_schema_migrations
       ORDER BY version
    `)).rows;
  } catch (error) {
    if (!/does not exist/i.test(error instanceof Error ? error.message : "")) throw error;
  }
  return { orderedRows, schemaRows };
}

export async function applyPartnerMigrationsToPGlite(
  db,
  migrations,
  manifest = buildPartnerMigrationManifest(migrations),
  { stopAfterOrdinal = null } = {},
) {
  await ensurePartnerLedger(db);
  const ledger = await readPartnerRehearsalLedger(db);
  const result = await applyPartnerMigrations({
    migrations,
    manifest,
    orderedRows: ledger.orderedRows,
    schemaRows: ledger.schemaRows,
    beginTransaction: async (callback) => {
      await db.exec("BEGIN;");
      try {
        await callback(db);
        await db.exec("COMMIT;");
      } catch (error) {
        try {
          await db.exec("ROLLBACK;");
        } catch {
          // Keep the migration error as the useful failure.
        }
        throw error;
      }
    },
    executeMigration: (transactionClient, migration) => transactionClient.exec(migration.transactionBody),
    recordLedger: (transactionClient, migration) => transactionClient.query(
      `INSERT INTO partner_ordered_migrations (filename, checksum_sha256) VALUES ($1, $2)`,
      [migration.filename, migration.checksum],
    ),
    stopAfterOrdinal,
  });
  return result;
}

const companionTables = [
  "partner_ministry_contacts",
  "partner_ministry_contact_collaborators",
  "partner_assignment_reports",
  "partner_assignment_report_members",
  "partner_ministry_events",
  "partner_ministry_event_subjects",
  "partner_assignment_report_contacts",
  "partner_preaching_count_events",
  "partner_notifications",
  "partner_availability_preferences",
  "partner_member_preaching_profiles",
  "partner_calendar_feeds",
  "partner_group_join_links",
  "partner_group_join_applications",
];

async function verifyCleanDatabase(clean) {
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
  const companionSecurity = await clean.query(`
    SELECT class.relname, class.relrowsecurity AS rls_enabled
      FROM pg_class class
      JOIN pg_namespace namespace ON namespace.oid = class.relnamespace
     WHERE namespace.nspname = 'public'
       AND class.relname = ANY($1)
  `, [companionTables]);
  if (
    companionSecurity.rows.length !== companionTables.length ||
    companionSecurity.rows.some((row) => row.rls_enabled !== true)
  ) {
    throw new Error("Preaching Companion tables are not protected by row-level security.");
  }
  const companionPublicGrants = await clean.query(`
    SELECT COUNT(*)::INTEGER AS count
      FROM information_schema.role_table_grants
     WHERE table_schema = 'public'
       AND grantee = 'PUBLIC'
       AND table_name = ANY($1)
  `, [companionTables]);
  if (Number(companionPublicGrants.rows[0]?.count) !== 0) {
    throw new Error("Preaching Companion tables still grant direct PUBLIC access.");
  }
  const companionAppendOnlyTriggers = await clean.query(`
    SELECT COUNT(*)::INTEGER AS count
      FROM pg_trigger trigger
      JOIN pg_class class ON class.oid = trigger.tgrelid
     WHERE NOT trigger.tgisinternal
       AND trigger.tgname IN (
         'partner_ministry_events_append_only',
         'partner_ministry_event_subjects_append_only',
         'partner_preaching_counts_append_only'
       )
  `);
  if (Number(companionAppendOnlyTriggers.rows[0]?.count) !== 3) {
    throw new Error("Preaching Companion append-only triggers are missing.");
  }
  const companionTriggerFunction = await clean.query(`
    SELECT settings
      FROM (
        SELECT unnest(COALESCE(proconfig, ARRAY[]::TEXT[])) AS settings
          FROM pg_proc
         WHERE oid = 'public.partner_reject_ministry_event_mutation()'::regprocedure
      ) AS function_settings
     WHERE settings = 'search_path=public, pg_temp'
  `);
  if (companionTriggerFunction.rows.length !== 1) {
    throw new Error("Preaching Companion append-only trigger function has an unsafe search path.");
  }
  const countTriggerFunction = await clean.query(`
    SELECT settings
      FROM (
        SELECT unnest(COALESCE(proconfig, ARRAY[]::TEXT[])) AS settings
          FROM pg_proc
         WHERE oid = 'public.partner_reject_preaching_count_mutation()'::regprocedure
      ) AS function_settings
     WHERE settings = 'search_path=public, pg_temp'
  `);
  if (countTriggerFunction.rows.length !== 1) {
    throw new Error("Preaching count trigger function has an unsafe search path.");
  }
}

async function verifyUpgradeDatabase(upgrade) {
  const bridgedSongPlan = await upgrade.query(`
    SELECT setlist.service_id, setlist.version, item.song_key, catalog.title
      FROM worship_song_setlists setlist
      JOIN worship_song_setlist_items item ON item.setlist_id = setlist.id
      JOIN worship_song_catalog catalog ON catalog.song_key = item.song_key
     WHERE setlist.id LIKE '2030-08-10_legacy-%'
  `);
  if (
    bridgedSongPlan.rows.length !== 1 ||
    bridgedSongPlan.rows[0]?.song_key !== "legacy-bridge-song" ||
    bridgedSongPlan.rows[0]?.title !== "Legacy Bridge Song" ||
    Number(bridgedSongPlan.rows[0]?.version) !== 1
  ) {
    throw new Error("Unified Songs migration did not preserve the former saved plan.");
  }
  const existingUnifiedPlan = await upgrade.query(`
    SELECT item.song_key
      FROM worship_song_setlist_items item
     WHERE item.setlist_id = '2030-08-10_morning'
     ORDER BY item.position
  `);
  if (
    existingUnifiedPlan.rows.length !== 1 ||
    existingUnifiedPlan.rows[0]?.song_key !== "existing-unified-song"
  ) {
    throw new Error("Unified Songs migration hybridized an existing setlist.");
  }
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
}

export async function runRehearsal({
  environment = process.env,
  pgliteFactory = () => new PGlite(),
  logger = console,
} = {}) {
  assertLocalPartnerMigrationEnvironment(environment);
  const migrations = await loadPartnerMigrations();
  const manifest = buildPartnerMigrationManifest(migrations);
  const legacyMigrations = await loadLegacyMigrations();

  const clean = pgliteFactory();
  try {
    await applyLegacyMigrations(clean, legacyMigrations);
    await applyPartnerMigrationsToPGlite(clean, migrations, manifest);
    await verifyCleanDatabase(clean);
  } finally {
    await clean.close();
  }

  const upgrade = await databaseWithLegacyData({ pgliteFactory });
  try {
    const firstBranchMigration = migrations.findIndex(
      (migration) => migration.filename === "022_worship_duty.sql",
    );
    if (firstBranchMigration < 1) {
      throw new Error("The documented migration boundary through migration 021 is unavailable.");
    }
    await applyPartnerMigrationsToPGlite(upgrade, migrations, manifest, {
      stopAfterOrdinal: firstBranchMigration - 1,
    });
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
    const unifiedSongsMigration = migrations.findIndex(
      (migration) => migration.filename === "037_worship_song_plan_concurrency.sql",
    );
    if (unifiedSongsMigration < firstBranchMigration) {
      throw new Error("The unified Songs migration is unavailable.");
    }
    await applyPartnerMigrationsToPGlite(upgrade, migrations, manifest, {
      stopAfterOrdinal: unifiedSongsMigration - 1,
    });
    await upgrade.exec(`
      INSERT INTO worship_departments(id, name, slug, created_by_user_id)
      VALUES ('wdep_bridge', 'Worship bridge', 'worship-bridge', 'usr_existing');
      INSERT INTO worship_roster_entries
        (id, department_id, user_id, display_name, created_by_user_id)
      VALUES ('wros_bridge', 'wdep_bridge', 'usr_existing', 'Existing Administrator', 'usr_existing');
      INSERT INTO worship_duty_roles
        (id, department_id, name, stable_key, sheet_column_key, sheet_header,
         is_presider, created_by_user_id)
      VALUES ('wrol_bridge', 'wdep_bridge', 'Presider', 'bridge_presider',
              'wrol_bridge', 'Presider', TRUE, 'usr_existing');
      INSERT INTO worship_services
        (id, service_date, service_slot, name, local_start_time, state, source,
         created_by_user_id)
      VALUES ('wsvc_bridge', DATE '2030-08-10', 'saturday_morning', 'Bridge service',
              TIME '10:00', 'draft', 'generated', 'usr_existing');
      INSERT INTO worship_assignments
        (id, service_id, duty_role_id, roster_entry_id, state, source,
         created_by_user_id, updated_by_user_id)
      VALUES ('wasg_bridge', 'wsvc_bridge', 'wrol_bridge', 'wros_bridge', 'draft',
              'manual', 'usr_existing', 'usr_existing');
      INSERT INTO worship_song_plans
        (id, service_id, presider_assignment_id, state, suggestion_mode,
         created_by_user_id)
      VALUES ('wsng_bridge', 'wsvc_bridge', 'wasg_bridge', 'draft', 'manual',
              'usr_existing');
      INSERT INTO worship_song_plan_items
        (id, song_plan_id, position, song_key, song_title, selection_source)
      VALUES ('wsni_bridge', 'wsng_bridge', 1, 'legacy-bridge-song',
              'Legacy Bridge Song', 'manual');
      INSERT INTO worship_song_catalog
        (song_key, song_number, category, title, duration_sec)
      VALUES ('existing-unified-song', 'EXIST-1', 'Test', 'Existing Unified Song', 120);
      INSERT INTO worship_song_setlists
        (id, service_date, service_label, worship_type, notes, status, source,
         service_id, created_at, updated_at)
      VALUES ('2030-08-10_morning', DATE '2030-08-10', 'Morning', 'Bridge service',
              '', 'planned', 'schedule', 'wsvc_bridge', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);
      INSERT INTO worship_song_setlist_items(setlist_id, position, song_key)
      VALUES ('2030-08-10_morning', 1, 'existing-unified-song');
    `);
    await applyPartnerMigrationsToPGlite(upgrade, migrations, manifest);
    await verifyUpgradeDatabase(upgrade);
    const ledger = await readPartnerRehearsalLedger(upgrade);
    const finalReconciliation = reconcilePartnerMigrations({
      manifest,
      orderedRows: ledger.orderedRows,
      schemaRows: ledger.schemaRows,
    });
    if (!finalReconciliation.isCurrent) throw new Error("Rehearsal ledger is not current after upgrade.");
  } finally {
    await upgrade.close();
  }

  logger.log(
    `Rehearsed ${legacyMigrations.length} legacy and ${migrations.length} Partner Scheduling migrations from an empty database, plus the documented migration boundary through 021.`,
  );
  return { manifest, legacyMigrationCount: legacyMigrations.length };
}

if (isMainModule()) {
  runRehearsal().catch((error) => {
    console.error(formatPartnerMigrationError(error));
    process.exitCode = 1;
  });
}
