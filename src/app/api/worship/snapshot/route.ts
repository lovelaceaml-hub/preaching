import { json } from "@/lib/partner/http";
import { getWorshipSnapshot } from "@/lib/worship/db";
import { worshipRoute } from "@/lib/worship/http";

export const dynamic = "force-dynamic";

export const GET = worshipRoute(async (request, actor) => {
  const fromDate = request.nextUrl.searchParams.get("from") ?? undefined;
  const throughDate = request.nextUrl.searchParams.get("through") ?? undefined;
  return json(
    await getWorshipSnapshot(actor.user.id, { fromDate, throughDate }),
  );
});
