import { bodyObject, json } from "@/lib/partner/http";
import { requireRecentPasskey } from "@/lib/partner/reauth";
import {
  listWorshipAccommodations,
  saveWorshipAccommodation,
} from "@/lib/worship/db";
import { worshipRoute } from "@/lib/worship/http";
import {
  WorshipDataError,
  type WorshipSensitivePayload,
} from "@/lib/worship/types";

export const dynamic = "force-dynamic";

function optionalId(value: unknown, field: string): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value !== "string" || !/^[a-z]+_[a-f0-9]{32}$/.test(value)) {
    throw new WorshipDataError("invalid_request", `Invalid ${field}.`);
  }
  return value;
}

function sensitivePayload(value: unknown): WorshipSensitivePayload {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new WorshipDataError(
      "invalid_accommodation",
      "Enter the accommodation details.",
    );
  }
  const source = value as Record<string, unknown>;
  const cleanText = (field: string, limit: number) => {
    const item = source[field];
    if (item === null || item === undefined || item === "") return undefined;
    if (typeof item !== "string" || item.trim().length > limit) {
      throw new WorshipDataError(
        "invalid_accommodation",
        `The ${field} field is too long.`,
      );
    }
    return item.trim();
  };
  const limitations = source.limitations;
  if (
    limitations !== undefined &&
    (!Array.isArray(limitations) ||
      limitations.length > 20 ||
      limitations.some(
        (item) => typeof item !== "string" || item.trim().length > 200,
      ))
  ) {
    throw new WorshipDataError(
      "invalid_accommodation",
      "Accommodation limitations are not valid.",
    );
  }
  return {
    summary: cleanText("summary", 500),
    details: cleanText("details", 2_000),
    coordinatorNotes: cleanText("coordinatorNotes", 2_000),
    memberRequest: cleanText("memberRequest", 2_000),
    limitations: Array.isArray(limitations)
      ? limitations.map((item) => String(item).trim()).filter(Boolean)
      : undefined,
  };
}

export const POST = worshipRoute(async (request, actor) => {
  const body = await bodyObject(request);
  const departmentId = optionalId(body.departmentId, "department");
  const subjectUserId = optionalId(body.subjectUserId, "member");
  const rosterEntryId = optionalId(body.rosterEntryId, "roster member");
  const isOwnGlobal =
    departmentId === null && subjectUserId === actor.user.id;
  if (!isOwnGlobal) {
    await requireRecentPasskey(actor, "saving this accommodation");
  }
  return json(
    await saveWorshipAccommodation({
      id: optionalId(body.id, "accommodation") ?? undefined,
      actorUserId: actor.user.id,
      departmentId,
      subjectUserId,
      rosterEntryId,
      authorizationDepartmentId: optionalId(
        body.authorizationDepartmentId,
        "authorizing department",
      ),
      payload: sensitivePayload(body.payload),
    }),
    201,
  );
}, { write: true });

export const GET = worshipRoute(async (request, actor) => {
  const subjectUserId = optionalId(
    request.nextUrl.searchParams.get("subjectUserId"),
    "member",
  );
  const rosterEntryId = optionalId(
    request.nextUrl.searchParams.get("rosterEntryId"),
    "roster member",
  );
  const departmentId = optionalId(
    request.nextUrl.searchParams.get("departmentId"),
    "department",
  );
  const authorizationDepartmentId = optionalId(
    request.nextUrl.searchParams.get("authorizationDepartmentId"),
    "authorizing department",
  );
  return json(
    await listWorshipAccommodations({
      actorUserId: actor.user.id,
      subjectUserId,
      rosterEntryId,
      departmentId,
      authorizationDepartmentId,
    }),
  );
});
