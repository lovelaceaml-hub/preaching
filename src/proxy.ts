import { NextRequest, NextResponse } from "next/server";
import { isPublicDemoMode } from "@/lib/public-demo";

/**
 * Public demo mode redirects member-facing module paths to their public
 * release surfaces: schedule-only Firebase projections for Worship and Rooms,
 * and an isolated sample-data-only demo for Preaching. When it is off, the
 * Companion master switch still hides only Companion feature screens, keeping
 * shared account and organization pages available to Worship Duty.
 */
export const config = {
  matcher: [
    "/partner/:path*",
    "/worship/:path*",
    "/rooms/:path*",
    "/prime-time",
    "/signup",
    "/board",
    "/locations",
    "/me",
    "/admin",
    "/dispatch",
    "/api/directory",
    "/api/signups",
    "/api/admin",
    "/api/rooms/tv",
  ],
};

/**
 * The doors public demo mode must leave open.
 *
 * Everything else under `/partner` is a member surface and stays redirected
 * until the go-live flip. These three are not surfaces — they are the sign-in
 * form and the two pages a person lands on holding a link from their own inbox.
 * None of them shows anything without a credential or a valid token, and the
 * APIs behind them enforce authorization exactly as they always have.
 *
 * They are open because closing them made the app unreachable to its own
 * administrator: with the sign-in page redirected there was no way to present a
 * passkey, so nobody could attach a recovery address, enroll the backup
 * administrator, or fix anything that needed signing in. Demo mode is meant to
 * hide member data, not to lock the owner out of his own app.
 *
 * Deliberately NOT included: `/partner/join/*` and the group-join pages. Those
 * belong to the request-access front door in Section 4, and nothing can be
 * accepted through them until rosters are linked at go-live.
 */
const DEMO_OPEN_PARTNER_PATHS = [
  "/partner/access",
  "/partner/email",
  "/partner/recover/",
] as const;

function isDemoOpenPath(pathname: string): boolean {
  return DEMO_OPEN_PARTNER_PATHS.some((path) =>
    path.endsWith("/") ? pathname.startsWith(path) : pathname === path,
  );
}

function publicDemoRoute(pathname: string): string | null {
  if (isDemoOpenPath(pathname)) return null;
  if (pathname === "/partner" || pathname.startsWith("/partner/")) return "/demo/preaching";
  if (pathname === "/worship" || pathname.startsWith("/worship/")) return "/demo/worship";
  if (pathname === "/rooms" || pathname.startsWith("/rooms/")) return "/demo/rooms";
  return null;
}

function isLegacyMemberSurface(pathname: string): boolean {
  return [
    "/prime-time",
    "/signup",
    "/board",
    "/locations",
    "/me",
    "/admin",
    "/dispatch",
  ].includes(pathname);
}

function isPublicDataApi(pathname: string): boolean {
  return ["/api/directory", "/api/signups", "/api/admin", "/api/rooms/tv"].includes(pathname);
}

export function proxy(request: NextRequest): NextResponse {
  if (isPublicDemoMode()) {
    const route = publicDemoRoute(request.nextUrl.pathname);
    if (route) return NextResponse.redirect(new URL(route, request.url));
    if (isLegacyMemberSurface(request.nextUrl.pathname)) {
      return NextResponse.redirect(new URL("/", request.url));
    }
    if (isPublicDataApi(request.nextUrl.pathname)) {
      return new NextResponse(null, {
        status: 404,
        headers: { "Cache-Control": "private, no-store, max-age=0" },
      });
    }
  }

  const pathname = request.nextUrl.pathname;
  const isCompanionRoute = pathname === "/partner" ||
    pathname.startsWith("/partner/assignments/") ||
    pathname.startsWith("/partner/availability/") ||
    pathname.startsWith("/partner/contacts/") ||
    pathname.startsWith("/partner/places/") ||
    pathname.startsWith("/partner/schedule/");

  if (isCompanionRoute && process.env.PREACHING_COMPANION_ENABLED !== "true") {
    return new NextResponse(null, {
      status: 404,
      headers: { "Cache-Control": "private, no-store, max-age=0" },
    });
  }
  return NextResponse.next();
}
