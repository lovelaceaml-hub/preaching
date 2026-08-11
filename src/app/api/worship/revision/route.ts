import { json } from "@/lib/partner/http";
import { worshipRoute } from "@/lib/worship/http";
import { getWorshipScheduleRevision } from "@/lib/worship/member-settings";

export const dynamic = "force-dynamic";

export const GET = worshipRoute(async (_request, actor) => {
  const response = json(await getWorshipScheduleRevision(actor));
  response.headers.set("Cache-Control", "private, no-store, max-age=0");
  return response;
});
