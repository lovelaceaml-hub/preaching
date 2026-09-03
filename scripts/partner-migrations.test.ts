import { createHash } from "node:crypto";
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  applyPartnerMigrations,
  assertLocalPartnerMigrationEnvironment,
  buildPartnerMigrationManifest,
  canonicalPartnerMigrationManifest,
  classifyPartnerDatabaseUrl,
  formatPartnerMigrationError,
  loadPartnerMigrations,
  PartnerMigrationError,
  reconcilePartnerMigrations,
  serializePartnerMigrationManifest,
} from "./partner-migration-manifest.mjs";
import { createPartnerDatabaseClient } from "./migrate-partner.mjs";
import { runRehearsal } from "./check-partner-migrations.mjs";

type ManifestEntry = {
  ordinal: number;
  filename: string;
  checksum: string;
  declaredSchemaVersion: number | null;
};
type Manifest = { formatVersion: number; migrations: ManifestEntry[]; digest: string };
type ApplyOptions = {
  migrations: ReturnType<typeof definitions>;
  manifest: Manifest;
  orderedRows: Array<{ filename: string; checksum_sha256: string }>;
  schemaRows: Array<{ version: number | null }>;
  beginTransaction: (callback: (client: unknown) => Promise<void>) => Promise<void>;
  executeMigration: (client: unknown, migration: ReturnType<typeof definition>) => Promise<void>;
  recordLedger: (client: unknown, migration: ReturnType<typeof definition>) => Promise<void>;
};
const applyPartnerMigrationsForTest = applyPartnerMigrations as unknown as (
  options: ApplyOptions,
) => Promise<{ applied: ManifestEntry[]; pending: ManifestEntry[]; isCurrent: boolean; wrote: boolean; appliedCount: number }>;
const createPartnerDatabaseClientForTest = createPartnerDatabaseClient as unknown as (options: {
  databaseUrl: string;
  target: string;
  authority?: string | null;
  expectedManifestSha256?: string | null;
  manifestDigest: string;
  environment: Record<string, string | undefined>;
  connectionFactory: (...arguments_: unknown[]) => unknown;
}) => unknown;
const assertLocalEnvironmentForTest = assertLocalPartnerMigrationEnvironment as unknown as (
  environment: Record<string, string | undefined>,
) => void;
const runRehearsalForTest = runRehearsal as unknown as (options: {
  environment: Record<string, string | undefined>;
  pgliteFactory: () => unknown;
}) => Promise<unknown>;

const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

function migrationSql(ordinal: number, schemaVersion: number | null = ordinal === 0 ? null : 1000 + ordinal): string {
  const declaration = schemaVersion === null
    ? ""
    : `INSERT INTO partner_schema_migrations(version, applied_at) VALUES (${schemaVersion}, CURRENT_TIMESTAMP);`;
  return `BEGIN;\n${declaration}\nCOMMIT;\n`;
}

function filename(ordinal: number, slug = "step"): string {
  return `${String(ordinal).padStart(3, "0")}_${slug}.sql`;
}

function definition(ordinal: number) {
  const sqlText = migrationSql(ordinal);
  return {
    ordinal,
    filename: filename(ordinal),
    bytes: Buffer.from(sqlText),
    sqlText,
    transactionBody: sqlText.slice(sqlText.indexOf(";") + 1, sqlText.lastIndexOf("COMMIT;")).trim(),
    checksum: createHash("sha256").update(Buffer.from(sqlText)).digest("hex"),
    declaredSchemaVersion: ordinal === 0 ? null : 1000 + ordinal,
  };
}

function definitions(count = 3) {
  return Array.from({ length: count }, (_, ordinal) => definition(ordinal));
}

function ledgerRows(manifest: Manifest, count: number) {
  return manifest.migrations.slice(0, count).map((entry: ManifestEntry) => ({
    filename: entry.filename,
    checksum_sha256: entry.checksum,
  }));
}

function schemaRows(manifest: Manifest, count: number) {
  return manifest.migrations
    .slice(0, count)
    .filter((entry: ManifestEntry) => entry.declaredSchemaVersion !== null)
    .map((entry: ManifestEntry) => ({ version: entry.declaredSchemaVersion as number }));
}

