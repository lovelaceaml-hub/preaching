// test-only: every token, receipt, and query string in this file is a fictional fixture, never a credential.
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildPartnerMigrationManifest, loadPartnerMigrations } from "./partner-migration-manifest.mjs";
import {
  computeMigrationPlan,
  formatExecutorError,
  loadBackupReceipt,
  loadLiveBackupReceipt,
  MigrationExecutorError,
  parseExecutorArgs,
  readKeychainSecret,
  readSupabaseCliAccessToken,
  redactSecrets,
  resolveManagementCredentials,
  runApply,
  runPrepare,
  runSelfTest,
  SUPABASE_MANAGEMENT_API_BASE_URL,
  SUPABASE_MANAGEMENT_PROJECT_REF_ACCOUNT,
} from "./execute-supabase-management-migrations.mjs";

const SCRIPT_PATH = fileURLToPath(new URL("./execute-supabase-management-migrations.mjs", import.meta.url));
const WRONG_BUT_WELL_FORMED_DIGEST = "0".repeat(64);
const FAKE_SECRET_VALUE = "sbp_self_test_fake_token_value_never_printed";
const LIVE_SCHEMA_VERSION_QUERY = "select max(version) as version from partner_schema_migrations";

type Logger = { log: (message: string) => void };
type ManifestEntry = { filename: string; checksum: string; declaredSchemaVersion: number | null };
type Manifest = { formatVersion: number; migrations: ManifestEntry[]; digest: string };
type ApplyResult = {
  manifest: Manifest;
  plan: ManifestEntry[];
  liveVersion: number | null;
  dryRun: boolean;
  applied: string[];
  ledgerPath?: string;
};
type ReceiptInfo = { runId: string; ageMinutes: number };
type LiveReceiptInfo = { runId: string; ageSeconds: number; source: "live" };

const runPrepareForTest = runPrepare as unknown as (options: {
  directory?: string;
  expectedManifestSha256?: string | null;
  logger?: Logger;
}) => Promise<{ manifest: Manifest }>;
const runApplyForTest = runApply as unknown as (options: {
  target?: string | null;
  authority?: string | null;
  expectedManifestSha256?: string | null;
  directory?: string;
  backupReceiptPath?: string | null;
  runRoot?: string | null;
  dryRun?: boolean;
  dryRunSkipReceipt?: boolean;
  logger?: Logger;
  readSecret?: (service: string, account: string) => string | null;
  readCliToken?: () => Promise<string | null>;
  loadReceipt?: (options: { path: string | null; now: () => number }) => Promise<ReceiptInfo>;
  now?: () => number;
}) => Promise<ApplyResult>;
const runSelfTestForTest = runSelfTest as unknown as (options?: {
  baseDirectory?: string;
  logger?: Logger;
}) => Promise<{ corruptedChecksumRejected: boolean; duplicatedOrdinalRejected: boolean }>;
const parseExecutorArgsForTest = parseExecutorArgs as unknown as (argv: string[]) => {
  mode: string;
  target: string | null;
  authority: string | null;
  expectedManifestSha256: string | null;
  backupReceiptPath: string | null;
  runRoot: string | null;
  dryRun: boolean;
  dryRunSkipReceipt: boolean;
};
const readKeychainSecretForTest = readKeychainSecret as unknown as (service: string, account: string) => string | null;
const readSupabaseCliAccessTokenForTest = readSupabaseCliAccessToken as unknown as (options?: {
  homeDirectory?: string;
}) => Promise<string | null>;
const resolveManagementCredentialsForTest = resolveManagementCredentials as unknown as (options: {
  readSecret?: (service: string, account: string) => string | null;
  readCliToken?: () => Promise<string | null>;
}) => Promise<{ projectRef: string | null; accessToken: string | null; tokenSource: string | null }>;
const loadBackupReceiptForTest = loadBackupReceipt as unknown as (options: {
  path: string | null;
  now?: () => number;
  maxAgeMs?: number;
}) => Promise<ReceiptInfo>;
const loadLiveBackupReceiptForTest = loadLiveBackupReceipt as unknown as (options: {
  projectRef: string;
  accessToken: string;
  maxAgeMs?: number;
}) => Promise<LiveReceiptInfo>;
const computeMigrationPlanForTest = computeMigrationPlan as unknown as (
  manifest: Manifest,
  liveVersion: number | null,
) => ManifestEntry[];
const redactSecretsForTest = redactSecrets as unknown as (text: string) => string;

function silentLogger() {
  const lines: string[] = [];
  return { logger: { log: (line: string) => lines.push(line) }, lines };
}

async function realDigest() {
  const migrations = await loadPartnerMigrations();
  return buildPartnerMigrationManifest(migrations).digest;
}

const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

async function temporaryDirectory(prefix = "execute-supabase-migrations-test-") {
  const directory = await mkdtemp(join(tmpdir(), prefix));
  temporaryDirectories.push(directory);
  return directory;
}

async function temporaryRunRoot() {
  const directory = await mkdtemp(join("/private/tmp", "execute-supabase-migrations-run-root-"));
  temporaryDirectories.push(directory);
  return directory;
}

function migrationSql(ordinal: number, schemaVersion: number | null): string {
  const declaration =
    schemaVersion === null ? "" : `INSERT INTO partner_schema_migrations(version, applied_at) VALUES (${schemaVersion}, CURRENT_TIMESTAMP);`;
  return `BEGIN;\n${declaration}\nCOMMIT;\n`;
}

function migrationFilename(ordinal: number, slug = "step"): string {
  return `${String(ordinal).padStart(3, "0")}_${slug}.sql`;
}

async function writeIsolatedMigrations(directory: string, count: number) {
  for (let ordinal = 0; ordinal < count; ordinal += 1) {
    const schemaVersion = ordinal === 0 ? null : 1000 + ordinal;
    await writeFile(join(directory, migrationFilename(ordinal)), migrationSql(ordinal, schemaVersion), "utf8");
  }
}

