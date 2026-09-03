import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { writeEphemeralPlaywrightConfig } from "./lv-zion-e2e-config-helper.mjs";

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const APPROVED_TEMP_PARENTS = Object.freeze(["/private/tmp", "/tmp"]);
const RUN_ROOT_PATTERN = /^lv-zion-[a-z0-9-]+-e2e(?:-[a-z0-9-]+)?$/iu;
const RUN_OWNER_FILE = ".lv-zion-e2e-owner";
const PRODUCTION_HOSTNAMES = new Set([
  "lvzion.vercel.app",
  "www.lvzion.vercel.app",
]);
const KNOWN_DATABASE_KEYS = new Set([
  "DATABASE_URL",
  "DATABASE_HOST",
  "DATABASE_PORT",
  "DATABASE_NAME",
  "DATABASE_USER",
  "DATABASE_PASSWORD",
  "DATABASE_SCHEMA",
  "DATABASE_DSN",
  "DIRECT_URL",
  "DIRECT_DATABASE_URL",
  "PARTNER_DATABASE_URL",
  "POSTGRES_URL",
  "POSTGRES_PRISMA_URL",
  "POSTGRES_URL_NON_POOLING",
  "POSTGRES_HOST",
  "POSTGRES_PORT",
  "POSTGRES_DATABASE",
  "POSTGRES_USER",
  "POSTGRES_PASSWORD",
  "POSTGRES_DB",
  "POSTGRES_DSN",
  "POSTGRESQL_URL",
  "SUPABASE_DB_URL",
  "SUPABASE_DATABASE_URL",
  "SUPABASE_POOLER_URL",
  "SUPABASE_DB_HOST",
  "SUPABASE_DB_PORT",
  "DB_URL",
  "DB_HOST",
  "DB_PORT",
  "DB_DATABASE",
  "DB_NAME",
  "DB_USER",
  "DB_PASSWORD",
  "DB_DSN",
  "PGHOST",
  "PGHOSTADDR",
  "PGPORT",
  "PGDATABASE",
  "PGUSER",
  "PGPASSWORD",
  "PGSERVICE",
  "PGSERVICEFILE",
  "PGOPTIONS",
  "PGSSLMODE",
  "PGSCHEMA",
  "MYSQL_URL",
  "MYSQL_HOST",
  "MYSQL_PORT",
  "MYSQL_DATABASE",
  "MYSQL_USER",
  "MYSQL_PASSWORD",
  "MARIADB_URL",
  "MARIADB_HOST",
  "MONGO_URI",
  "MONGODB_URI",
  "REDIS_URL",
  "REDIS_TLS_URL",
  "LIBSQL_URL",
  "TURSO_DATABASE_URL",
  "PGLITE_DIR",
  "PGLITE_DATA_DIR",
  "PRISMA_DATABASE_URL",
  "NEON_DATABASE_URL",
  "PLANETSCALE_DATABASE_URL",
  "COCKROACHDB_URL",
  "FIREBASE_DATABASE_URL",
  "FIRESTORE_EMULATOR_HOST",
]);
const VERCEL_MARKER_KEYS = new Set([
  "VERCEL_ENV",
  "VERCEL_ENVIRONMENT",
  "VERCEL_TARGET_ENV",
  "VERCEL_TARGET_ENVIRONMENT",
  "VERCEL_MODE",
  "VERCEL_DEPLOYMENT_ENV",
  "NEXT_PUBLIC_VERCEL_ENV",
]);
const HOST_KEYS = new Set([
  "LV_ZION_TEST_TARGET_HOST",
  "LV_ZION_TEST_BASE_URL",
  "TEST_TARGET_HOST",
  "PLAYWRIGHT_BASE_URL",
  "BASE_URL",
  "TARGET_HOST",
  "NEXT_PUBLIC_APP_URL",
  "NEXT_PUBLIC_SITE_URL",
  "NEXT_PUBLIC_VERCEL_URL",
  "VERCEL_PROJECT_PRODUCTION_URL",
  "APP_URL",
  "VERCEL_URL",
  "HOST",
]);
const PRIVATE_PILOT_AUTHORITY_KEYS = [
  "PREACHING_PRIVATE_PILOT_AUTO_ADMIN",
  "PREACHING_COMPANION_ENABLED",
  "PREACHING_COMPANION_PILOT_AGE_GROUP_ID",
];
const NEXT_ENV_FILE_NAMES = [
  ".env.production.local",
  ".env.local",
  ".env.production",
  ".env",
];
const INHERITED_TEMPORARY_DIRECTORY_KEYS = ["TMPDIR", "TEMP", "TMP"];

const SAFE_CHILD_ENVIRONMENT_KEYS = [
  "PATH",
  "HOME",
  "USER",
  "LOGNAME",
  "LANG",
  "LC_ALL",
  "LC_CTYPE",
  "TERM",
  "CI",
  "FORCE_COLOR",
  "TZ",
  "LV_ZION_TEST_MODE",
  "LV_ZION_TEST_PORT",
  "LV_ZION_TEST_TARGET_HOST",
  "LV_ZION_TEST_BASE_URL",
  "LV_ZION_PUBLIC_DEMO",
  "STUDY_ROOMS_ENABLED",
  "ROOMS_MEMBER_BOOKING_ENABLED",
  "ROOMS_PRIORITY_WORKFLOWS_ENABLED",
  "ROOMS_DAY_OF_ENHANCEMENTS_ENABLED",
  "PREACHING_COMPANION_ENABLED",
  "PREACHING_PRIVATE_PILOT_AUTO_ADMIN",
  "PREACHING_COMPANION_PILOT_AGE_GROUP_ID",
  "LEGACY_PRIME_TIME_ENABLED",
  "NEXT_TELEMETRY_DISABLED",
  "__NEXT_PROCESSED_ENV",
  "NODE_ENV",
  "LV_ZION_E2E_NONCE",
  "LV_ZION_E2E_TEMP_ROOT",
  "LV_ZION_E2E_READY_FILE",
];

const FICTIONAL_CHILD_ENVIRONMENT = Object.freeze({
  ADMIN_PASSCODE: "lv-zion-e2e-fictional-passcode",
  PARTNER_PIN_PEPPER: "lv-zion-e2e-fictional-pin-pepper",
  PARTNER_PASSWORD_PEPPER: "lv-zion-e2e-fictional-password-pepper",
  PARTNER_MINISTRY_ENCRYPTION_KEY_V1: Buffer.alloc(32, 7).toString("base64"),
  PARTNER_EMAIL_LOOKUP_KEY: Buffer.alloc(32, 8).toString("base64"),
  PARTNER_EMAIL_ENCRYPTION_KEY_V1: Buffer.alloc(32, 9).toString("base64"),
  PARTNER_RATE_LIMIT_KEY: "lv-zion-e2e-fictional-rate-key",
  PARTNER_EMAIL_FROM: "no-reply@example.test",
  PARTNER_EMAIL_FROM_NAME: "LV Zion test fixture",
  NEXT_PUBLIC_APP_URL: "http://127.0.0.1",
  PREACHING_PRIVATE_PILOT_TAILSCALE_HOST: "",
  PREACHING_PRIVATE_PILOT_TAILSCALE_LOGIN: "",
});

