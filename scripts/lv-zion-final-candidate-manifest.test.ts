import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import {
  assembleFinalCandidateManifest,
  LV_ZION_FEATURE_FLAG_NAMES,
  ManifestDriftError,
  runSelfTest,
  verifyFinalCandidateManifest,
  writeFinalCandidateManifest,
} from "./lv-zion-final-candidate-manifest.mjs";

describe("lv-zion-final-candidate-manifest", () => {
  it("self-test passes", async () => {
    const result = await runSelfTest();
    expect(result.success).toBe(true);
    expect(result.manifestDigest).toMatch(/^[0-9a-f]{64}$/);
  });

  it("verify detects a changed file", async () => {
    const tempDir = await mkdtemp(join(tmpdir(), "lv-zion-manifest-drift-test-"));
    try {
      const { targetPath } = await writeFinalCandidateManifest({ runRoot: tempDir });
      const rawContent = await readFile(targetPath, "utf8");
      const manifest = JSON.parse(rawContent);

      // Tamper with one of the tracked files' recorded checksum
      if (manifest.changedTrackedFiles && manifest.changedTrackedFiles.length > 0) {
        manifest.changedTrackedFiles[0].sha256 = "0".repeat(64);
      } else {
        manifest.changedTrackedFiles = [{ path: "src/app/page.tsx", sha256: "0".repeat(64) }];
      }

      await writeFile(targetPath, JSON.stringify(manifest, null, 2), "utf8");

      await expect(
        verifyFinalCandidateManifest(targetPath, { runRoot: tempDir }),
      ).rejects.toThrow(ManifestDriftError);
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  });

  it("no flag values appear", async () => {
    const testEnv: Record<string, string> = {
      LV_ZION_SUPPORT_MODE_ENABLED: "false",
      LV_ZION_ACCOUNT_TRANSFER_ENABLED: "0",
      LV_ZION_WORSHIP_AUTHORING_ENABLED: "off",
      LV_ZION_PUBLIC_DEMO: "true",
      LV_ZION_UI_PREVIEW: "1",
      WORSHIP_ENABLED: "on",
      PREACHING_COMPANION_ENABLED: "super-secret-token-that-must-not-leak",
    };

    const manifest = await assembleFinalCandidateManifest({ env: testEnv });
    const allowedStates = new Set(["on", "off", "not configured"]);

    expect(Object.keys(manifest.featureFlags).length).toBe(LV_ZION_FEATURE_FLAG_NAMES.length);

    for (const [, state] of Object.entries(manifest.featureFlags)) {
      expect(allowedStates.has(state as string)).toBe(true);
      expect(state).not.toBe("super-secret-token-that-must-not-leak");
    }

    expect((manifest.featureFlags as Record<string, string>).PREACHING_COMPANION_ENABLED).toBe(
      "not configured",
    );
  });
});
