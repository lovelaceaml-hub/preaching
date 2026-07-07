"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { GROUPS, SLOTS, groupDef } from "@/lib/constants";
import { formatDateLong, isPreachingDay, nextPreachingDay, stepPreachingDay, todayLV } from "@/lib/dates";
import { useLang } from "@/lib/i18n";
import Link from "next/link";
import { GroupChip, GroupLegend } from "@/components/GroupChip";
import { TrafficBadge, TrafficLegend } from "@/components/TrafficBadge";
import type { ClusterRow, SignupRow } from "@/lib/db/types";

export default function BoardPage() {
  const { t, lang } = useLang();
  const today = todayLV();
  const [date, setDate] = useState(() => nextPreachingDay(today));
  const [clusters, setClusters] = useState<ClusterRow[]>([]);
  const [regions, setRegions] = useState<string[]>([]);
  const [signups, setSignups] = useState<SignupRow[] | null>(null);
  const [regionFilter, setRegionFilter] = useState("");
  const [groupFilter, setGroupFilter] = useState("");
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
    fetch(`/api/signups?date=${date}`)
      .then((r) => r.json())
      .then((d) => setSignups(Array.isArray(d.signups) ? d.signups : []))
      .catch(() => setSignups([]));
  }, [date]);

  useEffect(() => {
    setSignups(null);
    load();
    const id = setInterval(load, 30000);
    return () => clearInterval(id);
  }, [load]);

  const filtered = useMemo(() => {
    if (!signups) return [];
    return groupFilter ? signups.filter((s) => s.group === groupFilter) : signups;
  }, [signups, groupFilter]);

  const pool = useMemo(() => filtered.filter((s) => s.locationId === null), [filtered]);
  const [isCoordinator, setIsCoordinator] = useState(false);
  useEffect(() => {
    setIsCoordinator(Boolean(sessionStorage.getItem("preach.admin")));
  }, []);

  const byLocation = useMemo(() => {
    const map = new Map<number, SignupRow[]>();
    for (const s of filtered) {
      if (s.locationId === null) continue; // pool entries render in their own section
      const list = map.get(s.locationId) ?? [];
      list.push(s);
      map.set(s.locationId, list);
    }
    return map;
  }, [filtered]);

  const groupCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const s of signups ?? []) counts.set(s.group, (counts.get(s.group) ?? 0) + 1);
    return counts;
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
            className="rounded-md border border-gray-300 bg-white px-2.5 py-1.5 text-sm disabled:opacity-30">←</button>
          <input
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
            className="rounded-md border border-gray-300 bg-white px-2.5 py-1.5 text-sm">→</button>
        </div>
      </div>

      <p className="text-sm font-medium text-indigo-900">{formatDateLong(date, lang)} · 4–8 PM</p>

      {/* group totals */}
      <div className="flex flex-wrap gap-2">
        {GROUPS.map((g) => (
          <button
            key={g.key}
            onClick={() => setGroupFilter(groupFilter === g.key ? "" : g.key)}
            className={`rounded-full border px-2.5 py-1 text-xs font-semibold ${g.chip} ${
              groupFilter && groupFilter !== g.key ? "opacity-30" : ""
            }`}
          >
            {(lang === "es" ? g.es : g.en)}: {groupCounts.get(g.key) ?? 0}
          </button>
        ))}
        <span className="rounded-full border border-gray-300 bg-white px-2.5 py-1 text-xs font-semibold text-gray-700">
          {t("total")}: {signups?.length ?? 0}
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <select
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
                    {inSlot.map((x) => (
                      <GroupChip key={x.id} name={x.name} group={x.group} small />
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {signups === null ? (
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
                                      <div className="flex flex-wrap gap-0.5">
                                        {inSlot.map((x) => (
                                          <GroupChip key={x.id} name={x.name} group={x.group} small />
                                        ))}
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
        <GroupLegend />
        <TrafficLegend />
        <p className="text-xs text-gray-500">⚠ = {t("needsPartner")}</p>
      </div>
    </div>
  );
}
