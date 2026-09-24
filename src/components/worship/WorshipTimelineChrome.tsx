"use client";

import {
  ArrowLeft,
  ArrowRight,
  CalendarDays,
  CheckCircle2,
  CircleAlert,
  LoaderCircle,
  Menu,
  RefreshCw,
  ShieldCheck,
  X,
} from "lucide-react";
import Link from "next/link";
import styles from "@/components/worship/design/worship-directions.module.css";
import {
  type WorshipTimelineRole,
  type WorshipPanel,
  type WorshipTimelineScreen,
  coordinatorSteps,
  stateScreens,
  initials,
} from "@/components/worship/worship-timeline-shared";

const memberSteps: Array<{
  id: Extract<WorshipTimelineScreen, "schedule" | "assign" | "review" | "published">;
  label: string;
}> = [
  { id: "schedule", label: "Schedule" },
  { id: "assign", label: "Duty" },
  { id: "review", label: "Acknowledge" },
  { id: "published", label: "Request" },
];

export function TimelineMonthNavigation({
  months,
  selectedMonthKey,
  onSelectMonth,
}: {
  months: Array<{ key: string; label: string }>;
  selectedMonthKey: string;
  onSelectMonth: (monthKey: string) => void;
}) {
  const selectedMonthIndex = months.findIndex(
    (month) => month.key === selectedMonthKey,
  );
  const previousMonth = months[selectedMonthIndex - 1];
  const selectedMonth = months[selectedMonthIndex] ?? months[0];
  const nextMonth = months[selectedMonthIndex + 1];

  if (!selectedMonth) return null;

  return (
    <nav className={styles.monthNavigation} aria-label="Schedule months">
      <button
        type="button"
        disabled={!previousMonth}
        onClick={() => previousMonth && onSelectMonth(previousMonth.key)}
      >
        <ArrowLeft aria-hidden="true" />
        <span>Previous</span>
      </button>
      <p aria-live="polite">
        <span>Schedule month</span>
        <strong>{selectedMonth.label}</strong>
      </p>
      <button
        type="button"
        disabled={!nextMonth}
        onClick={() => nextMonth && onSelectMonth(nextMonth.key)}
      >
        <span>Next</span>
        <ArrowRight aria-hidden="true" />
      </button>
    </nav>
  );
}

export function TimelineHeader({
  role,
  canCoordinate,
  displayName,
  preview,
  testMode,
  publicDemo,
  lockCoordinatorMode,
  menuOpen,
  inert,
  onRoleChange,
  onMenu,
}: {
  role: WorshipTimelineRole;
  canCoordinate: boolean;
  displayName: string;
  preview: boolean;
  testMode: boolean;
  publicDemo: boolean;
  lockCoordinatorMode: boolean;
  menuOpen: boolean;
  inert?: boolean;
  onRoleChange: (role: WorshipTimelineRole) => void;
  onMenu: () => void;
}) {
  return (
    <header className={styles.prototypeHeader} inert={inert}>
      <div className={styles.brandBlock}>
        <Link
          href={publicDemo ? "/" : testMode ? "/worship-test" : preview ? "/worship-directions" : "/"}
          className={styles.backLink}
          aria-label={publicDemo ? "Back to LV Zion home" : testMode ? "Back to member Worship Duty" : preview ? "Back to all Worship Duty design directions" : "Back to LV Zion"}
        >
          <ArrowLeft aria-hidden="true" />
          <span>{publicDemo ? "Home" : testMode ? "Worship Duty" : preview ? "Directions" : "LV Zion"}</span>
        </Link>
        <div>
          <p>LV Zion · Worship Duty</p>
          <h1>{publicDemo || (preview && !testMode) ? "Service Timeline" : "Worship Duty"}</h1>
        </div>
      </div>
      <p className={styles.directionDescription}>
        Plan each gathering as a clear sequence in time.
      </p>
      {canCoordinate && !lockCoordinatorMode ? (
        <div className={styles.roleSwitch} aria-label="Worship Duty view">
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
      ) : publicDemo ? (
        <span className={styles.roleSwitchProfile} aria-label="Live public schedule">
          <span aria-hidden="true">LV</span>
          <strong>Live schedule</strong>
        </span>
      ) : (
        <Link href="/me" className={styles.roleSwitchProfile}>
          <span aria-hidden="true">{initials(displayName)}</span>
          <strong>{displayName}</strong>
        </Link>
      )}
      <button
        type="button"
        className={styles.mobileMenuButton}
        aria-expanded={menuOpen}
        aria-controls="worship-navigation"
        onClick={onMenu}
      >
        {menuOpen ? <X aria-hidden="true" /> : <Menu aria-hidden="true" />}
        <span>{publicDemo ? "Schedule" : preview && !testMode ? "Preview screens" : "Menu"}</span>
      </button>
    </header>
  );
}

