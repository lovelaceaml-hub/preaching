import { bodyObject, json } from "@/lib/partner/http";
import { requireRecentPasskey } from "@/lib/partner/reauth";
import { worshipRoute } from "@/lib/worship/http";
import { saveWorshipAssignmentDraft } from "@/lib/worship/service";

export const dynamic = "force-dynamic";

export const POST = worshipRoute(async (request, actor) => {
  await requireRecentPasskey(actor, "saving this worship assignment draft");
  return json(
    await saveWorshipAssignmentDraft(actor, await bodyObject(request)),
    201,
  );
}, { write: true });
