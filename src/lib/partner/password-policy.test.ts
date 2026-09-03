import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { beforeEach, describe, expect, it } from "vitest";

import {
  PASSWORD_BLOCKLIST_ASSET,
  PASSWORD_BLOCKLIST_PROVENANCE,
  PASSWORD_POLICY,
  countUnicodeScalars,
  normalizePasswordForScreening,
  validateNewPasswordLength,
} from "./password-policy-contract";
import {
  DEFAULT_PASSWORD_BLOCKLIST_METADATA_PATH,
  DEFAULT_PASSWORD_BLOCKLIST_PATH,
  DEFAULT_PASSWORD_POLICY_ASSET_PATHS,
  getPasswordPolicyLoadCountForTests,
  hashPasswordForBlocklist,
  hashScreeningValue,
  isPasswordPolicyUnavailable,
  resetPasswordPolicyForTests,
  resolvePasswordPolicyAssetPaths,
  screenNewPassword,
  screenNewPasswordWithAssetForTests,
} from "./password-policy";
import {
  DIGEST_BYTES,
  GENERATOR_VERSION,
  HASH_DOMAIN,
  NORMALIZATION_ALGORITHM,
  PROVENANCE,
  generatePasswordBlocklistArtifacts,
  normalizeForBlocklist as generatorNormalizeForBlocklist,
  sha256 as generatorSha256,
} from "../../../scripts/generate-password-blocklist.mjs";

const PROJECT_ROOT = resolve(dirname(DEFAULT_PASSWORD_BLOCKLIST_PATH), "../../..");
const SIGN_IN_ROUTE_PATH = join(
  PROJECT_ROOT,
  "src/app/api/partner/auth/signin/route.ts",
);
const POLICY_SOURCE_PATH = join(
  PROJECT_ROOT,
  "src/lib/partner/password-policy.ts",
);

const safeSeed = "Jv5!mK8@xP2#qR7";

function safePassword(length: number): string {
  return safeSeed.repeat(Math.ceil(length / safeSeed.length)).slice(0, length);
}

function metadata(): Record<string, unknown> {
  return JSON.parse(readFileSync(DEFAULT_PASSWORD_BLOCKLIST_METADATA_PATH, "utf8")) as Record<
    string,
    unknown
  >;
}

