"use client";

import { ArrowRight, LoaderCircle, RefreshCw, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";

import { partnerFetch } from "@/lib/partner/client-http";
import {
  assignmentsForWorshipDepartment,
  groupedWorshipSchedule,
  managedWorshipDepartments,
  servicesForWorshipMonth,
} from "@/lib/worship/coordinator-overview";
import { initialScheduleMonthKey } from "@/lib/worship/schedule-months";
import type { WorshipReadinessStatus } from "@/lib/worship/coordinator-readiness";
import type { WorshipAppSnapshot } from "@/lib/worship/types";

type Readiness = { departments: Array<{
  departmentId: string; departmentName: string; status: WorshipReadinessStatus;
  services: Array<{ serviceId: string; serviceName: string; serviceDate: string;
    localStartTime: string; status: WorshipReadinessStatus; gapCount: number;
    unlinkedCount: number; seenCount: number; confirmedCount: number;
    requestCount: number; }>;
}> };

const labels: Record<WorshipReadinessStatus, string> = {
  requests_waiting: "Requests waiting", needs_assignments: "Needs assignments",
  draft_changes: "Draft changes", ready_to_publish: "Ready to publish",
  published: "Published",
};

function serviceDateLabel(value: string): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles",
    weekday: "long",
    month: "long",
    day: "numeric",
  }).format(new Date(`${value}T12:00:00-07:00`));
}

function displayTime(value: string): string {
  const [hours = "0", minutes = "00"] = value.split(":");
  const hour = Number(hours);
  return `${hour % 12 || 12}:${minutes} ${hour >= 12 ? "PM" : "AM"}`;
}

