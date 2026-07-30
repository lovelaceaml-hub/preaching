import { bodyObject, json } from "@/lib/partner/http";
import { requireRecentPasskey } from "@/lib/partner/reauth";
import { worshipRoute } from "@/lib/worship/http";
import { writeGeneratedWorshipServiceSheetRows } from "@/lib/worship/service";

export const dynamic = "force-dynamic";

export const POST = worshipRoute(async (request, actor) => {
  await requireRecentPasskey(actor, "writing reviewed services to the Sheet");
  return json(
    await writeGeneratedWorshipServiceSheetRows(
      actor,
      await bodyObject(request),
    ),
  );
}, { write: true });
