#!/usr/bin/env node

// Section 9A.2 tooling: a tested, non-network migration executor in front of
// the reviewed Section 9B Supabase Management API production procedure.
//
// This script never contacts a network and never opens a database
// connection. It has two real modes:
//
//   node scripts/execute-supabase-management-migrations.mjs --prepare \
//     --expected-manifest-sha256=<digest>
//
//   node scripts/execute-supabase-management-migrations.mjs --apply \
//     --target=production --authority=section-9b \
//     --expected-manifest-sha256=<digest>
//
// --prepare reads the checked-in Partner migration directory through the
// same shared validator scripts/migrate-partner.mjs and
// scripts/check-partner-migrations.mjs use (scripts/partner-migration-manifest.mjs),
// so ordered filenames, checksums, one-outer-transaction bodies, and declared
// schema versions are all checked the same way. It then compares the
// resulting manifest digest against the caller-supplied
// --expected-manifest-sha256 and prints an ordered plan (filenames,
// checksums, and the target schema version). It makes no network connection
// and needs no credentials.
//
// --apply is refused unless --target=production, --authority=section-9b, and
// a matching --expected-manifest-sha256 are ALL present. Even when every flag
// is correct, this section stops before any network call: Section 9B has not
// been implemented or authorized yet. No environment flag is ever accepted as
// an override for these three signals; see assertLocalPartnerMigrationEnvironment
// in scripts/partner-migration-manifest.mjs, reused by --prepare, and the
// flag-only design below, used by --apply.
//
// node scripts/execute-supabase-management-migrations.mjs --self-test runs
// --prepare against a temporary copy of the real migration directory with one
// deliberately corrupted checksum and one deliberately duplicated ordinal,
// and asserts both are rejected.
//
// Section 9B Keychain items (documented here and in docs/SETUP-GUIDE.md for
// the future 9B run; this script only checks whether they are present, and
// never for real unless a later, reviewed 9B change adds the actual Management
// API call):
//
//   Keychain service "lv-zion-app", account "SUPABASE_MANAGEMENT_PROJECT_REF"
//     -> the Supabase project reference (see docs/HANDOFF.md, project
//        `cvuwdlmlukepwfffpgdu`).
//   Keychain service "lv-zion-app", account "SUPABASE_MANAGEMENT_ACCESS_TOKEN"
//     -> a Supabase Management API access token scoped to that project,
//        replacing the ad hoc `~/.supabase/access-token` file the historical
//        August 8 record used (see docs/HANDOFF.md, "Applying production
//        migrations without a database password").
//
// Both items must live only in the macOS Keychain, matching the existing
// "lv-zion-app" service already used for `DATABASE_URL_SESSION`. This script
// never reads a repository file, a `.env` file, or a plain environment
// variable for either value; readKeychainSecret below is the only reader, and
// it only ever shells out to `security find-generic-password`.

import { execFileSync } from "node:child_process";
import { copyFile, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildPartnerMigrationManifest,
  loadPartnerMigrations,
  PARTNER_MIGRATION_DIRECTORY,
  PartnerMigrationError,
} from "./partner-migration-manifest.mjs";

const SCRIPT_PATH = fileURLToPath(import.meta.url);
const SHA256_PATTERN = /^[a-f0-9]{64}$/;

export const SUPABASE_MANAGEMENT_KEYCHAIN_SERVICE = "lv-zion-app";
export const SUPABASE_MANAGEMENT_PROJECT_REF_ACCOUNT = "SUPABASE_MANAGEMENT_PROJECT_REF";
export const SUPABASE_MANAGEMENT_ACCESS_TOKEN_ACCOUNT = "SUPABASE_MANAGEMENT_ACCESS_TOKEN";

export class MigrationExecutorError extends Error {
  constructor(message, code = "migration_executor_error", options = {}) {
    super(message, options);
    this.name = "MigrationExecutorError";
    this.code = code;
  }
}

