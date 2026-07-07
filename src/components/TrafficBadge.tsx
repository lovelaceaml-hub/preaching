"use client";

import { TRAFFIC, trafficDef } from "@/lib/constants";
import { useLang } from "@/lib/i18n";

export function TrafficBadge({ level, showTeams }: { level: number; showTeams?: boolean }) {
  const def = trafficDef(level);
  const { lang } = useLang();
  const label = lang === "es" ? def.es : def.en;
  const teams = lang === "es" ? def.teamsEs : def.teamsEn;
  return (
    <span
      title={`${label} · ${teams}`}
      className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-1.5 py-0.5 text-[10px] font-semibold ${def.badge}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${def.dot}`} />
      {label}
      {showTeams && <span className="font-normal">· {teams}</span>}
    </span>
  );
}

export function TrafficLegend() {
  const { lang, t } = useLang();
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-gray-600">
      <span className="font-semibold">{t("trafficLegend")}:</span>
      {TRAFFIC.map((def) => (
        <span key={def.level} className="inline-flex items-center gap-1">
          <span className={`h-2.5 w-2.5 rounded-full ${def.dot}`} />
          {lang === "es" ? def.es : def.en} ({lang === "es" ? def.teamsEs : def.teamsEn})
        </span>
      ))}
    </div>
  );
}
