import path from "node:path";
import {
  assertNonProductionTestDatabase,
  type TestDatabaseGuardEnvironment,
} from "../src/lib/partner/test-database-guard";

const LOOPBACK_HOSTNAMES = new Set(["127.0.0.1", "localhost", "::1"]);
const INHERITED_TEMPORARY_DIRECTORY_KEYS = ["TMPDIR", "TEMP", "TMP"];

function hostnameFrom(value: string | undefined): string | null {
  if (!value?.trim()) return null;
  const candidate = value.trim();
  const address = candidate.startsWith("//")
    ? `http:${candidate}`
    : /^[a-z][a-z\d+.-]*:\/\//i.test(candidate)
      ? candidate
      : `http://${candidate}`;
  try {
    return new URL(address).hostname.toLowerCase().replace(/\.$/u, "");
  } catch {
    return null;
  }
}

function readRequiredValue(environment: TestDatabaseGuardEnvironment, key: string): string {
  const value = environment[key]?.trim();
  if (!value) throw new Error(`LV Zion Playwright config requires ${key}.`);
  return value;
}

function readPort(environment: TestDatabaseGuardEnvironment): string {
  const port = readRequiredValue(environment, "LV_ZION_TEST_PORT");
  const numericPort = Number(port);
  if (!/^\d{2,5}$/u.test(port) || !Number.isInteger(numericPort) || numericPort < 1024 || numericPort > 65535) {
    throw new Error("LV Zion Playwright config requires a valid loopback port.");
  }
  return port;
}

function assertLoopbackTarget(environment: TestDatabaseGuardEnvironment): void {
  for (const key of [
    "LV_ZION_TEST_TARGET_HOST",
    "LV_ZION_TEST_BASE_URL",
    "PLAYWRIGHT_BASE_URL",
    "BASE_URL",
    "TARGET_HOST",
  ]) {
    const value = environment[key];
    if (!value?.trim()) continue;
    const hostname = hostnameFrom(value);
    if (!hostname || !LOOPBACK_HOSTNAMES.has(hostname)) {
      throw new Error("LV Zion Playwright config requires a loopback target host.");
    }
  }
}

function assertOneWorker(environment: TestDatabaseGuardEnvironment): void {
  for (const key of ["PLAYWRIGHT_WORKERS", "PW_TEST_WORKERS", "E2E_WORKERS", "TEST_WORKERS"]) {
    if (Object.prototype.hasOwnProperty.call(environment, key) && environment[key]?.trim() !== "1") {
      throw new Error("LV Zion Playwright config requires exactly one worker.");
    }
  }
}

function assertRunFiles(environment: TestDatabaseGuardEnvironment): {
  port: string;
  nonce: string;
  temporaryRoot: string;
  readyFile: string;
} {
  const port = readPort(environment);
  const nonce = readRequiredValue(environment, "LV_ZION_E2E_NONCE");
  const temporaryRoot = path.resolve(readRequiredValue(environment, "LV_ZION_E2E_TEMP_ROOT"));
  const readyFile = path.resolve(readRequiredValue(environment, "LV_ZION_E2E_READY_FILE"));
  if (!readyFile.startsWith(`${temporaryRoot}${path.sep}`)) {
    throw new Error("LV Zion Playwright config requires an isolated readiness file.");
  }
  assertNonProductionTestDatabase(environment);
  return { port, nonce, temporaryRoot, readyFile };
}

export function validateLvZionPlaywrightConfigEnvironment(
  environment: TestDatabaseGuardEnvironment = process.env,
): {
  port: string;
  nonce: string;
  temporaryRoot: string;
  readyFile: string;
} {
  if (INHERITED_TEMPORARY_DIRECTORY_KEYS.some((key) => environment[key]?.trim())) {
    throw new Error("LV Zion Playwright config refuses inherited temporary directory configuration.");
  }
  assertLoopbackTarget(environment);
  assertOneWorker(environment);
  return assertRunFiles(environment);
}

export function playwrightWebServerEnvironment(
  environment: TestDatabaseGuardEnvironment = process.env,
): Record<string, string> {
  const { port, nonce, temporaryRoot, readyFile } = validateLvZionPlaywrightConfigEnvironment(environment);
  return {
    LV_ZION_TEST_MODE: "true",
    LV_ZION_TEST_PORT: port,
    LV_ZION_TEST_TARGET_HOST: `http://127.0.0.1:${port}`,
    LV_ZION_E2E_NONCE: nonce,
    LV_ZION_E2E_TEMP_ROOT: temporaryRoot,
    LV_ZION_E2E_READY_FILE: readyFile,
    npm_config_cache: "/tmp/npm-cache",
    LV_ZION_PUBLIC_DEMO: "false",
    PREACHING_COMPANION_ENABLED: "false",
    PREACHING_PRIVATE_PILOT_AUTO_ADMIN: "false",
    STUDY_ROOMS_ENABLED: "true",
  };
}

export function lvZionBaseUrl(environment: TestDatabaseGuardEnvironment = process.env): string {
  const { port } = validateLvZionPlaywrightConfigEnvironment(environment);
  return `http://127.0.0.1:${port}`;
}

type StaticConfigLabel = "default" | "member" | "prototype" | "admin" | "account-transfer";

export function lvZionStaticConfigGuardCommand(label: StaticConfigLabel): string {
  // Playwright runs webServer commands from the config directory.
  return `node ./scripts/lv-zion-e2e-boundary.mjs --static-config-guard ${label}`;
}
