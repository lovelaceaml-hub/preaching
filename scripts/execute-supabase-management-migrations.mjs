#!/usr/bin/env node

// Section 9B tooling: the guarded production migration executor in front of
// the reviewed Supabase Management API production procedure.
//
//   node scripts/execute-supabase-management-migrations.mjs --prepare \
//     --expected-manifest-sha256=<digest>
//
//   node scripts/execute-supabase-management-migrations.mjs --apply \
//     --target=production --authority=section-9b \
//     --expected-manifest-sha256=<digest> \
//     --backup-receipt=<absolute path> --run-root=<absolute path under /private/tmp>
//
//   node scripts/execute-supabase-management-migrations.mjs --apply --dry-run \
//     --target=production --authority=section-9b \
//     --expected-manifest-sha256=<digest> --backup-receipt=<absolute path>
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
// a matching --expected-manifest-sha256 are ALL present. No environment
// variable is ever accepted as an override for these three signals; they are
// exact command-line-only signals (see parseExecutorArgs below). Once every
// flag is correct, --apply performs a real, guarded production run against
// the Supabase Management API (`POST https://api.supabase.com/v1/projects/<ref>/database/query`):
//
//   1. Resolve credentials from the macOS Keychain (project ref, and the
//      access token with a documented fallback to the Supabase CLI's own
//      access-token file).
//   2. Require and validate a fresh production backup receipt: either a
//      JSON file (--backup-receipt=<absolute path>) or, with
//      --backup-receipt=live, the newest row the app's own receipt route
//      already stored in worship_backup_receipts, read over this same
//      Management API with the database's own clock deciding freshness.
//   3. Run two read-only pre-flight queries and compute the plan.
//   4. `--dry-run` stops here, after printing the plan, having made exactly
//      those two queries and no others. Otherwise, apply every planned
//      migration in manifest order, stopping at the first failure.
//   5. Append one ledger line per migration to `<run-root>/migration-ledger.jsonl`.
//
// SINGLE-OPERATOR RULE (no cross-request lock): the Supabase Management API
// is stateless per request, so a Postgres session-scoped advisory lock taken
// in one `fetch` call cannot span the next one; there is no way for this
// script to hold a lock across its own separate HTTP requests, let alone
// across two separate runs. This script therefore does NOT attempt one.
// Instead:
//   - Only one operator may run --apply against a given project at a time.
//     This is a procedural rule, not a mechanical one; do not start a second
//     --apply while one is in progress.
//   - As a safety net (not a substitute for the rule above), immediately
//     before sending each migration's body the script re-reads
//     `select max(version) from partner_schema_migrations` and refuses to
//     continue (ledger outcome "version_drift") unless it still equals the
//     previous migration's declared version (or the pre-flight live version,
//     for the first planned migration). This catches, but cannot prevent, a
//     concurrent writer.
//
// node scripts/execute-supabase-management-migrations.mjs --self-test runs
// --prepare against a temporary copy of the real migration directory with one
// deliberately corrupted checksum and one deliberately duplicated ordinal,
// and asserts both are rejected.
//
// Exit codes (every mode):
//   0 - success, including a completed --dry-run.
//   1 - --self-test found a rejection that should have happened but did not.
//   2 - a refusal or validation failure before or during pre-flight: bad
//       arguments, a flag/digest/credential/receipt refusal, or a pre-flight
//       version mismatch. Nothing was sent to the database.
//   4 - an apply-loop failure (error code "apply_migration_failed"): at
//       least one migration's body may already have been sent before the
//       run stopped. Treat this as a more urgent, possibly partial,
//       production state than a plain exit 2 refusal.
//
// Credentials (documented here and in docs/SETUP-GUIDE.md):
//
//   Keychain service "lv-zion-app", account "SUPABASE_MANAGEMENT_PROJECT_REF"
//     -> the Supabase project reference (see docs/HANDOFF.md, project
//        `cvuwdlmlukepwfffpgdu`). No fallback: Keychain only.
//   Keychain service "lv-zion-app", account "SUPABASE_MANAGEMENT_ACCESS_TOKEN"
//     -> a Supabase Management API access token scoped to that project. If
//        this Keychain item is absent, the ONE documented fallback is the
//        Supabase CLI's own credential file at `$HOME/.supabase/access-token`
//        (read, trimmed, never printed); using it prints the one-line notice
//        "token source: supabase-cli-file". No environment variable and no
//        repository file is ever a source for either value.
//
// This script never reads a repository file, a `.env` file, or a plain
// environment variable for either credential; readKeychainSecret and
// readSupabaseCliAccessToken below are the only readers, and secrets are
// never logged. Any Management API error text is passed through
// redactSecrets before it is printed or included in a thrown error message.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  appendFile,
  copyFile,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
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
export const SUPABASE_MANAGEMENT_API_BASE_URL = "https://api.supabase.com/v1/projects";

