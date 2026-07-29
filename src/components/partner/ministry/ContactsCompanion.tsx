"use client";

import {
  BookOpen,
  CalendarClock,
  ChevronRight,
  CircleUserRound,
  MessageSquareText,
  Phone,
  Plus,
  ShieldCheck,
  UsersRound,
  X,
} from "lucide-react";
import Link from "next/link";
import { FormEvent, useCallback, useEffect, useState } from "react";
import type { MinistryContact } from "@/lib/partner/types";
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

type ContactView = "follow_up" | "all" | "studies";

const viewOptions: Array<{ id: ContactView; label: string }> = [
  { id: "follow_up", label: "Follow up" },
  { id: "all", label: "All contacts" },
  { id: "studies", label: "Studies" },
];

function formatDateTime(value: string | null): string {
  if (!value) return "No follow-up scheduled";
  return new Intl.DateTimeFormat("en", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(value));
}

function statusLabel(contact: MinistryContact): string {
  if (contact.status === "dnc") return "Do not contact";
  if (contact.status === "studying") return "Bible study";
  if (contact.status === "follow_up") return "Follow up";
  if (contact.status === "closed") return "Closed";
  return "Active";
}

function ContactCard({ contact }: { contact: MinistryContact }) {
  return (
    <Surface as="article" className="group flex overflow-hidden">
      <Link href={`/partner/contacts/${encodeURIComponent(contact.id)}`} className="min-w-0 flex-1 rounded-[1.4rem] p-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--pp-focus)] sm:p-3.5">
        <div className="flex items-center gap-3">
          <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-[var(--pp-accent-tint)] text-sm font-bold text-[var(--pp-accent-deep)]">{contact.name.slice(0, 1).toUpperCase()}</span>
          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 items-center gap-2">
              <h2 className="min-w-0 flex-1 truncate font-bold tracking-[-0.01em]">{contact.name}</h2>
              <span className="shrink-0 text-[10px] font-bold uppercase tracking-[0.06em] text-[var(--pp-accent-deep)]">{statusLabel(contact)}</span>
            </div>
            <p className="mt-1 flex items-center gap-1.5 truncate text-xs font-semibold text-[var(--pp-ink-soft)]"><CalendarClock className="size-3.5 shrink-0" aria-hidden="true" />{formatDateTime(contact.followUpDueAt)}</p>
            <p className="mt-1 flex items-center gap-3 truncate text-[11px] text-[var(--pp-ink-muted)]">
              <span className="flex items-center gap-1"><UsersRound className="size-3 shrink-0" aria-hidden="true" />{contact.collaborators.length ? `${contact.collaborators.length} collaborator${contact.collaborators.length === 1 ? "" : "s"}` : "Owner only"}</span>
              <span className="flex items-center gap-1"><ShieldCheck className="size-3 shrink-0" aria-hidden="true" />{contact.visibility === "group" ? "Group feed" : "Private team"}</span>
            </p>
          </div>
          <ChevronRight className="size-4 shrink-0 text-[var(--pp-ink-muted)] transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
        </div>
      </Link>
      {contact.phone && contact.status !== "dnc" && (
        <div className="grid w-12 shrink-0 grid-rows-2 border-l border-[var(--pp-line)]">
          <a href={`tel:${contact.phone}`} aria-label={`Call ${contact.name}`} className="grid min-h-10 place-items-center border-b border-[var(--pp-line)] text-[var(--pp-accent-deep)] hover:bg-[var(--pp-accent-tint)]">
            <Phone className="size-4" aria-hidden="true" />
          </a>
          <a href={`sms:${contact.phone}`} aria-label={`Text ${contact.name}`} className="grid min-h-10 place-items-center text-[var(--pp-accent-deep)] hover:bg-[var(--pp-accent-tint)]">
            <MessageSquareText className="size-4" aria-hidden="true" />
          </a>
        </div>
      )}
    </Surface>
  );
}

