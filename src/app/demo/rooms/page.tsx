import type { Metadata } from "next";
import { PublicRoomsSchedule } from "@/components/PublicFirebaseSchedules";
import { getPublicRoomsSchedule } from "@/lib/firebase-public-schedules";

export const metadata: Metadata = {
  title: "Study Rooms — Live Schedule",
  description: "The live LV Zion Study Rooms lobby schedule.",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

export default async function RoomsDemoPage() {
  return <PublicRoomsSchedule bookings={await getPublicRoomsSchedule()} />;
}
