import { spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PRODUCTION_HOSTNAMES = new Set([
  "lvzion.vercel.app",
  "www.lvzion.vercel.app",
]);
const KNOWN_DATABASE_KEYS = new Set([
  "DATABASE_URL",
  "DIRECT_URL",
  "POSTGRES_URL",
  "POSTGRES_PRISMA_URL",
  "POSTGRES_URL_NON_POOLING",
  "SUPABASE_DB_URL",
  "SUPABASE_DATABASE_URL",
  "SUPABASE_POOLER_URL",
  "DB_URL",
  "DB_HOST",
  "DB_PORT",
  "DB_DATABASE",
  "DB_NAME",
  "DB_USER",
  "DB_PASSWORD",
  "DB_DSN",
]);
const VERCEL_MARKER_KEYS = new Set([
  "VERCEL_ENV",
  "VERCEL_ENVIRONMENT",
  "VERCEL_TARGET_ENV",
  "VERCEL_TARGET_ENVIRONMENT",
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

function isDatabaseKey(key) {
  if (KNOWN_DATABASE_KEYS.has(key)) return true;
  if (/^SQLITE(?:_|$)/i.test(key)) return true;
  if (/^PG(?:HOST|HOSTADDR|PORT|DATABASE|USER|PASSWORD|SERVICE|CONN|CONNECTION|SSLMODE|OPTIONS)$/i.test(key)) return true;
  return /^(?:DATABASE|DIRECT|DB|POSTGRES|POSTGRESQL)(?:_|$)/i.test(key)
    && /(?:URL|HOST|PORT|DATABASE|DB|USER|PASSWORD|NAME|DSN|CONNECTION|SERVICE|POOLER|SSL|SCHEMA)/i.test(key);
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
  return Object.entries(environment).some(([key, value]) =>
    isHostKey(key) && PRODUCTION_HOSTNAMES.has(hostnameFrom(value)),
  );
}

function hasProductionVercelMarker(environment) {
  const explicitProduction = Object.entries(environment).some(([key, value]) =>
    (VERCEL_MARKER_KEYS.has(key) || /VERCEL.*(?:ENV|TARGET|MODE|PRODUCTION)/i.test(key))
    && typeof value === "string"
    && value.trim().toLowerCase() === "production",
  );
  return explicitProduction
    || (
      typeof environment.VERCEL === "string"
      && environment.VERCEL.trim() === "1"
      && typeof environment.NODE_ENV === "string"
      && environment.NODE_ENV.trim().toLowerCase() === "production"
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
  return assignments.some(({ key, value }) =>
    isHostKey(key) && PRODUCTION_HOSTNAMES.has(hostnameFrom(value)),
  );
}

function hasProductionVercelMarkerAssignment(assignments) {
  const explicitProduction = assignments.some(({ key, value }) =>
    (VERCEL_MARKER_KEYS.has(key) || /VERCEL.*(?:ENV|TARGET|MODE|PRODUCTION)/i.test(key))
    && value.trim().toLowerCase() === "production",
  );
  return explicitProduction
    || (
      assignments.some(({ key, value }) => key === "VERCEL" && value.trim() === "1")
      && assignments.some(({ key, value }) => key === "NODE_ENV" && value.trim().toLowerCase() === "production")
    );
}

/**
 * Check inherited process configuration before creating temp state or starting Next.
 * Error messages name only the rejected category, never an environment value.
 */
export function validateMemberE2EEnvironment(environment = process.env, projectRoot = PROJECT_ROOT) {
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

export function createMemberE2EChildEnvironment(environment, sqlitePath) {
  if (!path.isAbsolute(sqlitePath)) {
    throw new Error("LV Zion member E2E requires an absolute temporary SQLite path.");
  }
  if (Object.keys(environment).some((key) => isDatabaseKey(key))) {
    throw new Error("LV Zion member E2E refuses inherited database configuration.");
  }

  const sanitized = { ...environment };
  for (const key of Object.keys(sanitized)) {
    if (isDatabaseKey(key) || /^VERCEL(?:_|$)/i.test(key)) delete sanitized[key];
  }
  delete sanitized.NEXT_PUBLIC_VERCEL_ENV;
  for (const key of PRIVATE_PILOT_AUTHORITY_KEYS) delete sanitized[key];
  sanitized.NODE_ENV = "production";
  sanitized.SQLITE_PATH = sqlitePath;
  sanitized.PREACHING_PRIVATE_PILOT_AUTO_ADMIN = "false";
  sanitized.PREACHING_COMPANION_ENABLED = "false";
  sanitized.PREACHING_COMPANION_PILOT_AGE_GROUP_ID = "";
  // @next/env treats this internal marker as an already-processed child
  // environment. Next 16 therefore skips project .env files for build/start.
  sanitized.__NEXT_PROCESSED_ENV = "true";
  sanitized.NEXT_TELEMETRY_DISABLED = "1";
  return sanitized;
}

function requestedPort(environment) {
  const value = environment.LV_ZION_TEST_PORT?.trim() || "3218";
  const port = Number(value);
  if (!/^\d{2,5}$/u.test(value) || !Number.isInteger(port) || port < 1024 || port > 65535) {
    throw new Error("LV_ZION_TEST_PORT must be a local port between 1024 and 65535.");
  }
  return value;
}

function isMainModule() {
  return process.argv[1]
    && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
}

function runNext(nextBinary, argumentsList, environment, onStart) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [nextBinary, ...argumentsList], {
      cwd: PROJECT_ROOT,
      env: environment,
      stdio: "inherit",
    });
    onStart(child);
    child.once("error", reject);
    child.once("exit", (code, signal) => resolve({ code, signal }));
  });
}

async function start() {
  const argumentsList = process.argv.slice(2);
  const validateOnly = argumentsList.includes("--validate-only");
  if (argumentsList.some((argument) => argument !== "--validate-only")) {
    throw new Error("Unknown argument. Use --validate-only to check the local test environment.");
  }

  // This must run before environment scrubbing, temp-file creation, or a Next build/start.
  validateMemberE2EEnvironment(process.env);
  if (validateOnly) {
    console.log("LV Zion member E2E environment is safe.");
    return;
  }

  const port = requestedPort(process.env);
  const tempDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "lv-zion-member-e2e-"));
  const sqlitePath = path.join(tempDirectory, "member-home.sqlite");
  const nextBinary = path.join(PROJECT_ROOT, "node_modules", "next", "dist", "bin", "next");
  const environment = createMemberE2EChildEnvironment(process.env, sqlitePath);
  let activeChild = null;
  let stopping = false;
  const stopChild = (signal) => {
    stopping = true;
    if (activeChild && activeChild.exitCode === null) activeChild.kill(signal);
  };
  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.on(signal, () => stopChild(signal));
  }

  try {
    const build = await runNext(nextBinary, ["build"], environment, (child) => {
      activeChild = child;
    });
    if (stopping) {
      process.exitCode = build.code ?? 0;
      return;
    }
    if (build.code !== 0) throw new Error("LV Zion member E2E build failed.");

    const server = await new Promise((resolve, reject) => {
      const child = spawn(
        process.execPath,
        [nextBinary, "start", "--hostname", "127.0.0.1", "--port", port],
        {
          cwd: PROJECT_ROOT,
          env: environment,
          stdio: "inherit",
        },
      );
      activeChild = child;
      child.once("error", reject);
      child.once("exit", (code, signal) => resolve({ code, signal }));
    });
    process.exitCode = server.code ?? (server.signal ? 0 : 1);
  } finally {
    fs.rmSync(tempDirectory, { recursive: true, force: true });
  }
}

if (isMainModule()) {
  start().catch((error) => {
    console.error(error instanceof Error ? error.message : "LV Zion member E2E launcher failed.");
    process.exitCode = 1;
  });
}