const BACKUP_RECEIPT_FORMAT = "lv-zion-backup-receipt";
const BACKUP_RECEIPT_VERSION = 1;
const BACKUP_RECEIPT_SOURCE = "supabase-preaching";
const BACKUP_RECEIPT_MAX_AGE_MS = 30 * 60 * 1000;
const BACKUP_RECEIPT_RUN_ID_PATTERN = /^[A-Za-z0-9_-]{8,128}$/;
const CANONICAL_TIMESTAMP_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

const CREDENTIAL_LOOKING_PATTERNS = [
  /Bearer\s+[A-Za-z0-9._-]+/gi,
  /sbp_[A-Za-z0-9]+/gi,
  /sbs_[A-Za-z0-9]+/gi,
  /postgres(?:ql)?:\/\/[^\s"']+/gi,
  /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9._-]+/g,
];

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

// The one shared plan-entry formatter: --prepare's full manifest listing and
// --apply's printed plan both use it, so they can never drift apart again.
function planEntryLine(entry) {
  const version = entry.declaredSchemaVersion === null ? "none (historical)" : entry.declaredSchemaVersion;
  return `${entry.filename}  ${entry.checksum}  version ${version}`;
}

function planLines(manifest) {
  return manifest.migrations.map(planEntryLine);
}

function targetSchemaVersion(manifest) {
  return manifest.migrations.at(-1)?.declaredSchemaVersion ?? null;
}

// Strips anything that looks like a bearer token, a Supabase access token, a
// Postgres connection string, or a JWT out of API error text before it is
// printed or included in a thrown error message.
export function redactSecrets(text) {
  let output = String(text ?? "");
  for (const pattern of CREDENTIAL_LOOKING_PATTERNS) {
    output = output.replace(pattern, "[redacted]");
  }
  return output;
}

// The only two credential readers in this file. readKeychainSecret shells
// out to the macOS Keychain and nothing else: no `process.env` lookup, no
// repository file read, no `.env` parsing. A missing item returns null
// rather than throwing, so callers can print their own refusal.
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

// The one documented fallback for the access token only: the Supabase CLI's
// own credential file. Never used for the project reference, never an
// environment variable, never a repository file.
export async function readSupabaseCliAccessToken({
  homeDirectory = homedir(),
  readFileImpl = readFile,
} = {}) {
  try {
    const value = await readFileImpl(join(homeDirectory, ".supabase", "access-token"), "utf8");
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  } catch {
    return null;
  }
}

// Resolves the project ref (Keychain only) and the access token (Keychain,
// then the Supabase CLI file). Never reads process.env or a repository file.
export async function resolveManagementCredentials({
  readSecret = readKeychainSecret,
  readCliToken = readSupabaseCliAccessToken,
} = {}) {
  const projectRef = readSecret(SUPABASE_MANAGEMENT_KEYCHAIN_SERVICE, SUPABASE_MANAGEMENT_PROJECT_REF_ACCOUNT);
  const keychainToken = readSecret(SUPABASE_MANAGEMENT_KEYCHAIN_SERVICE, SUPABASE_MANAGEMENT_ACCESS_TOKEN_ACCOUNT);
  if (keychainToken) {
    return { projectRef, accessToken: keychainToken, tokenSource: "keychain" };
  }
  const cliToken = await readCliToken();
  if (cliToken) {
    return { projectRef, accessToken: cliToken, tokenSource: "supabase-cli-file" };
  }
  return { projectRef, accessToken: null, tokenSource: null };
}

function canonicalTimestampMs(value) {
  if (typeof value !== "string" || !CANONICAL_TIMESTAMP_PATTERN.test(value)) return null;
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) return null;
  return new Date(parsed).toISOString() === value ? parsed : null;
}

