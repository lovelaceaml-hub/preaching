import type { Metadata } from "next";
import { RoomsApp } from "@/components/rooms/RoomsApp";
import { roomsPreviewSnapshot } from "@/components/rooms/preview-fixture";

export const metadata: Metadata = {
  title: "Study Rooms — Public Demo",
  description: "A sample-data-only demonstration of LV Zion Study Rooms.",
  robots: { index: false, follow: false },
};

export default function RoomsDemoPage() {
  return (
    <RoomsApp
      initialSnapshot={roomsPreviewSnapshot()}
      displayName="Grace Lee"
      initialStart="10:30"
      initialEnd="11:30"
      initialAssignedLabel="Study Room 4"
      previewMode
    />
  );
}
