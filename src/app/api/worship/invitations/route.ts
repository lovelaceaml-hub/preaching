import { bodyObject, json } from "@/lib/partner/http";
import { worshipRoute } from "@/lib/worship/http";
import {
  createWorshipInvitation,
  listWorshipInvitations,
} from "@/lib/worship/invitations";

import { requireWorshipPrivilegedStepUp } from "../_route-security";

export const dynamic = "force-dynamic";

export const GET = worshipRoute(async (request, actor) => {
  const departmentId = request.nextUrl.searchParams.get("departmentId");
  return json(await listWorshipInvitations(actor, departmentId));
});

export const POST = worshipRoute(async (request, actor) => {
  await requireWorshipPrivilegedStepUp(actor, "inviting this Worship account");
  const body = await bodyObject(request);
  return json(await createWorshipInvitation(actor, body), 201);
}, { write: true });
