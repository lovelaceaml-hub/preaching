import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

/**
 * The old sign-in address. Every emailed link, bookmark, and QR code that ever
 * said /partner/access keeps working — it hands over to the neutral /signin,
 * carrying the returnTo along.
 */
export default async function PartnerAccessRedirect({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const returnTo = typeof params.returnTo === "string" ? params.returnTo : "";
  redirect(
    returnTo ? `/signin?returnTo=${encodeURIComponent(returnTo)}` : "/signin",
  );
}
