"use client";

import { useState } from "react";
import { SLOT_KEYS } from "@/lib/constants";
import {
  COMPANION_DAY_END,
  COMPANION_SLOT_KEYS,
} from "@/lib/partner/schedule-policy";
import { currentWeekStart, partnerSchedulingClient, planningWeekStart } from "./partner-client";
import type { AvailabilityDay, AvailabilityStatus } from "./types";
import { Icon, PartnerPageShell, PartnerSubnav, StatePanel, StatusMessage, Surface, primaryButton, type Notice } from "./ui";
import { usePartnerSnapshot } from "./use-partner-snapshot";

const statusOptions: { value: Exclude<AvailabilityStatus, "unknown">; label: string; shortLabel: string }[] = [
  { value: "available", label: "Available", shortLabel: "Yes" },
  { value: "unsure", label: "Not sure", shortLabel: "Maybe" },
  { value: "unavailable", label: "Unavailable", shortLabel: "No" },
];
const timeLabel = (value: string) => new Intl.DateTimeFormat("en", {
  hour: "numeric",
  minute: "2-digit",
  timeZone: "UTC",
}).format(new Date(`2000-01-01T${value}:00Z`));

export function AvailabilityEditor() {
  const { data, error, loading, reload } = usePartnerSnapshot();
  if (loading) return <PartnerPageShell eyebrow="Next week" title="Loading availability" description="Preparing your preaching week."><StatePanel state="loading" title="Loading your week" description="Checking your latest saved availability." /></PartnerPageShell>;
  if (error || !data) return <PartnerPageShell eyebrow="Next week" title="Your availability" description="Tell leaders when you can preach."><StatePanel state="error" title="Availability didn’t load" description={error} action={<button type="button" onClick={() => void reload()} className={primaryButton}><Icon name="refresh" />Try again</button>} /></PartnerPageShell>;

  return <AvailabilityForm key={data.weekStart} data={data} />;
}