export const MEMBER_PLAYWRIGHT_CONFIG = path.join(PROJECT_ROOT, "playwright.lv-zion-member.config.ts");
export const MEMBER_PLAYWRIGHT_SPEC = path.join(PROJECT_ROOT, "tests/e2e/lv-zion-member-home.spec.ts");
export const SUPPORT_MODE_PLAYWRIGHT_SPEC = path.join(PROJECT_ROOT, "tests/e2e/lv-zion-support-mode.spec.ts");
export const MEMBER_PLAYWRIGHT_SPECS = Object.freeze([MEMBER_PLAYWRIGHT_SPEC, SUPPORT_MODE_PLAYWRIGHT_SPEC]);
export const DEFAULT_PLAYWRIGHT_CONFIG = path.join(PROJECT_ROOT, "playwright.config.ts");
export const DEFAULT_PLAYWRIGHT_SPEC = path.join(PROJECT_ROOT, "tests/e2e");
export const PROTOTYPE_PLAYWRIGHT_CONFIG = path.join(PROJECT_ROOT, "playwright.lv-zion-prototype.config.ts");
export const PROTOTYPE_PLAYWRIGHT_SPEC = path.join(PROJECT_ROOT, "docs/design/lv-zion-app/prototype/prototype.spec.ts");
export const E2E_BOUNDARY_PATH = path.join(PROJECT_ROOT, "scripts", "lv-zion-e2e-boundary.mjs");
const BOUNDARY_INNER_EXIT_FILE = "inner-server-exit.nonce";

/** @typedef {{ termTimeoutMs?: number, killTimeoutMs?: number }} TerminationOptions */

const SERVER_READY_OUTPUT_PATTERNS = Object.freeze({
  next: /(?:ready\s+in|started\s+server|listening\s+on)/iu,
  prototype: /serving\s+http/iu,
});

const OWNED_PROCESS_GROUPS = new WeakSet();

/** @typedef {{ signal: string | null }} SignalState */
/** @typedef {(phase: string) => Promise<void> | void} PhaseHook */

function isDatabaseKey(key) {
  if (KNOWN_DATABASE_KEYS.has(key)) return true;
  if (/^SQLITE(?:_|$)/i.test(key)) return true;
  if (/^PG(?:HOST|HOSTADDR|PORT|DATABASE|USER|PASSWORD|SERVICE|SERVICEFILE|OPTIONS|SSLMODE|SCHEMA)$/i.test(key)) return true;
  if (/^(?:PGLITE|LIBSQL|TURSO|MONGO|MONGODB|REDIS|MYSQL|MARIADB)(?:_|$)/i.test(key)) return true;
  if (/^(?:SUPABASE|FIREBASE|FIRESTORE|PRISMA|NEON|PLANETSCALE|COCKROACH|CONVEX|RAILWAY|HEROKU|AIVEN)(?:_|$)/i.test(key)
    && /(?:URL|HOST|PORT|DATABASE|DB|USER|PASSWORD|NAME|DSN|CONNECTION|SERVICE|POOLER|SSL|SCHEMA|PATH|FILE|DIR|EMULATOR)/i.test(key)) return true;
  if (/^(?:DATABASE|DIRECT|DB|POSTGRES|POSTGRESQL)(?:_|$)/i.test(key)) return true;
  return /(?:DATABASE|DB|POSTGRES|PG|MYSQL|MONGO|REDIS|SQLITE)(?:_|$).*(?:URL|HOST|PORT|DATABASE|DB|USER|PASSWORD|NAME|DSN|CONNECTION|SERVICE|POOLER|SSL|SCHEMA|PATH|FILE|DIR)/i.test(key);
}

function isNetworkDatabaseKey(key) {
  return isDatabaseKey(key) && !/^SQLITE(?:_|$)/i.test(key);
}

function hostnameFrom(value) {
  if (typeof value !== "string") return null;
  const candidate = value.trim();
  if (!candidate) return null;
  const address = candidate.startsWith("//")
    ? `https:${candidate}`
    : /^[a-z][a-z\d+.-]*:\/\//i.test(candidate)
      ? candidate
      : `https://${candidate}`;
  try {
    return new URL(address).hostname.toLowerCase().replace(/\.$/u, "");
  } catch {
    return null;
  }
}

function isHostKey(key) {
  return HOST_KEYS.has(key) || /(?:URL|HOST|ORIGIN|TARGET|SITE)/i.test(key);
}

function hasProductionHost(environment) {
  return Object.entries(environment).some(([key, value]) => {
    if (!isHostKey(key)) return false;
    const hostname = hostnameFrom(value);
    return hostname !== null && PRODUCTION_HOSTNAMES.has(hostname);
  });
}

function hasProductionVercelMarker(environment) {
  const productionNodeEnvironment = typeof environment.NODE_ENV === "string"
    && /^(?:production|prod)$/iu.test(environment.NODE_ENV.trim())
    && environment.LV_ZION_TEST_MODE !== "true";
  const explicitProduction = Object.entries(environment).some(([key, value]) =>
    (VERCEL_MARKER_KEYS.has(key) || /VERCEL.*(?:ENV|TARGET|MODE|PRODUCTION)/i.test(key))
    && typeof value === "string"
    && /^(?:production|prod)$/iu.test(value.trim()),
  );
  return productionNodeEnvironment
    || explicitProduction
    || (
      typeof environment.VERCEL === "string"
      && environment.VERCEL.trim() === "1"
      && typeof environment.NODE_ENV === "string"
      && /^(?:production|prod)$/iu.test(environment.NODE_ENV.trim())
  );
}

function parseEnvironmentValue(rawValue) {
  const value = rawValue.trim();
  if (!value) return "";
  const quote = value[0];
  if (quote === '"' || quote === "'") {
    const closingQuote = value.indexOf(quote, 1);
    return value.slice(1, closingQuote === -1 ? value.length : closingQuote);
  }
  return value.replace(/\s+#.*$/u, "").trim();
}

function parseEnvironmentAssignments(contents) {
  return contents
    .replace(/^\uFEFF/u, "")
    .split(/\r?\n/u)
    .flatMap((line) => {
      const assignment = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/u);
      if (!assignment) return [];
      return [{ key: assignment[1], value: parseEnvironmentValue(assignment[2]) }];
    });
}

function readProjectEnvironmentAssignments(projectRoot) {
  const assignments = [];
  for (const fileName of NEXT_ENV_FILE_NAMES) {
    let contents;
    try {
      contents = fs.readFileSync(path.join(projectRoot, fileName), "utf8");
    } catch (error) {
      if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") {
        continue;
      }
      throw new Error("LV Zion member E2E could not inspect project environment files.");
    }
    assignments.push(...parseEnvironmentAssignments(contents));
  }
  return assignments;
}

function hasProductionHostAssignment(assignments) {
  return assignments.some(({ key, value }) => {
    if (!isHostKey(key)) return false;
    const hostname = hostnameFrom(value);
    return hostname !== null && PRODUCTION_HOSTNAMES.has(hostname);
  });
}

function hasProductionVercelMarkerAssignment(assignments) {
  const explicitProduction = assignments.some(({ key, value }) =>
    (VERCEL_MARKER_KEYS.has(key) || /VERCEL.*(?:ENV|TARGET|MODE|PRODUCTION)/i.test(key))
    && /^(?:production|prod)$/iu.test(value.trim()),
  );
  return explicitProduction
    || (
      assignments.some(({ key, value }) => key === "VERCEL" && value.trim() === "1")
      && assignments.some(({ key, value }) => key === "NODE_ENV" && /^(?:production|prod)$/iu.test(value.trim()))
    );
}

