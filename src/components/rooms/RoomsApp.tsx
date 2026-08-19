"use client";

import {
  ArrowLeft,
  ArrowRight,
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock3,
  DoorOpen,
  LayoutGrid,
  ListChecks,
  LoaderCircle,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Tv,
  X,
} from "lucide-react";
import Link from "next/link";
import { FormEvent, Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";

import { PartnerHttpError, partnerFetch } from "@/lib/partner/client-http";
import type { RoomCapabilities, RoomHoldOccupancy, RoomPurpose, RoomPublicServiceBand, RoomResourceType, RoomUnit } from "@/lib/rooms/types";
import { useOnline } from "@/lib/use-online";

import approved from "./design/rooms-directions.module.css";
import styles from "./rooms-app.module.css";

type RoomAllocation = {
  resourceType: RoomResourceType;
  unitId: string;
  label: string;
};

export type RoomReservationView = {
  id: string;
  date: string;
  start: string;
  end: string;
  originalEnd: string;
  displayName: string;
  purpose: RoomPurpose;
  purposeLabel?: string;
  purposeDetails?: string;
  status: "confirmed" | "pending_legacy" | "cancelled" | "declined";
  isMine: boolean;
  ownerUserId?: string;
  allocations: RoomAllocation[];
  endedEarlyAt: string | null;
  cancelledAt: string | null;
  createdAt: string;
  version: number;
  legacyBundle?: boolean;
  requestedResourceTypes?: string[];
};

export type RoomsSnapshotView = {
  date: string;
  lastUpdatedAt?: string | null;
  eligibleDates: string[];
  capabilities: RoomCapabilities;
  units: RoomUnit[];
  schedule: RoomReservationView[];
  holds?: RoomHoldOccupancy[];
  myReservations: RoomReservationView[];
  services?: RoomPublicServiceBand[];
  closures?: Array<{ start: string; end: string; label: string }>;
  recentHistory?: RoomReservationView[];
  recentActivity?: Array<{
    id: string;
    kind: "created" | "cancelled" | "ended_early" | "completed";
    date: string;
    start: string;
    end: string;
    resourceLabel: string;
    purpose: string;
    occurredAt: string;
  }>;
};

export type ManagementSnapshot = {
  date: string;
  lastUpdatedAt?: string | null;
  reservations: Array<RoomReservationView & { privateNote?: string }>;
  members: Array<{ id: string; displayName: string }>;
};

type CoordinatorAppointment = {
  id: string;
  userId: string;
  displayName: string;
  startedAt: string;
  endedAt: string | null;
};

type CoordinatorCandidate = {
  id: string;
  displayName: string;
  isActiveCoordinator: boolean;
};

function previewManagementSnapshot(snapshot: RoomsSnapshotView): ManagementSnapshot {
  const first = snapshot.schedule[0];
  const second = snapshot.schedule[2];
  const third = snapshot.schedule[3];
  const reservations: ManagementSnapshot["reservations"] = [];
  if (first) reservations.push({ ...first, end: "11:30", originalEnd: "11:30", privateNote: "Set out the welcome Bible before the study." });
  if (second) reservations.push({ ...second, privateNote: "" });
  if (third) reservations.push({ ...third, start: "11:00", end: "12:00", originalEnd: "12:00", privateNote: "" });
  return {
    date: snapshot.date,
    reservations,
    members: [
      { id: "usr_preview", displayName: "Grace Lee" },
      { id: "usr_preview_elena", displayName: "Elena Martinez" },
      { id: "usr_preview_isaac", displayName: "Isaac Vega" },
    ],
  };
}

export type RoomsScreen = "availability" | "end-time" | "details" | "success" | "mine" | "manage" | "empty" | "loading" | "error";

const PURPOSES: Array<{ id: Exclude<RoomPurpose, "blocked">; label: string }> = [
  { id: "contact", label: "Contact" },
  { id: "new-member", label: "New Member" },
  { id: "group", label: "Group Study" },
  { id: "study-member", label: "Study Member" },
  { id: "meeting", label: "Meeting" },
  { id: "other", label: "Other" },
];

const RESOURCE_LABELS: Record<RoomResourceType, string> = {
  room: "Study rooms",
  whiteboard: "Whiteboards",
  tv: "TVs",
};

const ALL_TIMES = Array.from({ length: 27 }, (_, index) => minutesTime(600 + index * 30));
const START_TIMES = ALL_TIMES.slice(0, -1);
const PAGE_SIZE = 5;
const PAGE_STEP = 2;

function minutesTime(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

function minutes(value: string): number {
  const [hours, mins] = value.split(":").map(Number);
  return hours * 60 + mins;
}

function timeLabel(value: string): string {
  const valueMinutes = minutes(value);
  const hour = Math.floor(valueMinutes / 60);
  const minute = valueMinutes % 60;
  const suffix = hour >= 12 ? "PM" : "AM";
  const twelveHour = hour % 12 || 12;
  return `${twelveHour}:${String(minute).padStart(2, "0")} ${suffix}`;
}

function dateLabel(value: string, long = true): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    weekday: long ? "long" : "short",
    month: long ? "long" : "short",
    day: "numeric",
  }).format(new Date(`${value}T12:00:00Z`));
}

function dateParts(value: string): { month: string; day: string; weekday: string } {
  const date = new Date(`${value}T12:00:00Z`);
  return {
    month: new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short" }).format(date).toUpperCase(),
    day: new Intl.DateTimeFormat("en-US", { timeZone: "UTC", day: "numeric" }).format(date),
    weekday: new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "short" }).format(date).toUpperCase(),
  };
}

function purposeLabel(purpose: RoomPurpose): string {
  return PURPOSES.find((item) => item.id === purpose)?.label ?? "Reserved";
}

function serviceBlocks(date: string): Array<{ start: number; end: number; label: string }> {
  const weekday = new Date(`${date}T12:00:00Z`).getUTCDay();
  return weekday === 6
    ? [
        { start: 540, end: 600, label: "Morning service · 9:00–10:00 AM" },
        { start: 900, end: 960, label: "Afternoon service · 3:00–4:00 PM" },
        { start: 1200, end: 1260, label: "Evening service · 8:00–9:00 PM" },
      ]
    : [{ start: 1200, end: 1260, label: "Evening service · 8:00–9:00 PM" }];
}

function timelineBounds(date: string): { start: number; end: number } {
  const saturday = new Date(`${date}T12:00:00Z`).getUTCDay() === 6;
  return { start: saturday ? 540 : 600, end: 1380 };
}

function compactRange(start: string, end: string): string {
  const short = (value: string) => {
    const label = timeLabel(value);
    return {
      time: label.replace(":00", "").replace(/ (AM|PM)$/, ""),
      suffix: label.endsWith(" AM") ? "a" : "p",
    };
  };
  const from = short(start);
  const to = short(end);
  return from.suffix === to.suffix
    ? `${from.time}–${to.time}${to.suffix}`
    : `${from.time}${from.suffix}–${to.time}${to.suffix}`;
}

function overlaps(start: number, end: number, otherStart: number, otherEnd: number): boolean {
  return start < otherEnd && otherStart < end;
}

function bookableRange(date: string, start: string, end: string): boolean {
  const startMinutes = minutes(start);
  const endMinutes = minutes(end);
  return !serviceBlocks(date).some((block) => overlaps(startMinutes, endMinutes, block.start, block.end));
}

