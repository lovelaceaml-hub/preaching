import { bodyObject, json } from "@/lib/partner/http";
import { worshipRoute } from "@/lib/worship/http";
import { requestWorshipUnavailabilityOverride } from "@/lib/worship/service";

export const dynamic = "force-dynamic";

export const POST = worshipRoute(async (request, actor) => {
  return json(
    await requestWorshipUnavailabilityOverride(
      actor,
      await bodyObject(request),
    ),
    201,
  );
}, { write: true });
