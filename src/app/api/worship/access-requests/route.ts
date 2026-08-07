import { json } from "@/lib/partner/http";
import { listAccessRequests } from "@/lib/partner/access-requests";
import { worshipRoute } from "@/lib/worship/http";

export const dynamic = "force-dynamic";

/**
 * The reviewer's queue for one department. Coordinators of that department and
 * app administrators only; the service re-checks, this is not the gate.
 *
 * Masked addresses only — approving mails the invitation itself, so no
 * coordinator ever needs to read a member's real address.
 */
export const GET = worshipRoute(async (request, actor) => {
  const departmentId = request.nextUrl.searchParams.get("departmentId");
  return json(await listAccessRequests(actor, departmentId));
});
