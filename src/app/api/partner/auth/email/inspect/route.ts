import type { NextRequest } from "next/server";
import { inspectEmailAuthToken } from "@/lib/partner/email-auth";
import { bodyObject, json, partnerRoute } from "@/lib/partner/http";
import { enforceAuthRateLimit } from "@/lib/partner/rate-limit";

export const dynamic = "force-dynamic";

/**
 * Reads an emailed link without spending it, so the landing page can say what
 * the link does before the member commits to it.
 *
 * POST rather than GET, and the token in the body rather than the path, so the
 * token never reaches a server log, a browser history entry, or a Referer
 * header — and so a mail scanner that follows the link cannot spend it.
 */
export const POST = partnerRoute(async (request: NextRequest) => {
  const input = await bodyObject(request);
  await enforceAuthRateLimit(request, "email_link_consume");
  return json(await inspectEmailAuthToken(input.token));
}, { write: true, loadActor: false });
