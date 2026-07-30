"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { currentWeekStart, partnerSchedulingClient, planningWeekStart } from "./partner-client";
import type { LocationSummary, MemberSummary, NewPairInput, PartnerSnapshot } from "./types";
import { AssignmentCard, Icon, Initials, PartnerPageShell, PartnerSubnav, StatePanel, StatusMessage, Surface, StatusBadge, WeekStrip, primaryButton, secondaryButton, type Notice } from "./ui";
import { usePartnerSnapshot } from "./use-partner-snapshot";
import { AssignmentLocationEditor } from "./assignment-location-editor";

const formatClock = (minutes: number) => {
  const hour = Math.floor(minutes / 60);
  const minute = minutes % 60;
  const normalizedHour = hour % 12 || 12;
  return `${normalizedHour}:${String(minute).padStart(2, "0")} ${hour >= 12 ? "PM" : "AM"}`;
};
const times = Array.from(
  { length: 31 },
  (_, index) => 6 * 60 + index * 30,
).map((start) => `${formatClock(start)}–${formatClock(start + 60)}`);
const suggestionTimeLabel = (startTime: string, endTime: string) => {
  const toMinutes = (value: string) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
  return `${formatClock(toMinutes(startTime))}–${formatClock(toMinutes(endTime))}`;
};
type Suggestion = Awaited<ReturnType<typeof partnerSchedulingClient.generateSuggestions>>["suggestions"][number];

