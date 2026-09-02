import { NextRequest, NextResponse } from "next/server";
import { actorFromSessionToken, renewSessionIfNeeded } from "./service";
import {
  LEGACY_PREACHING_SESSION_COOKIE,
  LV_ZION_SUPPORT_SESSION_COOKIE_POLICY,
  PARTNER_SESSION_COOKIE_POLICY,
} from "./auth-policy";
import { privatePilotActorForRequest } from "./private-pilot";
import { PartnerError, type PartnerActor } from "./types";
import { isDatabaseUnavailable } from "@/lib/db/connection";
import {
  beginIdempotentMutation,
  completeIdempotentMutation,
  failIdempotentMutation,
} from "./idempotency";
export const PARTNER_SESSION_COOKIE = PARTNER_SESSION_COOKIE_POLICY.name;
export const PARTNER_LEGACY_SESSION_COOKIE = LEGACY_PREACHING_SESSION_COOKIE;
export const PARTNER_SUPPORT_SESSION_COOKIE = LV_ZION_SUPPORT_SESSION_COOKIE_POLICY.name;
export const PARTNER_ENROLLMENT_COOKIE = "__Host-lv_zion_enrollment";
export const PARTNER_LEGACY_ENROLLMENT_COOKIE =
  "__Host-preaching_partner_enrollment";

export function enrollmentTokenFromRequest(req: NextRequest): string | undefined {
  return (
    req.cookies.get(PARTNER_ENROLLMENT_COOKIE)?.value ||
    req.cookies.get(PARTNER_LEGACY_ENROLLMENT_COOKIE)?.value
  );
}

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

export function privacySafePartnerRoute(pathname: string): string {
  const patterns: Array<[RegExp, string]> = [
    [
      /^\/api\/partner\/group-join-links\/[^/]+$/,
      "/api/partner/group-join-links/[secret]",
    ],
    [
      /^\/api\/partner\/join-applications\/status\/[^/]+$/,
      "/api/partner/join-applications/status/[secret]",
    ],
    [
      /^\/api\/partner\/invitations\/[^/]+(\/(?:accept|resend|revoke))?$/,
      "/api/partner/invitations/[secret]$1",
    ],
    [
      /^\/api\/partner\/recovery\/[^/]+\/accept$/,
      "/api/partner/recovery/[secret]/accept",
    ],
    [
      /^\/api\/worship\/invitations\/preview\/[^/]+$/,
      "/api/worship/invitations/preview/[secret]",
    ],
    [
      /^\/api\/worship\/invitations\/[^/]+\/(accept|revoke)$/,
      "/api/worship/invitations/[secret]/$1",
    ],
  ];
  for (const [pattern, replacement] of patterns) {
    if (pattern.test(pathname)) return pathname.replace(pattern, replacement);
  }
  return pathname;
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
  options: {
    auth?: boolean;
    write?: boolean;
    loadActor?: boolean;
    authorize?: (actor: PartnerActor) => void | Promise<void>;
  } = {},
) {
  return createPartnerRoute(handler, options, "ordinary");
}

/**
 * Route boundary for privileged Partner administration.
 *
 * Only the current LV Zion session cookie is accepted here. In particular,
 * private-pilot and legacy-session authority must never reach an admin route.
 */
export function partnerAdminRoute(
  handler: PartnerHandler,
  options: {
    write?: boolean;
  } = {},
) {
  return createPartnerRoute(handler, { ...options, auth: true }, "admin");
}

/**
 * Authenticated current-session boundary for routes retired without mutation.
 */
export function partnerCurrentSessionRoute(
  handler: PartnerHandler,
  options: {
    write?: boolean;
  } = {},
) {
  return createPartnerRoute(handler, { ...options, auth: true }, "current");
}

type PartnerRouteMode = "ordinary" | "admin" | "current";