describe("new password contract", () => {
  beforeEach(() => {
    resetPasswordPolicyForTests();
  });

  it.each([
    [14, "too_short", false],
    [15, "accepted", true],
    [128, "accepted", true],
    [129, "too_long", false],
  ])("enforces the %i scalar boundary", (length, code, accepted) => {
    const result = screenNewPassword(safePassword(length));
    expect(result.code).toBe(code);
    expect(result.ok).toBe(accepted);
    expect(result.scalarCount).toBe(length);
  });

  it("counts astral characters as one scalar value each", () => {
    const password = "\u{1f600}".repeat(15);
    expect(countUnicodeScalars(password)).toBe(15);
    const result = screenNewPassword(password);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.password).toBe(password);
    }
  });

  it("rejects every malformed surrogate shape before counting", () => {
    const malformed = [
      safePassword(15) + "\ud800",
      "\ud800" + "A" + safePassword(14),
      "\udfff" + safePassword(15),
    ];
    for (const password of malformed) {
      expect(validateNewPasswordLength(password)).toMatchObject({
        valid: false,
        code: "unpaired_surrogate",
      });
      expect(screenNewPassword(password).code).toBe("unpaired_surrogate");
      expect(() => generatorNormalizeForBlocklist(password)).toThrow(
        "malformed Unicode",
      );
    }
    expect(getPasswordPolicyLoadCountForTests()).toBe(0);
  });

  it("accepts a valid surrogate pair and preserves exact scalar boundaries", () => {
    const pairAtMinimum = "\ud83d\ude00" + safePassword(14);
    expect(validateNewPasswordLength(pairAtMinimum)).toMatchObject({
      valid: true,
      scalarCount: 15,
    });
    expect(validateNewPasswordLength("\ud83d\ude00".repeat(15))).toMatchObject({
      valid: true,
      scalarCount: 15,
    });
    expect(validateNewPasswordLength("\ud83d\ude00".repeat(128))).toMatchObject({
      valid: true,
      scalarCount: 128,
    });
    expect(() => generatorNormalizeForBlocklist(pairAtMinimum)).not.toThrow();
  });

  it("uses NFC plus lowercase NFC only for the temporary screening value", () => {
    const decomposed = "E\u0301" + safePassword(14);
    const composed = "\u00e9" + safePassword(14);
    expect(normalizePasswordForScreening(decomposed)).toBe(
      normalizePasswordForScreening(composed),
    );
    expect(normalizePasswordForScreening("A".repeat(15))).toBe("a".repeat(15));

    const result = screenNewPassword(decomposed);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.password).toBe(decomposed);
      expect(result.password).not.toBe(normalizePasswordForScreening(decomposed));
    }
  });

  it("does not apply NFKC folding or trim the screening value", () => {
    const fullWidth = "Ａ".repeat(15);
    expect(normalizePasswordForScreening(fullWidth)).toBe("ａ".repeat(15));
    expect(normalizePasswordForScreening(" passwordpassword ")).toBe(
      " passwordpassword ",
    );
    expect(normalizePasswordForScreening(fullWidth)).not.toBe("a".repeat(15));
  });

  it("hashes the screening value with the exact domain prefix", () => {
    const normalized = normalizePasswordForScreening(safePassword(15));
    const expected = createHash("sha256")
      .update(Buffer.from(HASH_DOMAIN, "utf8"))
      .update(Buffer.from(normalized, "utf8"))
      .digest();
    expect(hashScreeningValue(normalized)).toEqual(expected);
    expect(hashPasswordForBlocklist(safePassword(15))).toEqual(expected);
    expect(HASH_DOMAIN).toBe("lv-zion-password-blocklist-v1\u0000");
  });

  it("matches only the whole normalized secret", () => {
    const knownCorpusValue = "passwordpassword";
    expect(screenNewPassword(knownCorpusValue).code).toBe("blocklisted");
    expect(screenNewPassword(knownCorpusValue.toUpperCase()).code).toBe("blocklisted");
    expect(screenNewPassword("xpasswordpasswordx").ok).toBe(true);
    expect(screenNewPassword("Jv5!mK8@xP2#qR7").ok).toBe(true);
  });

  it("loads the default asset lazily as a singleton", () => {
    expect(getPasswordPolicyLoadCountForTests()).toBe(0);
    expect(screenNewPassword(safePassword(14)).code).toBe("too_short");
    expect(getPasswordPolicyLoadCountForTests()).toBe(0);
    screenNewPassword(safePassword(15));
    expect(getPasswordPolicyLoadCountForTests()).toBe(1);
    screenNewPassword(safePassword(16));
    expect(getPasswordPolicyLoadCountForTests()).toBe(1);
  });

  it("fails closed with a typed result when the asset is missing", () => {
    const missing = screenNewPasswordWithAssetForTests(safePassword(15), {
      assetPath: join(tmpdir(), "lv-zion-password-blocklist-does-not-exist.bin"),
      metadataPath: DEFAULT_PASSWORD_BLOCKLIST_METADATA_PATH,
    });
    expect(missing).toMatchObject({
      ok: false,
      valid: false,
      accepted: false,
      code: "policy_unavailable",
      reason: "policy_unavailable",
    });
    expect(isPasswordPolicyUnavailable(missing)).toBe(true);
  });

  it("fails closed when the asset bytes are corrupt", () => {
    const directory = mkdtempSync(join(tmpdir(), "lv-zion-password-policy-"));
    const corruptPath = join(directory, "password-blocklist.sha256.bin");
    const original = readFileSync(DEFAULT_PASSWORD_BLOCKLIST_PATH);
    const corrupt = Buffer.from(original);
    corrupt[0] ^= 0xff;
    writeFileSync(corruptPath, corrupt);
    try {
      const result = screenNewPasswordWithAssetForTests(safePassword(15), {
        assetPath: corruptPath,
        metadataPath: DEFAULT_PASSWORD_BLOCKLIST_METADATA_PATH,
      });
      expect(result.code).toBe("policy_unavailable");
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("resolves the asset path from source the same way the default export does", () => {
    // This is the exact pair a production bundler must never move, rename,
    // or resolve differently between Turbopack and webpack: a project-root
    // relative `path.join`, never `new URL(<pattern>, import.meta.url)`.
    // See password-policy.ts for why that idiom broke both bundlers.
    const fromSource = resolvePasswordPolicyAssetPaths(PROJECT_ROOT);
    expect(fromSource).toEqual(DEFAULT_PASSWORD_POLICY_ASSET_PATHS);
    expect(fromSource.assetPath).toBe(DEFAULT_PASSWORD_BLOCKLIST_PATH);
    expect(fromSource.metadataPath).toBe(DEFAULT_PASSWORD_BLOCKLIST_METADATA_PATH);
    expect(existsSync(fromSource.assetPath)).toBe(true);
    expect(existsSync(fromSource.metadataPath)).toBe(true);
  });

  it("resolves and screens correctly against a simulated traced-deployment layout", () => {
    // outputFileTracingIncludes in next.config.ts preserves this exact
    // project-relative path (src/lib/partner/password-blocklist.*) when a
    // traced serverless deployment copies the two files into a function's
    // own root. Simulate that root here, at a location with nothing else in
    // common with the real project, and confirm the resolver and the loader
    // both work against it with no reliance on the real project directory.
    const simulatedRoot = mkdtempSync(join(tmpdir(), "lv-zion-password-policy-build-layout-"));
    try {
      const simulatedAssetDirectory = join(simulatedRoot, "src/lib/partner");
      mkdirSync(simulatedAssetDirectory, { recursive: true });
      const simulatedPaths = resolvePasswordPolicyAssetPaths(simulatedRoot);
      writeFileSync(simulatedPaths.assetPath, readFileSync(DEFAULT_PASSWORD_BLOCKLIST_PATH));
      writeFileSync(simulatedPaths.metadataPath, readFileSync(DEFAULT_PASSWORD_BLOCKLIST_METADATA_PATH));

      expect(simulatedPaths.assetPath).toBe(
        join(simulatedRoot, "src/lib/partner/password-blocklist.sha256.bin"),
      );
      expect(simulatedPaths.metadataPath).toBe(
        join(simulatedRoot, "src/lib/partner/password-blocklist.meta.json"),
      );

      const safeResult = screenNewPasswordWithAssetForTests(safePassword(15), simulatedPaths);
      expect(safeResult.ok).toBe(true);

      const blocklistedResult = screenNewPasswordWithAssetForTests(
        "passwordpassword",
        simulatedPaths,
      );
      expect(blocklistedResult.code).toBe("blocklisted");
    } finally {
      rmSync(simulatedRoot, { recursive: true, force: true });
    }
  });
});

describe("password blocklist artifact", () => {
  it("has fixed-width strictly ordered binary records and matching metadata", () => {
    const binary = readFileSync(DEFAULT_PASSWORD_BLOCKLIST_PATH);
    const data = metadata();
    expect(binary.length).toBe(Number(data.outputCount) * DIGEST_BYTES);
    expect(binary.length % PASSWORD_BLOCKLIST_ASSET.digestBytes).toBe(0);
    expect(generatorSha256(binary)).toBe(data.binarySha256);
    for (let offset = DIGEST_BYTES; offset < binary.length; offset += DIGEST_BYTES) {
      expect(
        Buffer.compare(
          binary.subarray(offset - DIGEST_BYTES, offset),
          binary.subarray(offset, offset + DIGEST_BYTES),
        ),
      ).toBeLessThan(0);
    }
  });

  it("records pinned source provenance and the generation contract", () => {
    const data = metadata();
    expect(data).toMatchObject({
      metadataVersion: 1,
      digestBytes: 32,
      hashAlgorithm: "SHA-256",
      hashDomain: PASSWORD_POLICY.blocklistDomain,
      domainVersion: PASSWORD_POLICY.blocklistDomainVersion,
      normalizationAlgorithm: NORMALIZATION_ALGORITHM,
      sourceTag: "SecLists",
      sourceRepo: PASSWORD_BLOCKLIST_PROVENANCE.sourceRepo,
      sourcePath: PASSWORD_BLOCKLIST_PROVENANCE.sourcePath,
      sourceCommit: PASSWORD_BLOCKLIST_PROVENANCE.sourceCommit,
      rawSha256: PASSWORD_BLOCKLIST_PROVENANCE.rawSha256,
      licensePath: "LICENSE",
      licenseSha256: PASSWORD_BLOCKLIST_PROVENANCE.licenseSha256,
      fetchedDate: "2026-08-30",
      generatorVersion: GENERATOR_VERSION,
    });
    expect(String(data.sourceCommit)).toMatch(/^[0-9a-f]{40}$/);
    expect(String(data.sourceUrl)).not.toMatch(/\/(main|master)(\/|$)/);
    expect(String(data.licenseUrl)).not.toMatch(/\/(main|master)(\/|$)/);
    expect(Number(data.inputLineCount)).toBeGreaterThanOrEqual(Number(data.outputCount));
    expect(Number(data.uniqueNormalizedCount)).toBe(Number(data.outputCount));
    expect(String(data.generationCommand)).toContain("generate-password-blocklist.mjs");
  });

  it("regenerates deterministic output after verifying supplied hashes", () => {
    const sourceBytes = Buffer.from("Alpha\nalpha\nＡBC\nPasswordPassword\n", "utf8");
    const licenseBytes = Buffer.from("synthetic license\n", "utf8");
    const rawSha256 = generatorSha256(sourceBytes);
    const licenseSha256 = generatorSha256(licenseBytes);
    const provenance = {
      ...PROVENANCE,
      rawSha256,
      licenseSha256,
    };
    const options = {
      sourceBytes,
      licenseBytes,
      expectedRawSha256: rawSha256,
      expectedLicenseSha256: licenseSha256,
      provenance,
      generationCommand: "node scripts/generate-password-blocklist.mjs --source fixture",
    };
    const first = generatePasswordBlocklistArtifacts(options);
    const second = generatePasswordBlocklistArtifacts(options);
    expect(first.binary).toEqual(second.binary);
    expect(first.metadataText).toBe(second.metadataText);
    expect(first.metadata.outputCount).toBe(3);
    expect(() =>
      generatePasswordBlocklistArtifacts({
        ...options,
        expectedRawSha256: "0".repeat(64),
      }),
    ).toThrow(/Source SHA-256/);
  });

  it("does not track or create the raw source corpus", () => {
    const tracked = execFileSync("git", ["ls-files", "-z"], {
      cwd: PROJECT_ROOT,
      encoding: "utf8",
    })
      .split("\u0000")
      .filter(Boolean);
    expect(tracked).not.toContain(PASSWORD_BLOCKLIST_PROVENANCE.sourcePath);
    expect(existsSync(join(PROJECT_ROOT, PASSWORD_BLOCKLIST_PROVENANCE.sourcePath))).toBe(false);
  });

  it("keeps the existing sign-in route independent from the new-password asset", () => {
    expect(readFileSync(SIGN_IN_ROUTE_PATH, "utf8")).not.toMatch(/password-policy/);
    expect(readFileSync(POLICY_SOURCE_PATH, "utf8").startsWith('import "server-only";')).toBe(true);
  });
});
