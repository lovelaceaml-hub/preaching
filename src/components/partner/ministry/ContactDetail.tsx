"use client";

import {
  ArrowLeft,
  BookOpenCheck,
  CalendarClock,
  Check,
  ChevronDown,
  CircleUserRound,
  Clock3,
  LockKeyhole,
  MessageSquareText,
  Phone,
  Save,
  ShieldCheck,
  UserMinus,
  UserPlus,
} from "lucide-react";
import Link from "next/link";
import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { partnerFetch } from "@/lib/partner/client-http";
import {
  MINISTRY_CURRICULA,
  curriculumByKey,
  ministrySubjectLabel,
} from "@/lib/partner/curricula";
import type {
  MinistryContact,
  MinistryContactStatus,
  MinistryCurriculumKey,
  MinistryEventType,
} from "@/lib/partner/types";
import {
  PartnerPageShell,
  StatePanel,
  StatusMessage,
  Surface,
  primaryButton,
  secondaryButton,
  type Notice,
} from "../schedule/ui";
import { ministryClient } from "./client";

type MemberOption = { id: string; displayName: string };

const activityOptions: Array<{ value: MinistryEventType; label: string }> = [
  { value: "call", label: "Call" },
  { value: "text", label: "Text" },
  { value: "visit", label: "Follow-up visit" },
  { value: "study", label: "Bible study completed" },
  { value: "study_scheduled", label: "Bible study scheduled" },
  { value: "church_visit", label: "Church visit" },
  { value: "follow_up_scheduled", label: "Follow-up scheduled" },
];

const statusLabels: Record<MinistryContactStatus, string> = {
  follow_up: "Follow up",
  studying: "Studying",
  active: "Active",
  dnc: "Do not contact",
  closed: "Closed",
};