function createPartnerRoute(
  handler: PartnerHandler,
  options: {
    auth?: boolean;
    write?: boolean;
    loadActor?: boolean;
    authorize?: (actor: PartnerActor) => void | Promise<void>;
  },
  mode: PartnerRouteMode,
) {
  return async (req: NextRequest): Promise<NextResponse> => {
    const startedAt = performance.now();
    const requestId =
      req.headers.get("x-request-id")?.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 80) ||
      crypto.randomUUID();
    const safeRoute = privacySafePartnerRoute(req.nextUrl.pathname);
    const context = {
      requestId,
      method: req.method,
      route: safeRoute,
    };
    let stage = "request";
    let mutationReservationId: string | null = null;
    const encryptIdempotencyResponse =
      req.nextUrl.pathname.startsWith("/api/partner/contacts") ||
      req.nextUrl.pathname.startsWith("/api/partner/ministry") ||
      /\/api\/partner\/assignments\/[^/]+\/report$/.test(req.nextUrl.pathname);
    let handlerCompleted = false;
    console.info("partner_request_started", context);
    try {
      stage = "origin_check";
      if (options.write) assertSameOrigin(req);
      stage = "session";
      const currentToken = req.cookies.get(PARTNER_SESSION_COOKIE)?.value;
      const legacyToken = mode === "ordinary"
        ? req.cookies.get(PARTNER_LEGACY_SESSION_COOKIE)?.value
        : undefined;
      const token = currentToken || legacyToken;
      const actor = options.loadActor === false
        ? null
        : mode === "ordinary"
          ? await privatePilotActorForRequest(req).then((pilotActor) => pilotActor ?? actorFromSessionToken(token))
          : currentToken
            ? await actorFromSessionToken(currentToken)
            : null;
      if (options.auth && !actor) throw new PartnerError("unauthenticated", "Sign in to continue.", 401);
      if (mode === "admin" && actor && !actor.isAppAdmin) {
        stage = "authorization";
        throw new PartnerError("admin_required", "Administrator access is required.", 403);
      }
      if (actor && options.authorize) {
        stage = "authorization";
        await options.authorize(actor);
      }
      // Admin mutations own fingerprinted idempotency inside their business
      // transaction. They must not enter this legacy pool-acquiring wrapper.
      if (mode === "ordinary" && options.write && actor && req.method !== "GET") {
        const idempotencyKey = req.headers.get("idempotency-key");
        if (idempotencyKey) {
          stage = "idempotency";
          const reservation = await beginIdempotentMutation(
            actor.user.id,
            `${req.method}:${safeRoute}`,
            idempotencyKey,
          );
          if (reservation.kind === "completed") {
            const response = json(reservation.response);
            response.headers.set("X-Idempotent-Replay", "1");
            response.headers.set("X-Request-Id", requestId);
            return response;
          }
          mutationReservationId = reservation.id;
        }
      }
      stage = "handler";
      const response = await handler(req, actor);
      handlerCompleted = true;
      if (mutationReservationId) {
        let responseBody: unknown = null;
        try {
          responseBody = await response.clone().json();
        } catch {
          responseBody = { ok: response.ok };
        }
        if (!response.ok) {
          stage = "idempotency_fail";
          const errorCode = responseBody
            && typeof responseBody === "object"
            && "error" in responseBody
            && responseBody.error
            && typeof responseBody.error === "object"
            && "code" in responseBody.error
            ? String(responseBody.error.code)
            : `http_${response.status}`;
          await failIdempotentMutation(mutationReservationId, errorCode).catch(() => undefined);
          mutationReservationId = null;
        } else {
          stage = "idempotency_complete";
          let completionConfirmed = false;
          try {
            await completeIdempotentMutation(mutationReservationId, responseBody, {
              encryptResponse: encryptIdempotencyResponse,
            });
            completionConfirmed = true;
          } catch {
            try {
              await completeIdempotentMutation(mutationReservationId, responseBody, {
                encryptResponse: encryptIdempotencyResponse,
              });
              completionConfirmed = true;
            } catch {
              // The handler already completed successfully. Returning that success
              // prevents a completion-record outage from prompting a duplicate retry.
              // The 24-hour key remains server-side as an uncertainty boundary.
              response.headers.set("X-Idempotency-Status", "completion-unconfirmed");
              console.warn("partner_mutation_completion_unconfirmed", {
                ...context,
                reservationId: mutationReservationId,
                durationMs: Math.round(performance.now() - startedAt),
              });
            }
          }
          if (completionConfirmed) response.headers.set("X-Idempotency-Status", "confirmed");
        }
      }
      // If the handler already issued a session cookie of its own (sign-in,
      // sign-up, enrollment), the wrapper must keep its hands off it. This
      // block used to re-set the cookie with the REQUEST's token whenever the
      // old session was due for renewal — so signing in on a phone that
      // already held a session could silently clobber the brand-new session
      // with the old one. Every sign-in route also passes loadActor: false,
      // which skips this block outright; the guard protects any route that
      // forgets.
      const handlerSetSessionCookie =
        response.cookies.get(PARTNER_SESSION_COOKIE) !== undefined;
      // A fresh sign-in on a browser still carrying the pre-LV-Zion cookie has
      // to shed it here, because the renewal block below — which is where the
      // legacy cookie is normally retired — is deliberately skipped for it.
      // Left behind, it is a stale credential that outlives the sign-in.
      if (handlerSetSessionCookie && legacyToken) {
        clearLegacyPartnerSessionCookie(response);
      }
      const renewalToken = mode === "ordinary" ? token : currentToken;
      if (mode !== "current" && actor && renewalToken && !handlerSetSessionCookie) {
        stage = "session_renewal";
        try {
          const renewedUntil = await renewSessionIfNeeded(actor, renewalToken);
          if (renewedUntil || (mode === "ordinary" && !currentToken && legacyToken)) {
            setPartnerSessionCookie(
              response,
              renewalToken,
              renewedUntil || actor.sessionExpiresAt || new Date(Date.now() + 60_000).toISOString(),
            );
          }
          if (mode === "ordinary" && !currentToken && legacyToken) clearLegacyPartnerSessionCookie(response);
        } catch (error) {
          // Renewal is opportunistic. A still-valid 400-day session should not
          // turn an already completed mutation into a retryable error.
          console.warn("partner_session_renewal_skipped", {
            ...context,
            code: isDatabaseUnavailable(error) ? "database_unavailable" : "renewal_failed",
          });
        }
      }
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
          "Preaching Companion is temporarily unavailable. Try again in a moment.",
          503,
        )
        : error;
      if (mutationReservationId && !handlerCompleted) {
        await failIdempotentMutation(
          mutationReservationId,
          normalized instanceof PartnerError ? normalized.code : "internal_error",
        ).catch(() => undefined);
      }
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
        providerCode:
          error &&
          typeof error === "object" &&
          "code" in error &&
          /^[A-Z0-9_]{1,32}$/.test(String(error.code))
            ? String(error.code)
            : undefined,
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
  clearLegacyPartnerSessionCookie(response);
  // Signing out ends support mode with the sign-in session it was bound to.
  // The stored row is bound to the exact partner_sessions row, so the server
  // side of the same termination happens on the next support-mode check.
  clearPartnerSupportSessionCookie(response);
}

