import { bodyObject, json } from "@/lib/partner/http";
import {
  getWorshipAuthorityStatus,
  rollbackWorshipAuthority,
  transitionWorshipAuthority,
} from "@/lib/worship/authoring";
import { worshipAuthoringRoute } from "@/lib/worship/http";
import { WorshipDataError } from "@/lib/worship/types";

export const dynamic = "force-dynamic";

/**
 * The Firebase to Vercel cutover control.
 *
 * GET is the evidence surface: the authority row, the sync status the
 * transition will be judged against, the freshness window, and the recent
 * ledger rows including refusals. POST performs the move. Both are behind the
 * authoring flag and both are `private, no-store`.
 */
export const GET = worshipAuthoringRoute(async (_request, actor) => {
  return json(await getWorshipAuthorityStatus(actor));
});

export const POST = worshipAuthoringRoute(async (request, actor) => {
  const body = await bodyObject(request);
  const action = typeof body.action === "string" ? body.action : "";
  if (action === "transition_to_vercel") {
    return json(await transitionWorshipAuthority(actor, body));
  }
  if (action === "rollback_to_firebase") {
    return json(await rollbackWorshipAuthority(actor, body));
  }
  throw new WorshipDataError(
    "invalid_request",
    "Choose transition_to_vercel or rollback_to_firebase.",
    400,
  );
}, { write: true });
