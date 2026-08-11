"use client";

import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  BellRing,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronRight,
  Clock3,
  DoorOpen,
  FileWarning,
  History,
  Info,
  LayoutGrid,
  Link2,
  LoaderCircle,
  MapPinned,
  MessageSquareText,
  RotateCcw,
  ShieldCheck,
  Smartphone,
  Sparkles,
  UserRound,
  UsersRound,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import styles from "./rooms-unified-prototype.module.css";

export type RoomsUnifiedMode = "public" | "access-request" | "member" | "coordinator";

export type RoomsUnifiedState =
  | "availability"
  | "signin-required"
  | "access-request"
  | "access-submitted"
  | "booking-start"
  | "ending"
  | "details"
  | "confirmation"
  | "booking-success"
  | "recovery-success"
  | "mine"
  | "override-alternatives"
  | "override-request"
  | "override-submitted"
  | "displaced"
  | "recovery"
  | "waitlist"
  | "waitlist-offer"
  | "waitlist-claimed"
  | "coordinator"
  | "coordinator-queue"
  | "empty"
  | "loading"
  | "error"
  | "success";

type Props = {
  initialMode?: RoomsUnifiedMode;
  initialState?: RoomsUnifiedState;
  captureMode?: boolean;
};

const modes: Array<{ id: RoomsUnifiedMode; label: string }> = [
  { id: "public", label: "Public" },
  { id: "access-request", label: "Access request" },
  { id: "member", label: "Member" },
  { id: "coordinator", label: "Coordinator" },
];

const states: Array<{ id: RoomsUnifiedState; label: string }> = [
  { id: "availability", label: "Availability" },
  { id: "signin-required", label: "Sign-in required" },
  { id: "access-request", label: "Access form" },
  { id: "access-submitted", label: "Access submitted" },
  { id: "booking-start", label: "Booking start" },
  { id: "ending", label: "Exact ending" },
  { id: "details", label: "Purpose and details" },
  { id: "confirmation", label: "Confirm reservation" },
  { id: "booking-success", label: "Booking success" },
  { id: "recovery-success", label: "Recovery success" },
  { id: "mine", label: "My reservations" },
  { id: "override-alternatives", label: "Override alternatives" },
  { id: "override-request", label: "Override request" },
  { id: "override-submitted", label: "Override submitted" },
  { id: "displaced", label: "Displaced notice" },
  { id: "recovery", label: "Recovery" },
  { id: "waitlist", label: "Priority waitlist" },
  { id: "waitlist-offer", label: "Waitlist offer" },
  { id: "waitlist-claimed", label: "Waitlist claimed" },
  { id: "coordinator", label: "Coordinator operations" },
  { id: "coordinator-queue", label: "Coordinator queue detail" },
  { id: "empty", label: "Empty" },
  { id: "loading", label: "Loading" },
  { id: "error", label: "Recoverable error" },
  { id: "success", label: "Success" },
];

const resources = [
  { id: "room", label: "Study rooms", detail: "Four numbered rooms", count: 4 },
  { id: "whiteboard", label: "Whiteboards", detail: "1–3 Large · 4–5 Vertical · podiums", count: 5 },
  { id: "tv", label: "TVs", detail: "Three presentation screens", count: 3 },
] as const;

const priorityOptions = [
  { label: "Contact", level: 1, detail: "Highest priority" },
  { label: "New Member", level: 2, detail: "Second priority" },
  { label: "Meeting", level: 3, detail: "Third priority" },
  { label: "Group Study", level: 4, detail: "Fourth priority" },
  { label: "Study Member", level: 4, detail: "Fourth priority" },
  { label: "Other", level: 4, detail: "Fourth priority" },
] as const;

const times = Array.from({ length: 26 }, (_, index) => {
  const hour = 10 + Math.floor(index / 2);
  const minute = index % 2 === 0 ? "00" : "30";
  const suffix = hour >= 12 ? "PM" : "AM";
  const displayHour = hour > 12 ? hour - 12 : hour;
  return `${displayHour}:${minute} ${suffix}`;
});

type ReservationSpan = { unit: number; startIndex: number; length: number; owner: string };

type LocalCoordinatorAllocation = {
  resourceId: string;
  unit: number;
  startIndex: number;
  length: number;
  label: string;
  kind: "reservation" | "hold";
};

const reservationSpans: Record<string, ReservationSpan[]> = {
  room: [
    { unit: 2, startIndex: 1, length: 3, owner: "E. M." },
    { unit: 4, startIndex: 8, length: 2, owner: "I. V." },
    { unit: 1, startIndex: 16, length: 2, owner: "G. L." },
  ],
  whiteboard: [
    { unit: 3, startIndex: 4, length: 2, owner: "I. V." },
    { unit: 1, startIndex: 11, length: 2, owner: "G. L." },
    { unit: 5, startIndex: 20, length: 2, owner: "E. M." },
  ],
  tv: [
    { unit: 1, startIndex: 2, length: 2, owner: "G. L." },
    { unit: 2, startIndex: 14, length: 2, owner: "E. M." },
    { unit: 3, startIndex: 22, length: 2, owner: "I. V." },
  ],
};

type ServiceBlock = { startIndex: number; length: number; label: string; time: string };

const serviceBlocks: Record<string, ServiceBlock[]> = {
  "Saturday, August 15": [
    { startIndex: 10, length: 2, label: "Service block · unavailable", time: "3:00–4:00 PM" },
    { startIndex: 20, length: 2, label: "Service block · unavailable", time: "8:00–9:00 PM" },
  ],
  "Tuesday, August 11": [
    { startIndex: 20, length: 2, label: "Service block · unavailable", time: "8:00–9:00 PM" },
  ],
};

function timeForIndex(index: number) {
  return times[index] ?? "11:00 PM";
}

function endpointIndex(value: string) {
  return value === "11:00 PM" ? times.length : times.indexOf(value);
}

function endpointLabel(index: number) {
  return index >= times.length ? "11:00 PM" : timeForIndex(index);
}

function reservationAt(resourceId: string, unit: number, index: number) {
  return reservationSpans[resourceId]?.find(
    (span) => span.unit === unit && index >= span.startIndex && index < span.startIndex + span.length,
  );
}

function isServiceBlocked(date: string, index: number) {
  return (serviceBlocks[date] ?? []).some((block) => index >= block.startIndex && index < block.startIndex + block.length);
}

function allocationAt(allocations: LocalCoordinatorAllocation[], resourceId: string, unit: number, index: number) {
  return allocations.find(
    (allocation) => allocation.resourceId === resourceId && allocation.unit === unit && index >= allocation.startIndex && index < allocation.startIndex + allocation.length,
  );
}

function availableEndingOptions(date: string, resourceId: string, unit: number, start: string, allocations: LocalCoordinatorAllocation[] = []) {
  const startIndex = times.indexOf(start);
  if (startIndex < 0) return [];
  const options: string[] = [];
  for (let endIndex = startIndex + 1; endIndex <= times.length; endIndex += 1) {
    const occupied = Array.from({ length: endIndex - startIndex }, (_, offset) => startIndex + offset).some(
      (index) => isServiceBlocked(date, index) || Boolean(reservationAt(resourceId, unit, index)) || Boolean(allocationAt(allocations, resourceId, unit, index)),
    );
    if (occupied) break;
    options.push(endpointLabel(endIndex));
  }
  return options;
}

function unitAvailableForWindow(date: string, resourceId: string, unit: number, start: string, ending: string, allocations: LocalCoordinatorAllocation[] = []) {
  const startIndex = times.indexOf(start);
  const endIndex = endpointIndex(ending);
  if (startIndex < 0 || endIndex <= startIndex) return false;
  for (let index = startIndex; index < endIndex; index += 1) {
    if (isServiceBlocked(date, index) || reservationAt(resourceId, unit, index) || allocationAt(allocations, resourceId, unit, index)) return false;
  }
  return true;
}

function availableUnitsForWindow(date: string, resourceId: string, count: number, start: string, ending: string, allocations: LocalCoordinatorAllocation[] = []) {
  return Array.from({ length: count }, (_, index) => index + 1).filter((unit) => unitAvailableForWindow(date, resourceId, unit, start, ending, allocations));
}

export function roomsStateAllowedForMode(mode: RoomsUnifiedMode, state: RoomsUnifiedState) {
  if (mode === "public") return ["availability", "signin-required", "empty", "loading", "error"].includes(state);
  if (mode === "access-request") return ["availability", "access-request", "access-submitted", "empty", "loading", "error"].includes(state);
  if (mode === "coordinator") return ["availability", "coordinator", "coordinator-queue", "empty", "loading", "error", "success"].includes(state);
  return !["signin-required", "access-request", "access-submitted", "coordinator", "coordinator-queue"].includes(state);
}

function labelForState(state: RoomsUnifiedState) {
  return states.find((item) => item.id === state)?.label ?? "Availability";
}

function formatResource(resourceId: string, unit: number) {
  if (resourceId === "room") return `Study Room ${unit}`;
  if (resourceId === "whiteboard") return `Whiteboard ${unit}`;
  return `TV ${unit}`;
}

