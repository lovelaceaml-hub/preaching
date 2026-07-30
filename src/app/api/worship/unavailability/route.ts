import { bodyObject, json } from "@/lib/partner/http";
import { worshipRoute } from "@/lib/worship/http";
import {
  createWorshipUnavailability,
  listWorshipUnavailability,
} from "@/lib/worship/service";

export const dynamic = "force-dynamic";

export const GET = worshipRoute(async (request, actor) => {
  const departmentId = request.nextUrl.searchParams.get("departmentId") ?? "";
  return json(await listWorshipUnavailability(actor, departmentId));
});

export const POST = worshipRoute(async (request, actor) => {
  return json(
    await createWorshipUnavailability(actor, await bodyObject(request)),
    201,
  );
}, { write: true });
