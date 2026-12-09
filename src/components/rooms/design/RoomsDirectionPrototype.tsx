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
  MonitorUp,
  RotateCcw,
  ShieldCheck,
  Tv,
  X,
} from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import styles from "./rooms-directions.module.css";

export type RoomsDirection = "open-span" | "quiet-ledger" | "service-day";
export type RoomsPrototypeScreen =
  | "availability"
  | "end-time"
  | "details"
  | "success"
  | "mine"
  | "manage"
  | "empty"
  | "loading"
  | "error";

type PrototypeRole = "member" | "coordinator";
type ResourceType = "room" | "whiteboard" | "tv";

type DirectionConfig = {
  label: string;
  className: string;
  descriptor: string;
  intro: string;
};

const directionConfig: Record<RoomsDirection, DirectionConfig> = {
  "open-span": {
    label: "Open Span",
    className: styles.openLanes,
    descriptor: "Measured · breathable · precise",
    intro: "See the open path through the day, then reserve it.",
  },
  "quiet-ledger": {
    label: "Quiet Ledger",
    className: styles.quietLedger,
    descriptor: "Precise · compact · assured",
    intro: "Every time and room, kept in one clear record.",
  },
  "service-day": {
    label: "Service-Day Chapters",
    className: styles.serviceDay,
    descriptor: "Paced · contextual · welcoming",
    intro: "Find the open chapter between services.",
  },
};

const screenLabels: Record<RoomsPrototypeScreen, string> = {
  availability: "Availability",
  "end-time": "Choose ending",
  details: "Reservation details",
  success: "Success",
  mine: "My reservations",
  manage: "Coordinator",
  empty: "Empty state",
  loading: "Loading state",
  error: "Error state",
};

const dates = [
  { short: "Sat · Aug 1", long: "Saturday, August 1", month: "AUG", day: "1", weekday: "SAT" },
  { short: "Tue · Aug 4", long: "Tuesday, August 4", month: "AUG", day: "4", weekday: "TUE" },
] as const;

const resources: Array<{ id: ResourceType; label: string; count: number }> = [
  { id: "room", label: "Study rooms", count: 4 },
  { id: "whiteboard", label: "Whiteboards", count: 5 },
  { id: "tv", label: "TVs", count: 3 },
];

const slotTimes = ["10:00 AM", "10:30 AM", "11:00 AM", "11:30 AM", "12:00 PM"] as const;

const occupancy: Record<ResourceType, [string[][], string[][]]> = {
  room: [
    [["Elena M.", "Grace L."], ["Elena M.", "Isaac V.", "Grace L."], ["Elena M.", "Isaac V.", "Grace L."], ["Elena M."], []],
    [["Isaac V."], ["Isaac V.", "Grace L."], ["Grace L."], ["Grace L."], ["Grace L.", "Elena M."]],
  ],
  whiteboard: [
    [["Isaac V."], ["Isaac V."], ["Elena M.", "Isaac V."], [], ["Grace L."]],
    [[], ["Grace L."], ["Grace L."], ["Grace L.", "Elena M."], ["Elena M."]],
  ],
  tv: [
    [["Grace L."], ["Grace L.", "Isaac V."], ["Isaac V."], ["Isaac V."], []],
    [["Elena M."], ["Elena M."], ["Elena M.", "Grace L."], ["Grace L."], ["Grace L."]],
  ],
};

function availabilityFor(resource: ResourceType, dateIndex: number) {
  const count = resources.find((item) => item.id === resource)?.count ?? 0;
  return slotTimes.map((time, index) => ({
    time,
    occupied: occupancy[resource][dateIndex][index],
    open: count - occupancy[resource][dateIndex][index].length,
  }));
}

function unitName(resource: ResourceType, number: number) {
  if (resource === "room") return `Study Room ${number}`;
  if (resource === "whiteboard") return `Whiteboard ${number}`;
  return `TV ${number}`;
}

function resourceNoun(resource: ResourceType, count: number) {
  if (resource === "room") return count === 1 ? "room" : "rooms";
  if (resource === "whiteboard") return count === 1 ? "whiteboard" : "whiteboards";
  return count === 1 ? "TV" : "TVs";
}

const ends = ["10:30 AM", "11:00 AM", "11:30 AM", "12:00 PM", "12:30 PM", "1:00 PM"];
const purposes = ["Contact", "New Member", "Study Member", "Meeting", "Other"];

