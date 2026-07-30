import type { NextRequest, NextResponse } from "next/server";

import {
  partnerRoute,
  type PartnerHandler,
  json,
} from "@/lib/partner/http";
import { enforceAuthRateLimit } from "@/lib/partner/rate-limit";
import type { PartnerActor } from "@/lib/partner/types";

import { isWorshipDisabled } from "./flags";
import { WorshipDataError } from "./types";

export type WorshipHandler = (
  request: NextRequest,
  actor: PartnerActor,
) => Promise<NextResponse>;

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
  });
  return async (request: NextRequest): Promise<NextResponse> => {
    if (isWorshipDisabled()) {
      return json(
        { error: { code: "not_found", message: "Resource not found." } },
        404,
      );
    }
    return route(request);
  };
}