export function PlanningWorkspace() {
  const { data, error, loading, reload } = usePartnerSnapshot();
  const [selectedDayId, setSelectedDayId] = useState("");
  const [groupId, setGroupId] = useState("all");
  const [pairing, setPairing] = useState(false);
  const [selfPlanning, setSelfPlanning] = useState(false);
  const [selfPartnerId, setSelfPartnerId] = useState("");
  const [selfPartnerUsername, setSelfPartnerUsername] = useState("");
  const [selfTime, setSelfTime] = useState(times.find((value) => value.startsWith("4:00 PM")) ?? times[0]);
  const [selfLocationId, setSelfLocationId] = useState("");
  const [firstId, setFirstId] = useState("");
  const [partnerId, setPartnerId] = useState("");
  const [time, setTime] = useState(times[1]);
  const [locationId, setLocationId] = useState("");
  const [step, setStep] = useState(1);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [editingLocationId, setEditingLocationId] = useState("");
  const [publishReviewOpen, setPublishReviewOpen] = useState(false);
  const [rejectingSuggestion, setRejectingSuggestion] = useState<Suggestion | null>(null);
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [suggestionRun, setSuggestionRun] = useState<{
    version: number;
    planningWeekRevision: number;
  } | null>(null);
  const requestedDate = typeof window !== "undefined"
    ? new URLSearchParams(window.location.search).get("date")
    : null;
  const selectedDay = data?.days.find((day) => day.id === selectedDayId)
    ?? data?.days.find((day) => day.id === requestedDate)
    ?? data?.days[0];
  const planningMembers = useMemo(() => data?.members.map((member) => ({
    ...member,
    availability: selectedDay
      ? member.availabilityByDay?.[selectedDay.id] ?? member.availability
      : member.availability,
    availableRange: selectedDay
      ? member.availableRangeByDay?.[selectedDay.id]
      : member.availableRange,
  })) ?? [], [data, selectedDay]);
  const dayAssignments = useMemo(
    () => data?.assignments.filter((assignment) => assignment.dayId === selectedDay?.id) ?? [],
    [data, selectedDay?.id],
  );
  const selectedAssignments = useMemo(
    () => dayAssignments.filter(
      (assignment) => groupId === "all" || assignment.members.some((member) => member.groupId === groupId),
    ),
    [dayAssignments, groupId],
  );
  const firstMember = planningMembers.find((member) => member.id === firstId);
  const selectedPartner = planningMembers.find((member) => member.id === partnerId);
  const selectedLocation = data?.locations.find((location) => String(location.id) === locationId) ?? data?.locations[0];
  const candidates = useMemo(() => {
    if (!data || !firstMember) return { same: [], other: [], unavailable: [] };
    const eligible = planningMembers.filter((member) => member.id !== firstMember.id);
    return {
      same: eligible.filter((member) => member.groupId === firstMember.groupId && member.availability === "available"),
      other: eligible.filter((member) => member.groupId !== firstMember.groupId && member.availability === "available"),
      unavailable: eligible.filter((member) => member.availability !== "available"),
    };
  }, [data, firstMember, planningMembers]);

  function openPairBuilder(memberId?: string) {
    setNotice(null);
    setFirstId(memberId ?? planningMembers.find((member) => member.availability === "available")?.id ?? "");
    setPartnerId("");
    setStep(1);
    setPairing(true);
  }

  function closePairBuilder() {
    setPairing(false);
    setStep(1);
  }

  async function savePair() {
    if (!data || !selectedDay || !firstMember || !selectedPartner || !selectedLocation) return;
    setBusy(true);
    setNotice(null);
    try {
      const input: NewPairInput = { dayId: selectedDay.id, firstMemberId: firstMember.id, partnerId: selectedPartner.id, time, location: selectedLocation.label, locationId: selectedLocation.id };
      const result = await partnerSchedulingClient.saveDraftPair(input);
      await reload();
      setNotice({ tone: "success", text: result.message });
      closePairBuilder();
    } catch (reason) {
      setNotice({
        tone: "error",
        text: reason instanceof Error ? reason.message : "The pair could not be saved. Try again.",
      });
    } finally {
      setBusy(false);
    }
  }

  async function saveSelfAssignment() {
    if (!data || !selectedDay) return;
    const chosenLocation = data.locations.find(
      (location) => String(location.id) === selfLocationId,
    ) ?? data.locations[0];
    if (!chosenLocation) return;
    setBusy(true);
    setNotice(null);
    try {
      const result = await partnerSchedulingClient.createSelfAssignment({
        ageGroupId: data.ageGroupId,
        date: selectedDay.id,
        time: selfTime,
        locationId: chosenLocation.id,
        partnerId: selfPartnerId || undefined,
        partnerUsername: selfPartnerUsername.trim() || undefined,
      });
      setSelfPlanning(false);
      setSelfPartnerId("");
      setSelfPartnerUsername("");
      await reload();
      setNotice({ tone: "success", text: result.message });
    } catch (reason) {
      setNotice({
        tone: "error",
        text: reason instanceof Error
          ? reason.message
          : "Your preaching time could not be saved.",
      });
    } finally {
      setBusy(false);
    }
  }

  async function reviewMemberAssignment(
    assignment: PartnerSnapshot["assignments"][number],
    status: "confirmed" | "changes_requested",
  ) {
    setBusy(true);
    setNotice(null);
    try {
      const result = await partnerSchedulingClient.reviewSelfAssignment(
        assignment,
        status,
      );
      await reload();
      setNotice({ tone: "success", text: result.message });
    } catch (reason) {
      setNotice({
        tone: "error",
        text: reason instanceof Error
          ? reason.message
          : "The leader review could not be saved.",
      });
    } finally {
      setBusy(false);
    }
  }

  async function cancelMemberAssignment(
    assignment: PartnerSnapshot["assignments"][number],
  ) {
    if (!window.confirm("Cancel this preaching schedule for everyone on the assignment? Always-sync calendars will remove it.")) return;
    setBusy(true);
    setNotice(null);
    try {
      const result = await partnerSchedulingClient.cancelAssignment(assignment);
      await reload();
      setNotice({ tone: "success", text: result.message });
    } catch (reason) {
      setNotice({
        tone: "error",
        text: reason instanceof Error
          ? reason.message
          : "The preaching schedule could not be cancelled.",
      });
    } finally {
      setBusy(false);
    }
  }

  async function publish() {
    if (!data) return;
    setBusy(true);
    setNotice(null);
    try {
      const result = await partnerSchedulingClient.publishWeek(data.weekStart);
      await reload();
      setNotice({ tone: "success", text: result.message });
      setPublishReviewOpen(false);
    } catch (reason) {
      setNotice({
        tone: "error",
        text: reason instanceof Error ? reason.message : "The week could not be published. Try again.",
      });
      setPublishReviewOpen(false);
    } finally {
      setBusy(false);
    }
  }

  async function generate(mode: "recommended" | "casting_lots" = "recommended") {
    setBusy(true);
    setNotice(null);
    try {
      const result = await partnerSchedulingClient.generateSuggestions(mode);
      setSuggestions(result.suggestions.map((suggestion) => ({
        ...suggestion,
        lockVersion: suggestion.lockVersion ?? 1,
      })));
      setSuggestionRun({
        version: result.run.version,
        planningWeekRevision: result.run.planningWeekRevision,
      });
      setNotice({
        tone: result.suggestions.length ? "success" : "info",
        text: result.suggestions.length
          ? mode === "casting_lots"
            ? `${result.suggestions.length} availability-safe lot${result.suggestions.length === 1 ? "" : "s"} cast and ready for leader review.`
            : `${result.suggestions.length} private suggestion${result.suggestions.length === 1 ? "" : "s"} ready for review.`
          : "No one-hour matches were available from confirmed availability.",
      });
    } catch (reason) {
      setNotice({
        tone: "error",
        text: reason instanceof Error ? reason.message : "Suggestions could not be generated.",
      });
    } finally {
      setBusy(false);
    }
  }

  async function decide(
    suggestion: Suggestion,
    action: "approve" | "reject" | "lock" | "unlock" | "apply",
    rejectionReason?: string,
  ) {
    if (!suggestionRun) return;
    if (action === "reject" && !rejectionReason) {
      setRejectingSuggestion(suggestion);
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      const result = await partnerSchedulingClient.reviewSuggestion(
        suggestion.id,
        action,
        {
          runVersion: suggestionRun.version,
          lockVersion: suggestion.lockVersion ?? 1,
          planningWeekRevision: suggestionRun.planningWeekRevision,
        },
        rejectionReason,
      );
      setSuggestions((current) => current.map((item) =>
        item.id === suggestion.id
          ? {
            ...item,
            status: result.status as Suggestion["status"],
            lockVersion: result.lockVersion,
          }
          : item));
      if (result.appliedAssignmentId) {
        setSuggestionRun((current) => current
          ? { ...current, planningWeekRevision: result.planningWeekRevision }
          : current);
        await reload();
      }
      setNotice({
        tone: "success",
        text: action === "apply"
          ? "Suggestion applied as a private draft."
          : `Suggestion ${result.status}.`,
      });
      if (action === "reject") setRejectingSuggestion(null);
    } catch (reasonValue) {
      setNotice({
        tone: "error",
        text: reasonValue instanceof Error ? reasonValue.message : "The suggestion could not be updated.",
      });
      if (action === "reject") setRejectingSuggestion(null);
    } finally {
      setBusy(false);
    }
  }

  async function editSuggestionAsDraft(suggestion: Suggestion) {
    if (!suggestionRun) return;
    setBusy(true);
    setNotice(null);
    try {
      const result = await partnerSchedulingClient.reviewSuggestion(
        suggestion.id,
        "reject",
        {
          runVersion: suggestionRun.version,
          lockVersion: suggestion.lockVersion ?? 1,
          planningWeekRevision: suggestionRun.planningWeekRevision,
        },
        "Replaced with a leader-edited manual draft.",
      );
      setSuggestions((current) => current.map((item) =>
        item.id === suggestion.id
          ? {
            ...item,
            status: result.status as Suggestion["status"],
            lockVersion: result.lockVersion,
          }
          : item));
      setSelectedDayId(suggestion.date);
      setFirstId(suggestion.memberIds[0]);
      setPartnerId(suggestion.memberIds[1] ?? "");
      setTime(suggestionTimeLabel(suggestion.startTime, suggestion.endTime));
      setLocationId(String(suggestion.locationId));
      setStep(3);
      setPairing(true);
      setNotice({
        tone: "info",
        text: suggestion.kind === "triple"
          ? "The suggestion was set aside. The editor starts with its first two people; adjust the replacement draft and handle the unmatched person before publishing."
          : "The suggestion was set aside with its people, time, and location prefilled. Adjust and save the replacement draft.",
      });
    } catch (reasonValue) {
      setNotice({
        tone: "error",
        text: reasonValue instanceof Error ? reasonValue.message : "The suggestion could not be opened for editing.",
      });
    } finally {
      setBusy(false);
    }
  }

  if (loading) return <PartnerPageShell eyebrow="Saturday planning" title="Loading next week" description="Preparing the age-group schedule and availability."><StatePanel state="loading" title="Opening the planning board" description="Checking all groups and the latest changes." /></PartnerPageShell>;
  if (error || !data || !selectedDay) return <PartnerPageShell eyebrow="Saturday planning" title="Plan next week" description="Build and publish the coming Monday–Sunday schedule."><StatePanel state="error" title="The planning board didn’t load" description={error} action={<button type="button" onClick={() => void reload()} className={primaryButton}><Icon name="refresh" />Try again</button>} /></PartnerPageShell>;

  const activeDayId = selectedDay.id;
  const draftCount = data.assignments.filter((assignment) => assignment.status === "draft").length;
  const canPlan = ["group_leader", "unit_leader", "overseer", "assistant_overseer"].includes(data.currentUser.role);
  const canPublish = ["group_leader", "overseer", "assistant_overseer"].includes(data.currentUser.role);
  const canSelfSchedule = data.companionEnabled && Boolean(data.currentUser.groupId);
  const currentMonday = currentWeekStart();
  const nextPlanningMonday = planningWeekStart();
  const viewingCurrentWeek = data.weekStart === currentMonday;
  const scheduledMemberIds = new Set(dayAssignments.flatMap((assignment) => assignment.members.map((member) => member.id)));
  const needsPartner = planningMembers.filter((member) => member.availability === "available" && !scheduledMemberIds.has(member.id));
  const missingAvailability = planningMembers.filter((member) => member.availability === "unknown");
  const attentionMembers = [...needsPartner.map((member) => ({ member, label: "Partner needed", pair: true })), ...missingAvailability.map((member) => ({ member, label: "Availability unknown", pair: false }))].slice(0, 4);

  return (
    <PartnerPageShell eyebrow={`${data.ageGroupName} · ${data.weekLabel}`} title={canPlan ? (viewingCurrentWeek ? "Current week" : "Plan next week") : "Published schedule"} description={canPlan ? `Build pairs for ${data.weekLabel}. Same-group matches appear first, and any group in this age group remains available.` : `View published schedules and confirmed positive availability across ${data.ageGroupName}. Private notes, units, and unavailable times stay hidden.`} action={canPublish ? <button type="button" disabled={!draftCount || busy} onClick={() => setPublishReviewOpen(true)} className={primaryButton}><Icon name="check" />{`Review & publish (${draftCount})`}</button> : undefined}>
      <PartnerSubnav active="schedule" />
      {currentMonday !== nextPlanningMonday && (
        <nav aria-label="Schedule week" className="mb-5 inline-flex rounded-2xl border border-[var(--pp-line)] bg-white p-1">
          <a href={`/partner/schedule?weekStart=${encodeURIComponent(currentMonday)}`} aria-current={viewingCurrentWeek ? "page" : undefined} className={`min-h-11 rounded-xl px-4 py-3 text-sm font-bold ${viewingCurrentWeek ? "bg-[var(--pp-accent-strong)] text-white" : "text-[var(--pp-ink-soft)]"}`}>Current week</a>
          <a href={`/partner/schedule?weekStart=${encodeURIComponent(nextPlanningMonday)}`} aria-current={!viewingCurrentWeek ? "page" : undefined} className={`min-h-11 rounded-xl px-4 py-3 text-sm font-bold ${!viewingCurrentWeek ? "bg-[var(--pp-accent-strong)] text-white" : "text-[var(--pp-ink-soft)]"}`}>Next planning week</a>
        </nav>
      )}
      {data.availableAgeGroups.length > 1 && <label className="mb-5 block max-w-sm text-sm font-semibold">Planning age group<select value={data.ageGroupId} onChange={(event) => { window.sessionStorage.setItem("partner.ageGroupId", event.target.value); void reload(); }} className="mt-2 min-h-11 w-full rounded-xl border border-[#cec7bd] bg-white px-3"><option value={data.ageGroupId}>{data.ageGroupName}</option>{data.availableAgeGroups.filter((item) => item.id !== data.ageGroupId).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>}
      {notice && !pairing && <StatusMessage notice={notice} />}
      <div className={`grid gap-5 ${canPlan ? "xl:grid-cols-[12rem_minmax(0,1fr)_17rem]" : "xl:grid-cols-[12rem_minmax(0,1fr)]"}`}>
        <aside aria-label="Week and group filters" className="space-y-4">
          <Surface className="p-3 xl:p-4">
            <p className="mb-3 text-xs font-bold uppercase tracking-[0.12em] text-[#8a857f]">{viewingCurrentWeek ? "Current week" : "Next week"}</p>
            <div className="xl:hidden"><WeekStrip days={data.days} selectedId={activeDayId} onSelect={setSelectedDayId} /></div>
            <div className="hidden space-y-2 xl:block">{data.days.map((day) => {
              const attention = day.missingAvailability + day.needsPartner + day.needsLocation + day.conflicts;
              return <button key={day.id} type="button" onClick={() => setSelectedDayId(day.id)} aria-current={day.id === activeDayId ? "date" : undefined} className={`flex min-h-12 w-full items-center justify-between rounded-xl px-3 text-left text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#9e4f39] ${day.id === activeDayId ? "bg-[#9f4f39] text-white" : "hover:bg-[#f4eee8]"}`}><span>{day.shortLabel}</span><span className={`text-xs ${day.id === activeDayId ? "text-white/80" : "text-[#8b8882]"}`}>{attention || "Ready"}</span></button>;
            })}</div>
          </Surface>
          <Surface className="p-4">
            <label className="block text-xs font-bold uppercase tracking-[0.12em] text-[#817e78]">Show group<select value={groupId} onChange={(event) => setGroupId(event.target.value)} className="mt-2 min-h-11 w-full rounded-xl border border-[#cec7bd] bg-white px-3 text-sm font-semibold normal-case tracking-normal focus:outline-none focus:ring-2 focus:ring-[#9e4f39]"><option value="all">All groups</option>{data.groups.map((group) => <option key={group.id} value={group.id}>{group.name}</option>)}</select></label>
            <p className="mt-3 text-xs leading-5 text-[#77736d]">Filtering changes the view only. Pairing can still use the whole age group.</p>
          </Surface>
        </aside>

        <section aria-label="Day planning workspace" className="min-w-0">
          <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
            <div><p className="text-sm font-medium text-[#a04e37]">{selectedDay.dateLabel}</p><h2 className="text-2xl font-semibold tracking-[-0.03em]">{selectedDay.fullDateLabel}</h2></div>
            <div className="flex flex-wrap gap-2">
              {canPlan && <><button type="button" disabled={busy} onClick={() => void generate()} className={secondaryButton}><Icon name="refresh" />Suggest teams</button><button type="button" disabled={busy} onClick={() => void generate("casting_lots")} className={secondaryButton}><Icon name="people" />Cast lots</button><button type="button" onClick={() => openPairBuilder()} className={primaryButton}><Icon name="plus" />Pair people</button></>}
              {canSelfSchedule && <button type="button" onClick={() => { setSelfLocationId(String(data.locations[0]?.id ?? "")); setSelfPlanning(true); }} className={canPlan ? secondaryButton : primaryButton}><Icon name="plus" />Plan my preaching</button>}
            </div>
          </div>
          {canPlan && <div className="mb-5 grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Metric label="Missing availability" value={selectedDay.missingAvailability} />
            <Metric label="Partner needed" value={selectedDay.needsPartner} />
            <Metric label="Location needed" value={selectedDay.needsLocation} />
            <Metric label="Conflicts" value={selectedDay.conflicts} danger={Boolean(selectedDay.conflicts)} />
          </div>}
          <section aria-labelledby="day-pairs">
            {canPlan && suggestions.filter((suggestion) => suggestion.date === selectedDay.id && suggestion.status !== "rejected").length > 0 && (
              <div className="mb-5 space-y-3" aria-labelledby="private-suggestions">
                <div className="flex items-center justify-between"><h3 id="private-suggestions" className="font-semibold">Private suggestions</h3><span className="text-xs font-bold uppercase tracking-[0.08em] text-[#8a513c]">Not published</span></div>
                {suggestions.filter((suggestion) => suggestion.date === selectedDay.id && suggestion.status !== "rejected").map((suggestion) => {
                  const names = suggestion.memberIds.map((id) => data.members.find((member) => member.id === id)?.name ?? id).join(" + ");
                  const location = data.locations.find((item) => String(item.id) === String(suggestion.locationId));
                  return <Surface key={suggestion.id} className="p-4"><div className="flex flex-wrap items-start justify-between gap-3"><div><p className="font-semibold">{names}</p><p className="mt-1 text-sm text-[#6f6c67]">{suggestion.startTime}–{suggestion.endTime} · {location?.name ?? "Recommended location"} · {suggestion.relationship === "own_group" ? "Same group" : "Cross-group"}</p>{suggestion.kind === "triple" && <p className="mt-2 text-xs font-semibold text-[#8a513c]">Three-person team suggested only to prevent an unmatched member.</p>}{suggestion.explanation.warnings.length > 0 && <ul className="mt-2 space-y-1 text-xs font-semibold text-[#76560c]">{suggestion.explanation.warnings.map((warning) => <li key={warning} className="flex gap-1.5"><Icon name="warning" className="mt-0.5 size-3.5 shrink-0" />{warning.replaceAll("_", " ")}</li>)}</ul>}</div><StatusBadge status={suggestion.status === "applied" ? "draft" : suggestion.status} /></div><div className="mt-4 flex flex-wrap gap-2">{suggestion.status === "proposed" && <><button type="button" disabled={busy} onClick={() => void decide(suggestion, "approve")} className={primaryButton}>Approve</button><button type="button" disabled={busy} onClick={() => void editSuggestionAsDraft(suggestion)} className={secondaryButton}>Edit as draft</button><button type="button" disabled={busy} onClick={() => void decide(suggestion, "reject")} className={secondaryButton}>Reject</button></>}{suggestion.status === "approved" && <><button type="button" disabled={busy} onClick={() => void editSuggestionAsDraft(suggestion)} className={secondaryButton}>Edit as draft</button><button type="button" disabled={busy} onClick={() => void decide(suggestion, "lock")} className={secondaryButton}>Lock</button><button type="button" disabled={busy} onClick={() => void decide(suggestion, "apply")} className={primaryButton}>Apply draft</button></>}{suggestion.status === "locked" && <><button type="button" disabled={busy} onClick={() => void decide(suggestion, "unlock")} className={secondaryButton}>Unlock to edit</button><button type="button" disabled={busy} onClick={() => void decide(suggestion, "apply")} className={primaryButton}>Apply draft</button></>}</div></Surface>;
                })}
              </div>
            )}
            <div className="mb-3 flex items-center justify-between"><h3 id="day-pairs" className="font-semibold">Pairs for this day</h3><span className="text-sm text-[#77736d]">{selectedAssignments.length} shown</span></div>
            {selectedAssignments.length ? <div className="space-y-3">{selectedAssignments.map((assignment) => {
              const canChangeLocation = canPlan || (
                assignment.status !== "draft" &&
                assignment.members.some((member) => member.id === data.currentUser.id)
              );
              const needsLeaderReview = canPlan && assignment.origin === "member" && assignment.leaderReviewStatus === "pending";
              const canCancel = (canPlan && assignment.origin === "member") || (assignment.origin === "member" && assignment.createdByUserId === data.currentUser.id);
              return <div key={assignment.id}><AssignmentCard assignment={assignment} compact currentUserId={data.currentUser.id} actions={(canChangeLocation || needsLeaderReview || canCancel) ? <>{needsLeaderReview && <><button type="button" disabled={busy} onClick={() => void reviewMemberAssignment(assignment, "confirmed")} className={primaryButton}><Icon name="check" />Confirm schedule</button><button type="button" disabled={busy} onClick={() => void reviewMemberAssignment(assignment, "changes_requested")} className={secondaryButton}>Request changes</button></>}{canChangeLocation && <button type="button" onClick={() => setEditingLocationId((current) => current === assignment.id ? "" : assignment.id)} className={secondaryButton}><Icon name="location" />Change location</button>}{canCancel && <button type="button" disabled={busy} onClick={() => void cancelMemberAssignment(assignment)} className={secondaryButton}>Cancel schedule</button>}</> : undefined} />{editingLocationId === assignment.id && <AssignmentLocationEditor assignment={assignment} locations={data.locations} onCancel={() => setEditingLocationId("")} onSaved={async () => { setEditingLocationId(""); setNotice({ tone: "success", text: assignment.status === "draft" ? "Draft location saved with its recorded reason." : "Location changed. Both partners need to confirm again." }); await reload(); }} />}</div>;
            })}</div> : <StatePanel state="empty" title={canPlan ? "No pairs on this day yet" : "No published pairs on this day"} description={canPlan ? "Choose Pair people to create the first draft. Members will not see it until the week is published." : "Choose another day to see the rest of the published week."} action={canPlan ? <button type="button" onClick={() => openPairBuilder()} className={primaryButton}><Icon name="plus" />Create a pair</button> : undefined} />}
          </section>
        </section>

        {canPlan && <aside aria-label="Needs attention" className="space-y-4">
          <Surface className="p-4">
            <div className="flex items-center justify-between"><h2 className="font-semibold">Needs attention</h2><span className="rounded-full bg-[#f1dfd8] px-2.5 py-1 text-xs font-bold text-[#914731]">{attentionMembers.length} items</span></div>
            <div className="mt-4 space-y-3">{attentionMembers.length ? attentionMembers.map(({ member, label, pair }) => <AttentionRow key={`${member.id}-${label}`} member={member} label={label} action={pair ? () => openPairBuilder(member.id) : undefined} />) : <p className="text-sm text-[#77736d]">No unresolved member exceptions for this day.</p>}</div>
          </Surface>
          <Surface className="p-4">
            <p className="text-xs font-bold uppercase tracking-[0.1em] text-[#8a857f]">Planning rule</p>
            <p className="mt-2 text-sm leading-6 text-[#62635f]">Keep members in the same group when it works. Cross-group pairs are allowed anywhere inside {data.ageGroupName}.</p>
          </Surface>
        </aside>}
      </div>

      {canPlan && pairing && <PairBuilderDialog step={step} setStep={setStep} close={closePairBuilder} firstMember={firstMember} setFirstId={setFirstId} members={planningMembers} candidates={candidates} partnerId={partnerId} setPartnerId={setPartnerId} selectedPartner={selectedPartner} time={time} setTime={setTime} locations={data.locations} locationId={String(selectedLocation?.id ?? "")} setLocationId={setLocationId} save={savePair} busy={busy} notice={notice?.tone === "error" ? notice : null} />}
      {selfPlanning && <SelfAssignmentDialog weekStart={data.weekStart} currentUser={data.currentUser} members={planningMembers} selectedDay={selectedDay} partnerId={selfPartnerId} setPartnerId={setSelfPartnerId} partnerUsername={selfPartnerUsername} setPartnerUsername={setSelfPartnerUsername} time={selfTime} setTime={setSelfTime} locations={data.locations} locationId={selfLocationId} setLocationId={setSelfLocationId} busy={busy} notice={notice?.tone === "error" ? notice : null} close={() => setSelfPlanning(false)} save={saveSelfAssignment} />}
      {canPublish && publishReviewOpen && (
        <PublishReviewDialog
          data={data}
          draftCount={draftCount}
          busy={busy}
          close={() => setPublishReviewOpen(false)}
          publish={publish}
        />
      )}
      {rejectingSuggestion && (
        <RejectSuggestionDialog
          busy={busy}
          close={() => setRejectingSuggestion(null)}
          reject={(reason) => decide(rejectingSuggestion, "reject", reason)}
        />
      )}
    </PartnerPageShell>
  );
}

function Metric({ label, value, danger = false }: { label: string; value: number; danger?: boolean }) {
  return <Surface className="p-3"><p className={`text-2xl font-semibold ${danger ? "text-[#a44731]" : "text-[#343735]"}`}>{value}</p><p className="mt-1 text-xs leading-4 text-[#77746e]">{label}</p></Surface>;
}

function PublishReviewDialog({
  data,
  draftCount,
  busy,
  close,
  publish,
}: {
  data: PartnerSnapshot;
  draftCount: number;
  busy: boolean;
  close: () => void;
  publish: () => Promise<void>;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const dialog = dialogRef.current;
    const previousFocus = document.activeElement as HTMLElement | null;
    if (dialog && !dialog.open) dialog.showModal();
    headingRef.current?.focus();
    return () => {
      if (dialog?.open) dialog.close();
      requestAnimationFrame(() => previousFocus?.focus());
    };
  }, []);
  const unresolved = data.days.reduce(
    (total, day) => total + day.missingAvailability + day.needsPartner + day.needsLocation + day.conflicts,
    0,
  );

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="publish-review-title"
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      className="m-auto max-h-[92vh] w-[calc(100%-2rem)] max-w-xl overflow-y-auto rounded-[1.75rem] border-0 bg-[var(--pp-surface)] p-5 text-[var(--pp-ink)] shadow-2xl backdrop:bg-[#2f2924]/45 sm:p-6"
    >
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.12em] text-[var(--pp-accent-deep)]">
            Final review
          </p>
          <h2
            ref={headingRef}
            tabIndex={-1}
            id="publish-review-title"
            className="mt-1 text-2xl font-bold tracking-[-0.03em] outline-none"
          >
            Publish week of {data.weekLabel}
          </h2>
          <p className="mt-2 text-sm leading-6 text-[var(--pp-ink-soft)]">
            {data.ageGroupName} · Revision {data.planningRevision ?? 1}
          </p>
        </div>
        <button type="button" onClick={close} className={secondaryButton}>
          Close
        </button>
      </div>

      <div className="mt-6 grid grid-cols-2 gap-3">
        <Surface className="p-4">
          <p className="text-3xl font-bold tracking-[-0.04em]">{draftCount}</p>
          <p className="mt-1 text-sm text-[var(--pp-ink-soft)]">draft {draftCount === 1 ? "assignment" : "assignments"}</p>
        </Surface>
        <Surface className="p-4">
          <p className={`text-3xl font-bold tracking-[-0.04em] ${unresolved ? "text-[var(--pp-danger)]" : "text-[var(--pp-success)]"}`}>{unresolved}</p>
          <p className="mt-1 text-sm text-[var(--pp-ink-soft)]">items to review</p>
        </Surface>
      </div>

      {unresolved > 0 && (
        <div role="alert" className="mt-4 flex items-start gap-3 rounded-2xl border border-[var(--pp-warning-line)] bg-[var(--pp-warning-bg)] p-4 text-sm font-medium text-[var(--pp-warning)]">
          <Icon name="warning" className="mt-0.5 h-5 w-5 shrink-0" />
          Review unresolved availability, partner, location, or conflict items below. The server will still prevent an invalid publication.
        </div>
      )}

      <div className="mt-5 space-y-2" aria-label="Four-day publication summary">
        {data.days.map((day) => {
          const dayDrafts = data.assignments.filter(
            (assignment) => assignment.dayId === day.id && assignment.status === "draft",
          ).length;
          const issues = day.missingAvailability + day.needsPartner + day.needsLocation + day.conflicts;
          return (
            <div key={day.id} className="flex min-h-14 items-center justify-between gap-4 rounded-2xl border border-[var(--pp-line)] bg-[var(--pp-paper)] px-4 py-3">
              <div>
                <p className="font-semibold">{day.fullDateLabel}</p>
                <p className="mt-0.5 text-xs text-[var(--pp-ink-muted)]">
                  {dayDrafts} draft {dayDrafts === 1 ? "assignment" : "assignments"}
                </p>
              </div>
              <span className={`rounded-full px-3 py-1 text-xs font-bold ${issues ? "bg-[var(--pp-warning-bg)] text-[var(--pp-warning)]" : "bg-[var(--pp-success-bg)] text-[var(--pp-success)]"}`}>
                {issues ? `${issues} to review` : "Ready"}
              </span>
            </div>
          );
        })}
      </div>

      <p className="mt-5 text-sm leading-6 text-[var(--pp-ink-soft)]">
        Publishing makes the current assignments visible to members in this age group and starts their publication confirmations.
      </p>
      <div className="mt-6 flex flex-col-reverse gap-2 border-t border-[var(--pp-line)] pt-4 sm:flex-row sm:justify-end">
        <button type="button" onClick={close} disabled={busy} className={secondaryButton}>
          Keep editing
        </button>
        <button type="button" onClick={() => void publish()} disabled={busy || draftCount === 0} className={primaryButton}>
          <Icon name="check" />
          {busy ? "Publishing…" : "Publish next week"}
        </button>
      </div>
    </dialog>
  );
}