export function RoomsUnifiedPrototype({
  initialMode = "member",
  initialState = "availability",
  captureMode = false,
}: Props) {
  const safeInitialState = roomsStateAllowedForMode(initialMode, initialState) ? initialState : "availability";
  const [mode, setMode] = useState<RoomsUnifiedMode>(initialMode);
  const [state, setState] = useState<RoomsUnifiedState>(safeInitialState);
  const [resourceId, setResourceId] = useState("room");
  const [date, setDate] = useState("Saturday, August 15");
  const [start, setStart] = useState("10:30 AM");
  const [ending, setEnding] = useState("12:00 PM");
  const [selectedUnit, setSelectedUnit] = useState<number | null>(1);
  const [confirmedReservation, setConfirmedReservation] = useState({
    date: "Saturday, August 15",
    start: "10:30 AM",
    ending: "12:00 PM",
    resourceId: "room",
    unit: 1,
    purpose: "Contact",
  });
  const [purpose, setPurpose] = useState("Contact");
  const [preferredUnit, setPreferredUnit] = useState("Any available");
  const [overrideReason, setOverrideReason] = useState("");
  const [exactNeed, setExactNeed] = useState("");
  const [accessNote, setAccessNote] = useState("");
  const [waitlistPriority, setWaitlistPriority] = useState("Meeting");
  const [selectedQueue, setSelectedQueue] = useState<string | null>(initialState === "coordinator-queue" ? "overrides" : null);
  const [recoveryChoice, setRecoveryChoice] = useState({
    resource: "Study Room 3",
    window: "Same time · Sat Aug 15 · 10:30 AM–12:00 PM",
  });
  const [coordinatorAllocations, setCoordinatorAllocations] = useState<LocalCoordinatorAllocation[]>([]);
  const [status, setStatus] = useState("");
  const mainRef = useRef<HTMLElement>(null);
  const didMountRef = useRef(false);

  useEffect(() => {
    if (!didMountRef.current) {
      didMountRef.current = true;
      return;
    }
    mainRef.current?.focus();
  }, [state]);

  function go(nextState: RoomsUnifiedState, message: string) {
    setState(nextState);
    setStatus(message);
  }

  function chooseStart(value: string, unit: number) {
    setStart(value);
    setSelectedUnit(unit);
    const options = availableEndingOptions(date, resourceId, unit, value);
    setEnding(options[2] ?? options[0] ?? "11:00 PM");
    go("ending", `${value} selected for ${formatResource(resourceId, unit)}. Choose the exact ending.`);
  }

  function chooseEnding(value: string) {
    setEnding(value);
    go("details", `${value} selected as the exact ending.`);
  }

  function submitAccess() {
    go("access-submitted", "Access request submitted for coordinator review.");
  }

  function submitBooking() {
    const availableUnits = availableUnitsForWindow(date, resourceId, selectedResource.count, start, ending);
    const clickedUnit = selectedUnit ?? availableUnits[0] ?? 1;
    const requestedUnit = Number(preferredUnit);
    if (preferredUnit !== "Any available" && !availableUnits.includes(requestedUnit)) {
      setStatus("That numbered unit is no longer available for the full span. Choose Any available or go back to pick another start.");
      return;
    }
    const unit = preferredUnit !== "Any available" ? requestedUnit : availableUnits.includes(clickedUnit) ? clickedUnit : availableUnits[0] ?? clickedUnit;
    setConfirmedReservation({ date, start, ending, resourceId, unit, purpose });
    go("confirmation", "Reservation summary opened for confirmation.");
  }

  function submitOverride() {
    if (!overrideReason.trim() || !exactNeed.trim()) {
      setStatus("Add both the operational reason and why the exact slot matters.");
      return;
    }
    go("override-submitted", "Priority request submitted. The existing reservation remains confirmed until a coordinator decides.");
  }

  function acceptRecovery(resource: string, window: string) {
    setRecoveryChoice({ resource, window });
    go("recovery-success", `${resource} replacement accepted and confirmed.`);
  }

  function openAlternative(kind: "same" | "nearby") {
    const isSameTime = kind === "same";
    setDate("Saturday, August 15");
    setResourceId("room");
    setSelectedUnit(isSameTime ? 3 : 1);
    setPreferredUnit(isSameTime ? "3" : "1");
    setStart(isSameTime ? "10:30 AM" : "11:00 AM");
    setEnding(isSameTime ? "12:00 PM" : "12:30 PM");
    go(isSameTime ? "details" : "ending", isSameTime ? "Equivalent Study Room 3 selected for the same span." : "Nearby Study Room 1 opening selected; choose the exact ending.");
  }

  function reset() {
    setMode("member");
    setState("availability");
    setResourceId("room");
    setDate("Saturday, August 15");
    setStart("10:30 AM");
    setEnding("12:00 PM");
    setSelectedUnit(1);
    setConfirmedReservation({ date: "Saturday, August 15", start: "10:30 AM", ending: "12:00 PM", resourceId: "room", unit: 1, purpose: "Contact" });
    setPurpose("Contact");
    setPreferredUnit("Any available");
    setOverrideReason("");
    setExactNeed("");
    setAccessNote("");
    setSelectedQueue(null);
    setStatus("Fictional preview reset.");
  }

  const selectedResource = resources.find((item) => item.id === resourceId) ?? resources[0];
  const showMemberActions = mode === "member";
  const showCoordinatorActions = mode === "coordinator";

  return (
    <div className={`${styles.canvas} ${captureMode ? styles.capture : ""}`}>
      <a className={styles.skipLink} href="#rooms-unified-main">Skip to Study Rooms preview</a>

      <div className={styles.reviewBar} data-review-control aria-hidden={captureMode || undefined}>
        <Link className={styles.reviewBack} href="/rooms-directions" aria-label="Back to the three Study Rooms directions">
          <ArrowLeft aria-hidden="true" />
          Directions
        </Link>
        <div className={styles.reviewTitle}>
          <strong>Unified scheduler review</strong>
          <span>Open Span evolution · fictional data only</span>
        </div>
        <label>
          <span>Mode</span>
          <select aria-label="Preview mode" value={mode} onChange={(event) => { setMode(event.target.value as RoomsUnifiedMode); go("availability", "Review mode changed."); }}>
            {modes.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
          </select>
        </label>
        <label>
          <span>State</span>
          <select aria-label="Preview state" value={state} onChange={(event) => { const next = event.target.value as RoomsUnifiedState; setState(next); setStatus(`${labelForState(next)} preview opened.`); }}>
            {states.filter((item) => roomsStateAllowedForMode(mode, item.id)).map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
          </select>
        </label>
        <button type="button" className={styles.resetButton} onClick={reset} aria-label="Reset unified scheduler preview">
          <RotateCcw aria-hidden="true" /> Reset
        </button>
      </div>

      <div className={styles.shell} data-design-ready data-unified-mode={mode} data-unified-state={state}>
        <header className={styles.header}>
          <Link href={captureMode ? "/" : "/rooms-directions"} className={styles.brand} aria-label="LV Zion Study Rooms home">
            <span className={styles.brandMark} aria-hidden="true"><DoorOpen /></span>
            <span><small>LV Zion</small><strong>Study Rooms</strong></span>
          </Link>
          <div className={styles.headerMeta}>
            <span>Next service days · Tue + Sat</span>
            <span className={styles.liveDot}><span aria-hidden="true" /> Review fixture</span>
          </div>
        </header>

        <nav className={styles.nav} aria-label="Study Rooms preview navigation">
          <button type="button" aria-current={state === "availability" ? "page" : undefined} className={state === "availability" ? styles.navActive : ""} onClick={() => go("availability", "Availability opened.")}><LayoutGrid aria-hidden="true" /> Availability</button>
          {showMemberActions ? <button type="button" aria-current={state === "mine" ? "page" : undefined} className={state === "mine" ? styles.navActive : ""} onClick={() => go("mine", "My reservations opened.")}><CalendarDays aria-hidden="true" /> My reservations</button> : null}
          {showCoordinatorActions ? <button type="button" aria-current={state === "coordinator" ? "page" : undefined} className={state === "coordinator" ? styles.navActive : ""} onClick={() => go("coordinator", "Coordinator workspace opened.")}><ShieldCheck aria-hidden="true" /> Operations</button> : null}
          {!captureMode && mode === "public" ? <button type="button" className={styles.navQuiet} onClick={() => go("signin-required", "Sign-in required before booking.")}><UserRound aria-hidden="true" /> Sign in to book</button> : null}
        </nav>

        <main ref={mainRef} id="rooms-unified-main" tabIndex={-1} className={styles.main} data-unification-screen={state}>
          {state === "availability" || state === "booking-start" ? (
            <AvailabilityView
              mode={mode}
              date={date}
              setDate={setDate}
              resourceId={resourceId}
              setResourceId={setResourceId}
              selectedResource={selectedResource}
              chooseStart={chooseStart}
              go={go}
              showMemberActions={showMemberActions}
            />
          ) : null}
          {state === "signin-required" ? <SignInRequiredView go={go} setMode={setMode} /> : null}
          {state === "access-request" ? <AccessRequestView note={accessNote} setNote={setAccessNote} submit={submitAccess} go={go} /> : null}
          {state === "access-submitted" ? <AccessSubmittedView go={go} /> : null}
          {state === "ending" ? <EndingView date={date} resourceId={resourceId} unit={selectedUnit ?? 1} start={start} ending={ending} chooseEnding={chooseEnding} go={go} /> : null}
          {state === "details" ? <DetailsView date={date} resourceId={resourceId} selectedUnit={selectedUnit ?? 1} start={start} ending={ending} purpose={purpose} setPurpose={setPurpose} preferredUnit={preferredUnit} setPreferredUnit={setPreferredUnit} resource={selectedResource} submit={submitBooking} go={go} /> : null}
          {state === "confirmation" ? <ConfirmationView date={date} resource={selectedResource} unit={confirmedReservation.unit} start={start} ending={ending} purpose={purpose} confirm={() => go("booking-success", `Fictional ${formatResource(resourceId, confirmedReservation.unit)} reservation confirmed.`)} go={go} /> : null}
          {state === "booking-success" ? <BookingSuccessView reservation={confirmedReservation} go={go} /> : null}
          {state === "recovery-success" ? <RecoverySuccessView resource={recoveryChoice.resource} window={recoveryChoice.window} go={go} /> : null}
          {state === "mine" ? <MineView reservation={confirmedReservation} go={go} setStatus={setStatus} localAllocations={coordinatorAllocations} /> : null}
          {state === "override-alternatives" ? <OverrideAlternativesView go={go} openAlternative={openAlternative} /> : null}
          {state === "override-request" ? <OverrideRequestView purpose={purpose} setPurpose={setPurpose} reason={overrideReason} setReason={setOverrideReason} exactNeed={exactNeed} setExactNeed={setExactNeed} submit={submitOverride} go={go} /> : null}
          {state === "override-submitted" ? <OverrideSubmittedView go={go} /> : null}
          {state === "displaced" ? <DisplacedView go={go} /> : null}
          {state === "recovery" ? <RecoveryView accept={acceptRecovery} /> : null}
          {state === "waitlist" ? <WaitlistView priority={waitlistPriority} setPriority={setWaitlistPriority} go={go} /> : null}
          {state === "waitlist-offer" ? <WaitlistOfferView go={go} /> : null}
          {state === "waitlist-claimed" ? <WaitlistClaimedView go={go} /> : null}
          {state === "coordinator" || state === "coordinator-queue" ? <CoordinatorView state={state} selectedQueue={selectedQueue} setSelectedQueue={setSelectedQueue} go={go} allocations={coordinatorAllocations} onAllocationCreated={(allocation) => setCoordinatorAllocations((current) => [...current, allocation])} /> : null}
          {state === "empty" ? <StateView kind="empty" go={go} /> : null}
          {state === "loading" ? <StateView kind="loading" go={go} /> : null}
          {state === "error" ? <StateView kind="error" go={go} onOtherDay={() => { setDate(date.includes("August 15") ? "Tuesday, August 11" : "Saturday, August 15"); go("availability", "Other eligible day opened."); }} /> : null}
          {state === "success" ? <StateView kind="success" status={status} go={go} /> : null}
        </main>
      </div>
      {status ? <div className={styles.status} role="status" aria-live="polite">{status}</div> : null}
    </div>
  );
}

type Go = (state: RoomsUnifiedState, message: string) => void;

function AvailabilityView({ mode, date, setDate, resourceId, setResourceId, selectedResource, chooseStart, go, showMemberActions }: {
  mode: RoomsUnifiedMode;
  date: string;
  setDate: (value: string) => void;
  resourceId: string;
  setResourceId: (value: string) => void;
  selectedResource: typeof resources[number];
  chooseStart: (value: string, unit: number) => void;
  go: Go;
  showMemberActions: boolean;
}) {
  const publicView = mode === "public";
  const accessView = mode === "access-request";
  return (
    <section className={styles.content} aria-labelledby="availability-title">
      <div className={styles.heroRow}>
        <div>
          <p className={styles.kicker}>OPEN SPAN · {publicView ? "PUBLIC VIEW" : accessView ? "ROOMS ACCESS" : "SIGNED IN"}</p>
          <h1 id="availability-title">Find an open span.</h1>
          <p className={styles.lede}>{publicView ? "See which resources are Open or Reserved. Sign in to request a booking." : "Choose a start, then name the exact ending. Nothing is hidden in the half-hour grid."}</p>
        </div>
        <div className={styles.heroNote}><Clock3 aria-hidden="true" /><span>10:00 AM–11:00 PM<br /><strong>Next Tuesday + Saturday</strong></span></div>
      </div>

      <div className={styles.dayPicker} role="group" aria-label="Eligible days">
        <button type="button" aria-pressed={date.includes("August 15")} className={date.includes("August 15") ? styles.dayActive : ""} onClick={() => setDate("Saturday, August 15")}><small>SAT</small><strong>15</strong><span>August</span></button>
        <button type="button" aria-pressed={date.includes("August 11")} className={date.includes("August 11") ? styles.dayActive : ""} onClick={() => setDate("Tuesday, August 11")}><small>TUE</small><strong>11</strong><span>August</span></button>
      </div>

      <div className={styles.resourceTabs} role="group" aria-label="Resource type">
        {resources.map((resource) => (
          <button type="button" aria-pressed={resource.id === resourceId} className={resource.id === resourceId ? styles.tabActive : ""} key={resource.id} onClick={() => setResourceId(resource.id)}>
            <span>{resource.label}</span><small>{resource.detail}</small>
          </button>
        ))}
      </div>

        <div className={styles.scheduleIntro} data-schedule-intro>
        <div><strong>{date}</strong><span>{selectedResource.count} numbered units · continuous half-hour choices</span></div>
        <span className={styles.legend}><i className={styles.openSwatch} /> Open <i className={styles.reservedSwatch} /> Reserved</span>
      </div>

      <div className={styles.timeline} data-testid="rooms-unified-timeline" style={{ "--resource-count": selectedResource.count } as CSSProperties}>
        <div className={styles.timelineHeader} data-timeline-header>
          <span>Time</span>
          {Array.from({ length: selectedResource.count }, (_, index) => <span key={index}>{formatResource(resourceId, index + 1).replace("Study ", "")}</span>)}
        </div>
        {times.map((time, index) => {
          const serviceBlock = (serviceBlocks[date] ?? []).find((block) => block.startIndex === index);
          const serviceBlocked = isServiceBlocked(date, index);
          return (
            <div className={styles.timelineRowGroup} key={time}>
              {serviceBlock ? <div className={styles.serviceBand}><span>{serviceBlock.label}</span><small>{serviceBlock.time}</small></div> : null}
              <div className={styles.timelineRow}>
                <time data-time-axis>{time}</time>
                {Array.from({ length: selectedResource.count }, (_, unitIndex) => {
                  const unit = unitIndex + 1;
                  const span = reservationAt(resourceId, unit, index);
                  if (serviceBlocked) {
                    return <div className={styles.blockedCell} key={unit}><span>Unavailable</span></div>;
                  }
                  if (span) {
                    const position = index === span.startIndex ? "start" : index === span.startIndex + span.length - 1 ? "end" : "middle";
                    return <div className={`${styles.reservedCell} ${styles[`reserved${position[0].toUpperCase()}${position.slice(1)}`]}`} key={unit}><span>{position === "start" ? "Reserved" : ""}</span>{!publicView && position === "start" ? <small>{span.owner}</small> : null}</div>;
                  }
                  return (
                    <button type="button" className={styles.openCell} key={unit} data-contract-action="unification-start" aria-label={`${publicView || accessView ? "Open" : "Choose"} ${time}; ${formatResource(resourceId, unit)}`} onClick={() => publicView ? go("signin-required", "Sign in with your username or email and password to book this opening.") : accessView ? go("access-request", "Rooms access request opened.") : chooseStart(time, unit)}>
                      <span>Open</span>{!publicView && !accessView ? <small>{unit === 1 ? "Choose start" : ""}</small> : null}
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>

      <div className={styles.actionStrip}>
        <div><Sparkles aria-hidden="true" /><span>{publicView ? "Names and purposes stay private on this public board." : "Want a reserved time? Compare equivalent units and nearby openings."}</span></div>
        {showMemberActions ? <button type="button" className={styles.secondaryButton} data-contract-action="unification-override" onClick={() => go("override-alternatives", "Equivalent alternatives opened.")}>Request priority review <ArrowRight aria-hidden="true" /></button> : null}
        {accessView ? <button type="button" className={styles.primaryButton} onClick={() => go("access-request", "Access request form opened.")}>Request Rooms access <ArrowRight aria-hidden="true" /></button> : null}
      </div>
    </section>
  );
}

function SignInRequiredView({ go, setMode }: { go: Go; setMode: (value: RoomsUnifiedMode) => void }) {
  return <section className={styles.contentNarrow} aria-labelledby="signin-required-title"><p className={styles.kicker}>SIGN IN TO BOOK · ACCOUNT REQUIRED</p><h1 id="signin-required-title">Sign in before you reserve.</h1><p className={styles.lede}>Study Rooms uses your username or email plus your password. Public visitors can continue browsing Open and Reserved information without exposing names or purposes.</p><div className={styles.formCard}><label>Username or email<input aria-label="Username or email" placeholder="you@example.com" /></label><label>Password<input aria-label="Password" type="password" placeholder="Your password" /></label><div className={styles.notice}><ShieldCheck aria-hidden="true" /><span>Fictional preview only. No credentials are submitted from this screen.</span></div><div className={styles.formFoot}><button type="button" className={styles.linkButton} onClick={() => go("availability", "Public availability opened.")}><ArrowLeft aria-hidden="true" /> Back to availability</button><button type="button" className={styles.primaryButton} onClick={() => { setMode("access-request"); go("access-request", "Signed-in preview ready. Request Rooms access below."); }}>Continue as signed-in preview <ArrowRight aria-hidden="true" /></button></div></div></section>;
}

function AccessRequestView({ note, setNote, submit, go }: { note: string; setNote: (value: string) => void; submit: () => void; go: Go }) {
  return (
    <section className={styles.contentNarrow} aria-labelledby="access-title">
      <p className={styles.kicker}>ROOMS ACCESS · ONE-TAP REQUEST</p><h1 id="access-title">Ask to book Study Rooms.</h1>
      <p className={styles.lede}>Signed in as <strong>J. E.</strong> A coordinator can add Rooms access to this account. No name or email re-entry is needed.</p>
      <form className={styles.formCard} onSubmit={(event) => { event.preventDefault(); submit(); }}>
        <label>Optional note<textarea aria-label="Optional request note" value={note} onChange={(event) => setNote(event.target.value)} placeholder="Tell the coordinator what access you need." /></label>
        <div className={styles.formFoot}><button type="button" className={styles.linkButton} onClick={() => go("availability", "Availability opened.")}><ArrowLeft aria-hidden="true" /> Back to availability</button><button className={styles.primaryButton} type="submit">Send request <ArrowRight aria-hidden="true" /></button></div>
      </form>
    </section>
  );
}

function AccessSubmittedView({ go }: { go: Go }) {
  return <SuccessPanel icon={<Check aria-hidden="true" />} eyebrow="REQUEST SENT" title="A coordinator has your request." body="We will keep this page generic. Your account can sign in now; booking appears after Rooms access is approved." actions={<><button type="button" className={styles.primaryButton} onClick={() => go("availability", "Public availability opened.")}>View availability <ArrowRight aria-hidden="true" /></button><button type="button" className={styles.secondaryButton} onClick={() => go("access-request", "Access request form reopened.")}>Edit request</button></>} />;
}

function EndingView({ date, resourceId, unit, start, ending, chooseEnding, go }: { date: string; resourceId: string; unit: number; start: string; ending: string; chooseEnding: (value: string) => void; go: Go }) {
  const options = availableEndingOptions(date, resourceId, unit, start);
  return <section className={styles.contentNarrow} data-prototype-step="ending" aria-labelledby="ending-title"><Progress step="2" label="Exact ending" /><p className={styles.kicker}>OPEN SPAN · {date} · {formatResource(resourceId, unit)} · {start} START</p><h1 id="ending-title">How long do you need?</h1><p className={styles.lede}>Pick the actual ending. The room will not stay yours after this time.</p>{options.length > 0 ? <div className={styles.endingGrid}>{options.map((value) => <button type="button" aria-pressed={value === ending} data-contract-action="unification-ending" className={value === ending ? styles.endingActive : styles.endingButton} key={value} onClick={() => chooseEnding(value)}><strong>{value}</strong><small>{value === options[Math.min(2, options.length - 1)] ? "Recommended" : "Available"}</small></button>)}</div> : <div className={styles.notice}><AlertTriangle aria-hidden="true" /><span>No contiguous ending is available before the next service block or reservation. Choose another open start.</span></div>}<button type="button" className={styles.linkButton} onClick={() => go("availability", "Choose a different opening.")}><ArrowLeft aria-hidden="true" /> Choose a different start</button></section>;
}

function DetailsView({ date, resourceId, selectedUnit, start, ending, purpose, setPurpose, preferredUnit, setPreferredUnit, resource, submit, go }: { date: string; resourceId: string; selectedUnit: number; start: string; ending: string; purpose: string; setPurpose: (value: string) => void; preferredUnit: string; setPreferredUnit: (value: string) => void; resource: typeof resources[number]; submit: () => void; go: Go }) {
  const availableUnits = availableUnitsForWindow(date, resourceId, resource.count, start, ending);
  const displayedPreference = preferredUnit === "Any available" || availableUnits.includes(Number(preferredUnit)) ? preferredUnit : "Any available";
  return <section className={styles.contentNarrow} data-prototype-step="details" aria-labelledby="details-title"><Progress step="3" label="Reservation details" /><p className={styles.kicker}>{date.toUpperCase()} · {formatResource(resourceId, selectedUnit)} · {start}–{ending}</p><h1 id="details-title">Tell us what this is for.</h1><p className={styles.lede}>Purpose sets the priority category. Details are shared only with authorized Rooms coordinators.</p><div className={styles.formCard}><fieldset><legend>Purpose</legend><div className={styles.choiceGrid}>{priorityOptions.map((option) => <button type="button" aria-pressed={purpose === option.label} className={purpose === option.label ? styles.choiceActive : styles.choiceButton} key={option.label} onClick={() => setPurpose(option.label)}><strong>{option.label}</strong><small>Priority {option.level} · {option.detail}</small></button>)}</div></fieldset><label>Optional numbered unit preference<select aria-label="Preferred numbered unit" value={displayedPreference} onChange={(event) => setPreferredUnit(event.target.value)}><option>Any available</option>{availableUnits.map((unit) => <option key={unit}>{unit}</option>)}</select></label><div className={styles.notice}><Info aria-hidden="true" /><span>Only units open for the complete {start}–{ending} window are offered. Do not add contact names, phone numbers, or sensitive study details to public-facing fields.</span></div><div className={styles.formFoot}><button type="button" className={styles.linkButton} onClick={() => go("ending", "Exact ending reopened.")}><ArrowLeft aria-hidden="true" /> Back</button><button type="button" className={styles.primaryButton} data-contract-action="unification-confirm" onClick={submit}>Review reservation <ArrowRight aria-hidden="true" /></button></div></div></section>;
}

function ConfirmationView({ date, resource, unit, start, ending, purpose, confirm, go }: { date: string; resource: typeof resources[number]; unit: number; start: string; ending: string; purpose: string; confirm: () => void; go: Go }) {
  return <section className={styles.contentNarrow} data-prototype-step="confirmation" aria-labelledby="confirmation-title"><Progress step="3" label="Confirm reservation" /><p className={styles.kicker}>CHECK THE SPAN · NOTHING HIDDEN</p><h1 id="confirmation-title">Is this right?</h1><div className={styles.formCard}><div className={styles.confirmSummary}><span><small>Resource</small><strong>{formatResource(resource.id, unit)}</strong></span><span><small>Time</small><strong>{date} · {start}–{ending}</strong></span><span><small>Purpose</small><strong>{purpose}</strong></span></div><div className={styles.notice}><ShieldCheck aria-hidden="true" /><span>Shared schedules abbreviate your name and purpose. Coordinators can see authorized detail only.</span></div><div className={styles.formFoot}><button type="button" className={styles.linkButton} onClick={() => go("details", "Reservation details reopened.")}><ArrowLeft aria-hidden="true" /> Edit details</button><button type="button" className={styles.primaryButton} data-contract-action="unification-confirm-final" onClick={confirm}>Confirm reservation <Check aria-hidden="true" /></button></div></div></section>;
}

function BookingSuccessView({ reservation, go }: { reservation: { date: string; start: string; ending: string; resourceId: string; unit: number; purpose: string }; go: Go }) {
  return <SuccessPanel icon={<Check aria-hidden="true" />} eyebrow="RESERVATION CONFIRMED" title="Your span is held." body={`${formatResource(reservation.resourceId, reservation.unit)} · ${reservation.date} · ${reservation.start}–${reservation.ending}. Your purpose (${reservation.purpose}) is abbreviated anywhere another member can see it.`} actions={<><button type="button" className={styles.primaryButton} data-contract-action="unification-open-mine" onClick={() => go("mine", "My reservations opened.")}>Open My Reservations <ArrowRight aria-hidden="true" /></button><button type="button" className={styles.secondaryButton} onClick={() => go("availability", "Schedule opened.")}>Done</button></>} />;
}


function MineView({ reservation, go, setStatus, localAllocations }: { reservation: { date: string; start: string; ending: string; resourceId: string; unit: number; purpose: string }; go: Go; setStatus: (value: string) => void; localAllocations: LocalCoordinatorAllocation[] }) {
  const resourceLabel = formatResource(reservation.resourceId, reservation.unit);
  const [checkedIn, setCheckedIn] = useState(false);
  const [extendedEnd, setExtendedEnd] = useState(reservation.ending);
  const [reminderOn, setReminderOn] = useState(false);
  const [reservationState, setReservationState] = useState<"confirmed" | "cancelled" | "ended">("confirmed");
  const [tool, setTool] = useState<"calendar" | "transfer" | "issue" | null>(null);
  const [includePurpose, setIncludePurpose] = useState(false);
  const [calendarReady, setCalendarReady] = useState(false);
  const [transferState, setTransferState] = useState<"idle" | "pending" | "accepted">("idle");
  const [issueText, setIssueText] = useState("");
  const [issueAcknowledged, setIssueAcknowledged] = useState(false);
  const currentEndIndex = endpointIndex(extendedEnd);
  const nextEnd = endpointLabel(currentEndIndex + 1);
  const earlyEnd = endpointLabel(Math.max(times.indexOf(reservation.start), currentEndIndex - 1));
  const canEndEarly = currentEndIndex - times.indexOf(reservation.start) > 1;
  const canExtend = currentEndIndex < times.length && unitAvailableForWindow(reservation.date, reservation.resourceId, reservation.unit, extendedEnd, nextEnd, localAllocations);
  const dateLabel = reservation.date.replace(", ", " · ");

  function closeTool() {
    setTool(null);
    setCalendarReady(false);
    setIssueAcknowledged(false);
  }

  return <section className={styles.content} aria-labelledby="mine-title"><div className={styles.heroRow}><div><p className={styles.kicker}>MY RESERVATIONS · TWO RECENT UPDATES</p><h1 id="mine-title">Your spans, in one place.</h1><p className={styles.lede}>Upcoming reservations are first. Recent 90-day history stays collapsed until you need it.</p></div><div className={styles.heroNote}><Smartphone aria-hidden="true" /><span>Signed-in shared view<br /><strong>Abbreviated names only</strong></span></div></div><div className={styles.reservationGrid}><article className={styles.reservationCard}><div className={styles.cardTop}><span className={reservationState === "confirmed" ? styles.badge : styles.badgeMuted}>{reservationState === "confirmed" ? "Upcoming" : reservationState === "cancelled" ? "Cancelled" : "Ended early"}</span><span>{dateLabel}</span></div>{reservationState === "cancelled" ? <div className={styles.notice}><Info aria-hidden="true" /><span>This upcoming reservation is cancelled. The released span is available again.</span></div> : reservationState === "ended" ? <div className={styles.notice}><Check aria-hidden="true" /><span>This reservation ended early at {extendedEnd}. The released time is available again.</span></div> : <><h2>{resourceLabel}</h2><p>{reservation.start}–{extendedEnd} · {reservation.purpose}</p><small>{checkedIn ? "Checked in · coordinators can see you are here" : "Not checked in"} · {reminderOn ? "reminders on" : "reminders off"}</small><div className={styles.cardActions}><button type="button" className={styles.secondaryButton} onClick={() => { setCheckedIn(true); setStatus("Check-in saved."); }}>{checkedIn ? <><Check aria-hidden="true" /> Checked in</> : <><MapPinned aria-hidden="true" /> I’m here</>}</button><button type="button" className={styles.secondaryButton} disabled={!canExtend} onClick={() => { if (!canExtend) { setStatus("Extension unavailable: the next 30 minutes are occupied or closed."); return; } setExtendedEnd(nextEnd); setStatus("Extension saved: 30 minutes added."); }}><Clock3 aria-hidden="true" /> {canExtend ? "Extend 30 minutes" : currentEndIndex >= times.length ? "Latest ending" : "Extension unavailable"}</button><button type="button" className={styles.secondaryButton} onClick={() => { setTool("calendar"); setStatus("Calendar export options opened."); }}><CalendarDays aria-hidden="true" /> Calendar</button><button type="button" className={styles.secondaryButton} onClick={() => { setTool("transfer"); setStatus("Transfer form opened."); }}><UsersRound aria-hidden="true" /> Transfer</button><button type="button" className={styles.secondaryButton} onClick={() => { setTool("issue"); setStatus("Issue report opened."); }}><FileWarning aria-hidden="true" /> Report issue</button><button type="button" className={styles.secondaryButton} onClick={() => { setReminderOn((value) => !value); setStatus(reminderOn ? "Reminder turned off." : "Reminder turned on for 30 minutes before start."); }}>{reminderOn ? <><BellRing aria-hidden="true" /> Reminder on</> : <><BellRing aria-hidden="true" /> Remind me</>}</button><button type="button" className={styles.dangerButton} onClick={() => { setReservationState("cancelled"); setStatus("Reservation cancelled. The freed span is now available."); }}>Cancel</button><button type="button" className={styles.dangerButton} disabled={!canEndEarly} onClick={() => { setExtendedEnd(earlyEnd); setReservationState("ended"); setStatus(`Reservation ended early at ${earlyEnd}; 30 minutes released.`); }}><Clock3 aria-hidden="true" /> {canEndEarly ? `End early · ${earlyEnd}` : "End early unavailable"}</button></div></>}</article><article className={styles.activityCard}><div className={styles.cardTop}><span className={styles.badgeMuted}>Recent updates</span><span>2 items</span></div><ul><li><BellRing aria-hidden="true" /><span><strong>{reservationState === "confirmed" ? "Reservation confirmed" : reservationState === "cancelled" ? "Reservation cancelled" : "Reservation ended early"}</strong><small>{resourceLabel} · {reservation.start} {dateLabel}</small></span></li><li><MessageSquareText aria-hidden="true" /><span><strong>{checkedIn ? "Checked in" : reminderOn ? "Reminder enabled" : "Purpose kept private"}</strong><small>{checkedIn ? "Coordinators can see your optional check-in" : reminderOn ? "Push reminder is set for 30 minutes before start" : "Shared schedule shows only abbreviated detail"}</small></span></li></ul></article></div>{tool === "calendar" ? <form className={styles.formCard} onSubmit={(event) => { event.preventDefault(); setCalendarReady(true); setStatus("Calendar file created."); }}><p className={styles.kicker}>CALENDAR EXPORT · PRIVACY-SAFE</p><h2>Add this reservation to your calendar.</h2><p className={styles.lede}>The file always includes time and resource. Purpose is optional.</p><label className={styles.checkbox}><input type="checkbox" checked={includePurpose} onChange={(event) => setIncludePurpose(event.target.checked)} /> Include my purpose in the calendar file</label><div className={styles.formFoot}><button type="button" className={styles.linkButton} onClick={closeTool}>Close</button><button type="submit" className={styles.primaryButton}>Create calendar file <CalendarDays aria-hidden="true" /></button></div>{calendarReady ? <div className={styles.notice} data-tool-result="calendar"><Check aria-hidden="true" /><span>Calendar file ready for {resourceLabel} · {reservation.start}–{extendedEnd}. Purpose {includePurpose ? "included by your choice" : "omitted"}.</span></div> : null}</form> : null}{tool === "transfer" ? <div className={styles.formCard}><p className={styles.kicker}>TRANSFER · ACCEPTANCE REQUIRED</p><h2>Offer this reservation to another approved member.</h2><label>Rooms-approved member<select aria-label="Rooms-approved member" defaultValue="J. R."><option>J. R.</option><option>A. K.</option></select></label>{transferState === "idle" ? <button type="button" className={styles.primaryButton} onClick={() => { setTransferState("pending"); setStatus("Transfer request sent; waiting for member acceptance."); }}>Send transfer request <ArrowRight aria-hidden="true" /></button> : transferState === "pending" ? <><div className={styles.notice}><Info aria-hidden="true" /><span>Pending acceptance. Ownership has not changed yet.</span></div><button type="button" className={styles.primaryButton} onClick={() => { setTransferState("accepted"); setStatus("Transfer accepted by J. R."); }}>Accept transfer as J. R. <Check aria-hidden="true" /></button></> : <div className={styles.notice} data-tool-result="transfer"><Check aria-hidden="true" /><span>Transfer accepted by J. R. Ownership is updated.</span></div>}<button type="button" className={styles.linkButton} onClick={closeTool}>Close transfer</button></div> : null}{tool === "issue" ? <form className={styles.formCard} onSubmit={(event) => { event.preventDefault(); if (!issueText.trim()) return; setIssueAcknowledged(true); setStatus("Issue report submitted; awaiting coordinator acknowledgement. Availability is unchanged."); }}><p className={styles.kicker}>RESOURCE ISSUE · TEXT ONLY</p><h2>Tell a coordinator what needs attention.</h2><label>Issue description<textarea aria-label="Issue description" value={issueText} onChange={(event) => setIssueText(event.target.value)} placeholder="Example: the display cable is not working." /></label><div className={styles.notice}><FileWarning aria-hidden="true" /><span>Submitting a report does not change availability. A coordinator must create a separate manual hold.</span></div><div className={styles.formFoot}><button type="button" className={styles.linkButton} onClick={closeTool}>Close</button><button type="submit" className={styles.primaryButton} disabled={!issueText.trim()}>Submit issue report <ArrowRight aria-hidden="true" /></button></div>{issueAcknowledged ? <div className={styles.notice} data-tool-result="issue"><Check aria-hidden="true" /><span>Issue report submitted · awaiting coordinator acknowledgement · availability unchanged.</span></div> : null}</form> : null}<details className={styles.history}><summary><History aria-hidden="true" /> Recent 90-day history <ChevronDown aria-hidden="true" /></summary><div className={styles.historyRows}><span>Tue · Jul 28</span><strong>Whiteboard 3</strong><span>Ended early · 1:30–2:30 PM</span></div><div className={styles.historyRows}><span>Sat · Jul 11</span><strong>Study Room 1</strong><span>Cancelled by owner</span></div></details><button type="button" className={styles.linkButton} onClick={() => go("availability", "Availability opened.")}><ArrowLeft aria-hidden="true" /> Back to availability</button></section>;
}

function OverrideAlternativesView({ go, openAlternative }: { go: Go; openAlternative: (kind: "same" | "nearby") => void }) {
  return <section className={styles.content} aria-labelledby="alternatives-title"><p className={styles.kicker}>PRIORITY REVIEW · FIRST LOOK</p><h1 id="alternatives-title">Try the easy options first.</h1><p className={styles.lede}>A coordinator compares equivalent units and nearby openings before considering someone else’s reservation.</p><div className={styles.alternativeGrid}><button type="button" className={styles.alternativeCard} onClick={() => openAlternative("same")}><span className={styles.alternativeIcon}><DoorOpen aria-hidden="true" /></span><span><strong>Study Room 3</strong><small>Same time · equivalent unit · open</small></span><ChevronRight aria-hidden="true" /></button><button type="button" className={styles.alternativeCard} onClick={() => openAlternative("nearby")}><span className={styles.alternativeIcon}><Clock3 aria-hidden="true" /></span><span><strong>11:00 AM–12:30 PM</strong><small>Nearby time · Study Room 1</small></span><ChevronRight aria-hidden="true" /></button><button type="button" className={styles.alternativeCard} onClick={() => go("override-request", "Priority request form opened.")}><span className={styles.alternativeIcon}><ShieldCheck aria-hidden="true" /></span><span><strong>Request priority review</strong><small>Only if these alternatives do not work</small></span><ChevronRight aria-hidden="true" /></button></div><div className={styles.privacyCallout}><Info aria-hidden="true" /><span>Priority categories are visible to affected members. Private operational reasons are coordinator-only.</span></div></section>;
}

function OverrideRequestView({ purpose, setPurpose, reason, setReason, exactNeed, setExactNeed, submit, go }: { purpose: string; setPurpose: (value: string) => void; reason: string; setReason: (value: string) => void; exactNeed: string; setExactNeed: (value: string) => void; submit: () => void; go: Go }) {
  const [alternativesChecked, setAlternativesChecked] = useState(false);
  const canSubmit = alternativesChecked && Boolean(reason.trim()) && Boolean(exactNeed.trim());
  return <section className={styles.contentNarrow} aria-labelledby="override-title"><Progress step="1" label="Priority request" /><p className={styles.kicker}>PRIORITY REVIEW · PRIVACY-SAFE FORM</p><h1 id="override-title">Ask a coordinator to compare priorities.</h1><p className={styles.lede}>Your existing reservation stays confirmed until a specific audited resolution is approved.</p><div className={styles.formCard}><fieldset><legend>Priority category</legend><div className={styles.choiceGrid}>{priorityOptions.map((option) => <button type="button" aria-pressed={purpose === option.label} className={purpose === option.label ? styles.choiceActive : styles.choiceButton} key={option.label} onClick={() => setPurpose(option.label)}><strong>{option.label}</strong><small>Priority {option.level}</small></button>)}</div></fieldset><label>Short operational reason<textarea aria-label="Short operational reason" value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Example: a scheduled member contact needs this exact service-day window." /></label><label>Why does the exact slot matter?<textarea aria-label="Why does the exact slot matter?" value={exactNeed} onChange={(event) => setExactNeed(event.target.value)} placeholder="Keep this operational, not personal." /></label><div className={styles.warning}><AlertTriangle aria-hidden="true" /><strong>Do not include names, phone numbers, or study details.</strong><span>Those details are not needed to compare priority.</span></div><label className={styles.checkbox}><input type="checkbox" checked={alternativesChecked} onChange={(event) => setAlternativesChecked(event.target.checked)} /> I checked the equivalent units and nearby times.</label><div className={styles.formFoot}><button type="button" className={styles.linkButton} onClick={() => go("override-alternatives", "Alternatives reopened.")}><ArrowLeft aria-hidden="true" /> Back</button><button type="button" className={styles.primaryButton} data-contract-action="unification-override-submit" disabled={!canSubmit} onClick={() => { if (canSubmit) submit(); }} aria-disabled={!canSubmit}>Submit priority request <ArrowRight aria-hidden="true" /></button></div></div></section>;
}

function OverrideSubmittedView({ go }: { go: Go }) {
  return <SuccessPanel icon={<ShieldCheck aria-hidden="true" />} eyebrow="REQUEST SUBMITTED" title="A coordinator will compare the whole slot." body="No reservation moved yet. The existing reservation remains confirmed until a coordinator approves a specific resolution. If an approved change is needed, affected members receive abbreviated, in-app notice." actions={<><button type="button" className={styles.primaryButton} onClick={() => go("mine", "My reservations opened.")}>Watch My Reservations <ArrowRight aria-hidden="true" /></button><button type="button" className={styles.secondaryButton} onClick={() => go("waitlist", "Priority waitlist opened.")}>Join the priority waitlist</button></>} />;
}

function DisplacedView({ go }: { go: Go }) {
  return <section className={styles.contentNarrow} aria-labelledby="displaced-title"><div className={styles.displacedIcon}><AlertTriangle aria-hidden="true" /></div><p className={styles.kicker}>RESERVATION UPDATE · IN-APP NOTICE</p><h1 id="displaced-title">Your Study Room span changed.</h1><p className={styles.lede}>A <strong>Contact</strong> request from <strong>J. R.</strong> was approved for this exact window. Private reasons are not shared.</p><div className={styles.notice}><Info aria-hidden="true" /><span>Your original purpose is already prepared for recovery. Nothing else on your account changed.</span></div><div className={styles.buttonStack}><button type="button" className={styles.primaryButton} onClick={() => go("recovery", "Recovery options opened.")}>Find an equivalent replacement <ArrowRight aria-hidden="true" /></button><button type="button" className={styles.secondaryButton} onClick={() => go("waitlist", "Priority waitlist opened.")}>Join the priority waitlist</button></div></section>;
}

function RecoveryView({ accept }: { accept: (resource: string, window: string) => void }) {
  return <section className={styles.content} aria-labelledby="recovery-title"><p className={styles.kicker}>RECOVERY · PURPOSE PREFILLED</p><h1 id="recovery-title">Choose the least disruptive replacement.</h1><p className={styles.lede}>Equivalent resources and nearby times are shown first. Your original purpose stays private and is already filled in.</p><div className={styles.recoveryGrid}><button type="button" className={styles.recoveryCard} onClick={() => accept("Study Room 3", "Same time · Sat Aug 15 · 10:30 AM–12:00 PM")}><strong>Study Room 3</strong><span>Same time · Sat Aug 15 · 10:30 AM–12:00 PM</span><small>Equivalent numbered unit</small><ArrowRight aria-hidden="true" /></button><button type="button" className={styles.recoveryCard} onClick={() => accept("Study Room 1", "Nearby · Sat Aug 15 · 11:00 AM–12:30 PM")}><strong>Study Room 1</strong><span>Nearby · Sat Aug 15 · 11:00 AM–12:30 PM</span><small>Purpose prefilled</small><ArrowRight aria-hidden="true" /></button></div></section>;
}

function RecoverySuccessView({ resource, window, go }: { resource: string; window: string; go: Go }) {
  return <SuccessPanel icon={<Check aria-hidden="true" />} eyebrow="RECOVERY CONFIRMED" title="Your replacement is held." body={`${resource} · ${window}. Your original purpose was carried forward privately, and the displaced reservation is no longer left without an accurate result.`} actions={<><button type="button" className={styles.primaryButton} onClick={() => go("mine", "My reservations opened.")}>Open My Reservations <ArrowRight aria-hidden="true" /></button><button type="button" className={styles.secondaryButton} onClick={() => go("availability", "Schedule opened.")}>Done</button></>} />;
}

function WaitlistView({ priority, setPriority, go }: { priority: string; setPriority: (value: string) => void; go: Go }) {
  return <section className={styles.contentNarrow} aria-labelledby="waitlist-title"><p className={styles.kicker}>PRIORITY WAITLIST · NO RESERVATION YET</p><h1 id="waitlist-title">Let the next opening come to you.</h1><p className={styles.lede}>The highest priority receives the first 15-minute offer. Ties use the time you joined. Restoration owed to a displaced member comes first.</p><div className={styles.formCard}><label>Priority category<select aria-label="Waitlist priority" value={priority} onChange={(event) => setPriority(event.target.value)}>{priorityOptions.map((option) => <option key={option.label}>{option.label}</option>)}</select></label><div className={styles.notice}><BellRing aria-hidden="true" /><span>Push is optional. If delivery fails, the queue still advances safely.</span></div><button type="button" className={styles.primaryButton} onClick={() => go("waitlist-offer", "Waitlist joined. A fictional opening offer is ready.")}>Join waitlist <ArrowRight aria-hidden="true" /></button></div><button type="button" className={styles.linkButton} onClick={() => go("availability", "Availability opened.")}><ArrowLeft aria-hidden="true" /> Back to availability</button></section>;
}

function WaitlistOfferView({ go }: { go: Go }) {
  return <section className={styles.contentNarrow} aria-labelledby="offer-title"><div className={styles.offerIcon}><BellRing aria-hidden="true" /></div><p className={styles.kicker}>WAITLIST OFFER · 15 MINUTES</p><h1 id="offer-title">A Study Room just opened.</h1><p className={styles.lede}>Study Room 2 · Saturday, August 15 · 10:30 AM–12:00 PM. Claim it before the offer expires, or let the next member receive it.</p><div className={styles.buttonStack}><button type="button" className={styles.primaryButton} onClick={() => go("waitlist-claimed", "Waitlist offer claimed and reservation confirmed.")}>Claim opening <Check aria-hidden="true" /></button><button type="button" className={styles.secondaryButton} onClick={() => go("waitlist", "Waitlist reopened.")}>Pass for now</button></div></section>;
}

function WaitlistClaimedView({ go }: { go: Go }) {
  return <SuccessPanel icon={<Check aria-hidden="true" />} eyebrow="WAITLIST CLAIMED" title="The opening is yours." body="Study Room 2 · Saturday, August 15 · 10:30 AM–12:00 PM. Your reservation is now confirmed; the waitlist entry is closed." actions={<button type="button" className={styles.primaryButton} onClick={() => go("mine", "My reservations opened.")}>Open My Reservations <ArrowRight aria-hidden="true" /></button>} />;
}

const coordinatorQueues = [
  { id: "access", label: "Access requests", count: "3 waiting", Icon: UsersRound, title: "Review a Rooms access request", detail: "J. E. is signed in and asks for Rooms booking access. No name or email re-entry is needed.", privacy: "Safe detail: account identity is visible only in this protected workspace.", actions: [{ label: "Approve Rooms access", message: "Access request approved; the member can now book." }, { label: "Keep pending", message: "Access request kept pending for coordinator follow-up." }] },
  { id: "overrides", label: "Priority overrides", count: "2 active", Icon: ShieldCheck, title: "Compare the whole priority slot", detail: "Two active requests compete for one capacity. Review category, alternatives, and audited resolution before moving anything.", privacy: "Self-approval is blocked. Private reasons never enter shared snapshots or notifications.", actions: [{ label: "Approve least-disruptive move", message: "Priority override resolved with an equivalent unit move." }, { label: "Decline with written reason", message: "Priority override declined with an audited coordinator reason." }] },
  { id: "appeals", label: "Appeals", count: "1 new", Icon: MessageSquareText, title: "Review one administrator appeal", detail: "New information is attached to the original decision. The original outcome remains effective unless a conflict-safe reversal is possible.", privacy: "The administrator cannot benefit from the outcome; conflict review is required.", actions: [{ label: "Record new information", message: "Appeal evidence recorded; the original decision remains effective." }, { label: "Leave decision effective", message: "Appeal closed without changing the audited decision." }] },
  { id: "waitlist", label: "Waitlist offers", count: "4 open", Icon: BellRing, title: "Advance the priority waitlist", detail: "Restoration owed to a displaced member comes before ordinary waitlist order. Each offer holds an opening for 15 minutes.", privacy: "Push failure does not freeze the queue; the next eligible member advances automatically.", actions: [{ label: "Send next offer", message: "The next priority waitlist offer was sent with a 15-minute hold." }, { label: "Expire current offer", message: "Expired waitlist offer and advanced the next eligible member." }] },
  { id: "transfers", label: "Transfers", count: "2 awaiting acceptance", Icon: Link2, title: "Review a reservation transfer", detail: "The receiving member must be Rooms-approved and explicitly accept before ownership changes.", privacy: "Transfer notifications use generic reservation-change copy.", actions: [{ label: "Approve accepted transfer", message: "Reservation ownership transferred after member acceptance." }, { label: "Keep awaiting acceptance", message: "Transfer remains pending until the receiving member accepts." }] },
  { id: "issues", label: "Resource issues", count: "1 unacknowledged", Icon: FileWarning, title: "Acknowledge a resource problem", detail: "This text-only report describes a possible issue with Study Room 2. Acknowledging it does not alter availability.", privacy: "Issue acknowledgement is separate from a manual coordinator hold.", actions: [{ label: "Acknowledge only — no hold", message: "Issue report acknowledged. Availability remains unchanged; no hold was created." }, { label: "Open separate hold editor", message: "Manual hold editor opened separately; the issue report itself did not change availability." }] },
  { id: "push", label: "Push failures", count: "1 needs follow-up", Icon: Smartphone, title: "Resolve a notification delivery failure", detail: "A generic reservation-change alert could not reach one device. The underlying scheduling action is still valid.", privacy: "Lock-screen copy stays generic and never includes names, purposes, or reasons.", actions: [{ label: "Retry generic alert", message: "Generic push retry queued; scheduling state remains authoritative." }, { label: "Mark follow-up complete", message: "Push failure follow-up recorded for coordinator review." }] },
] as const;

function CoordinatorView({ state, selectedQueue, setSelectedQueue, go, allocations, onAllocationCreated }: { state: RoomsUnifiedState; selectedQueue: string | null; setSelectedQueue: (value: string | null) => void; go: Go; allocations: LocalCoordinatorAllocation[]; onAllocationCreated: (allocation: LocalCoordinatorAllocation) => void }) {
  const [panel, setPanel] = useState<"map" | "direct-add" | "hold">("map");
  const [mapResourceId, setMapResourceId] = useState("room");
  const queue = coordinatorQueues.find((item) => item.id === selectedQueue);
  const mapResource = resources.find((resource) => resource.id === mapResourceId) ?? resources[0];
  const mapResourceClass = mapResource.count === 5 ? styles.opsUnits5 : mapResource.count === 3 ? styles.opsUnits3 : "";
  const mapResourceAccessibleLabel = mapResource.id === "room" ? "Study Rooms" : mapResource.label;

  function handleAllocationCreated(allocation: LocalCoordinatorAllocation) {
    onAllocationCreated(allocation);
    setMapResourceId(allocation.resourceId);
  }

  if (panel === "direct-add") return <CoordinatorActionForm kind="direct-add" allocations={allocations} onSave={handleAllocationCreated} onBack={() => setPanel("map")} />;
  if (panel === "hold") return <CoordinatorActionForm kind="hold" allocations={allocations} onSave={handleAllocationCreated} onBack={() => { setPanel("map"); if (state === "coordinator-queue") { setSelectedQueue(null); go("coordinator", "Coordinator queues reopened."); } }} />;
  if (state === "coordinator-queue" && queue) {
    const QueueIcon = queue.Icon;
    return <section className={styles.contentNarrow} aria-labelledby="coordinator-queue-title"><p className={styles.kicker}>COORDINATOR · {queue.label.toUpperCase()}</p><div className={styles.queueDetailHeading}><QueueIcon aria-hidden="true" /><span><strong>{queue.count}</strong><small>fictional queue item</small></span></div><h1 id="coordinator-queue-title">{queue.title}</h1><p className={styles.lede}>{queue.detail}</p><div className={styles.queueDetailCard}><div className={styles.notice}><ShieldCheck aria-hidden="true" /><span>{queue.privacy}</span></div><div className={styles.queueActionGrid}>{queue.actions.map((action) => <button type="button" className={styles.secondaryButton} key={action.label} onClick={() => action.label.startsWith("Open separate hold editor") ? setPanel("hold") : go("success", action.message)}>{action.label} <Check aria-hidden="true" /></button>)}</div></div><button type="button" className={styles.linkButton} onClick={() => { setSelectedQueue(null); go("coordinator", "Coordinator queues reopened."); }}><ArrowLeft aria-hidden="true" /> Back to operations</button></section>;
  }

  return <section className={styles.content} aria-labelledby="coordinator-title"><div className={styles.heroRow}><div><p className={styles.kicker}>COORDINATOR · PRIVATE OPERATIONS MAP</p><h1 id="coordinator-title">See the whole day at once.</h1><p className={styles.lede}>Full-day timeline, numbered units, queues, and a private summary. Every edit is conflict-checked and audited.</p></div><div className={styles.privateBadge}><ShieldCheck aria-hidden="true" /><span>Protected workspace<br /><strong>fictional coordinator</strong></span></div></div><div className={styles.coordinatorLayout}><div className={styles.mapCard}><div className={styles.mapHeader}><strong>Saturday, August 15</strong><span>10:00 AM–11:00 PM · sticky operations map</span></div><div className={styles.mapResourceTabs} role="group" aria-label="Coordinator map resource"><span className={styles.mapResourceLabel}>Map resource</span>{resources.map((resource) => <button type="button" aria-pressed={resource.id === mapResource.id} className={resource.id === mapResource.id ? styles.tabActive : ""} key={resource.id} onClick={() => setMapResourceId(resource.id)}><span>{resource.label}</span><small>{resource.count} numbered units</small></button>)}</div><div className={`${styles.opsTimeline} ${mapResourceClass}`} data-coordinator-timeline data-coordinator-map-resource={mapResource.id} tabIndex={0} role="region" aria-label={`Coordinator ${mapResourceAccessibleLabel} timeline for Saturday, August 15`}><div className={styles.opsHeader} data-coordinator-header><span>Time</span>{Array.from({ length: mapResource.count }, (_, index) => <span key={index}>{formatResource(mapResource.id, index + 1)}</span>)}</div>{times.map((time, index) => { const serviceBlock = (serviceBlocks["Saturday, August 15"] ?? []).find((block) => block.startIndex === index); const serviceBlocked = isServiceBlocked("Saturday, August 15", index); return <div className={styles.opsRowGroup} key={time}>{serviceBlock ? <div className={styles.opsServiceBand}>{serviceBlock.label}<small>{serviceBlock.time}</small></div> : null}<div className={styles.opsRow}><time data-coordinator-time-axis>{time}</time>{Array.from({ length: mapResource.count }, (_, unitIndex) => { const unit = unitIndex + 1; const localAllocation = allocationAt(allocations, mapResource.id, unit, index); const span = reservationAt(mapResource.id, unit, index); if (serviceBlocked) return <span className={styles.opsBlocked} key={unit}>Unavailable</span>; if (localAllocation) return <span className={styles.opsReserved} data-coordinator-allocation={localAllocation.kind} key={unit}>{index === localAllocation.startIndex ? `${formatResource(mapResource.id, unit)} · ${localAllocation.label}` : "Reserved"}</span>; if (span) return <span className={styles.opsReserved} key={unit}>{index === span.startIndex ? `${formatResource(mapResource.id, unit)} · ${span.owner}` : "Reserved"}</span>; return <span className={styles.opsOpen} key={unit}>Open</span>; })}</div></div>; })}</div><button type="button" className={styles.secondaryButton} onClick={() => setPanel("direct-add")}>Direct add reservation <ArrowRight aria-hidden="true" /></button></div><aside className={styles.queueRail}><div className={styles.summaryCard}><span className={styles.kicker}>PRIVATE SUMMARY</span><strong>9 active spans</strong><span>2 last-minute changes · 1 push follow-up</span><span>Queue age: 18 minutes</span></div>{coordinatorQueues.map(({ id, label, count, Icon }) => <button type="button" className={styles.queueRow} key={id} onClick={() => { setSelectedQueue(id); go("coordinator-queue", `${label} queue opened.`); }}><Icon aria-hidden="true" /><span><strong>{label}</strong><small>{count}</small></span><ChevronRight aria-hidden="true" /></button>)}</aside></div><div className={styles.coordinatorNotice}><AlertTriangle aria-hidden="true" /><span>Self-approval is blocked. Sensitive reasons stay server-only; affected members see only abbreviated category and notice.</span></div></section>;
}

function CoordinatorActionForm({ kind, allocations, onSave, onBack }: { kind: "direct-add" | "hold"; allocations: LocalCoordinatorAllocation[]; onSave: (allocation: LocalCoordinatorAllocation) => void; onBack: () => void }) {
  const isHold = kind === "hold";
  const [ownerOrReason, setOwnerOrReason] = useState(isHold ? "Coordinator safety review" : "J. E.");
  const [resourceValue, setResourceValue] = useState("room:1");
  const [timeValue, setTimeValue] = useState("10:00 AM–10:30 AM");
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const resourceOptions = resources.flatMap((resource) => Array.from({ length: resource.count }, (_, index) => ({ value: `${resource.id}:${index + 1}`, label: formatResource(resource.id, index + 1) })));
  const timeOptions = ["10:00 AM–10:30 AM", "11:00 AM–11:30 AM", "4:00 PM–4:30 PM", "9:00 PM–9:30 PM"];

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const [resourceId, unitValue] = resourceValue.split(":");
    const unit = Number(unitValue);
    const start = timeValue.split("–")[0];
    const startIndex = times.indexOf(start);
    const conflict = isServiceBlocked("Saturday, August 15", startIndex)
      ? "This time is inside the Saturday service block and cannot be allocated."
      : reservationAt(resourceId, unit, startIndex)
        ? `${formatResource(resourceId, unit)} is already reserved for this half-hour.`
        : allocationAt(allocations, resourceId, unit, startIndex)
          ? `${formatResource(resourceId, unit)} already has a coordinator allocation for this half-hour.`
          : "";
    if (conflict) {
      setError(conflict);
      setSaved(false);
      return;
    }
    onSave({ resourceId, unit, startIndex, length: 1, label: isHold ? `Manual hold · ${ownerOrReason}` : `Direct add · ${ownerOrReason}`, kind: isHold ? "hold" : "reservation" });
    setError("");
    setSaved(true);
  }

  return <section className={styles.contentNarrow} aria-labelledby={`${kind}-title`}><p className={styles.kicker}>COORDINATOR · {isHold ? "MANUAL HOLD" : "DIRECT ADD"}</p><h1 id={`${kind}-title`}>{isHold ? "Create a separate resource hold." : "Add a fictional reservation."}</h1><p className={styles.lede}>{isHold ? "This hold is separate from issue acknowledgement and is the only action that changes availability." : "Direct additions are conflict-checked and audited before saving."}</p><form className={styles.formCard} onSubmit={submit}><label>{isHold ? "Hold reason" : "Owner"}<input aria-label={isHold ? "Hold reason" : "Owner"} value={ownerOrReason} onChange={(event) => setOwnerOrReason(event.target.value)} /></label><label>Resource<select aria-label="Coordinator resource" value={resourceValue} onChange={(event) => setResourceValue(event.target.value)}>{resourceOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label><label>Time<select aria-label="Coordinator time" value={timeValue} onChange={(event) => setTimeValue(event.target.value)}>{timeOptions.map((option) => <option key={option}>{option}</option>)}</select></label>{error ? <div className={styles.warning} role="alert" data-coordinator-error><AlertTriangle aria-hidden="true" /><span>{error}</span></div> : null}<div className={styles.formFoot}><button type="button" className={styles.linkButton} onClick={onBack}><ArrowLeft aria-hidden="true" /> Back to operations</button><button type="submit" className={styles.primaryButton}>{isHold ? "Create manual hold" : "Save reservation"} <Check aria-hidden="true" /></button></div>{saved ? <div className={styles.notice} data-tool-result={isHold ? "hold" : "direct-add"}><Check aria-hidden="true" /><span>{isHold ? "Manual hold created. Issue acknowledgement remains separate." : "Fictional reservation saved to the coordinator map."}</span></div> : null}</form></section>;
}

function StateView({ kind, status, go, onOtherDay }: { kind: "empty" | "loading" | "error" | "success"; status?: string; go: Go; onOtherDay?: () => void }) {
  if (kind === "loading") return <section className={styles.statePanel} data-prototype-state="loading" aria-labelledby="state-title"><LoaderCircle className={styles.spin} aria-hidden="true" /><p className={styles.kicker}>LOADING</p><h1 id="state-title">Checking the next service day.</h1><p>Availability will appear without exposing private reservation detail.</p></section>;
  if (kind === "empty") return <section className={styles.statePanel} data-prototype-state="empty" aria-labelledby="state-title"><Sparkles aria-hidden="true" /><p className={styles.kicker}>EMPTY</p><h1 id="state-title">No spans yet.</h1><p>Choose Tuesday or Saturday to start a new fictional reservation.</p><button type="button" className={styles.primaryButton} onClick={() => go("availability", "Availability opened.")}>Choose a service day <ArrowRight aria-hidden="true" /></button></section>;
  if (kind === "error") return <section className={styles.statePanel} data-prototype-state="error" aria-labelledby="state-title"><AlertTriangle aria-hidden="true" /><p className={styles.kicker}>RECOVERABLE ERROR</p><h1 id="state-title">The schedule did not load.</h1><p>Your last known view is safe. Try again or switch to the other eligible day.</p><div className={styles.buttonStack}><button type="button" className={styles.primaryButton} onClick={() => go("availability", "Availability loaded again.")}>Try again <RotateCcw aria-hidden="true" /></button><button type="button" className={styles.secondaryButton} onClick={() => onOtherDay?.()}>Open other day</button></div></section>;
  return <SuccessPanel icon={<Check aria-hidden="true" />} eyebrow="SUCCESS" title="The prototype action worked." body={status || "This visible success state is fictional and does not write production data."} actions={<button type="button" className={styles.primaryButton} onClick={() => go("availability", "Availability opened.")}>Return to schedule <ArrowRight aria-hidden="true" /></button>} />;
}

function Progress({ step, label }: { step: string; label: string }) {
  return <div className={styles.progress}><span>Step {step} of 3</span><strong>{label}</strong><i><b style={{ width: `${Number(step) / 3 * 100}%` }} /></i></div>;
}

function SuccessPanel({ icon, eyebrow, title, body, actions }: { icon: React.ReactNode; eyebrow: string; title: string; body: string; actions: React.ReactNode }) {
  return <section className={styles.successPanel} data-prototype-state="success" aria-labelledby="success-title"><div className={styles.successIcon}>{icon}</div><p className={styles.kicker}>{eyebrow}</p><h1 id="success-title">{title}</h1><p>{body}</p><div className={styles.buttonStack}>{actions}</div></section>;
}