/**
 * Check inherited process configuration before creating temp state or starting Next.
 * Error messages name only the rejected category, never an environment value.
 */
/**
 * @param {Record<string, string | undefined>} environment
 * @param {string} projectRoot
 */
export function validateMemberE2EEnvironment(environment = process.env, projectRoot = PROJECT_ROOT) {
  if (INHERITED_TEMPORARY_DIRECTORY_KEYS.some((key) => environment[key]?.trim())) {
    throw new Error("LV Zion member E2E refuses inherited temporary directory configuration.");
  }
  const databaseKey = Object.keys(environment).find((key) => isDatabaseKey(key));
  if (databaseKey) {
    throw new Error("LV Zion member E2E refuses inherited database configuration.");
  }
  if (hasProductionHost(environment)) {
    throw new Error("LV Zion member E2E refuses a production host.");
  }
  if (hasProductionVercelMarker(environment)) {
    throw new Error("LV Zion member E2E refuses a Vercel production environment.");
  }
  const nonLoopbackTarget = [
    "LV_ZION_TEST_TARGET_HOST",
    "LV_ZION_TEST_BASE_URL",
    "PLAYWRIGHT_BASE_URL",
    "BASE_URL",
    "TARGET_HOST",
  ].find((key) => {
    const value = environment[key];
    if (!value?.trim()) return false;
    const hostname = hostnameFrom(value);
    return hostname !== "127.0.0.1" && hostname !== "localhost" && hostname !== "::1";
  });
  if (nonLoopbackTarget) {
    throw new Error("LV Zion member E2E requires a loopback target host.");
  }
  const workerOverride = ["PLAYWRIGHT_WORKERS", "PW_TEST_WORKERS", "E2E_WORKERS", "TEST_WORKERS"]
    .find((key) => Object.prototype.hasOwnProperty.call(environment, key));
  if (workerOverride && environment[workerOverride]?.trim() !== "1") {
    throw new Error("LV Zion member E2E requires exactly one worker.");
  }
  const projectAssignments = readProjectEnvironmentAssignments(projectRoot);
  // A local SQLite value may remain in the project .env.local for the normal
  // app, but the child environment below must own the actual test database.
  // Network and production database configuration stays fail-closed here.
  if (projectAssignments.some(({ key }) => isNetworkDatabaseKey(key))) {
    throw new Error("LV Zion member E2E refuses database configuration in project environment files.");
  }
  if (hasProductionHostAssignment(projectAssignments)) {
    throw new Error("LV Zion member E2E refuses a production host in project environment files.");
  }
  if (hasProductionVercelMarkerAssignment(projectAssignments)) {
    throw new Error("LV Zion member E2E refuses a Vercel production environment in project environment files.");
  }
}

/**
 * @param {Record<string, string | undefined>} environment
 * @param {string} sqlitePath
 * @param {string} [temporaryRoot]
 * @returns {Record<string, string | undefined>}
 */
export function createMemberE2EChildEnvironment(
  environment,
  sqlitePath,
  temporaryRoot = path.dirname(sqlitePath),
) {
  validateMemberE2EEnvironment(environment);
  assertFreshTemporarySqlitePath(sqlitePath, temporaryRoot, environment.LV_ZION_E2E_NONCE);

  const sanitized = {};
  for (const key of SAFE_CHILD_ENVIRONMENT_KEYS) {
    if (typeof environment[key] === "string") sanitized[key] = environment[key];
  }
  for (const [key, value] of Object.entries(FICTIONAL_CHILD_ENVIRONMENT)) sanitized[key] = value;
  for (const key of PRIVATE_PILOT_AUTHORITY_KEYS) delete sanitized[key];
  sanitized.NODE_ENV = "production";
  sanitized.SQLITE_PATH = sqlitePath;
  sanitized.LV_ZION_E2E_TEMP_ROOT = path.resolve(temporaryRoot);
  sanitized.LV_ZION_TEST_MODE = "true";
  sanitized.npm_config_cache = "/tmp/npm-cache";
  sanitized.PREACHING_PRIVATE_PILOT_AUTO_ADMIN = "false";
  sanitized.PREACHING_COMPANION_ENABLED = "false";
  sanitized.PREACHING_COMPANION_PILOT_AGE_GROUP_ID = "";
  // The member-home and support-mode specs test the real /worship and /rooms
  // routes while signed out. `.env.local` sets LV_ZION_PUBLIC_DEMO=false for
  // normal dev/start, but __NEXT_PROCESSED_ENV below makes Next skip project
  // .env files for this child, so without an explicit value here
  // `isPublicDemoMode()` defaults true and the proxy 307s /rooms and /worship
  // to their read-only /demo/* pages before the real page (and its
  // /api/partner/me call) ever renders. `playwrightWebServerEnvironment` in
  // lv-zion-playwright-config-helper.ts already declares "false" as this
  // spec's intended environment; this launcher bypasses that webServer block
  // entirely, so the flag has to be forced here too, alongside the sibling
  // flags above.
  sanitized.LV_ZION_PUBLIC_DEMO = "false";
  // @next/env treats this internal marker as an already-processed child
  // environment. Next 16 therefore skips project .env files for build/start.
  sanitized.__NEXT_PROCESSED_ENV = "true";
  sanitized.NEXT_TELEMETRY_DISABLED = "1";
  validateMemberE2EChildEnvironment(sanitized, temporaryRoot);
  return sanitized;
}

export function validateMemberE2EChildEnvironment(environment, temporaryRoot) {
  const databaseKeys = Object.keys(environment).filter((key) => isDatabaseKey(key));
  if (databaseKeys.length !== 1 || databaseKeys[0] !== "SQLITE_PATH") {
    throw new Error("LV Zion child requires exactly one temporary SQLite database.");
  }
  const resolvedRoot = path.resolve(temporaryRoot);
  const resolvedSqlitePath = path.resolve(environment.SQLITE_PATH ?? "");
  if (!resolvedSqlitePath.startsWith(`${resolvedRoot}${path.sep}`)) {
    throw new Error("LV Zion child SQLite database must stay inside its run root.");
  }
  assertFreshTemporarySqlitePath(environment.SQLITE_PATH, temporaryRoot, environment.LV_ZION_E2E_NONCE);
  if (hasProductionHost(environment)) {
    throw new Error("LV Zion child refuses a production host.");
  }
  if (hasProductionVercelMarker(environment)) {
    throw new Error("LV Zion child refuses a Vercel production environment.");
  }
}

function assertFreshTemporarySqlitePath(sqlitePath, temporaryRoot, expectedNonce) {
  if (typeof sqlitePath !== "string" || !path.isAbsolute(sqlitePath)) {
    throw new Error("LV Zion member E2E requires an absolute temporary SQLite path.");
  }
  const resolved = path.resolve(sqlitePath);
  const resolvedRoot = path.resolve(temporaryRoot);
  assertPrivateRunRoot(resolvedRoot, expectedNonce);
  assertNoSymlinkSegments(path.dirname(resolved));
  const insideTemporaryRoot = resolved.startsWith(`${resolvedRoot}${path.sep}`);
  const sqliteStat = lstatOrNull(resolved);
  if (!insideTemporaryRoot || sqliteStat !== null) {
    throw new Error("LV Zion member E2E requires a fresh temporary SQLite path.");
  }
  const parent = path.basename(path.dirname(resolved));
  if (!RUN_ROOT_PATTERN.test(parent)) {
    throw new Error("LV Zion member E2E requires a unique temporary SQLite directory.");
  }
}

