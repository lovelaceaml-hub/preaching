"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { SLOTS, trafficDef } from "@/lib/constants";
import { formatDate, formatDateLong, preachingDays, todayLV } from "@/lib/dates";
import { useLang } from "@/lib/i18n";
import { GroupChip } from "@/components/GroupChip";
import { TrafficBadge, TrafficLegend } from "@/components/TrafficBadge";
import type { ClusterRow, LocationRow, SignupRow } from "@/lib/db/types";

interface LocWithContext extends LocationRow {
  clusterName: string;
  region: string;
}

export default function DispatchPage() {
  const { t, lang } = useLang();
  const today = todayLV();
  const dates = useMemo(() => preachingDays(today, 4), [today]);

  const [passcode, setPasscode] = useState("");
  const [authed, setAuthed] = useState(false);
  const [authError, setAuthError] = useState("");

  const [date, setDate] = useState(dates[0]);
  const [slot, setSlot] = useState(SLOTS[0].key);
  const [clusters, setClusters] = useState<ClusterRow[]>([]);
  const [signups, setSignups] = useState<SignupRow[]>([]);
  const [assigning, setAssigning] = useState<SignupRow | null>(null);
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState("");
  const dialogRef = useRef<HTMLDivElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    fetch("/api/admin", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "check" }),
    }).then((response) => setAuthed(response.ok));
  }, []);

  async function check(code: string) {
    setAuthError("");
    const res = await fetch("/api/admin", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ passcode: code, action: "login" }),
    });
    if (res.ok) {
      setPasscode("");
      setAuthed(true);
    } else {
      setAuthError(lang === "es" ? "Código incorrecto" : "Wrong passcode");
    }
  }

  const load = useCallback(() => {
    fetch(`/api/signups?date=${date}&view=roster`, { cache: "no-store" })
      .then(async (response) => {
        const data = await response.json().catch(() => null);
        if (!response.ok) throw new Error(data?.error ?? "Sign-ups could not be loaded.");
        setSignups(Array.isArray(data.signups) ? data.signups : []);
        setActionError("");
      })
      .catch((reason) => setActionError(reason instanceof Error ? reason.message : "Sign-ups could not be loaded."));
  }, [date]);

  useEffect(() => {
    if (!authed) return;
    fetch("/api/directory")
      .then((r) => r.json())
      .then((d) => setClusters(d.clusters ?? []));
  }, [authed]);

  useEffect(() => {
    if (!authed) return;
    load();
    const id = setInterval(load, 30000);
    return () => clearInterval(id);
  }, [authed, load]);

  const locations: LocWithContext[] = useMemo(
    () =>
      clusters.flatMap((c) =>
        c.locations
          .filter((l) => l.active)
          .map((l) => ({ ...l, clusterName: c.name, region: c.region }))
      ),
    [clusters]
  );
  const locById = useMemo(() => new Map(locations.map((l) => [l.id, l])), [locations]);

  const slotSignups = useMemo(() => signups.filter((s) => s.slot === slot), [signups, slot]);
  const pool = useMemo(() => slotSignups.filter((s) => s.locationId === null), [slotSignups]);
  const assigned = useMemo(() => slotSignups.filter((s) => s.locationId !== null), [slotSignups]);

  const headcount = useMemo(() => {
    const m = new Map<number, number>();
    for (const s of assigned) m.set(s.locationId!, (m.get(s.locationId!) ?? 0) + 1);
    return m;
  }, [assigned]);

  const byLocation = useMemo(() => {
    const m = new Map<number, SignupRow[]>();
    for (const s of assigned) {
      const list = m.get(s.locationId!) ?? [];
      list.push(s);
      m.set(s.locationId!, list);
    }
    return m;
  }, [assigned]);

  const uncoveredBusy = useMemo(
    () => locations.filter((l) => l.traffic === 4 && !(headcount.get(l.id) ?? 0)).length,
    [locations, headcount]
  );

  const pickerLocations = useMemo(() => {
    const q = search.trim().toLowerCase();
    return locations
      .filter(
        (l) =>
          !q ||
          l.name.toLowerCase().includes(q) ||
          l.clusterName.toLowerCase().includes(q) ||
          l.region.toLowerCase().includes(q) ||
          l.address.toLowerCase().includes(q)
      )
      .sort(
        (a, b) =>
          b.traffic - a.traffic ||
          (headcount.get(a.id) ?? 0) - (headcount.get(b.id) ?? 0) ||
          a.region.localeCompare(b.region)
      )
      .slice(0, 60);
  }, [locations, search, headcount]);

  async function assign(signupId: number, locationId: number | null) {
    setBusy(true);
    setActionError("");
    try {
      const response = await fetch("/api/admin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "assign-signup", signupId, locationId }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new Error(data?.error ?? "The assignment could not be saved.");
      setAssigning(null);
      setSearch("");
      load();
    } catch (reason) {
      setActionError(reason instanceof Error ? reason.message : "The assignment could not be saved.");
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (!assigning) return;
    returnFocusRef.current = document.activeElement as HTMLElement | null;
    const dialog = dialogRef.current;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setAssigning(null);
        return;
      }
      if (event.key !== "Tab" || !dialog) return;
      const controls = [...dialog.querySelectorAll<HTMLElement>(
        'button:not([disabled]), input:not([disabled]), select:not([disabled]), [href], [tabindex]:not([tabindex="-1"])',
      )];
      if (!controls.length) return;
      const first = controls[0];
      const last = controls.at(-1)!;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      requestAnimationFrame(() => returnFocusRef.current?.focus());
    };
  }, [assigning]);

  if (!authed) {
    return (
      <div className="mx-auto mt-10 max-w-sm space-y-4 rounded-2xl border border-gray-200 bg-white p-6 shadow-sm">
        <h1 className="text-lg font-bold">{t("dispatch")}</h1>
        <label htmlFor="dispatch-passcode" className="text-sm font-semibold text-gray-800">Passcode</label>
        <input
          id="dispatch-passcode"
          type="password"
          value={passcode}
          onChange={(e) => setPasscode(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && check(passcode)}
          className="w-full rounded-xl border border-gray-300 px-4 py-3 focus:border-indigo-500 focus:outline-none"
        />
        {authError && <p role="alert" className="text-sm font-medium text-red-600">{authError}</p>}
        <button
          onClick={() => check(passcode)}
          className="w-full rounded-xl bg-indigo-600 py-3 font-semibold text-white"
        >
          Enter
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-bold">{t("dispatch")}</h1>
      {actionError && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700">{actionError}</p>}

      {/* date chips */}
      <div className="flex flex-wrap gap-2">
        {dates.map((d) => (
          <button
            key={d}
            onClick={() => setDate(d)}
            className={`rounded-full border px-3 py-1.5 text-sm font-semibold ${
              d === date
                ? "border-indigo-600 bg-indigo-600 text-white"
                : "border-gray-300 bg-white text-gray-700"
            }`}
          >
            {d === today ? t("today") : formatDate(d, lang)}
          </button>
        ))}
      </div>
      <p className="text-sm font-medium text-indigo-900">{formatDateLong(date, lang)}</p>

      {/* slot tabs with pool counts */}
      <div className="grid grid-cols-4 gap-1.5">
        {SLOTS.map((s) => {
          const n = signups.filter((x) => x.slot === s.key).length;
          const un = signups.filter((x) => x.slot === s.key && x.locationId === null).length;
          return (
            <button
              key={s.key}
              onClick={() => setSlot(s.key)}
              className={`rounded-lg border px-1 py-2 text-center text-xs font-semibold ${
                slot === s.key
                  ? "border-indigo-600 bg-indigo-50 text-indigo-900"
                  : "border-gray-200 bg-white text-gray-600"
              }`}
            >
              {s.label}
              <div className="mt-0.5 font-normal">
                {n}
                {un > 0 && <span className="ml-1 rounded bg-orange-100 px-1 text-orange-700">{un}⏳</span>}
              </div>
            </button>
          );
        })}
      </div>

      {uncoveredBusy > 0 && assigned.length + pool.length > 0 && (
        <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm font-medium text-red-800">
          🔴 {uncoveredBusy} {t("uncoveredBusy")}
        </p>
      )}

      {/* unassigned pool */}
      <section className="rounded-2xl border-2 border-dashed border-orange-300 bg-orange-50/60 p-3">
        <h2 className="mb-2 text-sm font-bold text-orange-900">
          ⏳ {t("availablePool")} ({pool.length})
        </h2>
        {pool.length === 0 ? (
          <p className="text-sm text-orange-800/70">—</p>
        ) : (
          <div className="space-y-1.5">
            {pool.map((s) => (
              <div
                key={s.id}
                className="flex items-center justify-between gap-2 rounded-lg bg-white px-3 py-2 shadow-sm"
              >
                <GroupChip name={s.name} group={s.group} />
                <button
                  onClick={() => setAssigning(s)}
                  className="shrink-0 rounded-md bg-indigo-600 px-3 py-1.5 text-xs font-bold text-white"
                >
                  {t("assign")} →
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* assigned by location */}
      <section className="space-y-2">
        {[...byLocation.entries()]
          .sort((a, b) => (locById.get(b[0])?.traffic ?? 0) - (locById.get(a[0])?.traffic ?? 0))
          .map(([locId, rows]) => {
            const l = locById.get(locId);
            return (
              <div
                key={locId}
                className={`rounded-xl border border-l-4 border-gray-200 bg-white p-3 shadow-sm ${
                  trafficDef(l?.traffic ?? 2).bar
                }`}
              >
                <div className="mb-1.5 flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold">{l?.name ?? `#${locId}`}</span>
                  {l && <TrafficBadge level={l.traffic} showTeams />}
                  <span className="text-xs text-gray-500">{l?.clusterName}</span>
                </div>
                <div className="space-y-1">
                  {rows.map((s) => (
                    <div key={s.id} className="flex items-center justify-between gap-2">
                      <GroupChip name={s.name} group={s.group} small />
                      <div className="flex gap-1">
                        <button
                          onClick={() => setAssigning(s)}
                          className="rounded border border-gray-300 bg-white px-2 py-0.5 text-[11px] font-semibold text-gray-600"
                        >
                          ↔
                        </button>
                        <button
                          onClick={() => assign(s.id, null)}
                          className="rounded border border-orange-300 bg-orange-50 px-2 py-0.5 text-[11px] font-semibold text-orange-700"
                        >
                          {t("unassign")}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
      </section>

      <div className="rounded-xl border border-gray-200 bg-white p-3">
        <TrafficLegend />
      </div>

      {/* assignment sheet */}
      {assigning && (
        <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/40 sm:items-center" aria-hidden="false">
          <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="dispatch-dialog-title" className="max-h-[85vh] w-full max-w-lg overflow-y-auto rounded-t-2xl bg-white p-4 sm:rounded-2xl">
            <div className="mb-3 flex items-center justify-between">
              <div>
                <h3 id="dispatch-dialog-title" className="font-bold">{t("assignTo")}</h3>
                <div className="mt-1">
                  <GroupChip name={assigning.name} group={assigning.group} />
                  <span className="ml-2 text-xs text-gray-500">
                    {SLOTS.find((x) => x.key === assigning.slot)?.label}
                  </span>
                </div>
              </div>
              <button
                onClick={() => setAssigning(null)}
                aria-label="Close assignment dialog"
                className="rounded-md border border-gray-300 px-3 py-1.5 text-sm"
              >
                Close
              </button>
            </div>
            <input
              autoFocus
              aria-label={t("searchPlaceholder")}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t("searchPlaceholder")}
              className="mb-3 w-full rounded-xl border border-gray-300 px-4 py-2.5 focus:border-indigo-500 focus:outline-none"
            />
            <div className="space-y-1.5">
              {pickerLocations.map((l) => {
                const n = headcount.get(l.id) ?? 0;
                return (
                  <button
                    key={l.id}
                    disabled={busy}
                    onClick={() => assign(assigning.id, l.id)}
                    className={`flex w-full items-center justify-between gap-2 rounded-lg border border-l-4 border-gray-200 bg-white px-3 py-2 text-left hover:bg-indigo-50 ${
                      trafficDef(l.traffic).bar
                    }`}
                  >
                    <span>
                      <span className="block text-sm font-medium">{l.name}</span>
                      <span className="block text-xs text-gray-500">
                        {l.clusterName} · {l.region}
                      </span>
                    </span>
                    <span className="flex shrink-0 flex-col items-end gap-1">
                      <TrafficBadge level={l.traffic} />
                      <span className={`text-xs font-semibold ${n > 0 ? "text-emerald-700" : "text-gray-400"}`}>
                        {n} 👤
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
