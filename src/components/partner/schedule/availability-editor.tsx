"use client";

import { useState } from "react";
import { partnerSchedulingClient } from "./partner-client";
import type { AvailabilityDay, AvailabilityStatus } from "./types";
import { Icon, PartnerPageShell, PartnerSubnav, StatePanel, Surface, primaryButton } from "./ui";
import { usePartnerSnapshot } from "./use-partner-snapshot";

const statusOptions: { value: AvailabilityStatus; label: string; detail: string }[] = [
  { value: "available", label: "Available", detail: "Leaders may schedule me" },
  { value: "unsure", label: "Not sure yet", detail: "Keep this visible for follow-up" },
  { value: "unavailable", label: "Unavailable", detail: "Do not schedule me" },
];
const timeOptions = ["4:00 PM", "4:30 PM", "5:00 PM", "5:30 PM", "6:00 PM", "6:30 PM", "7:00 PM", "7:30 PM", "8:00 PM"];

export function AvailabilityEditor() {
  const { data, error, loading, reload } = usePartnerSnapshot();
  if (loading) return <PartnerPageShell eyebrow="Next week" title="Loading availability" description="Preparing Monday through Thursday."><StatePanel state="loading" title="Loading your week" description="Checking your latest saved availability." /></PartnerPageShell>;
  if (error || !data) return <PartnerPageShell eyebrow="Next week" title="Your availability" description="Tell leaders when you can preach."><StatePanel state="error" title="Availability didn’t load" description={error} action={<button type="button" onClick={() => void reload()} className={primaryButton}><Icon name="refresh" />Try again</button>} /></PartnerPageShell>;

  return <AvailabilityForm key={data.weekStart} data={data} />;
}

function AvailabilityForm({ data }: { data: NonNullable<ReturnType<typeof usePartnerSnapshot>["data"]> }) {
  const [days, setDays] = useState<AvailabilityDay[]>(data.availability);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");

  function updateDay(id: string, change: Partial<AvailabilityDay>) {
    setDays((current) => current.map((day) => day.id === id ? { ...day, ...change } : day));
    setMessage("");
  }

  async function save() {
    setSaving(true);
    setMessage("");
    try {
      const result = await partnerSchedulingClient.saveAvailability(days);
      setMessage(result.message);
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : "Your availability could not be saved. Try again.");
    } finally {
      setSaving(false);
    }
  }

  const availableCount = days.filter((day) => day.status === "available").length;

  return (
    <PartnerPageShell eyebrow={`${data.ageGroupName} · Week of ${data.weekLabel}`} title="When are you available?" description="Set each day before Saturday planning. Unknown is never treated as available." action={<button type="button" disabled={saving} onClick={() => void save()} className={primaryButton}><Icon name="check" />{saving ? "Saving…" : "Save availability"}</button>}>
      <PartnerSubnav active="availability" />
      {message && <div role="status" className="mb-5 flex items-start gap-3 rounded-2xl border border-[#b8d2c0] bg-[#edf7f0] p-4 text-sm font-medium text-[#315f43]"><Icon name="check" className="mt-0.5 h-5 w-5 shrink-0" />{message}</div>}
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_18rem]">
        <form onSubmit={(event) => { event.preventDefault(); void save(); }} className="space-y-3">
          {days.map((day) => <AvailabilityDayCard key={day.id} day={day} update={(change) => updateDay(day.id, change)} />)}
          {!days.length && <StatePanel state="empty" title="No preaching days are open" description="When the next Monday–Thursday week opens, its days will appear here." />}
          <button type="submit" disabled={saving} className={`${primaryButton} mt-3 w-full sm:w-auto`}><Icon name="check" />{saving ? "Saving…" : "Save availability"}</button>
        </form>
        <aside className="space-y-4">
          <Surface className="p-5">
            <p className="text-xs font-bold uppercase tracking-[0.12em] text-[#8b857e]">Week summary</p>
            <p className="mt-2 text-4xl font-semibold tracking-[-0.04em] text-[#9f4f39]">{availableCount}<span className="ml-2 text-base font-medium text-[#656762]">days available</span></p>
            <div className="mt-4 h-2 overflow-hidden rounded-full bg-[#e9e2d9]"><div className="h-full rounded-full bg-[#b76249] transition-all" style={{ width: `${(availableCount / Math.max(days.length, 1)) * 100}%` }} /></div>
          </Surface>
          <Surface className="p-5">
            <div className="flex gap-3"><span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[#efe1db] text-[#9f4f39]"><Icon name="clock" /></span><div><h2 className="font-semibold">What happens next</h2><p className="mt-1 text-sm leading-6 text-[#686965]">Leaders use this during Saturday planning. You will see your assignment only after the week is published.</p></div></div>
          </Surface>
          <Surface className="p-5">
            <p className="text-sm font-semibold">Need to change it later?</p><p className="mt-1 text-sm leading-6 text-[#6d6e69]">Update the day here. If you are already scheduled, also choose <strong>Plans changed</strong> on the assignment so your leader sees it immediately.</p>
          </Surface>
        </aside>
      </div>
    </PartnerPageShell>
  );
}

