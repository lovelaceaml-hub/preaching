import { NextRequest, NextResponse } from "next/server";
import { actorFromSessionToken } from "./service";
import { PARTNER_SESSION_COOKIE_POLICY } from "./auth-policy";
import { PartnerError, type PartnerActor } from "./types";
import { isDatabaseUnavailable } from "@/lib/db/connection";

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

export function partnerRoute(
  handler: PartnerHandler,
  options: { auth?: boolean; write?: boolean; loadActor?: boolean } = {},
) {
  return async (req: NextRequest): Promise<NextResponse> => {
    const startedAt = performance.now();
    const requestId =
      req.headers.get("x-request-id")?.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 80) ||
      crypto.randomUUID();
    const context = {
      requestId,
      method: req.method,
      route: req.nextUrl.pathname,
    };
    let stage = "request";
    console.info("partner_request_started", context);
    try {
      stage = "origin_check";
      if (options.write) assertSameOrigin(req);
      stage = "session";
      const token = req.cookies.get(PARTNER_SESSION_COOKIE)?.value;
      const actor = options.loadActor === false ? null : await actorFromSessionToken(token);
      if (options.auth && !actor) throw new PartnerError("unauthenticated", "Sign in to continue.", 401);
      stage = "handler";
      const response = await handler(req, actor);
      response.headers.set("X-Request-Id", requestId);
      console.info("partner_request_completed", {
        ...context,
        status: response.status,
        durationMs: Math.round(performance.now() - startedAt),
      });
      return response;
    } catch (error) {
      const normalized = isDatabaseUnavailable(error)
        ? new PartnerError(
          "database_unavailable",
          "Preaching Partner is temporarily unavailable. Try again in a moment.",
          503,
        )
        : error;
      if (normalized instanceof PartnerError) {
        const response = json(
          { error: { code: normalized.code, message: normalized.message }, requestId },
          normalized.status,
        );
        response.headers.set("X-Request-Id", requestId);
        console.warn("partner_request_failed", {
          ...context,
          stage,
          status: normalized.status,
          code: normalized.code,
          durationMs: Math.round(performance.now() - startedAt),
        });
        return response;
      }
      // Provider errors can contain destinations or request details. Log only
      // the error class; operational specifics belong in sanitized status rows.
      console.error("partner_request_failed", {
        ...context,
        stage,
        status: 500,
        code: "internal_error",
        durationMs: Math.round(performance.now() - startedAt),
        name: error instanceof Error ? error.name : "UnknownError",
      });
      const response = json(
        {
          error: { code: "internal_error", message: "The request could not be completed." },
          requestId,
        },
        500,
      );
      response.headers.set("X-Request-Id", requestId);
      return response;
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
