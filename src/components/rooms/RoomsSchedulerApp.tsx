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
import { useMemo, useRef, useState, type CSSProperties } from "react";

import { PartnerHttpError, partnerFetch } from "@/lib/partner/client-http";
import type {
  RoomActivityUpdate,
  RoomPurpose,
  RoomResourceType,
  RoomUnit,
} from "@/lib/rooms/types";

import type { RoomReservationView, RoomsSnapshotView } from "./RoomsApp";
import styles from "./design/rooms-unified-prototype.module.css";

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
  | "empty"
  | "error";

type PublicProjection = {
  date: string;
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
  return snapshot.schedule.find((reservation) => (
    reservation.date === snapshot.date
    && allocationFor(reservation, unitId)
    && overlaps(slotStart, slotStart + 30, minutes(reservation.start), minutes(reservation.end))
  ));
}

function availableFor(snapshot: RoomsSnapshotView, unitId: string, start: string, end: string): boolean {
  const closure = snapshot.closures?.some((block) => overlaps(
    minutes(start), minutes(end), minutes(block.start), minutes(block.end),
  ));
  const service = snapshot.services?.some((block) => overlaps(
    minutes(start), minutes(end), minutes(block.start), minutes(block.end),
  ));
  return !closure && !service && !snapshot.schedule.some((reservation) => (
    reservation.date === snapshot.date
    && allocationFor(reservation, unitId)
    && overlaps(minutes(start), minutes(end), minutes(reservation.start), minutes(reservation.end))
  ));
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
}: {
  initialSnapshot: RoomsSnapshotView;
  mode: RoomsSchedulerMode;
  displayName?: string;
  bookingEnabled: boolean;
  initialScreen?: RoomsSchedulerScreen;
  previewMode?: boolean;
}) {
  const [snapshot, setSnapshot] = useState(initialSnapshot);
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
  const reservationsInFlight = useRef<Set<string>>(new Set());
  const [pendingReservationIds, setPendingReservationIds] = useState<string[]>([]);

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

  async function refresh(date = snapshot.date) {
    if (previewMode || mode !== "member") return;
    const next = await partnerFetch<RoomsSnapshotView>(`/api/rooms/snapshot?date=${encodeURIComponent(date)}`);
    setSnapshot(next);
  }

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
        const response = await fetch(`/api/rooms/public-snapshot?date=${encodeURIComponent(date)}`, {
          cache: "no-store",
        });
        if (!response.ok) throw new Error("The public schedule could not be refreshed.");
        setSnapshot(publicRoomsSnapshot(await response.json() as PublicProjection));
      } catch (nextError) {
        setError(nextError instanceof Error ? nextError.message : "The schedule could not be refreshed.");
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
            {publicMode ? <Link className={styles.primaryButton} href="/signin?returnTo=/rooms">Sign in to book</Link> : <span className={styles.liveDot}><span aria-hidden="true" /> {displayName ?? "Rooms account"}</span>}
          </div>
        </header>
        <nav className={styles.nav} aria-label="Study Rooms navigation">
          <button type="button" aria-current={screen === "availability" ? "page" : undefined} className={screen === "availability" ? styles.navActive : ""} onClick={() => go("availability")}><LayoutGrid aria-hidden="true" /> Availability</button>
          {mode === "member" ? <button type="button" aria-current={screen === "mine" ? "page" : undefined} className={screen === "mine" ? styles.navActive : ""} onClick={() => go(snapshot.myReservations.length ? "mine" : "empty")}><CalendarDays aria-hidden="true" /> My reservations</button> : null}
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
            changeDate={changeDate}
            chooseStart={chooseStart}
            onRequestAccess={() => go("access-request")}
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
  changeDate,
  chooseStart,
  onRequestAccess,
}: {
  snapshot: RoomsSnapshotView;
  resource: RoomResourceType;
  setResource: (value: RoomResourceType) => void;
  mode: RoomsSchedulerMode;
  bookingEnabled: boolean;
  changeDate: (date: string) => void;
  chooseStart: (value: string) => void;
  onRequestAccess: () => void;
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
      <div className={styles.actionStrip}><div><Info aria-hidden="true" /><span>{publicMode ? "Names and purposes never appear on this public board." : accessMode ? "Your account needs a Rooms grant before it can reserve." : "The server confirms one numbered unit for the complete span."}</span></div>{accessMode ? <button type="button" className={styles.primaryButton} onClick={onRequestAccess}>Request Rooms access <ArrowRight aria-hidden="true" /></button> : publicMode ? <Link className={styles.primaryButton} href="/signin?returnTo=/rooms">Sign in to request a booking <ArrowRight aria-hidden="true" /></Link> : null}</div>
    </section>
  );
}