async function isolatedManifest(count: number) {
  const directory = await temporaryDirectory();
  await writeIsolatedMigrations(directory, count);
  const migrations = await loadPartnerMigrations({ directory });
  const manifest = buildPartnerMigrationManifest(migrations);
  return { directory, manifest };
}

function jsonResponse(rows: unknown[]) {
  return { ok: true, status: 200, text: async () => JSON.stringify(rows) };
}

function errorApiResponse(status: number, bodyText: string) {
  return { ok: false, status, text: async () => bodyText };
}

function validReceipt(overrides: Record<string, unknown> = {}) {
  return {
    format: "lv-zion-backup-receipt",
    version: 1,
    runId: "test-run-id-00000001",
    source: "supabase-preaching",
    completedAt: "2026-09-03T10:00:00.000Z",
    verifiedAt: "2026-09-03T10:05:00.000Z",
    counts: { tables: 10, rows: 100, skipped: 0 },
    encrypted: { bytes: 1024, sha256: "a".repeat(64) },
    offsite: { verified: true, encryptedFileCount: 3 },
    ...overrides,
  };
}

async function writeReceiptFile(receipt: unknown) {
  const directory = await temporaryDirectory();
  const path = join(directory, "receipt.json");
  await writeFile(path, JSON.stringify(receipt), "utf8");
  return path;
}

