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

function publicDemoRoute(pathname: string): string | null {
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
