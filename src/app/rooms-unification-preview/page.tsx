import type { Metadata } from "next";

import {
  RoomsUnifiedPrototype,
  type RoomsUnifiedMode,
  type RoomsUnifiedState,
} from "@/components/rooms/design/RoomsUnifiedPrototype";
import { assertPreviewRouteAvailable } from "@/lib/preview-routes";

const modes: RoomsUnifiedMode[] = ["public", "access-request", "member", "coordinator"];
const states: RoomsUnifiedState[] = [
  "availability",
  "signin-required",
  "access-request",
  "access-submitted",
  "booking-start",
  "ending",
  "details",
  "confirmation",
  "booking-success",
  "recovery-success",
  "mine",
  "override-alternatives",
  "override-request",
  "override-submitted",
  "displaced",
  "recovery",
  "waitlist",
  "waitlist-offer",
  "waitlist-claimed",
  "coordinator",
  "coordinator-queue",
  "empty",
  "loading",
  "error",
  "success",
];

function roomsStateAllowedForMode(mode: RoomsUnifiedMode, state: RoomsUnifiedState) {
  if (mode === "public") return ["availability", "signin-required", "empty", "loading", "error"].includes(state);
  if (mode === "access-request") return ["availability", "access-request", "access-submitted", "empty", "loading", "error"].includes(state);
  if (mode === "coordinator") return ["availability", "coordinator", "coordinator-queue", "empty", "loading", "error", "success"].includes(state);
  return !["signin-required", "access-request", "access-submitted", "coordinator", "coordinator-queue"].includes(state);
}

export const metadata: Metadata = {
  title: "Study Rooms — Unified Scheduler Review",
  description: "Local-only fictional review prototype for the LV Zion Study Rooms unification.",
  robots: { index: false, follow: false },
};

export default async function RoomsUnificationPreviewPage({
  searchParams,
}: {
  searchParams: Promise<{ mode?: string; state?: string; capture?: string }>;
}) {
  assertPreviewRouteAvailable();
  const params = await searchParams;
  const mode = modes.includes(params.mode as RoomsUnifiedMode)
    ? (params.mode as RoomsUnifiedMode)
    : "member";
  const requestedState = states.includes(params.state as RoomsUnifiedState)
    ? (params.state as RoomsUnifiedState)
    : "availability";
  const state = roomsStateAllowedForMode(mode, requestedState) ? requestedState : "availability";

  return (
    <RoomsUnifiedPrototype
      initialMode={mode}
      initialState={state}
      captureMode={params.capture === "1"}
    />
  );
}
