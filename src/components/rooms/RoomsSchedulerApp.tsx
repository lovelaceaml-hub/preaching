"use client";

import {
  ArrowLeft,
  ArrowRight,
  CalendarDays,
  Check,
  ChevronDown,
  Clock3,
  DoorOpen,
  History,
  Info,
  LayoutGrid,
  ListChecks,
  ShieldCheck,
  Tv,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";

import { PartnerHttpError, partnerFetch } from "@/lib/partner/client-http";
import type {
  RoomActivityUpdate,
  RoomDayOfReservationState,
  RoomHoldOccupancy,
  RoomIssueReportView,
  RoomPurpose,
  RoomResourceType,
  RoomTransferOfferView,
  RoomUnit,
  RoomWaitlistEntryView,
} from "@/lib/rooms/types";

import type { RoomReservationView, RoomsSnapshotView } from "./RoomsApp";
import { RoomsPushControl } from "./RoomsPushControl";
import { useOnline } from "@/lib/use-online";
import styles from "./design/rooms-unified-prototype.module.css";

/**
 * Section 5 day-of tools. The server decides whether they exist at all: the
 * projection route is behind the disabled `dayOfEnhancements` child flag, so a
 * `null` here — which is what the page passes when the flag is off — means the
 * scheduler draws none of these controls.
 */
export type RoomsDayOfView = {
  enabled: true;
  defaultReminderLeadMinutes: number;
  reminderLeadOptions: number[];
  reservations: RoomDayOfReservationState[];
  transferOffers: { mine: RoomTransferOfferView[]; open: RoomTransferOfferView[] };
  issueReports: RoomIssueReportView[];
};

export type RoomsSchedulerMode = "public" | "access-request" | "member";
export type RoomsSchedulerScreen =
  | "availability"
  | "access-request"
  | "access-submitted"
  | "ending"
  | "details"
  | "confirmation"
  | "success"
  | "mine"
  | "waitlist"
  | "waitlist-inbox"
  | "empty"
  | "error";

type PublicProjection = {
  date: string;
  lastUpdatedAt?: string | null;
  eligibleDates: string[];
  units: RoomUnit[];
  services: Array<{ start: string; end: string; label: string }>;
  closures: Array<{ start: string; end: string; label: string }>;
  reservations: Array<{
    id: string;
    date: string;
    start: string;
    end: string;
    displayName: string;
    purpose: string;
    allocation: { resourceType: RoomResourceType; unitId: string; label: string };
  }>;
};

export function publicRoomsSnapshot(projection: PublicProjection): RoomsSnapshotView {
  const schedule: RoomReservationView[] = projection.reservations.map((reservation) => ({
    id: reservation.id,
    date: reservation.date,
    start: reservation.start,
    end: reservation.end,
    originalEnd: reservation.end,
    displayName: "Reserved",
    purpose: "blocked",
    purposeLabel: "Reserved",
    status: "confirmed",
    isMine: false,
    allocations: [reservation.allocation],
    endedEarlyAt: null,
    cancelledAt: null,
    createdAt: "",
    version: 1,
  }));
  return {
    date: projection.date,
    lastUpdatedAt: projection.lastUpdatedAt,
    eligibleDates: projection.eligibleDates,
    capabilities: {
      userId: "public-schedule",
      accountRole: "member",
      canManage: false,
      canAppointCoordinators: false,
    },
    units: projection.units,
    schedule,
    myReservations: [],
    services: projection.services,
    closures: projection.closures,
  };
}

const RESOURCES: Array<{ id: RoomResourceType; label: string; detail: string; icon: typeof DoorOpen }> = [
  { id: "room", label: "Study rooms", detail: "Four numbered rooms", icon: DoorOpen },
  { id: "whiteboard", label: "Whiteboards", detail: "1–3 Large · 4–5 Vertical · podiums", icon: ListChecks },
  { id: "tv", label: "TVs", detail: "Three presentation screens", icon: Tv },
];

const PURPOSES: Array<{ id: Exclude<RoomPurpose, "blocked">; label: string }> = [
  { id: "contact", label: "Contact" },
  { id: "new-member", label: "New Member" },
  { id: "meeting", label: "Meeting" },
  { id: "group", label: "Group Study" },
  { id: "study-member", label: "Study Member" },
  { id: "other", label: "Other" },
];

const START_MINUTES = Array.from({ length: 26 }, (_, index) => 10 * 60 + index * 30);
const END_MINUTES = Array.from({ length: 27 }, (_, index) => 10 * 60 + index * 30);

function minutes(value: string): number {
  const [hour, minute] = value.split(":").map(Number);
  return hour * 60 + minute;
}

function timeValue(value: number): string {
  return `${String(Math.floor(value / 60)).padStart(2, "0")}:${String(value % 60).padStart(2, "0")}`;
}

function timeLabel(value: string): string {
  const total = minutes(value);
  const hour = Math.floor(total / 60);
  return `${hour % 12 || 12}:${String(total % 60).padStart(2, "0")} ${hour >= 12 ? "PM" : "AM"}`;
}

function dateLabel(value: string, long = true): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    weekday: long ? "long" : "short",
    month: long ? "long" : "short",
    day: "numeric",
  }).format(new Date(`${value}T12:00:00Z`));
}

function dateParts(value: string) {
  const date = new Date(`${value}T12:00:00Z`);
  return {
    month: new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short" }).format(date).toUpperCase(),
    day: new Intl.DateTimeFormat("en-US", { timeZone: "UTC", day: "numeric" }).format(date),
    weekday: new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "short" }).format(date).toUpperCase(),
  };
}

function previewServiceBands(date: string): Array<{ start: string; end: string; label: string }> {
  const weekday = new Date(`${date}T12:00:00Z`).getUTCDay();
  if (weekday === 2) return [{ start: "20:00", end: "21:00", label: "Evening service" }];
  if (weekday === 6) return [
    { start: "15:00", end: "16:00", label: "Afternoon service" },
    { start: "20:00", end: "21:00", label: "Evening service" },
  ];
  return [];
}

function overlaps(start: number, end: number, otherStart: number, otherEnd: number): boolean {
  return start < otherEnd && otherStart < end;
}

function allocationFor(reservation: RoomReservationView, unitId: string) {
  return reservation.allocations.find((allocation) => allocation.unitId === unitId);
}

function reservationAt(snapshot: RoomsSnapshotView, unitId: string, slot: string) {
  const slotStart = minutes(slot);
  const reservation = snapshot.schedule.find((item) => (
    item.date === snapshot.date
    && allocationFor(item, unitId)
    && overlaps(slotStart, slotStart + 30, minutes(item.start), minutes(item.end))
  ));
  if (reservation) return reservation;
  const hold = snapshot.holds?.find((item: RoomHoldOccupancy) => (
    item.resourceType === snapshot.units.find((unit) => unit.id === unitId)?.resourceType
    && item.unitId === unitId
    && overlaps(slotStart, slotStart + 30, minutes(item.start), minutes(item.end))
  ));
  if (!hold) return undefined;
  return {
    id: `hold_${hold.unitId}_${hold.start}`,
    date: snapshot.date,
    start: hold.start,
    end: hold.end,
    originalEnd: hold.end,
    displayName: "Reserved",
    purpose: "blocked" as const,
    purposeLabel: "Reserved",
    status: "confirmed" as const,
    isMine: false,
    allocations: [{
      resourceType: hold.resourceType,
      unitId: hold.unitId,
      label: "Reserved",
    }],
    endedEarlyAt: null,
    cancelledAt: null,
    createdAt: "",
    version: 1,
  };
}

function availableFor(snapshot: RoomsSnapshotView, unitId: string, start: string, end: string): boolean {
  const closure = snapshot.closures?.some((block) => overlaps(
    minutes(start), minutes(end), minutes(block.start), minutes(block.end),
  ));
  const service = snapshot.services?.some((block) => overlaps(
    minutes(start), minutes(end), minutes(block.start), minutes(block.end),
  ));
  const reservationOccupied = snapshot.schedule.some((reservation) => (
    reservation.date === snapshot.date
    && allocationFor(reservation, unitId)
    && overlaps(minutes(start), minutes(end), minutes(reservation.start), minutes(reservation.end))
  ));
  const holdOccupied = snapshot.holds?.some((hold) => (
    hold.unitId === unitId
    && overlaps(minutes(start), minutes(end), minutes(hold.start), minutes(hold.end))
  )) ?? false;
  return !closure && !service && !reservationOccupied && !holdOccupied;
}

const ACTIVE_RESERVATION_STATUSES: ReadonlyArray<RoomReservationView["status"]> = ["confirmed", "pending_legacy"];

function isActiveReservation(reservation: RoomReservationView): boolean {
  return ACTIVE_RESERVATION_STATUSES.includes(reservation.status);
}

/**
 * `myReservations` carries every upcoming row the member owns, including rows
 * they already cancelled. Upcoming spans they can still act on come first; the
 * snapshot's own date order is preserved inside each group because
 * `Array.prototype.sort` is stable.
 */
