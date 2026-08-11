"use client";

import { ArrowRight, LoaderCircle, RefreshCw, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { partnerFetch } from "@/lib/partner/client-http";
import type { WorshipReadinessStatus } from "@/lib/worship/coordinator-readiness";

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

export function WorshipCoordinatorReadiness({ onClose }: { onClose: () => void }) {
  const [data, setData] = useState<Readiness | null>(null);
  const [error, setError] = useState("");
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
    <div className="mx-auto max-w-6xl"><header className="flex items-start justify-between gap-4 border-b border-[#d8cdbc] pb-5"><div><p className="text-sm font-semibold text-[#8a6430]">All managed departments</p><h2 className="mt-1 text-3xl font-semibold text-[#6f2638]">Worship readiness</h2><p className="mt-2 text-sm text-[#56616a]">Choose the next action, then open one department’s service workspace.</p></div><button type="button" onClick={onClose} className="grid size-11 place-items-center rounded-xl border border-[#cfc3b2] bg-white" aria-label="Close readiness overview"><X className="size-5" /></button></header>
      {error ? <p role="alert" className="mt-5 rounded-xl bg-[#fff1ee] p-4 text-[#862f22]">{error}</p> : null}
      {!data ? <p role="status" className="mt-8 flex items-center gap-2"><LoaderCircle className="size-5 animate-spin" />Loading readiness…</p> : <div className="mt-6 space-y-5">{data.departments.map((department) => <section key={department.departmentId} className="overflow-hidden rounded-[22px] border border-[#d8cdbc] bg-[#fffaf1]"><header className="flex flex-wrap items-center justify-between gap-3 border-b border-[#e4dacb] px-5 py-4"><div><h3 className="text-xl font-semibold">{department.departmentName}</h3><p className="mt-1 text-sm font-semibold text-[#6f2638]">{labels[department.status]}</p></div><a href={`/worship?view=manage&department=${encodeURIComponent(department.departmentId)}`} className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#243746] px-4 font-semibold text-white">Open workspace<ArrowRight className="size-4" /></a></header><div className="divide-y divide-[#e8dfd3]">{department.services.map((service) => <article key={service.serviceId} className="grid gap-3 px-5 py-4 md:grid-cols-[minmax(0,1fr)_10rem_18rem] md:items-center"><div><strong>{service.serviceDate} · {service.serviceName}</strong><p className="mt-1 text-sm text-[#5e6670]">{service.localStartTime}</p></div><span className="font-semibold">{labels[service.status]}</span><p className="text-sm text-[#4f5961]">{service.requestCount} requests · {service.gapCount} gaps · {service.unlinkedCount} unlinked · {service.confirmedCount} confirmed · {service.seenCount} seen</p></article>)}</div></section>)}{!data.departments.length ? <p className="rounded-xl border border-dashed border-[#cfc3b2] bg-white p-6">No upcoming managed services.</p> : null}</div>}
      <button type="button" onClick={() => void load()} className="mt-5 inline-flex min-h-11 items-center gap-2 rounded-xl border border-[#cfc3b2] bg-white px-4 font-semibold"><RefreshCw className="size-4" />Refresh readiness</button>
    </div>
  </div>;
}
