import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const PARTNER_API_ROOT = fileURLToPath(
  new URL("../../app/api/partner", import.meta.url),
);

export const PARTNER_ROUTE_METHODS = [
  "GET",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
] as const;

export type PartnerRouteMethod = (typeof PARTNER_ROUTE_METHODS)[number];

export type PartnerRouteClassification =
  | "app_admin_account"
  | "organization"
  | "invitation"
  | "module_access"
  | "session"
  | "audit"
  | "admin_modules"
  | "support_session"
  | "retired"
  | "later_section"
  | "public_or_token"
  | "unclassified";

export type PartnerActorRequirement =
  | "current_app_admin"
  | "current_authenticated_actor"
  | "ordinary_authenticated_actor"
  | "none_or_token"
  | "unknown";

export type PartnerSessionRequirement =
  | "current_session_only"
  | "current_or_legacy_session"
  | "no_session_or_token"
  | "unknown";

export type PartnerLegacyCookieDisposition =
  | "rejected"
  | "ordinary_compatibility"
  | "token_only"
  | "not_applicable"
  | "unknown";

export type PartnerMutationDisposition =
  | "canonical_admin_read"
  | "canonical_admin_write"
  | "retired_zero_mutation"
  | "ordinary_partner_read"
  | "ordinary_partner_write"
  | "token_or_public"
  | "later_section_read"
  | "later_section_write"
  | "unknown";

export interface FrozenPartnerRouteGroup {
  name: Exclude<PartnerRouteClassification, "later_section" | "public_or_token" | "unclassified">;
  pathPrefix: string;
  owner: string;
}

export interface RetiredPartnerRoute {
  route: string;
  method: PartnerRouteMethod;
  code:
    | "permanent_deletion_retired"
    | "membership_lifecycle_retired"
    | "global_role_write_retired"
    | "module_grant_route_retired"
    | "invitation_route_retired";
  owner: string;
}

export interface ScannedPartnerRoute {
  route: string;
  sourceFile: string;
  source: string;
  methods: PartnerRouteMethod[];
  usesPartnerAdminRoute: boolean;
  usesPartnerCurrentSessionRoute: boolean;
  parsesBody: boolean;
}

export interface PartnerRouteDisposition {
  route: string;
  method: PartnerRouteMethod;
  classification: PartnerRouteClassification;
  actorRequirement: PartnerActorRequirement;
  sessionRequirement: PartnerSessionRequirement;
  legacyCookieDisposition: PartnerLegacyCookieDisposition;
  mutationDisposition: PartnerMutationDisposition;
  featureGate: string | null;
  focusedTest: string;
  owner: string;
}

export const FROZEN_PARTNER_ROUTE_GROUPS: readonly FrozenPartnerRouteGroup[] = [
  {
    name: "app_admin_account",
    pathPrefix: "/api/partner/global-roles",
    owner: "Section 4A Gate 1",
  },
  {
    name: "organization",
    pathPrefix: "/api/partner/leaders",
    owner: "Section 4A Gate 1",
  },
  {
    name: "organization",
    pathPrefix: "/api/partner/organization",
    owner: "Section 4A Gate 1",
  },
  {
    name: "organization",
    pathPrefix: "/api/partner/members",
    owner: "Section 4A Gate 1",
  },
  {
    name: "organization",
    pathPrefix: "/api/partner/memberships",
    owner: "Section 4A Gate 1",
  },
  {
    name: "invitation",
    pathPrefix: "/api/partner/invitations",
    owner: "Section 4A Gate 1",
  },
  {
    name: "invitation",
    pathPrefix: "/api/partner/group-join-links",
    owner: "Section 4A Gate 1",
  },
  {
    name: "invitation",
    pathPrefix: "/api/partner/join-applications",
    owner: "Section 4A Gate 1",
  },
  {
    name: "session",
    pathPrefix: "/api/partner/auth",
    owner: "Section 4A Gate 1",
  },
  {
    name: "session",
    pathPrefix: "/api/partner/me",
    owner: "Section 4A Gate 1",
  },
  {
    name: "session",
    pathPrefix: "/api/partner/phone",
    owner: "Section 4A Gate 1",
  },
  {
    name: "session",
    pathPrefix: "/api/partner/recovery",
    owner: "Section 4A Gate 1",
  },
  {
    name: "audit",
    pathPrefix: "/api/partner/audit",
    owner: "Section 4A Gate 1",
  },
  {
    name: "admin_modules",
    pathPrefix: "/api/partner/admin",
    owner: "Section 4A Gate 1",
  },
] as const;

