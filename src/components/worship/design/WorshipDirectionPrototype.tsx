"use client";

import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronRight,
  CircleAlert,
  Clock3,
  LoaderCircle,
  Menu,
  Music2,
  RefreshCw,
  Save,
  Send,
  ShieldCheck,
  Sparkles,
  UserCheck,
  UsersRound,
  X,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import styles from "./worship-directions.module.css";

export type WorshipDirection =
  | "command-board"
  | "service-timeline"
  | "department-desk";

export type WorshipPrototypeScreen =
  | "schedule"
  | "assign"
  | "review"
  | "published"
  | "empty"
  | "loading"
  | "error"
  | "success";

type PrototypeRole = "coordinator" | "member";

const directionCopy = {
  "command-board": {
    label: "Command Board",
    description: "Exceptions first. The grid is the shared truth.",
  },
  "service-timeline": {
    label: "Service Timeline",
    description: "Plan each gathering as a clear sequence in time.",
  },
  "department-desk": {
    label: "Department Desk",
    description: "Keep the trusted roster beside the work.",
  },
} as const;

const coordinatorSteps: Array<{
  id: WorshipPrototypeScreen;
  label: string;
}> = [
  { id: "schedule", label: "Services" },
  { id: "assign", label: "Assign" },
  { id: "review", label: "Review" },
  { id: "published", label: "Publish" },
];

const memberSteps: Array<{
  id: WorshipPrototypeScreen;
  label: string;
}> = [
  { id: "schedule", label: "Schedule" },
  { id: "assign", label: "Duty" },
  { id: "review", label: "Acknowledge" },
  { id: "published", label: "Request" },
];

const stateScreens: Array<{
  id: Extract<WorshipPrototypeScreen, "empty" | "loading" | "error" | "success">;
  label: string;
}> = [
  { id: "empty", label: "Empty" },
  { id: "loading", label: "Loading" },
  { id: "error", label: "Error" },
  { id: "success", label: "Success" },
];

const assignments = [
  { role: "Presider", person: "Alexis Reed", status: "Ready", own: true },
  { role: "Opening prayer", person: "Jordan Ellis", status: "Ready" },
  { role: "Song support", person: "Morgan Hale", status: "Review" },
  { role: "Closing prayer", person: "Casey Brooks", status: "Open" },
];

function PrototypeHeader({
  direction,
  role,
  onRoleChange,
  menuOpen,
  onMenu,
}: {
  direction: WorshipDirection;
  role: PrototypeRole;
  onRoleChange: (role: PrototypeRole) => void;
  menuOpen: boolean;
  onMenu: () => void;
}) {
  const copy = directionCopy[direction];

  return (
    <header className={styles.prototypeHeader}>
      <div className={styles.brandBlock}>
        <Link
          href="/worship-directions"
          className={styles.backLink}
          aria-label="Back to all Worship Duty design directions"
        >
          <ArrowLeft aria-hidden="true" />
          <span>Directions</span>
        </Link>
        <div>
          <p>LV Zion · Worship Duty</p>
          <h1>{copy.label}</h1>
        </div>
      </div>
      <p className={styles.directionDescription}>{copy.description}</p>
      <div className={styles.roleSwitch} aria-label="Preview role">
        <button
          type="button"
          aria-pressed={role === "coordinator"}
          onClick={() => onRoleChange("coordinator")}
        >
          Coordinator
        </button>
        <button
          type="button"
          aria-pressed={role === "member"}
          onClick={() => onRoleChange("member")}
        >
          Member
        </button>
      </div>
      <button
        type="button"
        className={styles.mobileMenuButton}
        aria-expanded={menuOpen}
        aria-controls="prototype-navigation"
        onClick={onMenu}
      >
        {menuOpen ? <X aria-hidden="true" /> : <Menu aria-hidden="true" />}
        <span>Preview screens</span>
      </button>
    </header>
  );
}

