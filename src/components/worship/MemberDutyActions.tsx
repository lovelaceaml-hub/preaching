"use client";

import { Check, LoaderCircle, MessageSquareText, X } from "lucide-react";
import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";

import { partnerFetch } from "@/lib/partner/client-http";
import {
  buildWorshipStorageKey,
  readWorshipStorage,
  WORSHIP_STORAGE_TTL_MS,
  writeWorshipStorage,
} from "@/lib/worship/preview-storage";

export function MemberDutyActions({
  assignmentId,
  acknowledgedAt,
  confirmedAt,
  state,
  changeRequestedByMember = false,
  startWithRequest = false,
  localOnly = false,
  actorId = "anonymous",
}: {
  assignmentId: string;
  acknowledgedAt: string | null;
  confirmedAt?: string | null;
  state: string;
  changeRequestedByMember?: boolean;
  startWithRequest?: boolean;
  /** Test/design previews never call production mutation endpoints. */
  localOnly?: boolean;
  /** The signed-in actor's id, when the caller has one. Scopes the browser-local preview key. */
  actorId?: string;
}) {
  const router = useRouter();
  const previewStorageKey = buildWorshipStorageKey({
    actorId,
    kind: "assignment-preview",
    id: assignmentId,
  });
  const [localPreviewState, setLocalPreviewState] = useState<{
    confirmed: boolean;
    changeRequested: boolean;
  }>(() => {
    if (!localOnly || typeof window === "undefined") {
      return { confirmed: false, changeRequested: false };
    }
    const saved = readWorshipStorage<{ confirmed?: boolean; changeRequested?: boolean }>(
      previewStorageKey,
      Date.now(),
      WORSHIP_STORAGE_TTL_MS,
    );
    return {
      confirmed: saved?.confirmed === true,
      changeRequested: saved?.changeRequested === true,
    };
  });
  const [requestOpen, setRequestOpen] = useState(startWithRequest);
  const [category, setCategory] = useState("unavailable");
  const [privateNote, setPrivateNote] = useState("");
  const [busy, setBusy] = useState<"acknowledge" | "request" | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function acknowledge() {
    setBusy("acknowledge");
    setError("");
    if (localOnly) {
      const next = { ...localPreviewState, confirmed: true };
      setLocalPreviewState(next);
      writeWorshipStorage(previewStorageKey, next, Date.now());
      setMessage("Confirmed");
      setBusy(null);
      return;
    }
    try {
      await partnerFetch(
        `/api/worship/assignments/${encodeURIComponent(assignmentId)}/confirm`,
        { method: "POST" },
        { fallbackMessage: "Your confirmation could not be saved." },
      );
      setMessage("Confirmed");
      router.refresh();
    } catch (reasonValue) {
      setError(
        reasonValue instanceof Error
          ? reasonValue.message
          : "Your confirmation could not be saved.",
      );
    } finally {
      setBusy(null);
    }
  }

  async function requestChange(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy("request");
    setError("");
    if (localOnly) {
      const next = { ...localPreviewState, changeRequested: true };
      setLocalPreviewState(next);
      writeWorshipStorage(previewStorageKey, next, Date.now());
      setMessage("Change requested");
      setRequestOpen(false);
      setBusy(null);
      return;
    }
    try {
      await partnerFetch(
        `/api/worship/assignments/${encodeURIComponent(assignmentId)}/change-request`,
        {
          method: "POST",
          body: JSON.stringify({ category, privateNote: privateNote || null }),
        },
        { fallbackMessage: "Your change request could not be sent." },
      );
      setMessage("Change requested");
      setRequestOpen(false);
      router.refresh();
    } catch (reasonValue) {
      setError(
        reasonValue instanceof Error
          ? reasonValue.message
          : "Your change request could not be sent.",
      );
    } finally {
      setBusy(null);
    }
  }

  if (state === "change_requested" || localPreviewState.changeRequested) {
    return (
      <p className="mt-3 rounded-xl bg-white/70 px-3 py-2 text-sm font-semibold text-[#713827]">
        {changeRequestedByMember
          ? "Change requested"
          : "Your published duty remains active while a coordinator update is reviewed."}
      </p>
    );
  }

  return (
    <div className="mt-3">
      <div className="flex flex-wrap gap-2">
        {confirmedAt || acknowledgedAt || localPreviewState.confirmed || message === "Confirmed" ? (
          <span className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-white/70 px-3 py-2 text-sm font-semibold text-[#315b48]">
            <Check className="size-4" aria-hidden="true" />
            Confirmed I can serve
          </span>
        ) : (
          <button
            type="button"
            onClick={() => void acknowledge()}
            disabled={busy !== null}
            className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#27343d] px-3 py-2 text-sm font-semibold text-white disabled:opacity-60"
          >
            {busy === "acknowledge" ? (
              <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
            ) : (
              <Check className="size-4" aria-hidden="true" />
            )}
            Confirm I can serve
          </button>
        )}
        <button
          type="button"
          onClick={() => setRequestOpen((current) => !current)}
          disabled={busy !== null}
          aria-expanded={requestOpen}
          className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-[#b98976] bg-white px-3 py-2 text-sm font-semibold text-[#713827] disabled:opacity-60"
        >
          {requestOpen ? (
            <X className="size-4" aria-hidden="true" />
          ) : (
            <MessageSquareText className="size-4" aria-hidden="true" />
          )}
          {requestOpen ? "Cancel" : "Request a change"}
        </button>
      </div>
      {requestOpen ? (
        <form onSubmit={requestChange} className="mt-3 rounded-xl bg-white/75 p-3">
          <label className="block text-sm font-semibold">
            Reason
            <select
              value={category}
              onChange={(event) => setCategory(event.target.value)}
              className="mt-2 min-h-11 w-full rounded-xl border border-[#c9c1b7] bg-white px-3 text-base outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7f3929]"
            >
              <option value="unavailable">Unavailable</option>
              <option value="schedule_conflict">Schedule conflict</option>
              <option value="emergency">Emergency</option>
              <option value="other">Other</option>
            </select>
          </label>
          <label className="mt-3 block text-sm font-semibold">
            Private note <span className="font-normal">(optional)</span>
            <textarea
              maxLength={2_000}
              value={privateNote}
              onChange={(event) => setPrivateNote(event.target.value)}
              className="mt-2 min-h-24 w-full rounded-xl border border-[#c9c1b7] bg-white p-3 text-base outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7f3929]"
            />
          </label>
          <button
            type="submit"
            disabled={busy !== null}
            className="mt-3 inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#713827] px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
          >
            {busy === "request" ? (
              <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
            ) : (
              <MessageSquareText className="size-4" aria-hidden="true" />
            )}
            Send request
          </button>
        </form>
      ) : null}
      {error ? (
        <p role="alert" className="mt-2 text-sm font-medium text-[#862f22]">
          {error}
        </p>
      ) : null}
    </div>
  );
}
