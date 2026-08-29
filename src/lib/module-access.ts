/**
 * The two properties on ModuleAccess are a compatibility surface. New module
 * decisions use the catalog and the decision records below, while existing
 * pages may continue to read actor.modules.worship and actor.modules.rooms.
 */
export const PARTNER_MODULES = ["worship", "rooms"] as const;
export type PartnerModule = (typeof PARTNER_MODULES)[number];

export const MODULE_CATALOG_KEYS = ["worship", "preaching", "rooms"] as const;

export const MODULE_STATUSES = ["active", "coming_soon", "archived"] as const;
export type ModuleStatus = (typeof MODULE_STATUSES)[number];

export const MODULE_ACCESS_SOURCES = [
  "administrator",
  "direct_grant",
  "worship_department_membership",
  "explicit_denial",
  "module_unavailable",
  "none",
] as const;
export type ModuleAccessSource = (typeof MODULE_ACCESS_SOURCES)[number];

export type ModuleAccessPolicy = "private" | "public";

export const APPROVED_MODULE_ICON_KEYS = [
  "worship",
  "preaching",
  "rooms",
  "generic",
] as const;
export type ApprovedModuleIconKey = (typeof APPROVED_MODULE_ICON_KEYS)[number];

/**
 * This is deliberately a compile-time map. Administrator-provided metadata
 * can describe a module, but it cannot create an executable private API surface.
 */
export const MODULE_ROUTE_REGISTRY = {
  worship: "/worship",
  rooms: "/rooms",
} as const;

export type PartnerCatalogModule = keyof typeof MODULE_ROUTE_REGISTRY;

export interface ModuleCatalogEntry {
  key: string;
  moduleKey?: string;
  name?: string;
  displayName: string;
  description: string;
  route: string | null;
  internalRoute?: string | null;
  iconKey: string | null;
  status: ModuleStatus;
  accessPolicy: ModuleAccessPolicy;
  sortOrder: number;
  createdAt?: string;
  updatedAt?: string;
  archivedAt?: string | null;
  preArchiveStatus?: Exclude<ModuleStatus, "archived"> | null;
}

export interface ModuleAccessDecision {
  key: string;
  moduleKey?: string;
  granted: boolean;
  effectiveAccess?: boolean;
  canActivate: boolean;
  status: ModuleStatus | "unavailable";
  catalogState?: ModuleStatus | "unavailable";
  route: string | null;
  source: ModuleAccessSource;
  sources: readonly ModuleAccessSource[];
  suppressedSources: readonly ModuleAccessSource[];
  denialExplanation?: string | null;
}

export type ModuleAccessDecisions = Readonly<Record<string, ModuleAccessDecision>>;

export interface ModuleAccess {
  worship: boolean;
  rooms: boolean;
}

const ALL_POTENTIAL_SOURCES: readonly ModuleAccessSource[] = [
  "administrator",
  "direct_grant",
  "worship_department_membership",
];

const MODULE_KEY_PATTERN = /^[a-z][a-z0-9_]{1,63}$/;

export function isModuleCatalogKey(value: unknown): value is string {
  return typeof value === "string" && MODULE_KEY_PATTERN.test(value);
}

export const DEFAULT_MODULE_CATALOG: readonly ModuleCatalogEntry[] = [
  {
    key: "worship",
    displayName: "Worship Duty",
    description: "Coordinate worship assignments and service planning.",
    route: "/worship",
    iconKey: "worship",
    status: "active",
    accessPolicy: "private",
    sortOrder: 10,
  },
  {
    key: "preaching",
    displayName: "Preaching Companion",
    description: "Plan and record preaching activity.",
    route: "/partner",
    iconKey: "preaching",
    status: "coming_soon",
    accessPolicy: "private",
    sortOrder: 20,
  },
  {
    key: "rooms",
    displayName: "Study Rooms",
    description: "View and manage the Study Rooms schedule.",
    route: "/rooms",
    iconKey: "rooms",
    status: "active",
    accessPolicy: "private",
    sortOrder: 30,
  },
] as const;

function catalogKey(entry: { key?: string; moduleKey?: string }): string {
  if (typeof entry.key === "string") {
    return typeof entry.moduleKey === "string" && entry.moduleKey !== entry.key
      ? ""
      : entry.key;
  }
  return typeof entry.moduleKey === "string" ? entry.moduleKey : "";
}

/** Return true only for the exact key and exact route registered in source. */
export function moduleRouteMatchesRegistry(key: string, route: string | null | undefined): boolean {
  if (typeof route !== "string") return false;
  return Object.prototype.hasOwnProperty.call(MODULE_ROUTE_REGISTRY, key)
    && MODULE_ROUTE_REGISTRY[key as keyof typeof MODULE_ROUTE_REGISTRY] === route;
}

