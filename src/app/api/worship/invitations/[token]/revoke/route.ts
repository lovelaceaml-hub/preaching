import { json } from "@/lib/partner/http";
import { worshipRoute } from "@/lib/worship/http";
import { revokeWorshipInvitation } from "@/lib/worship/invitations";


export const dynamic = "force-dynamic";

export const POST = worshipRoute(async (request, actor) => {
  const invitationId = request.nextUrl.pathname.split("/").at(-2) ?? "";
  return json(await revokeWorshipInvitation(actor, invitationId));
}, { write: true });
