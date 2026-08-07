import type { Metadata } from "next";

import { RoomsTv } from "@/components/rooms/RoomsTv";
import { publicRoomEligibleDates } from "@/lib/public-schedule-adapters";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Study Rooms Lobby — LV Zion",
  description: "The published LV Zion Study Rooms lobby schedule.",
  robots: { index: false, follow: false },
};

/**
 * The lobby display while public demo mode is on.
 *
 * `/rooms/tv` redirects here, so the screen on the wall has a real destination
 * before the Section 10 flip rather than a phone page it was never designed
 * for. Same board, same big type, same auto-refresh — only the source differs,
 * and it differs in the direction that keeps it honest: the published Firebase
 * lobby feed, which is what the physical screen shows today.
 *
 * Section 11 retires this route along with the Firebase reads. `/rooms/tv`
 * stops redirecting and serves LV Zion's own reservations directly.
 */
export default function RoomsLobbyDemoPage() {
  return (
    <RoomsTv
      eligibleDates={publicRoomEligibleDates()}
      endpoint="/api/demo/rooms/tv"
    />
  );
}
