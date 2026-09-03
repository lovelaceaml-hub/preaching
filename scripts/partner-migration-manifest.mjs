import { createHash } from "node:crypto";
import { lstat, readdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const PARTNER_MIGRATION_DIRECTORY = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "migrations",
  "partner",
);
export const PARTNER_MANIFEST_FORMAT_VERSION = 1;
export const PARTNER_ORDERED_LEDGER = "partner_ordered_migrations";
export const HISTORICAL_NO_VERSION_ORDINALS = new Set([0, 36]);

const FILENAME_PATTERN = /^(?<ordinal>[0-9]{3})_(?<slug>[a-z0-9]+(?:_[a-z0-9]+)*)\.sql$/;
const SHA256_PATTERN = /^[a-f0-9]{64}$/;
const PRODUCTION_MARKER_KEYS = [
  "VERCEL_ENV",
  "VERCEL_ENVIRONMENT",
  "VERCEL_TARGET_ENV",
  "NEXT_PUBLIC_VERCEL_ENV",
  "VERCEL",
  "NODE_ENV",
  "APP_ENV",
  "ENVIRONMENT",
  "DEPLOY_ENV",
];
const VERCEL_MARKER_KEYS = [
  "VERCEL_ENV",
  "VERCEL_ENVIRONMENT",
  "VERCEL_TARGET_ENV",
  "NEXT_PUBLIC_VERCEL_ENV",
  "VERCEL",
];
const DATABASE_ALIAS_KEYS = [
  "SUPABASE_DATABASE_URL",
  "POSTGRES_URL",
  "POSTGRES_PRISMA_URL",
  "POSTGRES_URL_NON_POOLING",
  "DIRECT_DATABASE_URL",
  "PARTNER_DATABASE_URL",
  "DATABASE_POOLER_URL",
  "SUPABASE_DB_URL",
  "DIRECT_URL",
  "PGHOST",
  "PGPORT",
];
const AUTHORITY_OVERRIDE_KEYS = [
  "PARTNER_MIGRATION_TARGET",
  "PARTNER_MIGRATION_AUTHORITY",
  "PARTNER_MIGRATION_EXPECTED_MANIFEST_SHA256",
  "PARTNER_MIGRATION_ALLOW_PRODUCTION",
  "PARTNER_MIGRATION_MODE",
  "PARTNER_ALLOW_PRODUCTION",
  "ALLOW_PRODUCTION_MIGRATIONS",
  "ALLOW_PRODUCTION",
];
const KNOWN_PRODUCTION_HOSTS = new Set([
  "db.cvuwdlmlukepwfffpgdu.supabase.co",
  "cvuwdlmlukepwfffpgdu.supabase.co",
  "aws-0-us-west-1.pooler.supabase.com",
]);

function isSupabaseProductionHost(host) {
  return host === "supabase.co" || host.endsWith(".supabase.co") ||
    host === "supabase.com" || host.endsWith(".supabase.com");
}

export class PartnerMigrationError extends Error {
  constructor(message, code = "partner_migration_error", options = {}) {
    super(message, options);
    this.name = "PartnerMigrationError";
    this.code = code;
  }
}

function fail(message, code = "partner_migration_error") {
  throw new PartnerMigrationError(message, code);
}

function hasOwn(object, key) {
  return Object.prototype.hasOwnProperty.call(object, key);
}

function configuredKeys(environment, keys) {
  return keys.filter((key) => environment?.[key] !== undefined);
}

function authorityOverrideKeys(environment) {
  const explicit = configuredKeys(environment, AUTHORITY_OVERRIDE_KEYS);
  const prefixed = Object.keys(environment ?? {}).filter(
    (key) => key.startsWith("PARTNER_MIGRATION_") && !explicit.includes(key),
  );
  return [...new Set([...explicit, ...prefixed])];
}

function blankRange(chars, start, end) {
  for (let index = start; index < end; index += 1) {
    if (chars[index] !== "\n" && chars[index] !== "\r") chars[index] = " ";
  }
}

