import { bodyObject, json } from "@/lib/partner/http";
import { worshipRoute } from "@/lib/worship/http";
import { saveWorshipAssignmentDraft } from "@/lib/worship/service";

export const dynamic = "force-dynamic";

/**
 * Section 8B considered giving this route the same expectedRevision and
 * Idempotency-Key contract the new authoring routes carry, and left it alone.
 *
 * Two reasons, both about breaking what already works. `expectedRevision` in
 * that contract is one `worship_services.version`, and a draft is not scoped to
 * one service: an auto-balanced draft names up to 160 service ids in a single
 * call, so there is no single revision a caller could present. And the three
 * live callers (WorshipTimelineApp.tsx at lines 2199 and 2304, and
 * WorshipAccessPanel.tsx at line 389) send neither field today, so making
 * either mandatory would turn every existing Save into a 400 the moment this
 * deployed, while those components sit outside this unit's allowlist and could
 * not be updated in the same change.
 *
 * A per-service draft contract belongs with the authoring UI work, where the
 * caller and the route can move together.
 */

export const POST = worshipRoute(async (request, actor) => {
  return json(
    await saveWorshipAssignmentDraft(actor, await bodyObject(request)),
    201,
  );
}, { write: true });
