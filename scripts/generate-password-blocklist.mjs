import { createHash, randomBytes } from "node:crypto";
import {
  chmodSync,
  closeSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const GENERATOR_VERSION = "1.0.0";
export const DIGEST_BYTES = 32;
export const HASH_DOMAIN = "lv-zion-password-blocklist-v1\u0000";
export const NORMALIZATION_ALGORITHM = "NFC(lowercase(NFC(original)))";

/** @type {{
 * sourceTag: string,
 * sourceRepo: string,
 * sourcePath: string,
 * sourceCommit: string,
 * sourceUrl: string,
 * rawSha256: string,
 * licensePath: string,
 * licenseUrl: string,
 * licenseSha256: string,
 * fetchedDate: string,
 * generatorVersion: string,
 * }} */
export const PROVENANCE = Object.freeze({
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
  generatorVersion: GENERATOR_VERSION,
});

const PROJECT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_OUTPUT_PATH = resolve(
  PROJECT_ROOT,
  "src/lib/partner/password-blocklist.sha256.bin",
);
const DEFAULT_METADATA_PATH = resolve(
  PROJECT_ROOT,
  "src/lib/partner/password-blocklist.meta.json",
);

export function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

function isWellFormedUnicodeScalarString(value) {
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

export function normalizeForBlocklist(value) {
  if (typeof value !== "string" || !isWellFormedUnicodeScalarString(value)) {
    throw new Error("The source contains malformed Unicode.");
  }
  return value.normalize("NFC").toLowerCase().normalize("NFC");
}

function hashNormalizedValue(normalizedValue) {
  return createHash("sha256")
    .update(HASH_DOMAIN, "utf8")
    .update(normalizedValue, "utf8")
    .digest();
}

function linesFromSource(sourceBytes) {
  const sourceText = sourceBytes.toString("utf8");
  if (!Buffer.from(sourceText, "utf8").equals(sourceBytes)) {
    throw new Error("The source is not valid UTF-8.");
  }

  const lines = sourceText.split("\n");
  if (lines.at(-1) === "") {
    lines.pop();
  }
  return lines.map((line) => (line.endsWith("\r") ? line.slice(0, -1) : line));
}

function assertExpectedSha256(bytes, expected, label) {
  const actual = sha256(bytes);
  if (actual !== expected) {
    throw new Error(`${label} SHA-256 does not match the pinned value.`);
  }
}

function assertProvenance(provenance) {
  if (
    !/^[0-9a-f]{40}$/.test(provenance.sourceCommit) ||
    !/^https:\/\/raw\.githubusercontent\.com\//.test(provenance.sourceUrl) ||
    provenance.sourceUrl.includes("/main/") ||
    provenance.sourceUrl.includes("/master/") ||
    provenance.generatorVersion !== GENERATOR_VERSION
  ) {
    throw new Error("The password source provenance is not pinned.");
  }
}

/**
 * Build deterministic artifacts from already-fetched source bytes.
 *
 * The default expected hashes are the pinned SecLists values. The optional
 * expected values exist only so tests can exercise deterministic generation
 * with a small synthetic input without storing a plaintext password corpus.
 */
export function generatePasswordBlocklistArtifacts({
  sourceBytes,
  licenseBytes,
  expectedRawSha256 = String(PROVENANCE.rawSha256),
  expectedLicenseSha256 = String(PROVENANCE.licenseSha256),
  provenance = PROVENANCE,
  generationCommand = "node scripts/generate-password-blocklist.mjs --source <verified-pinned-source> --license <verified-pinned-license>",
}) {
  if (!Buffer.isBuffer(sourceBytes) || !Buffer.isBuffer(licenseBytes)) {
    throw new Error("Source and license inputs must be byte buffers.");
  }
  assertProvenance(provenance);
  assertExpectedSha256(sourceBytes, expectedRawSha256, "Source");
  assertExpectedSha256(licenseBytes, expectedLicenseSha256, "License");

  const lines = linesFromSource(sourceBytes);
  const normalizedValues = new Set();
  for (const line of lines) {
    normalizedValues.add(normalizeForBlocklist(line));
  }

  const digests = [...normalizedValues]
    .map(hashNormalizedValue)
    .sort(Buffer.compare);
  const binary = Buffer.concat(digests);
  const metadata = {
    metadataVersion: 1,
    assetFileName: "password-blocklist.sha256.bin",
    digestBytes: DIGEST_BYTES,
    hashAlgorithm: "SHA-256",
    sortOrder: "ascending-bytewise-lexicographic",
    outputFormat: "concatenated-fixed-width-digests",
    hashDomain: HASH_DOMAIN,
    domainVersion: "v1",
    normalizationAlgorithm: NORMALIZATION_ALGORITHM,
    sourceTag: provenance.sourceTag,
    sourceRepo: provenance.sourceRepo,
    sourcePath: provenance.sourcePath,
    sourceCommit: provenance.sourceCommit,
    sourceUrl: provenance.sourceUrl,
    rawSha256: expectedRawSha256,
    licensePath: provenance.licensePath,
    licenseUrl: provenance.licenseUrl,
    licenseSha256: expectedLicenseSha256,
    fetchedDate: provenance.fetchedDate,
    generatorVersion: provenance.generatorVersion,
    inputLineCount: lines.length,
    uniqueNormalizedCount: normalizedValues.size,
    outputCount: digests.length,
    binarySha256: sha256(binary),
    generationCommand,
  };

  return {
    binary,
    metadata,
    metadataText: `${JSON.stringify(metadata, null, 2)}\n`,
  };
}

function atomicWrite(filePath, bytes) {
  const directory = dirname(filePath);
  mkdirSync(directory, { recursive: true });
  const temporaryPath = `${filePath}.tmp-${process.pid}-${randomBytes(8).toString("hex")}`;
  let fileDescriptor;
  try {
    fileDescriptor = openSync(temporaryPath, "wx", 0o600);
    writeFileSync(fileDescriptor, bytes);
    fsyncSync(fileDescriptor);
    closeSync(fileDescriptor);
    fileDescriptor = undefined;
    chmodSync(temporaryPath, 0o644);
    renameSync(temporaryPath, filePath);
  } catch (error) {
    if (fileDescriptor !== undefined) {
      closeSync(fileDescriptor);
    }
    try {
      unlinkSync(temporaryPath);
    } catch {
      // There may be no temporary file when opening the path failed.
    }
    throw error;
  }
}

function optionValue(argv, index, name) {
  const argument = argv[index];
  if (argument === name) {
    const value = argv[index + 1];
    if (!value || value.startsWith("--")) {
      throw new Error(`${name} requires a value.`);
    }
    return { value, nextIndex: index + 1 };
  }
  const prefix = `${name}=`;
  if (argument.startsWith(prefix)) {
    const value = argument.slice(prefix.length);
    if (!value) {
      throw new Error(`${name} requires a value.`);
    }
    return { value, nextIndex: index };
  }
  return undefined;
}

export function parseArguments(argv) {
  const options = {
    sourcePath: undefined,
    licensePath: undefined,
    outputPath: DEFAULT_OUTPUT_PATH,
    metadataPath: DEFAULT_METADATA_PATH,
    generationCommand: undefined,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const optionsToRead = [
      ["--source", "sourcePath"],
      ["--license", "licensePath"],
      ["--output", "outputPath"],
      ["--metadata", "metadataPath"],
      ["--generation-command", "generationCommand"],
    ];
    let matched = false;
    for (const [name, key] of optionsToRead) {
      const parsed = optionValue(argv, index, name);
      if (parsed) {
        options[key] = parsed.value;
        index = parsed.nextIndex;
        matched = true;
        break;
      }
    }
    if (!matched) {
      throw new Error(`Unknown argument: ${argv[index]}`);
    }
  }

  if (!options.sourcePath || !options.licensePath) {
    throw new Error("Both --source and --license are required.");
  }
  return options;
}

export function main(argv = process.argv.slice(2)) {
  const options = parseArguments(argv);
  const sourcePath = resolve(options.sourcePath);
  const licensePath = resolve(options.licensePath);
  const outputPath = resolve(options.outputPath);
  const metadataPath = resolve(options.metadataPath);
  const generationCommand =
    options.generationCommand ??
    `node scripts/generate-password-blocklist.mjs --source ${sourcePath} --license ${licensePath}`;

  const artifacts = generatePasswordBlocklistArtifacts({
    sourceBytes: readFileSync(sourcePath),
    licenseBytes: readFileSync(licensePath),
    generationCommand,
  });

  atomicWrite(outputPath, artifacts.binary);
  atomicWrite(metadataPath, Buffer.from(artifacts.metadataText, "utf8"));
  console.log(
    `Generated ${artifacts.metadata.outputCount} password screening digests (${basename(outputPath)}).`,
  );
}

const invokedPath = process.argv[1]
  ? pathToFileURL(resolve(process.argv[1])).href
  : "";
if (invokedPath === import.meta.url) {
  try {
    main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Password blocklist generation failed.");
    process.exitCode = 1;
  }
}
