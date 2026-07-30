const PRIVATE_PILOT_PUBLIC_PATHS = [
  "/partner/access",
  "/partner/join/",
  "/partner/join-group/",
  "/partner/join-request/",
  "/partner/recover/",
] as const;

export function safePartnerReturnTo(value: string | null | undefined): string {
  if (!value) return "/partner";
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
    const isPublicEntry = PRIVATE_PILOT_PUBLIC_PATHS.some((path) =>
      path.endsWith("/")
        ? parsed.pathname.startsWith(path)
        : parsed.pathname === path
    );
    return isPrivateAppPath && !isPublicEntry
      ? `${parsed.pathname}${parsed.search}${parsed.hash}`
      : "/partner";
  } catch {
    return "/partner";
  }
}