type DirectionProps = {
  direction: RoomsDirection;
  initialScreen?: RoomsPrototypeScreen;
  initialRole?: PrototypeRole;
  captureMode?: boolean;
};

export function RoomsDirectionPrototype({
  direction,
  initialScreen = "availability",
  initialRole = "member",
  captureMode = false,
}: DirectionProps) {
  const [screen, setScreen] = useState<RoomsPrototypeScreen>(initialScreen);
  const [role, setRole] = useState<PrototypeRole>(initialRole);
  const [dateIndex, setDateIndex] = useState(0);
  const [resource, setResource] = useState<ResourceType>("room");
  const [start, setStart] = useState("10:30 AM");
  const [end, setEnd] = useState("11:30 AM");
  const [purpose, setPurpose] = useState("Contact");
  const [purposeOther, setPurposeOther] = useState("");
  const [statusMessage, setStatusMessage] = useState("Fictional preview ready.");
  const config = directionConfig[direction];
  const selectedResource = resources.find((item) => item.id === resource) ?? resources[0];

  function chooseSlot(time: string) {
    setStart(time);
    setScreen("end-time");
    setStatusMessage(`${time} selected. Choose the exact ending.`);
  }

  function chooseEnd(value: string) {
    setEnd(value);
    setScreen("details");
    setStatusMessage(`${value} selected as the exact ending.`);
  }

  function reserve() {
    if (purpose === "Other" && !purposeOther.trim()) {
      setStatusMessage("Describe the Other purpose before confirming.");
      return;
    }
    setScreen("success");
    setStatusMessage(`Fictional ${unitName(resource, selectedResource.count)} reservation confirmed.`);
  }

  function resetJourney() {
    setScreen("availability");
    setStart("10:30 AM");
    setEnd("11:30 AM");
    setPurpose("Contact");
    setPurposeOther("");
    setStatusMessage("Reservation journey reset.");
  }

  const model = useMemo(
    () => ({
      date: dates[dateIndex],
      resource: selectedResource,
      start,
      end,
      purpose,
      purposeOther,
    }),
    [dateIndex, end, purpose, purposeOther, selectedResource, start],
  );

  return (
    <div className={`${styles.prototypeCanvas} ${config.className} ${captureMode ? styles.captureMode : ""}`}>
      <a className={styles.skipLink} href="#rooms-prototype-main">
        Skip to prototype
      </a>
      <div className={styles.reviewBar} aria-hidden={captureMode || undefined}>
        <Link href="/rooms-directions">
          <ArrowLeft aria-hidden="true" />
          All directions
        </Link>
        <div>
          <strong>{config.label}</strong>
          <span>{config.descriptor}</span>
        </div>
        <label>
          <span>Role</span>
          <select
            value={role}
            onChange={(event) => {
              const nextRole = event.target.value as PrototypeRole;
              setRole(nextRole);
              if (nextRole === "member" && screen === "manage") setScreen("availability");
              setStatusMessage(`${nextRole === "member" ? "Member" : "Coordinator"} preview opened.`);
            }}
          >
            <option value="member">Member</option>
            <option value="coordinator">Coordinator</option>
          </select>
        </label>
        <label>
          <span>Screen</span>
          <select
            value={screen}
            onChange={(event) => {
              const nextScreen = event.target.value as RoomsPrototypeScreen;
              setScreen(nextScreen);
              setStatusMessage(`${screenLabels[nextScreen]} preview opened.`);
            }}
          >
            {Object.entries(screenLabels)
              .filter(([id]) => role === "coordinator" || id !== "manage")
              .map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
          </select>
        </label>
      </div>

      <div className={styles.prototypeShell} data-design-ready data-direction-signature={direction}>
        <header className={styles.moduleHeader}>
          <Link href={captureMode ? "/" : "/rooms-directions"} aria-label="Return to the LV Zion module preview">
            <span className={styles.moduleMark} aria-hidden="true">
              <DoorOpen />
            </span>
            <span>
              <small>LV Zion</small>
              <strong>Study Rooms</strong>
            </span>
          </Link>
          <div className={styles.headerContext}>
            <span>{config.intro}</span>
            <button
              type="button"
              onClick={resetJourney}
              aria-label="Reset fictional reservation journey"
            >
              <RotateCcw aria-hidden="true" />
              Reset
            </button>
          </div>
        </header>

        <nav className={styles.moduleNav} aria-label="Study Rooms prototype navigation">
          <button
            type="button"
            className={screen === "availability" || ["end-time", "details", "success", "empty", "loading", "error"].includes(screen) ? styles.activeNav : ""}
            onClick={() => setScreen("availability")}
          >
            <LayoutGrid aria-hidden="true" />
            Availability
          </button>
          <button
            type="button"
            className={screen === "mine" ? styles.activeNav : ""}
            onClick={() => setScreen("mine")}
          >
            <CalendarDays aria-hidden="true" />
            My reservations
          </button>
          {role === "coordinator" ? (
            <button
              type="button"
              className={screen === "manage" ? styles.activeNav : ""}
              onClick={() => setScreen("manage")}
            >
              <ShieldCheck aria-hidden="true" />
              Coordinator
            </button>
          ) : null}
        </nav>

        <main id="rooms-prototype-main" tabIndex={-1} className={styles.prototypeMain} data-prototype-screen={screen}>
          {direction === "open-span" ? (
            <OpenLanesView
              screen={screen}
              model={model}
              dateIndex={dateIndex}
              setDateIndex={setDateIndex}
              resource={resource}
              setResource={setResource}
              chooseSlot={chooseSlot}
              chooseEnd={chooseEnd}
              purpose={purpose}
              setPurpose={setPurpose}
              purposeOther={purposeOther}
              setPurposeOther={setPurposeOther}
              reserve={reserve}
              setScreen={setScreen}
              setStatusMessage={setStatusMessage}
            />
          ) : null}
          {direction === "quiet-ledger" ? (
            <QuietLedgerView
              screen={screen}
              model={model}
              dateIndex={dateIndex}
              setDateIndex={setDateIndex}
              resource={resource}
              setResource={setResource}
              chooseSlot={chooseSlot}
              chooseEnd={chooseEnd}
              purpose={purpose}
              setPurpose={setPurpose}
              purposeOther={purposeOther}
              setPurposeOther={setPurposeOther}
              reserve={reserve}
              setScreen={setScreen}
              setStatusMessage={setStatusMessage}
            />
          ) : null}
          {direction === "service-day" ? (
            <ServiceDayView
              screen={screen}
              model={model}
              dateIndex={dateIndex}
              setDateIndex={setDateIndex}
              resource={resource}
              setResource={setResource}
              chooseSlot={chooseSlot}
              chooseEnd={chooseEnd}
              purpose={purpose}
              setPurpose={setPurpose}
              purposeOther={purposeOther}
              setPurposeOther={setPurposeOther}
              reserve={reserve}
              setScreen={setScreen}
              setStatusMessage={setStatusMessage}
            />
          ) : null}
        </main>
      </div>
      <div className={styles.srStatus} role="status" aria-live="polite">
        {statusMessage}
      </div>
    </div>
  );
}

type Model = {
  date: (typeof dates)[number];
  resource: (typeof resources)[number];
  start: string;
  end: string;
  purpose: string;
  purposeOther: string;
};

type ViewProps = {
  screen: RoomsPrototypeScreen;
  model: Model;
  dateIndex: number;
  setDateIndex: (value: number) => void;
  resource: ResourceType;
  setResource: (value: ResourceType) => void;
  chooseSlot: (time: string) => void;
  chooseEnd: (value: string) => void;
  purpose: string;
  setPurpose: (value: string) => void;
  purposeOther: string;
  setPurposeOther: (value: string) => void;
  reserve: () => void;
  setScreen: (value: RoomsPrototypeScreen) => void;
  setStatusMessage: (value: string) => void;
};

function DateAndResourceControls({
  dateIndex,
  setDateIndex,
  resource,
  setResource,
  compact = false,
}: Pick<ViewProps, "dateIndex" | "setDateIndex" | "resource" | "setResource"> & {
  compact?: boolean;
}) {
  return (
    <div className={`${styles.controlCluster} ${compact ? styles.compactControls : ""}`}>
      <div className={styles.dateControl}>
        <button
          type="button"
          onClick={() => setDateIndex(0)}
          disabled={dateIndex === 0}
          aria-label="Previous eligible day"
        >
          <ChevronLeft aria-hidden="true" />
        </button>
        <div>
          <small>Eligible day</small>
          <strong>{dates[dateIndex].long}</strong>
        </div>
        <button
          type="button"
          onClick={() => setDateIndex(1)}
          disabled={dateIndex === 1}
          aria-label="Next eligible day"
        >
          <ChevronRight aria-hidden="true" />
        </button>
      </div>
      <div className={styles.resourceControl} aria-label="Resource type">
        {resources.map((item) => (
          <button
            key={item.id}
            type="button"
            aria-pressed={resource === item.id}
            onClick={() => setResource(item.id)}
          >
            {item.id === "room" ? <DoorOpen aria-hidden="true" /> : null}
            {item.id === "whiteboard" ? <ListChecks aria-hidden="true" /> : null}
            {item.id === "tv" ? <Tv aria-hidden="true" /> : null}
            <span>{item.label}</span>
            <small>{item.count}</small>
          </button>
        ))}
      </div>
    </div>
  );
}

function OpenLanesView(props: ViewProps) {
  if (props.screen !== "availability") {
    return <JourneyState {...props} direction="lanes" />;
  }
  const availability = availabilityFor(props.resource, props.dateIndex);
  const serviceStart = props.dateIndex === 0 ? "3:00 PM" : "8:00 PM";
  const serviceName = props.dateIndex === 0 ? "Afternoon service" : "Evening service";
  return (
    <div className={styles.lanesLayout}>
      <section className={styles.lanesHero}>
        <div>
          <p>{props.model.date.long} availability</p>
          <h1>Choose an open span through your day.</h1>
        </div>
        <span>Every opening below is confirmed instantly while it remains available.</span>
      </section>
      <DateAndResourceControls {...props} />
      <section className={styles.laneBoard} aria-labelledby="lane-board-title">
        <div className={styles.laneBoardHeading}>
          <div>
            <p>Open chapter · 10:00 AM–{serviceStart}</p>
            <h2 id="lane-board-title">{props.model.resource.label}</h2>
          </div>
          <span><Clock3 aria-hidden="true" /> Updated just now</span>
        </div>
        <div className={styles.laneTimes} aria-hidden="true">
          <span />
          {availability.map((slot) => <span key={slot.time}>{slot.time.replace(" AM", "")}</span>)}
        </div>
        {Array.from({ length: props.model.resource.count }, (_, index) => index + 1).map((unitNumber) => (
          <div className={styles.roomLane} key={unitNumber}>
            <strong>{unitName(props.resource, unitNumber)}</strong>
            {availability.map((slot) => {
              const occupied = unitNumber <= slot.occupied.length;
              return occupied ? (
                <span key={slot.time} className={styles.occupiedCell}>
                  {slot.occupied[unitNumber - 1]}
                </span>
              ) : (
                <button
                  key={slot.time}
                  type="button"
                  data-contract-action={unitNumber === 3 && slot.time === "10:00 AM" ? "open-span-start" : undefined}
                  onClick={() => props.chooseSlot(slot.time)}
                >
                  Open <span className={styles.mobileTime}>{slot.time}</span>
                </button>
              );
            })}
          </div>
        ))}
        <div className={styles.serviceBand}>
          <MonitorUp aria-hidden="true" />
          {serviceName} · resources pause {props.dateIndex === 0 ? "3:00–4:00 PM" : "8:00–9:00 PM"}
        </div>
      </section>
    </div>
  );
}

function QuietLedgerView(props: ViewProps) {
  if (props.screen !== "availability") {
    return <JourneyState {...props} direction="ledger" />;
  }
  const availability = availabilityFor(props.resource, props.dateIndex);
  return (
    <div className={styles.ledgerLayout}>
      <aside className={styles.ledgerRail}>
        <p>Reservation book</p>
        <h1>Find a precise opening.</h1>
        <span>{props.model.date.long}</span>
        <ol>
          <li className={styles.currentStep}><span>1</span> Choose time</li>
          <li><span>2</span> Confirm ending</li>
          <li><span>3</span> Reserve</li>
        </ol>
      </aside>
      <div className={styles.ledgerWorkspace}>
        <DateAndResourceControls {...props} compact />
        <section className={styles.ledgerTable} aria-labelledby="ledger-table-title">
          <div className={styles.ledgerTableHead}>
            <div>
              <p>Morning record</p>
              <h2 id="ledger-table-title">Exact openings</h2>
            </div>
            <span>{props.model.resource.count} total</span>
          </div>
          {availability.map((slot) => (
            <div className={styles.ledgerRow} key={slot.time}>
              <time>{slot.time}</time>
              <span>{slot.open} open</span>
              <span>{slot.occupied.length ? `${slot.occupied.join(", ")} reserved` : "No reservations"}</span>
              <button type="button" data-contract-action="quiet-ledger-start" onClick={() => props.chooseSlot(slot.time)}>
                Choose <ArrowRight aria-hidden="true" />
              </button>
            </div>
          ))}
        </section>
      </div>
      <aside className={styles.ledgerReceipt}>
        <p>Reservation receipt</p>
        <dl>
          <div><dt>Day</dt><dd>{props.model.date.short}</dd></div>
          <div><dt>Resource</dt><dd>{props.model.resource.label}</dd></div>
          <div><dt>Time</dt><dd>Not chosen</dd></div>
        </dl>
        <span>Choose one opening to continue.</span>
      </aside>
    </div>
  );
}

function ServiceDayView(props: ViewProps) {
  if (props.screen !== "availability") {
    return <JourneyState {...props} direction="service" />;
  }
  const availability = availabilityFor(props.resource, props.dateIndex);
  const saturday = props.dateIndex === 0;
  return (
    <div className={styles.serviceLayout}>
      <section className={styles.serviceHero}>
        <div>
          <p>{props.model.date.short}</p>
          <h1>{props.model.resource.label} open in {saturday ? "three" : "two"} chapters today.</h1>
        </div>
        <span>{saturday ? "Morning service is complete. The next service begins at 3:00 PM." : "The open chapter continues until evening service at 8:00 PM."}</span>
      </section>
      <DateAndResourceControls {...props} compact />
      <div className={styles.dayChapters}>
        <section className={styles.closedChapter}>
          <time>{saturday ? "9:00 AM" : "10:00 AM"}</time>
          <div>
            <p>{saturday ? "Morning service" : "Day opens"}</p>
            <span>{saturday ? "Resources unavailable until 10:00 AM" : `${props.model.resource.label} become available`}</span>
          </div>
          <Check aria-hidden="true" />
        </section>
        <section className={styles.openChapter}>
          <div className={styles.chapterTime}>
            <span>Now open</span>
            <strong>{saturday ? "10–3" : "10–8"}</strong>
          </div>
          <div className={styles.chapterContent}>
            <p>Open {props.model.resource.label.toLowerCase()}</p>
            <h2>{saturday ? "A useful opening before afternoon service." : "A long open chapter before evening service."}</h2>
            <div className={styles.featuredOpenings}>
              {availability.slice(0, 3).map((slot) => (
                <button key={slot.time} type="button" data-contract-action="service-day-start" onClick={() => props.chooseSlot(slot.time)}>
                  <span>{slot.time}</span>
                  <strong>{slot.open} {resourceNoun(props.resource, slot.open)} open</strong>
                  <ArrowRight aria-hidden="true" />
                </button>
              ))}
            </div>
          </div>
        </section>
        <section className={styles.nextChapter}>
          <time>{saturday ? "3:00 PM" : "8:00 PM"}</time>
          <div>
            <p>{saturday ? "Afternoon service" : "Evening service"}</p>
            <span>Resources reopen at {saturday ? "4:00 PM" : "9:00 PM"}</span>
          </div>
          <ChevronRight aria-hidden="true" />
        </section>
      </div>
    </div>
  );
}

function JourneyContext({
  direction,
  model,
  screen,
  setScreen,
}: {
  direction: "lanes" | "ledger" | "service";
  model: Model;
  screen: RoomsPrototypeScreen;
  setScreen: (value: RoomsPrototypeScreen) => void;
}) {
  const changeOpening = (
    <button type="button" onClick={() => setScreen("availability")}>
      <ArrowLeft aria-hidden="true" /> Change opening
    </button>
  );

  if (direction === "lanes") {
    return (
      <section className={`${styles.selectionSummary} ${styles.spanSelection}`}>
        {changeOpening}
        <p>{model.date.long} · {model.resource.label}</p>
        <h1>Your open span.</h1>
        <div className={styles.selectedSpan} data-signature-design>
          <span>{model.start}</span>
          <i aria-hidden="true" />
          <span>{screen === "details" ? model.end : "Choose end"}</span>
        </div>
        <small>The whole teal span must remain open on one numbered unit.</small>
      </section>
    );
  }

  if (direction === "ledger") {
    return (
      <aside className={`${styles.selectionSummary} ${styles.journeyReceipt}`}>
        {changeOpening}
        <p>Reservation receipt</p>
        <h1>Entry 081.</h1>
        <dl>
          <div><dt>Day</dt><dd>{model.date.short}</dd></div>
          <div><dt>Resource</dt><dd>{model.resource.label}</dd></div>
          <div><dt>Starts</dt><dd>{model.start}</dd></div>
          <div><dt>Ends</dt><dd>{screen === "details" ? model.end : "Choose next"}</dd></div>
          <div><dt>Purpose</dt><dd>{screen === "details" ? model.purpose : "After ending"}</dd></div>
        </dl>
        <small>The receipt records each exact choice without leaving the schedule.</small>
      </aside>
    );
  }

  return (
    <section className={`${styles.selectionSummary} ${styles.chapterSelection}`}>
      {changeOpening}
      <p>{model.date.long} · Open chapter</p>
      <h1>Between services.</h1>
      <div className={styles.selectedChapter}>
        <span>Opening selected</span>
        <strong>{model.start}{screen === "details" ? `–${model.end}` : " onward"}</strong>
        <small>{model.resource.label} · next service {model.date.weekday === "SAT" ? "3:00 PM" : "8:00 PM"}</small>
      </div>
      <small>Finish this reservation without losing the service-day context.</small>
    </section>
  );
}

function JourneyState(
  props: ViewProps & { direction: "lanes" | "ledger" | "service" },
) {
  const { screen, model, direction } = props;
  const frameClass = `${styles.journeyFrame} ${styles[`${direction}Journey`]}`;
  const startIndex = slotTimes.findIndex((time) => time === model.start);
  const validEnds = ends.slice(Math.max(0, startIndex));
  const assignedUnit = unitName(model.resource.id, model.resource.count);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  if (screen === "loading") {
    return (
      <section className={`${frameClass} ${styles.centerState}`} role="status" aria-live="polite">
        <LoaderCircle className={styles.spinner} aria-hidden="true" />
        <p>Checking the shared room schedule</p>
        <h1>Opening {model.date.long} availability.</h1>
        <span>Your last safe schedule stays visible if the connection takes longer.</span>
      </section>
    );
  }
  if (screen === "empty") {
    return (
      <section className={`${frameClass} ${styles.centerState}`} role="alert">
        <DoorOpen aria-hidden="true" />
        <p>My reservations</p>
        <h1>You have no upcoming rooms.</h1>
        <span>Choose an opening when you are ready to plan a study or meeting.</span>
        <button type="button" onClick={() => props.setScreen("availability")}>See availability</button>
      </section>
    );
  }
  if (screen === "error") {
    return (
      <section className={`${frameClass} ${styles.centerState}`}>
        <X aria-hidden="true" />
        <p>Schedule unavailable</p>
        <h1>The latest rooms could not be verified.</h1>
        <span>No reservation was changed. Retry when your connection returns.</span>
        <button type="button" onClick={() => props.setScreen("availability")}>Try again</button>
      </section>
    );
  }
  if (screen === "success") {
    return (
      <section className={`${frameClass} ${styles.successState}`}>
        <div className={styles.successMark}><Check aria-hidden="true" /></div>
        <p>Reservation confirmed</p>
        <h1>{assignedUnit} is yours.</h1>
        <dl>
          <div><dt>Day</dt><dd>{model.date.long}</dd></div>
          <div><dt>Time</dt><dd>{model.start}–{model.end}</dd></div>
          <div><dt>Purpose</dt><dd>{model.purpose}</dd></div>
        </dl>
        <span>If you finish early, release the unused time from My reservations.</span>
        <button type="button" data-contract-action="rooms-open-mine" onClick={() => props.setScreen("mine")}>Open My reservations</button>
      </section>
    );
  }
  if (screen === "mine") {
    return (
      <div className={`${frameClass} ${styles.reservationsState}`}>
        <header><p>Across your signed-in devices</p><h1>My reservations</h1></header>
        {actionNotice ? <div className={styles.actionNotice} role="status">{actionNotice}</div> : null}
        <article className={styles.reservationCard}>
          <div className={styles.reservationDate}><span>{model.date.month}</span><strong>{model.date.day}</strong><small>{model.date.weekday}</small></div>
          <div><p>{assignedUnit}</p><h2>{model.start}–{model.end}</h2><span>{model.purpose}{model.purpose === "Other" && model.purposeOther ? ` · ${model.purposeOther}` : ""} · Confirmed instantly</span></div>
          <div className={styles.reservationActions}>
            <button type="button" onClick={() => { const message = `End early preview: choose a new ending before ${model.end}. The original ending stays in history.`; setActionNotice(message); props.setStatusMessage(message); }}>End early</button>
            <button type="button" onClick={() => { props.setScreen("empty"); props.setStatusMessage("Fictional reservation cancelled."); }}>Cancel</button>
          </div>
        </article>
        <article className={styles.reservationCard}>
          <div className={styles.reservationDate}><span>AUG</span><strong>4</strong><small>TUE</small></div>
          <div><p>TV 1</p><h2>2:00 PM–3:00 PM</h2><span>New Member · Confirmed instantly</span></div>
          <div className={styles.reservationActions}><button type="button" onClick={() => { const message = "TV 1 details: Tuesday, August 4 · 2:00–3:00 PM · New Member · confirmed."; setActionNotice(message); props.setStatusMessage(message); }}>View details</button></div>
        </article>
      </div>
    );
  }
  if (screen === "manage") {
    return (
      <div className={`${frameClass} ${styles.manageState}`}>
        <aside>
          <p>Room coordinator</p>
          <h1>Saturday at a glance.</h1>
          <span>12 confirmed reservations · 1 legacy request</span>
          <button type="button" onClick={() => { props.setScreen("availability"); props.setStatusMessage("Coordinator direct-add preview opened at availability."); }}>Add reservation</button>
        </aside>
        <section>
          <header><h2>Day board</h2><span>Study rooms</span></header>
          {actionNotice ? <div className={styles.actionNotice} role="status">{actionNotice}</div> : null}
          {[
            ["10:00–11:30", "Elena M.", "Room 1 · Contact"],
            ["10:30–11:30", "Isaac V.", "Room 2 · Meeting"],
            ["11:00–12:00", "Grace L.", "Room 3 · New Member"],
          ].map(([time, name, detail]) => (
            <article key={`${time}-${name}`}>
              <time>{time}</time><div><strong>{name}</strong><span>{detail}</span></div><button type="button" onClick={() => { const message = `${name}: change the ending, end early, cancel, or add a private coordinator note.`; setActionNotice(message); props.setStatusMessage(message); }}>Manage</button>
            </article>
          ))}
        </section>
        <aside className={styles.coordinatorNote}>
          <ShieldCheck aria-hidden="true" />
          <strong>Protected workspace</strong>
          <span>Only Room Coordinators and Administrators can make changes here.</span>
        </aside>
      </div>
    );
  }

  return (
    <div className={frameClass}>
      <JourneyContext direction={direction} model={model} screen={screen} setScreen={props.setScreen} />
      {screen === "end-time" ? (
        <section className={styles.decisionPanel}>
          <p>Exact ending</p>
          <h2>When should it end?</h2>
          <span>The end you choose is the real ending—no hidden extra half hour.</span>
          <div className={styles.choiceGrid}>
            {validEnds.map((value) => (
              <button key={value} type="button" data-contract-action="rooms-ending" onClick={() => props.chooseEnd(value)}>
                {value}<ArrowRight aria-hidden="true" />
              </button>
            ))}
          </div>
        </section>
      ) : (
        <section className={styles.decisionPanel}>
          <p>Reservation details</p>
          <h2>What will the room support?</h2>
          <span>Your signed-in LV Zion account supplies your name automatically.</span>
          <div className={styles.purposeGrid} aria-label="Reservation purpose">
            {purposes.map((value) => (
              <button
                key={value}
                type="button"
                aria-pressed={props.purpose === value}
                onClick={() => props.setPurpose(value)}
              >
                {value}
              </button>
            ))}
          </div>
          {props.purpose === "Other" ? (
            <label className={styles.otherPurpose}>
              <span>Briefly describe the purpose</span>
              <input
                value={props.purposeOther}
                onChange={(event) => props.setPurposeOther(event.target.value)}
                placeholder="Short description"
                required
              />
            </label>
          ) : null}
          <div className={styles.confirmStrip}>
            <div><small>Available for the full range</small><strong>{assignedUnit}</strong></div>
            <button type="button" data-contract-action="rooms-confirm" data-primary-action onClick={props.reserve} disabled={props.purpose === "Other" && !props.purposeOther.trim()}>Confirm reservation <ArrowRight aria-hidden="true" /></button>
          </div>
        </section>
      )}
    </div>
  );
}
