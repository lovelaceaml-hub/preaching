import type { NextRequest } from "next/server";
import { bodyObject, json, partnerRoute } from "@/lib/partner/http";
import {
  applyThroughReusableJoinLink,
  previewReusableJoinLink,
} from "@/lib/partner/join-link-service";
import { enforceAuthRateLimit } from "@/lib/partner/rate-limit";

export const dynamic = "force-dynamic";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ token: string }> },
) {
  const { token } = await context.params;
  return partnerRoute(async () => {
    return json(await previewReusableJoinLink(token));
  }, { loadActor: false })(req);
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ token: string }> },
) {
  const { token } = await context.params;
  return partnerRoute(async (request) => {
    await enforceAuthRateLimit(request, "join_application", { subject: token });
    return json(
      await applyThroughReusableJoinLink(token, await bodyObject(request)),
      201,
    );
  }, { write: true, loadActor: false })(req);
}
