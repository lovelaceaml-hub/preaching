import { bodyObject, json } from "@/lib/partner/http";
import { requireRecentPasskey } from "@/lib/partner/reauth";
import { worshipRoute } from "@/lib/worship/http";
import { createStandardWorshipServiceDrafts } from "@/lib/worship/service";

export const dynamic = "force-dynamic";

export const POST = worshipRoute(async (request, actor) => {
  await requireRecentPasskey(actor, "generating worship service drafts");
  return json(
    await createStandardWorshipServiceDrafts(
      actor,
      await bodyObject(request),
    ),
    201,
  );
}, { write: true });
