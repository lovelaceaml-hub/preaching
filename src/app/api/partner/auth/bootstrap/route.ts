import { NextRequest } from "next/server";
import { bodyObject, json, partnerRoute, setPartnerSessionCookie } from "@/lib/partner/http";
import { bootstrapAdmin, actorDto } from "@/lib/partner/service";
import { safeEqual } from "@/lib/partner/crypto";
import { PartnerError } from "@/lib/partner/types";

export const dynamic = "force-dynamic";

export const POST = partnerRoute(async (req: NextRequest) => {
  const input = await bodyObject(req);
  const configured = process.env.ADMIN_PASSCODE;
  const supplied = typeof input.passcode === "string" ? input.passcode : "";
  if (!configured || !safeEqual(configured, supplied)) {
    throw new PartnerError("invalid_credentials", "The passcode was not accepted.", 403);
  }
  const result = await bootstrapAdmin(input.displayName);
  const response = json(actorDto(result.actor));
  setPartnerSessionCookie(response, result.session.token, result.session.expiresAt);
  return response;
}, { write: true });
