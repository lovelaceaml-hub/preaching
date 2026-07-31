import { bodyObject, json, partnerRoute } from "@/lib/partner/http";
import { enforceAuthRateLimit } from "@/lib/partner/rate-limit";
import { withWorshipEnabled } from "@/lib/worship/http";
import { previewWorshipInvitation } from "@/lib/worship/invitations";

export const dynamic = "force-dynamic";

export const POST = withWorshipEnabled(partnerRoute(async (request, actor) => {
  const body = await bodyObject(request);
  const token = typeof body.token === "string" ? body.token : "";
  await enforceAuthRateLimit(request, "worship_invite_preview", {
    subject: token,
  });
  const result = await previewWorshipInvitation(token);
  return json({ ...result, authenticated: Boolean(actor) });
}, { write: true }));