// Every test that can reach the executor's network call must mock global
// fetch (this file never contacts a real network). A default throwing stub
// makes an accidental real request fail loudly instead of silently escaping.
let fetchSpy: ReturnType<typeof vi.fn>;
beforeEach(() => {
  fetchSpy = vi.fn(() => {
    throw new Error("execute-supabase-management-migrations must never call the real network in tests.");
  });
  vi.stubGlobal("fetch", fetchSpy);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Supabase Management API migration executor: prepare", () => {
  it("succeeds against the real migration directory with the exact expected digest", async () => {
    const digest = await realDigest();
    const { logger, lines } = silentLogger();
    const result = await runPrepareForTest({ expectedManifestSha256: digest, logger });
    expect(result.manifest.digest).toBe(digest);
    expect(lines.some((line) => line.includes("Manifest SHA-256"))).toBe(true);
    expect(lines.some((line) => line.startsWith("Target schema version:"))).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("fails closed on a wrong digest with an exact diagnostic", async () => {
    await expect(runPrepareForTest({ expectedManifestSha256: WRONG_BUT_WELL_FORMED_DIGEST })).rejects.toMatchObject({
      code: "manifest_digest_mismatch",
    });
  });

  it("refuses a missing or malformed digest without touching the migration directory", async () => {
    await expect(runPrepareForTest({ expectedManifestSha256: undefined })).rejects.toMatchObject({
      code: "manifest_digest_required",
    });
    await expect(runPrepareForTest({ expectedManifestSha256: "not-a-digest" })).rejects.toMatchObject({
      code: "manifest_digest_required",
    });
  });
});

describe("Supabase Management API migration executor: apply flag matrix", () => {
  it("refuses when --target=production is missing", async () => {
    const digest = await realDigest();
    await expect(
      runApplyForTest({ target: null, authority: "section-9b", expectedManifestSha256: digest }),
    ).rejects.toMatchObject({ code: "apply_flags_missing" });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("refuses when --authority=section-9b is missing", async () => {
    const digest = await realDigest();
    await expect(
      runApplyForTest({ target: "production", authority: null, expectedManifestSha256: digest }),
    ).rejects.toMatchObject({ code: "apply_flags_missing" });
  });

  it("refuses when --expected-manifest-sha256 is missing", async () => {
    await expect(
      runApplyForTest({ target: "production", authority: "section-9b", expectedManifestSha256: null }),
    ).rejects.toMatchObject({ code: "apply_flags_missing" });
  });

  it("refuses when every flag is missing", async () => {
    await expect(runApplyForTest({ target: null, authority: null, expectedManifestSha256: null })).rejects.toMatchObject({
      code: "apply_flags_missing",
    });
  });

  it("refuses a wrong manifest digest even with target and authority correct", async () => {
    await expect(
      runApplyForTest({
        target: "production",
        authority: "section-9b",
        expectedManifestSha256: WRONG_BUT_WELL_FORMED_DIGEST,
      }),
    ).rejects.toMatchObject({ code: "manifest_digest_mismatch" });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("refuses any target other than production", async () => {
    const digest = await realDigest();
    await expect(
      runApplyForTest({ target: "staging", authority: "section-9b", expectedManifestSha256: digest }),
    ).rejects.toMatchObject({ code: "apply_flags_missing" });
  });
});

describe("Supabase Management API migration executor: credentials", () => {
  it("refuses when the project reference is not found anywhere", async () => {
    const digest = await realDigest();
    await expect(
      runApplyForTest({
        target: "production",
        authority: "section-9b",
        expectedManifestSha256: digest,
        readSecret: () => null,
      }),
    ).rejects.toMatchObject({ code: "project_ref_missing" });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("refuses when the access token is missing from both the Keychain and the CLI file", async () => {
    const digest = await realDigest();
    const readSecret = (_service: string, account: string) =>
      account === SUPABASE_MANAGEMENT_PROJECT_REF_ACCOUNT ? "project-ref-value" : null;
    await expect(
      runApplyForTest({
        target: "production",
        authority: "section-9b",
        expectedManifestSha256: digest,
        readSecret,
        readCliToken: async () => null,
      }),
    ).rejects.toMatchObject({ code: "access_token_missing" });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("reads the token straight from the Keychain without any fallback notice", async () => {
    const readSecret = () => "keychain-value";
    const result = await resolveManagementCredentialsForTest({ readSecret, readCliToken: async () => "cli-value" });
    expect(result.tokenSource).toBe("keychain");
    expect(result.accessToken).toBe("keychain-value");
  });

  it("falls back to the Supabase CLI's own access-token file, trimmed, when the Keychain item is absent", async () => {
    const homeDirectory = await temporaryDirectory("execute-supabase-migrations-home-");
    await mkdir(join(homeDirectory, ".supabase"), { recursive: true });
    await writeFile(join(homeDirectory, ".supabase", "access-token"), "  cli-fallback-token-value  \n", "utf8");

    const token = await readSupabaseCliAccessTokenForTest({ homeDirectory });
    expect(token).toBe("cli-fallback-token-value");

    const result = await resolveManagementCredentialsForTest({
      readSecret: () => null,
      readCliToken: () => readSupabaseCliAccessTokenForTest({ homeDirectory }),
    });
    expect(result.tokenSource).toBe("supabase-cli-file");
    expect(result.accessToken).toBe("cli-fallback-token-value");
  });

  it("returns null from the CLI file reader when the file does not exist, without throwing", async () => {
    const homeDirectory = await temporaryDirectory("execute-supabase-migrations-empty-home-");
    const token = await readSupabaseCliAccessTokenForTest({ homeDirectory });
    expect(token).toBeNull();
  });

  it("prints the CLI token source notice during a dry run and never prints the token value", async () => {
    const { directory, manifest } = await isolatedManifest(2);
    const homeDirectory = await temporaryDirectory("execute-supabase-migrations-home-notice-");
    await mkdir(join(homeDirectory, ".supabase"), { recursive: true });
    await writeFile(join(homeDirectory, ".supabase", "access-token"), FAKE_SECRET_VALUE, "utf8");

    fetchSpy
      .mockImplementationOnce(async () => jsonResponse([{ server_version: "15.1" }]))
      .mockImplementationOnce(async () => jsonResponse([{ version: 1001 }]));

    const { logger, lines } = silentLogger();
    const result = await runApplyForTest({
      target: "production",
      authority: "section-9b",
      expectedManifestSha256: manifest.digest,
      directory,
      dryRun: true,
      dryRunSkipReceipt: true,
      readSecret: (_service: string, account: string) =>
        account === SUPABASE_MANAGEMENT_PROJECT_REF_ACCOUNT ? "project-ref-value" : null,
      readCliToken: () => readSupabaseCliAccessTokenForTest({ homeDirectory }),
      logger,
    });

    expect(result.dryRun).toBe(true);
    expect(lines).toContain("token source: supabase-cli-file");
    for (const line of lines) expect(line).not.toContain(FAKE_SECRET_VALUE);
  });
});

describe("Supabase Management API migration executor: backup receipt", () => {
  it("returns only the run id and age for a valid, fresh receipt", async () => {
    const path = await writeReceiptFile(validReceipt());
    const now = () => Date.parse("2026-09-03T10:10:00.000Z");
    const result = await loadBackupReceiptForTest({ path, now });
    expect(result).toEqual({ runId: "test-run-id-00000001", ageMinutes: 5 });
  });

  it("refuses a stale receipt older than 30 minutes", async () => {
    const path = await writeReceiptFile(validReceipt());
    const now = () => Date.parse("2026-09-03T10:50:00.000Z");
    await expect(loadBackupReceiptForTest({ path, now })).rejects.toMatchObject({ code: "backup_receipt_stale" });
  });

  it("refuses a receipt whose offsite copy was not verified", async () => {
    const path = await writeReceiptFile(validReceipt({ offsite: { verified: false, encryptedFileCount: 3 } }));
    await expect(loadBackupReceiptForTest({ path, now: () => Date.now() })).rejects.toMatchObject({
      code: "backup_receipt_unverified",
    });
  });

  it("refuses a receipt with the wrong source", async () => {
    const path = await writeReceiptFile(validReceipt({ source: "some-other-database" }));
    await expect(loadBackupReceiptForTest({ path, now: () => Date.now() })).rejects.toMatchObject({
      code: "backup_receipt_invalid",
    });
  });

  it("refuses a receipt with the wrong format or version", async () => {
    const wrongFormat = await writeReceiptFile(validReceipt({ format: "some-other-format" }));
    await expect(loadBackupReceiptForTest({ path: wrongFormat, now: () => Date.now() })).rejects.toMatchObject({
      code: "backup_receipt_invalid",
    });
    const wrongVersion = await writeReceiptFile(validReceipt({ version: 2 }));
    await expect(loadBackupReceiptForTest({ path: wrongVersion, now: () => Date.now() })).rejects.toMatchObject({
      code: "backup_receipt_invalid",
    });
  });

  it("refuses a missing receipt file", async () => {
    const directory = await temporaryDirectory();
    await expect(
      loadBackupReceiptForTest({ path: join(directory, "does-not-exist.json"), now: () => Date.now() }),
    ).rejects.toMatchObject({ code: "backup_receipt_unreadable" });
  });

  it("refuses an empty --backup-receipt path", async () => {
    await expect(loadBackupReceiptForTest({ path: "", now: () => Date.now() })).rejects.toMatchObject({
      code: "backup_receipt_required",
    });
  });

  it("refuses a non-canonical (non-UTC-millisecond) timestamp", async () => {
    const path = await writeReceiptFile(validReceipt({ verifiedAt: "2026-09-03T10:05:00Z" }));
    await expect(loadBackupReceiptForTest({ path, now: () => Date.now() })).rejects.toMatchObject({
      code: "backup_receipt_invalid",
    });
  });
});

function liveReceiptRow(overrides: Record<string, unknown> = {}) {
  return {
    run_id: "test-run-id-00000001",
    format: "lv-zion-backup-receipt",
    version: 1,
    source: "supabase-preaching",
    completed_at: "2026-09-03T10:00:00+00:00",
    verified_at: "2026-09-03T10:05:00+00:00",
    offsite_verified: true,
    offsite_encrypted_file_count: 3,
    consumed_at: null,
    db_now: "2026-09-03T10:10:00+00:00",
    ...overrides,
  };
}

describe("Supabase Management API migration executor: live backup receipt (--backup-receipt=live)", () => {
  it("returns only the run id, age in seconds, and source live for a valid, fresh row", async () => {
    fetchSpy.mockImplementationOnce(async () => jsonResponse([liveReceiptRow()]));
    const result = await loadLiveBackupReceiptForTest({ projectRef: "ref-value", accessToken: "token-value" });
    expect(result).toEqual({ runId: "test-run-id-00000001", ageSeconds: 300, source: "live" });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const query = JSON.parse((fetchSpy.mock.calls[0][1] as { body: string }).body).query as string;
    expect(query).toContain("worship_backup_receipts");
    expect(query).toContain("now() as db_now");
  });

  it("refuses a stale row using the database clock, not the local clock", async () => {
    fetchSpy.mockImplementationOnce(async () =>
      jsonResponse([liveReceiptRow({ db_now: "2026-09-03T10:50:00+00:00" })]),
    );
    await expect(
      loadLiveBackupReceiptForTest({ projectRef: "ref-value", accessToken: "token-value" }),
    ).rejects.toMatchObject({ code: "backup_receipt_stale" });
  });

  it("refuses an already-consumed row", async () => {
    fetchSpy.mockImplementationOnce(async () =>
      jsonResponse([liveReceiptRow({ consumed_at: "2026-09-03T10:06:00+00:00" })]),
    );
    await expect(
      loadLiveBackupReceiptForTest({ projectRef: "ref-value", accessToken: "token-value" }),
    ).rejects.toMatchObject({ code: "backup_receipt_consumed" });
  });

  it("refuses when no receipt row exists", async () => {
    fetchSpy.mockImplementationOnce(async () => jsonResponse([]));
    await expect(
      loadLiveBackupReceiptForTest({ projectRef: "ref-value", accessToken: "token-value" }),
    ).rejects.toMatchObject({ code: "backup_receipt_missing" });
  });

  it("refuses a malformed row (wrong format)", async () => {
    fetchSpy.mockImplementationOnce(async () => jsonResponse([liveReceiptRow({ format: "some-other-format" })]));
    await expect(
      loadLiveBackupReceiptForTest({ projectRef: "ref-value", accessToken: "token-value" }),
    ).rejects.toMatchObject({ code: "backup_receipt_invalid" });
  });

  it("refuses a malformed row (offsite not verified)", async () => {
    fetchSpy.mockImplementationOnce(async () =>
      jsonResponse([liveReceiptRow({ offsite_verified: false })]),
    );
    await expect(
      loadLiveBackupReceiptForTest({ projectRef: "ref-value", accessToken: "token-value" }),
    ).rejects.toMatchObject({ code: "backup_receipt_unverified" });
  });

  it("dry run with --backup-receipt=live performs the receipt query plus the two pre-flight queries, in order", async () => {
    const { directory, manifest } = await isolatedManifest(3);
    fetchSpy
      .mockImplementationOnce(async () => jsonResponse([liveReceiptRow()])) // live receipt row
      .mockImplementationOnce(async () => jsonResponse([{ server_version: "15.1" }])) // server_version
      .mockImplementationOnce(async () => jsonResponse([{ version: 1001 }])); // live schema version

    const { logger, lines } = silentLogger();
    const result = await runApplyForTest({
      target: "production",
      authority: "section-9b",
      expectedManifestSha256: manifest.digest,
      directory,
      dryRun: true,
      backupReceiptPath: "live",
      readSecret: () => "fake-value",
      logger,
    });

    expect(result.dryRun).toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(3);
    const firstQuery = JSON.parse((fetchSpy.mock.calls[0][1] as { body: string }).body).query as string;
    expect(firstQuery).toContain("worship_backup_receipts");
    expect(lines).toContain("Backup receipt run test-run-id-00000001, age 300 seconds, source live.");
  });
});

describe("Supabase Management API migration executor: pre-flight", () => {
  it("computes the plan as every migration whose declared version exceeds the live version", () => {
    const manifest: Manifest = {
      formatVersion: 1,
      digest: "irrelevant",
      migrations: [
        { filename: "000_init.sql", checksum: "0".repeat(64), declaredSchemaVersion: null },
        { filename: "001_first.sql", checksum: "1".repeat(64), declaredSchemaVersion: 1001 },
        { filename: "002_second.sql", checksum: "2".repeat(64), declaredSchemaVersion: 1002 },
        { filename: "003_third.sql", checksum: "3".repeat(64), declaredSchemaVersion: 1003 },
      ],
    };
    const plan = computeMigrationPlanForTest(manifest, 1001);
    expect(plan.map((entry) => entry.filename)).toEqual(["002_second.sql", "003_third.sql"]);
  });

  it("refuses when the live version does not match any declared migration version (gap or unknown live state)", async () => {
    const { directory, manifest } = await isolatedManifest(3);
    fetchSpy
      .mockImplementationOnce(async () => jsonResponse([{ server_version: "15.1" }]))
      .mockImplementationOnce(async () => jsonResponse([{ version: 1999 }]));

    await expect(
      runApplyForTest({
        target: "production",
        authority: "section-9b",
        expectedManifestSha256: manifest.digest,
        directory,
        dryRun: true,
        dryRunSkipReceipt: true,
        readSecret: () => "fake-value",
      }),
    ).rejects.toMatchObject({ code: "preflight_version_mismatch" });
  });

  it("refuses when the live schema version cannot be determined at all", async () => {
    const { directory, manifest } = await isolatedManifest(3);
    fetchSpy
      .mockImplementationOnce(async () => jsonResponse([{ server_version: "15.1" }]))
      .mockImplementationOnce(async () => jsonResponse([]));

    await expect(
      runApplyForTest({
        target: "production",
        authority: "section-9b",
        expectedManifestSha256: manifest.digest,
        directory,
        dryRun: true,
        dryRunSkipReceipt: true,
        readSecret: () => "fake-value",
      }),
    ).rejects.toMatchObject({ code: "unknown_live_version" });
  });
});

describe("Supabase Management API migration executor: dry run", () => {
  it("makes exactly two queries, applies nothing, and prints the plan", async () => {
    const { directory, manifest } = await isolatedManifest(3);
    fetchSpy
      .mockImplementationOnce(async () => jsonResponse([{ server_version: "15.1" }]))
      .mockImplementationOnce(async () => jsonResponse([{ version: 1001 }]));

    const { logger, lines } = silentLogger();
    const result = await runApplyForTest({
      target: "production",
      authority: "section-9b",
      expectedManifestSha256: manifest.digest,
      directory,
      dryRun: true,
      dryRunSkipReceipt: true,
      readSecret: () => "fake-value",
      logger,
    });

    expect(result.dryRun).toBe(true);
    expect(result.applied).toEqual([]);
    expect(result.plan.map((entry) => entry.filename)).toEqual(["002_step.sql"]);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(lines.some((line) => line.includes("002_step.sql"))).toBe(true);
    expect(lines.some((line) => line.includes("Dry run"))).toBe(true);
  });

  it("still requires a valid backup receipt unless --dry-run-skip-receipt is set", async () => {
    const { directory, manifest } = await isolatedManifest(2);
    await expect(
      runApplyForTest({
        target: "production",
        authority: "section-9b",
        expectedManifestSha256: manifest.digest,
        directory,
        dryRun: true,
        readSecret: () => "fake-value",
        loadReceipt: async () => {
          throw new MigrationExecutorError("Backup receipt could not be read.", "backup_receipt_unreadable");
        },
      }),
    ).rejects.toMatchObject({ code: "backup_receipt_unreadable" });
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe("Supabase Management API migration executor: apply loop", () => {
  it("sends the exact per-migration statement sequence: drift check, body, schema readback, ordered insert, ordered readback", async () => {
    const { directory, manifest } = await isolatedManifest(3); // declares 1001, 1002; live=1001 -> plan=[002]
    const runRoot = await temporaryRunRoot();
    const pendingChecksum = manifest.migrations[2].checksum;

    fetchSpy
      .mockImplementationOnce(async () => jsonResponse([{ server_version: "15.1" }])) // server_version
      .mockImplementationOnce(async () => jsonResponse([{ version: 1001 }])) // live version -> plan=[002]
      .mockImplementationOnce(async () => jsonResponse([{ version: 1001 }])) // drift check for 002
      .mockImplementationOnce(async () => jsonResponse([])) // apply body 002
      .mockImplementationOnce(async () => jsonResponse([{ version: 1002 }])) // schema readback 002
      .mockImplementationOnce(async () => jsonResponse([])) // ordered insert 002
      .mockImplementationOnce(async () => jsonResponse([{ filename: "002_step.sql" }])); // ordered readback 002

    const result = await runApplyForTest({
      target: "production",
      authority: "section-9b",
      expectedManifestSha256: manifest.digest,
      directory,
      runRoot,
      readSecret: () => "fake-value",
      loadReceipt: async () => ({ runId: "test-run-id-00000001", ageMinutes: 2 }),
    });

    expect(result.applied).toEqual(["002_step.sql"]);
    expect(fetchSpy).toHaveBeenCalledTimes(7);
    const queries = fetchSpy.mock.calls.map((call) => JSON.parse((call[1] as { body: string }).body).query as string);
    expect(queries[0]).toContain("current_setting('server_version')");
    expect(queries[1]).toBe(LIVE_SCHEMA_VERSION_QUERY);
    expect(queries[2]).toBe(LIVE_SCHEMA_VERSION_QUERY); // (2a) drift check, immediately before the body
    expect(queries[3]).toContain("BEGIN;"); // migration body, sent as one query
    expect(queries[4]).toBe("select version from partner_schema_migrations where version = 1002"); // schema readback
    expect(queries[5]).toBe(
      `INSERT INTO partner_ordered_migrations (filename, checksum_sha256) VALUES ('002_step.sql', '${pendingChecksum}')`,
    ); // ordered insert, same shape as migrate-partner.mjs
    expect(queries[6]).toBe(
      `select filename from partner_ordered_migrations where filename = '002_step.sql' and checksum_sha256 = '${pendingChecksum}'`,
    ); // ordered readback

    const ledgerContent = await readFile(join(runRoot, "migration-ledger.jsonl"), "utf8");
    const lines = ledgerContent.trim().split("\n").map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ filename: "002_step.sql", outcome: "applied", apiStatus: "ok" });
  });

  it("applies planned migrations in manifest order, stops at the first failure, redacts the error, and records the ledger", async () => {
    const { directory, manifest } = await isolatedManifest(4); // declares 1001, 1002, 1003
    const runRoot = await temporaryRunRoot();

    fetchSpy
      .mockImplementationOnce(async () => jsonResponse([{ server_version: "15.1" }])) // server_version
      .mockImplementationOnce(async () => jsonResponse([{ version: 1001 }])) // live version -> plan = [002, 003]
      .mockImplementationOnce(async () => jsonResponse([{ version: 1001 }])) // drift check for 002
      .mockImplementationOnce(async () => jsonResponse([])) // apply body 002
      .mockImplementationOnce(async () => jsonResponse([{ version: 1002 }])) // schema readback 002
      .mockImplementationOnce(async () => jsonResponse([])) // ordered insert 002
      .mockImplementationOnce(async () => jsonResponse([{ filename: "002_step.sql" }])) // ordered readback 002
      .mockImplementationOnce(async () => jsonResponse([{ version: 1002 }])) // drift check for 003
      .mockImplementationOnce(async () =>
        errorApiResponse(500, "internal error while using Authorization: Bearer sbp_leaked_token_value_xyz"),
      ); // apply body 003 fails

    let thrown: unknown;
    try {
      await runApplyForTest({
        target: "production",
        authority: "section-9b",
        expectedManifestSha256: manifest.digest,
        directory,
        runRoot,
        readSecret: () => "fake-value",
        loadReceipt: async () => ({ runId: "test-run-id-00000001", ageMinutes: 2 }),
      });
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(MigrationExecutorError);
    expect((thrown as MigrationExecutorError).code).toBe("apply_migration_failed");
    const message = (thrown as Error).message;
    expect(message).toContain("003_step.sql");
    expect(message).not.toContain("sbp_leaked_token_value_xyz");
    expect(message).not.toMatch(/Bearer\s+\S+/);
    expect(fetchSpy).toHaveBeenCalledTimes(9);

    // Assert the second migration's own two calls by exact SQL string, the
    // same way the single-migration sequence test does, so a reorder of the
    // drift check and the body (or sending the wrong migration's body)
    // would be caught here too.
    const queries = fetchSpy.mock.calls.map((call) => JSON.parse((call[1] as { body: string }).body).query as string);
    expect(queries[7]).toBe(LIVE_SCHEMA_VERSION_QUERY); // (2a) drift check for 003, immediately before its body
    expect(queries[8]).toContain("BEGIN;"); // migration body for 003, sent as one query

    const ledgerContent = await readFile(join(runRoot, "migration-ledger.jsonl"), "utf8");
    const lines = ledgerContent
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatchObject({ filename: "002_step.sql", declaredSchemaVersion: 1002, outcome: "applied", apiStatus: "ok" });
    expect(lines[1]).toMatchObject({ filename: "003_step.sql", declaredSchemaVersion: 1003, apiStatus: "error" });
    expect(lines[1].outcome).not.toBe("applied");
    for (const line of lines) expect(JSON.stringify(line)).not.toContain("sbp_leaked_token_value_xyz");
  });

  it("refuses to continue when the schema-version readback row is missing after apply", async () => {
    const { directory, manifest } = await isolatedManifest(3); // declares 1001, 1002; live=1001 -> plan=[002]
    const runRoot = await temporaryRunRoot();

    fetchSpy
      .mockImplementationOnce(async () => jsonResponse([{ server_version: "15.1" }])) // server_version
      .mockImplementationOnce(async () => jsonResponse([{ version: 1001 }])) // live version
      .mockImplementationOnce(async () => jsonResponse([{ version: 1001 }])) // drift check
      .mockImplementationOnce(async () => jsonResponse([])) // apply 002
      .mockImplementationOnce(async () => jsonResponse([])); // schema readback returns no rows

    let thrown: unknown;
    try {
      await runApplyForTest({
        target: "production",
        authority: "section-9b",
        expectedManifestSha256: manifest.digest,
        directory,
        runRoot,
        readSecret: () => "fake-value",
        loadReceipt: async () => ({ runId: "test-run-id-00000001", ageMinutes: 2 }),
      });
    } catch (error) {
      thrown = error;
    }
    expect((thrown as MigrationExecutorError).code).toBe("apply_migration_failed");
    expect(((thrown as { cause?: { code?: string } }).cause ?? {}).code).toBe("readback_missing");
    expect(fetchSpy).toHaveBeenCalledTimes(5);

    const ledgerContent = await readFile(join(runRoot, "migration-ledger.jsonl"), "utf8");
    const lines = ledgerContent.trim().split("\n").map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ filename: "002_step.sql", outcome: "readback_missing" });
  });

  it("refuses to continue when the partner_ordered_migrations readback row is missing after insert", async () => {
    const { directory, manifest } = await isolatedManifest(3); // declares 1001, 1002; live=1001 -> plan=[002]
    const runRoot = await temporaryRunRoot();

    fetchSpy
      .mockImplementationOnce(async () => jsonResponse([{ server_version: "15.1" }])) // server_version
      .mockImplementationOnce(async () => jsonResponse([{ version: 1001 }])) // live version
      .mockImplementationOnce(async () => jsonResponse([{ version: 1001 }])) // drift check
      .mockImplementationOnce(async () => jsonResponse([])) // apply 002
      .mockImplementationOnce(async () => jsonResponse([{ version: 1002 }])) // schema readback ok
      .mockImplementationOnce(async () => jsonResponse([])) // ordered insert
      .mockImplementationOnce(async () => jsonResponse([])); // ordered readback returns no rows

    let thrown: unknown;
    try {
      await runApplyForTest({
        target: "production",
        authority: "section-9b",
        expectedManifestSha256: manifest.digest,
        directory,
        runRoot,
        readSecret: () => "fake-value",
        loadReceipt: async () => ({ runId: "test-run-id-00000001", ageMinutes: 2 }),
      });
    } catch (error) {
      thrown = error;
    }
    expect((thrown as MigrationExecutorError).code).toBe("apply_migration_failed");
    expect(((thrown as { cause?: { code?: string } }).cause ?? {}).code).toBe("ordered_ledger_missing");
    expect(fetchSpy).toHaveBeenCalledTimes(7);

    const ledgerContent = await readFile(join(runRoot, "migration-ledger.jsonl"), "utf8");
    const lines = ledgerContent.trim().split("\n").map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ filename: "002_step.sql", outcome: "ordered_ledger_missing" });
  });

  it("refuses to continue when the live version drifts between two migrations (no cross-request lock)", async () => {
    const { directory, manifest } = await isolatedManifest(4); // declares 1001, 1002, 1003; live=1001 -> plan=[002,003]
    const runRoot = await temporaryRunRoot();

    fetchSpy
      .mockImplementationOnce(async () => jsonResponse([{ server_version: "15.1" }])) // server_version
      .mockImplementationOnce(async () => jsonResponse([{ version: 1001 }])) // live version
      .mockImplementationOnce(async () => jsonResponse([{ version: 1001 }])) // drift check for 002 (matches)
      .mockImplementationOnce(async () => jsonResponse([])) // apply body 002
      .mockImplementationOnce(async () => jsonResponse([{ version: 1002 }])) // schema readback 002
      .mockImplementationOnce(async () => jsonResponse([])) // ordered insert 002
      .mockImplementationOnce(async () => jsonResponse([{ filename: "002_step.sql" }])) // ordered readback 002
      .mockImplementationOnce(async () => jsonResponse([{ version: 9999 }])); // drift check for 003: unexpected

    let thrown: unknown;
    try {
      await runApplyForTest({
        target: "production",
        authority: "section-9b",
        expectedManifestSha256: manifest.digest,
        directory,
        runRoot,
        readSecret: () => "fake-value",
        loadReceipt: async () => ({ runId: "test-run-id-00000001", ageMinutes: 2 }),
      });
    } catch (error) {
      thrown = error;
    }
    expect((thrown as MigrationExecutorError).code).toBe("apply_migration_failed");
    expect(((thrown as { cause?: { code?: string } }).cause ?? {}).code).toBe("version_drift");
    // 8 calls total: no query was ever sent to apply migration 003's body.
    expect(fetchSpy).toHaveBeenCalledTimes(8);

    const ledgerContent = await readFile(join(runRoot, "migration-ledger.jsonl"), "utf8");
    const lines = ledgerContent.trim().split("\n").map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatchObject({ filename: "002_step.sql", outcome: "applied" });
    expect(lines[1]).toMatchObject({ filename: "003_step.sql", outcome: "version_drift" });
  });

  it("stops with checksum_drift when a planned file's bytes change on disk mid-run (TOCTOU)", async () => {
    const { directory, manifest } = await isolatedManifest(3); // declares 1001, 1002; live=1001 -> plan=[002]
    const runRoot = await temporaryRunRoot();

    // The top-level digest check at the start of runApply already re-reads
    // every file, so corrupting a file *before* runApply starts would be
    // caught there as manifest_digest_mismatch, never reaching the per-
    // migration recheck. To exercise that recheck (the defense against a
    // file changing on disk *during* a run that has already passed the
    // digest gate), corrupt the file as a side effect of the pre-flight live
    // version query, which happens after the digest check but before the
    // loop's own checksum recheck for this migration.
    fetchSpy
      .mockImplementationOnce(async () => jsonResponse([{ server_version: "15.1" }])) // server_version
      .mockImplementationOnce(async () => {
        await writeFile(join(directory, "002_step.sql"), "BEGIN;\n-- tampered mid-run\nCOMMIT;\n", "utf8");
        return jsonResponse([{ version: 1001 }]);
      }); // live version (corrupts the file as a side effect)

    let thrown: unknown;
    try {
      await runApplyForTest({
        target: "production",
        authority: "section-9b",
        expectedManifestSha256: manifest.digest,
        directory,
        runRoot,
        readSecret: () => "fake-value",
        loadReceipt: async () => ({ runId: "test-run-id-00000001", ageMinutes: 2 }),
      });
    } catch (error) {
      thrown = error;
    }
    expect((thrown as MigrationExecutorError).code).toBe("apply_migration_failed");
    expect(((thrown as { cause?: { code?: string } }).cause ?? {}).code).toBe("checksum_drift");
    // Only the two pre-flight queries: the checksum recheck is local and
    // fails before any further network call (drift check or apply body).
    expect(fetchSpy).toHaveBeenCalledTimes(2);

    const ledgerContent = await readFile(join(runRoot, "migration-ledger.jsonl"), "utf8");
    const lines = ledgerContent.trim().split("\n").map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ filename: "002_step.sql", outcome: "checksum_drift" });
  });

  it("refuses an apply --run-root outside /private/tmp", async () => {
    const { directory, manifest } = await isolatedManifest(2);
    fetchSpy
      .mockImplementationOnce(async () => jsonResponse([{ server_version: "15.1" }]))
      .mockImplementationOnce(async () => jsonResponse([{ version: 1001 }]));

    await expect(
      runApplyForTest({
        target: "production",
        authority: "section-9b",
        expectedManifestSha256: manifest.digest,
        directory,
        runRoot: "/tmp/not-private-tmp",
        readSecret: () => "fake-value",
        loadReceipt: async () => ({ runId: "test-run-id-00000001", ageMinutes: 2 }),
      }),
    ).rejects.toMatchObject({ code: "run_root_invalid" });
  });

  it("refuses a missing --run-root for a real (non-dry-run) apply", async () => {
    const { directory, manifest } = await isolatedManifest(2);
    fetchSpy
      .mockImplementationOnce(async () => jsonResponse([{ server_version: "15.1" }]))
      .mockImplementationOnce(async () => jsonResponse([{ version: 1001 }]));

    await expect(
      runApplyForTest({
        target: "production",
        authority: "section-9b",
        expectedManifestSha256: manifest.digest,
        directory,
        runRoot: null,
        readSecret: () => "fake-value",
        loadReceipt: async () => ({ runId: "test-run-id-00000001", ageMinutes: 2 }),
      }),
    ).rejects.toMatchObject({ code: "run_root_required" });
  });
});
describe("Supabase Management API migration executor: redaction", () => {
  it("redacts a bearer token, a Supabase token, a Postgres URL, and a JWT-shaped string", () => {
    const input =
      "failed calling Authorization: Bearer abc.DEF-123_xyz using sbp_verysecrettokenvalue and postgres://user:pass@host:5432/db " +
      "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dGVzdHNpZ25hdHVyZQ";
    const output = redactSecretsForTest(input);
    expect(output).not.toMatch(/Bearer\s+\S+/);
    expect(output).not.toContain("sbp_verysecrettokenvalue");
    expect(output).not.toContain("postgres://");
    expect(output).not.toMatch(/eyJ[A-Za-z0-9_-]{10,}\./);
  });

  it("leaves ordinary error text untouched", () => {
    expect(redactSecretsForTest("relation partner_schema_migrations does not exist")).toBe(
      "relation partner_schema_migrations does not exist",
    );
  });
});

describe("Supabase Management API migration executor: self-test", () => {
  it("rejects a corrupted checksum and a duplicated ordinal", async () => {
    const { logger } = silentLogger();
    const result = await runSelfTestForTest({ logger });
    expect(result.corruptedChecksumRejected).toBe(true);
    expect(result.duplicatedOrdinalRejected).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe("Supabase Management API migration executor: argument parsing", () => {
  it("accepts --prepare alone", () => {
    expect(parseExecutorArgsForTest(["--prepare"])).toMatchObject({ mode: "prepare" });
  });

  it("accepts a fully specified --apply", () => {
    const digest = "a".repeat(64);
    expect(
      parseExecutorArgsForTest([
        "--apply",
        "--target=production",
        "--authority=section-9b",
        `--expected-manifest-sha256=${digest}`,
        "--backup-receipt=/private/tmp/receipt.json",
        "--run-root=/private/tmp/run-root",
      ]),
    ).toMatchObject({
      mode: "apply",
      target: "production",
      authority: "section-9b",
      expectedManifestSha256: digest,
      backupReceiptPath: "/private/tmp/receipt.json",
      runRoot: "/private/tmp/run-root",
    });
  });

  it("accepts --apply --dry-run --dry-run-skip-receipt together", () => {
    expect(parseExecutorArgsForTest(["--apply", "--dry-run", "--dry-run-skip-receipt"])).toMatchObject({
      mode: "apply",
      dryRun: true,
      dryRunSkipReceipt: true,
    });
  });

  it("accepts --self-test alone", () => {
    expect(parseExecutorArgsForTest(["--self-test"])).toMatchObject({ mode: "self-test" });
  });

  it("rejects zero modes", () => {
    expect(() => parseExecutorArgsForTest([])).toThrow(MigrationExecutorError);
  });

  it("rejects more than one mode", () => {
    expect(() => parseExecutorArgsForTest(["--prepare", "--apply"])).toThrow(MigrationExecutorError);
  });

  it("rejects --target or --authority on a non-apply mode", () => {
    expect(() => parseExecutorArgsForTest(["--prepare", "--target=production"])).toThrow(MigrationExecutorError);
    expect(() => parseExecutorArgsForTest(["--self-test", "--authority=section-9b"])).toThrow(MigrationExecutorError);
  });

  it("rejects --backup-receipt or --run-root on a non-apply mode", () => {
    expect(() => parseExecutorArgsForTest(["--prepare", "--backup-receipt=/private/tmp/r.json"])).toThrow(MigrationExecutorError);
    expect(() => parseExecutorArgsForTest(["--self-test", "--run-root=/private/tmp/root"])).toThrow(MigrationExecutorError);
  });

  it("rejects --dry-run-skip-receipt without --dry-run", () => {
    expect(() => parseExecutorArgsForTest(["--apply", "--dry-run-skip-receipt"])).toThrow(MigrationExecutorError);
  });

  it("rejects --expected-manifest-sha256 on --self-test", () => {
    expect(() => parseExecutorArgsForTest(["--self-test", `--expected-manifest-sha256=${"a".repeat(64)}`])).toThrow(
      MigrationExecutorError,
    );
  });

  it("rejects an unknown option", () => {
    expect(() => parseExecutorArgsForTest(["--prepare", "--bogus"])).toThrow(MigrationExecutorError);
  });

  it("rejects a duplicated flag", () => {
    expect(() => parseExecutorArgsForTest(["--apply", "--target=production", "--target=production"])).toThrow(
      MigrationExecutorError,
    );
    expect(() => parseExecutorArgsForTest(["--apply", "--dry-run", "--dry-run"])).toThrow(MigrationExecutorError);
  });
});

describe("Supabase Management API migration executor: error formatting", () => {
  it("formats a MigrationExecutorError as its own (already redacted) message", () => {
    const error = new MigrationExecutorError("Apply requires all of --target=production.", "apply_flags_missing");
    expect(formatExecutorError(error)).toBe("Apply requires all of --target=production.");
  });

  it("redacts a secret-looking string even if it reached an error message", () => {
    const error = new MigrationExecutorError("failed using Authorization: Bearer abc123token", "apply_migration_failed");
    expect(formatExecutorError(error)).not.toContain("abc123token");
  });

  it("formats an unknown error with a safe fallback", () => {
    expect(formatExecutorError(new Error("unexpected"))).toBe(
      "Supabase Management API migration executor failed before completion.",
    );
  });
});

describe("Supabase Management API migration executor: Keychain reader", () => {
  it("returns null for an item that does not exist, without throwing", () => {
    const value = readKeychainSecretForTest(
      "lv-zion-app-self-test-nonexistent-service",
      "SELF_TEST_NONEXISTENT_ACCOUNT_9a2",
    );
    expect(value).toBeNull();
  });
});

describe("Supabase Management API migration executor: no secrets or connection strings in output", () => {
  it("never prints a secret or connection string in prepare output", async () => {
    const digest = await realDigest();
    const { logger, lines } = silentLogger();
    await runPrepareForTest({ expectedManifestSha256: digest, logger });
    for (const line of lines) {
      expect(line.toLowerCase()).not.toContain("postgres://");
      expect(line.toLowerCase()).not.toContain("postgresql://");
      expect(line).not.toContain("DATABASE_URL");
    }
  });

  it("never reads the Supabase project reference or access token from process.env or a repository file", async () => {
    const source = await readFile(SCRIPT_PATH, "utf8");
    expect(source).not.toMatch(/process\.env\.SUPABASE/);
    expect(source).not.toMatch(/process\.env\[["']SUPABASE/);
    expect(source).not.toMatch(/dotenv|readFileSync\(["'`]\.env/);
    expect(source).toContain("find-generic-password");
    expect(source).toContain(".supabase");
  });

  it("uses the documented Supabase Management API URL shape", () => {
    expect(SUPABASE_MANAGEMENT_API_BASE_URL).toBe("https://api.supabase.com/v1/projects");
  });
});
