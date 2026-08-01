import type { Metadata } from "next";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";

import { RoomsApp, type RoomsSnapshotView } from "@/components/rooms/RoomsApp";
import {
  PARTNER_LEGACY_SESSION_COOKIE,
  PARTNER_SESSION_COOKIE,
} from "@/lib/partner/http";
import { actorFromSessionToken } from "@/lib/partner/service";
import { isStudyRoomsEnabled } from "@/lib/rooms/flags";
import { upcomingRoomDates } from "@/lib/rooms/policy";
import { getRoomsSnapshot } from "@/lib/rooms/service";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Study Rooms — LV Zion",
  description: "Reserve an LV Zion study room, whiteboard, or TV.",
};

function unavailableSnapshot(userId: string, isAppAdmin: boolean): RoomsSnapshotView {
  const eligibleDates = upcomingRoomDates();
  return {
    date: eligibleDates[0],
    eligibleDates,
    capabilities: {
      userId,
      accountRole: isAppAdmin ? "admin" : "member",
      canManage: isAppAdmin,
      canAppointCoordinators: isAppAdmin,
      privilegedPasskeySatisfied: !isAppAdmin,
    },
    units: [
      ...Array.from({ length: 4 }, (_, index) => ({ id: `room-${index + 1}`, resourceType: "room" as const, unitNumber: index + 1, label: `Study Room ${index + 1}` })),
      ...Array.from({ length: 5 }, (_, index) => ({ id: `wb-${index + 1}`, resourceType: "whiteboard" as const, unitNumber: index + 1, label: `Whiteboard ${index + 1}` })),
      ...Array.from({ length: 3 }, (_, index) => ({ id: `tv-${index + 1}`, resourceType: "tv" as const, unitNumber: index + 1, label: `TV ${index + 1}` })),
    ],
    schedule: [],
    myReservations: [],
  };
}

export default async function RoomsPage() {
  if (!isStudyRoomsEnabled()) notFound();
  const cookieStore = await cookies();
  const token = cookieStore.get(PARTNER_SESSION_COOKIE)?.value
    || cookieStore.get(PARTNER_LEGACY_SESSION_COOKIE)?.value;
  const actor = await actorFromSessionToken(token).catch(() => null);
  if (!actor) redirect("/partner/access?returnTo=/rooms");

  let unavailable = false;
  let snapshot: RoomsSnapshotView;
  try {
    snapshot = await getRoomsSnapshot(actor, upcomingRoomDates()[0]) as RoomsSnapshotView;
  } catch {
    unavailable = true;
    snapshot = unavailableSnapshot(actor.user.id, actor.isAppAdmin);
  }

  return (
    <RoomsApp
      initialSnapshot={snapshot}
      displayName={actor.user.displayName}
      initialUnavailable={unavailable}
      initialScreen={unavailable ? "error" : "availability"}
    />
  );
}