function PrototypeNavigation({
  role,
  screen,
  menuOpen,
  onChange,
}: {
  role: PrototypeRole;
  screen: WorshipPrototypeScreen;
  menuOpen: boolean;
  onChange: (screen: WorshipPrototypeScreen) => void;
}) {
  const steps = role === "coordinator" ? coordinatorSteps : memberSteps;

  return (
    <nav
      id="prototype-navigation"
      className={`${styles.prototypeNav} ${menuOpen ? styles.navOpen : ""}`}
      aria-label="Clickable prototype screens"
    >
      <div className={styles.journeyNav}>
        <p>Journey</p>
        <ol>
          {steps.map((step, index) => (
            <li key={step.id}>
              <button
                type="button"
                aria-current={screen === step.id ? "step" : undefined}
                onClick={() => onChange(step.id)}
              >
                <span>{String(index + 1).padStart(2, "0")}</span>
                {step.label}
              </button>
            </li>
          ))}
        </ol>
      </div>
      <div className={styles.stateNav}>
        <p>Important states</p>
        {stateScreens.map((state) => (
          <button
            key={state.id}
            type="button"
            aria-pressed={screen === state.id}
            onClick={() => onChange(state.id)}
          >
            {state.label}
          </button>
        ))}
      </div>
      <p className={styles.fictionNote}>
        <ShieldCheck aria-hidden="true" />
        Fictional names and schedules
      </p>
    </nav>
  );
}

function StateView({
  screen,
  role,
  onContinue,
}: {
  screen: Extract<WorshipPrototypeScreen, "empty" | "loading" | "error" | "success">;
  role: PrototypeRole;
  onContinue: () => void;
}) {
  const states = {
    empty: {
      icon: CalendarDays,
      eyebrow: role === "member" ? "Schedule" : "August schedule",
      title: role === "member" ? "Not published yet" : "No services in this view",
      body:
        role === "member"
          ? "Your coordinator is still preparing the next schedule. We’ll alert you when it is published."
          : "Add a service or change the date range. Nothing has been removed.",
      action: role === "member" ? "Check again" : "Return to services",
    },
    loading: {
      icon: LoaderCircle,
      eyebrow: "Secure sync",
      title: "Checking the master schedule",
      body: "Assignments will appear after the latest approved Sheet revision is verified.",
      action: "",
    },
    error: {
      icon: CircleAlert,
      eyebrow: "No changes published",
      title: "The Sheet changed while you were reviewing",
      body: "Refresh the draft to see the newest version. Your assignment choices are still saved.",
      action: "Refresh draft",
    },
    success: {
      icon: CheckCircle2,
      eyebrow: role === "member" ? "Acknowledged" : "Verified in the Sheet",
      title:
        role === "member"
          ? "Your response is saved"
          : "Worship schedule published",
      body:
        role === "member"
          ? "Your coordinator can see that you received this duty."
          : "Four assignments are live. Affected members were alerted without duty details on the lock screen.",
      action: role === "member" ? "Back to schedule" : "View published schedule",
    },
  } as const;
  const state = states[screen];
  const Icon = state.icon;

  return (
    <section
      className={styles.stateView}
      data-prototype-screen={screen}
      aria-live={screen === "loading" ? "polite" : "assertive"}
    >
      <Icon
        aria-hidden="true"
        className={screen === "loading" ? styles.spinner : undefined}
      />
      <p>{state.eyebrow}</p>
      <h2>{state.title}</h2>
      <div className={styles.stateRule} />
      <p>{state.body}</p>
      {state.action && (
        <button
          type="button"
          className={styles.primaryButton}
          onClick={onContinue}
        >
          {state.action}
          <RefreshCw aria-hidden="true" />
        </button>
      )}
    </section>
  );
}

function RosterGate({
  onConfirm,
}: {
  onConfirm: () => void;
}) {
  const confirmRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    confirmRef.current?.focus();
  }, []);

  return (
    <div className={styles.dialogBackdrop}>
      <section
        className={styles.rosterDialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby="roster-gate-title"
        data-roster-gate
      >
        <div className={styles.dialogIcon}>
          <UsersRound aria-hidden="true" />
        </div>
        <p>Required before assigning</p>
        <h2 id="roster-gate-title">Confirm the Worship roster</h2>
        <p>
          12 active members · updated July 24. Confirm that members,
          unavailability, and accommodations are current.
        </p>
        <div className={styles.dialogRoster}>
          <span>Alexis Reed</span>
          <span>Jordan Ellis</span>
          <span>Morgan Hale</span>
          <span>+ 9 more</span>
        </div>
        <button
          ref={confirmRef}
          type="button"
          className={styles.primaryButton}
          onClick={onConfirm}
        >
          <UserCheck aria-hidden="true" />
          Roster is current
        </button>
      </section>
    </div>
  );
}