function orderedReservations(reservations: RoomReservationView[]): RoomReservationView[] {
  return [...reservations].sort(
    (left, right) => Number(isActiveReservation(right)) - Number(isActiveReservation(left)),
  );
}

function resourceLabel(type: RoomResourceType): string {
  return RESOURCES.find((resource) => resource.id === type)?.label ?? "Resource";
}

function purposeLabel(purpose: RoomPurpose): string {
  return PURPOSES.find((item) => item.id === purpose)?.label ?? "Reserved";
}

function unitFeatureSummary(unit: RoomUnit): string {
  return unit.features?.map((feature) => feature.label).join(" · ") ?? "";
}

export function RoomsSchedulerApp({
  initialSnapshot,
  mode,
  displayName,
  bookingEnabled,
  initialScreen = "availability",
  previewMode = false,
  initialDayOf = null,
  priorityWorkflowsEnabled = false,
  roomsPushEnabled = false,
  initialVerified = true,
}: {
  initialSnapshot: RoomsSnapshotView;
  mode: RoomsSchedulerMode;
  displayName?: string;
  bookingEnabled: boolean;
  initialScreen?: RoomsSchedulerScreen;
  previewMode?: boolean;
  initialDayOf?: RoomsDayOfView | null;
  priorityWorkflowsEnabled?: boolean;
  roomsPushEnabled?: boolean;
  initialVerified?: boolean;
}) {
  const [snapshot, setSnapshot] = useState(initialSnapshot);
  const [dayOf, setDayOf] = useState<RoomsDayOfView | null>(initialDayOf);
  const [screen, setScreen] = useState<RoomsSchedulerScreen>(initialScreen);
  const [resource, setResource] = useState<RoomResourceType>("room");
  const [start, setStart] = useState("10:00");
  const [end, setEnd] = useState("11:00");
  const [purpose, setPurpose] = useState<Exclude<RoomPurpose, "blocked">>("contact");
  const [purposeDetails, setPurposeDetails] = useState("");
  const [preferredUnitId, setPreferredUnitId] = useState("");
  const [accessReason, setAccessReason] = useState("");
  const [assignedLabel, setAssignedLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  // A second Confirm tap lands in its own event task, so `busy` may still read
  // false when it arrives. Refs settle synchronously and are the only reliable
  // re-entry guard; the `disabled` attributes below are the visible half.
  const submittingReservation = useRef(false);
  const submittingAccess = useRef(false);
  const pollInFlight = useRef<Promise<void> | null>(null);
  const initialCycleStarted = useRef(false);
  const waitlistInFlight = useRef<Promise<void> | null>(null);
  const reservationsInFlight = useRef<Set<string>>(new Set());
  const [pendingReservationIds, setPendingReservationIds] = useState<string[]>([]);
  // Day-of controls are guarded by their own key — a reservation id for the
  // per-card tools, an offer id for a transfer response — so one saving control
  // never freezes an unrelated one.
  const dayOfInFlight = useRef<Set<string>>(new Set());
  const [pendingDayOfKeys, setPendingDayOfKeys] = useState<string[]>([]);
  const [lastVerifiedAt, setLastVerifiedAt] = useState<number | null>(() => initialVerified ? Date.now() : null);
  const [freshness, setFreshness] = useState<"live" | "stale" | "offline" | "reconnecting">(
    initialVerified && !(mode === "member" && priorityWorkflowsEnabled) ? "live" : "stale",
  );
  const [waitlistEntries, setWaitlistEntries] = useState<RoomWaitlistEntryView[]>([]);
  const [waitlistError, setWaitlistError] = useState("");
  const [waitlistBusy, setWaitlistBusy] = useState(false);
  const [offlineNotice, setOfflineNotice] = useState(false);
  const online = useOnline();

  const units = useMemo(
    () => snapshot.units.filter((unit) => unit.resourceType === resource),
    [resource, snapshot.units],
  );
  const validEnds = useMemo(() => END_MINUTES
    .filter((candidate) => candidate > minutes(start))
    .map(timeValue)
    .filter((candidate) => units.some((unit) => availableFor(snapshot, unit.id, start, candidate))),
  [snapshot, start, units]);
  const availableUnits = useMemo(
    () => units.filter((unit) => availableFor(snapshot, unit.id, start, end)),
    [end, snapshot, start, units],
  );

  const refresh = useCallback(async (date = snapshot.date) => {
    if (previewMode || mode !== "member") return;
    if (!online) {
      setFreshness("offline");
      throw new Error("You are offline. The last verified schedule remains visible.");
    }
    const next = await partnerFetch<RoomsSnapshotView>(`/api/rooms/snapshot?date=${encodeURIComponent(date)}`);
    setSnapshot(next);
    setLastVerifiedAt(Date.now());
  }, [mode, online, previewMode, snapshot.date]);

  const refreshWaitlist = useCallback(() => {
    if (previewMode || mode !== "member" || !priorityWorkflowsEnabled) return Promise.resolve();
    if (waitlistInFlight.current) return waitlistInFlight.current;
    const work = (async () => {
      if (!online) {
        const message = "Your private waitlist could not be verified while you are offline.";
        setWaitlistError(message);
        setFreshness("offline");
        throw new Error(message);
      }
      try {
        const response = await partnerFetch<{ entries: RoomWaitlistEntryView[] }>("/api/rooms/waitlist");
        setWaitlistEntries(response.entries);
        setWaitlistError("");
      } catch (nextError) {
        const message = nextError instanceof Error ? nextError.message : "Your private waitlist could not be verified.";
        setWaitlistError(message);
        setFreshness(online ? "stale" : "offline");
        throw nextError;
      }
    })();
    const tracked = work.finally(() => {
      if (waitlistInFlight.current === tracked) waitlistInFlight.current = null;
    });
    waitlistInFlight.current = tracked;
    return tracked;
  }, [mode, online, priorityWorkflowsEnabled, previewMode]);

  const refreshPublic = useCallback(async (date = snapshot.date) => {
    if (previewMode || mode === "member") return;
    if (!online) {
      setFreshness("offline");
      throw new Error("You are offline. The last verified schedule remains visible.");
    }
    const response = await fetch(`/api/rooms/public-snapshot?date=${encodeURIComponent(date)}`, {
      cache: "no-store",
    });
    if (response.status === 304) {
      setLastVerifiedAt(Date.now());
      setFreshness("live");
      return;
    }
    if (!response.ok) throw new Error("The public schedule could not be refreshed.");
    const next = publicRoomsSnapshot(await response.json() as PublicProjection);
    setSnapshot(next);
    setLastVerifiedAt(Date.now());
  }, [mode, online, previewMode, snapshot.date]);

  const poll = useCallback(() => {
    if (previewMode) return Promise.resolve();
    if (pollInFlight.current) return pollInFlight.current;
    const work = (async () => {
      if (!online) {
        setFreshness("offline");
        return;
      }
      setFreshness((current) => current === "live" ? "reconnecting" : current);
      try {
        if (mode === "member") {
          // The shared server pool is max:1. Verify the schedule first, then
          // the private waitlist; never start both reads in the same tick.
          await refresh(snapshot.date);
          await refreshWaitlist();
        } else {
          await refreshPublic(snapshot.date);
        }
        setFreshness("live");
      } catch {
        setFreshness(online ? "stale" : "offline");
      }
    })();
    const tracked = work.finally(() => {
      if (pollInFlight.current === tracked) pollInFlight.current = null;
    });
    pollInFlight.current = tracked;
    return tracked;
  }, [mode, online, previewMode, refresh, refreshPublic, refreshWaitlist, snapshot.date]);

  useEffect(() => {
    if (previewMode) return;
    const timer = window.setInterval(() => { void poll(); }, 8_000);
    const handleOnline = () => {
      setOfflineNotice(false);
      setFreshness("reconnecting");
      void poll();
    };
    const handleOffline = () => {
      setOfflineNotice(true);
      setFreshness("offline");
    };
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, [poll, previewMode]);

  useEffect(() => {
    if (previewMode || mode !== "member" || !priorityWorkflowsEnabled || initialCycleStarted.current) return;
    initialCycleStarted.current = true;
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) void poll();
    });
    return () => { cancelled = true; };
  }, [mode, poll, priorityWorkflowsEnabled, previewMode]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (lastVerifiedAt && Date.now() - lastVerifiedAt > 15_000) {
        setFreshness((current) => current === "live" ? "stale" : current);
      }
    }, 1_000);
    return () => window.clearInterval(timer);
  }, [lastVerifiedAt]);

  async function changeDate(date: string) {
    if (date === snapshot.date) return;
    setError("");
    if (mode === "public" || mode === "access-request") {
      if (previewMode) {
        setSnapshot((current) => ({
          ...current,
          date,
          services: previewServiceBands(date),
          schedule: initialSnapshot.schedule.filter((reservation) => reservation.date === date),
        }));
        return;
      }
      setBusy(true);
      try {
        await refreshPublic(date);
      } catch (nextError) {
        setError(nextError instanceof Error ? nextError.message : "The schedule could not be refreshed.");
        setFreshness(online ? "stale" : "offline");
      } finally {
        setBusy(false);
      }
      return;
    }
    setBusy(true);
    try {
      await refresh(date);
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : "The schedule could not be refreshed.");
      setFreshness(online ? "stale" : "offline");
    } finally {
      setBusy(false);
    }
  }

  function chooseStart(value: string) {
    if (!bookingEnabled || mode !== "member") return;
    const nextEnd = END_MINUTES
      .map(timeValue)
      .find((candidate) => minutes(candidate) > minutes(value)
        && units.some((unit) => availableFor(snapshot, unit.id, value, candidate)));
    setStart(value);
    setEnd(nextEnd ?? timeValue(minutes(value) + 30));
    setError("");
    setScreen("ending");
  }

  async function submitAccess() {
    if (submittingAccess.current) return;
    if (previewMode) {
      setScreen("access-submitted");
      setNotice("Access request submitted for coordinator review.");
      return;
    }
    submittingAccess.current = true;
    setBusy(true);
    setError("");
    try {
      // No `Idempotency-Key` here on purpose: partnerFetch derives a stable key
      // from the request signature, and a caller-supplied random one would
      // override it and let a double tap create a second request.
      await partnerFetch("/api/rooms/access-requests", {
        method: "POST",
        body: JSON.stringify({ reason: accessReason }),
      });
      setScreen("access-submitted");
      setNotice("Access request submitted for coordinator review.");
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : "The access request could not be submitted.");
    } finally {
      submittingAccess.current = false;
      setBusy(false);
    }
  }

  async function submitReservation() {
    if (submittingReservation.current) return;
    if (purpose === "other" && !purposeDetails.trim()) {
      setError("Briefly describe the Other purpose before continuing.");
      return;
    }
    if (!availableUnits.length) {
      setError("No numbered unit remains open for the whole span. Choose another time.");
      return;
    }
    if (previewMode) {
      const assignedUnit = preferredUnitId
        ? availableUnits.find((unit) => unit.id === preferredUnitId)
        : availableUnits[0];
      setAssignedLabel(assignedUnit?.label ?? resourceLabel(resource));
      setScreen("success");
      setNotice("Reservation confirmed.");
      return;
    }
    submittingReservation.current = true;
    setBusy(true);
    setError("");
    try {
      // Same rule as above: partnerFetch's signature-derived key is what makes
      // a repeated Confirm resolve to the one reservation the member intended.
      const result = await partnerFetch<{ assignment: { unitId: string } }>("/api/rooms/reservations", {
        method: "POST",
        body: JSON.stringify({
          date: snapshot.date,
          start,
          end,
          resourceType: resource,
          purpose,
          purposeDetails,
          preferredUnitId: preferredUnitId || undefined,
        }),
      });
      setAssignedLabel(snapshot.units.find((unit) => unit.id === result.assignment.unitId)?.label ?? resourceLabel(resource));
      await refresh();
      setScreen("success");
      setNotice("Reservation confirmed.");
    } catch (nextError) {
      const suggestion = nextError instanceof PartnerHttpError && typeof nextError.details?.suggestedEnd === "string"
        ? nextError.details.suggestedEnd
        : null;
      setError(suggestion
        ? `${nextError instanceof Error ? nextError.message : "The reservation could not be confirmed."} Try ending at ${timeLabel(suggestion)}.`
        : nextError instanceof Error ? nextError.message : "The reservation could not be confirmed.");
    } finally {
      submittingReservation.current = false;
      setBusy(false);
    }
  }

  async function submitWaitlist() {
    if (previewMode) {
      setNotice("You are on the priority waitlist. We will offer the next opening in order.");
      setScreen("availability");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await partnerFetch("/api/rooms/waitlist", {
        method: "POST",
        body: JSON.stringify({
          date: snapshot.date,
          start,
          end,
          resourceType: resource,
          purpose,
          purposeDetails,
          preferredUnitId: preferredUnitId || undefined,
        }),
      });
      await refreshWaitlist();
      setNotice("You are on the priority waitlist. We will offer the next opening in order.");
      setScreen("availability");
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : "The waitlist request could not be saved.");
    } finally {
      setBusy(false);
    }
  }

  async function runWaitlistAction(path: string, success: string): Promise<void> {
    setWaitlistBusy(true);
    setError("");
    try {
      await partnerFetch(path, { method: "POST", body: JSON.stringify({}) });
      await refreshWaitlist();
      setNotice(success);
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : "That waitlist change could not be saved.");
    } finally {
      setWaitlistBusy(false);
    }
  }

  async function reservationAction(id: string, action: "cancel" | "end", nextEnd?: string) {
    if (previewMode) {
      setNotice(action === "cancel" ? "Reservation cancelled and its time is open again." : "Reservation ended early and its released time is open again.");
      return;
    }
    // Guarded per reservation, not globally: a member with several spans can
    // still act on a different card while one card is saving.
    if (reservationsInFlight.current.has(id)) return;
    reservationsInFlight.current.add(id);
    setPendingReservationIds((current) => [...current, id]);
    setBusy(true);
    setError("");
    try {
      await partnerFetch(`/api/rooms/reservations/${encodeURIComponent(id)}/${action === "cancel" ? "cancel" : "end-early"}`, {
        method: "POST",
        body: JSON.stringify(action === "end" ? { end: nextEnd } : {}),
      });
      await refresh();
      setNotice(action === "cancel" ? "Reservation cancelled and its time is open again." : "Reservation ended early and its released time is open again.");
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : "The reservation change could not be saved.");
    } finally {
      reservationsInFlight.current.delete(id);
      setPendingReservationIds((current) => current.filter((item) => item !== id));
      setBusy(reservationsInFlight.current.size > 0);
    }
  }

  async function refreshDayOf() {
    if (previewMode || mode !== "member" || !dayOf) return;
    setDayOf(await partnerFetch<RoomsDayOfView>("/api/rooms/day-of"));
  }

  /**
   * One guarded runner for every day-of control. `key` is the reservation or
   * offer the control belongs to, so a second tap on the same control is
   * dropped while the first is still in flight.
   *
   * It RETURNS whether the change actually landed. Swallowing that was a real
   * defect: the issue-report form cleared and collapsed on a rejected report,
   * so a member whose wording tripped the sensitive-content screen lost
   * everything they had typed and had to write it again from memory.
   */
  async function runDayOf(
    key: string,
    successNotice: string,
    work: () => Promise<void>,
  ): Promise<boolean> {
    if (previewMode) {
      setNotice(successNotice);
      return true;
    }
    if (dayOfInFlight.current.has(key)) return false;
    dayOfInFlight.current.add(key);
    setPendingDayOfKeys((current) => [...current, key]);
    setError("");
    try {
      await work();
      await refresh();
      await refreshDayOf();
      setNotice(successNotice);
      return true;
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : "That change could not be saved.");
      return false;
    } finally {
      dayOfInFlight.current.delete(key);
      setPendingDayOfKeys((current) => current.filter((item) => item !== key));
    }
  }

  const dayOfHandlers: DayOfHandlers = {
    checkIn: (id) => runDayOf(id, "Check-in recorded. Nothing else changes.", async () => {
      await partnerFetch(`/api/rooms/reservations/${encodeURIComponent(id)}/check-in`, {
        method: "POST",
        body: JSON.stringify({}),
      });
    }),
    extend: (id, version) => runDayOf(id, "Reservation extended by 30 minutes.", async () => {
      await partnerFetch(`/api/rooms/reservations/${encodeURIComponent(id)}/extend`, {
        method: "POST",
        body: JSON.stringify({ additionalMinutes: 30, version }),
      });
    }),
    setReminder: (id, enabled, leadMinutes) => runDayOf(
      id,
      enabled
        ? `Saved: remind me ${leadMinutes} minutes before. Push delivery uses a generic LV Zion update.`
        : "Reminder turned off.",
      async () => {
        await partnerFetch(`/api/rooms/reservations/${encodeURIComponent(id)}/reminder`, {
          method: "POST",
          body: JSON.stringify({ enabled, leadMinutes }),
        });
      },
    ),
    addToCalendar: (id, includePurpose) => runDayOf(
      `calendar:${id}`,
      includePurpose
        ? "Calendar file downloaded with your purpose included."
        : "Calendar file downloaded with time and resource only.",
      async () => {
        const response = await fetch(
          `/api/rooms/reservations/${encodeURIComponent(id)}/calendar`,
          {
            method: "POST",
            credentials: "same-origin",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ includePurpose }),
          },
        );
        if (!response.ok) {
          // Say what the server actually said — "not your reservation" and
          // "this reservation is no longer active" are different problems, and
          // a flat message left the member with no idea which one they hit.
          const detail = await response.json().catch(() => null) as
            { error?: { message?: string } } | null;
          throw new Error(
            detail?.error?.message || "The calendar file could not be created.",
          );
        }
        const blob = await response.blob();
        // jsdom and any browser without object URLs simply skips the download;
        // the export itself already succeeded on the server.
        if (typeof URL.createObjectURL !== "function") return;
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = "lv-zion-study-rooms.ics";
        link.click();
        URL.revokeObjectURL(url);
      },
    ),
    offerTransfer: (id, version) => runDayOf(
      id,
      "Transfer offered. Your reservation is unchanged until another approved member accepts.",
      async () => {
        await partnerFetch(`/api/rooms/reservations/${encodeURIComponent(id)}/transfer`, {
          method: "POST",
          body: JSON.stringify({ version }),
        });
      },
    ),
    revokeTransfer: (offerId) => runDayOf(offerId, "Transfer offer withdrawn.", async () => {
      await partnerFetch(`/api/rooms/transfer-offers/${encodeURIComponent(offerId)}/revoke`, {
        method: "POST",
        body: JSON.stringify({}),
      });
    }),
    acceptTransfer: (offerId) => runDayOf(offerId, "The reservation is now yours.", async () => {
      await partnerFetch(`/api/rooms/transfer-offers/${encodeURIComponent(offerId)}/accept`, {
        method: "POST",
        body: JSON.stringify({}),
      });
    }),
    reportIssue: (unitId, reservationId, reportText) => runDayOf(
      `issue:${reservationId}`,
      "Report sent to the coordinators. Availability is unchanged.",
      async () => {
        await partnerFetch("/api/rooms/issue-reports", {
          method: "POST",
          body: JSON.stringify({ resourceUnitId: unitId, reservationId, reportText }),
        });
      },
    ),
  };

  function go(next: RoomsSchedulerScreen) {
    setScreen(next);
    setError("");
  }

  const publicMode = mode === "public";
  const accessMode = mode === "access-request";

  return (
    <div className={styles.canvas}>
      <a className={styles.skipLink} href="#rooms-scheduler-main">Skip to Study Rooms</a>
      <div className={styles.shell} data-design-ready data-unified-mode={mode} data-unified-state={screen}>
        <header className={styles.header}>
          <Link href="/" className={styles.brand} aria-label="LV Zion home">
            <span className={styles.brandMark} aria-hidden="true"><DoorOpen /></span>
            <span><small>LV Zion</small><strong>Study Rooms</strong></span>
          </Link>
          <div className={styles.headerMeta}>
            <span>Next service days · Tue + Sat</span>
            <span className={styles.liveDot} role="status" aria-live="polite">
              <span aria-hidden="true" />
              {offlineNotice || freshness === "offline" ? "Offline · last verified" : freshness === "live" ? "Live schedule" : freshness === "reconnecting" ? "Reconnecting" : "Stale · verify before acting"}
              {snapshot.lastUpdatedAt ? ` · Data updated ${new Date(snapshot.lastUpdatedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}` : ""}
              {lastVerifiedAt ? ` · Last verified ${new Date(lastVerifiedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}` : ""}
            </span>
            {publicMode ? <Link className={styles.primaryButton} href="/signin?returnTo=/rooms">Sign in to book</Link> : <span className={styles.liveDot}><span aria-hidden="true" /> {displayName ?? "Rooms account"}</span>}
            {mode === "member" && roomsPushEnabled && !previewMode ? <RoomsPushControl /> : null}
          </div>
        </header>
        <nav className={styles.nav} aria-label="Study Rooms navigation">
          <button type="button" aria-current={screen === "availability" ? "page" : undefined} className={screen === "availability" ? styles.navActive : ""} onClick={() => go("availability")}><LayoutGrid aria-hidden="true" /> Availability</button>
          {mode === "member" ? <button type="button" aria-current={screen === "mine" ? "page" : undefined} className={screen === "mine" ? styles.navActive : ""} onClick={() => go(snapshot.myReservations.length ? "mine" : "empty")}><CalendarDays aria-hidden="true" /> My reservations</button> : null}
          {mode === "member" && priorityWorkflowsEnabled ? <button type="button" aria-current={screen === "waitlist-inbox" ? "page" : undefined} className={screen === "waitlist-inbox" ? styles.navActive : ""} onClick={() => go("waitlist-inbox")}><ListChecks aria-hidden="true" /> My waitlist</button> : null}
          {accessMode ? <button type="button" aria-current={screen === "access-request" ? "page" : undefined} className={screen === "access-request" ? styles.navActive : ""} onClick={() => go("access-request")}><ShieldCheck aria-hidden="true" /> Request access</button> : null}
        </nav>
        <main id="rooms-scheduler-main" className={styles.main} tabIndex={-1}>
          {notice ? <div className={styles.notice} role="status" style={{ margin: "16px 44px 0" }}>{notice}</div> : null}
          {error ? <div className={styles.warning} role="alert" style={{ margin: "16px 44px 0" }}><Info aria-hidden="true" /><span>{error}</span></div> : null}
          {busy ? <div className={styles.notice} role="status" style={{ margin: "16px 44px 0" }}>Saving your Study Rooms change…</div> : null}
          {screen === "availability" ? <Availability
            snapshot={snapshot}
            resource={resource}
            setResource={(value) => { setResource(value); setPreferredUnitId(""); }}
            mode={mode}
            bookingEnabled={bookingEnabled}
            priorityWorkflowsEnabled={priorityWorkflowsEnabled}
            changeDate={changeDate}
            chooseStart={chooseStart}
            onRequestAccess={() => go("access-request")}
            onJoinWaitlist={() => go("waitlist")}
          /> : null}
          {screen === "waitlist" ? <WaitlistForm
            snapshot={snapshot}
            resource={resource}
            setResource={setResource}
            start={start}
            end={end}
            setStart={setStart}
            setEnd={setEnd}
            purpose={purpose}
            setPurpose={setPurpose}
            purposeDetails={purposeDetails}
            setPurposeDetails={setPurposeDetails}
            submit={submitWaitlist}
            back={() => go("availability")}
            busy={busy}
          /> : null}
          {screen === "waitlist-inbox" ? <WaitlistInbox
            entries={waitlistEntries}
            error={waitlistError}
            busy={waitlistBusy}
            claim={(offerId) => runWaitlistAction(`/api/rooms/waitlist/offers/${encodeURIComponent(offerId)}/claim`, "Offer claimed. Your reservation is confirmed.")}
            pass={(offerId) => runWaitlistAction(`/api/rooms/waitlist/offers/${encodeURIComponent(offerId)}/pass`, "Offer passed. You remain in the queue for a later opening.")}
            withdraw={(entryId) => runWaitlistAction(`/api/rooms/waitlist/${encodeURIComponent(entryId)}/withdraw`, "You left the waitlist.")}
            back={() => go("availability")}
          /> : null}
          {screen === "access-request" ? <AccessRequest
            reason={accessReason}
            setReason={setAccessReason}
            submit={submitAccess}
            go={() => go("availability")}
            busy={busy}
          /> : null}
          {screen === "access-submitted" ? <Success
            eyebrow="REQUEST SENT"
            title="A coordinator has your request."
            body="You can sign in now. Booking appears here after Study Rooms access is approved."
            actionLabel="View availability"
            onAction={() => go("availability")}
          /> : null}
          {screen === "ending" ? <Ending
            snapshot={snapshot}
            resource={resource}
            start={start}
            end={end}
            validEnds={validEnds}
            setEnd={setEnd}
            next={() => go("details")}
            back={() => go("availability")}
          /> : null}
          {screen === "details" ? <Details
            snapshot={snapshot}
            resource={resource}
            start={start}
            end={end}
            purpose={purpose}
            setPurpose={setPurpose}
            purposeDetails={purposeDetails}
            setPurposeDetails={setPurposeDetails}
            preferredUnitId={preferredUnitId}
            setPreferredUnitId={setPreferredUnitId}
            availableUnits={availableUnits}
            next={() => go("confirmation")}
            back={() => go("ending")}
          /> : null}
          {screen === "confirmation" ? <Confirmation
            snapshot={snapshot}
            resource={resource}
            start={start}
            end={end}
            purpose={purpose}
            preferredUnitId={preferredUnitId}
            availableUnits={availableUnits}
            confirm={submitReservation}
            back={() => go("details")}
            busy={busy}
          /> : null}
          {screen === "success" ? <Success
            eyebrow="RESERVATION CONFIRMED"
            title="Your span is held."
            body={`${assignedLabel} · ${dateLabel(snapshot.date)} · ${timeLabel(start)}–${timeLabel(end)}. Shared schedules show only abbreviated detail.`}
            actionLabel="Open My Reservations"
            onAction={() => go("mine")}
            secondaryLabel="Done"
            onSecondary={() => go("availability")}
          /> : null}
          {screen === "mine" || screen === "empty" ? <MyReservations
            snapshot={snapshot}
            empty={screen === "empty"}
            action={reservationAction}
            pendingIds={pendingReservationIds}
            back={() => go("availability")}
            dayOf={dayOf}
            dayOfHandlers={dayOfHandlers}
            dayOfPendingKeys={pendingDayOfKeys}
          /> : null}
          {screen === "error" ? <Success eyebrow="SCHEDULE UNAVAILABLE" title="The latest schedule could not be verified." body="No reservation was changed. Retry when your connection returns." actionLabel="Try again" onAction={() => go("availability")} /> : null}
        </main>
      </div>
    </div>
  );
}