async function temporaryDirectory() {
  const directory = await mkdtemp(join(tmpdir(), "partner-migrations-"));
  temporaryDirectories.push(directory);
  return directory;
}

describe("Partner migration loader and manifest", () => {
  it("loads the current contiguous 000 through 048 set with historical exceptions", async () => {
    const migrations = await loadPartnerMigrations();
    const manifest = buildPartnerMigrationManifest(migrations);

    expect(migrations).toHaveLength(49);
    expect(migrations.map((migration) => migration.ordinal)).toEqual(
      Array.from({ length: 49 }, (_, ordinal) => ordinal),
    );
    expect(migrations[0]?.declaredSchemaVersion).toBeNull();
    expect(migrations[36]?.declaredSchemaVersion).toBeNull();
    expect(migrations.slice(1, 36).every((migration) => migration.declaredSchemaVersion === 1000 + migration.ordinal)).toBe(true);
    expect(migrations.slice(37).every((migration) => migration.declaredSchemaVersion === 1000 + migration.ordinal)).toBe(true);
    expect(migrations.at(-1)?.filename).toBe("048_worship_firebase_sync.sql");
    expect(manifest.digest).toBe("1bfbb6c01b26109b8d675f0ef29a662385650156fb096aa2cf711b105368344a");
    expect(migrations[0]?.checksum).toBe("a6e6f4e55314cc09fc639e7ff6419a90c2413872ad572443fcea9480a28efca1");
    expect(migrations.at(-1)?.checksum).toBe("f8b7d366879c2c559c473bca173d6cf6027636982889a6f03ae44d9dc26934d0");
  });

  it("keeps the Firebase sync boundary server-only, append-only, and freeze-covered", async () => {
    const migration = await readFile(
      join(process.cwd(), "migrations", "partner", "048_worship_firebase_sync.sql"),
      "utf8",
    );
    // The staging TTL and its inclusive expiry boundary are database
    // invariants, not application conventions.
    expect(migration).toContain("CHECK (expires_at_ms = staged_at_ms + 1500000)");
    // The stage keeps the exact canonical bytes the part hash covers.
    expect(migration).toContain("services_canonical_json TEXT NOT NULL");
    expect(migration).not.toContain("services JSONB");
    // The ledger is evidence and cannot be edited or removed.
    expect(migration).toContain("Worship Firebase sync runs are append-only");
    expect(migration).toContain("BEFORE UPDATE OR DELETE ON worship_firebase_sync_runs");
    // One accepted anchor per wire identity is what makes an exact repeat safe.
    expect(migration).toContain("uniq_worship_firebase_sync_run_identity");
    // Same-department mapping is unrepresentable otherwise.
    expect(migration).toContain("FOREIGN KEY (roster_entry_id, department_id)");
    expect(migration).toContain("REFERENCES worship_roster_entries(id, department_id)");
    // Migration 045's sweep already ran, so every new table attaches the freeze
    // trigger itself.
    expect(
      migration.match(/CREATE TRIGGER trg_partner_transfer_source_freeze/g) ?? [],
    ).toHaveLength(7);
    expect(migration).toContain("ENABLE ROW LEVEL SECURITY");
    expect(migration).toContain("REVOKE ALL ON TABLE worship_firebase_sync_runs,");
  });

  it("keeps support-session authority inside the private database-owned boundary", async () => {
    const migration = await readFile(join(process.cwd(), "migrations", "partner", "047_admin_support_sessions.sql"), "utf8");
    expect(migration).toContain("CREATE SCHEMA IF NOT EXISTS partner_internal");
    expect(migration).toContain("CREATE OR REPLACE FUNCTION partner_internal.assert_support_subject_eligible(");
    expect(migration).toContain("Support mode never targets an Administrator account");
    expect(migration).toContain("SECURITY DEFINER\nSET search_path = ''");
    expect(migration).toContain("CHECK (expires_at = started_at + INTERVAL '15 minutes')");
    expect(migration).toContain("uniq_partner_support_session_active");
    expect(migration).toContain("REVOKE ALL ON TABLE partner_support_sessions,");
    // Every browser-facing Supabase role loses everything on all four tables
    // and both public guard functions, matching the 044 and 045 convention.
    for (const role of ["PUBLIC", "anon", "authenticated", "service_role"]) {
      const branch = role === "PUBLIC"
        ? migration.slice(migration.indexOf("REVOKE ALL ON TABLE partner_support_sessions,"))
        : migration.slice(migration.indexOf(`rolname = '${role}'`));
      const scope = branch.slice(0, branch.indexOf("END IF;") + 1 || undefined);
      expect(scope, role).toContain("REVOKE ALL ON TABLE partner_support_sessions,");
      expect(scope, role).toContain("partner_support_session_events FROM");
      expect(scope, role).toContain("partner_support_session_append_only_guard() FROM");
      expect(scope, role).toContain("partner_support_session_guard() FROM");
    }
    // Nothing is re-granted to service_role, unlike 044 and 045, because
    // support mode exposes no SECURITY DEFINER entry point the app calls.
    expect(migration).not.toMatch(/GRANT [\s\S]*TO service_role/);
    // The 045 sweep ran once, so every table added afterwards attaches the
    // account-transfer freeze guard for itself.
    expect(
      migration.match(/CREATE TRIGGER trg_partner_transfer_source_freeze/g) ?? [],
    ).toHaveLength(4);
    // Only the hash of the support token is stored, and no credential or
    // contact column of any kind appears in this schema.
    expect(migration).toContain("token_hash BYTEA NOT NULL UNIQUE");
    expect(migration).not.toMatch(
      /\b(?:token_value|token_plaintext|password_hash|password_salt|recovery_secret|email_ciphertext|phone_ciphertext|email_lookup_hash|phone_lookup_hash)\b/,
    );
  });

  it("keeps lifecycle authority inside the private database-owned boundary", async () => {
    const migration = await readFile(join(process.cwd(), "migrations", "partner", "044_admin_account_lifecycle.sql"), "utf8");
    expect(migration).not.toMatch(/partner\.(?:lifecycle_edge|auth_generation_handled)/);
    expect(migration).toContain("CREATE SCHEMA IF NOT EXISTS partner_internal");
    expect(migration).toContain("CREATE OR REPLACE FUNCTION partner_internal.transition_profile(");
    expect(migration).toContain("partner_internal.lifecycle_event_effects");
    expect(migration).toContain("Lifecycle events require a database-owned transition");
    expect(migration).toContain("FOR UPDATE OF enrollment, invitation");
    expect(migration).toContain("p_event_type TEXT");
    expect(migration).toContain("p_actor_user_id TEXT");
    expect(migration).toContain("CREATE OR REPLACE FUNCTION partner_internal.register_profile_update_effect(");
    expect(migration).toContain("pg_catalog.pg_advisory_xact_lock(728014520191)");
    expect(migration).toContain("GRANT EXECUTE ON FUNCTION partner_internal.transition_profile(");
    expect(migration).toContain("GRANT EXECUTE ON FUNCTION partner_internal.advance_authority(TEXT)");
    expect(migration).toContain("REVOKE ALL ON FUNCTION partner_internal.register_profile_update_effect(");
    expect(migration).toContain("REVOKE ALL ON TABLE partner_internal.transaction_user_effects,");
    expect(migration).toContain("SECURITY DEFINER\nSET search_path = ''");
  });

  it("rejects invalid filenames, unknown entries, gaps, and duplicate ordinals", async () => {
    const directory = await temporaryDirectory();
    await writeFile(join(directory, filename(0)), migrationSql(0));
    await writeFile(join(directory, "001_Upper.sql"), migrationSql(1));
    await expect(loadPartnerMigrations({ directory })).rejects.toThrow(/filename/);

    const gapDirectory = await temporaryDirectory();
    await writeFile(join(gapDirectory, filename(0)), migrationSql(0));
    await writeFile(join(gapDirectory, filename(2)), migrationSql(2));
    await expect(loadPartnerMigrations({ directory: gapDirectory })).rejects.toThrow(/contiguous/);

    const duplicateDirectory = await temporaryDirectory();
    await writeFile(join(duplicateDirectory, filename(0)), migrationSql(0));
    await writeFile(join(duplicateDirectory, filename(1, "first")), migrationSql(1));
    await writeFile(join(duplicateDirectory, filename(1, "second")), migrationSql(1));
    await expect(loadPartnerMigrations({ directory: duplicateDirectory })).rejects.toThrow(/duplicate ordinal/);
  });

  it("requires regular non-symlink files", async () => {
    const directory = await temporaryDirectory();
    const target = join(tmpdir(), `partner-migration-target-${Date.now()}.sql`);
    await writeFile(target, migrationSql(0));
    try {
      await symlink(target, join(directory, filename(0)));
      await expect(loadPartnerMigrations({ directory })).rejects.toThrow(/regular non-symlink/);
    } finally {
      await rm(target, { force: true });
    }

    const nestedDirectory = await temporaryDirectory();
    await mkdir(join(nestedDirectory, filename(0)));
    await expect(loadPartnerMigrations({ directory: nestedDirectory })).rejects.toThrow(/regular non-symlink/);
  });

  it("rejects NUL bytes and invalid UTF-8 while hashing exact file bytes", async () => {
    const nulDirectory = await temporaryDirectory();
    await writeFile(join(nulDirectory, filename(0)), Buffer.from("BEGIN;\0COMMIT;", "utf8"));
    await expect(loadPartnerMigrations({ directory: nulDirectory })).rejects.toThrow(/NUL/);

    const encodingDirectory = await temporaryDirectory();
    await writeFile(join(encodingDirectory, filename(0)), Buffer.from([0x42, 0x45, 0xc3, 0x28]));
    await expect(loadPartnerMigrations({ directory: encodingDirectory })).rejects.toThrow(/UTF-8/);

    const exactDirectory = await temporaryDirectory();
    const bytes = Buffer.from("BEGIN;\nCOMMIT;\n", "utf8");
    await writeFile(join(exactDirectory, filename(0)), bytes);
    const [migration] = await loadPartnerMigrations({ directory: exactDirectory });
    expect(migration?.checksum).toBe(createHash("sha256").update(bytes).digest("hex"));
  });

  it("requires exactly one outer transaction and the expected schema declaration", async () => {
    const noTransaction = await temporaryDirectory();
    await writeFile(join(noTransaction, filename(0)), "SELECT 1;\n");
    await expect(loadPartnerMigrations({ directory: noTransaction })).rejects.toThrow(/outer BEGIN\/COMMIT/);

    const nestedTransaction = await temporaryDirectory();
    await writeFile(join(nestedTransaction, filename(0)), "BEGIN;\nBEGIN;\nCOMMIT;\nCOMMIT;\n");
    await expect(loadPartnerMigrations({ directory: nestedTransaction })).rejects.toThrow(/exactly one outer/);

    const wrongVersion = await temporaryDirectory();
    await writeFile(join(wrongVersion, filename(1)), migrationSql(1, 1999));
    await expect(loadPartnerMigrations({ directory: wrongVersion })).rejects.toThrow(/schema version 1001/);

    const missingVersion = await temporaryDirectory();
    await writeFile(join(missingVersion, filename(1)), migrationSql(1, null));
    await expect(loadPartnerMigrations({ directory: missingVersion })).rejects.toThrow(/schema version 1001/);

    const historicalVersion = await temporaryDirectory();
    await writeFile(join(historicalVersion, filename(36)), migrationSql(36, 1036));
    await expect(loadPartnerMigrations({ directory: historicalVersion })).rejects.toThrow(/historical no-version/);
  });

  it("permits only the canonical schema ledger declaration and write", async () => {
    const canonicalDirectory = await temporaryDirectory();
    await writeFile(
      join(canonicalDirectory, filename(0)),
      "BEGIN;\nCREATE TABLE IF NOT EXISTS partner_schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL);\nCOMMIT;\n",
    );
    await writeFile(join(canonicalDirectory, filename(1)), migrationSql(1));
    const [canonical] = await loadPartnerMigrations({ directory: canonicalDirectory });
    expect(canonical?.declaredSchemaVersion).toBeNull();

    const malformedDirectory = await temporaryDirectory();
    await writeFile(join(malformedDirectory, filename(0)), migrationSql(0));
    await writeFile(
      join(malformedDirectory, filename(1)),
      `BEGIN;\nINSERT INTO partner_schema_migrations(version, applied_at) VALUES (1001, CURRENT_TIMESTAMP);\nINSERT INTO partner_schema_migrations(applied_at, version) VALUES (CURRENT_TIMESTAMP, 9999);\nCOMMIT;\n`,
    );
    await expect(loadPartnerMigrations({ directory: malformedDirectory })).rejects.toThrow(/noncanonical/);
  });

  it.each([
    ["insert without canonical columns", "INSERT INTO partner_schema_migrations VALUES (9999, CURRENT_TIMESTAMP);"],
    ["update", "UPDATE partner_schema_migrations SET version = 9999;"],
    ["delete", "DELETE FROM partner_schema_migrations;"],
    ["merge", "MERGE INTO partner_schema_migrations AS target USING (SELECT 9999 AS version) AS source ON target.version = source.version WHEN NOT MATCHED THEN INSERT (version, applied_at) VALUES (source.version, CURRENT_TIMESTAMP);"],
    ["truncate", "TRUNCATE TABLE partner_schema_migrations;"],
    ["copy", "COPY partner_schema_migrations FROM STDIN;"],
    ["quoted identifier", "INSERT INTO \"partner_schema_migrations\" (version, applied_at) VALUES (9999, CURRENT_TIMESTAMP);"],
    ["statically visible function reference", "CREATE FUNCTION partner_bad() RETURNS partner_schema_migrations LANGUAGE SQL AS $$ SELECT 1 $$;"],
    ["statically visible dynamic SQL", "EXECUTE 'INSERT INTO partner_schema_migrations(version, applied_at) VALUES (9999, CURRENT_TIMESTAMP);';"],
    ["direct select reference", "SELECT version FROM partner_schema_migrations;"],
  ])("rejects %s against the schema ledger", async (_label, statement) => {
    const directory = await temporaryDirectory();
    await writeFile(join(directory, filename(0)), migrationSql(0));
    await writeFile(
      join(directory, filename(1)),
      `BEGIN;\nINSERT INTO partner_schema_migrations(version, applied_at) VALUES (1001, CURRENT_TIMESTAMP);\n${statement}\nCOMMIT;\n`,
    );
    await expect(loadPartnerMigrations({ directory })).rejects.toThrow(/noncanonical/);
  });

  it("rejects a constructed schema ledger reference in a valid versioned migration", async () => {
    const constructions = [
      "DO $$ BEGIN EXECUTE 'INSERT INTO ' || 'partner_schema' || '_migrations'; END $$;",
      "DO $$ BEGIN EXECUTE 'INSERT INTO ' || 'partner_schema' /* split */ || /* split */ '_migrations'; END $$;",
      "DO $$ BEGIN EXECUTE format('INSERT INTO %I', 'partner_schema' || '_migrations'); END $$;",
      "EXECUTE 'INSERT INTO ' || 'partner_schema' || '_migrations';",
    ];
    for (const construction of constructions) {
      const directory = await temporaryDirectory();
      await writeFile(join(directory, filename(0)), migrationSql(0));
      await writeFile(
        join(directory, filename(1)),
        `BEGIN;\nINSERT INTO partner_schema_migrations(version, applied_at) VALUES (1001, CURRENT_TIMESTAMP);\n${construction}\nCOMMIT;\n`,
      );
      await expect(loadPartnerMigrations({ directory })).rejects.toThrow(/constructed/);
    }
  });

  it("rejects schema ledger writes in both historical no-version migrations", async () => {
    const directory = await temporaryDirectory();
    await writeFile(
      join(directory, filename(0)),
      "BEGIN;\nCREATE TABLE IF NOT EXISTS partner_schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL);\nINSERT INTO partner_schema_migrations(version, applied_at) VALUES (9999, CURRENT_TIMESTAMP);\nCOMMIT;\n",
    );
    await expect(loadPartnerMigrations({ directory })).rejects.toThrow(/historical no-version/);

    const fullDirectory = await temporaryDirectory();
    for (let ordinal = 0; ordinal <= 35; ordinal += 1) {
      await writeFile(join(fullDirectory, filename(ordinal)), ordinal === 0
        ? "BEGIN;\nCREATE TABLE IF NOT EXISTS partner_schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL);\nCOMMIT;\n"
        : migrationSql(ordinal));
    }
    await writeFile(
      join(fullDirectory, filename(36)),
      "BEGIN;\nINSERT INTO partner_schema_migrations(version, applied_at) VALUES (1036, CURRENT_TIMESTAMP);\nCOMMIT;\n",
    );
    await expect(loadPartnerMigrations({ directory: fullDirectory })).rejects.toThrow(/historical no-version/);
  });

  it("serializes only versioned manifest fields with a stable digest", () => {
    const source = definitions();
    const manifest = buildPartnerMigrationManifest(source);
    const serialized = serializePartnerMigrationManifest(manifest);
    const parsed = JSON.parse(serialized) as Record<string, unknown>;

    expect(Object.keys(parsed)).toEqual(["formatVersion", "migrations", "digest"]);
    expect(parsed.formatVersion).toBe(1);
    expect((parsed.migrations as Array<Record<string, unknown>>).every((entry) =>
      Object.keys(entry).sort().join(",") === "checksum,declaredSchemaVersion,filename,ordinal")).toBe(true);
    expect(serialized).not.toContain("transactionBody");
    expect(serialized).not.toContain("sqlText");
    expect(serialized).not.toContain("migrations/partner");
    expect(canonicalPartnerMigrationManifest(source)).toBe(canonicalPartnerMigrationManifest([...source].reverse()));
    expect(manifest.digest).toBe(buildPartnerMigrationManifest([...source].reverse()).digest);
  });

  it("keeps schema declarations tied to their ordinal in pure manifest input", () => {
    const source = definitions(2);
    const wrong = source.map((migration) => ({ ...migration }));
    wrong[1].declaredSchemaVersion = null;
    expect(() => buildPartnerMigrationManifest(wrong)).toThrow(/schema version 1001/);
  });

  it("rejects a manifest object whose recorded digest drifted", () => {
    const manifest = buildPartnerMigrationManifest(definitions(2));
    expect(() => buildPartnerMigrationManifest({ ...manifest, digest: "f".repeat(64) })).toThrow(/digest/);
  });
});

