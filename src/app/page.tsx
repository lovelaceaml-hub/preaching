"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useLang } from "@/lib/i18n";
import { todayLV } from "@/lib/dates";
import { GroupLegend } from "@/components/GroupChip";
import type { SignupRow } from "@/lib/db/types";

export default function HomePage() {
  const { t, lang } = useLang();
  const [signups, setSignups] = useState<SignupRow[] | null>(null);

  useEffect(() => {
    fetch(`/api/signups?date=${todayLV()}`)
      .then((r) => r.json())
      .then((d) => setSignups(d.signups ?? []))
      .catch(() => setSignups([]));
  }, []);

  const locationCount = signups ? new Set(signups.map((s) => s.locationId)).size : 0;

  return (
    <div className="space-y-6">
      <section className="rounded-2xl bg-gradient-to-br from-indigo-600 to-violet-700 p-6 text-white shadow-lg">
        <h1 className="text-2xl font-bold">
          {lang === "es" ? "Predicación Las Vegas" : "Las Vegas Preaching"}
        </h1>
        <p className="mt-1 text-indigo-100">{t("homeTagline")}</p>
        <div className="mt-4 flex gap-6">
          <Stat value={signups?.length} label={t("homeSignupsToday")} />
          <Stat value={signups ? locationCount : undefined} label={t("homeLocationsToday")} />
        </div>
      </section>

      <section className="grid gap-3">
        <BigButton href="/signup" emoji="✍️" label={t("homeSignupBtn")} primary />
        <BigButton href="/board" emoji="📋" label={t("homeBoardBtn")} />
        <BigButton href="/locations" emoji="📍" label={t("homeLocationsBtn")} />
        <BigButton href="/me" emoji="👤" label={t("homeMeBtn")} />
      </section>

      <section className="rounded-xl border border-gray-200 bg-white p-4">
        <GroupLegend />
      </section>

      <p className="pb-2 text-center text-xs text-gray-400">
        <Link href="/admin" className="hover:text-gray-600">
          {t("admin")}
        </Link>
      </p>
    </div>
  );
}

function Stat({ value, label }: { value: number | undefined; label: string }) {
  return (
    <div>
      <div className="text-3xl font-bold">{value ?? "–"}</div>
      <div className="text-xs text-indigo-200">{label}</div>
    </div>
  );
}

function BigButton({
  href,
  emoji,
  label,
  primary,
}: {
  href: string;
  emoji: string;
  label: string;
  primary?: boolean;
}) {
  return (
    <Link
      href={href}
      className={`flex items-center gap-3 rounded-xl px-5 py-4 text-base font-semibold shadow-sm transition ${
        primary
          ? "bg-indigo-600 text-white hover:bg-indigo-700"
          : "border border-gray-200 bg-white text-gray-800 hover:bg-gray-100"
      }`}
    >
      <span className="text-xl">{emoji}</span>
      {label}
    </Link>
  );
}
