"use client";

import { useState } from "react";
import { partnerSchedulingClient } from "./partner-client";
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
  if (loading) return <PartnerPageShell eyebrow="Next week" title="Loading availability" description="Preparing Monday through Thursday."><StatePanel state="loading" title="Loading your week" description="Checking your latest saved availability." /></PartnerPageShell>;
  if (error || !data) return <PartnerPageShell eyebrow="Next week" title="Your availability" description="Tell leaders when you can preach."><StatePanel state="error" title="Availability didn’t load" description={error} action={<button type="button" onClick={() => void reload()} className={primaryButton}><Icon name="refresh" />Try again</button>} /></PartnerPageShell>;

  return <AvailabilityForm key={data.weekStart} data={data} />;
}

function AvailabilityForm({ data }: { data: NonNullable<ReturnType<typeof usePartnerSnapshot>["data"]> }) {
  const [days, setDays] = useState<AvailabilityDay[]>(data.availability);
  const [saving, setSaving] = useState(false);
  const [saveAsTemplate, setSaveAsTemplate] = useState(true);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [targetMemberId, setTargetMemberId] = useState(data.currentUser.id);
  const [delegatedReason, setDelegatedReason] = useState("");
  const canDelegate = ["group_leader", "unit_leader", "overseer", "assistant_overseer"].includes(data.currentUser.role);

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

  return (
    <PartnerPageShell eyebrow={`${data.ageGroupName} · Week of ${data.weekLabel}`} title="When are you available?" description="Your usual Monday–Thursday times are prefilled. They do not count until you confirm this week." action={<button type="button" disabled={saving || (targetMemberId !== data.currentUser.id && delegatedReason.trim().length < 2)} onClick={() => void save()} className={primaryButton}><Icon name="check" />{saving ? "Confirming…" : targetMemberId !== data.currentUser.id ? "Record member availability" : data.availabilityConfirmed ? "Confirm changes" : "Confirm this week"}</button>}>
      <PartnerSubnav active="availability" />
      {notice && <StatusMessage notice={notice} />}
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_18rem]">
        <form onSubmit={(event) => { event.preventDefault(); void save(); }} className="space-y-3">
          {canDelegate && <Surface className="p-4 sm:p-5"><label className="block text-sm font-semibold">Record for<select value={targetMemberId} onChange={(event) => { const next = event.target.value; setTargetMemberId(next); setDelegatedReason(""); if (next !== data.currentUser.id) setDays((current) => current.map((day) => ({ ...day, status: "available", slots: Object.fromEntries(Object.keys(day.slots ?? {}).map((slot) => [slot, "available"])) }))); }} className="mt-2 min-h-11 w-full rounded-xl border border-[#d3cbc1] bg-white px-3"><option value={data.currentUser.id}>Myself</option>{data.members.filter((member) => member.id !== data.currentUser.id).map((member) => <option key={member.id} value={member.id}>{member.name} · {member.groupName}</option>)}</select></label>{targetMemberId !== data.currentUser.id && <label className="mt-3 block text-sm font-semibold">How you received this response<input required minLength={2} maxLength={500} value={delegatedReason} onChange={(event) => setDelegatedReason(event.target.value)} placeholder="Example: Confirmed with me in person" className="mt-2 min-h-11 w-full rounded-xl border border-[#d3cbc1] bg-white px-3" /></label>}</Surface>}
          {days.map((day) => <AvailabilityDayCard key={day.id} day={day} update={(change) => updateDay(day.id, change)} />)}
          <label className="flex min-h-14 items-start gap-3 rounded-2xl border border-[#ddd6cc] bg-[#fffdf9] p-4"><input type="checkbox" checked={saveAsTemplate} onChange={(event) => setSaveAsTemplate(event.target.checked)} className="mt-0.5 size-5 accent-[#9f4f39]" /><span><span className="block text-sm font-semibold">Use these times as my weekly default</span><span className="mt-1 block text-xs leading-5 text-[#74726d]">They will prefill next week, but you will still need to confirm each week.</span></span></label>
          {!days.length && <StatePanel state="empty" title="No preaching days are open" description="When the next Monday–Thursday week opens, its days will appear here." />}
          <button type="submit" disabled={saving || (targetMemberId !== data.currentUser.id && delegatedReason.trim().length < 2)} className={`${primaryButton} mt-3 w-full sm:w-auto`}><Icon name="check" />{saving ? "Confirming…" : targetMemberId !== data.currentUser.id ? "Record member availability" : data.availabilityConfirmed ? "Confirm changes" : "Confirm this week"}</button>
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
  function updateSlot(slot: string, status: Exclude<AvailabilityStatus, "unknown">) {
    const slots = { ...(day.slots ?? {}), [slot]: status };
    const values = Object.values(slots);
    update({
      slots,
      status: values.includes("available")
        ? "available"
        : values.includes("unsure")
          ? "unsure"
          : "unavailable",
    });
  }
  return (
    <Surface className="overflow-hidden">
      <fieldset className="p-4 sm:p-5">
        <legend className="sr-only">{day.dayLabel}, {day.dateLabel}</legend>
        <div className="availability-day-header flex items-center justify-between gap-3"><div><h2 className="text-lg font-semibold">{day.dayLabel}</h2><p className="text-sm text-[#74736e]">{day.dateLabel}</p></div><span className={`rounded-full px-3 py-1 text-xs font-bold ${day.status === "available" ? "bg-[#e8f3eb] text-[#37684a]" : day.status === "unsure" ? "bg-[#fff4d9] text-[#7d5d12]" : "bg-[#eeeae4] text-[#65615b]"}`}>{day.status === "available" ? "Available" : day.status === "unsure" ? "Not sure" : "Unavailable"}</span></div>
        <div className="mt-4 grid gap-2">
          {Object.entries(day.slots ?? {}).map(([slot, status]) => (
            <div
              key={slot}
              role="group"
              aria-label={`${day.dayLabel} at ${timeLabel(slot)}`}
              className="availability-slot-row grid min-h-14 grid-cols-[4.75rem_minmax(0,1fr)] items-center gap-2 rounded-2xl border border-[var(--pp-line)] bg-[var(--pp-paper)] p-1.5"
            >
              <span className="pl-2 text-sm font-semibold">{timeLabel(slot)}</span>
              <div className="availability-slot-options grid grid-cols-3 gap-1">
                {statusOptions.map((option) => {
                  const selected = status === option.value;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      aria-pressed={selected}
                      aria-label={`${option.label} at ${timeLabel(slot)}`}
                      onClick={() => updateSlot(slot, option.value)}
                      className={`min-h-12 rounded-xl px-1 text-xs font-bold transition-colors ${
                        selected
                          ? option.value === "available"
                            ? "bg-[var(--pp-accent-strong)] text-white"
                            : option.value === "unsure"
                              ? "bg-[var(--pp-warning-bg)] text-[var(--pp-warning)] ring-1 ring-[var(--pp-warning-line)]"
                              : "bg-[var(--pp-surface-muted)] text-[var(--pp-ink-soft)] ring-1 ring-[var(--pp-line)]"
                          : "text-[var(--pp-ink-muted)] hover:bg-[var(--pp-surface-muted)]"
                      }`}
                    >
                      <span aria-hidden="true">{option.shortLabel}</span>
                      <span className="sr-only">{option.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </fieldset>
    </Surface>
  );
}
