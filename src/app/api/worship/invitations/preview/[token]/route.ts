import { json, partnerRoute } from "@/lib/partner/http";
import { enforceAuthRateLimit } from "@/lib/partner/rate-limit";
import { withWorshipEnabled } from "@/lib/worship/http";
import { previewWorshipInvitation } from "@/lib/worship/invitations";

export const dynamic = "force-dynamic";

export const GET = withWorshipEnabled(partnerRoute(async (request, actor) => {
  const token = request.nextUrl.pathname.split("/").at(-1) ?? "";
  await enforceAuthRateLimit(request, "worship_invite_preview", {
    subject: token,
  });
  const result = await previewWorshipInvitation(token);
  return json({ ...result, authenticated: Boolean(actor) });
}));
