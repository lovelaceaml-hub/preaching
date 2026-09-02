import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";
import {
  runLVZionE2ELauncher,
  validateMemberE2EEnvironment,
  createMemberE2EChildEnvironment,
} from "./start-lv-zion-member-e2e.mjs";

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const ACCOUNT_TRANSFER_PLAYWRIGHT_CONFIG = path.join(PROJECT_ROOT, "playwright.lv-zion-account-transfer.config.ts");
export const ACCOUNT_TRANSFER_PLAYWRIGHT_SPEC = path.join(PROJECT_ROOT, "tests/e2e/lv-zion-account-transfer.spec.ts");
export const ACCOUNT_TRANSFER_PLAYWRIGHT_ARGUMENTS = [
  "test",
  `--config=${ACCOUNT_TRANSFER_PLAYWRIGHT_CONFIG}`,
  ACCOUNT_TRANSFER_PLAYWRIGHT_SPEC,
  "--workers=1",
];
export const ACCOUNT_TRANSFER_LAUNCHER_PATH = path.join(PROJECT_ROOT, "scripts", "start-lv-zion-account-transfer-e2e.mjs");

export function validateAccountTransferE2EEnvironment(environment = process.env, projectRoot = PROJECT_ROOT) {
  return validateMemberE2EEnvironment(environment, projectRoot);
}

export function createAccountTransferE2EChildEnvironment(environment, sqlitePath) {
  return createMemberE2EChildEnvironment(environment, sqlitePath);
}

export function runAccountTransferE2ELauncher(options = {}) {
  return runLVZionE2ELauncher({
    ...options,
    label: "LV Zion account transfer",
    port: "3220",
    temporaryPrefix: "lv-zion-account-transfer-e2e",
    databaseFile: "account-transfer.sqlite",
    configPath: ACCOUNT_TRANSFER_PLAYWRIGHT_CONFIG,
    specPath: ACCOUNT_TRANSFER_PLAYWRIGHT_SPEC,
    playwrightArguments: ACCOUNT_TRANSFER_PLAYWRIGHT_ARGUMENTS,
    serverLauncherPath: ACCOUNT_TRANSFER_LAUNCHER_PATH,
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
  process.exitCode = await runAccountTransferE2ELauncher({ mode });
}

if (isMainModule()) {
  start().catch((error) => {
    console.error(error instanceof Error ? error.message : "LV Zion account transfer E2E launcher failed.");
    process.exitCode = 1;
  });
}
