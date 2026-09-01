import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  DIGEST_BYTES,
  HASH_DOMAIN,
  NORMALIZATION_ALGORITHM,
  PROVENANCE,
} from "./generate-password-blocklist.mjs";

const PROJECT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ASSET_PATH = join(
  PROJECT_ROOT,
  "src/lib/partner/password-blocklist.sha256.bin",
);
const METADATA_PATH = join(
  PROJECT_ROOT,
  "src/lib/partner/password-blocklist.meta.json",
);
const POLICY_PATH = join(PROJECT_ROOT, "src/lib/partner/password-policy.ts");
const SOURCE_PATH = join(
  PROJECT_ROOT,
  "src/lib/partner/password-policy-contract.ts",
);

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isLowerHex(value, length) {
  return typeof value === "string" && new RegExp(`^[0-9a-f]{${length}}$`).test(value);
}

function fail(message) {
  throw new Error(message);
}

function readMetadata() {
  if (!existsSync(METADATA_PATH)) {
    fail("Password blocklist metadata is missing.");
  }
  let metadata;
  try {
    metadata = JSON.parse(readFileSync(METADATA_PATH, "utf8"));
  } catch {
    fail("Password blocklist metadata is not valid JSON.");
  }
  if (!isRecord(metadata)) {
    fail("Password blocklist metadata is not an object.");
  }
  return metadata;
}

function checkMetadata(metadata, binary) {
  const expected = PROVENANCE;
  const required = [
    ["metadataVersion", metadata.metadataVersion === 1],
    ["assetFileName", metadata.assetFileName === "password-blocklist.sha256.bin"],
    ["digestBytes", metadata.digestBytes === DIGEST_BYTES],
    ["hashAlgorithm", metadata.hashAlgorithm === "SHA-256"],
    ["sortOrder", metadata.sortOrder === "ascending-bytewise-lexicographic"],
    ["outputFormat", metadata.outputFormat === "concatenated-fixed-width-digests"],
    ["hashDomain", metadata.hashDomain === HASH_DOMAIN],
    ["domainVersion", metadata.domainVersion === "v1"],
    ["normalizationAlgorithm", metadata.normalizationAlgorithm === NORMALIZATION_ALGORITHM],
    ["sourceTag", metadata.sourceTag === expected.sourceTag],
    ["sourceRepo", metadata.sourceRepo === expected.sourceRepo],
    ["sourcePath", metadata.sourcePath === expected.sourcePath],
    ["sourceCommit", metadata.sourceCommit === expected.sourceCommit],
    ["sourceUrl", metadata.sourceUrl === expected.sourceUrl],
    ["rawSha256", metadata.rawSha256 === expected.rawSha256],
    ["licensePath", metadata.licensePath === expected.licensePath],
    ["licenseUrl", metadata.licenseUrl === expected.licenseUrl],
    ["licenseSha256", metadata.licenseSha256 === expected.licenseSha256],
    ["fetchedDate", metadata.fetchedDate === expected.fetchedDate],
    ["generatorVersion", metadata.generatorVersion === expected.generatorVersion],
    ["generationCommand", typeof metadata.generationCommand === "string" && metadata.generationCommand.length > 0],
    ["rawSha256 format", isLowerHex(metadata.rawSha256, 64)],
    ["licenseSha256 format", isLowerHex(metadata.licenseSha256, 64)],
    ["binarySha256 format", isLowerHex(metadata.binarySha256, 64)],
    ["sourceCommit format", typeof metadata.sourceCommit === "string" && /^[0-9a-f]{40}$/.test(metadata.sourceCommit)],
    ["inputLineCount", Number.isSafeInteger(metadata.inputLineCount) && metadata.inputLineCount > 0],
    ["uniqueNormalizedCount", Number.isSafeInteger(metadata.uniqueNormalizedCount) && metadata.uniqueNormalizedCount > 0],
    ["outputCount", Number.isSafeInteger(metadata.outputCount) && metadata.outputCount > 0],
    ["count agreement", metadata.uniqueNormalizedCount === metadata.outputCount],
    ["count bound", metadata.uniqueNormalizedCount <= metadata.inputLineCount],
    ["binarySha256 value", metadata.binarySha256 === sha256(binary)],
    ["binary length", binary.length === metadata.outputCount * DIGEST_BYTES],
  ];
  const invalid = required.find(([, valid]) => !valid);
  if (invalid) {
    fail(`Password blocklist metadata failed the ${invalid[0]} check.`);
  }
}