function allocationFor(reservation: RoomReservationView, unitId: string): RoomAllocation | undefined {
  return reservation.allocations.find((allocation) => allocation.unitId === unitId);
}

/**
 * Both lookups match on unit and time, and both must also match on DAY.
 *
 * The signed-in app never noticed the omission because its server returns one
 * day at a time, so `schedule` could only ever hold the selected day. The public
 * Firebase projection does not work that way — it hands over every booking it
 * knows about — so the public board was drawing Saturday's reservations onto
 * Friday's timeline, telling the congregation a room was taken when it was
 * free. Requiring the date makes the assumption explicit instead of inherited,
 * and it is a no-op for the signed-in path where every row already matches.
 */
function reservationAt(
  schedule: RoomReservationView[],
  date: string,
  unitId: string,
  slot: string,
): RoomReservationView | undefined {
  const slotStart = minutes(slot);
  return schedule.find((reservation) => (
    reservation.date === date
    && allocationFor(reservation, unitId)
    && overlaps(slotStart, slotStart + 30, minutes(reservation.start), minutes(reservation.end))
  ));
}

function unitAvailableForRange(
  schedule: RoomReservationView[],
  date: string,
  unitId: string,
  start: string,
  end: string,
): boolean {
  return !schedule.some((reservation) => (
    reservation.date === date
    && allocationFor(reservation, unitId)
    && overlaps(minutes(start), minutes(end), minutes(reservation.start), minutes(reservation.end))
  ));
}

