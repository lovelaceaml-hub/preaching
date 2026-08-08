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

export function isPartnerPublicPath(pathname: string): boolean {
  return PARTNER_PUBLIC_PATHS.some((path) =>
    path.endsWith("/") ? pathname.startsWith(path) : pathname === path,
  );
}

export function signInPathFor(returnTo: string): string {
  return `/signin?returnTo=${encodeURIComponent(returnTo)}`;
}

/**
 * Where sign-in may send somebody afterwards. Home is the default and the
 * fallback for anything unrecognised.
 *
 * Bare `/partner` is deliberately NOT allowed: the Preaching Companion module
 * is closed (`PREACHING_COMPANION_ENABLED` unset), so `/partner` answers 404 —
 * landing a fresh sign-in there is a dead end. Deeper `/partner/…` pages stay
 * allowed because account pages such as `/partner/me` live there. `/rooms` is
 * allowed so "Sign in to book" can hand back to the schedule the person was
 * looking at.
 */
export function safePartnerReturnTo(value: string | null | undefined): string {
  if (!value) return "/";
  try {
    const parsed = new URL(value, "http://partner.local");
    const isPrivateAppPath =
      parsed.origin === "http://partner.local" &&
      (
        parsed.pathname === "/" ||
        parsed.pathname.startsWith("/partner/") ||
        parsed.pathname === "/worship" ||
        parsed.pathname.startsWith("/worship/") ||
        parsed.pathname === "/rooms" ||
        parsed.pathname.startsWith("/rooms/")
      );
    const isPublicEntry = isPartnerPublicPath(parsed.pathname);
    return isPrivateAppPath && !isPublicEntry
      ? `${parsed.pathname}${parsed.search}${parsed.hash}`
      : "/";
  } catch {
    return "/";
  }
}