// Validates the backup receipt shape (format, version, source, run id,
// offsite verification) and its freshness against the local clock. Returns
// only the run id and its age in minutes; the caller must never print any
// other receipt field.
export async function loadBackupReceipt({
  path,
  now = () => Date.now(),
  maxAgeMs = BACKUP_RECEIPT_MAX_AGE_MS,
  readFileImpl = readFile,
} = {}) {
  if (typeof path !== "string" || path.length === 0) {
    fail("Apply requires --backup-receipt=<absolute path to a receipt JSON written by the church-data-backup job>.", "backup_receipt_required");
  }
  let raw;
  try {
    raw = await readFileImpl(path, "utf8");
  } catch {
    fail(`Backup receipt could not be read at ${path}.`, "backup_receipt_unreadable");
  }
  let receipt;
  try {
    receipt = JSON.parse(raw);
  } catch {
    fail(`Backup receipt at ${path} is not valid JSON.`, "backup_receipt_invalid");
  }
  if (!receipt || typeof receipt !== "object" || Array.isArray(receipt)) {
    fail("Backup receipt must be a JSON object.", "backup_receipt_invalid");
  }
  if (receipt.format !== BACKUP_RECEIPT_FORMAT) {
    fail(`Backup receipt must have format ${BACKUP_RECEIPT_FORMAT}.`, "backup_receipt_invalid");
  }
  if (receipt.version !== BACKUP_RECEIPT_VERSION) {
    fail("Backup receipt has an unsupported version.", "backup_receipt_invalid");
  }
  if (receipt.source !== BACKUP_RECEIPT_SOURCE) {
    fail(`Backup receipt must have source ${BACKUP_RECEIPT_SOURCE}.`, "backup_receipt_invalid");
  }
  if (typeof receipt.runId !== "string" || !BACKUP_RECEIPT_RUN_ID_PATTERN.test(receipt.runId)) {
    fail("Backup receipt has an invalid run id.", "backup_receipt_invalid");
  }
  const offsite = receipt.offsite;
  if (
    !offsite ||
    typeof offsite !== "object" ||
    offsite.verified !== true ||
    !Number.isSafeInteger(offsite.encryptedFileCount) ||
    offsite.encryptedFileCount <= 0
  ) {
    fail("Backup receipt offsite verification is missing or invalid.", "backup_receipt_unverified");
  }
  const completedAtMs = canonicalTimestampMs(receipt.completedAt);
  const verifiedAtMs = canonicalTimestampMs(receipt.verifiedAt);
  if (completedAtMs === null || verifiedAtMs === null || verifiedAtMs < completedAtMs) {
    fail("Backup receipt is missing a canonical UTC completedAt/verifiedAt timestamp.", "backup_receipt_invalid");
  }
  const nowMs = typeof now === "function" ? now() : now;
  const ageMs = nowMs - verifiedAtMs;
  const ageMinutes = Math.round(Math.abs(ageMs) / 60_000);
  if (ageMs < 0) {
    fail(`Backup receipt run ${receipt.runId} has a verifiedAt timestamp in the future; refusing.`, "backup_receipt_invalid");
  }
  if (ageMs > maxAgeMs) {
    fail(
      `Backup receipt run ${receipt.runId} is stale (age ${ageMinutes} minutes); apply requires a receipt no more than 30 minutes old.`,
      "backup_receipt_stale",
    );
  }
  return { runId: receipt.runId, ageMinutes };
}

// The one query the live receipt check makes: the newest row from the
// app's own worship_backup_receipts table (see
// src/lib/worship/backup-receipts.ts), in the same newest-first order the
// app itself uses, plus the database's own clock in the same round trip so
// freshness is judged by the database, not this machine's clock. Read-only;
// never updates consumed_at or any other column.
const LIVE_BACKUP_RECEIPT_QUERY = `select run_id, format, version, source, completed_at, verified_at,
       offsite_verified, offsite_encrypted_file_count, consumed_at, now() as db_now
  from worship_backup_receipts
 order by verified_at desc, received_at desc, run_id desc
 limit 1`;

