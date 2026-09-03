"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Calendar,
  Clock,
  DoorOpen,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
  Users,
} from "lucide-react";
import { PartnerHttpError } from "@/lib/partner/client-http";
import {
  fetchRoomsCoordinators,
  fetchRoomsManagementSnapshot,
  isStaleOperationsResponse,
} from "./client";
import type {
  RoomsCoordinatorAppointment,
  RoomsManagementSnapshot,
} from "./types";

export interface StudyRoomsPanelProps {
  preview?: boolean;
  titleLevel?: "h1" | "h2";
}

const PREVIEW_COORDINATORS: readonly RoomsCoordinatorAppointment[] = [
  {
    id: "coord_preview_1",
    userId: "usr_preview_harper",
    displayName: "Harper Quinn",
    unit: "All rooms",
    startedAt: "2026-08-01T09:00:00Z",
    endedAt: null,
    appointmentReason: "Coordination of weekday studies and resource preparation.",
  },
  {
    id: "coord_preview_2",
    userId: "usr_preview_morgan",
    displayName: "Morgan Reed",
    unit: "Main building",
    startedAt: "2026-06-01T09:00:00Z",
    endedAt: "2026-08-01T09:00:00Z",
    appointmentReason: "Temporary appointment during facility transition.",
    endingReason: "Term completed upon handover.",
  },
];

const PREVIEW_ROOMS_SNAPSHOT: RoomsManagementSnapshot = {
  date: "2026-08-31",
  units: [
    { id: "unit_1", name: "Study Room 1", resourceType: "room" },
    { id: "unit_2", name: "Study Room 2", resourceType: "room" },
    { id: "unit_3", name: "Whiteboard A", resourceType: "whiteboard" },
  ],
  reservations: [
    {
      id: "res_preview_1",
      date: "2026-08-31",
      start: "10:00",
      end: "11:30",
      status: "confirmed",
      purpose: "Bible study",
      resourceLabel: "Study Room 1",
      displayName: "Grace Lee",
      allocations: [{ id: "unit_1", label: "Study Room 1" }],
    },
    {
      id: "res_preview_2",
      date: "2026-08-31",
      start: "14:00",
      end: "15:00",
      status: "confirmed",
      purpose: "Team review",
      resourceLabel: "Whiteboard A",
      displayName: "Isaac Vega",
      allocations: [{ id: "unit_3", label: "Whiteboard A" }],
    },
  ],
};

function formatIsoDate(isoString: string): string {
  try {
    const parsed = new Date(isoString);
    if (Number.isNaN(parsed.getTime())) return isoString;
    return parsed.toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
      timeZone: "America/Los_Angeles",
    });
  } catch {
    return isoString;
  }
}

function formatAppointmentWindow(startedAt: string, endedAt?: string | null): string {
  const start = formatIsoDate(startedAt);
  if (!endedAt) {
    return `Active since ${start}`;
  }
  const end = formatIsoDate(endedAt);
  return `${start} to ${end}`;
}

function isForbiddenError(error: unknown): boolean {
  if (error instanceof PartnerHttpError) {
    return error.status === 403 || error.status === 404;
  }
  if (error instanceof Error) {
    const message = error.message.toLowerCase();
    return (
      message.includes("forbidden") ||
      message.includes("grant") ||
      message.includes("access is required") ||
      message.includes("administrator access is required") ||
      message.includes("room coordinator access is required")
    );
  }
  return false;
}