function CommandBoard({
  role,
  screen,
  onScreen,
  onConfirmRoster,
}: DirectionScreenProps) {
  if (role === "member") {
    return (
      <MemberSchedule
        variant="command"
        screen={screen}
        onScreen={onScreen}
      />
    );
  }

  const isAssign = screen === "assign";
  const isReview = screen === "review";
  const isPublished = screen === "published";

  return (
    <div className={styles.commandWorkspace}>
      <section className={styles.commandTopline}>
        <div>
          <p>Week 32 · revision 18</p>
          <h2>Four services. One open duty.</h2>
        </div>
        <button
          type="button"
          data-contract-action="command-review"
          onClick={() => onScreen("review")}
        >
          Review 3 changes
          <ArrowRight aria-hidden="true" />
        </button>
      </section>

      <div className={styles.exceptionBand}>
        <AlertTriangle aria-hidden="true" />
        <strong>Needs decision</strong>
        <span>Sat 2:30 PM · Closing prayer is open</span>
        <button type="button" onClick={() => onScreen("assign")}>
          Resolve
        </button>
      </div>

      <div className={styles.commandBody}>
        <div className={styles.serviceMatrix} aria-label="Weekly service assignment matrix">
          <div className={styles.matrixHeader}>
            <span>Duty</span>
            <button type="button">Tue 11<br />7:30 PM</button>
            <button type="button">Sat 15<br />10:00 AM</button>
            <button type="button">Sat 15<br />2:30 PM</button>
            <button type="button">Sat 15<br />7:30 PM</button>
          </div>
          {assignments.map((assignment, index) => (
            <div className={styles.matrixRow} key={assignment.role}>
              <strong>{assignment.role}</strong>
              <button
                type="button"
                className={index === 0 ? styles.ownedCell : undefined}
                onClick={() => index === 3 && onScreen("assign")}
              >
                {index === 3 ? "Open duty" : assignment.person}
                <span>{index === 3 ? "Assign" : "Ready"}</span>
              </button>
              <button type="button">
                {index === 1 ? "Casey Brooks" : assignment.person}
                <span>Ready</span>
              </button>
              <button
                type="button"
                className={index === 3 ? styles.openCell : undefined}
                onClick={() => index === 3 && onScreen("assign")}
              >
                {index === 3 ? "Choose member" : assignment.person}
                <span>{index === 3 ? "Open" : "Ready"}</span>
              </button>
              <button type="button">
                {index === 2 ? "Casey Brooks" : assignment.person}
                <span>Ready</span>
              </button>
            </div>
          ))}
        </div>

        <aside className={styles.commandInspector}>
          <p>{isReview ? "Publish review" : isPublished ? "Published" : "Selected service"}</p>
          <h3>
            {isReview
              ? "Three changes ready"
              : isPublished
                ? "Revision 19 is live"
                : "Saturday · 2:30 PM"}
          </h3>
          {isAssign ? (
            <>
              <label htmlFor="command-member">Closing prayer</label>
              <select id="command-member" defaultValue="Casey Brooks">
                <option>Casey Brooks</option>
                <option>Alexis Reed</option>
                <option>Jordan Ellis</option>
              </select>
              <div className={styles.constraintGood}>
                <Check aria-hidden="true" />
                Available · no double duty
              </div>
              <button
                type="button"
                className={styles.primaryButton}
                onClick={() => onScreen("review")}
              >
                <Save aria-hidden="true" />
                Save draft
              </button>
            </>
          ) : isReview ? (
            <>
              <ul>
                <li>Closing prayer · Casey Brooks</li>
                <li>Song support · Morgan Hale</li>
                <li>Presider · Alexis Reed</li>
              </ul>
              <p className={styles.revisionNote}>
                Sheet revision 18 is current. Publishing will write only Worship
                columns.
              </p>
              <button
                type="button"
                className={styles.primaryButton}
                onClick={() => onScreen("success")}
              >
                <Send aria-hidden="true" />
                Publish Worship
              </button>
            </>
          ) : isPublished ? (
            <>
              <div className={styles.publishedStamp}>
                <CheckCircle2 aria-hidden="true" />
                Verified at 4:18 PM
              </div>
              <button
                type="button"
                className={styles.secondaryButton}
                onClick={() => onScreen("schedule")}
              >
                Back to services
              </button>
            </>
          ) : (
            <>
              <dl>
                <div><dt>Readiness</dt><dd>3 of 4 duties</dd></div>
                <div><dt>Revision</dt><dd>18 · current</dd></div>
                <div><dt>Department</dt><dd>Worship</dd></div>
              </dl>
              <button
                type="button"
                className={styles.primaryButton}
                onClick={() => onConfirmRoster()}
              >
                Assign open duty
              </button>
            </>
          )}
        </aside>
      </div>
    </div>
  );
}

