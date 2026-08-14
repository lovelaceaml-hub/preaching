import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { RoomsApp } from "@/components/rooms/RoomsApp";
import { publicRoomScheduleSnapshot } from "@/lib/public-schedule-adapters";
import { isStudyRoomsEnabled } from "@/lib/rooms/flags";
import { upcomingRoomDates } from "@/lib/rooms/policy";
import { getPublicRoomTvSnapshot } from "@/lib/rooms/service";

export const dynamic = "force-dynamic";

// Backstop only. Every database call carries its own client-side deadline
// (src/lib/db/connection.ts), so a render should never come near this — but the
// platform default is 300 seconds, which is a long time to hold a member.
export const maxDuration = 60;

export const metadata: Metadata = {
  title: "Study Rooms — LV Zion",
  description: "See which LV Zion study rooms are taken, then sign in to book.",
  robots: { index: false, follow: false },
};

export default async function RoomsPage() {
  if (!isStudyRoomsEnabled()) notFound();
  const date = upcomingRoomDates()[0];
  let unavailable = false;
  let snapshot;
  try {
    snapshot = publicRoomScheduleSnapshot(await getPublicRoomTvSnapshot(date));
  } catch {
    unavailable = true;
    snapshot = publicRoomScheduleSnapshot({ date, reservations: [] });
  }

  return (
    <RoomsApp
      initialSnapshot={snapshot}
      displayName="Public schedule"
      initialUnavailable={unavailable}
      initialScreen={unavailable ? "error" : "availability"}
      publicSchedule
    />
  );
}
