import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import {
  buildPartnerRouteInventory,
  FROZEN_PARTNER_ROUTE_GROUPS,
  RETIRED_PARTNER_ROUTES,
  REVIEWED_PARTNER_ADMIN_ROUTES,
  REVIEWED_PARTNER_APP_ADMIN_ROUTES,
  dispositionForPartnerRoute,
  scanPartnerApiTree,
} from "./admin-route-inventory";
import { SUPPORT_SESSION_ALLOWLIST } from "./support-session-policy";

const scannedRoutes = scanPartnerApiTree();
const inventory = buildPartnerRouteInventory(scannedRoutes);

function routeMatchesPrefix(route: string, pathPrefix: string): boolean {
  return route === pathPrefix || route.startsWith(`${pathPrefix}/`);
}

function routeFor(route: string) {
  const result = scannedRoutes.find((entry) => entry.route === route);
  if (!result) throw new Error(`Partner route is missing from the source tree: ${route}`);
  return result;
}

describe("Partner privileged route inventory", () => {
  it("scans every route file recursively and extracts at least one method", () => {
    expect(scannedRoutes.length).toBeGreaterThan(0);
    expect(scannedRoutes.every((entry) => entry.methods.length > 0)).toBe(true);
  });

  it("has a disposition for every current route method", () => {
    expect(inventory).toHaveLength(
      scannedRoutes.reduce((total, route) => total + route.methods.length, 0),
    );
    expect(inventory.filter((entry) => entry.classification === "unclassified")).toEqual([]);
    for (const entry of inventory) {
      expect(entry.route).toMatch(/^\/api\/partner\//);
      expect(entry.owner).not.toBe("Unassigned");
      expect(entry.focusedTest).toBeTruthy();
      expect(entry.actorRequirement).not.toBe("unknown");
      expect(entry.sessionRequirement).not.toBe("unknown");
      expect(entry.legacyCookieDisposition).not.toBe("unknown");
      expect(entry.mutationDisposition).not.toBe("unknown");
    }
  });

  it("freezes each Section 4A universe category", () => {
    for (const group of FROZEN_PARTNER_ROUTE_GROUPS) {
      const entries = inventory.filter((entry) => routeMatchesPrefix(entry.route, group.pathPrefix));
      expect(entries.length, group.name).toBeGreaterThan(0);
      expect(entries
        .filter((entry) => entry.classification !== "public_or_token")
        .every((entry) => entry.owner === group.owner))
        .toBe(true);
    }
    expect(inventory.some((entry) => entry.classification === "app_admin_account")).toBe(true);
    expect(inventory.some((entry) => entry.classification === "organization")).toBe(true);
    expect(inventory.some((entry) => entry.classification === "invitation")).toBe(true);
    expect(inventory.some((entry) => entry.classification === "session")).toBe(true);
    expect(inventory.some((entry) => entry.classification === "audit")).toBe(true);
  });

  it("classifies recovery issuance as a current-session leader action", () => {
    const route = routeFor("/api/partner/recovery");
    expect(route.methods).toContain("POST");
    expect(route.usesPartnerCurrentSessionRoute).toBe(true);
    expect(route.usesPartnerAdminRoute).toBe(false);
    expect(dispositionForPartnerRoute("/api/partner/recovery", "POST")).toMatchObject({
      classification: "session",
      actorRequirement: "ordinary_authenticated_actor",
      sessionRequirement: "current_session_only",
      legacyCookieDisposition: "rejected",
      mutationDisposition: "ordinary_partner_write",
    });
  });

  it("requires every current admin route to use the strict wrapper", () => {
    const adminRoutes = scannedRoutes.filter((entry) => routeMatchesPrefix(entry.route, "/api/partner/admin"));
    expect(adminRoutes.length).toBeGreaterThan(0);
    expect(adminRoutes.every((entry) => entry.usesPartnerAdminRoute)).toBe(true);
    const reviewedKeys = new Set(REVIEWED_PARTNER_ADMIN_ROUTES.map((entry) => `${entry.method}:${entry.route}`));
    for (const route of adminRoutes) {
      for (const method of route.methods) {
        expect(reviewedKeys.has(`${method}:${route.route}`), `${method}:${route.route}`).toBe(true);
      }
    }
    for (const entry of inventory.filter((item) => routeMatchesPrefix(item.route, "/api/partner/admin"))) {
      const reviewed = REVIEWED_PARTNER_ADMIN_ROUTES.find(
        (item) => item.route === entry.route && item.method === entry.method,
      );
      expect(reviewed, `${entry.method}:${entry.route}`).toBeDefined();
      expect(entry.classification).toBe(reviewed?.classification);
      expect(entry.featureGate).toBe(reviewed?.featureGate);
      expect(entry.actorRequirement).toBe("current_app_admin");
      expect(entry.sessionRequirement).toBe("current_session_only");
    }
  });

  it("classifies the Section 4A account and audit methods with current-admin authority", () => {
    const expected = [
      ["GET", "/api/partner/admin/accounts", "app_admin_account", null, "canonical_admin_read"],
      ["POST", "/api/partner/admin/accounts/search", "app_admin_account", null, "canonical_admin_read"],
      ["GET", "/api/partner/admin/accounts/[accountId]", "app_admin_account", null, "canonical_admin_read"],
      ["PATCH", "/api/partner/admin/accounts/[accountId]", "app_admin_account", null, "canonical_admin_write"],
      ["POST", "/api/partner/admin/accounts/[accountId]/lifecycle", "app_admin_account", null, "canonical_admin_write"],
      ["PATCH", "/api/partner/admin/accounts/[accountId]/lifecycle", "app_admin_account", null, "canonical_admin_write"],
      ["POST", "/api/partner/admin/accounts/[accountId]/modules/[moduleKey]", "admin_modules", "module_catalog", "canonical_admin_write"],
      ["PATCH", "/api/partner/admin/accounts/[accountId]/modules/[moduleKey]", "admin_modules", "module_catalog", "canonical_admin_write"],
      ["POST", "/api/partner/admin/accounts/[accountId]/recovery", "app_admin_account", null, "canonical_admin_write"],
      ["GET", "/api/partner/admin/audit", "audit", null, "canonical_admin_read"],
    ] as const;
    for (const [method, route, classification, featureGate, mutationDisposition] of expected) {
      expect(REVIEWED_PARTNER_ADMIN_ROUTES.some((entry) =>
        entry.method === method && entry.route === route
        && entry.classification === classification
        && entry.featureGate === featureGate
        && (entry.mutationDisposition ?? (method === "GET" ? "canonical_admin_read" : "canonical_admin_write")) === mutationDisposition,
      ), `${method}:${route}`).toBe(true);
      expect(inventory).toContainEqual(expect.objectContaining({
        method,
        route,
        classification,
        featureGate,
        actorRequirement: "current_app_admin",
        sessionRequirement: "current_session_only",
        legacyCookieDisposition: "rejected",
        mutationDisposition,
      }));
    }
  });

  it("classifies the canonical Administrator invitation namespace", () => {
    const expected = [
      ["GET", "/api/partner/admin/invitations", "canonical_admin_read"],
      ["POST", "/api/partner/admin/invitations", "canonical_admin_write"],
      ["GET", "/api/partner/admin/invitations/[invitationId]", "canonical_admin_read"],
      ["POST", "/api/partner/admin/invitations/[invitationId]/replace", "canonical_admin_write"],
      ["POST", "/api/partner/admin/invitations/[invitationId]/cancel", "canonical_admin_write"],
    ] as const;
    for (const [method, route, mutationDisposition] of expected) {
      expect(REVIEWED_PARTNER_ADMIN_ROUTES.some((entry) =>
        entry.method === method && entry.route === route
        && entry.classification === "invitation"
        && entry.featureGate === null,
      ), `${method}:${route}`).toBe(true);
      expect(inventory).toContainEqual(expect.objectContaining({
        method,
        route,
        classification: "invitation",
        featureGate: null,
        actorRequirement: "current_app_admin",
        sessionRequirement: "current_session_only",
        legacyCookieDisposition: "rejected",
        mutationDisposition,
      }));
      expect(routeFor(route).usesPartnerAdminRoute, `${method}:${route}`).toBe(true);
    }
  });

  it("classifies the Section 6A operations status and apps routes as canonical admin reads", () => {
    const expected = [
      ["GET", "/api/partner/admin/system-status", "admin_modules", null, "canonical_admin_read"],
      ["GET", "/api/partner/admin/apps", "admin_modules", null, "canonical_admin_read"],
    ] as const;
    for (const [method, route, classification, featureGate, mutationDisposition] of expected) {
      expect(REVIEWED_PARTNER_ADMIN_ROUTES.some((entry) =>
        entry.method === method && entry.route === route
        && entry.classification === classification
        && entry.featureGate === featureGate
        && (entry.mutationDisposition ?? "canonical_admin_read") === mutationDisposition,
      ), `${method}:${route}`).toBe(true);
      expect(inventory).toContainEqual(expect.objectContaining({
        method,
        route,
        classification,
        featureGate,
        actorRequirement: "current_app_admin",
        sessionRequirement: "current_session_only",
        legacyCookieDisposition: "rejected",
        mutationDisposition,
      }));
      expect(routeFor(route).usesPartnerAdminRoute, `${method}:${route}`).toBe(true);
    }
  });

  it("retires the legacy invitation write and list routes, leaving the public token routes untouched", () => {
    const retiredLegacy = [
      ["GET", "/api/partner/invitations"],
      ["POST", "/api/partner/invitations"],
      ["POST", "/api/partner/invitations/[key]/resend"],
      ["POST", "/api/partner/invitations/[key]/revoke"],
    ] as const;
    const retiredKeys = new Set(RETIRED_PARTNER_ROUTES.map((entry) => `${entry.method}:${entry.route}`));
    for (const [method, route] of retiredLegacy) {
      expect(retiredKeys.has(`${method}:${route}`), `${method}:${route}`).toBe(true);
      expect(dispositionForPartnerRoute(route, method), `${method}:${route}`).toMatchObject({
        classification: "retired",
        actorRequirement: "current_authenticated_actor",
        sessionRequirement: "current_session_only",
        legacyCookieDisposition: "rejected",
        mutationDisposition: "retired_zero_mutation",
        owner: "Section 4A Gate 1",
      });
    }
    const publicTokenRoutes = [
      ["GET", "/api/partner/invitations/[key]"],
      ["POST", "/api/partner/invitations/[key]/accept"],
    ] as const;
    for (const [method, route] of publicTokenRoutes) {
      expect(retiredKeys.has(`${method}:${route}`), `${method}:${route}`).toBe(false);
      expect(dispositionForPartnerRoute(route, method), `${method}:${route}`).toMatchObject({
        classification: "public_or_token",
        actorRequirement: "none_or_token",
        sessionRequirement: "no_session_or_token",
        legacyCookieDisposition: "token_only",
        mutationDisposition: "token_or_public",
      });
    }
  });

  it("classifies every account-transfer route under the Section 4B.1 gate", () => {
    const expected = [
      ["POST", "/api/partner/admin/accounts/transfer/preview"],
      ["POST", "/api/partner/admin/accounts/transfer/apply"],
      ["POST", "/api/partner/admin/accounts/transfer/reversal/preview"],
      ["POST", "/api/partner/admin/accounts/transfer/reversal/apply"],
    ] as const;
    for (const [method, route] of expected) {
      expect(inventory).toContainEqual(expect.objectContaining({
        method,
        route,
        classification: "app_admin_account",
        featureGate: "account_transfer",
        actorRequirement: "current_app_admin",
        sessionRequirement: "current_session_only",
        legacyCookieDisposition: "rejected",
        mutationDisposition: "canonical_admin_write",
      }));
    }
  });

  it("classifies every support-session route under the Section 5A support-mode gate", () => {
    const expected = [
      ["POST", "/api/partner/admin/support-sessions/start", "canonical_admin_write"],
      ["GET", "/api/partner/admin/support-sessions/context", "canonical_admin_read"],
      ["POST", "/api/partner/admin/support-sessions/exit", "canonical_admin_write"],
      ["GET", "/api/partner/admin/support-sessions/home", "canonical_admin_read"],
      ["GET", "/api/partner/admin/support-sessions/worship", "canonical_admin_read"],
      ["GET", "/api/partner/admin/support-sessions/rooms", "canonical_admin_read"],
      ["GET", "/api/partner/admin/support-sessions/module-access", "canonical_admin_read"],
      ["GET", "/api/partner/admin/support-sessions/activity", "canonical_admin_read"],
    ] as const;
    for (const [method, route, mutationDisposition] of expected) {
      expect(inventory).toContainEqual(expect.objectContaining({
        method,
        route,
        classification: "support_session",
        featureGate: "support_mode",
        actorRequirement: "current_app_admin",
        sessionRequirement: "current_session_only",
        legacyCookieDisposition: "rejected",
        mutationDisposition,
      }));
      expect(routeFor(route).usesPartnerAdminRoute, `${method}:${route}`).toBe(true);
    }
    // The support-session namespace has exactly these methods and no others.
    const scanned = scannedRoutes
      .filter((entry) => routeMatchesPrefix(entry.route, "/api/partner/admin/support-sessions"))
      .flatMap((entry) => entry.methods.map((method) => `${method}:${entry.route}`))
      .sort();
    expect(scanned).toEqual([...expected].map(([method, route]) => `${method}:${route}`).sort());
  });

  it("keeps the support route inventory and the runtime support allowlist identical", () => {
    // Two independent lists have to agree, so a support path cannot be added to
    // the routing tree, the inventory, or the runtime allowlist on its own.
    const inventoryKeys = inventory
      .filter((entry) => entry.classification === "support_session")
      .map((entry) => `${entry.method} ${entry.route}`)
      .sort();
    const allowlistKeys = SUPPORT_SESSION_ALLOWLIST
      .filter((entry) => entry.path.startsWith("/api/partner/admin/support-sessions"))
      .map((entry) => `${entry.method} ${entry.path}`)
      .sort();
    expect(inventoryKeys).toEqual(allowlistKeys);
    // Actor logout is the one allowlisted path outside the namespace, and it is
    // an ordinary session route rather than an administrator route.
    expect(SUPPORT_SESSION_ALLOWLIST.map((entry) => `${entry.method} ${entry.path}`))
      .toContain("POST /api/partner/auth/logout");
  });

  it("requires an explicit disposition for every app-admin route", () => {
    const globalRoleRoutes = scannedRoutes.filter((entry) => routeMatchesPrefix(entry.route, "/api/partner/global-roles"));
    const reviewedKeys = new Set(REVIEWED_PARTNER_APP_ADMIN_ROUTES.map((entry) => `${entry.method}:${entry.route}`));
    const retiredKeys = new Set(RETIRED_PARTNER_ROUTES.map((entry) => `${entry.method}:${entry.route}`));
    expect(globalRoleRoutes.length).toBeGreaterThan(0);
    for (const route of globalRoleRoutes) {
      for (const method of route.methods) {
        expect(reviewedKeys.has(`${method}:${route.route}`) || retiredKeys.has(`${method}:${route.route}`), `${method}:${route.route}`).toBe(true);
      }
    }
    const appAdminEntries = inventory.filter((entry) => entry.classification === "app_admin_account");
    expect(appAdminEntries.length).toBeGreaterThan(0);
    expect(appAdminEntries.every((entry) => entry.actorRequirement === "current_app_admin")).toBe(true);
    expect(appAdminEntries.every((entry) => entry.sessionRequirement === "current_session_only")).toBe(true);
    expect(appAdminEntries.every((entry) => entry.legacyCookieDisposition === "rejected")).toBe(true);
  });

  it("requires an explicit disposition for every module-grants route so it never falls back to the ordinary boundary", () => {
    const moduleGrantRoutes = scannedRoutes.filter((entry) => routeMatchesPrefix(entry.route, "/api/partner/module-grants"));
    const retiredKeys = new Set(RETIRED_PARTNER_ROUTES.map((entry) => `${entry.method}:${entry.route}`));
    expect(moduleGrantRoutes.length).toBeGreaterThan(0);
    for (const route of moduleGrantRoutes) {
      for (const method of route.methods) {
        expect(retiredKeys.has(`${method}:${route.route}`), `${method}:${route.route}`).toBe(true);
        expect(dispositionForPartnerRoute(route.route, method), `${method}:${route.route}`).toMatchObject({
          classification: "retired",
          mutationDisposition: "retired_zero_mutation",
        });
      }
    }
  });

  it("leaves a synthetic strict-wrapper admin route unclassified until reviewed", () => {
    const syntheticInventory = buildPartnerRouteInventory([
      ...scannedRoutes,
      {
        route: "/api/partner/admin/unreviewed",
        sourceFile: "/synthetic/admin/unreviewed/route.ts",
        source: "export const POST = partnerAdminRoute(async () => json({ ok: true }));",
        methods: ["POST"],
        usesPartnerAdminRoute: true,
        usesPartnerCurrentSessionRoute: false,
        parsesBody: false,
      },
      {
        route: "/api/partner/global-roles/unreviewed",
        sourceFile: "/synthetic/global-roles/unreviewed/route.ts",
        source: "export const POST = partnerAdminRoute(async () => json({ ok: true }));",
        methods: ["POST"],
        usesPartnerAdminRoute: true,
        usesPartnerCurrentSessionRoute: false,
        parsesBody: false,
      },
    ]);
    expect(syntheticInventory).toContainEqual(expect.objectContaining({
      route: "/api/partner/admin/unreviewed",
      method: "POST",
      classification: "unclassified",
      actorRequirement: "unknown",
      sessionRequirement: "unknown",
      mutationDisposition: "unknown",
    }));
    expect(dispositionForPartnerRoute("/api/partner/admin/unreviewed", "POST")).toMatchObject({
      classification: "unclassified",
      actorRequirement: "unknown",
      sessionRequirement: "unknown",
      mutationDisposition: "unknown",
    });
    expect(syntheticInventory).toContainEqual(expect.objectContaining({
      route: "/api/partner/global-roles/unreviewed",
      method: "POST",
      classification: "unclassified",
      actorRequirement: "unknown",
      sessionRequirement: "unknown",
      mutationDisposition: "unknown",
    }));
    expect(dispositionForPartnerRoute("/api/partner/global-roles/unreviewed", "POST")).toMatchObject({
      classification: "unclassified",
      actorRequirement: "unknown",
      sessionRequirement: "unknown",
      mutationDisposition: "unknown",
    });
  });

  it("proves all retired routes are current-session zero-mutation stubs", () => {
    const forbiddenSymbols = [
      "deleteMember",
      "previewMemberDelete",
      "deleteOrganization",
      "previewOrganizationDelete",
      "setMembershipActive",
      "appointGlobalRole",
      "endGlobalRole",
      "listModuleGrants",
      "setModuleGrant",
      "createInvitation",
      "listInvitations",
      "resendInvitation",
      "revokeInvitation",
      "bodyObject",
    ];
    for (const retired of RETIRED_PARTNER_ROUTES) {
      const source = routeFor(retired.route);
      expect(source.methods).toContain(retired.method);
      expect(source.usesPartnerCurrentSessionRoute, retired.route).toBe(true);
      expect(source.parsesBody, retired.route).toBe(false);
      for (const symbol of forbiddenSymbols) {
        expect(source.source, `${retired.route} still references ${symbol}`).not.toContain(symbol);
      }
      const disposition = inventory.find((entry) => entry.route === retired.route && entry.method === retired.method);
      expect(disposition).toMatchObject({
        classification: "retired",
        actorRequirement: "current_authenticated_actor",
        sessionRequirement: "current_session_only",
        legacyCookieDisposition: "rejected",
        mutationDisposition: "retired_zero_mutation",
      });
    }
  });

  it("does not allow a newly added admin route to hide outside the frozen inventory", () => {
    const adminRoutes = scannedRoutes.filter((entry) => routeMatchesPrefix(entry.route, "/api/partner/admin"));
    const inventoryKeys = new Set(inventory.map((entry) => `${entry.method}:${entry.route}`));
    for (const route of adminRoutes) {
      for (const method of route.methods) {
        expect(inventoryKeys.has(`${method}:${route.route}`), `${method}:${route.route}`).toBe(true);
      }
    }
  });
});

describe("retired route runtime boundary", () => {
  const actor = {
    sessionId: "session_member",
    sessionExpiresAt: "2026-09-01T00:00:00.000Z",
    user: { id: "user_member" },
    memberships: [],
    modules: { worship: false, rooms: false },
    isAppAdmin: false,
    ageGroupIds: [],
    managedGroupIds: [],
    managedUnitIds: [],
    capabilities: {},
  };
  let actorFromSessionToken: ReturnType<typeof vi.fn>;
  let renewSessionIfNeeded: ReturnType<typeof vi.fn>;
  let privatePilotActorForRequest: ReturnType<typeof vi.fn>;
  let domainMutation: ReturnType<typeof vi.fn>;
  let listGlobalRoles: ReturnType<typeof vi.fn>;
  let beginIdempotentMutation: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.resetModules();
    actorFromSessionToken = vi.fn(async (token?: string) => token ? actor : null);
    renewSessionIfNeeded = vi.fn(async () => undefined);
    privatePilotActorForRequest = vi.fn(async () => null);
    domainMutation = vi.fn(async () => undefined);
    listGlobalRoles = vi.fn(async () => ({ appointments: [] }));
    beginIdempotentMutation = vi.fn(async () => ({ kind: "reserved", id: "unexpected" }));
    vi.doMock("./service", () => ({
      actorFromSessionToken,
      renewSessionIfNeeded,
      deleteMember: domainMutation,
      previewMemberDelete: domainMutation,
      deleteOrganization: domainMutation,
      previewOrganizationDelete: domainMutation,
      setMembershipActive: domainMutation,
      appointGlobalRole: domainMutation,
      endGlobalRole: domainMutation,
      listGlobalRoles,
      listModuleGrants: domainMutation,
      setModuleGrant: domainMutation,
    }));
    vi.doMock("./private-pilot", () => ({
      privatePilotActorForRequest,
      PRIVATE_PILOT_SESSION_ID: "ses_private_pilot",
    }));
    vi.doMock("./idempotency", () => ({
      beginIdempotentMutation,
      completeIdempotentMutation: vi.fn(async () => undefined),
      failIdempotentMutation: vi.fn(async () => undefined),
    }));
  });

  async function invokeRetiredRoute(route: string, request: NextRequest, method?: string): Promise<Response> {
    const params = {
      then: () => {
        throw new Error("retired route must not await dynamic params");
      },
    } as unknown as Promise<{ id: string }>;
    if (route === "/api/partner/global-roles") {
      const routeModule = await import("../../app/api/partner/global-roles/route");
      return routeModule.POST(request);
    }
    if (route === "/api/partner/global-roles/[id]/end") {
      const routeModule = await import("../../app/api/partner/global-roles/[id]/end/route");
      return (routeModule.POST as unknown as (
        request: NextRequest,
        context: { params: Promise<{ id: string }> },
      ) => Promise<Response>)(request, { params });
    }
    if (route === "/api/partner/members/[id]/delete") {
      const routeModule = await import("../../app/api/partner/members/[id]/delete/route");
      return routeModule.DELETE(request, { params: Promise.resolve({ id: "member" }) });
    }
    if (route === "/api/partner/members/[id]/delete-impact") {
      const routeModule = await import("../../app/api/partner/members/[id]/delete-impact/route");
      return routeModule.POST(request, { params: Promise.resolve({ id: "member" }) });
    }
    if (route === "/api/partner/organization/delete") {
      const routeModule = await import("../../app/api/partner/organization/delete/route");
      return routeModule.DELETE(request);
    }
    if (route === "/api/partner/organization/delete-impact") {
      const routeModule = await import("../../app/api/partner/organization/delete-impact/route");
      return routeModule.POST(request);
    }
    if (route === "/api/partner/memberships/[id]/deactivate") {
      const routeModule = await import("../../app/api/partner/memberships/[id]/deactivate/route");
      return routeModule.POST(request, { params: Promise.resolve({ id: "membership" }) });
    }
    if (route === "/api/partner/module-grants") {
      const routeModule = await import("../../app/api/partner/module-grants/route");
      return method === "GET" ? routeModule.GET(request) : routeModule.PATCH(request);
    }
    if (route === "/api/partner/invitations") {
      const routeModule = await import("../../app/api/partner/invitations/route");
      return method === "GET" ? routeModule.GET(request) : routeModule.POST(request);
    }
    if (route === "/api/partner/invitations/[key]/resend") {
      const routeModule = await import("../../app/api/partner/invitations/[key]/resend/route");
      return (routeModule.POST as unknown as (
        request: NextRequest,
        context: { params: Promise<{ id: string }> },
      ) => Promise<Response>)(request, { params });
    }
    if (route === "/api/partner/invitations/[key]/revoke") {
      const routeModule = await import("../../app/api/partner/invitations/[key]/revoke/route");
      return (routeModule.POST as unknown as (
        request: NextRequest,
        context: { params: Promise<{ id: string }> },
      ) => Promise<Response>)(request, { params });
    }
    const routeModule = await import("../../app/api/partner/memberships/[id]/restore/route");
    return routeModule.POST(request, { params: Promise.resolve({ id: "membership" }) });
  }

  it.each(RETIRED_PARTNER_ROUTES.map((entry, index) => [index, entry.route, entry.method] as const))(
    "returns 410 with no domain mutation for %s %s",
    async (index, route, method) => {
      const http = await import("./http");
      const request = new NextRequest(`https://lvzion.example${route}`, {
        method,
        headers: {
          cookie: `${http.PARTNER_SESSION_COOKIE}=current-session-token`,
          "content-type": "application/json",
          "idempotency-key": "retired-route-key",
        },
        ...(method === "GET" ? {} : { body: "not-json" }),
      });
      const requestJson = vi.spyOn(request, "json");
      const response = await invokeRetiredRoute(route, request, method);
      expect(response.status, `${method} ${route}`).toBe(410);
      await expect(response.json()).resolves.toMatchObject({ error: { code: RETIRED_PARTNER_ROUTES[index].code } });
      expect(response.headers.get("Cache-Control")).toContain("private, no-store");
      expect(response.headers.get("X-Request-Id")).toBeTruthy();
      expect(beginIdempotentMutation).not.toHaveBeenCalled();
      expect(renewSessionIfNeeded).not.toHaveBeenCalled();
      expect(actorFromSessionToken).toHaveBeenCalledWith("current-session-token");
      expect(privatePilotActorForRequest).not.toHaveBeenCalled();
      expect(domainMutation).not.toHaveBeenCalled();
      expect(requestJson).not.toHaveBeenCalled();
      expect(listGlobalRoles).not.toHaveBeenCalled();
    },
  );

  it.each(RETIRED_PARTNER_ROUTES.map((entry, index) => [index, entry.route, entry.method] as const))(
    "returns 401 before any work when current session is missing for %s %s",
    async (index, route, method) => {
      const request = new NextRequest(`https://lvzion.example${route}`, {
        method,
        headers: {
          "content-type": "application/json",
          "idempotency-key": "missing-current-session",
        },
        ...(method === "GET" ? {} : { body: "not-json" }),
      });
      const requestJson = vi.spyOn(request, "json");
      const response = await invokeRetiredRoute(route, request, method);
      expect(response.status, `${method} ${route}`).toBe(401);
      await expect(response.json()).resolves.toMatchObject({ error: { code: "unauthenticated" } });
      expect(response.headers.get("Cache-Control")).toContain("private, no-store");
      expect(response.headers.get("X-Request-Id")).toBeTruthy();
      expect(actorFromSessionToken).not.toHaveBeenCalled();
      expect(privatePilotActorForRequest).not.toHaveBeenCalled();
      expect(beginIdempotentMutation).not.toHaveBeenCalled();
      expect(renewSessionIfNeeded).not.toHaveBeenCalled();
      expect(domainMutation).not.toHaveBeenCalled();
      expect(requestJson).not.toHaveBeenCalled();
      expect(listGlobalRoles).not.toHaveBeenCalled();
    },
  );

  it.each(RETIRED_PARTNER_ROUTES.map((entry, index) => [index, entry.route, entry.method] as const))(
    "returns 401 before any work when only the legacy session is present for %s %s",
    async (index, route, method) => {
      const http = await import("./http");
      const request = new NextRequest(`https://lvzion.example${route}`, {
        method,
        headers: {
          cookie: `${http.PARTNER_LEGACY_SESSION_COOKIE}=legacy-session-token`,
          "content-type": "application/json",
          "idempotency-key": "legacy-only-session",
        },
        ...(method === "GET" ? {} : { body: "not-json" }),
      });
      const requestJson = vi.spyOn(request, "json");
      const response = await invokeRetiredRoute(route, request, method);
      expect(response.status, `${method} ${route}`).toBe(401);
      await expect(response.json()).resolves.toMatchObject({ error: { code: "unauthenticated" } });
      expect(response.headers.get("Cache-Control")).toContain("private, no-store");
      expect(response.headers.get("X-Request-Id")).toBeTruthy();
      expect(actorFromSessionToken).not.toHaveBeenCalled();
      expect(privatePilotActorForRequest).not.toHaveBeenCalled();
      expect(beginIdempotentMutation).not.toHaveBeenCalled();
      expect(renewSessionIfNeeded).not.toHaveBeenCalled();
      expect(domainMutation).not.toHaveBeenCalled();
      expect(requestJson).not.toHaveBeenCalled();
      expect(listGlobalRoles).not.toHaveBeenCalled();
    },
  );

  describe("global role read boundary", () => {
    it("allows a current app admin to read global roles", async () => {
      actorFromSessionToken.mockResolvedValue({ ...actor, isAppAdmin: true });
      const http = await import("./http");
      const request = new NextRequest("https://lvzion.example/api/partner/global-roles", {
        method: "GET",
        headers: { cookie: `${http.PARTNER_SESSION_COOKIE}=current-admin-token` },
      });
      const routeModule = await import("../../app/api/partner/global-roles/route");

      const response = await routeModule.GET(request);

      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toEqual({ appointments: [] });
      expect(actorFromSessionToken).toHaveBeenCalledWith("current-admin-token");
      expect(listGlobalRoles).toHaveBeenCalledOnce();
      expect(privatePilotActorForRequest).not.toHaveBeenCalled();
      expect(response.headers.get("Cache-Control")).toContain("private, no-store");
      expect(response.headers.get("X-Request-Id")).toBeTruthy();
    });

    it.each([
      ["missing current session", undefined, undefined],
      ["legacy-only session", undefined, "legacy-session-token"],
    ] as const)("rejects %s before loading global roles", async (_label, currentToken, legacyToken) => {
      const http = await import("./http");
      const cookie = legacyToken
        ? `${http.PARTNER_LEGACY_SESSION_COOKIE}=${legacyToken}`
        : currentToken
          ? `${http.PARTNER_SESSION_COOKIE}=${currentToken}`
          : undefined;
      const headers = cookie ? { cookie } : undefined;
      const request = new NextRequest("https://lvzion.example/api/partner/global-roles", {
        method: "GET",
        ...(headers ? { headers } : {}),
      });
      const routeModule = await import("../../app/api/partner/global-roles/route");

      const response = await routeModule.GET(request);

      expect(response.status).toBe(401);
      await expect(response.json()).resolves.toMatchObject({ error: { code: "unauthenticated" } });
      expect(actorFromSessionToken).not.toHaveBeenCalled();
      expect(privatePilotActorForRequest).not.toHaveBeenCalled();
      expect(listGlobalRoles).not.toHaveBeenCalled();
      expect(response.headers.get("Cache-Control")).toContain("private, no-store");
      expect(response.headers.get("X-Request-Id")).toBeTruthy();
    });

    it("does not accept private-pilot authority for global role reads", async () => {
      privatePilotActorForRequest.mockResolvedValue({ ...actor, isAppAdmin: true });
      const request = new NextRequest("https://lvzion.example/api/partner/global-roles", {
        method: "GET",
      });
      const routeModule = await import("../../app/api/partner/global-roles/route");

      const response = await routeModule.GET(request);

      expect(response.status).toBe(401);
      await expect(response.json()).resolves.toMatchObject({ error: { code: "unauthenticated" } });
      expect(actorFromSessionToken).not.toHaveBeenCalled();
      expect(privatePilotActorForRequest).not.toHaveBeenCalled();
      expect(listGlobalRoles).not.toHaveBeenCalled();
    });
  });
});