function Availability({
  snapshot,
  resource,
  setResource,
  mode,
  bookingEnabled,
  priorityWorkflowsEnabled,
  changeDate,
  chooseStart,
  onRequestAccess,
  onJoinWaitlist,
}: {
  snapshot: RoomsSnapshotView;
  resource: RoomResourceType;
  setResource: (value: RoomResourceType) => void;
  mode: RoomsSchedulerMode;
  bookingEnabled: boolean;
  priorityWorkflowsEnabled: boolean;
  changeDate: (date: string) => void;
  chooseStart: (value: string) => void;
  onRequestAccess: () => void;
  onJoinWaitlist: () => void;
}) {
  const currentResource = RESOURCES.find((item) => item.id === resource) ?? RESOURCES[0];
  const dates = snapshot.eligibleDates;
  const publicMode = mode === "public";
  const accessMode = mode === "access-request";
  const resourceUnits = snapshot.units.filter((unit) => unit.resourceType === resource);
  const timelineStyle = { "--resource-count": String(resourceUnits.length) } as CSSProperties;
  return (
    <section className={styles.content} aria-labelledby="rooms-availability-title">
      <div className={styles.heroRow}>
        <div>
          <p className={styles.kicker}>{dateLabel(snapshot.date)} · {publicMode ? "PUBLIC VIEW" : accessMode ? "ROOMS ACCESS" : "SIGNED IN"}</p>
          <h1 id="rooms-availability-title">{publicMode ? "See which resources are Open or Reserved." : "Choose an open span through your day."}</h1>
          <p className={styles.lede}>{publicMode ? "Names and purposes stay private on this public board. Sign in to request a booking." : accessMode ? "Browse the same full-day board, then request Rooms access once you are signed in." : "Pick a start, name the exact ending, and keep the whole span open on one numbered unit."}</p>
        </div>
        <div className={styles.heroNote}><ShieldCheck aria-hidden="true" /><span>{publicMode ? "Public board" : accessMode ? "Access pending" : "Shared view"}<br /><strong>{publicMode || accessMode ? "Open / Reserved only" : "Abbreviated names only"}</strong></span></div>
      </div>
      <div className={styles.dayPicker} aria-label="Eligible Study Rooms dates">
        {dates.map((date, index) => {
          const parts = dateParts(date);
          return <button type="button" key={date} className={date === snapshot.date ? styles.dayActive : ""} onClick={() => changeDate(date)} aria-pressed={date === snapshot.date}><small>{parts.month}</small><strong>{parts.day}</strong><span>{parts.weekday} · {index === 0 ? "Next" : "Also eligible"}</span></button>;
        })}
      </div>
      <div className={styles.resourceTabs} aria-label="Resource type">
        {RESOURCES.map((item) => {
          const Icon = item.icon;
          const count = snapshot.units.filter((unit) => unit.resourceType === item.id).length;
          return <button type="button" key={item.id} className={resource === item.id ? styles.tabActive : ""} aria-pressed={resource === item.id} onClick={() => setResource(item.id)}><span><Icon aria-hidden="true" /> {item.label}</span><small>{count} numbered units · {item.detail}</small></button>;
        })}
      </div>
      <div className={styles.scheduleIntro}><div><strong>Full-day schedule</strong><span>10:00 AM–11:00 PM · scroll within the board</span></div><span className={styles.legend}><i className={styles.openSwatch} /> Open <i className={styles.reservedSwatch} /> Reserved</span></div>
      <div className={styles.timeline} style={timelineStyle} role="region" aria-label={`${currentResource.label} full-day schedule`}>
        <div className={styles.timelineHeader}><span>Time</span>{resourceUnits.map((unit) => <span key={unit.id}>{unit.label}{unitFeatureSummary(unit) ? ` · ${unitFeatureSummary(unit)}` : ""}</span>)}</div>
        {START_MINUTES.map((slotMinutes) => {
          const slot = timeValue(slotMinutes);
          const service = snapshot.services?.find((block) => minutes(block.start) === slotMinutes);
          const closure = snapshot.closures?.find((block) => minutes(block.start) === slotMinutes);
          return <div className={styles.timelineRowGroup} key={slot}>
            {service ? <div className={styles.serviceBand}><span>{service.label} · unavailable</span><small>{timeLabel(service.start)}–{timeLabel(service.end)}</small></div> : null}
            {closure ? <div className={styles.serviceBand}><span>{closure.label}</span><small>{timeLabel(closure.start)}–{timeLabel(closure.end)}</small></div> : null}
            <div className={styles.timelineRow}>
              <time dateTime={`${snapshot.date}T${slot}:00`}>{timeLabel(slot)}</time>
              {resourceUnits.map((unit) => {
                const reservation = reservationAt(snapshot, unit.id, slot);
                const blocked = Boolean(service && overlaps(slotMinutes, slotMinutes + 30, minutes(service.start), minutes(service.end)))
                  || Boolean(closure && overlaps(slotMinutes, slotMinutes + 30, minutes(closure.start), minutes(closure.end)));
                if (blocked) return <span className={styles.blockedCell} key={unit.id}><span>Unavailable</span></span>;
                if (reservation) return <span className={`${styles.reservedCell} ${minutes(reservation.start) === slotMinutes ? styles.reservedStart : minutes(reservation.end) === slotMinutes + 30 ? styles.reservedEnd : styles.reservedMiddle}`} key={unit.id}><span>{publicMode || accessMode ? "Reserved" : reservation.displayName}</span><small>{publicMode || accessMode ? "Shared schedule" : (reservation.purposeLabel ?? purposeLabel(reservation.purpose))}</small></span>;
                if (publicMode) return <Link className={styles.openCell} key={unit.id} href="/signin?returnTo=/rooms" aria-label={`${unit.label} open at ${timeLabel(slot)}. Sign in to book.`}><span>Open</span><small>Sign in to book</small></Link>;
                if (accessMode) return <button className={styles.openCell} key={unit.id} type="button" onClick={onRequestAccess} aria-label={`${unit.label} open at ${timeLabel(slot)}. Request Rooms access.`}><span>Open</span><small>Request access</small></button>;
                if (!bookingEnabled) return <span className={styles.openCell} key={unit.id}><span>Open</span><small>Booking unavailable</small></span>;
                return <button className={styles.openCell} key={unit.id} type="button" onClick={() => chooseStart(slot)} aria-label={`Choose ${timeLabel(slot)} start for ${unit.label}`}><span>Open</span><small>Choose start</small></button>;
              })}
            </div>
          </div>;
        })}
      </div>
      <div className={styles.actionStrip}><div><Info aria-hidden="true" /><span>{publicMode ? "Names and purposes never appear on this public board." : accessMode ? "Your account needs a Rooms grant before it can reserve." : "The server confirms one numbered unit for the complete span."}</span></div>{accessMode ? <button type="button" className={styles.primaryButton} onClick={onRequestAccess}>Request Rooms access <ArrowRight aria-hidden="true" /></button> : publicMode ? <Link className={styles.primaryButton} href="/signin?returnTo=/rooms">Sign in to request a booking <ArrowRight aria-hidden="true" /></Link> : priorityWorkflowsEnabled ? <button type="button" className={styles.secondaryButton} onClick={onJoinWaitlist}>Join priority waitlist <ArrowRight aria-hidden="true" /></button> : null}</div>
    </section>
  );
}

