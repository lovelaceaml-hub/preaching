import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  checkClientBundlesAt,
  checkCurrentBuildArtifactAt,
  checkGeneratedRouteTraceRecords,
  checkGeneratedRouteTracesAt,
  checkPublicAssetsAt,
  findDirectClientAssetMarkers,
  matchesNextTraceGlob,
  PASSWORD_SETTER_ROUTE_PATHS,
} from "./check-password-policy-bundle.mjs";

const PROJECT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ASSET_PATHS = [
  join(PROJECT_ROOT, "src/lib/partner/password-blocklist.sha256.bin"),
  join(PROJECT_ROOT, "src/lib/partner/password-blocklist.meta.json"),
];

function assetTraceRecord(routePath: string | undefined, traceDirectory: string) {
  return {
    routePath,
    traceDirectory,
    files: ASSET_PATHS.map((assetPath) => relative(traceDirectory, assetPath)),
  };
}

function partialAssetTraceRecord(routePath: string, traceDirectory: string) {
  return {
    routePath,
    traceDirectory,
    files: [relative(traceDirectory, ASSET_PATHS[0])],
  };
}

function createBuildFixture() {
  const projectRoot = mkdtempSync(join(tmpdir(), "lv-zion-password-bundle-test-"));
  const nextOutputRoot = join(projectRoot, ".next");
  const sourceRoot = join(projectRoot, "src");
  const traceDirectory = join(
    nextOutputRoot,
    "server/app/api/partner/auth/password",
  );
  mkdirSync(join(nextOutputRoot, "static"), { recursive: true });
  mkdirSync(traceDirectory, { recursive: true });
  mkdirSync(sourceRoot, { recursive: true });
  writeFileSync(join(projectRoot, "next.config.ts"), "export default {};\n");
  writeFileSync(join(projectRoot, "postcss.config.mjs"), "export default {};\n");
  writeFileSync(join(projectRoot, "package.json"), "{}\n");
  writeFileSync(join(projectRoot, "package-lock.json"), "{}\n");
  writeFileSync(join(projectRoot, "tsconfig.json"), "{}\n");
  writeFileSync(join(projectRoot, "next-env.d.ts"), "/// <reference types=\"next\" />\n");
  const sourcePath = join(sourceRoot, "index.ts");
  writeFileSync(sourcePath, "export {};\n");
  mkdirSync(join(projectRoot, "public"), { recursive: true });
  writeFileSync(join(projectRoot, "public/icon.svg"), "<svg />\n");
  writeFileSync(join(nextOutputRoot, "BUILD_ID"), "fixture-build\n");
  writeFileSync(join(nextOutputRoot, "routes-manifest.json"), "{}\n");
  writeFileSync(
    join(nextOutputRoot, "server/app-paths-manifest.json"),
    "{}\n",
  );
  writeFileSync(join(nextOutputRoot, "static/client.js"), "client\n");
  writeFileSync(
    join(traceDirectory, "route.js.nft.json"),
    JSON.stringify({
      version: 1,
      files: ASSET_PATHS.map((assetPath) => relative(traceDirectory, assetPath)),
    }),
  );
  return { projectRoot, nextOutputRoot, sourcePath };
}