describe("Partner migration reconciliation and apply engine", () => {
  it("accepts only an exact checksum-matching prefix", () => {
    const source = definitions(4);
    const manifest = buildPartnerMigrationManifest(source);
    const result = reconcilePartnerMigrations({
      manifest,
      orderedRows: ledgerRows(manifest, 2),
      schemaRows: schemaRows(manifest, 2),
    });

    expect(result.applied.map((entry: ManifestEntry) => entry.ordinal)).toEqual([0, 1]);
    expect(result.pending.map((entry: ManifestEntry) => entry.ordinal)).toEqual([2, 3]);
    expect(result.next?.ordinal).toBe(2);
  });

  it.each([
    ["unknown", [{ filename: "999_removed.sql", checksum_sha256: "a".repeat(64) }]],
    ["gap", [{ filename: filename(0), checksum_sha256: "" }, { filename: filename(2), checksum_sha256: "" }]],
    ["renamed", [{ filename: "000_renamed.sql", checksum_sha256: "" }]],
  ])("rejects %s ordered-ledger drift", (_label, rows) => {
    const source = definitions(3);
    const manifest = buildPartnerMigrationManifest(source);
    const prepared = rows.map((row) => row.filename === filename(0)
      ? { ...row, checksum_sha256: manifest.migrations[0].checksum }
      : row);
    expect(() => reconcilePartnerMigrations({
      manifest,
      orderedRows: prepared,
      schemaRows: [],
    })).toThrow();
  });

  it("rejects checksum drift, missing recorded schema versions, and pending schema reuse", () => {
    const source = definitions(4);
    const manifest = buildPartnerMigrationManifest(source);
    const drifted = ledgerRows(manifest, 2);
    drifted[1].checksum_sha256 = "f".repeat(64);
    expect(() => reconcilePartnerMigrations({
      manifest,
      orderedRows: drifted,
      schemaRows: schemaRows(manifest, 2),
    })).toThrow(/Checksum mismatch/);

    expect(() => reconcilePartnerMigrations({
      manifest,
      orderedRows: ledgerRows(manifest, 3),
      schemaRows: schemaRows(manifest, 2),
    })).toThrow(/missing its schema version/);

    expect(() => reconcilePartnerMigrations({
      manifest,
      orderedRows: ledgerRows(manifest, 1),
      schemaRows: [...schemaRows(manifest, 1), { version: 1002 }],
    })).toThrow(/already has schema version/);

    expect(() => reconcilePartnerMigrations({
      manifest,
      orderedRows: [{ ...ledgerRows(manifest, 2)[1], schema_version: null }, ledgerRows(manifest, 2)[1]],
      schemaRows: schemaRows(manifest, 2),
    })).toThrow();
  });

  it("writes nothing for exact replay", async () => {
    const source = definitions(3);
    const manifest = buildPartnerMigrationManifest(source);
    const beginTransaction = vi.fn(async () => undefined);
    const result = await applyPartnerMigrationsForTest({
      migrations: source,
      manifest,
      orderedRows: ledgerRows(manifest, 3),
      schemaRows: schemaRows(manifest, 3),
      beginTransaction,
      executeMigration: vi.fn(),
      recordLedger: vi.fn(),
    });

    expect(result.isCurrent).toBe(true);
    expect(result.wrote).toBe(false);
    expect(result.appliedCount).toBe(0);
    expect(beginTransaction).not.toHaveBeenCalled();
  });

  it("uses the passed transaction client and rolls back SQL plus ledger together", async () => {
    const source = definitions(3);
    const manifest = buildPartnerMigrationManifest(source);
    const committed: Array<{ ordinal: number; effects: string[]; ledger: string[] }> = [];
    const clients: Array<{ ordinal: number; client: object }> = [];
    const beginTransaction = async (callback: (client: { effects: string[]; ledger: string[] }) => Promise<void>) => {
      const staged = { effects: [] as string[], ledger: [] as string[] };
      try {
        await callback(staged);
        const ordinal = Number(staged.ledger[0]?.slice(0, 3));
        committed.push({ ordinal, effects: [...staged.effects], ledger: [...staged.ledger] });
      } catch (error) {
        throw error;
      }
    };
    const executeMigration = async (rawClient: unknown, migration: (typeof source)[number]) => {
      const client = rawClient as { effects: string[] };
      client.effects.push(migration.filename);
      clients.push({ ordinal: migration.ordinal, client });
      if (migration.ordinal === 2) throw new Error("fictional SQL failure with password=hidden");
    };
    const recordLedger = async (rawClient: unknown, migration: (typeof source)[number]) => {
      const client = rawClient as { ledger: string[] };
      client.ledger.push(migration.filename);
      expect(clients.at(-1)?.client).toBe(client);
    };

    await expect(applyPartnerMigrationsForTest({
      migrations: source,
      manifest,
      orderedRows: [],
      schemaRows: [],
      beginTransaction,
      executeMigration,
      recordLedger,
    })).rejects.toThrow(/rolled back/);
    expect(committed.map((entry) => entry.ordinal)).toEqual([0, 1]);
    expect(committed.flatMap((entry) => entry.effects)).toEqual([filename(0), filename(1)]);
    expect(committed.flatMap((entry) => entry.ledger)).toEqual([filename(0), filename(1)]);
    expect(clients.map((entry) => entry.ordinal)).toEqual([0, 1, 2]);
    expect(formatPartnerMigrationError(new Error("postgres://user:secret@example.invalid/db"))).not.toContain("secret");
  });
});

