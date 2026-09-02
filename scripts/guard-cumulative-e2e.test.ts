import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const PROJECT_ROOT = path.resolve(__dirname, "..");
const SPEC_DIRECTORY = path.join(PROJECT_ROOT, "tests", "e2e");
const SCRIPTS_DIRECTORY = path.join(PROJECT_ROOT, "scripts");

function enumerateConfigFiles(): string[] {
  return fs
    .readdirSync(PROJECT_ROOT)
    .filter((name) => /^playwright\.lv-zion-.*\.config\.ts$/u.test(name))
    .map((name) => path.join(PROJECT_ROOT, name));
}

function enumerateSpecFiles(): string[] {
  if (!fs.existsSync(SPEC_DIRECTORY)) return [];
  return fs
    .readdirSync(SPEC_DIRECTORY)
    .filter((name) => /^lv-zion-.*\.spec\.ts$/u.test(name))
    .map((name) => path.join(SPEC_DIRECTORY, name));
}

function enumerateLauncherFiles(): string[] {
  if (!fs.existsSync(SCRIPTS_DIRECTORY)) return [];
  return fs
    .readdirSync(SCRIPTS_DIRECTORY)
    .filter((name) => /^start-lv-zion-.*-e2e\.mjs$/u.test(name))
    .map((name) => path.join(SCRIPTS_DIRECTORY, name));
}

function readLauncherSourceWithImports(launcherPath: string): string {
  let source = fs.readFileSync(launcherPath, "utf8");
  const localImports = source.matchAll(/from\s+["'](\.[^"']+)["']/gu);
  for (const match of localImports) {
    const target = path.resolve(path.dirname(launcherPath), match[1]);
    if (fs.existsSync(target)) {
      source += "\n" + fs.readFileSync(target, "utf8");
    }
  }
  return source;
}

describe("cumulative browser and launcher guard", () => {
  it("enumerates every LV Zion browser config and spec", () => {
    const configs = enumerateConfigFiles();
    const specs = enumerateSpecFiles();
    expect(configs.length).toBeGreaterThan(0);
    expect(specs.length).toBeGreaterThan(0);
  });

  it("forces one worker in every LV Zion config", () => {
    const configs = enumerateConfigFiles();
    expect(configs.length).toBeGreaterThan(0);
    for (const file of configs) {
      const text = fs.readFileSync(file, "utf8");
      expect(text, `${file} must declare workers: 1`).toMatch(/workers:\s*1(?!\d)/u);
      expect(text, `${file} must not declare multiple workers`).not.toMatch(/workers:\s*[2-9]\d*/u);
    }
  });

  it("keeps every LV Zion config and spec free of network-idle waits and unmarked fixed waits", () => {
    const files = [...enumerateConfigFiles(), ...enumerateSpecFiles()];
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const text = fs.readFileSync(file, "utf8");
      expect(
        text.toLowerCase(),
        `${file} must not contain networkidle`,
      ).not.toContain("networkidle");

      const lines = text.split("\n");
      for (let index = 0; index < lines.length; index += 1) {
        const line = lines[index];
        if (line.includes("waitForTimeout(")) {
          if (line.includes("guard-allow-wait")) {
            console.log(
              `[guard-allow-wait] ${path.basename(file)}:${index + 1}: ${line.trim()}`,
            );
          } else {
            expect(
              line,
              `${file}:${index + 1} has unmarked waitForTimeout(`,
            ).toContain("guard-allow-wait");
          }
        }
      }
    }
  });

  it("keeps every LV Zion launcher free of process.env spreading and inherited database configuration", () => {
    const launchers = enumerateLauncherFiles();
    expect(launchers.length).toBeGreaterThan(0);
    for (const launcher of launchers) {
      const directSource = fs.readFileSync(launcher, "utf8");
      expect(
        directSource,
        `${launcher} must not spread process.env`,
      ).not.toContain("...process.env");

      const resolvedSource = readLauncherSourceWithImports(launcher);
      expect(
        resolvedSource,
        `${launcher} must reference DATABASE_URL in a rejection or unset context`,
      ).toContain("DATABASE_URL");

      const hasRejectionOrUnset =
        resolvedSource.includes("refuses") ||
        resolvedSource.includes("reject") ||
        resolvedSource.includes("delete process.env") ||
        resolvedSource.includes("unset");

      expect(
        hasRejectionOrUnset,
        `${launcher} must contain one of: refuses, reject, delete process.env, or unset`,
      ).toBe(true);
    }
  });

  it("keeps every LV Zion launcher checking VERCEL_ENV", () => {
    const launchers = enumerateLauncherFiles();
    expect(launchers.length).toBeGreaterThan(0);
    for (const launcher of launchers) {
      const source = readLauncherSourceWithImports(launcher);
      expect(
        source,
        `${launcher} must reference VERCEL_ENV to check production markers`,
      ).toContain("VERCEL_ENV");
    }
  });
});
