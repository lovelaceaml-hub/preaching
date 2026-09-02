import { PartnerError } from "./types";

/**
 * Support-mode policy.
 *
 * This module is deliberately free of database, request, and Next.js imports so
 * the allowlist can be read, reviewed, and tested as a single flat fact. Every
 * decision here is a pure function of a path, a method, and a bounded record.
 *
 * The rule is a positive allowlist. A path and method pair that is not named
 * below is denied, including any path added later anywhere in the application.
 */

export const SUPPORT_MODE_FLAG = "LV_ZION_SUPPORT_MODE_ENABLED";

export const SUPPORT_SESSION_ROUTE_PREFIX = "/api/partner/admin/support-sessions";

/** The one scope a support session may ever hold. */
export const SUPPORT_SESSION_SCOPE_KEY = "member_read_only_v1";

export const SUPPORT_SESSION_SCOPE_LABELS: readonly string[] = Object.freeze([
  "Member home",
  "Worship member view",
  "Study Rooms member view",
  "Module access explanation",
  "Support activity",
]);

export const SUPPORT_REASON_CATEGORIES = Object.freeze([
  "account_access",
  "module_access",
  "member_journey",
  "other",
] as const);
export type SupportReasonCategory = (typeof SUPPORT_REASON_CATEGORIES)[number];

export const SUPPORT_REASON_MIN_LENGTH = 2;
export const SUPPORT_REASON_MAX_LENGTH = 500;

export const SUPPORT_TERMINATION_REASONS = Object.freeze([
  "explicit_exit",
  "absolute_expiry",
  "actor_logout",
  "actor_authority_lost",
  "actor_account_lost",
  "actor_session_lost",
  "target_suspended",
  "target_deactivated",
  "target_state_lost",
  "target_transfer_freeze",
  "support_mode_disabled",
  "superseded",
] as const);
export type SupportTerminationReason = (typeof SUPPORT_TERMINATION_REASONS)[number];

export const SUPPORT_HTTP_METHODS = Object.freeze([
  "GET",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
] as const);
export type SupportHttpMethod = (typeof SUPPORT_HTTP_METHODS)[number];

export type SupportAllowlistKind =
  | "session_control"
  | "member_read"
  | "actor_session_end";

export interface SupportAllowedRoute {
  readonly path: string;
  readonly method: SupportHttpMethod;
  readonly kind: SupportAllowlistKind;
  /** Whether a live support credential must be presented and revalidated. */
  readonly requiresSupportSession: boolean;
  readonly purpose: string;
}

/**
 * The exact positive allowlist. Start, context, and exit; account-only home;
 * the Worship member view; the Rooms member view; member-visible activity; the
 * dedicated read-only module-access explanation facade; and actor logout.
 *
 * Every member view is served by its own dedicated support facade. The generic
 * Worship, Rooms, module, and Administrator APIs are never reachable in support
 * mode, which is why none of them appear here.
 */
export const SUPPORT_SESSION_ALLOWLIST: readonly SupportAllowedRoute[] = Object.freeze([
  {
    path: `${SUPPORT_SESSION_ROUTE_PREFIX}/start`,
    method: "POST",
    kind: "session_control",
    requiresSupportSession: false,
    purpose: "Open a support session for one ordinary member.",
  },
  {
    path: `${SUPPORT_SESSION_ROUTE_PREFIX}/context`,
    method: "GET",
    kind: "session_control",
    requiresSupportSession: true,
    purpose: "Report the live support session, its scope, and its absolute expiry.",
  },
  {
    path: `${SUPPORT_SESSION_ROUTE_PREFIX}/exit`,
    method: "POST",
    kind: "session_control",
    requiresSupportSession: true,
    purpose: "End the support session immediately.",
  },
  {
    path: `${SUPPORT_SESSION_ROUTE_PREFIX}/home`,
    method: "GET",
    kind: "member_read",
    requiresSupportSession: true,
    purpose: "Account-only member home projection.",
  },
  {
    path: `${SUPPORT_SESSION_ROUTE_PREFIX}/worship`,
    method: "GET",
    kind: "member_read",
    requiresSupportSession: true,
    purpose: "Dedicated read-only Worship member-view support facade.",
  },
  {
    path: `${SUPPORT_SESSION_ROUTE_PREFIX}/rooms`,
    method: "GET",
    kind: "member_read",
    requiresSupportSession: true,
    purpose: "Dedicated read-only Study Rooms member-view support facade.",
  },
  {
    path: `${SUPPORT_SESSION_ROUTE_PREFIX}/module-access`,
    method: "GET",
    kind: "member_read",
    requiresSupportSession: true,
    purpose: "Dedicated read-only module-access explanation support facade.",
  },
  {
    path: `${SUPPORT_SESSION_ROUTE_PREFIX}/activity`,
    method: "GET",
    kind: "member_read",
    requiresSupportSession: true,
    purpose: "Member-visible support activity the member can also see.",
  },
  {
    path: "/api/partner/auth/logout",
    method: "POST",
    kind: "actor_session_end",
    requiresSupportSession: false,
    purpose: "Actor sign-out, which ends any live support session.",
  },
]);

