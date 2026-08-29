import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  createMemberE2EChildEnvironment,
  validateMemberE2EEnvironment,
} from "./start-lv-zion-member-e2e.mjs";

const launcher = path.join(process.cwd(), "scripts", "start-lv-zion-member-e2e.mjs");

function validate(environment: Record<string, string>): Promise<{ code: number | null; output: string }> {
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

function safeEnvironment(): Record<string, string> {
  return {
    LV_ZION_TEST_MODE: "true",
    LV_ZION_TEST_PORT: "3218",
    LV_ZION_TEST_TARGET_HOST: "http://127.0.0.1:3218",
  };
}

function loadNextEnvironment(
  environment: Record<string, string>,
  projectRoot: string,
): Promise<{
  loadedEnvFiles: string[];
  parsedEnvKeys: string[];
  autoAdmin: string | null;
  companionEnabled: string | null;
  pilotAgeGroupId: string | null;
  sqlitePath: string | null;
}> {
  const probe = [
    'import nextEnv from "@next/env";',
    "const { loadEnvConfig } = nextEnv;",
    "const result = loadEnvConfig(process.argv[1], false);",
    "process.stdout.write(JSON.stringify({",
    "  loadedEnvFiles: result.loadedEnvFiles.map(({ path }) => path),",
    "  parsedEnvKeys: Object.keys(result.parsedEnv ?? {}),",
    "  autoAdmin: process.env.PREACHING_PRIVATE_PILOT_AUTO_ADMIN ?? null,",
    "  companionEnabled: process.env.PREACHING_COMPANION_ENABLED ?? null,",
    "  pilotAgeGroupId: process.env.PREACHING_COMPANION_PILOT_AGE_GROUP_ID ?? null,",
    "  sqlitePath: process.env.SQLITE_PATH ?? null,",
    "}));",
  ].join("\n");

  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      ["--input-type=module", "-e", probe, projectRoot],
      {
        cwd: process.cwd(),
        env: environment as NodeJS.ProcessEnv,
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    let output = "";
    child.stdout.on("data", (chunk: Buffer) => { output += chunk.toString(); });
    child.on("error", reject);
    child.on("exit", (code: number | null) => {
      if (code !== 0) {
        reject(new Error("Next environment probe failed."));
        return;
      }
      try {
        resolve(JSON.parse(output) as {
          loadedEnvFiles: string[];
          parsedEnvKeys: string[];
          autoAdmin: string | null;
          companionEnabled: string | null;
          pilotAgeGroupId: string | null;
          sqlitePath: string | null;
        });
      } catch {
        reject(new Error("Next environment probe returned invalid output."));
      }
    });
  });
}

describe("LV Zion member-home E2E launcher guard", () => {
  it("passes the fast validation path for a local fixture environment", async () => {
    const result = await validate(safeEnvironment());
    expect(result.code).toBe(0);
    expect(result.output).toContain("environment is safe");
  });

  it("rejects inherited database configuration before startup", async () => {
    const result = await validate({
      ...safeEnvironment(),
      DATABASE_URL: "postgres://fixture-user:fixture-secret@example.invalid/db",
    });
    expect(result.code).not.toBe(0);
    expect(result.output).toContain("database configuration");
    expect(result.output).not.toContain("fixture-secret");
  });

  it("rejects inherited SQLite configuration before temp state is created", async () => {
    const result = await validate({
      ...safeEnvironment(),
      SQLITE_PATH: "/private/tmp/existing-member-home.sqlite",
    });
    expect(result.code).not.toBe(0);
    expect(result.output).toContain("database configuration");
    expect(result.output).not.toContain("existing-member-home.sqlite");
  });

  it("rejects database configuration in a project env file before build", () => {
    const temporaryProject = mkdtempSync(path.join(os.tmpdir(), "lv-zion-member-e2e-env-"));
    const fictionalSecret = "fictional-env-file-secret";
    try {
      writeFileSync(
        path.join(temporaryProject, ".env.local"),
        `DATABASE_URL=postgres://fictional-user:${fictionalSecret}@example.invalid/db\n`,
        "utf8",
      );
      let failure: unknown;
      try {
        validateMemberE2EEnvironment(safeEnvironment() as NodeJS.ProcessEnv, temporaryProject);
      } catch (error) {
        failure = error;
      }
      expect(String(failure)).toContain("database configuration");
      expect(String(failure)).not.toContain(fictionalSecret);
    } finally {
      rmSync(temporaryProject, { recursive: true, force: true });
    }
  });

  it("neutralizes project SQLite and private-pilot values in the exact child environment", async () => {
    const temporaryProject = mkdtempSync(path.join(os.tmpdir(), "lv-zion-member-e2e-env-"));
    const sqlitePath = path.join(temporaryProject, "launcher-created.sqlite");
    try {
      writeFileSync(
        path.join(temporaryProject, ".env.local"),
        [
          "SQLITE_PATH=/private/tmp/project-existing.sqlite",
          "PREACHING_PRIVATE_PILOT_AUTO_ADMIN=true",
          "PREACHING_COMPANION_ENABLED=true",
          "PREACHING_COMPANION_PILOT_AGE_GROUP_ID=age_project-fiction",
          "",
        ].join("\n"),
        "utf8",
      );
      validateMemberE2EEnvironment(safeEnvironment() as NodeJS.ProcessEnv, temporaryProject);
      const childEnvironment = createMemberE2EChildEnvironment({
        ...safeEnvironment(),
        PREACHING_PRIVATE_PILOT_AUTO_ADMIN: "true",
        PREACHING_COMPANION_ENABLED: "true",
        PREACHING_COMPANION_PILOT_AGE_GROUP_ID: "age_inherited-fiction",
      }, sqlitePath);
      const loaded = await loadNextEnvironment(childEnvironment, temporaryProject);

      expect(loaded.loadedEnvFiles).toContain(".env.local");
      expect(loaded.parsedEnvKeys).toEqual([]);
      expect(loaded.autoAdmin).toBe("false");
      expect(loaded.companionEnabled).toBe("false");
      expect(loaded.pilotAgeGroupId).toBe("");
      expect(loaded.sqlitePath).toBe(sqlitePath);
      expect(childEnvironment.__NEXT_PROCESSED_ENV).toBe("true");
    } finally {
      rmSync(temporaryProject, { recursive: true, force: true });
    }
  });

  it("rejects the known production host before startup", async () => {
    const result = await validate({
      ...safeEnvironment(),
      LV_ZION_TEST_TARGET_HOST: "https://lvzion.vercel.app/member-home",
    });
    expect(result.code).not.toBe(0);
    expect(result.output).toContain("production host");
    expect(result.output).not.toContain("lvzion.vercel.app/member-home");
  });

  it("rejects Vercel production markers before startup", async () => {
    const result = await validate({
      ...safeEnvironment(),
      VERCEL_ENV: "production",
    });
    expect(result.code).not.toBe(0);
    expect(result.output).toContain("Vercel production");
  });

  it("rejects the Vercel and Node production combination", async () => {
    const result = await validate({
      ...safeEnvironment(),
      VERCEL: "1",
      NODE_ENV: "production",
    });
    expect(result.code).not.toBe(0);
    expect(result.output).toContain("Vercel production");
  });
});
