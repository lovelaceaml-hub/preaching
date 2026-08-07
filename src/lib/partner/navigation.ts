/**
 * Partner pages a signed-OUT visitor is supposed to reach: the sign-in screen
 * and every page somebody arrives on from a link in their hand.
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

export function partnerAccessPathFor(returnTo: string): string {
  return `/partner/access?returnTo=${encodeURIComponent(returnTo)}`;
}

export function safePartnerReturnTo(value: string | null | undefined): string {
  if (!value) return "/";
  try {
    const parsed = new URL(value, "http://partner.local");
    const isPrivateAppPath =
      parsed.origin === "http://partner.local" &&
      (
        parsed.pathname === "/" ||
        parsed.pathname === "/partner" ||
        parsed.pathname.startsWith("/partner/") ||
        parsed.pathname === "/worship" ||
        parsed.pathname.startsWith("/worship/")
      );
    const isPublicEntry = isPartnerPublicPath(parsed.pathname);
    return isPrivateAppPath && !isPublicEntry
      ? `${parsed.pathname}${parsed.search}${parsed.hash}`
      : "/";
  } catch {
    return "/";
  }
}
