import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";
import {
  runLVZionE2ELauncher,
  validateMemberE2EEnvironment,
  createMemberE2EChildEnvironment,
} from "./start-lv-zion-member-e2e.mjs";

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export const ADMIN_PLAYWRIGHT_CONFIG = path.join(PROJECT_ROOT, "playwright.lv-zion-admin.config.ts");
export const ADMIN_ACCOUNTS_PLAYWRIGHT_SPEC = path.join(PROJECT_ROOT, "tests/e2e/lv-zion-admin-accounts.spec.ts");
export const ADMIN_OPERATIONS_PLAYWRIGHT_SPEC = path.join(PROJECT_ROOT, "tests/e2e/lv-zion-admin-operations.spec.ts");
export const ADMIN_PLAYWRIGHT_SPEC = ADMIN_ACCOUNTS_PLAYWRIGHT_SPEC;
export const ADMIN_PLAYWRIGHT_SPECS = Object.freeze([
  ADMIN_ACCOUNTS_PLAYWRIGHT_SPEC,
  ADMIN_OPERATIONS_PLAYWRIGHT_SPEC,
]);
export const ADMIN_PLAYWRIGHT_ARGUMENTS = [
  "test",
  `--config=${ADMIN_PLAYWRIGHT_CONFIG}`,
  ...ADMIN_PLAYWRIGHT_SPECS,
  "--workers=1",
];
export const ADMIN_LAUNCHER_PATH = path.join(PROJECT_ROOT, "scripts", "start-lv-zion-admin-e2e.mjs");

export function validateAdminE2EEnvironment(environment = process.env, projectRoot = PROJECT_ROOT) {
  return validateMemberE2EEnvironment(environment, projectRoot);
}

export function createAdminE2EChildEnvironment(environment, sqlitePath) {
  return createMemberE2EChildEnvironment(environment, sqlitePath);
}

export function runAdminE2ELauncher(options = {}) {
  return runLVZionE2ELauncher({
    ...options,
    label: "LV Zion Administrator",
    port: "3219",
    temporaryPrefix: "lv-zion-admin-e2e",
    databaseFile: "administrator.sqlite",
    configPath: ADMIN_PLAYWRIGHT_CONFIG,
    specPath: ADMIN_PLAYWRIGHT_SPECS,
    playwrightArguments: ADMIN_PLAYWRIGHT_ARGUMENTS,
    serverLauncherPath: ADMIN_LAUNCHER_PATH,
  });
}

function isMainModule() {
  return process.argv[1]
    && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
}

async function start() {
  const argumentsList = process.argv.slice(2);
  const modes = argumentsList.filter((argument) =>
    argument === "--validate-only" || argument === "--server-only" || argument === "--run",
  );
  if (modes.length > 1 || argumentsList.length !== modes.length) {
    throw new Error("Unknown argument. Use --validate-only, --server-only, or --run.");
  }
  const mode = modes[0] === "--validate-only"
    ? "validate-only"
    : modes[0] === "--server-only" ? "server-only" : "run";
  process.exitCode = await runAdminE2ELauncher({ mode });
}

if (isMainModule()) {
  start().catch((error) => {
    console.error(error instanceof Error ? error.message : "LV Zion Administrator E2E launcher failed.");
    process.exitCode = 1;
  });
}
