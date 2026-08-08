import { reviewAccessRequest } from "@/lib/partner/access-requests";
import { bodyObject, json } from "@/lib/partner/http";
import { worshipRoute } from "@/lib/worship/http";


export const dynamic = "force-dynamic";

/**
 * Approve or decline one access request.
 *
 * Approving creates a real invitation and mails it to a confirmed address, so
 * it carries the same step-up as creating an invitation by hand does.
 */
export const POST = worshipRoute(async (request, actor) => {
  const id = request.nextUrl.pathname.split("/").at(-2);
  return json(await reviewAccessRequest(actor, id, await bodyObject(request)));
}, { write: true });
