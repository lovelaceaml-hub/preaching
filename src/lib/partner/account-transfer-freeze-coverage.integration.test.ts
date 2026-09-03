import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { describe, expect, it } from "vitest";
import { loadPartnerMigrations } from "../../../scripts/partner-migration-manifest.mjs";
import { applyPartnerMigrationsToPGlite } from "../../../scripts/check-partner-migrations.mjs";

// Fictional fixtures only. No real member ids, names, or contact data appear
// in this file.

const projectRoot = process.cwd();

const FREEZE_TRIGGER = "trg_partner_transfer_source_freeze";

// The three tables that carry their own dedicated append-only or immutability
// guards instead of the generic freeze sweep. This is the exact exclusion
// list the 045 sweep itself uses (see the DO block near line 599 of
// migrations/partner/045_account_transfers.sql).
const DEDICATED_TRANSFER_TABLES: ReadonlyArray<[table: string, trigger: string]> = [
  ["partner_account_transfers", "trg_partner_account_transfer_guard"],
  ["partner_account_transfer_items", "trg_partner_account_transfer_item_guard"],
  ["partner_account_transfer_redirects", "trg_partner_account_transfer_redirect_guard"],
];

// No further exclusions are claimed here. The 045 sweep attaches
// trg_partner_transfer_source_freeze to every current relkind 'r' table in
// schema public at apply time, with no carve-out for tables that happen to
// hold no user-identity string today: the guard function itself is a no-op
// on a row that names no frozen profile id, so sweeping a non-identity table
// is harmless, and asserting universal coverage (beyond the strict minimum)
// is the fail-closed choice. A table proven never to carry a profile id
// would still be swept by the migration as written, so excluding it from
// this test would only weaken the check without matching production
// behavior.

type TriggerRow = {
  table_name: string;
  trigger_name: string | null;
  enabled: string | null;
  definition: string | null;
};

function isEnabledFreezeTrigger(row: Pick<TriggerRow, "trigger_name" | "enabled" | "definition">): boolean {
  if (row.trigger_name !== FREEZE_TRIGGER) return false;
  if (!row.enabled || row.enabled === "D") return false;
  const definition = row.definition ?? "";
  return (
    /\bBEFORE\b/i.test(definition) &&
    /\bINSERT\b/i.test(definition) &&
    /\bUPDATE\b/i.test(definition) &&
    /\bDELETE\b/i.test(definition) &&
    !/\bAFTER\b/i.test(definition)
  );
}

async function migratedDatabase(): Promise<PGlite> {
  const db = new PGlite();
  const legacyPath = join(projectRoot, "migrations", "legacy");
  for (const filename of (await readdir(legacyPath)).filter((name) => /^\d{3}_[a-z0-9_]+\.sql$/.test(name)).sort()) {
    await db.exec(await readFile(join(legacyPath, filename), "utf8"));
  }
  await db.exec(`
    DO $$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role; END IF;
    END
    $$;
  `);
  await applyPartnerMigrationsToPGlite(db, await loadPartnerMigrations());
  return db;
}

async function expectRejected(
  db: PGlite,
  sql: string,
  expected: { code?: string; message?: RegExp } = {},
): Promise<void> {
  const result = await db.exec(`BEGIN;\n${sql}\nCOMMIT;`).then(
    () => undefined,
    (error: unknown) => error,
  );
  expect(result).toBeDefined();
  const error = result as { code?: string; message?: string };
  if (expected.code) expect(error.code).toBe(expected.code);
  if (expected.message) expect(error.message ?? String(result)).toMatch(expected.message);
  await db.exec("ROLLBACK;");
}