const ALLOWLIST_INDEX: ReadonlyMap<string, SupportAllowedRoute> = new Map(
  SUPPORT_SESSION_ALLOWLIST.map((entry) => [`${entry.method} ${entry.path}`, entry]),
);

export function isSupportModeEnabled(
  environment: Record<string, string | undefined> = process.env,
): boolean {
  return environment[SUPPORT_MODE_FLAG] === "true";
}

/** Normalize a request path so a trailing slash or query cannot widen the allowlist. */
export function normalizeSupportPath(pathname: string): string {
  const withoutQuery = pathname.split("?")[0]?.split("#")[0] ?? "";
  if (withoutQuery.length > 1 && withoutQuery.endsWith("/")) return withoutQuery.slice(0, -1);
  return withoutQuery;
}

export function supportAllowlistEntry(
  pathname: string,
  method: string,
): SupportAllowedRoute | undefined {
  return ALLOWLIST_INDEX.get(`${method} ${normalizeSupportPath(pathname)}`);
}

export function isSupportPathAllowed(pathname: string, method: string): boolean {
  return supportAllowlistEntry(pathname, method) !== undefined;
}

/**
 * The single denial used for every path and method outside the allowlist. The
 * message never names the member or the path so a denial cannot become a probe.
 */
export function supportPathDenied(): PartnerError {
  return new PartnerError(
    "support_path_denied",
    "Support mode does not include this page.",
    403,
  );
}

export function assertSupportPathAllowed(
  pathname: string,
  method: string,
): SupportAllowedRoute {
  const entry = supportAllowlistEntry(pathname, method);
  if (!entry) throw supportPathDenied();
  return entry;
}

export function isSupportReasonCategory(value: unknown): value is SupportReasonCategory {
  return typeof value === "string"
    && (SUPPORT_REASON_CATEGORIES as readonly string[]).includes(value);
}

export function requireSupportReasonCategory(value: unknown): SupportReasonCategory {
  if (!isSupportReasonCategory(value)) {
    throw new PartnerError(
      "invalid_reason_category",
      "Choose one of the listed support reasons.",
      400,
    );
  }
  return value;
}

/**
 * Subject eligibility. An Administrator is never a subject. A coordinator may
 * be a subject only with coordinator and administrator capability stripped from
 * the projection, which stripSupportCapabilities enforces.
 */
export interface SupportSubjectAuthority {
  readonly isAppAdmin: boolean;
  readonly isCoordinator: boolean;
  readonly lifecycleState: string;
  readonly active: boolean;
  readonly deleted: boolean;
  readonly authLocked: boolean;
  readonly transferInProgress: boolean;
}

export type SupportSubjectDecision =
  | { readonly eligible: true; readonly coordinatorStripped: boolean }
  | { readonly eligible: false; readonly code: string; readonly message: string };

