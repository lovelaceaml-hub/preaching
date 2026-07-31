import { bodyObject, json } from "@/lib/partner/http";
import { requireRecentPasskey } from "@/lib/partner/reauth";
import { worshipRoute } from "@/lib/worship/http";
import { applyCanonicalWorshipSheetImport } from "@/lib/worship/service";

export const dynamic = "force-dynamic";

export const POST = worshipRoute(async (request, actor) => {
  await requireRecentPasskey(actor, "applying the master Worship Sheet import");
  return json(
    await applyCanonicalWorshipSheetImport(actor, await bodyObject(request)),
  );
}, { write: true });
