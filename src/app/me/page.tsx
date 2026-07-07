"use client";

import { useCallback, useEffect, useState } from "react";
import { SLOTS } from "@/lib/constants";
import { formatDateLong } from "@/lib/dates";
import { getDeviceToken, getProfile } from "@/lib/client";
import { useLang } from "@/lib/i18n";
import { GroupChip } from "@/components/GroupChip";
import type { MySignupRow } from "@/lib/db/types";

export default function MePage() {
  const { t, lang } = useLang();
  const [mine, setMine] = useState<MySignupRow[] | null>(null);
  const [profile, setProfile] = useState({ name: "", group: "" });

  useEffect(() => setProfile(getProfile()), []);

  const load = useCallback(() => {
    fetch(`/api/signups?token=${encodeURIComponent(getDeviceToken())}`)
      .then((r) => r.json())
      .then((d) => setMine(d.signups ?? []));
  }, []);

  useEffect(load, [load]);

  async function cancel(id: number) {
    if (!confirm(t("cancelConfirm"))) return;
    await fetch(`/api/signups?id=${id}&token=${encodeURIComponent(getDeviceToken())}`, {
      method: "DELETE",
    });
    load();
  }

  const byDate = new Map<string, MySignupRow[]>();
  for (const s of mine ?? []) {
    const list = byDate.get(s.date) ?? [];
    list.push(s);
    byDate.set(s.date, list);
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-bold">{t("mySignups")}</h1>
        {profile.name && <GroupChip name={profile.name} group={profile.group} />}
      </div>

      {mine === null ? (
        <p className="py-10 text-center text-gray-500">{t("loading")}</p>
      ) : mine.length === 0 ? (
        <div className="rounded-xl border border-dashed border-gray-300 bg-white p-8 text-center">
          <p className="text-gray-600">{t("noMine")}</p>
          <a href="/signup" className="mt-2 inline-block text-sm font-semibold text-indigo-600">
            {t("beFirst")}
          </a>
        </div>
      ) : (
        <div className="space-y-4">
          {[...byDate.entries()].map(([date, rows]) => (
            <section key={date}>
              <h2 className="mb-2 text-sm font-bold uppercase tracking-wide text-indigo-900">
                {formatDateLong(date, lang)}
              </h2>
              <div className="space-y-2">
                {rows.map((s) => (
                  <div
                    key={s.id}
                    className="flex items-center justify-between gap-3 rounded-xl border border-gray-200 bg-white px-4 py-3 shadow-sm"
                  >
                    <div>
                      <div className="text-sm font-semibold">
                        {SLOTS.find((x) => x.key === s.slot)?.label} ·{" "}
                        {s.locationName ?? (
                          <span className="font-medium text-orange-700">⏳ {t("awaiting")}</span>
                        )}
                      </div>
                      <div className="text-xs text-gray-500">
                        {s.locationName ? `${s.clusterName} · ${s.region}` : t("availDoneNote")}
                      </div>
                    </div>
                    <button
                      onClick={() => cancel(s.id)}
                      className="shrink-0 rounded-md border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-700"
                    >
                      {t("cancel")}
                    </button>
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
