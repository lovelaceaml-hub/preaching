import type { NextRequest } from "next/server";
import { setAccountPassword } from "@/lib/partner/account-password";
import {
  bodyObject,
  json,
  partnerRoute,
  requireRouteActor,
} from "@/lib/partner/http";
import { enforceAuthRateLimit, recordAuthOutcome } from "@/lib/partner/rate-limit";
import { PartnerError } from "@/lib/partner/types";

export const dynamic = "force-dynamic";

/** A signed-in member sets or replaces their own password. */
export const POST = partnerRoute(async (request: NextRequest, actor) => {
  const routeActor = requireRouteActor(actor);
  const input = await bodyObject(request);
  await enforceAuthRateLimit(request, "password_setup", {
    subject: routeActor.user.id,
  });
  try {
    const result = await setAccountPassword(routeActor, input);
    await recordAuthOutcome(request, "password_setup", "password_setup_succeeded", {
      succeeded: true,
      userId: routeActor.user.id,
      subject: routeActor.user.id,
    });
    return json(result, 201);
  } catch (error) {
    await recordAuthOutcome(
      request,
      "password_setup",
      error instanceof PartnerError ? error.code : "password_setup_failed",
      { succeeded: false, userId: routeActor.user.id, subject: routeActor.user.id },
    );
    throw error;
  }
}, { auth: true, write: true });