export function RoomsApp({
  initialSnapshot,
  displayName,
  initialUnavailable = false,
  previewMode = false,
  publicSchedule = false,
  initialScreen = "availability",
  initialStart = "10:00",
  initialEnd = "10:30",
  initialAssignedLabel = "Study Room 4",
  initialVerified = true,
}: {
  initialSnapshot: RoomsSnapshotView;
  displayName: string;
  initialUnavailable?: boolean;
  previewMode?: boolean;
  publicSchedule?: boolean;
  initialScreen?: RoomsScreen;
  initialStart?: string;
  initialEnd?: string;
  initialAssignedLabel?: string;
  initialVerified?: boolean;
}) {
  const [snapshot, setSnapshot] = useState(initialSnapshot);
  const [screen, setScreen] = useState<RoomsScreen>(initialScreen);
  const [verified, setVerified] = useState(initialVerified && !initialUnavailable);
  const [lastVerifiedAt, setLastVerifiedAt] = useState<number | null>(() => initialVerified && !initialUnavailable ? Date.now() : null);
  const [stale, setStale] = useState(!initialVerified || initialUnavailable);
  const [resource, setResource] = useState<RoomResourceType>("room");
  const [windowStart, setWindowStart] = useState(0);
  const [start, setStart] = useState(initialStart);
  const [end, setEnd] = useState(initialEnd);
  const [purpose, setPurpose] = useState<Exclude<RoomPurpose, "blocked">>("contact");
  const [purposeDetails, setPurposeDetails] = useState("");
  const [assignedLabel, setAssignedLabel] = useState(initialAssignedLabel);
  const [suggestedEnd, setSuggestedEnd] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(initialScreen === "loading");
  const online = useOnline();
  const [notice, setNotice] = useState(initialUnavailable && initialScreen !== "error" ? "The latest schedule could not be verified. No reservation was changed." : "");
  const [management, setManagement] = useState<ManagementSnapshot | null>(null);
  const [coordinators, setCoordinators] = useState<CoordinatorAppointment[]>([]);
  const [candidates, setCandidates] = useState<CoordinatorCandidate[]>([]);
  const pollInFlight = useRef<Promise<void> | null>(null);

  const units = useMemo(
    () => snapshot.units.filter((unit) => unit.resourceType === resource),
    [resource, snapshot.units],
  );
  const visibleStarts = START_TIMES.slice(windowStart, windowStart + PAGE_SIZE);

  const refreshSnapshot = useCallback(async (date = snapshot.date, quiet = false) => {
    if (previewMode || publicSchedule) return;
    if (!quiet) setLoading(true);
    try {
      const next = await partnerFetch<RoomsSnapshotView>(`/api/rooms/snapshot?date=${encodeURIComponent(date)}`);
      setSnapshot(next);
      setVerified(true);
      setLastVerifiedAt(Date.now());
      setStale(false);
      setNotice("");
      return true;
    } catch (error) {
      setStale(true);
      setNotice(error instanceof Error ? error.message : "The latest schedule could not be verified.");
      return false;
    } finally {
      if (!quiet) setLoading(false);
    }
  }, [previewMode, publicSchedule, snapshot.date]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (lastVerifiedAt && Date.now() - lastVerifiedAt > 15_000) setStale(true);
    }, 1_000);
    return () => window.clearInterval(timer);
  }, [lastVerifiedAt]);

  const poll = useCallback(() => {
    if (previewMode || publicSchedule) return Promise.resolve();
    if (pollInFlight.current) return pollInFlight.current;
    const work = (async () => {
      if (!online) {
        setStale(true);
        return;
      }
      // The shared server pool is max:1. Schedule and coordinator reads stay
      // in one single-flight cycle, in this order.
      const refreshed = await refreshSnapshot(snapshot.date, true);
      if (!refreshed) return;
      if (screen === "manage") {
        try {
          const next = await partnerFetch<ManagementSnapshot>(`/api/rooms/manage?date=${encodeURIComponent(snapshot.date)}`);
          setManagement(next);
        } catch {
          setStale(true);
          setNotice("Room Coordinator details could not be verified. The schedule is stale.");
        }
      }
    })().catch(() => {
      setStale(true);
      setNotice("The latest schedule could not be verified.");
    });
    const tracked = work.finally(() => {
      if (pollInFlight.current === tracked) pollInFlight.current = null;
    });
    pollInFlight.current = tracked;
    return tracked;
  }, [online, previewMode, publicSchedule, refreshSnapshot, screen, snapshot.date]);

  useEffect(() => {
    // `useOnline` reports the connection; this only catches up the schedule
    // once the connection returns.
    const handleOnline = () => void poll();
    const handleOffline = () => setStale(true);
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    const timer = window.setInterval(() => { void poll(); }, 8_000);
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
      window.clearInterval(timer);
    };
  }, [poll]);

  async function changeDate(index: number) {
    const date = snapshot.eligibleDates[index];
    if (!date || date === snapshot.date) return;
    setWindowStart(0);
    if (previewMode || publicSchedule) {
      setSnapshot((current) => ({
        ...current,
        date,
        schedule: initialSnapshot.schedule.filter((reservation) => reservation.date === date),
      }));
      return;
    }
    await refreshSnapshot(date);
  }

  function chooseStart(value: string) {
    setStart(value);
    const next = minutesTime(minutes(value) + 30);
    setEnd(next);
    setNotice("");
    setScreen("end-time");
  }

  const validEnds = useMemo(() => {
    const candidates = ALL_TIMES.filter((value) => minutes(value) > minutes(start));
    return candidates.filter((candidate) => (
      bookableRange(snapshot.date, start, candidate)
      && units.some((unit) => unitAvailableForRange(snapshot.schedule, snapshot.date, unit.id, start, candidate))
    ));
  }, [snapshot.date, snapshot.schedule, start, units]);

  async function reserve() {
    if (purpose === "other" && !purposeDetails.trim()) {
      setNotice("Briefly describe the Other purpose before confirming.");
      return;
    }
    if (previewMode || publicSchedule) {
      setAssignedLabel(units.at(-1)?.label ?? RESOURCE_LABELS[resource]);
      setScreen("success");
      return;
    }
    setBusy(true);
    setNotice("");
    setSuggestedEnd(null);
    try {
      const result = await partnerFetch<{
        assignment: { resourceType: RoomResourceType; unitId: string };
      }>("/api/rooms/reservations", {
        method: "POST",
        body: JSON.stringify({
          date: snapshot.date,
          start,
          end,
          resourceType: resource,
          purpose,
          purposeDetails,
        }),
      });
      setAssignedLabel(snapshot.units.find((unit) => unit.id === result.assignment.unitId)?.label ?? RESOURCE_LABELS[resource]);
      await refreshSnapshot(snapshot.date, true);
      setScreen("success");
    } catch (error) {
      const suggestion = error instanceof PartnerHttpError && typeof error.details?.suggestedEnd === "string"
        ? error.details.suggestedEnd
        : null;
      const message = error instanceof Error
        ? error.message
        : "The reservation could not be confirmed.";
      setNotice(suggestion
        ? `${message} A shorter ending at ${timeLabel(suggestion)} is still available.`
        : message);
      setSuggestedEnd(suggestion);
    } finally {
      setBusy(false);
    }
  }

  async function openManage() {
    setScreen("manage");
    if (previewMode || publicSchedule) return;
    setBusy(true);
    setNotice("");
    try {
      const data = await partnerFetch<ManagementSnapshot>(`/api/rooms/manage?date=${encodeURIComponent(snapshot.date)}`);
      setManagement(data);
      if (snapshot.capabilities.canAppointCoordinators) {
        const coordinatorData = await partnerFetch<{
          coordinators: CoordinatorAppointment[];
          candidates?: CoordinatorCandidate[];
        }>("/api/rooms/coordinators");
        setCoordinators(coordinatorData.coordinators);
        setCandidates(coordinatorData.candidates ?? []);
      }
    } catch (error) {
      setStale(true);
      setNotice(error instanceof Error ? error.message : "Room Coordinator details are unavailable.");
    } finally {
      setBusy(false);
    }
  }

  function resetJourney() {
    setLoading(false);
    setScreen(verified ? "availability" : "error");
    setStart("10:00");
    setEnd("10:30");
    setPurpose("contact");
    setPurposeDetails("");
    setNotice("");
    setSuggestedEnd(null);
  }

  async function retrySchedule() {
    const refreshed = await refreshSnapshot(snapshot.date);
    if (refreshed) setScreen("availability");
  }

  return (
    <div className={`${approved.prototypeCanvas} ${approved.openLanes} ${previewMode ? approved.captureMode : ""}`}>
      <a className={approved.skipLink} href="#rooms-main">Skip to Study Rooms</a>
      <div className={approved.prototypeShell} data-design-ready data-direction-signature="open-span">
        <header className={approved.moduleHeader}>
          <Link
            href="/"
            aria-label="Return to the LV Zion launcher"
          >
            <span className={approved.moduleMark} aria-hidden="true"><DoorOpen /></span>
            <span><small>LV Zion</small><strong>Study Rooms</strong></span>
          </Link>
          <div className={approved.headerContext}>
            <span>{publicSchedule ? "Public schedule · read-only" : previewMode ? "See the open path through the day, then reserve it." : `${displayName} · choose a calm, clear opening.`}</span>
            {!previewMode ? <small role="status">{!online ? "Offline · last verified" : stale || !verified ? "Stale · verify before acting" : "Verified schedule"}{snapshot.lastUpdatedAt ? ` · Data updated ${new Date(snapshot.lastUpdatedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}` : ""}{lastVerifiedAt ? ` · Last verified ${new Date(lastVerifiedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}` : ""}</small> : null}
            <button type="button" onClick={publicSchedule ? () => window.location.reload() : previewMode ? resetJourney : () => void (verified ? refreshSnapshot(snapshot.date) : retrySchedule())} disabled={loading && !previewMode}>
              {publicSchedule ? <RefreshCw aria-hidden="true" /> : previewMode ? <RotateCcw aria-hidden="true" /> : <RefreshCw aria-hidden="true" />} {publicSchedule ? "Refresh" : previewMode ? "Reset" : "Refresh"}
            </button>
          </div>
        </header>

        {/*
          On the public board "My reservations" and "Manage" are both hidden, so
          the bar collapses to a single tab whose only destination is the page
          already open. That is not navigation — it is a floating panel sitting
          on top of the timeline it is covering. Drop the bar when nothing in it
          leads anywhere else.
        */}
        {!publicSchedule || snapshot.capabilities.canManage ? (
        <nav className={approved.moduleNav} aria-label="Study Rooms navigation">
          <button type="button" className={screen === "availability" || ["end-time", "details", "success", "empty", "loading", "error"].includes(screen) ? approved.activeNav : ""} onClick={resetJourney}>
            <LayoutGrid aria-hidden="true" /> Availability
          </button>
          {!publicSchedule ? <button type="button" disabled={!verified} className={screen === "mine" ? approved.activeNav : ""} onClick={() => { setScreen("mine"); setNotice(""); }}>
            <CalendarDays aria-hidden="true" /> My reservations
          </button> : null}
          {snapshot.capabilities.canManage ? (
            <button type="button" disabled={!verified} className={screen === "manage" ? approved.activeNav : ""} onClick={() => void openManage()}>
              <ShieldCheck aria-hidden="true" /> Manage
            </button>
          ) : null}
        </nav>
        ) : null}

        <main id="rooms-main" tabIndex={-1} className={approved.prototypeMain} data-prototype-screen={screen}>
          {!online ? <div className={styles.offlineNotice} role="status">You are offline. The last verified schedule remains visible; changes wait until you reconnect.</div> : null}
          {notice ? <div className={styles.errorNotice} role="alert">{notice}</div> : null}
          {suggestedEnd ? <button className={styles.recoveryAction} type="button" onClick={() => { setEnd(suggestedEnd); setSuggestedEnd(null); setNotice(""); setScreen("details"); }}>Use the {timeLabel(suggestedEnd)} ending</button> : null}
          {loading ? <LoadingState date={snapshot.date} /> : null}
          {!loading && screen === "availability" ? (
            <AvailabilityView
              snapshot={snapshot}
              resource={resource}
              setResource={(value) => { setResource(value); setWindowStart(0); }}
              units={units}
              visibleStarts={visibleStarts}
              windowStart={windowStart}
              setWindowStart={setWindowStart}
              chooseStart={chooseStart}
              changeDate={changeDate}
              previewMode={previewMode}
              publicSchedule={publicSchedule}
            />
          ) : null}
          {!loading && (screen === "end-time" || screen === "details") ? (
            <BookingJourney
              snapshot={snapshot}
              resource={resource}
              start={start}
              end={end}
              validEnds={validEnds}
              screen={screen}
              setScreen={setScreen}
              setEnd={setEnd}
              purpose={purpose}
              setPurpose={setPurpose}
              purposeDetails={purposeDetails}
              setPurposeDetails={setPurposeDetails}
              reserve={reserve}
              busy={busy}
            />
          ) : null}
          {!loading && screen === "success" ? (
            <SuccessState snapshot={snapshot} assignedLabel={assignedLabel} start={start} end={end} purpose={purpose} setScreen={setScreen} />
          ) : null}
          {!loading && screen === "empty" ? (
            <MyReservations reservations={[]} previewMode={previewMode} publicSchedule={publicSchedule} busy={busy} setBusy={setBusy} setNotice={setNotice} refresh={() => refreshSnapshot(snapshot.date, true)} setScreen={setScreen} />
          ) : null}
          {!loading && screen === "error" ? (
            <CenterState type="error" setScreen={setScreen} retry={retrySchedule} />
          ) : null}
          {!loading && screen === "mine" ? (
            <MyReservations
              reservations={snapshot.myReservations}
              previewMode={previewMode}
              publicSchedule={publicSchedule}
              busy={busy}
              setBusy={setBusy}
              setNotice={setNotice}
              refresh={() => refreshSnapshot(snapshot.date, true)}
              setScreen={setScreen}
            />
          ) : null}
          {!loading && screen === "manage" ? (
            <ManageRooms
              snapshot={snapshot}
              management={management ?? (previewMode ? previewManagementSnapshot(snapshot) : null)}
              coordinators={previewMode ? [{ id: "rca_preview", userId: "usr_preview_elena", displayName: "Elena Martinez", startedAt: "2026-07-01T17:00:00.000Z", endedAt: null }] : coordinators}
              candidates={previewMode ? [{ id: "usr_preview_isaac", displayName: "Isaac Vega", isActiveCoordinator: false }] : candidates}
              previewMode={previewMode}
              publicSchedule={publicSchedule}
              busy={busy}
              setBusy={setBusy}
              setNotice={setNotice}
              reload={openManage}
            />
          ) : null}
        </main>
      </div>
      <div className={styles.screenReaderStatus} role="status" aria-live="polite">{busy ? "Saving Study Rooms change." : notice}</div>
    </div>
  );
}

