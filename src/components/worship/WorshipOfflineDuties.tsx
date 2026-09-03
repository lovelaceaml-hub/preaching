"use client";

import { useEffect, useState } from "react";

import { buildWorshipOfflineDutiesKey } from "./WorshipNotificationControl";
import { WORSHIP_OFFLINE_DUTIES_OWNER_KEY } from "@/lib/worship/preview-storage";

type OfflineDuty = {
  assignmentId: string;
  serviceDate: string;
  localStartTime: string;
  serviceName: string;
  roleName: string;
};

/**
 * Resolve which actor's offline duties this render should show. A passed
 * actorId (a normal signed-in render) is used directly; with none (the
 * service-worker offline fallback route, which has no session) this falls
 * back to the device's owner pointer, and only then to "anonymous" if no
 * pointer was ever recorded.
 */
export function resolveOfflineDutiesActorId(actorId?: string): string {
  if (actorId) return actorId;
  if (typeof window === "undefined") return "anonymous";
  return window.localStorage.getItem(WORSHIP_OFFLINE_DUTIES_OWNER_KEY) ?? "anonymous";
}

export function WorshipOfflineDuties({ actorId }: { actorId?: string } = {}) {
  const [duties, setDuties] = useState<OfflineDuty[]>([]);
  useEffect(() => {
    let next: OfflineDuty[] = [];
    try {
      const saved = window.localStorage.getItem(buildWorshipOfflineDutiesKey(resolveOfflineDutiesActorId(actorId)));
      next = saved ? (JSON.parse(saved) as OfflineDuty[]).slice(0, 12) : [];
    } catch {
      next = [];
    }
    const timer = window.setTimeout(() => setDuties(next), 0);
    return () => window.clearTimeout(timer);
  }, [actorId]);
  if (!duties.length) return null;
  return <section className="mt-6 border-t border-[#d7d0c5] pt-5 text-left">
    <h2 className="font-semibold">Your saved next duties</h2>
    <p className="mt-1 text-xs leading-5 text-[#656b66]">This browser stores only these personal duty basics. Reconnect for current details.</p>
    <div className="mt-3 space-y-2">{duties.map((duty) => <article key={duty.assignmentId} className="rounded-xl border border-[#ddd6ce] bg-white p-3"><strong className="block text-[#7f3929]">{duty.roleName}</strong><span className="mt-1 block text-sm">{duty.serviceDate} · {duty.localStartTime} · {duty.serviceName}</span></article>)}</div>
  </section>;
}
