import type { Metadata } from "next";
import { RoomsDirectionGallery } from "@/components/rooms/design/RoomsDirectionGallery";
import { assertPreviewRouteAvailable } from "@/lib/preview-routes";

export const metadata: Metadata = {
  title: "Study Rooms — Design Directions",
  description:
    "Three fictional, interactive directions for the LV Zion Study Rooms module.",
  robots: { index: false, follow: false },
};

export default async function RoomsDirectionsPage() {
  await assertPreviewRouteAvailable();
  return <RoomsDirectionGallery />;
}
