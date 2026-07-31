import { json } from "@/lib/partner/http";
import { requireRecentPasskey } from "@/lib/partner/reauth";
import { worshipRoute } from "@/lib/worship/http";
import { previewCanonicalWorshipSheetImport } from "@/lib/worship/service";

export const dynamic = "force-dynamic";

export const POST = worshipRoute(async (_request, actor) => {
  await requireRecentPasskey(actor, "previewing the master Worship Sheet import");
  return json(await previewCanonicalWorshipSheetImport(actor));
}, { write: true });
