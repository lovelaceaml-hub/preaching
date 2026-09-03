import path from "node:path";
import fs from "node:fs";

/**
 * Integration tests must never attach to a real or production-like database.
 * Keep this guard independent from the database client so it can run before a
 * test allocates any connection.
 */
export type TestDatabaseGuardEnvironment = Readonly<Record<string, string | undefined>>;

const PRODUCTION_HOSTNAMES = new Set([
  "lvzion.vercel.app",
  "www.lvzion.vercel.app",
]);

const DATABASE_KEY_NAMES = new Set([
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

const PRODUCTION_HOST_KEYS = new Set([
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

const VERCEL_ENVIRONMENT_KEYS = new Set([
  "VERCEL_ENV",
  "VERCEL_ENVIRONMENT",
  "VERCEL_TARGET_ENV",
  "VERCEL_TARGET_ENVIRONMENT",
  "VERCEL_MODE",
  "VERCEL_DEPLOYMENT_ENV",
  "NEXT_PUBLIC_VERCEL_ENV",
]);
const INHERITED_TEMPORARY_DIRECTORY_KEYS = new Set(["TMPDIR", "TEMP", "TMP"]);
const APPROVED_TEMP_PARENTS = Object.freeze(["/private/tmp", "/tmp"]);
const RUN_ROOT_PATTERN = /^lv-zion-[a-z0-9-]+-e2e(?:-[a-z0-9-]+)?$/iu;

function hostnameFrom(value: string | undefined): string | null {
  if (!value) return null;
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

function isDatabaseKey(key: string): boolean {
  if (DATABASE_KEY_NAMES.has(key)) return true;
  if (/^SQLITE(?:_|$)/i.test(key)) return true;
  if (/^PG(?:HOST|HOSTADDR|PORT|DATABASE|USER|PASSWORD|SERVICE|SERVICEFILE|OPTIONS|SSLMODE|SCHEMA)$/i.test(key)) {
    return true;
  }
  if (/^(?:PGLITE|LIBSQL|TURSO|MONGO|MONGODB|REDIS|MYSQL|MARIADB)(?:_|$)/i.test(key)) return true;
  if (/^(?:SUPABASE|FIREBASE|FIRESTORE|PRISMA|NEON|PLANETSCALE|COCKROACH|CONVEX|RAILWAY|HEROKU|AIVEN)(?:_|$)/i.test(key)
    && /(?:URL|HOST|PORT|DATABASE|DB|USER|PASSWORD|NAME|DSN|CONNECTION|SERVICE|POOLER|SSL|SCHEMA|PATH|FILE|DIR|EMULATOR)/i.test(key)) {
    return true;
  }
  if (/^(?:DATABASE|DIRECT|DB|POSTGRES|POSTGRESQL)(?:_|$)/i.test(key)) return true;
  return /(?:DATABASE|DB|POSTGRES|PG|MYSQL|MONGO|REDIS|SQLITE)(?:_|$).*(?:URL|HOST|PORT|DATABASE|DB|USER|PASSWORD|NAME|DSN|CONNECTION|SERVICE|POOLER|SSL|SCHEMA|PATH|FILE|DIR)/i.test(key);
}

export function isTestDatabaseConfigurationKey(key: string): boolean {
  return isDatabaseKey(key);
}

function isHostKey(key: string): boolean {
  return PRODUCTION_HOST_KEYS.has(key) || /(?:URL|HOST|ORIGIN|TARGET|SITE)$/i.test(key);
}

function hasProductionHost(environment: TestDatabaseGuardEnvironment): boolean {
  return Object.entries(environment).some(([key, value]) => {
    if (!isHostKey(key)) return false;
    const hostname = hostnameFrom(value);
    return hostname !== null && PRODUCTION_HOSTNAMES.has(hostname);
  });
}

function hasProductionVercelMarker(environment: TestDatabaseGuardEnvironment): boolean {
  const productionNodeEnvironment = /^(?:production|prod)$/iu.test(environment.NODE_ENV?.trim() ?? "")
    && environment.LV_ZION_TEST_MODE?.trim() !== "true";
  const explicitProduction = Object.entries(environment).some(([key, value]) =>
    (VERCEL_ENVIRONMENT_KEYS.has(key) || /^VERCEL(?:_|$).*?(?:ENV|TARGET|MODE|PRODUCTION)/i.test(key))
    && /^(?:production|prod)$/iu.test(value?.trim() ?? ""),
  );
  return productionNodeEnvironment
    || explicitProduction
    || (
      environment.VERCEL?.trim() === "1"
      && /^(?:production|prod)$/iu.test(environment.NODE_ENV?.trim() ?? "")
    );
}

function lstatOrNull(candidate: string): fs.Stats | null {
  try {
    return fs.lstatSync(candidate);
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") return null;
    throw error;
  }
}

function fixedTemporaryParents(): string[] {
  return APPROVED_TEMP_PARENTS.filter((candidate) => {
    const stat = lstatOrNull(candidate);
    if (!stat || !stat.isDirectory() || stat.isSymbolicLink()) return false;
    return fs.realpathSync(candidate) === path.resolve(candidate);
  });
}

function assertNoSymlinkSegments(candidate: string): void {
  const resolved = path.resolve(candidate);
  const parsed = path.parse(resolved);
  let current = parsed.root;
  for (const segment of resolved.slice(parsed.root.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, segment);
    const stat = fs.lstatSync(current);
    if (stat.isSymbolicLink()) throw new Error("Test child refuses symlinked temporary state.");
  }
  if (fs.realpathSync(resolved) !== resolved) {
    throw new Error("Test child refuses redirected temporary state.");
  }
}

function assertPrivateRunRoot(temporaryRoot: string): void {
  if (!path.isAbsolute(temporaryRoot)) {
    throw new Error("Test child requires an absolute temporary run root.");
  }
  const resolvedRoot = path.resolve(temporaryRoot);
  const approvedParent = fixedTemporaryParents().find((candidate) =>
    resolvedRoot.startsWith(`${path.resolve(candidate)}${path.sep}`),
  );
  if (!approvedParent) throw new Error("Test child requires a unique temporary run root.");
  const rootStat = lstatOrNull(resolvedRoot);
  if (!rootStat) throw new Error("Test child requires an existing temporary run root.");
  assertNoSymlinkSegments(resolvedRoot);
  const stat = rootStat;
  if (!stat.isDirectory() || stat.isSymbolicLink()) {
    throw new Error("Test child requires an existing temporary run root.");
  }
  if ((stat.mode & 0o777) !== 0o700) {
    throw new Error("Test child requires a private temporary run root.");
  }
  if (typeof process.getuid === "function" && stat.uid !== process.getuid()) {
    throw new Error("Test child requires a run root owned by the current user.");
  }
  if (!RUN_ROOT_PATTERN.test(path.basename(resolvedRoot))) {
    throw new Error("Test child requires a unique temporary run root.");
  }
}

/**
 * Validate the explicit environment handed to a server or Playwright child.
 * The inherited guard above intentionally rejects SQLite too. This phase
 * permits exactly one fresh SQLite path, scoped to the launcher's run root,
 * and still rejects every network database alias and production marker.
 */
export function assertSafeTestDatabaseChild(
  environment: TestDatabaseGuardEnvironment,
  temporaryRoot: string,
): void {
  if ([...INHERITED_TEMPORARY_DIRECTORY_KEYS].some((key) => environment[key]?.trim())) {
    throw new Error("Test child refuses inherited temporary directory configuration.");
  }
  const databaseKeys = Object.keys(environment).filter(isDatabaseKey);
  if (databaseKeys.length !== 1 || databaseKeys[0] !== "SQLITE_PATH") {
    throw new Error("Test child requires exactly one temporary SQLite database.");
  }
  const sqlitePath = environment.SQLITE_PATH?.trim();
  if (!sqlitePath || !path.isAbsolute(sqlitePath)) {
    throw new Error("Test child requires an absolute temporary SQLite database.");
  }
  assertPrivateRunRoot(temporaryRoot);
  const resolvedRoot = path.resolve(temporaryRoot);
  const resolvedPath = path.resolve(sqlitePath);
  const systemTemporaryRoots = ["/tmp", "/private/tmp"].map((root) => path.resolve(root));
  if (!systemTemporaryRoots.some((root) => resolvedRoot.startsWith(`${root}${path.sep}`))
    || !/^lv-zion-[a-z0-9-]+-e2e(?:-[a-z0-9-]+)?$/iu.test(path.basename(resolvedRoot))) {
    throw new Error("Test child requires a unique temporary run root.");
  }
  if (!resolvedPath.startsWith(`${resolvedRoot}${path.sep}`)) {
    throw new Error("Test child SQLite database must stay inside its run root.");
  }
  if (fs.existsSync(resolvedPath)) {
    throw new Error("Test child requires a fresh temporary SQLite database.");
  }
  if (hasProductionHost(environment)) {
    throw new Error("Test child refuses a production host.");
  }
  if (hasProductionVercelMarker(environment)) {
    throw new Error("Test child refuses a Vercel production environment.");
  }
}

export function assertNonProductionTestDatabase(
  environment: TestDatabaseGuardEnvironment = process.env,
): void {
  const databaseKey = Object.keys(environment).find(isDatabaseKey);
  if (databaseKey) {
    throw new Error("Integration tests require database configuration to be absent.");
  }
  if (hasProductionHost(environment)) {
    throw new Error("Integration tests refuse a production host.");
  }
  if (hasProductionVercelMarker(environment)) {
    throw new Error("Integration tests refuse a Vercel production environment.");
  }
}

export const assertSafeTestDatabase = assertNonProductionTestDatabase;
