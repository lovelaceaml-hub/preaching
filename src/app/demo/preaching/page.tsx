import type { Metadata } from "next";
import { PartnerPreviewApp } from "@/components/partner/preview/PartnerPreviewApp";

export const metadata: Metadata = {
  title: "Preaching — Not Released Yet Demo",
  description: "A sample-data-only demonstration of the LV Zion Preaching app.",
  robots: { index: false, follow: false },
};

export default function PreachingDemoPage() {
  return <PartnerPreviewApp publicDemo />;
}
