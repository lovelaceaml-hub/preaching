/**
 * Partner pages a signed-OUT visitor is supposed to reach: every page somebody
 * arrives on from a link in their hand. (The sign-in screen itself moved to the
 * neutral top-level /signin; /partner/access remains only as a redirect to it.)
 *
 * This is the single list. AppShell reads it to decide whether to bounce a
 * visitor to sign-in, and safePartnerReturnTo reads it to refuse them as
 * return destinations. Keeping two copies is how an emailed link ends up
 * redirecting the very person it was mailed to.
 */
export const PARTNER_PUBLIC_PATHS = [
  "/partner/access",
  "/partner/request-access",
  "/partner/request-access/",
  "/partner/join/",
  "/partner/join-group/",
  "/partner/join-request/",
  "/partner/recover/",
  "/partner/email",
] as const;

export const ADMINISTRATOR_TABS = [
  "overview",
  "accounts",
  "apps",
  "system-status",
  "study-rooms",
  "support-mode",
  "activity",
  "invitations",
  "access",
  "audit",
  "organization",
  "worship",
  "support",
  "transfer",
] as const;


type RouteSearchParams = URLSearchParams | Readonly<Record<string, string | string[] | undefined>>;
/** Shared with the Audit view so URL and API validation never drift apart. */
export const OPAQUE_ACCOUNT_ID = /^[a-z]+_[a-f0-9]{32}$/;
/** Matches the server transfer ID pattern. */
export const OPAQUE_TRANSFER_ID = /^tr_[a-f0-9]{32}$/;
/** Matches the server's `listAdminAudit` action-filter pattern exactly. */
export const AUDIT_ACTION_FILTER = /^[a-z0-9_.:-]{1,120}$/;
/** Matches the server's `parseAdminInvitationStatusFilter` options exactly. */
export const INVITATION_STATUS_FILTER = /^(?:pending|setting_up|accepted|revoked|expired)$/;

function firstSearchParam(searchParams: RouteSearchParams, key: string): string | null {
  if (searchParams instanceof URLSearchParams) return searchParams.get(key);
  const value = searchParams[key];
  return Array.isArray(value) ? value[0] ?? null : value ?? null;
}

/**
 * Legacy Administrator links may carry only the URL-addressable tab state.
 * Unknown tabs and every other query key are intentionally dropped so a link
 * cannot smuggle arbitrary state into the protected workspace.
 */
export function canonicalManagementPath(searchParams: RouteSearchParams = new URLSearchParams()): string {
  const requestedTab = firstSearchParam(searchParams, "tab");
  const normalizedTab = requestedTab === "people"
    ? "accounts"
    : requestedTab === "structure"
      ? "organization"
      : requestedTab;
  if (!normalizedTab || !ADMINISTRATOR_TABS.includes(normalizedTab as (typeof ADMINISTRATOR_TABS)[number])) return "/manage";
  const account = firstSearchParam(searchParams, "account");
  const accountState = (normalizedTab === "accounts" || normalizedTab === "access" || normalizedTab === "audit" || normalizedTab === "support-mode" || normalizedTab === "activity") && account && OPAQUE_ACCOUNT_ID.test(account)
    ? `&account=${encodeURIComponent(account)}`
    : "";
  const action = firstSearchParam(searchParams, "action");
  const actionState = normalizedTab === "audit" && action && AUDIT_ACTION_FILTER.test(action)
    ? `&action=${encodeURIComponent(action)}`
    : "";
  const status = firstSearchParam(searchParams, "status");
  const statusState = normalizedTab === "invitations" && status && INVITATION_STATUS_FILTER.test(status)
    ? `&status=${encodeURIComponent(status)}`
    : "";
  const source = firstSearchParam(searchParams, "source");
  const sourceState = normalizedTab === "transfer" && source && OPAQUE_ACCOUNT_ID.test(source)
    ? `&source=${encodeURIComponent(source)}`
    : "";
  const destination = firstSearchParam(searchParams, "destination");
  const destinationState = normalizedTab === "transfer" && destination && OPAQUE_ACCOUNT_ID.test(destination)
    ? `&destination=${encodeURIComponent(destination)}`
    : "";
  const transfer = firstSearchParam(searchParams, "transfer");
  const transferState = normalizedTab === "transfer" && transfer && OPAQUE_TRANSFER_ID.test(transfer)
    ? `&transfer=${encodeURIComponent(transfer)}`
    : "";
  return `/manage?tab=${encodeURIComponent(normalizedTab)}${accountState}${actionState}${statusState}${sourceState}${destinationState}${transferState}`;
}

