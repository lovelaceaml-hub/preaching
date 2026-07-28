"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { GROUPS, SLOTS } from "@/lib/constants";
import { formatDate, formatDateLong, nextPreachingDay, preachingDays, todayLV } from "@/lib/dates";
import { getDeviceToken, getProfile, saveProfile } from "@/lib/client";
import { useLang } from "@/lib/i18n";
import { GroupChip } from "@/components/GroupChip";
import { TrafficBadge } from "@/components/TrafficBadge";
import type { ClusterRow, LocationRow, PublicSignupRow } from "@/lib/db/types";

type Step = "date" | "place" | "time" | "you" | "done";

export default function SignupPage() {
  const { t, lang } = useLang();
  const today = todayLV();

  const [step, setStep] = useState<Step>("date");
  const [clusters, setClusters] = useState<ClusterRow[]>([]);
  const [regions, setRegions] = useState<string[]>([]);
  const [date, setDate] = useState(() => nextPreachingDay(today));
  const [region, setRegion] = useState<string | null>(null);
  const [location, setLocation] = useState<LocationRow | null>(null);
  const [locationCluster, setLocationCluster] = useState<ClusterRow | null>(null);
  const [slots, setSlots] = useState<string[]>([]);
  const [daySignups, setDaySignups] = useState<PublicSignupRow[]>([]);
  const [name, setName] = useState("");
  const [group, setGroup] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    fetch("/api/directory", { cache: "no-store" })
      .then(async (response) => {
        const data = await response.json().catch(() => null);
        if (!response.ok) throw new Error(data?.error ?? "Locations could not be loaded.");
        return data;
      })
      .then((d) => {
        setRegions(d.regions ?? []);
        setClusters(d.clusters ?? []);
      })
      .catch((reason) => setError(reason instanceof Error ? reason.message : "Locations could not be loaded."));
    const p = getProfile();
    setName(p.name);
    setGroup(p.group);
  }, []);

  useEffect(() => {
    if (step === "time" || step === "place") {
      const controller = new AbortController();
      fetch(`/api/signups?date=${date}`, { signal: controller.signal, cache: "no-store" })
        .then(async (response) => {
          const data = await response.json().catch(() => null);
          if (!response.ok) throw new Error(data?.error ?? "Sign-ups could not be loaded.");
          setDaySignups(data.signups ?? []);
        })
        .catch((reason) => {
          if (reason instanceof DOMException && reason.name === "AbortError") return;
          setError(lang === "es" ? "No se pudieron cargar las inscripciones." : "Sign-ups could not be loaded. Try again.");
        });
      return () => controller.abort();
    }
  }, [step, date, lang]);

  // Preaching days only: the next ~3 weeks of Mondays–Thursdays.
  const dates = useMemo(() => preachingDays(today, 12), [today]);
  const regionClusters = clusters.filter(
    (c) => c.region === region && c.locations.some((l) => l.active)
  );
  const slotSignups = (slot: string) =>
    daySignups.filter((s) => s.locationId === (location ? location.id : null) && s.slot === slot);
  const signupsAtLocation = (locId: number) => daySignups.filter((s) => s.locationId === locId).length;

  async function submit() {
    setError("");
    if (!name.trim() || !group) {
      setError(lang === "es" ? "Escribe tu nombre y elige tu grupo." : "Enter your name and pick your group.");
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch("/api/signups", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          date,
          slots,
          locationId: location ? location.id : null,
          name: name.trim(),
          group,
          token: getDeviceToken(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Something went wrong");
      } else {
        saveProfile(name.trim(), group);
        setStep("done");
      }
    } catch {
      setError("Network error — try again");
    } finally {
      setSubmitting(false);
    }
  }

  function reset() {
    setStep("date");
    setRegion(null);
    setLocation(null);
    setLocationCluster(null);
    setSlots([]);
    setError("");
  }

  const stepTitles: Record<Step, string> = {
    date: t("stepDate"),
    place: t("stepPlace"),
    time: t("stepTime"),
    you: t("stepYou"),
    done: t("signedUp"),
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-bold">{stepTitles[step]}</h1>
        {step !== "date" && step !== "done" && (
          <button
            onClick={() => {
              if (step === "place") {
                if (region) setRegion(null);
                else setStep("date");
              }
              else if (step === "time") setStep("place");
              else if (step === "you") setStep("time");
            }}
            className="rounded-md border border-gray-300 bg-white px-3 py-1 text-sm text-gray-700"
          >
            ← {t("back")}
          </button>
        )}
      </div>

      {/* breadcrumbs of what's chosen so far */}
      {step !== "date" && step !== "done" && (
        <div className="flex flex-wrap gap-2 text-xs text-gray-600">
          <span className="rounded-full bg-indigo-50 px-2 py-1 font-medium text-indigo-800">
            {formatDate(date, lang)}
          </span>
          {location && (
            <span className="rounded-full bg-indigo-50 px-2 py-1 font-medium text-indigo-800">
              {location.name}
            </span>
          )}
          {slots.length > 0 && (
            <span className="rounded-full bg-indigo-50 px-2 py-1 font-medium text-indigo-800">
              {slots
                .slice()
                .sort()
                .map((s) => SLOTS.find((x) => x.key === s)?.label)
                .join(", ")}
            </span>
          )}
        </div>
      )}

      {step === "date" && (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {dates.map((d) => (
            <button
              key={d}
              onClick={() => {
                setDate(d);
                setStep("place");
              }}
              className={`rounded-xl border px-3 py-3 text-left text-sm font-medium shadow-sm ${
                d === date ? "border-indigo-500 bg-indigo-50" : "border-gray-200 bg-white hover:bg-gray-50"
              }`}
            >
              <div className="text-xs uppercase text-gray-500">
                {d === today ? t("today") : " "}
              </div>
              {formatDate(d, lang)}
            </button>
          ))}
        </div>
      )}

      {step === "place" && !region && (
        <div className="grid gap-2">
          <button
            onClick={() => {
              setLocation(null);
              setLocationCluster(null);
              setSlots([]);
              setStep("time");
            }}
            className="flex items-center gap-3 rounded-xl border-2 border-dashed border-indigo-300 bg-indigo-50 px-4 py-3 text-left font-semibold text-indigo-900 shadow-sm hover:bg-indigo-100"
          >
            <span className="text-xl">🚐</span>
            {t("anywhere")}
          </button>
          {regions.map((r) => {
            const count = clusters
              .filter((c) => c.region === r)
              .reduce((n, c) => n + c.locations.filter((l) => l.active).length, 0);
            return (
              <button
                key={r}
                onClick={() => setRegion(r)}
                className="flex items-center justify-between rounded-xl border border-gray-200 bg-white px-4 py-3 text-left font-medium shadow-sm hover:bg-gray-50"
              >
                <span>{r}</span>
                <span className="text-xs text-gray-500">{count}</span>
              </button>
            );
          })}
        </div>
      )}

      {step === "place" && region && (
        <div className="space-y-3">
          {regionClusters.map((c) => (
            <div key={c.id} className="rounded-xl border border-gray-200 bg-white p-3 shadow-sm">
              <div className="mb-0.5 text-sm font-semibold text-gray-900">{c.name}</div>
              <div className="mb-2 text-xs text-gray-500">{c.crossStreets}</div>
              <div className="grid gap-1.5">
                {c.locations
                  .filter((l) => l.active)
                  .map((l) => {
                    const n = signupsAtLocation(l.id);
                    return (
                      <button
                        key={l.id}
                        onClick={() => {
                          setLocation(l);
                          setLocationCluster(c);
                          setSlots([]);
                          setStep("time");
                        }}
                        className="flex items-center justify-between gap-2 rounded-lg border border-gray-100 bg-gray-50 px-3 py-2 text-left text-sm hover:border-indigo-300 hover:bg-indigo-50"
                      >
                        <span className="font-medium">{l.name}</span>
                        <span className="flex shrink-0 items-center gap-1.5">
                          {n > 0 && (
                            <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-800">
                              {n} ✓
                            </span>
                          )}
                          <TrafficBadge level={l.traffic} />
                        </span>
                      </button>
                    );
                  })}
              </div>
            </div>
          ))}
        </div>
      )}

      {step === "time" && (
        <div className="space-y-3">
          <p className="flex flex-wrap items-center gap-2 text-sm text-gray-600">
            {location ? (
              <>
                {location.name} · {locationCluster?.crossStreets}
                <TrafficBadge level={location.traffic} showTeams />
              </>
            ) : (
              <>{t("anywhere")}</>
            )}
          </p>
          <div className="grid gap-2">
            {SLOTS.map((s) => {
              const taken = slotSignups(s.key);
              const selected = slots.includes(s.key);
              return (
                <button
                  key={s.key}
                  onClick={() =>
                    setSlots((prev) =>
                      prev.includes(s.key) ? prev.filter((x) => x !== s.key) : [...prev, s.key]
                    )
                  }
                  className={`flex items-center justify-between gap-2 rounded-xl border px-4 py-3 text-left shadow-sm ${
                    selected
                      ? "border-indigo-500 bg-indigo-50"
                      : "border-gray-200 bg-white hover:bg-gray-50"
                  }`}
                >
                  <div>
                    <div className="text-sm font-semibold">
                      {s.label} – {s.end}
                    </div>
                    {taken.length === 1 && (
                      <div className="text-xs font-medium text-orange-700">{t("needsPartner")}</div>
                    )}
                  </div>
                  <div className="flex max-w-[55%] flex-wrap justify-end gap-1">
                    {taken.length > 0 && (
                      <span className="text-xs font-semibold text-gray-700">
                        {taken.length} {taken.length === 1 ? "person" : "people"}
                      </span>
                    )}
                    {selected && <span className="text-lg text-indigo-600">✓</span>}
                  </div>
                </button>
              );
            })}
          </div>
          <button
            disabled={slots.length === 0}
            onClick={() => setStep("you")}
            className="w-full rounded-xl bg-indigo-600 py-3 font-semibold text-white shadow disabled:opacity-40"
          >
            {t("next")} →
          </button>
        </div>
      )}

      {step === "you" && (
        <div className="space-y-4">
          <div>
            <label className="mb-1 block text-sm font-medium text-gray-700">{t("yourName")}</label>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={40}
              className="w-full rounded-xl border border-gray-300 bg-white px-4 py-3 text-base shadow-sm focus:border-indigo-500 focus:outline-none"
              placeholder={lang === "es" ? "Nombre y apellido" : "First & last name"}
            />
          </div>
          <div>
            <label className="mb-1 block text-sm font-medium text-gray-700">{t("yourGroup")}</label>
            <div className="grid grid-cols-2 gap-2">
              {GROUPS.map((g) => (
                <button
                  key={g.key}
                  onClick={() => setGroup(g.key)}
                  className={`rounded-xl border px-3 py-2.5 text-sm font-medium ${
                    group === g.key
                      ? `${g.chip} border-2`
                      : "border-gray-200 bg-white text-gray-700 hover:bg-gray-50"
                  }`}
                  aria-pressed={group === g.key}
                >
                  {lang === "es" ? g.es : g.en}
                </button>
              ))}
            </div>
          </div>
          {error && <p role="alert" className="text-sm font-medium text-red-600">{error}</p>}
          <button
            onClick={submit}
            disabled={submitting}
            className="w-full rounded-xl bg-indigo-600 py-3 font-semibold text-white shadow disabled:opacity-40"
          >
            {submitting ? t("loading") : t("confirmBtn")}
          </button>
        </div>
      )}

      {step === "done" && (
        <div className="space-y-4 rounded-2xl border border-emerald-200 bg-emerald-50 p-6 text-center">
          <h2 className="text-lg font-bold text-emerald-900">{t("signedUp")}</h2>
          <p className="text-sm text-emerald-800">
            {formatDateLong(date, lang)} · {location ? location.name : t("awaiting")}
            <br />
            {slots
              .slice()
              .sort()
              .map((s) => SLOTS.find((x) => x.key === s)?.label)
              .join(", ")}{" "}
            · <GroupChip name={name} group={group} />
          </p>
          <div className="flex flex-col gap-2">
            <Link
              href="/board"
              className="rounded-xl bg-indigo-600 py-3 font-semibold text-white shadow"
            >
              {t("viewBoard")}
            </Link>
            <button
              onClick={reset}
              className="rounded-xl border border-gray-300 bg-white py-3 font-semibold text-gray-700"
            >
              {t("signupAnother")}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
