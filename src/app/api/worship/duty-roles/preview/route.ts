import { json } from "@/lib/partner/http";
import { worshipRoute } from "@/lib/worship/http";
import { previewWorshipDutyRoleColumn } from "@/lib/worship/service";
import { WorshipDataError } from "@/lib/worship/types";

export const dynamic = "force-dynamic";

export const GET = worshipRoute(async (request, actor) => {
  const departmentId = request.nextUrl.searchParams.get("departmentId");
  if (!departmentId) {
    throw new WorshipDataError(
      "invalid_request",
      "Choose a department before previewing the role column.",
    );
  }
  return json(await previewWorshipDutyRoleColumn(actor, departmentId));
});