function ServiceTimeline({
  role,
  screen,
  onScreen,
  onConfirmRoster,
}: DirectionScreenProps) {
  if (role === "member") {
    return (
      <MemberSchedule
        variant="timeline"
        screen={screen}
        onScreen={onScreen}
      />
    );
  }

  const detail =
    screen === "assign"
      ? "assignment"
      : screen === "review"
        ? "review"
        : screen === "published"
          ? "published"
          : "service";

  return (
    <div className={styles.timelineWorkspace}>
      <header className={styles.timelineTitle}>
        <div>
          <p>Seasonal schedule · August 2026</p>
          <h2>Saturday afternoon unfolds in four duties.</h2>
        </div>
        <span>02:30</span>
      </header>
      <div className={styles.timelineLayout}>
        <ol className={styles.serviceRail} aria-label="August services">
          {[
            ["TUE", "11", "7:30 PM"],
            ["SAT", "15", "10:00 AM"],
            ["SAT", "15", "2:30 PM"],
            ["SAT", "15", "7:30 PM"],
          ].map(([day, date, time], index) => (
            <li key={`${day}-${time}`}>
              <button type="button" aria-current={index === 2 ? "date" : undefined}>
                <span>{day}</span>
                <strong>{date}</strong>
                <small>{time}</small>
              </button>
            </li>
          ))}
        </ol>

        <section className={styles.timelineStory}>
          <p className={styles.timelineEyebrow}>
            Saturday · August 15 · Worship
          </p>
          <h3>
            {detail === "assignment"
              ? "Choose the closing prayer"
              : detail === "review"
                ? "Read the service once more"
                : detail === "published"
                  ? "This service is published"
                  : "Prepare the afternoon service"}
          </h3>
          <div
            className={styles.timeSpine}
            data-direction-signature="continuous-time-spine"
          >
            {assignments.map((assignment, index) => (
              <article
                key={assignment.role}
                className={index === 3 ? styles.timelineOpen : undefined}
              >
                <time>{["2:30", "2:34", "3:15", "4:05"][index]}</time>
                <div>
                  <p>{assignment.role}</p>
                  <strong>
                    {index === 3 && detail === "service"
                      ? "Not assigned"
                      : index === 3
                        ? "Casey Brooks"
                        : assignment.person}
                  </strong>
                  <span>
                    {index === 3 && detail === "service"
                      ? "This is the only open duty."
                      : "Available · no conflict"}
                  </span>
                </div>
                {index === 3 && detail === "service" && (
                  <button
                    type="button"
                    data-contract-action="timeline-assign"
                    onClick={() => onConfirmRoster()}
                  >
                    Assign
                  </button>
                )}
              </article>
            ))}
          </div>
        </section>

        <aside className={styles.timelineAside}>
          {detail === "assignment" ? (
            <>
              <p>Closing prayer</p>
              <h3>Who can serve?</h3>
              {["Casey Brooks", "Jordan Ellis", "Alexis Reed"].map((name, index) => (
                <label key={name}>
                  <input
                    type="radio"
                    name="timeline-person"
                    defaultChecked={index === 0}
                  />
                  <span>
                    <strong>{name}</strong>
                    <small>{index === 0 ? "Best rotation balance" : "Available"}</small>
                  </span>
                </label>
              ))}
              <button
                type="button"
                className={styles.primaryButton}
                data-contract-action="timeline-continue"
                onClick={() => onScreen("review")}
              >
                Continue to review
                <ArrowRight aria-hidden="true" />
              </button>
            </>
          ) : detail === "review" ? (
            <>
              <p>Quiet review</p>
              <h3>Four duties are ready</h3>
              <div className={styles.reviewLedger}>
                <span>No conflicts</span>
                <span>Roster confirmed</span>
                <span>Sheet revision current</span>
              </div>
              <button
                type="button"
                className={styles.primaryButton}
                data-contract-action="timeline-publish"
                onClick={() => onScreen("success")}
              >
                Publish service
                <Send aria-hidden="true" />
              </button>
            </>
          ) : detail === "published" ? (
            <>
              <CheckCircle2 aria-hidden="true" />
              <p>Published</p>
              <h3>Members were alerted</h3>
              <span>Verified against the master Sheet at 4:18 PM.</span>
            </>
          ) : (
            <>
              <p>Service note</p>
              <h3>One measured decision</h3>
              <span>
                The timeline keeps the order of service visible while you fill
                the one missing duty.
              </span>
              <button
                type="button"
                className={styles.secondaryButton}
                data-contract-action="timeline-review"
                onClick={() => onScreen("review")}
              >
                Preview review
              </button>
            </>
          )}
        </aside>
      </div>
    </div>
  );
}