export function transferTabHref(
  basePath: string,
  state?: { source?: string | null; destination?: string | null; transfer?: string | null },
): string {
  const params = new URLSearchParams({ tab: "transfer" });
  if (state?.source && OPAQUE_ACCOUNT_ID.test(state.source)) params.set("source", state.source);
  if (state?.destination && OPAQUE_ACCOUNT_ID.test(state.destination)) params.set("destination", state.destination);
  if (state?.transfer && OPAQUE_TRANSFER_ID.test(state.transfer)) params.set("transfer", state.transfer);
  return `${basePath}?${params.toString()}`;
}

export const MEMBER_SECTION_VIEWS = ["module-access", "activity"] as const;
export type MemberSectionView = (typeof MEMBER_SECTION_VIEWS)[number];

export function validatedMemberView(value: string | null): MemberSectionView | null {
  return value && MEMBER_SECTION_VIEWS.includes(value as MemberSectionView)
    ? (value as MemberSectionView)
    : null;
}

export function validatedInvitationStatus(value: string | null): string | null {
  return value && INVITATION_STATUS_FILTER.test(value) ? value : null;
}

/** Account setup, module-access explanation, and member activity are the only query states allowed on the canonical account page. */
export function canonicalAccountPath(searchParams: RouteSearchParams = new URLSearchParams()): string {
  if (firstSearchParam(searchParams, "setupUsername") === "1") {
    return "/me?setupUsername=1";
  }
  const view = validatedMemberView(firstSearchParam(searchParams, "view"));
  if (view) {
    return `/me?view=${encodeURIComponent(view)}`;
  }
  return "/me";
}

/** Module-access explanation and member activity are the only query states allowed on the canonical home page. */
export function canonicalHomePath(searchParams: RouteSearchParams = new URLSearchParams()): string {
  const view = validatedMemberView(firstSearchParam(searchParams, "view"));
  if (view) {
    return `/?view=${encodeURIComponent(view)}`;
  }
  return "/";
}

export function memberActivityHref(basePath: string = "/me"): string {
  const cleanBase = basePath.split("?")[0] || "/me";
  return `${cleanBase}?view=activity`;
}

export function moduleAccessHref(basePath: string = "/"): string {
  const cleanBase = basePath.split("?")[0] || "/";
  return `${cleanBase}${cleanBase.endsWith("/") ? "" : "/"}?view=module-access`;
}

export function isPartnerPublicPath(pathname: string): boolean {
  return PARTNER_PUBLIC_PATHS.some((path) =>
    path.endsWith("/") ? pathname.startsWith(path) : pathname === path,
  );
}

export function isPathOrChild(pathname: string, route: string): boolean {
  return pathname === route || pathname.startsWith(`${route}/`);
}

export function signInPathFor(returnTo: string): string {
  return `/signin?returnTo=${encodeURIComponent(returnTo)}`;
}

/** Canonical return target for a session challenge from a client route. */
export function canonicalSessionReturnPath(pathname: string, search = ""): string {
  return safePartnerReturnTo(`${pathname}${search}`);
}

/**
 * Where sign-in may send somebody afterwards. Home is the default and the
 * fallback for anything unrecognised.
 *
 * Bare `/partner` is deliberately NOT allowed: the Preaching Companion module
 * is closed (`PREACHING_COMPANION_ENABLED` unset), so `/partner` answers 404,
 * landing a fresh sign-in there is a dead end. Deeper `/partner/...` pages stay
 * allowed because account pages such as `/partner/me` live there. `/rooms` is
 * allowed so "Sign in to book" can hand back to the schedule the person was
 * looking at.
 */
export function safePartnerReturnTo(value: string | null | undefined): string {
  if (!value) return "/";
  try {
    const parsed = new URL(value, "http://partner.local");
    const canonicalPath = parsed.pathname === "/partner/manage" || parsed.pathname === "/manage"
      ? canonicalManagementPath(parsed.searchParams)
      : parsed.pathname === "/partner/me" || parsed.pathname === "/me"
        ? canonicalAccountPath(parsed.searchParams)
        : parsed.pathname === "/"
          ? canonicalHomePath(parsed.searchParams)
          : `${parsed.pathname}${parsed.search}${parsed.hash}`;
    const isPrivateAppPath =
      parsed.origin === "http://partner.local" &&
      (
        parsed.pathname === "/" ||
        parsed.pathname === "/manage" ||
        parsed.pathname === "/me" ||
        parsed.pathname.startsWith("/partner/") ||
        parsed.pathname === "/worship" ||
        parsed.pathname.startsWith("/worship/") ||
        parsed.pathname === "/rooms" ||
        parsed.pathname.startsWith("/rooms/")
      );
    const isPublicEntry = isPartnerPublicPath(parsed.pathname);
    return isPrivateAppPath && !isPublicEntry
      ? canonicalPath
      : "/";
  } catch {
    return "/";
  }
}
