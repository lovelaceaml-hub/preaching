import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { NextRequest } from "next/server";
import { privatePilotActorForRequest } from "@/lib/partner/private-pilot";

export const dynamic = "force-dynamic";

/**
 * The old sign-in address. Every emailed link, bookmark, and QR code that ever
 * said /partner/access keeps working — it hands over to the neutral /signin,
 * carrying the returnTo along.
 *
 * Anthony's local private pilot is the one exception. It never holds a
 * session cookie, so /signin's cookie-only check would show him a sign-in
 * form. Checked here the same way /worship-test does it: fail-closed unless
 * the request is loopback (or a trusted Tailscale host), SQLite is in use,
 * the explicit switch is on, and Vercel is absent or non-production. When it
 * is granted, the pilot always lands on /partner, ignoring returnTo, so a
 * returnTo of /partner/access itself can never loop back to /signin.
 */
export default async function PartnerAccessRedirect({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const returnTo = typeof params.returnTo === "string" ? params.returnTo : "";

  const requestHeaders = await headers();
  const host = requestHeaders.get("host") ?? "127.0.0.1";
  const protocol = requestHeaders.get("x-forwarded-proto") ?? "http";
  const localRequest = new NextRequest(`${protocol}://${host}/partner/access`, {
    headers: requestHeaders,
  });
  const pilotActor = await privatePilotActorForRequest(localRequest).catch(() => null);
  if (pilotActor) redirect("/partner");

  redirect(
    returnTo ? `/signin?returnTo=${encodeURIComponent(returnTo)}` : "/signin",
  );
}