function CenterState({ type, setScreen, retry }: { type: "empty" | "error"; setScreen: (screen: RoomsScreen) => void; retry?: () => Promise<void> }) {
  const error = type === "error";
  return (
    <section className={`${approved.journeyFrame} ${approved.lanesJourney} ${approved.centerState}`} role={error ? "alert" : "status"}>
      {error ? <X aria-hidden="true" /> : <DoorOpen aria-hidden="true" />}
      <p>{error ? "Schedule unavailable" : "My reservations"}</p>
      <h1>{error ? "The latest rooms could not be verified." : "You have no upcoming rooms."}</h1>
      <span>{error ? "No reservation was changed. Retry when your connection returns." : "Choose an opening when you are ready to plan a study or meeting."}</span>
      <button type="button" onClick={() => { if (error && retry) void retry(); else setScreen("availability"); }}>{error ? "Try again" : "See availability"}</button>
    </section>
  );
}

function LoadingState({ date }: { date: string }) {
  return (
    <section className={`${approved.journeyFrame} ${approved.lanesJourney} ${approved.centerState}`} role="status" aria-live="polite">
      <LoaderCircle className={approved.spinner} aria-hidden="true" />
      <p>Checking the shared room schedule</p>
      <h1>Opening {dateLabel(date)} availability.</h1>
      <span>Your last safe schedule stays visible if the connection takes longer.</span>
    </section>
  );
}

function ResourceControls({
  snapshot,
  resource,
  setResource,
  changeDate,
}: {
  snapshot: RoomsSnapshotView;
  resource: RoomResourceType;
  setResource: (value: RoomResourceType) => void;
  changeDate: (index: number) => void;
}) {
  const dateIndex = snapshot.eligibleDates.indexOf(snapshot.date);
  const resourceTypes = (["room", "whiteboard", "tv"] as RoomResourceType[])
    .filter((item) => snapshot.units.some((unit) => unit.resourceType === item));
  return (
    <div className={approved.controlCluster}>
      <div className={approved.dateControl}>
        <button type="button" onClick={() => void changeDate(dateIndex - 1)} disabled={dateIndex <= 0} aria-label="Previous eligible day"><ChevronLeft aria-hidden="true" /></button>
        <div><small>Eligible day</small><strong>{dateLabel(snapshot.date)}</strong></div>
        <button type="button" onClick={() => void changeDate(dateIndex + 1)} disabled={dateIndex >= snapshot.eligibleDates.length - 1} aria-label="Next eligible day"><ChevronRight aria-hidden="true" /></button>
      </div>
      {/*
        The public feed carries study rooms only, so this switcher renders one
        button in a two-button frame — a control that looks half-broken and
        chooses nothing. Show it only when there is a choice to make.
      */}
      {resourceTypes.length > 1 ? (
      <div className={approved.resourceControl} aria-label="Resource type">
        {resourceTypes.map((item) => {
          const count = snapshot.units.filter((unit) => unit.resourceType === item).length;
          return (
            <button key={item} type="button" aria-pressed={resource === item} onClick={() => setResource(item)}>
              {item === "room" ? <DoorOpen aria-hidden="true" /> : item === "whiteboard" ? <ListChecks aria-hidden="true" /> : <Tv aria-hidden="true" />}
              <span>{RESOURCE_LABELS[item]}</span><small>{count}</small>
            </button>
          );
        })}
      </div>
      ) : null}
    </div>
  );
}