function maskSql(
  source,
  { preserveDoubleQuotedIdentifiers = false, preserveQuotedText = false } = {},
) {
  const chars = source.split("");
  const length = source.length;
  let index = 0;

  while (index < length) {
    if (source.startsWith("--", index)) {
      const start = index;
      index += 2;
      while (index < length && source[index] !== "\n") index += 1;
      blankRange(chars, start, index);
      continue;
    }

    if (source.startsWith("/*", index)) {
      const start = index;
      let depth = 1;
      index += 2;
      while (index < length && depth > 0) {
        if (source.startsWith("/*", index)) {
          depth += 1;
          index += 2;
        } else if (source.startsWith("*/", index)) {
          depth -= 1;
          index += 2;
        } else {
          index += 1;
        }
      }
      blankRange(chars, start, index);
      continue;
    }

    if (source[index] === "'" || source[index] === '"') {
      const quote = source[index];
      const start = index;
      index += 1;
      while (index < length) {
        if (source[index] === "\\") {
          index += Math.min(2, length - index);
          continue;
        }
        if (source[index] === quote) {
          if (source[index + 1] === quote) {
            index += 2;
            continue;
          }
          index += 1;
          break;
        }
        index += 1;
      }
      if (!preserveQuotedText && !(quote === '"' && preserveDoubleQuotedIdentifiers)) {
        blankRange(chars, start, index);
      }
      continue;
    }

    if (source[index] === "$") {
      const tagMatch = source.slice(index).match(/^\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$/);
      if (tagMatch) {
        const tag = tagMatch[0];
        const start = index;
        const endTag = source.indexOf(tag, index + tag.length);
        index = endTag === -1 ? length : endTag + tag.length;
        if (!preserveQuotedText) blankRange(chars, start, index);
        continue;
      }
    }

    index += 1;
  }

  return chars.join("");
}

function assertNoConstructedSchemaLedgerReference(source, filename) {
  const staticText = maskSql(source, {
    preserveDoubleQuotedIdentifiers: true,
    preserveQuotedText: true,
  }).toLowerCase();
  const compact = staticText.replace(/[^a-z0-9_]+/g, "");
  const hasPartnerSchema = compact.includes("partner_schema");
  const hasMigrations = compact.includes("migrations");
  const hasSchemaMigrations = compact.includes("schema_migrations");
  const hasPartner = compact.includes("partner");
  if (
    compact.includes("partner_schema_migrations") ||
    (hasPartnerSchema && hasMigrations) ||
    (hasPartner && hasSchemaMigrations)
  ) {
    fail(
      `${filename} contains a noncanonical constructed partner_schema_migrations reference or write.`,
      "invalid_schema_version",
    );
  }
}