export function canActivateModuleCatalogEntry(
  entry: Partial<Pick<ModuleCatalogEntry, "key" | "route">> & Pick<ModuleCatalogEntry, "status"> &
    { internalRoute?: string | null } &
    Partial<Pick<ModuleCatalogEntry, "accessPolicy">> & { moduleKey?: string },
): boolean {
  const route = entry.route ?? entry.internalRoute;
  return entry.status === "active"
    && (entry.accessPolicy ?? "private") === "private"
    && moduleRouteMatchesRegistry(catalogKey(entry), route);
}

function decisionForEntry(
  entry: ModuleCatalogEntry,
  input: {
    isAppAdmin: boolean;
    hasWorshipDepartmentMembership: boolean;
    activeGrantedModules: readonly string[];
    activeDeniedModules: readonly string[];
  },
): ModuleAccessDecision {
  const key = entry.key;
  const canActivate = canActivateModuleCatalogEntry(entry);
  const status = entry.status;
  const heldSources: ModuleAccessSource[] = [];
  if (input.isAppAdmin) heldSources.push("administrator");
  if (input.activeGrantedModules.includes(key)) heldSources.push("direct_grant");
  if (key === "worship" && input.hasWorshipDepartmentMembership) {
    heldSources.push("worship_department_membership");
  }
  if (!canActivate) {
    return {
      key,
      moduleKey: key,
      granted: false,
      effectiveAccess: false,
      canActivate: false,
      status,
      catalogState: status,
      route: entry.route,
      source: "module_unavailable",
      sources: ["module_unavailable"],
      suppressedSources: heldSources,
      denialExplanation: "Module is not active or its route is not registered.",
    };
  }

  const denied = input.activeDeniedModules.includes(key);
  if (denied) {
    return {
      key,
      moduleKey: key,
      granted: false,
      effectiveAccess: false,
      canActivate: true,
      status,
      catalogState: status,
      route: entry.route,
      source: "explicit_denial",
      sources: ["explicit_denial"],
      suppressedSources: heldSources,
      denialExplanation: "Explicit module denial suppresses every other access source.",
    };
  }

  return {
    key,
    moduleKey: key,
    granted: heldSources.length > 0,
    effectiveAccess: heldSources.length > 0,
    canActivate: true,
    status,
    catalogState: status,
    route: entry.route,
    source: heldSources[0] ?? "none",
    sources: heldSources.length > 0 ? heldSources : ["none"],
    suppressedSources: [],
    denialExplanation: null,
  };
}

/**
 * Derive every catalog decision from server-provided facts. The optional
 * catalog argument is intentionally distinguishable from an empty catalog:
 * omitting it gives pure callers the seeded contract, while an empty array is
 * an unmigrated or unavailable catalog and therefore fails closed.
 */
export function deriveModuleAccessDecisions(input: {
  isAppAdmin: boolean;
  hasWorshipDepartmentMembership: boolean;
  activeGrantedModules: readonly string[];
  activeDeniedModules?: readonly string[];
  catalog?: readonly ModuleCatalogEntry[];
}): ModuleAccessDecisions {
  const catalog = input.catalog === undefined ? DEFAULT_MODULE_CATALOG : input.catalog;
  const entries = new Map<string, ModuleCatalogEntry>();
  for (const entry of catalog) entries.set(entry.key, entry);
  const knownKeys = new Set<string>([
    ...MODULE_CATALOG_KEYS,
    ...entries.keys(),
  ]);
  const decisions: Record<string, ModuleAccessDecision> = {};
  for (const key of knownKeys) {
    const entry = entries.get(key);
    decisions[key] = entry
      ? decisionForEntry(entry, {
        isAppAdmin: input.isAppAdmin,
        hasWorshipDepartmentMembership: input.hasWorshipDepartmentMembership,
        activeGrantedModules: input.activeGrantedModules,
        activeDeniedModules: input.activeDeniedModules ?? [],
      })
      : {
        key,
        moduleKey: key,
        granted: false,
        effectiveAccess: false,
        canActivate: false,
        status: "unavailable",
        catalogState: "unavailable",
        route: null,
        source: "module_unavailable",
        sources: ["module_unavailable"],
        suppressedSources: key === "worship"
          ? ALL_POTENTIAL_SOURCES
          : ALL_POTENTIAL_SOURCES.filter((source) => source !== "worship_department_membership"),
        denialExplanation: "Module is not in the server catalog.",
      };
  }
  return decisions;
}

export function moduleDecisionFor(
  decisions: ModuleAccessDecisions | undefined,
  key: string,
): ModuleAccessDecision | undefined {
  return decisions && Object.prototype.hasOwnProperty.call(decisions, key)
    ? decisions[key]
    : undefined;
}

export function deriveModuleAccess(input: {
  isAppAdmin: boolean;
  hasWorshipDepartmentMembership: boolean;
  activeGrantedModules: readonly string[];
  activeDeniedModules?: readonly string[];
  catalog?: readonly ModuleCatalogEntry[];
}): ModuleAccess {
  const decisions = deriveModuleAccessDecisions(input);
  return {
    worship: decisions.worship?.granted === true,
    rooms: decisions.rooms?.granted === true,
  };
}