function AccessRequest({ reason, setReason, submit, go, busy }: { reason: string; setReason: (value: string) => void; submit: () => void; go: () => void; busy: boolean }) {
  return <section className={styles.contentNarrow} aria-labelledby="rooms-access-title"><p className={styles.kicker}>ROOMS ACCESS · SIGNED IN</p><h1 id="rooms-access-title">Request access before you reserve.</h1><p className={styles.lede}>A coordinator reviews the request. You do not need to re-enter your name or email.</p><div className={styles.formCard}><label>Why do you need Study Rooms access?<textarea value={reason} onChange={(event) => setReason(event.target.value)} maxLength={500} placeholder="Optional context for the coordinator" /></label><div className={styles.notice}><ShieldCheck aria-hidden="true" /><span>Keep names, phone numbers, and private study details out of this note.</span></div><div className={styles.formFoot}><button type="button" className={styles.linkButton} onClick={go}><ArrowLeft aria-hidden="true" /> Back to availability</button><button type="button" className={styles.primaryButton} onClick={submit} disabled={busy}>Submit request <ArrowRight aria-hidden="true" /></button></div></div></section>;
}

function WaitlistInbox({
  entries,
  error,
  busy,
  claim,
  pass,
  withdraw,
  back,
}: {
  entries: RoomWaitlistEntryView[];
  error: string;
  busy: boolean;
  claim: (offerId: string) => void;
  pass: (offerId: string) => void;
  withdraw: (entryId: string) => void;
  back: () => void;
}) {
  return <section className={styles.contentNarrow} aria-labelledby="rooms-waitlist-inbox-title">
    <p className={styles.kicker}>MY WAITLIST · PRIVATE</p>
    <h1 id="rooms-waitlist-inbox-title">Your place in line.</h1>
    <p className={styles.lede}>Priority category is set by the server. A live offer stays open for 15 minutes or until the span starts.</p>
    {error ? <div className={styles.warning} role="status"><Info aria-hidden="true" /><span>{error} The schedule is stale until the next verified update.</span></div> : null}
    {!entries.length ? <div className={styles.statePanel}><p className={styles.kicker}>MY WAITLIST</p><h2>No active waitlist entries.</h2><p>Join from an unavailable span to keep your place for the next opening.</p></div> : <div className={styles.reservationList}>
      {entries.map((entry) => {
        const offer = entry.offer;
        return <article className={styles.reservationCard} key={entry.id} data-waitlist-entry-id={entry.id}>
          <div className={styles.cardTop}><span className={styles.badge}>{entry.status === "offered" ? "Offer ready" : entry.status === "waiting" ? "Waiting" : entry.status}</span><span>Priority {entry.priorityLevel}</span></div>
          <h2>{resourceLabel(entry.resourceType)}</h2>
          <p>{dateLabel(entry.date)} · {timeLabel(entry.start)}–{timeLabel(entry.end)}</p>
          <small>{offer?.state === "pending" ? `Claim by ${new Date(offer.expiresAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}.` : entry.status === "expired" ? "This offer expired; the queue was advanced." : entry.status === "withdrawn" ? "You left this waitlist." : entry.status === "claimed" ? "Claimed — your Study Rooms reservation is confirmed." : "You remain in priority/FIFO order for the next opening."}</small>
          {offer?.state === "pending" ? <div className={styles.cardActions}>
            <button type="button" className={styles.primaryButton} disabled={busy} onClick={() => claim(offer.id)}>Claim offer</button>
            <button type="button" className={styles.secondaryButton} disabled={busy} onClick={() => pass(offer.id)}>Pass</button>
            <button type="button" className={styles.linkButton} disabled={busy} onClick={() => withdraw(entry.id)}>Withdraw</button>
          </div> : entry.status === "waiting" ? <div className={styles.cardActions}><button type="button" className={styles.linkButton} disabled={busy} onClick={() => withdraw(entry.id)}>Withdraw</button></div> : null}
        </article>;
      })}
    </div>}
    <button type="button" className={styles.linkButton} onClick={back}><ArrowLeft aria-hidden="true" /> Back to availability</button>
  </section>;
}

