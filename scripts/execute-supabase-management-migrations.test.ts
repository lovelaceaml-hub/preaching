import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildPartnerMigrationManifest, loadPartnerMigrations } from "./partner-migration-manifest.mjs";
import {
  formatExecutorError,
  MigrationExecutorError,
  parseExecutorArgs,
  readKeychainSecret,
  runApply,
  runPrepare,
  runSelfTest,
  SUPABASE_MANAGEMENT_ACCESS_TOKEN_ACCOUNT,
  SUPABASE_MANAGEMENT_KEYCHAIN_SERVICE,
  SUPABASE_MANAGEMENT_PROJECT_REF_ACCOUNT,
} from "./execute-supabase-management-migrations.mjs";

const SCRIPT_PATH = fileURLToPath(new URL("./execute-supabase-management-migrations.mjs", import.meta.url));
const WRONG_BUT_WELL_FORMED_DIGEST = "0".repeat(64);
const FAKE_SECRET_VALUE = "sbp_self_test_fake_token_value_never_printed";

type Logger = { log: (message: string) => void };
type ManifestEntry = { filename: string; checksum: string; declaredSchemaVersion: number | null };
type Manifest = { formatVersion: number; migrations: ManifestEntry[]; digest: string };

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
  logger?: Logger;
  readSecret?: (service: string, account: string) => string | null;
}) => Promise<{
  manifest: Manifest;
  stoppedBeforeNetwork: boolean;
  projectRefFound: boolean;
  accessTokenFound: boolean;
}>;
const runSelfTestForTest = runSelfTest as unknown as (options?: {
  baseDirectory?: string;
  logger?: Logger;
}) => Promise<{ corruptedChecksumRejected: boolean; duplicatedOrdinalRejected: boolean }>;
const parseExecutorArgsForTest = parseExecutorArgs as unknown as (argv: string[]) => {
  mode: string;
  target: string | null;
  authority: string | null;
  expectedManifestSha256: string | null;
};
const readKeychainSecretForTest = readKeychainSecret as unknown as (service: string, account: string) => string | null;

function silentLogger() {
  const lines: string[] = [];
  return { logger: { log: (line: string) => lines.push(line) }, lines };
}

async function realDigest() {
  const migrations = await loadPartnerMigrations();
  return buildPartnerMigrationManifest(migrations).digest;
}

describe("Supabase Management API migration executor: prepare", () => {
  it("succeeds against the real migration directory with the exact expected digest", async () => {
    const digest = await realDigest();
    const { logger, lines } = silentLogger();
    const result = await runPrepareForTest({ expectedManifestSha256: digest, logger });
    expect(result.manifest.digest).toBe(digest);
    expect(lines.some((line) => line.includes("Manifest SHA-256"))).toBe(true);
    expect(lines.some((line) => line.startsWith("Target schema version:"))).toBe(true);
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
  });

  it("refuses any target other than production", async () => {
    const digest = await realDigest();
    await expect(
      runApplyForTest({ target: "staging", authority: "section-9b", expectedManifestSha256: digest }),
    ).rejects.toMatchObject({ code: "apply_flags_missing" });
  });
});

describe("Supabase Management API migration executor: apply stop-before-network", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("stops before any network call once every flag and the digest are correct", async () => {
    const digest = await realDigest();
    const fetchSpy = vi.fn(() => {
      throw new Error("execute-supabase-management-migrations must never call fetch in Section 9A.");
    });
    vi.stubGlobal("fetch", fetchSpy);

    const { logger, lines } = silentLogger();
    const result = await runApplyForTest({
      target: "production",
      authority: "section-9b",
      expectedManifestSha256: digest,
      logger,
      readSecret: () => null,
    });

    expect(result.stoppedBeforeNetwork).toBe(true);
    expect(result.projectRefFound).toBe(false);
    expect(result.accessTokenFound).toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(lines.some((line) => line.includes("Section 9B has not authorized execution"))).toBe(true);
  });

  it("reports Keychain hits without ever printing the secret value", async () => {
    const digest = await realDigest();
    const readSecret = vi.fn((service: string, account: string) => {
      expect(service).toBe(SUPABASE_MANAGEMENT_KEYCHAIN_SERVICE);
      expect([SUPABASE_MANAGEMENT_PROJECT_REF_ACCOUNT, SUPABASE_MANAGEMENT_ACCESS_TOKEN_ACCOUNT]).toContain(account);
      return FAKE_SECRET_VALUE;
    });
    const { logger, lines } = silentLogger();

    const result = await runApplyForTest({
      target: "production",
      authority: "section-9b",
      expectedManifestSha256: digest,
      logger,
      readSecret,
    });

    expect(result.projectRefFound).toBe(true);
    expect(result.accessTokenFound).toBe(true);
    expect(readSecret).toHaveBeenCalledTimes(2);
    for (const line of lines) {
      expect(line).not.toContain(FAKE_SECRET_VALUE);
      expect(line.toLowerCase()).not.toContain("postgres://");
      expect(line.toLowerCase()).not.toContain("postgresql://");
    }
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
  });
});

describe("Supabase Management API migration executor: self-test", () => {
  it("rejects a corrupted checksum and a duplicated ordinal", async () => {
    const { logger } = silentLogger();
    const result = await runSelfTestForTest({ logger });
    expect(result.corruptedChecksumRejected).toBe(true);
    expect(result.duplicatedOrdinalRejected).toBe(true);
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
      ]),
    ).toMatchObject({
      mode: "apply",
      target: "production",
      authority: "section-9b",
      expectedManifestSha256: digest,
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

  it("rejects --expected-manifest-sha256 on --self-test", () => {
    expect(() => parseExecutorArgsForTest(["--self-test", `--expected-manifest-sha256=${"a".repeat(64)}`])).toThrow(
      MigrationExecutorError,
    );
  });

  it("rejects an unknown option", () => {
    expect(() => parseExecutorArgsForTest(["--prepare", "--bogus"])).toThrow(MigrationExecutorError);
  });

  it("rejects a duplicated flag", () => {
    expect(() =>
      parseExecutorArgsForTest(["--apply", "--target=production", "--target=production"]),
    ).toThrow(MigrationExecutorError);
  });
});

describe("Supabase Management API migration executor: error formatting", () => {
  it("formats a MigrationExecutorError as its own message", () => {
    const error = new MigrationExecutorError("Apply requires all of --target=production.", "apply_flags_missing");
    expect(formatExecutorError(error)).toBe("Apply requires all of --target=production.");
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
