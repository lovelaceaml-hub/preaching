"use client";

import { useEffect, useMemo, useState } from "react";
import { useLang } from "@/lib/i18n";
import { TrafficBadge, TrafficLegend } from "@/components/TrafficBadge";
import type { ClusterRow } from "@/lib/db/types";

const TYPE_ICON: Record<string, string> = {
  grocery: "🛒",
  "big-box": "🏬",
  "shopping-center": "🏪",
  mall: "🏢",
  "home-improvement": "🔨",
  discount: "🏷️",
  library: "📚",
  "international-market": "🌏",
};

export default function LocationsPage() {
  const { t } = useLang();
  const [clusters, setClusters] = useState<ClusterRow[]>([]);
  const [regions, setRegions] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/directory")
      .then((r) => r.json())
      .then((d) => {
        setRegions(d.regions ?? []);
        setClusters(d.clusters ?? []);
      });
  }, []);

  const q = query.trim().toLowerCase();
  const filtered = useMemo(() => {
    if (!q) return clusters;
    return clusters
      .map((c) => {
        const clusterMatch =
          c.name.toLowerCase().includes(q) ||
          c.crossStreets.toLowerCase().includes(q) ||
          c.region.toLowerCase().includes(q);
        const locations = clusterMatch
          ? c.locations
          : c.locations.filter(
              (l) =>
                l.name.toLowerCase().includes(q) ||
                l.chain.toLowerCase().includes(q) ||
                l.address.toLowerCase().includes(q)
            );
        return { ...c, locations };
      })
      .filter((c) => c.locations.length > 0);
  }, [clusters, q]);

  const totals = useMemo(() => {
    const locs = clusters.flatMap((c) => c.locations).filter((l) => l.active);
    return { clusters: clusters.length, locations: locs.length };
  }, [clusters]);

  return (
    <div className="space-y-4">
      <div className="flex items-baseline justify-between">
        <h1 className="text-xl font-bold">{t("directory")}</h1>
        <span className="text-xs text-gray-500">
          {totals.locations} · {totals.clusters} clusters
        </span>
      </div>

      <input
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder={t("searchPlaceholder")}
        className="w-full rounded-xl border border-gray-300 bg-white px-4 py-3 text-base shadow-sm focus:border-indigo-500 focus:outline-none"
      />

      <div className="rounded-xl border border-gray-200 bg-white p-3">
        <TrafficLegend />
      </div>

      <div className="space-y-3">
        {regions.map((r) => {
          const rc = filtered.filter((c) => c.region === r);
          if (rc.length === 0) return null;
          const isOpen = q ? true : open === r;
          const count = rc.reduce((n, c) => n + c.locations.filter((l) => l.active).length, 0);
          return (
            <div key={r} className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
              <button
                onClick={() => setOpen(isOpen ? null : r)}
                className="flex w-full items-center justify-between px-4 py-3 text-left font-semibold"
              >
                <span>{r}</span>
                <span className="text-xs text-gray-500">
                  {count} {isOpen ? "▲" : "▼"}
                </span>
              </button>
              {isOpen && (
                <div className="space-y-3 border-t border-gray-100 p-3">
                  {rc.map((c) => (
                    <div key={c.id} className="rounded-lg bg-gray-50 p-3">
                      <div className="text-sm font-semibold text-gray-900">{c.name}</div>
                      <div className="mb-2 text-xs text-gray-500">
                        {c.crossStreets}
                        {c.notes ? ` — ${c.notes}` : ""}
                      </div>
                      <ul className="space-y-1.5">
                        {c.locations
                          .filter((l) => l.active)
                          .map((l) => (
                            <li key={l.id} className="flex items-start justify-between gap-2 text-sm">
                              <span>
                                <span className="mr-1">{TYPE_ICON[l.type] ?? "📍"}</span>
                                <span className="font-medium">{l.name}</span>{" "}
                                <TrafficBadge level={l.traffic} />
                                <span className="block pl-6 text-xs text-gray-500">{l.address}</span>
                              </span>
                              <a
                                href={`https://maps.google.com/?q=${encodeURIComponent(l.address)}`}
                                target="_blank"
                                rel="noreferrer"
                                className="shrink-0 rounded-md bg-indigo-50 px-2 py-1 text-xs font-semibold text-indigo-700"
                              >
                                🗺 {t("openMaps")}
                              </a>
                            </li>
                          ))}
                      </ul>
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