export function TimelineNavigation({
  role,
  canManageOrganization,
  screen,
  preview,
  testMode,
  publicDemo,
  menuOpen,
  activePanel,
  memberCanUseSongPlans,
  songPlannerAvailable,
  departments,
  selectedDepartmentId,
  onChange,
  onAssign,
  onPanel,
  onDepartmentChange,
}: {
  role: WorshipTimelineRole;
  canManageOrganization: boolean;
  screen: WorshipTimelineScreen;
  preview: boolean;
  testMode: boolean;
  publicDemo: boolean;
  menuOpen: boolean;
  activePanel: WorshipPanel | null;
  memberCanUseSongPlans: boolean;
  songPlannerAvailable: boolean;
  departments: Array<{ id: string; name: string }>;
  selectedDepartmentId: string;
  onChange: (screen: WorshipTimelineScreen) => void;
  onAssign: () => void;
  onPanel: (panel: WorshipPanel) => void;
  onDepartmentChange: (departmentId: string) => void;
}) {
  const steps = role === "coordinator" ? coordinatorSteps : memberSteps;
  return (
    <nav
      id="worship-navigation"
      className={`${styles.prototypeNav} ${menuOpen ? styles.navOpen : ""}`}
      aria-label="Worship Duty screens"
    >
      <div className={styles.journeyNav}>
        <p>Journey</p>
        <ol>
          {steps.map((step, index) => (
            <li key={step.id}>
              <button
                type="button"
                aria-current={screen === step.id ? "step" : undefined}
                onClick={() =>
                  role === "coordinator" && step.id === "assign"
                    ? onAssign()
                    : onChange(step.id)
                }
              >
                <span>{String(index + 1).padStart(2, "0")}</span>
                {step.label}
              </button>
            </li>
          ))}
        </ol>
      </div>
      {preview && !publicDemo && !testMode ? (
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
      ) : !publicDemo && role === "coordinator" ? (
        <div className={styles.workspaceLinks}>
          <p>Workspace</p>
          {departments.length ? (
            <label className={styles.departmentSwitch}>
              Department
              <select
                value={selectedDepartmentId}
                onChange={(event) => onDepartmentChange(event.target.value)}
              >
                {departments.map((department) => (
                  <option key={department.id} value={department.id}>
                    {department.name}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <p>People</p>
          <button
            type="button"
            aria-current={activePanel === "roster" ? "page" : undefined}
            onClick={() => onPanel("roster")}
          >
            Roster
          </button>
          <p>Requests</p>
          <button
            type="button"
            aria-current={activePanel === "access" ? "page" : undefined}
            onClick={() => onPanel("access")}
          >
            Invites & requests
          </button>
          {songPlannerAvailable ? (
            <>
              <p>Songs</p>
              <button
                type="button"
                aria-current={activePanel === "songs" ? "page" : undefined}
                onClick={() => onPanel("songs")}
              >
                Songs
              </button>
            </>
          ) : null}
          <p>Department settings</p>
          <button
            type="button"
            aria-current={activePanel === "settings" ? "page" : undefined}
            onClick={() => onPanel("settings")}
          >
            Settings
          </button>
          {canManageOrganization ? (
            <>
            <p>System tools</p>
            <button
              type="button"
              aria-current={activePanel === "admin" ? "page" : undefined}
              onClick={() => onPanel("admin")}
            >
              Administration
            </button>
            </>
          ) : null}
        </div>
      ) : !publicDemo ? (
        <div className={styles.workspaceLinks}>
          <p>Member tools</p>
          <button
            type="button"
            aria-current={activePanel === "availability" ? "page" : undefined}
            onClick={() => onPanel("availability")}
          >
            Availability
          </button>
          {memberCanUseSongPlans ? (
            <button
              type="button"
              aria-current={activePanel === "songs" ? "page" : undefined}
              onClick={() => onPanel("songs")}
            >
              Songs
            </button>
          ) : null}
        </div>
      ) : null}
      <p className={styles.fictionNote}>
        <ShieldCheck aria-hidden="true" />
        {publicDemo
          ? "Live Firebase schedule · read-only"
          : preview
            ? "Fictional names and schedules"
            : "Private authenticated schedule"}
      </p>
    </nav>
  );
}

export function TimelineState({
  screen,
  role,
  preview,
  error,
  serverRevision,
  serverTimestamp,
  onContinue,
}: {
  screen: Extract<WorshipTimelineScreen, "empty" | "loading" | "error" | "success">;
  role: WorshipTimelineRole;
  preview: boolean;
  error?: string;
  serverRevision?: string | null;
  serverTimestamp?: string | null;
  onContinue: () => void;
}) {
  const states = {
    empty: {
      icon: CalendarDays,
      eyebrow: role === "member" ? "Schedule" : "Service timeline",
      title: role === "member" ? "Not published yet" : "No services in this view",
      body:
        role === "member"
          ? "Your coordinator is still preparing the next schedule. We’ll alert you when it is published."
          : "Add or import a service before preparing assignments. Nothing has been removed.",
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
      title: preview ? "The Sheet changed while you were reviewing" : "Worship Duty needs a refresh",
      body:
        error ||
        "Refresh the draft to see the newest version. Your assignment choices are still saved.",
      action: "Refresh draft",
    },
    success: {
      icon: CheckCircle2,
      eyebrow: role === "member" ? "Acknowledged" : "Verified in the Sheet",
      title: role === "member" ? "Your response is saved" : "Worship schedule published",
      body:
        role === "member"
          ? serverTimestamp
            ? `Your coordinator can see that you received this duty. Recorded at ${serverTimestamp}.`
            : "Your coordinator can see that you received this duty."
          : preview
            ? "Four assignments are live. Affected members were alerted without duty details on the lock screen."
            : serverRevision
              ? `The verified assignments are live (revision ${serverRevision}). Lock-screen alerts contain no duty details.`
              : serverTimestamp
                ? `The verified assignments are live. Recorded at ${serverTimestamp}. Lock-screen alerts contain no duty details.`
                : "The verified assignments are live. Lock-screen alerts contain no duty details.",
      action: role === "member" ? "Back to schedule" : "View published schedule",
    },
  } as const;
  const state = states[screen];
  const Icon = state.icon;
  return (
    <section
      className={styles.stateView}
      data-worship-state={screen}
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
      {state.action ? (
        <button type="button" className={styles.primaryButton} onClick={onContinue}>
          {state.action}
          <RefreshCw aria-hidden="true" />
        </button>
      ) : null}
    </section>
  );
}
