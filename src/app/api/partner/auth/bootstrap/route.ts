import { NextRequest } from "next/server";
import { bodyObject, json, partnerRoute, setPartnerEnrollmentCookie } from "@/lib/partner/http";
import { bootstrapAdmin } from "@/lib/partner/service";
import { safeEqual } from "@/lib/partner/crypto";
import { PartnerError } from "@/lib/partner/types";
import { enforceAuthRateLimit } from "@/lib/partner/rate-limit";

export const dynamic = "force-dynamic";

export const POST = partnerRoute(async (req: NextRequest) => {
  await enforceAuthRateLimit(req, "bootstrap");
  const input = await bodyObject(req);
  const configured = process.env.ADMIN_PASSCODE;
  const supplied = typeof input.passcode === "string" ? input.passcode : "";
  if (!configured || !safeEqual(configured, supplied)) {
    throw new PartnerError("invalid_credentials", "The passcode was not accepted.", 403);
  }
  const result = await bootstrapAdmin(input.displayName);
  const response = json({ enrollmentRequired: true });
  setPartnerEnrollmentCookie(
    response,
    result.enrollment.token,
    result.enrollment.expiresAt,
  );
  return response;
}, { write: true, loadActor: false });