/** Read the support-mode credential. It is never accepted from any other place. */
export function supportSessionTokenFromRequest(req: NextRequest): string | undefined {
  return req.cookies.get(PARTNER_SUPPORT_SESSION_COOKIE)?.value || undefined;
}

export function setPartnerSupportSessionCookie(
  response: NextResponse,
  token: string,
  expiresAt: string,
): void {
  response.cookies.set({
    name: PARTNER_SUPPORT_SESSION_COOKIE,
    value: token,
    httpOnly: LV_ZION_SUPPORT_SESSION_COOKIE_POLICY.httpOnly,
    sameSite: LV_ZION_SUPPORT_SESSION_COOKIE_POLICY.sameSite,
    secure: LV_ZION_SUPPORT_SESSION_COOKIE_POLICY.secure,
    path: LV_ZION_SUPPORT_SESSION_COOKIE_POLICY.path,
    expires: new Date(expiresAt),
    priority: "high",
  });
}

export function clearPartnerSupportSessionCookie(response: NextResponse): void {
  response.cookies.set({
    name: PARTNER_SUPPORT_SESSION_COOKIE,
    value: "",
    httpOnly: LV_ZION_SUPPORT_SESSION_COOKIE_POLICY.httpOnly,
    sameSite: LV_ZION_SUPPORT_SESSION_COOKIE_POLICY.sameSite,
    secure: LV_ZION_SUPPORT_SESSION_COOKIE_POLICY.secure,
    path: LV_ZION_SUPPORT_SESSION_COOKIE_POLICY.path,
    expires: new Date(0),
  });
}

function clearLegacyPartnerSessionCookie(response: NextResponse): void {
  response.cookies.set({
    name: PARTNER_LEGACY_SESSION_COOKIE,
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
  response.cookies.set({
    name: PARTNER_LEGACY_ENROLLMENT_COOKIE,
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
