import { bodyObject, json } from "@/lib/partner/http";
import { worshipRoute } from "@/lib/worship/http";
import { applyCanonicalWorshipSheetImport } from "@/lib/worship/service";

export const dynamic = "force-dynamic";

export const POST = worshipRoute(async (request, actor) => {
  return json(
    await applyCanonicalWorshipSheetImport(actor, await bodyObject(request)),
  );
}, { write: true });