function RejectSuggestionDialog({
  busy,
  close,
  reject,
}: {
  busy: boolean;
  close: () => void;
  reject: (reason: string) => Promise<void>;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [reason, setReason] = useState("");
  useEffect(() => {
    const dialog = dialogRef.current;
    const previousFocus = document.activeElement as HTMLElement | null;
    if (dialog && !dialog.open) dialog.showModal();
    headingRef.current?.focus();
    return () => {
      if (dialog?.open) dialog.close();
      requestAnimationFrame(() => previousFocus?.focus());
    };
  }, []);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="reject-suggestion-title"
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      className="m-auto w-[calc(100%-2rem)] max-w-md rounded-[1.75rem] border-0 bg-[var(--pp-surface)] p-5 text-[var(--pp-ink)] shadow-2xl backdrop:bg-[#2f2924]/45 sm:p-6"
    >
      <h2
        ref={headingRef}
        tabIndex={-1}
        id="reject-suggestion-title"
        className="text-2xl font-bold tracking-[-0.03em] outline-none"
      >
        Reject this suggestion?
      </h2>
      <p className="mt-2 text-sm leading-6 text-[var(--pp-ink-soft)]">
        Record why it should not be used. This stays in the planning audit history.
      </p>
      <form
        className="mt-5"
        onSubmit={(event) => {
          event.preventDefault();
          void reject(reason.trim());
        }}
      >
        <label className="block text-sm font-semibold" htmlFor="suggestion-rejection-reason">
          Reason
        </label>
        <textarea
          id="suggestion-rejection-reason"
          autoFocus
          required
          minLength={2}
          maxLength={500}
          rows={4}
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          className="mt-2 w-full rounded-2xl border border-[var(--pp-line)] bg-white px-4 py-3 text-sm"
          placeholder="Example: Travel time is too long for this pair."
        />
        <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button type="button" onClick={close} disabled={busy} className={secondaryButton}>
            Cancel
          </button>
          <button type="submit" disabled={busy || reason.trim().length < 2} className={primaryButton}>
            {busy ? "Saving…" : "Reject suggestion"}
          </button>
        </div>
      </form>
    </dialog>
  );
}

