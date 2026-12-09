import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { describe, expect, it } from "vitest";
import {
  assertNonProductionTestDatabase,
  assertSafeTestDatabaseChild,
  isTestDatabaseConfigurationKey,
} from "./test-database-guard";

const FIXTURE_TEMP_PARENT = process.platform === "darwin" ? "/private/tmp" : "/tmp";
const PROJECT_ROOT = path.resolve(import.meta.dirname, "../../..");
const OWNED_BROWSER_SURFACE = [
  "playwright.config.ts",
  "scripts/start-lv-zion-member-e2e.mjs",
  "scripts/start-lv-zion-admin-e2e.mjs",
  "scripts/start-lv-zion-account-transfer-e2e.mjs",
  "playwright.lv-zion-member.config.ts",
  "playwright.lv-zion-prototype.config.ts",
  "playwright.lv-zion-admin.config.ts",
  "playwright.lv-zion-account-transfer.config.ts",
  "scripts/lv-zion-playwright-config-helper.ts",
  "scripts/lv-zion-e2e-config-helper.mjs",
  "scripts/lv-zion-e2e-boundary.mjs",
];

const PROTOTYPE_SPEC = "docs/design/lv-zion-app/prototype/prototype.spec.ts";
const STATIC_CONFIGS = [
  ["default", "playwright.config.ts"],
  ["member", "playwright.lv-zion-member.config.ts"],
  ["prototype", "playwright.lv-zion-prototype.config.ts"],
  ["admin", "playwright.lv-zion-admin.config.ts"],
  ["account-transfer", "playwright.lv-zion-account-transfer.config.ts"],
] as const;

const PACKAGE_JSON_PATH = path.join(PROJECT_ROOT, "package.json");

function collectLvZionSpecs(directory: string): string[] {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const entryPath = path.join(directory, entry.name);
    if (entry.isDirectory()) return collectLvZionSpecs(entryPath);
    return /^lv-zion-.*\.spec\.ts$/u.test(entry.name) ? [entryPath] : [];
  });
}

function configEnvironment(port: string, temporaryRoot: string): NodeJS.ProcessEnv {
  return {
    PATH: process.env.PATH ?? "/usr/bin:/bin",
    HOME: process.env.HOME,
    NODE_ENV: "test",
    LV_ZION_TEST_MODE: "true",
    LV_ZION_TEST_PORT: port,
    LV_ZION_TEST_TARGET_HOST: `http://127.0.0.1:${port}`,
    LV_ZION_E2E_NONCE: `fictional-config-load-${port}`,
    LV_ZION_E2E_TEMP_ROOT: temporaryRoot,
    LV_ZION_E2E_READY_FILE: path.join(temporaryRoot, "ready.nonce"),
    PLAYWRIGHT_WORKERS: "1",
  };
}

function loadConfig(configPath: string, environment: NodeJS.ProcessEnv): Promise<{ code: number | null; output: string }> {
  const cli = path.join(PROJECT_ROOT, "node_modules", "@playwright", "test", "cli.js");
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [cli, "test", "--list", `--config=${configPath}`, "--workers=1"], {
      cwd: PROJECT_ROOT,
      env: environment,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    child.stdout.on("data", (chunk: Buffer) => { output += chunk.toString(); });
    child.stderr.on("data", (chunk: Buffer) => { output += chunk.toString(); });
    child.on("error", reject);
    child.on("exit", (code) => resolve({ code, output }));
  });
}

function runDirectConfig(configPath: string, specPath: string, environment: NodeJS.ProcessEnv): Promise<{ code: number | null; output: string }> {
  const cli = path.join(PROJECT_ROOT, "node_modules", "@playwright", "test", "cli.js");
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [cli, "test", `--config=${configPath}`, specPath, "--workers=1"], {
      cwd: PROJECT_ROOT,
      env: environment,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    child.stdout.on("data", (chunk: Buffer) => { output += chunk.toString(); });
    child.stderr.on("data", (chunk: Buffer) => { output += chunk.toString(); });
    child.on("error", reject);
    child.on("exit", (code) => resolve({ code, output }));
  });
}