export function ContactsCompanion() {
  const [view, setView] = useState<ContactView>("follow_up");
  const [contacts, setContacts] = useState<MinistryContact[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [showCreate, setShowCreate] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const result = await ministryClient.list(view);
      setContacts(result.contacts);
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "Your private contacts could not be loaded.",
      );
    } finally {
      setLoading(false);
    }
  }, [view]);

  useEffect(() => {
    let active = true;
    ministryClient.list(view)
      .then((result) => {
        if (active) setContacts(result.contacts);
      })
      .catch((reason: unknown) => {
        if (active) {
          setError(
            reason instanceof Error
              ? reason.message
              : "Your private contacts could not be loaded.",
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [view]);

  async function createContact(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    setSaving(true);
    setNotice(null);
    try {
      await ministryClient.create({
        name: data.get("name"),
        phone: data.get("phone"),
        meetingDetails: data.get("meetingDetails"),
        notes: data.get("notes"),
        visibility: data.get("visibility"),
      });
      form.reset();
      setShowCreate(false);
      setLoading(true);
      setNotice({
        tone: "success",
        text: "Contact saved. A seven-day follow-up is ready.",
      });
      if (view === "all") {
        await load();
      } else {
        setView("all");
      }
    } catch (reason) {
      setNotice({
        tone: "error",
        text: reason instanceof Error ? reason.message : "The contact could not be saved.",
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <PartnerPageShell
      eyebrow="Private ministry care"
      title="Contacts"
      description="Keep the next follow-up clear while names, numbers, meeting details, and notes remain encrypted."
      action={
        <button
          type="button"
          onClick={() => setShowCreate((value) => !value)}
          className={showCreate ? secondaryButton : primaryButton}
          aria-expanded={showCreate}
        >
          {showCreate ? <X className="size-4" /> : <Plus className="size-4" />}
          {showCreate ? "Close form" : "Add contact"}
        </button>
      }
    >
      {notice && <StatusMessage notice={notice} />}

      {showCreate && (
        <Surface className="mb-6 overflow-hidden">
          <form onSubmit={createContact} className="grid gap-5 p-5 sm:p-6">
            <div>
              <p className="text-xs font-bold uppercase tracking-[0.1em] text-[var(--pp-accent-deep)]">
                New contact
              </p>
              <h2 className="mt-1 text-xl font-bold">Start the follow-up path</h2>
              <p className="mt-2 max-w-2xl text-sm leading-6 text-[var(--pp-ink-soft)]">
                The activity feed defaults to your current group. Choose the
                private-team option when only you and named collaborators should see it.
              </p>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="text-sm font-bold">
                Contact name
                <input
                  name="name"
                  required
                  maxLength={120}
                  autoComplete="off"
                  className="mt-2 min-h-12 w-full rounded-2xl border border-[var(--pp-line)] bg-white px-4 font-medium"
                />
              </label>
              <label className="text-sm font-bold">
                Phone (optional)
                <input
                  name="phone"
                  type="tel"
                  inputMode="tel"
                  autoComplete="off"
                  className="mt-2 min-h-12 w-full rounded-2xl border border-[var(--pp-line)] bg-white px-4 font-medium"
                  placeholder="702-555-0123"
                />
              </label>
            </div>
            <label className="text-sm font-bold">
              Meeting details (optional)
              <input
                name="meetingDetails"
                maxLength={1000}
                autoComplete="off"
                className="mt-2 min-h-12 w-full rounded-2xl border border-[var(--pp-line)] bg-white px-4 font-medium"
                placeholder="When or where to reconnect"
              />
            </label>
            <label className="text-sm font-bold">
              Private notes (optional)
              <textarea
                name="notes"
                rows={3}
                maxLength={4000}
                className="mt-2 w-full rounded-2xl border border-[var(--pp-line)] bg-white px-4 py-3 font-medium"
              />
            </label>
            <label className="text-sm font-bold">
              Visibility
              <select
                name="visibility"
                defaultValue="group"
                className="mt-2 min-h-12 w-full rounded-2xl border border-[var(--pp-line)] bg-white px-4 font-medium sm:max-w-md"
              >
                <option value="collaborators">Only me and named partners</option>
                <option value="group">My current group</option>
              </select>
            </label>
            <div className="flex flex-wrap gap-3">
              <button disabled={saving} className={primaryButton}>
                <CircleUserRound className="size-4" aria-hidden="true" />
                {saving ? "Saving…" : "Save contact"}
              </button>
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className={secondaryButton}
              >
                Cancel
              </button>
            </div>
          </form>
        </Surface>
      )}

      <nav
        aria-label="Contact views"
        className="mb-6 grid grid-cols-3 gap-1 rounded-2xl border border-[var(--pp-line)] bg-[var(--pp-surface-muted)] p-1 sm:w-fit"
      >
        {viewOptions.map((option) => (
          <button
            key={option.id}
            type="button"
            aria-pressed={view === option.id}
            onClick={() => {
              setLoading(true);
              setError("");
              setView(option.id);
            }}
            className={`min-h-11 rounded-xl px-3 text-sm font-bold transition ${
              view === option.id
                ? "bg-white text-[var(--pp-accent-deep)] shadow-sm"
                : "text-[var(--pp-ink-soft)] hover:text-[var(--pp-ink)]"
            }`}
          >
            {option.label}
          </button>
        ))}
      </nav>

      {loading ? (
        <StatePanel
          state="loading"
          title="Opening private contacts"
          description="Decrypting only the contacts you are allowed to see."
        />
      ) : error ? (
        <StatePanel
          state="error"
          title="Contacts did not open"
          description={error}
          action={
            <button type="button" onClick={() => void load()} className={primaryButton}>
              Try again
            </button>
          }
        />
      ) : contacts.length ? (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {contacts.map((contact) => (
            <ContactCard key={contact.id} contact={contact} />
          ))}
        </div>
      ) : (
        <StatePanel
          state="empty"
          title={
            view === "follow_up"
              ? "No overdue follow-ups"
              : view === "studies"
                ? "No active studies"
                : "No contacts yet"
          }
          description={
            view === "follow_up"
              ? "You are caught up. Scheduled studies and future follow-ups stay on Today."
              : view === "studies"
                ? "A contact appears here after you schedule or record a Bible study."
                : "Add a contact here, or record one from an assignment report so the place and partners attach automatically."
          }
          action={
            view !== "all" ? (
              <button type="button" onClick={() => setView("all")} className={secondaryButton}>
                <BookOpen className="size-4" />
                View all contacts
              </button>
            ) : (
              <button type="button" onClick={() => setShowCreate(true)} className={primaryButton}>
                <Plus className="size-4" />
                Add first contact
              </button>
            )
          }
        />
      )}
    </PartnerPageShell>
  );
}
