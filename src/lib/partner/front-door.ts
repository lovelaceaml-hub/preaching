import type { NextResponse } from "next/server";

import { json } from "./http";
import { isPublicDemoMode } from "@/lib/public-demo";

/**
 * Whether the public request-access door is open.
 *
 * It opens exactly when public demo mode ends — the go-live flip in Section 10
 * of the launch-completion plan — because approving a request mails an
 * invitation, and an invitation cannot be accepted while `/worship/join` is
 * still redirected. Opening the form earlier would only collect real members
 * into a queue nothing could finish.
 *
 * `proxy.ts` redirects the PAGES. This is the other half: an API route is not
 * covered by that matcher, and a route that does not refuse for itself is a
 * door the proxy only believes it has shut.
 */
export function isFrontDoorOpen(): boolean {
  return !isPublicDemoMode();
}

/** A 404 while the front door is shut, or null when it is open. */
export function frontDoorClosedResponse(): NextResponse | null {
  if (isFrontDoorOpen()) return null;
  return json(
    { error: { code: "not_found", message: "Resource not found." } },
    404,
  );
}
