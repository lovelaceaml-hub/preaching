import { json } from "@/lib/partner/http";
import { getWorshipCoordinatorReadiness } from "@/lib/worship/coordinator-readiness";
import { worshipRoute } from "@/lib/worship/http";

export const dynamic = "force-dynamic";

export const GET = worshipRoute(async (_request, actor) =>
  json(await getWorshipCoordinatorReadiness(actor)));
