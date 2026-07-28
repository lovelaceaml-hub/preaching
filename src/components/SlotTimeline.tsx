"use client";

import { useMemo } from "react";
import { SLOTS } from "@/lib/constants";
import { useLang } from "@/lib/i18n";

interface Props {
  selected: string[];
  onChange: (slots: string[]) => void;
  counts?: Map<string, number>; // people already available per slot
  mine?: Set<string>; // slots this member is already signed up for
}

/** Vertical 4–8 PM timeline. Tapping a band highlights it; consecutive
 *  selections merge into one continuous block, like a calendar. */
export function SlotTimeline({ selected, onChange, counts, mine }: Props) {
  const { t, lang } = useLang();

  const presets: { label: string; keys: string[] }[] = useMemo(
    () => [
      { label: lang === "es" ? "Toda la tarde 4–8" : "All evening 4–8", keys: SLOTS.map((s) => s.key) },
      { label: "4–6 PM", keys: SLOTS.slice(0, 4).map((s) => s.key) },
      { label: "6–8 PM", keys: SLOTS.slice(4).map((s) => s.key) },
    ],
    [lang]
  );

  const isPreset = (keys: string[]) =>
    selected.length === keys.length && keys.every((k) => selected.includes(k));

  function toggle(key: string) {
    onChange(
      selected.includes(key) ? selected.filter((x) => x !== key) : [...selected, key]
    );
  }

  // human summary of the selected ranges, e.g. "4:00 – 5:30 PM · 7:00 – 7:30 PM"
  const summary = useMemo(() => {
    const idxs = SLOTS.map((s, i) => (selected.includes(s.key) ? i : -1)).filter((i) => i >= 0);
    if (idxs.length === 0) return "";
    const ranges: string[] = [];
    let start = idxs[0];
    let prev = idxs[0];
    for (const i of idxs.slice(1).concat(-99)) {
      if (i !== prev + 1) {
        ranges.push(`${SLOTS[start].label.replace(" PM", "")} – ${SLOTS[prev].end}`);
        start = i;
      }
      prev = i;
    }
    return ranges.join(" · ");
  }, [selected]);

  return (
    <div className="space-y-3">
      {/* one-tap presets */}
      <div className="flex flex-wrap gap-2">
        {presets.map((p) => {
          const active = isPreset(p.keys);
          return (
            <button
              key={p.label}
              onClick={() => onChange(active ? [] : p.keys)}
              className={`rounded-full border px-3 py-1.5 text-xs font-bold ${
                active
                  ? "border-indigo-600 bg-indigo-600 text-white"
                  : "border-indigo-200 bg-indigo-50 text-indigo-800"
              }`}
              aria-pressed={active}
            >
              {p.label}
            </button>
          );
        })}
      </div>

      {/* timeline */}
      <div className="overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm">
        {SLOTS.map((s, i) => {
          const on = selected.includes(s.key);
          const prevOn = i > 0 && selected.includes(SLOTS[i - 1].key);
          const nextOn = i < SLOTS.length - 1 && selected.includes(SLOTS[i + 1].key);
          const isMine = mine?.has(s.key);
          const count = counts?.get(s.key) ?? 0;
          const hourStart = s.key.endsWith(":00");
          return (
            <div key={s.key} className="flex items-stretch">
              {/* time gutter */}
              <div
                className={`w-16 shrink-0 select-none py-1 pr-2 text-right ${
                  hourStart && i > 0 ? "border-t border-gray-200" : ""
                }`}
              >
                <span className={`text-xs ${hourStart ? "font-bold text-gray-700" : "text-gray-400"}`}>
                  {s.label.replace(":00 PM", "").replace(":30 PM", ":30")}
                  {hourStart && <span className="ml-0.5 text-[9px] font-normal text-gray-400">PM</span>}
                </span>
              </div>
              {/* tappable band */}
              <button
                onClick={() => toggle(s.key)}
                aria-pressed={on}
                aria-label={`${s.label} to ${s.end}, ${on ? "selected" : isMine ? "already signed up" : "not selected"}${count > 0 ? `, ${count} ${count === 1 ? "person" : "people"} available` : ""}`}
                className={`relative min-h-11 flex-1 px-3 py-1 text-left transition-colors ${
                  on
                    ? `bg-indigo-600 text-white ${prevOn ? "mt-0 border-t border-indigo-400/50" : "mt-[2px] rounded-t-lg"} ${
                        nextOn ? "mb-0" : "mb-[2px] rounded-b-lg"
                      }`
                    : isMine
                      ? "my-[2px] rounded-lg bg-emerald-50 text-emerald-800"
                      : "my-[2px] rounded-lg bg-gray-50 text-gray-700 hover:bg-indigo-50"
                } mx-2`}
              >
                <span className="flex h-full items-center justify-between gap-2">
                  <span className="text-sm font-semibold">
                    {on ? "✓" : isMine ? `✓ ${t("youAreIn")}` : "+"}
                  </span>
                  {count > 0 && !isMine && (
                    <span
                      className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${
                        on ? "bg-white/20 text-white" : "bg-gray-200 text-gray-600"
                      }`}
                    >
                      {count} {count === 1 ? "person" : "people"}
                    </span>
                  )}
                </span>
              </button>
            </div>
          );
        })}
        {/* 8 PM end mark */}
        <div className="flex">
          <div className="w-16 shrink-0 pr-2 text-right">
            <span className="text-xs font-bold text-gray-700">
              8<span className="ml-0.5 text-[9px] font-normal text-gray-400">PM</span>
            </span>
          </div>
          <div className="flex-1" />
        </div>
      </div>

      {summary && (
        <p className="rounded-lg bg-indigo-50 px-3 py-2 text-center text-sm font-semibold text-indigo-900">
          {summary}
        </p>
      )}
    </div>
  );
}
