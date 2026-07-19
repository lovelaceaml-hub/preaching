import type { NextRequest } from "next/server";
import { bodyObject, json, partnerRoute, setPartnerSessionCookie } from "@/lib/partner/http";
import { acceptInvitation } from "@/lib/partner/service";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest, context: { params: Promise<{ key: string }> }) {
  const { key } = await context.params;
  return partnerRoute(async (request) => {
    const result = await acceptInvitation(key, await bodyObject(request));
    const response = json({ membership: result.membership, placement: result.placement }, 201);
    setPartnerSessionCookie(response, result.session.token, result.session.expiresAt);
    return response;
  }, { write: true })(req);
}
