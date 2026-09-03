// Fixture provenance: the fallback module catalog and demo scheme here are fictional and synthetic; no real member identity.
import {
  DEFAULT_MODULE_CATALOG,
  MODULE_ROUTE_REGISTRY,
  moduleRouteMatchesRegistry,
  type ModuleAccessDecision,
  type ModuleCatalogEntry,
  type ModuleStatus,
} from "./module-access";
import type { PartnerActor } from "./partner/types";

type MemberHomeFixtureEnvironment = Readonly<Record<string, string | undefined>>;

const MEMBER_HOME_PRODUCTION_HOSTNAMES = new Set([
  "lvzion.vercel.app",
  "www.lvzion.vercel.app",
]);

function fixtureEnvironmentHostname(value: string | undefined): string | null {
  const candidate = value?.trim();
  if (!candidate) return null;
  const address = candidate.startsWith("//")
    ? `https:${candidate}`
    : /^[a-z][a-z\d+.-]*:\/\//i.test(candidate)
      ? candidate
      : `https://${candidate}`;
  try {
    return new URL(address).hostname.toLowerCase().replace(/\.$/, "");
  } catch {
    return null;
  }
}

function hasMemberHomeProductionHost(environment: MemberHomeFixtureEnvironment): boolean {
  return Object.entries(environment).some(([key, value]) => {
    if (!/(TARGET|URL|HOST|ORIGIN|SITE)/i.test(key)) return false;
    const hostname = fixtureEnvironmentHostname(value);
    return hostname !== null && MEMBER_HOME_PRODUCTION_HOSTNAMES.has(hostname);
  });
}

function hasMemberHomeVercelProductionMarker(environment: MemberHomeFixtureEnvironment): boolean {
  const explicitProduction = Object.entries(environment).some(([key, value]) =>
    /VERCEL/i.test(key)
    && /(ENV|ENVIRONMENT|TARGET|MODE|PRODUCTION)/i.test(key)
    && value?.trim().toLowerCase() === "production",
  );
  return explicitProduction
    || (
      environment.VERCEL?.trim() === "1"
      && environment.NODE_ENV?.trim().toLowerCase() === "production"
    );
}

/**
 * Test fixtures are available only to an explicitly enabled, non-production
 * environment. The caller supplies the environment so this check is pure.
 */
export function isMemberHomeFixtureAllowed(
  environment: MemberHomeFixtureEnvironment = process.env,
): boolean {
  return environment.LV_ZION_TEST_MODE === "true"
    && !hasMemberHomeProductionHost(environment)
    && !hasMemberHomeVercelProductionMarker(environment);
}

export const MEMBER_HOME_STATES = [
  "ready",
  "account-only",
  "loading",
  "empty",
  "error",
  "success",
  "offline",
] as const;
export type MemberHomeState = (typeof MEMBER_HOME_STATES)[number];

export const MEMBER_HOME_MODULE_STATES = [
  "granted",
  "account-only",
  "informational-request",
  "denied",
  "coming-soon",
  "archived",
  "unavailable",
] as const;
export type MemberHomeModuleState = (typeof MEMBER_HOME_MODULE_STATES)[number];

export interface MemberHomeModule {
  key: string;
  displayName: string;
  description: string;
  status: ModuleStatus;
  accessState: MemberHomeModuleState;
  eyebrow: string;
  action: string;
  route: string | null;
  actionHref: string | null;
  canActivate: boolean;
  granted: boolean;
}

export interface MemberHomeModel {
  state: MemberHomeState;
  signedIn: boolean;
  displayName: string | null;
  isAppAdmin: boolean;
  noAppsYet: boolean;
  catalogAvailable: boolean;
  heroDescription: string;
  modules: MemberHomeModule[];
}

export function memberHomeAccountLabel(displayName: string | null): string {
  return displayName?.trim() || "Account";
}

export type MemberHomeActor = Pick<PartnerActor, "user" | "isAppAdmin" | "moduleDecisions">;

function registeredRoute(key: string): string | null {
  return Object.prototype.hasOwnProperty.call(MODULE_ROUTE_REGISTRY, key)
    ? MODULE_ROUTE_REGISTRY[key as keyof typeof MODULE_ROUTE_REGISTRY]
    : null;
}

function decisionFor(
  actor: MemberHomeActor | null | undefined,
  key: string,
): ModuleAccessDecision | undefined {
  return actor?.moduleDecisions && Object.prototype.hasOwnProperty.call(actor.moduleDecisions, key)
    ? actor.moduleDecisions[key]
    : undefined;
}

