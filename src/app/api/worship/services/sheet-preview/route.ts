import { bodyObject, json } from "@/lib/partner/http";
import { requireRecentPasskey } from "@/lib/partner/reauth";
import { worshipRoute } from "@/lib/worship/http";
import { previewGeneratedWorshipServiceSheetRows } from "@/lib/worship/service";

export const dynamic = "force-dynamic";

export const POST = worshipRoute(async (request, actor) => {
  await requireRecentPasskey(actor, "previewing generated services for the Sheet");
  return json(
    await previewGeneratedWorshipServiceSheetRows(
      actor,
      await bodyObject(request),
    ),
  );
}, { write: true });
