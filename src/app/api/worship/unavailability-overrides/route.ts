import { bodyObject, json } from "@/lib/partner/http";
import { worshipRoute } from "@/lib/worship/http";
import { confirmWorshipUnavailabilityOverride } from "@/lib/worship/service";

export const dynamic = "force-dynamic";

export const POST = worshipRoute(async (request, actor) => {
  return json(
    await confirmWorshipUnavailabilityOverride(
      actor,
      await bodyObject(request),
    ),
    201,
  );
}, { write: true });
