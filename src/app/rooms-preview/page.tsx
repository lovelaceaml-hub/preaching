import type { Metadata } from "next";

import { RoomsApp, type RoomsScreen } from "@/components/rooms/RoomsApp";
import { roomsPreviewSnapshot } from "@/components/rooms/preview-fixture";
import { assertPreviewRouteAvailable } from "@/lib/preview-routes";

const screens: RoomsScreen[] = [
  "availability",
  "end-time",
  "details",
  "success",
  "mine",
  "manage",
  "empty",
  "loading",
  "error",
];

export const metadata: Metadata = {
  title: "Study Rooms — Implementation Preview",
  description: "A fictional, privacy-safe rendering of the approved Study Rooms interface.",
  robots: { index: false, follow: false },
};

export default async function RoomsPreviewPage({
  searchParams,
}: {
  searchParams: Promise<{ screen?: string; role?: string }>;
}) {
  await assertPreviewRouteAvailable();
  const { screen, role } = await searchParams;
  const selectedScreen = screens.includes(screen as RoomsScreen)
    ? (screen as RoomsScreen)
    : "availability";
  const coordinator = role === "coordinator";

  return (
    <RoomsApp
      initialSnapshot={roomsPreviewSnapshot({
        coordinator,
        empty: selectedScreen === "empty",
      })}
      displayName="Grace Lee"
      initialScreen={selectedScreen}
      initialUnavailable={selectedScreen === "error"}
      initialStart="10:30"
      initialEnd="11:30"
      initialAssignedLabel="Study Room 4"
      previewMode
    />
  );
}