function AvailabilityDayCard({ day, update }: { day: AvailabilityDay; update: (change: Partial<AvailabilityDay>) => void }) {
  return (
    <Surface className="overflow-hidden">
      <fieldset className="p-4 sm:p-5">
        <legend className="sr-only">{day.dayLabel}, {day.dateLabel}</legend>
        <div className="flex items-center justify-between gap-3"><div><h2 className="text-lg font-semibold">{day.dayLabel}</h2><p className="text-sm text-[#74736e]">{day.dateLabel}</p></div><span className={`rounded-full px-3 py-1 text-xs font-bold ${day.status === "available" ? "bg-[#e8f3eb] text-[#37684a]" : day.status === "unsure" ? "bg-[#fff4d9] text-[#7d5d12]" : "bg-[#eeeae4] text-[#65615b]"}`}>{day.status === "available" ? "Available" : day.status === "unsure" ? "Not sure" : "Unavailable"}</span></div>
        <div className="mt-4 grid gap-2 sm:grid-cols-3">{statusOptions.map((option) => <label key={option.value} className={`flex min-h-16 cursor-pointer items-start gap-2 rounded-xl border p-3 ${day.status === option.value ? "border-[#a5523b] bg-[#fcf0ec]" : "border-[#ddd6cc] hover:border-[#bd8978]"}`}><input type="radio" name={`status-${day.id}`} value={option.value} checked={day.status === option.value} onChange={() => update({ status: option.value })} className="mt-0.5 h-4 w-4 accent-[#9f4f39]" /><span><span className="block text-sm font-semibold">{option.label}</span><span className="mt-0.5 block text-xs leading-4 text-[#74726d]">{option.detail}</span></span></label>)}</div>
        {day.status === "available" && <div className="mt-4 grid grid-cols-2 gap-3 rounded-xl bg-[#f3eee8] p-3"><label className="text-xs font-bold uppercase tracking-[0.08em] text-[#77736d]">From<select value={day.start} onChange={(event) => update({ start: event.target.value })} className="mt-1 min-h-11 w-full rounded-xl border border-[#d3cbc1] bg-white px-3 text-sm font-semibold normal-case tracking-normal focus:outline-none focus:ring-2 focus:ring-[#9e4f39]">{timeOptions.slice(0, -1).map((time) => <option key={time}>{time}</option>)}</select></label><label className="text-xs font-bold uppercase tracking-[0.08em] text-[#77736d]">Until<select value={day.end} onChange={(event) => update({ end: event.target.value })} className="mt-1 min-h-11 w-full rounded-xl border border-[#d3cbc1] bg-white px-3 text-sm font-semibold normal-case tracking-normal focus:outline-none focus:ring-2 focus:ring-[#9e4f39]">{timeOptions.slice(1).map((time) => <option key={time}>{time}</option>)}</select></label></div>}
      </fieldset>
    </Surface>
  );
}