export function supportSubjectDecision(
  authority: SupportSubjectAuthority,
): SupportSubjectDecision {
  if (authority.isAppAdmin) {
    return {
      eligible: false,
      code: "support_target_administrator",
      message: "Support mode never targets an Administrator account.",
    };
  }
  if (authority.transferInProgress) {
    return {
      eligible: false,
      code: "support_target_frozen",
      message: "This account is mid transfer and cannot be supported right now.",
    };
  }
  if (authority.deleted || authority.authLocked || !authority.active) {
    return {
      eligible: false,
      code: "support_target_unavailable",
      message: "This account is not available for support mode.",
    };
  }
  if (authority.lifecycleState !== "operational") {
    return {
      eligible: false,
      code: authority.lifecycleState === "suspended"
        ? "support_target_suspended"
        : authority.lifecycleState === "deactivated"
          ? "support_target_deactivated"
          : "support_target_unavailable",
      message: "This account is not available for support mode.",
    };
  }
  return { eligible: true, coordinatorStripped: authority.isCoordinator };
}

/**
 * The termination reason implied by a subject that is no longer supportable.
 * Returns undefined while the subject is still eligible.
 */
export function terminationReasonForSubject(
  authority: SupportSubjectAuthority,
): SupportTerminationReason | undefined {
  if (authority.isAppAdmin) return "target_state_lost";
  if (authority.transferInProgress) return "target_transfer_freeze";
  if (authority.lifecycleState === "suspended") return "target_suspended";
  if (authority.lifecycleState === "deactivated") return "target_deactivated";
  if (authority.deleted || authority.authLocked || !authority.active) return "target_state_lost";
  if (authority.lifecycleState !== "operational") return "target_state_lost";
  return undefined;
}

/**
 * Capability fields a support projection must never carry. Support mode shows a
 * member's own read-only pages, so nothing that grants or explains privileged
 * authority may travel with the projection.
 */
export const SUPPORT_STRIPPED_CAPABILITY_FIELDS: readonly string[] = Object.freeze([
  "canManageAllOrganization",
  "canManageGlobalAppointments",
  "canInviteGlobally",
  "canIssueRecoveryGlobally",
  "canViewPhoneNumbers",
  "canViewFullAudit",
  "canViewGlobalSchedulingAudit",
  "activeGlobalRoles",
  "activeScopedRoles",
  "manageUnitsInGroupIds",
  "inviteIntoGroupIds",
  "inviteIntoUnitIds",
  "issueRecoveryInGroupIds",
  "issueRecoveryInUnitIds",
  "scheduleDrafts",
  "publish",
  "recordAvailabilityForOthers",
  "isAppAdmin",
  "isCoordinator",
  "coordinatorAppointments",
  "worshipCoordinator",
  "roomsCoordinator",
]);

const STRIPPED_FIELD_SET: ReadonlySet<string> = new Set(SUPPORT_STRIPPED_CAPABILITY_FIELDS);

/**
 * Remove every coordinator and administrator capability field from a support
 * projection, at any depth. The projection that reaches an administrator in
 * support mode is the member's own read-only view and nothing more.
 */
export function stripSupportCapabilities<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((entry) => stripSupportCapabilities(entry)) as unknown as T;
  }
  if (value && typeof value === "object") {
    const source = value as Record<string, unknown>;
    const result: Record<string, unknown> = {};
    for (const key of Object.keys(source)) {
      if (STRIPPED_FIELD_SET.has(key)) continue;
      result[key] = stripSupportCapabilities(source[key]);
    }
    return result as unknown as T;
  }
  return value;
}

/**
 * Rate and lifetime policy. Every value here is enforced against the database
 * clock; none of it is trusted from the client.
 */
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

export const SUPPORT_SESSION_POLICY = Object.freeze({
  /** Absolute lifetime. Matches the CHECK constraint in migration 047. */
  absoluteTtlMs: 15 * MINUTE,
  /** There is no idle timeout and no extension on use. */
  idleExtensionMs: 0,
  successWindowMs: 24 * HOUR,
  maxSuccessfulStartsPerWindow: 5,
  cooldownMs: 30 * MINUTE,
  failureWindowMs: 24 * HOUR,
  maxFailedStartsPerWindow: 20,
  maxActiveSessionsPerActor: 1,
  scopeKey: SUPPORT_SESSION_SCOPE_KEY,
});