function AvailabilityView({
  snapshot,
  resource,
  setResource,
  units,
  visibleStarts,
  windowStart,
  setWindowStart,
  chooseStart,
  changeDate,
  previewMode,
  publicSchedule,
}: {
  snapshot: RoomsSnapshotView;
  resource: RoomResourceType;
  setResource: (value: RoomResourceType) => void;
  units: RoomUnit[];
  visibleStarts: string[];
  windowStart: number;
  setWindowStart: (value: number) => void;
  chooseStart: (value: string) => void;
  changeDate: (index: number) => void;
  previewMode: boolean;
  publicSchedule: boolean;
}) {
  const nextService = serviceBlocks(snapshot.date).find((block) => block.start >= minutes(visibleStarts[0] ?? "10:00"));
  return (
    <div className={approved.lanesLayout}>
      <section className={approved.lanesHero}>
        {/*
          The public reader cannot choose anything — booking needs an account —
          so an instruction to "choose an open span" is a button that is not
          there. The public heading describes the board; the member heading
          still asks for the action.
        */}
        <div><p>{dateLabel(snapshot.date)} availability</p><h1 data-testid="rooms-availability-heading">{publicSchedule ? "See which rooms are open today." : "Choose an open span through your day."}</h1></div>
        <span>{publicSchedule ? <><span>This is the same board shown on the display in the lobby. Reserving a room needs a member account.</span> <Link className="mt-3 inline-flex min-h-11 items-center justify-center rounded-xl bg-[#2f756a] px-4 text-sm font-extrabold text-white hover:bg-[#245e55]" href="/signin?returnTo=/rooms">Sign in to book</Link></> : previewMode ? "Every opening below is confirmed instantly while it remains available." : "Every opening is confirmed instantly while one numbered unit remains open for your whole reservation."}</span>
      </section>
      <ResourceControls snapshot={snapshot} resource={resource} setResource={setResource} changeDate={changeDate} />
      <section className={approved.laneBoard} aria-labelledby="rooms-lane-title">
        <div className={approved.laneBoardHeading}>
          <div>
            <p className={styles.desktopWindowLabel} data-testid="room-window-label">{`${timeLabel(visibleStarts[0])}–${timeLabel(minutesTime(minutes(visibleStarts.at(-1) ?? "10:00") + 30))}`}</p>
            <p className={styles.mobileTimelineLabel} data-testid="room-timeline-label">Full day · {timeLabel(minutesTime(timelineBounds(snapshot.date).start))}–{timeLabel(minutesTime(timelineBounds(snapshot.date).end))}</p>
            <h2 id="rooms-lane-title">{RESOURCE_LABELS[resource]}</h2>
          </div>
          <span><Clock3 aria-hidden="true" /> Updated from the shared schedule</span>
        </div>
        <div className={`${styles.scheduleWindow} ${styles.desktopSchedule}`}>
          <div className={`${styles.scheduleGrid}`}>
            <div className={approved.laneTimes} aria-hidden="true"><span />{visibleStarts.map((slot) => <span key={slot}>{timeLabel(slot).replace(" AM", "").replace(" PM", "")}</span>)}</div>
            {units.map((unit) => (
              <div className={approved.roomLane} key={unit.id}>
                <strong>{unit.label}</strong>
                {visibleStarts.map((slot) => {
                  const occupied = reservationAt(snapshot.schedule, snapshot.date, unit.id, slot);
                  const blocked = !bookableRange(snapshot.date, slot, minutesTime(minutes(slot) + 30));
                  return occupied || blocked ? (
                    <span key={slot} className={approved.occupiedCell}>{blocked ? "Service" : occupied?.displayName}</span>
                  ) : publicSchedule ? (
                    <Link key={slot} href="/signin?returnTo=/rooms" className="flex min-h-[54px] items-center justify-center rounded-[11px] border border-[#2f756a]/50 bg-[#f8fffb] px-2 text-center text-[11px] font-extrabold text-[#2f756a] hover:bg-[#2f756a] hover:text-white" aria-label={`${unit.label} is open at ${timeLabel(slot)}. Sign in to book.`}>
                      Sign in to book
                    </Link>
                  ) : (
                    <button key={slot} type="button" disabled={publicSchedule} data-contract-action={publicSchedule ? undefined : unit.id === "room-4" && slot === "10:00" ? "open-span-start" : undefined} onClick={publicSchedule ? undefined : () => chooseStart(slot)} aria-label={publicSchedule ? `${unit.label} is open at ${timeLabel(slot)}.` : `Choose ${timeLabel(slot)} start; a numbered ${RESOURCE_LABELS[resource].toLowerCase()} unit will be assigned after the full range is checked`}>
                      Open <span className={approved.mobileTime}>{timeLabel(slot)}</span>
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
        <MobileTimeline snapshot={snapshot} resource={resource} units={units} chooseStart={chooseStart} publicSchedule={publicSchedule} />
        {nextService ? <div className={`${approved.serviceBand} ${styles.desktopServiceBand}`}><ShieldCheck aria-hidden="true" />{nextService.label}</div> : null}
        <div className={`${styles.schedulePager} ${previewMode ? styles.previewSchedulePager : ""}`}>
          <button type="button" onClick={() => setWindowStart(Math.max(0, windowStart - PAGE_STEP))} disabled={windowStart === 0}><ChevronLeft aria-hidden="true" /> Earlier</button>
          <span>{timeLabel(visibleStarts[0])} to {timeLabel(visibleStarts.at(-1) ?? visibleStarts[0])}</span>
          <button type="button" onClick={() => setWindowStart(Math.min(START_TIMES.length - PAGE_SIZE, windowStart + PAGE_STEP))} disabled={windowStart >= START_TIMES.length - PAGE_SIZE}>Later <ChevronRight aria-hidden="true" /></button>
        </div>
      </section>
    </div>
  );
}

function MobileTimeline({
  snapshot,
  resource,
  units,
  chooseStart,
  publicSchedule,
}: {
  snapshot: RoomsSnapshotView;
  resource: RoomResourceType;
  units: RoomUnit[];
  chooseStart: (value: string) => void;
  publicSchedule: boolean;
}) {
  const bounds = timelineBounds(snapshot.date);
  const services = serviceBlocks(snapshot.date);
  const timelineRows: Array<{
    slot: string;
    service?: { start: number; end: number; label: string };
  }> = [];
  for (let slotMinutes = bounds.start; slotMinutes < bounds.end;) {
    const service = services.find((block) => block.start === slotMinutes);
    if (service) {
      timelineRows.push({ slot: minutesTime(slotMinutes), service });
      slotMinutes = service.end;
    } else {
      timelineRows.push({ slot: minutesTime(slotMinutes) });
      slotMinutes += 30;
    }
  }
  const columns = `46px repeat(${units.length}, minmax(0, 1fr))`;

  return (
    <div className={styles.mobileSchedule} data-testid="mobile-room-schedule">
      <div className={styles.mobileTimelineHeader} style={{ gridTemplateColumns: columns }} aria-hidden="true">
        <span>Time</span>
        {units.map((unit) => (
          <strong key={unit.id}>
            {resource === "room" ? `R${unit.unitNumber}` : resource === "whiteboard" ? `W${unit.unitNumber}` : `TV${unit.unitNumber}`}
          </strong>
        ))}
      </div>
      <div
        className={styles.mobileTimelineBody}
        style={{
          gridTemplateColumns: columns,
          gridTemplateRows: `repeat(${timelineRows.length}, 48px)`,
        }}
        role="region"
        aria-label={`Full-day ${RESOURCE_LABELS[resource].toLowerCase()} timeline`}
      >
        {timelineRows.map(({ slot, service }, rowIndex) => {
          const slotMinutes = minutes(slot);
          if (service) {
            const serviceName = service.label.split(" · ")[0];
            return (
              <div
                className={styles.mobileTimelineService}
                style={{ gridColumn: `1 / ${units.length + 2}`, gridRow: rowIndex + 1 }}
                key={`service-${service.start}`}
                data-mobile-service={serviceName}
                role="group"
                aria-label={`${serviceName}, ${timeLabel(minutesTime(service.start))} to ${timeLabel(minutesTime(service.end))}`}
              >
                <ShieldCheck aria-hidden="true" />
                <strong>{serviceName}</strong>
                <span>{timeLabel(minutesTime(service.start))}–{timeLabel(minutesTime(service.end))}</span>
              </div>
            );
          }

          const openCount = units.filter((unit) => !reservationAt(snapshot.schedule, snapshot.date, unit.id, slot)).length;

          return (
            <Fragment key={slot}>
              {openCount > 0 && !publicSchedule ? (
                <button
                  className={`${styles.mobileTimelineTime} ${styles.mobileTimelineStart}`}
                  style={{ gridColumn: 1, gridRow: rowIndex + 1 }}
                  type="button"
                  data-mobile-start={slot}
                  data-contract-action={slot === "10:00" ? "open-span-start" : undefined}
                  onClick={() => chooseStart(slot)}
                  aria-label={`Choose ${timeLabel(slot)} start; ${openCount} of ${units.length} ${RESOURCE_LABELS[resource].toLowerCase()} open. Numbered unit assigned after confirmation.`}
                >
                  {timeLabel(slot).replace(" ", "\n")}
                </button>
              ) : (
                <time
                  className={styles.mobileTimelineTime}
                  style={{ gridColumn: 1, gridRow: rowIndex + 1 }}
                  dateTime={`${snapshot.date}T${slot}:00`}
                  data-mobile-start={slot}
                >
                  {timeLabel(slot).replace(" ", "\n")}
                </time>
              )}
              {units.map((unit, unitIndex) => {
                const occupied = reservationAt(snapshot.schedule, snapshot.date, unit.id, slot);
                if (!occupied) {
                  return (
                    publicSchedule ? <Link
                      className={styles.mobileTimelineOpen}
                      style={{ gridColumn: unitIndex + 2, gridRow: rowIndex + 1 }}
                      href="/signin?returnTo=/rooms"
                      key={`${unit.id}-${slot}`}
                      data-mobile-unit={unit.id}
                      aria-label={`${unit.label} is open at ${timeLabel(slot)}. Sign in to book.`}
                    >
                      Sign in to book
                    </Link> : <span
                      className={styles.mobileTimelineOpen}
                      style={{ gridColumn: unitIndex + 2, gridRow: rowIndex + 1 }}
                      key={`${unit.id}-${slot}`}
                      data-mobile-unit={unit.id}
                      aria-label={`${unit.label} open at ${timeLabel(slot)}`}
                    >
                      Open
                    </span>
                  );
                }

                const occupiedStart = Math.max(minutes(occupied.start), bounds.start);
                if (slotMinutes !== occupiedStart) return null;
                const occupiedEnd = Math.min(minutes(occupied.end), bounds.end);
                const span = Math.max(1, (occupiedEnd - occupiedStart) / 30);
                return (
                  <div
                    className={styles.mobileTimelineBooking}
                    style={{ gridColumn: unitIndex + 2, gridRow: `${rowIndex + 1} / span ${span}` }}
                    key={`${occupied.id}-${unit.id}`}
                    data-mobile-unit={unit.id}
                    data-mobile-reservation={occupied.id}
                    data-duration-slots={span}
                    role="group"
                    aria-label={`${unit.label}, reserved by ${occupied.displayName}${publicSchedule ? "" : ` for ${purposeLabel(occupied.purpose)}`}, ${timeLabel(occupied.start)} to ${timeLabel(occupied.end)}`}
                  >
                    <strong>{occupied.displayName}</strong>
                  <small>{publicSchedule ? "Schedule view" : purposeLabel(occupied.purpose)}</small>
                    <span>{compactRange(occupied.start, occupied.end)}</span>
                  </div>
                );
              })}
            </Fragment>
          );
        })}
      </div>
    </div>
  );
}

function BookingJourney({
  snapshot,
  resource,
  start,
  end,
  validEnds,
  screen,
  setScreen,
  setEnd,
  purpose,
  setPurpose,
  purposeDetails,
  setPurposeDetails,
  reserve,
  busy,
}: {
  snapshot: RoomsSnapshotView;
  resource: RoomResourceType;
  start: string;
  end: string;
  validEnds: string[];
  screen: "end-time" | "details";
  setScreen: (screen: RoomsScreen) => void;
  setEnd: (end: string) => void;
  purpose: Exclude<RoomPurpose, "blocked">;
  setPurpose: (purpose: Exclude<RoomPurpose, "blocked">) => void;
  purposeDetails: string;
  setPurposeDetails: (value: string) => void;
  reserve: () => void;
  busy: boolean;
}) {
  const availableUnits = snapshot.units.filter((unit) => unit.resourceType === resource && unitAvailableForRange(snapshot.schedule, snapshot.date, unit.id, start, end));
  return (
    <div className={`${approved.journeyFrame} ${approved.lanesJourney} ${busy ? styles.busy : ""}`}>
      <section className={`${approved.selectionSummary} ${approved.spanSelection}`}>
        <button type="button" onClick={() => setScreen("availability")}><ArrowLeft aria-hidden="true" /> Change opening</button>
        <p>{dateLabel(snapshot.date)} · {RESOURCE_LABELS[resource]}</p>
        <h1>Your open span.</h1>
        <div className={approved.selectedSpan} data-signature-design><span>{timeLabel(start)}</span><i aria-hidden="true" /><span>{screen === "details" ? timeLabel(end) : "Choose end"}</span></div>
        <small>The whole teal span must remain open on one numbered unit. The server makes the final assignment.</small>
      </section>
      {screen === "end-time" ? (
        <section className={approved.decisionPanel}>
          <p>Exact ending</p><h2>When should it end?</h2><span>The end you choose is the real ending—no hidden extra half hour.</span>
          <div className={approved.choiceGrid}>
            {validEnds.length ? validEnds.map((value) => (
              <button key={value} type="button" data-contract-action="rooms-ending" onClick={() => { setEnd(value); setScreen("details"); }}>{timeLabel(value)}<ArrowRight aria-hidden="true" /></button>
            )) : <div className={styles.errorNotice}>That opening is no longer continuous. Choose another start.</div>}
          </div>
        </section>
      ) : (
        <section className={approved.decisionPanel}>
          <p>Reservation details</p><h2>What will this support?</h2><span>Your signed-in LV Zion account supplies your name automatically.</span>
          <div className={approved.purposeGrid} aria-label="Reservation purpose">
            {PURPOSES.map((item) => <button key={item.id} type="button" aria-pressed={purpose === item.id} onClick={() => setPurpose(item.id)}>{item.label}</button>)}
          </div>
          {purpose === "other" ? <label className={approved.otherPurpose}><span>Briefly describe the purpose</span><input value={purposeDetails} onChange={(event) => setPurposeDetails(event.target.value)} maxLength={240} placeholder="Short description" required /></label> : null}
          <div className={approved.confirmStrip}>
            <div><small>Currently open for the full range</small><strong>{availableUnits.length} {availableUnits.length === 1 ? "unit" : "units"}</strong></div>
            <button type="button" data-contract-action="rooms-confirm" data-primary-action onClick={() => void reserve()} disabled={busy || (purpose === "other" && !purposeDetails.trim())}>{busy ? "Confirming…" : "Confirm reservation"} <ArrowRight aria-hidden="true" /></button>
          </div>
        </section>
      )}
    </div>
  );
}

function SuccessState({
  snapshot,
  assignedLabel,
  start,
  end,
  purpose,
  setScreen,
}: {
  snapshot: RoomsSnapshotView;
  assignedLabel: string;
  start: string;
  end: string;
  purpose: RoomPurpose;
  setScreen: (screen: RoomsScreen) => void;
}) {
  return (
    <section className={`${approved.journeyFrame} ${approved.lanesJourney} ${approved.successState}`}>
      <div className={approved.successMark}><Check aria-hidden="true" /></div>
      <p>Reservation confirmed</p><h1>{assignedLabel} is yours.</h1>
      <dl><div><dt>Day</dt><dd>{dateLabel(snapshot.date)}</dd></div><div><dt>Time</dt><dd>{timeLabel(start)}–{timeLabel(end)}</dd></div><div><dt>Purpose</dt><dd>{purposeLabel(purpose)}</dd></div></dl>
      <span>If you finish early, release the unused time from My reservations.</span>
      <button type="button" data-contract-action="rooms-open-mine" onClick={() => setScreen("mine")}>Open My reservations</button>
    </section>
  );
}

function MyReservations({
  reservations,
  previewMode,
  publicSchedule,
  busy,
  setBusy,
  setNotice,
  refresh,
  setScreen,
}: {
  reservations: RoomReservationView[];
  previewMode: boolean;
  publicSchedule: boolean;
  busy: boolean;
  setBusy: (value: boolean) => void;
  setNotice: (value: string) => void;
  refresh: () => Promise<unknown>;
  setScreen: (screen: RoomsScreen) => void;
}) {
  const [expanded, setExpanded] = useState<string | null>(null);
  const [ending, setEnding] = useState<string | null>(null);
  const active = reservations.filter((reservation) => ["confirmed", "pending_legacy"].includes(reservation.status));

  async function mutate(path: string, body: Record<string, unknown>, success: string) {
    if (previewMode || publicSchedule) { setNotice(success); return; }
    setBusy(true);
    try {
      await partnerFetch(path, { method: "POST", body: JSON.stringify(body) });
      await refresh();
      setNotice(success);
      setEnding(null);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "The reservation could not be changed.");
    } finally { setBusy(false); }
  }

  if (!active.length) {
    return <CenterState type="empty" setScreen={setScreen} />;
  }

  return (
    <div className={`${approved.journeyFrame} ${approved.lanesJourney} ${approved.reservationsState} ${busy ? styles.busy : ""}`}>
      <header><p>Across your signed-in devices</p><h1>My reservations</h1></header>
      {active.map((reservation, reservationIndex) => {
          const parts = dateParts(reservation.date);
          const canEndEarly = reservation.status === "confirmed"
            && minutes(reservation.end) - minutes(reservation.start) > 30
            && (!previewMode || reservationIndex === 0);
          const earlierEnds = ALL_TIMES.filter((value) => minutes(value) > minutes(reservation.start) && minutes(value) < minutes(reservation.end));
          return (
            <article className={approved.reservationCard} key={reservation.id}>
              <div className={approved.reservationDate}><span>{parts.month}</span><strong>{parts.day}</strong><small>{parts.weekday}</small></div>
              <div><p>{reservation.allocations.map((allocation) => allocation.label).join(" · ") || "Awaiting coordinator assignment"}</p><h2>{timeLabel(reservation.start)}–{timeLabel(reservation.end)}</h2><span>{purposeLabel(reservation.purpose)} · {reservation.status === "pending_legacy" ? "Legacy request" : "Confirmed instantly"}</span></div>
              <div className={approved.reservationActions}>
                {!previewMode || reservationIndex > 0 ? <button type="button" onClick={() => setExpanded(expanded === reservation.id ? null : reservation.id)}>View details</button> : null}
                {canEndEarly ? <button type="button" onClick={() => setEnding(ending === reservation.id ? null : reservation.id)}>End early</button> : null}
                {!previewMode || reservationIndex === 0 ? <button type="button" onClick={() => { if (previewMode || window.confirm("Cancel this reservation and release its time?")) void mutate(`/api/rooms/reservations/${reservation.id}/cancel`, {}, "Reservation cancelled; its time is open again."); }}>Cancel</button> : null}
              </div>
              {expanded === reservation.id ? <div className={styles.reservationDetails}>{dateLabel(reservation.date)} · {timeLabel(reservation.start)}–{timeLabel(reservation.end)} · {purposeLabel(reservation.purpose)}{reservation.purposeDetails ? ` · ${reservation.purposeDetails}` : ""}{reservation.originalEnd !== reservation.end ? ` · Ended early from ${timeLabel(reservation.originalEnd)}` : ""}</div> : null}
              {ending === reservation.id ? <div className={styles.earlyEndPanel}><strong>Choose the new exact ending</strong>{earlierEnds.map((value) => <button className={styles.inlineAction} key={value} type="button" onClick={() => void mutate(`/api/rooms/reservations/${reservation.id}/end-early`, { end: value }, `Reservation now ends at ${timeLabel(value)}.`)}>{timeLabel(value)}</button>)}</div> : null}
            </article>
          );
      })}
    </div>
  );
}

function ManageRooms({
  snapshot,
  management,
  coordinators,
  candidates,
  previewMode,
  publicSchedule,
  busy,
  setBusy,
  setNotice,
  reload,
}: {
  snapshot: RoomsSnapshotView;
  management: ManagementSnapshot | null;
  coordinators: CoordinatorAppointment[];
  candidates: CoordinatorCandidate[];
  previewMode: boolean;
  publicSchedule: boolean;
  busy: boolean;
  setBusy: (value: boolean) => void;
  setNotice: (value: string) => void;
  reload: () => Promise<void>;
}) {
  const [showAdd, setShowAdd] = useState(false);
  const [candidateId, setCandidateId] = useState("");
  const [directOwnerId, setDirectOwnerId] = useState("");
  const [endingReservationId, setEndingReservationId] = useState("");
  const [activeReservationId, setActiveReservationId] = useState("");
  const [showCoordinatorTools, setShowCoordinatorTools] = useState(false);
  const rows = management?.reservations ?? (previewMode ? snapshot.schedule.map((item) => ({ ...item, privateNote: "" })) : []);
  const confirmedCount = rows.filter((item) => item.status === "confirmed").length;
  const pendingCount = rows.filter((item) => item.status === "pending_legacy").length;

  async function manage(body: Record<string, unknown>, success: string): Promise<boolean> {
    if (previewMode || publicSchedule) { setNotice(success); return true; }
    setBusy(true);
    try {
      await partnerFetch("/api/rooms/manage", { method: "POST", body: JSON.stringify(body) });
      setNotice(success);
      await reload();
      return true;
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "The coordinator change could not be saved.");
      return false;
    } finally { setBusy(false); }
  }

  async function submitDirectAdd(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const resourceTypes = (["room", "whiteboard", "tv"] as RoomResourceType[]).filter((type) => data.get(type) === "on");
    const saved = await manage({
      action: "direct-add",
      ownerUserId: data.get("ownerUserId"),
      displayName: data.get("displayName"),
      date: data.get("date"),
      start: data.get("start"),
      end: data.get("end"),
      resourceTypes,
      purpose: data.get("purpose"),
      purposeDetails: data.get("purposeDetails"),
      privateNote: data.get("privateNote"),
    }, "Coordinator reservation added and audited.");
    if (saved) setShowAdd(false);
  }

  async function appointCoordinator() {
    if (!candidateId) return;
    if (previewMode || publicSchedule) { setNotice("Room Coordinator appointment preview saved."); return; }
    setBusy(true);
    try {
      await partnerFetch("/api/rooms/coordinators", { method: "POST", body: JSON.stringify({ userId: candidateId }) });
      setNotice("Room Coordinator appointed and audited.");
      setCandidateId("");
      await reload();
    } catch (error) { setNotice(error instanceof Error ? error.message : "The coordinator could not be appointed."); }
    finally { setBusy(false); }
  }

  return (
    <div className={`${approved.journeyFrame} ${approved.lanesJourney} ${approved.manageState} ${busy ? styles.busy : ""}`}>
      <aside>
        <p>Room coordinator</p>
        <h1>{previewMode ? "Saturday at a glance." : `${dateLabel(snapshot.date)} at a glance.`}</h1>
        <span>{previewMode ? "12 confirmed reservations · 1 legacy request" : `${confirmedCount} confirmed reservation${confirmedCount === 1 ? "" : "s"} · ${pendingCount} legacy request${pendingCount === 1 ? "" : "s"}`}</span>
        <button type="button" onClick={() => setShowAdd(!showAdd)}>{showAdd ? "Close form" : "Add reservation"}</button>
      </aside>
      <section>
        <header><h2>{showAdd ? "Add reservation" : "Day board"}</h2><span>Study rooms</span></header>
        {showAdd ? (
          <form className={styles.formGrid} onSubmit={(event) => void submitDirectAdd(event)}>
            <label className={styles.fullField}><span>Reservation owner</span><select name="ownerUserId" value={directOwnerId} onChange={(event) => setDirectOwnerId(event.target.value)}><option value="">Guest or unclaimed legacy booking</option>{(management?.members ?? []).map((member) => <option key={member.id} value={member.id}>{member.displayName}</option>)}</select></label>
            {!directOwnerId ? <label className={styles.fullField}><span>Guest or legacy display name</span><input name="displayName" maxLength={120} required /></label> : null}
            <label><span>Eligible day</span><select name="date" defaultValue={snapshot.date}>{snapshot.eligibleDates.map((date) => <option key={date} value={date}>{dateLabel(date)}</option>)}</select></label>
            <label><span>Purpose</span><select name="purpose" defaultValue="meeting">{[...PURPOSES, { id: "blocked" as const, label: "Reserved hold" }].map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
            <label><span>Starts</span><select name="start" defaultValue="10:00">{START_TIMES.map((value) => <option key={value} value={value}>{timeLabel(value)}</option>)}</select></label>
            <label><span>Ends</span><select name="end" defaultValue="10:30">{ALL_TIMES.slice(1).map((value) => <option key={value} value={value}>{timeLabel(value)}</option>)}</select></label>
            <fieldset className={styles.fullField}><legend>Resources</legend><div className={styles.checkRow}>{(["room", "whiteboard", "tv"] as RoomResourceType[]).map((type) => <label key={type}><input type="checkbox" name={type} defaultChecked={type === "room"} />{RESOURCE_LABELS[type]}</label>)}</div></fieldset>
            <label className={styles.fullField}><span>Purpose details when needed</span><input name="purposeDetails" maxLength={240} /></label>
            <label className={styles.fullField}><span>Private coordinator note</span><textarea name="privateNote" maxLength={1000} /></label>
            <button className={`${styles.primaryAction} ${styles.fullField}`} type="submit">Add confirmed reservation</button>
          </form>
        ) : (
          <div className={styles.reservationList}>
            {rows.map((reservation) => {
              const expanded = activeReservationId === reservation.id;
              const allocationLabel = reservation.allocations.map((allocation) => allocation.label).join(" · ") || "Legacy request awaiting assignment";
              return (
                <article key={reservation.id}>
                  <time>{previewMode ? `${reservation.start}–${reservation.end}` : `${timeLabel(reservation.start)}–${timeLabel(reservation.end)}`}</time>
                  <div><strong>{reservation.displayName}</strong><span>{previewMode ? allocationLabel.replace("Study ", "") : allocationLabel} · {purposeLabel(reservation.purpose)}</span></div>
                  <button type="button" aria-expanded={expanded} onClick={() => { setActiveReservationId(expanded ? "" : reservation.id); setEndingReservationId(""); }}>Manage</button>
                  {expanded ? (
                    <div className={styles.managerActionPanel}>
                      {reservation.privateNote ? <div className={styles.privateNote}><strong>Private note</strong><p>{reservation.privateNote}</p></div> : null}
                      <div className={styles.manageCardActions}>
                        {reservation.status === "pending_legacy" ? <button className={styles.primaryAction} type="button" onClick={() => void manage({ action: "approve-legacy", reservationId: reservation.id }, "Legacy request assigned and confirmed.")}>Approve legacy request</button> : null}
                        {reservation.status === "confirmed" ? <button className={styles.inlineAction} type="button" onClick={() => setEndingReservationId(endingReservationId === reservation.id ? "" : reservation.id)}>{endingReservationId === reservation.id ? "Keep ending" : "End early"}</button> : null}
                        {["confirmed", "pending_legacy"].includes(reservation.status) ? <button className={styles.dangerAction} type="button" onClick={() => { if (previewMode || window.confirm(`Cancel ${reservation.displayName}'s reservation and release its time?`)) void manage({ action: "cancel", reservationId: reservation.id }, "Reservation cancelled and audited."); }}>Cancel reservation</button> : null}
                      </div>
                      {endingReservationId === reservation.id ? <div className={styles.earlyEndPanel}><strong>Choose the new exact ending</strong>{ALL_TIMES.filter((value) => minutes(value) > minutes(reservation.start) && minutes(value) < minutes(reservation.end)).map((value) => <button className={styles.inlineAction} key={value} type="button" onClick={() => void manage({ action: "end-early", reservationId: reservation.id, end: value }, `Reservation now ends at ${timeLabel(value)}.`)}>{timeLabel(value)}</button>)}</div> : null}
                    </div>
                  ) : null}
                </article>
              );
            })}
          </div>
        )}
      </section>
      <aside className={approved.coordinatorNote}>
        <button className={styles.coordinatorPanelButton} type="button" aria-expanded={showCoordinatorTools} onClick={() => { if (snapshot.capabilities.canAppointCoordinators) setShowCoordinatorTools(!showCoordinatorTools); else setNotice("App administrators appoint Room Coordinators."); }}>
          <ShieldCheck aria-hidden="true" /><strong>Protected workspace</strong><span>Coordinator changes require a recent passkey confirmation.</span>
        </button>
        {showCoordinatorTools && snapshot.capabilities.canAppointCoordinators ? <div className={styles.coordinatorTools}>
          <div className={styles.coordinatorList}>{coordinators.filter((item) => !item.endedAt).map((item) => <div className={styles.coordinatorRow} key={item.id}><div><strong>{item.displayName}</strong><br /><span>Active since {new Date(item.startedAt).toLocaleDateString()}</span></div><button className={styles.dangerAction} type="button" onClick={async () => { if (!(previewMode || publicSchedule || window.confirm(`End ${item.displayName}'s Room Coordinator appointment?`))) return; if (previewMode || publicSchedule) { setNotice("Coordinator appointment ended in preview."); return; } setBusy(true); try { await partnerFetch("/api/rooms/coordinators", { method: "DELETE", body: JSON.stringify({ appointmentId: item.id }) }); await reload(); setNotice("Coordinator appointment ended and audited."); } catch (error) { setNotice(error instanceof Error ? error.message : "The appointment could not be ended."); } finally { setBusy(false); } }}>End</button></div>)}</div>
          <label className={styles.formGrid}><span>Appoint an active member</span><select value={candidateId} onChange={(event) => setCandidateId(event.target.value)}><option value="">Choose member</option>{candidates.filter((item) => !item.isActiveCoordinator).map((item) => <option key={item.id} value={item.id}>{item.displayName}</option>)}</select></label>
          <button className={styles.primaryAction} type="button" disabled={!candidateId} onClick={() => void appointCoordinator()}>Appoint coordinator</button>
        </div> : null}
      </aside>
    </div>
  );
}
