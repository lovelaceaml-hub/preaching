// test-only fixture vectors for scanner testing
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import {
  runRealPersonScan,
  runSecretScan,
} from "./release-privacy-scan.mjs";

describe("release-privacy-scan", () => {
  it("flags bad file by path and line without echoing the token", async () => {
    const tempDir = await mkdtemp(join(tmpdir(), "release-privacy-scan-test-"));
    const secretToken = ["AKIA", "9999999999999999"].join("");
    const fakePhone = ["555", "867", "5309"].join("-");
    const badEmail = ["real.person", "bad-domain.org"].join("@");

    try {
      const safeFilePath = join(tempDir, "safe-fixture.ts");
      const safeContent = [
        "// Fictional test fixture",
        "export const SAFE_USER = {",
        "  email: 'member@example.test',",
        "  secondaryEmail: 'helper@example.com',",
        "  role: 'member',",
        "};",
      ].join("\n");
      await writeFile(safeFilePath, safeContent, "utf8");

      const badFilePath = join(tempDir, "bad-fixture.ts");
      const badContent = [
        "// Deliberately bad file for testing scanner",
        `export const AWS_ACCESS_KEY = '${secretToken}';`,
        `export const NOTIFY_USER = '${badEmail}';`,
        `export const CONTACT_PHONE = '${fakePhone}';`,
      ].join("\n");
      await writeFile(badFilePath, badContent, "utf8");

      const files = [
        { fullPath: safeFilePath, relativePath: "safe-fixture.ts" },
        { fullPath: badFilePath, relativePath: "bad-fixture.ts" },
      ];

      const realPersonResult = await runRealPersonScan({
        projectRoot: tempDir,
        files,
      });

      const secretResult = await runSecretScan({
        projectRoot: tempDir,
        files,
      });

      // Assert safe file has no findings
      expect(realPersonResult.findings.some((f) => f.path === "safe-fixture.ts")).toBe(false);
      expect(secretResult.findings.some((f) => f.path === "safe-fixture.ts")).toBe(false);

      // Assert bad file is flagged by path and line
      const badSecretFindings = secretResult.findings.filter((f) => f.path === "bad-fixture.ts");
      expect(badSecretFindings.length).toBeGreaterThanOrEqual(1);
      expect(badSecretFindings[0].line).toBe(2);

      const badPrivacyFindings = realPersonResult.findings.filter((f) => f.path === "bad-fixture.ts");
      expect(badPrivacyFindings.length).toBe(2);
      expect(badPrivacyFindings.map((f) => f.line)).toEqual([3, 4]);

      // Assert output does not echo the secret token
      const serializedResults = JSON.stringify({ realPersonResult, secretResult });
      expect(serializedResults).not.toContain(secretToken);
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  });
});
