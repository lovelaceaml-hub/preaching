"use client";

import {
  ArrowLeft,
  Check,
  CheckCircle2,
  CircleUserRound,
  ClipboardCheck,
  MapPin,
  MessageSquareText,
  Minus,
  Plus,
  UsersRound,
} from "lucide-react";
import Link from "next/link";
import { FormEvent, useEffect, useState } from "react";
import {
  PREACHING_COUNT_GROUPS,
  type AssignmentReport,
  type MinistryContact,
  type MinistryEventType,
  type PreachingCountCategory,
  type PreachingCountSegment,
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

function assignmentLabel(report: AssignmentReport): string {
  const date = new Intl.DateTimeFormat("en", {
    weekday: "long",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${report.assignmentDate}T12:00:00Z`));
  const formatTime = (value: string) =>
    new Intl.DateTimeFormat("en", {
      hour: "numeric",
      minute: "2-digit",
      timeZone: "UTC",
    }).format(new Date(`2000-01-01T${value}:00Z`));
  return `${date} · ${formatTime(report.assignmentStartTime)}–${formatTime(report.assignmentEndTime)}`;
}

export function AssignmentReportCompanion({
  assignmentId,
}: {
  assignmentId: string;
}) {
  const [report, setReport] = useState<AssignmentReport | null>(null);
  const [contacts, setContacts] = useState<MinistryContact[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState<Notice | null>(null);
  const [saving, setSaving] = useState("");
  const [showNewContact, setShowNewContact] = useState(false);
  const [countCategory, setCountCategory] =
    useState<PreachingCountCategory>("male_adult");

  useEffect(() => {
    let active = true;
    ministryClient.getReport(assignmentId)
      .then(async (current) => {
        const activeReport =
          current.report ?? (await ministryClient.openReport(assignmentId)).report;
        if (!active) return;
        setReport(activeReport);
        if (activeReport.status === "open") {
          const visible = await ministryClient.list("all");
          if (active) setContacts(visible.contacts);
        }
      })
      .catch((reason: unknown) => {
        if (active) {
          setError(
            reason instanceof Error
              ? reason.message
              : "The shared assignment report could not be opened.",
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [assignmentId]);

  async function refreshReport() {
    const result = await ministryClient.getReport(assignmentId);
    if (result.report) setReport(result.report);
  }

  async function createContact(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!report) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    setSaving("new");
    setNotice(null);
    try {
      const created = await ministryClient.create({
        reportId: report.id,
        name: data.get("name"),
        phone: data.get("phone"),
        meetingDetails: data.get("meetingDetails"),
        notes: data.get("notes"),
        visibility: data.get("visibility") ?? "group",
        responseRating: data.get("responseRating") || null,
      });
      setContacts((current) => [created.contact, ...current]);
      form.reset();
      setShowNewContact(false);
      await refreshReport();
      setNotice({
        tone: "success",
        text: `${created.contact.name} is saved with this assignment’s date, place, and preaching partners.`,
      });
    } catch (reason) {
      setNotice({
        tone: "error",
        text: reason instanceof Error ? reason.message : "The contact could not be saved.",
      });
    } finally {
      setSaving("");
    }
  }

  async function logExisting(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!report) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const contactId = String(data.get("contactId") ?? "");
    const type = String(data.get("type") ?? "visit") as MinistryEventType;
    setSaving("existing");
    setNotice(null);
    try {
      await ministryClient.addEvent(contactId, {
        reportId: report.id,
        type,
        notes: data.get("notes"),
        responseRating: data.get("responseRating") || null,
      });
      form.reset();
      await refreshReport();
      setNotice({
        tone: "success",
        text: "Existing-contact activity is attached to this shared report.",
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

  async function complete(outcome: "no_new_contact" | "contact_activity") {
    if (!report) return;
    setSaving(outcome);
    setNotice(null);
    try {
      const result = await ministryClient.completeReport(
        assignmentId,
        report.version,
        outcome,
      );
      setReport(result.report);
      setNotice({
        tone: "success",
        text:
          outcome === "no_new_contact"
            ? "Shared report complete: no new contact."
            : "Shared report complete. Your team can continue the follow-up from Contacts.",
      });
    } catch (reason) {
      setNotice({
        tone: "error",
        text: reason instanceof Error ? reason.message : "The report could not be completed.",
      });
      await refreshReport().catch(() => undefined);
    } finally {
      setSaving("");
    }
  }

  function countFor(
    category: PreachingCountCategory,
    segment: PreachingCountSegment,
  ): number {
    return report?.preachingCounts.find(
      (item) => item.category === category && item.segment === segment,
    )?.count ?? 0;
  }

  async function adjustCount(
    category: PreachingCountCategory,
    segment: PreachingCountSegment,
    delta: 1 | -1,
  ) {
    if (!report) return;
    const key = `count:${category}:${segment}:${delta}`;
    setSaving(key);
    setNotice(null);
    try {
      const result = await ministryClient.adjustPreachingCount(
        assignmentId,
        category,
        segment,
        delta,
      );
      setReport(result.report);
    } catch (reason) {
      setNotice({
        tone: "error",
        text: reason instanceof Error ? reason.message : "The preaching count could not be saved.",
      });
      await refreshReport().catch(() => undefined);
    } finally {
      setSaving("");
    }
  }

  if (loading) {
    return (
      <PartnerPageShell
        eyebrow="Shared team report"
        title="Opening assignment"
        description="Checking the assignment and its named preaching partners."
      >
        <StatePanel
          state="loading"
          title="Preparing the report"
          description="The assignment context will attach automatically."
        />
      </PartnerPageShell>
    );
  }

  if (error || !report) {
    return (
      <PartnerPageShell
        eyebrow="Shared team report"
        title="Report did not open"
        description="Only an assigned preaching partner can open this report."
      >
        <StatePanel
          state="error"
          title="This report is unavailable"
          description={error}
          action={
            <Link href="/partner" className={secondaryButton}>
              Back to Today
            </Link>
          }
        />
      </PartnerPageShell>
    );
  }

  return (
    <PartnerPageShell
      eyebrow="Assignment → Result → Follow-up"
      title={report.status === "completed" ? "Results recorded" : "Record results"}
      description={assignmentLabel(report)}
      action={
        <Link href="/partner" className={secondaryButton}>
          <ArrowLeft className="size-4" />
          Today
        </Link>
      }
    >
      {notice && <StatusMessage notice={notice} />}

      <ol
        aria-label="Preaching Companion result path"
        className="mb-6 grid grid-cols-4 gap-2"
      >
        {["Assignment", "Record result", "Contact saved", "Follow up"].map(
          (step, index) => {
            const activeThrough = report.status === "completed" ? 3 : report.contactCount || report.activityCount ? 2 : 1;
            return (
              <li key={step} className="min-w-0">
                <div className="mb-2 h-1.5 rounded-full bg-[#dfd6cc]">
                  <div
                    className={`h-full rounded-full ${
                      index <= activeThrough ? "w-full bg-[var(--pp-accent-strong)]" : "w-0"
                    }`}
                  />
                </div>
                <p className="truncate text-[10px] font-bold uppercase tracking-[0.08em] text-[var(--pp-ink-soft)]">
                  {step}
                </p>
              </li>
            );
          },
        )}
      </ol>

      <Surface className="mb-6 overflow-hidden !bg-[var(--pp-ink)] text-white">
        <div className="grid gap-5 p-5 sm:grid-cols-2 sm:p-6 xl:grid-cols-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.1em] text-[#f1b89f]">
              Place
            </p>
            <p className="mt-2 flex items-center gap-2 font-bold">
              <MapPin className="size-4 text-[#f1b89f]" />
              {report.locationName ?? "Location not recorded"}
            </p>
          </div>
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.1em] text-[#f1b89f]">
              Team
            </p>
            <p className="mt-2 flex items-center gap-2 font-bold">
              <UsersRound className="size-4 text-[#f1b89f]" />
              {report.memberIds.length} preaching partners
            </p>
          </div>
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.1em] text-[#f1b89f]">
              Shared results
            </p>
            <p className="mt-2 flex items-center gap-2 font-bold">
              <ClipboardCheck className="size-4 text-[#f1b89f]" />
              {report.contactCount} new · {report.activityCount} existing
            </p>
          </div>
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.1em] text-[#f1b89f]">
              People preached to
            </p>
            <p className="mt-2 flex items-center gap-2 font-bold">
              <CircleUserRound className="size-4 text-[#f1b89f]" />
              {report.preachingCountTotal} total
            </p>
          </div>
        </div>
      </Surface>

      {report.status === "completed" ? (
        <div className="space-y-5">
          <StatePanel
            state="success"
            title="Shared report complete"
            description={
              report.outcome === "no_new_contact"
                ? "Your team recorded no new contact for this assignment."
                : "The contacts and activities are ready for the next follow-up."
            }
            action={
              <Link href="/partner/contacts" className={primaryButton}>
                Open contacts
              </Link>
            }
          />
          <Surface className="overflow-hidden">
            <div className="flex flex-wrap items-end justify-between gap-3 border-b border-[var(--pp-line)] p-5 sm:p-6">
              <div>
                <p className="text-xs font-bold uppercase tracking-[0.1em] text-[var(--pp-accent-deep)]">
                  Final preaching count
                </p>
                <h2 className="mt-1 text-xl font-bold">People preached to</h2>
              </div>
              <p className="text-3xl font-bold tabular-nums text-[var(--pp-accent-deep)]">
                {report.preachingCountTotal}
                <span className="ml-2 text-xs font-bold uppercase tracking-[0.08em] text-[var(--pp-ink-muted)]">
                  total
                </span>
              </p>
            </div>
            <div className="divide-y divide-[var(--pp-line)]">
              {PREACHING_COUNT_GROUPS.map((group) => {
                const rows = group.segments
                  .map((segment) => ({
                    ...segment,
                    count: countFor(group.key, segment.key),
                  }))
                  .filter((item) => item.count > 0);
                const groupTotal = rows.reduce((total, item) => total + item.count, 0);
                return (
                  <section key={group.key} className="grid gap-3 p-5 sm:grid-cols-[11rem_1fr] sm:p-6">
                    <div>
                      <h3 className="font-bold">{group.label}</h3>
                      <p className="mt-1 text-sm tabular-nums text-[var(--pp-ink-muted)]">
                        {groupTotal} person{groupTotal === 1 ? "" : "s"}
                      </p>
                    </div>
                    {rows.length ? (
                      <dl className="grid grid-cols-2 gap-x-5 gap-y-3">
                        {rows.map((item) => (
                          <div key={item.key} className="flex items-baseline justify-between gap-3">
                            <dt className="text-sm leading-5 text-[var(--pp-ink-soft)]">{item.label}</dt>
                            <dd className="font-bold tabular-nums">{item.count}</dd>
                          </div>
                        ))}
                      </dl>
                    ) : (
                      <p className="text-sm text-[var(--pp-ink-muted)]">No people recorded</p>
                    )}
                  </section>
                );
              })}
            </div>
          </Surface>
        </div>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1.2fr)_minmax(19rem,.8fr)]">
          <div className="space-y-5">
            <Surface className="overflow-hidden">
              <div className="border-b border-[var(--pp-line)] p-5 sm:p-6">
                <p className="text-xs font-bold uppercase tracking-[0.1em] text-[var(--pp-accent-deep)]">
                  Preaching count
                </p>
                <div className="mt-1 flex flex-wrap items-end justify-between gap-3">
                  <div>
                    <h2 className="text-xl font-bold">People preached to</h2>
                    <p className="mt-2 text-sm leading-6 text-[var(--pp-ink-soft)]">
                      Count each person once using the required category and age.
                    </p>
                  </div>
                  <p
                    className="text-3xl font-bold tabular-nums text-[var(--pp-accent-deep)]"
                    aria-live="polite"
                  >
                    {report.preachingCountTotal}
                    <span className="ml-2 text-xs font-bold uppercase tracking-[0.08em] text-[var(--pp-ink-muted)]">
                      total
                    </span>
                  </p>
                </div>
              </div>

              <div
                className="flex gap-1 overflow-x-auto border-b border-[var(--pp-line)] bg-[var(--pp-surface-muted)] px-3 py-2 sm:px-5"
                role="tablist"
                aria-label="Preaching count category"
              >
                {PREACHING_COUNT_GROUPS.map((group) => {
                  const active = countCategory === group.key;
                  const groupTotal = report.preachingCounts
                    .filter((item) => item.category === group.key)
                    .reduce((total, item) => total + item.count, 0);
                  return (
                    <button
                      key={group.key}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setCountCategory(group.key)}
                      className={`min-h-11 shrink-0 rounded-xl px-3 text-sm font-bold transition-colors ${
                        active
                          ? "bg-[var(--pp-accent-strong)] text-white shadow-sm"
                          : "text-[var(--pp-ink-soft)] hover:bg-white"
                      }`}
                    >
                      {group.label}
                      <span className={`ml-2 tabular-nums ${active ? "text-white/80" : "text-[var(--pp-ink-muted)]"}`}>
                        {groupTotal}
                      </span>
                    </button>
                  );
                })}
              </div>

              {PREACHING_COUNT_GROUPS.map((group) => {
                if (group.key !== countCategory) return null;
                return (
                  <div
                    key={group.key}
                    role="tabpanel"
                    className="grid gap-px bg-[var(--pp-line)] sm:grid-cols-2"
                  >
                    {group.segments.map((segment) => {
                      const current = countFor(group.key, segment.key);
                      const decrementKey = `count:${group.key}:${segment.key}:-1`;
                      const incrementKey = `count:${group.key}:${segment.key}:1`;
                      return (
                        <div
                          key={segment.key}
                          className="flex min-h-20 items-center justify-between gap-3 bg-[var(--pp-paper)] px-4 py-3 sm:px-5"
                        >
                          <div className="min-w-0">
                            <p className="text-sm font-bold leading-5">{segment.label}</p>
                            <p className="mt-1 text-xs text-[var(--pp-ink-muted)]">
                              {group.label}
                            </p>
                          </div>
                          <div className="flex shrink-0 items-center gap-2">
                            <button
                              type="button"
                              onClick={() => void adjustCount(group.key, segment.key, -1)}
                              disabled={current === 0 || saving.startsWith("count:")}
                              aria-label={`Remove one ${group.label}, ${segment.label}`}
                              className="grid size-11 place-items-center rounded-xl border border-[var(--pp-line)] bg-white text-[var(--pp-ink-soft)] disabled:opacity-35"
                            >
                              <Minus className="size-4" aria-hidden="true" />
                            </button>
                            <output
                              aria-label={`${group.label}, ${segment.label} count`}
                              className="min-w-8 text-center text-xl font-bold tabular-nums"
                            >
                              {saving === decrementKey || saving === incrementKey ? "…" : current}
                            </output>
                            <button
                              type="button"
                              onClick={() => void adjustCount(group.key, segment.key, 1)}
                              disabled={saving.startsWith("count:")}
                              aria-label={`Add one ${group.label}, ${segment.label}`}
                              className="grid size-11 place-items-center rounded-xl bg-[var(--pp-accent-strong)] text-white shadow-sm disabled:opacity-50"
                            >
                              <Plus className="size-4" aria-hidden="true" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                );
              })}
            </Surface>

            <Surface className="p-5 sm:p-6">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <p className="text-xs font-bold uppercase tracking-[0.1em] text-[var(--pp-accent-deep)]">
                    New contact
                  </p>
                  <h2 className="mt-1 text-xl font-bold">Add someone you met</h2>
                  <p className="mt-2 text-sm leading-6 text-[var(--pp-ink-soft)]">
                    The date, place, and assigned partners attach automatically.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowNewContact((value) => !value)}
                  className={showNewContact ? secondaryButton : primaryButton}
                  aria-expanded={showNewContact}
                >
                  <Plus className="size-4" />
                  {showNewContact ? "Close" : "Add contact"}
                </button>
              </div>
              {showNewContact && (
                <form onSubmit={createContact} className="mt-5 grid gap-4 border-t border-[var(--pp-line)] pt-5">
                  <div className="grid gap-4 sm:grid-cols-2">
                    <label className="text-sm font-bold">
                      Contact name
                      <input
                        name="name"
                        required
                        maxLength={120}
                        autoComplete="off"
                        className="mt-2 min-h-12 w-full rounded-2xl border border-[var(--pp-line)] bg-white px-4"
                      />
                    </label>
                    <label className="text-sm font-bold">
                      Phone (optional)
                      <input
                        name="phone"
                        type="tel"
                        autoComplete="off"
                        className="mt-2 min-h-12 w-full rounded-2xl border border-[var(--pp-line)] bg-white px-4"
                      />
                    </label>
                  </div>
                  <label className="text-sm font-bold">
                    Meeting details
                    <input
                      name="meetingDetails"
                      maxLength={1000}
                      autoComplete="off"
                      className="mt-2 min-h-12 w-full rounded-2xl border border-[var(--pp-line)] bg-white px-4"
                    />
                  </label>
                  <label className="text-sm font-bold">
                    Private note
                    <textarea
                      name="notes"
                      rows={3}
                      maxLength={4000}
                      className="mt-2 w-full rounded-2xl border border-[var(--pp-line)] bg-white px-4 py-3"
                    />
                  </label>
                  <label className="text-sm font-bold">
                    Response rating
                    <select
                      name="responseRating"
                      defaultValue=""
                      className="mt-2 min-h-12 w-full rounded-2xl border border-[var(--pp-line)] bg-white px-4 sm:max-w-xs"
                    >
                      <option value="">Not rated</option>
                      {[1, 2, 3, 4, 5].map((rating) => (
                        <option key={rating} value={rating}>
                          {rating} of 5
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="text-sm font-bold">
                    Activity-feed visibility
                    <select
                      name="visibility"
                      defaultValue="group"
                      className="mt-2 min-h-12 w-full rounded-2xl border border-[var(--pp-line)] bg-white px-4 sm:max-w-md"
                    >
                      <option value="group">My current group (default)</option>
                      <option value="collaborators">Private — owner and named partners</option>
                    </select>
                  </label>
                  <button disabled={saving === "new"} className={primaryButton}>
                    <CircleUserRound className="size-4" />
                    {saving === "new" ? "Saving privately…" : "Save new contact"}
                  </button>
                </form>
              )}
            </Surface>

            <Surface className="p-5 sm:p-6">
              <div>
                <p className="text-xs font-bold uppercase tracking-[0.1em] text-[var(--pp-accent-deep)]">
                  Existing contact
                </p>
                <h2 className="mt-1 text-xl font-bold">Log today’s activity</h2>
              </div>
              {contacts.length ? (
                <form onSubmit={logExisting} className="mt-5 grid gap-4">
                  <label className="text-sm font-bold">
                    Contact
                    <select
                      name="contactId"
                      required
                      defaultValue=""
                      className="mt-2 min-h-12 w-full rounded-2xl border border-[var(--pp-line)] bg-white px-4"
                    >
                      <option value="" disabled>
                        Choose a contact
                      </option>
                      {contacts.map((contact) => (
                        <option key={contact.id} value={contact.id}>
                          {contact.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="text-sm font-bold">
                    Activity
                    <select
                      name="type"
                      defaultValue="visit"
                      className="mt-2 min-h-12 w-full rounded-2xl border border-[var(--pp-line)] bg-white px-4"
                    >
                      <option value="visit">Follow-up visit</option>
                      <option value="call">Call</option>
                      <option value="text">Text</option>
                      <option value="study">Bible study</option>
                      <option value="church_visit">Church visit</option>
                    </select>
                  </label>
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
                    Private activity note
                    <textarea
                      name="notes"
                      rows={3}
                      maxLength={4000}
                      className="mt-2 w-full rounded-2xl border border-[var(--pp-line)] bg-white px-4 py-3"
                    />
                  </label>
                  <button disabled={saving === "existing"} className={secondaryButton}>
                    <MessageSquareText className="size-4" />
                    {saving === "existing" ? "Saving activity…" : "Log existing activity"}
                  </button>
                </form>
              ) : (
                <p className="mt-4 rounded-2xl bg-[var(--pp-surface-muted)] p-4 text-sm leading-6 text-[var(--pp-ink-soft)]">
                  No existing private contacts are available. Add a new contact above,
                  or complete this report with no new contact.
                </p>
              )}
            </Surface>
          </div>

          <aside className="space-y-5">
            <Surface className="p-5">
              <p className="text-xs font-bold uppercase tracking-[0.1em] text-[var(--pp-accent-deep)]">
                Shared team report
              </p>
              <h2 className="mt-2 text-xl font-bold">Finish together</h2>
              <p className="mt-2 text-sm leading-6 text-[var(--pp-ink-soft)]">
                Either assigned partner can add results. Refresh protection prevents
                one partner from overwriting the other.
              </p>
              {report.contacts.length > 0 && (
                <ul className="mt-4 space-y-2">
                  {report.contacts.map((contact) => (
                    <li
                      key={contact.id}
                      className="flex items-center gap-2 rounded-xl bg-[var(--pp-success-bg)] px-3 py-2 text-sm font-bold text-[var(--pp-success)]"
                    >
                      <CheckCircle2 className="size-4" />
                      {contact.name}
                    </li>
                  ))}
                </ul>
              )}
              {(report.contactCount > 0 || report.activityCount > 0) && (
                <button
                  type="button"
                  onClick={() => void complete("contact_activity")}
                  disabled={saving === "contact_activity"}
                  className={`${primaryButton} mt-5 w-full`}
                >
                  <Check className="size-4" />
                  {saving === "contact_activity" ? "Completing…" : "Complete shared report"}
                </button>
              )}
            </Surface>

            {report.contactCount === 0 && report.activityCount === 0 && (
              <Surface className="p-5">
                <h2 className="font-bold">No new contact?</h2>
                <p className="mt-2 text-sm leading-6 text-[var(--pp-ink-soft)]">
                  Complete the report without creating a placeholder contact.
                </p>
                <button
                  type="button"
                  onClick={() => void complete("no_new_contact")}
                  disabled={saving === "no_new_contact"}
                  className={`${secondaryButton} mt-4 w-full`}
                >
                  <Check className="size-4" />
                  {saving === "no_new_contact" ? "Completing…" : "Record no new contact"}
                </button>
              </Surface>
            )}
          </aside>
        </div>
      )}
    </PartnerPageShell>
  );
}