function lstatOrNull(candidate) {
  try {
    return fs.lstatSync(candidate);
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") return null;
    throw error;
  }
}

function fixedTemporaryParents() {
  return APPROVED_TEMP_PARENTS.filter((candidate) => {
    const stat = lstatOrNull(candidate);
    if (!stat || !stat.isDirectory() || stat.isSymbolicLink()) return false;
    return fs.realpathSync(candidate) === path.resolve(candidate);
  });
}

function assertNoSymlinkSegments(candidate) {
  const resolved = path.resolve(candidate);
  const parsed = path.parse(resolved);
  let current = parsed.root;
  for (const segment of resolved.slice(parsed.root.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, segment);
    const stat = fs.lstatSync(current);
    if (stat.isSymbolicLink()) throw new Error("LV Zion E2E refuses symlinked temporary state.");
  }
  if (fs.realpathSync(resolved) !== resolved) {
    throw new Error("LV Zion E2E refuses redirected temporary state.");
  }
}

function assertPrivateRunRoot(temporaryRoot, expectedNonce) {
  const resolvedRoot = path.resolve(temporaryRoot);
  const approvedParent = fixedTemporaryParents().find((candidate) =>
    resolvedRoot.startsWith(`${path.resolve(candidate)}${path.sep}`),
  );
  if (!approvedParent || !path.isAbsolute(temporaryRoot)) {
    throw new Error("LV Zion E2E requires an isolated temporary run root.");
  }
  const rootStat = lstatOrNull(resolvedRoot);
  if (!rootStat) {
    throw new Error("LV Zion E2E requires an existing temporary run root.");
  }
  assertNoSymlinkSegments(resolvedRoot);
  const stat = rootStat;
  if (!stat.isDirectory() || stat.isSymbolicLink()) {
    throw new Error("LV Zion E2E requires an existing temporary run root.");
  }
  if ((stat.mode & 0o777) !== 0o700) {
    throw new Error("LV Zion E2E requires a private temporary run root.");
  }
  if (typeof process.getuid === "function" && stat.uid !== process.getuid()) {
    throw new Error("LV Zion E2E requires a run root owned by the launcher.");
  }
  if (!RUN_ROOT_PATTERN.test(path.basename(resolvedRoot))) {
    throw new Error("LV Zion E2E requires a unique temporary run root.");
  }
  if (expectedNonce !== undefined) {
    const ownerFile = path.join(resolvedRoot, RUN_OWNER_FILE);
    const ownerStat = lstatOrNull(ownerFile);
    if (!ownerStat || ownerStat.isSymbolicLink() || !ownerStat.isFile()
      || (ownerStat.mode & 0o777) !== 0o600
      || (typeof process.getuid === "function" && ownerStat.uid !== process.getuid())
      || fs.readFileSync(ownerFile, "utf8") !== `${expectedNonce}\n`) {
      throw new Error("LV Zion E2E requires a launcher-owned temporary run root.");
    }
  }
}

export function requestedPort(environment, defaultPort = "3218") {
  const value = environment.LV_ZION_TEST_PORT?.trim() || defaultPort;
  const port = Number(value);
  if (!/^\d{2,5}$/u.test(value) || !Number.isInteger(port) || port < 1024 || port > 65535) {
    throw new Error("LV_ZION_TEST_PORT must be a local port between 1024 and 65535.");
  }
  return value;
}

export function childExitCode(result) {
  if (result.signal) return 1;
  return typeof result.code === "number" ? result.code : 1;
}

export function allocateLoopbackPort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      if (!address || typeof address === "string") {
        probe.close();
        reject(new Error("LV Zion E2E could not allocate a loopback port."));
        return;
      }
      const value = String(address.port);
      probe.close((error) => error ? reject(error) : resolve(value));
    });
  });
}

export function assertLoopbackPortAvailable(port) {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once("error", () => reject(new Error("LV Zion E2E loopback port is already occupied.")));
    probe.listen(Number(port), "127.0.0.1", () => {
      probe.close((error) => error ? reject(error) : resolve());
    });
  });
}

function assertSupportedLauncherPlatform(mode) {
  if (process.platform === "win32" && mode !== "validate-only") {
    throw new Error("LV Zion E2E launchers fail closed on Windows before child startup.");
  }
}

async function resolveLoopbackPort(environment, defaultPort) {
  return environment.LV_ZION_TEST_PORT?.trim()
    ? requestedPort(environment, defaultPort)
    : allocateLoopbackPort();
}

function isMainModule() {
  return process.argv[1]
    && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
}

function spawnOptions(environment, { detached = true, stdio = "inherit" } = {}) {
  return {
    cwd: PROJECT_ROOT,
    env: environment,
    stdio,
    detached: detached && process.platform !== "win32",
  };
}

function spawnOwned(command, argumentsList, environment, options = {}) {
  const child = spawn(command, argumentsList, spawnOptions(environment, options));
  if (options.detached !== false && process.platform !== "win32") OWNED_PROCESS_GROUPS.add(child);
  return child;
}

/** @returns {import("node:child_process").ChildProcess} */
export function spawnOwnedProcess(command, argumentsList, environment, options = {}) {
  return spawnOwned(command, argumentsList, environment, options);
}

function signalOwnedChild(child, signal) {
  if (!child) return;
  const groupAlive = ownedProcessGroupAlive(child);
  if (childHasExited(child) && !groupAlive) return;
  if (OWNED_PROCESS_GROUPS.has(child) && child.pid) {
    try {
      process.kill(-child.pid, signal);
      return;
    } catch (error) {
      if (error && typeof error === "object" && error.code === "ESRCH") return;
    }
  }
  try {
    child.kill(signal);
  } catch (error) {
    if (!(error && typeof error === "object" && error.code === "ESRCH")) throw error;
  }
}

function childHasExited(child) {
  return !child || child.exitCode !== null || child.signalCode !== null;
}

function ownedProcessGroupAlive(child) {
  if (process.platform === "win32" || !OWNED_PROCESS_GROUPS.has(child) || !child?.pid) return false;
  try {
    process.kill(-child.pid, 0);
    return true;
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "EPERM") return true;
    return false;
  }
}

async function waitForOwnedProcessGroupGone(child, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (ownedProcessGroupAlive(child) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  return !ownedProcessGroupAlive(child);
}

function waitForChildExitBounded(child, timeoutMs) {
  if (childHasExited(child)) return Promise.resolve({ exited: true });
  return new Promise((resolve) => {
    let settled = false;
    const timer = setTimeout(() => finish({ exited: false }), timeoutMs);
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.off("exit", onExit);
      child.off("error", onError);
      resolve(result);
    };
    const onExit = (code, signal) => finish({ exited: true, code, signal });
    const onError = () => finish({ exited: true });
    child.once("exit", onExit);
    child.once("error", onError);
  });
}