export function StudyRoomsPanel({
  preview = false,
  titleLevel = "h1",
}: StudyRoomsPanelProps) {
  const PageTitle = titleLevel === "h1" ? "h1" : "h2";

  const [loading, setLoading] = useState(!preview);
  const [error, setError] = useState<string | null>(null);
  const [lacksGrant, setLacksGrant] = useState(false);
  const [coordinators, setCoordinators] = useState<readonly RoomsCoordinatorAppointment[]>(
    preview ? PREVIEW_COORDINATORS : [],
  );
  const [snapshot, setSnapshot] = useState<RoomsManagementSnapshot | null>(
    preview ? PREVIEW_ROOMS_SNAPSHOT : null,
  );

  const requestIdRef = useRef(0);

  const loadData = useCallback(async () => {
    if (preview) {
      setCoordinators(PREVIEW_COORDINATORS);
      setSnapshot(PREVIEW_ROOMS_SNAPSHOT);
      setLoading(false);
      setError(null);
      setLacksGrant(false);
      return;
    }

    const requestId = ++requestIdRef.current;
    setLoading(true);
    setError(null);
    setLacksGrant(false);

    try {
      const coordinatorPromise = fetchRoomsCoordinators();
      const snapshotPromise = fetchRoomsManagementSnapshot();

      const [coordResult, snapResult] = await Promise.allSettled([
        coordinatorPromise,
        snapshotPromise,
      ]);

      if (isStaleOperationsResponse(requestId, requestIdRef.current)) return;

      if (
        coordResult.status === "rejected" &&
        isForbiddenError(coordResult.reason)
      ) {
        setLacksGrant(true);
        setLoading(false);
        return;
      }

      if (coordResult.status === "fulfilled") {
        setCoordinators(coordResult.value.coordinators ?? []);
      } else if (isForbiddenError(coordResult.reason)) {
        setLacksGrant(true);
        setLoading(false);
        return;
      } else {
        setError(
          coordResult.reason instanceof Error
            ? coordResult.reason.message
            : "Coordinator appointments could not be loaded.",
        );
      }

      if (snapResult.status === "fulfilled") {
        setSnapshot(snapResult.value);
      } else if (
        snapResult.status === "rejected" &&
        !isForbiddenError(snapResult.reason)
      ) {
        setSnapshot(null);
      }
    } catch (err) {
      if (isStaleOperationsResponse(requestId, requestIdRef.current)) return;
      if (isForbiddenError(err)) {
        setLacksGrant(true);
      } else {
        setError(
          err instanceof Error
            ? err.message
            : "Study Rooms data could not be loaded.",
        );
      }
    } finally {
      if (!isStaleOperationsResponse(requestId, requestIdRef.current)) {
        setLoading(false);
      }
    }
  }, [preview]);

  useEffect(() => {
    if (preview) return;
    const requestId = ++requestIdRef.current;
    let active = true;

    Promise.allSettled([
      fetchRoomsCoordinators(),
      fetchRoomsManagementSnapshot(),
    ]).then(([coordResult, snapResult]) => {
      if (!active || isStaleOperationsResponse(requestId, requestIdRef.current)) return;

      if (
        coordResult.status === "rejected" &&
        isForbiddenError(coordResult.reason)
      ) {
        setLacksGrant(true);
        setLoading(false);
        return;
      }

      if (coordResult.status === "fulfilled") {
        setCoordinators(coordResult.value.coordinators ?? []);
      } else if (isForbiddenError(coordResult.reason)) {
        setLacksGrant(true);
        setLoading(false);
        return;
      } else {
        setError(
          coordResult.reason instanceof Error
            ? coordResult.reason.message
            : "Coordinator appointments could not be loaded.",
        );
      }

      if (snapResult.status === "fulfilled") {
        setSnapshot(snapResult.value);
      } else if (
        snapResult.status === "rejected" &&
        !isForbiddenError(snapResult.reason)
      ) {
        setSnapshot(null);
      }
      setLoading(false);
    }).catch((err) => {
      if (!active || isStaleOperationsResponse(requestId, requestIdRef.current)) return;
      if (isForbiddenError(err)) {
        setLacksGrant(true);
      } else {
        setError(
          err instanceof Error
            ? err.message
            : "Study Rooms data could not be loaded.",
        );
      }
      setLoading(false);
    });

    return () => {
      active = false;
    };
  }, [preview]);

  if (loading) {
    return (
      <section className="admin-card" aria-busy="true" aria-label="Loading Study Rooms data">
        <PageTitle className="sr-only">Study Rooms</PageTitle>
        <div className="animate-pulse space-y-4">
          <div className="h-5 w-32 rounded-full bg-[#eeece5]" />
          <div className="h-9 w-64 rounded-xl bg-[#eeece5]" />
          <div className="h-4 max-w-xl rounded-full bg-[#eeece5]" />
          <div className="grid gap-3 pt-2 sm:grid-cols-2">
            <div className="h-48 rounded-2xl bg-[#f4f1eb]" />
            <div className="h-48 rounded-2xl bg-[#f4f1eb]" />
          </div>
        </div>
      </section>
    );
  }

  if (lacksGrant) {
    return (
      <section className="admin-card border-[#d7d0c5] bg-[#f4f1eb]" role="alert">
        <div className="flex items-start gap-4">
          <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-[#eeece5] text-[#606861]">
            <ShieldAlert className="size-5" aria-hidden="true" />
          </span>
          <div>
            <p className="admin-eyebrow">Access restriction</p>
            <PageTitle className="mt-2 text-2xl font-bold tracking-[-0.03em] text-[#293240]">
              Study Rooms access required
            </PageTitle>
            <p className="mt-3 text-base leading-7 text-[#586574]">
              This Administrator account does not have a Study Rooms grant. Room Coordinator or Administrator permissions are required to view room appointments and schedules.
            </p>
            <p className="mt-4 rounded-2xl border border-[#d7d0c5] bg-white p-4 text-sm leading-6 text-[#606861]">
              No operational controls or schedules are shown because your account lacks this module grant. Contact an administrator if you need access.
            </p>
          </div>
        </div>
      </section>
    );
  }

  if (error) {
    return (
      <section className="admin-card border-[#e2bcb0] bg-[#fff8f4]" role="alert">
        <div className="flex items-start gap-3">
          <ShieldAlert className="mt-0.5 size-5 shrink-0 text-[#8f3526]" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <PageTitle className="text-lg font-bold text-[#6f2f24]">
              Study Rooms could not be loaded
            </PageTitle>
            <p className="mt-2 text-sm leading-6 text-[#7f3929]">{error}</p>
            <button
              type="button"
              onClick={() => { void loadData(); }}
              className="mt-4 inline-flex min-h-11 items-center justify-center gap-2 rounded-2xl bg-[#7f3929] px-4 py-2.5 text-sm font-bold text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7f3929] focus-visible:ring-offset-2"
            >
              <RefreshCw className="size-4" aria-hidden="true" />
              Try again
            </button>
          </div>
        </div>
      </section>
    );
  }

  const reservations = snapshot?.reservations ?? [];

  return (
    <div className="space-y-5">
      <section className="admin-hero">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
          <div>
            <p className="admin-eyebrow">Operations workspace</p>
            <PageTitle className="mt-2 text-3xl font-bold tracking-[-0.04em] text-[#27343d]">
              Study Rooms
            </PageTitle>
            <p className="mt-3 max-w-2xl text-base leading-7 text-[#606861]">
              Review Room Coordinator appointments and daily room schedules. This view is read-only.
            </p>
          </div>
          <div className="flex items-center gap-2 rounded-2xl border border-[#d7d0c5] bg-[#f4f1eb] px-3.5 py-2.5 text-sm font-semibold text-[#606861]">
            <ShieldCheck className="size-4" aria-hidden="true" />
            <span>Display only</span>
          </div>
        </div>
      </section>

      <section className="admin-card" aria-labelledby="coordinators-title">
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="admin-eyebrow">Appointments</p>
            <h3 id="coordinators-title" className="mt-1 text-xl font-bold text-[#27343d]">
              Room Coordinator appointments
            </h3>
          </div>
          <span className="grid size-9 place-items-center rounded-xl bg-[#f4f1eb] text-[#606861]">
            <Users className="size-5" aria-hidden="true" />
          </span>
        </div>
        <p className="mt-2 text-sm leading-6 text-[#606861]">
          Active and past coordinator appointments as recorded by the Study Rooms service.
        </p>

        {coordinators.length === 0 ? (
          <p className="mt-4 rounded-2xl border border-dashed border-[#d8d9d6] bg-[#fafaf8] p-4 text-sm leading-6 text-[#5d6671]">
            No Room Coordinator appointments have been recorded.
          </p>
        ) : (
          <div role="list" className="mt-4 grid gap-3 sm:grid-cols-2">
            {coordinators.map((coord) => (
              <div
                key={coord.id}
                role="listitem"
                className="rounded-2xl border border-[#e5dfd5] bg-[#fffdf9] p-4"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-base font-bold text-[#27343d]">{coord.displayName}</p>
                    <p className="mt-1 text-xs font-semibold text-[#606861]">
                      Unit: {coord.unit || "All rooms"}
                    </p>
                  </div>
                  <span
                    className={`inline-flex min-h-7 items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-bold ${
                      coord.endedAt
                        ? "border-[#d7d0c5] bg-[#f4f1eb] text-[#606861]"
                        : "border-[#bcd8d1] bg-[#e5eee9] text-[#27665d]"
                    }`}
                  >
                    <UserCheck className="size-3.5" aria-hidden="true" />
                    <span>{coord.endedAt ? "Past" : "Active"}</span>
                  </span>
                </div>

                <div className="mt-3 border-t border-[#f0ece4] pt-2 text-xs leading-5 text-[#606861]">
                  <p>
                    <strong className="text-[#27343d]">Appointment window:</strong>{" "}
                    {formatAppointmentWindow(coord.startedAt, coord.endedAt)}
                  </p>
                  {coord.appointmentReason && (
                    <p className="mt-1 text-[#5d6671]">
                      Reason: {coord.appointmentReason}
                    </p>
                  )}
                  {coord.endingReason && (
                    <p className="mt-0.5 text-[#5d6671]">
                      Ending reason: {coord.endingReason}
                    </p>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="admin-card" aria-labelledby="day-summary-title">
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="admin-eyebrow">Schedule snapshot</p>
            <h3 id="day-summary-title" className="mt-1 text-xl font-bold text-[#27343d]">
              Day summary
            </h3>
          </div>
          <span className="grid size-9 place-items-center rounded-xl bg-[#f4f1eb] text-[#606861]">
            <Calendar className="size-5" aria-hidden="true" />
          </span>
        </div>

        {snapshot ? (
          <>
            <div className="mt-3 flex flex-wrap items-center gap-4 text-xs font-semibold text-[#606861]">
              <span className="rounded-lg bg-[#f4f1eb] px-2.5 py-1">
                Date: <strong className="text-[#27343d]">{snapshot.date}</strong>
              </span>
              <span className="rounded-lg bg-[#f4f1eb] px-2.5 py-1">
                Total reservations:{" "}
                <strong className="text-[#27343d]">{reservations.length}</strong>
              </span>
              <span className="rounded-lg bg-[#f4f1eb] px-2.5 py-1">
                Active resources:{" "}
                <strong className="text-[#27343d]">{snapshot.units?.length ?? 0}</strong>
              </span>
            </div>

            {reservations.length === 0 ? (
              <p className="mt-4 rounded-2xl border border-dashed border-[#d8d9d6] bg-[#fafaf8] p-4 text-sm leading-6 text-[#5d6671]">
                No reservations scheduled for this day.
              </p>
            ) : (
              <div role="list" className="mt-4 divide-y divide-[#f0ece4]">
                {reservations.map((res) => {
                  const resourceLabel =
                    res.allocations?.map((alloc) => alloc.label).join(", ") ||
                    res.resourceLabel ||
                    res.unitName ||
                    "Study room";
                  return (
                    <div
                      key={res.id}
                      role="listitem"
                      className="flex flex-col justify-between gap-2 py-3 sm:flex-row sm:items-center"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <Clock className="size-4 text-[#606861]" aria-hidden="true" />
                          <p className="text-sm font-bold text-[#27343d]">
                            {res.start} to {res.end}
                          </p>
                          <span className="rounded-md bg-[#f4f1eb] px-2 py-0.5 text-xs font-bold text-[#444c57]">
                            {resourceLabel}
                          </span>
                        </div>
                        <p className="mt-1 text-xs leading-5 text-[#606861]">
                          Purpose: {res.purpose}
                          {res.displayName ? ` (${res.displayName})` : ""}
                        </p>
                      </div>
                      <span className="inline-flex min-h-6 items-center rounded-full border border-[#bcd8d1] bg-[#e5eee9] px-2.5 py-0.5 text-xs font-bold text-[#27665d]">
                        {res.status}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </>
        ) : (
          <p className="mt-4 rounded-2xl border border-dashed border-[#d8d9d6] bg-[#fafaf8] p-4 text-sm leading-6 text-[#5d6671]">
            Day schedule snapshot is unavailable for this date.
          </p>
        )}
      </section>

      <section className="flex items-start gap-3 rounded-[20px] border border-[#d7d0c5] bg-[#f4f1eb] p-4 text-sm leading-6 text-[#606861]">
        <DoorOpen className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
        <p>
          <strong className="text-[#27343d]">Read-only administration.</strong> Managing room reservations, creating appointments, and editing schedules takes place in the Study Rooms member application.
        </p>
      </section>
    </div>
  );
}