function fail(message, code = "migration_executor_error") {
  throw new MigrationExecutorError(message, code);
}

function isMainModule() {
  return process.argv[1] && resolve(process.argv[1]) === SCRIPT_PATH;
}

function planLines(manifest) {
  return manifest.migrations.map((entry) => `${entry.filename}  ${entry.checksum}`);
}

function targetSchemaVersion(manifest) {
  return manifest.migrations.at(-1)?.declaredSchemaVersion ?? null;
}

// The only credential reader in this file. It shells out to the macOS
// Keychain and nothing else: no `process.env` lookup, no repository file
// read, no `.env` parsing. A missing item returns null rather than throwing,
// so --apply can still print its refusal or stop message.
export function readKeychainSecret(service, account) {
  try {
    const value = execFileSync(
      "security",
      ["find-generic-password", "-s", service, "-a", account, "-w"],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
    );
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  } catch {
    return null;
  }
}

export function parseExecutorArgs(argv = []) {
  const modes = [];
  const seen = new Set();
  const options = { mode: null, target: null, authority: null, expectedManifestSha256: null };
  for (const argument of argv) {
    if (argument === "--prepare") modes.push("prepare");
    else if (argument === "--apply") modes.push("apply");
    else if (argument === "--self-test") modes.push("self-test");
    else if (argument.startsWith("--target=")) {
      if (seen.has("target")) fail("Partner migration executor target was supplied more than once.", "invalid_arguments");
      seen.add("target");
      options.target = argument.slice("--target=".length);
    } else if (argument.startsWith("--authority=")) {
      if (seen.has("authority")) fail("Partner migration executor authority was supplied more than once.", "invalid_arguments");
      seen.add("authority");
      options.authority = argument.slice("--authority=".length);
    } else if (argument.startsWith("--expected-manifest-sha256=")) {
      if (seen.has("expectedManifestSha256")) fail("Expected manifest digest was supplied more than once.", "invalid_arguments");
      seen.add("expectedManifestSha256");
      options.expectedManifestSha256 = argument.slice("--expected-manifest-sha256=".length);
    } else {
      fail(`Unknown migration executor option ${argument}.`, "invalid_arguments");
    }
  }
  if (modes.length !== 1) {
    fail("Exactly one of --prepare, --apply, or --self-test is required.", "invalid_arguments");
  }
  options.mode = modes[0];
  if (options.mode !== "apply" && (options.target !== null || options.authority !== null)) {
    fail("Only --apply accepts --target or --authority.", "invalid_arguments");
  }
  if (options.mode === "self-test" && options.expectedManifestSha256 !== null) {
    fail("--self-test does not accept --expected-manifest-sha256.", "invalid_arguments");
  }
  return options;
}

// Reads the migration directory, validates ordered filenames, checksums, one
// outer transaction, and declared schema versions (all through the shared
// validator every other Partner migration script uses), then requires the
// resulting manifest digest to match the caller-supplied expected digest. No
// network connection, no database client, no credentials.
export async function runPrepare({
  directory = PARTNER_MIGRATION_DIRECTORY,
  expectedManifestSha256,
  logger = console,
} = {}) {
  if (!SHA256_PATTERN.test(expectedManifestSha256 ?? "")) {
    fail("Prepare requires an exact --expected-manifest-sha256=<digest>.", "manifest_digest_required");
  }
  const migrations = await loadPartnerMigrations({ directory });
  const manifest = buildPartnerMigrationManifest(migrations);
  if (manifest.digest !== expectedManifestSha256) {
    fail(
      `Prepared manifest digest ${manifest.digest} does not match the expected digest ${expectedManifestSha256}.`,
      "manifest_digest_mismatch",
    );
  }
  logger.log(`Validated ${migrations.length} ordered Partner Scheduling migrations.`);
  for (const line of planLines(manifest)) logger.log(line);
  logger.log(`Target schema version: ${targetSchemaVersion(manifest)}.`);
  logger.log(`Manifest SHA-256: ${manifest.digest}`);
  return { manifest };
}