/** @param {import("node:child_process").ChildProcess | null | undefined} child */
export async function terminateOwnedChild(child, {
  termTimeoutMs = 3_000,
  killTimeoutMs = 3_000,
} = {}) {
  if (childHasExited(child) && !ownedProcessGroupAlive(child)) {
    return { exited: true, escalated: false };
  }
  // Determine whether this is a real OS process. EventEmitter stubs used by
  // test harnesses have no PID and never emit "exit", so timer-based waits
  // inside waitForChildExitBounded would be the only resolution mechanism;
  // under CPU load those timers can be delayed far beyond any test deadline.
  // For stubs we give exactly one event-loop tick (setImmediate) instead of a
  // full timed wait. A real ChildProcess always emits "exit" within one tick
  // after the kernel delivers SIGKILL, so real children are unaffected.
  const hasRealPid = typeof child?.pid === "number" && child.pid > 0;
  const waitForExit = hasRealPid
    ? (ms) => waitForChildExitBounded(child, ms)
    : () => new Promise((resolve) =>
        setImmediate(() => resolve({ exited: childHasExited(child) })),
      );
  signalOwnedChild(child, "SIGTERM");
  let status = await waitForExit(termTimeoutMs);
  const groupGoneAfterTerm = await waitForOwnedProcessGroupGone(child, termTimeoutMs);
  if (status.exited && groupGoneAfterTerm) return { ...status, escalated: false };
  signalOwnedChild(child, "SIGKILL");
  if (!status.exited) status = await waitForExit(killTimeoutMs);
  const groupGoneAfterKill = await waitForOwnedProcessGroupGone(child, killTimeoutMs);
  if (!status.exited || !groupGoneAfterKill) {
    throw new Error("LV Zion E2E could not confirm owned process cleanup.");
  }
  return { ...status, escalated: true };
}

function runNext(nextBinary, argumentsList, environment, onStart = () => {}) {
  return new Promise((resolve, reject) => {
    const child = spawnOwned(process.execPath, [nextBinary, ...argumentsList], environment);
    onStart(child);
    child.once("error", reject);
    child.once("exit", (code, signal) => resolve({ code, signal }));
  });
}

function createTemporaryRunDirectory(prefix, nonce) {
  if (!/^[a-z0-9-]+$/iu.test(prefix)) {
    throw new Error("LV Zion E2E requires a safe temporary run prefix.");
  }
  const approvedParent = fixedTemporaryParents()[0];
  if (!approvedParent) throw new Error("LV Zion E2E could not find an approved temporary parent.");
  const temporaryDirectory = fs.mkdtempSync(path.join(approvedParent, `${prefix}-`));
  try {
    fs.chmodSync(temporaryDirectory, 0o700);
    assertPrivateRunRoot(temporaryDirectory);
    const ownerFile = path.join(temporaryDirectory, RUN_OWNER_FILE);
    fs.writeFileSync(ownerFile, `${nonce}\n`, { encoding: "utf8", mode: 0o600 });
    assertPrivateRunRoot(temporaryDirectory, nonce);
    return temporaryDirectory;
  } catch (error) {
    fs.rmSync(temporaryDirectory, { recursive: true, force: true });
    throw error;
  }
}

function existingTemporaryRunDirectory(environment, prefix, nonce) {
  const requestedRoot = environment.LV_ZION_E2E_TEMP_ROOT?.trim();
  if (!requestedRoot) return { path: createTemporaryRunDirectory(prefix, nonce), owned: true };
  if (!path.isAbsolute(requestedRoot)) throw new Error("LV Zion E2E requires an absolute temporary run root.");
  const resolvedRoot = path.resolve(requestedRoot);
  assertPrivateRunRoot(resolvedRoot, nonce);
  return { path: resolvedRoot, owned: false };
}

function waitForChildExit(child) {
  if (childHasExited(child)) {
    return Promise.resolve({ code: child?.exitCode ?? null, signal: child?.signalCode ?? null });
  }
  return new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", (code, signal) => resolve({ code, signal }));
  });
}

function waitForLoopbackServer(port, child) {
  const address = `http://127.0.0.1:${port}/`;
  return new Promise((resolve, reject) => {
    const deadline = Date.now() + 30_000;
    let settled = false;
    let timer;
    const finish = (callback, value) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      child.off("exit", onExit);
      callback(value);
    };
    const onExit = (code, signal) => finish(reject, new Error(
      `LV Zion E2E server exited before readiness (${signal ?? code ?? "unknown"}).`,
    ));
    child.once("exit", onExit);
    const probe = async () => {
      if (Date.now() >= deadline) {
        finish(reject, new Error("LV Zion E2E server did not become ready on loopback."));
        return;
      }
      try {
        if (childHasExited(child)) throw new Error("server child exited");
        await fetch(address, { signal: AbortSignal.timeout(1_000) });
        if (childHasExited(child)) throw new Error("server child exited");
        setTimeout(() => {
          if (childHasExited(child)) {
            finish(reject, new Error("LV Zion E2E server exited before readiness."));
          } else {
            finish(resolve);
          }
        }, 0);
      } catch {
        timer = setTimeout(probe, 100);
      }
    };
    probe();
  });
}

function waitForServerOutput(child, pattern, label) {
  return new Promise((resolve, reject) => {
    let output = "";
    let settled = false;
    const finish = (callback, value) => {
      if (settled) return;
      settled = true;
      child.stdout?.off("data", onData);
      child.stderr?.off("data", onData);
      child.off("exit", onExit);
      child.off("error", onError);
      callback(value);
    };
    const onData = (chunk) => {
      const text = chunk.toString();
      output = `${output}${text}`.slice(-4_096);
      process.stdout.write(text);
      if (pattern.test(output) && !childHasExited(child)) finish(resolve);
    };
    const onExit = (code, signal) => finish(reject, new Error(
      `LV Zion ${label} server exited before exact child attestation (${signal ?? code ?? "unknown"}).`,
    ));
    const onError = () => finish(reject, new Error(`LV Zion ${label} server could not be observed.`));
    child.stdout?.on("data", onData);
    child.stderr?.on("data", onData);
    child.once("exit", onExit);
    child.once("error", onError);
  });
}

function runPlaywright(playwrightArguments, environment, onStart = () => {}) {
  const playwrightCli = path.join(PROJECT_ROOT, "node_modules", "@playwright", "test", "cli.js");
  return new Promise((resolve, reject) => {
    const child = spawnOwned(process.execPath, [playwrightCli, ...playwrightArguments], environment);
    onStart(child);
    child.once("error", reject);
    child.once("exit", (code, signal) => resolve({ code, signal }));
  });
}

