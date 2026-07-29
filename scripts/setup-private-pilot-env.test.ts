import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const testDirectory = mkdtempSync(path.join(tmpdir(), "preaching-pilot-setup-"));
const environmentPath = path.join(testDirectory, ".env.local");

describe("private pilot launcher setup", () => {
  afterAll(() => {
    rmSync(testDirectory, { recursive: true, force: true });
  });

  it("removes a persistent bypass and creates a private encryption key", () => {
    writeFileSync(
      environmentPath,
      "ADMIN_PASSCODE=local-only\nPREACHING_PRIVATE_PILOT_AUTO_ADMIN=true\n",
      { mode: 0o644 },
    );

    execFileSync(process.execPath, ["scripts/setup-private-pilot-env.mjs"], {
      cwd: process.cwd(),
      env: {
        ...process.env,
        PREACHING_PRIVATE_PILOT_ENV_PATH: environmentPath,
      },
      stdio: "pipe",
    });

    const contents = readFileSync(environmentPath, "utf8");
    expect(contents).toContain("ADMIN_PASSCODE=local-only");
    expect(contents).not.toContain("PREACHING_PRIVATE_PILOT_AUTO_ADMIN");
    const encodedKey = contents.match(
      /^PARTNER_MINISTRY_ENCRYPTION_KEY_V1=(.+)$/m,
    )?.[1];
    expect(encodedKey).toBeTruthy();
    expect(Buffer.from(encodedKey!, "base64")).toHaveLength(32);
    expect(statSync(environmentPath).mode & 0o777).toBe(0o600);
  });

  it("keeps the supported launcher loopback-only and process-scoped", () => {
    const packageJson = JSON.parse(
      readFileSync(path.join(process.cwd(), "package.json"), "utf8"),
    ) as { scripts: Record<string, string> };
    const command = packageJson.scripts["start:pilot"];
    const launcher = readFileSync(
      path.join(process.cwd(), "scripts/start-private-pilot.mjs"),
      "utf8",
    );

    expect(command).toContain("npm run pilot:setup");
    expect(command).toContain("PREACHING_PRIVATE_PILOT_AUTO_ADMIN=true");
    expect(command).toContain("node scripts/start-private-pilot.mjs");
    expect(launcher).toContain('"--hostname", "127.0.0.1"');
    expect(launcher).toContain('|| "3012"');
    expect(launcher).toContain('fetch(`${origin}/partner`');
    expect(launcher).toContain('fetch(`${origin}/api/partner/me`');
  });
});