function AvailabilityForm({ data }: { data: NonNullable<ReturnType<typeof usePartnerSnapshot>["data"]> }) {
  const [days, setDays] = useState<AvailabilityDay[]>(data.availability);
  const [saving, setSaving] = useState(false);
  const [saveAsTemplate, setSaveAsTemplate] = useState(true);
  const [requiresWeeklyConfirmation, setRequiresWeeklyConfirmation] = useState(
    data.availabilityRequiresWeeklyConfirmation,
  );
  const [notice, setNotice] = useState<Notice | null>(null);
  const [targetMemberId, setTargetMemberId] = useState(data.currentUser.id);
  const [delegatedReason, setDelegatedReason] = useState("");
  const canDelegate = ["group_leader", "unit_leader", "overseer", "assistant_overseer"].includes(data.currentUser.role);
  const slotKeys = data.companionEnabled ? COMPANION_SLOT_KEYS : SLOT_KEYS;

  function updateDay(id: string, change: Partial<AvailabilityDay>) {
    setDays((current) => current.map((day) => day.id === id ? { ...day, ...change } : day));
    setNotice(null);
  }

  async function save() {
    setSaving(true);
    setNotice(null);
    try {
      const result = await partnerSchedulingClient.saveAvailability(
        days,
        saveAsTemplate,
        targetMemberId === data.currentUser.id ? undefined : targetMemberId,
        delegatedReason,
        requiresWeeklyConfirmation,
      );
      setNotice({ tone: "success", text: result.message });
    } catch (reason) {
      setNotice({
        tone: "error",
        text: reason instanceof Error ? reason.message : "Your availability could not be saved. Try again.",
      });
    } finally {
      setSaving(false);
    }
  }

  const availableCount = days.filter((day) => day.status === "available").length;
  const currentMonday = currentWeekStart();
  const nextPlanningMonday = planningWeekStart();
  const viewingCurrentWeek = data.weekStart === currentMonday;

  return (
    <PartnerPageShell eyebrow={`${data.ageGroupName} · Week of ${data.weekLabel}`} title="When are you available?" description={data.companionEnabled ? "Set any day from 6:00 AM to 10:00 PM. Your recurring week stays in place until you change it." : "Set your Monday–Thursday availability from 4:00 PM to 8:00 PM."} action={<button type="button" disabled={saving || (targetMemberId !== data.currentUser.id && delegatedReason.trim().length < 2)} onClick={() => void save()} className={primaryButton}><Icon name="check" />{saving ? "Saving…" : targetMemberId !== data.currentUser.id ? "Record member availability" : data.availabilityConfirmed ? "Save changes" : "Save availability"}</button>}>
      <PartnerSubnav active="availability" />
      {currentMonday !== nextPlanningMonday && (
        <nav aria-label="Availability week" className="mb-5 inline-flex rounded-2xl border border-[var(--pp-line)] bg-white p-1">
          <a href={`/partner/availability?weekStart=${encodeURIComponent(currentMonday)}`} aria-current={viewingCurrentWeek ? "page" : undefined} className={`min-h-11 rounded-xl px-4 py-3 text-sm font-bold ${viewingCurrentWeek ? "bg-[var(--pp-accent-strong)] text-white" : "text-[var(--pp-ink-soft)]"}`}>Current week</a>
          <a href={`/partner/availability?weekStart=${encodeURIComponent(nextPlanningMonday)}`} aria-current={!viewingCurrentWeek ? "page" : undefined} className={`min-h-11 rounded-xl px-4 py-3 text-sm font-bold ${!viewingCurrentWeek ? "bg-[var(--pp-accent-strong)] text-white" : "text-[var(--pp-ink-soft)]"}`}>Next planning week</a>
        </nav>
      )}
      {notice && <StatusMessage notice={notice} />}
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_18rem]">
        <form onSubmit={(event) => { event.preventDefault(); void save(); }} className="space-y-3">
          {canDelegate && <Surface className="p-4 sm:p-5"><label className="block text-sm font-semibold">Record for<select value={targetMemberId} onChange={(event) => { const next = event.target.value; setTargetMemberId(next); setDelegatedReason(""); if (next !== data.currentUser.id) setDays((current) => current.map((day) => ({ ...day, status: "unavailable", slots: Object.fromEntries(slotKeys.map((slot) => [slot, "unavailable"])) }))); }} className="mt-2 min-h-11 w-full rounded-xl border border-[#d3cbc1] bg-white px-3"><option value={data.currentUser.id}>Myself</option>{data.members.filter((member) => member.id !== data.currentUser.id).map((member) => <option key={member.id} value={member.id}>{member.name} · {member.groupName}</option>)}</select></label>{targetMemberId !== data.currentUser.id && <label className="mt-3 block text-sm font-semibold">How you received this response<input required minLength={2} maxLength={500} value={delegatedReason} onChange={(event) => setDelegatedReason(event.target.value)} placeholder="Example: Confirmed with me in person" className="mt-2 min-h-11 w-full rounded-xl border border-[#d3cbc1] bg-white px-3" /></label>}</Surface>}
          {days.map((day) => <AvailabilityDayCard key={day.id} day={day} companionEnabled={data.companionEnabled} update={(change) => updateDay(day.id, change)} />)}
          <div className="space-y-2">
            <label className="flex min-h-14 items-start gap-3 rounded-2xl border border-[#ddd6cc] bg-[#fffdf9] p-4"><input type="checkbox" checked={saveAsTemplate} onChange={(event) => setSaveAsTemplate(event.target.checked)} className="mt-0.5 size-5 accent-[#9f4f39]" /><span><span className="block text-sm font-semibold">Repeat this schedule every week</span><span className="mt-1 block text-xs leading-5 text-[#74726d]">It stays active until you change or remove it.</span></span></label>
            {data.companionEnabled && saveAsTemplate && <label className="flex min-h-14 items-start gap-3 rounded-2xl border border-[#ddd6cc] bg-white p-4"><input type="checkbox" checked={requiresWeeklyConfirmation} onChange={(event) => setRequiresWeeklyConfirmation(event.target.checked)} className="mt-0.5 size-5 accent-[#9f4f39]" /><span><span className="block text-sm font-semibold">Ask me to confirm it each week</span><span className="mt-1 block text-xs leading-5 text-[#74726d]">Optional. Until confirmed, other members will not see those recurring times as available.</span></span></label>}
          </div>
          {!days.length && <StatePanel state="empty" title="No preaching days are open" description={data.companionEnabled ? "The next Monday–Sunday week will appear here." : "The next Monday–Thursday week will appear here."} />}
          <button type="submit" disabled={saving || (targetMemberId !== data.currentUser.id && delegatedReason.trim().length < 2)} className={`${primaryButton} mt-3 w-full sm:w-auto`}><Icon name="check" />{saving ? "Saving…" : targetMemberId !== data.currentUser.id ? "Record member availability" : data.availabilityConfirmed ? "Save changes" : "Save availability"}</button>
        </form>
        <aside aria-label="Availability guidance" className="space-y-4">
          <Surface className="p-5">
            <p className="text-xs font-bold uppercase tracking-[0.12em] text-[var(--pp-ink-soft)]">Week summary</p>
            <p className="mt-2 flex items-baseline gap-2 text-4xl font-semibold tracking-[-0.04em] text-[#9f4f39]">
              {availableCount}
              <span className="text-base font-medium tracking-normal text-[#656762]">days available</span>
            </p>
            <div className="mt-4 h-2 overflow-hidden rounded-full bg-[#e9e2d9]"><div className="h-full rounded-full bg-[#b76249] transition-all" style={{ width: `${(availableCount / Math.max(days.length, 1)) * 100}%` }} /></div>
          </Surface>
          <Surface className="p-5">
            <div className="flex gap-3"><span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[#efe1db] text-[#9f4f39]"><Icon name="clock" /></span><div><h2 className="font-semibold">What happens next</h2><p className="mt-1 text-sm leading-6 text-[#686965]">{data.companionEnabled ? "Members can use confirmed times to partner themselves. Leaders review the full weekly schedule on Saturday." : "Leaders use the confirmed times to build and publish the preaching schedule."}</p></div></div>
          </Surface>
          <Surface className="p-5">
            <p className="text-sm font-semibold">Need to change it later?</p><p className="mt-1 text-sm leading-6 text-[#6d6e69]">Update the day here. If you are already scheduled, also choose <strong>Plans changed</strong> on the assignment so your leader sees it immediately.</p>
          </Surface>
        </aside>
      </div>
    </PartnerPageShell>
  );
}

