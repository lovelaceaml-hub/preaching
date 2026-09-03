"use client";

import {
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
import { fetchSupportSessionContext } from "@/lib/partner/support-mode-client";
import type {
  WorshipAppSnapshot,
  WorshipPublishedService,
  WorshipScheduleAssignment,
} from "@/lib/worship/types";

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

function serviceLabel(service: WorshipPublishedService): string {
  return `${serviceDate(service.serviceDate, {
    weekday: "short",
    month: "short",
    day: "numeric",
  })} · ${displayTime(service.localStartTime)}`;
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
  const [songPlannerServiceId, setSongPlannerServiceId] = useState<string | null>(null);
  const canOpenSongs = !supportMode && songPlannerAvailable && Boolean(songAccess?.canView);
  const effectiveCanManage = !supportMode && canManage;
  const upcomingServices = useMemo(
    () =>
      snapshot.services
        .filter((service) => service.serviceDate >= today)
        .toSorted((left, right) =>
          worshipServiceChronologyKey(left).localeCompare(
            worshipServiceChronologyKey(right),
          ),
        ),
    [snapshot.services, today],
  );
  const pastServices = useMemo(
    () =>
      snapshot.services
        .filter((service) => service.serviceDate < today)
        .toSorted((left, right) =>
          worshipServiceChronologyKey(left).localeCompare(
            worshipServiceChronologyKey(right),
          ),
        ),
    [snapshot.services, today],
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
  const [destination, setDestination] = useState<Destination>(
    connected && ownUpcoming.length ? "duties" : "schedule",
  );
  const [selectedServiceId, setSelectedServiceId] = useState(
    upcomingServices[0]?.id ?? snapshot.services.at(-1)?.id ?? "",
  );
  const [detail, setDetail] = useState<{
    service: WorshipPublishedService;
    assignment: WorshipScheduleAssignment;
  } | null>(null);
  const [seenIds, setSeenIds] = useState<Set<string>>(new Set());
  const [availabilityOpen, setAvailabilityOpen] = useState(false);
  const selectedService =
    upcomingServices.find((service) => service.id === selectedServiceId) ??
    upcomingServices[0] ??
    null;

  useEffect(() => {
    const saved = window.sessionStorage.getItem("lvzion:worship:selected-service");
    if (saved && upcomingServices.some((service) => service.id === saved)) {
      const timer = window.setTimeout(() => setSelectedServiceId(saved), 0);
      return () => window.clearTimeout(timer);
    }
  }, [upcomingServices]);

  useEffect(() => {
    if (selectedServiceId) {
      window.sessionStorage.setItem("lvzion:worship:selected-service", selectedServiceId);
    }
  }, [selectedServiceId]);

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

  const selectedOwn =
    selectedService?.assignments.filter((assignment) => assignment.isOwnDuty) ?? [];
  const nextLaterDuty = ownUpcoming.find(
    ({ service }) =>
      selectedService &&
      worshipServiceChronologyKey(service) >
        worshipServiceChronologyKey(selectedService),
  );
  const departmentOrder = new Map(
    snapshot.departments.map((department, index) => [department.id, index]),
  );
  const departments = selectedService
    ? [...new Map(
        selectedService.assignments.map((assignment) => [
          assignment.departmentId,
          {
            id: assignment.departmentId,
            name: assignment.departmentName,
            assignments: selectedService.assignments.filter(
              (candidate) => candidate.departmentId === assignment.departmentId,
            ),
          },
        ]),
      ).values()].sort(
        (left, right) => {
          const leftRelevant = left.assignments.some((assignment) => assignment.isOwnDuty);
          const rightRelevant = right.assignments.some((assignment) => assignment.isOwnDuty);
          if (leftRelevant !== rightRelevant) return leftRelevant ? -1 : 1;
          return (
            (departmentOrder.get(left.id) ?? 999) -
            (departmentOrder.get(right.id) ?? 999)
          );
        },
      )
    : [];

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
      <header className="border-b border-[#d8cdbc] bg-[#fffaf1]/95 px-4 py-4 backdrop-blur">
        <a href="#worship-member-content" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[100] focus:rounded-lg focus:bg-white focus:px-4 focus:py-3">
          Skip to Worship Duty
        </a>
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#8a6430]">LV Zion</p>
            <h1 className="text-2xl font-semibold tracking-tight text-[#6f2638]">Worship Duty</h1>
          </div>
          <div className="flex items-center gap-2 rounded-full border border-[#d8cdbc] bg-white px-3 py-2 text-sm font-semibold">
            <UserRound className="size-4" aria-hidden="true" />
            <span className="max-w-40 truncate">{displayName}</span>
          </div>
        </div>
      </header>

      <main id="worship-member-content" data-design-ready className="mx-auto max-w-3xl px-4 pb-28 pt-5 sm:px-6">
        {unavailable ? (
          <p role="alert" className="rounded-2xl border border-[#d6a89d] bg-[#fff5f1] p-4 text-sm font-medium text-[#782f2b]">
            The secure schedule is temporarily unavailable. Nothing was changed.
          </p>
        ) : null}
        {connected && !ownUpcoming.length ? (
          <p role="status" className="mb-5 rounded-2xl border border-[#b9cfbd] bg-[#eef7ee] p-4 text-sm font-medium text-[#315b48]">
            Your Worship Duty account is connected. Your coordinator has not published an assignment for you yet.
          </p>
        ) : null}

        {destination === "schedule" ? (
          <div className="space-y-5">
            <section className="rounded-[28px] border border-[#dfd2bf] bg-[#fffaf1] p-5 shadow-[0_12px_35px_rgba(68,49,28,0.08)] sm:p-7">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <p className="text-sm font-semibold text-[#8a6430]">Next church service</p>
                  <h2 className="mt-1 text-3xl font-semibold tracking-tight text-[#243746]">
                    {selectedService ? serviceDate(selectedService.serviceDate, { weekday: "long", month: "long", day: "numeric" }) : "No service published"}
                  </h2>
                  {selectedService ? <p className="mt-2 text-base text-[#5e6670]">{selectedService.name} · {displayTime(selectedService.localStartTime)}</p> : null}
                </div>
                {selectedOwn.length ? (
                  <span className="inline-flex items-center gap-2 rounded-full bg-[#e7efe7] px-3 py-2 text-sm font-semibold text-[#315b48]">
                    <CheckCircle2 className="size-4" aria-hidden="true" />You are serving
                  </span>
                ) : null}
              </div>
              {!selectedOwn.length && nextLaterDuty ? (
                <button type="button" onClick={() => { setDestination("duties"); openDuty(nextLaterDuty.service, nextLaterDuty.assignment); }} className="mt-5 w-full rounded-2xl border border-[#dfc89e] bg-[#fff4d8] px-4 py-3 text-left text-sm text-[#624817]">
                  Your next duty is later: <strong>{serviceLabel(nextLaterDuty.service)} · {nextLaterDuty.assignment.roleName}</strong>
                </button>
              ) : null}
              {upcomingServices.length > 1 ? (
                <label className="mt-5 block text-sm font-semibold text-[#4d5660]">
                  View another service
                  <select value={selectedService?.id ?? ""} onChange={(event) => setSelectedServiceId(event.target.value)} className="mt-2 min-h-12 w-full rounded-xl border border-[#d8cdbc] bg-white px-3 text-base">
                    {upcomingServices.map((service) => <option key={service.id} value={service.id}>{serviceLabel(service)} · {service.name}</option>)}
                  </select>
                </label>
              ) : null}
            </section>

            {selectedService ? (
              <section className="rounded-[24px] border border-[#dfd2bf] bg-white/80 p-4 sm:p-6">
                <div className="flex items-center justify-between gap-4">
                  <div><p className="text-sm font-semibold text-[#8a6430]">Service team</p><h2 className="mt-1 text-xl font-semibold">{selectedService.assignments.length} published assignments</h2></div>
                  <UsersRound className="size-6 text-[#6f2638]" aria-hidden="true" />
                </div>
                {selectedOwn.length ? (
                  <div className="mt-4 space-y-2">
                    {selectedOwn.map((assignment) => (
                      <button key={assignment.id} type="button" onClick={() => openDuty(selectedService, assignment)} className="flex min-h-14 w-full items-center justify-between gap-3 rounded-2xl bg-[#6f2638] px-4 py-3 text-left text-white">
                        <span><small className="block text-white/75">Your duty</small><strong>{assignment.roleName}</strong></span>
                        <span className="text-sm">View details</span>
                      </button>
                    ))}
                  </div>
                ) : null}
                <div className="mt-5 space-y-2">
                  {departments.map((department) => {
                    const relevant = department.assignments.some((assignment) => assignment.isOwnDuty);
                    return (
                      <details key={department.id} open={relevant} className="group rounded-2xl border border-[#ddd3c5] bg-[#fffdf8]">
                        <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 font-semibold">
                          <span>{department.name} <small className="ml-1 font-normal text-[#74706a]">{department.assignments.length}</small></span>
                          <ChevronDown className="size-4 transition-transform group-open:rotate-180" aria-hidden="true" />
                        </summary>
                        <div className="border-t border-[#e8dfd3] px-4 py-2">
                          {department.assignments.map((assignment) => (
                            <div key={assignment.id} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-3 border-b border-[#eee7dc] py-3 text-sm last:border-0">
                              <strong>{assignment.roleName}</strong>
                              <span className={assignment.isOwnDuty ? "font-semibold text-[#6f2638]" : "text-[#4f5961]"}>{assignment.memberDisplayName}{assignment.isOwnDuty ? " · You" : ""}</span>
                            </div>
                          ))}
                        </div>
                      </details>
                    );
                  })}
                </div>
              </section>
            ) : null}
          </div>
        ) : null}

        {destination === "duties" ? (
          <div className="space-y-5">
            <section><p className="text-sm font-semibold text-[#8a6430]">Personal schedule</p><h2 className="mt-1 text-3xl font-semibold">My Duties</h2><p className="mt-2 text-sm text-[#5e6670]">Alerts and calendar status · manage in More</p></section>
            {ownUpcoming.length ? ownUpcoming.map(({ service, assignment }) => (
              <button key={assignment.id} type="button" onClick={() => openDuty(service, assignment)} className="flex w-full items-center gap-4 rounded-[22px] border border-[#dfd2bf] bg-[#fffaf1] p-4 text-left shadow-sm">
                <span className="grid min-w-14 place-items-center rounded-2xl bg-[#243746] px-2 py-3 text-white"><small>{serviceDate(service.serviceDate, { month: "short" }).toUpperCase()}</small><strong className="text-xl">{serviceDate(service.serviceDate, { day: "numeric" })}</strong></span>
                <span className="min-w-0 flex-1"><small className="text-[#777067]">{service.name} · {displayTime(service.localStartTime)}</small><strong className="mt-1 block text-lg text-[#6f2638]">{assignment.roleName}</strong><span className="text-sm text-[#5e6670]">{assignment.departmentName}</span></span>
                <ListChecks className="size-5 shrink-0 text-[#8a6430]" aria-hidden="true" />
              </button>
            )) : <p className="rounded-2xl border border-[#dfd2bf] bg-white/80 p-5">You have no upcoming published duties.</p>}
            <details className="rounded-2xl border border-[#dfd2bf] bg-white/70">
              <summary className="cursor-pointer px-4 py-4 font-semibold">Past 12 months · {ownPast.length}</summary>
              <div className="border-t border-[#dfd2bf] px-4 py-2">
                {ownPast.map(({ service, assignment }) => <div key={assignment.id} className="border-b border-[#e7dfd5] py-3 last:border-0"><strong>{assignment.roleName}</strong><p className="text-sm text-[#5e6670]">{serviceLabel(service)} · {service.name}</p></div>)}
                {!ownPast.length ? <p className="py-3 text-sm text-[#5e6670]">No past duties in this period.</p> : null}
              </div>
            </details>
          </div>
        ) : null}

        {destination === "more" ? (
          <div className="space-y-5">
            <section><p className="text-sm font-semibold text-[#8a6430]">Personal settings</p><h2 className="mt-1 text-3xl font-semibold">More</h2></section>
            {supportMode ? (
              <div className="space-y-1">
                <button type="button" disabled aria-disabled="true" className="flex min-h-16 w-full cursor-not-allowed items-center gap-3 rounded-2xl border border-[#dfd2bf] bg-[#fffaf1] px-4 text-left font-semibold opacity-60">
                  <CalendarDays className="size-5 text-[#6f2638]" />Unavailable dates
                </button>
                <p className="px-2 text-xs font-bold text-[#27665d]" role="status">Read-only in support mode</p>
              </div>
            ) : (
              <button type="button" onClick={() => setAvailabilityOpen(true)} className="flex min-h-16 w-full items-center gap-3 rounded-2xl border border-[#dfd2bf] bg-[#fffaf1] px-4 text-left font-semibold">
                <CalendarDays className="size-5 text-[#6f2638]" />Unavailable dates
              </button>
            )}
            <section className="rounded-2xl border border-[#dfd2bf] bg-[#fffaf1] p-4"><div className="mb-3 flex items-center gap-2 font-semibold"><Bell className="size-5 text-[#6f2638]" />Alerts, calendar, and offline</div><WorshipNotificationControl localOnly={testMode || supportMode} offlineDuties={offlineDuties} /></section>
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
          <section className="max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-[28px] bg-[#fffaf1] p-5 shadow-2xl sm:p-7">
            <div className="flex items-start justify-between gap-4"><div><p className="text-sm font-semibold text-[#8a6430]">{detail.assignment.departmentName}</p><h2 id="duty-detail-title" className="mt-1 text-2xl font-semibold text-[#6f2638]">{detail.assignment.roleName}</h2></div><button type="button" onClick={() => setDetail(null)} className="grid size-11 place-items-center rounded-xl border border-[#d8cdbc] bg-white" aria-label="Close duty detail"><X className="size-5" /></button></div>
            <div className="mt-5 grid gap-3 rounded-2xl bg-white/80 p-4 text-sm"><span className="flex items-center gap-2"><CalendarDays className="size-4" />{serviceDate(detail.service.serviceDate, { weekday: "long", month: "long", day: "numeric", year: "numeric" })}</span><span className="flex items-center gap-2"><Clock3 className="size-4" />{displayTime(detail.service.localStartTime)}</span><span className="flex items-center gap-2"><CheckCircle2 className="size-4" />{detail.assignment.seenAt || seenIds.has(detail.assignment.id) ? "Seen" : "Recording Seen…"}</span></div>
            {detail.assignment.guidance ? <div className="mt-4 rounded-2xl border border-[#dfd2bf] p-4"><h3 className="font-semibold">Guidance</h3><p className="mt-2 text-sm leading-6 text-[#4f5961]">{detail.assignment.guidance}</p></div> : null}
            {detail.assignment.resource ? <a href={detail.assignment.resource.url} target="_blank" rel="noreferrer" className="mt-4 flex min-h-12 items-center justify-between rounded-xl border border-[#b99656] bg-[#fff4d8] px-4 font-semibold text-[#624817]">{detail.assignment.resource.label}<ExternalLink className="size-4" /></a> : null}
            {detail.assignment.isPresider && canOpenSongs ? (
              <button type="button" onClick={() => { setSongPlannerServiceId(detail.service.id); setDetail(null); setDestination("songs"); }} className="mt-4 flex min-h-12 w-full items-center justify-between rounded-xl bg-[#243746] px-4 font-semibold text-white">
                Open Songs <Music2 className="size-4" aria-hidden="true" />
              </button>
            ) : null}
            {supportMode ? (
              <div className="mt-4 space-y-2">
                <p className="rounded-xl border border-[#bcd8d1] bg-[#e5eee9] p-3 text-xs font-bold text-[#27665d]" role="status">
                  Read-only in support mode
                </p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled
                    aria-disabled="true"
                    className="flex min-h-12 items-center gap-2 rounded-xl bg-[#dfd7cc] px-4 text-sm font-semibold text-[#7d756b] cursor-not-allowed"
                  >
                    Acknowledge
                  </button>
                  <button
                    type="button"
                    disabled
                    aria-disabled="true"
                    className="flex min-h-12 items-center gap-2 rounded-xl border border-[#dfd7cc] px-4 text-sm font-semibold text-[#7d756b] cursor-not-allowed"
                  >
                    Request change
                  </button>
                </div>
              </div>
            ) : (
              <MemberDutyActions assignmentId={detail.assignment.id} acknowledgedAt={detail.assignment.acknowledgedAt} confirmedAt={detail.assignment.confirmedAt} state={detail.assignment.state} changeRequestedByMember={detail.assignment.changeRequestedByMember} localOnly={testMode} />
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
          ] as const).map(([id, label, Icon]) => <button key={id} type="button" onClick={() => { setDestination(id); setDetail(null); }} aria-current={destination === id ? "page" : undefined} className={`flex min-h-14 flex-col items-center justify-center gap-1 rounded-xl text-xs font-semibold ${destination === id ? "bg-[#6f2638] text-white" : "text-[#4f5961]"}`}><Icon className="size-5" aria-hidden="true" />{label}</button>)}
          {effectiveCanManage ? <a href={testMode ? `/worship-test?view=manage&persona=${testPersona ?? "coordinator"}` : "/worship?view=manage"} className="flex min-h-14 flex-col items-center justify-center gap-1 rounded-xl text-xs font-semibold text-[#4f5961]"><UsersRound className="size-5" aria-hidden="true" />Manage</a> : null}
        </div>
      </nav>
    </div>
  );
}
