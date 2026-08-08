import { bodyObject, json } from "@/lib/partner/http";
import { worshipRoute } from "@/lib/worship/http";
import { previewGeneratedWorshipServiceSheetRows } from "@/lib/worship/service";

export const dynamic = "force-dynamic";

export const POST = worshipRoute(async (request, actor) => {
  return json(
    await previewGeneratedWorshipServiceSheetRows(
      actor,
      await bodyObject(request),
    ),
  );
}, { write: true });
