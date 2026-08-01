import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { RoomsTv } from "@/components/rooms/RoomsTv";
import { isStudyRoomsEnabled } from "@/lib/rooms/flags";
import { upcomingRoomDates } from "@/lib/rooms/policy";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Study Rooms Lobby — LV Zion",
  description: "Public Study Rooms lobby schedule.",
  robots: { index: false, follow: false },
};

export default function RoomsTvPage() {
  if (!isStudyRoomsEnabled()) notFound();
  return <RoomsTv eligibleDates={upcomingRoomDates()} />;
}