function stateForModule(
  entry: ModuleCatalogEntry,
  decision: ModuleAccessDecision | undefined,
  signedIn: boolean,
  catalogAvailable: boolean,
  studyRoomsEnabled: boolean,
): MemberHomeModuleState {
  if (!catalogAvailable) return "unavailable";
  if (entry.key === "rooms" && !studyRoomsEnabled) return "unavailable";
  if (entry.status === "coming_soon") return "coming-soon";
  if (entry.status === "archived") return "archived";

  const route = registeredRoute(entry.key);
  const routeIsSafe = route !== null
    && moduleRouteMatchesRegistry(entry.key, entry.route)
    && entry.accessPolicy === "private";
  if (!signedIn && routeIsSafe && entry.status === "active") return "account-only";
  const canActivate = decision?.canActivate === true
    && decision.status === "active"
    && routeIsSafe;
  if (!canActivate) return "unavailable";
  if (decision?.source === "explicit_denial") return "denied";
  if (signedIn && decision?.granted === true) return "granted";
  return signedIn ? "informational-request" : "account-only";
}

function presentationFor(
  entry: ModuleCatalogEntry,
  accessState: MemberHomeModuleState,
  publicDemo: boolean,
  studyRoomsEnabled: boolean,
): Pick<MemberHomeModule, "description" | "eyebrow" | "action" | "route" | "actionHref"> {
  const isWorship = entry.key === "worship";
  const isRooms = entry.key === "rooms";
  const displayName = entry.key === "preaching" ? "Preaching" : entry.displayName;
  const route = registeredRoute(entry.key);
  const publicRoute = isWorship ? "/demo/worship" : isRooms ? "/demo/rooms" : null;

  if (isRooms && !studyRoomsEnabled) {
    return {
      description: "Study Rooms is not released for member access yet. Check back when the schedule is available.",
      eyebrow: "Not released",
      action: "Not available",
      route: null,
      actionHref: null,
    };
  }
  if (accessState === "coming-soon" || (entry.status === "coming_soon" && accessState !== "unavailable")) {
    return {
      description: `${displayName} will appear here when its release is ready.`,
      eyebrow: "Coming soon",
      action: "Coming soon",
      route: null,
      actionHref: null,
    };
  }
  if (accessState === "archived") {
    return {
      description: `${displayName} has been archived and is not available.`,
      eyebrow: "Archived",
      action: "Not available",
      route: null,
      actionHref: null,
    };
  }
  if (accessState === "unavailable") {
    return {
      description: `${displayName} is not available right now. Try again later or contact an administrator.`,
      eyebrow: "Unavailable",
      action: "Not available",
      route: null,
      actionHref: null,
    };
  }
  if (accessState === "denied") {
    return {
      description: "An administrator has not made this module available to your account. Contact them if this seems wrong.",
      eyebrow: "Access denied",
      action: "Contact administrator",
      route: null,
      actionHref: null,
    };
  }
  if (accessState === "informational-request") {
    return {
      description: "This module is not on your account yet. Ask your coordinator. This information does not create an access request.",
      eyebrow: "Not on your account",
      action: "Ask your coordinator",
      route: null,
      actionHref: null,
    };
  }
  if (accessState === "account-only") {
    return {
      description: "Sign in to check whether this module is on your account.",
      eyebrow: "Account access",
      action: "Sign in to open",
      route,
      actionHref: route ? `/signin?returnTo=${encodeURIComponent(route)}` : null,
    };
  }

  if (publicDemo && publicRoute) {
    return {
      description: isRooms
        ? "The same read-only schedule shown on the display in the lobby."
        : "The same published schedule the church posts for each service.",
      eyebrow: "Live schedule",
      action: "See the schedule",
      route: publicRoute,
      actionHref: publicRoute,
    };
  }
  return {
    description: isRooms
      ? "See the read-only schedule for Tuesday and Saturday."
      : isWorship
        ? "See the published schedule, review your duties, and coordinate your department."
        : entry.description,
    eyebrow: isRooms ? "Read-only schedule" : "Available now",
    action: isRooms ? "View schedule" : `Open ${displayName}`,
    route,
    actionHref: route,
  };
}

