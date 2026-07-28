"use client";

import { useEffect, useMemo, useState } from "react";
import { useLang } from "@/lib/i18n";
import { TrafficBadge, TrafficLegend } from "@/components/TrafficBadge";
import type { ClusterRow } from "@/lib/db/types";

export default function LocationsPage() {
  const { t } = useLang();
  const [clusters, setClusters] = useState<ClusterRow[]>([]);
  const [regions, setRegions] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/directory", { signal: controller.signal, cache: "no-store" })
      .then(async (response) => {
        const data = await response.json().catch(() => null);
        if (!response.ok) throw new Error(data?.error ?? "The directory could not be loaded.");
        return data;
      })
      .then((d) => {
        setRegions(d.regions ?? []);
        setClusters(d.clusters ?? []);
      })
      .catch((reason) => {
        if (reason instanceof DOMException && reason.name === "AbortError") return;
        setError(reason instanceof Error ? reason.message : "The directory could not be loaded.");
      })
      .finally(() => setLoading(false));
    return () => controller.abort();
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

      <label htmlFor="location-search" className="sr-only">{t("searchPlaceholder")}</label>
      <input
        id="location-search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder={t("searchPlaceholder")}
        className="w-full rounded-xl border border-gray-300 bg-white px-4 py-3 text-base shadow-sm focus:border-indigo-500 focus:outline-none"
      />

      <div className="rounded-xl border border-gray-200 bg-white p-3">
        <TrafficLegend />
      </div>

      <div className="space-y-3">
        {loading && <p className="py-8 text-center text-sm text-gray-600">{t("loading")}</p>}
        {error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm font-medium text-red-700">{error}</p>}
        {regions.map((r) => {
          const rc = filtered.filter((c) => c.region === r);
          if (rc.length === 0) return null;
          const isOpen = q ? true : open === r;
          const count = rc.reduce((n, c) => n + c.locations.filter((l) => l.active).length, 0);
          return (
            <div key={r} className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
              <button
                onClick={() => setOpen(isOpen ? null : r)}
                aria-expanded={isOpen}
                aria-controls={`region-${r.replaceAll(/[^a-zA-Z0-9_-]/g, "-")}`}
                className="flex w-full items-center justify-between px-4 py-3 text-left font-semibold"
              >
                <span>{r}</span>
                <span className="text-xs text-gray-500">
                  {count} {isOpen ? "▲" : "▼"}
                </span>
              </button>
              {isOpen && (
                <div id={`region-${r.replaceAll(/[^a-zA-Z0-9_-]/g, "-")}`} className="space-y-3 border-t border-gray-100 p-3">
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
                                <span className="font-medium">{l.name}</span>{" "}
                                <TrafficBadge level={l.traffic} />
                                <span className="block text-xs text-gray-500">{l.address}</span>
                              </span>
                              <a
                                href={`https://maps.google.com/?q=${encodeURIComponent(l.address)}`}
                                target="_blank"
                                rel="noreferrer"
                                className="shrink-0 rounded-md bg-indigo-50 px-2 py-1 text-xs font-semibold text-indigo-700"
                              >
                                {t("openMaps")}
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