async function runPlaywrightWithBoundary({
  playwrightArguments,
  environment,
  serverChild,
  boundaryRoot,
  nonce,
  playwrightTerminationOptions = /** @type {TerminationOptions | undefined} */ (undefined),
  playwrightRunner,
  shouldBlockPlaywrightStart = () => false,
  shutdownOutcome = null,
  onStart,
}) {
  let playwrightChild = null;
  let boundaryFailed = false;
  let playwrightStartBlocked = false;
  const boundaryResult = waitForChildExit(serverChild)
    .then((result) => ({ kind: "boundary", result }))
    .catch((error) => ({ kind: "boundary-error", error }));
  const innerExitResult = waitForBoundaryInnerExit(serverChild, boundaryRoot, nonce)
    .then(() => ({ kind: "inner-exit" }))
    .catch((error) => ({ kind: "inner-exit-error", error }));
  const playwrightResult = Promise.resolve().then(async () => {
    await new Promise((resolve) => setImmediate(resolve));
    if (childHasExited(serverChild) || shouldBlockPlaywrightStart()) {
      return { kind: "boundary-error", error: new Error("LV Zion E2E server boundary exited before Playwright.") };
    }
    try {
      const result = await playwrightRunner(
        playwrightArguments,
        environment,
        (child) => {
          playwrightChild = child;
          onStart(child);
          if (boundaryFailed || playwrightStartBlocked || shouldBlockPlaywrightStart()) {
            void terminateOwnedChild(child, playwrightTerminationOptions).catch(() => undefined);
          }
        },
      );
      return { kind: "playwright", result };
    } catch (error) {
      return { kind: "playwright-error", error };
    }
  });
  const raceResults = [boundaryResult, innerExitResult, playwrightResult];
  if (shutdownOutcome) raceResults.push(shutdownOutcome);
  const first = await Promise.race(raceResults);
  if (first.kind === "shutdown-error") throw first.error;
  if (first.kind === "shutdown") {
    throw new Error("LV Zion E2E interrupted during phased cleanup.");
  }
  if (first.kind !== "playwright") {
    boundaryFailed = true;
    playwrightStartBlocked = true;
    if (playwrightChild) await terminateOwnedChild(playwrightChild, playwrightTerminationOptions);
    await playwrightResult.catch(() => undefined);
    if (first.kind === "playwright-error") throw first.error;
    throw new Error("LV Zion E2E attested server boundary exited during Playwright.");
  }
  if (childHasExited(serverChild)) {
    throw new Error("LV Zion E2E attested server boundary exited during Playwright.");
  }
  return first.result;
}

function waitForBoundaryInnerExit(child, root, nonce) {
  const markerPath = path.join(path.resolve(root), BOUNDARY_INNER_EXIT_FILE);
  return new Promise((resolve, reject) => {
    let timer;
    let settled = false;
    const finish = (callback, value) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      child.off("exit", onExit);
      callback(value);
    };
    const onExit = (code, signal) => finish(reject, new Error(
      `LV Zion E2E server boundary exited without inner shutdown attestation (${signal ?? code ?? "unknown"}).`,
    ));
    const poll = () => {
      try {
        if (fs.readFileSync(markerPath, "utf8") === `${nonce}\n`) {
          finish(resolve);
          return;
        }
      } catch (error) {
        if (!(error && typeof error === "object" && "code" in error && error.code === "ENOENT")) {
          finish(reject, error);
          return;
        }
      }
      if (childHasExited(child)) {
        finish(reject, new Error("LV Zion E2E server boundary exited without inner shutdown attestation."));
        return;
      }
      timer = setTimeout(poll, 25);
    };
    child.once("exit", onExit);
    poll();
  });
}

function writeReadinessMarker(root, readyFile, nonce) {
  const resolvedRoot = path.resolve(root);
  const resolvedFile = path.resolve(readyFile);
  if (!resolvedFile.startsWith(`${resolvedRoot}${path.sep}`)) {
    throw new Error("LV Zion E2E readiness file must stay inside its run root.");
  }
  fs.writeFileSync(resolvedFile, `${nonce}\n`, { encoding: "utf8", mode: 0o600 });
}

function emitServerAttestation(root, readyFile, nonce) {
  writeReadinessMarker(root, readyFile, nonce);
  const identityFile = path.join(path.resolve(root), "server-ready.identity");
  const attestation = `LV_ZION_E2E_SERVER_ATTESTED pid=${process.pid} nonce=${nonce}`;
  fs.writeFileSync(identityFile, `${attestation}\n`, { encoding: "utf8", mode: 0o600 });
  process.stdout.write(`${attestation}\n`);
}

function requireRunNonce(environment) {
  const nonce = environment.LV_ZION_E2E_NONCE?.trim();
  if (!nonce) throw new Error("LV Zion E2E requires a fresh per-run nonce.");
  return nonce;
}

function readinessFile(environment, root) {
  const requested = environment.LV_ZION_E2E_READY_FILE?.trim();
  return requested ? path.resolve(requested) : path.join(root, "server-ready.nonce");
}

async function runNextServerOnly({ nextBinary, port, environment, root, readyFile, nonce, onStart, checkSignal = () => {} }) {
  await assertLoopbackPortAvailable(port);
  checkSignal();
  const child = spawnOwned(
    process.execPath,
    [nextBinary, "start", "--hostname", "127.0.0.1", "--port", port],
    environment,
    { detached: false, stdio: ["ignore", "pipe", "pipe"] },
  );
  onStart(child);
  await waitForServerOutput(child, SERVER_READY_OUTPUT_PATTERNS.next, "member");
  checkSignal();
  await waitForLoopbackServer(port, child);
  checkSignal();
  emitServerAttestation(root, readyFile, nonce);
  return waitForChildExit(child);
}

async function runPrototypeServerOnly({ port, environment, root, readyFile, nonce, onStart, checkSignal = () => {} }) {
  await assertLoopbackPortAvailable(port);
  checkSignal();
  const child = spawnOwned(
    "python3",
    ["-u", "-m", "http.server", port, "--bind", "127.0.0.1", "--directory", PROJECT_ROOT],
    environment,
    { detached: false, stdio: ["ignore", "pipe", "pipe"] },
  );
  onStart(child);
  await waitForServerOutput(child, SERVER_READY_OUTPUT_PATTERNS.prototype, "prototype");
  checkSignal();
  await waitForLoopbackServer(port, child);
  checkSignal();
  emitServerAttestation(root, readyFile, nonce);
  return waitForChildExit(child);
}

/** @returns {import("node:child_process").ChildProcess} */
function spawnServerBoundary({ boundaryPath, launcherPath, mode, publicPort, innerPort, environment, root, readyFile, nonce, onStart }) {
  const child = spawnOwned(
    process.execPath,
    [
      boundaryPath,
      "--launcher", launcherPath,
      "--mode", mode === "prototype-run" ? "prototype" : "next",
      "--public-port", publicPort,
      "--inner-port", innerPort,
      "--root", root,
      "--ready-file", readyFile,
      "--nonce", nonce,
    ],
    environment,
    { stdio: ["ignore", "pipe", "pipe"] },
  );
  onStart(child);
  return child;
}

