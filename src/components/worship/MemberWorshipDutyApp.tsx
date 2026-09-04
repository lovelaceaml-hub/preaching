"use client";

import {
  ArrowLeft,
  ArrowRight,
  Bell,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  Clock3,
  ExternalLink,
  ListChecks,
  Music2,
  MoreHorizontal,
  UserRound,
  UsersRound,
  X,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";

import { MemberDutyActions } from "@/components/worship/MemberDutyActions";
import { SupportButton } from "@/components/partner/SupportButton";
import { WorshipAvailabilityPanel } from "@/components/worship/WorshipAvailabilityPanel";
import { WorshipNewSongPanel } from "@/components/worship/WorshipNewSongPanel";
import { WorshipNotificationControl } from "@/components/worship/WorshipNotificationControl";
import memberStyles from "@/components/worship/design/worship-member.module.css";
import { partnerFetch } from "@/lib/partner/client-http";
import { clearWorshipPreviewStorage } from "@/lib/worship/preview-storage";
import {
  groupServicesByMonth,
  initialScheduleMonthKey,
  scheduleMonthKey,
} from "@/lib/worship/schedule-months";
import { fetchSupportSessionContext } from "@/lib/partner/support-mode-client";
import {
  worshipPeriodForStartTime,
  type WorshipAppSnapshot,
  type WorshipPeriodName,
  type WorshipPublishedService,
  type WorshipScheduleAssignment,
} from "@/lib/worship/types";
import { sortWorshipDepartments } from "@/lib/worship/worship-department-order";

type Destination = "schedule" | "duties" | "songs" | "more";

export function worshipServiceChronologyKey(
  service: Pick<WorshipPublishedService, "serviceDate" | "localStartTime">,
): string {
  return `${service.serviceDate}T${service.localStartTime}`;
}

function todayInLasVegas(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

/**
 * "Now" in the same `YYYY-MM-DDTHH:MM:SS` shape as worshipServiceChronologyKey,
 * so a service counts as past once its start time is actually behind us
 * rather than merely on an earlier date. hourCycle "h23" is deliberate:
 * Intl's default hour12 formatting can render midnight as "24" instead of
 * "00", which would break the lexicographic comparison at exactly midnight.
 */
function nowChronologyKeyInLasVegas(): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date());
  const lookup = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${lookup.year}-${lookup.month}-${lookup.day}T${lookup.hour}:${lookup.minute}:${lookup.second}`;
}

function serviceDate(value: string, options: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles",
    ...options,
  }).format(new Date(`${value}T12:00:00-07:00`));
}

function displayTime(value: string): string {
  const [hours = "0", minutes = "00"] = value.split(":");
  const hour = Number(hours);
  return `${hour % 12 || 12}:${minutes} ${hour >= 12 ? "PM" : "AM"}`;
}

/** A past-duty history line is a dense list already in neutral text; the
 * period name reads fine unstyled next to the role and department name. */
function serviceLabel(service: WorshipPublishedService): string {
  return `${serviceDate(service.serviceDate, {
    weekday: "short",
    month: "short",
    day: "numeric",
  })} · ${worshipPeriodForStartTime(service.localStartTime)}`;
}

/**
 * Distinguishable-by-color badge for the four periods, built only from this
 * app's existing semantic hues (navy, gold, green, maroon) at low opacity so
 * the tint stays legible on the cream card backgrounds. The period name is
 * always the text content, so color is reinforcement, never the only signal.
 */
const WORSHIP_PERIOD_BADGE_STYLES: Record<WorshipPeriodName, string> = {
  "Early morning": "border-[#243746]/30 bg-[#243746]/10 text-[#243746]",
  Morning: "border-[#8a6430]/30 bg-[#8a6430]/10 text-[#8a6430]",
  Afternoon: "border-[#315b48]/30 bg-[#315b48]/10 text-[#315b48]",
  Evening: "border-[#6f2638]/30 bg-[#6f2638]/10 text-[#6f2638]",
};

function ServicePeriodBadge({ localStartTime }: { localStartTime: string }) {
  const period = worshipPeriodForStartTime(localStartTime);
  return (
    <span
      className={`inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-xs font-semibold ${WORSHIP_PERIOD_BADGE_STYLES[period]}`}
    >
      {period}
    </span>
  );
}

function MonthSwitcher({
  months,
  selectedMonthKey,
  onSelectMonth,
  label = "Schedule months",
}: {
  months: Array<{ key: string; label: string }>;
  selectedMonthKey: string;
  onSelectMonth: (monthKey: string) => void;
  label?: string;
}) {
  const selectedMonthIndex = months.findIndex((month) => month.key === selectedMonthKey);
  const previousMonth = months[selectedMonthIndex - 1];
  const selectedMonth = months[selectedMonthIndex] ?? months[0];
  const nextMonth = months[selectedMonthIndex + 1];

  if (!selectedMonth) return null;

  return (
    <nav className="flex min-h-11 items-center justify-between gap-2 border-y border-[#dfd2bf] py-2" aria-label={label}>
      <button
        type="button"
        disabled={!previousMonth}
        onClick={() => previousMonth && onSelectMonth(previousMonth.key)}
        className="inline-flex min-h-11 min-w-11 items-center justify-center gap-1.5 rounded-xl px-2.5 text-xs font-bold uppercase tracking-wider text-[#243746] disabled:cursor-not-allowed disabled:opacity-35"
      >
        <ArrowLeft className="size-4 shrink-0" aria-hidden="true" />
        <span>Previous</span>
      </button>
      <p aria-live="polite" className="m-0 text-center">
        <strong className="block text-base font-semibold tracking-tight text-[#243746] sm:text-lg">
          {selectedMonth.label}
        </strong>
      </p>
      <button
        type="button"
        disabled={!nextMonth}
        onClick={() => nextMonth && onSelectMonth(nextMonth.key)}
        className="inline-flex min-h-11 min-w-11 items-center justify-center gap-1.5 rounded-xl px-2.5 text-xs font-bold uppercase tracking-wider text-[#243746] disabled:cursor-not-allowed disabled:opacity-35"
      >
        <span>Next</span>
        <ArrowRight className="size-4 shrink-0" aria-hidden="true" />
      </button>
    </nav>
  );
}

export function MemberWorshipDutyApp({
  snapshot,
  displayName,
  unavailable = false,
  sharedChrome = false,
  testMode = false,
  testPersona,
  connected = false,
  canManage = false,
  songPlannerAvailable = false,
  songAccess,
  songLocalOnly = false,
  supportPreviewOutcome = "success",
  supportMode: supportModeProp,
}: {
  snapshot: WorshipAppSnapshot;
  displayName: string;
  unavailable?: boolean;
  sharedChrome?: boolean;
  testMode?: boolean;
  testPersona?: "member" | "presider" | "coordinator" | "administrator";
  connected?: boolean;
  canManage?: boolean;
  songPlannerAvailable?: boolean;
  songAccess?: { canView: boolean; canEdit: boolean; canAdminister?: boolean };
  songLocalOnly?: boolean;
  supportPreviewOutcome?: "success" | "error";
  supportMode?: boolean;
}) {
  const router = useRouter();
  const [supportModeSessionActive, setSupportModeSessionActive] = useState(false);

  useEffect(() => {
    if (supportModeProp !== undefined) return;
    let active = true;
    void fetchSupportSessionContext().then((ctx) => {
      if (active && ctx) setSupportModeSessionActive(true);
    }).catch(() => undefined);
    return () => {
      active = false;
    };
  }, [supportModeProp]);

  const supportMode = Boolean(supportModeProp || supportModeSessionActive);
  const revisionRef = useRef<string | null>(null);
  const today = todayInLasVegas();
  const nowChronologyKey = nowChronologyKeyInLasVegas();
  const [songPlannerServiceId, setSongPlannerServiceId] = useState<string | null>(null);
  const canOpenSongs = !supportMode && songPlannerAvailable && Boolean(songAccess?.canView);
  const effectiveCanManage = !supportMode && canManage;

  const upcomingServices = useMemo(
    () =>
      snapshot.services
        .filter((service) => worshipServiceChronologyKey(service) >= nowChronologyKey)
        .toSorted((left, right) =>
          worshipServiceChronologyKey(left).localeCompare(
            worshipServiceChronologyKey(right),
          ),
        ),
    [snapshot.services, nowChronologyKey],
  );

  const pastServices = useMemo(
    () =>
      snapshot.services
        .filter((service) => worshipServiceChronologyKey(service) < nowChronologyKey)
        .toSorted((left, right) =>
          worshipServiceChronologyKey(left).localeCompare(
            worshipServiceChronologyKey(right),
          ),
        ),
    [snapshot.services, nowChronologyKey],
  );

  const ownUpcoming = useMemo(
    () =>
      upcomingServices.flatMap((service) =>
        service.assignments
          .filter((assignment) => assignment.isOwnDuty)
          .map((assignment) => ({ service, assignment })),
      ),
    [upcomingServices],
  );

  const ownPast = useMemo(
    () =>
      pastServices
        .flatMap((service) =>
          service.assignments
            .filter((assignment) => assignment.isOwnDuty)
            .map((assignment) => ({ service, assignment })),
        )
        .reverse(),
    [pastServices],
  );

  const scheduleMonths = useMemo(
    () => groupServicesByMonth(snapshot.services),
    [snapshot.services],
  );

  const dutiesMonths = useMemo(
    () => groupServicesByMonth(ownUpcoming.map((item) => item.service)),
    [ownUpcoming],
  );

  const [scheduleMonthKeyOverride, setScheduleMonthKeyOverride] = useState<string | null>(null);
  const [dutiesMonthKeyOverride, setDutiesMonthKeyOverride] = useState<string | null>(null);

  const defaultScheduleMonthKey = useMemo(
    () => initialScheduleMonthKey(scheduleMonths.map((month) => month.key)),
    [scheduleMonths],
  );
  const selectedScheduleMonthKey =
    scheduleMonthKeyOverride && scheduleMonths.some((month) => month.key === scheduleMonthKeyOverride)
      ? scheduleMonthKeyOverride
      : defaultScheduleMonthKey;

  const defaultDutiesMonthKey = useMemo(
    () => initialScheduleMonthKey(dutiesMonths.map((month) => month.key)),
    [dutiesMonths],
  );
  const selectedDutiesMonthKey =
    dutiesMonthKeyOverride && dutiesMonths.some((month) => month.key === dutiesMonthKeyOverride)
      ? dutiesMonthKeyOverride
      : defaultDutiesMonthKey;

  const [selectedDepartmentIds, setSelectedDepartmentIds] = useState<Set<string>>(
    () => new Set(snapshot.departments.map((dept) => dept.id)),
  );

  const [destination, setDestination] = useState<Destination>(
    connected && ownUpcoming.length ? "duties" : "schedule",
  );

  const [detail, setDetail] = useState<{
    service: WorshipPublishedService;
    assignment: WorshipScheduleAssignment;
  } | null>(null);

  const [seenIds, setSeenIds] = useState<Set<string>>(new Set());
  const [availabilityOpen, setAvailabilityOpen] = useState(false);

  const userHasScrolledScheduleRef = useRef(false);
  const userHasScrolledDutiesRef = useRef(false);
  const upcomingScheduleTargetRef = useRef<HTMLDivElement | null>(null);
  const upcomingDutyTargetRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    const handleInteraction = () => {
      userHasScrolledScheduleRef.current = true;
      userHasScrolledDutiesRef.current = true;
    };
    window.addEventListener("wheel", handleInteraction, { passive: true });
    window.addEventListener("touchmove", handleInteraction, { passive: true });
    return () => {
      window.removeEventListener("wheel", handleInteraction);
      window.removeEventListener("touchmove", handleInteraction);
    };
  }, []);

  const currentMonthKey = scheduleMonthKey(today);

  useEffect(() => {
    if (destination !== "schedule") return;
    if (userHasScrolledScheduleRef.current) return;
    if (selectedScheduleMonthKey !== currentMonthKey) return;
    const target = upcomingScheduleTargetRef.current;
    if (!target) return;

    const prefersReducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    target.scrollIntoView({
      block: "start",
      behavior: prefersReducedMotion ? "auto" : "smooth",
    });
  }, [destination, selectedScheduleMonthKey, currentMonthKey]);

  useEffect(() => {
    if (destination !== "duties") return;
    if (userHasScrolledDutiesRef.current) return;
    if (selectedDutiesMonthKey !== currentMonthKey) return;
    const target = upcomingDutyTargetRef.current;
    if (!target) return;

    const prefersReducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    target.scrollIntoView({
      block: "start",
      behavior: prefersReducedMotion ? "auto" : "smooth",
    });
  }, [destination, selectedDutiesMonthKey, currentMonthKey]);

  useEffect(() => {
    if (testMode) return;
    let active = true;
    const check = async () => {
      try {
        const result = await partnerFetch<{ revision: string }>("/api/worship/revision");
        if (!active) return;
        if (revisionRef.current && revisionRef.current !== result.revision) router.refresh();
        revisionRef.current = result.revision;
      } catch {
        // The visible schedule stays usable; the next safe poll retries.
      }
    };
    void check();
    const timer = window.setInterval(() => void check(), 15_000);
    return () => { active = false; window.clearInterval(timer); };
  }, [router, testMode]);

  const offlineDuties = ownUpcoming.slice(0, 12).map(({ service, assignment }) => ({
    assignmentId: assignment.id,
    serviceDate: service.serviceDate,
    localStartTime: service.localStartTime,
    serviceName: service.name,
    roleName: assignment.roleName,
  }));

  function openDuty(
    service: WorshipPublishedService,
    assignment: WorshipScheduleAssignment,
  ) {
    setDetail({ service, assignment });
    if (assignment.seenAt || seenIds.has(assignment.id)) return;
    setSeenIds((current) => new Set(current).add(assignment.id));
    if (testMode || supportMode) return;
    void partnerFetch(
      `/api/worship/assignments/${encodeURIComponent(assignment.id)}/seen`,
      { method: "POST" },
      { fallbackMessage: "Seen status could not be saved." },
    ).catch(() => {
      setSeenIds((current) => {
        const next = new Set(current);
        next.delete(assignment.id);
        return next;
      });
    });
  }

  // Sorted here, in the browser, to the Sheet's own department order: see
  // worship-department-order.ts for why this lives in code instead of a
  // `sort_order` migration.
  const orderedDepartments = useMemo(
    () => sortWorshipDepartments(snapshot.departments),
    [snapshot.departments],
  );

  const departmentOrder = useMemo(
    () => new Map(orderedDepartments.map((department, index) => [department.id, index])),
    [orderedDepartments],
  );

  const activeScheduleMonth = useMemo(
    () => scheduleMonths.find((month) => month.key === selectedScheduleMonthKey) ?? scheduleMonths[0],
    [scheduleMonths, selectedScheduleMonthKey],
  );

  const scheduleMonthServices = useMemo(
    () =>
      activeScheduleMonth
        ? [...activeScheduleMonth.services].toSorted((left, right) =>
            worshipServiceChronologyKey(left).localeCompare(worshipServiceChronologyKey(right)),
          )
        : [],
    [activeScheduleMonth],
  );

  const firstUpcomingServiceIdInActiveMonth = useMemo(() => {
    const upcomingInMonth = scheduleMonthServices.filter((service) => service.serviceDate >= today);
    return upcomingInMonth[0]?.id ?? null;
  }, [scheduleMonthServices, today]);

  const activeDutiesMonth = useMemo(
    () => dutiesMonths.find((month) => month.key === selectedDutiesMonthKey) ?? dutiesMonths[0],
    [dutiesMonths, selectedDutiesMonthKey],
  );

  const dutiesInActiveMonth = useMemo(() => {
    if (!activeDutiesMonth) return [];
    return ownUpcoming
      .filter((item) => scheduleMonthKey(item.service.serviceDate) === activeDutiesMonth.key)
      .toSorted((left, right) =>
        worshipServiceChronologyKey(left.service).localeCompare(
          worshipServiceChronologyKey(right.service),
        ),
      );
  }, [activeDutiesMonth, ownUpcoming]);

  const firstUpcomingDutyAssignmentIdInActiveMonth = useMemo(() => {
    const upcomingInMonth = dutiesInActiveMonth.filter((item) => item.service.serviceDate >= today);
    return upcomingInMonth[0]?.assignment.id ?? null;
  }, [dutiesInActiveMonth, today]);

  function toggleDepartment(deptId: string) {
    setSelectedDepartmentIds((prev) => {
      const next = new Set(prev);
      if (next.has(deptId)) {
        next.delete(deptId);
      } else {
        next.add(deptId);
      }
      return next;
    });
  }

  function toggleAllDepartments() {
    setSelectedDepartmentIds((prev) => {
      if (prev.size === snapshot.departments.length) {
        return new Set();
      }
      return new Set(snapshot.departments.map((dept) => dept.id));
    });
  }

  const allDepartmentsSelected = selectedDepartmentIds.size === snapshot.departments.length;

  return (
    <div className={`${memberStyles.memberRoot} min-h-dvh bg-[#f5efe4] text-[#202b36] ${sharedChrome ? "pt-16" : ""}`}>
      {testMode ? (
        <div className="sticky top-0 z-50 flex min-h-11 items-center justify-between gap-3 bg-[#243746] px-4 py-2 text-sm text-white" role="status">
          <span><strong>Test mode</strong> · changes stay in this browser · {testPersona ?? "member"} view</span>
          <nav aria-label="Test personas" className="flex flex-wrap gap-2 text-xs">
            <a href="/worship-test?persona=member">Member</a>
            <a href="/worship-test?persona=presider">Presider</a>
            <a href="/worship-test?persona=coordinator&view=manage">Coordinator</a>
            <a href="/worship-test?persona=administrator&view=manage">Administrator</a>
          </nav>
          <button type="button" onClick={() => {
            clearWorshipPreviewStorage(window.localStorage);
            window.location.reload();
          }} className="underline">Reset preview data</button>
        </div>
      ) : null}
      <header className="border-b border-[#d8cdbc] bg-[#fffaf1]/95 px-4 py-3 backdrop-blur">
        <a href="#worship-member-content" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[100] focus:rounded-lg focus:bg-white focus:px-4 focus:py-3">
          Skip to Worship Duty
        </a>
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-2">
          <div className="flex min-w-0 shrink-0 items-center gap-2">
            <Link
              href="/"
              className="inline-flex min-h-11 min-w-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl px-2.5 text-xs font-semibold text-[#6f2638] hover:underline"
              aria-label="Back to LV Zion home"
            >
              <ArrowLeft className="size-4 shrink-0" aria-hidden="true" />
              <span>LV Zion</span>
            </Link>
            <h1 className="shrink-0 whitespace-nowrap text-lg font-semibold tracking-tight text-[#6f2638] sm:text-2xl">
              Worship Duty
            </h1>
          </div>
          <div className="flex min-h-11 min-w-0 shrink items-center gap-2 rounded-full border border-[#d8cdbc] bg-white px-3 py-1.5 text-sm font-semibold">
            <UserRound className="size-4 shrink-0" aria-hidden="true" />
            <span className="min-w-0 truncate">{displayName}</span>
          </div>
        </div>
      </header>

      <main id="worship-member-content" data-design-ready className="mx-auto max-w-3xl px-4 pb-28 pt-4 sm:px-6">
        {unavailable ? (
          <p role="alert" className="rounded-2xl border border-[#d6a89d] bg-[#fff5f1] p-4 text-sm font-medium text-[#782f2b]">
            The secure schedule is temporarily unavailable. Nothing was changed.
          </p>
        ) : null}
        {connected && !ownUpcoming.length ? (
          <p role="status" className="mb-4 rounded-2xl border border-[#b9cfbd] bg-[#eef7ee] p-4 text-sm font-medium text-[#315b48]">
            Your Worship Duty account is connected. Your coordinator has not published an assignment for you yet.
          </p>
        ) : null}

        {destination === "schedule" ? (
          <div className="space-y-4">
            {scheduleMonths.length > 1 ? (
              <MonthSwitcher
                months={scheduleMonths}
                selectedMonthKey={selectedScheduleMonthKey}
                onSelectMonth={setScheduleMonthKeyOverride}
                label="Schedule months"
              />
            ) : null}

            {snapshot.departments.length > 0 ? (
              <div
                className="flex items-center gap-1.5 overflow-x-auto py-1 [-webkit-overflow-scrolling:touch]"
                role="group"
                aria-label="Filter by department"
              >
                <button
                  type="button"
                  onClick={toggleAllDepartments}
                  aria-pressed={allDepartmentsSelected}
                  className={`inline-flex min-h-11 shrink-0 items-center justify-center rounded-xl px-3 text-xs font-semibold transition-colors ${
                    allDepartmentsSelected
                      ? "bg-[#243746] text-white"
                      : "border border-[#d8cdbc] bg-white text-[#4f5961] hover:bg-[#f5efe4]"
                  }`}
                >
                  All departments
                </button>
                {orderedDepartments.map((department) => {
                  const isSelected = selectedDepartmentIds.has(department.id);
                  return (
                    <button
                      key={department.id}
                      type="button"
                      onClick={() => toggleDepartment(department.id)}
                      aria-pressed={isSelected}
                      className={`inline-flex min-h-11 shrink-0 items-center justify-center rounded-xl px-3 text-xs font-semibold transition-colors ${
                        isSelected
                          ? "bg-[#6f2638] text-white"
                          : "border border-[#d8cdbc] bg-white text-[#4f5961] hover:bg-[#f5efe4]"
                      }`}
                    >
                      {department.name}
                    </button>
                  );
                })}
              </div>
            ) : null}

            {scheduleMonthServices.length === 0 ? (
              <p className="rounded-2xl border border-[#dfd2bf] bg-white/80 p-4 text-sm text-[#5e6670]">
                No services published for this month.
              </p>
            ) : (
              <div className="space-y-4">
                {scheduleMonthServices.map((service) => {
                  const isUpcomingTarget = service.id === firstUpcomingServiceIdInActiveMonth;
                  const ownServiceDuties = service.assignments.filter((assignment) => assignment.isOwnDuty);
                  const isServing = ownServiceDuties.length > 0;
                  const isServicePast = worshipServiceChronologyKey(service) < nowChronologyKey;

                  const rawServiceDepartments = [...new Map(
                    service.assignments.map((assignment) => [
                      assignment.departmentId,
                      {
                        id: assignment.departmentId,
                        name: assignment.departmentName,
                        assignments: service.assignments.filter(
                          (candidate) => candidate.departmentId === assignment.departmentId,
                        ),
                      },
                    ]),
                  ).values()];

                  const filteredDepartments = rawServiceDepartments
                    .map((dept) => {
                      const isDeptSelected = selectedDepartmentIds.has(dept.id);
                      if (isDeptSelected) {
                        return dept;
                      }
                      const ownAssignmentsInDept = dept.assignments.filter((assignment) => assignment.isOwnDuty);
                      if (ownAssignmentsInDept.length > 0) {
                        return {
                          ...dept,
                          assignments: ownAssignmentsInDept,
                        };
                      }
                      return null;
                    })
                    .filter((dept): dept is NonNullable<typeof dept> => dept !== null)
                    .sort((left, right) => {
                      const leftRelevant = left.assignments.some((assignment) => assignment.isOwnDuty);
                      const rightRelevant = right.assignments.some((assignment) => assignment.isOwnDuty);
                      if (leftRelevant !== rightRelevant) return leftRelevant ? -1 : 1;
                      return (
                        (departmentOrder.get(left.id) ?? 999) -
                        (departmentOrder.get(right.id) ?? 999)
                      );
                    });

                  const hasVisibleBody = ownServiceDuties.length > 0 || filteredDepartments.length > 0;

                  return (
                    <section
                      key={service.id}
                      ref={isUpcomingTarget ? upcomingScheduleTargetRef : undefined}
                      className="rounded-2xl border border-[#dfd2bf] bg-white/80 p-4 shadow-sm"
                    >
                      <div
                        className={`flex flex-wrap items-center justify-between gap-x-2 gap-y-1 ${
                          hasVisibleBody ? "border-b border-[#dfd2bf] pb-3" : ""
                        }`}
                      >
                        <div className="flex min-w-0 flex-auto items-baseline gap-x-2">
                          <h2 className="shrink-0 text-base font-semibold text-[#243746]">
                            {serviceDate(service.serviceDate, {
                              weekday: "short",
                              month: "short",
                              day: "numeric",
                            })}
                          </h2>
                          <span className="min-w-0 flex-1 truncate text-sm font-medium text-[#5e6670]">{service.name}</span>
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          <ServicePeriodBadge localStartTime={service.localStartTime} />
                          <span
                            className="inline-flex items-center gap-1 text-xs font-semibold text-[#8a6430]"
                            aria-label={`${service.assignments.length} assignments`}
                          >
                            <UsersRound className="size-3.5 shrink-0" aria-hidden="true" />
                            {service.assignments.length}
                          </span>
                          {isServing ? (
                            <span className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-[#e7efe7] px-3 py-1 text-xs font-semibold text-[#315b48]">
                              <CheckCircle2 className="size-3.5" aria-hidden="true" />
                              <span>Serving</span>
                            </span>
                          ) : null}
                        </div>
                      </div>

                      {ownServiceDuties.length > 0 ? (
                        <div className="mt-3 space-y-1.5">
                          {ownServiceDuties.map((assignment) => (
                            <button
                              key={assignment.id}
                              type="button"
                              onClick={() => openDuty(service, assignment)}
                              className="flex min-h-11 w-full items-center justify-between gap-2 rounded-xl bg-[#6f2638] px-3.5 py-2 text-left text-white"
                            >
                              <span className="truncate text-sm font-semibold">
                                Your duty: {assignment.roleName}
                              </span>
                              <span className="shrink-0 text-xs text-white/80">View details</span>
                            </button>
                          ))}
                        </div>
                      ) : null}

                      {filteredDepartments.length > 0 ? (
                        <div className="mt-3 space-y-1.5">
                          {filteredDepartments.map((department) => {
                            const relevant = department.assignments.some((assignment) => assignment.isOwnDuty);
                            // Everything stays visible while the service is still upcoming;
                            // once it has passed, only the member's own department stays open.
                            const departmentOpen = relevant || !isServicePast;
                            return (
                              <details
                                key={department.id}
                                open={departmentOpen}
                                className="group rounded-xl border border-[#ddd3c5] bg-[#fffdf8]"
                              >
                                <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 px-3 py-2 text-sm font-semibold">
                                  <span>
                                    {department.name}{" "}
                                    <small className="ml-1 font-normal text-[#74706a]">
                                      {department.assignments.length}
                                    </small>
                                  </span>
                                  <ChevronDown className="size-4 shrink-0 transition-transform group-open:rotate-180" aria-hidden="true" />
                                </summary>
                                <div className="border-t border-[#e8dfd3] px-3 py-1">
                                  {department.assignments.map((assignment) => (
                                    <div
                                      key={assignment.id}
                                      className="flex min-h-11 items-center justify-between gap-3 border-b border-[#eee7dc] py-1 text-sm last:border-0"
                                    >
                                      <strong className="truncate font-medium">{assignment.roleName}</strong>
                                      <span className={`shrink-0 text-right ${assignment.isOwnDuty ? "font-semibold text-[#6f2638]" : "text-[#4f5961]"}`}>
                                        {assignment.memberDisplayName}{assignment.isOwnDuty ? " · You" : ""}
                                      </span>
                                    </div>
                                  ))}
                                </div>
                              </details>
                            );
                          })}
                        </div>
                      ) : null}
                    </section>
                  );
                })}
              </div>
            )}
          </div>
        ) : null}

        {destination === "duties" ? (
          <div className="space-y-4">
            <h2 className="text-xl font-semibold tracking-tight text-[#243746]">My Duties</h2>

            {dutiesMonths.length > 1 ? (
              <MonthSwitcher
                months={dutiesMonths}
                selectedMonthKey={selectedDutiesMonthKey}
                onSelectMonth={setDutiesMonthKeyOverride}
                label="Duty months"
              />
            ) : null}

            {dutiesInActiveMonth.length ? (
              <div className="space-y-2">
                {dutiesInActiveMonth.map(({ service, assignment }) => {
                  const isUpcomingTarget = assignment.id === firstUpcomingDutyAssignmentIdInActiveMonth;
                  return (
                    <button
                      key={assignment.id}
                      ref={isUpcomingTarget ? upcomingDutyTargetRef : undefined}
                      type="button"
                      onClick={() => openDuty(service, assignment)}
                      className="flex min-h-11 w-full items-center justify-between gap-3 rounded-xl border border-[#dfd2bf] bg-[#fffaf1] px-3.5 py-2 text-left shadow-sm hover:bg-white"
                    >
                      <div className="flex min-w-0 items-baseline gap-2">
                        <span className="shrink-0 text-xs font-bold uppercase tracking-wider text-[#8a6430]">
                          {serviceDate(service.serviceDate, { month: "short", day: "numeric" })}
                        </span>
                        <strong className="truncate text-sm font-semibold text-[#6f2638]">
                          {assignment.roleName}
                        </strong>
                        <span className="hidden truncate text-xs text-[#5e6670] sm:inline">
                          {assignment.departmentName}
                        </span>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <ServicePeriodBadge localStartTime={service.localStartTime} />
                        <ListChecks className="size-4 text-[#8a6430]" aria-hidden="true" />
                      </div>
                    </button>
                  );
                })}
              </div>
            ) : (
              <p className="rounded-2xl border border-[#dfd2bf] bg-white/80 p-4 text-sm text-[#5e6670]">
                {ownUpcoming.length === 0
                  ? "You have no upcoming published duties."
                  : "You have no duties in this month."}
              </p>
            )}

            <details className="rounded-2xl border border-[#dfd2bf] bg-white/70">
              <summary className="flex min-h-11 cursor-pointer items-center px-4 py-2 text-sm font-semibold">
                Past 12 months · {ownPast.length}
              </summary>
              <div className="border-t border-[#dfd2bf] px-4 py-1">
                {ownPast.map(({ service, assignment }) => (
                  <div key={assignment.id} className="flex min-h-11 items-center justify-between gap-2 border-b border-[#e7dfd5] py-1 text-sm last:border-0">
                    <strong className="truncate">{assignment.roleName}</strong>
                    <span className="shrink-0 text-xs text-[#5e6670]">{serviceLabel(service)} · {service.name}</span>
                  </div>
                ))}
                {!ownPast.length ? <p className="py-2 text-sm text-[#5e6670]">No past duties in this period.</p> : null}
              </div>
            </details>
          </div>
        ) : null}

        {destination === "more" ? (
          <div className="space-y-4">
            <h2 className="text-xl font-semibold tracking-tight text-[#243746]">More</h2>
            {supportMode ? (
              <div className="space-y-1">
                <button type="button" disabled aria-disabled="true" className="flex min-h-14 w-full cursor-not-allowed items-center gap-3 rounded-2xl border border-[#dfd2bf] bg-[#fffaf1] px-4 text-left font-semibold opacity-60">
                  <CalendarDays className="size-5 text-[#6f2638]" />Unavailable dates
                </button>
                <p className="px-2 text-xs font-bold text-[#27665d]" role="status">Read-only in support mode</p>
              </div>
            ) : (
              <button type="button" onClick={() => setAvailabilityOpen(true)} className="flex min-h-14 w-full items-center gap-3 rounded-2xl border border-[#dfd2bf] bg-[#fffaf1] px-4 text-left font-semibold">
                <CalendarDays className="size-5 text-[#6f2638]" />Unavailable dates
              </button>
            )}
            <section className="rounded-2xl border border-[#dfd2bf] bg-[#fffaf1] p-4">
              <div className="mb-3 flex items-center gap-2 font-semibold">
                <Bell className="size-5 text-[#6f2638]" />Alerts, calendar, and offline
              </div>
              <WorshipNotificationControl localOnly={testMode || supportMode} offlineDuties={offlineDuties} />
            </section>
          </div>
        ) : null}

        {destination === "songs" && canOpenSongs ? (
          <WorshipNewSongPanel
            initialServiceId={songPlannerServiceId}
            localOnly={songLocalOnly || testMode}
            localCanEdit={Boolean(songAccess?.canEdit)}
            localCanAdminister={Boolean(songAccess?.canAdminister)}
            onClose={() => {
              setSongPlannerServiceId(null);
              setDestination("duties");
            }}
          />
        ) : null}
      </main>

      {detail ? (
        <div className="fixed inset-0 z-[90] grid place-items-end bg-[#17212a]/45 p-3 sm:place-items-center" role="dialog" aria-modal="true" aria-labelledby="duty-detail-title">
          <section className="max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-[28px] bg-[#fffaf1] p-4 shadow-2xl sm:p-6">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-xs font-semibold text-[#8a6430]">{detail.assignment.departmentName}</p>
                <h2 id="duty-detail-title" className="mt-0.5 text-xl font-semibold text-[#6f2638] sm:text-2xl">{detail.assignment.roleName}</h2>
              </div>
              <button type="button" onClick={() => setDetail(null)} className="grid size-11 place-items-center rounded-xl border border-[#d8cdbc] bg-white" aria-label="Close duty detail">
                <X className="size-5" />
              </button>
            </div>
            <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl bg-white/80 px-3.5 py-2.5 text-xs sm:text-sm">
              <span className="inline-flex items-center gap-1.5">
                <CalendarDays className="size-4 shrink-0 text-[#8a6430]" aria-hidden="true" />
                <span>{serviceDate(detail.service.serviceDate, { weekday: "short", month: "short", day: "numeric", year: "numeric" })}</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Clock3 className="size-4 shrink-0 text-[#8a6430]" aria-hidden="true" />
                <span>{displayTime(detail.service.localStartTime)}</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <CheckCircle2 className="size-4 shrink-0 text-[#315b48]" aria-hidden="true" />
                <span>{detail.assignment.seenAt || seenIds.has(detail.assignment.id) ? "Seen" : "Recording Seen..."}</span>
              </span>
            </div>
            {detail.assignment.guidance ? (
              <div className="mt-3 rounded-xl border border-[#dfd2bf] p-3 text-sm">
                <h3 className="font-semibold text-[#243746]">Guidance</h3>
                <p className="mt-1 text-sm leading-6 text-[#4f5961]">{detail.assignment.guidance}</p>
              </div>
            ) : null}
            {detail.assignment.resource ? (
              <a href={detail.assignment.resource.url} target="_blank" rel="noreferrer" className="mt-3 flex min-h-11 items-center justify-between rounded-xl border border-[#b99656] bg-[#fff4d8] px-3.5 text-sm font-semibold text-[#624817]">
                <span>{detail.assignment.resource.label}</span>
                <ExternalLink className="size-4" />
              </a>
            ) : null}
            {detail.assignment.isPresider && canOpenSongs ? (
              <button type="button" onClick={() => { setSongPlannerServiceId(detail.service.id); setDetail(null); setDestination("songs"); }} className="mt-3 flex min-h-11 w-full items-center justify-between rounded-xl bg-[#243746] px-3.5 text-sm font-semibold text-white">
                <span>Open Songs</span>
                <Music2 className="size-4" aria-hidden="true" />
              </button>
            ) : null}
            {supportMode ? (
              <div className="mt-3 space-y-2">
                <p className="rounded-xl border border-[#bcd8d1] bg-[#e5eee9] p-2.5 text-xs font-bold text-[#27665d]" role="status">
                  Read-only in support mode
                </p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled
                    aria-disabled="true"
                    className="flex min-h-11 items-center gap-2 rounded-xl bg-[#dfd7cc] px-3.5 text-xs font-semibold text-[#7d756b] cursor-not-allowed"
                  >
                    Acknowledge
                  </button>
                  <button
                    type="button"
                    disabled
                    aria-disabled="true"
                    className="flex min-h-11 items-center gap-2 rounded-xl border border-[#dfd7cc] px-3.5 text-xs font-semibold text-[#7d756b] cursor-not-allowed"
                  >
                    Request change
                  </button>
                </div>
              </div>
            ) : (
              <div className="mt-3">
                <MemberDutyActions assignmentId={detail.assignment.id} acknowledgedAt={detail.assignment.acknowledgedAt} confirmedAt={detail.assignment.confirmedAt} state={detail.assignment.state} changeRequestedByMember={detail.assignment.changeRequestedByMember} localOnly={testMode} />
              </div>
            )}
          </section>
        </div>
      ) : null}

      {availabilityOpen ? <WorshipAvailabilityPanel rosterEntries={snapshot.ownRosterEntries} overrideOptions={snapshot.unavailabilityOverrideOptions} localOnly={testMode} onClose={() => setAvailabilityOpen(false)} /> : null}
      <SupportButton context="worship" localOnly={testMode} localOutcome={supportPreviewOutcome} />
      <nav aria-label="Worship Duty" className="fixed inset-x-0 bottom-0 z-50 border-t border-[#d5cab9] bg-[#fffaf1]/95 px-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-2 backdrop-blur">
        <div className={`mx-auto grid max-w-md ${effectiveCanManage && canOpenSongs ? "grid-cols-5" : effectiveCanManage || canOpenSongs ? "grid-cols-4" : "grid-cols-3"} gap-1`}>
          {([
            ["schedule", "Schedule", CalendarDays],
            ["duties", "My Duties", ListChecks],
            ...(canOpenSongs ? [["songs", "Songs", Music2] as const] : []),
            ["more", "More", MoreHorizontal],
          ] as const).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              onClick={() => { setDestination(id); setDetail(null); }}
              aria-current={destination === id ? "page" : undefined}
              className={`flex min-h-14 flex-col items-center justify-center gap-1 rounded-xl text-xs font-semibold ${destination === id ? "bg-[#6f2638] text-white" : "text-[#4f5961]"}`}
            >
              <Icon className="size-5" aria-hidden="true" />
              <span>{label}</span>
            </button>
          ))}
          {effectiveCanManage ? (
            <a
              href={testMode ? `/worship-test?view=manage&persona=${testPersona ?? "coordinator"}` : "/worship?view=manage"}
              className="flex min-h-14 flex-col items-center justify-center gap-1 rounded-xl text-xs font-semibold text-[#4f5961]"
            >
              <UsersRound className="size-5" aria-hidden="true" />
              <span>Manage</span>
            </a>
          ) : null}
        </div>
      </nav>
    </div>
  );
}
