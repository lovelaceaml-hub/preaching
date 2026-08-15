import type { Metadata } from "next";

import { PartnerPreviewApp } from "@/components/partner/preview/PartnerPreviewApp";
import { assertPreviewRouteAvailable } from "@/lib/preview-routes";
import { sampleWeek } from "@/lib/partner/preview/sample-week";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Sample Week Command Board | Preaching Companion",
  description: "A fictional, local-only preview of the Preaching Companion scheduling workspace.",
};

export default async function PartnerPreviewPage() {
  await assertPreviewRouteAvailable();
  return <PartnerPreviewApp week={sampleWeek()} />;
}
