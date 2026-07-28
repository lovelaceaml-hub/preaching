"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { SLOTS } from "@/lib/constants";
import { formatDateLong, nextPreachingDay, stepPreachingDay, todayLV } from "@/lib/dates";
import { useLang } from "@/lib/i18n";
import Link from "next/link";
import { TrafficBadge, TrafficLegend } from "@/components/TrafficBadge";
import type { ClusterRow, PublicSignupRow } from "@/lib/db/types";

export default function BoardPage() {
  const { t, lang } = useLang();
  const today = todayLV();
  const [date, setDate] = useState(() => nextPreachingDay(today));
  const [clusters, setClusters] = useState<ClusterRow[]>([]);
  const [regions, setRegions] = useState<string[]>([]);
  const [signups, setSignups] = useState<PublicSignupRow[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [regionFilter, setRegionFilter] = useState("");
  const [showEmpty, setShowEmpty] = useState(false);

  useEffect(() => {
    fetch("/api/directory")
      .then((r) => r.json())
      .then((d) => {
        setRegions(d.regions ?? []);
        setClusters(d.clusters ?? []);
      });
  }, []);

  const load = useCallback(() => {
    const controller = new AbortController();
    setLoadError("");
    fetch(`/api/signups?date=${date}`, { signal: controller.signal, cache: "no-store" })
      .then(async (response) => {
        const data = await response.json().catch(() => null);
        if (!response.ok) throw new Error(data?.error ?? "The board could not be loaded.");
        setSignups(Array.isArray(data.signups) ? data.signups : []);
      })
      .catch((reason) => {
        if (reason instanceof DOMException && reason.name === "AbortError") return;
        setSignups(null);
        setLoadError(reason instanceof Error ? reason.message : "The board could not be loaded.");
      });
    return () => controller.abort();
  }, [date]);

  useEffect(() => {
    setSignups(null);
    const abort = load();
    const id = setInterval(load, 30000);
    return () => {
      abort?.();
      clearInterval(id);
    };
  }, [load]);

  const pool = useMemo(() => (signups ?? []).filter((s) => s.locationId === null), [signups]);
  const [isCoordinator, setIsCoordinator] = useState(false);
  useEffect(() => {
    fetch("/api/admin", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "check" }),
    }).then((response) => setIsCoordinator(response.ok));
  }, []);

  const byLocation = useMemo(() => {
    const map = new Map<number, PublicSignupRow[]>();
    for (const s of signups ?? []) {
      if (s.locationId === null) continue; // pool entries render in their own section
      const list = map.get(s.locationId) ?? [];
      list.push(s);
      map.set(s.locationId, list);
    }
    return map;
  }, [signups]);

  const visibleClusters = useMemo(() => {
    return clusters
      .filter((c) => !regionFilter || c.region === regionFilter)
      .map((c) => ({
        ...c,
        locations: c.locations.filter(
          (l) => (l.active || (byLocation.get(l.id)?.length ?? 0) > 0) &&
            (showEmpty || (byLocation.get(l.id)?.length ?? 0) > 0)
        ),
      }))
      .filter((c) => c.locations.length > 0);
  }, [clusters, regionFilter, byLocation, showEmpty]);

  const regionsInView = useMemo(() => {
    const set = new Set(visibleClusters.map((c) => c.region));
    return regions.filter((r) => set.has(r));
  }, [visibleClusters, regions]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-bold">{t("board")}</h1>
        <div className="flex items-center gap-1">
          <button onClick={() => setDate(stepPreachingDay(date, -1))}
            disabled={stepPreachingDay(date, -1) < nextPreachingDay(today)}
            aria-label="Previous preaching day"
            className="rounded-md border border-gray-300 bg-white px-2.5 py-1.5 text-sm disabled:opacity-30">←</button>
          <input
            aria-label="Board date"
            type="date"
            value={date}
            min={today}
            onChange={(e) => {
              if (!e.target.value) return;
              // snap non-preaching days (Fri–Sun) forward to the next Monday
              setDate(nextPreachingDay(e.target.value));
            }}
            className="rounded-md border border-gray-300 bg-white px-2 py-1.5 text-sm"
          />
          <button onClick={() => setDate(stepPreachingDay(date, 1))}
            aria-label="Next preaching day"
            className="rounded-md border border-gray-300 bg-white px-2.5 py-1.5 text-sm">→</button>
        </div>
      </div>

      <p className="text-sm font-medium text-indigo-900">{formatDateLong(date, lang)} · 4–8 PM</p>

      <div className="flex flex-wrap gap-2">
        <span className="rounded-full border border-gray-300 bg-white px-2.5 py-1 text-xs font-semibold text-gray-700">
          {t("total")}: {signups?.length ?? 0}
        </span>
        <span className="text-xs leading-6 text-gray-600">Names are visible only to signed-in coordinators.</span>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <select
          aria-label="Filter by region"
          value={regionFilter}
          onChange={(e) => setRegionFilter(e.target.value)}
          className="rounded-md border border-gray-300 bg-white px-2 py-1.5 text-sm"
        >
          <option value="">{t("allRegions")}</option>
          {regions.map((r) => (
            <option key={r} value={r}>
              {r}
            </option>
          ))}
        </select>
        <label className="flex items-center gap-1.5 text-sm text-gray-700">
          <input
            type="checkbox"
            checked={showEmpty}
            onChange={(e) => setShowEmpty(e.target.checked)}
            className="h-4 w-4 accent-indigo-600"
          />
          {t("showEmpty")}
        </label>
      </div>

      {/* availability pool — members not yet assigned to a location */}
      {pool.length > 0 && (
        <section className="rounded-2xl border-2 border-dashed border-orange-300 bg-orange-50/60 p-3">
          <div className="mb-2 flex items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-orange-900">
              ⏳ {t("availablePool")} ({pool.length})
            </h2>
            {isCoordinator && (
              <Link
                href="/dispatch"
                className="rounded-md bg-indigo-600 px-3 py-1 text-xs font-bold text-white"
              >
                {t("dispatch")} →
              </Link>
            )}
          </div>
          <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4 lg:grid-cols-8">
            {SLOTS.map((s) => {
              const inSlot = pool.filter((x) => x.slot === s.key);
              if (inSlot.length === 0) return null;
              return (
                <div key={s.key} className="rounded-md border border-orange-200 bg-white p-1">
                  <div className="text-[10px] font-semibold text-gray-500">{s.label}</div>
                  <div className="flex flex-wrap gap-0.5">
                    <span className="text-xs font-semibold text-orange-900">
                      {inSlot.length} {inSlot.length === 1 ? "person" : "people"}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {loadError ? (
        <div className="rounded-xl border border-red-200 bg-red-50 p-5 text-center">
          <p role="alert" className="font-medium text-red-800">{loadError}</p>
          <button type="button" onClick={() => load()} className="mt-3 min-h-11 rounded-xl bg-red-700 px-4 text-sm font-semibold text-white">Try again</button>
        </div>
      ) : signups === null ? (
        <p className="py-10 text-center text-gray-500">{t("loading")}</p>
      ) : signups.length === 0 && !showEmpty ? (
        <div className="rounded-xl border border-dashed border-gray-300 bg-white p-8 text-center">
          <p className="font-medium text-gray-700">{t("noSignups")}</p>
          <a href="/signup" className="mt-2 inline-block text-sm font-semibold text-indigo-600">
            {t("beFirst")}
          </a>
        </div>
      ) : (
        <div className="space-y-6">
          {regionsInView.map((r) => (
            <section key={r}>
              <h2 className="mb-2 border-b-2 border-indigo-200 pb-1 text-sm font-bold uppercase tracking-wide text-indigo-900">
                {r}
              </h2>
              <div className="space-y-3">
                {visibleClusters
                  .filter((c) => c.region === r)
                  .map((c) => (
                    <div key={c.id} className="rounded-xl border border-gray-200 bg-white shadow-sm">
                      <div className="border-b border-gray-100 px-3 py-2">
                        <span className="text-sm font-semibold">{c.name}</span>
                        <span className="ml-2 text-xs text-gray-500">{c.crossStreets}</span>
                      </div>
                      <div className="divide-y divide-gray-50">
                        {c.locations.map((l) => {
                          const locSignups = byLocation.get(l.id) ?? [];
                          return (
                            <div key={l.id} className="px-3 py-2">
                              <div className="mb-1.5 flex flex-wrap items-center gap-2 text-sm font-medium text-gray-800">
                                {l.name}
                                <TrafficBadge level={l.traffic} />
                                {!l.active && (
                                  <span className="text-xs text-gray-400">({t("inactive")})</span>
                                )}
                              </div>
                              {/* slot grid: on wide screens a row of 8 columns; on mobile wrap */}
                              <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4 lg:grid-cols-8">
                                {SLOTS.map((s) => {
                                  const inSlot = locSignups.filter((x) => x.slot === s.key);
                                  const needsPartner = inSlot.length === 1;
                                  return (
                                    <div
                                      key={s.key}
                                      className={`min-h-[44px] rounded-md border p-1 ${
                                        inSlot.length === 0
                                          ? "border-gray-100 bg-gray-50"
                                          : needsPartner
                                            ? "border-orange-300 bg-orange-50"
                                            : "border-emerald-200 bg-emerald-50"
                                      }`}
                                    >
                                      <div className="text-[10px] font-semibold text-gray-500">
                                        {s.label}
                                        {needsPartner && <span className="text-orange-600"> ⚠</span>}
                                      </div>
                                      <div className="text-xs font-semibold text-gray-800">
                                        {inSlot.length > 0 ? `${inSlot.length} ${inSlot.length === 1 ? "person" : "people"}` : "Open"}
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ))}
              </div>
            </section>
          ))}
        </div>
      )}

      <div className="space-y-2 rounded-xl border border-gray-200 bg-white p-3">
        <TrafficLegend />
        <p className="text-xs text-gray-500">{t("needsPartner")} is shown when only one person is available.</p>
      </div>
    </div>
  );
}
