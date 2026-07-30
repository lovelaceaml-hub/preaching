import { json } from "@/lib/partner/http";
import { worshipRoute } from "@/lib/worship/http";
import { revokeWorshipInvitation } from "@/lib/worship/invitations";

import { requireWorshipPrivilegedStepUp } from "../../../_route-security";

export const dynamic = "force-dynamic";

export const POST = worshipRoute(async (request, actor) => {
  await requireWorshipPrivilegedStepUp(actor, "revoking this Worship invitation");
  const invitationId = request.nextUrl.pathname.split("/").at(-2) ?? "";
  return json(await revokeWorshipInvitation(actor, invitationId));
}, { write: true });
