import { NextRequest, NextResponse } from "next/server";
import {
  LEGACY_PREACHING_SESSION_COOKIE,
  LV_ZION_SESSION_COOKIE_POLICY,
} from "@/lib/partner/auth-policy";
import {
  canonicalAccountPath,
  canonicalManagementPath,
} from "@/lib/partner/navigation";
import { isPublicDemoMode } from "@/lib/public-demo";
import { isPreviewRouteAllowed } from "@/lib/preview-route-policy";

/**
 * Public demo mode redirects member-facing module paths to their public
 * release surfaces: schedule-only Firebase projections for Worship and Rooms,
 * and an isolated sample-data-only demo for Preaching. When it is off, the
 * Companion master switch still hides only Companion feature screens, keeping
 * shared account and organization pages available to Worship Duty.
 */
export const config = {
  matcher: [
    "/companion-directions/:path*",
    "/rooms-preview/:path*",
    "/worship-test/:path*",
    "/worship-directions/:path*",
    "/partner-preview/:path*",
    "/rooms-directions/:path*",
    "/worship-preview/:path*",
    "/lv-zion-admin-preview/:path*",
    "/partner/:path*",
    "/api/partner/:path*",
    "/worship/:path*",
    "/rooms/:path*",
    "/demo/:path*",
    "/prime-time",
    "/board",
    "/locations",
    "/manage",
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
 * Deliberately NOT included: `/partner/join/*`, the group-join pages, and — as
 * of Section 4 — `/partner/request-access`. The front door is built and
 * deployed, but it stays shut while demo mode is on, because opening it would
 * start real members queueing for accounts that cannot be finished yet:
 * approving one mails an invitation, and an invitation cannot be accepted until
 * the go-live flip. Turning `LV_ZION_PUBLIC_DEMO` off in Section 10 opens the
 * front door and the join pages in the same move, which is exactly the moment
 * the plan says member sign-up begins.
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

/**
 * Whether the request carries an LV Zion session cookie.
 *
 * This is a ROUTING hint and nothing more. It decides whether to show somebody
 * the demo or let them through to the real page; it grants nothing. Every page
 * past this point still asks the server who the visitor is and bounces a bad or
 * expired session back to sign-in, so a forged cookie buys a redirect and a 401,
 * not a single row of member data. Validating properly here is not possible
 * anyway — this runs at the edge, with no database.
 */
function hasSessionCookie(request: NextRequest): boolean {
  return Boolean(
    request.cookies.get(LV_ZION_SESSION_COOKIE_POLICY.name)?.value ||
    request.cookies.get(LEGACY_PREACHING_SESSION_COOKIE)?.value,
  );
}

function publicDemoRoute(pathname: string, signedIn: boolean): string | null {
  if (isDemoOpenPath(pathname)) return null;
  if (pathname === "/partner" || pathname.startsWith("/partner/")) {
    // Demo mode exists to keep member data away from the public, not to lock
    // members out of their own account pages. Somebody who has signed in has
    // already proved who they are, so send them to the real thing.
    //
    // Worship and Rooms below stay redirected for everyone until the go-live
    // flip: both render live schedule data server-side, and neither has been
    // through the release verification that Section 10 covers.
    return signedIn ? null : "/demo/preaching";
  }
  if (pathname === "/worship" || pathname.startsWith("/worship/")) return "/demo/worship";
  // The lobby display gets the lobby display, not the phone page. Section 10
  // points the physical screen in the church lobby at /rooms/tv, so that URL has
  // to lead somewhere a wall screen can be read from. Until now it landed on
  // /demo/rooms — a phone-width member view with a date picker nobody is
  // standing there to press.
  if (pathname === "/rooms/tv") return "/demo/rooms/tv";
  if (pathname === "/rooms" || pathname.startsWith("/rooms/")) return "/demo/rooms";
  return null;
}

/**
 * Where a demo page sends you once the real app is open.
 *
 * The demo pages never checked the flag themselves, so after the go-live flip
 * they kept answering — three of them still reading the Firebase feeds, quietly
 * competing with the live app they were built to stand in for. `/demo/rooms/tv`
 * was worse than stale: `/api/demo/rooms/tv` returns 404 once demo mode is off
 * by design, so the page rendered an empty board. A physical screen in the
 * church lobby was pointed at a demo URL for a week, and a bookmark is not a
 * thing you can go and correct.
 *
 * Preaching Companion goes home rather than to `/partner`, because the flip
 * deliberately left Companion closed and `/partner` answers 404.
 */
function openedAppRoute(pathname: string, preachingEnabled: boolean): string | null {
  if (pathname === "/demo/worship") return "/worship";
  if (pathname === "/demo/rooms/tv") return "/rooms/tv";
  if (pathname === "/demo/rooms") return "/rooms";
  if (pathname === "/demo/preaching") return preachingEnabled ? "/partner" : "/";
  return null;
}

// `/signup` left this list on 2026-08-07: the simple sign-in change replaced
// the legacy Prime Time sign-up wizard at that path with LV Zion's own open
// account form, so re-enabling Prime Time now brings back ten paths, not
// eleven — its sign-up page is gone for good.
function isLegacyMemberSurface(pathname: string): boolean {
  return [
    "/prime-time",
    "/board",
    "/locations",
    "/admin",
    "/dispatch",
  ].includes(pathname);
}

/**
 * The legacy Prime Time APIs, which are not the same thing as "APIs demo mode
 * happens to close".
 *
 * `/api/rooms/tv` deliberately is NOT in this list even though it used to be.
 * It is the Study Rooms lobby feed the physical wall display reads, it redacts
 * names by design, and closing it once demo mode is off would blank the screen
 * in the church lobby — the opposite of what Section 10 is for. It was grouped
 * with these three only because the demo TV read `/api/demo/rooms/tv` instead.
 */
function isLegacyPublicDataApi(pathname: string): boolean {
  return ["/api/directory", "/api/signups", "/api/admin"].includes(pathname);
}

/**
 * Whether the legacy Prime Time app may answer at all.
 *
 * It fails CLOSED — the deliberate opposite of `isPublicDemoMode()` — and that
 * is the whole point of it existing. Prime Time was live and owner-approved
 * before August 1; public demo mode then hid it, and nobody noticed that the
 * hiding was a side effect rather than a decision. The go-live flip would have
 * handed it straight back to the open internet: `/api/directory` has no
 * authentication at all, `/api/signups` accepts an anonymous write with a
 * caller-supplied name, and `/api/admin` is guarded by the shared
 * `ADMIN_PASSCODE` at five attempts per IP per fifteen minutes.
 *
 * LV Zion replaces Prime Time, so Anthony's answer at the flip (2026-08-07) was
 * to keep it shut. Nothing is deleted: setting `LEGACY_PRIME_TIME_ENABLED=true`
 * brings all eleven paths back exactly as they were.
 */
function isLegacyPrimeTimeOpen(): boolean {
  return process.env.LEGACY_PRIME_TIME_ENABLED === "true";
}

const PREVIEW_ROUTE_PREFIXES = [
  "/companion-directions",
  "/rooms-preview",
  "/worship-test",
  "/worship-directions",
  "/partner-preview",
  "/rooms-directions",
  "/worship-preview",
  "/lv-zion-admin-preview",
] as const;

function isPreviewRoute(pathname: string): boolean {
  return PREVIEW_ROUTE_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

function previewNotFoundResponse(): NextResponse {
  return new NextResponse(null, {
    status: 404,
    headers: { "Cache-Control": "private, no-store, max-age=0" },
  });
}

/**
 * The Preaching-only closure inventory: the legacy Partner API wrapper
 * families that stay closed while the Companion catalog flag is off.
 *
 * This is a path-segment match, not a substring match, so a neighbor like
 * `/api/partner/contactsx` does not fall in with `/api/partner/contacts`.
 * Shared routes — auth, account, admin, support, notification, recovery,
 * invitation, organization, and everything else under `/api/partner` that is
 * not one of these 17 families — are never matched here.
 */
const LEGACY_PREACHING_API_PREFIXES = [
  "assignments",
  "availability",
  "calendar",
  "calendar-export",
  "calendar-feed",
  "contacts",
  "group-join-links",
  "join-applications",
  "leaders",
  "locations",
  "ministry",
  "planning-weeks",
  "preaching-profile",
  "reminders",
  "self-assignments",
  "suggestions",
  "twilio",
] as const;

function isLegacyPreachingApi(pathname: string): boolean {
  const base = "/api/partner/";
  if (!pathname.startsWith(base)) return false;
  const rest = pathname.slice(base.length);
  return LEGACY_PREACHING_API_PREFIXES.some(
    (segment) => rest === segment || rest.startsWith(`${segment}/`),
  );
}

export function proxy(request: NextRequest): NextResponse {
  const pathname = request.nextUrl.pathname;

  // Canonical management links can arrive directly from bookmarks, not only
  // through the legacy redirect or sign-in return path. Normalize them at the
  // request boundary so arbitrary query state never survives into the app and
  // opaque account detail remains addressable only on Accounts or Access.
  if (pathname === "/manage") {
    const canonicalPath = canonicalManagementPath(request.nextUrl.searchParams);
    const currentPath = `${pathname}${request.nextUrl.search}`;
    if (canonicalPath !== currentPath) {
      return NextResponse.redirect(new URL(canonicalPath, request.url));
    }
  }

  // Legacy account URLs remain valid bookmarks, but are never rendered or
  // exposed as destinations. Keep only their safe, URL-addressable state.
  if (pathname === "/partner/manage") {
    return NextResponse.redirect(new URL(canonicalManagementPath(request.nextUrl.searchParams), request.url));
  }
  if (pathname === "/partner/me") {
    return NextResponse.redirect(new URL(canonicalAccountPath(request.nextUrl.searchParams), request.url));
  }

  if (
    isPreviewRoute(pathname) &&
    !isPreviewRouteAllowed(request.headers.get("host"), process.env)
  ) {
    return previewNotFoundResponse();
  }

  if (isPublicDemoMode()) {
    const route = publicDemoRoute(
      request.nextUrl.pathname,
      hasSessionCookie(request),
    );
    if (route) return NextResponse.redirect(new URL(route, request.url));
    if (pathname === "/api/rooms/tv") {
      return new NextResponse(null, {
        status: 404,
        headers: { "Cache-Control": "private, no-store, max-age=0" },
      });
    }
  } else {
    const opened = openedAppRoute(
      request.nextUrl.pathname,
      process.env.PREACHING_COMPANION_ENABLED === "true",
    );
    if (opened) return NextResponse.redirect(new URL(opened, request.url));
  }

  // Outside the demo block on purpose: the legacy app closes on its own switch,
  // not as a by-product of demo mode. See `isLegacyPrimeTimeOpen`.
  if (!isLegacyPrimeTimeOpen()) {
    if (isLegacyMemberSurface(request.nextUrl.pathname)) {
      return NextResponse.redirect(new URL("/", request.url));
    }
    if (isLegacyPublicDataApi(request.nextUrl.pathname)) {
      return new NextResponse(null, {
        status: 404,
        headers: { "Cache-Control": "private, no-store, max-age=0" },
      });
    }
  }

  // The Preaching-only closure inventory: the legacy Partner API wrapper
  // families answer a hard 404 while the Companion catalog flag is off, the
  // same as their page counterparts below. Shared account, admin, support,
  // notification, recovery, invitation, and organization routes never match
  // `isLegacyPreachingApi` and stay open regardless of the flag.
  if (isLegacyPreachingApi(pathname) && process.env.PREACHING_COMPANION_ENABLED !== "true") {
    return new NextResponse(null, {
      status: 404,
      headers: { "Cache-Control": "private, no-store, max-age=0" },
    });
  }

  const isCompanionRoute =
    pathname === "/partner" ||
    pathname === "/partner/assignments" ||
    pathname.startsWith("/partner/assignments/") ||
    pathname === "/partner/availability" ||
    pathname.startsWith("/partner/availability/") ||
    pathname === "/partner/contacts" ||
    pathname.startsWith("/partner/contacts/") ||
    pathname === "/partner/places" ||
    pathname.startsWith("/partner/places/") ||
    pathname === "/partner/schedule" ||
    pathname.startsWith("/partner/schedule/");

  if (isCompanionRoute && process.env.PREACHING_COMPANION_ENABLED !== "true") {
    return new NextResponse(null, {
      status: 404,
      headers: { "Cache-Control": "private, no-store, max-age=0" },
    });
  }
  return NextResponse.next();
}
