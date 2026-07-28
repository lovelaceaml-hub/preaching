"use client";

import { useCallback, useEffect, useState } from "react";
import { LOCATION_TYPES, SLOTS, TRAFFIC } from "@/lib/constants";
import { formatDateLong, todayLV } from "@/lib/dates";
import { useLang } from "@/lib/i18n";
import { GroupChip } from "@/components/GroupChip";
import type { ClusterRow, SignupRow } from "@/lib/db/types";

export default function AdminPage() {
  const { lang } = useLang();
  const [passcode, setPasscode] = useState("");
  const [authed, setAuthed] = useState(false);
  const [error, setError] = useState("");

  const [clusters, setClusters] = useState<ClusterRow[]>([]);
  const [regions, setRegions] = useState<string[]>([]);
  const [date, setDate] = useState(todayLV());
  const [signups, setSignups] = useState<SignupRow[]>([]);

  // add-location form
  const [newLoc, setNewLoc] = useState({
    clusterId: "",
    region: "",
    clusterName: "",
    crossStreets: "",
    name: "",
    chain: "",
    type: "grocery",
    address: "",
    traffic: "2",
  });
  const [message, setMessage] = useState("");

  const loadDirectory = useCallback(() => {
    fetch("/api/directory")
      .then((r) => r.json())
      .then((d) => {
        setRegions(d.regions ?? []);
        setClusters(d.clusters ?? []);
      });
  }, []);

  const loadSignups = useCallback(() => {
    fetch(`/api/signups?date=${date}&view=roster`, { cache: "no-store" })
      .then(async (response) => {
        const data = await response.json().catch(() => null);
        if (!response.ok) throw new Error(data?.error ?? "Sign-ups could not be loaded.");
        setSignups(data.signups ?? []);
      })
      .catch((reason) => setError(reason instanceof Error ? reason.message : "Sign-ups could not be loaded."));
  }, [date]);

  useEffect(() => {
    fetch("/api/admin", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "check" }),
    }).then((response) => setAuthed(response.ok));
  }, []);

  useEffect(() => {
    if (authed) {
      loadDirectory();
      loadSignups();
    }
  }, [authed, loadDirectory, loadSignups]);

  async function check(code: string) {
    setError("");
    const res = await fetch("/api/admin", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ passcode: code, action: "login" }),
    });
    if (res.ok) {
      setPasscode("");
      setAuthed(true);
    } else {
      setError(lang === "es" ? "Código incorrecto" : "Wrong passcode");
    }
  }

  async function adminPost(body: Record<string, unknown>) {
    const res = await fetch("/api/admin", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return res;
  }

  async function deleteSignup(id: number) {
    if (!confirm("Delete this sign-up?")) return;
    const response = await fetch(`/api/signups?id=${id}`, {
      method: "DELETE",
    });
    if (!response.ok) {
      const data = await response.json().catch(() => null);
      setError(data?.error ?? "The sign-up could not be deleted.");
      return;
    }
    loadSignups();
  }

  async function toggleLocation(id: number, active: boolean) {
    const response = await adminPost({ action: "toggle-location", locationId: id, active });
    if (!response.ok) {
      setError("The location could not be updated.");
      return;
    }
    loadDirectory();
  }

  async function setTraffic(id: number, traffic: number) {
    const response = await adminPost({ action: "set-traffic", locationId: id, traffic });
    if (!response.ok) {
      setError("The traffic grade could not be updated.");
      return;
    }
    loadDirectory();
  }

  async function addLocation() {
    setMessage("");
    const res = await adminPost({
      action: "add-location",
      clusterId: newLoc.clusterId ? Number(newLoc.clusterId) : undefined,
      region: newLoc.region || undefined,
      clusterName: newLoc.clusterName || undefined,
      crossStreets: newLoc.crossStreets || undefined,
      name: newLoc.name,
      chain: newLoc.chain,
      type: newLoc.type,
      address: newLoc.address,
      traffic: Number(newLoc.traffic),
    });
    const data = await res.json();
    if (!res.ok) {
      setMessage(`⚠ ${data.error}`);
    } else {
      setMessage("✓ Location added");
      setNewLoc({ ...newLoc, name: "", chain: "", address: "", clusterName: "", crossStreets: "" });
      loadDirectory();
    }
  }

  if (!authed) {
    return (
      <div className="mx-auto mt-10 max-w-sm space-y-4 rounded-2xl border border-gray-200 bg-white p-6 shadow-sm">
        <h1 className="text-lg font-bold">Coordinator sign-in</h1>
        <label htmlFor="admin-passcode" className="text-sm font-semibold text-gray-800">Passcode</label>
        <input
          id="admin-passcode"
          type="password"
          value={passcode}
          onChange={(e) => setPasscode(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && check(passcode)}
          className="w-full rounded-xl border border-gray-300 px-4 py-3 focus:border-indigo-500 focus:outline-none"
        />
        {error && <p role="alert" className="text-sm font-medium text-red-600">{error}</p>}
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
    <div className="space-y-8">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-xl font-bold">Admin</h1>
        <button
          type="button"
          onClick={async () => {
            await adminPost({ action: "logout" });
            setAuthed(false);
          }}
          className="min-h-11 rounded-xl border border-gray-300 bg-white px-3 text-sm font-semibold text-gray-700"
        >
          Sign out
        </button>
      </div>

      {/* Sign-ups management */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="font-semibold">Sign-ups</h2>
          <input
            type="date"
            aria-label="Sign-up date"
            value={date}
            onChange={(e) => e.target.value && setDate(e.target.value)}
            className="rounded-md border border-gray-300 bg-white px-2 py-1.5 text-sm"
          />
        </div>
        <p className="text-sm text-gray-500">
          {formatDateLong(date, lang)} — {signups.length} sign-ups
        </p>
        <div className="space-y-1.5">
          {signups.map((s) => {
            const loc = clusters.flatMap((c) => c.locations).find((l) => l.id === s.locationId);
            return (
              <div
                key={s.id}
                className="flex items-center justify-between gap-2 rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm"
              >
                <span className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs text-gray-500">
                    {SLOTS.find((x) => x.key === s.slot)?.label}
                  </span>
                  <GroupChip name={s.name} group={s.group} small />
                  <span className="text-xs text-gray-600">{loc?.name ?? `#${s.locationId}`}</span>
                </span>
                <button
                  onClick={() => deleteSignup(s.id)}
                  className="shrink-0 rounded bg-red-50 px-2 py-1 text-xs font-semibold text-red-700"
                >
                  Delete
                </button>
              </div>
            );
          })}
          {signups.length === 0 && <p className="text-sm text-gray-400">None for this date.</p>}
        </div>
      </section>

      {/* Add location */}
      <section className="space-y-3 rounded-2xl border border-gray-200 bg-white p-4">
        <h2 className="font-semibold">Add a location</h2>
        <div className="grid gap-2">
          <select
            aria-label="Existing location cluster"
            value={newLoc.clusterId}
            onChange={(e) => setNewLoc({ ...newLoc, clusterId: e.target.value })}
            className="rounded-md border border-gray-300 bg-white px-2 py-2 text-sm"
          >
            <option value="">— New cluster (fill region & name below) —</option>
            {clusters.map((c) => (
              <option key={c.id} value={c.id}>
                {c.region} → {c.name}
              </option>
            ))}
          </select>
          {!newLoc.clusterId && (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <select
                aria-label="New cluster region"
                value={newLoc.region}
                onChange={(e) => setNewLoc({ ...newLoc, region: e.target.value })}
                className="rounded-md border border-gray-300 bg-white px-2 py-2 text-sm"
              >
                <option value="">Region…</option>
                {regions.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
              <input
                aria-label="New cluster name"
                value={newLoc.clusterName}
                onChange={(e) => setNewLoc({ ...newLoc, clusterName: e.target.value })}
                placeholder="New cluster name"
                className="rounded-md border border-gray-300 px-2 py-2 text-sm"
              />
              <input
                aria-label="Cross streets"
                value={newLoc.crossStreets}
                onChange={(e) => setNewLoc({ ...newLoc, crossStreets: e.target.value })}
                placeholder="Cross streets"
                className="rounded-md border border-gray-300 px-2 py-2 text-sm"
              />
            </div>
          )}
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <input
              aria-label="Location name"
              value={newLoc.name}
              onChange={(e) => setNewLoc({ ...newLoc, name: e.target.value })}
              placeholder="Store name, e.g. Smith's (Ann & Jones)"
              className="rounded-md border border-gray-300 px-2 py-2 text-sm sm:col-span-2"
            />
            <select
              aria-label="Location type"
              value={newLoc.type}
              onChange={(e) => setNewLoc({ ...newLoc, type: e.target.value })}
              className="rounded-md border border-gray-300 bg-white px-2 py-2 text-sm"
            >
              {LOCATION_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <input
              aria-label="Location chain"
              value={newLoc.chain}
              onChange={(e) => setNewLoc({ ...newLoc, chain: e.target.value })}
              placeholder="Chain (Smith's, Walmart…)"
              className="rounded-md border border-gray-300 px-2 py-2 text-sm"
            />
            <input
              aria-label="Location address"
              value={newLoc.address}
              onChange={(e) => setNewLoc({ ...newLoc, address: e.target.value })}
              placeholder="Full address"
              className="rounded-md border border-gray-300 px-2 py-2 text-sm"
            />
            <select
              aria-label="Location traffic grade"
              value={newLoc.traffic}
              onChange={(e) => setNewLoc({ ...newLoc, traffic: e.target.value })}
              className="rounded-md border border-gray-300 bg-white px-2 py-2 text-sm"
            >
              {TRAFFIC.map((tr) => (
                <option key={tr.level} value={tr.level}>
                  Traffic: {tr.en}
                </option>
              ))}
            </select>
          </div>
          <button
            onClick={addLocation}
            className="rounded-xl bg-indigo-600 py-2.5 font-semibold text-white"
          >
            Add location
          </button>
          {message && <p className="text-sm font-medium">{message}</p>}
        </div>
      </section>

      {/* Location list with enable/disable */}
      <section className="space-y-3">
        <h2 className="font-semibold">All locations (tap to enable/disable)</h2>
        <div className="space-y-2">
          {clusters.map((c) => (
            <details key={c.id} className="rounded-lg border border-gray-200 bg-white">
              <summary className="cursor-pointer px-3 py-2 text-sm font-medium">
                {c.region} → {c.name}{" "}
                <span className="text-xs text-gray-400">({c.locations.length})</span>
              </summary>
              <div className="space-y-1 border-t border-gray-100 p-2">
                {c.locations.map((l) => (
                  <div
                    key={l.id}
                    className={`flex w-full items-center justify-between gap-2 rounded px-2 py-1.5 text-sm ${
                      l.active ? "bg-emerald-50 text-gray-800" : "bg-gray-100 text-gray-400 line-through"
                    }`}
                  >
                    <span className="min-w-0 flex-1 truncate">{l.name}</span>
                    <select
                      aria-label={`Traffic grade for ${l.name}`}
                      value={l.traffic}
                      onChange={(e) => setTraffic(l.id, Number(e.target.value))}
                      className="rounded border border-gray-300 bg-white px-1 py-0.5 text-xs text-gray-800"
                    >
                      {TRAFFIC.map((tr) => (
                        <option key={tr.level} value={tr.level}>
                          {tr.en}
                        </option>
                      ))}
                    </select>
                    <button
                      onClick={() => toggleLocation(l.id, !l.active)}
                      className="shrink-0 rounded border border-gray-300 bg-white px-2 py-0.5 text-xs font-semibold text-gray-600"
                    >
                      {l.active ? "on" : "off"}
                    </button>
                  </div>
                ))}
              </div>
            </details>
          ))}
        </div>
      </section>
    </div>
  );
}
