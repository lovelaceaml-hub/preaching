import type { NextRequest, NextResponse } from "next/server";

import { partnerRoute, type PartnerHandler, json } from "@/lib/partner/http";
import { enforceAuthRateLimit } from "@/lib/partner/rate-limit";
import { PartnerError, type PartnerActor } from "@/lib/partner/types";

import {
  isRoomsDayOfEnhancementsEnabled,
  isRoomsMemberBookingEnabled,
  isRoomsPriorityWorkflowEnabled,
  isStudyRoomsEnabled,
} from "./flags";
import { RoomsDataError } from "./types";

export type RoomsHandler = (
  request: NextRequest,
  actor: PartnerActor,
) => Promise<NextResponse>;

function roomsUnavailable(): NextResponse {
  return json({ error: { code: "not_found", message: "Resource not found." } }, 404);
}

function roomsFeatureEnabled(
  feature: "memberBooking" | "priorityWorkflows" | "dayOfEnhancements" | "priorityWorkflowsOrDayOf" | undefined,
): boolean {
  if (!feature) return true;
  if (feature === "memberBooking") return isRoomsMemberBookingEnabled();
  if (feature === "priorityWorkflows") return isRoomsPriorityWorkflowEnabled();
  if (feature === "priorityWorkflowsOrDayOf") {
    return isRoomsPriorityWorkflowEnabled() || isRoomsDayOfEnhancementsEnabled();
  }
  return isRoomsDayOfEnhancementsEnabled();
}

export function requireRoomsModule(actor: PartnerActor): void {
  if (!actor.modules.rooms) {
    throw new PartnerError(
      "account_not_included",
      "Study Rooms isn’t on your account yet. Ask your coordinator to add you.",
      403,
    );
  }
}

export function withStudyRoomsEnabled(
  route: (request: NextRequest) => Promise<Response>,
) {
  return async (request: NextRequest): Promise<Response> => {
    if (!isStudyRoomsEnabled()) return roomsUnavailable();
    return route(request);
  };
}

export function roomsRoute(
  handler: RoomsHandler,
  options: {
    write?: boolean;
    requireIdempotency?: boolean;
    feature?: "memberBooking" | "priorityWorkflows" | "dayOfEnhancements" | "priorityWorkflowsOrDayOf";
  } = {},
) {
  const wrapped: PartnerHandler = async (request, actor) => {
    if (!actor) {
      return json({ error: { code: "unauthenticated", message: "Sign in to continue." } }, 401);
    }
    try {
      if (options.write && request.method !== "GET") {
        if (options.requireIdempotency !== false && !request.headers.get("idempotency-key")) {
          throw new RoomsDataError(
            "idempotency_key_required",
            "A retry key is required for this change.",
            400,
          );
        }
        await enforceAuthRateLimit(request, "rooms_write", { subject: actor.user.id });
      }
      return await handler(request, actor);
    } catch (error) {
      if (error instanceof RoomsDataError) {
        return json(
          {
            error: {
              code: error.code,
              message: error.message,
              ...(error.details ? { details: error.details } : {}),
            },
          },
          error.status,
        );
      }
      throw error;
    }
  };
  const authenticatedRoute = partnerRoute(wrapped, {
    auth: true,
    write: options.write,
    authorize: requireRoomsModule,
  });
  return withStudyRoomsEnabled(async (request) => {
    // Keep disabled child surfaces indistinguishable from missing routes even
    // for unsigned visitors; partnerRoute must not authenticate first.
    if (!roomsFeatureEnabled(options.feature)) return roomsUnavailable();
    return authenticatedRoute(request);
  });
}
