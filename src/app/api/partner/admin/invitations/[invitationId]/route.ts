import { NextRequest } from "next/server";
import { json, partnerAdminRoute } from "@/lib/partner/http";
import { getAdminInvitation } from "@/lib/partner/admin-invitations";

export const dynamic = "force-dynamic";

function invitationIdFromPath(request: NextRequest): string {
  const parts = request.nextUrl.pathname.split("/").filter(Boolean);
  try {
    return decodeURIComponent(parts[parts.indexOf("invitations") + 1] ?? "");
  } catch {
    return "";
  }
}

export const GET = partnerAdminRoute(async (request) => {
  return json(await getAdminInvitation(invitationIdFromPath(request)));
});
