import type { Metadata } from "next";
import { RoomsApp } from "@/components/rooms/RoomsApp";
import { getPublicRoomsSchedule } from "@/lib/firebase-public-schedules";
import { roomsScheduleSnapshot } from "@/lib/public-schedule-adapters";

export const metadata: Metadata = {
  title: "Study Rooms — Live Schedule",
  description: "The live LV Zion Study Rooms lobby schedule.",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

export default async function RoomsDemoPage() {
  const bookings = await getPublicRoomsSchedule();
  return (
    <RoomsApp
      initialSnapshot={roomsScheduleSnapshot(bookings ?? [])}
      displayName="Public schedule"
      initialUnavailable={bookings === null}
      initialScreen={bookings === null ? "error" : "availability"}
      previewMode
      publicSchedule
    />
  );
}
