"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { GROUPS } from "@/lib/constants";
import { formatDate, formatDateLong, preachingDays, todayLV } from "@/lib/dates";
import { getDeviceToken, getProfile, saveProfile } from "@/lib/client";
import { useLang } from "@/lib/i18n";
import { GroupChip, GroupLegend } from "@/components/GroupChip";
import { SlotTimeline } from "@/components/SlotTimeline";
import type { MySignupRow, PublicSignupRow } from "@/lib/db/types";

export default function PrimeTimePage() {
  const { t, lang } = useLang();
  const today = todayLV();
  const dates = useMemo(() => preachingDays(today, 4), [today]);

  const [date, setDate] = useState(dates[0]);
  const [slots, setSlots] = useState<string[]>([]);
  const [daySignups, setDaySignups] = useState<PublicSignupRow[] | null>(null);
  const [mySlots, setMySlots] = useState<Set<string>>(new Set());
  const [loadError, setLoadError] = useState("");
  const [name, setName] = useState("");
  const [group, setGroup] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(false);

  useEffect(() => {
    const p = getProfile();
    setName(p.name);
    setGroup(p.group);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setDaySignups(null);
    setLoadError("");
    const token = getDeviceToken();
    Promise.all([
      fetch(`/api/signups?date=${date}`, { signal: controller.signal, cache: "no-store" }),
      fetch("/api/signups", {
        signal: controller.signal,
        cache: "no-store",
        headers: { "x-owner-token": token },
      }),
    ])
      .then(async ([dayResponse, mineResponse]) => {
        if (!dayResponse.ok || !mineResponse.ok) throw new Error("Sign-ups could not be loaded.");
        const [dayData, mineData] = await Promise.all([dayResponse.json(), mineResponse.json()]);
        setDaySignups(Array.isArray(dayData.signups) ? dayData.signups : []);
        setMySlots(new Set(
          ((mineData.signups ?? []) as MySignupRow[])
            .filter((signup) => signup.date === date)
            .map((signup) => signup.slot),
        ));
      })
      .catch((reason) => {
        if (reason instanceof DOMException && reason.name === "AbortError") return;
        setDaySignups(null);
        setLoadError(lang === "es" ? "No se pudieron cargar las inscripciones. Inténtalo de nuevo." : "Sign-ups could not be loaded. Try again.");
      });
    return () => controller.abort();
  }, [date, done, lang]);

  const perSlot = useMemo(() => {
    const m = new Map<string, number>();
    for (const s of daySignups ?? []) m.set(s.slot, (m.get(s.slot) ?? 0) + 1);
    return m;
  }, [daySignups]);

  async function submit() {
    setError("");
    if (slots.length === 0) return;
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
          locationId: null,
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
        setSlots([]);
        setDone(true);
      }
    } catch {
      setError("Network error — try again");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-5">
      <section className="rounded-2xl bg-gradient-to-br from-indigo-600 to-violet-700 p-5 text-white shadow-lg">
        <h1 className="text-xl font-bold">{t("availTitle")}</h1>
        <p className="mt-1 text-sm text-indigo-100">{t("availSubtitle")}</p>
        <p className="mt-2 text-xs text-indigo-200">{t("homeTagline")}</p>
      </section>

      {/* day picker */}
      <div className="flex flex-wrap gap-2">
        {dates.map((d) => (
          <button
            key={d}
            onClick={() => {
              setDate(d);
              setSlots([]);
              setDone(false);
            }}
            className={`rounded-full border px-3 py-1.5 text-sm font-semibold ${
              d === date
                ? "border-indigo-600 bg-indigo-600 text-white"
                : "border-gray-300 bg-white text-gray-700"
            }`}
            aria-pressed={d === date}
          >
            {d === today ? t("today") : formatDate(d, lang)}
          </button>
        ))}
      </div>

      {done ? (
        <div className="space-y-3 rounded-2xl border border-emerald-200 bg-emerald-50 p-6 text-center">
          <h2 className="text-lg font-bold text-emerald-900">{t("availDone")}</h2>
          <p className="text-sm text-emerald-800">
            {formatDateLong(date, lang)} · <GroupChip name={name} group={group} />
          </p>
          <p className="text-sm text-emerald-800">{t("availDoneNote")}</p>
          <div className="flex flex-col gap-2">
            <Link href="/me" className="rounded-xl bg-indigo-600 py-2.5 font-semibold text-white shadow">
              {t("navMe")}
            </Link>
            <button
              onClick={() => setDone(false)}
              className="rounded-xl border border-gray-300 bg-white py-2.5 font-semibold text-gray-700"
            >
              {t("signupAnother")}
            </button>
          </div>
        </div>
      ) : (
        <>
          {/* availability timeline: tap to highlight, consecutive picks merge */}
          <SlotTimeline selected={slots} onChange={setSlots} counts={perSlot} mine={mySlots} />
          {loadError && (
            <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700">
              {loadError}
            </p>
          )}

          {/* who you are */}
          <div className="space-y-3 rounded-2xl border border-gray-200 bg-white p-4 shadow-sm">
            <label htmlFor="legacy-member-name" className="block text-sm font-semibold text-gray-800">
              {t("yourName")}
            </label>
            <input
              id="legacy-member-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={40}
              className="w-full rounded-xl border border-gray-300 px-4 py-2.5 text-base focus:border-indigo-500 focus:outline-none"
              placeholder={t("yourName")}
            />
            <div className="grid grid-cols-2 gap-2">
              {GROUPS.map((g) => (
                <button
                  key={g.key}
                  onClick={() => setGroup(g.key)}
                  className={`rounded-xl border px-2 py-2 text-sm font-medium ${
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
            {error && <p role="alert" className="text-sm font-medium text-red-600">{error}</p>}
            <button
              onClick={submit}
              disabled={submitting || slots.length === 0}
              className="w-full rounded-xl bg-indigo-600 py-3 text-base font-bold text-white shadow disabled:opacity-40"
            >
              {submitting ? t("loading") : `${t("availConfirm")}${slots.length ? ` (${slots.length})` : ""}`}
            </button>
            <Link
              href="/signup"
              className="block text-center text-sm font-semibold text-indigo-600"
            >
              {t("pickStore")} →
            </Link>
          </div>
        </>
      )}

      <section className="rounded-xl border border-gray-200 bg-white p-4">
        <GroupLegend />
      </section>

      <p className="pb-2 text-center text-xs text-gray-400">
        <Link href="/dispatch" className="hover:text-gray-600">
          {t("dispatch")}
        </Link>
        {" · "}
        <Link href="/admin" className="hover:text-gray-600">
          {t("admin")}
        </Link>
      </p>
    </div>
  );
}
