import { spawn } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  ADMIN_PLAYWRIGHT_ARGUMENTS,
  ADMIN_PLAYWRIGHT_CONFIG,
  ADMIN_PLAYWRIGHT_SPEC,
  ADMIN_PLAYWRIGHT_SPECS,
  createAdminE2EChildEnvironment,
  validateAdminE2EEnvironment,
} from "./start-lv-zion-admin-e2e.mjs";

const PROJECT_ROOT = process.cwd();
const launcher = path.join(PROJECT_ROOT, "scripts", "start-lv-zion-admin-e2e.mjs");
const memberLauncher = path.join(PROJECT_ROOT, "scripts", "start-lv-zion-member-e2e.mjs");

function lvZionSpecAndConfigFiles(): string[] {
  const specDirectory = path.join(PROJECT_ROOT, "tests", "e2e");
  const specs = readdirSync(specDirectory)
    .filter((name) => /^lv-zion-.*\.spec\.ts$/u.test(name))
    .map((name) => path.join(specDirectory, name));
  const configs = readdirSync(PROJECT_ROOT)
    .filter((name) => /^playwright\.lv-zion-.*\.config\.ts$/u.test(name))
    .map((name) => path.join(PROJECT_ROOT, name));
  return [...specs, ...configs];
}

function safeEnvironment(): NodeJS.ProcessEnv {
  return {
    NODE_ENV: "test",
    LV_ZION_TEST_MODE: "true",
    LV_ZION_TEST_PORT: "3219",
    LV_ZION_TEST_TARGET_HOST: "http://127.0.0.1:3219",
  };
}

function validate(environment: NodeJS.ProcessEnv): Promise<{ code: number | null; output: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [launcher, "--validate-only"], {
      cwd: process.cwd(),
      env: environment as NodeJS.ProcessEnv,
      stdio: "pipe",
    });
    let output = "";
    child.stdout.on("data", (chunk: Buffer) => { output += chunk.toString(); });
    child.stderr.on("data", (chunk: Buffer) => { output += chunk.toString(); });
    child.on("error", reject);
    child.on("exit", (code: number | null) => resolve({ code, output }));
  });
}