function WaitlistForm({
  snapshot, resource, setResource, start, end, setStart, setEnd, purpose,
  setPurpose, purposeDetails, setPurposeDetails, submit, back, busy,
}: {
  snapshot: RoomsSnapshotView;
  resource: RoomResourceType;
  setResource: (value: RoomResourceType) => void;
  start: string;
  end: string;
  setStart: (value: string) => void;
  setEnd: (value: string) => void;
  purpose: Exclude<RoomPurpose, "blocked">;
  setPurpose: (value: Exclude<RoomPurpose, "blocked">) => void;
  purposeDetails: string;
  setPurposeDetails: (value: string) => void;
  submit: () => void;
  back: () => void;
  busy: boolean;
}) {
  return <section className={styles.contentNarrow} aria-labelledby="rooms-waitlist-title">
    <p className={styles.kicker}>PRIORITY WAITLIST · {dateLabel(snapshot.date)}</p>
    <h1 id="rooms-waitlist-title">Keep your place for the next opening.</h1>
    <p className={styles.lede}>Offers follow the server-derived priority category, then the time you joined. An offer stays open for 15 minutes or until the span starts.</p>
    <div className={styles.formCard}>
      <label>Resource<select value={resource} onChange={(event) => setResource(event.target.value as RoomResourceType)}>{RESOURCES.map((item) => <option value={item.id} key={item.id}>{item.label}</option>)}</select></label>
      <div className={styles.confirmSummary}><label><small>Start</small><select value={start} onChange={(event) => setStart(event.target.value)}>{START_MINUTES.map((value) => <option value={timeValue(value)} key={value}>{timeLabel(timeValue(value))}</option>)}</select></label><label><small>End</small><select value={end} onChange={(event) => setEnd(event.target.value)}>{END_MINUTES.filter((value) => value > minutes(start)).map((value) => <option value={timeValue(value)} key={value}>{timeLabel(timeValue(value))}</option>)}</select></label></div>
      <fieldset><legend>Purpose</legend><div className={styles.choiceGrid}>{PURPOSES.map((item) => <button type="button" key={item.id} className={purpose === item.id ? styles.choiceActive : styles.choiceButton} aria-pressed={purpose === item.id} onClick={() => setPurpose(item.id)}><strong>{item.label}</strong></button>)}</div></fieldset>
      {purpose === "other" ? <label>Briefly describe the purpose<textarea value={purposeDetails} onChange={(event) => setPurposeDetails(event.target.value)} maxLength={240} required /></label> : null}
      <div className={styles.notice}><ShieldCheck aria-hidden="true" /><span>We will never put your name, purpose, or room details in a push payload or lock-screen notification.</span></div>
      <div className={styles.formFoot}><button type="button" className={styles.linkButton} onClick={back}><ArrowLeft aria-hidden="true" /> Back</button><button type="button" className={styles.primaryButton} onClick={submit} disabled={busy || minutes(end) <= minutes(start)}>Join waitlist <ArrowRight aria-hidden="true" /></button></div>
    </div>
  </section>;
}

