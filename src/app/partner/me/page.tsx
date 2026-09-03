import { redirect } from "next/navigation";
import { canonicalAccountPath } from "@/lib/partner/navigation";

type LegacySearchParams = Promise<Record<string, string | string[] | undefined>>;

/** Keep old bookmarks working without rendering the old route. */
export default async function PartnerProfilePage({
  searchParams,
}: {
  searchParams?: LegacySearchParams;
}) {
  redirect(canonicalAccountPath(searchParams ? await searchParams : {}));
}
