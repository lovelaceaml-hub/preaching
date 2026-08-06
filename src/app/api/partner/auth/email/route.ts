import type { NextRequest } from "next/server";
import {
  accountEmailStatus,
  removeAccountEmail,
  requestAccountEmailChange,
} from "@/lib/partner/email-auth";
import {
  bodyObject,
  json,
  partnerRoute,
  requireRouteActor,
} from "@/lib/partner/http";
import { enforceAuthRateLimit, recordAuthOutcome } from "@/lib/partner/rate-limit";
import { PartnerError } from "@/lib/partner/types";

export const dynamic = "force-dynamic";

/** What the member's own account currently has: address, password, pending link. */
export const GET = partnerRoute(async (_request: NextRequest, actor) => {
  return json(await accountEmailStatus(requireRouteActor(actor)));
}, { auth: true });

/** Starts a change of the member's own address. Nothing is stored until the
 *  link in that address is opened. */
export const POST = partnerRoute(async (request: NextRequest, actor) => {
  const routeActor = requireRouteActor(actor);
  const input = await bodyObject(request);
  await enforceAuthRateLimit(request, "email_change", { subject: routeActor.user.id });
  try {
    const result = await requestAccountEmailChange(routeActor, input);
    await recordAuthOutcome(request, "email_change", "email_change_requested", {
      succeeded: true,
      userId: routeActor.user.id,
      subject: routeActor.user.id,
    });
    return json(result, 202);
  } catch (error) {
    await recordAuthOutcome(
      request,
      "email_change",
      error instanceof PartnerError ? error.code : "email_change_failed",
      { succeeded: false, userId: routeActor.user.id, subject: routeActor.user.id },
    );
    throw error;
  }
}, { auth: true, write: true });

export const DELETE = partnerRoute(async (request: NextRequest, actor) => {
  const routeActor = requireRouteActor(actor);
  await enforceAuthRateLimit(request, "email_change", { subject: routeActor.user.id });
  return json(await removeAccountEmail(routeActor));
}, { auth: true, write: true });