function AvailabilityDayCard({ day, companionEnabled, update }: { day: AvailabilityDay; companionEnabled: boolean; update: (change: Partial<AvailabilityDay>) => void }) {
  const slotKeys = companionEnabled ? COMPANION_SLOT_KEYS : SLOT_KEYS;
  const dayEnd = companionEnabled ? COMPANION_DAY_END : "20:00";
  const endOptions = [...slotKeys.slice(1), dayEnd];

  function slotsFor(
    status: Exclude<AvailabilityStatus, "unknown">,
    start = day.start,
    end = day.end,
  ): AvailabilityDay["slots"] {
    return Object.fromEntries(
      slotKeys.map((slot) => [
        slot,
        status !== "unavailable" && slot >= start && slot < end
          ? status
          : "unavailable",
      ]),
    );
  }

  function updateStatus(status: Exclude<AvailabilityStatus, "unknown">) {
    update({ status, slots: slotsFor(status) });
  }

  function updateStart(start: string) {
    const startIndex = slotKeys.indexOf(start);
    const minimumEnd =
      startIndex >= 0
        ? slotKeys[startIndex + 1] ?? dayEnd
        : day.end;
    const end = day.end <= start ? minimumEnd : day.end;
    update({ start, end, slots: slotsFor(day.status === "unsure" ? "unsure" : "available", start, end) });
  }

  function updateEnd(end: string) {
    update({ end, slots: slotsFor(day.status === "unsure" ? "unsure" : "available", day.start, end) });
  }

  return (
    <Surface className="overflow-hidden">
      <fieldset className="p-4 sm:p-5">
        <legend className="sr-only">{day.dayLabel}, {day.dateLabel}</legend>
        <div className="availability-day-header flex items-center justify-between gap-3"><div><h2 className="text-lg font-semibold">{day.dayLabel}</h2><p className="text-sm text-[#74736e]">{day.dateLabel}</p></div><span className={`rounded-full px-3 py-1 text-xs font-bold ${day.status === "available" ? "bg-[#e8f3eb] text-[#37684a]" : day.status === "unsure" ? "bg-[#fff4d9] text-[#7d5d12]" : "bg-[#eeeae4] text-[#65615b]"}`}>{day.status === "available" ? "Available" : day.status === "unsure" ? "Not sure" : "Unavailable"}</span></div>
        <div className="mt-4 grid grid-cols-3 gap-1 rounded-2xl border border-[var(--pp-line)] bg-[var(--pp-surface-muted)] p-1">
          {statusOptions.map((option) => {
            const selected = day.status === option.value;
            return (
              <button
                key={option.value}
                type="button"
                aria-pressed={selected}
                onClick={() => updateStatus(option.value)}
                className={`min-h-11 rounded-xl px-2 text-sm font-bold transition-colors ${
                  selected
                    ? option.value === "available"
                      ? "bg-[var(--pp-accent-strong)] text-white shadow-sm"
                      : option.value === "unsure"
                        ? "bg-[var(--pp-warning-bg)] text-[var(--pp-warning)] ring-1 ring-[var(--pp-warning-line)]"
                        : "bg-white text-[var(--pp-ink-soft)] shadow-sm"
                    : "text-[var(--pp-ink-soft)]"
                }`}
              >
                {option.label}
              </button>
            );
          })}
        </div>
        {day.status !== "unavailable" && (
          <div className="mt-4 grid grid-cols-2 gap-3">
            <label className="text-sm font-semibold">
              From
              <select
                value={day.start}
                onChange={(event) => updateStart(event.target.value)}
                className="mt-2 min-h-12 w-full rounded-xl border border-[var(--pp-line)] bg-white px-3"
              >
                {slotKeys.map((slot) => (
                  <option key={slot} value={slot}>{timeLabel(slot)}</option>
                ))}
              </select>
            </label>
            <label className="text-sm font-semibold">
              Until
              <select
                value={day.end}
                onChange={(event) => updateEnd(event.target.value)}
                className="mt-2 min-h-12 w-full rounded-xl border border-[var(--pp-line)] bg-white px-3"
              >
                {endOptions.filter((slot) => slot > day.start).map((slot) => (
                  <option key={slot} value={slot}>{timeLabel(slot)}</option>
                ))}
              </select>
            </label>
          </div>
        )}
      </fieldset>
    </Surface>
  );
}
