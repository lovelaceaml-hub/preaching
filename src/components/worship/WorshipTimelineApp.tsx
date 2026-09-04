"use client";

import {
  ArrowLeft,
  ArrowRight,
  CalendarDays,
  CheckCircle2,
  CircleAlert,
  Clock3,
  LoaderCircle,
  Menu,
  Music3,
  RefreshCw,
  Send,
  ShieldCheck,
  UserCheck,
  UsersRound,
  X,
} from "lucide-react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";

import {
  getWorshipRecoveryBanner,
  INITIAL_WORSHIP_SAVE_STATE,
  worshipSaveReducer,
  type WorshipSaveState,
} from "@/components/worship/worship-save-state";

import { MemberDutyActions } from "@/components/worship/MemberDutyActions";
import { WorshipTestManagePanel } from "@/components/worship/WorshipTestManagePanel";
import { WorshipAvailabilityPanel } from "@/components/worship/WorshipAvailabilityPanel";
import { WorshipNewSongPanel } from "@/components/worship/WorshipNewSongPanel";
import { WorshipNotificationControl } from "@/components/worship/WorshipNotificationControl";
import { WorshipCoordinatorReadiness } from "@/components/worship/WorshipCoordinatorReadiness";
import {
  type WorshipToolPanel,
  WorshipCoordinatorTools,
} from "@/components/worship/WorshipCoordinatorTools";
import { partnerFetch } from "@/lib/partner/client-http";
import {
  buildWorshipStorageKey,
  clearWorshipPreviewStorage,
  readWorshipStorage,
  WORSHIP_STORAGE_TTL_MS,
  writeWorshipStorage,
} from "@/lib/worship/preview-storage";

// Section 8B: Administrator authoring is a large, coordinator-only surface.
// Loading it only when the Admin panel is opened keeps it out of the member
// bundle, and the gate below (`role === "coordinator" && activePanel ===
// "admin"`) already keeps it from ever being requested by a member session.
const WorshipAdminPanel = dynamic(
  () => import("@/components/worship/WorshipAdminPanel").then((mod) => mod.WorshipAdminPanel),
  { ssr: false, loading: () => null },
);
import {
  groupServicesByMonth,
  initialScheduleMonthKey,
  scheduleMonthKey,
} from "@/lib/worship/schedule-months";
import type {
  WorshipAppSnapshot,
  WorshipPublishedService,
} from "@/lib/worship/types";
import styles from "@/components/worship/design/worship-directions.module.css";

export type WorshipTimelineRole = "coordinator" | "member";
export type WorshipPanel =
  | WorshipToolPanel
  | "admin"
  | "availability"
  | "songs";
export type WorshipTimelineScreen =
  | "schedule"
  | "assign"
  | "review"
  | "published"
  | "empty"
  | "loading"
  | "error"
  | "success";

type WorkspaceRole = {
  id: string;
  name: string;
  isPresider: boolean;
  sheetColumnKey: string;
  positionsPerService: number;
  sortOrder: number;
};

type WorkspaceRosterEntry = {
  id: string;
  userId: string | null;
  displayName: string;
  active: boolean;
  fixedOrder: number | null;
};

type WorkspaceService = {
  id: string;
  serviceDate: string;
  slot: string;
  name: string;
  localStartTime: string;
  state: string;
  sheetRowKey: string | null;
  sheetRevision: string | null;
  version: number;
};

type WorkspaceAssignment = {
  id: string;
  serviceId: string;
  dutyRoleId: string;
  rosterEntryId: string;
  position: number;
  state: string;
  source: string;
  acknowledgedAt: string | null;
};

export type WorshipDepartmentWorkspace = {
  department: {
    id: string;
    name: string;
    defaultAssignmentMode: string;
    autoAssignStrategy: string;
    rosterRevision: number;
  };
  rosterConfirmation: {
    currentRevision: number;
    confirmedRevision: number | null;
    confirmedAt: string | null;
    isCurrent: boolean;
  };
  roles: WorkspaceRole[];
  roster: WorkspaceRosterEntry[];
  services: WorkspaceService[];
  assignments: WorkspaceAssignment[];
  publishBatches: Array<{
    id: string;
    state: string;
    expectedRevision: string;
    observedRevision: string | null;
    requestedAt: string;
    verifiedAt: string | null;
    errorCode: string | null;
  }>;
};

type PublishPreview = {
  departmentId: string;
  expectedRevision: string;
  previewToken: string;
  assignmentCount: number;
  serviceCount: number;
  affectedServices: Array<{ id: string; serviceDate: string; name: string; localStartTime: string }>;
  gapCount: number;
  unlinkedCount: number;
  unlinkedAssignees: Array<{ rosterEntryId: string; displayName: string }>;
  warningsRequireAcknowledgement: boolean;
  changes: Array<{
    rowKey: string;
    columnKey: string;
    value: string;
  }>;
};

const coordinatorSteps: Array<{
  id: Extract<WorshipTimelineScreen, "schedule" | "assign" | "review" | "published">;
  label: string;
}> = [
  { id: "schedule", label: "Services" },
  { id: "assign", label: "Assign" },
  { id: "review", label: "Review" },
  { id: "published", label: "Publish" },
];

const memberSteps: Array<{
  id: Extract<WorshipTimelineScreen, "schedule" | "assign" | "review" | "published">;
  label: string;
}> = [
  { id: "schedule", label: "Schedule" },
  { id: "assign", label: "Duty" },
  { id: "review", label: "Acknowledge" },
  { id: "published", label: "Request" },
];

const stateScreens: Array<{
  id: Extract<WorshipTimelineScreen, "empty" | "loading" | "error" | "success">;
  label: string;
}> = [
  { id: "empty", label: "Empty" },
  { id: "loading", label: "Loading" },
  { id: "error", label: "Error" },
  { id: "success", label: "Success" },
];

function displayTime(value: string): string {
  const [hours = "0", minutes = "00"] = value.split(":");
  const hour = Number(hours);
  return `${hour % 12 || 12}:${minutes} ${hour >= 12 ? "PM" : "AM"}`;
}

function serviceMonth(value: string): string {
  return new Intl.DateTimeFormat("en-US", {
    month: "long",
    year: "numeric",
    timeZone: "America/Los_Angeles",
  }).format(new Date(`${value}T12:00:00-07:00`));
}

/** The full weekday. `serviceDateParts().day` is the abbreviation, which reads
 *  as "Sat is published." in a headline — fine in a date column, wrong in prose. */
function weekdayName(value: string): string {
  return new Intl.DateTimeFormat("en-US", {
    weekday: "long",
    timeZone: "America/Los_Angeles",
  }).format(new Date(`${value}T12:00:00-07:00`));
}

function serviceDateParts(value: string): {
  day: string;
  date: string;
  month: string;
  long: string;
} {
  const date = new Date(`${value}T12:00:00-07:00`);
  return {
    day: new Intl.DateTimeFormat("en-US", {
      weekday: "short",
      timeZone: "America/Los_Angeles",
    }).format(date),
    date: new Intl.DateTimeFormat("en-US", {
      day: "numeric",
      timeZone: "America/Los_Angeles",
    }).format(date),
    month: new Intl.DateTimeFormat("en-US", {
      month: "short",
      timeZone: "America/Los_Angeles",
    }).format(date),
    long: new Intl.DateTimeFormat("en-US", {
      weekday: "long",
      month: "long",
      day: "numeric",
      timeZone: "America/Los_Angeles",
    }).format(date),
  };
}

function initials(value: string): string {
  return value
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join("");
}

