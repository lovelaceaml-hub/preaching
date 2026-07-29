import type { NextRequest } from "next/server";
import { json, partnerRoute } from "@/lib/partner/http";
import { reusableJoinApplicationStatus } from "@/lib/partner/join-link-service";

export const dynamic = "force-dynamic";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ receipt: string }> },
) {
  const { receipt } = await context.params;
  return partnerRoute(async () => {
    return json(await reusableJoinApplicationStatus(receipt));
  }, { loadActor: false })(req);
}