describe("Partner migration authority and rehearsal guards", () => {
  const productionUrl = "postgres://operator:secret@db.cvuwdlmlukepwfffpgdu.supabase.co:5432/postgres";
  const isolatedUrl = "postgres://operator:secret@127.0.0.1:5432/isolated";

  it("classifies known production and transaction-pooler URLs without exposing credentials", () => {
    const known = classifyPartnerDatabaseUrl(productionUrl);
    expect(known.knownProduction).toBe(true);
    expect(known.isProduction).toBe(true);
    expect(known.port).toBe(5432);
    expect(classifyPartnerDatabaseUrl(`${productionUrl.replace(":5432/", ":6543/")}`).isTransactionPooler).toBe(true);
  });

  it("never invokes the connection factory before exact production authority", () => {
    const connectionFactory = vi.fn(() => ({ end: vi.fn() }));
    const digest = "a".repeat(64);
    expect(() => createPartnerDatabaseClientForTest({
      databaseUrl: productionUrl,
      target: "isolated",
      manifestDigest: digest,
      environment: {},
      connectionFactory,
    })).toThrow(/isolated target/);
    expect(connectionFactory).not.toHaveBeenCalled();

    expect(() => createPartnerDatabaseClientForTest({
      databaseUrl: "postgres://operator:secret@isolated.example.invalid:5432/db",
      target: "production",
      authority: "section-9b",
      expectedManifestSha256: digest,
      manifestDigest: digest,
      environment: {},
      connectionFactory,
    })).toThrow(/known LV Zion production/);
    expect(connectionFactory).not.toHaveBeenCalled();

    expect(() => createPartnerDatabaseClientForTest({
      databaseUrl: isolatedUrl.replace(":5432/", ":6543/"),
      target: "isolated",
      manifestDigest: digest,
      environment: {},
      connectionFactory,
    })).toThrow(/transaction pooler/);
    expect(connectionFactory).not.toHaveBeenCalled();

    expect(() => createPartnerDatabaseClientForTest({
      databaseUrl: productionUrl,
      target: "production",
      authority: "section-9b",
      expectedManifestSha256: "b".repeat(64),
      manifestDigest: digest,
      environment: {},
      connectionFactory,
    })).toThrow(/does not match/);
    expect(connectionFactory).not.toHaveBeenCalled();
  });

  it("refuses production before creating a connection even with exact signals", () => {
    const connectionFactory = vi.fn(() => ({ end: vi.fn() }));
    const digest = "a".repeat(64);
    expect(() => createPartnerDatabaseClientForTest({
      databaseUrl: productionUrl,
      target: "production",
      authority: "section-9b",
      expectedManifestSha256: digest,
      manifestDigest: digest,
      environment: {},
      connectionFactory,
    })).toThrow(/never applies production/);
    expect(connectionFactory).not.toHaveBeenCalled();
  });

  it("treats every Supabase project and pooler hostname as production-like", () => {
    const connectionFactory = vi.fn(() => ({ end: vi.fn() }));
    const digest = "a".repeat(64);
    const otherProjectUrl = "postgres://operator:secret@db.another-project.supabase.co:5432/postgres";
    const otherPoolerUrl = "postgres://operator:secret@aws-0-eu-central-1.pooler.supabase.com:5432/postgres";

    for (const databaseUrl of [otherProjectUrl, otherPoolerUrl]) {
      const classification = classifyPartnerDatabaseUrl(databaseUrl);
      expect(classification.knownProduction).toBe(false);
      expect(classification.isProduction).toBe(true);
      expect(() => createPartnerDatabaseClientForTest({
        databaseUrl,
        target: "isolated",
        manifestDigest: digest,
        environment: {},
        connectionFactory,
      })).toThrow(/isolated target/);
    }
    expect(connectionFactory).not.toHaveBeenCalled();
  });

  it("rejects inherited local database settings, production markers, aliases, and env overrides", async () => {
    expect(() => assertLocalEnvironmentForTest({ DATABASE_URL: isolatedUrl })).toThrow(/inherited database/);
    expect(() => assertLocalEnvironmentForTest({ VERCEL_ENV: "production" })).toThrow(/environment markers/);
    expect(() => assertLocalEnvironmentForTest({ VERCEL: "1" })).toThrow(/environment markers/);
    expect(() => assertLocalEnvironmentForTest({ SUPABASE_DATABASE_URL: isolatedUrl })).toThrow(/inherited database/);
    expect(() => assertLocalEnvironmentForTest({ PARTNER_MIGRATION_TARGET: "production" })).toThrow(/environment flags/);

    const pgliteFactory = vi.fn(() => {
      throw new Error("network connection must not be attempted");
    });
    await expect(runRehearsalForTest({
      environment: { DATABASE_URL: isolatedUrl },
      pgliteFactory,
    })).rejects.toThrow(/inherited database/);
    await expect(runRehearsalForTest({
      environment: { VERCEL_ENV: "production" },
      pgliteFactory,
    })).rejects.toThrow(/environment markers/);
    expect(pgliteFactory).not.toHaveBeenCalled();
  });

  it("sanitizes unknown errors and does not print a DSN or password", () => {
    const message = formatPartnerMigrationError(new Error(`connection failed postgres://operator:secret@db.example.invalid:5432/db`));
    expect(message).toBe("Partner migration failed before completion.");
    expect(message).not.toContain("operator");
    expect(message).not.toContain("secret");
    expect(message).not.toContain("db.example.invalid");
    expect(formatPartnerMigrationError(new PartnerMigrationError("safe migration error"))).toBe("safe migration error");
  });
});