function checkSorted(binary) {
  if (binary.length === 0 || binary.length % DIGEST_BYTES !== 0) {
    fail("Password blocklist binary length is not a positive multiple of 32 bytes.");
  }
  for (let index = DIGEST_BYTES; index < binary.length; index += DIGEST_BYTES) {
    const previous = binary.subarray(index - DIGEST_BYTES, index);
    const current = binary.subarray(index, index + DIGEST_BYTES);
    if (Buffer.compare(previous, current) >= 0) {
      fail("Password blocklist binary digests are not strictly sorted.");
    }
  }
}

function trackedPaths() {
  try {
    return execFileSync("git", ["ls-files", "-z"], {
      cwd: PROJECT_ROOT,
      encoding: "utf8",
      maxBuffer: 4 * 1024 * 1024,
    })
      .split("\u0000")
      .filter(Boolean);
  } catch {
    fail("Could not inspect tracked paths for a raw-corpus check.");
  }
}

function checkNoRawCorpus() {
  const sourceBasename = basename(PROVENANCE.sourcePath);
  const trackedForbidden = trackedPaths().filter((filePath) => basename(filePath) === sourceBasename);
  if (trackedForbidden.length > 0) {
    fail("The raw password corpus is tracked in the repository.");
  }

  const ignoredDirectories = new Set([".git", ".next", ".claude", "node_modules", "coverage"]);
  const stack = [PROJECT_ROOT];
  while (stack.length > 0) {
    const directory = stack.pop();
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      if (ignoredDirectories.has(entry.name)) {
        continue;
      }
      const entryPath = join(directory, entry.name);
      if (entry.isDirectory()) {
        stack.push(entryPath);
        continue;
      }
      if (entry.isFile() && entry.name === sourceBasename) {
        fail("The raw password corpus exists in the project tree.");
      }
    }
  }
}

function sourceImportsAsset(source) {
  return /(?:from|import\s*\()\s*["'][^"']*password-policy["']/.test(source);
}

function checkServerBoundary() {
  if (!existsSync(POLICY_PATH) || !existsSync(SOURCE_PATH)) {
    fail("Password policy source files are missing.");
  }
  const policySource = readFileSync(POLICY_PATH, "utf8");
  if (!policySource.startsWith('import "server-only";')) {
    fail("Password policy must declare the server-only boundary.");
  }

  const authSignInPath = join(
    PROJECT_ROOT,
    "src/app/api/partner/auth/signin/route.ts",
  );
  if (existsSync(authSignInPath) && sourceImportsAsset(readFileSync(authSignInPath, "utf8"))) {
    fail("Existing password sign-in must not import the password policy asset.");
  }
}

export function checkPasswordBlocklist() {
  if (!existsSync(ASSET_PATH)) {
    fail("Password blocklist binary asset is missing.");
  }
  const binary = readFileSync(ASSET_PATH);
  const metadata = readMetadata();
  checkMetadata(metadata, binary);
  checkSorted(binary);
  checkServerBoundary();
  checkNoRawCorpus();
  return {
    outputCount: metadata.outputCount,
    inputLineCount: metadata.inputLineCount,
    binarySha256: metadata.binarySha256,
    sourceCommit: metadata.sourceCommit,
  };
}

const invokedPath = process.argv[1]
  ? pathToFileURL(resolve(process.argv[1])).href
  : "";
if (invokedPath === import.meta.url) {
  try {
    const result = checkPasswordBlocklist();
    console.log(
      `Password blocklist check passed: ${result.outputCount} digests, binary SHA-256 ${result.binarySha256}.`,
    );
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Password blocklist check failed.");
    process.exitCode = 1;
  }
}