export function WorshipCoordinatorReadiness({
  onClose,
  snapshot,
}: {
  onClose: () => void;
  snapshot: WorshipAppSnapshot;
}) {
  const [data, setData] = useState<Readiness | null>(null);
  const [error, setError] = useState("");
  const managedDepartments = useMemo(
    () => managedWorshipDepartments(snapshot),
    [snapshot],
  );
  const months = useMemo(() => groupedWorshipSchedule(snapshot), [snapshot]);
  const [selectedMonthKey, setSelectedMonthKey] = useState(() =>
    initialScheduleMonthKey(months.map((month) => month.key)),
  );
  const activeMonthKey = months.some((month) => month.key === selectedMonthKey)
    ? selectedMonthKey
    : months[0]?.key ?? "";
  const selectedMonth = months.find((month) => month.key === activeMonthKey) ?? months[0];
  const selectedServices = selectedMonth
    ? servicesForWorshipMonth(snapshot, selectedMonth.key)
    : [];

  const load = useCallback(async () => {
    setError("");
    try { setData(await partnerFetch<Readiness>("/api/worship/readiness")); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Readiness could not be loaded."); }
  }, []);
  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);
  return <div className="fixed inset-0 z-[120] overflow-y-auto bg-[#f5efe4] px-4 py-5 text-[#202b36] sm:px-7">
    <div className="mx-auto max-w-6xl">
      <header className="flex items-start justify-between gap-4 border-b border-[#d8cdbc] pb-5">
        <div>
          <p className="text-sm font-semibold text-[#8a6430]">All managed departments</p>
          <h2 className="mt-1 text-3xl font-semibold text-[#6f2638]">Worship readiness</h2>
          <p className="mt-2 text-sm text-[#56616a]">See the whole selected month, then open one department’s workspace when you need to edit it.</p>
        </div>
        <button type="button" onClick={onClose} className="grid size-11 place-items-center rounded-xl border border-[#cfc3b2] bg-white" aria-label="Close readiness overview"><X className="size-5" /></button>
      </header>
      {error ? <p role="alert" className="mt-5 rounded-xl bg-[#fff1ee] p-4 text-[#862f22]">{error}</p> : null}

      <section aria-labelledby="worship-all-departments-title" className="mt-6 rounded-[24px] border border-[#d8cdbc] bg-[#fffaf1] p-5 shadow-[0_12px_35px_rgba(68,49,28,0.08)] sm:p-6">
        <header className="flex flex-wrap items-end justify-between gap-4 border-b border-[#e4dacb] pb-5">
          <div>
            <p className="text-sm font-semibold text-[#8a6430]">All departments</p>
            <h3 id="worship-all-departments-title" className="mt-1 text-2xl font-semibold text-[#243746]">Schedule at a glance</h3>
            <p className="mt-2 text-sm text-[#56616a]">Every published duty is listed by service. Empty departments stay visible so nothing is hidden.</p>
          </div>
          <label className="grid min-w-52 gap-2 text-sm font-semibold text-[#4d5660]">
            Schedule month
            <select value={selectedMonth?.key ?? ""} onChange={(event) => setSelectedMonthKey(event.target.value)} className="min-h-11 rounded-xl border border-[#cfc3b2] bg-white px-3 text-base text-[#202b36]">
              {months.map((month) => <option key={month.key} value={month.key}>{month.label}</option>)}
            </select>
          </label>
        </header>

        <nav aria-label="Worship departments" className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {managedDepartments.map((department) => {
            const count = selectedServices.reduce(
              (total, service) => total + assignmentsForWorshipDepartment(service, department.id).length,
              0,
            );
            return <a key={department.id} href={`/worship?view=manage&department=${encodeURIComponent(department.id)}`} className="flex min-h-16 items-center justify-between gap-3 rounded-2xl border border-[#dfd2bf] bg-white px-4 py-3 hover:border-[#b99656]">
              <span className="min-w-0"><strong className="block truncate text-[#243746]">{department.name}</strong><small className="text-[#5e6670]">{count} published {count === 1 ? "duty" : "duties"}</small></span>
              <ArrowRight className="size-4 shrink-0 text-[#6f2638]" aria-hidden="true" />
            </a>;
          })}
        </nav>

        <div className="mt-6 space-y-4">
          {selectedServices.length ? selectedServices.map((service) => <article key={service.id} className="overflow-hidden rounded-[20px] border border-[#dfd2bf] bg-white">
            <header className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[#e8dfd3] px-4 py-4 sm:px-5">
              <div><h4 className="text-lg font-semibold text-[#243746]">{serviceDateLabel(service.serviceDate)} · {service.name}</h4><p className="mt-1 text-sm text-[#5e6670]">{displayTime(service.localStartTime)} · {service.assignments.length} published {service.assignments.length === 1 ? "duty" : "duties"}</p></div>
            </header>
            <div className="grid gap-px bg-[#e8dfd3] sm:grid-cols-2 lg:grid-cols-3">
              {managedDepartments.map((department) => {
                const assignments = assignmentsForWorshipDepartment(service, department.id);
                return <section key={department.id} aria-label={`${department.name} duties`} className="bg-[#fffdf8] px-4 py-4">
                  <h5 className="flex items-center justify-between gap-2 font-semibold text-[#6f2638]"><span>{department.name}</span><small className="font-normal text-[#74706a]">{assignments.length}</small></h5>
                  {assignments.length ? <ul className="mt-2 space-y-2 text-sm">{assignments.map((assignment) => <li key={assignment.id} className="flex justify-between gap-3"><span>{assignment.roleName}</span><strong className="text-right text-[#243746]">{assignment.memberDisplayName}</strong></li>)}</ul> : <p className="mt-2 text-sm text-[#74706a]">No published duties</p>}
                </section>;
              })}
            </div>
          </article>) : <p className="rounded-xl border border-dashed border-[#cfc3b2] bg-white p-6">No published services in this month.</p>}
        </div>
      </section>

      <section aria-labelledby="worship-readiness-details" className="mt-7">
        <div className="flex flex-wrap items-baseline justify-between gap-3"><div><p className="text-sm font-semibold text-[#8a6430]">Department workflow</p><h3 id="worship-readiness-details" className="mt-1 text-2xl font-semibold text-[#6f2638]">Readiness details</h3></div><p className="text-sm text-[#56616a]">{selectedMonth?.label ?? "Selected month"}</p></div>
        {!data ? <p role="status" className="mt-5 flex items-center gap-2"><LoaderCircle className="size-5 animate-spin" />Loading readiness…</p> : <div className="mt-5 space-y-5">{data.departments.map((department) => {
          const services = selectedMonth
            ? department.services.filter((service) => service.serviceDate.startsWith(`${selectedMonth.key}-`))
            : department.services;
          return <section key={department.departmentId} className="overflow-hidden rounded-[22px] border border-[#d8cdbc] bg-[#fffaf1]"><header className="flex flex-wrap items-center justify-between gap-3 border-b border-[#e4dacb] px-5 py-4"><div><h4 className="text-xl font-semibold">{department.departmentName}</h4><p className="mt-1 text-sm font-semibold text-[#6f2638]">{labels[department.status]}</p></div><a href={`/worship?view=manage&department=${encodeURIComponent(department.departmentId)}`} className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#243746] px-4 font-semibold text-white">Open workspace<ArrowRight className="size-4" /></a></header><div className="divide-y divide-[#e8dfd3]">{services.map((service) => <article key={service.serviceId} className="grid gap-3 px-5 py-4 md:grid-cols-[minmax(0,1fr)_10rem_18rem] md:items-center"><div><strong>{service.serviceDate} · {service.serviceName}</strong><p className="mt-1 text-sm text-[#5e6670]">{displayTime(service.localStartTime)}</p></div><span className="font-semibold">{labels[service.status]}</span><p className="text-sm text-[#4f5961]">{service.requestCount} requests · {service.gapCount} gaps · {service.unlinkedCount} unlinked · {service.confirmedCount} confirmed · {service.seenCount} seen</p></article>)}{!services.length ? <p className="px-5 py-4 text-sm text-[#5e6670]">No readiness rows in this month.</p> : null}</div></section>;
        })}{!data.departments.length ? <p className="rounded-xl border border-dashed border-[#cfc3b2] bg-white p-6">No upcoming managed services.</p> : null}</div>}
      </section>
      <button type="button" onClick={() => void load()} className="mt-5 inline-flex min-h-11 items-center gap-2 rounded-xl border border-[#cfc3b2] bg-white px-4 font-semibold"><RefreshCw className="size-4" />Refresh readiness</button>
    </div>
  </div>;
}
