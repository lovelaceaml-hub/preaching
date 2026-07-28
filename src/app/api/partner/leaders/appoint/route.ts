import { bodyObject, json, partnerRoute, requireRouteActor } from "@/lib/partner/http";
import { appointGroupLeader, appointUnitLeader } from "@/lib/partner/service";

export const dynamic = "force-dynamic";

export const POST = partnerRoute(async (req, nullableActor) => {
  const input = await bodyObject(req);
  const actor = requireRouteActor(nullableActor);
  return json(
    input.role === "unit_leader"
      ? await appointUnitLeader(actor, input)
      : await appointGroupLeader(actor, input),
    201,
  );
}, { auth: true, write: true });
