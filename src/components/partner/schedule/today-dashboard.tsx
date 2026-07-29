"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { partnerSchedulingClient } from "./partner-client";
import { AssignmentCard, Icon, PartnerPageShell, PartnerSubnav, StatePanel, StatusMessage, primaryButton, secondaryButton, type Notice } from "./ui";
import { usePartnerSnapshot } from "./use-partner-snapshot";
import type { ConfirmationStatus } from "./types";
import { AssignmentLocationEditor } from "./assignment-location-editor";
import { CompanionTodayRail } from "../ministry/CompanionTodayRail";
import { currentWeekStart } from "./partner-client";

export function TodayDashboard() {
  const { data, error, loading, reload, setData } = usePartnerSnapshot();
  const [groupId, setGroupId] = useState("all");
  const [saving, setSaving] = useState<ConfirmationStatus | "">("");
  const [notice, setNotice] = useState<Notice | null>(null);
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
  const unreadNotifications = data?.notifications.filter((notification) => !notification.read) ?? [];

  async function confirm(assignment: NonNullable<typeof myAssignment>, status: ConfirmationStatus) {
    if (!data) return;
    setSaving(status);
    setNotice(null);
    try {
      const result = await partnerSchedulingClient.confirmAssignment(
        assignment,
        data.currentUser.id,
        status,
        assignment.dayId === today ? "day_of" : "publication",
      );
      setData({ ...data, assignments: data.assignments.map((item) => item.id === assignment.id ? { ...item, members: item.members.map((member) => member.id === data.currentUser.id ? { ...member, confirmation: status } : member) } : item) });
      setNotice({ tone: "success", text: result.message });
    } catch (reason) {
      setNotice({
        tone: "error",
        text: reason instanceof Error ? reason.message : "Your response could not be saved. Try again.",
      });
    } finally {
      setSaving("");
    }
  }

  async function markSchedulingUpdatesSeen() {
    if (!data || !unreadNotifications.length) return;
    await partnerSchedulingClient.markNotificationsRead(
      unreadNotifications.map((notification) => notification.id),
    );
    setData({
      ...data,
      notifications: data.notifications.map((notification) => ({
        ...notification,
        read: true,
      })),
    });
  }

  async function cancelMySchedule(assignment: NonNullable<typeof myAssignment>) {
    if (!window.confirm("Cancel this preaching schedule for you and your partner? Always-sync calendars will remove it.")) return;
    setNotice(null);
    try {
      const result = await partnerSchedulingClient.cancelAssignment(assignment);
      await reload();
      setNotice({ tone: "success", text: result.message });
    } catch (reason) {
      setNotice({
        tone: "error",
        text: reason instanceof Error ? reason.message : "The preaching schedule could not be cancelled.",
      });
    }
  }

  if (loading) return <PartnerPageShell eyebrow="Preaching Companion" title="Loading today" description="Checking preparation, assignments, follow-ups, and studies."><StatePanel state="loading" title="Loading your day" description="This should only take a moment." /></PartnerPageShell>;
  if (error || !data) return <PartnerPageShell eyebrow="Preaching Companion" title="Today" description="Your complete preaching day."><StatePanel state="error" title="We couldn’t load Today" description={error} action={<button type="button" onClick={() => void reload()} className={primaryButton}><Icon name="refresh" />Try again</button>} /></PartnerPageShell>;

  return (
    <PartnerPageShell
      eyebrow={`${data.ageGroupName} · ${data.weekLabel}`}
      title="One clear next step"
      description={myAssignment?.dayId === today ? "Confirm for today, preach with your team, then record the shared result." : "Prepare your availability now. Your next assignment, follow-ups, and studies stay together here."}
      action={<span className="flex flex-wrap gap-2"><Link href={`/partner/availability?weekStart=${encodeURIComponent(currentWeekStart())}`} className={secondaryButton}><Icon name="calendar" />Update availability</Link><Link href={`/partner/schedule?weekStart=${encodeURIComponent(currentWeekStart())}&date=${encodeURIComponent(today)}`} className={primaryButton}><Icon name="plus" />Plan today</Link></span>}
    >
      <div data-performance-primary-data-ready><PartnerSubnav active="today" /></div>
      <ol className="mb-6 grid grid-cols-4 gap-2" aria-label="Preaching Companion journey">
        {["Assignment", "Record result", "Contact saved", "Follow up"].map((step, index) => (
          <li key={step} className="min-w-0">
            <div className="mb-2 h-1.5 rounded-full bg-[#dfd6cc]">
              <div className={`h-full rounded-full bg-[var(--pp-accent-strong)] ${index === 0 && myAssignment ? "w-full" : "w-1/3 opacity-50"}`} />
            </div>
            <p className="truncate text-[10px] font-bold uppercase tracking-[0.08em] text-[var(--pp-ink-soft)]">{step}</p>
          </li>
        ))}
      </ol>
      {data.availableAgeGroups.length > 1 && <label className="mb-5 block max-w-sm text-sm font-semibold">View age group<select value={data.ageGroupId} onChange={(event) => { window.sessionStorage.setItem("partner.ageGroupId", event.target.value); void reload(); }} className="mt-2 min-h-11 w-full rounded-xl border border-[#cec7bd] bg-white px-3"><option value={data.ageGroupId}>{data.ageGroupName}</option>{data.availableAgeGroups.filter((item) => item.id !== data.ageGroupId).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>}
      {notice && <StatusMessage notice={notice} />}
      {unreadNotifications.length > 0 && (
        <div className="mb-5 flex flex-col gap-3 rounded-2xl border border-[#e6cf91] bg-[#fff8e4] p-4 text-sm font-medium text-[#73570f] sm:flex-row sm:items-center sm:justify-between">
          <span className="flex items-start gap-2"><Icon name="warning" className="mt-0.5 h-5 w-5 shrink-0" />{unreadNotifications.length} new scheduling update{unreadNotifications.length === 1 ? "" : "s"}, including member plans, partner invitations, or leader reviews.</span>
          <span className="flex flex-wrap gap-2"><button type="button" onClick={() => void markSchedulingUpdatesSeen()} className={secondaryButton}>Mark seen</button><Link href="/partner/schedule" className={secondaryButton}>Review schedule</Link></span>
        </div>
      )}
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
                  <button data-performance-primary-action type="button" disabled={Boolean(saving)} onClick={() => setEditingLocationId((current) => current === assignment.id ? "" : assignment.id)} className={`${secondaryButton} flex-1`}><Icon name="location" />Change location</button>
                  {assignment.origin === "member" && assignment.createdByUserId === data.currentUser.id && <button type="button" disabled={Boolean(saving)} onClick={() => void cancelMySchedule(assignment)} className={`${secondaryButton} flex-1`}>Cancel schedule</button>}
                  {data.companionEnabled && assignment.dayId <= today && (
                    <Link href={`/partner/assignments/${encodeURIComponent(assignment.id)}/report`} className={`${primaryButton} flex-1`}>
                      <Icon name="arrow" />Record results
                    </Link>
                  )}
                </>
              } />
              {editingLocationId === assignment.id && <AssignmentLocationEditor assignment={assignment} locations={data.locations} onCancel={() => setEditingLocationId("")} onSaved={async () => { setEditingLocationId(""); setNotice({ tone: "success", text: "Location changed. Both partners need to confirm again." }); await reload(); }} />}</div>
            ))}</div>
          ) : <StatePanel state="empty" title="No assignment today" description="You are not scheduled today. Published assignments for your age group are still shown below." />}
        </div>
        {data.companionEnabled ? <CompanionTodayRail /> : (
          <StatePanel state="empty" title="Scheduling pilot" description="Contact follow-up tools are currently limited to the Male Young Adults pilot." />
        )}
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
