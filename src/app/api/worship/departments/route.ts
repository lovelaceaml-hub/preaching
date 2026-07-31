import { bodyObject, json } from "@/lib/partner/http";
import { requireRecentPasskey } from "@/lib/partner/reauth";
import { worshipRoute } from "@/lib/worship/http";
import { createWorshipDepartment } from "@/lib/worship/service";

export const dynamic = "force-dynamic";

export const POST = worshipRoute(async (request, actor) => {
  await requireRecentPasskey(actor, "creating this worship department");
  return json(
    await createWorshipDepartment(actor, await bodyObject(request)),
    201,
  );
}, { write: true });
