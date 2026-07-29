"use client";

import { Check, Heart, MapPin, Plus, Search, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { partnerFetch } from "@/lib/partner/client-http";

type DirectoryLocation = {
  id: number;
  name: string;
  type: string;
  address: string;
  active: boolean;
  traffic: number;
};

type DirectoryCluster = {
  id: number;
  name: string;
  region: string;
  locations: DirectoryLocation[];
};

type LocationRequest = {
  id: string;
  requesterName?: string;
  requestedLocationId: number | null;
  requestedLocationLabel: string | null;
  requestedAddress: string | null;
  reason: string;
  status: "pending" | "approved" | "declined" | "withdrawn";
};

type Preferences = {
  favoriteLocationIds: number[];
  favoriteRegions: string[];
  requests: LocationRequest[];
};

const fieldClass = "min-h-11 w-full rounded-xl border border-[#cfc7bd] bg-white px-3 text-sm outline-none focus:border-[#9b472f] focus:ring-2 focus:ring-[#9b472f]/20";
const primaryButton = "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-[#9f4f39] px-4 py-2.5 text-sm font-bold text-white disabled:opacity-55";
const secondaryButton = "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-[#cfc7bd] bg-white px-4 py-2.5 text-sm font-bold text-[#4e504e] disabled:opacity-55";

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  return partnerFetch<T>(path, init, { fallbackMessage: "The change could not be completed." });
}

