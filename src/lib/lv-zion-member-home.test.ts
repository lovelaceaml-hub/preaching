import { describe, expect, it } from "vitest";

import {
  DEFAULT_MODULE_CATALOG,
  deriveModuleAccessDecisions,
  type ModuleCatalogEntry,
} from "./module-access";
import {
  buildMemberHomeModel,
  isMemberHomeFixtureAllowed,
  memberHomeAccountLabel,
  type MemberHomeActor,
} from "./lv-zion-member-home";

function actorFor(
  options: {
    admin?: boolean;
    grants?: string[];
    denials?: string[];
  } = {},
): MemberHomeActor {
  const admin = options.admin === true;
  return {
    user: {
      id: "usr_lv_zion_home_test",
      displayName: "Avery Sample",
      username: "avery-sample",
      memberTitle: null,
      language: "en",
      active: true,
    },
    isAppAdmin: admin,
    moduleDecisions: deriveModuleAccessDecisions({
      isAppAdmin: admin,
      hasWorshipDepartmentMembership: false,
      activeGrantedModules: options.grants ?? [],
      activeDeniedModules: options.denials ?? [],
      catalog: DEFAULT_MODULE_CATALOG,
    }),
  };
}

describe("LV Zion member-home projection", () => {
  it("allows explicit fixture mode without making a database decision", () => {
    expect(isMemberHomeFixtureAllowed({
      LV_ZION_TEST_MODE: "true",
      DATABASE_URL: "postgres://fixture.invalid/member-home",
      LV_ZION_TEST_TARGET_HOST: "http://127.0.0.1:3218",
    })).toBe(true);
  });

  it("requires the exact fixture flag and rejects production hosts", () => {
    expect(isMemberHomeFixtureAllowed({})).toBe(false);
    expect(isMemberHomeFixtureAllowed({ LV_ZION_TEST_MODE: "TRUE" })).toBe(false);
    expect(isMemberHomeFixtureAllowed({
      LV_ZION_TEST_MODE: "true",
      LV_ZION_TEST_TARGET_HOST: "https://lvzion.vercel.app/member-home",
    })).toBe(false);
    expect(isMemberHomeFixtureAllowed({
      LV_ZION_TEST_MODE: "true",
      APP_ORIGIN: "www.lvzion.vercel.app:443",
    })).toBe(false);
  });

  it("rejects Vercel production markers", () => {
    expect(isMemberHomeFixtureAllowed({
      LV_ZION_TEST_MODE: "true",
      VERCEL_ENV: "production",
    })).toBe(false);
    expect(isMemberHomeFixtureAllowed({
      LV_ZION_TEST_MODE: "true",
      VERCEL: "1",
      NODE_ENV: "production",
    })).toBe(false);
  });

  it("keeps live catalog order, read-only Rooms copy, and safe registered routes", () => {
    const model = buildMemberHomeModel({
      actor: actorFor({ grants: ["worship", "rooms"] }),
      catalog: [...DEFAULT_MODULE_CATALOG].reverse(),
    });

    expect(model.modules.map((module) => module.key)).toEqual([
      "worship",
      "preaching",
      "rooms",
    ]);
    expect(model.modules[0]).toMatchObject({
      accessState: "granted",
      actionHref: "/worship",
      route: "/worship",
    });
    expect(model.modules[1]).toMatchObject({
      accessState: "coming-soon",
      action: "Coming soon",
      actionHref: null,
      route: null,
    });
    expect(model.modules[2]).toMatchObject({
      accessState: "granted",
      description: "See the read-only schedule for Tuesday and Saturday.",
      action: "View schedule",
      actionHref: "/rooms",
    });

    const roomsUnavailable = buildMemberHomeModel({
      actor: actorFor({ grants: ["worship", "rooms"] }),
      studyRoomsEnabled: false,
    });
    expect(roomsUnavailable.modules.find((module) => module.key === "rooms")).toMatchObject({
      accessState: "unavailable",
      description: "Study Rooms is not released for member access yet. Check back when the schedule is available.",
      actionHref: null,
      canActivate: false,
    });
  });

  it("distinguishes signed-out, account-only, denial, archived, and unavailable states", () => {
    const signedOut = buildMemberHomeModel({ catalog: DEFAULT_MODULE_CATALOG });
    expect(signedOut.modules.find((module) => module.key === "worship")).toMatchObject({
      accessState: "account-only",
      actionHref: "/signin?returnTo=%2Fworship",
    });

    const accountOnly = buildMemberHomeModel({ actor: actorFor() });
    expect(accountOnly.modules.find((module) => module.key === "rooms")).toMatchObject({
      accessState: "informational-request",
      action: "Ask your coordinator",
      actionHref: null,
    });
    expect(accountOnly.noAppsYet).toBe(true);

    const deniedActor = actorFor({ denials: ["worship"] });
    const denied = buildMemberHomeModel({ actor: deniedActor });
    expect(denied.modules.find((module) => module.key === "worship")).toMatchObject({
      accessState: "denied",
      actionHref: null,
    });

    const archivedCatalog = DEFAULT_MODULE_CATALOG.map((entry) =>
      entry.key === "rooms" ? { ...entry, status: "archived" as const } : entry);
    const archived = buildMemberHomeModel({
      actor: actorFor({ grants: ["rooms"] }),
      catalog: archivedCatalog,
    });
    expect(archived.modules.find((module) => module.key === "rooms")).toMatchObject({
      accessState: "archived",
      actionHref: null,
    });

    const unavailable = buildMemberHomeModel({ actor: actorFor(), catalog: [] });
    expect(unavailable.catalogAvailable).toBe(false);
    expect(unavailable.noAppsYet).toBe(false);
    expect(unavailable.heroDescription).toContain("Your access has not been changed.");
    expect(unavailable.modules).toHaveLength(3);
    expect(unavailable.modules.every((module) => module.accessState === "unavailable")).toBe(true);

    const error = buildMemberHomeModel({ actor: actorFor(), state: "error" });
    expect(error.noAppsYet).toBe(false);
    expect(error.heroDescription).toContain("Your access has not been changed.");
    const offline = buildMemberHomeModel({ actor: actorFor(), state: "offline" });
    expect(offline.noAppsYet).toBe(false);
    expect(offline.heroDescription).toContain("Your access has not been changed.");

    const accountOnlyState = buildMemberHomeModel({ actor: actorFor(), state: "account-only" });
    expect(accountOnlyState.noAppsYet).toBe(false);
    expect(accountOnlyState.heroDescription).toContain("Module access has not been added yet.");
  });

  it("uses each coming-soon catalog display name while preserving Preaching copy", () => {
    const future: ModuleCatalogEntry = {
      ...DEFAULT_MODULE_CATALOG[1],
      key: "future_tools",
      moduleKey: "future_tools",
      name: "Future Tools",
      displayName: "Future Tools",
      route: null,
      status: "coming_soon",
      sortOrder: 25,
    };
    const model = buildMemberHomeModel({
      actor: actorFor(),
      catalog: [...DEFAULT_MODULE_CATALOG, future],
    });
    expect(model.modules.find((module) => module.key === "preaching")?.description)
      .toBe("Preaching will appear here when its release is ready.");
    expect(model.modules.find((module) => module.key === "future_tools")?.description)
      .toBe("Future Tools will appear here when its release is ready.");
  });

  it("fails closed when a catalog route is not the compiled route", () => {
    const catalog: ModuleCatalogEntry[] = DEFAULT_MODULE_CATALOG.map((entry) =>
      entry.key === "worship" ? { ...entry, route: "/not-worship" } : entry);
    const model = buildMemberHomeModel({
      actor: actorFor({ grants: ["worship"] }),
      catalog,
    });
    expect(model.modules.find((module) => module.key === "worship")).toMatchObject({
      accessState: "unavailable",
      actionHref: null,
      route: null,
    });
  });

  it("shows Administrator only from the server actor authority", () => {
    expect(buildMemberHomeModel({ actor: actorFor() }).isAppAdmin).toBe(false);
    expect(buildMemberHomeModel({ actor: actorFor({ admin: true }) }).isAppAdmin).toBe(true);
  });

  it("keeps a degraded signed-in context labelled as Account", () => {
    const model = buildMemberHomeModel({ authenticated: true, state: "error" });
    expect(model.signedIn).toBe(true);
    expect(model.displayName).toBeNull();
    expect(memberHomeAccountLabel(model.displayName)).toBe("Account");
    expect(memberHomeAccountLabel("  ")).toBe("Account");
  });
});