function assertNoDynamicSchemaLedgerConstruction(source, filename) {
  const staticText = maskSql(source, {
    preserveDoubleQuotedIdentifiers: true,
    preserveQuotedText: true,
  });
  for (const statement of staticText.split(";")) {
    if (/\b(?:EXECUTE|FORMAT)\s*\(/i.test(statement) || /\bEXECUTE\b/i.test(statement)) {
      assertNoConstructedSchemaLedgerReference(statement, filename);
    }
  }
}

function assertNoQuotedSchemaLedgerReference(source, filename) {
  const length = source.length;
  let index = 0;
  while (index < length) {
    if (source.startsWith("--", index)) {
      index += 2;
      while (index < length && source[index] !== "\n") index += 1;
      continue;
    }
    if (source.startsWith("/*", index)) {
      let depth = 1;
      index += 2;
      while (index < length && depth > 0) {
        if (source.startsWith("/*", index)) {
          depth += 1;
          index += 2;
        } else if (source.startsWith("*/", index)) {
          depth -= 1;
          index += 2;
        } else {
          index += 1;
        }
      }
      continue;
    }
    if (source[index] === "'") {
      const start = index;
      index += 1;
      while (index < length) {
        if (source[index] === "\\") {
          index += Math.min(2, length - index);
          continue;
        }
        if (source[index] === "'") {
          if (source[index + 1] === "'") {
            index += 2;
            continue;
          }
          index += 1;
          break;
        }
        index += 1;
      }
      if (/\bpartner_schema_migrations\b/i.test(source.slice(start + 1, index - 1))) {
        fail(
          `${filename} contains a noncanonical partner_schema_migrations reference or write.`,
          "invalid_schema_version",
        );
      }
      assertNoConstructedSchemaLedgerReference(source.slice(start + 1, index - 1), filename);
      continue;
    }
    if (source[index] === '"') {
      const quoteStart = index;
      index += 1;
      while (index < length) {
        if (source[index] === "\\") {
          index += Math.min(2, length - index);
          continue;
        }
        if (source[index] === '"') {
          if (source[index + 1] === '"') {
            index += 2;
            continue;
          }
          index += 1;
          break;
        }
        index += 1;
      }
      if (/\bpartner_schema_migrations\b/i.test(source.slice(quoteStart + 1, index - 1))) {
        fail(
          `${filename} contains a noncanonical partner_schema_migrations reference or write.`,
          "invalid_schema_version",
        );
      }
      assertNoConstructedSchemaLedgerReference(source.slice(quoteStart + 1, index - 1), filename);
      continue;
    }
    if (source[index] === "$") {
      const tagMatch = source.slice(index).match(/^\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$/);
      if (tagMatch) {
        const tag = tagMatch[0];
        const bodyStart = index + tag.length;
        const endTag = source.indexOf(tag, bodyStart);
        const bodyEnd = endTag === -1 ? length : endTag;
        const body = source.slice(bodyStart, bodyEnd);
        assertNoConstructedSchemaLedgerReference(body, filename);
        if (/\bpartner_schema_migrations\b/i.test(maskSql(body, { preserveDoubleQuotedIdentifiers: true }))) {
          fail(
            `${filename} contains a noncanonical partner_schema_migrations reference or write.`,
            "invalid_schema_version",
          );
        }
        assertNoQuotedSchemaLedgerReference(body, filename);
        index = endTag === -1 ? length : endTag + tag.length;
        continue;
      }
    }
    index += 1;
  }
}

function extractOuterTransaction(sqlText, filename) {
  const masked = maskSql(sqlText);
  const tokens = [...masked.matchAll(/\b(BEGIN|COMMIT|ROLLBACK)\b/gi)];
  const beginMatches = [...masked.matchAll(/\bBEGIN\s*;/gi)];
  const commitMatches = [...masked.matchAll(/\bCOMMIT\s*;/gi)];

  if (
    tokens.length !== 2 ||
    tokens[0]?.[1].toUpperCase() !== "BEGIN" ||
    tokens[1]?.[1].toUpperCase() !== "COMMIT" ||
    beginMatches.length !== 1 ||
    commitMatches.length !== 1
  ) {
    fail(`${filename} must have exactly one outer BEGIN/COMMIT transaction.`, "invalid_transaction");
  }

  const beginMatch = beginMatches[0];
  const commitMatch = commitMatches[0];
  const beginEnd = beginMatch.index + beginMatch[0].length;
  const commitEnd = commitMatch.index + commitMatch[0].length;
  if (masked.slice(0, beginMatch.index).trim() || masked.slice(commitEnd).trim()) {
    fail(`${filename} must contain only one outer transaction.`, "invalid_transaction");
  }

  return sqlText.slice(beginEnd, commitMatch.index).trim();
}

const CANONICAL_SCHEMA_TABLE_DEFINITION = /^CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+partner_schema_migrations\s*\(\s*version\s+INTEGER\s+PRIMARY\s+KEY\s*,\s*applied_at\s+TEXT\s+NOT\s+NULL\s*\)$/i;
const CANONICAL_SCHEMA_VERSION_INSERT = /^INSERT\s+INTO\s+partner_schema_migrations\s*\(\s*version\s*,\s*applied_at\s*\)\s*VALUES\s*\(\s*(\d+)\s*,\s*CURRENT_TIMESTAMP(?:::TEXT)?\s*\)\s*(?:ON\s+CONFLICT\s*\(\s*version\s*\)\s*DO\s+NOTHING\s*)?$/i;

function schemaVersionDeclaration(sqlText, filename, ordinal) {
  assertNoDynamicSchemaLedgerConstruction(sqlText, filename);
  assertNoQuotedSchemaLedgerReference(sqlText, filename);
  const masked = maskSql(sqlText, { preserveDoubleQuotedIdentifiers: true });
  const statements = masked
    .split(";")
    .map((statement) => statement.trim())
    .filter(Boolean);
  const ledgerStatements = statements.filter((statement) => /\bpartner_schema_migrations\b/i.test(statement));
  const historicalException = HISTORICAL_NO_VERSION_ORDINALS.has(ordinal);
  const declarations = [];
  let canonicalTableDefinitions = 0;
  for (const statement of ledgerStatements) {
    if (ordinal === 0 && CANONICAL_SCHEMA_TABLE_DEFINITION.test(statement)) {
      canonicalTableDefinitions += 1;
      continue;
    }
    const declaration = statement.match(CANONICAL_SCHEMA_VERSION_INSERT);
    if (declaration) {
      if (historicalException) {
        fail(
          `${filename} is a historical no-version migration and must not write to partner_schema_migrations.`,
          "invalid_schema_version",
        );
      }
      declarations.push(declaration);
      continue;
    }
    fail(
      `${filename} contains a noncanonical partner_schema_migrations reference or write.`,
      "invalid_schema_version",
    );
  }

  if (historicalException) {
    if (ordinal === 0 && canonicalTableDefinitions > 1) {
      fail(`${filename} contains duplicate partner_schema_migrations table definitions.`, "invalid_schema_version");
    }
    return null;
  }

  const expected = 1000 + ordinal;
  if (declarations.length !== 1 || Number(declarations[0][1]) !== expected) {
    fail(`${filename} must declare schema version ${expected}.`, "invalid_schema_version");
  }
  return expected;
}

function validateManifestEntries(entries) {
  if (!Array.isArray(entries) || entries.length === 0) {
    fail("Partner migration manifest must contain at least one migration.", "invalid_manifest");
  }

  const normalized = entries.map((entry, index) => {
    if (!entry || typeof entry !== "object") fail(`Manifest migration ${index} is invalid.`, "invalid_manifest");
    const ordinal = Number(entry.ordinal);
    const filename = entry.filename;
    const checksum = entry.checksum ?? entry.checksumSha256 ?? entry.checksum_sha256;
    const declaredValue = hasOwn(entry, "declaredSchemaVersion")
      ? entry.declaredSchemaVersion
      : hasOwn(entry, "declared_schema_version")
        ? entry.declared_schema_version
        : hasOwn(entry, "schemaVersion")
          ? entry.schemaVersion
          : undefined;

    if (!Number.isInteger(ordinal) || ordinal < 0 || ordinal > 999) {
      fail(`Manifest migration ${index} has an invalid ordinal.`, "invalid_manifest");
    }
    if (typeof filename !== "string" || !FILENAME_PATTERN.test(filename)) {
      fail(`Manifest migration ${index} has an invalid filename.`, "invalid_manifest");
    }
    if (Number(filename.slice(0, 3)) !== ordinal) {
      fail(`Manifest migration ${filename} has a mismatched ordinal.`, "invalid_manifest");
    }
    if (typeof checksum !== "string" || !SHA256_PATTERN.test(checksum)) {
      fail(`Manifest migration ${filename} has an invalid checksum.`, "invalid_manifest");
    }
    if (declaredValue === undefined) {
      fail(`Manifest migration ${filename} is missing its declared schema version.`, "invalid_manifest");
    }
    const declaredSchemaVersion = declaredValue === null ? null : Number(declaredValue);
    if (
      declaredSchemaVersion !== null &&
      (!Number.isInteger(declaredSchemaVersion) || declaredSchemaVersion < 1)
    ) {
      fail(`Manifest migration ${filename} has an invalid declared schema version.`, "invalid_manifest");
    }
    const expectedSchemaVersion = HISTORICAL_NO_VERSION_ORDINALS.has(ordinal) ? null : 1000 + ordinal;
    if (declaredSchemaVersion !== expectedSchemaVersion) {
      fail(
        expectedSchemaVersion === null
          ? `Manifest migration ${filename} must not declare a schema version.`
          : `Manifest migration ${filename} must declare schema version ${expectedSchemaVersion}.`,
        "invalid_manifest",
      );
    }
    return { ordinal, filename, checksum, declaredSchemaVersion };
  });

  normalized.sort((left, right) => left.ordinal - right.ordinal);
  const seenOrdinals = new Set();
  normalized.forEach((entry, index) => {
    if (seenOrdinals.has(entry.ordinal)) {
      fail(`Manifest contains duplicate ordinal ${String(entry.ordinal).padStart(3, "0")}.`, "invalid_manifest");
    }
    seenOrdinals.add(entry.ordinal);
    if (entry.ordinal !== index) {
      fail(`Manifest ordinals must be contiguous from 000; found ${entry.filename}.`, "invalid_manifest");
    }
  });
  return normalized;
}

function manifestPayload(entries) {
  return {
    formatVersion: PARTNER_MANIFEST_FORMAT_VERSION,
    migrations: entries.map(({ ordinal, filename, checksum, declaredSchemaVersion }) => ({
      ordinal,
      filename,
      checksum,
      declaredSchemaVersion,
    })),
  };
}

export function canonicalPartnerMigrationManifest(manifestOrEntries) {
  if (
    manifestOrEntries &&
    !Array.isArray(manifestOrEntries) &&
    manifestOrEntries.formatVersion !== undefined &&
    manifestOrEntries.formatVersion !== PARTNER_MANIFEST_FORMAT_VERSION
  ) {
    fail("Partner migration manifest format version is unsupported.", "invalid_manifest");
  }
  const entries = Array.isArray(manifestOrEntries)
    ? manifestOrEntries
    : manifestOrEntries?.migrations;
  const normalized = validateManifestEntries(entries);
  return JSON.stringify(manifestPayload(normalized));
}

export function partnerMigrationManifestSha256(manifestOrEntries) {
  return createHash("sha256")
    .update(canonicalPartnerMigrationManifest(manifestOrEntries), "utf8")
    .digest("hex");
}

export const getPartnerMigrationManifestDigest = partnerMigrationManifestSha256;

export function buildPartnerMigrationManifest(migrations) {
  if (
    migrations &&
    !Array.isArray(migrations) &&
    migrations.formatVersion !== undefined &&
    migrations.formatVersion !== PARTNER_MANIFEST_FORMAT_VERSION
  ) {
    fail("Partner migration manifest format version is unsupported.", "invalid_manifest");
  }
  const source = Array.isArray(migrations) ? migrations : migrations?.migrations;
  const entries = validateManifestEntries(source);
  const digest = partnerMigrationManifestSha256(entries);
  if (!Array.isArray(migrations) && migrations?.digest !== undefined && migrations.digest !== digest) {
    fail("Partner migration manifest digest does not match its canonical contents.", "manifest_digest_mismatch");
  }
  return {
    ...manifestPayload(entries),
    digest,
  };
}

export function serializePartnerMigrationManifest(manifest) {
  if (!manifest || manifest.formatVersion !== PARTNER_MANIFEST_FORMAT_VERSION) {
    fail("Partner migration manifest format version is unsupported.", "invalid_manifest");
  }
  const entries = validateManifestEntries(manifest.migrations);
  const digest = partnerMigrationManifestSha256(entries);
  if (manifest.digest !== digest) {
    fail("Partner migration manifest digest does not match its canonical contents.", "manifest_digest_mismatch");
  }
  return `${JSON.stringify({ ...manifestPayload(entries), digest }, null, 2)}\n`;
}

export async function loadPartnerMigrations(options = {}) {
  const directory = typeof options === "string"
    ? options
    : options?.directory ?? PARTNER_MIGRATION_DIRECTORY;
  let directoryEntries;
  try {
    directoryEntries = await readdir(directory, { withFileTypes: true });
  } catch {
    fail("Partner migration directory could not be read.", "migration_directory_unreadable");
  }
  if (directoryEntries.length === 0) fail("No Partner Scheduling migrations were found.", "empty_migration_directory");

  const migrations = [];
  for (const directoryEntry of directoryEntries) {
    const filename = directoryEntry.name;
    const match = filename.match(FILENAME_PATTERN);
    let stats;
    try {
      stats = await lstat(join(directory, filename));
    } catch {
      fail(`Partner migration ${filename} could not be inspected.`, "migration_file_unreadable");
    }
    if (!stats.isFile() || stats.isSymbolicLink() || directoryEntry.isSymbolicLink()) {
      fail(`Partner migration entry ${filename} must be a regular non-symlink file.`, "invalid_migration_entry");
    }
    if (!match) {
      fail(`Partner migration filename ${filename} must match NNN_lowercase_slug.sql.`, "invalid_migration_filename");
    }

    const ordinal = Number(match.groups.ordinal);
    let bytes;
    try {
      bytes = await readFile(join(directory, filename));
    } catch {
      fail(`Partner migration ${filename} could not be read.`, "migration_file_unreadable");
    }
    if (bytes.includes(0)) fail(`Partner migration ${filename} contains a NUL byte.`, "invalid_migration_bytes");

    let sqlText;
    try {
      sqlText = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      fail(`Partner migration ${filename} is not valid UTF-8.`, "invalid_migration_encoding");
    }

    const transactionBody = extractOuterTransaction(sqlText, filename);
    const declaredSchemaVersion = schemaVersionDeclaration(sqlText, filename, ordinal);
    migrations.push({
      ordinal,
      filename,
      bytes,
      sqlText,
      transactionBody,
      checksum: createHash("sha256").update(bytes).digest("hex"),
      declaredSchemaVersion,
    });
  }

  migrations.sort((left, right) => left.ordinal - right.ordinal);
  const seenOrdinals = new Set();
  migrations.forEach((migration, index) => {
    if (seenOrdinals.has(migration.ordinal)) {
      fail(`Partner migrations contain duplicate ordinal ${String(migration.ordinal).padStart(3, "0")}.`, "invalid_migration_ordinal");
    }
    seenOrdinals.add(migration.ordinal);
    if (migration.ordinal !== index) {
      fail(`Partner migration ordinals must be contiguous from 000; found ${migration.filename}.`, "invalid_migration_ordinal");
    }
  });
  return migrations;
}

export const loadPartnerMigrationDirectory = loadPartnerMigrations;

export async function loadPartnerMigrationManifest(options = {}) {
  return buildPartnerMigrationManifest(await loadPartnerMigrations(options));
}

function rowsArray(rows) {
  if (Array.isArray(rows)) return rows;
  if (Array.isArray(rows?.rows)) return rows.rows;
  return [];
}

function rowChecksum(row) {
  return row?.checksum ?? row?.checksumSha256 ?? row?.checksum_sha256;
}

function rowSchemaVersion(row) {
  const keys = ["schemaVersion", "schema_version", "declaredSchemaVersion", "declared_schema_version"];
  const key = keys.find((candidate) => hasOwn(row ?? {}, candidate));
  if (!key || row[key] === undefined) return { present: false, value: undefined };
  if (row[key] === null) return { present: true, value: null };
  const value = Number(row[key]);
  if (!Number.isInteger(value)) return { present: true, value: Number.NaN };
  return { present: true, value };
}

function normalizeSchemaRows(rows) {
  const versions = [];
  for (const row of rowsArray(rows)) {
    const raw = typeof row === "number" ? row : row?.version ?? row?.schema_version ?? row?.schemaVersion;
    const version = Number(raw);
    if (!Number.isInteger(version) || version < 1) fail("Partner schema ledger contains an invalid version.", "ledger_drift");
    versions.push(version);
  }
  const counts = new Map();
  for (const version of versions) counts.set(version, (counts.get(version) ?? 0) + 1);
  for (const [version, count] of counts) {
    if (count > 1) fail(`Partner schema ledger contains duplicate version ${version}.`, "ledger_drift");
  }
  return new Set(versions);
}

export function reconcilePartnerMigrations(input, orderedRowsArgument, schemaRowsArgument) {
  const options = Array.isArray(input)
    ? { manifest: input, orderedRows: orderedRowsArgument, schemaRows: schemaRowsArgument }
    : input ?? {};
  const manifest = buildPartnerMigrationManifest(options.manifest ?? options.migrations);
  const entries = manifest.migrations;
  const orderedRows = rowsArray(options.orderedRows ?? options.appliedRows);
  const schemaVersions = normalizeSchemaRows(options.schemaRows ?? options.schemaLedgerRows);
  const byFilename = new Map(entries.map((entry) => [entry.filename, entry]));
  const declaredVersions = new Set(
    entries.flatMap((entry) => (entry.declaredSchemaVersion === null ? [] : [entry.declaredSchemaVersion])),
  );

  for (const version of schemaVersions) {
    if (!declaredVersions.has(version)) {
      fail(`Partner schema ledger contains unknown version ${version}.`, "ledger_drift");
    }
  }

  if (orderedRows.length > entries.length) {
    fail("Partner ordered migration ledger contains more rows than the manifest.", "ledger_drift");
  }

  const applied = [];
  const seenNames = new Set();
  orderedRows.forEach((row, index) => {
    const filename = row?.filename;
    if (typeof filename !== "string" || !byFilename.has(filename)) {
      fail("Partner ordered migration ledger contains an unknown migration.", "ledger_drift");
    }
    if (seenNames.has(filename)) fail("Partner ordered migration ledger contains a duplicate migration.", "ledger_drift");
    seenNames.add(filename);
    const expected = entries[index];
    if (filename !== expected.filename) {
      fail("Partner ordered migration ledger is not an exact manifest prefix.", "ledger_drift");
    }
    if (rowChecksum(row) !== expected.checksum) {
      fail(`Checksum mismatch for already-applied migration ${filename}.`, "checksum_drift");
    }

    const rowVersion = rowSchemaVersion(row);
    const expectedVersion = expected.declaredSchemaVersion;
    if (rowVersion.present) {
      if (rowVersion.value !== expectedVersion) {
        fail(`Partner ordered migration ${filename} has a mismatched schema version.`, "ledger_drift");
      }
    } else if (expectedVersion !== null && !schemaVersions.has(expectedVersion)) {
      fail(`Partner ordered migration ${filename} is missing its schema version.`, "ledger_drift");
    }
    applied.push(expected);
  });

  const pending = entries.slice(applied.length);
  for (const entry of pending) {
    if (entry.declaredSchemaVersion !== null && schemaVersions.has(entry.declaredSchemaVersion)) {
      fail(`Pending migration ${entry.filename} already has schema version ${entry.declaredSchemaVersion}.`, "ledger_drift");
    }
  }

  return {
    manifest,
    applied,
    pending,
    next: pending[0] ?? null,
    isCurrent: pending.length === 0,
    wrote: false,
  };
}

export const reconcilePartnerMigrationLedger = reconcilePartnerMigrations;

export async function applyPartnerMigrations({
  migrations,
  migrationDefinitions,
  manifest,
  orderedRows,
  schemaRows,
  beginTransaction,
  executeMigration,
  recordLedger,
  stopAfterOrdinal = null,
  onMigrationApplied,
} = {}) {
  const definitions = migrations ?? migrationDefinitions;
  if (!Array.isArray(definitions) || definitions.length === 0) {
    fail("Partner migration definitions are required to apply migrations.", "invalid_apply_input");
  }
  if (typeof beginTransaction !== "function") fail("A transaction factory is required to apply migrations.", "invalid_apply_input");
  if (typeof executeMigration !== "function" || typeof recordLedger !== "function") {
    fail("Transaction migration and ledger callbacks are required.", "invalid_apply_input");
  }

  const computedManifest = buildPartnerMigrationManifest(definitions);
  const selectedManifest = manifest ?? computedManifest;
  if (!Array.isArray(selectedManifest) && selectedManifest?.digest !== undefined && selectedManifest.digest !== computedManifest.digest) {
    fail("Partner migration manifest digest does not match its canonical contents.", "manifest_digest_mismatch");
  }
  if (partnerMigrationManifestSha256(selectedManifest) !== computedManifest.digest) {
    fail("Partner migration definitions do not match the reviewed manifest.", "manifest_digest_mismatch");
  }

  const reconciliation = reconcilePartnerMigrations({
    manifest: selectedManifest,
    orderedRows,
    schemaRows,
  });
  const byOrdinal = new Map(definitions.map((migration) => [migration.ordinal, migration]));
  let pending = reconciliation.pending;
  if (stopAfterOrdinal !== null) {
    if (!Number.isInteger(stopAfterOrdinal) || stopAfterOrdinal < 0) {
      fail("Migration stop ordinal is invalid.", "invalid_apply_input");
    }
    pending = pending.filter((entry) => entry.ordinal <= stopAfterOrdinal);
  }

  const applied = [...reconciliation.applied];
  for (const entry of pending) {
    const migration = byOrdinal.get(entry.ordinal);
    if (!migration) fail(`Migration definition ${entry.filename} is unavailable.`, "invalid_apply_input");
    try {
      await beginTransaction(async (transactionClient) => {
        await executeMigration(transactionClient, migration);
        await recordLedger(transactionClient, migration);
      });
    } catch (error) {
      if (error instanceof PartnerMigrationError) throw error;
      throw new PartnerMigrationError(
        `Migration ${entry.filename} failed; its SQL and ledger entry were rolled back.`,
        "migration_transaction_failed",
        { cause: error },
      );
    }
    applied.push(entry);
    if (onMigrationApplied) await onMigrationApplied(entry, migration);
  }

  return {
    ...reconciliation,
    applied,
    pending: reconciliation.pending.slice(applied.length - reconciliation.applied.length),
    next: applied.length < reconciliation.manifest.migrations.length
      ? reconciliation.manifest.migrations[applied.length]
      : null,
    isCurrent: applied.length === reconciliation.manifest.migrations.length,
    wrote: pending.length > 0,
    appliedCount: pending.length,
  };
}

export const applyPartnerMigrationPlan = applyPartnerMigrations;

function productionMarkerKeys(environment) {
  return PRODUCTION_MARKER_KEYS.filter((key) => {
    const value = environment?.[key];
    if (value === undefined) return false;
    if (key === "VERCEL") return true;
    return /^(production|prod|live)$/i.test(String(value).trim());
  });
}

function configuredEnvironmentMarkerKeys(environment) {
  return [
    ...configuredKeys(environment, VERCEL_MARKER_KEYS),
    ...productionMarkerKeys(environment).filter((key) => !VERCEL_MARKER_KEYS.includes(key)),
  ];
}

export function assertLocalPartnerMigrationEnvironment(environment = process.env) {
  const configuredDatabaseAliases = configuredKeys(environment, ["DATABASE_URL", ...DATABASE_ALIAS_KEYS]);
  if (configuredDatabaseAliases.length > 0) {
    fail("Local Partner migration commands reject inherited database connection settings.", "local_environment_rejected");
  }
  const markers = configuredEnvironmentMarkerKeys(environment);
  if (markers.length > 0) {
    fail("Local Partner migration commands reject production environment markers.", "local_environment_rejected");
  }
  const overrides = authorityOverrideKeys(environment);
  if (overrides.length > 0) {
    fail("Partner migration authority must be supplied as exact command-line signals; environment flags are rejected.", "local_environment_rejected");
  }
}

export const assertRehearsalEnvironmentSafe = assertLocalPartnerMigrationEnvironment;

export function classifyPartnerDatabaseUrl(databaseUrl) {
  if (typeof databaseUrl !== "string" || databaseUrl.length === 0) {
    return { kind: "missing", isProduction: false, knownProduction: false, port: null, isTransactionPooler: false };
  }
  let parsed;
  try {
    parsed = new URL(databaseUrl);
  } catch {
    return { kind: "invalid", isProduction: false, knownProduction: false, port: null, isTransactionPooler: false };
  }
  if (!/^postgres(?:ql)?:$/.test(parsed.protocol)) {
    return { kind: "invalid", isProduction: false, knownProduction: false, port: null, isTransactionPooler: false };
  }
  const host = parsed.hostname.toLowerCase().replace(/\.$/, "");
  const port = parsed.port ? Number(parsed.port) : 5432;
  const knownProduction = KNOWN_PRODUCTION_HOSTS.has(host) || host.includes("cvuwdlmlukepwfffpgdu");
  const productionMarker =
    /(^|[.-])(prod|production|live)([.-]|$)/i.test(host) ||
    host.includes("lvzion") ||
    isSupabaseProductionHost(host);
  const kind = knownProduction ? "known-production" : productionMarker ? "production-marker" : "isolated-or-unknown";
  return {
    kind,
    isProduction: kind !== "isolated-or-unknown",
    knownProduction,
    port,
    isTransactionPooler: port === 6543,
  };
}

export function parsePartnerMigrationArgs(argv = []) {
  const modes = [];
  const seenOptions = new Set();
  const options = {
    mode: "apply",
    target: "isolated",
    authority: null,
    expectedManifestSha256: null,
  };
  for (const argument of argv) {
    if (argument === "--check") modes.push("check");
    else if (argument === "--manifest") modes.push("manifest");
    else if (argument === "--rehearse") modes.push("rehearse");
    else if (argument === "--apply") modes.push("apply");
    else if (argument.startsWith("--target=")) {
      if (seenOptions.has("target")) fail("Partner migration target was supplied more than once.", "invalid_arguments");
      seenOptions.add("target");
      options.target = argument.slice("--target=".length);
    } else if (argument.startsWith("--authority=")) {
      if (seenOptions.has("authority")) fail("Partner migration authority was supplied more than once.", "invalid_arguments");
      seenOptions.add("authority");
      options.authority = argument.slice("--authority=".length);
    }
    else if (argument.startsWith("--expected-manifest-sha256=")) {
      if (seenOptions.has("expectedManifestSha256")) fail("Expected Partner migration manifest digest was supplied more than once.", "invalid_arguments");
      seenOptions.add("expectedManifestSha256");
      options.expectedManifestSha256 = argument.slice("--expected-manifest-sha256=".length);
    } else {
      fail("Unknown Partner migration command-line option.", "invalid_arguments");
    }
  }
  if (modes.length > 1) fail("Partner migration modes are mutually exclusive.", "invalid_arguments");
  if (modes.length === 1) options.mode = modes[0];
  if (options.target !== "isolated" && options.target !== "production") {
    fail("Partner migration target must be exactly isolated or production.", "invalid_arguments");
  }
  if (options.mode !== "apply" && (options.target !== "isolated" || options.authority || options.expectedManifestSha256)) {
    fail("Check, manifest, and rehearsal commands cannot carry production authority signals.", "invalid_arguments");
  }
  return options;
}

export function validatePartnerConnectionRequest({
  databaseUrl,
  target = "isolated",
  authority = null,
  expectedManifestSha256 = null,
  manifestDigest,
  environment = process.env,
} = {}) {
  const configuredAliases = configuredKeys(environment, DATABASE_ALIAS_KEYS);
  if (configuredAliases.length > 0) {
    fail("Partner migration database aliases are not accepted; use DATABASE_URL only.", "environment_rejected");
  }
  const markers = productionMarkerKeys(environment);
  if (markers.length > 0) {
    fail("Partner migration production markers must be absent during a guarded run.", "environment_rejected");
  }
  const overrides = authorityOverrideKeys(environment);
  if (overrides.length > 0) {
    fail("Partner migration authority cannot be supplied through environment flags.", "environment_rejected");
  }
  if (target !== "isolated" && target !== "production") fail("Partner migration target is invalid.", "invalid_target");
  const classification = classifyPartnerDatabaseUrl(databaseUrl);
  if (classification.kind === "missing") fail("DATABASE_URL is required to apply Partner migrations.", "database_required");
  if (classification.kind === "invalid") fail("DATABASE_URL is not a supported PostgreSQL connection string.", "database_invalid");
  if (classification.isTransactionPooler) {
    fail("Partner migrations require a session connection on port 5432, not the transaction pooler.", "transaction_pooler_rejected");
  }
  if (target === "production") {
    if (authority !== "section-9b") fail("Production Partner migrations require authority section-9b.", "authority_rejected");
    if (!SHA256_PATTERN.test(expectedManifestSha256 ?? "")) {
      fail("Production Partner migrations require an exact reviewed manifest digest.", "manifest_digest_required");
    }
    if (expectedManifestSha256 !== manifestDigest) fail("Reviewed Partner migration manifest digest does not match.", "manifest_digest_mismatch");
    if (!classification.knownProduction) fail("Production target requires the known LV Zion production database.", "production_target_rejected");
  } else {
    if (authority || expectedManifestSha256) fail("Authority signals are only valid for the production target.", "authority_rejected");
    if (classification.isProduction) fail("Production database settings cannot be used for an isolated target.", "production_target_rejected");
  }
  return { target, classification };
}

export function formatPartnerMigrationError(error) {
  if (error instanceof PartnerMigrationError) return error.message;
  return "Partner migration failed before completion.";
}
