import type { Metadata } from "next";

import { PartnerPreviewApp } from "@/components/partner/preview/PartnerPreviewApp";

export const metadata: Metadata = {
  title: "Sample Week Command Board | Preaching Companion",
  description: "A fictional, local-only preview of the Preaching Companion scheduling workspace.",
};

export default function PartnerPreviewPage() {
  return <PartnerPreviewApp />;
}
