import type { NextRequest } from "next/server";
import { setRecoveryEmailForAccount } from "@/lib/partner/email-auth";
import {
  bodyObject,
  json,
  partnerRoute,
  requireRouteActor,
} from "@/lib/partner/http";
import { enforceAuthRateLimit } from "@/lib/partner/rate-limit";

export const dynamic = "force-dynamic";

/**
 * An administrator attaches a recovery address to an account that cannot
 * confirm one itself — the case this exists for is the LV Zion backup
 * administrator, which was created with no PIN, no passkey, and no way in.
 *
 * The service layer requires an active app administrator and audits the change
 * by name.
 */
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  return partnerRoute(async (innerRequest, actor) => {
    const routeActor = requireRouteActor(actor);
    const input = await bodyObject(innerRequest);
    await enforceAuthRateLimit(innerRequest, "email_change", {
      subject: routeActor.user.id,
    });
    return json(
      await setRecoveryEmailForAccount(routeActor, { ...input, userId: id }),
    );
  }, { auth: true, write: true })(request);
}
