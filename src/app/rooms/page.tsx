import type { Metadata } from "next";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";

import {
  RoomsSchedulerApp,
  publicRoomsSnapshot,
  type RoomsDayOfView,
} from "@/components/rooms/RoomsSchedulerApp";
import { RoomsOperationsConsole } from "@/components/rooms/RoomsOperationsConsole";
import {
  PARTNER_LEGACY_SESSION_COOKIE,
  PARTNER_SESSION_COOKIE,
} from "@/lib/partner/http";
import { actorFromSessionToken } from "@/lib/partner/service";
import { getRoomsDayOfProjection } from "@/lib/rooms/day-of";
import { getRoomsConsoleMap } from "@/lib/rooms/console";
import {
  isRoomsDayOfEnhancementsEnabled,
  isRoomsCoordinatorBoardEnabled,
  isRoomsMemberBookingEnabled,
  isRoomsPriorityWorkflowEnabled,
  isStudyRoomsEnabled,
} from "@/lib/rooms/flags";
import { upcomingRoomDates } from "@/lib/rooms/policy";
import { getPublicRoomsProjection, getRoomsSnapshot } from "@/lib/rooms/service";
import type { RoomConsoleMapProjection, RoomUnit } from "@/lib/rooms/types";
import type { RoomsSnapshotView } from "@/components/rooms/RoomsApp";

export const dynamic = "force-dynamic";

// Backstop only. Every database call carries its own client-side deadline
// (src/lib/db/connection.ts), so a render should never come near this — but the
// platform default is 300 seconds, which is a long time to hold a member.
export const maxDuration = 60;

export const metadata: Metadata = {
  title: "Study Rooms — LV Zion",
  description: "See which LV Zion resources are open, then request or make a reservation.",
  robots: { index: false, follow: false },
};

export default async function RoomsPage() {
  if (!isStudyRoomsEnabled()) notFound();
  const cookieStore = await cookies();
  const token = cookieStore.get(PARTNER_SESSION_COOKIE)?.value
    || cookieStore.get(PARTNER_LEGACY_SESSION_COOKIE)?.value;
  const actor = await actorFromSessionToken(token).catch(() => null);
  const date = upcomingRoomDates()[0];

  if (actor?.modules.rooms) {
    let initialSnapshot: RoomsSnapshotView = emptyRoomsSnapshot(date);
    let unavailable = false;
    try {
      initialSnapshot = await getRoomsSnapshot(actor, date);
    } catch {
      unavailable = true;
    }
    // The day-of tools exist only when the server says so. With the child flag
    // off this stays null and the scheduler draws none of them; the routes
    // behind them are a 404 either way. The read runs after the snapshot, never
    // beside it — the shared pool is max: 1.
    let initialDayOf: RoomsDayOfView | null = null;
    if (!unavailable && isRoomsDayOfEnhancementsEnabled()) {
      try {
        initialDayOf = await getRoomsDayOfProjection(actor);
      } catch {
        initialDayOf = null;
      }
    }
    if (!unavailable && initialSnapshot.capabilities.canManage && isRoomsCoordinatorBoardEnabled()) {
      let initialMap: RoomConsoleMapProjection = emptyConsoleMap(date, initialSnapshot);
      let mapVerified = false;
      try {
        initialMap = await getRoomsConsoleMap(actor, date);
        mapVerified = true;
      } catch {
        // The console stays visible with an explicitly stale state; it never
        // falls back to a member mutation surface with live controls.
      }
      return <RoomsOperationsConsole
        initialMap={initialMap}
        initialQueues={null}
        initialSummary={null}
        initialVerified={mapVerified}
      />;
    }
    return <RoomsSchedulerApp
      initialSnapshot={initialSnapshot}
      mode="member"
      displayName={actor.user.displayName}
      bookingEnabled={!unavailable && isRoomsMemberBookingEnabled()}
      priorityWorkflowsEnabled={!unavailable && isRoomsPriorityWorkflowEnabled()}
      roomsPushEnabled={!unavailable && (isRoomsPriorityWorkflowEnabled() || isRoomsDayOfEnhancementsEnabled())}
      initialVerified={!unavailable}
      initialScreen={unavailable ? "error" : "availability"}
      initialDayOf={initialDayOf}
    />;
  }

  let initialSnapshot: RoomsSnapshotView = emptyRoomsSnapshot(date);
  let unavailable = false;
  try {
    initialSnapshot = publicRoomsSnapshot(await getPublicRoomsProjection(date));
  } catch {
    unavailable = true;
  }
  return <RoomsSchedulerApp
    initialSnapshot={initialSnapshot}
    mode={actor ? "access-request" : "public"}
    displayName={actor?.user.displayName}
    bookingEnabled={false}
    priorityWorkflowsEnabled={false}
    initialVerified={!unavailable}
    initialScreen={unavailable ? "error" : actor ? "access-request" : "availability"}
  />;
}

function emptyRoomsSnapshot(date: string) {
  const units: RoomUnit[] = Array.from({ length: 4 }, (_, index) => ({
    id: `room-${index + 1}`,
    resourceType: "room" as const,
    unitNumber: index + 1,
    label: `Study Room ${index + 1}`,
  }));
  return {
    date,
    eligibleDates: upcomingRoomDates(),
    capabilities: { userId: "unavailable", accountRole: "member" as const, canManage: false, canAppointCoordinators: false },
    units,
    schedule: [],
    myReservations: [],
    services: [],
    closures: [],
  };
}

function emptyConsoleMap(date: string, snapshot: RoomsSnapshotView): RoomConsoleMapProjection {
  return {
    date,
    dates: upcomingRoomDates(),
    today: date,
    lastUpdatedAt: null,
    capabilities: {
      ...snapshot.capabilities,
      features: {
        memberBooking: isRoomsMemberBookingEnabled(),
        priorityWorkflows: isRoomsPriorityWorkflowEnabled(),
        dayOfEnhancements: isRoomsDayOfEnhancementsEnabled(),
      },
    },
    units: snapshot.units,
    serviceBands: snapshot.services ?? [],
    closures: (snapshot.closures ?? []).map((closure, index) => ({
      id: `fallback-closure-${index}`,
      start: closure.start,
      end: closure.end,
      label: closure.label,
      blockType: "closure",
    })),
    reservations: [],
    holds: [],
    restorationHolds: [],
  };
}
