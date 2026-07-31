import { json } from "@/lib/partner/http";
import type { NextRequest } from "next/server";
import { requireRecentPasskey } from "@/lib/partner/reauth";
import { archiveWorshipAccommodation } from "@/lib/worship/db";
import { worshipRoute } from "@/lib/worship/http";
import { WorshipDataError } from "@/lib/worship/types";

export const dynamic = "force-dynamic";

function accommodationId(value: string): string {
  if (!/^[a-z]+_[a-f0-9]{32}$/.test(value)) {
    throw new WorshipDataError(
      "invalid_request",
      "Invalid accommodation.",
    );
  }
  return value;
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ accommodationId: string }> },
) {
  const { accommodationId: rawId } = await context.params;
  return worshipRoute(async (innerRequest, actor) => {
    await requireRecentPasskey(actor, "archiving this accommodation");
    const authorizationDepartmentId =
      innerRequest.nextUrl.searchParams.get("authorizationDepartmentId");
    if (
      authorizationDepartmentId &&
      !/^[a-z]+_[a-f0-9]{32}$/.test(authorizationDepartmentId)
    ) {
      throw new WorshipDataError(
        "invalid_request",
        "Invalid authorizing department.",
      );
    }
    return json(
      await archiveWorshipAccommodation({
        id: accommodationId(rawId),
        actorUserId: actor.user.id,
        authorizationDepartmentId,
      }),
    );
  }, { write: true })(request);
}
