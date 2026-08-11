import { json } from "@/lib/partner/http";
import { worshipRoute } from "@/lib/worship/http";
import { enqueueWorshipTestAlert } from "@/lib/worship/member-settings";

export const dynamic = "force-dynamic";

export const POST = worshipRoute(async (_request, actor) =>
  json(await enqueueWorshipTestAlert(actor), 202), { write: true });
