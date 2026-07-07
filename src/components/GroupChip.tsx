"use client";

import { GROUPS, groupDef } from "@/lib/constants";
import { useLang } from "@/lib/i18n";

export function GroupChip({ name, group, small }: { name: string; group: string; small?: boolean }) {
  const def = groupDef(group);
  const { lang } = useLang();
  const classes = def?.chip ?? "bg-gray-100 text-gray-800 border-gray-300";
  const title = def ? (lang === "es" ? def.es : def.en) : group;
  return (
    <span
      title={title}
      className={`inline-flex items-center gap-1 rounded-full border font-medium ${classes} ${
        small ? "px-1.5 py-0.5 text-[11px]" : "px-2 py-0.5 text-xs"
      }`}
    >
      {name}
    </span>
  );
}

export function GroupLegend() {
  const { lang } = useLang();
  return (
    <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-gray-600">
      {GROUPS.map((def) => (
        <span key={def.key} className="inline-flex items-center gap-1">
          <span className={`h-2.5 w-2.5 rounded-full ${def.dot}`} />
          {lang === "es" ? def.es : def.en}
        </span>
      ))}
    </div>
  );
}