describe("integration test database guard", () => {
  it("allows an isolated test environment", () => {
    expect(() => assertNonProductionTestDatabase({
      LV_ZION_TEST_MODE: "true",
    })).not.toThrow();
  });

  it("rejects every supported network database alias and SQLite setting", () => {
    const aliases = [
      "DATABASE_URL",
      "DIRECT_URL",
      "DIRECT_DATABASE_URL",
      "PARTNER_DATABASE_URL",
      "POSTGRES_PRISMA_URL",
      "POSTGRES_URL_NON_POOLING",
      "SUPABASE_POOLER_URL",
      "DB_DSN",
      "PGHOST",
      "MYSQL_URL",
      "MONGODB_URI",
      "REDIS_URL",
      "PGLITE_DIR",
      "SQLITE_PATH",
      "SUPABASE_URL",
      "PRISMA_ACCELERATE_URL",
      "FIRESTORE_EMULATOR_HOST",
    ];
    for (const alias of aliases) {
      expect(isTestDatabaseConfigurationKey(alias)).toBe(true);
      expect(() => assertNonProductionTestDatabase({ [alias]: "fictional-fixture" }))
        .toThrow("database configuration");
    }
  });

  it("requires exactly one temporary SQLite path at the child boundary", () => {
    const temporaryRoot = fs.mkdtempSync(path.join(FIXTURE_TEMP_PARENT, "lv-zion-guard-e2e-"));
    const sqlitePath = path.join(temporaryRoot, "child.sqlite");
    try {
      expect(() => assertSafeTestDatabaseChild({ SQLITE_PATH: sqlitePath }, temporaryRoot)).not.toThrow();
      expect(() => assertSafeTestDatabaseChild({
        SQLITE_PATH: sqlitePath,
        DATABASE_URL: "postgres://fictional.invalid/db",
      }, temporaryRoot)).toThrow("exactly one temporary SQLite");
      expect(() => assertSafeTestDatabaseChild({
        SQLITE_PATH: sqlitePath,
        TMPDIR: "/Users/anthony/Projects",
      }, temporaryRoot)).toThrow("inherited temporary directory configuration");
      expect(() => assertSafeTestDatabaseChild({ SQLITE_PATH: "/private/tmp/other.sqlite" }, temporaryRoot))
        .toThrow("inside its run root");
    } finally {
      fs.rmSync(temporaryRoot, { recursive: true, force: true });
    }
  });

  it("rejects persistent and symlinked temporary roots", () => {
    // A fixed persistent path: the checkout itself may live under /private/tmp.
    const persistentRoot = "/var/lv-zion-guard-persistent-e2e";
    expect(() => assertSafeTestDatabaseChild({
      SQLITE_PATH: path.join(persistentRoot, "child.sqlite"),
    }, persistentRoot)).toThrow("unique temporary run root");

    const realRoot = fs.mkdtempSync(path.join(FIXTURE_TEMP_PARENT, "lv-zion-guard-e2e-"));
    const symlinkRoot = path.join(FIXTURE_TEMP_PARENT, `lv-zion-guard-link-${Date.now()}`);
    try {
      fs.symlinkSync(realRoot, symlinkRoot, "dir");
      expect(() => assertSafeTestDatabaseChild({
        SQLITE_PATH: path.join(symlinkRoot, "child.sqlite"),
      }, symlinkRoot)).toThrow("symlinked temporary state");
    } finally {
      fs.rmSync(symlinkRoot, { recursive: true, force: true });
      fs.rmSync(realRoot, { recursive: true, force: true });
    }
  });

  it("rejects the production host in URL and host forms", () => {
    expect(() => assertNonProductionTestDatabase({
      LV_ZION_TEST_TARGET_HOST: "https://lvzion.vercel.app/path",
    })).toThrow("production host");
    expect(() => assertNonProductionTestDatabase({
      TARGET_HOST: "www.lvzion.vercel.app:443",
    })).toThrow("production host");
  });

  it("rejects Vercel production markers", () => {
    expect(() => assertNonProductionTestDatabase({ VERCEL_ENV: "production" }))
      .toThrow("Vercel production");
    expect(() => assertNonProductionTestDatabase({ NODE_ENV: "production" }))
      .toThrow("Vercel production");
    expect(() => assertNonProductionTestDatabase({
      VERCEL: "1",
      NODE_ENV: "production",
    })).toThrow("Vercel production");
  });

  it("rejects production values in every supported Vercel environment alias", () => {
    for (const alias of [
      "VERCEL_ENV",
      "VERCEL_ENVIRONMENT",
      "VERCEL_TARGET_ENV",
      "VERCEL_TARGET_ENVIRONMENT",
      "VERCEL_MODE",
      "VERCEL_DEPLOYMENT_ENV",
      "NEXT_PUBLIC_VERCEL_ENV",
    ]) {
      expect(() => assertNonProductionTestDatabase({ [alias]: "production" }))
        .toThrow("Vercel production");
    }
  });

  it("keeps the owned launcher and config surface free of unsafe patterns", () => {
    const forbiddenWait = ["network", "idle"].join("");
    const waitPatterns = [
      new RegExp(`waitForLoadState\\(\\s*["']${forbiddenWait}`),
      new RegExp(`waitUntil\\s*:\\s*["']${forbiddenWait}`),
    ];
    const scanPaths = [
      ...OWNED_BROWSER_SURFACE.map((relativePath) => path.join(PROJECT_ROOT, relativePath)),
      ...collectLvZionSpecs(path.join(PROJECT_ROOT, "tests", "e2e")),
      path.join(PROJECT_ROOT, PROTOTYPE_SPEC),
    ];
    for (const filePath of scanPaths) {
      const relativePath = path.relative(PROJECT_ROOT, filePath);
      const contents = fs.readFileSync(path.join(PROJECT_ROOT, relativePath), "utf8");
      expect(contents, relativePath).not.toMatch(/\.\.\.\s*process\.env/u);
      for (const pattern of waitPatterns) expect(contents, relativePath).not.toMatch(pattern);
      if (relativePath.endsWith(".config.ts")) {
        expect(contents, relativePath).toMatch(/workers:\s*1/u);
        expect(contents, relativePath).toContain("lvZionStaticConfigGuardCommand");
        expect(contents, relativePath).not.toMatch(/--(?:prototype-)?server-only/u);
      }
      if (/scripts\/start-lv-zion-.*\.mjs$/u.test(relativePath)) {
        expect(contents, relativePath).toMatch(/--workers=1/u);
      }
      if (relativePath.endsWith(".spec.ts")) {
        expect(contents, relativePath).toMatch(/(?:fictional|fixture|not-an-account|example\.invalid)/iu);
        expect(contents, relativePath).not.toMatch(/(?:postgres(?:ql)?:\/\/|@(?:gmail|yahoo|outlook)\.com|lvzion\.vercel\.app)/iu);
      }
      if (relativePath === PROTOTYPE_SPEC) {
        expect(contents, relativePath).toContain("Avery Sample");
        expect(contents, relativePath).toContain("authority=confirmed");
      }
    }
  });

  it("loads every LV Zion Playwright config without starting a browser", async () => {
    const temporaryRoot = fs.mkdtempSync(path.join(FIXTURE_TEMP_PARENT, "lv-zion-config-load-e2e-"));
    const configs = [
      "playwright.lv-zion-member.config.ts",
      "playwright.lv-zion-prototype.config.ts",
      "playwright.lv-zion-admin.config.ts",
      "playwright.lv-zion-account-transfer.config.ts",
    ];
    try {
      for (const [index, relativePath] of configs.entries()) {
        const result = await loadConfig(
          path.join(PROJECT_ROOT, relativePath),
          configEnvironment(String(54001 + index), temporaryRoot),
        );
        expect([0, 1], `${relativePath}: ${result.output}`).toContain(result.code);
        if (result.code !== 0) expect(result.output, `${relativePath}: ${result.output}`).toContain("No tests found");
        expect(result.output, `${relativePath}: ${result.output}`).not.toContain("Cannot find module");
      }
    } finally {
      fs.rmSync(temporaryRoot, { recursive: true, force: true });
    }
  }, 60_000);

  it("fails closed when each static config server command is executed directly", async () => {
    const boundaryPath = path.join(PROJECT_ROOT, "scripts", "lv-zion-e2e-boundary.mjs");
    for (const label of ["member", "prototype", "admin", "account-transfer"]) {
      const result = await new Promise<{ code: number | null; output: string }>((resolve, reject) => {
        const childEnvironment: NodeJS.ProcessEnv = {
          NODE_ENV: "test",
          PATH: process.env.PATH ?? "/usr/bin:/bin",
        };
        const child = spawn(process.execPath, [boundaryPath, "--static-config-guard", label], {
          cwd: PROJECT_ROOT,
          env: childEnvironment,
          stdio: ["ignore", "pipe", "pipe"],
        });
        let output = "";
        child.stdout.on("data", (chunk: Buffer) => { output += chunk.toString(); });
        child.stderr.on("data", (chunk: Buffer) => { output += chunk.toString(); });
        child.on("error", reject);
        child.on("exit", (code: number | null) => resolve({ code, output }));
      });
      expect(result.code, label).not.toBe(0);
      expect(result.output, label).toContain("must be launched through the attested LV Zion E2E launcher");
      expect(result.output, label).not.toMatch(/(?:Serving HTTP|ready in|started server|LV_ZION_E2E_SERVER_ATTESTED)/iu);
    }
  }, 20_000);

  it("fails closed when each static config is executed through the Playwright CLI", async () => {
    const temporaryRoot = fs.mkdtempSync(path.join(FIXTURE_TEMP_PARENT, "lv-zion-static-config-e2e-"));
    const specPath = path.join(temporaryRoot, "direct-config.spec.ts");
    fs.writeFileSync(specPath, [
      'import { test } from "@playwright/test";',
      'test("direct static config must not execute", async () => {});',
      "",
    ].join("\n"), { encoding: "utf8", mode: 0o600 });
    try {
      for (const [label, relativePath] of STATIC_CONFIGS) {
        const result = await runDirectConfig(
          path.join(PROJECT_ROOT, relativePath),
          specPath,
          configEnvironment(String(54101 + STATIC_CONFIGS.findIndex(([name]) => name === label)), temporaryRoot),
        );
        expect(result.code, label).not.toBe(0);
        expect(result.output, label).toContain("must be launched through the attested LV Zion E2E launcher");
        expect(result.output, label).not.toContain("direct static config must not execute");
        expect(result.output, label).not.toMatch(/(?:Serving HTTP|ready in|started server|LV_ZION_E2E_SERVER_ATTESTED)/iu);
      }
    } finally {
      fs.rmSync(temporaryRoot, { recursive: true, force: true });
    }
  }, 60_000);

  it("routes the prototype package command through the sanitizing launcher", () => {
    const packageJson = JSON.parse(fs.readFileSync(PACKAGE_JSON_PATH, "utf8")) as {
      scripts?: Record<string, string>;
    };
    const command = packageJson.scripts?.["test:e2e:lv-zion"];
    expect(command).toBe("env -u TMPDIR -u TEMP -u TMP npm_config_cache=/tmp/npm-cache node scripts/start-lv-zion-member-e2e.mjs --prototype-run");
    expect(command).not.toContain("playwright.lv-zion-prototype.config.ts");
    expect(command).not.toContain("LV_ZION_TEST_PORT=");
    expect(command).not.toContain("DATABASE_URL=");
  });

  it("routes the default package command through the full-suite sanitizing launcher", () => {
    const packageJson = JSON.parse(fs.readFileSync(PACKAGE_JSON_PATH, "utf8")) as {
      scripts?: Record<string, string>;
    };
    const command = packageJson.scripts?.["test:e2e"];
    expect(command).toBe("env -u TMPDIR -u TEMP -u TMP npm_config_cache=/tmp/npm-cache node scripts/start-lv-zion-member-e2e.mjs --full-run");
    expect(command).not.toBe("playwright test");
    expect(command).not.toContain("playwright.config.ts");
    expect(command).not.toContain("SQLITE_PATH=");
  });

  it("lists the default package journey only through the sanitizing launcher", async () => {
    const child = spawn("npm", ["run", "test:e2e", "--", "--list"], {
      cwd: PROJECT_ROOT,
      env: {
        PATH: process.env.PATH ?? "/usr/bin:/bin",
        HOME: process.env.HOME ?? "/tmp",
        NODE_ENV: "test",
        LV_ZION_TEST_MODE: "true",
        npm_config_cache: "/tmp/npm-cache",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    child.stdout.on("data", (chunk: Buffer) => { output += chunk.toString(); });
    child.stderr.on("data", (chunk: Buffer) => { output += chunk.toString(); });
    const result = await new Promise<{ code: number | null }>((resolve, reject) => {
      child.on("error", reject);
      child.on("exit", (code) => resolve({ code }));
    });
    expect(result.code).toBe(0);
    expect(output).toContain("lv-zion-member-home.spec.ts");
    expect(output).toContain("worship-timeline.spec.ts");
    expect(output).not.toContain("LV_ZION_E2E_BOUNDARY_ATTESTED");
    expect(output).not.toContain("Serving HTTP");
    expect(output).not.toContain("next start");
  }, 60_000);
});