function Ending({ snapshot, resource, start, end, validEnds, setEnd, next, back }: { snapshot: RoomsSnapshotView; resource: RoomResourceType; start: string; end: string; validEnds: string[]; setEnd: (value: string) => void; next: () => void; back: () => void }) {
  return <section className={styles.contentNarrow} aria-labelledby="rooms-ending-title"><p className={styles.kicker}>OPEN SPAN · {dateLabel(snapshot.date)} · {resourceLabel(resource)}</p><h1 id="rooms-ending-title">How long do you need?</h1><p className={styles.lede}>Pick the actual ending. The room will not stay yours after this time.</p><div className={styles.formCard}><div className={styles.confirmSummary}><span><small>Starting</small><strong>{timeLabel(start)}</strong></span><span><small>Selected ending</small><strong>{timeLabel(end)}</strong></span></div><div className={styles.endingGrid}>{validEnds.length ? validEnds.map((value, index) => <button type="button" key={value} className={value === end ? styles.endingActive : styles.endingButton} aria-pressed={value === end} onClick={() => setEnd(value)}><strong>{timeLabel(value)}</strong><small>{index === 2 ? "Recommended" : "Available"}</small></button>) : <div className={styles.warning}><Info aria-hidden="true" /><span>No continuous ending remains. Choose another start.</span></div>}</div><div className={styles.formFoot}><button type="button" className={styles.linkButton} onClick={back}><ArrowLeft aria-hidden="true" /> Change start</button><button type="button" className={styles.primaryButton} onClick={next} disabled={!validEnds.includes(end)}>Continue <ArrowRight aria-hidden="true" /></button></div></div></section>;
}

function Details({ snapshot, resource, start, end, purpose, setPurpose, purposeDetails, setPurposeDetails, preferredUnitId, setPreferredUnitId, availableUnits, next, back }: { snapshot: RoomsSnapshotView; resource: RoomResourceType; start: string; end: string; purpose: Exclude<RoomPurpose, "blocked">; setPurpose: (value: Exclude<RoomPurpose, "blocked">) => void; purposeDetails: string; setPurposeDetails: (value: string) => void; preferredUnitId: string; setPreferredUnitId: (value: string) => void; availableUnits: RoomUnit[]; next: () => void; back: () => void }) {
  return <section className={styles.contentNarrow} aria-labelledby="rooms-details-title"><p className={styles.kicker}>{dateLabel(snapshot.date)} · {resourceLabel(resource)} · {timeLabel(start)}–{timeLabel(end)}</p><h1 id="rooms-details-title">Tell us what this is for.</h1><p className={styles.lede}>Purpose is abbreviated on shared boards. Authorized coordinators can see details when needed.</p><div className={styles.formCard}><fieldset><legend>Purpose</legend><div className={styles.choiceGrid}>{PURPOSES.map((item) => <button type="button" key={item.id} className={purpose === item.id ? styles.choiceActive : styles.choiceButton} aria-pressed={purpose === item.id} onClick={() => setPurpose(item.id)}><strong>{item.label}</strong><small>{item.id === "contact" ? "Highest priority category" : "Shared as a safe label"}</small></button>)}</div></fieldset>{purpose === "other" ? <label>Briefly describe the purpose<textarea value={purposeDetails} onChange={(event) => setPurposeDetails(event.target.value)} maxLength={240} required /></label> : null}<label>Optional numbered unit preference<select aria-label="Preferred numbered unit" value={preferredUnitId} onChange={(event) => setPreferredUnitId(event.target.value)}><option value="">Any available</option>{availableUnits.map((unit) => <option key={unit.id} value={unit.id}>{unit.label}{unitFeatureSummary(unit) ? ` · ${unitFeatureSummary(unit)}` : ""}</option>)}</select></label><div className={styles.notice}><Info aria-hidden="true" /><span>Only units open for the complete {timeLabel(start)}–{timeLabel(end)} window are offered. The server will not silently substitute a selected unit.</span></div><div className={styles.formFoot}><button type="button" className={styles.linkButton} onClick={back}><ArrowLeft aria-hidden="true" /> Back</button><button type="button" className={styles.primaryButton} onClick={next} disabled={!availableUnits.length}>Review reservation <ArrowRight aria-hidden="true" /></button></div></div></section>;
}

