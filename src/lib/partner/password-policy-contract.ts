/**
 * The password contract is deliberately independent from the blocklist
 * loader. It can be used by request validation without loading any asset.
 */

export const PASSWORD_POLICY = Object.freeze({
  minimumScalarValues: 15,
  maximumScalarValues: 128,
  normalizationAlgorithm: "NFC(lowercase(NFC(original)))",
  blocklistDomain: "lv-zion-password-blocklist-v1\u0000",
  blocklistDomainVersion: "v1",
  blocklistDigestBytes: 32,
});

export const PASSWORD_BLOCKLIST_ASSET = Object.freeze({
  fileName: "password-blocklist.sha256.bin",
  metadataFileName: "password-blocklist.meta.json",
  digestBytes: PASSWORD_POLICY.blocklistDigestBytes,
  sortOrder: "ascending-bytewise-lexicographic",
});

export const PASSWORD_BLOCKLIST_PROVENANCE = Object.freeze({
  sourceTag: "SecLists",
  sourceRepo: "https://github.com/danielmiessler/SecLists",
  sourcePath: "Passwords/Common-Credentials/10-million-password-list-top-100000.txt",
  sourceCommit: "f0ab72480bfda61feaa9131f6ef2f08a0dea78d6",
  sourceUrl:
    "https://raw.githubusercontent.com/danielmiessler/SecLists/f0ab72480bfda61feaa9131f6ef2f08a0dea78d6/Passwords/Common-Credentials/10-million-password-list-top-100000.txt",
  rawSha256: "e30e15faecc8db2d3181c3126e3b2c0cd5c187af10a5e4e83babfa157edab188",
  licensePath: "LICENSE",
  licenseUrl:
    "https://raw.githubusercontent.com/danielmiessler/SecLists/f0ab72480bfda61feaa9131f6ef2f08a0dea78d6/LICENSE",
  licenseSha256: "3dbdc93d5f8829de0941744841730a09c106d0732e5ae0e98ca1d77be7ded66c",
  fetchedDate: "2026-08-30",
  generatorVersion: "1.0.0",
});

export type PasswordLengthFailureCode =
  | "invalid_type"
  | "unpaired_surrogate"
  | "too_short"
  | "too_long";

export interface PasswordLengthAccepted {
  readonly valid: true;
  readonly scalarCount: number;
}

export interface PasswordLengthRejected {
  readonly valid: false;
  readonly code: PasswordLengthFailureCode;
  readonly reason: PasswordLengthFailureCode;
  readonly scalarCount?: number;
}

export type PasswordLengthResult = PasswordLengthAccepted | PasswordLengthRejected;

/**
 * Returns true only for strings made entirely of Unicode scalar values.
 * JavaScript strings may contain an unpaired UTF-16 surrogate, which must be
 * rejected before the password length is counted.
 */
export function isWellFormedUnicodeScalarString(value: unknown): value is string {
  if (typeof value !== "string") {
    return false;
  }

  for (let index = 0; index < value.length; index += 1) {
    const codeUnit = value.charCodeAt(index);
    if (codeUnit >= 0xd800 && codeUnit <= 0xdbff) {
      if (index + 1 >= value.length) {
        return false;
      }
      const nextCodeUnit = value.charCodeAt(index + 1);
      if (nextCodeUnit < 0xdc00 || nextCodeUnit > 0xdfff) {
        return false;
      }
      index += 1;
      continue;
    }

    if (codeUnit >= 0xdc00 && codeUnit <= 0xdfff) {
      return false;
    }
  }

  return true;
}

/** Count Unicode scalar values, after rejecting malformed UTF-16. */
export function countUnicodeScalars(password: string): number {
  if (!isWellFormedUnicodeScalarString(password)) {
    throw new RangeError("Password contains an unpaired UTF-16 surrogate.");
  }
  return Array.from(password).length;
}

/**
 * Derive the temporary value used only for whole-secret blocklist screening.
 * The original password must be retained by the caller for later hashing.
 */
export function normalizePasswordForScreening(password: string): string {
  if (!isWellFormedUnicodeScalarString(password)) {
    throw new RangeError("Password contains an unpaired UTF-16 surrogate.");
  }
  return password.normalize("NFC").toLowerCase().normalize("NFC");
}

export function validateNewPasswordLength(value: unknown): PasswordLengthResult {
  if (typeof value !== "string") {
    return {
      valid: false,
      code: "invalid_type",
      reason: "invalid_type",
    };
  }

  if (!isWellFormedUnicodeScalarString(value)) {
    return {
      valid: false,
      code: "unpaired_surrogate",
      reason: "unpaired_surrogate",
    };
  }

  const scalarCount = Array.from(value).length;
  if (scalarCount < PASSWORD_POLICY.minimumScalarValues) {
    return {
      valid: false,
      code: "too_short",
      reason: "too_short",
      scalarCount,
    };
  }

  if (scalarCount > PASSWORD_POLICY.maximumScalarValues) {
    return {
      valid: false,
      code: "too_long",
      reason: "too_long",
      scalarCount,
    };
  }

  return { valid: true, scalarCount };
}

export const countPasswordScalars = countUnicodeScalars;
export const normalizeForBlocklist = normalizePasswordForScreening;
