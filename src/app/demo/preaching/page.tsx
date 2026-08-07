import type { Metadata } from "next";
import { PartnerPreviewApp } from "@/components/partner/preview/PartnerPreviewApp";
import { sampleWeek } from "@/lib/partner/preview/sample-week";

export const metadata: Metadata = {
  title: "Preaching — Not Released Yet Demo",
  description: "A sample-data-only demonstration of the LV Zion Preaching app.",
  robots: { index: false, follow: false },
};

/**
 * `force-dynamic` so the sample week is worked out per request. Statically
 * rendered once at build time, the demo would freeze on whatever week the last
 * deploy happened to fall in — which is how it came to be offering "July 20–23"
 * in August.
 */
export const dynamic = "force-dynamic";

export default function PreachingDemoPage() {
  return <PartnerPreviewApp publicDemo week={sampleWeek()} />;
}
