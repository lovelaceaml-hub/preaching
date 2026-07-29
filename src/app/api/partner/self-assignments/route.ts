import { bodyObject, json, partnerRoute, requireRouteActor } from "@/lib/partner/http";
import { enforceAuthRateLimit } from "@/lib/partner/rate-limit";
import { createSelfAssignment } from "@/lib/partner/service";

export const dynamic = "force-dynamic";

export const POST = partnerRoute(async (req, nullableActor) => {
  const actor = requireRouteActor(nullableActor);
  const body = await bodyObject(req);
  if (typeof body.partnerUsername === "string" && body.partnerUsername.trim()) {
    await enforceAuthRateLimit(req, "partner_lookup", { subject: actor.user.id });
  }
  return json(
    await createSelfAssignment(actor, body),
    201,
  );
}, { auth: true, write: true });
