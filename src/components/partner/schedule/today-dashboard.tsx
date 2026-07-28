"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { partnerSchedulingClient } from "./partner-client";
import { AssignmentCard, Icon, PartnerPageShell, PartnerSubnav, StatePanel, Surface, primaryButton, secondaryButton } from "./ui";
import { usePartnerSnapshot } from "./use-partner-snapshot";
import type { ConfirmationStatus } from "./types";
import { AssignmentLocationEditor } from "./assignment-location-editor";

export function TodayDashboard() {
  const { data, error, loading, reload, setData } = usePartnerSnapshot();
  const [groupId, setGroupId] = useState("all");
  const [saving, setSaving] = useState<ConfirmationStatus | "">("");
  const [message, setMessage] = useState("");
  const [editingLocationId, setEditingLocationId] = useState("");
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

  const assignments = useMemo(() => {
    if (!data) return [];
    return data.assignments.filter((assignment) => assignment.dayId === today && assignment.status !== "draft" && (groupId === "all" || assignment.members.some((member) => member.groupId === groupId)));
  }, [data, groupId, today]);
  const myAssignments = data?.assignments.filter((assignment) => assignment.dayId >= today && assignment.status !== "draft" && assignment.status !== "cancelled" && assignment.members.some((member) => member.id === data.currentUser.id)).sort((a, b) => a.dayId.localeCompare(b.dayId) || a.time.localeCompare(b.time)) ?? [];
  const myAssignment = myAssignments[0];
  const awaitingPartners = myAssignments
    .filter((assignment) => assignment.dayId === today)
    .flatMap((assignment) => assignment.members)
    .filter((member) => member.id !== data?.currentUser.id && member.confirmation === "awaiting");

  async function confirm(assignment: NonNullable<typeof myAssignment>, status: ConfirmationStatus) {
    if (!data) return;
    setSaving(status);
    setMessage("");
    try {
      const result = await partnerSchedulingClient.confirmAssignment(
        assignment,
        data.currentUser.id,
        status,
        assignment.dayId === today ? "day_of" : "publication",
      );
      setData({ ...data, assignments: data.assignments.map((item) => item.id === assignment.id ? { ...item, members: item.members.map((member) => member.id === data.currentUser.id ? { ...member, confirmation: status } : member) } : item) });
      setMessage(result.message);
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : "Your response could not be saved. Try again.");
    } finally {
      setSaving("");
    }
  }

  if (loading) return <PartnerPageShell eyebrow="Prime Time" title="Loading today’s schedule" description="Checking assignments and partner responses."><StatePanel state="loading" title="Loading your schedule" description="This should only take a moment." /></PartnerPageShell>;
  if (error || !data) return <PartnerPageShell eyebrow="Prime Time" title="Today" description="Your daily preaching schedule."><StatePanel state="error" title="We couldn’t load the schedule" description={error} action={<button type="button" onClick={() => void reload()} className={primaryButton}><Icon name="refresh" />Try again</button>} /></PartnerPageShell>;

  return (
    <PartnerPageShell
      eyebrow={`${data.ageGroupName} · ${data.weekLabel}`}
      title="Ready for tonight?"
      description={myAssignment?.dayId === today ? "Confirm again for today, then see every published assignment in your age group." : "Confirm after publication. You’ll confirm once more on the preaching day."}
      action={<Link href="/partner/availability" className={secondaryButton}><Icon name="calendar" />Update availability</Link>}
    >
      <PartnerSubnav active="today" />
      {data.availableAgeGroups.length > 1 && <label className="mb-5 block max-w-sm text-sm font-semibold">View age group<select value={data.ageGroupId} onChange={(event) => { window.sessionStorage.setItem("partner.ageGroupId", event.target.value); void reload(); }} className="mt-2 min-h-11 w-full rounded-xl border border-[#cec7bd] bg-white px-3"><option value={data.ageGroupId}>{data.ageGroupName}</option>{data.availableAgeGroups.filter((item) => item.id !== data.ageGroupId).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>}
      {message && <div role="status" className="mb-5 flex items-start gap-3 rounded-2xl border border-[#b8d2c0] bg-[#edf7f0] p-4 text-sm font-medium text-[#315f43]"><Icon name="check" className="mt-0.5 h-5 w-5 shrink-0" />{message}</div>}
      {awaitingPartners.length > 0 && <div role="alert" className="mb-5 flex items-start gap-3 rounded-2xl border border-[#e6cf91] bg-[#fff8e4] p-4 text-sm font-medium text-[#73570f]"><Icon name="warning" className="mt-0.5 h-5 w-5 shrink-0" />{awaitingPartners.map((member) => member.name).join(" and ")} {awaitingPartners.length === 1 ? "has" : "have"} not completed today’s confirmation yet. The assignment remains active.</div>}
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.15fr)_minmax(19rem,.85fr)]">
        <div>
          <div className="mb-3 flex items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold tracking-[-0.02em]">Your upcoming assignments</h2>
              <p className="mt-1 text-sm text-[#73736e]">{myAssignments.length ? `${myAssignments.length} assignment${myAssignments.length === 1 ? "" : "s"}` : "No upcoming date"}</p>
            </div>
            <span className="rounded-full bg-[#f0ded7] px-3 py-1 text-xs font-bold text-[#874634]">Next</span>
          </div>
          {myAssignment ? (
            <div className="space-y-4">{myAssignments.map((assignment) => (
              <div key={assignment.id}><AssignmentCard assignment={assignment} currentUserId={data.currentUser.id} actions={
                <>
                  <button type="button" disabled={Boolean(saving)} onClick={() => void confirm(assignment, "confirmed")} className={`${primaryButton} flex-1`}><Icon name="check" />{saving === "confirmed" ? "Saving…" : assignment.dayId === today ? "Confirm for today" : "Confirm published assignment"}</button>
                  <button type="button" disabled={Boolean(saving)} onClick={() => void confirm(assignment, "changed")} className={`${secondaryButton} flex-1`}>{saving === "changed" ? "Saving…" : "Plans changed"}</button>
                  <button type="button" disabled={Boolean(saving)} onClick={() => setEditingLocationId((current) => current === assignment.id ? "" : assignment.id)} className={`${secondaryButton} flex-1`}><Icon name="location" />Change location</button>
                </>
              } />
              {editingLocationId === assignment.id && <AssignmentLocationEditor assignment={assignment} locations={data.locations} onCancel={() => setEditingLocationId("")} onSaved={async () => { setEditingLocationId(""); setMessage("Location changed. Both partners need to confirm again."); await reload(); }} />}</div>
            ))}</div>
          ) : <StatePanel state="empty" title="No assignment today" description="You are not scheduled today. Published assignments for your age group are still shown below." />}
        </div>
        <Surface className="h-fit p-5">
          <div className="flex items-start gap-3">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[#efe1db] text-[#9f4f39]"><Icon name="people" /></span>
            <div>
              <h2 className="font-semibold">Your age group</h2>
              <p className="mt-1 text-sm leading-5 text-[#6d6e6a]">You can see all {data.groups.length} groups in {data.ageGroupName}. Other age groups stay private.</p>
            </div>
          </div>
          <dl className="mt-5 grid grid-cols-2 gap-3 border-t border-[#e7e0d7] pt-5">
            <div><dt className="text-xs font-bold uppercase tracking-[0.08em] text-[#8a867f]">Published tonight</dt><dd className="mt-1 text-2xl font-semibold">{assignments.length}</dd></div>
            <div><dt className="text-xs font-bold uppercase tracking-[0.08em] text-[#8a867f]">Awaiting</dt><dd className="mt-1 text-2xl font-semibold">{assignments.flatMap((a) => a.members).filter((m) => m.confirmation === "awaiting").length}</dd></div>
          </dl>
          <Link href="/partner/schedule" className="mt-5 inline-flex items-center gap-2 text-sm font-bold text-[#934833] hover:underline">Open the full week <Icon name="arrow" className="h-4 w-4" /></Link>
        </Surface>
      </div>

      <section className="mt-8" aria-labelledby="age-group-schedule">
        <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div><h2 id="age-group-schedule" className="text-xl font-semibold tracking-[-0.025em]">Today’s age-group schedule</h2><p className="mt-1 text-sm text-[#73736e]">Published pairs only · all groups</p></div>
          <label className="text-sm font-semibold text-[#555853]">Group <select value={groupId} onChange={(event) => setGroupId(event.target.value)} className="ml-2 min-h-11 rounded-xl border border-[#cec6bb] bg-[#fffdf9] px-3 focus:outline-none focus:ring-2 focus:ring-[#9e4f39]"><option value="all">All groups</option>{data.groups.map((group) => <option key={group.id} value={group.id}>{group.name}</option>)}</select></label>
        </div>
        {assignments.length ? <div className="grid gap-3 md:grid-cols-2">{assignments.map((assignment) => <AssignmentCard key={assignment.id} assignment={assignment} compact />)}</div> : <StatePanel state="empty" title="No published pairs in this view" description="Choose All groups or another group to see a different part of today’s schedule." />}
      </section>
    </PartnerPageShell>
  );
}
