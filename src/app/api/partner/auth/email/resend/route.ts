import type { NextRequest } from "next/server";
import { holdPublicEmailResponseFloor, resendEmailVerification } from "@/lib/partner/email-auth";
import { accountEmailRateLimitSubject } from "@/lib/partner/email-identity";
import { bodyObject, json, partnerRoute } from "@/lib/partner/http";
import { enforceAuthRateLimit } from "@/lib/partner/rate-limit";

export const dynamic = "force-dynamic";

export const POST = partnerRoute(async (request: NextRequest) => {
  const startedAt = Date.now();
  try {
    const input = await bodyObject(request);
    await enforceAuthRateLimit(request, "email_verification_resend", {
      subject: accountEmailRateLimitSubject(input.email),
    });
    return json(await resendEmailVerification(input), 202);
  } finally {
    await holdPublicEmailResponseFloor(startedAt);
  }
}, { write: true, loadActor: false });