async function waitForServerBoundaryAttestation(child, readyFile, nonce) {
  const deadline = Date.now() + 30_000;
  let output = "";
  let childError = false;
  const onData = (chunk) => {
    const text = chunk.toString();
    output = `${output}${text}`.slice(-8_192);
    process.stdout.write(text);
  };
  const onError = () => { childError = true; };
  child.stdout?.on("data", onData);
  child.stderr?.on("data", onData);
  child.once("error", onError);
  try {
    while (Date.now() < deadline) {
      if (childError) throw new Error("LV Zion E2E server boundary could not start.");
      if (childHasExited(child)) {
        throw new Error("LV Zion E2E server boundary exited before exact child attestation.");
      }
      const expectedAttestation = `LV_ZION_E2E_BOUNDARY_ATTESTED pid=${child.pid} nonce=${nonce}`;
      if (output.includes(expectedAttestation) && fs.existsSync(readyFile)) {
        const contents = fs.readFileSync(readyFile, "utf8");
        if (contents !== `${nonce}\n`) {
          throw new Error("LV Zion E2E server boundary returned an invalid run nonce.");
        }
        if (childHasExited(child)) {
          throw new Error("LV Zion E2E server boundary exited after exact child attestation.");
        }
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  } finally {
    child.stdout?.off("data", onData);
    child.stderr?.off("data", onData);
    child.off("error", onError);
  }
  throw new Error("LV Zion E2E server boundary did not return its fresh run nonce.");
}

async function verifyBoundaryAttestation(port, child, nonce) {
  const response = await fetch(`http://127.0.0.1:${port}/__lv_zion_e2e_attestation`, {
    signal: AbortSignal.timeout(1_000),
  });
  if (!response.ok) throw new Error("LV Zion E2E boundary attestation endpoint failed.");
  const body = await response.json();
  if (body?.listenerPid !== child.pid || body?.nonce !== nonce) {
    throw new Error("LV Zion E2E boundary attestation identity did not match the spawned child.");
  }
}

function assertReadinessMarker(root, readyFile, nonce) {
  const resolvedRoot = path.resolve(root);
  const resolvedFile = path.resolve(readyFile);
  if (!resolvedFile.startsWith(`${resolvedRoot}${path.sep}`)) {
    throw new Error("LV Zion E2E readiness file must stay inside its run root.");
  }
  if (!fs.existsSync(resolvedFile) || fs.readFileSync(resolvedFile, "utf8") !== `${nonce}\n`) {
    throw new Error("LV Zion E2E server did not return its fresh run nonce.");
  }
}

export function playwrightCommand(configPath, specPath) {
  const specPaths = Array.isArray(specPath) ? specPath : [specPath];
  return ["test", `--config=${configPath}`, ...specPaths, "--workers=1"];
}

function assertOneWorkerArgument(argumentsList) {
  if (!Array.isArray(argumentsList)
    || argumentsList.filter((argument) => argument === "--workers=1").length !== 1) {
    throw new Error("LV Zion E2E requires exactly one Playwright worker.");
  }
}

export async function runLVZionE2ELauncher({
  environment = process.env,
  label = "LV Zion",
  port = "3218",
  temporaryPrefix = "lv-zion-member-e2e",
  databaseFile = "member-home.sqlite",
  configPath = MEMBER_PLAYWRIGHT_CONFIG,
  specPath = MEMBER_PLAYWRIGHT_SPECS,
  playwrightArguments = playwrightCommand(configPath, specPath),
  projectRoot = PROJECT_ROOT,
  mode = "run",
  buildRunner = runNext,
  playwrightRunner = runPlaywright,
  portAvailabilityChecker = assertLoopbackPortAvailable,
  serverBoundaryRunner = spawnServerBoundary,
  boundaryPath = E2E_BOUNDARY_PATH,
  serverLauncherPath = path.join(PROJECT_ROOT, "scripts", "start-lv-zion-member-e2e.mjs"),
  innerPortAllocator = allocateLoopbackPort,
  boundaryAttestationChecker = verifyBoundaryAttestation,
  playwrightTerminationOptions,
  signalState = /** @type {SignalState} */ ({ signal: null }),
  phaseHook = /** @type {PhaseHook} */ (async () => {}),
} = {}) {
  if (projectRoot !== PROJECT_ROOT) {
    throw new Error("LV Zion E2E launchers require the canonical project root.");
  }
  validateMemberE2EEnvironment(environment, projectRoot);
  if (mode === "validate-only") {
    console.log(`${label} E2E environment is safe.`);
    return 0;
  }
  assertSupportedLauncherPlatform(mode);
  if (![
    "server-only",
    "prototype-server-only",
    "run",
    "full-run",
    "prototype-run",
    "prototype-list",
    "full-list",
  ].includes(mode)) {
    throw new Error("Unknown launcher mode.");
  }

  if (mode === "prototype-run" || mode === "prototype-list") {
    configPath = PROTOTYPE_PLAYWRIGHT_CONFIG;
    specPath = PROTOTYPE_PLAYWRIGHT_SPEC;
    playwrightArguments = playwrightCommand(configPath, specPath);
    if (mode === "prototype-list") playwrightArguments.push("--list");
  }
  if (mode === "full-run" || mode === "full-list") {
    configPath = DEFAULT_PLAYWRIGHT_CONFIG;
    specPath = DEFAULT_PLAYWRIGHT_SPEC;
    playwrightArguments = playwrightCommand(configPath, specPath);
    if (mode === "full-list") playwrightArguments.push("--list");
  }
  assertOneWorkerArgument(playwrightArguments);

  const listMode = mode === "prototype-list" || mode === "full-list";
  const selectedPort = listMode
    ? requestedPort(environment, port)
    : await resolveLoopbackPort(environment, port);
  if (!listMode) await portAvailabilityChecker(selectedPort);
  const ownsRun = mode === "run" || mode === "full-run" || mode === "prototype-run" || listMode;
  const nonce = ownsRun ? randomUUID() : requireRunNonce(environment);
  const run = ownsRun
    ? { path: createTemporaryRunDirectory(temporaryPrefix, nonce), owned: true }
    : existingTemporaryRunDirectory(environment, temporaryPrefix, nonce);
  const temporaryDirectory = run.path;
  const readyFile = ownsRun && !listMode
    ? path.join(temporaryDirectory, "server-ready.nonce")
    : readinessFile(environment, temporaryDirectory);
  const sqlitePath = path.join(
    temporaryDirectory,
    mode === "run" ? `build-${databaseFile}` : databaseFile,
  );
  let innerPort = null;
  try {
    if (mode === "run" || mode === "full-run" || mode === "prototype-run") {
      innerPort = await innerPortAllocator();
      await portAvailabilityChecker(innerPort);
    }
  } catch (error) {
    if (run.owned) fs.rmSync(temporaryDirectory, { recursive: true, force: true });
    throw error;
  }
  let childEnvironment;
  try {
    childEnvironment = createMemberE2EChildEnvironment(environment, sqlitePath, temporaryDirectory);
    childEnvironment.LV_ZION_TEST_PORT = selectedPort;
    childEnvironment.LV_ZION_TEST_TARGET_HOST = `http://127.0.0.1:${selectedPort}`;
    childEnvironment.LV_ZION_E2E_NONCE = nonce;
    childEnvironment.LV_ZION_E2E_TEMP_ROOT = temporaryDirectory;
    childEnvironment.LV_ZION_E2E_READY_FILE = readyFile;
  } catch (error) {
    if (run.owned) fs.rmSync(temporaryDirectory, { recursive: true, force: true });
    throw error;
  }
  const nextBinary = path.join(PROJECT_ROOT, "node_modules", "next", "dist", "bin", "next");
  const activeChildren = new Set();
  const childRoles = new Map();
  let shutdownStarted = false;
  let shutdownPromise = null;
  let resolveShutdownNotice;
  const shutdownOutcome = new Promise((resolve) => { resolveShutdownNotice = resolve; });
  const registerChild = (child, role = "other") => {
    if (!child) return;
    activeChildren.add(child);
    childRoles.set(child, role);
  };
  const registerBuildChild = (child) => registerChild(child, "build");
  const registerServerChild = (child) => registerChild(child, "server");
  const registerBoundaryChild = (child) => registerChild(child, "boundary");
  const registerPlaywrightChild = (child) => registerChild(child, "playwright");
  const terminateChildRole = async (role, options) => {
    let firstError;
    for (const child of [...activeChildren].filter((candidate) => childRoles.get(candidate) === role)) {
      try {
        await terminateOwnedChild(child, options);
      } catch (error) {
        firstError ??= error;
      }
    }
    if (firstError) {
      const detail = firstError instanceof Error ? ` ${firstError.message}` : "";
      throw new Error(`LV Zion E2E could not confirm ${role} child cleanup; public boundary and temporary root remain owned.${detail}`);
    }
  };
  // Keep the public listener owned until every request-producing child is gone.
  const terminateChildrenPhased = async () => {
    // Do not release the public listener if a request-producing child cannot be confirmed gone.
    await terminateChildRole("playwright", playwrightTerminationOptions);
    await terminateChildRole("boundary");
    await terminateChildRole("server");
    await terminateChildRole("build");
    await terminateChildRole("other");
  };
  const requestShutdown = (signal) => {
    if (signal && !signalState.signal) signalState.signal = signal;
    if (!shutdownStarted) {
      shutdownStarted = true;
      shutdownPromise = terminateChildrenPhased();
      resolveShutdownNotice(shutdownPromise
        .then(() => ({ kind: "shutdown" }))
        .catch((error) => ({ kind: "shutdown-error", error })));
    }
    return shutdownPromise;
  };
  const throwIfSignalled = () => {
    if (signalState.signal) throw new Error(`${label} E2E interrupted by ${signalState.signal}.`);
  };
  const phase = async (name) => {
    await phaseHook(name);
    throwIfSignalled();
  };
  const signalHandlers = ["SIGINT", "SIGTERM"].map((signal) => {
    const handler = () => {
      void requestShutdown(signal).catch(() => undefined);
    };
    process.on(signal, handler);
    return { signal, handler };
  });

  try {
    if (mode === "server-only") {
      await phase("before-server-spawn");
      const server = await runNextServerOnly({
        nextBinary,
        port: selectedPort,
        environment: childEnvironment,
        root: temporaryDirectory,
        readyFile,
        nonce,
        onStart: registerServerChild,
        checkSignal: throwIfSignalled,
      });
      throwIfSignalled();
      return childExitCode(server);
    }

    if (mode === "prototype-server-only") {
      await phase("before-server-spawn");
      const server = await runPrototypeServerOnly({
        port: selectedPort,
        environment: childEnvironment,
        root: temporaryDirectory,
        readyFile,
        nonce,
        onStart: registerServerChild,
        checkSignal: throwIfSignalled,
      });
      throwIfSignalled();
      return childExitCode(server);
    }

    if (listMode) {
      await phase("before-playwright");
      const ephemeralConfigPath = writeEphemeralPlaywrightConfig({
        temporaryRoot: temporaryDirectory,
        staticConfigPath: configPath,
        baseURL: `http://127.0.0.1:${selectedPort}`,
      });
      const listArguments = playwrightCommand(ephemeralConfigPath, specPath);
      listArguments.push("--list");
      const listEnvironment = { ...childEnvironment };
      delete listEnvironment.SQLITE_PATH;
      const listResult = await playwrightRunner(listArguments, listEnvironment, registerPlaywrightChild);
      throwIfSignalled();
      return childExitCode(listResult);
    }

    if (mode === "run" || mode === "full-run") {
      await phase("before-build");
      const build = await buildRunner(nextBinary, ["build"], childEnvironment, registerBuildChild);
      throwIfSignalled();
      if (childExitCode(build) !== 0) throw new Error(`${label} E2E build failed.`);
    }

    await phase("after-build");
    await phase("before-server-spawn");
    const serverEnvironment = { ...childEnvironment };
    delete serverEnvironment.SQLITE_PATH;
    const serverChild = await Promise.resolve(serverBoundaryRunner({
      boundaryPath,
      launcherPath: serverLauncherPath,
      mode,
      publicPort: selectedPort,
      innerPort,
      environment: serverEnvironment,
      root: temporaryDirectory,
      readyFile,
      nonce,
      onStart: registerBoundaryChild,
    }));
    throwIfSignalled();
    await waitForServerBoundaryAttestation(serverChild, readyFile, nonce);
    await boundaryAttestationChecker(selectedPort, serverChild, nonce);
    throwIfSignalled();
    assertReadinessMarker(temporaryDirectory, readyFile, nonce);
    if (childHasExited(serverChild)) {
      throw new Error(`${label} E2E server boundary exited before Playwright.`);
    }
    await phase("after-server-attestation");

    const playwrightEnvironment = { ...childEnvironment };
    delete playwrightEnvironment.SQLITE_PATH;
    const ephemeralConfigPath = writeEphemeralPlaywrightConfig({
      temporaryRoot: temporaryDirectory,
      staticConfigPath: configPath,
      baseURL: `http://127.0.0.1:${selectedPort}`,
    });
    const ephemeralArguments = playwrightCommand(ephemeralConfigPath, specPath);
    await phase("before-playwright");
    const playwright = await runPlaywrightWithBoundary({
      playwrightArguments: ephemeralArguments,
      environment: playwrightEnvironment,
      serverChild,
      boundaryRoot: temporaryDirectory,
      nonce,
      playwrightTerminationOptions,
      playwrightRunner,
      shouldBlockPlaywrightStart: () => shutdownStarted,
      shutdownOutcome,
      onStart: registerPlaywrightChild,
    });
    throwIfSignalled();
    return childExitCode(playwright);
  } finally {
    for (const { signal, handler } of signalHandlers) process.off(signal, handler);
    let cleanupError;
    try {
      await requestShutdown();
    } catch (error) {
      cleanupError = error;
    }
    try {
      if (run.owned && !cleanupError) fs.rmSync(temporaryDirectory, { recursive: true, force: true });
    } finally {
      if (cleanupError) throw cleanupError;
    }
  }
}

async function start() {
  const argumentsList = process.argv.slice(2);
  const modes = argumentsList.filter((argument) =>
    argument === "--validate-only"
      || argument === "--server-only"
      || argument === "--prototype-server-only"
      || argument === "--full-run"
      || argument === "--prototype-run"
      || argument === "--list"
      || argument === "--run",
  );
  const listRequested = argumentsList.includes("--list");
  const modeArguments = modes.filter((argument) => argument !== "--list");
  if (modes.length !== new Set(modes).size
    || modeArguments.length > 1
    || argumentsList.length !== modes.length
    || (listRequested && modeArguments.length > 0
      && !["--prototype-run", "--full-run"].includes(modeArguments[0]))) {
    throw new Error("Unknown argument. Use --validate-only, --server-only, --prototype-server-only, --full-run, --prototype-run, --run, or --list.");
  }
  const mode = listRequested
    ? (modeArguments[0] === "--full-run" ? "full-list" : "prototype-list")
    : modeArguments[0] === "--validate-only"
    ? "validate-only"
    : modeArguments[0] === "--server-only"
      ? "server-only"
      : modeArguments[0] === "--prototype-server-only"
        ? "prototype-server-only"
        : modeArguments[0] === "--full-run"
          ? (listRequested ? "full-list" : "full-run")
          : modeArguments[0] === "--prototype-run" ? "prototype-run" : "run";
  const code = await runLVZionE2ELauncher({ mode });
  process.exitCode = code;
}

if (isMainModule()) {
  start().catch((error) => {
    console.error(error instanceof Error ? error.message : "LV Zion member E2E launcher failed.");
    process.exitCode = 1;
  });
}