export const RETIRED_PARTNER_ROUTES: readonly RetiredPartnerRoute[] = [
  {
    route: "/api/partner/global-roles",
    method: "POST",
    code: "global_role_write_retired",
    owner: "Section 4A Gate 1",
  },
  {
    route: "/api/partner/global-roles/[id]/end",
    method: "POST",
    code: "global_role_write_retired",
    owner: "Section 4A Gate 1",
  },
  {
    route: "/api/partner/members/[id]/delete",
    method: "DELETE",
    code: "permanent_deletion_retired",
    owner: "Section 4A Gate 1",
  },
  {
    route: "/api/partner/members/[id]/delete-impact",
    method: "POST",
    code: "permanent_deletion_retired",
    owner: "Section 4A Gate 1",
  },
  {
    route: "/api/partner/organization/delete",
    method: "DELETE",
    code: "permanent_deletion_retired",
    owner: "Section 4A Gate 1",
  },
  {
    route: "/api/partner/organization/delete-impact",
    method: "POST",
    code: "permanent_deletion_retired",
    owner: "Section 4A Gate 1",
  },
  {
    route: "/api/partner/memberships/[id]/deactivate",
    method: "POST",
    code: "membership_lifecycle_retired",
    owner: "Section 4A Gate 1",
  },
  {
    route: "/api/partner/memberships/[id]/restore",
    method: "POST",
    code: "membership_lifecycle_retired",
    owner: "Section 4A Gate 1",
  },
  {
    route: "/api/partner/module-grants",
    method: "GET",
    code: "module_grant_route_retired",
    owner: "Section 4A Gate 1",
  },
  {
    route: "/api/partner/module-grants",
    method: "PATCH",
    code: "module_grant_route_retired",
    owner: "Section 4A Gate 1",
  },
  {
    route: "/api/partner/invitations",
    method: "GET",
    code: "invitation_route_retired",
    owner: "Section 4A Gate 1",
  },
  {
    route: "/api/partner/invitations",
    method: "POST",
    code: "invitation_route_retired",
    owner: "Section 4A Gate 1",
  },
  {
    route: "/api/partner/invitations/[key]/resend",
    method: "POST",
    code: "invitation_route_retired",
    owner: "Section 4A Gate 1",
  },
  {
    route: "/api/partner/invitations/[key]/revoke",
    method: "POST",
    code: "invitation_route_retired",
    owner: "Section 4A Gate 1",
  },
] as const;