// Refuses unless --target=production, --authority=section-9b, and a matching
// --expected-manifest-sha256 are ALL present, then stops before any network
// call: Section 9B has not authorized execution in this section. Reads the
// Supabase project reference and access token only from the macOS Keychain
// (never process.env, never a repository or .env file), and logs only
// whether each was found, never the value.
export async function runApply({
  target,
  authority,
  expectedManifestSha256,
  directory = PARTNER_MIGRATION_DIRECTORY,
  logger = console,
  readSecret = readKeychainSecret,
} = {}) {
  const missingSignals = [];
  if (target !== "production") missingSignals.push("--target=production");
  if (authority !== "section-9b") missingSignals.push("--authority=section-9b");
  if (!SHA256_PATTERN.test(expectedManifestSha256 ?? "")) missingSignals.push("--expected-manifest-sha256=<digest>");
  if (missingSignals.length > 0) {
    fail(`Apply requires all of ${missingSignals.join(", ")}.`, "apply_flags_missing");
  }

  const migrations = await loadPartnerMigrations({ directory });
  const manifest = buildPartnerMigrationManifest(migrations);
  if (manifest.digest !== expectedManifestSha256) {
    fail(
      `Apply requires the exact reviewed manifest digest; computed ${manifest.digest} does not match the supplied digest ${expectedManifestSha256}.`,
      "manifest_digest_mismatch",
    );
  }

  const projectRef = readSecret(SUPABASE_MANAGEMENT_KEYCHAIN_SERVICE, SUPABASE_MANAGEMENT_PROJECT_REF_ACCOUNT);
  const accessToken = readSecret(SUPABASE_MANAGEMENT_KEYCHAIN_SERVICE, SUPABASE_MANAGEMENT_ACCESS_TOKEN_ACCOUNT);

  logger.log(`Validated ${migrations.length} ordered Partner Scheduling migrations.`);
  for (const line of planLines(manifest)) logger.log(line);
  logger.log(`Target schema version: ${targetSchemaVersion(manifest)}.`);
  logger.log(`Supabase project reference: ${projectRef ? "found in Keychain" : "not found in Keychain"}.`);
  logger.log(`Supabase access token: ${accessToken ? "found in Keychain" : "not found in Keychain"}.`);
  logger.log("Section 9B has not authorized execution. Stopping before any network call.");

  return {
    manifest,
    stoppedBeforeNetwork: true,
    projectRefFound: Boolean(projectRef),
    accessTokenFound: Boolean(accessToken),
  };
}

async function copyDirectory(source, destination) {
  const filenames = await readdir(source);
  for (const filename of filenames) {
    await copyFile(join(source, filename), join(destination, filename));
  }
  return filenames;
}