describe("account transfer freeze coverage", () => {
  it("attaches an enabled insert, update, and delete freeze trigger to every covered public table", async () => {
    const db = await migratedDatabase();
    try {
      const excludedTables = DEDICATED_TRANSFER_TABLES.map(([table]) => table);
      const result = await db.query<TriggerRow>(
        `
          SELECT relation.relname AS table_name,
                 trigger.tgname AS trigger_name,
                 trigger.tgenabled AS enabled,
                 pg_get_triggerdef(trigger.oid) AS definition
            FROM pg_class relation
            JOIN pg_namespace namespace ON namespace.oid = relation.relnamespace
            LEFT JOIN pg_trigger trigger
              ON trigger.tgrelid = relation.oid
             AND trigger.tgname = $1
             AND NOT trigger.tgisinternal
           WHERE namespace.nspname = 'public'
             AND relation.relkind = 'r'
             AND relation.relname <> ALL($2)
           ORDER BY relation.relname
        `,
        [FREEZE_TRIGGER, excludedTables],
      );

      // Sanity check: this must be exercising the real, large schema, not an
      // empty or partially migrated database.
      expect(result.rows.length).toBeGreaterThan(100);

      const uncovered = result.rows.filter((row) => !isEnabledFreezeTrigger(row)).map((row) => row.table_name);
      expect(
        uncovered,
        `Every public table except ${excludedTables.join(", ")} must carry an enabled ` +
          `${FREEZE_TRIGGER} trigger for INSERT, UPDATE, and DELETE from the 045 sweep. ` +
          `Missing, disabled, or incomplete on: ${uncovered.join(", ")}. Remedy: a migration that ` +
          "creates a public table must attach this trigger directly, or re-run the 045 sweep.",
      ).toEqual([]);
    } finally {
      await db.close();
    }
  });

  it("gives the three transfer tables their own dedicated guard instead of the generic freeze sweep", async () => {
    const db = await migratedDatabase();
    try {
      for (const [table, triggerName] of DEDICATED_TRANSFER_TABLES) {
        const dedicated = await db.query<{ enabled: string; definition: string }>(
          `
            SELECT trigger.tgenabled AS enabled, pg_get_triggerdef(trigger.oid) AS definition
              FROM pg_trigger trigger
              JOIN pg_class relation ON relation.oid = trigger.tgrelid
              JOIN pg_namespace namespace ON namespace.oid = relation.relnamespace
             WHERE namespace.nspname = 'public'
               AND relation.relname = $1
               AND trigger.tgname = $2
               AND NOT trigger.tgisinternal
          `,
          [table, triggerName],
        );
        expect(dedicated.rows.length, `${table} must carry its dedicated ${triggerName} trigger`).toBe(1);
        const [row] = dedicated.rows;
        expect(row.enabled, `${table}.${triggerName} must be enabled`).not.toBe("D");
        expect(row.definition).toMatch(/\bBEFORE\b/i);
        expect(row.definition).toMatch(/\bINSERT\b/i);
        expect(row.definition).toMatch(/\bUPDATE\b/i);
        expect(row.definition).toMatch(/\bDELETE\b/i);

        const generic = await db.query(
          `
            SELECT 1
              FROM pg_trigger trigger
              JOIN pg_class relation ON relation.oid = trigger.tgrelid
              JOIN pg_namespace namespace ON namespace.oid = relation.relnamespace
             WHERE namespace.nspname = 'public'
               AND relation.relname = $1
               AND trigger.tgname = $2
          `,
          [table, FREEZE_TRIGGER],
        );
        expect(
          generic.rows.length,
          `${table} must not also carry the generic ${FREEZE_TRIGGER} sweep trigger; it has its own dedicated guard`,
        ).toBe(0);
      }
    } finally {
      await db.close();
    }
  });

  it("does not protect a table created after the 045 sweep, and the remedy is named in the failure message", async () => {
    const db = await migratedDatabase();
    try {
      // Throwaway table proving the 045 DO block only ran once, at apply
      // time, against the tables that existed then.
      await db.exec(`CREATE TABLE public.zz_future_probe (user_id TEXT NOT NULL);`);
      const result = await db.query(
        `
          SELECT 1
            FROM pg_trigger trigger
            JOIN pg_class relation ON relation.oid = trigger.tgrelid
            JOIN pg_namespace namespace ON namespace.oid = relation.relnamespace
           WHERE namespace.nspname = 'public'
             AND relation.relname = 'zz_future_probe'
             AND trigger.tgname = $1
        `,
        [FREEZE_TRIGGER],
      );
      expect(
        result.rows.length,
        "public.zz_future_probe was created after the 045 sweep and is NOT auto-protected. " +
          `Remedy: a future migration that creates a table in schema public must explicitly attach ` +
          `${FREEZE_TRIGGER} (BEFORE INSERT OR UPDATE OR DELETE, EXECUTE FUNCTION ` +
          "partner_internal.account_transfer_source_write_guard()), or re-run the 045 sweep's DO block " +
          "against the full current public schema.",
      ).toBe(0);
    } finally {
      await db.close();
    }
  });

  it("rejects a direct write naming a frozen transfer source outside an apply or reverse context", async () => {
    const db = await migratedDatabase();
    try {
      await db.exec(`
        INSERT INTO partner_profiles(id, display_name, created_at, updated_at, transfer_in_progress)
        VALUES ('freeze_cov_frozen_source', 'Freeze Coverage Frozen Source', CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT, TRUE);
      `);
      await expectRejected(
        db,
        `
          INSERT INTO partner_identities(recipient_hash, user_id, created_at)
          VALUES ('freeze_cov_frozen_hash', 'freeze_cov_frozen_source', CURRENT_TIMESTAMP::TEXT);
        `,
        { code: "P0001", message: /frozen/i },
      );
      const stored = await db.query(`SELECT 1 FROM partner_identities WHERE recipient_hash = 'freeze_cov_frozen_hash'`);
      expect(stored.rows).toEqual([]);
    } finally {
      await db.close();
    }
  });

  it("allows a direct write naming a non-frozen profile", async () => {
    const db = await migratedDatabase();
    try {
      await db.exec(`
        INSERT INTO partner_profiles(id, display_name, created_at, updated_at, transfer_in_progress)
        VALUES ('freeze_cov_open_source', 'Freeze Coverage Open Source', CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT, FALSE);
      `);
      await db.exec(`
        INSERT INTO partner_identities(recipient_hash, user_id, created_at)
        VALUES ('freeze_cov_open_hash', 'freeze_cov_open_source', CURRENT_TIMESTAMP::TEXT);
      `);
      const stored = await db.query(`SELECT user_id FROM partner_identities WHERE recipient_hash = 'freeze_cov_open_hash'`);
      expect(stored.rows).toEqual([{ user_id: "freeze_cov_open_source" }]);
    } finally {
      await db.close();
    }
  });
});