function Confirmation({ snapshot, resource, start, end, purpose, preferredUnitId, availableUnits, confirm, back, busy }: { snapshot: RoomsSnapshotView; resource: RoomResourceType; start: string; end: string; purpose: Exclude<RoomPurpose, "blocked">; preferredUnitId: string; availableUnits: RoomUnit[]; confirm: () => void; back: () => void; busy: boolean }) {
  const preferredLabel = preferredUnitId ? availableUnits.find((unit) => unit.id === preferredUnitId)?.label ?? "Preferred unit" : "Any available numbered unit";
  return <section className={styles.contentNarrow} aria-labelledby="rooms-confirm-title"><p className={styles.kicker}>CHECK THE SPAN · NOTHING HIDDEN</p><h1 id="rooms-confirm-title">Is this right?</h1><div className={styles.formCard}><div className={styles.confirmSummary}><span><small>Resource</small><strong>{resourceLabel(resource)}</strong></span><span><small>When</small><strong>{dateLabel(snapshot.date)} · {timeLabel(start)}–{timeLabel(end)}</strong></span><span><small>Numbered unit</small><strong>{preferredLabel}</strong></span><span><small>Purpose</small><strong>{purposeLabel(purpose)}</strong></span></div><div className={styles.notice}><ShieldCheck aria-hidden="true" /><span>Shared schedules abbreviate your name and purpose. The exact unit is confirmed by the server.</span></div><div className={styles.formFoot}><button type="button" className={styles.linkButton} onClick={back}><ArrowLeft aria-hidden="true" /> Edit details</button><button type="button" className={styles.primaryButton} onClick={confirm} disabled={busy} aria-busy={busy || undefined}>Confirm reservation <Check aria-hidden="true" /></button></div></div></section>;
}

function Success({ eyebrow, title, body, actionLabel, onAction, secondaryLabel, onSecondary }: { eyebrow: string; title: string; body: string; actionLabel: string; onAction: () => void; secondaryLabel?: string; onSecondary?: () => void }) {
  return <section className={styles.successPanel} aria-labelledby="rooms-success-title"><div className={styles.successIcon}><Check aria-hidden="true" /></div><p className={styles.kicker}>{eyebrow}</p><h1 id="rooms-success-title">{title}</h1><p>{body}</p><div className={styles.buttonStack}><button type="button" className={styles.primaryButton} onClick={onAction}>{actionLabel} <ArrowRight aria-hidden="true" /></button>{secondaryLabel && onSecondary ? <button type="button" className={styles.secondaryButton} onClick={onSecondary}>{secondaryLabel}</button> : null}</div></section>;
}

/**
 * Every reservation the member owns gets its own card. The plan puts no cap on
 * how many spans a member may hold, and the snapshot already returns all of
 * them, so showing only the first one hid a real booking together with the only
 * controls that could cancel or shorten it.
 */
function MyReservations({ snapshot, empty, action, pendingIds, back, dayOf, dayOfHandlers, dayOfPendingKeys }: { snapshot: RoomsSnapshotView; empty: boolean; action: (id: string, action: "cancel" | "end", end?: string) => Promise<void>; pendingIds: string[]; back: () => void; dayOf: RoomsDayOfView | null; dayOfHandlers: DayOfHandlers; dayOfPendingKeys: string[] }) {
  const reservations = orderedReservations(snapshot.myReservations);
  const history = snapshot.recentHistory ?? [];
  const activity: RoomActivityUpdate[] = snapshot.recentActivity ?? [];
  const primary = reservations[0];
  return <section className={styles.content} aria-labelledby="rooms-mine-title"><div className={styles.heroRow}><div><p className={styles.kicker}>MY RESERVATIONS · TWO RECENT UPDATES</p><h1 id="rooms-mine-title">Your spans, in one place.</h1><p className={styles.lede}>Upcoming reservations come first. Your recent history stays collapsed until you need it.</p></div><div className={styles.heroNote}><History aria-hidden="true" /><span>Signed-in shared view<br /><strong>Private detail stays yours</strong></span></div></div>{empty || !primary ? <div className={styles.statePanel}><p className={styles.kicker}>MY RESERVATIONS</p><h1>No upcoming rooms.</h1><p>Choose an opening when you are ready to plan a study or meeting.</p><button type="button" className={styles.primaryButton} onClick={back}>See availability</button></div> : <div className={styles.reservationGrid}><div className={styles.reservationList}>{reservations.map((reservation) => {
    const unitLabel = reservation.allocations[0]?.label ?? "Study Rooms resource";
    // Several cards carry the same visible "Cancel" word, so each one needs a
    // spoken name that says which span it releases.
    const spanName = `${unitLabel} on ${dateLabel(reservation.date)} at ${timeLabel(reservation.start)}`;
    const actionable = isActiveReservation(reservation);
    const saving = pendingIds.includes(reservation.id);
    const earlyEndOptions = actionable
      ? END_MINUTES.map(timeValue).filter((value) => minutes(value) > minutes(reservation.start) && minutes(value) < minutes(reservation.end))
      : [];
    // Day-of tools exist only when the server says the child flag is on AND
    // this exact reservation is one it returned state for.
    const dayOfState = actionable
      ? dayOf?.reservations.find((item) => item.reservationId === reservation.id) ?? null
      : null;
    return <article className={styles.reservationCard} key={reservation.id} data-reservation-id={reservation.id}><div className={styles.cardTop}><span className={styles.badge}>{reservation.status === "confirmed" ? "Upcoming" : reservation.status === "pending_legacy" ? "Legacy request" : reservation.status}</span><span>{dateLabel(reservation.date)}</span></div><h2>{unitLabel}</h2><p>{timeLabel(reservation.start)}–{timeLabel(reservation.end)} · {purposeLabel(reservation.purpose)}</p><small>Shared boards use abbreviated names and safe purpose labels.</small>{actionable ? <div className={styles.cardActions}><button type="button" className={styles.dangerButton} disabled={saving} aria-busy={saving || undefined} aria-label={`Cancel ${spanName}`} onClick={() => void action(reservation.id, "cancel")}>Cancel</button>{earlyEndOptions.length ? <label className={styles.secondaryButton}>End early<select aria-label={`New ending for ${spanName}`} disabled={saving} defaultValue="" onChange={(event) => { if (event.target.value) void action(reservation.id, "end", event.target.value); }}><option value="">Choose time</option>{earlyEndOptions.map((value) => <option key={value} value={value}>{timeLabel(value)}</option>)}</select></label> : null}</div> : null}{dayOfState ? <DayOfTools state={dayOfState} spanName={spanName} handlers={dayOfHandlers} pendingKeys={dayOfPendingKeys} leadOptions={dayOf?.reminderLeadOptions ?? []} defaultLead={dayOf?.defaultReminderLeadMinutes ?? 30} /> : null}</article>;
  })}</div><article className={styles.activityCard}><div className={styles.cardTop}><span className={styles.badgeMuted}>Recent updates</span><span>{activity.length || 2} items</span></div><ul>{(activity.length ? activity : [{ id: "activity-confirmed", kind: "created", date: primary.date, start: primary.start, end: primary.end, resourceLabel: primary.allocations[0]?.label ?? "Study Rooms resource", purpose: purposeLabel(primary.purpose), occurredAt: primary.createdAt } as RoomActivityUpdate, { id: "activity-private", kind: "completed", date: primary.date, start: primary.start, end: primary.end, resourceLabel: "Shared schedule", purpose: "Purpose kept private", occurredAt: primary.createdAt } as RoomActivityUpdate]).slice(0, 2).map((item) => <li key={item.id}><Clock3 aria-hidden="true" /><span><strong>{item.kind === "cancelled" ? "Reservation cancelled" : item.kind === "ended_early" ? "Reservation ended early" : item.kind === "created" ? "Reservation confirmed" : "Reservation update"}</strong><small>{item.resourceLabel} · {dateLabel(item.date, false)} · {item.purpose}</small></span></li>)}</ul></article></div>}{dayOf ? <TransferInbox offers={dayOf.transferOffers.open} handlers={dayOfHandlers} pendingKeys={dayOfPendingKeys} /> : null}<details className={styles.history}><summary><History aria-hidden="true" /> Recent 90-day history <ChevronDown aria-hidden="true" /></summary>{history.length ? history.map((item) => <div className={styles.historyRows} key={item.id}><span>{dateLabel(item.date, false)}</span><strong>{item.allocations[0]?.label ?? "Study Rooms resource"}</strong><span>{item.status === "cancelled" ? "Cancelled" : item.endedEarlyAt ? "Ended early" : `${timeLabel(item.start)}–${timeLabel(item.end)}`}</span></div>) : <div className={styles.historyRows}><span>No recent history</span><strong>Study Rooms</strong><span>Your completed and cancelled reservations will appear here.</span></div>}</details><button type="button" className={styles.linkButton} onClick={back}><ArrowLeft aria-hidden="true" /> Back to availability</button></section>;
}

