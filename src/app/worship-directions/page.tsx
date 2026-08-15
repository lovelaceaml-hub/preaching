import type { Metadata } from "next";
import { WorshipDirectionGallery } from "@/components/worship/design/WorshipDirectionGallery";
import { assertPreviewRouteAvailable } from "@/lib/preview-routes";

export const metadata: Metadata = {
  title: "Worship Duty — Design Directions",
  description: "Three fictional, interactive design directions for the LV Zion Worship Duty workspace.",
  robots: { index: false, follow: false },
};

export default async function WorshipDirectionsPage() {
  await assertPreviewRouteAvailable();
  return <WorshipDirectionGallery />;
}
