import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  FIREBASE_DATA_INVENTORY_ROWS,
  NAMED_LV_ZION_FLAGS,
  REVIEWED_INVENTORY_DIGEST,
  evaluateFlagStatus,
  getFirebaseInventoryDigest,
  getMigrationManifestStatus,
  getSafeAppsStatus,
  getSafeFeatureFlags,
  getSafeOperationsStatus,
  mapInventoryRowsToAppRecords,
} from "./operations-status";
import {
  PARTNER_LEGACY_SESSION_COOKIE,
  PARTNER_SESSION_COOKIE,
} from "./http";

describe("operations status DTO and apps status", () => {
  const originalFetch = globalThis.fetch;
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env = { ...originalEnv };
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    process.env = { ...originalEnv };
    vi.restoreAllMocks();
  });

  it("never imports or invokes Firebase or network services", async () => {
    const fetchMock = vi.fn().mockImplementation(() => {
      throw new Error("Network fetch is strictly forbidden");
    });
    globalThis.fetch = fetchMock;

    const status = await getSafeOperationsStatus();
    const apps = await getSafeAppsStatus();

    expect(fetchMock).not.toHaveBeenCalled();
    expect(status).toBeDefined();
    expect(apps).toHaveLength(4);

    const moduleSource = readFileSync(
      join(__dirname, "operations-status.ts"),
      "utf8",
    );
    // The guard is about the Firebase SDK and the network, not about the word
    // "firebase" appearing in a path. This module now reads the bridge ledger
    // through @/lib/worship/firebase-sync, which is a PostgreSQL reader that
    // imports node:crypto and the partner database helpers and nothing else.
    // Matching any path containing "firebase" would forbid that honest read.
    expect(moduleSource).not.toMatch(/\bfrom\s+["'](?:firebase|@firebase|firebase-admin)/i);
    expect(moduleSource).not.toMatch(/\bimport\s+["'](?:firebase|@firebase|firebase-admin)/i);
    expect(moduleSource).not.toMatch(/\bfetch\s*\(/);

    const ledgerSource = readFileSync(
      join(__dirname, "..", "worship", "firebase-sync.ts"),
      "utf8",
    );
    expect(ledgerSource).not.toMatch(/\bfrom\s+["'](?:firebase|@firebase|firebase-admin)/i);
    expect(ledgerSource).not.toMatch(/\bfetch\s*\(/);
  });

  it("degrades to unknown and not configured when the bridge ledger cannot be read", async () => {
    const status = await getSafeOperationsStatus();

    expect(status.freshness).toBe("unknown");
    expect(status.syncFreshness).toBe("unknown");
    expect(status.mappingFreshness).toBe("not-configured");
    expect(status.correctionFreshness).toBe("not-configured");
    expect(status.lastUpdated).toBe("Not configured");

    const apps = await getSafeAppsStatus();
    const worshipApp = apps.find((app) => app.id === "worship-duty");
    expect(worshipApp).toBeDefined();
    expect(worshipApp?.status).toBe("unknown");
    expect(worshipApp?.lastUpdated).toBe("Not configured");
  });

  it("reports all counts as not measured and live metadata as not queried", async () => {
    const status = await getSafeOperationsStatus();

    expect(status.unresolvedMappings).toBe("not measured");
    expect(status.fieldCorrections).toBe("not measured");

    for (const row of FIREBASE_DATA_INVENTORY_ROWS) {
      expect(row.count).toBe("not measured");
      expect(row.liveMetadata).toBe("not queried");
    }

    const apps = await getSafeAppsStatus();
    const worshipApp = apps.find((app) => app.id === "worship-duty");
    expect(worshipApp?.inventoryRows).toBeDefined();
    for (const row of worshipApp?.inventoryRows ?? []) {
      expect(row.count).toBe("not measured");
      expect(row.liveMetadata).toBe("not queried");
    }
  });

  it("matches the SHA-256 digest of docs/FIREBASE-DATA-INVENTORY.md", async () => {
    const inventoryPath = join(
      process.cwd(),
      "docs",
      "FIREBASE-DATA-INVENTORY.md",
    );
    const content = readFileSync(inventoryPath);
    const expectedDigest = createHash("sha256").update(content).digest("hex");

    expect(expectedDigest).toBe(REVIEWED_INVENTORY_DIGEST);

    const computedDigest = await getFirebaseInventoryDigest();
    expect(computedDigest).toBe(expectedDigest);

    const status = await getSafeOperationsStatus();
    expect(status.inventoryDigest).toBe(expectedDigest);
  });

  it("records schedule authority as firebase per the authority matrix", async () => {
    const status = await getSafeOperationsStatus();
    expect(status.scheduleAuthority).toBe("firebase");
  });

  it("derives schema version and count from the migration manifest", async () => {
    const manifestStatus = await getMigrationManifestStatus();
    expect(manifestStatus.migrationCount).toBe(50);
    expect(manifestStatus.schemaVersion).toBe(1049);

    const status = await getSafeOperationsStatus();
    expect(status.migrationCount).toBe(50);
    expect(status.schemaVersion).toBe(1049);
    expect(status.source).toContain("schema version 1049");
    expect(status.source).toContain("50 migrations");
  });

  it("evaluates flags safely and never echoes raw flag values", async () => {
    const secretValue = "super_secret_auth_token_xyz_9876";
    process.env.LV_ZION_ACCOUNT_TRANSFER_ENABLED = secretValue;
    process.env.LV_ZION_SUPPORT_MODE_ENABLED = "true";
    process.env.LV_ZION_PUBLIC_DEMO = "false";
    delete process.env.LV_ZION_WORSHIP_SYNC_ENABLED;

    const flags = getSafeFeatureFlags(process.env);
    expect(NAMED_LV_ZION_FLAGS.length).toBeGreaterThan(0);
    expect(flags.LV_ZION_ACCOUNT_TRANSFER_ENABLED).toBe("off");
    expect(flags.LV_ZION_SUPPORT_MODE_ENABLED).toBe("on");
    expect(flags.LV_ZION_PUBLIC_DEMO).toBe("off");
    expect(flags.LV_ZION_WORSHIP_SYNC_ENABLED).toBe("not configured");

    expect(evaluateFlagStatus("true")).toBe("on");
    expect(evaluateFlagStatus("1")).toBe("on");
    expect(evaluateFlagStatus("on")).toBe("on");
    expect(evaluateFlagStatus("false")).toBe("off");
    expect(evaluateFlagStatus("0")).toBe("off");
    expect(evaluateFlagStatus("off")).toBe("off");
    expect(evaluateFlagStatus(undefined)).toBe("not configured");
    expect(evaluateFlagStatus("")).toBe("not configured");
    expect(evaluateFlagStatus(secretValue)).toBe("off");

    const status = await getSafeOperationsStatus();
    const serialized = JSON.stringify(status);
    expect(serialized).not.toContain(secretValue);
  });

  it("maps the 13 inventory rows to the app records", async () => {
    expect(FIREBASE_DATA_INVENTORY_ROWS).toHaveLength(13);

    const validStatuses = new Set([
      "CURRENT PRODUCTION",
      "BRANCH ONLY",
      "DEFAULT OFF",
      "PLANNED",
      "CLOSED",
    ]);

    for (const row of FIREBASE_DATA_INVENTORY_ROWS) {
      expect(validStatuses.has(row.status)).toBe(true);
      expect(row.targetAppId).toBe("worship-duty");
    }

    const apps = await getSafeAppsStatus();
    expect(apps).toHaveLength(4);

    const appIds = apps.map((app) => app.id);
    expect(appIds).toEqual([
      "account-access",
      "worship-duty",
      "study-rooms",
      "preaching",
    ]);

    const worshipApp = apps.find((app) => app.id === "worship-duty");
    expect(worshipApp).toBeDefined();
    expect(worshipApp?.inventoryRows).toHaveLength(13);

    const mappedRecords = mapInventoryRowsToAppRecords(FIREBASE_DATA_INVENTORY_ROWS);
    const mappedWorship = mappedRecords.find((app) => app.id === "worship-duty");
    expect(mappedWorship?.inventoryRows).toEqual(FIREBASE_DATA_INVENTORY_ROWS);
  });
});

describe("operations status and apps route boundary", () => {
  const memberActor = {
    sessionId: "ses_test_member",
    sessionExpiresAt: "2099-01-01T00:00:00.000Z",
    user: { id: "usr_test_member" },
    memberships: [],
    modules: { worship: false, rooms: false },
    isAppAdmin: false,
    ageGroupIds: [],
    managedGroupIds: [],
    managedUnitIds: [],
    capabilities: {},
  };

  let actorFromSessionTokenMock: ReturnType<typeof vi.fn>;
  let renewSessionIfNeededMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.resetModules();
    actorFromSessionTokenMock = vi.fn(async (token?: string) => {
      if (!token) return null;
      if (token === "admin-session-token") {
        return { ...memberActor, isAppAdmin: true };
      }
      return memberActor;
    });
    renewSessionIfNeededMock = vi.fn(async () => undefined);

    vi.doMock("./service", () => ({
      actorFromSessionToken: actorFromSessionTokenMock,
      renewSessionIfNeeded: renewSessionIfNeededMock,
    }));
  });

  afterEach(() => {
    vi.doUnmock("./service");
    vi.resetModules();
  });

  const routes = [
    {
      name: "system-status",
      url: "https://lvzion.example/api/partner/admin/system-status",
      loader: async () => import("../../app/api/partner/admin/system-status/route"),
    },
    {
      name: "apps",
      url: "https://lvzion.example/api/partner/admin/apps",
      loader: async () => import("../../app/api/partner/admin/apps/route"),
    },
  ] as const;

  it.each(routes)("returns 401 without a current session for $name", async ({ url, loader }) => {
    const request = new NextRequest(url, { method: "GET" });
    const routeModule = await loader();
    const response = await routeModule.GET(request);

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toMatchObject({
      error: { code: "unauthenticated" },
    });
  });

  it.each(routes)("returns 401 for a legacy-cookie-only request to $name", async ({ url, loader }) => {
    const request = new NextRequest(url, {
      method: "GET",
      headers: {
        cookie: `${PARTNER_LEGACY_SESSION_COOKIE}=legacy-session-token`,
      },
    });
    const routeModule = await loader();
    const response = await routeModule.GET(request);

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toMatchObject({
      error: { code: "unauthenticated" },
    });
  });

  it.each(routes)("returns 403 for a non-admin session on $name", async ({ url, loader }) => {
    const request = new NextRequest(url, {
      method: "GET",
      headers: {
        cookie: `${PARTNER_SESSION_COOKIE}=member-session-token`,
      },
    });
    const routeModule = await loader();
    const response = await routeModule.GET(request);

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({
      error: { code: "admin_required" },
    });
  });

  it.each(routes)("passes a current administrator session with no-store header on $name", async ({ name, url, loader }) => {
    const request = new NextRequest(url, {
      method: "GET",
      headers: {
        cookie: `${PARTNER_SESSION_COOKIE}=admin-session-token`,
      },
    });
    const routeModule = await loader();
    const response = await routeModule.GET(request);

    expect(response.status).toBe(200);
    const cacheControl = response.headers.get("Cache-Control");
    expect(cacheControl).toContain("private, no-store");

    const data = await response.json();
    if (name === "system-status") {
      expect(data).toMatchObject({
        freshness: "unknown",
        syncFreshness: "unknown",
        mappingFreshness: "not-configured",
        correctionFreshness: "not-configured",
        unresolvedMappings: "not measured",
        fieldCorrections: "not measured",
        scheduleAuthority: "firebase",
        inventoryDigest: REVIEWED_INVENTORY_DIGEST,
        migrationCount: 50,
        schemaVersion: 1049,
      });
    } else {
      expect(Array.isArray(data)).toBe(true);
      expect(data).toHaveLength(4);
      expect(data.some((app: { id: string }) => app.id === "worship-duty")).toBe(true);
    }
  });
});
