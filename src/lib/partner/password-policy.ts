import "server-only";

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import {
  PASSWORD_BLOCKLIST_ASSET,
  PASSWORD_BLOCKLIST_PROVENANCE,
  PASSWORD_POLICY,
  normalizePasswordForScreening,
  validateNewPasswordLength,
  type PasswordLengthResult,
} from "./password-policy-contract";

export const DEFAULT_PASSWORD_BLOCKLIST_PATH = fileURLToPath(
  new URL(`./${PASSWORD_BLOCKLIST_ASSET.fileName}`, import.meta.url),
);

export const DEFAULT_PASSWORD_BLOCKLIST_METADATA_PATH = fileURLToPath(
  new URL(`./${PASSWORD_BLOCKLIST_ASSET.metadataFileName}`, import.meta.url),
);

export interface PasswordPolicyAssetPaths {
  readonly assetPath: string;
  readonly metadataPath: string;
}

export const DEFAULT_PASSWORD_POLICY_ASSET_PATHS: PasswordPolicyAssetPaths = Object.freeze({
  assetPath: DEFAULT_PASSWORD_BLOCKLIST_PATH,
  metadataPath: DEFAULT_PASSWORD_BLOCKLIST_METADATA_PATH,
});

export interface PasswordBlocklistMetadata {
  readonly metadataVersion: 1;
  readonly assetFileName: string;
  readonly digestBytes: 32;
  readonly hashAlgorithm: "SHA-256";
  readonly sortOrder: "ascending-bytewise-lexicographic";
  readonly outputFormat: "concatenated-fixed-width-digests";
  readonly hashDomain: string;
  readonly domainVersion: "v1";
  readonly normalizationAlgorithm: "NFC(lowercase(NFC(original)))";
  readonly sourceTag: "SecLists";
  readonly sourceRepo: string;
  readonly sourcePath: string;
  readonly sourceCommit: string;
  readonly sourceUrl: string;
  readonly rawSha256: string;
  readonly licensePath: string;
  readonly licenseUrl: string;
  readonly licenseSha256: string;
  readonly fetchedDate: "2026-08-30";
  readonly generatorVersion: "1.0.0";
  readonly inputLineCount: number;
  readonly uniqueNormalizedCount: number;
  readonly outputCount: number;
  readonly binarySha256: string;
  readonly generationCommand: string;
}

export type PasswordPolicyFailureCode =
  | "invalid_type"
  | "unpaired_surrogate"
  | "too_short"
  | "too_long"
  | "blocklisted"
  | "policy_unavailable";

export interface PasswordPolicyAcceptedResult {
  readonly ok: true;
  readonly valid: true;
  readonly accepted: true;
  readonly code: "accepted";
  readonly password: string;
  readonly scalarCount: number;
}

export interface PasswordPolicyRejectedResult {
  readonly ok: false;
  readonly valid: false;
  readonly accepted: false;
  readonly code: PasswordPolicyFailureCode;
  readonly reason: PasswordPolicyFailureCode;
  readonly scalarCount?: number;
}

export type PasswordPolicyResult =
  | PasswordPolicyAcceptedResult
  | PasswordPolicyRejectedResult;

export class PasswordPolicyUnavailableError extends Error {
  readonly code = "password_policy_unavailable" as const;

  constructor() {
    super("Password screening is temporarily unavailable.");
    this.name = "PasswordPolicyUnavailableError";
  }
}

interface LoadedPasswordBlocklist {
  readonly hashes: Buffer;
  readonly metadata: PasswordBlocklistMetadata;
}