/** Each handler resolves to whether the change actually landed on the server. */
export type DayOfHandlers = {
  checkIn: (reservationId: string) => Promise<boolean>;
  extend: (reservationId: string, version: number) => Promise<boolean>;
  setReminder: (reservationId: string, enabled: boolean, leadMinutes: number) => Promise<boolean>;
  addToCalendar: (reservationId: string, includePurpose: boolean) => Promise<boolean>;
  offerTransfer: (reservationId: string, version: number) => Promise<boolean>;
  revokeTransfer: (offerId: string) => Promise<boolean>;
  acceptTransfer: (offerId: string) => Promise<boolean>;
  reportIssue: (unitId: string, reservationId: string, reportText: string) => Promise<boolean>;
};

/**
 * The day-of controls for one reservation the member owns.
 *
 * Every control here is optional and additive. Skipping the check-in costs
 * nothing, a report changes no availability, and offering a transfer leaves the
 * reservation exactly as it was until somebody accepts.
 */
function DayOfTools({
  state,
  spanName,
  handlers,
  pendingKeys,
  leadOptions,
  defaultLead,
}: {
  state: RoomDayOfReservationState;
  spanName: string;
  handlers: DayOfHandlers;
  pendingKeys: string[];
  leadOptions: number[];
  defaultLead: number;
}) {
  const [includePurpose, setIncludePurpose] = useState(false);
  const [reportText, setReportText] = useState("");
  const [reportOpen, setReportOpen] = useState(false);
  const saving = pendingKeys.includes(state.reservationId);
  const exporting = pendingKeys.includes(`calendar:${state.reservationId}`);
  const reporting = pendingKeys.includes(`issue:${state.reservationId}`);
  const leads = leadOptions.length ? leadOptions : [defaultLead];
  const reminderLead = state.reminder?.leadMinutes ?? defaultLead;
  const reminderOn = state.reminder?.enabled ?? false;
  const offer = state.transferOffer;

  return <div className={styles.cardActions} data-day-of-for={state.reservationId}>
    {state.checkedInAt
      ? <span className={styles.badgeMuted} data-checked-in="true">Checked in</span>
      : <button
        type="button"
        className={styles.secondaryButton}
        disabled={saving || !state.checkInAvailable}
        aria-label={`I'm here for ${spanName}`}
        onClick={() => void handlers.checkIn(state.reservationId)}
      >I&rsquo;m here</button>}
    <button
      type="button"
      className={styles.secondaryButton}
      disabled={saving || !state.extension.available}
      aria-describedby={state.extension.reason ? `rooms-extend-why-${state.reservationId}` : undefined}
      aria-label={`Extend ${spanName} by 30 minutes`}
      onClick={() => void handlers.extend(state.reservationId, state.version)}
    >Extend 30 min</button>
    {/* A `title` tooltip does not exist on a phone, which is where this app is
        mostly used, so the reason a disabled Extend cannot be tapped is
        rendered as text next to it. */}
    {state.extension.reason
      ? <small id={`rooms-extend-why-${state.reservationId}`} data-extend-reason={state.reservationId}>
        {state.extension.reason}
      </small>
      : null}
    <label className={styles.secondaryButton}>
      <input
        type="checkbox"
        checked={reminderOn}
        aria-label={`Remind me before ${spanName}`}
        disabled={saving}
        onChange={(event) => void handlers.setReminder(
          state.reservationId,
          event.target.checked,
          reminderLead,
        )}
      />
      Remind me
      <select
        aria-label={`Reminder lead time for ${spanName}`}
        value={String(reminderLead)}
        disabled={saving || !reminderOn}
        onChange={(event) => void handlers.setReminder(
          state.reservationId,
          true,
          Number(event.target.value),
        )}
      >{leads.map((value) => <option key={value} value={String(value)}>{value} min before</option>)}</select>
    </label>
    {reminderOn
      ? <small data-reminder-status={state.reservationId}>
        Saved. Reminders use the generic LV Zion lock-screen update when delivered.
      </small>
      : null}
    <label className={styles.secondaryButton}>
      <input
        type="checkbox"
        checked={includePurpose}
        aria-label={`Include the purpose in the calendar file for ${spanName}`}
        onChange={(event) => setIncludePurpose(event.target.checked)}
      />
      Include purpose
    </label>
    <button
      type="button"
      className={styles.secondaryButton}
      disabled={exporting}
      aria-label={`Add ${spanName} to calendar`}
      onClick={() => void handlers.addToCalendar(state.reservationId, includePurpose)}
    >Add to calendar</button>
    {offer
      ? <button
        type="button"
        className={styles.secondaryButton}
        disabled={pendingKeys.includes(offer.id)}
        aria-label={`Withdraw the transfer offer for ${spanName}`}
        onClick={() => void handlers.revokeTransfer(offer.id)}
      >Withdraw transfer</button>
      : <button
        type="button"
        className={styles.secondaryButton}
        disabled={saving}
        aria-label={`Offer ${spanName} to another approved member`}
        onClick={() => void handlers.offerTransfer(state.reservationId, state.version)}
      >Offer transfer</button>}
    <button
      type="button"
      className={styles.linkButton}
      aria-expanded={reportOpen}
      aria-label={`Report a problem with ${spanName}`}
      onClick={() => setReportOpen((current) => !current)}
    >Report a problem</button>
    {reportOpen ? <div className={styles.formCard} style={{ width: "100%" }}>
      <label>Describe the problem
        <textarea
          value={reportText}
          maxLength={500}
          aria-label={`Problem with ${spanName}`}
          onChange={(event) => setReportText(event.target.value)}
        />
      </label>
      <div className={styles.notice}>
        <Info aria-hidden="true" />
        <span>Words only. Reporting a problem never changes availability, and never cancels or holds anything. Keep names, phone numbers, and study details out of it.</span>
      </div>
      <button
        type="button"
        className={styles.primaryButton}
        disabled={reporting || reportText.trim().length < 10 || !state.unitId}
        onClick={() => {
          if (!state.unitId) return;
          // Clear and collapse ONLY when the server accepted it. A rejected
          // report — a phone number the screen caught, say — keeps every word
          // the member typed so they can edit it instead of rewriting it.
          void handlers.reportIssue(state.unitId, state.reservationId, reportText.trim())
            .then((sent) => {
              if (!sent) return;
              setReportText("");
              setReportOpen(false);
            });
        }}
      >Send report</button>
    </div> : null}
  </div>;
}

/**
 * Transfers other members have offered. Each row carries the window, resource,
 * safe purpose label, and the offering member's abbreviated name — the same
 * detail a signed-in shared board already shows, and nothing more.
 */
function TransferInbox({
  offers,
  handlers,
  pendingKeys,
}: {
  offers: RoomTransferOfferView[];
  handlers: DayOfHandlers;
  pendingKeys: string[];
}) {
  if (!offers.length) return null;
  return <div className={styles.formCard} data-transfer-inbox="true">
    <strong>Reservations offered to you</strong>
    {offers.map((offer) => <div className={styles.historyRows} key={offer.id} data-transfer-offer-id={offer.id}>
      <span>{dateLabel(offer.date, false)}</span>
      <strong>{offer.unitLabel}</strong>
      <span>{timeLabel(offer.start)}–{timeLabel(offer.end)} · {offer.purposeLabel} · from {offer.offeredByPublicName}</span>
      <button
        type="button"
        className={styles.primaryButton}
        disabled={pendingKeys.includes(offer.id)}
        aria-label={`Accept ${offer.unitLabel} on ${dateLabel(offer.date)} at ${timeLabel(offer.start)}`}
        onClick={() => void handlers.acceptTransfer(offer.id)}
      >Accept</button>
    </div>)}
    <div className={styles.notice}>
      <ShieldCheck aria-hidden="true" />
      <span>Accepting makes the reservation yours. Until then nothing changes for the member who offered it.</span>
    </div>
  </div>;
}