function AttentionRow({ member, label, action }: { member: MemberSummary; label: string; action?: () => void }) {
  return <div className="flex items-center gap-3 border-t border-[#ece5dc] pt-3 first:border-0 first:pt-0"><Initials value={member.initials} tone="stone" /><div className="min-w-0 flex-1"><p className="truncate text-sm font-semibold">{member.name}</p><p className="text-xs text-[#7b7771]">{member.groupName} · {label}</p></div>{action && <button type="button" onClick={action} className="min-h-10 rounded-xl border border-[#d3c9be] px-3 text-xs font-bold text-[#914831] hover:bg-[#faf1ed] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#9e4f39]">Pair</button>}</div>;
}

function SelfAssignmentDialog({
  weekStart,
  currentUser,
  members,
  selectedDay,
  partnerId,
  setPartnerId,
  partnerUsername,
  setPartnerUsername,
  time,
  setTime,
  locations,
  locationId,
  setLocationId,
  busy,
  notice,
  close,
  save,
}: {
  weekStart: string;
  currentUser: MemberSummary;
  members: MemberSummary[];
  selectedDay: PartnerSnapshot["days"][number];
  partnerId: string;
  setPartnerId: (value: string) => void;
  partnerUsername: string;
  setPartnerUsername: (value: string) => void;
  time: string;
  setTime: (value: string) => void;
  locations: LocationSummary[];
  locationId: string;
  setLocationId: (value: string) => void;
  busy: boolean;
  notice: Notice | null;
  close: () => void;
  save: () => Promise<void>;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const dialog = dialogRef.current;
    const previousFocus = document.activeElement as HTMLElement | null;
    if (dialog && !dialog.open) dialog.showModal();
    headingRef.current?.focus();
    return () => {
      if (dialog?.open) dialog.close();
      requestAnimationFrame(() => previousFocus?.focus());
    };
  }, []);
  const availablePartners = members.filter(
    (member) =>
      member.id !== currentUser.id &&
      member.availabilityByDay?.[selectedDay.id] === "available",
  );
  const currentUserAvailable =
    currentUser.availabilityByDay?.[selectedDay.id] === "available";
  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="self-assignment-title"
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      className="m-auto max-h-[92vh] w-[calc(100%-2rem)] max-w-xl overflow-y-auto rounded-[1.75rem] border-0 bg-[var(--pp-surface)] p-5 text-[var(--pp-ink)] shadow-2xl backdrop:bg-[#2f2924]/45 sm:p-6"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.12em] text-[var(--pp-accent-deep)]">Member scheduling</p>
          <h2 ref={headingRef} tabIndex={-1} id="self-assignment-title" className="mt-1 text-2xl font-bold tracking-[-0.03em] outline-none">Plan my preaching</h2>
          <p className="mt-2 text-sm leading-6 text-[var(--pp-ink-soft)]">{selectedDay.fullDateLabel}. It becomes active immediately; your leaders are notified for review.</p>
        </div>
        <button type="button" onClick={close} aria-label="Close member scheduling" className="grid h-11 w-11 shrink-0 place-items-center rounded-full border border-[var(--pp-line)] text-xl">×</button>
      </div>
      {notice && <div className="mt-4"><StatusMessage notice={notice} /></div>}
      {!currentUserAvailable && <div role="alert" className="mt-4 rounded-2xl border border-[var(--pp-warning-line)] bg-[var(--pp-warning-bg)] p-4 text-sm font-medium text-[var(--pp-warning)]">First mark this day Available. Self-scheduling uses only confirmed availability. <a href={`/partner/availability?weekStart=${encodeURIComponent(weekStart)}`} className="ml-1 underline">Update this week</a></div>}
      <div className="mt-5 space-y-5">
        <label className="block text-sm font-semibold">Time
          <select value={time} onChange={(event) => setTime(event.target.value)} className="mt-2 min-h-12 w-full rounded-xl border border-[var(--pp-line)] bg-white px-3">
            {times.map((value) => <option key={value} value={value}>{value}</option>)}
          </select>
        </label>
        <label className="block text-sm font-semibold">Preaching partner
          <select value={partnerId} disabled={Boolean(partnerUsername.trim())} onChange={(event) => setPartnerId(event.target.value)} className="mt-2 min-h-12 w-full rounded-xl border border-[var(--pp-line)] bg-white px-3 disabled:opacity-55">
            <option value="">No partner yet — show Partner needed</option>
            {availablePartners.map((member) => <option key={member.id} value={member.id}>{member.name} · {member.groupName}</option>)}
          </select>
          <span className="mt-2 block text-xs leading-5 text-[var(--pp-ink-muted)]">Only age-group members with confirmed availability for this day appear. The server checks the full time before saving.</span>
        </label>
        <div className="flex items-center gap-3 text-xs font-bold uppercase tracking-[0.08em] text-[var(--pp-ink-muted)]"><span className="h-px flex-1 bg-[var(--pp-line)]" />or outside the age group<span className="h-px flex-1 bg-[var(--pp-line)]" /></div>
        <label className="block text-sm font-semibold">Exact member username
          <input value={partnerUsername} onChange={(event) => { setPartnerUsername(event.target.value); if (event.target.value.trim()) setPartnerId(""); }} maxLength={30} autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder="Example: brother.james" className="mt-2 min-h-12 w-full rounded-xl border border-[var(--pp-line)] bg-white px-3" />
          <span className="mt-2 block text-xs leading-5 text-[var(--pp-ink-muted)]">Use this only for a known member outside your age group. They are notified, but neither their reply nor leader review blocks the plan.</span>
        </label>
        <label className="block text-sm font-semibold">Current or requested location
          <select value={locationId} onChange={(event) => setLocationId(event.target.value)} className="mt-2 min-h-12 w-full rounded-xl border border-[var(--pp-line)] bg-white px-3">
            {locations.map((location) => <option key={location.id} value={String(location.id)}>{location.label}</option>)}
          </select>
        </label>
      </div>
      <div className="mt-6 flex flex-col-reverse gap-2 border-t border-[var(--pp-line)] pt-4 sm:flex-row sm:justify-end">
        <button type="button" onClick={close} disabled={busy} className={secondaryButton}>Cancel</button>
        <button type="button" onClick={() => void save()} disabled={busy || !currentUserAvailable || !locations.length} className={primaryButton}>{busy ? "Saving…" : "Make schedule active"}</button>
      </div>
    </dialog>
  );
}

