import { bodyObject, json } from "@/lib/partner/http";
import {
  createWorshipAuthoredService,
  listWorshipAuthoredServices,
} from "@/lib/worship/authoring";
import { worshipAuthoringRoute } from "@/lib/worship/http";

export const dynamic = "force-dynamic";

/**
 * Section 8B service authoring.
 *
 * `worshipAuthoringRoute` refuses with 404 before any read while
 * LV_ZION_WORSHIP_AUTHORING_ENABLED is off, and stamps
 * `Cache-Control: private, no-store` on every answer including that 404.
 *
 * Authorization is the strongest existing Worship management capability,
 * `canManageOrganization` by way of `requireWorshipAdmin`, enforced inside the
 * service layer's own transaction rather than only at this edge.
 */
export const GET = worshipAuthoringRoute(async (_request, actor) => {
  return json(await listWorshipAuthoredServices(actor));
});

export const POST = worshipAuthoringRoute(async (request, actor) => {
  const result = await createWorshipAuthoredService(
    actor,
    await bodyObject(request),
    request.headers.get("idempotency-key"),
  );
  const response = json(result.body, result.status);
  if (result.replay) response.headers.set("X-Idempotent-Replay", "1");
  return response;
}, { write: true });