export const REVIEWED_PARTNER_ADMIN_ROUTES: readonly {
  route: string;
  method: PartnerRouteMethod;
  classification: "app_admin_account" | "audit" | "admin_modules" | "invitation" | "support_session";
  featureGate: "module_catalog" | "account_transfer" | "support_mode" | null;
  mutationDisposition?: "canonical_admin_read" | "canonical_admin_write";
}[] = [
  {
    route: "/api/partner/admin/accounts",
    method: "GET",
    classification: "app_admin_account",
    featureGate: null,
  },
  {
    route: "/api/partner/admin/accounts/search",
    method: "POST",
    classification: "app_admin_account",
    featureGate: null,
    mutationDisposition: "canonical_admin_read",
  },
  {
    route: "/api/partner/admin/accounts/[accountId]",
    method: "GET",
    classification: "app_admin_account",
    featureGate: null,
  },
  {
    route: "/api/partner/admin/accounts/[accountId]",
    method: "PATCH",
    classification: "app_admin_account",
    featureGate: null,
  },
  {
    route: "/api/partner/admin/accounts/[accountId]/lifecycle",
    method: "POST",
    classification: "app_admin_account",
    featureGate: null,
  },
  {
    route: "/api/partner/admin/accounts/[accountId]/lifecycle",
    method: "PATCH",
    classification: "app_admin_account",
    featureGate: null,
  },
  {
    route: "/api/partner/admin/accounts/[accountId]/modules/[moduleKey]",
    method: "POST",
    classification: "admin_modules",
    featureGate: "module_catalog",
  },
  {
    route: "/api/partner/admin/accounts/[accountId]/modules/[moduleKey]",
    method: "PATCH",
    classification: "admin_modules",
    featureGate: "module_catalog",
  },
  {
    route: "/api/partner/admin/accounts/[accountId]/recovery",
    method: "POST",
    classification: "app_admin_account",
    featureGate: null,
  },
  {
    route: "/api/partner/admin/audit",
    method: "GET",
    classification: "audit",
    featureGate: null,
  },
  {
    route: "/api/partner/admin/invitations",
    method: "GET",
    classification: "invitation",
    featureGate: null,
  },
  {
    route: "/api/partner/admin/invitations",
    method: "POST",
    classification: "invitation",
    featureGate: null,
  },
  {
    route: "/api/partner/admin/invitations/[invitationId]",
    method: "GET",
    classification: "invitation",
    featureGate: null,
  },
  {
    route: "/api/partner/admin/invitations/[invitationId]/replace",
    method: "POST",
    classification: "invitation",
    featureGate: null,
  },
  {
    route: "/api/partner/admin/invitations/[invitationId]/cancel",
    method: "POST",
    classification: "invitation",
    featureGate: null,
  },
  {
    route: "/api/partner/admin/accounts/transfer/preview",
    method: "POST",
    classification: "app_admin_account",
    featureGate: "account_transfer",
    mutationDisposition: "canonical_admin_write",
  },
  {
    route: "/api/partner/admin/accounts/transfer/apply",
    method: "POST",
    classification: "app_admin_account",
    featureGate: "account_transfer",
    mutationDisposition: "canonical_admin_write",
  },
  {
    route: "/api/partner/admin/accounts/transfer/reversal/preview",
    method: "POST",
    classification: "app_admin_account",
    featureGate: "account_transfer",
    mutationDisposition: "canonical_admin_write",
  },
  {
    route: "/api/partner/admin/accounts/transfer/reversal/apply",
    method: "POST",
    classification: "app_admin_account",
    featureGate: "account_transfer",
    mutationDisposition: "canonical_admin_write",
  },
  {
    route: "/api/partner/admin/modules",
    method: "GET",
    classification: "admin_modules",
    featureGate: "module_catalog",
  },
  {
    route: "/api/partner/admin/modules",
    method: "POST",
    classification: "admin_modules",
    featureGate: "module_catalog",
  },
  {
    route: "/api/partner/admin/modules",
    method: "PATCH",
    classification: "admin_modules",
    featureGate: "module_catalog",
  },
  {
    route: "/api/partner/admin/modules/[moduleKey]",
    method: "GET",
    classification: "admin_modules",
    featureGate: "module_catalog",
  },
  {
    route: "/api/partner/admin/modules/[moduleKey]",
    method: "PATCH",
    classification: "admin_modules",
    featureGate: "module_catalog",
  },
  {
    route: "/api/partner/admin/modules/[moduleKey]",
    method: "DELETE",
    classification: "admin_modules",
    featureGate: "module_catalog",
  },
  // Section 5A support-session security foundation. Every one of these paths is
  // also named in the exact positive allowlist in support-session-policy.ts;
  // that module, not this inventory, is what the runtime enforces. Both are
  // listed so a new support path cannot appear in only one of them.
  {
    route: "/api/partner/admin/support-sessions/start",
    method: "POST",
    classification: "support_session",
    featureGate: "support_mode",
    mutationDisposition: "canonical_admin_write",
  },
  {
    route: "/api/partner/admin/support-sessions/context",
    method: "GET",
    classification: "support_session",
    featureGate: "support_mode",
    mutationDisposition: "canonical_admin_read",
  },
  {
    route: "/api/partner/admin/support-sessions/exit",
    method: "POST",
    classification: "support_session",
    featureGate: "support_mode",
    mutationDisposition: "canonical_admin_write",
  },
  {
    route: "/api/partner/admin/support-sessions/home",
    method: "GET",
    classification: "support_session",
    featureGate: "support_mode",
    mutationDisposition: "canonical_admin_read",
  },
  {
    route: "/api/partner/admin/support-sessions/worship",
    method: "GET",
    classification: "support_session",
    featureGate: "support_mode",
    mutationDisposition: "canonical_admin_read",
  },
  {
    route: "/api/partner/admin/support-sessions/rooms",
    method: "GET",
    classification: "support_session",
    featureGate: "support_mode",
    mutationDisposition: "canonical_admin_read",
  },
  {
    route: "/api/partner/admin/support-sessions/module-access",
    method: "GET",
    classification: "support_session",
    featureGate: "support_mode",
    mutationDisposition: "canonical_admin_read",
  },
  {
    route: "/api/partner/admin/support-sessions/activity",
    method: "GET",
    classification: "support_session",
    featureGate: "support_mode",
    mutationDisposition: "canonical_admin_read",
  },
  {
    route: "/api/partner/admin/system-status",
    method: "GET",
    classification: "admin_modules",
    featureGate: null,
    mutationDisposition: "canonical_admin_read",
  },
  {
    route: "/api/partner/admin/apps",
    method: "GET",
    classification: "admin_modules",
    featureGate: null,
    mutationDisposition: "canonical_admin_read",
  },
] as const;