let singleton: LoadedPasswordBlocklist | PasswordPolicyUnavailableError | undefined;
let singletonLoadCount = 0;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isLowerHex(value: unknown, length: number): value is string {
  return typeof value === "string" && new RegExp(`^[0-9a-f]{${length}}$`).test(value);
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function parseMetadata(metadataText: string): PasswordBlocklistMetadata {
  let parsed: unknown;
  try {
    parsed = JSON.parse(metadataText);
  } catch {
    throw new PasswordPolicyUnavailableError();
  }

  if (!isRecord(parsed)) {
    throw new PasswordPolicyUnavailableError();
  }

  const metadata = parsed;
  const expectedSource = PASSWORD_BLOCKLIST_PROVENANCE;
  if (
    metadata.metadataVersion !== 1 ||
    metadata.assetFileName !== PASSWORD_BLOCKLIST_ASSET.fileName ||
    metadata.digestBytes !== PASSWORD_BLOCKLIST_ASSET.digestBytes ||
    metadata.hashAlgorithm !== "SHA-256" ||
    metadata.sortOrder !== PASSWORD_BLOCKLIST_ASSET.sortOrder ||
    metadata.outputFormat !== "concatenated-fixed-width-digests" ||
    metadata.hashDomain !== PASSWORD_POLICY.blocklistDomain ||
    metadata.domainVersion !== PASSWORD_POLICY.blocklistDomainVersion ||
    metadata.normalizationAlgorithm !== PASSWORD_POLICY.normalizationAlgorithm ||
    metadata.sourceTag !== expectedSource.sourceTag ||
    metadata.sourceRepo !== expectedSource.sourceRepo ||
    metadata.sourcePath !== expectedSource.sourcePath ||
    metadata.sourceCommit !== expectedSource.sourceCommit ||
    metadata.sourceUrl !== expectedSource.sourceUrl ||
    metadata.rawSha256 !== expectedSource.rawSha256 ||
    metadata.licensePath !== expectedSource.licensePath ||
    metadata.licenseUrl !== expectedSource.licenseUrl ||
    metadata.licenseSha256 !== expectedSource.licenseSha256 ||
    metadata.fetchedDate !== expectedSource.fetchedDate ||
    metadata.generatorVersion !== expectedSource.generatorVersion ||
    typeof metadata.generationCommand !== "string" ||
    metadata.generationCommand.length === 0 ||
    !isLowerHex(metadata.rawSha256, 64) ||
    !isLowerHex(metadata.licenseSha256, 64) ||
    !isLowerHex(metadata.binarySha256, 64) ||
    !/^[0-9a-f]{40}$/.test(metadata.sourceCommit as string) ||
    !isPositiveInteger(metadata.inputLineCount) ||
    !isPositiveInteger(metadata.uniqueNormalizedCount) ||
    !isPositiveInteger(metadata.outputCount) ||
    metadata.uniqueNormalizedCount !== metadata.outputCount ||
    metadata.uniqueNormalizedCount > metadata.inputLineCount
  ) {
    throw new PasswordPolicyUnavailableError();
  }

  return metadata as unknown as PasswordBlocklistMetadata;
}

function compareDigestAt(hashes: Buffer, index: number, digest: Buffer): number {
  const offset = index * PASSWORD_BLOCKLIST_ASSET.digestBytes;
  return Buffer.compare(hashes.subarray(offset, offset + PASSWORD_BLOCKLIST_ASSET.digestBytes), digest);
}

function validateSortedHashes(hashes: Buffer): void {
  if (
    hashes.length === 0 ||
    hashes.length % PASSWORD_BLOCKLIST_ASSET.digestBytes !== 0
  ) {
    throw new PasswordPolicyUnavailableError();
  }

  const count = hashes.length / PASSWORD_BLOCKLIST_ASSET.digestBytes;
  for (let index = 1; index < count; index += 1) {
    if (compareDigestAt(hashes, index - 1, hashes.subarray(
      index * PASSWORD_BLOCKLIST_ASSET.digestBytes,
      (index + 1) * PASSWORD_BLOCKLIST_ASSET.digestBytes,
    )) >= 0) {
      throw new PasswordPolicyUnavailableError();
    }
  }
}

function loadBlocklist(paths: PasswordPolicyAssetPaths): LoadedPasswordBlocklist {
  try {
    const metadata = parseMetadata(readFileSync(paths.metadataPath, "utf8"));
    const hashes = readFileSync(paths.assetPath);
    if (hashes.length !== metadata.outputCount * PASSWORD_BLOCKLIST_ASSET.digestBytes) {
      throw new PasswordPolicyUnavailableError();
    }

    const binarySha256 = createHash("sha256").update(hashes).digest("hex");
    if (binarySha256 !== metadata.binarySha256) {
      throw new PasswordPolicyUnavailableError();
    }
    validateSortedHashes(hashes);
    return { hashes, metadata };
  } catch (error) {
    if (error instanceof PasswordPolicyUnavailableError) {
      throw error;
    }
    throw new PasswordPolicyUnavailableError();
  }
}

function defaultBlocklist(): LoadedPasswordBlocklist | PasswordPolicyUnavailableError {
  if (singleton === undefined) {
    singletonLoadCount += 1;
    try {
      singleton = loadBlocklist(DEFAULT_PASSWORD_POLICY_ASSET_PATHS);
    } catch {
      singleton = new PasswordPolicyUnavailableError();
    }
  }
  return singleton;
}

function containsDigest(hashes: Buffer, digest: Buffer): boolean {
  let low = 0;
  let high = hashes.length / PASSWORD_BLOCKLIST_ASSET.digestBytes - 1;
  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    const comparison = compareDigestAt(hashes, middle, digest);
    if (comparison === 0) {
      return true;
    }
    if (comparison < 0) {
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  return false;
}

/** Hash a normalized screening value with the exact versioned domain. */
export function hashScreeningValue(normalizedValue: string): Buffer {
  return createHash("sha256")
    .update(PASSWORD_POLICY.blocklistDomain, "utf8")
    .update(normalizedValue, "utf8")
    .digest();
}

/** Normalize a password and hash the temporary screening value. */
export function hashPasswordForBlocklist(password: string): Buffer {
  return hashScreeningValue(normalizePasswordForScreening(password));
}

function rejected(
  code: PasswordPolicyFailureCode,
  scalarCount?: number,
): PasswordPolicyRejectedResult {
  return {
    ok: false,
    valid: false,
    accepted: false,
    code,
    reason: code,
    ...(scalarCount === undefined ? {} : { scalarCount }),
  };
}

function lengthRejection(lengthResult: Exclude<PasswordLengthResult, { valid: true }>): PasswordPolicyRejectedResult {
  return rejected(lengthResult.code, lengthResult.scalarCount);
}

function screenWithBlocklist(
  password: string,
  scalarCount: number,
  blocklist: LoadedPasswordBlocklist,
): PasswordPolicyResult {
  const normalizedValue = normalizePasswordForScreening(password);
  if (containsDigest(blocklist.hashes, hashScreeningValue(normalizedValue))) {
    return rejected("blocklisted", scalarCount);
  }
  return {
    ok: true,
    valid: true,
    accepted: true,
    code: "accepted",
    password,
    scalarCount,
  };
}

/**
 * Screen a newly established password. The returned password is byte-for-byte
 * the submitted JavaScript string so a later credential hasher can use it.
 */
export function screenNewPassword(value: unknown): PasswordPolicyResult {
  const lengthResult = validateNewPasswordLength(value);
  if (!lengthResult.valid) {
    return lengthRejection(lengthResult);
  }

  const blocklist = defaultBlocklist();
  if (blocklist instanceof PasswordPolicyUnavailableError) {
    return rejected("policy_unavailable", lengthResult.scalarCount);
  }
  if (typeof value !== "string") {
    return rejected("invalid_type");
  }
  return screenWithBlocklist(value, lengthResult.scalarCount, blocklist);
}

export const checkNewPassword = screenNewPassword;
export const validateNewPassword = screenNewPassword;

/**
 * Test-only loader entry point. Production callers use screenNewPassword so
 * the default asset remains a lazy singleton and cannot be caller-selected.
 */
export function screenNewPasswordWithAssetForTests(
  value: unknown,
  paths: PasswordPolicyAssetPaths,
): PasswordPolicyResult {
  const lengthResult = validateNewPasswordLength(value);
  if (!lengthResult.valid) {
    return lengthRejection(lengthResult);
  }
  if (typeof value !== "string") {
    return rejected("invalid_type");
  }
  try {
    return screenWithBlocklist(
      value,
      lengthResult.scalarCount,
      loadBlocklist(paths),
    );
  } catch {
    return rejected("policy_unavailable", lengthResult.scalarCount);
  }
}

export function isPasswordPolicyUnavailable(
  result: PasswordPolicyResult,
): result is PasswordPolicyRejectedResult & { readonly code: "policy_unavailable" } {
  return !result.ok && result.code === "policy_unavailable";
}

/** @internal Test instrumentation, never used by runtime call sites. */
export function resetPasswordPolicyForTests(): void {
  singleton = undefined;
  singletonLoadCount = 0;
}

/** @internal Test instrumentation, never used by runtime call sites. */
export function getPasswordPolicyLoadCountForTests(): number {
  return singletonLoadCount;
}

/** @internal Test instrumentation, never used by runtime call sites. */
export function readPasswordBlocklistMetadataForTests(
  paths: PasswordPolicyAssetPaths = DEFAULT_PASSWORD_POLICY_ASSET_PATHS,
): PasswordBlocklistMetadata {
  return parseMetadata(readFileSync(paths.metadataPath, "utf8"));
}
