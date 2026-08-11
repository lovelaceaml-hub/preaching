import { json } from "@/lib/partner/http";
import { worshipRoute } from "@/lib/worship/http";
import { listWorshipUsageDaily } from "@/lib/worship/administration";

export const dynamic = "force-dynamic";

export const GET = worshipRoute(async (_request, actor) =>
  json(await listWorshipUsageDaily(actor)));