function DepartmentDesk({
  role,
  screen,
  onScreen,
  onConfirmRoster,
}: DirectionScreenProps) {
  if (role === "member") {
    return (
      <MemberSchedule
        variant="desk"
        screen={screen}
        onScreen={onScreen}
      />
    );
  }

  const isAssign = screen === "assign";
  const isReview = screen === "review";
  const isPublished = screen === "published";

  return (
    <div className={styles.deskWorkspace}>
      <header className={styles.deskTitle}>
        <div>
          <p>Worship department</p>
          <h2>Roster beside schedule.</h2>
        </div>
        <div className={styles.departmentTabs} aria-label="Department preview">
          <button type="button" aria-pressed="true">Worship</button>
          <button type="button">Media</button>
          <button type="button">Translation</button>
        </div>
      </header>

      <div className={styles.deskLayout}>
        <aside className={styles.rosterRail}>
          <div>
            <p>Confirmed roster</p>
            <span>12 active · Jul 24</span>
          </div>
          {[
            ["Alexis Reed", "Presider · 2 duties"],
            ["Jordan Ellis", "Prayer · 1 duty"],
            ["Morgan Hale", "Songs · accommodation"],
            ["Casey Brooks", "Prayer · available"],
          ].map(([name, note], index) => (
            <button
              key={name}
              type="button"
              className={index === 3 ? styles.selectedRoster : undefined}
              onClick={() => index === 3 && onScreen("assign")}
            >
              <span>{name.split(" ").map((part) => part[0]).join("")}</span>
              <span><strong>{name}</strong><small>{note}</small></span>
              <ChevronRight aria-hidden="true" />
            </button>
          ))}
          <button type="button" className={styles.rosterConfirm} onClick={onConfirmRoster}>
            <UserCheck aria-hidden="true" />
            Confirm roster
          </button>
        </aside>

        <section className={styles.assignmentTray}>
          <div className={styles.trayHeader}>
            <div>
              <p>Saturday · August 15</p>
              <h3>Afternoon service · 2:30 PM</h3>
            </div>
            <span>Draft 18</span>
          </div>
          <div className={styles.dutyTiles}>
            {assignments.map((assignment, index) => (
              <article key={assignment.role}>
                <div>
                  <Music2 aria-hidden="true" />
                  <span>{String(index + 1).padStart(2, "0")}</span>
                </div>
                <p>{assignment.role}</p>
                <strong>
                  {index === 3 && !isAssign && !isReview && !isPublished
                    ? "Open duty"
                    : index === 3
                      ? "Casey Brooks"
                      : assignment.person}
                </strong>
                <button
                  type="button"
                  onClick={() =>
                    index === 3
                      ? onConfirmRoster()
                      : undefined
                  }
                >
                  {index === 3 && !isAssign && !isReview && !isPublished
                    ? "Choose from roster"
                    : "View details"}
                </button>
              </article>
            ))}
          </div>
        </section>

        <aside className={styles.deskInspector}>
          {isAssign ? (
            <>
              <p>Placement drawer</p>
              <h3>Casey Brooks</h3>
              <div className={styles.personMonogram}>CB</div>
              <dl>
                <div><dt>Availability</dt><dd>Available</dd></div>
                <div><dt>Rotation</dt><dd>1 duty this month</dd></div>
                <div><dt>Conflict</dt><dd>None</dd></div>
              </dl>
              <button
                type="button"
                className={styles.primaryButton}
                onClick={() => onScreen("review")}
              >
                Place in closing prayer
              </button>
            </>
          ) : isReview ? (
            <>
              <p>Ready to share</p>
              <h3>Review the tray</h3>
              <div className={styles.sheetChecks}>
                <span><Check aria-hidden="true" />4 duties filled</span>
                <span><Check aria-hidden="true" />No hard conflicts</span>
                <span><Check aria-hidden="true" />Revision 18 current</span>
              </div>
              <button
                type="button"
                className={styles.primaryButton}
                onClick={() => onScreen("success")}
              >
                Publish Worship
                <Send aria-hidden="true" />
              </button>
            </>
          ) : isPublished ? (
            <>
              <p>Shared tray</p>
              <CheckCircle2 aria-hidden="true" />
              <h3>Published and verified</h3>
              <span>Members see the complete schedule with their own duty highlighted.</span>
            </>
          ) : (
            <>
              <p>Desk notes</p>
              <h3>One roster item needs attention</h3>
              <div className={styles.accommodationNote}>
                <Sparkles aria-hidden="true" />
                Morgan has a department accommodation. It is already honored in
                this draft.
              </div>
              <button
                type="button"
                className={styles.secondaryButton}
                data-contract-action="desk-review"
                onClick={() => onScreen("review")}
              >
                Review draft
              </button>
            </>
          )}
        </aside>
      </div>
    </div>
  );
}

