import type { NextRequest, NextResponse } from "next/server";

import {
  partnerRoute,
  type PartnerHandler,
  json,
} from "@/lib/partner/http";
import { enforceAuthRateLimit } from "@/lib/partner/rate-limit";
import { requireModuleAccess } from "@/lib/partner/auth-policy";
import { PartnerError, type PartnerActor } from "@/lib/partner/types";

import { isSongPlannerEnabled, isWorshipDisabled } from "./flags";
import { WorshipDataError } from "./types";

export type WorshipHandler = (
  request: NextRequest,
  actor: PartnerActor,
) => Promise<NextResponse>;

function worshipDisabledResponse(): NextResponse {
  return json(
    { error: { code: "not_found", message: "Resource not found." } },
    404,
  );
}

export function requireWorshipModule(actor: PartnerActor): void {
  try {
    requireModuleAccess(actor, "worship");
  } catch (error) {
    if (!(error instanceof PartnerError)) throw error;
    throw new PartnerError(
      "account_not_included",
      "Worship Duty isn’t on your account yet. Ask your coordinator to add you.",
      403,
    );
  }
}

/**
 * Applies the WORSHIP_ENABLED kill switch to a route that cannot use
 * `worshipRoute` because it serves people who are not worship members yet —
 * the invitation preview and accept flows. Without this the switch would leave
 * a path to create a profile and a department membership while Worship is off.
 */
export function withWorshipEnabled(
  route: (request: NextRequest) => Promise<NextResponse>,
) {
  return async (request: NextRequest): Promise<NextResponse> => {
    if (isWorshipDisabled()) {
      return worshipDisabledResponse();
    }
    return route(request);
  };
}

export function worshipRoute(
  handler: WorshipHandler,
  options: { write?: boolean } = {},
) {
  const wrapped: PartnerHandler = async (request, actor) => {
    if (!actor) {
      return json(
        { error: { code: "unauthenticated", message: "Sign in to continue." } },
        401,
      );
    }
    try {
      if (options.write && request.method !== "GET") {
        await enforceAuthRateLimit(request, "worship_write", {
          subject: actor.user.id,
        });
      }
      return await handler(request, actor);
    } catch (error) {
      if (error instanceof WorshipDataError) {
        return json(
          { error: { code: error.code, message: error.message } },
          error.status,
        );
      }
      throw error;
    }
  };
  const route = partnerRoute(wrapped, {
    auth: true,
    write: options.write,
    authorize: requireWorshipModule,
  });
  return withWorshipEnabled(route);
}

/**
 * The New Song planner's routes.
 *
 * The feature switch is checked HERE, in the API, not only where the tab is
 * drawn. Section 4's review found the reverse of this: `proxy.ts` matches
 * `/partner/:path*`, so a closed page still had a wide-open API behind it and
 * `curl` walked straight past the door. A route that serves a feature has to
 * refuse for itself.
 */
export function songPlannerRoute(
  handler: WorshipHandler,
  options: { write?: boolean } = {},
) {
  const route = worshipRoute(handler, options);
  return async (request: NextRequest): Promise<NextResponse> => {
    if (!isSongPlannerEnabled()) return worshipDisabledResponse();
    return route(request);
  };
}
