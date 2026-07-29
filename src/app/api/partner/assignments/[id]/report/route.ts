import type { NextRequest } from "next/server";
import { bodyObject, json, partnerRoute, requireRouteActor } from "@/lib/partner/http";
import {
  completeAssignmentReport,
  getAssignmentReport,
  openAssignmentReport,
} from "@/lib/partner/ministry-service";

export const dynamic = "force-dynamic";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  return partnerRoute(async (_request, nullableActor) => {
    return json(await getAssignmentReport(requireRouteActor(nullableActor), id));
  }, { auth: true })(req);
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  return partnerRoute(async (_request, nullableActor) => {
    return json(await openAssignmentReport(requireRouteActor(nullableActor), id), 201);
  }, { auth: true, write: true })(req);
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  return partnerRoute(async (request, nullableActor) => {
    return json(
      await completeAssignmentReport(
        requireRouteActor(nullableActor),
        id,
        await bodyObject(request),
      ),
    );
  }, { auth: true, write: true })(req);
}