export const REVIEWED_PARTNER_APP_ADMIN_ROUTES: readonly {
  route: string;
  method: PartnerRouteMethod;
}[] = [
  { route: "/api/partner/global-roles", method: "GET" },
] as const;

const RETIRED_ROUTE_KEYS = new Map(
  RETIRED_PARTNER_ROUTES.map((entry) => [`${entry.method}:${entry.route}`, entry]),
);
const REVIEWED_APP_ADMIN_ROUTE_KEYS = new Set(
  REVIEWED_PARTNER_APP_ADMIN_ROUTES.map((entry) => `${entry.method}:${entry.route}`),
);

// The three retired invitation write/list paths share the "/api/partner/invitations"
// prefix with two still-live public token routes (preview and accept). A plain
// prefix guard would wrongly blank those out, so this guard names the retired
// paths exactly.
const RETIRED_INVITATION_ROUTE_PATHS = new Set([
  "/api/partner/invitations",
  "/api/partner/invitations/[key]/resend",
  "/api/partner/invitations/[key]/revoke",
]);

const PUBLIC_OR_TOKEN_ROUTES = new Set([
  "/api/partner/access-requests",
  "/api/partner/access-requests/confirm",
  "/api/partner/calendar-feed/[token]",
  "/api/partner/group-join-links/[token]",
  "/api/partner/invitations/[key]/accept",
  "/api/partner/invitations/[key]",
  "/api/partner/join-applications/status/[receipt]",
  "/api/partner/recovery/[token]/accept",
]);

const LATER_SECTION_ROUTE_GROUPS = [
  { pathPrefix: "/api/partner/assignments", owner: "Section 6A Platform operations" },
  { pathPrefix: "/api/partner/availability", owner: "Section 6A Platform operations" },
  { pathPrefix: "/api/partner/calendar", owner: "Section 6A Platform operations" },
  { pathPrefix: "/api/partner/calendar-export", owner: "Section 6A Platform operations" },
  { pathPrefix: "/api/partner/calendar-feed", owner: "Section 6A Platform operations" },
  { pathPrefix: "/api/partner/contacts", owner: "Section 5A Support and ministry security" },
  { pathPrefix: "/api/partner/locations", owner: "Section 6A Platform operations" },
  { pathPrefix: "/api/partner/ministry", owner: "Section 5A Support and ministry security" },
  { pathPrefix: "/api/partner/notifications", owner: "Section 4A Outbox and session follow-up" },
  { pathPrefix: "/api/partner/planning-weeks", owner: "Section 6A Platform operations" },
  { pathPrefix: "/api/partner/preaching-profile", owner: "Section 6A Platform operations" },
  { pathPrefix: "/api/partner/reminders", owner: "Section 6A Platform operations" },
  { pathPrefix: "/api/partner/self-assignments", owner: "Section 6A Platform operations" },
  { pathPrefix: "/api/partner/suggestions", owner: "Section 6A Platform operations" },
  { pathPrefix: "/api/partner/support", owner: "Section 5A Support-session security" },
  { pathPrefix: "/api/partner/twilio", owner: "Section 7 Vercel Firebase ingestion" },
] as const;