function AccessRequest({ reason, setReason, submit, go, busy }: { reason: string; setReason: (value: string) => void; submit: () => void; go: () => void; busy: boolean }) {
  return <section className={styles.contentNarrow} aria-labelledby="rooms-access-title"><p className={styles.kicker}>ROOMS ACCESS · SIGNED IN</p><h1 id="rooms-access-title">Request access before you reserve.</h1><p className={styles.lede}>A coordinator reviews the request. You do not need to re-enter your name or email.</p><div className={styles.formCard}><label>Why do you need Study Rooms access?<textarea value={reason} onChange={(event) => setReason(event.target.value)} maxLength={500} placeholder="Optional context for the coordinator" /></label><div className={styles.notice}><ShieldCheck aria-hidden="true" /><span>Keep names, phone numbers, and private study details out of this note.</span></div><div className={styles.formFoot}><button type="button" className={styles.linkButton} onClick={go}><ArrowLeft aria-hidden="true" /> Back to availability</button><button type="button" className={styles.primaryButton} onClick={submit} disabled={busy}>Submit request <ArrowRight aria-hidden="true" /></button></div></div></section>;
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
function MyReservations({ snapshot, empty, action, pendingIds, back }: { snapshot: RoomsSnapshotView; empty: boolean; action: (id: string, action: "cancel" | "end", end?: string) => Promise<void>; pendingIds: string[]; back: () => void }) {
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
    return <article className={styles.reservationCard} key={reservation.id} data-reservation-id={reservation.id}><div className={styles.cardTop}><span className={styles.badge}>{reservation.status === "confirmed" ? "Upcoming" : reservation.status === "pending_legacy" ? "Legacy request" : reservation.status}</span><span>{dateLabel(reservation.date)}</span></div><h2>{unitLabel}</h2><p>{timeLabel(reservation.start)}–{timeLabel(reservation.end)} · {purposeLabel(reservation.purpose)}</p><small>Shared boards use abbreviated names and safe purpose labels.</small>{actionable ? <div className={styles.cardActions}><button type="button" className={styles.dangerButton} disabled={saving} aria-busy={saving || undefined} aria-label={`Cancel ${spanName}`} onClick={() => void action(reservation.id, "cancel")}>Cancel</button>{earlyEndOptions.length ? <label className={styles.secondaryButton}>End early<select aria-label={`New ending for ${spanName}`} disabled={saving} defaultValue="" onChange={(event) => { if (event.target.value) void action(reservation.id, "end", event.target.value); }}><option value="">Choose time</option>{earlyEndOptions.map((value) => <option key={value} value={value}>{timeLabel(value)}</option>)}</select></label> : null}</div> : null}</article>;
  })}</div><article className={styles.activityCard}><div className={styles.cardTop}><span className={styles.badgeMuted}>Recent updates</span><span>{activity.length || 2} items</span></div><ul>{(activity.length ? activity : [{ id: "activity-confirmed", kind: "created", date: primary.date, start: primary.start, end: primary.end, resourceLabel: primary.allocations[0]?.label ?? "Study Rooms resource", purpose: purposeLabel(primary.purpose), occurredAt: primary.createdAt } as RoomActivityUpdate, { id: "activity-private", kind: "completed", date: primary.date, start: primary.start, end: primary.end, resourceLabel: "Shared schedule", purpose: "Purpose kept private", occurredAt: primary.createdAt } as RoomActivityUpdate]).slice(0, 2).map((item) => <li key={item.id}><Clock3 aria-hidden="true" /><span><strong>{item.kind === "cancelled" ? "Reservation cancelled" : item.kind === "ended_early" ? "Reservation ended early" : item.kind === "created" ? "Reservation confirmed" : "Reservation update"}</strong><small>{item.resourceLabel} · {dateLabel(item.date, false)} · {item.purpose}</small></span></li>)}</ul></article></div>}<details className={styles.history}><summary><History aria-hidden="true" /> Recent 90-day history <ChevronDown aria-hidden="true" /></summary>{history.length ? history.map((item) => <div className={styles.historyRows} key={item.id}><span>{dateLabel(item.date, false)}</span><strong>{item.allocations[0]?.label ?? "Study Rooms resource"}</strong><span>{item.status === "cancelled" ? "Cancelled" : item.endedEarlyAt ? "Ended early" : `${timeLabel(item.start)}–${timeLabel(item.end)}`}</span></div>) : <div className={styles.historyRows}><span>No recent history</span><strong>Study Rooms</strong><span>Your completed and cancelled reservations will appear here.</span></div>}</details><button type="button" className={styles.linkButton} onClick={back}><ArrowLeft aria-hidden="true" /> Back to availability</button></section>;
}
