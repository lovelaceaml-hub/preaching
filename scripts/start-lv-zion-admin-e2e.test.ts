import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  ADMIN_PLAYWRIGHT_ARGUMENTS,
  ADMIN_PLAYWRIGHT_CONFIG,
  ADMIN_PLAYWRIGHT_SPEC,
  createAdminE2EChildEnvironment,
  validateAdminE2EEnvironment,
} from "./start-lv-zion-admin-e2e.mjs";

const launcher = path.join(process.cwd(), "scripts", "start-lv-zion-admin-e2e.mjs");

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

  it("publishes the exact one-worker config and account journey", () => {
    expect(ADMIN_PLAYWRIGHT_ARGUMENTS).toEqual([
      "test",
      `--config=${ADMIN_PLAYWRIGHT_CONFIG}`,
      ADMIN_PLAYWRIGHT_SPEC,
      "--workers=1",
    ]);
    expect(ADMIN_PLAYWRIGHT_CONFIG).toContain("playwright.lv-zion-admin.config.ts");
    expect(ADMIN_PLAYWRIGHT_SPEC).toContain("tests/e2e/lv-zion-admin-accounts.spec.ts");
  });
});
