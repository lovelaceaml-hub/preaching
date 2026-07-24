import { NextRequest, NextResponse } from "next/server";
import { actorFromSessionToken } from "./service";
import { PARTNER_SESSION_COOKIE_POLICY } from "./auth-policy";
import { PartnerError, type PartnerActor } from "./types";

export const PARTNER_SESSION_COOKIE = PARTNER_SESSION_COOKIE_POLICY.name;
export const PARTNER_ENROLLMENT_COOKIE = "__Host-preaching_partner_enrollment";

export type PartnerHandler = (req: NextRequest, actor: PartnerActor | null) => Promise<NextResponse>;

export function json(data: unknown, status = 200): NextResponse {
  const response = NextResponse.json(data, { status });
  response.headers.set("Cache-Control", "private, no-store, max-age=0");
  response.headers.set("Pragma", "no-cache");
  response.headers.set("Vary", "Cookie");
  return response;
}

export async function bodyObject(req: NextRequest): Promise<Record<string, unknown>> {
  const length = Number(req.headers.get("content-length") ?? 0);
  if (Number.isFinite(length) && length > 64 * 1024) {
    throw new PartnerError("request_too_large", "Request is too large.", 413);
  }
  try {
    const value = await req.json();
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("not an object");
    return value as Record<string, unknown>;
  } catch {
    throw new PartnerError("invalid_json", "Request body must be a JSON object.");
  }
}

function assertSameOrigin(req: NextRequest) {
  const fetchSite = req.headers.get("sec-fetch-site");
  if (fetchSite === "cross-site") throw new PartnerError("cross_site_request", "Cross-site request denied.", 403);
  const origin = req.headers.get("origin");
  if (origin) {
    let parsedOrigin: URL;
    try {
      parsedOrigin = new URL(origin);
    } catch {
      throw new PartnerError("cross_site_request", "Cross-site request denied.", 403);
    }
    const forwardedHost = req.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
    const requestHost = forwardedHost || req.headers.get("host") || req.nextUrl.host;
    const forwardedProtocol = req.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
    const requestProtocol = forwardedProtocol ? `${forwardedProtocol}:` : req.nextUrl.protocol;
    if (
      parsedOrigin.host !== requestHost ||
      (process.env.NODE_ENV === "production" && parsedOrigin.protocol !== requestProtocol)
    ) {
      throw new PartnerError("cross_site_request", "Cross-site request denied.", 403);
    }
  }
}

export function partnerRoute(handler: PartnerHandler, options: { auth?: boolean; write?: boolean } = {}) {
  return async (req: NextRequest): Promise<NextResponse> => {
    try {
      if (options.write) assertSameOrigin(req);
      const token = req.cookies.get(PARTNER_SESSION_COOKIE)?.value;
      const actor = await actorFromSessionToken(token);
      if (options.auth && !actor) throw new PartnerError("unauthenticated", "Sign in to continue.", 401);
      return await handler(req, actor);
    } catch (error) {
      if (error instanceof PartnerError) return json({ error: { code: error.code, message: error.message } }, error.status);
      // Provider errors can contain destinations or request details. Log only
      // the error class; operational specifics belong in sanitized status rows.
      console.error("Partner API error", {
        name: error instanceof Error ? error.name : "UnknownError",
      });
      return json({ error: { code: "internal_error", message: "The request could not be completed." } }, 500);
    }
  };
}

export function setPartnerSessionCookie(response: NextResponse, token: string, expiresAt: string): void {
  response.cookies.set({
    name: PARTNER_SESSION_COOKIE,
    value: token,
    httpOnly: true,
    sameSite: "lax",
    secure: true,
    path: "/",
    expires: new Date(expiresAt),
    priority: "high",
  });
}

export function clearPartnerSessionCookie(response: NextResponse): void {
  response.cookies.set({
    name: PARTNER_SESSION_COOKIE,
    value: "",
    httpOnly: true,
    sameSite: "lax",
    secure: true,
    path: "/",
    expires: new Date(0),
  });
}

export function setPartnerEnrollmentCookie(
  response: NextResponse,
  token: string,
  expiresAt: string,
): void {
  response.cookies.set({
    name: PARTNER_ENROLLMENT_COOKIE,
    value: token,
    httpOnly: true,
    sameSite: "strict",
    secure: true,
    path: "/",
    expires: new Date(expiresAt),
    priority: "high",
  });
}

export function clearPartnerEnrollmentCookie(response: NextResponse): void {
  response.cookies.set({
    name: PARTNER_ENROLLMENT_COOKIE,
    value: "",
    httpOnly: true,
    sameSite: "strict",
    secure: true,
    path: "/",
    expires: new Date(0),
  });
}

export function requireRouteActor(actor: PartnerActor | null): PartnerActor {
  if (!actor) throw new PartnerError("unauthenticated", "Sign in to continue.", 401);
  return actor;
}