interface PairDialogProps {
  step: number; setStep: (value: number) => void; close: () => void;
  firstMember?: MemberSummary; setFirstId: (id: string) => void; members: MemberSummary[];
  candidates: { same: MemberSummary[]; other: MemberSummary[]; unavailable: MemberSummary[] };
  partnerId: string; setPartnerId: (id: string) => void; selectedPartner?: MemberSummary;
  time: string; setTime: (value: string) => void; locations: LocationSummary[]; locationId: string; setLocationId: (value: string) => void;
  save: () => Promise<void>; busy: boolean; notice: Notice | null;
}

function PairBuilderDialog(props: PairDialogProps) {
  const { step, setStep, close, firstMember, setFirstId, members, candidates, partnerId, setPartnerId, selectedPartner, time, setTime, locations, locationId, setLocationId, save, busy, notice } = props;
  const dialogRef = useRef<HTMLDialogElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const dialog = dialogRef.current;
    const previousFocus = document.activeElement as HTMLElement | null;
    if (dialog && !dialog.open) dialog.showModal();
    headingRef.current?.focus();
    return () => {
      if (dialog?.open) dialog.close();
      requestAnimationFrame(() => previousFocus?.focus());
    };
  }, []);
  const selectedLocation = locations.find((location) => String(location.id) === locationId) ?? locations[0];
  const canContinue = step === 1 ? Boolean(firstMember) : step === 2 ? Boolean(partnerId) : step === 3 ? Boolean(selectedLocation) : true;
  return <dialog ref={dialogRef} aria-labelledby="pair-dialog-title" onCancel={(event) => { event.preventDefault(); close(); }} onClick={(event) => { if (event.target === event.currentTarget) close(); }} className="m-auto max-h-[92vh] w-full max-w-xl overflow-y-auto rounded-[1.75rem] border-0 bg-[#fffdf9] p-5 text-[#2c3440] shadow-2xl backdrop:bg-[#2f2924]/45 sm:p-6">
      <div className="flex items-start justify-between gap-3"><div><p className="text-xs font-bold uppercase tracking-[0.12em] text-[#a04d36]">Step {step} of 4</p><h2 ref={headingRef} tabIndex={-1} id="pair-dialog-title" className="mt-1 text-2xl font-semibold tracking-[-0.03em] outline-none">{["Choose first member", "Choose a partner", "Set time and place", "Review draft"][step - 1]}</h2></div><button type="button" onClick={close} aria-label="Close pair builder" className="grid h-11 w-11 place-items-center rounded-full border border-[#d8d0c6] text-xl text-[#655f58] hover:bg-[#f5eee7] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#9e4f39]">×</button></div>
      {notice && <div className="mt-4"><StatusMessage notice={notice} /></div>}
      <div className="mt-6">
        {step === 1 && <div className="space-y-2">{members.filter((m) => m.availability === "available").map((member) => <MemberChoice key={member.id} member={member} selected={firstMember?.id === member.id} onSelect={() => setFirstId(member.id)} />)}</div>}
        {step === 2 && <div className="space-y-5"><CandidateGroup title="Same group · preferred" members={candidates.same} selectedId={partnerId} onSelect={setPartnerId} /><CandidateGroup title="Other groups in this age group" members={candidates.other} selectedId={partnerId} onSelect={setPartnerId} /><CandidateGroup title="Not available" members={candidates.unavailable} selectedId={partnerId} onSelect={setPartnerId} disabled /></div>}
        {step === 3 && <div className="space-y-5"><label className="block text-sm font-bold">Common time<select value={time} onChange={(event) => setTime(event.target.value)} className="mt-2 min-h-12 w-full rounded-xl border border-[#d8d0c6] bg-white px-3 font-semibold">{times.map((value) => <option key={value} value={value}>{value}</option>)}</select></label><fieldset><legend className="text-sm font-bold">Final location</legend><div className="mt-2 space-y-2">{locations.map((location) => <ChoiceButton key={location.id} value={String(location.id)} label={location.label} selected={String(selectedLocation?.id) === String(location.id)} onSelect={setLocationId} />)}</div></fieldset></div>}
        {step === 4 && firstMember && selectedPartner && <Surface className="p-5"><div className="flex items-center gap-3"><Initials value={firstMember.initials} /><div className="text-center text-[#9f4f39]">+</div><Initials value={selectedPartner.initials} tone="sage" /><div><p className="font-semibold">{firstMember.name} + {selectedPartner.name}</p><p className="text-sm text-[#706e69]">{firstMember.groupName} + {selectedPartner.groupName}</p></div></div><dl className="mt-5 grid gap-3 border-t border-[#e6dfd6] pt-4 text-sm"><div className="flex justify-between gap-4"><dt className="text-[#77736e]">Time</dt><dd className="font-semibold">{time}</dd></div><div className="flex justify-between gap-4"><dt className="text-[#77736e]">Location</dt><dd className="text-right font-semibold">{selectedLocation?.label ?? "Choose a location"}</dd></div><div className="flex justify-between gap-4"><dt className="text-[#77736e]">Visibility</dt><dd className="font-semibold"><StatusBadge status="draft" /></dd></div></dl></Surface>}
      </div>
      <div className="mt-6 flex gap-2 border-t border-[#e7e0d7] pt-4"><button type="button" onClick={step === 1 ? close : () => setStep(step - 1)} className={`${secondaryButton} flex-1`}>{step === 1 ? "Cancel" : "Back"}</button>{step < 4 ? <button type="button" disabled={!canContinue} onClick={() => setStep(step + 1)} className={`${primaryButton} flex-1`}>Continue</button> : <button type="button" disabled={busy} onClick={() => void save()} className={`${primaryButton} flex-1`}>{busy ? "Saving…" : "Save draft"}</button>}</div>
  </dialog>;
}