type MemberVariant = "command" | "timeline" | "desk";

function MemberSchedule({
  variant,
  screen,
  onScreen,
}: {
  variant: MemberVariant;
  screen: WorshipPrototypeScreen;
  onScreen: (screen: WorshipPrototypeScreen) => void;
}) {
  const step =
    screen === "assign"
      ? "duty"
      : screen === "review"
        ? "acknowledge"
        : screen === "published"
          ? "request"
          : "schedule";

  return (
    <div className={`${styles.memberView} ${styles[`member_${variant}`]}`}>
      <header className={styles.memberHero}>
        <div>
          <p>My schedule · August 2026</p>
          <h2>
            {step === "schedule"
              ? "Your next duty is Saturday."
              : step === "duty"
                ? "Presider · 2:30 PM"
                : step === "acknowledge"
                  ? "Let your coordinator know."
                  : "Request a change"}
          </h2>
        </div>
        <span>AR</span>
      </header>

      <section className={styles.memberPrimary}>
        <div className={styles.memberDate}>
          <span>AUG</span>
          <strong>15</strong>
          <small>SAT</small>
        </div>
        <div className={styles.memberDuty}>
          <p>{step === "request" ? "Current assignment" : "Afternoon service"}</p>
          <h3>{step === "schedule" ? "Presider" : "Presider · Worship"}</h3>
          <span><Clock3 aria-hidden="true" />2:30 PM</span>
          {step === "duty" && (
            <div className={styles.dutyDetails}>
              <span>Arrive by 2:15 PM</span>
              <span>Song plan due Friday at 6:00 PM</span>
              <span>Department instructions available</span>
            </div>
          )}
          {step === "acknowledge" && (
            <div className={styles.acknowledgeChoice}>
              <p>I received this assignment and can serve.</p>
              <button
                type="button"
                className={styles.primaryButton}
                onClick={() => onScreen("success")}
              >
                <Check aria-hidden="true" />
                Acknowledge duty
              </button>
            </div>
          )}
          {step === "request" && (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                onScreen("success");
              }}
            >
              <label htmlFor={`request-${variant}`}>What changed?</label>
              <textarea
                id={`request-${variant}`}
                defaultValue="I am unavailable Saturday afternoon."
              />
              <p>Your assignment remains active until a replacement is saved.</p>
              <button type="submit" className={styles.primaryButton}>
                <Send aria-hidden="true" />
                Send request
              </button>
            </form>
          )}
        </div>
      </section>

      <section
        className={styles.publishedAssignmentList}
        aria-label="Published assignments for Saturday, August 15, 2026"
      >
        <p>Everyone serving in this service</p>
        <article className={styles.ownPublishedDuty}>
          <span>
            <strong>Presider</strong>
            <small>Worship</small>
          </span>
          <span>
            Alexis Reed
            <small>Your duty</small>
          </span>
        </article>
        <article>
          <span>
            <strong>Opening prayer</strong>
            <small>Worship</small>
          </span>
          <span>Jordan Ellis</span>
        </article>
      </section>

      {step === "schedule" && (
        <button
          type="button"
          className={styles.memberAction}
          data-contract-action="member-duty"
          onClick={() => onScreen("assign")}
        >
          View duty details
          <ArrowRight aria-hidden="true" />
        </button>
      )}
      {step === "duty" && (
        <button
          type="button"
          className={styles.memberAction}
          onClick={() => onScreen("review")}
        >
          Continue to acknowledge
          <ArrowRight aria-hidden="true" />
        </button>
      )}
      {step === "acknowledge" && (
        <button
          type="button"
          className={styles.textButton}
          onClick={() => onScreen("published")}
        >
          I need to request a change
        </button>
      )}

      <section className={styles.otherServices}>
        <p>Published schedule</p>
        <button
          type="button"
          className={styles.memberServiceRow}
          aria-current="date"
          onClick={() => onScreen("schedule")}
        >
          <span>Sat 15 · 2:30 PM</span>
          <strong>2 duties · 1 yours</strong>
        </button>
        <button
          type="button"
          className={styles.memberServiceRow}
          onClick={() => onScreen("schedule")}
        >
          <span>Tue 11 · 7:30 PM</span>
          <strong>0 duties</strong>
        </button>
      </section>
    </div>
  );
}

