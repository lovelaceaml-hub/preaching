import { describe, expect, it } from "vitest";
import {
  canActivateModuleCatalogEntry,
  deriveModuleAccess,
  deriveModuleAccessDecisions,
  MODULE_ROUTE_REGISTRY,
  moduleRouteMatchesRegistry,
} from "./module-access";
import { requireModuleAccess } from "./partner/auth-policy";
import type { PartnerActor } from "./partner/types";

describe("deriveModuleAccess", () => {
  it("applies the grant, Worship membership, and administrator rules", () => {
    expect(deriveModuleAccess({
      isAppAdmin: false,
      hasWorshipDepartmentMembership: false,
      activeGrantedModules: [],
    })).toEqual({ worship: false, rooms: false });

    expect(deriveModuleAccess({
      isAppAdmin: false,
      hasWorshipDepartmentMembership: true,
      activeGrantedModules: [],
    })).toEqual({ worship: true, rooms: false });

    expect(deriveModuleAccess({
      isAppAdmin: false,
      hasWorshipDepartmentMembership: false,
      activeGrantedModules: ["worship", "rooms"],
    })).toEqual({ worship: true, rooms: true });

    expect(deriveModuleAccess({
      isAppAdmin: true,
      hasWorshipDepartmentMembership: false,
      activeGrantedModules: [],
    })).toEqual({ worship: true, rooms: true });
  });

  it("lets an explicit denial outrank every other access source", () => {
    const decisions = deriveModuleAccessDecisions({
      isAppAdmin: true,
      hasWorshipDepartmentMembership: true,
      activeGrantedModules: ["worship"],
      activeDeniedModules: ["worship"],
    });
    expect(decisions.worship).toMatchObject({
      granted: false,
      canActivate: true,
      source: "explicit_denial",
      suppressedSources: [
        "administrator",
        "direct_grant",
        "worship_department_membership",
      ],
    });
  });

  it("fails closed for coming soon, archived, and unregistered routes", () => {
    const base = {
      key: "worship",
      displayName: "Worship Duty",
      description: "",
      route: MODULE_ROUTE_REGISTRY.worship,
      iconKey: null,
      accessPolicy: "private" as const,
      sortOrder: 1,
    };
    expect(canActivateModuleCatalogEntry({ ...base, status: "active" })).toBe(true);
    expect(canActivateModuleCatalogEntry({ ...base, status: "coming_soon" })).toBe(false);
    expect(canActivateModuleCatalogEntry({ ...base, status: "archived" })).toBe(false);
    expect(canActivateModuleCatalogEntry({ ...base, status: "active", route: "/worship/other" })).toBe(false);
    expect(canActivateModuleCatalogEntry({ ...base, key: "future_module", status: "active" })).toBe(false);
    expect(canActivateModuleCatalogEntry({
      ...base,
      moduleKey: "rooms",
      status: "active",
    })).toBe(false);
    expect(canActivateModuleCatalogEntry({
      ...base,
      key: "preaching",
      route: "/partner",
      status: "active",
    })).toBe(false);

    const decisions = deriveModuleAccessDecisions({
      isAppAdmin: true,
      hasWorshipDepartmentMembership: true,
      activeGrantedModules: ["worship", "preaching"],
      catalog: [{
        ...base,
        key: "preaching",
        route: "/partner",
        status: "coming_soon",
      }],
    });
    expect(decisions.preaching).toMatchObject({ granted: false, canActivate: false });
    expect(deriveModuleAccess({
      isAppAdmin: true,
      hasWorshipDepartmentMembership: true,
      activeGrantedModules: ["worship"],
      catalog: [],
    })).toEqual({ worship: false, rooms: false });
  });

  it("keeps the exact registry limited to released private modules", () => {
    expect(moduleRouteMatchesRegistry("worship", "/worship")).toBe(true);
    expect(moduleRouteMatchesRegistry("worship", "/worship/extra")).toBe(false);
    expect(moduleRouteMatchesRegistry("rooms", "/rooms")).toBe(true);
    expect(moduleRouteMatchesRegistry("preaching", "/partner")).toBe(false);
    expect(MODULE_ROUTE_REGISTRY).not.toHaveProperty("preaching");
  });

  it("central policy rejects explicit denial and unavailable module status", () => {
    const actor = {
      modules: { worship: true, rooms: true },
      moduleDecisions: {
        worship: {
          key: "worship",
          granted: false,
          canActivate: true,
          status: "active",
          route: "/worship",
          source: "explicit_denial",
          sources: ["explicit_denial"],
          suppressedSources: ["administrator"],
        },
        rooms: {
          key: "rooms",
          granted: false,
          canActivate: false,
          status: "archived",
          route: "/rooms",
          source: "module_unavailable",
          sources: ["module_unavailable"],
          suppressedSources: ["administrator", "direct_grant"],
        },
      },
    } as unknown as PartnerActor;

    expect(() => requireModuleAccess(actor, "worship")).toThrowError(
      "Module access is not available.",
    );
    expect(() => requireModuleAccess(actor, "rooms")).toThrowError(
      "Module access is not available.",
    );
    expect(() => requireModuleAccess({
      ...actor,
      modules: { worship: true, rooms: true },
      moduleDecisions: undefined,
    }, "worship")).toThrowError("Module access is not available.");
  });
});
