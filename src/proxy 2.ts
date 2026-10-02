import { NextResponse } from "next/server";

/**
 * The Companion master switch hides only Companion feature screens. Shared
 * account and organization pages stay available because Worship Duty uses the
 * same sign-in, profile, and administration system.
 */
export const config = {
  matcher: [
    "/partner",
    "/partner/assignments/:path*",
    "/partner/availability/:path*",
    "/partner/contacts/:path*",
    "/partner/places/:path*",
    "/partner/schedule/:path*",
  ],
};

export function proxy(): NextResponse {
  if (process.env.PREACHING_COMPANION_ENABLED !== "true") {
    return new NextResponse(null, {
      status: 404,
      headers: { "Cache-Control": "private, no-store, max-age=0" },
    });
  }
  return NextResponse.next();
}