function CandidateGroup({ title, members, selectedId, onSelect, disabled = false }: { title: string; members: MemberSummary[]; selectedId: string; onSelect: (id: string) => void; disabled?: boolean }) {
  return <fieldset><legend className="mb-2 text-sm font-bold">{title}</legend><div className="space-y-2">{members.length ? members.map((member) => <MemberChoice key={member.id} member={member} selected={selectedId === member.id} onSelect={() => onSelect(member.id)} disabled={disabled} />) : <p className="rounded-xl bg-[#f5f1eb] p-3 text-sm text-[#77736d]">No members in this section.</p>}</div></fieldset>;
}

function MemberChoice({ member, selected, onSelect, disabled = false }: { member: MemberSummary; selected: boolean; onSelect: () => void; disabled?: boolean }) {
  return <label className={`flex min-h-16 items-center gap-3 rounded-2xl border p-3 ${disabled ? "cursor-not-allowed border-[#e3ddd5] bg-[#f5f2ed] opacity-65" : selected ? "cursor-pointer border-[#a7533d] bg-[#fcf0ec]" : "cursor-pointer border-[#dbd4ca] hover:border-[#b98372]"}`}><input type="radio" name={disabled ? "unavailable" : "member-choice"} checked={selected} onChange={onSelect} disabled={disabled} className="h-4 w-4 accent-[#9f4f39]" /><Initials value={member.initials} tone={disabled ? "stone" : "clay"} /><span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold">{member.name}</span><span className="block truncate text-xs text-[#75726d]">{member.groupName}{member.unitName ? ` · ${member.unitName}` : ""} · {member.availableRange ?? member.conflict ?? "Availability unknown"}</span></span></label>;
}

function ChoiceButton({ value, label, selected, onSelect }: { value: string; label?: string; selected: boolean; onSelect: (value: string) => void }) {
  return <button type="button" onClick={() => onSelect(value)} aria-pressed={selected} className={`min-h-12 rounded-xl border px-3 py-2 text-left text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#9e4f39] ${selected ? "border-[#9f4f39] bg-[#fcf0ec] text-[#803e2d]" : "border-[#d8d0c6] hover:border-[#b98372]"}`}>{label ?? value}</button>;
}