function formatDateTime(value: string | null): string {
  if (!value) return "Not scheduled";
  return new Intl.DateTimeFormat("en", {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(value));
}

function ProgressSummary({ contact }: { contact: MinistryContact }) {
  const completed = contact.completedSubjects ?? [];
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      {MINISTRY_CURRICULA.map((curriculum) => {
        const count = completed.filter(
          (subject) => subject.curriculum === curriculum.key,
        ).length;
        const percentage = Math.round((count / curriculum.subjectCount) * 100);
        return (
          <div
            key={curriculum.key}
            className="rounded-2xl border border-[var(--pp-line)] bg-white p-4"
          >
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm font-bold">{curriculum.name}</p>
              <span className="text-xs font-bold text-[var(--pp-accent-deep)]">
                {count}/{curriculum.subjectCount}
              </span>
            </div>
            <div
              className="mt-3 h-2 overflow-hidden rounded-full bg-[var(--pp-surface-muted)]"
              role="progressbar"
              aria-label={`${curriculum.name}: ${percentage}% complete`}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={percentage}
            >
              <div
                className="h-full rounded-full bg-[var(--pp-accent-strong)]"
                style={{ width: `${percentage}%` }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function ContactDetail({ contactId }: { contactId: string }) {
  const [contact, setContact] = useState<MinistryContact | null>(null);
  const [members, setMembers] = useState<MemberOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState<Notice | null>(null);
  const [saving, setSaving] = useState("");
  const [logType, setLogType] = useState<MinistryEventType>("call");
  const [curriculum, setCurriculum] = useState<MinistryCurriculumKey>("ea");
  const [subjectNumber, setSubjectNumber] = useState(1);
  const activityRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    let active = true;
    ministryClient.get(contactId)
      .then(async (result) => {
        if (!active) return;
        setContact(result.contact);
        if (result.contact.isOwner) {
          const directory = await partnerFetch<{
            members: Array<{ id: string; displayName: string }>;
          }>(
            `/api/partner/members?ageGroupId=${encodeURIComponent(result.contact.ageGroupId)}`,
            undefined,
            { fallbackMessage: "Available partners could not be loaded." },
          );
          if (active) {
            setMembers(directory.members.map((member) => ({
              id: String(member.id),
              displayName: String(member.displayName),
            })));
          }
        }
      })
      .catch((reason: unknown) => {
        if (active) {
          setError(
            reason instanceof Error ? reason.message : "This contact could not be loaded.",
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [contactId]);

  const availablePartners = useMemo(() => {
    if (!contact) return [];
    const existing = new Set([
      contact.ownerUserId,
      ...contact.collaborators.map((item) => item.userId),
    ]);
    return members.filter((member) => !existing.has(member.id));
  }, [contact, members]);

  function startQuickLog(type: MinistryEventType) {
    setLogType(type);
    setNotice({
      tone: "info",
      text: `Add a short result below after the ${type === "call" ? "call" : "text"}.`,
    });
    window.setTimeout(() => activityRef.current?.scrollIntoView({ behavior: "smooth" }), 50);
  }

  async function saveActivity(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!contact) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const scheduledValue = String(data.get("scheduledFor") ?? "");
    setSaving("activity");
    setNotice(null);
    try {
      const result = await ministryClient.addEvent(contact.id, {
        type: logType,
        notes: data.get("notes"),
        meetingDetails: data.get("meetingDetails"),
        responseRating: data.get("responseRating") || null,
        scheduledFor: scheduledValue ? new Date(scheduledValue).toISOString() : null,
        completedSubjects:
          logType === "study"
            ? [{ curriculum, subjectNumber }]
            : [],
      });
      setContact(result.contact);
      form.reset();
      setNotice({
        tone: "success",
        text:
          logType === "study_scheduled" || logType === "follow_up_scheduled"
            ? "Next appointment scheduled."
            : "Activity added to the private history. The next follow-up is set for seven days.",
      });
    } catch (reason) {
      setNotice({
        tone: "error",
        text: reason instanceof Error ? reason.message : "The activity could not be saved.",
      });
    } finally {
      setSaving("");
    }
  }

  async function saveContact(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!contact) return;
    const data = new FormData(event.currentTarget);
    setSaving("contact");
    setNotice(null);
    try {
      const result = await ministryClient.update(contact.id, {
        version: contact.version,
        name: data.get("name"),
        phone: data.get("phone"),
        meetingDetails: data.get("meetingDetails"),
        notes: data.get("notes"),
        visibility: data.get("visibility"),
      });
      setContact(result.contact);
      setNotice({ tone: "success", text: "Private contact details updated." });
    } catch (reason) {
      setNotice({
        tone: "error",
        text: reason instanceof Error ? reason.message : "The contact could not be updated.",
      });
    } finally {
      setSaving("");
    }
  }

  async function addPartner(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!contact) return;
    const formData = new FormData(event.currentTarget);
    const userId = String(formData.get("userId") ?? "");
    const role = formData.get("role") === "bible_teacher" ? "bible_teacher" : "partner";
    if (!userId) return;
    setSaving("partner");
    setNotice(null);
    try {
      const result = await ministryClient.addCollaborator(contact.id, userId, role);
      setContact(result.contact);
      event.currentTarget.reset();
      setNotice({ tone: "success", text: role === "bible_teacher" ? "Bible teacher added to this contact." : "Preaching partner added to this contact." });
    } catch (reason) {
      setNotice({
        tone: "error",
        text: reason instanceof Error ? reason.message : "The partner could not be added.",
      });
    } finally {
      setSaving("");
    }
  }

  async function removePartner(userId: string) {
    if (!contact) return;
    setSaving(`remove:${userId}`);
    setNotice(null);
    try {
      const result = await ministryClient.removeCollaborator(contact.id, userId);
      if (!result.contact) {
        // Reload after self-removal so the contacts page starts with a fresh access check.
        // eslint-disable-next-line @next/next/no-location-assign-relative-destination
        window.location.assign("/partner/contacts");
        return;
      }
      setContact(result.contact);
      setNotice({ tone: "success", text: "Partner access removed." });
    } catch (reason) {
      setNotice({
        tone: "error",
        text: reason instanceof Error ? reason.message : "Partner access could not be removed.",
      });
    } finally {
      setSaving("");
    }
  }

  async function markDnc() {
    if (!contact) return;
    setSaving("dnc");
    setNotice(null);
    try {
      const result = await ministryClient.addEvent(contact.id, {
        type: "status_changed",
        status: "dnc",
        notes: "Contact marked as do not contact.",
      });
      setContact(result.contact);
      setNotice({
        tone: "success",
        text: "Do not contact is active. Call, text, and follow-up actions are hidden.",
      });
    } catch (reason) {
      setNotice({
        tone: "error",
        text: reason instanceof Error ? reason.message : "The status could not be saved.",
      });
    } finally {
      setSaving("");
    }
  }

  if (loading) {
    return (
      <PartnerPageShell
        eyebrow="Private contact"
        title="Opening contact"
        description="Decrypting this contact only after checking your access."
      >
        <StatePanel
          state="loading"
          title="Opening private history"
          description="This should take only a moment."
        />
      </PartnerPageShell>
    );
  }
  if (error || !contact) {
    return (
      <PartnerPageShell
        eyebrow="Private contact"
        title="Contact did not open"
        description="The contact may no longer be shared with you."
      >
        <StatePanel
          state="error"
          title="This contact is unavailable"
          description={error}
          action={
            <Link href="/partner/contacts" className={secondaryButton}>
              Back to contacts
            </Link>
          }
        />
      </PartnerPageShell>
    );
  }
  const canLogActivity = contact.accessReason !== "group";

  return (
    <PartnerPageShell
      eyebrow={`${statusLabels[contact.status]} · ${
        contact.accessReason === "owner"
          ? "You own this contact"
          : contact.accessReason === "collaborator"
            ? "Shared with you"
            : "Shared with your group"
      }`}
      title={contact.name}
      description={
        contact.followUpDueAt
          ? `Next follow-up: ${formatDateTime(contact.followUpDueAt)}`
          : "No follow-up is currently scheduled."
      }
      action={
        <Link href="/partner/contacts" className={secondaryButton}>
          <ArrowLeft className="size-4" />
          Contacts
        </Link>
      }
    >
      {notice && <StatusMessage notice={notice} />}

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="space-y-6">
          <Surface className="overflow-hidden">
            <div className="p-5 sm:p-6">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <p className="text-xs font-bold uppercase tracking-[0.1em] text-[var(--pp-accent-deep)]">
                    Next action
                  </p>
                  <h2 className="mt-1 text-xl font-bold">
                    {contact.status === "dnc"
                      ? "No contact actions"
                      : contact.followUpDueAt
                        ? formatDateTime(contact.followUpDueAt)
                        : "Schedule a follow-up"}
                  </h2>
                  {contact.meetingDetails && (
                    <p className="mt-2 text-sm leading-6 text-[var(--pp-ink-soft)]">
                      {contact.meetingDetails}
                    </p>
                  )}
                </div>
                <span className="inline-flex min-h-8 items-center rounded-full border border-[var(--pp-line)] bg-[var(--pp-surface-muted)] px-3 text-xs font-bold">
                  Response {contact.responseRating ?? "not rated"}/5
                </span>
              </div>
            </div>
            {contact.phone && contact.status !== "dnc" && (
              <div className="grid grid-cols-2 border-t border-[var(--pp-line)]">
                <a
                  href={`tel:${contact.phone}`}
                  onClick={canLogActivity ? () => startQuickLog("call") : undefined}
                  className="flex min-h-14 items-center justify-center gap-2 border-r border-[var(--pp-line)] font-bold text-[var(--pp-accent-deep)] hover:bg-[var(--pp-accent-tint)]"
                >
                  <Phone className="size-5" />
                  Call
                </a>
                <a
                  href={`sms:${contact.phone}`}
                  onClick={canLogActivity ? () => startQuickLog("text") : undefined}
                  className="flex min-h-14 items-center justify-center gap-2 font-bold text-[var(--pp-accent-deep)] hover:bg-[var(--pp-accent-tint)]"
                >
                  <MessageSquareText className="size-5" />
                  Text
                </a>
              </div>
            )}
          </Surface>

          <section aria-labelledby="study-progress">
            <div className="mb-3 flex items-center gap-2">
              <BookOpenCheck className="size-5 text-[var(--pp-accent-deep)]" />
              <h2 id="study-progress" className="text-xl font-bold">
                Study progress
              </h2>
            </div>
            <ProgressSummary contact={contact} />
          </section>

          {canLogActivity && <Surface className="p-5 sm:p-6">
            <form ref={activityRef} onSubmit={saveActivity} className="grid gap-4">
              <div>
                <p className="text-xs font-bold uppercase tracking-[0.1em] text-[var(--pp-accent-deep)]">
                  Append-only history
                </p>
                <h2 className="mt-1 text-xl font-bold">Log activity</h2>
              </div>
              <div>
                <label htmlFor="ministry-activity-type" className="text-sm font-bold">
                  Activity
                </label>
                <select
                  id="ministry-activity-type"
                  value={logType}
                  onChange={(event) => setLogType(event.target.value as MinistryEventType)}
                  className="mt-2 min-h-12 w-full rounded-2xl border border-[var(--pp-line)] bg-white px-4"
                >
                  {activityOptions.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </div>
              {(logType === "study_scheduled" || logType === "follow_up_scheduled") && (
                <label className="text-sm font-bold">
                  Date and time
                  <input
                    name="scheduledFor"
                    type="datetime-local"
                    required
                    className="mt-2 min-h-12 w-full rounded-2xl border border-[var(--pp-line)] bg-white px-4"
                  />
                </label>
              )}
              {logType === "study" && (
                <div className="grid gap-4 sm:grid-cols-2">
                  <label className="text-sm font-bold">
                    Curriculum
                    <select
                      value={curriculum}
                      onChange={(event) => {
                        setCurriculum(event.target.value as MinistryCurriculumKey);
                        setSubjectNumber(1);
                      }}
                      className="mt-2 min-h-12 w-full rounded-2xl border border-[var(--pp-line)] bg-white px-4"
                    >
                      {MINISTRY_CURRICULA.map((item) => (
                        <option key={item.key} value={item.key}>
                          {item.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="text-sm font-bold">
                    Subject completed
                    <select
                      value={subjectNumber}
                      onChange={(event) => setSubjectNumber(Number(event.target.value))}
                      className="mt-2 min-h-12 w-full rounded-2xl border border-[var(--pp-line)] bg-white px-4"
                    >
                      {Array.from(
                        { length: curriculumByKey(curriculum).subjectCount },
                        (_, index) => index + 1,
                      ).map((number) => (
                        <option key={number} value={number}>
                          {number}. {curriculumByKey(curriculum).subjects[number - 1]}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              )}
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="text-sm font-bold">
                  Response rating
                  <select
                    name="responseRating"
                    defaultValue=""
                    className="mt-2 min-h-12 w-full rounded-2xl border border-[var(--pp-line)] bg-white px-4"
                  >
                    <option value="">No change</option>
                    {[1, 2, 3, 4, 5].map((rating) => (
                      <option key={rating} value={rating}>
                        {rating} of 5
                      </option>
                    ))}
                  </select>
                </label>
                <label className="text-sm font-bold">
                  Meeting details
                  <input
                    name="meetingDetails"
                    maxLength={1000}
                    autoComplete="off"
                    className="mt-2 min-h-12 w-full rounded-2xl border border-[var(--pp-line)] bg-white px-4"
                  />
                </label>
              </div>
              <label className="text-sm font-bold">
                Private activity note
                <textarea
                  name="notes"
                  rows={3}
                  maxLength={4000}
                  className="mt-2 w-full rounded-2xl border border-[var(--pp-line)] bg-white px-4 py-3"
                />
              </label>
              <button disabled={saving === "activity"} className={primaryButton}>
                <Check className="size-4" />
                {saving === "activity" ? "Saving activity…" : "Add to history"}
              </button>
            </form>
          </Surface>}

          {!canLogActivity && (
            <Surface className="p-5 sm:p-6">
              <p className="text-xs font-bold uppercase tracking-[0.1em] text-[var(--pp-accent-deep)]">
                Group-shared view
              </p>
              <h2 className="mt-1 text-xl font-bold">Read-only contact history</h2>
              <p className="mt-2 text-sm leading-6 text-[var(--pp-ink-soft)]">
                Ask the owner to add you as a named partner before recording activity
                or changing contact status.
              </p>
            </Surface>
          )}

          <section aria-labelledby="activity-history">
            <h2 id="activity-history" className="text-xl font-bold">
              Activity history
            </h2>
            <div className="relative mt-4 space-y-3 border-l-2 border-dashed border-[#d6a28e] pl-6">
              {contact.events?.map((event) => (
                <article
                  key={event.id}
                  className="relative rounded-2xl border border-[var(--pp-line)] bg-white p-4"
                >
                  <span className="absolute -left-[2rem] top-5 size-3 rounded-full bg-[var(--pp-accent-strong)] ring-4 ring-[var(--pp-canvas)]" />
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <p className="font-bold">
                      {event.type.replaceAll("_", " ")}
                    </p>
                    <time className="text-xs font-semibold text-[var(--pp-ink-muted)]">
                      {formatDateTime(event.occurredAt)}
                    </time>
                  </div>
                  <p className="mt-1 text-xs text-[var(--pp-ink-muted)]">
                    Recorded by {event.actorDisplayName}
                  </p>
                  {event.scheduledFor && (
                    <p className="mt-3 flex items-center gap-2 text-sm font-semibold">
                      <CalendarClock className="size-4 text-[var(--pp-accent-deep)]" />
                      {formatDateTime(event.scheduledFor)}
                    </p>
                  )}
                  {event.notes && (
                    <p className="mt-3 text-sm leading-6 text-[var(--pp-ink-soft)]">
                      {event.notes}
                    </p>
                  )}
                  {event.completedSubjects.length > 0 && (
                    <p className="mt-3 text-sm font-bold text-[var(--pp-accent-deep)]">
                      {event.completedSubjects
                        .map(
                          (subject) =>
                            ministrySubjectLabel(subject.curriculum, subject.subjectNumber),
                        )
                        .join(", ")}
                    </p>
                  )}
                </article>
              ))}
            </div>
          </section>
        </div>

        <aside className="space-y-5">
          <Surface className="p-5">
            <div className="flex items-start gap-3">
              <span className="grid size-10 place-items-center rounded-2xl bg-[var(--pp-accent-tint)] text-[var(--pp-accent-deep)]">
                <LockKeyhole className="size-5" />
              </span>
              <div>
                <h2 className="font-bold">Private access</h2>
                <p className="mt-1 text-sm leading-5 text-[var(--pp-ink-soft)]">
                  {contact.visibility === "group"
                    ? "Your current group can see this contact."
                    : "Only the owner and named partners can see this contact."}
                </p>
              </div>
            </div>
            <ul className="mt-4 space-y-2">
              <li className="flex items-center gap-2 text-sm font-semibold">
                <CircleUserRound className="size-4 text-[var(--pp-accent-deep)]" />
                You {contact.isOwner ? "own this contact" : "have shared access"}
              </li>
              {contact.collaborators.map((partner) => (
                <li
                  key={partner.userId}
                  className="flex min-h-10 items-center justify-between gap-2 rounded-xl bg-[var(--pp-surface-muted)] px-3 text-sm"
                >
                  <span className="min-w-0"><span className="block truncate font-semibold">{partner.displayName}</span><span className="block text-[11px] font-medium text-[var(--pp-ink-soft)]">{partner.role === "bible_teacher" ? "Bible teacher" : "Preaching partner"}</span></span>
                  {(contact.isOwner || partner.canRemoveSelf) && (
                    <button
                      type="button"
                      onClick={() => void removePartner(partner.userId)}
                      disabled={saving === `remove:${partner.userId}`}
                      aria-label={`Remove ${partner.displayName}`}
                      className="grid size-10 shrink-0 place-items-center rounded-xl text-[var(--pp-danger)] hover:bg-[var(--pp-danger-bg)]"
                    >
                      <UserMinus className="size-4" />
                    </button>
                  )}
                </li>
              ))}
            </ul>
            {contact.isOwner && availablePartners.length > 0 && (
              <form onSubmit={addPartner} className="mt-4 border-t border-[var(--pp-line)] pt-4">
                <label className="text-sm font-bold">
                  Add access
                  <select
                    name="userId"
                    required
                    defaultValue=""
                    className="mt-2 min-h-12 w-full rounded-2xl border border-[var(--pp-line)] bg-white px-3"
                  >
                    <option value="" disabled>
                      Choose a member
                    </option>
                    {availablePartners.map((member) => (
                      <option key={member.id} value={member.id}>
                        {member.displayName}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="mt-3 block text-sm font-bold">
                  Role
                  <select
                    name="role"
                    defaultValue="partner"
                    className="mt-2 min-h-12 w-full rounded-2xl border border-[var(--pp-line)] bg-white px-3"
                  >
                    <option value="partner">Preaching partner</option>
                    <option value="bible_teacher">Bible teacher</option>
                  </select>
                </label>
                <button
                  disabled={saving === "partner"}
                  className={`${secondaryButton} mt-3 w-full`}
                >
                  <UserPlus className="size-4" />
                  {saving === "partner" ? "Adding…" : "Add access"}
                </button>
              </form>
            )}
          </Surface>

          {contact.isOwner && (
            <Surface className="overflow-hidden">
              <details className="group">
                <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 px-5 font-bold">
                  Contact settings
                  <ChevronDown className="size-4 transition-transform group-open:rotate-180" />
                </summary>
                <form
                  key={`settings-${contact.version}`}
                  onSubmit={saveContact}
                  className="grid gap-4 border-t border-[var(--pp-line)] p-5"
                >
                  <label className="text-sm font-bold">
                    Name
                    <input
                      name="name"
                      required
                      maxLength={120}
                      defaultValue={contact.name}
                      autoComplete="off"
                      className="mt-2 min-h-12 w-full rounded-2xl border border-[var(--pp-line)] bg-white px-3"
                    />
                  </label>
                  <label className="text-sm font-bold">
                    Phone
                    <input
                      name="phone"
                      type="tel"
                      defaultValue={contact.phone}
                      autoComplete="off"
                      className="mt-2 min-h-12 w-full rounded-2xl border border-[var(--pp-line)] bg-white px-3"
                    />
                  </label>
                  <label className="text-sm font-bold">
                    Meeting details
                    <input
                      name="meetingDetails"
                      maxLength={1000}
                      defaultValue={contact.meetingDetails}
                      autoComplete="off"
                      className="mt-2 min-h-12 w-full rounded-2xl border border-[var(--pp-line)] bg-white px-3"
                    />
                  </label>
                  <label className="text-sm font-bold">
                    Private notes
                    <textarea
                      name="notes"
                      rows={3}
                      maxLength={4000}
                      defaultValue={contact.notes}
                      className="mt-2 w-full rounded-2xl border border-[var(--pp-line)] bg-white px-3 py-3"
                    />
                  </label>
                  <label className="text-sm font-bold">
                    Visibility
                    <select
                      name="visibility"
                      defaultValue={contact.visibility}
                      className="mt-2 min-h-12 w-full rounded-2xl border border-[var(--pp-line)] bg-white px-3"
                    >
                      <option value="collaborators">Only me and named partners</option>
                      <option value="group">My current group</option>
                    </select>
                  </label>
                  <button disabled={saving === "contact"} className={primaryButton}>
                    <Save className="size-4" />
                    {saving === "contact" ? "Saving…" : "Save settings"}
                  </button>
                </form>
              </details>
            </Surface>
          )}

          {canLogActivity && contact.status !== "dnc" && (
            <button
              type="button"
              onClick={() => void markDnc()}
              disabled={saving === "dnc"}
              className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl border border-[var(--pp-danger-line)] bg-[var(--pp-danger-bg)] px-4 text-sm font-bold text-[var(--pp-danger)]"
            >
              <ShieldCheck className="size-4" />
              {saving === "dnc" ? "Saving…" : "Mark do not contact"}
            </button>
          )}

          <p className="flex items-start gap-2 px-2 text-xs leading-5 text-[var(--pp-ink-soft)]">
            <Clock3 className="mt-0.5 size-4 shrink-0" />
            Activity history cannot be edited or erased from this screen. Corrections
            are recorded as a new event.
          </p>
        </aside>
      </div>
    </PartnerPageShell>
  );
}