describe("password policy bundle boundary", () => {
  it("uses Next trace matching options while requiring exact allowed route names", () => {
    expect(
      matchesNextTraceGlob(
        "/api/partner/auth/password",
        "/api/partner/auth/password/nested",
      ),
    ).toBe(true);

    const traceDirectory = mkdtempSync(join(tmpdir(), "lv-zion-password-trace-test-"));
    try {
      const exact = checkGeneratedRouteTraceRecords(
        PASSWORD_SETTER_ROUTE_PATHS.map((routePath) =>
          assetTraceRecord(routePath, traceDirectory),
        ),
      );
      expect(exact.assetTraceCount).toBe(PASSWORD_SETTER_ROUTE_PATHS.length);
      expect(() =>
        checkGeneratedRouteTraceRecords([
          assetTraceRecord(
            "/api/partner/auth/password/nested",
            traceDirectory,
          ),
        ]),
      ).toThrow("unintended route trace");
      expect(() =>
        checkGeneratedRouteTraceRecords([
          assetTraceRecord("/api/partner/auth/signin", traceDirectory),
        ]),
      ).toThrow("unintended route trace");
    } finally {
      rmSync(traceDirectory, { recursive: true, force: true });
    }
  });

  it("requires both assets and the exact three-route asset trace set", () => {
    const traceDirectory = mkdtempSync(join(tmpdir(), "lv-zion-password-exact-trace-test-"));
    try {
      const exactRecords = PASSWORD_SETTER_ROUTE_PATHS.map((routePath) =>
        assetTraceRecord(routePath, traceDirectory),
      );
      expect(
        checkGeneratedRouteTraceRecords(exactRecords).assetTraceCount,
      ).toBe(3);
      expect(() =>
        checkGeneratedRouteTraceRecords([
          ...exactRecords.slice(0, -1),
          partialAssetTraceRecord(
            PASSWORD_SETTER_ROUTE_PATHS.at(-1)!,
            traceDirectory,
          ),
        ]),
      ).toThrow("must include both");
      expect(() =>
        checkGeneratedRouteTraceRecords(exactRecords.slice(0, -1)),
      ).toThrow("missing");
      expect(() =>
        checkGeneratedRouteTraceRecords([
          ...exactRecords,
          assetTraceRecord("/api/partner/auth/password/extra", traceDirectory),
        ]),
      ).toThrow("unintended route trace");
    } finally {
      rmSync(traceDirectory, { recursive: true, force: true });
    }
  });

  it("rejects password assets in an unmapped app page trace", () => {
    const nextOutputRoot = mkdtempSync(join(tmpdir(), "lv-zion-password-page-trace-test-"));
    try {
      for (const routePath of PASSWORD_SETTER_ROUTE_PATHS) {
        const routeDirectory = join(
          nextOutputRoot,
          "server/app",
          ...routePath.slice(1).split("/"),
        );
        mkdirSync(routeDirectory, { recursive: true });
        writeFileSync(
          join(routeDirectory, "route.js.nft.json"),
          JSON.stringify({
            version: 1,
            files: ASSET_PATHS.map((assetPath) =>
              relative(routeDirectory, assetPath),
            ),
          }),
        );
      }
      const pageDirectory = join(nextOutputRoot, "server/app/account");
      mkdirSync(pageDirectory, { recursive: true });
      writeFileSync(
        join(pageDirectory, "page.js.nft.json"),
        JSON.stringify({
          version: 1,
          files: ASSET_PATHS.map((assetPath) => relative(pageDirectory, assetPath)),
        }),
      );
      expect(() => checkGeneratedRouteTracesAt(nextOutputRoot)).toThrow(
        "unintended route trace",
      );
    } finally {
      rmSync(nextOutputRoot, { recursive: true, force: true });
    }
  });

  it("requires all current build markers and rejects stale inputs", () => {
    const missingRoot = mkdtempSync(join(tmpdir(), "lv-zion-password-missing-test-"));
    try {
      expect(() =>
        checkCurrentBuildArtifactAt(missingRoot, join(missingRoot, ".next")),
      ).toThrow("missing build marker");
    } finally {
      rmSync(missingRoot, { recursive: true, force: true });
    }

    const fixture = createBuildFixture();
    try {
      expect(
        checkCurrentBuildArtifactAt(
          fixture.projectRoot,
          fixture.nextOutputRoot,
        ).status,
      ).toBe("current");
      const future = new Date(Date.now() + 5_000);
      utimesSync(join(fixture.projectRoot, "tsconfig.json"), future, future);
      expect(() =>
        checkCurrentBuildArtifactAt(
          fixture.projectRoot,
          fixture.nextOutputRoot,
        ),
      ).toThrow("tsconfig.json");
    } finally {
      rmSync(fixture.projectRoot, { recursive: true, force: true });
    }
  });

  it("rejects client marker exposure", () => {
    const fixture = createBuildFixture();
    try {
      const bundlePath = join(fixture.nextOutputRoot, "static/client.js");
      writeFileSync(bundlePath, readFileSync(ASSET_PATHS[1]));
      expect(() =>
        checkClientBundlesAt(fixture.nextOutputRoot, fixture.projectRoot),
      ).toThrow("password screening asset marker");
    } finally {
      rmSync(fixture.projectRoot, { recursive: true, force: true });
    }
  });

  it("rejects renamed exact password asset bytes in client output", () => {
    const fixture = createBuildFixture();
    try {
      writeFileSync(
        join(fixture.nextOutputRoot, "static/renamed.bin"),
        readFileSync(ASSET_PATHS[0]),
      );
      expect(() =>
        checkClientBundlesAt(fixture.nextOutputRoot, fixture.projectRoot),
      ).toThrow("protected password screening asset bytes");
    } finally {
      rmSync(fixture.projectRoot, { recursive: true, force: true });
    }
  });

  it("scans clean public files and rejects renamed protected asset bytes", () => {
    const fixture = createBuildFixture();
    try {
      expect(checkPublicAssetsAt(fixture.projectRoot)).toEqual({
        status: "scanned",
        fileCount: 1,
      });
      writeFileSync(
        join(fixture.projectRoot, "public/renamed.bin"),
        readFileSync(ASSET_PATHS[0]),
      );
      expect(() => checkPublicAssetsAt(fixture.projectRoot)).toThrow(
        "public browser asset",
      );
    } finally {
      rmSync(fixture.projectRoot, { recursive: true, force: true });
    }
  });

  it("identifies direct protected asset references in client source", () => {
    expect(
      findDirectClientAssetMarkers(
        '"use client"; import asset from "../lib/partner/password-blocklist.meta.json";',
      ),
    ).toContain("password-blocklist.meta.json");
  });
});