// Runs --prepare against a temporary copy of the real migration directory
// with one deliberately corrupted checksum (a byte-level change inside an
// existing migration's transaction body) and one deliberately duplicated
// ordinal (an out-of-order filename), and asserts both are rejected.
export async function runSelfTest({ baseDirectory = PARTNER_MIGRATION_DIRECTORY, logger = console } = {}) {
  const pristineMigrations = await loadPartnerMigrations({ directory: baseDirectory });
  const pristineManifest = buildPartnerMigrationManifest(pristineMigrations);
  const referenceMigration = pristineMigrations.find((migration) => migration.ordinal === 1) ?? pristineMigrations[1];
  if (!referenceMigration) fail("Self-test requires at least two checked-in migrations.", "self_test_setup_failed");

  let corruptedChecksumRejected = false;
  let duplicatedOrdinalRejected = false;
  const temporaryDirectories = [];

  try {
    // Scenario 1: corrupt one file's bytes without changing its declared
    // schema version or its outer-transaction shape, so the rejection is
    // specifically a checksum/manifest-digest mismatch.
    const checksumDirectory = await mkdtemp(join(tmpdir(), "execute-supabase-migrations-self-test-checksum-"));
    temporaryDirectories.push(checksumDirectory);
    await copyDirectory(baseDirectory, checksumDirectory);
    const targetPath = join(checksumDirectory, referenceMigration.filename);
    const originalText = await readFile(targetPath, "utf8");
    if (!originalText.includes("BEGIN;")) {
      fail(`Self-test fixture ${referenceMigration.filename} is missing the expected outer BEGIN;.`, "self_test_setup_failed");
    }
    const corruptedText = originalText.replace("BEGIN;", "BEGIN;\n-- self-test corruption marker\n");
    await writeFile(targetPath, corruptedText, "utf8");

    try {
      await runPrepare({
        directory: checksumDirectory,
        expectedManifestSha256: pristineManifest.digest,
        logger: { log: () => {} },
      });
    } catch (error) {
      corruptedChecksumRejected = error instanceof MigrationExecutorError && error.code === "manifest_digest_mismatch";
      if (!corruptedChecksumRejected) throw error;
    }
    if (!corruptedChecksumRejected) {
      fail("Self-test corrupted checksum was not rejected.", "self_test_failed");
    }

    // Scenario 2: duplicate an existing ordinal under a new slug, an
    // out-of-order/duplicate filename the directory must never accept.
    const ordinalDirectory = await mkdtemp(join(tmpdir(), "execute-supabase-migrations-self-test-ordinal-"));
    temporaryDirectories.push(ordinalDirectory);
    await copyDirectory(baseDirectory, ordinalDirectory);
    const duplicateFilename = `${String(referenceMigration.ordinal).padStart(3, "0")}_self_test_duplicate.sql`;
    await copyFile(join(baseDirectory, referenceMigration.filename), join(ordinalDirectory, duplicateFilename));

    try {
      await runPrepare({
        directory: ordinalDirectory,
        expectedManifestSha256: pristineManifest.digest,
        logger: { log: () => {} },
      });
    } catch (error) {
      duplicatedOrdinalRejected = error instanceof PartnerMigrationError && error.code === "invalid_migration_ordinal";
      if (!duplicatedOrdinalRejected) throw error;
    }
    if (!duplicatedOrdinalRejected) {
      fail("Self-test duplicated ordinal was not rejected.", "self_test_failed");
    }
  } finally {
    await Promise.all(temporaryDirectories.map((directory) => rm(directory, { recursive: true, force: true })));
  }

  logger.log("Self-test: corrupted checksum was rejected.");
  logger.log("Self-test: duplicated ordinal was rejected.");
  logger.log("Self-test passed.");
  return { corruptedChecksumRejected, duplicatedOrdinalRejected };
}

export function formatExecutorError(error) {
  if (error instanceof MigrationExecutorError) return error.message;
  if (error instanceof PartnerMigrationError) return error.message;
  return "Supabase Management API migration executor failed before completion.";
}

export async function main(argv = process.argv.slice(2)) {
  const options = parseExecutorArgs(argv);
  if (options.mode === "prepare") {
    const result = await runPrepare({ expectedManifestSha256: options.expectedManifestSha256 });
    return { mode: "prepare", ...result };
  }
  if (options.mode === "apply") {
    const result = await runApply({
      target: options.target,
      authority: options.authority,
      expectedManifestSha256: options.expectedManifestSha256,
    });
    return { mode: "apply", ...result };
  }
  const result = await runSelfTest();
  return { mode: "self-test", ...result };
}

if (isMainModule()) {
  main()
    .then((result) => {
      if (result.mode === "apply" && result.stoppedBeforeNetwork) process.exitCode = 3;
    })
    .catch((error) => {
      console.error(formatExecutorError(error));
      process.exitCode = error?.code === "self_test_failed" ? 1 : 2;
    });
}