export default function PartnerPlacesPage() {
  const [clusters, setClusters] = useState<DirectoryCluster[]>([]);
  const [preferences, setPreferences] = useState<Preferences | null>(null);
  const [leaderRequests, setLeaderRequests] = useState<LocationRequest[]>([]);
  const [ageGroupId, setAgeGroupId] = useState("");
  const [canReview, setCanReview] = useState(false);
  const [query, setQuery] = useState("");
  const [activeTab, setActiveTab] = useState<"favorites" | "browse" | "requests" | "review">("favorites");
  const [regionFilter, setRegionFilter] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<"all" | "campus" | "strip" | "community">("all");
  const [expandedClusters, setExpandedClusters] = useState<Set<number>>(new Set());
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [requestForm, setRequestForm] = useState({ label: "", address: "", reason: "" });
  const [review, setReview] = useState<{ id: string; clusterId: string; traffic: string; category: "community" | "campus" | "strip"; reason: string } | null>(null);

  const load = useCallback(async () => {
    setError("");
    try {
      const [directory, own, me] = await Promise.all([
        api<{ clusters: DirectoryCluster[] }>("/api/directory"),
        api<Preferences>("/api/partner/locations/preferences"),
        api<{
          memberships: Array<{ role: string; ageGroupId: string | null }>;
          scopes: { isAppAdmin: boolean };
        }>("/api/partner/me"),
      ]);
      setClusters(directory.clusters);
      setPreferences(own);
      const membership = me.memberships.find((item) => item.ageGroupId);
      const reviewAllowed = me.scopes.isAppAdmin || membership?.role === "group_leader" || membership?.role === "unit_leader";
      let reviewAgeGroupId = membership?.ageGroupId ?? "";
      if (me.scopes.isAppAdmin && !reviewAgeGroupId) {
        const organization = await api<{ ageGroups: Array<{ id: string }> }>(
          "/api/partner/organization",
        );
        reviewAgeGroupId = organization.ageGroups[0]?.id ?? "";
      }
      setAgeGroupId(reviewAgeGroupId);
      setCanReview(reviewAllowed);
      if (reviewAllowed && reviewAgeGroupId) {
        const queue = await api<{ requests: LocationRequest[] }>(
          `/api/partner/locations/requests?ageGroupId=${encodeURIComponent(reviewAgeGroupId)}`,
        );
        setLeaderRequests(queue.requests);
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Places could not be loaded.");
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  const regions = useMemo(
    () => [...new Set(clusters.map((cluster) => cluster.region))].sort(),
    [clusters],
  );
  const locations = useMemo(
    () => clusters.flatMap((cluster) => cluster.locations
      .filter((location) => location.active)
      .map((location) => ({
        ...location,
        region: cluster.region,
        clusterName: cluster.name,
        category:
          location.type === "university-campus" ||
          /university|college|campus|unlv|college of southern nevada|csn/i.test(`${location.name} ${cluster.name}`)
            ? "campus" as const
            : location.type === "strip" || /^the strip\b/i.test(cluster.name)
              ? "strip" as const
              : "community" as const,
      }))),
    [clusters],
  );
  const filtered = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    const visible = locations.filter((location) =>
      (!regionFilter || location.region === regionFilter) &&
      (categoryFilter === "all" || location.category === categoryFilter) &&
      `${location.name} ${location.address} ${location.region} ${location.clusterName}`
        .toLowerCase()
        .includes(normalized)
    );
    return visible.sort((left, right) => {
      const leftFavorite = preferences?.favoriteLocationIds.includes(left.id) ? 1 : 0;
      const rightFavorite = preferences?.favoriteLocationIds.includes(right.id) ? 1 : 0;
      return rightFavorite - leftFavorite || left.name.localeCompare(right.name);
    }).slice(0, 120);
  }, [categoryFilter, locations, preferences?.favoriteLocationIds, query, regionFilter]);
  const browseClusters = useMemo(() => clusters.map((cluster) => ({
    ...cluster,
    locations: filtered.filter((location) => location.clusterName === cluster.name && location.region === cluster.region),
  })).filter((cluster) => cluster.locations.length > 0), [clusters, filtered]);

  async function toggleFavorite(input: { locationId?: number; region?: string }, favorite: boolean) {
    const key = input.region ? `region:${input.region}` : `location:${input.locationId}`;
    setBusy(key);
    setError("");
    try {
      await api("/api/partner/locations/preferences", {
        method: "PUT",
        body: JSON.stringify({ ...input, favorite }),
      });
      setPreferences((current) => current ? {
        ...current,
        favoriteRegions: input.region
          ? favorite
            ? [...new Set([...current.favoriteRegions, input.region])]
            : current.favoriteRegions.filter((region) => region !== input.region)
          : current.favoriteRegions,
        favoriteLocationIds: input.locationId
          ? favorite
            ? [...new Set([...current.favoriteLocationIds, input.locationId])]
            : current.favoriteLocationIds.filter((id) => id !== input.locationId)
          : current.favoriteLocationIds,
      } : current);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Favorite could not be saved.");
    } finally {
      setBusy("");
    }
  }

  async function submitRequest(event: React.FormEvent) {
    event.preventDefault();
    setBusy("request");
    setError("");
    setMessage("");
    try {
      await api("/api/partner/locations/requests", {
        method: "POST",
        body: JSON.stringify(requestForm),
      });
      setRequestForm({ label: "", address: "", reason: "" });
      setMessage("Your place request was sent to your leaders for review.");
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The request could not be sent.");
    } finally {
      setBusy("");
    }
  }

  async function decide(request: LocationRequest, status: "approved" | "declined") {
    const currentReview = review?.id === request.id ? review : null;
    if (!currentReview?.reason.trim()) {
      setError("Record a short reason for the decision.");
      return;
    }
    setBusy(`review:${request.id}`);
    setError("");
    try {
      await api(`/api/partner/locations/requests/${encodeURIComponent(request.id)}/review`, {
        method: "POST",
        body: JSON.stringify({
          status,
          reason: currentReview.reason,
          ...(status === "approved" && request.requestedLocationId
            ? { approvedLocationId: request.requestedLocationId }
            : status === "approved"
              ? {
                approvedClusterId: Number(currentReview.clusterId),
                traffic: Number(currentReview.traffic),
                approvedType: currentReview.category === "campus"
                  ? "university-campus"
                  : currentReview.category === "strip"
                    ? "strip"
                    : "shopping-center",
              }
              : {}),
        }),
      });
      setReview(null);
      setMessage(status === "approved" ? "The place is approved and selectable." : "The place request was declined.");
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The decision could not be saved.");
    } finally {
      setBusy("");
    }
  }

  if (!preferences && !error) {
    return <div className="mx-auto max-w-6xl animate-pulse space-y-4"><div className="h-10 w-56 rounded-xl bg-[#e2dcd4]" /><div className="h-72 rounded-3xl bg-[#e9e4de]" /></div>;
  }

  return (
    <div className="mx-auto max-w-6xl space-y-7">
      <header>
        <p className="text-sm font-semibold text-[#9b472f]">Recommendations</p>
        <h1 className="mt-1 text-3xl font-semibold tracking-[-0.03em]">Places</h1>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-[#716b63]">Browse community places, university campuses, and the Strip as separate categories. Favorites guide scheduling; capacity remains a warning rather than a hard block.</p>
      </header>

      {error && <p role="alert" className="rounded-xl border border-[#e5b8ae] bg-[#fff1ee] px-4 py-3 text-sm font-medium text-[#862f22]">{error}</p>}
      {message && <p role="status" className="rounded-xl border border-[#b8d2c0] bg-[#edf7f0] px-4 py-3 text-sm font-medium text-[#315f43]">{message}</p>}

      <nav aria-label="Places sections" className={`grid gap-1 rounded-[18px] border border-[#ddd6ce] bg-white p-1.5 ${canReview ? "grid-cols-4" : "grid-cols-3"}`}>
        {([
          ["favorites", "Favorites"],
          ["browse", "Browse"],
          ["requests", "My requests"],
          ...(canReview ? [["review", "Review"]] : []),
        ] as Array<[typeof activeTab, string]>).map(([id, label]) => <button key={id} type="button" onClick={() => setActiveTab(id)} aria-current={activeTab === id ? "page" : undefined} className={`min-h-11 rounded-xl px-2 text-xs font-bold sm:text-sm ${activeTab === id ? "bg-[#f5e4dc] text-[#75412e]" : "text-[#6d747e]"}`}>{label}</button>)}
      </nav>

      {activeTab === "favorites" && <section className="rounded-[24px] border border-[#ddd6ce] bg-[#fbfbfa] p-5 sm:p-7">
        <h2 className="text-xl font-semibold">Favorite regions</h2>
        <div className="mt-4 flex flex-wrap gap-2">
          {regions.map((region) => {
            const favorite = preferences?.favoriteRegions.includes(region) ?? false;
            return <button key={region} type="button" disabled={busy === `region:${region}`} onClick={() => void toggleFavorite({ region }, !favorite)} aria-pressed={favorite} className={`inline-flex min-h-11 items-center gap-2 rounded-xl border px-3 text-sm font-semibold ${favorite ? "border-[#d69b87] bg-[#fff0e9] text-[#813e2b]" : "border-[#d8d1c9] bg-white text-[#5d5953]"}`}><Heart className={`size-4 ${favorite ? "fill-current" : ""}`} aria-hidden="true" />{region}</button>;
          })}
        </div>
        <h2 className="mt-7 border-t border-[#e4ddd5] pt-6 text-xl font-semibold">Favorite locations</h2>
        <div className="mt-4 grid gap-3 md:grid-cols-2">
          {locations.filter((location) => preferences?.favoriteLocationIds.includes(location.id)).map((location) => <PlaceCard key={location.id} location={location} favorite busy={busy} onToggle={toggleFavorite} />)}
          {preferences?.favoriteLocationIds.length === 0 && <p className="rounded-2xl border border-dashed border-[#d8d1c9] bg-white p-5 text-sm text-[#716b63] md:col-span-2">No favorite locations yet. Browse the directory and tap a heart.</p>}
        </div>
      </section>}

      {activeTab === "browse" && <section className="rounded-[24px] border border-[#ddd6ce] bg-white p-5 sm:p-7">
        <div className="mb-5 grid grid-cols-2 gap-2 rounded-2xl bg-[#f2ede7] p-1 sm:grid-cols-4" role="group" aria-label="Place category">
          {([
            ["all", "All places"],
            ["campus", "University campuses"],
            ["strip", "The Strip"],
            ["community", "Community"],
          ] as const).map(([value, label]) => <button key={value} type="button" aria-pressed={categoryFilter === value} onClick={() => setCategoryFilter(value)} className={`min-h-11 rounded-xl px-3 text-sm font-bold ${categoryFilter === value ? "bg-white text-[#7d402f] shadow-sm" : "text-[#68635d]"}`}>{label}</button>)}
        </div>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div><h2 className="text-xl font-semibold">Browse approved places</h2><p className="mt-1 text-sm text-[#716b63]">Favorites appear first inside each region and cluster.</p></div>
          <div className="grid w-full gap-2 sm:max-w-lg sm:grid-cols-[160px_1fr]"><select aria-label="Filter by region" value={regionFilter} onChange={(event) => setRegionFilter(event.target.value)} className={fieldClass}><option value="">All regions</option>{regions.map((region) => <option key={region} value={region}>{region}</option>)}</select><label className="relative block"><span className="sr-only">Search locations</span><Search className="pointer-events-none absolute left-3 top-3.5 size-4 text-[#847d74]" aria-hidden="true" /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Name, address, or cluster" className={`${fieldClass} pl-10`} /></label></div>
        </div>
        <div className="mt-5 space-y-4">{regions.filter((region) => !regionFilter || region === regionFilter).map((region) => {
          const regional = browseClusters.filter((cluster) => cluster.region === region);
          if (regional.length === 0) return null;
          return <section key={region}><h3 className="text-sm font-bold uppercase tracking-[0.08em] text-[#8f5844]">{region}</h3><div className="mt-2 space-y-2">{regional.map((cluster) => {
            const open = query.trim().length > 0 || expandedClusters.has(cluster.id);
            return <div key={cluster.id} className="rounded-2xl border border-[#e4ddd5]"><button type="button" onClick={() => setExpandedClusters((current) => { const next = new Set(current); if (next.has(cluster.id)) next.delete(cluster.id); else next.add(cluster.id); return next; })} aria-expanded={open} className="flex min-h-12 w-full items-center justify-between gap-3 px-4 text-left text-sm font-bold"><span>{cluster.name}</span><span className="text-xs font-semibold text-[#716b63]">{cluster.locations.length} places · {open ? "Hide" : "Show"}</span></button>{open && <div className="grid gap-3 border-t border-[#e4ddd5] p-3 md:grid-cols-2">{cluster.locations.map((location) => <PlaceCard key={location.id} location={location} favorite={preferences?.favoriteLocationIds.includes(location.id) ?? false} busy={busy} onToggle={toggleFavorite} />)}</div>}</div>;
          })}</div></section>;
        })}</div>
      </section>}

      {activeTab === "requests" && <section className="rounded-[24px] border border-[#ddd6ce] bg-[#fbfbfa] p-5 sm:p-7">
        <h2 className="text-xl font-semibold">Request a new place</h2>
        <p className="mt-1 text-sm text-[#716b63]">It stays unavailable until an authorized leader approves it.</p>
        <form onSubmit={submitRequest} className="mt-5 grid gap-4 sm:grid-cols-2">
          <label className="text-sm font-semibold">Place name<input required minLength={2} maxLength={160} value={requestForm.label} onChange={(event) => setRequestForm((current) => ({ ...current, label: event.target.value }))} className={`${fieldClass} mt-2`} /></label>
          <label className="text-sm font-semibold">Street address<input required minLength={4} maxLength={200} value={requestForm.address} onChange={(event) => setRequestForm((current) => ({ ...current, address: event.target.value }))} className={`${fieldClass} mt-2`} /></label>
          <label className="text-sm font-semibold sm:col-span-2">Why this place would help<textarea required minLength={2} maxLength={500} value={requestForm.reason} onChange={(event) => setRequestForm((current) => ({ ...current, reason: event.target.value }))} className={`${fieldClass} mt-2 min-h-24 py-3`} /></label>
          <div className="sm:col-span-2"><button type="submit" disabled={busy === "request"} className={primaryButton}><Plus className="size-4" aria-hidden="true" />{busy === "request" ? "Sending…" : "Send request"}</button></div>
        </form>
        {(preferences?.requests.length ?? 0) > 0 && <div className="mt-6 border-t border-[#e4ddd5] pt-5"><h3 className="text-sm font-bold uppercase tracking-[0.08em] text-[#756e66]">Your requests</h3><ul className="mt-3 space-y-2">{preferences?.requests.map((request) => <li key={request.id} className="flex items-center justify-between gap-3 rounded-xl bg-white p-3 text-sm"><span>{request.requestedLocationLabel ?? "Directory location"}</span><span className="font-semibold capitalize">{request.status}</span></li>)}</ul></div>}
      </section>}

      {activeTab === "review" && canReview && ageGroupId && (
        <section className="rounded-[24px] border border-[#d7cfc6] bg-white p-5 sm:p-7">
          <h2 className="text-xl font-semibold">Leader review queue</h2>
          <p className="mt-1 text-sm text-[#716b63]">Approve a new place into the directory or decline it with a recorded reason.</p>
          <div className="mt-5 space-y-3">
            {leaderRequests.filter((request) => request.status === "pending").map((request) => {
              const open = review?.id === request.id;
              return <article key={request.id} className="rounded-2xl border border-[#e2dbd3] p-4"><div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="font-semibold">{request.requestedLocationLabel ?? "Existing directory place"}</h3><p className="mt-1 text-sm text-[#716b63]">{request.requestedAddress}</p><p className="mt-2 text-sm"><strong>{request.requesterName}:</strong> {request.reason}</p></div><button type="button" onClick={() => setReview(open ? null : { id: request.id, clusterId: String(clusters[0]?.id ?? ""), traffic: "2", category: "community", reason: "" })} className={secondaryButton}>Review</button></div>{open && review && <div className="mt-4 grid gap-3 border-t border-[#e5ded6] pt-4 sm:grid-cols-2">{!request.requestedLocationId && <><label className="text-sm font-semibold">Directory cluster<select value={review.clusterId} onChange={(event) => setReview({ ...review, clusterId: event.target.value })} className={`${fieldClass} mt-2`}>{clusters.map((cluster) => <option key={cluster.id} value={cluster.id}>{cluster.region} · {cluster.name}</option>)}</select></label><label className="text-sm font-semibold">Place category<select value={review.category} onChange={(event) => setReview({ ...review, category: event.target.value as "community" | "campus" | "strip" })} className={`${fieldClass} mt-2`}><option value="community">Community</option><option value="campus">University campus</option><option value="strip">The Strip</option></select></label><label className="text-sm font-semibold">Traffic capacity guide<select value={review.traffic} onChange={(event) => setReview({ ...review, traffic: event.target.value })} className={`${fieldClass} mt-2`}><option value="1">1 — low</option><option value="2">2 — normal</option><option value="3">3 — busy</option><option value="4">4 — very busy</option></select></label></>}<label className="text-sm font-semibold sm:col-span-2">Decision reason<textarea minLength={2} maxLength={500} value={review.reason} onChange={(event) => setReview({ ...review, reason: event.target.value })} className={`${fieldClass} mt-2 min-h-20 py-3`} /></label><div className="flex flex-wrap gap-2 sm:col-span-2"><button type="button" disabled={busy === `review:${request.id}`} onClick={() => void decide(request, "approved")} className={primaryButton}><Check className="size-4" aria-hidden="true" />Approve</button><button type="button" disabled={busy === `review:${request.id}`} onClick={() => void decide(request, "declined")} className={secondaryButton}><X className="size-4" aria-hidden="true" />Decline</button></div></div>}</article>;
            })}
            {leaderRequests.every((request) => request.status !== "pending") && <p className="rounded-2xl bg-[#f4f1ed] p-5 text-sm text-[#716b63]">No place requests are waiting.</p>}
          </div>
        </section>
      )}
    </div>
  );
}

function PlaceCard({ location, favorite, busy, onToggle }: {
  location: DirectoryLocation & { region?: string; clusterName?: string; category?: "campus" | "strip" | "community" };
  favorite: boolean;
  busy: string;
  onToggle: (input: { locationId?: number; region?: string }, favorite: boolean) => Promise<void>;
}) {
  return <article className="flex items-start gap-3 rounded-2xl border border-[#e4ddd5] bg-white p-4"><span className="grid size-10 shrink-0 place-items-center rounded-xl bg-[#eee3dc] text-[#914530]"><MapPin className="size-5" aria-hidden="true" /></span><div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2"><h3 className="font-semibold">{location.name}</h3>{location.category && location.category !== "community" && <span className="rounded-full bg-[#f2e7df] px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.07em] text-[#814632]">{location.category === "campus" ? "Campus" : "Strip"}</span>}</div><p className="mt-1 text-xs leading-5 text-[#716b63]">{location.address}{location.region ? ` · ${location.region}` : ""}</p><p className="mt-1 text-xs font-semibold text-[#776f66]">Traffic capacity guide: {location.traffic}/4</p></div><button type="button" disabled={busy === `location:${location.id}`} onClick={() => void onToggle({ locationId: location.id }, !favorite)} aria-pressed={favorite} aria-label={`${favorite ? "Remove" : "Add"} ${location.name} ${favorite ? "from" : "to"} favorites`} className={`grid size-11 shrink-0 place-items-center rounded-xl border ${favorite ? "border-[#d69b87] bg-[#fff0e9] text-[#913f2b]" : "border-[#d8d1c9] text-[#6f6961]"}`}><Heart className={`size-5 ${favorite ? "fill-current" : ""}`} aria-hidden="true" /></button></article>;
}