function TimelineMonthNavigation({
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

function TimelineHeader({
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

function TimelineNavigation({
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

function TimelineState({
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

function RosterConfirmationDialog({
  workspace,
  busy,
  error,
  onConfirm,
  onReview,
  onDismiss,
}: {
  workspace: WorshipDepartmentWorkspace;
  busy: boolean;
  error: string;
  onConfirm: () => void;
  onReview: () => void;
  onDismiss: () => void;
}) {
  const confirmRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLElement>(null);
  const dismissRef = useRef(onDismiss);
  useEffect(() => {
    dismissRef.current = onDismiss;
  }, [onDismiss]);
  useEffect(() => {
    const pageRoot =
      document.querySelector<HTMLElement>("[data-worship-timeline-root]") ??
      document.querySelector<HTMLElement>("[data-worship-admin-root]");
    const previousFocus =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    pageRoot?.setAttribute("inert", "");
    confirmRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        dismissRef.current();
        return;
      }
      if (event.key !== "Tab" || !dialogRef.current) return;
      const controls = Array.from(
        dialogRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      );
      if (!controls.length) return;
      const first = controls[0];
      const last = controls[controls.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      pageRoot?.removeAttribute("inert");
      previousFocus?.focus();
    };
  }, []);

  if (typeof document === "undefined") return null;

  const themeRoot = document.getElementsByClassName(styles.fixedCanvas)[0];
  const themeClassName = themeRoot instanceof HTMLElement ? themeRoot.className : "";

  return createPortal(
    <div
      className={themeClassName}
      style={{ display: "contents" }}
      data-worship-dialog-theme-wrapper=""
    >
      <div className={styles.dialogBackdrop}>
        <section
          ref={dialogRef}
          className={styles.rosterDialog}
          role="dialog"
          aria-modal="true"
          aria-labelledby="worship-roster-dialog-title"
        >
          <div className={styles.dialogIcon}>
            <UsersRound aria-hidden="true" />
          </div>
          <p>Required before assigning</p>
          <h2 id="worship-roster-dialog-title">
            Confirm the {workspace.department.name} roster
          </h2>
          <p>
            {workspace.roster.filter((entry) => entry.active).length} active members
            · revision {workspace.rosterConfirmation.currentRevision}. Confirm that
            members, unavailability, and accommodations are current.
          </p>
          <div className={styles.dialogRoster}>
            {workspace.roster.slice(0, 3).map((entry) => (
              <span key={entry.id}>{entry.displayName}</span>
            ))}
            <span>
              {workspace.roster.length > 3
                ? `+ ${workspace.roster.length - 3} more`
                : "Roster reviewed"}
            </span>
          </div>
          {error ? <p role="alert" className={styles.inlineError}>{error}</p> : null}
          <div className={styles.dialogActions}>
            <button
              type="button"
              className={styles.secondaryButton}
              disabled={busy}
              onClick={onReview}
            >
              Review roster details
            </button>
            <button
              ref={confirmRef}
              type="button"
              className={styles.primaryButton}
              disabled={busy}
              onClick={onConfirm}
            >
              {busy ? (
                <LoaderCircle className={styles.spinner} aria-hidden="true" />
              ) : (
                <UserCheck aria-hidden="true" />
              )}
              Roster is current
            </button>
          </div>
        </section>
      </div>
    </div>,
    document.body,
  );
}

function CoordinatorTimeline({
  workspace,
  screen,
  preview,
  busy,
  error,
  actorId,
  publishPreview,
  onSelectScreen,
  onRequireRoster,
  onSaveAssignments,
  onRequestException,
  onAutoAssign,
  onLoadReview,
  onPublish,
  onInviteUnlinked,
}: {
  workspace: WorshipDepartmentWorkspace;
  screen: WorshipTimelineScreen;
  preview: boolean;
  busy: boolean;
  error: string;
  /** The signed-in actor's id. Scopes the browser-local assignment draft key. */
  actorId: string;
  publishPreview: PublishPreview | null;
  onSelectScreen: (screen: WorshipTimelineScreen) => void;
  onRequireRoster: () => void;
  onSaveAssignments: (input: Array<{
    serviceId: string;
    dutyRoleId: string;
    rosterEntryId: string;
    position: number;
    doubleDutyOverrideReason?: string;
  }>) => Promise<boolean>;
  onRequestException: (input: {
    serviceId: string;
    dutyRoleId: string;
    rosterEntryId: string;
    position: number;
  }) => void;
  onAutoAssign: (
    mode: "auto_balanced" | "auto_fixed" | "auto_cast_lots",
    serviceIds: string[],
    seed?: string,
  ) => Promise<boolean>;
  onLoadReview: () => void;
  onPublish: (warningAcknowledged: boolean) => void;
  onInviteUnlinked: (rosterEntryId: string) => void;
}) {
  const months = useMemo(
    () => groupServicesByMonth(workspace.services),
    [workspace.services],
  );
  const defaultMonthKey = initialScheduleMonthKey(
    months.map((month) => month.key),
  );
  const [selectedMonthKey, setSelectedMonthKey] = useState(defaultMonthKey);
  const selectedMonth =
    months.find((month) => month.key === selectedMonthKey) ?? months[0];
  const monthServices = selectedMonth?.services ?? [];
  const [selectedServiceId, setSelectedServiceId] = useState(
    monthServices[2]?.id ??
      monthServices[0]?.id ??
      workspace.services[0]?.id ??
      "",
  );
  const selectedService =
    workspace.services.find((service) => service.id === selectedServiceId) ??
    monthServices[0] ??
    workspace.services[0];
  const [selectedRosterId, setSelectedRosterId] = useState(
    (preview
      ? workspace.roster.find((entry) => entry.displayName === "Casey Brooks")
      : workspace.roster.find((entry) => entry.active)
    )?.id ?? "",
  );
  const recoveryKey = buildWorshipStorageKey({
    actorId,
    departmentId: workspace.department.id,
    kind: "assignment-draft",
  });
  // A lazy useState initializer, not useMemo: every consumer below only reads
  // this as an initial value (never reactively), and useMemo's calculation is
  // expected to stay pure, which `readWorshipStorage`'s `Date.now()` is not.
  const [recoveredDraft] = useState(() => {
    if (typeof window === "undefined" || preview) return null;
    return readWorshipStorage<{
      manualSelections?: Record<string, string>;
      assignmentMode?: "manual" | "auto";
      selectedAutoServiceIds?: string[];
      castLotsSeed?: string;
    }>(recoveryKey, Date.now(), WORSHIP_STORAGE_TTL_MS);
  });
  const defaultAssignmentMode = preview
    ? "manual"
    : workspace.department.defaultAssignmentMode === "auto" ? "auto" : "manual";
  const [assignmentMode, setAssignmentMode] = useState<"manual" | "auto">(
    recoveredDraft?.assignmentMode ?? defaultAssignmentMode,
  );
  const [castLotsSeed, setCastLotsSeed] = useState(recoveredDraft?.castLotsSeed ?? "");
  const [doubleDutyOverrideReason, setDoubleDutyOverrideReason] = useState("");
  const [publishWarningAcknowledged, setPublishWarningAcknowledged] = useState(false);
  const [manualSelections, setManualSelections] = useState<Record<string, string>>(() => {
    if (recoveredDraft?.manualSelections) return recoveredDraft.manualSelections;
    // Backward-compatible recovery for the Section 4 preview/manual-only shape.
    if (recoveredDraft && !recoveredDraft.assignmentMode) {
      return recoveredDraft as Record<string, string>;
    }
    return {};
  });
  const [saveState, setSaveState] = useState<WorshipSaveState>(() => ({
    ...INITIAL_WORSHIP_SAVE_STATE,
    hasLocalDraft:
      typeof window !== "undefined" &&
      !preview &&
      Boolean(readWorshipStorage(recoveryKey, Date.now(), WORSHIP_STORAGE_TTL_MS)),
    isOffline: typeof navigator !== "undefined" && !navigator.onLine,
  }));
  const [dismissedRecovery, setDismissedRecovery] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onOnline = () => {
      setSaveState((current) =>
        worshipSaveReducer(current, { type: "SET_OFFLINE", isOffline: false }),
      );
    };
    const onOffline = () => {
      setSaveState((current) =>
        worshipSaveReducer(current, { type: "SET_OFFLINE", isOffline: true }),
      );
    };
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);
  const assignments = useMemo(() => {
    if (!selectedService) return [];
    return workspace.assignments.filter(
      (assignment) =>
        assignment.serviceId === selectedService.id &&
        !["cancelled", "replaced"].includes(assignment.state),
    );
  }, [selectedService, workspace.assignments]);
  const slots = useMemo(
    () =>
      workspace.roles.flatMap((role) =>
        Array.from({ length: role.positionsPerService }, (_, index) => {
          const position = index + 1;
          return {
            role,
            position,
            assignment: assignments.find(
              (assignment) =>
                assignment.dutyRoleId === role.id &&
                assignment.position === position,
            ),
          };
        }),
      ),
    [assignments, workspace.roles],
  );
  const firstOpen = slots.find((slot) => !slot.assignment) ?? slots[0];
  const [selectedSlotKey, setSelectedSlotKey] = useState("");
  const selectedSlot =
    slots.find(
      (slot) => `${slot.role.id}:${slot.position}` === selectedSlotKey,
    ) ?? firstOpen;
  const previewRoster = preview
    ? ["Casey Brooks", "Jordan Ellis", "Alexis Reed"]
        .map((name) => workspace.roster.find((entry) => entry.displayName === name))
        .filter((entry): entry is WorkspaceRosterEntry => Boolean(entry))
    : workspace.roster.filter((entry) => entry.active);
  const autoMode =
    workspace.department.autoAssignStrategy === "fixed"
      ? "auto_fixed"
      : workspace.department.autoAssignStrategy === "cast_lots"
        ? "auto_cast_lots"
        : "auto_balanced";
  const selectedRosterHasDuty = assignments.some(
    (assignment) =>
      assignment.rosterEntryId === selectedRosterId &&
      assignment.id !== selectedSlot?.assignment?.id,
  );
  const selectedDate = selectedService
    ? Date.parse(`${selectedService.serviceDate}T12:00:00Z`)
    : 0;
  const autoEligibleServices = workspace.services.filter((service) => {
    const value = Date.parse(`${service.serviceDate}T12:00:00Z`);
    if (value < selectedDate || value > selectedDate + 31 * 24 * 60 * 60_000) return false;
    return workspace.roles.some((role) =>
      Array.from({ length: role.positionsPerService }, (_, index) => index + 1).some(
        (position) => !workspace.assignments.some((assignment) =>
          assignment.serviceId === service.id &&
          assignment.dutyRoleId === role.id &&
          assignment.position === position &&
          !["cancelled", "replaced"].includes(assignment.state),
        ),
      ),
    );
  });
  const [selectedAutoServiceIds, setSelectedAutoServiceIds] = useState<string[]>(() =>
    recoveredDraft?.selectedAutoServiceIds?.filter((serviceId) =>
      autoEligibleServices.some((service) => service.id === serviceId),
    ) ?? autoEligibleServices.map((service) => service.id),
  );
  const defaultAutoServiceIds = autoEligibleServices.map((service) => service.id);
  const hasLocalDraft =
    !preview &&
    (Object.keys(manualSelections).length > 0 ||
      assignmentMode !== defaultAssignmentMode ||
      castLotsSeed.length > 0 ||
      JSON.stringify(selectedAutoServiceIds) !== JSON.stringify(defaultAutoServiceIds));

  const effectiveSaveState: WorshipSaveState = {
    ...saveState,
    hasLocalDraft: hasLocalDraft || saveState.hasLocalDraft,
  };

  useEffect(() => {
    if (preview) return;
    const hasRecoverableChanges =
      Object.keys(manualSelections).length > 0 ||
      assignmentMode !== defaultAssignmentMode ||
      castLotsSeed.length > 0 ||
      JSON.stringify(selectedAutoServiceIds) !== JSON.stringify(defaultAutoServiceIds);
    if (hasRecoverableChanges) {
      writeWorshipStorage(
        recoveryKey,
        { manualSelections, assignmentMode, selectedAutoServiceIds, castLotsSeed },
        Date.now(),
      );
    } else {
      window.localStorage.removeItem(recoveryKey);
    }
  }, [
    assignmentMode,
    castLotsSeed,
    defaultAssignmentMode,
    defaultAutoServiceIds,
    manualSelections,
    preview,
    recoveryKey,
    selectedAutoServiceIds,
  ]);

  const manualBatch = Object.entries(manualSelections).flatMap(([key, rosterEntryId]) => {
    const [serviceId, dutyRoleId, positionText] = key.split(":");
    const position = Number(positionText);
    return serviceId && dutyRoleId && Number.isInteger(position)
      ? [{ serviceId, dutyRoleId, rosterEntryId, position }]
      : [];
  });

  const performSave = useCallback(() => {
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      setSaveState((current) =>
        worshipSaveReducer(current, {
          type: "SAVE_FAILURE",
          error: "The browser is offline.",
          isOffline: true,
        }),
      );
      return;
    }
    if (assignmentMode === "auto") {
      setSaveState((current) => worshipSaveReducer(current, { type: "START_SAVE" }));
      void onAutoAssign(
        autoMode,
        selectedAutoServiceIds,
        castLotsSeed.trim() || undefined,
      ).then((saved) => {
        if (!saved) {
          setSaveState((current) =>
            worshipSaveReducer(current, {
              type: "SAVE_FAILURE",
              error: "The automatic assignment draft could not be created.",
              isOffline: typeof navigator !== "undefined" && !navigator.onLine,
            }),
          );
          return;
        }
        window.localStorage.removeItem(recoveryKey);
        setSaveState((current) =>
          worshipSaveReducer(current, {
            type: "SAVE_SUCCESS",
            serverTimestamp: new Date().toISOString(),
          }),
        );
      });
      return;
    }
    if (!selectedService || !selectedSlot) return;
    const fallback = {
      serviceId: selectedService.id,
      dutyRoleId: selectedSlot.role.id,
      rosterEntryId: selectedRosterId,
      position: selectedSlot.position,
      doubleDutyOverrideReason: doubleDutyOverrideReason.trim() || undefined,
    };
    setSaveState((current) => worshipSaveReducer(current, { type: "START_SAVE" }));
    void onSaveAssignments(manualBatch.length ? manualBatch : [fallback]).then((saved) => {
      if (!saved) {
        setSaveState((current) =>
          worshipSaveReducer(current, {
            type: "SAVE_FAILURE",
            error: "The assignment draft could not be saved.",
            isOffline: typeof navigator !== "undefined" && !navigator.onLine,
          }),
        );
        return;
      }
      window.localStorage.removeItem(recoveryKey);
      setManualSelections({});
      setSaveState((current) =>
        worshipSaveReducer(current, {
          type: "SAVE_SUCCESS",
          serverTimestamp: new Date().toISOString(),
        }),
      );
    });
  }, [
    assignmentMode,
    autoMode,
    castLotsSeed,
    doubleDutyOverrideReason,
    manualBatch,
    onAutoAssign,
    onSaveAssignments,
    recoveryKey,
    selectedAutoServiceIds,
    selectedRosterId,
    selectedService,
    selectedSlot,
  ]);

  const details =
    screen === "assign"
      ? "assignment"
      : screen === "review"
        ? "review"
        : screen === "published"
          ? "published"
        : "service";

  function selectMonth(monthKey: string) {
    const month = months.find((candidate) => candidate.key === monthKey);
    if (!month?.services[0]) return;
    setSelectedMonthKey(monthKey);
    setSelectedServiceId(month.services[0].id);
    onSelectScreen("schedule");
  }

  if (!selectedService) {
    return (
      <TimelineState
        screen="empty"
        role="coordinator"
        preview={preview}
        onContinue={() => onSelectScreen("schedule")}
      />
    );
  }

  const dateParts = serviceDateParts(selectedService.serviceDate);
  const assignedName = (assignment?: WorkspaceAssignment) => {
    const roster = workspace.roster.find(
      (entry) => entry.id === assignment?.rosterEntryId,
    );
    return roster?.displayName ?? "Not assigned";
  };

  return (
    <div className={styles.timelineWorkspace}>
      <header className={styles.timelineTitle}>
        <div>
          <p>
            {preview
              ? "Seasonal schedule · August 2026"
              : `${selectedService.state === "published" ? "Published" : "Draft"} schedule · ${serviceMonth(selectedService.serviceDate)}`}
          </p>
          <h2>
            {preview
              ? "Saturday afternoon unfolds in four duties."
              : dateParts.day === "Sat"
              ? `${dateParts.long} unfolds in ${slots.length || "several"} duties.`
              : `${dateParts.long} is ready to prepare.`}
          </h2>
        </div>
        <span>
          {preview
            ? "02:30"
            : displayTime(selectedService.localStartTime)
                .replace(" PM", "")
                .replace(" AM", "")}
        </span>
      </header>

      <TimelineMonthNavigation
        months={months}
        selectedMonthKey={selectedMonth?.key ?? ""}
        onSelectMonth={selectMonth}
      />

      <div className={styles.timelineLayout}>
        <ol className={styles.serviceRail} aria-label="Services in the selected month">
          {monthServices.map((service) => {
            const parts = serviceDateParts(service.serviceDate);
            return (
              <li key={service.id}>
                <button
                  type="button"
                  aria-current={service.id === selectedService.id ? "date" : undefined}
                  onClick={() => {
                    setSelectedMonthKey(scheduleMonthKey(service.serviceDate));
                    setSelectedServiceId(service.id);
                    onSelectScreen("schedule");
                  }}
                >
                  <span>{parts.day.toUpperCase()}</span>
                  <strong>{parts.date}</strong>
                  <small>{displayTime(service.localStartTime)}</small>
                </button>
              </li>
            );
          })}
        </ol>

        <section className={styles.timelineStory}>
          <p className={styles.timelineEyebrow}>
            {dateParts.long} · {workspace.department.name}
          </p>
          <h3>
            {details === "assignment"
              ? `Choose the ${selectedSlot?.role.name ?? "duty"}`
              : details === "review"
                ? "Read the service once more"
                : details === "published"
                  ? "This service is published"
                  : `Prepare the ${selectedService.name.toLowerCase()}`}
          </h3>
          <div
            className={styles.timeSpine}
            data-direction-signature="continuous-time-spine"
          >
            {slots.map((slot, index) => (
              <article
                key={`${slot.role.id}:${slot.position}`}
                className={!slot.assignment ? styles.timelineOpen : undefined}
              >
                <time>
                  {preview
                    ? ["2:30", "2:34", "3:15", "4:05"][index] ??
                      String(index + 1).padStart(2, "0")
                    : String(index + 1).padStart(2, "0")}
                </time>
                <div>
                  <p>
                    {slot.role.name}
                    {slot.role.positionsPerService > 1 ? ` · ${slot.position}` : ""}
                  </p>
                  <strong>
                    {preview &&
                    !slot.assignment &&
                    details !== "service"
                      ? "Casey Brooks"
                      : details === "assignment" &&
                          slot.role.id === selectedSlot?.role.id &&
                          slot.position === selectedSlot.position
                        ? workspace.roster.find((entry) => entry.id === selectedRosterId)
                            ?.displayName ?? "Choose a member"
                        : assignedName(slot.assignment)}
                  </strong>
                  <span>
                    {preview
                      ? slot.assignment || details !== "service"
                        ? "Available · no conflict"
                        : "This is the only open duty."
                      : slot.assignment
                        ? slot.assignment.state === "published"
                          ? "Published assignment"
                          : "Saved in draft"
                        : "This duty is open."}
                  </span>
                </div>
                {details === "service" ? (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedSlotKey(`${slot.role.id}:${slot.position}`);
                      if (slot.assignment) {
                        setSelectedRosterId(slot.assignment.rosterEntryId);
                      }
                      onRequireRoster();
                    }}
                  >
                    {slot.assignment ? "Edit" : "Assign"}
                  </button>
                ) : details === "assignment" && assignmentMode === "manual" ? (
                  <button
                    type="button"
                    aria-pressed={
                      slot.role.id === selectedSlot?.role.id && slot.position === selectedSlot.position
                    }
                    onClick={() => {
                      const key = `${selectedService.id}:${slot.role.id}:${slot.position}`;
                      setSelectedSlotKey(`${slot.role.id}:${slot.position}`);
                      setSelectedRosterId(
                        manualSelections[key] ?? slot.assignment?.rosterEntryId ?? "",
                      );
                    }}
                  >
                    Edit row
                  </button>
                ) : null}
              </article>
            ))}
          </div>
        </section>

        <aside className={styles.timelineAside}>
          {details === "assignment" && selectedSlot ? (
            <>
              <p>{selectedSlot.role.name}</p>
              <h3>Who can serve?</h3>
              {!preview ? (
                <div className={styles.assignmentModeSwitch} aria-label="Assignment method">
                  <button
                    type="button"
                    aria-pressed={assignmentMode === "manual"}
                    onClick={() => setAssignmentMode("manual")}
                  >
                    Manual
                  </button>
                  <button
                    type="button"
                    aria-pressed={assignmentMode === "auto"}
                    onClick={() => setAssignmentMode("auto")}
                  >
                    Auto Assign
                  </button>
                </div>
              ) : null}
              {(() => {
                const banner = getWorshipRecoveryBanner(effectiveSaveState);
                if (
                  !banner?.visible ||
                  (dismissedRecovery && banner.headline === "Unsaved assignment choices recovered")
                ) {
                  return null;
                }
                return (
                  <div
                    className={styles.autoAssignSummary}
                    role="status"
                    data-worship-recovery-banner=""
                  >
                    <strong>{banner.headline}</strong>
                    <p>{banner.explanation}</p>
                    <div className={styles.assignmentModeSwitch}>
                      {banner.canRetry ? (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            performSave();
                          }}
                        >
                          Retry save
                        </button>
                      ) : null}
                      {banner.headline === "Unsaved assignment choices recovered" ? (
                        <button
                          type="button"
                          onClick={() => setDismissedRecovery(true)}
                        >
                          Resume
                        </button>
                      ) : null}
                      <button
                        type="button"
                        onClick={() => {
                          window.localStorage.removeItem(recoveryKey);
                          setManualSelections({});
                          setAssignmentMode(defaultAssignmentMode);
                          setSelectedAutoServiceIds(defaultAutoServiceIds);
                          setCastLotsSeed("");
                          setDismissedRecovery(true);
                          setSaveState((current) =>
                            worshipSaveReducer(current, { type: "DISCARD_DRAFT" }),
                          );
                        }}
                      >
                        Discard
                      </button>
                    </div>
                  </div>
                );
              })()}
              {assignmentMode === "manual" ? (
                previewRoster.slice(0, 12).map((entry, index) => (
                    <label key={entry.id}>
                      <input
                        type="radio"
                        name="worship-roster-member"
                        checked={
                          (manualSelections[
                            `${selectedService.id}:${selectedSlot.role.id}:${selectedSlot.position}`
                          ] ?? selectedRosterId) === entry.id
                        }
                        onChange={() => {
                          setSelectedRosterId(entry.id);
                          setManualSelections((current) => ({
                            ...current,
                            [`${selectedService.id}:${selectedSlot.role.id}:${selectedSlot.position}`]: entry.id,
                          }));
                          setDoubleDutyOverrideReason("");
                        }}
                      />
                      <span>
                        <strong>{entry.displayName}</strong>
                        <small>
                          {preview
                            ? index === 0
                              ? "Best rotation balance"
                              : "Available"
                            : index === 0
                              ? "First in current roster order"
                              : "Available for review"}
                        </small>
                      </span>
                    </label>
                  ))
              ) : (
                <div className={styles.autoAssignSummary}>
                  <strong>
                    {workspace.department.autoAssignStrategy === "cast_lots"
                      ? "Auditable Cast Lots"
                      : workspace.department.autoAssignStrategy === "fixed"
                        ? "Fixed roster order"
                        : "Balanced rotation"}
                  </strong>
                  <p>Select each incomplete service to include. Existing assignments are preserved and only open duties are filled.</p>
                  {autoEligibleServices.map((service) => (
                    <label key={service.id}>
                      <input
                        type="checkbox"
                        checked={selectedAutoServiceIds.includes(service.id)}
                        onChange={(event) => setSelectedAutoServiceIds((current) =>
                          event.target.checked
                            ? [...new Set([...current, service.id])]
                            : current.filter((id) => id !== service.id),
                        )}
                      />
                      <span><strong>{service.serviceDate}</strong><small>{service.name}</small></span>
                    </label>
                  ))}
                  {autoMode === "auto_cast_lots" ? (
                    <label>
                      Cast Lots record
                      <input
                        value={castLotsSeed}
                        onChange={(event) => setCastLotsSeed(event.target.value)}
                        placeholder="Enter the recorded seed"
                      />
                    </label>
                  ) : null}
                </div>
              )}
              {assignmentMode === "manual" && selectedRosterHasDuty ? (
                <label className={styles.overrideReason}>
                  Same-service override reason
                  <textarea
                    maxLength={500}
                    value={doubleDutyOverrideReason}
                    onChange={(event) =>
                      setDoubleDutyOverrideReason(event.target.value)
                    }
                    placeholder="Leave blank when the two roles are an approved compatible pair."
                  />
                </label>
              ) : null}
              {error ? <p role="alert" className={styles.inlineError}>{error}</p> : null}
              <button
                type="button"
                className={styles.primaryButton}
                disabled={
                  busy ||
                  (assignmentMode === "manual" && !selectedRosterId) ||
                  (assignmentMode === "auto" &&
                    (selectedAutoServiceIds.length === 0 ||
                      (autoMode === "auto_cast_lots" && castLotsSeed.trim().length === 0)))
                }
                onClick={performSave}
              >
                {busy ? <LoaderCircle className={styles.spinner} aria-hidden="true" /> : null}
                {preview
                  ? "Continue to review"
                  : assignmentMode === "auto"
                    ? "Create automatic draft"
                    : `Save draft${manualBatch.length > 1 ? ` (${manualBatch.length} rows)` : ""}`}
                <ArrowRight aria-hidden="true" />
              </button>
              {!preview && assignmentMode === "manual" && error.toLowerCase().includes("unavailable") ? (
                <button
                  type="button"
                  className={styles.secondaryButton}
                  disabled={busy || !selectedRosterId}
                  onClick={() =>
                    onRequestException({
                      serviceId: selectedService.id,
                      dutyRoleId: selectedSlot.role.id,
                      rosterEntryId: selectedRosterId,
                      position: selectedSlot.position,
                    })
                  }
                >
                  Ask member to confirm this exception
                </button>
              ) : null}
            </>
          ) : details === "review" ? (
            <>
              <p>Quiet review</p>
              <h3>
                {preview
                  ? "Four duties are ready"
                  : publishPreview
                  ? `${publishPreview.assignmentCount} assignments are ready`
                  : "Check the Sheet revision"}
              </h3>
              <div className={styles.reviewLedger}>
                <span>
                  {preview
                    ? "No conflicts"
                    : slots.every((slot) => slot.assignment)
                    ? "All duties filled"
                    : `${slots.filter((slot) => !slot.assignment).length} open duties remain`}
                </span>
                <span>Roster confirmed</span>
                <span>
                  {preview
                    ? "Sheet revision current"
                    : publishPreview
                    ? `Sheet revision ${publishPreview.expectedRevision.slice(0, 12)}`
                    : "Preview required before publish"}
                </span>
              </div>
              {publishPreview ? (
                <div className={styles.autoAssignSummary}>
                  <strong>Affected services</strong>
                  {publishPreview.affectedServices.map((service) => (
                    <p key={service.id}>{service.serviceDate} · {service.name}</p>
                  ))}
                  {publishPreview.warningsRequireAcknowledgement ? (
                    <>
                    {publishPreview.unlinkedAssignees.map((assignee) => (
                      <div key={assignee.rosterEntryId} className={styles.reviewLedger}>
                        <span>{assignee.displayName} has no linked account</span>
                        <button type="button" onClick={() => onInviteUnlinked(assignee.rosterEntryId)}>
                          Create invitation
                        </button>
                      </div>
                    ))}
                    <label>
                      <input
                        type="checkbox"
                        checked={publishWarningAcknowledged}
                        onChange={(event) => setPublishWarningAcknowledged(event.target.checked)}
                      />
                      <span>
                        <strong>Publish with {publishPreview.gapCount} open duties and {publishPreview.unlinkedCount} unlinked names</strong>
                        <small>These warnings do not block publication. Invitations can be sent after review.</small>
                      </span>
                    </label>
                    </>
                  ) : null}
                </div>
              ) : null}
              {error ? <p role="alert" className={styles.inlineError}>{error}</p> : null}
              {preview ? (
                <button
                  type="button"
                  className={styles.primaryButton}
                  onClick={() => onSelectScreen("success")}
                >
                  Publish service
                  <Send aria-hidden="true" />
                </button>
              ) : publishPreview ? (
                <button
                  type="button"
                  className={styles.primaryButton}
                  disabled={busy || (publishPreview.warningsRequireAcknowledgement && !publishWarningAcknowledged)}
                  onClick={() => onPublish(publishWarningAcknowledged)}
                >
                  {busy ? <LoaderCircle className={styles.spinner} aria-hidden="true" /> : null}
                  Publish {workspace.department.name}
                  <Send aria-hidden="true" />
                </button>
              ) : (
                <button
                  type="button"
                  className={styles.primaryButton}
                  disabled={busy}
                  onClick={onLoadReview}
                >
                  {busy ? <LoaderCircle className={styles.spinner} aria-hidden="true" /> : null}
                  Verify with the Sheet
                  <RefreshCw aria-hidden="true" />
                </button>
              )}
            </>
          ) : details === "published" ? (
            <>
              <CheckCircle2 aria-hidden="true" />
              <p>Published</p>
              <h3>Members were alerted</h3>
              <span>The master Sheet and private schedule were verified together.</span>
            </>
          ) : (
            <>
              <p>Service note</p>
              <h3>
                {slots.filter((slot) => !slot.assignment).length === 1
                  ? "One measured decision"
                  : `${slots.filter((slot) => !slot.assignment).length} duties need attention`}
              </h3>
              <span>
                The timeline keeps service order visible while you fill only the
                duties your department owns.
              </span>
              <button
                type="button"
                className={styles.secondaryButton}
                onClick={onLoadReview}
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

function MemberTimeline({
  snapshot,
  screen,
  preview,
  publicDemo,
  displayName,
  onSelectScreen,
  onPlanSongs,
}: {
  snapshot: WorshipAppSnapshot;
  screen: WorshipTimelineScreen;
  preview: boolean;
  publicDemo: boolean;
  displayName: string;
  onSelectScreen: (screen: WorshipTimelineScreen) => void;
  onPlanSongs?: (serviceId: string) => void;
}) {
  const ownDutyServices = snapshot.services.filter((service) =>
    service.assignments.some((assignment) => assignment.isOwnDuty),
  );
  const months = useMemo(
    () => groupServicesByMonth(snapshot.services),
    [snapshot.services],
  );
  const defaultMonthKey = initialScheduleMonthKey(
    months.map((month) => month.key),
  );
  const [selectedMonthKey, setSelectedMonthKey] = useState(defaultMonthKey);
  const selectedMonth =
    months.find((month) => month.key === selectedMonthKey) ?? months[0];
  const monthServices = selectedMonth?.services ?? [];
  const firstDutyInSelectedMonth = ownDutyServices.find(
    (service) => scheduleMonthKey(service.serviceDate) === selectedMonth?.key,
  );
  const [selectedServiceId, setSelectedServiceId] = useState(
    firstDutyInSelectedMonth?.id ?? monthServices[0]?.id ?? snapshot.services[0]?.id ?? "",
  );
  const selectedService =
    snapshot.services.find((service) => service.id === selectedServiceId) ??
    firstDutyInSelectedMonth ??
    monthServices[0] ??
    snapshot.services[0];
  const selectedOwnAssignments =
    selectedService?.assignments.filter((assignment) => assignment.isOwnDuty) ??
    [];
  const selectedOwnAssignment = selectedOwnAssignments[0];

  if (!selectedService) {
    return (
      <TimelineState
        screen="empty"
        role="member"
        preview={preview}
        onContinue={() => window.location.reload()}
      />
    );
  }
  const parts = serviceDateParts(selectedService.serviceDate);
  const step =
    screen === "assign"
      ? "duty"
      : screen === "review"
        ? "acknowledge"
        : screen === "published"
        ? "request"
        : "schedule";

  function selectMonth(monthKey: string) {
    const month = months.find((candidate) => candidate.key === monthKey);
    if (!month?.services[0]) return;
    const ownDuty = ownDutyServices.find(
      (service) => scheduleMonthKey(service.serviceDate) === monthKey,
    );
    setSelectedMonthKey(monthKey);
    setSelectedServiceId(ownDuty?.id ?? month.services[0].id);
    onSelectScreen("schedule");
  }

  return (
    <div className={`${styles.memberView} ${styles.member_timeline}`}>
      <header className={styles.memberHero}>
        <div>
          {/*
            Nobody is signed in on the public page, so "My schedule" is a claim
            about a person who is not there, and "Sat is published." is an
            abbreviation reporting on a workflow the reader has no part in. The
            public reading says what the page is: the schedule the church
            published, and who is on it.
          */}
          <p>
            {publicDemo ? "Published schedule" : "My schedule"} ·{" "}
            {serviceMonth(selectedService.serviceDate)}
          </p>
          <h2>
            {step === "schedule"
              ? publicDemo
                ? `Who is serving on ${weekdayName(selectedService.serviceDate)}.`
                : selectedOwnAssignment
                ? preview
                  ? "Your next duty is Saturday."
                  : `Your next duty is ${parts.day}.`
                : `${parts.day} is published.`
              : step === "duty"
                ? `${selectedOwnAssignment?.roleName ?? selectedService.name} · ${displayTime(selectedService.localStartTime)}`
                : step === "acknowledge"
                  ? "Let your coordinator know."
                  : "Request a change"}
          </h2>
        </div>
        {/* An avatar with no account behind it is two initials of nobody. */}
        {publicDemo ? null : <span>{initials(displayName)}</span>}
      </header>

      <section className={styles.memberPrimary}>
        <div className={styles.memberDate}>
          <span>{parts.month.toUpperCase()}</span>
          <strong>{parts.date}</strong>
          <small>{parts.day.toUpperCase()}</small>
        </div>
        <div className={styles.memberDuty}>
          <p>
            {publicDemo
              ? "This service"
              : step === "request"
                ? "Current assignment"
                : selectedService.name}
          </p>
          <h3>
            {/*
              "No duty assigned" is the largest text on the public page today,
              and it is answering a question nobody asked: a visitor who is not
              signed in has no duty by definition. The public reading names the
              service instead, which is what the list underneath belongs to.
            */}
            {publicDemo
              ? selectedService.name
              : selectedOwnAssignments.length
                ? selectedOwnAssignments
                    .map((assignment) => assignment.roleName)
                    .join(" · ")
                : "No duty assigned"}
          </h3>
          <span>
            <Clock3 aria-hidden="true" />
            {displayTime(selectedService.localStartTime)}
          </span>
          {/*
            The deep link Section 8 asks for. It only appears on a duty that is
            actually a Presider duty — the planner is where that person decides
            what the congregation sings, and making them find it under a menu
            after reading "you are presiding" is the kind of gap that ends with
            the songs being chosen in the car park.
          */}
          {!publicDemo &&
          onPlanSongs &&
          selectedOwnAssignments.some((assignment) => assignment.isPresider) ? (
            <button
              type="button"
              className={styles.textButton}
              onClick={() => onPlanSongs(selectedService.id)}
            >
              <Music3 aria-hidden="true" />
              Plan the songs for this service
            </button>
          ) : null}
          {step === "duty" ? (
            <div className={styles.dutyDetails}>
              <span>{selectedOwnAssignment?.departmentName ?? "Published schedule"}</span>
              <span>Open the app for current instructions</span>
              <span>Lock-screen alerts never include duty details</span>
            </div>
          ) : null}
          {step === "acknowledge"
            ? selectedOwnAssignments.map((assignment) => (
                <MemberDutyActions
                  key={assignment.id}
                  assignmentId={assignment.id}
                  acknowledgedAt={assignment.acknowledgedAt}
                  state={assignment.state}
                  changeRequestedByMember={
                    assignment.changeRequestedByMember
                  }
                  localOnly={preview}
                  actorId={snapshot.capabilities.userId}
                />
              ))
            : null}
          {step === "request"
            ? selectedOwnAssignments.map((assignment) => (
                <MemberDutyActions
                  key={assignment.id}
                  assignmentId={assignment.id}
                  acknowledgedAt={assignment.acknowledgedAt}
                  state={assignment.state}
                  changeRequestedByMember={
                    assignment.changeRequestedByMember
                  }
                  startWithRequest
                  localOnly={preview}
                  actorId={snapshot.capabilities.userId}
                />
              ))
            : null}
        </div>
      </section>

      <section
        className={styles.publishedAssignmentList}
        aria-label={`Published assignments for ${parts.long}`}
      >
        <p>Everyone serving in this service</p>
        {selectedService.assignments.length ? (
          selectedService.assignments.map((assignment) => (
            <article
              key={assignment.id}
              className={assignment.isOwnDuty ? styles.ownPublishedDuty : undefined}
            >
              <span>
                <strong>{assignment.roleName}</strong>
                <small>{assignment.departmentName}</small>
              </span>
              <span>
                {assignment.memberDisplayName}
                {assignment.isOwnDuty ? <small>Your duty</small> : null}
              </span>
            </article>
          ))
        ) : (
          <span>No assignments are published for this service.</span>
        )}
      </section>

      {step === "schedule" && selectedOwnAssignment ? (
        <button
          type="button"
          className={styles.memberAction}
          onClick={() => onSelectScreen("assign")}
        >
          View duty details
          <ArrowRight aria-hidden="true" />
        </button>
      ) : null}
      {step === "duty" && selectedOwnAssignment ? (
        <button
          type="button"
          className={styles.memberAction}
          onClick={() => onSelectScreen("review")}
        >
          Continue to acknowledge
          <ArrowRight aria-hidden="true" />
        </button>
      ) : null}
      {step === "acknowledge" && selectedOwnAssignment ? (
        <button
          type="button"
          className={styles.textButton}
          onClick={() => onSelectScreen("published")}
        >
          I need to request a change
        </button>
      ) : null}

      <TimelineMonthNavigation
        months={months}
        selectedMonthKey={selectedMonth?.key ?? ""}
        onSelectMonth={selectMonth}
      />

      <section className={styles.otherServices}>
        <p>Published schedule · {selectedMonth?.label}</p>
        {monthServices.map((service) => {
          const ownDuties = service.assignments.filter(
            (assignment) => assignment.isOwnDuty,
          );
          const serviceParts = serviceDateParts(service.serviceDate);
          return (
            <button
              type="button"
              className={styles.memberServiceRow}
              key={service.id}
              aria-current={service.id === selectedService.id ? "date" : undefined}
              onClick={() => {
                setSelectedMonthKey(scheduleMonthKey(service.serviceDate));
                setSelectedServiceId(service.id);
                onSelectScreen("schedule");
              }}
            >
              <span>
                {serviceParts.day} {serviceParts.date} · {displayTime(service.localStartTime)}
              </span>
              <strong>
                {service.assignments.length}{" "}
                {service.assignments.length === 1 ? "duty" : "duties"}
                {ownDuties.length ? ` · ${ownDuties.length} yours` : ""}
              </strong>
            </button>
          );
        })}
      </section>
      {!publicDemo ? <WorshipNotificationControl actorId={snapshot.capabilities.userId} /> : null}
    </div>
  );
}

export function memberPresiderWorkspace(
  snapshot: WorshipAppSnapshot,
): WorshipDepartmentWorkspace | null {
  const assignments = snapshot.services.flatMap((service) =>
    service.assignments
      .filter((assignment) => assignment.isOwnDuty && assignment.isPresider)
      .map((assignment) => ({ service, assignment })),
  );
  if (!assignments.length) return null;
  const serviceIds = new Set(assignments.map(({ service }) => service.id));
  const roleIds = new Set(
    assignments.map(({ assignment }) => assignment.dutyRoleId),
  );
  const first = assignments[0].assignment;
  return {
    department: {
      id: first.departmentId,
      name: first.departmentName,
      defaultAssignmentMode: "manual",
      autoAssignStrategy: "balanced",
      rosterRevision: 1,
    },
    rosterConfirmation: {
      currentRevision: 1,
      confirmedRevision: 1,
      confirmedAt: null,
      isCurrent: true,
    },
    roles: snapshot.dutyRoles
      .filter((role) => roleIds.has(role.id))
      .map((role) => ({
        id: role.id,
        name: role.name,
        isPresider: role.isPresider,
        sheetColumnKey: role.sheetColumnKey,
        positionsPerService: role.positionsPerService,
        sortOrder: role.sortOrder,
      })),
    roster: assignments.map(({ assignment }) => ({
      id: assignment.rosterEntryId,
      userId: assignment.memberUserId,
      displayName: assignment.memberDisplayName,
      active: true,
      fixedOrder: null,
    })),
    services: snapshot.services
      .filter((service) => serviceIds.has(service.id))
      .map((service) => ({
        id: service.id,
        serviceDate: service.serviceDate,
        slot: service.slot,
        name: service.name,
        localStartTime: service.localStartTime,
        state: service.state,
        sheetRowKey: service.sheetRowKey,
        sheetRevision: service.sheetRevision,
        version: service.version,
      })),
    assignments: assignments.map(({ assignment }) => ({
      id: assignment.id,
      serviceId: assignment.serviceId,
      dutyRoleId: assignment.dutyRoleId,
      rosterEntryId: assignment.rosterEntryId,
      position: assignment.position,
      state: assignment.state,
      source: assignment.source,
      acknowledgedAt: assignment.acknowledgedAt,
    })),
    publishBatches: [],
  };
}

export function WorshipTimelineApp({
  snapshot,
  displayName,
  unavailable = false,
  workspaceUnavailable = false,
  preview = false,
  publicDemo = false,
  sharedChrome = false,
  initialRole,
  initialScreen = "schedule",
  initialWorkspace = null,
  songPlannerAvailable = false,
  songAccess,
  songLocalOnly = false,
  testMode = false,
  testPersona,
  lockCoordinatorMode = false,
  initialReadinessOpen = true,
  authoringEnabled = false,
}: {
  snapshot: WorshipAppSnapshot;
  displayName: string;
  unavailable?: boolean;
  workspaceUnavailable?: boolean;
  preview?: boolean;
  publicDemo?: boolean;
  /** The production/demo app bar sits above this fixed canvas. */
  sharedChrome?: boolean;
  initialRole?: WorshipTimelineRole;
  initialScreen?: WorshipTimelineScreen;
  initialWorkspace?: WorshipDepartmentWorkspace | null;
  /**
   * Decided on the server (feature switch + migration 030 + a non-empty
   * catalog), never in the browser: the tab must not appear for a site whose
   * song data has not been imported yet.
   */
  songPlannerAvailable?: boolean;
  songAccess?: { canView: boolean; canEdit: boolean; canAdminister?: boolean };
  songLocalOnly?: boolean;
  /** Authenticated non-production preview. All mutations stay browser-local. */
  testMode?: boolean;
  testPersona?: "member" | "presider" | "coordinator" | "administrator";
  /** Manage is a destination, not a Coordinator/Member mode switch. */
  lockCoordinatorMode?: boolean;
  initialReadinessOpen?: boolean;
  /** Section 8B: Administrator authoring stays off until this is set server-side. */
  authoringEnabled?: boolean;
}) {
  const canCoordinate =
    snapshot.capabilities.canManageOrganization ||
    snapshot.capabilities.coordinatedDepartmentIds.length > 0;
  const [role, setRole] = useState<WorshipTimelineRole>(
    initialRole ?? (canCoordinate ? "coordinator" : "member"),
  );
  const [screen, setScreen] = useState<WorshipTimelineScreen>(initialScreen);
  const [menuOpen, setMenuOpen] = useState(false);
  const [workspace, setWorkspace] = useState<WorshipDepartmentWorkspace | null>(
    initialWorkspace,
  );
  const [workspaceLoading, setWorkspaceLoading] = useState(
    canCoordinate && role === "coordinator" && !initialWorkspace && !preview,
  );
  const [error, setError] = useState(
    unavailable
      ? "The secure schedule is temporarily unavailable."
      : workspaceUnavailable
        ? "The coordinator workspace is temporarily unavailable. Your published schedule is still available in Member view."
        : "",
  );
  const [busy, setBusy] = useState(false);
  const [showRosterGate, setShowRosterGate] = useState(false);
  const [publishPreview, setPublishPreview] = useState<PublishPreview | null>(null);
  const [activePanel, setActivePanel] = useState<WorshipPanel | null>(null);
  /**
   * Set by the deep link on a Presider duty row, so opening the planner lands on
   * that service's plan instead of a chooser.
   */
  const [songPlannerServiceId, setSongPlannerServiceId] = useState<string | null>(
    null,
  );
  const [inviteRosterEntryId, setInviteRosterEntryId] = useState<string | null>(null);
  const previewStorageKey = testMode
    ? `lv-zion-worship-test:${snapshot.capabilities.userId}`
    : null;
  const [previewReady, setPreviewReady] = useState(!testMode);
  const revisionRef = useRef<string | null>(null);
  const [workspaceUpdateAvailable, setWorkspaceUpdateAvailable] = useState(false);
  const [showReadiness, setShowReadiness] = useState(
    lockCoordinatorMode && initialReadinessOpen,
  );
  const [serverRevision, setServerRevision] = useState<string | null>(null);
  const [serverTimestamp, setServerTimestamp] = useState<string | null>(null);

  const initialDepartmentId =
    snapshot.capabilities.coordinatedDepartmentIds[0] ??
    (snapshot.capabilities.canManageOrganization ? snapshot.departments[0]?.id : undefined);
  const [selectedDepartmentId, setSelectedDepartmentId] = useState(
    initialWorkspace?.department.id ?? initialDepartmentId ?? "",
  );
  const coordinatedDepartments = snapshot.departments.filter(
    (department) =>
      snapshot.capabilities.canManageOrganization ||
      snapshot.capabilities.coordinatedDepartmentIds.includes(department.id),
  );

  useEffect(() => {
    if (!previewStorageKey) return;
    const timeout = window.setTimeout(() => {
      try {
        const saved = window.localStorage.getItem(previewStorageKey);
        if (saved) {
          const parsed = JSON.parse(saved) as {
            role?: WorshipTimelineRole;
            screen?: WorshipTimelineScreen;
            workspace?: WorshipDepartmentWorkspace | null;
          };
          if (parsed.role === "member" || parsed.role === "coordinator") {
            setRole(parsed.role);
          }
          if (
            parsed.screen &&
            [...coordinatorSteps, ...stateScreens].some(
              (item) => item.id === parsed.screen,
            )
          ) {
            setScreen(parsed.screen);
          }
          if (parsed.workspace) setWorkspace(parsed.workspace);
        }
      } catch {
        window.localStorage.removeItem(previewStorageKey);
      } finally {
        setPreviewReady(true);
      }
    }, 0);
    return () => window.clearTimeout(timeout);
  }, [previewStorageKey]);

  useEffect(() => {
    if (!previewStorageKey || !previewReady) return;
    window.localStorage.setItem(
      previewStorageKey,
      JSON.stringify({ role, screen, workspace }),
    );
  }, [previewReady, previewStorageKey, role, screen, workspace]);

  const loadWorkspace = useCallback(async () => {
    if (!selectedDepartmentId || preview) return;
    setWorkspaceLoading(true);
    setError("");
    try {
      const next = await partnerFetch<WorshipDepartmentWorkspace>(
        `/api/worship/departments/${encodeURIComponent(selectedDepartmentId)}/workspace`,
        {},
        { fallbackMessage: "The coordinator workspace could not be loaded." },
      );
      setWorkspace(next);
      setWorkspaceUpdateAvailable(false);
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "The coordinator workspace could not be loaded.",
      );
    } finally {
      setWorkspaceLoading(false);
    }
  }, [preview, selectedDepartmentId]);

  useEffect(() => {
    if (preview || publicDemo || testMode || role !== "coordinator") return;
    let active = true;
    const check = async () => {
      try {
        const result = await partnerFetch<{ revision: string }>("/api/worship/revision");
        if (!active) return;
        if (revisionRef.current && revisionRef.current !== result.revision) {
          setWorkspaceUpdateAvailable(true);
        }
        revisionRef.current = result.revision;
      } catch {
        // Keep the coordinator's current workspace and retry safely.
      }
    };
    void check();
    const timer = window.setInterval(() => void check(), 15_000);
    return () => { active = false; window.clearInterval(timer); };
  }, [preview, publicDemo, role, testMode]);

  useEffect(() => {
    let active = true;
    if (
      preview ||
      role !== "coordinator" ||
      !selectedDepartmentId ||
      workspace?.department.id === selectedDepartmentId
    ) {
      return () => {
        active = false;
      };
    }
    partnerFetch<WorshipDepartmentWorkspace>(
      `/api/worship/departments/${encodeURIComponent(selectedDepartmentId)}/workspace`,
      {},
      { fallbackMessage: "The coordinator workspace could not be loaded." },
    )
      .then((next) => {
        if (active) setWorkspace(next);
      })
      .catch((reason) => {
        if (active) {
          setError(
            reason instanceof Error
              ? reason.message
              : "The coordinator workspace could not be loaded.",
          );
        }
      })
      .finally(() => {
        if (active) setWorkspaceLoading(false);
      });
    return () => {
      active = false;
    };
  }, [preview, role, selectedDepartmentId, workspace?.department.id]);

  function changeDepartment(nextDepartmentId: string) {
    if (nextDepartmentId === selectedDepartmentId) return;
    setSelectedDepartmentId(nextDepartmentId);
    setWorkspace(null);
    setWorkspaceLoading(!preview);
    setActivePanel(null);
    setScreen("schedule");
    setPublishPreview(null);
    setError("");
    setMenuOpen(false);
  }

  const selectScreen = (next: WorshipTimelineScreen) => {
    setScreen(next);
    setActivePanel(null);
    setMenuOpen(false);
    setError("");
    if (next !== "review") setPublishPreview(null);
  };

  async function confirmRoster() {
    if (!workspace || preview) {
      if (workspace && testMode) {
        setWorkspace({
          ...workspace,
          rosterConfirmation: {
            ...workspace.rosterConfirmation,
            confirmedRevision: workspace.rosterConfirmation.currentRevision,
            confirmedAt: new Date().toISOString(),
            isCurrent: true,
          },
        });
      }
      setShowRosterGate(false);
      selectScreen("assign");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const confirmed = await partnerFetch<WorshipDepartmentWorkspace["rosterConfirmation"]>(
        `/api/worship/departments/${encodeURIComponent(workspace.department.id)}/roster-confirmation`,
        {
          method: "POST",
          body: JSON.stringify({
            expectedRevision: workspace.rosterConfirmation.currentRevision,
          }),
        },
        { fallbackMessage: "The roster confirmation could not be saved." },
      );
      setWorkspace({
        ...workspace,
        rosterConfirmation: confirmed ?? {
          ...workspace.rosterConfirmation,
          confirmedRevision: workspace.rosterConfirmation.currentRevision,
          confirmedAt: new Date().toISOString(),
          isCurrent: true,
        },
      });
      setShowRosterGate(false);
      selectScreen("assign");
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "The roster confirmation could not be saved.",
      );
    } finally {
      setBusy(false);
    }
  }

  function requireRoster() {
    if (!workspace) return;
    if (preview || !workspace.rosterConfirmation.isCurrent) {
      setShowRosterGate(true);
      return;
    }
    selectScreen("assign");
  }

  async function saveAssignments(input: Array<{
    serviceId: string;
    dutyRoleId: string;
    rosterEntryId: string;
    position: number;
    doubleDutyOverrideReason?: string;
  }>): Promise<boolean> {
    if (!workspace || preview) {
      if (workspace && testMode) {
        const changedKeys = new Set(input.map((item) =>
          `${item.serviceId}:${item.dutyRoleId}:${item.position}`,
        ));
        const localAssignments: WorkspaceAssignment[] = input.map((item) => {
          const existing = workspace.assignments.find((assignment) =>
            assignment.serviceId === item.serviceId &&
            assignment.dutyRoleId === item.dutyRoleId &&
            assignment.position === item.position,
          );
          return {
            id: existing?.id ?? `preview-${item.serviceId}-${item.dutyRoleId}-${item.position}`,
            serviceId: item.serviceId,
            dutyRoleId: item.dutyRoleId,
            rosterEntryId: item.rosterEntryId,
            position: item.position,
            state: "draft",
            source: "manual",
            acknowledgedAt: null,
          };
        });
        setWorkspace({
          ...workspace,
          assignments: [
            ...workspace.assignments.filter((assignment) =>
              !changedKeys.has(`${assignment.serviceId}:${assignment.dutyRoleId}:${assignment.position}`),
            ),
            ...localAssignments,
          ],
        });
      }
      selectScreen("review");
      return true;
    }
    setBusy(true);
    setError("");
    try {
      await partnerFetch(
        "/api/worship/assignments/draft",
        {
          method: "POST",
          body: JSON.stringify({
            departmentId: workspace.department.id,
            mode: "manual",
            assignments: input,
          }),
        },
        { fallbackMessage: "The assignment draft could not be saved." },
      );
      await loadWorkspace();
      setScreen("review");
      return true;
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "The assignment draft could not be saved.",
      );
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function requestUnavailableDutyException(input: {
    serviceId: string;
    dutyRoleId: string;
    rosterEntryId: string;
    position: number;
  }) {
    setBusy(true);
    setError("");
    try {
      await partnerFetch(
        "/api/worship/unavailability-overrides/requests",
        {
          method: "POST",
          body: JSON.stringify(input),
        },
        {
          fallbackMessage:
            "The unavailable-duty confirmation request could not be sent.",
        },
      );
      setError(
        "Confirmation request sent. This duty remains unassigned until the member approves it.",
      );
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "The unavailable-duty confirmation request could not be sent.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function autoAssign(
    mode: "auto_balanced" | "auto_fixed" | "auto_cast_lots",
    serviceIds: string[],
    seed?: string,
  ): Promise<boolean> {
    if (!workspace || preview) {
      if (workspace && testMode) {
        const selectedServiceIds = new Set(serviceIds);
        const assignments = [...workspace.assignments];
        let rosterIndex = 0;
        for (const service of workspace.services) {
          if (!selectedServiceIds.has(service.id)) continue;
          for (const roleItem of workspace.roles) {
            for (let position = 1; position <= roleItem.positionsPerService; position += 1) {
              const occupied = assignments.some(
                (assignment) =>
                  assignment.serviceId === service.id &&
                  assignment.dutyRoleId === roleItem.id &&
                  assignment.position === position,
              );
              if (occupied || !workspace.roster.length) continue;
              const rosterEntry = workspace.roster[rosterIndex % workspace.roster.length];
              rosterIndex += 1;
              assignments.push({
                id: `preview-auto-${service.id}-${roleItem.id}-${position}`,
                serviceId: service.id,
                dutyRoleId: roleItem.id,
                rosterEntryId: rosterEntry.id,
                position,
                state: "draft",
                source: mode,
                acknowledgedAt: null,
              });
            }
          }
        }
        setWorkspace({ ...workspace, assignments });
      }
      selectScreen("review");
      return true;
    }
    setBusy(true);
    setError("");
    try {
      await partnerFetch(
        "/api/worship/assignments/draft",
        {
          method: "POST",
          body: JSON.stringify({
            departmentId: workspace.department.id,
            mode,
            serviceIds,
            ...(mode === "auto_cast_lots" ? { seed } : {}),
          }),
        },
        { fallbackMessage: "The automatic assignment draft could not be created." },
      );
      await loadWorkspace();
      setScreen("review");
      return true;
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "The automatic assignment draft could not be created.",
      );
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function loadReview() {
    if (!workspace || preview) {
      selectScreen("review");
      return;
    }
    setScreen("review");
    setBusy(true);
    setError("");
    try {
      const next = await partnerFetch<PublishPreview>(
        `/api/worship/departments/${encodeURIComponent(workspace.department.id)}/publish-preview`,
        {},
        { fallbackMessage: "The Sheet preview could not be prepared." },
      );
      setPublishPreview(next);
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "The Sheet preview could not be prepared.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function publish(warningAcknowledged: boolean) {
    if (!workspace || !publishPreview || preview) {
      if (workspace && testMode) {
        setWorkspace({
          ...workspace,
          assignments: workspace.assignments.map((assignment) => ({
            ...assignment,
            state: "published",
          })),
        });
      }
      setScreen("success");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const result = await partnerFetch<{
        batchId: string;
        state: string;
        publishedAssignmentCount: number;
        observedRevision: string;
      }>(
        `/api/worship/departments/${encodeURIComponent(workspace.department.id)}/publish`,
        {
          method: "POST",
          body: JSON.stringify({
            expectedRevision: publishPreview.expectedRevision,
            previewToken: publishPreview.previewToken,
            warningAcknowledged,
          }),
        },
        { fallbackMessage: "The schedule could not be published." },
      );
      setServerRevision(result?.observedRevision ?? publishPreview.expectedRevision);
      setServerTimestamp(new Date().toISOString());
      await loadWorkspace();
      setScreen("success");
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "The schedule could not be published.",
      );
    } finally {
      setBusy(false);
    }
  }

  const explicitState = stateScreens.some((state) => state.id === screen);
  const effectiveState =
    explicitState
      ? (screen as Extract<WorshipTimelineScreen, "empty" | "loading" | "error" | "success">)
      : unavailable
        ? "error"
        : role === "coordinator" && workspaceLoading
          ? "loading"
          : role === "coordinator" && !workspace
            ? error
              ? "error"
              : "empty"
            : null;

  return (
    <div
      className={`${styles.fixedCanvas} ${styles.prototype} ${styles.theme_service_timeline} ${!publicDemo ? styles.signedInTheme : ""} ${publicDemo || sharedChrome ? styles.chromeOffsetCanvas : ""}`}
      data-public-schedule={publicDemo || undefined}
      data-worship-timeline-root=""
    >
      {testMode ? (
        <aside className={styles.testModeBanner} role="status">
          <span>
            <strong>Test mode</strong>
            Real schedule read-only · changes stay in this browser · {testPersona ?? "member"} view
          </span>
          <nav aria-label="Test personas" className="flex flex-wrap gap-2 text-xs">
            <a href="/worship-test?persona=member">Member</a>
            <a href="/worship-test?persona=presider">Presider</a>
            <a href="/worship-test?persona=coordinator&view=manage">Coordinator</a>
            <a href="/worship-test?persona=administrator&view=manage">Administrator</a>
          </nav>
          <button
            type="button"
            onClick={() => {
              clearWorshipPreviewStorage(window.localStorage);
              window.location.reload();
            }}
          >
            Reset preview data
          </button>
        </aside>
      ) : null}
      {workspaceUpdateAvailable ? <aside role="status" className="sticky top-0 z-[80] flex flex-wrap items-center justify-between gap-3 bg-[#fff4d8] px-4 py-3 text-sm text-[#624817]"><span><strong>Schedule update available.</strong> Your current workspace and unsaved edits are unchanged.</span><button type="button" disabled={workspaceLoading} onClick={() => void loadWorkspace()} className="min-h-10 rounded-lg border border-[#b99656] bg-white px-4 font-semibold">Review update</button></aside> : null}
      {lockCoordinatorMode && !showReadiness && !preview && !publicDemo ? <button type="button" onClick={() => setShowReadiness(true)} className="fixed bottom-5 right-5 z-[85] min-h-11 rounded-xl bg-[#243746] px-4 font-semibold text-white shadow-lg">All departments</button> : null}
      {showReadiness && lockCoordinatorMode && !preview && !publicDemo ? <WorshipCoordinatorReadiness onClose={() => setShowReadiness(false)} /> : null}
      <a className={styles.skipLink} href="#worship-content">
        Skip to Worship Duty
      </a>
      <TimelineHeader
        role={role}
        canCoordinate={canCoordinate}
        displayName={displayName}
        preview={preview}
        testMode={testMode}
        publicDemo={publicDemo}
        lockCoordinatorMode={lockCoordinatorMode}
        menuOpen={menuOpen}
        inert={showRosterGate}
        onRoleChange={(next) => {
          setRole(next);
          setScreen("schedule");
          setActivePanel(null);
          setMenuOpen(false);
          setError("");
        }}
        onMenu={() => setMenuOpen((value) => !value)}
      />
      <div className={styles.prototypeShell} inert={showRosterGate}>
        <TimelineNavigation
          role={role}
          canManageOrganization={snapshot.capabilities.canManageOrganization}
          screen={screen}
          preview={preview}
          testMode={testMode}
          publicDemo={publicDemo}
          menuOpen={menuOpen}
          activePanel={activePanel}
          memberCanUseSongPlans={Boolean(songAccess?.canView)}
          songPlannerAvailable={
            songPlannerAvailable &&
            Boolean(songAccess?.canView) &&
            !publicDemo &&
            (!preview || testMode || songLocalOnly)
          }
          departments={coordinatedDepartments}
          selectedDepartmentId={selectedDepartmentId}
          onChange={selectScreen}
          onAssign={requireRoster}
          onPanel={(panel) => {
            setActivePanel(panel);
            if (panel !== "songs") setSongPlannerServiceId(null);
            setMenuOpen(false);
            setError("");
          }}
          onDepartmentChange={changeDepartment}
        />
        <main
          id="worship-content"
          className={styles.prototypeMain}
          data-design-ready
          data-worship-role={role}
          data-worship-screen={screen}
        >
          {activePanel === "songs" && songPlannerAvailable && songAccess?.canView ? (
            <WorshipNewSongPanel
              initialServiceId={songPlannerServiceId}
              localOnly={songLocalOnly || testMode || preview}
              localCanEdit={Boolean(songAccess?.canEdit)}
              localCanAdminister={Boolean(songAccess?.canAdminister)}
              actorId={snapshot.capabilities.userId}
              onClose={() => {
                setActivePanel(null);
                setSongPlannerServiceId(null);
              }}
            />
          ) : testMode && role === "coordinator" && activePanel && activePanel !== "availability" ? (
            <WorshipTestManagePanel
              key={activePanel}
              panel={activePanel === "songs" ? "settings" : activePanel}
              onClose={() => setActivePanel(null)}
            />
          ) : role === "coordinator" && activePanel === "admin" ? (
            <WorshipAdminPanel
              departments={snapshot.departments}
              dutyRoles={snapshot.dutyRoles}
              authoringEnabled={authoringEnabled}
              actorId={snapshot.capabilities.userId}
              onClose={() => setActivePanel(null)}
            />
          ) : role === "coordinator" &&
          workspace &&
          activePanel &&
          activePanel !== "songs" &&
          activePanel !== "availability" &&
          activePanel !== "admin" ? (
            <WorshipCoordinatorTools
              panel={activePanel}
              workspace={workspace}
              canManageOrganization={snapshot.capabilities.canManageOrganization}
              onClose={() => setActivePanel(null)}
              onWorkspaceChanged={loadWorkspace}
              initialInviteRosterEntryId={inviteRosterEntryId}
            />
          ) : role === "member" && activePanel === "availability" ? (
            <WorshipAvailabilityPanel
              rosterEntries={snapshot.ownRosterEntries}
              overrideOptions={snapshot.unavailabilityOverrideOptions}
              onClose={() => setActivePanel(null)}
            />
          ) : effectiveState ? (
            <TimelineState
              screen={effectiveState}
              role={role}
              preview={preview}
              error={error}
              serverRevision={serverRevision}
              serverTimestamp={serverTimestamp}
              onContinue={() => {
                if (effectiveState === "error" && role === "coordinator") {
                  void loadWorkspace();
                }
                setScreen("schedule");
              }}
            />
          ) : role === "coordinator" && workspace ? (
            <CoordinatorTimeline
              workspace={workspace}
              screen={screen}
              preview={preview}
              busy={busy}
              error={error}
              actorId={snapshot.capabilities.userId}
              publishPreview={publishPreview}
              onSelectScreen={selectScreen}
              onRequireRoster={requireRoster}
              onSaveAssignments={saveAssignments}
              onRequestException={(input) =>
                void requestUnavailableDutyException(input)
              }
              onAutoAssign={(mode, serviceIds, seed) =>
                autoAssign(mode, serviceIds, seed)
              }
              onLoadReview={() => void loadReview()}
              onPublish={(warningAcknowledged) => void publish(warningAcknowledged)}
              onInviteUnlinked={(rosterEntryId) => {
                setInviteRosterEntryId(rosterEntryId);
                setActivePanel("access");
              }}
            />
          ) : (
            <MemberTimeline
              snapshot={snapshot}
              screen={screen}
              preview={preview}
              publicDemo={publicDemo}
              displayName={displayName}
              onSelectScreen={selectScreen}
              onPlanSongs={
                songPlannerAvailable &&
                Boolean(songAccess?.canView) &&
                !publicDemo &&
                (!preview || testMode || songLocalOnly)
                  ? (serviceId) => {
                      setSongPlannerServiceId(serviceId);
                      setActivePanel("songs");
                      setMenuOpen(false);
                      setError("");
                    }
                  : undefined
              }
            />
          )}
        </main>
      </div>
      {showRosterGate && workspace ? (
        <RosterConfirmationDialog
          workspace={workspace}
          busy={busy}
          error={error}
          onConfirm={() => void confirmRoster()}
          onReview={() => {
            setShowRosterGate(false);
            setActivePanel("roster");
          }}
          onDismiss={() => {
            setShowRosterGate(false);
            setError("");
          }}
        />
      ) : null}
    </div>
  );
}

export function nextOwnDuty(
  services: WorshipPublishedService[],
): WorshipPublishedService | null {
  return (
    services.find((service) =>
      service.assignments.some((assignment) => assignment.isOwnDuty),
    ) ??
    services[0] ??
    null
  );
}
