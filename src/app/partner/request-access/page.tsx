import type { Metadata } from "next";

import { RequestAccessForm } from "@/components/partner/RequestAccessForm";
import { accessRequestDepartments } from "@/lib/partner/access-requests";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Request access",
  description: "Ask your department coordinator to set up your LV Zion account.",
  robots: { index: false, follow: false },
};

/**
 * The cold entry point.
 *
 * Rendered on the server purely to hand the form the list of department names —
 * which is what is printed on the service programme, and says nothing about who
 * is in them. No public API has to exist for it, and the page shows nothing
 * else that is not already on the church noticeboard.
 */
export default async function RequestAccessPage() {
  const departments = await accessRequestDepartments();
  return <RequestAccessForm departments={departments} />;
}
