import type { Metadata } from "next";

import { RoomsApp, type RoomsScreen } from "@/components/rooms/RoomsApp";
import { RoomsOperationsConsole } from "@/components/rooms/RoomsOperationsConsole";
import { RoomsSchedulerApp, type RoomsSchedulerScreen } from "@/components/rooms/RoomsSchedulerApp";
import { roomsConsolePreviewFixture, roomsPreviewSnapshot } from "@/components/rooms/preview-fixture";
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
  searchParams: Promise<{ screen?: string; role?: string; journey?: string }>;
}) {
  await assertPreviewRouteAvailable();
  const { screen, role, journey } = await searchParams;
  if (role === "coordinator" && screen === "console") {
    const fixture = roomsConsolePreviewFixture();
    return <RoomsOperationsConsole
      initialMap={fixture.map}
      initialQueues={fixture.queues}
      initialSummary={fixture.summary}
      initialVerified
      previewMode
      previewFixtures={{ details: fixture.details, holds: fixture.holds, members: fixture.members }}
    />;
  }
  const selectedScreen = screens.includes(screen as RoomsScreen)
    ? (screen as RoomsScreen)
    : "availability";
  const coordinator = role === "coordinator";
  const section3ScreenMap: Partial<Record<RoomsScreen, RoomsSchedulerScreen>> = {
    availability: "availability",
    "end-time": "ending",
    details: "details",
    success: "success",
    mine: "mine",
    empty: "empty",
  };
  const schedulerScreen = section3ScreenMap[selectedScreen];
  const section3Journey = !coordinator && schedulerScreen && journey !== "override";

  if (section3Journey) {
    const mode = journey === "public"
      ? "public"
      : journey === "access-request"
        ? "access-request"
        : "member";
    return (
      <RoomsSchedulerApp
        initialSnapshot={roomsPreviewSnapshot({ empty: selectedScreen === "empty" })}
        displayName="Grace Lee"
        mode={mode}
        bookingEnabled={mode === "member"}
        priorityWorkflowsEnabled={mode === "member"}
        roomsPushEnabled={mode === "member"}
        initialVerified
        initialScreen={schedulerScreen}
        previewMode
      />
    );
  }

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