function heroDescription(
  signedIn: boolean,
  publicDemo: boolean,
  noAppsYet: boolean,
  modules: readonly MemberHomeModule[],
  state: MemberHomeState,
  catalogAvailable: boolean,
): string {
  if (publicDemo) {
    return "Worship Duty and Study Rooms show published schedules. Preaching will appear here when its release is ready.";
  }
  if (!catalogAvailable) {
    return "The module catalog is unavailable right now. Your access has not been changed.";
  }
  if (state === "error") {
    return "The latest service information could not be refreshed. Your access has not been changed.";
  }
  if (state === "offline") {
    return "You are offline. Your access has not been changed.";
  }
  if (state === "loading") {
    return "Your service information is loading. Your access has not been changed.";
  }
  if (state === "empty") {
    return "Your account is ready to review. A duty will appear when one is assigned.";
  }
  if (state === "success") {
    return "Your latest action is confirmed. Your current access remains available to review.";
  }
  if (state === "account-only" && signedIn) {
    return "Your account is ready. Module access has not been added yet.";
  }
  if (!signedIn) {
    return "Sign in to see which services and ministry tools are on your account. Preaching will appear here when its release is ready.";
  }
  if (noAppsYet) return "Your account is ready, but no apps have been added yet.";
  const worship = modules.some((module) => module.key === "worship" && module.accessState === "granted");
  const rooms = modules.some((module) => module.key === "rooms" && module.accessState === "granted");
  if (worship && rooms) return "Worship Duty is available and Study Rooms has a read-only schedule. Preaching will appear here when its release is ready.";
  if (worship) return "Worship Duty is on your account. Study Rooms remains a read-only schedule until access is added.";
  if (rooms) return "Study Rooms is on your account as a read-only schedule. Worship Duty will appear here when access is added.";
  return "Your account access is ready to review. Ask your coordinator about the next service you need.";
}

/**
 * Project the live catalog and server-owned decisions into the member-safe
 * home shape. Catalog routes are descriptive only. Executable links come from
 * the compile-time route registry above.
 */
export function buildMemberHomeModel(input: {
  actor?: MemberHomeActor | null;
  authenticated?: boolean;
  catalog?: readonly ModuleCatalogEntry[];
  state?: MemberHomeState;
  publicDemo?: boolean;
  studyRoomsEnabled?: boolean;
}): MemberHomeModel {
  const publicDemo = input.publicDemo === true;
  const studyRoomsEnabled = input.studyRoomsEnabled ?? true;
  const signedIn = input.authenticated ?? Boolean(input.actor);
  const catalog = input.catalog === undefined
    ? DEFAULT_MODULE_CATALOG
    : input.catalog;
  const catalogAvailable = input.catalog === undefined || catalog.length > 0;
  const entries = [...(catalog.length > 0 ? catalog : DEFAULT_MODULE_CATALOG)].sort((left, right) =>
    left.sortOrder - right.sortOrder || left.key.localeCompare(right.key));
  const modules = entries.map((entry) => {
    const decision = decisionFor(input.actor, entry.key);
    const displayName = entry.key === "preaching" ? "Preaching" : entry.displayName;
    const publicDemoModule = publicDemo
      && (entry.key === "worship" || (entry.key === "rooms" && studyRoomsEnabled));
    const state = publicDemoModule
      ? "granted"
      : stateForModule(entry, decision, signedIn, catalogAvailable, studyRoomsEnabled);
    const presentation = presentationFor(entry, state, publicDemo, studyRoomsEnabled);
    return {
      key: entry.key,
      displayName,
      status: entry.status,
      accessState: state,
      canActivate: studyRoomsEnabled || entry.key !== "rooms"
        ? decision?.canActivate === true && decision.status === "active"
        : false,
      granted: decision?.granted === true || publicDemoModule,
      ...presentation,
    } satisfies MemberHomeModule;
  });
  const state = input.state ?? "ready";
  const noAppsYet = state === "ready"
    && catalogAvailable
    && signedIn
    && !modules.some((module) => module.granted);
  return {
    state,
    signedIn,
    displayName: input.actor?.user.displayName ?? null,
    isAppAdmin: signedIn && input.actor?.isAppAdmin === true,
    noAppsYet,
    catalogAvailable,
    heroDescription: heroDescription(signedIn, publicDemo, noAppsYet, modules, state, catalogAvailable),
    modules,
  };
}

export function memberHomeFixtureState(value: unknown): MemberHomeState | null {
  if (typeof value !== "string") return null;
  return (MEMBER_HOME_STATES as readonly string[]).includes(value)
    ? value as MemberHomeState
    : value === "account_only"
      ? "account-only"
      : null;
}
