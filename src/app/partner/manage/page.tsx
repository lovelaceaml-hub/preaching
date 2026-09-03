import { redirect } from "next/navigation";
import { canonicalManagementPath } from "@/lib/partner/navigation";

type LegacySearchParams = Promise<Record<string, string | string[] | undefined>>;

/** Keep old bookmarks working without rendering the old route. */
export default async function PartnerManagementPage({
  searchParams,
}: {
  searchParams?: LegacySearchParams;
}) {
  redirect(canonicalManagementPath(searchParams ? await searchParams : {}));
}
