import type { NextRequest } from "next/server";

import { bodyObject, json } from "@/lib/partner/http";
import {
  editWorshipAuthoredService,
  getWorshipAuthoredService,
  publishWorshipAuthoredService,
  rollbackWorshipAuthoredService,
} from "@/lib/worship/authoring";
import { worshipAuthoringRoute } from "@/lib/worship/http";
import { WorshipDataError } from "@/lib/worship/types";

export const dynamic = "force-dynamic";

/**
 * One authored service: read it with its version history and audit trail,
 * edit it, publish it, or roll it back to an earlier revision.
 *
 * The path parameter is resolved before the wrapper runs, but the wrapper
 * still refuses with 404 before any domain call while the authoring flag is
 * off, so an id in the URL reveals nothing about whether that service exists.
 */
export async function GET(
  request: NextRequest,
  context: { params: Promise<{ serviceId: string }> },
) {
  const { serviceId } = await context.params;
  return worshipAuthoringRoute(async (_innerRequest, actor) => {
    return json(await getWorshipAuthoredService(actor, serviceId));
  })(request);
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ serviceId: string }> },
) {
  const { serviceId } = await context.params;
  return worshipAuthoringRoute(async (innerRequest, actor) => {
    const result = await editWorshipAuthoredService(
      actor,
      serviceId,
      await bodyObject(innerRequest),
      innerRequest.headers.get("idempotency-key"),
    );
    const response = json(result.body, result.status);
    if (result.replay) response.headers.set("X-Idempotent-Replay", "1");
    return response;
  }, { write: true })(request);
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ serviceId: string }> },
) {
  const { serviceId } = await context.params;
  return worshipAuthoringRoute(async (innerRequest, actor) => {
    const body = await bodyObject(innerRequest);
    const action = typeof body.action === "string" ? body.action : "";
    const key = innerRequest.headers.get("idempotency-key");
    if (action !== "publish" && action !== "rollback") {
      throw new WorshipDataError("invalid_request", "Choose publish or rollback.", 400);
    }
    const result =
      action === "publish"
        ? await publishWorshipAuthoredService(actor, serviceId, body, key)
        : await rollbackWorshipAuthoredService(actor, serviceId, body, key);
    const response = json(result.body, result.status);
    if (result.replay) response.headers.set("X-Idempotent-Replay", "1");
    return response;
  }, { write: true })(request);
}