describe("LV Zion Administrator E2E launcher guard", () => {
  it("passes validation without starting a server", async () => {
    const result = await validate(safeEnvironment());
    expect(result.code).toBe(0);
    expect(result.output).toContain("environment is safe");
  });

  it("rejects inherited database aliases and production markers", () => {
    for (const alias of ["DATABASE_URL", "POSTGRES_PRISMA_URL", "PGHOST", "SQLITE_PATH"]) {
      expect(() => validateAdminE2EEnvironment({ ...safeEnvironment(), [alias]: "fictional-value" }))
        .toThrow("database configuration");
    }
    expect(() => validateAdminE2EEnvironment({
      ...safeEnvironment(),
      LV_ZION_TEST_TARGET_HOST: "https://lvzion.vercel.app",
    })).toThrow("production host");
    expect(() => validateAdminE2EEnvironment({ ...safeEnvironment(), VERCEL_ENV: "production" }))
      .toThrow("Vercel production");
  });

  it("rejects hostile inherited temporary-directory configuration", () => {
    expect(() => validateAdminE2EEnvironment({ ...safeEnvironment(), TMPDIR: process.cwd() }))
      .toThrow("inherited temporary directory configuration");
  });

  it("creates a fresh SQLite path and scrubs inherited values", () => {
    const temporaryDirectory = mkdtempSync(path.join("/private/tmp", "lv-zion-admin-e2e-"));
    const sqlitePath = path.join(temporaryDirectory, "administrator.sqlite");
    try {
      const childEnvironment = createAdminE2EChildEnvironment({
        ...safeEnvironment(),
        ADMIN_PASSCODE: "inherited-value",
      }, sqlitePath);
      expect(childEnvironment.SQLITE_PATH).toBe(sqlitePath);
      expect(childEnvironment.LV_ZION_TEST_MODE).toBe("true");
      expect(childEnvironment.npm_config_cache).toBe("/tmp/npm-cache");
      expect(childEnvironment.ADMIN_PASSCODE).toBe("lv-zion-e2e-fictional-passcode");
      expect(childEnvironment.DATABASE_URL).toBeUndefined();
    } finally {
      rmSync(temporaryDirectory, { recursive: true, force: true });
    }
  });

  it("publishes the exact one-worker config and admin journeys", () => {
    expect(ADMIN_PLAYWRIGHT_ARGUMENTS).toEqual([
      "test",
      `--config=${ADMIN_PLAYWRIGHT_CONFIG}`,
      ...ADMIN_PLAYWRIGHT_SPECS,
      "--workers=1",
    ]);
    expect(ADMIN_PLAYWRIGHT_CONFIG).toContain("playwright.lv-zion-admin.config.ts");
    expect(ADMIN_PLAYWRIGHT_SPEC).toBe(ADMIN_PLAYWRIGHT_SPECS[0]);
    expect(ADMIN_PLAYWRIGHT_SPECS).toHaveLength(2);
    expect(ADMIN_PLAYWRIGHT_SPECS[0]).toContain("tests/e2e/lv-zion-admin-accounts.spec.ts");
    expect(ADMIN_PLAYWRIGHT_SPECS[1]).toContain("tests/e2e/lv-zion-admin-operations.spec.ts");
  });

  it("keeps every LV Zion browser spec and config free of networkidle", () => {
    const files = lvZionSpecAndConfigFiles();
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      expect(readFileSync(file, "utf8"), file).not.toContain("networkidle");
    }
  });

  it("builds the Administrator child environment from an explicit allowlist, never a process.env spread", () => {
    const adminSource = readFileSync(launcher, "utf8");
    const memberSource = readFileSync(memberLauncher, "utf8");
    // The Administrator launcher must not widen the safe surface with its own
    // spread of the inherited process (or arbitrary) environment.
    expect(adminSource).not.toMatch(/\.\.\.\s*(?:process\.env|environment)\b/u);
    // The shared construction it delegates to must build the child environment
    // from a fixed, named key list rather than forwarding the caller's object.
    expect(memberSource).toContain("SAFE_CHILD_ENVIRONMENT_KEYS");
    expect(memberSource).not.toMatch(/\.\.\.\s*(?:process\.env|environment)\b/u);
    // Proven behaviorally too: an unrecognized key never survives sanitization.
    const temporaryDirectory = mkdtempSync(path.join("/private/tmp", "lv-zion-admin-e2e-"));
    const sqlitePath = path.join(temporaryDirectory, "administrator.sqlite");
    try {
      const childEnvironment = createAdminE2EChildEnvironment({
        ...safeEnvironment(),
        UNRELATED_SECRET: "fictional-secret-must-not-cross-boundary",
      }, sqlitePath);
      expect(childEnvironment.UNRELATED_SECRET).toBeUndefined();
    } finally {
      rmSync(temporaryDirectory, { recursive: true, force: true });
    }
  });

  it("forces exactly one Playwright worker for the Administrator run", () => {
    expect(ADMIN_PLAYWRIGHT_ARGUMENTS.filter((argument) => argument === "--workers=1")).toHaveLength(1);
  });

  it("uses the same default (Turbopack) production build as every other LV Zion launcher", () => {
    // src/lib/partner/password-policy.ts used to resolve its password-
    // blocklist asset with `new URL(<pattern>, import.meta.url)`, which a
    // Turbopack production build renamed with a content hash and read back
    // under the wrong file, 503ing every password-setting route (signup,
    // password reset, and the enroll step this spec's sign-in depends on).
    // The loader now resolves the asset with a plain `path.join(process
    // .cwd(), ...)`, which neither bundler rewrites, so this launcher no
    // longer needs a `--webpack` workaround. This guard fails loudly if a
    // `--webpack` override is ever reintroduced here without the underlying
    // asset-resolution fix being reverted first.
    const adminSource = readFileSync(launcher, "utf8");
    expect(adminSource).not.toContain("buildRunner: webpackBuildRunner");
    expect(adminSource).not.toMatch(/--webpack/);
  });
});