// A lenient timestamp parser for a value the Management API returns after a
// round trip through Postgres's own JSON serialization of a TIMESTAMPTZ
// column. Unlike canonicalTimestampMs above (which polices the exact string
// the backup job itself authors in the receipt file), this only requires a
// value Date.parse can resolve: Postgres's own textual rendering of a valid
// timestamp is not guaranteed to match the file receipt's exact
// "yyyy-mm-ddThh:mm:ss.sssZ" shape even when it names the same instant, and
// that shape was already enforced once, at ingestion, by
// src/lib/worship/backup-receipts.ts before the row was ever stored.
function lenientTimestampMs(value) {
  if (typeof value !== "string" || value.length === 0) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

// The live counterpart to loadBackupReceipt: validates the newest
// worship_backup_receipts row the same way (format, version, source, run id,
// offsite verification, unconsumed, timestamp ordering) and its freshness
// against the database's own clock rather than this machine's. Returns only
// the run id, its age in seconds, and the fixed source label "live"; the
// caller must never print any other row field. Read-only.
export async function loadLiveBackupReceipt({
  projectRef,
  accessToken,
  maxAgeMs = BACKUP_RECEIPT_MAX_AGE_MS,
} = {}) {
  const rows = await queryManagementApi({
    projectRef,
    accessToken,
    sql: LIVE_BACKUP_RECEIPT_QUERY,
  });
  const row = rows?.[0];
  if (!row) {
    fail("No backup receipt row was found in worship_backup_receipts.", "backup_receipt_missing");
  }
  if (row.format !== BACKUP_RECEIPT_FORMAT) {
    fail(`Live backup receipt must have format ${BACKUP_RECEIPT_FORMAT}.`, "backup_receipt_invalid");
  }
  if (Number(row.version) !== BACKUP_RECEIPT_VERSION) {
    fail("Live backup receipt has an unsupported version.", "backup_receipt_invalid");
  }
  if (row.source !== BACKUP_RECEIPT_SOURCE) {
    fail(`Live backup receipt must have source ${BACKUP_RECEIPT_SOURCE}.`, "backup_receipt_invalid");
  }
  if (typeof row.run_id !== "string" || !BACKUP_RECEIPT_RUN_ID_PATTERN.test(row.run_id)) {
    fail("Live backup receipt has an invalid run id.", "backup_receipt_invalid");
  }
  if (
    row.offsite_verified !== true ||
    !Number.isSafeInteger(Number(row.offsite_encrypted_file_count)) ||
    Number(row.offsite_encrypted_file_count) <= 0
  ) {
    fail("Live backup receipt offsite verification is missing or invalid.", "backup_receipt_unverified");
  }
  if (row.consumed_at !== null && row.consumed_at !== undefined) {
    fail(`Live backup receipt run ${row.run_id} was already consumed.`, "backup_receipt_consumed");
  }
  const completedAtMs = lenientTimestampMs(row.completed_at);
  const verifiedAtMs = lenientTimestampMs(row.verified_at);
  const dbNowMs = lenientTimestampMs(row.db_now);
  if (completedAtMs === null || verifiedAtMs === null || dbNowMs === null || verifiedAtMs < completedAtMs) {
    fail("Live backup receipt has an invalid completed_at/verified_at timestamp.", "backup_receipt_invalid");
  }
  const ageMs = dbNowMs - verifiedAtMs;
  const ageSeconds = Math.round(Math.abs(ageMs) / 1000);
  if (ageMs < 0) {
    fail(`Live backup receipt run ${row.run_id} has a verified_at timestamp in the future; refusing.`, "backup_receipt_invalid");
  }
  if (ageMs > maxAgeMs) {
    fail(
      `Live backup receipt run ${row.run_id} is stale (age ${ageSeconds} seconds); apply requires a receipt no more than 30 minutes old.`,
      "backup_receipt_stale",
    );
  }
  return { runId: row.run_id, ageSeconds, source: "live" };
}

// Every manifest migration whose declared schema version is greater than the
// live version. Refuses unless the live version exactly matches the declared
// version of the last migration that is not in the plan: this rejects both a
// gapped ledger and a live version unknown to the manifest.
export function computeMigrationPlan(manifest, liveVersion) {
  if (!Number.isInteger(liveVersion) || liveVersion < 1) {
    fail("Pre-flight could not determine a known live schema version.", "unknown_live_version");
  }
  const versioned = manifest.migrations.filter((entry) => entry.declaredSchemaVersion !== null);
  const applied = versioned.filter((entry) => entry.declaredSchemaVersion <= liveVersion);
  const plan = versioned.filter((entry) => entry.declaredSchemaVersion > liveVersion);
  const lastAppliedVersion = applied.length > 0 ? applied.at(-1).declaredSchemaVersion : null;
  if (lastAppliedVersion !== liveVersion) {
    fail(
      `Live schema version ${liveVersion} does not match the declared version of the last migration before the plan; refusing (gap or unknown live version).`,
      "preflight_version_mismatch",
    );
  }
  return plan;
}

function ensureWrappedInOneTransaction(transactionBody) {
  const trimmed = transactionBody.trim();
  const alreadyWrapped = /^BEGIN\s*;/i.test(trimmed) && /COMMIT\s*;\s*$/i.test(trimmed);
  return alreadyWrapped ? trimmed : `BEGIN;\n${transactionBody}\nCOMMIT;`;
}

async function recomputeFileChecksum(directory, filename) {
  let bytes;
  try {
    bytes = await readFile(join(directory, filename));
  } catch {
    fail(`${filename} could not be re-read from disk before apply.`, "migration_file_unreadable");
  }
  return createHash("sha256").update(bytes).digest("hex");
}

// A single-quote escape for the small set of already-regex-validated values
// (filenames, hex checksums) this file ever interpolates into SQL text sent
// to the Management API, which accepts one raw query string and offers no
// parameter binding.
function sqlLiteral(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

const LIVE_SCHEMA_VERSION_QUERY = "select max(version) as version from partner_schema_migrations";

function schemaVersionReadbackSql(declaredSchemaVersion) {
  return `select version from partner_schema_migrations where version = ${Number(declaredSchemaVersion)}`;
}

// The exact INSERT shape scripts/migrate-partner.mjs uses to record the
// ordered checksum ledger (same table, same two columns; `applied_at`
// defaults via the table's own DEFAULT CURRENT_TIMESTAMP, exactly as that
// script relies on).
function orderedLedgerInsertSql(filename, checksum) {
  return `INSERT INTO partner_ordered_migrations (filename, checksum_sha256) VALUES (${sqlLiteral(filename)}, ${sqlLiteral(checksum)})`;
}

function orderedLedgerReadbackSql(filename, checksum) {
  return `select filename from partner_ordered_migrations where filename = ${sqlLiteral(filename)} and checksum_sha256 = ${sqlLiteral(checksum)}`;
}

// The only network call in this file. Sends one query to the Supabase
// Management API and returns its result rows. Any error text is redacted
// before it is thrown.
async function queryManagementApi({ projectRef, accessToken, sql }) {
  let response;
  try {
    response = await fetch(`${SUPABASE_MANAGEMENT_API_BASE_URL}/${projectRef}/database/query`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({ query: sql }),
    });
  } catch (error) {
    fail(`Supabase Management API request failed: ${redactSecrets(error?.message ?? "network error")}`, "management_api_network_error");
  }
  let bodyText = "";
  try {
    bodyText = await response.text();
  } catch {
    bodyText = "";
  }
  if (!response.ok) {
    fail(
      `Supabase Management API returned ${response.status}: ${redactSecrets(bodyText).slice(0, 500)}`,
      "management_api_error",
    );
  }
  if (!bodyText) return [];
  let parsed;
  try {
    parsed = JSON.parse(bodyText);
  } catch {
    fail("Supabase Management API returned a response that could not be parsed.", "management_api_invalid_response");
  }
  if (Array.isArray(parsed)) return parsed;
  if (Array.isArray(parsed?.result)) return parsed.result;
  if (Array.isArray(parsed?.rows)) return parsed.rows;
  return [];
}

function assertRunRootUnderPrivateTmp(runRoot) {
  if (typeof runRoot !== "string" || runRoot.length === 0) {
    fail("Apply requires --run-root=<absolute path under /private/tmp>.", "run_root_required");
  }
  const resolved = resolve(runRoot);
  if (resolved !== runRoot || (resolved !== "/private/tmp" && !resolved.startsWith("/private/tmp/"))) {
    fail("Apply --run-root must be an absolute path under /private/tmp.", "run_root_invalid");
  }
  return resolved;
}

async function appendLedgerLine(ledgerPath, entry) {
  await appendFile(ledgerPath, `${JSON.stringify(entry)}\n`, { encoding: "utf8", mode: 0o600 });
}

export function parseExecutorArgs(argv = []) {
  const modes = [];
  const seen = new Set();
  const options = {
    mode: null,
    target: null,
    authority: null,
    expectedManifestSha256: null,
    backupReceiptPath: null,
    runRoot: null,
    dryRun: false,
    dryRunSkipReceipt: false,
  };
  for (const argument of argv) {
    if (argument === "--prepare") modes.push("prepare");
    else if (argument === "--apply") modes.push("apply");
    else if (argument === "--self-test") modes.push("self-test");
    else if (argument === "--dry-run") {
      if (seen.has("dryRun")) fail("Dry-run flag was supplied more than once.", "invalid_arguments");
      seen.add("dryRun");
      options.dryRun = true;
    } else if (argument === "--dry-run-skip-receipt") {
      if (seen.has("dryRunSkipReceipt")) fail("Dry-run-skip-receipt flag was supplied more than once.", "invalid_arguments");
      seen.add("dryRunSkipReceipt");
      options.dryRunSkipReceipt = true;
    } else if (argument.startsWith("--target=")) {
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
    } else if (argument.startsWith("--backup-receipt=")) {
      if (seen.has("backupReceiptPath")) fail("Backup receipt path was supplied more than once.", "invalid_arguments");
      seen.add("backupReceiptPath");
      options.backupReceiptPath = argument.slice("--backup-receipt=".length);
    } else if (argument.startsWith("--run-root=")) {
      if (seen.has("runRoot")) fail("Run root was supplied more than once.", "invalid_arguments");
      seen.add("runRoot");
      options.runRoot = argument.slice("--run-root=".length);
    } else {
      fail(`Unknown migration executor option ${argument}.`, "invalid_arguments");
    }
  }
  if (modes.length !== 1) {
    fail("Exactly one of --prepare, --apply, or --self-test is required.", "invalid_arguments");
  }
  options.mode = modes[0];
  const applyOnlySignalsSupplied =
    options.target !== null ||
    options.authority !== null ||
    options.dryRun ||
    options.dryRunSkipReceipt ||
    options.backupReceiptPath !== null ||
    options.runRoot !== null;
  if (options.mode !== "apply" && applyOnlySignalsSupplied) {
    fail(
      "Only --apply accepts --target, --authority, --dry-run, --dry-run-skip-receipt, --backup-receipt, or --run-root.",
      "invalid_arguments",
    );
  }
  if (options.mode === "self-test" && options.expectedManifestSha256 !== null) {
    fail("--self-test does not accept --expected-manifest-sha256.", "invalid_arguments");
  }
  if (options.dryRunSkipReceipt && !options.dryRun) {
    fail("--dry-run-skip-receipt requires --dry-run.", "invalid_arguments");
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
// --expected-manifest-sha256 are ALL present (command-line signals only; no
// environment override exists anywhere in this file). Once every flag is
// correct, resolves credentials, requires and validates a fresh backup
// receipt (unless --dry-run --dry-run-skip-receipt), runs two read-only
// pre-flight queries against the Supabase Management API, computes the plan,
// and either stops there (--dry-run) or applies every planned migration in
// order, stopping at the first failure. There is no cross-request lock (see
// the single-operator rule documented at the top of this file); before each
// migration's body, the live schema version is re-checked and must still
// match the previous migration's declared version (or the pre-flight live
// version, for the first one), refusing on drift. One ledger line per
// migration is appended to <run-root>/migration-ledger.jsonl.
export async function runApply({
  target,
  authority,
  expectedManifestSha256,
  directory = PARTNER_MIGRATION_DIRECTORY,
  backupReceiptPath = null,
  runRoot = null,
  dryRun = false,
  dryRunSkipReceipt = false,
  logger = console,
  readSecret = readKeychainSecret,
  readCliToken = readSupabaseCliAccessToken,
  loadReceipt = loadBackupReceipt,
  loadLiveReceipt = loadLiveBackupReceipt,
  now = () => Date.now(),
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

  // 1. Credentials: Keychain project ref (no fallback), Keychain token with
  // one documented fallback to the Supabase CLI's own access-token file.
  const credentials = await resolveManagementCredentials({ readSecret, readCliToken });
  if (!credentials.projectRef) {
    fail(
      `Supabase project reference was not found in the Keychain (service ${SUPABASE_MANAGEMENT_KEYCHAIN_SERVICE}, account ${SUPABASE_MANAGEMENT_PROJECT_REF_ACCOUNT}).`,
      "project_ref_missing",
    );
  }
  if (!credentials.accessToken) {
    fail(
      `Supabase Management API access token was not found in the Keychain (service ${SUPABASE_MANAGEMENT_KEYCHAIN_SERVICE}, account ${SUPABASE_MANAGEMENT_ACCESS_TOKEN_ACCOUNT}) or in the Supabase CLI's access-token file.`,
      "access_token_missing",
    );
  }
  if (credentials.tokenSource === "supabase-cli-file") {
    logger.log("token source: supabase-cli-file");
  }

  // 2. Backup receipt precondition (skippable only for a dry run). A file
  // path validates a receipt JSON written by the church-data-backup job;
  // the literal value "live" instead reads the newest row the app's own
  // receipt route already stored (src/lib/worship/backup-receipts.ts), over
  // the same Management API, using the database's own clock for freshness.
  const skipReceipt = dryRun && dryRunSkipReceipt;
  if (!skipReceipt) {
    if (backupReceiptPath === "live") {
      const receiptInfo = await loadLiveReceipt({
        projectRef: credentials.projectRef,
        accessToken: credentials.accessToken,
      });
      logger.log(`Backup receipt run ${receiptInfo.runId}, age ${receiptInfo.ageSeconds} seconds, source ${receiptInfo.source}.`);
    } else {
      const receiptInfo = await loadReceipt({ path: backupReceiptPath, now });
      logger.log(`Backup receipt run ${receiptInfo.runId}, age ${receiptInfo.ageMinutes} minutes.`);
    }
  }

  // 3. Pre-flight: two read-only queries, then compute the plan.
  const serverVersionRows = await queryManagementApi({
    projectRef: credentials.projectRef,
    accessToken: credentials.accessToken,
    sql: "select current_setting('server_version') as server_version",
  });
  const serverVersion = serverVersionRows?.[0]?.server_version ?? null;
  const liveVersionRows = await queryManagementApi({
    projectRef: credentials.projectRef,
    accessToken: credentials.accessToken,
    sql: LIVE_SCHEMA_VERSION_QUERY,
  });
  const liveVersionRaw = liveVersionRows?.[0]?.version ?? null;
  const liveVersion = liveVersionRaw === null || liveVersionRaw === undefined ? null : Number(liveVersionRaw);
  const plan = computeMigrationPlan(manifest, liveVersion);

  logger.log(`Live schema version: ${liveVersion}.`);
  if (serverVersion) logger.log(`Server version: ${serverVersion}.`);
  logger.log(`Planned migrations: ${plan.length}.`);
  for (const entry of plan) {
    logger.log(planEntryLine(entry));
  }

  if (dryRun) {
    logger.log("Dry run: no migrations were applied.");
    return { manifest, plan, liveVersion, serverVersion, dryRun: true, applied: [] };
  }

  // 5. Ledger setup, before the apply loop, so a failure to create it fails
  // before any write is attempted.
  const resolvedRunRoot = assertRunRootUnderPrivateTmp(runRoot);
  await mkdir(resolvedRunRoot, { recursive: true, mode: 0o700 });
  const ledgerPath = join(resolvedRunRoot, "migration-ledger.jsonl");

  // 4. Apply loop, in manifest order, stopping at the first failure. There
  // is no cross-request lock (see the single-operator rule documented at
  // the top of this file); the version-drift check below is the safety net.
  const applied = [];
  let expectedLiveVersion = liveVersion;
  try {
    for (const entry of plan) {
      const startedAt = new Date().toISOString();
      const migration = migrations.find((candidate) => candidate.filename === entry.filename);
      if (!migration) fail(`Migration ${entry.filename} is no longer present on disk.`, "migration_file_unreadable");

      try {
        const freshChecksum = await recomputeFileChecksum(directory, entry.filename);
        if (freshChecksum !== entry.checksum) {
          fail(`${entry.filename} checksum on disk no longer matches the reviewed manifest.`, "checksum_drift");
        }

        // (2a) Re-check the live version immediately before sending this
        // migration's body: it must still equal the previous migration's
        // declared version (or the pre-flight live version, for the first
        // planned migration). This is a best-effort safety net against a
        // concurrent writer, not a substitute for the single-operator rule.
        const driftRows = await queryManagementApi({
          projectRef: credentials.projectRef,
          accessToken: credentials.accessToken,
          sql: LIVE_SCHEMA_VERSION_QUERY,
        });
        const driftRaw = driftRows?.[0]?.version ?? null;
        const driftVersion = driftRaw === null || driftRaw === undefined ? null : Number(driftRaw);
        if (driftVersion !== expectedLiveVersion) {
          fail(
            `Live schema version drifted to ${driftVersion} before applying ${entry.filename}; expected ${expectedLiveVersion}.`,
            "version_drift",
          );
        }

        const sql = ensureWrappedInOneTransaction(migration.transactionBody);
        await queryManagementApi({
          projectRef: credentials.projectRef,
          accessToken: credentials.accessToken,
          sql,
        });

        const schemaReadBack = await queryManagementApi({
          projectRef: credentials.projectRef,
          accessToken: credentials.accessToken,
          sql: schemaVersionReadbackSql(entry.declaredSchemaVersion),
        });
        if (!Array.isArray(schemaReadBack) || schemaReadBack.length === 0) {
          fail(`${entry.filename} applied but its schema version row was not found on readback.`, "readback_missing");
        }

        // Ordered-ledger parity with scripts/migrate-partner.mjs: record the
        // same filename/checksum row in partner_ordered_migrations, as a
        // separate query, and confirm it landed.
        await queryManagementApi({
          projectRef: credentials.projectRef,
          accessToken: credentials.accessToken,
          sql: orderedLedgerInsertSql(entry.filename, entry.checksum),
        });
        const orderedReadBack = await queryManagementApi({
          projectRef: credentials.projectRef,
          accessToken: credentials.accessToken,
          sql: orderedLedgerReadbackSql(entry.filename, entry.checksum),
        });
        if (!Array.isArray(orderedReadBack) || orderedReadBack.length === 0) {
          fail(`${entry.filename} applied but its partner_ordered_migrations row was not found on readback.`, "ordered_ledger_missing");
        }

        expectedLiveVersion = entry.declaredSchemaVersion;
      } catch (error) {
        const finishedAt = new Date().toISOString();
        const message = redactSecrets(error instanceof Error ? error.message : String(error));
        await appendLedgerLine(ledgerPath, {
          filename: entry.filename,
          checksum: entry.checksum,
          declaredSchemaVersion: entry.declaredSchemaVersion,
          startedAt,
          finishedAt,
          apiStatus: "error",
          outcome: error instanceof MigrationExecutorError ? error.code : "failed",
        });
        logger.log(`Migration ${entry.filename} failed: ${message}`);
        throw new MigrationExecutorError(`Apply stopped at ${entry.filename}: ${message}`, "apply_migration_failed", { cause: error });
      }

      const finishedAt = new Date().toISOString();
      await appendLedgerLine(ledgerPath, {
        filename: entry.filename,
        checksum: entry.checksum,
        declaredSchemaVersion: entry.declaredSchemaVersion,
        startedAt,
        finishedAt,
        apiStatus: "ok",
        outcome: "applied",
      });
      applied.push(entry.filename);
      logger.log(`Applied ${entry.filename}.`);
    }
  } finally {
    logger.log(`Ledger: ${ledgerPath}`);
  }

  return { manifest, plan, liveVersion, serverVersion, dryRun: false, applied, ledgerPath };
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
  if (error instanceof MigrationExecutorError) return redactSecrets(error.message);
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
      backupReceiptPath: options.backupReceiptPath,
      runRoot: options.runRoot,
      dryRun: options.dryRun,
      dryRunSkipReceipt: options.dryRunSkipReceipt,
    });
    return { mode: "apply", ...result };
  }
  const result = await runSelfTest();
  return { mode: "self-test", ...result };
}

function executorExitCode(error) {
  if (error?.code === "self_test_failed") return 1;
  if (error?.code === "apply_migration_failed") return 4;
  return 2;
}

if (isMainModule()) {
  main().catch((error) => {
    console.error(formatExecutorError(error));
    process.exitCode = executorExitCode(error);
  });
}