type DirectionScreenProps = {
  role: PrototypeRole;
  screen: WorshipPrototypeScreen;
  onScreen: (screen: WorshipPrototypeScreen) => void;
  onConfirmRoster: () => void;
};

export function WorshipDirectionPrototype({
  direction,
  initialScreen = "schedule",
  initialRole = "coordinator",
}: {
  direction: WorshipDirection;
  initialScreen?: WorshipPrototypeScreen;
  initialRole?: PrototypeRole;
}) {
  const [role, setRole] = useState<PrototypeRole>(initialRole);
  const [screen, setScreen] = useState<WorshipPrototypeScreen>(initialScreen);
  const [menuOpen, setMenuOpen] = useState(false);
  const [showRosterGate, setShowRosterGate] = useState(false);

  const selectScreen = (next: WorshipPrototypeScreen) => {
    setScreen(next);
    setMenuOpen(false);
  };

  const changeRole = (next: PrototypeRole) => {
    setRole(next);
    setScreen("schedule");
    setMenuOpen(false);
  };

  const confirmRoster = () => {
    setShowRosterGate(true);
  };

  const completeRosterGate = () => {
    setShowRosterGate(false);
    setScreen("assign");
  };

  const isState = stateScreens.some((state) => state.id === screen);

  return (
    <div
      className={`${styles.fixedCanvas} ${styles.prototype} ${styles[`theme_${direction.replaceAll("-", "_")}`]}`}
    >
      <a className={styles.skipLink} href="#prototype-content">
        Skip to prototype
      </a>
      <PrototypeHeader
        direction={direction}
        role={role}
        onRoleChange={changeRole}
        menuOpen={menuOpen}
        onMenu={() => setMenuOpen((value) => !value)}
      />
      <div className={styles.prototypeShell}>
        <PrototypeNavigation
          role={role}
          screen={screen}
          menuOpen={menuOpen}
          onChange={selectScreen}
        />
        <main
          id="prototype-content"
          className={styles.prototypeMain}
          data-design-ready
          data-prototype-direction={direction}
          data-prototype-role={role}
          data-prototype-screen={screen}
        >
          {isState ? (
            <StateView
              screen={screen as Extract<WorshipPrototypeScreen, "empty" | "loading" | "error" | "success">}
              role={role}
              onContinue={() => selectScreen("schedule")}
            />
          ) : direction === "command-board" ? (
            <CommandBoard
              role={role}
              screen={screen}
              onScreen={selectScreen}
              onConfirmRoster={confirmRoster}
            />
          ) : direction === "service-timeline" ? (
            <ServiceTimeline
              role={role}
              screen={screen}
              onScreen={selectScreen}
              onConfirmRoster={confirmRoster}
            />
          ) : (
            <DepartmentDesk
              role={role}
              screen={screen}
              onScreen={selectScreen}
              onConfirmRoster={confirmRoster}
            />
          )}
        </main>
      </div>
      {showRosterGate && <RosterGate onConfirm={completeRosterGate} />}
    </div>
  );
}
