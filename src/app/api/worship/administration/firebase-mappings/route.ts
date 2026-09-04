import type { NextRequest, NextResponse } from "next/server";

import { bodyObject, json } from "@/lib/partner/http";
import { worshipRoute, type WorshipHandler } from "@/lib/worship/http";
import {
  getWorshipFirebaseReconciliation,
  matchWorshipFirebaseNamesToRoster,
  resolveWorshipFirebaseMapping,
  revokeWorshipFirebaseMapping,
  type ResolveWorshipFirebaseMappingInput,
  type RevokeWorshipFirebaseMappingInput,
} from "@/lib/worship/reconciliation";
import { WorshipDataError } from "@/lib/worship/types";

export const dynamic = "force-dynamic";

/**
 * Ensures every response, including 401 unauthenticated and 403 forbidden,
 * carries private, no-store cache control headers.
 */
function reconciliationRoute(
  handler: WorshipHandler,
  options: { write?: boolean } = {},
) {
  const route = worshipRoute(handler, options);
  return async (request: NextRequest): Promise<NextResponse> => {
    const response = await route(request);
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  };
}

export const GET = reconciliationRoute(async (_request, actor) => {
  return json(await getWorshipFirebaseReconciliation(actor));
});

export const POST = reconciliationRoute(
  async (request, actor) => {
    const body = await bodyObject(request);
    const action = typeof body.action === "string" ? body.action : "";
    if (action === "match_all") {
      return json(await matchWorshipFirebaseNamesToRoster(actor));
    }
    if (action === "resolve") {
      return json(
        await resolveWorshipFirebaseMapping(
          actor,
          body as unknown as ResolveWorshipFirebaseMappingInput,
        ),
      );
    }
    if (action === "revoke") {
      return json(
        await revokeWorshipFirebaseMapping(
          actor,
          body as unknown as RevokeWorshipFirebaseMappingInput,
        ),
      );
    }
    throw new WorshipDataError(
      "invalid_request",
      "Choose match_all, resolve, or revoke.",
      400,
    );
  },
  { write: true },
);
