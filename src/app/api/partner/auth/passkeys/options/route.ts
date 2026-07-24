import type { NextRequest } from "next/server";
import { json, partnerRoute } from "@/lib/partner/http";
import { authenticationOptions, webAuthnContext } from "@/lib/partner/passkeys";
import { enforceAuthRateLimit } from "@/lib/partner/rate-limit";

export const dynamic = "force-dynamic";

export const POST = partnerRoute(async (request: NextRequest) => {
  await enforceAuthRateLimit(request, "passkey_options");
  return json(await authenticationOptions(webAuthnContext(request.nextUrl.origin)));
}, { write: true });