const PUBLIC_SESSION_ROUTES = [
  "/api/partner/auth/bootstrap",
  "/api/partner/auth/email/consume",
  "/api/partner/auth/email/inspect",
  "/api/partner/auth/email/link",
  "/api/partner/auth/enroll",
  "/api/partner/auth/signin",
  "/api/partner/auth/signup",
];

const CURRENT_SESSION_ONLY_ROUTES = new Set([
  "/api/partner/recovery",
]);

function walkRouteFiles(directory: string): string[] {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const entryPath = path.join(directory, entry.name);
    if (entry.isDirectory()) return walkRouteFiles(entryPath);
    return entry.name === "route.ts" ? [entryPath] : [];
  });
}

function routePathForFile(root: string, filePath: string): string {
  const relativeDirectory = path.relative(root, path.dirname(filePath));
  const segments = relativeDirectory === "."
    ? []
    : relativeDirectory.split(path.sep).filter(Boolean);
  return `/api/partner${segments.length > 0 ? `/${segments.join("/")}` : ""}`;
}

export function scanPartnerApiTree(root = PARTNER_API_ROOT): ScannedPartnerRoute[] {
  return walkRouteFiles(root).sort().map((sourceFile) => {
    const source = fs.readFileSync(sourceFile, "utf8");
    const methodPattern = /export\s+(?:const|async\s+function)\s+(GET|POST|PUT|PATCH|DELETE)\b/g;
    const methods = [...source.matchAll(methodPattern)]
      .map((match) => match[1] as PartnerRouteMethod)
      .filter((method, index, all) => all.indexOf(method) === index);
    return {
      route: routePathForFile(root, sourceFile),
      sourceFile,
      source,
      methods,
      usesPartnerAdminRoute: /\bpartnerAdminRoute\s*\(/.test(source),
      usesPartnerCurrentSessionRoute: /\bpartnerCurrentSessionRoute\s*\(/.test(source),
      parsesBody: /\bbodyObject\s*\(/.test(source),
    };
  });
}

function isPublicSessionRoute(route: string): boolean {
  return PUBLIC_SESSION_ROUTES.some((prefix) => route === prefix);
}

function routeMatchesPrefix(route: string, pathPrefix: string): boolean {
  return route === pathPrefix || route.startsWith(`${pathPrefix}/`);
}

function dispositionForKnownRoute(
  route: string,
  method: PartnerRouteMethod,
): PartnerRouteDisposition | null {
  const key = `${method}:${route}`;
  const reviewedEntry = REVIEWED_PARTNER_ADMIN_ROUTES.find(
    (entry) => entry.route === route && entry.method === method,
  );
  const retired = RETIRED_ROUTE_KEYS.get(key);
  if (retired) {
    return {
      route,
      method,
      classification: "retired",
      actorRequirement: "current_authenticated_actor",
      sessionRequirement: "current_session_only",
      legacyCookieDisposition: "rejected",
      mutationDisposition: "retired_zero_mutation",
      featureGate: null,
      focusedTest: "src/lib/partner/admin-route-inventory.test.ts",
      owner: retired.owner,
    };
  }

  if (REVIEWED_APP_ADMIN_ROUTE_KEYS.has(key)) {
    return {
      route,
      method,
      classification: "app_admin_account",
      actorRequirement: "current_app_admin",
      sessionRequirement: "current_session_only",
      legacyCookieDisposition: "rejected",
      mutationDisposition: "canonical_admin_read",
      featureGate: null,
      focusedTest: "src/lib/partner/admin-route-inventory.test.ts",
      owner: "Section 4A Gate 1",
    };
  }

  if (routeMatchesPrefix(route, "/api/partner/global-roles")) return null;
  // Future-proofing only: GET and PATCH are already caught by RETIRED_ROUTE_KEYS
  // above. This line makes any method added to the retired route later fall to
  // "unclassified" instead of the live module_access boundary.
  if (routeMatchesPrefix(route, "/api/partner/module-grants")) return null;
  // Future-proofing only: GET and POST on these three exact paths are already
  // caught by RETIRED_ROUTE_KEYS above. This guard makes any later-added method
  // on those same paths fall to "unclassified" instead of the ordinary
  // invitation boundary, without touching the still-live public token routes
  // that share the "/api/partner/invitations" prefix.
  if (RETIRED_INVITATION_ROUTE_PATHS.has(route)) return null;

  const isAdminRoute = routeMatchesPrefix(route, "/api/partner/admin");
  if (isAdminRoute) {
    if (!reviewedEntry) return null;
    return {
      route,
      method,
      classification: reviewedEntry.classification,
      actorRequirement: "current_app_admin",
      sessionRequirement: "current_session_only",
      legacyCookieDisposition: "rejected",
      mutationDisposition: reviewedEntry?.mutationDisposition
        ?? (method === "GET" ? "canonical_admin_read" : "canonical_admin_write"),
      featureGate: reviewedEntry.featureGate,
      focusedTest: "src/lib/partner/admin-route-inventory.test.ts",
      owner: "Section 4A Gate 1",
    };
  }

  if (PUBLIC_OR_TOKEN_ROUTES.has(route)) {
    return {
      route,
      method,
      classification: "public_or_token",
      actorRequirement: "none_or_token",
      sessionRequirement: "no_session_or_token",
      legacyCookieDisposition: "token_only",
      mutationDisposition: "token_or_public",
      featureGate: null,
      focusedTest: "src/lib/partner/security.test.ts",
      owner: route.startsWith("/api/partner/recovery")
        ? "Section 4A Recovery boundary"
        : "Section 3 registration and access",
    };
  }

  const frozenGroup = FROZEN_PARTNER_ROUTE_GROUPS.find((group) => routeMatchesPrefix(route, group.pathPrefix));
  if (frozenGroup) {
    const isPublicSession = frozenGroup.name === "session" && isPublicSessionRoute(route);
    const isCurrentSessionOnly = CURRENT_SESSION_ONLY_ROUTES.has(route);
    return {
      route,
      method,
      classification: frozenGroup.name,
      actorRequirement: isPublicSession ? "none_or_token" : "ordinary_authenticated_actor",
      sessionRequirement: isPublicSession
        ? "no_session_or_token"
        : isCurrentSessionOnly
          ? "current_session_only"
          : "current_or_legacy_session",
      legacyCookieDisposition: isPublicSession
        ? "token_only"
        : isCurrentSessionOnly
          ? "rejected"
          : "ordinary_compatibility",
      mutationDisposition: method === "GET" ? "ordinary_partner_read" : "ordinary_partner_write",
      featureGate: frozenGroup.name === "module_access" ? "module_catalog" : null,
      focusedTest: "src/lib/partner/admin-route-inventory.test.ts",
      owner: frozenGroup.owner,
    };
  }

  const laterGroup = LATER_SECTION_ROUTE_GROUPS.find((group) => routeMatchesPrefix(route, group.pathPrefix));
  if (laterGroup) {
    return {
      route,
      method,
      classification: "later_section",
      actorRequirement: "ordinary_authenticated_actor",
      sessionRequirement: "current_or_legacy_session",
      legacyCookieDisposition: "ordinary_compatibility",
      mutationDisposition: method === "GET" ? "later_section_read" : "later_section_write",
      featureGate: null,
      focusedTest: `${laterGroup.owner}.test.ts`,
      owner: laterGroup.owner,
    };
  }

  return null;
}

function unknownDisposition(route: string, method: PartnerRouteMethod): PartnerRouteDisposition {
  return {
    route,
    method,
    classification: "unclassified",
    actorRequirement: "unknown",
    sessionRequirement: "unknown",
    legacyCookieDisposition: "unknown",
    mutationDisposition: "unknown",
    featureGate: null,
    focusedTest: "src/lib/partner/admin-route-inventory.test.ts",
    owner: "Unassigned",
  };
}

export function buildPartnerRouteInventory(
  scanned = scanPartnerApiTree(),
): PartnerRouteDisposition[] {
  return scanned.flatMap((route) => route.methods.map((method) =>
    dispositionForKnownRoute(route.route, method) ?? unknownDisposition(route.route, method),
  ));
}

export function dispositionForPartnerRoute(
  route: string,
  method: PartnerRouteMethod,
): PartnerRouteDisposition {
  return dispositionForKnownRoute(route, method) ?? unknownDisposition(route, method);
}
